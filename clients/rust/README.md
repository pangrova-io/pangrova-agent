# Native PostgreSQL preview

This Rust crate opens a PostgreSQL connection from the client process. The `postgres-preview` example reads one manually submitted query and emits a bounded JSON Lines preview. Use a database account with SELECT privileges on the intended objects.

```sh
cd clients/rust
cargo build --locked --example postgres-preview
target/debug/examples/postgres-preview \
  --host db.example.org --port 5432 --database analytics --user report_reader \
  --ca-file /path/to/ca.pem --sql 'SELECT id, amount FROM sales ORDER BY id' \
  < /path/to/private-one-line-password-input
```

The default TLS mode verifies the certificate chain and host using OpenSSL's trusted roots. A CA file adds trust for a private issuer. The `disable` mode requires an explicitly supplied numeric loopback host. The example accepts one password line on redirected stdin and writes diagnostics to stderr.

## Reader contract v0.1

`read_preview` takes a connection specification, a separate password, one SQL statement, preview limits and a synchronous sink. A call owns a dedicated connection, starts a read-only transaction and reads one PostgreSQL portal in batches of up to 32 rows. Each sink call receives one complete UTF-8 JSON record ending in a newline. The caller emits the returned summary after success.

```jsonl
{"columns":["value","value"]}
{"row":[42,{"base64":"AP8="}]}
{"rows":1,"row_bytes":31,"truncated":false}
```

Columns and cells stay in ordinal order, including duplicate labels and null values. The library supports PostgreSQL boolean, smallint, integer, bigint, numeric/decimal, text, varchar, char and bytea. Bigints outside the JavaScript safe integer range use decimal strings. Numeric and decimal cells use JSON strings with the exact PostgreSQL value and display scale, including trailing zeros. PostgreSQL numeric special values use "NaN", "Infinity" and "-Infinity". The row byte budget applies to the entire encoded value. Bytea uses tagged base64. Other types return a column and type diagnostic before the header is emitted. An explicit SQL cast to text can request the server's textual representation of temporal data. A preview requires at least one output column. It accepts empty result sets with columns and rejects PostgreSQL zero-column SELECT.

The example defaults to 100 rows and 1 MiB of encoded row records. Limits range from 1 to 10,000 rows and 1 byte to 64 MiB. The byte count covers the full row records including final newlines. Column metadata and the summary have separate framing. If another row would exceed either limit, the reader stops before emitting it and reports truncation. The driver must receive an individual PostgreSQL row before its encoded size is known.

The client bounds connection establishment and query work separately and configures a server statement timeout. The sink provides synchronous backpressure and must return promptly for timely cancellation. A sink error stops output. Dropping the read future closes the dedicated connection and schedules a best-effort PostgreSQL cancellation with the original TLS policy and a two-second maximum. A live runtime is needed to deliver that request. A server-side timeout remains in force if cancellation cannot be delivered. On a query or output failure, consumers may have received partial rows and will not receive a success summary.

## Desktop integration proposal

A future Tauri host can hold credentials in native code and assign each read an opaque run ID. The proposed v1 IPC uses typed start/cancel commands and a bounded channel with explicit consumer acknowledgements for schema, batch and terminal frames. Desktop IPC, WebView rendering, Keychain storage and macOS packaging require separate native acceptance. The executable currently uses the JSONL interface above.

## Live verification

Cargo uses the committed lockfile. The integration fixture starts a disposable loopback PostgreSQL instance, generates a CA with an IP-only server certificate, and creates a SELECT-only reader plus an independent observer. The tests exercise the compiled example and check server session cleanup. A separate in-process test drops a read future during a running query and observes the original backend PID disappear while the Tokio runtime remains alive.

```sh
cargo test --locked --all-targets
cargo build --locked --example postgres-preview
python3 tests/run_postgres_fixture.py --pg-bindir /usr/lib/postgresql/16/bin -- \
  python3 tests/live_preview.py target/debug/examples/postgres-preview
python3 tests/run_postgres_fixture.py --pg-bindir /usr/lib/postgresql/16/bin -- \
  cargo test --locked --test drop_preview -- --ignored
```
