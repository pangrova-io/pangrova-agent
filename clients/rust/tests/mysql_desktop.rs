//! Run inside the disposable fixture with `--ignored --test-threads=1 --nocapture`.
//! The observer counts all connections owned by the shared SELECT-only account.

use std::net::IpAddr;
use std::path::PathBuf;
use std::process::Command;
use std::time::Duration;

use pangrova_connect_native::desktop::{CommandError, DesktopPreview, DesktopSession};
use pangrova_connect_native::{ConnectionSpec, TlsMode};
use serde::Deserialize;
use serde_json::json;
use tokio::time::{Instant, sleep, timeout, timeout_at};

const BYTE_LIMIT: usize = 1024 * 1024;
const OTHER_READER: &str = "FROM information_schema.processlist
    WHERE USER = SUBSTRING_INDEX(CURRENT_USER(), '@', 1) AND ID <> CONNECTION_ID()";

#[derive(Deserialize)]
struct Fixture {
    host: String,
    port: u16,
    user: String,
    database: String,
    password: String,
    ca_file: PathBuf,
    wrong_ca_file: PathBuf,
    mysql: PathBuf,
    mysql_defaults_file: PathBuf,
}

impl Fixture {
    fn load() -> Self {
        let path = std::env::var_os("PANGROVA_MYSQL_TEST_CONFIG").expect("MySQL fixture config");
        let config = std::fs::read(path).expect("read MySQL fixture config");
        let fixture: Self = serde_json::from_slice(&config).expect("parse MySQL fixture config");
        assert!(fixture.host.parse::<IpAddr>().unwrap().is_loopback());
        fixture
    }

    fn spec(&self) -> ConnectionSpec {
        ConnectionSpec {
            host: self.host.clone(),
            port: self.port,
            user: self.user.clone(),
            database: self.database.clone(),
            tls: TlsMode::VerifyFull {
                ca_file: Some(self.ca_file.clone()),
            },
            connect_timeout: Duration::from_secs(5),
            query_timeout: Duration::from_secs(25),
        }
    }

    fn session(&self, spec: ConnectionSpec) -> DesktopSession {
        DesktopSession::mysql(spec, self.password.clone())
    }

    fn check_error<T>(&self, result: Result<T, CommandError>, code: &str) -> CommandError {
        let error = result
            .err()
            .expect("desktop command unexpectedly succeeded");
        assert!(
            !error.message.contains(&self.password),
            "credential in error"
        );
        assert!(
            !error.code.contains(&self.password),
            "credential in error code"
        );
        assert_eq!(error.code, code, "{}", error.message);
        error
    }

    async fn query(
        &self,
        session: &DesktopSession,
        sql: &str,
    ) -> Result<DesktopPreview, CommandError> {
        let id = session.start(sql.to_owned())?;
        session.finish(id).await
    }

    async fn read(&self, session: &DesktopSession, sql: &str) -> DesktopPreview {
        match self.query(session, sql).await {
            Ok(result) => {
                let bytes: usize = result
                    .rows
                    .iter()
                    .map(|row| serde_json::to_vec(&json!({"row": row})).unwrap().len() + 1)
                    .sum();
                assert_eq!(
                    result.row_bytes, bytes,
                    "normalized row frames include newline"
                );
                assert!(serde_json::to_vec(&result).unwrap().len() <= BYTE_LIMIT);
                result
            }
            Err(error) => {
                assert!(
                    !error.message.contains(&self.password),
                    "credential in error"
                );
                panic!(
                    "MySQL desktop command failed: {} ({})",
                    error.code, error.message
                );
            }
        }
    }

    async fn observe(&self, sql: &str) -> String {
        let mut client = Command::new(&self.mysql);
        client
            .arg(format!(
                "--defaults-file={}",
                self.mysql_defaults_file.display()
            ))
            .args([
                "--no-login-paths",
                "--batch",
                "--skip-column-names",
                "--raw",
                "--connect-timeout=2",
                "--execute",
                sql,
            ]);
        let out = tokio::task::spawn_blocking(move || client.output())
            .await
            .expect("observer task")
            .expect("start fixture mysql client");
        assert!(
            out.status.success(),
            "MySQL observer exited with {}",
            out.status
        );
        String::from_utf8(out.stdout).unwrap().trim().to_owned()
    }

