//! Oracle MySQL previews on a dedicated, single-use session.

use std::future::Future;
use std::io;
use std::time::Duration;

use futures_util::TryStreamExt;
use mysql_async::prelude::Queryable;
use mysql_async::{Conn, Opts, OptsBuilder, Row, SslOpts};
use serde::Serialize;
use tokio::time::{sleep, timeout};

use crate::{ConnectionSpec, PreviewLimits, PreviewSummary, ReadError, TlsMode};

mod row;

fn options(spec: &ConnectionSpec, password: &str) -> Opts {
    let ssl = match &spec.tls {
        TlsMode::VerifyFull { ca_file } => {
            let mut ssl = SslOpts::default();
            if let Some(path) = ca_file {
                ssl = ssl.with_root_certs(vec![path.clone().into()]);
            }
            Some(ssl)
        }
        TlsMode::LoopbackPlaintext => None,
    };
    OptsBuilder::default()
        .ip_or_hostname(&spec.host)
        .tcp_port(spec.port)
        .db_name(Some(&spec.database))
        .user(Some(&spec.user))
        .pass(Some(password))
        .prefer_socket(false)
        .ssl_opts(ssl)
        .stmt_cache_size(0)
        .max_allowed_packet(Some(8 * 1024 * 1024))
        .into()
}

impl From<mysql_async::Error> for ReadError {
    fn from(error: mysql_async::Error) -> Self {
        match error {
            mysql_async::Error::Server(error) if error.code == 3024 => Self::QueryTimeout,
            mysql_async::Error::Server(error) => Self::MySqlQuery(error.code),
            _ => Self::Query(None),
        }
    }
}

async fn server_uuid(conn: &mut Conn) -> Result<String, ReadError> {
    conn.query_first("SELECT @@server_uuid")
        .await?
        .filter(|uuid: &String| !uuid.is_empty())
        .ok_or(ReadError::Invalid("Could not identify the MySQL server."))
}

// A dedicated reader may terminate its own session without PROCESS or
// CONNECTION_ADMIN. Check the instance too: a hostname may resolve to more than
// one MySQL server, with independent connection ID sequences.
async fn stop_owned_session(opts: Opts, instance: &str, id: u32) -> Result<(), ReadError> {
    let mut control = Conn::new(opts).await?;
    if server_uuid(&mut control).await? != instance || control.id() == id {
        return Err(ReadError::Invalid(
            "Could not confirm the MySQL session owner.",
        ));
    }
    match control.query_drop(format!("KILL CONNECTION {id}")).await {
        Ok(()) => {}
        Err(mysql_async::Error::Server(error)) if error.code == 1094 => {}
        Err(error) => return Err(error.into()),
    }
    loop {
        let present: Option<u8> = control
            .exec_first(
                "SELECT 1 FROM information_schema.processlist WHERE id = ?",
                (id,),
            )
            .await?;
        if present.is_none() {
            break;
        }
        sleep(Duration::from_millis(20)).await;
    }
    control.disconnect().await?;
    Ok(())
}

pub(super) async fn read<F>(
    spec: &ConnectionSpec,
    password: &str,
    sql: &str,
    limits: PreviewLimits,
    mut sink: F,
    cancelled: impl Future<Output = ()>,
) -> Result<PreviewSummary, ReadError>
where
    F: FnMut(&[u8]) -> io::Result<()>,
{
    spec.validate()?;
    if sql.trim().is_empty() {
        return Err(ReadError::Invalid("A query is required."));
    }
    let opts = options(spec, password);
    tokio::pin!(cancelled);
    let (mut data, instance) = tokio::select! {
        biased;
        _ = &mut cancelled => return Err(ReadError::Cancelled),
        result = timeout(spec.connect_timeout, async {
            let mut data = Conn::new(opts.clone()).await.map_err(|_| ReadError::Connection(None))?;
            let instance = server_uuid(&mut data).await?;
            Ok::<_, ReadError>((data, instance))
        }) => result.map_err(|_| ReadError::ConnectTimeout)??,
    };
    let id = data.id();
    let result = tokio::select! {
        biased;
        _ = &mut cancelled => Err(ReadError::Cancelled),
        result = timeout(spec.query_timeout,
            read_transaction(&mut data, sql, limits, spec.query_timeout, &mut sink)
        ) => result.unwrap_or(Err(ReadError::QueryTimeout)),
    };
    let cleanup_limit = spec.connect_timeout.min(Duration::from_secs(3));
    // A pending result can contain an arbitrarily slow tail. Stop it on the
    // server before disconnect() asks the driver to clear pending results.
    let interrupted = result.as_ref().map_or(true, |summary| summary.truncated);
    let stopped = if interrupted {
        matches!(
            timeout(cleanup_limit, stop_owned_session(opts, &instance, id)).await,
            Ok(Ok(()))
        )
    } else {
        true
    };
    let _ = timeout(cleanup_limit, data.disconnect()).await;
    if !stopped {
        return Err(ReadError::Invalid(
            "MySQL could not confirm that the interrupted session ended.",
        ));
    }
    result
}

async fn read_transaction<F: FnMut(&[u8]) -> io::Result<()>>(
    data: &mut Conn,
    sql: &str,
    limits: PreviewLimits,
    deadline: Duration,
    sink: &mut F,
) -> Result<PreviewSummary, ReadError> {
    data.query_drop(format!(
        "SET SESSION transaction_read_only = ON, max_execution_time = {}, time_zone = '+00:00'",
        deadline.as_millis()
    ))
    .await?;
    data.query_drop("SET NAMES utf8mb4").await?;
    data.query_drop("START TRANSACTION READ ONLY").await?;
    // COM_STMT_PREPARE enforces a single statement and exposes metadata
    // before execution. Statements without a result are never executed.
    let statement = data.prep(sql).await?;
    if statement.columns().is_empty() {
        return Err(ReadError::Invalid("The query must return a result set."));
    }
    let mut result = data.exec_iter(&statement, ()).await?;
    let mut stream = result
        .stream::<Row>()
        .await?
        .ok_or(ReadError::Invalid("The query must return a result set."))?;
    let columns = stream.columns();
    let kinds = row::kinds(&columns)?;
    #[derive(Serialize)]
    struct Header<'a> {
        columns: Vec<&'a str>,
    }
    let names = columns
        .iter()
        .map(|c| {
            std::str::from_utf8(c.name_ref())
                .map_err(|_| ReadError::Invalid("MySQL returned an invalid UTF-8 column label."))
        })
        .collect::<Result<_, _>>()?;
    let mut header =
        serde_json::to_vec(&Header { columns: names }).map_err(|_| ReadError::Output)?;
    header.push(b'\n');
    sink(&header).map_err(|_| ReadError::Output)?;

    let mut summary = PreviewSummary::default();
    let mut buffer = vec![0; limits.max_bytes];
    while let Some(row) = stream.try_next().await? {
        if summary.rows >= limits.max_rows {
            summary.truncated = true;
            return Ok(summary);
        }
        let available = limits.max_bytes - summary.row_bytes;
        let Some(size) = row::encode(row, &kinds, &mut buffer[..available])? else {
            summary.truncated = true;
            return Ok(summary);
        };
        sink(&buffer[..size]).map_err(|_| ReadError::Output)?;
        summary.rows += 1;
        summary.row_bytes += size;
    }
    drop(stream);
    if !result.is_empty() {
        return Err(ReadError::Invalid(
            "Only a single MySQL result set can be previewed.",
        ));
    }
    drop(result);
    data.query_drop("ROLLBACK").await?;
    Ok(summary)
}
