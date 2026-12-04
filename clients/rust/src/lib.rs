//! A single PostgreSQL result owner for a bounded, local preview.

use std::fmt;
use std::future::{Future, pending};
use std::io;
use std::net::IpAddr;
use std::path::PathBuf;
use std::time::Duration;

use futures_util::TryStreamExt;
use openssl::ssl::{SslConnector, SslMethod, SslVersion};
use postgres_openssl::MakeTlsConnector;
use serde::Serialize;
use tokio::task::JoinHandle;
use tokio::time::timeout;
use tokio_postgres::config::SslMode;
use tokio_postgres::{CancelToken, Client, Config};

pub mod desktop;
mod mysql;
mod row;

pub enum TlsMode {
    VerifyFull { ca_file: Option<PathBuf> },
    LoopbackPlaintext,
}

pub struct ConnectionSpec {
    pub host: String,
    pub port: u16,
    pub database: String,
    pub user: String,
    pub tls: TlsMode,
    pub connect_timeout: Duration,
    pub query_timeout: Duration,
}

#[derive(Clone, Copy)]
pub struct PreviewLimits {
    pub max_rows: usize,
    pub max_bytes: usize,
}

#[derive(Default, Serialize)]
pub struct PreviewSummary {
    pub rows: usize,
    pub row_bytes: usize,
    pub truncated: bool,
}

/// Errors deliberately omit SQL, credentials, endpoint details, and returned values.
#[derive(Debug)]
pub enum ReadError {
    Invalid(&'static str),
    TlsConfiguration,
    ConnectTimeout,
    QueryTimeout,
    Cancelled,
    Connection(Option<String>),
    Query(Option<String>),
    UnsupportedType { column: usize, oid: u32 },
    UnsupportedMySqlType { column: usize, type_id: u8 },
    MySqlQuery(u16),
    Output,
}

impl fmt::Display for ReadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Invalid(message) => f.write_str(message),
            Self::TlsConfiguration => f.write_str("Could not configure verified TLS."),
            Self::ConnectTimeout => f.write_str("Database connection timed out."),
            Self::QueryTimeout => f.write_str("Query timed out."),
            Self::Cancelled => f.write_str("Query cancelled."),
            Self::Connection(code) | Self::Query(code) => {
                f.write_str(if matches!(self, Self::Connection(_)) {
                    "Database connection failed"
                } else {
                    "Database query failed"
                })?;
                if let Some(code) = code {
                    write!(f, " (SQLSTATE {code})")?;
                }
                Ok(())
            }
            Self::UnsupportedType { column, oid } => {
                let ty = tokio_postgres::types::Type::from_oid(*oid);
                let name = ty.as_ref().map_or("custom", |ty| ty.name());
                write!(
                    f,
                    "Unsupported PostgreSQL type {name} (OID {oid}) at column {column}. Cast it to text to preview it."
                )
            }
            Self::UnsupportedMySqlType { column, type_id } => write!(
                f,
                "Unsupported MySQL type {type_id} at column {column}. Cast it to a supported type to preview it."
            ),
            Self::MySqlQuery(code) => write!(f, "Database query failed (MySQL error {code})."),
            Self::Output => f.write_str("Preview output stopped."),
        }
    }
}

impl std::error::Error for ReadError {}

impl From<tokio_postgres::Error> for ReadError {
    fn from(error: tokio_postgres::Error) -> Self {
        Self::Query(error.code().map(|code| code.code().to_owned()))
    }
}

impl ConnectionSpec {
    fn validate(&self) -> Result<(), ReadError> {
        if self.host.trim().is_empty()
            || self.host.starts_with('/')
            || self.port == 0
            || self.database.trim().is_empty()
            || self.user.trim().is_empty()
        {
            return Err(ReadError::Invalid(
                "A TCP host, port, database and user are required.",
            ));
        }
        if [self.connect_timeout, self.query_timeout]
            .iter()
            .any(|duration| {
                !(Duration::from_secs(1)..=Duration::from_secs(3600)).contains(duration)
            })
        {
            return Err(ReadError::Invalid(
                "Timeouts must be between 1 and 3600 seconds.",
            ));
        }
        if matches!(self.tls, TlsMode::LoopbackPlaintext)
            && !self
                .host
                .parse::<IpAddr>()
                .is_ok_and(|address| address.is_loopback())
        {
            return Err(ReadError::Invalid(
                "Plaintext requires a numeric loopback address.",
            ));
        }
        Ok(())
    }
}

// Abort the private socket task on every exit. PostgreSQL may still be executing
// after a client disconnect, so an interrupted read also sends its cancellation key.
struct ConnectionOwner {
    task: JoinHandle<()>,
    cancel: Option<CancelToken>,
    tls: MakeTlsConnector,
    cancel_timeout: Duration,
    runtime: tokio::runtime::Handle,
}

impl ConnectionOwner {
    fn stop(&mut self, interrupted: bool) -> Option<JoinHandle<()>> {
        self.task.abort();
        let token = self.cancel.take()?;
        if !interrupted {
            return None;
        }
        let tls = self.tls.clone();
        let deadline = self.cancel_timeout;
        Some(self.runtime.spawn(async move {
            let _ = timeout(deadline, token.cancel_query(tls)).await;
        }))
    }
}

