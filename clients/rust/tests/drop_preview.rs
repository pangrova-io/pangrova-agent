use std::net::IpAddr;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use pangrova_connect_native::{ConnectionSpec, PreviewLimits, TlsMode, read_preview};
use serde::Deserialize;

#[derive(Deserialize)]
struct Fixture {
    host: String,
    port: u16,
    database: String,
    user: String,
    password: String,
    ca_file: PathBuf,
    psql: PathBuf,
}

impl Fixture {
    async fn observe(&self, sql: &str) -> String {
        // pg_stat_activity exposes query state for this user's own sessions. A
        // distinct application name keeps the observing psql connection out of the query.
        let mut psql = Command::new(&self.psql);
        psql.args(["-XAtw", "-v", "ON_ERROR_STOP=1", "-c", sql])
            .env("PGAPPNAME", "native-preview-drop-observer")
            .env("PGHOST", &self.host)
            .env("PGPORT", self.port.to_string())
            .env("PGDATABASE", &self.database)
            .env("PGUSER", &self.user)
            .env("PGPASSWORD", &self.password)
            .env("PGSSLMODE", "verify-full")
            .env("PGSSLROOTCERT", &self.ca_file)
            .env("PGCONNECT_TIMEOUT", "2")
            .env("PGOPTIONS", "-c statement_timeout=1000");
        let output = tokio::task::spawn_blocking(move || psql.output())
            .await
            .expect("observer task")
            .expect("start psql");
        assert!(output.status.success(), "pg_stat_activity observer failed");
        String::from_utf8(output.stdout)
            .expect("ASCII observer result")
            .trim()
            .to_owned()
    }
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires the disposable verified-TLS PostgreSQL fixture"]
async fn dropping_a_live_reader_releases_its_backend_while_the_runtime_is_alive() {
    let config = std::env::var_os("PANGROVA_PG_TEST_CONFIG").expect("fixture config path");
    let fixture: Fixture = serde_json::from_slice(&std::fs::read(config).expect("read config"))
        .expect("parse fixture config");
    assert!(
        fixture
            .host
            .parse::<IpAddr>()
            .expect("numeric fixture host")
            .is_loopback()
    );
    let spec = ConnectionSpec {
        host: fixture.host.clone(),
        port: fixture.port,
        database: fixture.database.clone(),
        user: fixture.user.clone(),
        tls: TlsMode::VerifyFull {
            ca_file: Some(fixture.ca_file.clone()),
        },
        connect_timeout: Duration::from_secs(5),
        query_timeout: Duration::from_secs(25),
    };
    let password = fixture.password.clone();
    let header_seen = Arc::new(AtomicBool::new(false));
    let signal = Arc::clone(&header_seen);
    let reader = tokio::spawn(async move {
        read_preview(
            &spec,
            &password,
            "SELECT 1 AS drop_preview_probe FROM pg_sleep(15)",
            PreviewLimits {
                max_rows: 5,
                max_bytes: 1024,
            },
            |frame| {
                if frame == b"{\"columns\":[\"drop_preview_probe\"]}\n" {
                    signal.store(true, Ordering::Release);
                }
                Ok(())
            },
        )
        .await
    });
    let backend: i32 = tokio::time::timeout(Duration::from_secs(6), async {
        loop {
            assert!(
                !reader.is_finished(),
                "reader exited before running the query"
            );
            if header_seen.load(Ordering::Acquire) {
                let result = fixture
                    .observe(
                        "SELECT pid FROM pg_stat_activity WHERE usename = current_user
                     AND application_name = 'pangrova-connect-native' AND state = 'active'
                     AND wait_event = 'PgSleep' AND query LIKE '%drop_preview_probe%'",
                    )
                    .await;
                if !result.is_empty() {
                    break result.parse().expect("one active reader backend");
                }
            }
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
    })
    .await
    .expect("observe running pg_sleep after the header");

    reader.abort();
    assert!(matches!(reader.await, Err(error) if error.is_cancelled()));
    let count = format!("SELECT count(*) FROM pg_stat_activity WHERE pid = {backend}");
    tokio::time::timeout(Duration::from_secs(4), async {
        while fixture.observe(&count).await != "0" {
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
    })
    .await
    .expect("the cancelled PostgreSQL backend remained connected");
}
