# Native Oracle MySQL previews

The Rust desktop service exposes `DesktopSession::mysql(spec, password)` for Oracle MySQL 8.4. A native host supplies the connection settings and password, starts one query with `start`, and awaits its result with `finish`. It can request cancellation by run ID or drain the session at shutdown. The PostgreSQL constructor and the WebView result fields stay compatible with the existing Workbench.

Use a TCP endpoint and a reader with SELECT on the intended tables. Verified TLS checks the server identity and trusts the system certificate authorities plus an optional CA file. An explicit plaintext configuration is limited to a numeric loopback address. The driver takes connection parameters separately, so passwords and arbitrary SQL stay out of connection URLs and diagnostics.

Each run opens one data connection, sets the session and transaction to read-only, sets the session time zone to UTC and prepares one statement. Preparation must report result columns before the service executes the statement. The result stream preserves ordinal column names and values, including repeated names, SQL NULLs and an empty result schema. The desktop result contains up to 500 rows and uses at most 1 MiB of encoded preview data. A separate 8 MiB MySQL packet ceiling bounds individual driver reads. A row beyond the packet ceiling can cause a driver error before preview truncation.

DECIMAL values use strings with the scale supplied by MySQL. Integer values outside JavaScript's safe integer range also use strings. Text uses UTF-8, binary strings use a tagged base64 value, dates use `YYYY-MM-DD`, and TIME preserves the sign, total hours and fractional seconds. DATETIME retains its calendar date and local time. TIMESTAMP is read in UTC. Other column types return a diagnostic with the ordinal column and MySQL type number. An explicit SQL cast can request a supported representation.

Early truncation, cancellation or an interrupted read can require one additional connection using the same credentials and TLS policy. The service checks the MySQL server UUID, asks that instance to terminate the data connection identified during the authenticated handshake, and polls the reader's own visible sessions until the ID disappears. This operation uses the reader’s privilege to stop its own connection. Reserve a second connection slot for the account. If the server cannot confirm cleanup within the deadline, the service returns an error. The server execution limit and client wall-clock deadline also bound query work. [MySQL connection termination](https://dev.mysql.com/doc/refman/8.4/en/kill.html)

## Live verification

From the repository root, point the fixture at an extracted Oracle MySQL Community 8.4 distribution. The fixture generates private credentials and an IP-only certificate, starts its own loopback instance and grants SELECT on its three-row orders table. The tests use the native desktop command methods and independently observe the reader’s sessions through the Oracle CLI.

```sh
python3 clients/rust/tests/run_mysql_fixture.py --mysql-basedir /path/to/mysql -- \
  cargo test --locked --manifest-path clients/rust/Cargo.toml --test mysql_desktop -- \
  --ignored --test-threads=1 --nocapture
```
