use pangrova_connect_native::{ConnectionSpec, TlsMode, desktop::DesktopSession};
use serde::{Deserialize, Serialize};
use std::{
    io::{self, BufRead, IsTerminal, Write},
    path::PathBuf,
    time::Duration,
};
use zeroize::Zeroizing;

// Only this projection can be returned over IPC.
#[derive(Clone, Serialize)]
pub struct ConnectionLabel {
    host: String,
    port: u16,
    database: String,
    user: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartupProfile {
    host: String,
    port: u16,
    database: String,
    user: String,
    ca_file: Option<PathBuf>,
    password: String,
}

impl StartupProfile {
    pub fn into_session(self) -> (ConnectionLabel, DesktopSession) {
        let label = ConnectionLabel {
            host: self.host.clone(),
            port: self.port,
            database: self.database.clone(),
            user: self.user.clone(),
        };
        let spec = ConnectionSpec {
            host: self.host,
            port: self.port,
            database: self.database,
            user: self.user,
            tls: TlsMode::VerifyFull {
                ca_file: self.ca_file,
            },
            connect_timeout: Duration::from_secs(5),
            query_timeout: Duration::from_secs(30),
        };
        (label, DesktopSession::new(spec, self.password))
    }
}

fn json_profile(reader: impl BufRead) -> Result<StartupProfile, &'static str> {
    const LIMIT: u64 = 16 * 1024;
    let mut line = Zeroizing::new(Vec::new());
    reader
        .take(LIMIT + 1)
        .read_until(b'\n', &mut line)
        .map_err(|_| "Could not read the connection profile.")?;
    if line.len() as u64 > LIMIT {
        return Err("The connection profile exceeds 16 KiB.");
    }
    serde_json::from_slice(&line).map_err(|_| "Invalid connection profile JSON.")
}

fn prompt(label: &str) -> Result<String, &'static str> {
    eprint!("{label}: ");
    io::stderr()
        .flush()
        .map_err(|_| "Could not show connection prompt.")?;
    let mut line = String::new();
    if io::stdin()
        .read_line(&mut line)
        .map_err(|_| "Could not read connection settings.")?
        == 0
    {
        return Err("Connection setup ended.");
    }
    Ok(line.trim().to_owned())
}

pub fn from_input() -> Result<StartupProfile, &'static str> {
    let mut args = std::env::args_os().skip(1);
    let profile = match (args.next(), args.next()) {
        (Some(arg), None) if arg == "--profile-stdin" => json_profile(io::stdin().lock())?,
        (None, None) if io::stdin().is_terminal() => {
            let host = prompt("PostgreSQL host")?;
            let port_text = prompt("Port [5432]")?;
            let port = if port_text.is_empty() {
                5432
            } else {
                port_text.parse().map_err(|_| "Invalid port.")?
            };
            let database = prompt("Database")?;
            let user = prompt("Read-only database user")?;
            let ca = prompt("CA file [system roots]")?;
            let password = rpassword::prompt_password("Database password: ")
                .map_err(|_| "Could not read the password from the terminal.")?;
            StartupProfile {
                host,
                port,
                database,
                user,
                ca_file: (!ca.is_empty()).then(|| ca.into()),
                password,
            }
        }
        _ => {
            return Err(
                "Launch from a terminal or pass --profile-stdin with one JSON profile line.",
            );
        }
    };
    if profile.host.trim().is_empty()
        || profile.host.starts_with('/')
        || profile.port == 0
        || profile.user.trim().is_empty()
        || profile.database.trim().is_empty()
    {
        return Err("A TCP host, port, database and user are required.");
    }
    Ok(profile)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_exposes_only_public_fields_to_the_webview() {
        let input = br#"{"host":"db.example","port":5432,"database":"analytics","user":"reader","caFile":"local-ca.pem","password":"transient-test-value"}"#;
        let (label, _session) = json_profile(&input[..]).unwrap().into_session();
        assert_eq!(
            serde_json::to_value(label).unwrap(),
            serde_json::json!({"host":"db.example","port":5432,"database":"analytics","user":"reader"})
        );
    }

    #[test]
    fn profile_input_is_bounded_and_errors_do_not_echo_input() {
        let large = vec![b'a'; 16 * 1024 + 1];
        assert_eq!(
            json_profile(&large[..]).err(),
            Some("The connection profile exceeds 16 KiB.")
        );
        assert_eq!(
            json_profile(&b"private input"[..]).err(),
            Some("Invalid connection profile JSON.")
        );
    }
}