impl Drop for ConnectionOwner {
    fn drop(&mut self) {
        self.stop(true);
    }
}

/// Send one columns JSONL frame, then zero or more positional row frames.
/// The synchronous sink supplies backpressure and should return promptly. An
/// output error or a dropped future releases this reader's dedicated connection.
pub async fn read_preview<F>(
    spec: &ConnectionSpec,
    password: &str,
    sql: &str,
    limits: PreviewLimits,
    sink: F,
) -> Result<PreviewSummary, ReadError>
where
    F: FnMut(&[u8]) -> io::Result<()>,
{
    read_preview_until(spec, password, sql, limits, sink, pending()).await
}

async fn read_preview_until<F>(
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
    tokio::pin!(cancelled);
    spec.validate()?;
    if sql.trim().is_empty() {
        return Err(ReadError::Invalid("A query is required."));
    }
    if !(1..=10_000).contains(&limits.max_rows)
        || !(1..=64 * 1024 * 1024).contains(&limits.max_bytes)
    {
        return Err(ReadError::Invalid(
            "Choose 1–10000 rows and 1–67108864 row bytes.",
        ));
    }

    let mut builder =
        SslConnector::builder(SslMethod::tls_client()).map_err(|_| ReadError::TlsConfiguration)?;
    builder
        .set_min_proto_version(Some(SslVersion::TLS1_2))
        .map_err(|_| ReadError::TlsConfiguration)?;
    let ssl_mode = match &spec.tls {
        TlsMode::VerifyFull { ca_file } => {
            if let Some(path) = ca_file {
                builder
                    .set_ca_file(path)
                    .map_err(|_| ReadError::TlsConfiguration)?;
            }
            SslMode::Require
        }
        TlsMode::LoopbackPlaintext => SslMode::Disable,
    };
    let mut config = Config::new();
    config
        .host(&spec.host)
        .port(spec.port)
        .dbname(&spec.database)
        .user(&spec.user)
        .password(password)
        .ssl_mode(ssl_mode)
        .application_name("pangrova-connect-native")
        .options(&format!(
            "-c default_transaction_read_only=on -c statement_timeout={}",
            spec.query_timeout.as_millis()
        ));
    let tls = MakeTlsConnector::new(builder.build());
    let (mut client, connection) = tokio::select! {
        biased;
        _ = &mut cancelled => return Err(ReadError::Cancelled),
        result = timeout(spec.connect_timeout, config.connect(tls.clone())) => result
            .map_err(|_| ReadError::ConnectTimeout)?
            .map_err(|e| ReadError::Connection(e.code().map(|code| code.code().to_owned())))?,
    };
    let mut owner = ConnectionOwner {
        task: tokio::spawn(async move {
            let _ = connection.await;
        }),
        cancel: Some(client.cancel_token()),
        tls,
        cancel_timeout: spec.connect_timeout.min(Duration::from_secs(2)),
        runtime: tokio::runtime::Handle::current(),
    };
    let result = tokio::select! {
        biased;
        _ = &mut cancelled => Err(ReadError::Cancelled),
        result = timeout(spec.query_timeout, read_transaction(&mut client, sql, limits, &mut sink)) =>
            result.unwrap_or(Err(ReadError::QueryTimeout)),
    };
    if let Some(cleanup) = owner.stop(matches!(
        result,
        Err(ReadError::QueryTimeout | ReadError::Output | ReadError::Cancelled)
    )) {
        let _ = cleanup.await;
    }
    result
}

async fn read_transaction<F: FnMut(&[u8]) -> io::Result<()>>(
    client: &mut Client,
    sql: &str,
    limits: PreviewLimits,
    sink: &mut F,
) -> Result<PreviewSummary, ReadError> {
    let tx = client.build_transaction().read_only(true).start().await?;
    let stmt = tx.prepare(sql).await?;
    if stmt.columns().is_empty() {
        return Err(ReadError::Invalid("The query must return a result set."));
    }
    let kinds = row::column_kinds(stmt.columns())?;
    let portal = tx.bind(&stmt, &[]).await?;
    #[derive(Serialize)]
    struct Header<'a> {
        columns: Vec<&'a str>,
    }
    let header = Header {
        columns: stmt.columns().iter().map(|c| c.name()).collect(),
    };
    let mut frame = serde_json::to_vec(&header).map_err(|_| ReadError::Output)?;
    frame.push(b'\n');
    sink(&frame).map_err(|_| ReadError::Output)?;

    let mut summary = PreviewSummary::default();
    'fetch: loop {
        // One extra row distinguishes an exact fit from a truncated result.
        let requested = (limits.max_rows - summary.rows + 1).min(32);
        let stream = tx.query_portal_raw(&portal, requested as i32).await?;
        tokio::pin!(stream);
        let mut received = 0;
        while let Some(row) = stream.try_next().await? {
            received += 1;
            if summary.rows == limits.max_rows {
                summary.truncated = true;
                break 'fetch;
            }
            let Some(frame) = row::encode(&row, &kinds, limits.max_bytes - summary.row_bytes)?
            else {
                summary.truncated = true;
                break 'fetch;
            };
            sink(&frame).map_err(|_| ReadError::Output)?;
            summary.rows += 1;
            summary.row_bytes += frame.len();
        }
        if received < requested {
            break;
        }
    }
    tx.rollback().await?;
    Ok(summary)
}