    async fn wait_for_query(&self, marker: &str) -> u64 {
        // Match the SQL alias since MySQL can rewrite the statement text after preparing it.
        let sql = format!(
            "SELECT ID {OTHER_READER} AND LOWER(STATE) = 'user sleep' AND INFO LIKE '%{marker}%'"
        );
        timeout(Duration::from_secs(6), async {
            loop {
                let observed = self.observe(&sql).await;
                if !observed.is_empty() {
                    return observed.parse().expect("one running MySQL connection");
                }
                sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .expect("observe desktop SQL on its own MySQL connection")
    }

    async fn wait_for_zero(&self, predicate: &str) {
        let sql = format!("SELECT COUNT(*) {OTHER_READER} {predicate}");
        loop {
            if self.observe(&sql).await == "0" {
                return;
            }
            sleep(Duration::from_millis(50)).await;
        }
    }

    async fn assert_idle(&self) {
        timeout(Duration::from_secs(4), self.wait_for_zero(""))
            .await
            .expect("all run and control sessions must close");
    }
}

async fn read_orders(f: &Fixture, s: &DesktopSession) {
    // The fixture grants this account exactly USAGE and SELECT on orders, and requires TLS.
    let identity = f
        .read(
            s,
            "SELECT CURRENT_USER(), CAST(@@session.transaction_read_only AS UNSIGNED),
                              CAST(@@session.max_execution_time AS UNSIGNED), @@session.time_zone",
        )
        .await;
    assert_eq!(
        json!(identity.rows),
        json!([["fixture_reader@127.0.0.1", 1, 25000, "+00:00"]])
    );
    let orders = f
        .read(
            s,
            "SELECT id AS item, customer AS item, amount, memo FROM orders ORDER BY id",
        )
        .await;
    assert_eq!(orders.columns, ["item", "item", "amount", "memo"]);
    assert_eq!(
        json!(orders.rows),
        json!([
            [1, "Ada", "12.50", null],
            [2, "Lin", "9.75", "Tea"],
            [3, "Chen", "20.00", "Coffee"]
        ])
    );
    assert!(!orders.truncated);
    let timestamp = f.read(s, "SELECT booked_at FROM orders WHERE id = 1").await;
    assert_eq!(timestamp.columns, ["booked_at"]);
    assert_eq!(json!(timestamp.rows), json!([["2024-02-29T01:02:03.400Z"]]));
    let empty = f
        .read(
            s,
            "SELECT id AS item, amount AS item FROM orders WHERE id < 0",
        )
        .await;
    assert_eq!(empty.columns, ["item", "item"]);
    assert!(empty.rows.is_empty());
    assert!(!empty.truncated);
    assert_eq!(empty.row_bytes, 0);
}

async fn read_exact_scalars(f: &Fixture, s: &DesktopSession) {
    const DECIMAL: &str = "12345678901234567890123456789012345.123456789012345678901234567890";
    let sql = format!(
        "SELECT CAST('{DECIMAL}' AS DECIMAL(65,30)), CAST('1.2' AS DECIMAL(12,5)),
            CAST('18446744073709551615' AS UNSIGNED), CAST('9007199254740991' AS UNSIGNED),
            CAST('-9007199254740991' AS SIGNED), CAST('-9007199254740992' AS SIGNED),
            CAST('-26:02:03.000004' AS TIME(6)), CAST('-00:00:00.125' AS TIME(3)),
            CAST('48:02:03' AS TIME), CAST('2024-02-29' AS DATE),
            CAST('2024-02-29 01:02:03.400' AS DATETIME(3)), UNHEX('00ff'),
            CAST(1.25 AS FLOAT), CAST(2.5 AS DOUBLE)"
    );
    let exact = f.read(s, &sql).await;
    assert_eq!(
        json!(exact.rows),
        json!([[DECIMAL, "1.20000",
            "18446744073709551615", 9007199254740991_i64, -9007199254740991_i64, "-9007199254740992",
            "-26:02:03.000004", "-00:00:00.125", "48:02:03", "2024-02-29",
            "2024-02-29 01:02:03.400", {"base64": "AP8="}, 1.25, 2.5
        ]])
    );
    let text = f.read(s, "SELECT 'one; statement' AS label").await;
    assert_eq!(json!(text.rows), json!([["one; statement"]]));
    f.check_error(f.query(s, "SELECT 1; SELECT 2").await, "queryFailed");
    let unsupported = f.check_error(
        f.query(
            s,
            "SELECT id, JSON_OBJECT('private_sql_marker', id) FROM orders",
        )
        .await,
        "queryFailed",
    );
    assert!(
        unsupported.message.contains("Unsupported MySQL type"),
        "{}",
        unsupported.message
    );
    assert!(!unsupported.message.contains("private_sql_marker"));
}

async fn check_limits(f: &Fixture, s: &DesktopSession) {
    // Flush enough rows to the socket before the slow tail. The service must
    // stop the private query without asking the driver to drain that tail.
    let by_rows = timeout(
        Duration::from_secs(4),
        f.read(
            s,
            "WITH RECURSIVE nums(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nums WHERE n<750)
         SELECT IF(n < 735, n, n + SLEEP(12)), REPEAT('x',1000) FROM nums",
        ),
    )
    .await
    .expect("row-cap truncation before the slow tail");
    assert!(by_rows.truncated);
    assert_eq!(by_rows.rows.len(), 500);
    assert_eq!(by_rows.rows[0][0], json!(1));
    assert_eq!(by_rows.rows[499][0], json!(500));
    f.assert_idle().await;

    // CONVERT yields text even when the connection's character set is binary.
    let by_bytes = f
        .read(
            s,
            "SELECT REPEAT(CONVERT(UNHEX('c3a9') USING utf8mb4),270000) AS payload
        FROM orders ORDER BY id",
        )
        .await;
    assert!(by_bytes.truncated);
    assert_eq!(by_bytes.rows.len(), 1);
    let text = by_bytes.rows[0][0].as_str().expect("UTF-8 text");
    assert_eq!(text.len(), 540000);
    assert_eq!(text.chars().count(), 270000);
    f.assert_idle().await;

    // A single row frame fits, but its serialized desktop envelope crosses the cap.
    let envelope = f.read(s, "SELECT REPEAT('x',1048558) AS payload").await;
    assert!(envelope.truncated);
    assert!(envelope.rows.is_empty());
    assert_eq!(envelope.row_bytes, 0);
    f.assert_idle().await;
}

async fn check_tls_and_timeout(f: &Fixture) {
    // Establish that the mismatched hostname reaches this exact IPv4-only server.
    let peer = std::net::TcpStream::connect(("localhost", f.port))
        .expect("localhost reaches the private fixture port")
        .peer_addr()
        .expect("fixture peer address");
    assert_eq!(peer.ip(), f.host.parse::<IpAddr>().unwrap());
    assert_eq!(peer.port(), f.port);

    let mut wrong_name = f.spec();
    wrong_name.host = "localhost".into();
    let mut wrong_trust = f.spec();
    wrong_trust.tls = TlsMode::VerifyFull {
        ca_file: Some(f.wrong_ca_file.clone()),
    };
    for spec in [wrong_name, wrong_trust] {
        let session = f.session(spec);
        f.check_error(f.query(&session, "SELECT 1").await, "queryFailed");
        f.assert_idle().await;
    }

    let mut spec = f.spec();
    spec.query_timeout = Duration::from_secs(1);
    let session = f.session(spec);
    // With bare SLEEP, Oracle MySQL can report interruption as a successful row.
    let run = f.query(&session, "SELECT id FROM orders WHERE SLEEP(10)");
    let result = timeout(Duration::from_secs(6), run)
        .await
        .expect("query deadline");
    let err = f.check_error(result, "queryFailed");
    assert!(
        err.message.contains("timed out") || err.message.contains("3024"),
        "{}",
        err.message
    );
    f.assert_idle().await;
}

async fn interrupt(f: &Fixture, exit_host: bool) {
    let session = f.session(f.spec());
    let marker = if exit_host {
        "desktop_shutdown_probe"
    } else {
        "desktop_cancel_probe"
    };
    let id = session
        .start(format!("SELECT id AS {marker} FROM orders WHERE SLEEP(20)"))
        .unwrap();
    let (result, ()) = tokio::join!(biased;
        session.finish(id),
        async {
            let pid = f.wait_for_query(marker).await;
            f.check_error(session.start("SELECT 1".into()), "busy");
            let requested_at = Instant::now();
            let deadline = requested_at + Duration::from_secs(4);
            if exit_host {
                session.shutdown();
                f.check_error(session.start("SELECT 2".into()), "closed");
                timeout_at(deadline, session.shutdown_and_wait()).await.expect("drain on host exit");
            } else {
                session.cancel(id).expect("cancel the matching run");
            }
            timeout_at(deadline, f.wait_for_zero(&format!("AND ID={pid}")))
                .await.unwrap_or_else(|_| panic!("{marker}: MySQL connection {pid} remained after 4 seconds"));
            eprintln!("{marker}: MySQL connection {pid} disappeared after {:?}", requested_at.elapsed());
        }
    );
    f.check_error(result, "cancelled");
    f.assert_idle().await;
    if !exit_host {
        let next = session.start("SELECT 42".into()).unwrap();
        f.check_error(session.cancel(id), "unknownRun");
        assert_eq!(
            json!(session.finish(next).await.unwrap().rows),
            json!([[42]])
        );
        f.assert_idle().await;
    }
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires the verified-TLS Oracle MySQL fixture and --test-threads=1"]
async fn business_rows_and_exact_scalars() {
    let f = Fixture::load();
    let session = f.session(f.spec());
    read_orders(&f, &session).await;
    read_exact_scalars(&f, &session).await;
    f.assert_idle().await;
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires the verified-TLS Oracle MySQL fixture and --test-threads=1"]
async fn row_and_byte_limits() {
    let f = Fixture::load();
    let session = f.session(f.spec());
    check_limits(&f, &session).await;
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires the verified-TLS Oracle MySQL fixture and --test-threads=1"]
async fn verified_tls_and_query_deadline() {
    let f = Fixture::load();
    check_tls_and_timeout(&f).await;
}

#[tokio::test(flavor = "current_thread")]
#[ignore = "requires the verified-TLS Oracle MySQL fixture and --test-threads=1"]
async fn cancellation_and_host_shutdown_release_observed_connections() {
    let f = Fixture::load();
    f.assert_idle().await;
    for exit_host in [false, true] {
        timeout(Duration::from_secs(12), interrupt(&f, exit_host))
            .await
            .expect("desktop interruption and cleanup before natural query completion");
    }
}
