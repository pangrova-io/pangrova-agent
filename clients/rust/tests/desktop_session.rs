use std::net::IpAddr;
use std::path::PathBuf;
use std::process::Command;
use std::time::{Duration, Instant};

use pangrova_connect_native::desktop::{CommandError, DesktopPreview, DesktopSession};
use pangrova_connect_native::{ConnectionSpec, TlsMode};
use serde::Deserialize;
use serde_json::json;
use tokio::time::{sleep, timeout};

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
    fn load() -> Self {
        let path = std::env::var_os("PANGROVA_PG_TEST_CONFIG").expect("fixture config path");
        let fixture: Self = serde_json::from_slice(&std::fs::read(path).expect("read config"))
            .expect("parse fixture config");
        assert!(
            fixture
                .host
                .parse::<IpAddr>()
                .expect("numeric host")
                .is_loopback()
        );
        fixture
    }

    fn session(&self) -> DesktopSession {
        let spec = ConnectionSpec {
            host: self.host.clone(),
            port: self.port,
            database: self.database.clone(),
            user: self.user.clone(),
            tls: TlsMode::VerifyFull {
                ca_file: Some(self.ca_file.clone()),
            },
            connect_timeout: Duration::from_secs(5),
            query_timeout: Duration::from_secs(25),
        };
        DesktopSession::new(spec, self.password.clone())
    }

    fn ok<T>(&self, result: Result<T, CommandError>) -> T {
        match result {
            Ok(value) => value,
            Err(error) => {
                self.check_redaction(&error);
                panic!("Unexpected desktop command error: {}", error.code);
            }
        }
    }

    fn check_redaction(&self, error: &CommandError) {
        assert!(
            !error.message.contains(&self.password),
            "command error disclosed the password"
        );
        assert!(
            !error.code.contains(&self.password),
            "command error code disclosed the password"
        );
    }

    fn error<T>(&self, result: Result<T, CommandError>, expected: &str) {
        let error = result.err().expect("command unexpectedly succeeded");
        self.check_redaction(&error);
        assert_eq!(error.code, expected);
    }

    async fn read(&self, session: &DesktopSession, sql: &str) -> DesktopPreview {
        let id = self.ok(session.start(sql.to_owned()));
        self.ok(session.finish(id).await)
    }

    async fn observe(&self, sql: &str) -> String {
        // The fixture points PGHOST, PGPORT, PGDATABASE and verified TLS at this
        // disposable cluster. Its reader can inspect its own backend's wait state.
        let mut psql = Command::new(&self.psql);
        psql.args(["-XAtw", "-v", "ON_ERROR_STOP=1", "-c", sql])
            .env("PGUSER", &self.user)
            .env("PGPASSWORD", &self.password)
            .env("PGAPPNAME", "desktop-session-observer")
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

    async fn sleeping_backend(&self, marker: &str) -> i32 {
        let query = format!(
            "SELECT pid FROM pg_stat_activity WHERE usename = current_user
            AND application_name = 'pangrova-connect-native' AND state = 'active'
            AND wait_event = 'PgSleep' AND query LIKE '%{marker}%'"
        );
        timeout(Duration::from_secs(6), async {
            loop {
                let result = self.observe(&query).await;
                if !result.is_empty() {
                    break result.parse().expect("one matching backend PID");
                }
                sleep(Duration::from_millis(40)).await;
            }
        })
        .await
        .expect("observe the desktop query executing on PostgreSQL")
    }

    async fn assert_backend_gone(&self, pid: i32, operation: &str, requested_at: Instant) {
        let query = format!("SELECT count(*) FROM pg_stat_activity WHERE pid = {pid}");
        timeout(Duration::from_secs(4), async {
            while self.observe(&query).await != "0" {
                sleep(Duration::from_millis(40)).await;
            }
        })
        .await
        .expect("desktop command left its PostgreSQL backend connected");
        eprintln!(
            "{operation}: PostgreSQL backend {pid} disappeared within {elapsed:?} of the request",
            elapsed = requested_at.elapsed()
        );
    }
}

