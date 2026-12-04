# Connect client architecture

Connect opens a database connection on the user's machine. The first entry point is a local Python command for one manually submitted read-only query. PostgreSQL and Oracle MySQL use their native drivers. The browser prototype uses its local data provider. The desktop host planned in [DESIGN.md](../../DESIGN.md) will implement this behavior with Rust drivers and OS credential storage.

A connection specifies an engine, host, port, database, user, TLS mode and optional CA file. Timeouts use seconds. A terminal prompt or explicitly requested password input on stdin supplies the password for one command. Configuration stays in memory.

Each connector exposes `open_reader(spec, password, sql)` as a context manager. It authenticates, starts a read-only transaction, yields ordered column names and an iterator of native row tuples, then releases the query and connection on every exit path. Supply a role with only the required read privileges. Verified TLS is the default. Cleartext testing requires an explicit numeric loopback address.

The CLI streams JSON Lines to stdout. A header contains ordered column names. Row records contain positional values so duplicate names and SQL null survive. Decimal and large integer values use lossless text, temporal values use text, and binary values use tagged base64. The final record reports rows emitted and whether a preview bound stopped output. Failure or interruption exits with a nonzero status.

One command owns one result stream. The CLI stops at its row or serialized row-byte budget. It may read one extra row to distinguish an exact limit from a partial result. Driver batches and an individual database value can exceed the serialized output budget in process memory.

Each engine requires a real disposable database, a non-admin reader and its own integration results. Acceptance covers ordered values, early close, query errors, timeouts, resource cleanup and CLI exit status. Verified TLS needs positive trust and hostname evidence. Pangrova HTTP/Flight, native desktop integration and Keychain have separate acceptance gates.

## Additional drivers

A trusted, locally installed Python distribution can register an `open_reader` implementation through its packaging metadata. The command loads only the selected extension. Built-in names are reserved. A custom driver requires an explicit `--port`.

```toml
[project.entry-points."pangrova_connect.readers"]
warehouse = "warehouse_driver:open_reader"
```

Use `pangrova-connect warehouse --host … --port … --database … --user … --sql …`. Each extension is responsible for verified TLS, honoring timeouts, preserving row order and enforcing read-only access with its database. Driver-specific live tests establish these guarantees.
