use std::collections::HashMap;
use std::env;
use std::io::{self, BufRead, IsTerminal, Write};
use std::path::PathBuf;
use std::process::ExitCode;
use std::str::FromStr;
use std::time::Duration;

use pangrova_connect_native::{ConnectionSpec, PreviewLimits, TlsMode, read_preview};

const USAGE: &str = "\
postgres-preview --host HOST --database DB --user USER --sql SQL [options]
  --port PORT                 PostgreSQL port (5432)
  --tls verify-full|disable   Verify the certificate and host by default.
                              Cleartext requires a numeric loopback address.
  --ca-file FILE              PEM CA for certificate verification
  --connect-timeout SECONDS   Connection timeout (5)
  --query-timeout SECONDS     Query timeout (30)
  --max-rows ROWS             Maximum preview rows (100)
  --max-bytes BYTES           Maximum UTF-8 bytes of row records (1048576)

Supply one password line on redirected stdin. JSON Lines are written to stdout.
";

fn number<T: FromStr>(
    values: &mut HashMap<String, String>,
    name: &str,
    default: T,
) -> Result<T, String> {
    match values.remove(name) {
        Some(value) => value
            .parse()
            .map_err(|_| format!("Expected a number for {name}.")),
        None => Ok(default),
    }
}

struct Arguments {
    spec: ConnectionSpec,
    sql: String,
    limits: PreviewLimits,
}

fn arguments() -> Result<Option<Arguments>, String> {
    let mut args = env::args_os().skip(1);
    let mut values = HashMap::new();
    while let Some(arg) = args.next() {
        let flag = arg.to_str().ok_or("Expected a UTF-8 option name.")?;
        if flag == "--help" || flag == "-h" {
            return Ok(None);
        }
        if !matches!(
            flag,
            "--host"
                | "--port"
                | "--database"
                | "--user"
                | "--sql"
                | "--tls"
                | "--ca-file"
                | "--connect-timeout"
                | "--query-timeout"
                | "--max-rows"
                | "--max-bytes"
        ) {
            return Err("Unknown option. See --help.".into());
        }
        let value = args
            .next()
            .ok_or_else(|| format!("Missing value for {flag}."))?;
        let value = value
            .into_string()
            .map_err(|_| format!("Expected UTF-8 for {flag}."))?;
        if values.insert(flag.to_owned(), value).is_some() {
            return Err(format!("Duplicate option {flag}."));
        }
    }

    let ca_file = values.remove("--ca-file").map(PathBuf::from);
    let tls = match values.remove("--tls").as_deref().unwrap_or("verify-full") {
        "verify-full" => TlsMode::VerifyFull { ca_file },
        "disable" if ca_file.is_none() => TlsMode::LoopbackPlaintext,
        "disable" => return Err("A CA file requires verify-full TLS.".into()),
        _ => return Err("Choose verify-full or disable for TLS.".into()),
    };
    Ok(Some(Arguments {
        spec: ConnectionSpec {
            host: values.remove("--host").ok_or("Missing --host.")?,
            port: number(&mut values, "--port", 5432)?,
            database: values.remove("--database").ok_or("Missing --database.")?,
            user: values.remove("--user").ok_or("Missing --user.")?,
            tls,
            connect_timeout: Duration::from_secs(number(&mut values, "--connect-timeout", 5)?),
            query_timeout: Duration::from_secs(number(&mut values, "--query-timeout", 30)?),
        },
        sql: values.remove("--sql").ok_or("Missing --sql.")?,
        limits: PreviewLimits {
            max_rows: number(&mut values, "--max-rows", 100)?,
            max_bytes: number(&mut values, "--max-bytes", 1024 * 1024)?,
        },
    }))
}

async fn run() -> Result<(), String> {
    let Some(args) = arguments()? else {
        print!("{USAGE}");
        return Ok(());
    };
    if io::stdin().is_terminal() {
        return Err("Redirect one password line to stdin.".into());
    }
    let mut line = String::new();
    if io::stdin()
        .lock()
        .read_line(&mut line)
        .map_err(|_| "Cannot read password.")?
        == 0
    {
        return Err("Missing password line on stdin.".into());
    }
    let password = line
        .strip_suffix("\r\n")
        .or_else(|| line.strip_suffix('\n'))
        .unwrap_or(&line);

    let mut output = io::stdout().lock();
    let summary = read_preview(&args.spec, password, &args.sql, args.limits, |record| {
        output.write_all(record)?;
        output.flush()
    })
    .await
    .map_err(|error| error.to_string())?;

    serde_json::to_writer(&mut output, &summary).map_err(|_| "Cannot write preview summary.")?;
    output
        .write_all(b"\n")
        .and_then(|_| output.flush())
        .map_err(|_| "Cannot write preview summary.".into())
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> ExitCode {
    match run().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}