fn assert_row_bytes(preview: &DesktopPreview) {
    let bytes: usize = preview
        .rows
        .iter()
        .map(|row| {
            serde_json::to_vec(&json!({ "row": row }))
                .expect("serialize row")
                .len()
                + 1
        })
        .sum();
    assert_eq!(preview.row_bytes, bytes);
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires the disposable verified-TLS PostgreSQL fixture"]
async fn desktop_returns_positional_values_and_sanitized_errors() {
    let fixture = Fixture::load();
    let session = fixture.session();
    let preview = fixture
        .read(
            &session,
            "SELECT id AS item, amount::text AS item, note,
            9007199254740992::bigint AS exact, decode('00ff','hex') AS bytes
            FROM sales ORDER BY id",
        )
        .await;
    assert_eq!(preview.columns, ["item", "item", "note", "exact", "bytes"]);
    assert_eq!(
        json!(preview.rows),
        json!([
            [1, "12.34", null, "9007199254740992", {"base64":"AP8="}],
            [2, "90.00", "paid", "9007199254740992", {"base64":"AP8="}]
        ])
    );
    assert!(!preview.truncated);
    assert_row_bytes(&preview);

    let id = fixture.ok(session.start("SELECT missing_desktop_secret_marker FROM sales".into()));
    let error = session
        .finish(id)
        .await
        .err()
        .expect("expected an undefined column error");
    fixture.check_redaction(&error);
    assert_eq!(error.code, "queryFailed");
    assert!(!error.message.contains("missing_desktop_secret_marker"));
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires the disposable verified-TLS PostgreSQL fixture"]
async fn desktop_enforces_row_and_utf8_byte_limits() {
    let fixture = Fixture::load();
    let session = fixture.session();
    let by_rows = fixture
        .read(
            &session,
            "SELECT i FROM generate_series(1,501) AS g(i) ORDER BY i",
        )
        .await;
    assert!(by_rows.truncated);
    assert_eq!(by_rows.rows.len(), 500);
    assert_eq!(by_rows.rows.first(), Some(&vec![json!(1)]));
    assert_eq!(by_rows.rows.last(), Some(&vec![json!(500)]));
    assert_row_bytes(&by_rows);

    let by_bytes = fixture
        .read(
            &session,
            "SELECT repeat('é', 270000) AS payload FROM generate_series(1,2)",
        )
        .await;
    assert!(by_bytes.truncated);
    assert_eq!(by_bytes.rows.len(), 1);
    assert_eq!(by_bytes.rows[0][0].as_str().map(str::len), Some(540_000));
    assert!(by_bytes.row_bytes <= 1024 * 1024);
    assert_row_bytes(&by_bytes);
    assert!(serde_json::to_vec(&by_bytes).unwrap().len() <= 1024 * 1024);

    // The native row frame fits by itself. Its desktop envelope (column names,
    // summary fields and punctuation) would put this single row over the IPC cap.
    let boundary = fixture
        .read(&session, "SELECT repeat('x', 1048558) AS payload")
        .await;
    assert!(boundary.truncated);
    assert!(boundary.rows.is_empty());
    assert_row_bytes(&boundary);
    assert!(serde_json::to_vec(&boundary).unwrap().len() <= 1024 * 1024);
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires the disposable verified-TLS PostgreSQL fixture"]
async fn immediate_and_stale_cancellation_only_affect_the_matching_run() {
    let fixture = Fixture::load();
    let session = fixture.session();
    let old = fixture.ok(session.start("SELECT 1 FROM pg_sleep(15)".into()));
    fixture.ok(session.cancel(old));
    fixture.error(session.finish(old).await, "cancelled");

    let current = fixture.ok(session.start("SELECT 42 AS answer".into()));
    assert_ne!(old, current);
    fixture.error(session.cancel(old), "unknownRun");
    fixture.error(session.finish(old).await, "unknownRun");
    let preview = fixture.ok(session.finish(current).await);
    assert_eq!(json!(preview.rows), json!([[42]]));
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires the disposable verified-TLS PostgreSQL fixture"]
async fn cancellation_interrupts_the_observed_backend_while_finish_is_pending() {
    let fixture = Fixture::load();
    let session = fixture.session();
    let id = fixture.ok(session.start("SELECT 1 AS desktop_cancel_probe FROM pg_sleep(15)".into()));
    let (result, (pid, requested_at)) = timeout(Duration::from_secs(9), async {
        tokio::join!(biased;
            session.finish(id),
            async {
                let pid = fixture.sleeping_backend("desktop_cancel_probe").await;
                fixture.error(session.start("SELECT 2".into()), "busy");
                let requested_at = Instant::now();
                fixture.ok(session.cancel(id));
                fixture.error(session.start("SELECT 2".into()), "busy");
                (pid, requested_at)
            }
        )
    })
    .await
    .expect("matching cancel must unblock finish before the query completes");
    fixture.error(result, "cancelled");
    fixture
        .assert_backend_gone(pid, "Cancel", requested_at)
        .await;
    assert_eq!(
        json!(fixture.read(&session, "SELECT 3").await.rows),
        json!([[3]])
    );
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires the disposable verified-TLS PostgreSQL fixture"]
async fn shutdown_closes_the_host_and_interrupts_the_observed_backend() {
    let fixture = Fixture::load();
    let session = fixture.session();
    let id =
        fixture.ok(session.start("SELECT 1 AS desktop_shutdown_probe FROM pg_sleep(15)".into()));
    let (result, (pid, requested_at)) = timeout(Duration::from_secs(9), async {
        tokio::join!(biased;
            session.finish(id),
            async {
                let pid = fixture.sleeping_backend("desktop_shutdown_probe").await;
                let requested_at = Instant::now();
                session.shutdown();
                fixture.error(session.start("SELECT 2".into()), "closed");
                session.shutdown_and_wait().await;
                (pid, requested_at)
            }
        )
    })
    .await
    .expect("closing the host must unblock finish before the query completes");
    fixture.error(result, "cancelled");
    fixture
        .assert_backend_gone(pid, "Shutdown", requested_at)
        .await;
}
