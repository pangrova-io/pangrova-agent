# Pangrova Studio

This repository, `pangrova-agent`, develops Pangrova Studio, a local-first SQL workbench for analysts and data engineers who need to inspect data their database role can read. **Connect** provides a working Python CLI and API for direct reads from PostgreSQL and Oracle MySQL. A Rust library and executable example provide bounded PostgreSQL previews. The **browser Workbench and Data Agent** let you try the intended editing, inspection and analysis workflow with local demo data. Neither native reader requires a Pangrova cluster.

## Why this project exists

Running a SELECT is often the easy part. To answer a question such as “Which orders make up this total?”, a person has to find the right table, use the right identity, preserve exact amounts and nulls, and decide whether the rows on screen are the whole result. When the next step moves from a database shell to a script or spreadsheet, those details are easy to lose. A row count without a truncation indicator, for example, can turn a sample into a misleading total.

The original Pangrova workflow adds another difficulty. A terminal or Java client submits distributed SQL to a Coordinator, while Arrow Flight delivers results through a single-use cursor. After a slow or interrupted submission, the user needs to know whether the query ran and whether its result can still be read. The [product design](DESIGN.md) describes how a future desktop host should track a query receipt separately from its result and share one result owner across the view and export. The database remains responsible for authenticating the role, enforcing its grants and executing SQL. The client establishes the connection, submits the user's query and controls how results are consumed and presented. The planned optional Pangrova connector adds Coordinator state, receipt recovery and Flight reads to that client boundary.

The repository began with a design for a Pangrova desktop client, followed by a browser workspace with a Data Agent. The design puts reusable clients ahead of the desktop and keeps the server runtime independent. Connect extends that approach to databases people already run. [Initial product design](https://github.com/pangrova-io/pangrova-agent/commit/7d772d105011098826f6d321bd1b3fa0cdc052f7) · [Browser workspace and Data Agent](https://github.com/pangrova-io/pangrova-agent/commit/870a144535fabf29411227b544f79a8f134ad5fe)

## What you can do today

### Inspect a sample with a real database account

For example, to inspect an orders table in MySQL, install the Python client in a Python 3.10+ virtual environment and submit one query. Replace the host, database, user and table with ones you are authorized to read.

```sh
python -m pip install './clients/python[postgresql,mysql]'
pangrova-connect mysql --host db.example.org --database sales --user report_reader \
  --sql 'SELECT id, amount FROM orders ORDER BY id LIMIT 100' \
  --max-rows 20 --max-bytes 65536
```

The command prompts for the password, verifies the server’s TLS certificate and hostname by default, and starts a read-only transaction. Use an account granted only the required read privileges. The SQL asks the database for up to 100 ordered rows. Independently, the client emits at most 20 rows and 65,536 bytes of UTF-8 row records. These limits apply to the output. A driver batch or an individual value can occupy more memory.

A script reading stdout gets an ordered column header, positional rows and, after successful connection cleanup, a final summary with `rows`, `row_bytes` and `truncated`. Duplicate column names keep their positions, SQL null survives, and decimals and large integers can retain their precision as text. Check the exit status and the final record before treating the sample as complete. A failed or interrupted query can already have emitted some rows. The summary counts the rows in this preview. Determining how many rows the database examined requires database-side diagnostics. [Python installation and examples](clients/python/README.md) · [Connection and result contract](clients/python/CONNECT.md)

The orders preview can tell an analyst whether the first returned rows contain a missing amount worth investigating. Twenty retained rows cannot establish the grand total. To answer that question, submit a separate authorized aggregate such as `SELECT SUM(amount) FROM orders` with the intended filters, and use the result of that query.

### Reuse the read in a script or service

A Python job can open the same reader as a context manager, inspect column names, consume native row tuples and stop as soon as it has enough data. Exiting the context releases the query and connection, including after an early break. Each database uses its own SQL dialect and authorization. A third engine can supply a trusted, locally installed reader through the documented entry point. Its driver needs its own live integration tests. [Driver extension contract](clients/python/CONNECT.md#additional-drivers)

A Rust tool that reads PostgreSQL can use the native preview library or run the `postgres-preview` example. The reader fetches from one read-only portal in batches and sends bounded JSON Lines to a sink. The Rust implementation reports an error for PostgreSQL types outside its documented set. Its example defaults to 100 rows and 1 MiB of encoded row records. [Rust reader contract, type support and example](clients/rust/README.md)

### Explore and explain a result in the browser

In Workbench, open a demo connection, run the sample SQL, inspect its state and retained rows, then download the preview as CSV or JSONL. History and saved queries let you return to the SQL. Dashboard import and export let you move widget definitions between workspaces. The browser uses simulated connections, receipts and profiles.

Choose **Ask Data Agent** on a finished query to explain the attached result. The local provider can refer to the SQL and its rows-read and rows-retained summary without opening a second preview. It can also generate a new analysis against demo data. This makes the distinction between an explanation of an existing result and a new query visible. Connecting that flow to an authorized live database, verifying evidence provenance and shipping the native desktop host each require their own acceptance tests.

## Run the browser workbench

Use Node.js 24.15 or a later 24.x release. From the repository root, run:

```sh
npm ci
npm run dev
```

Open `http://127.0.0.1:5173`, select Workbench and run the sample SQL to see query state and the result preview. The current browser stores workspace settings and drafts. Use the demo connections and sample data.

## Verification

```sh
npm test
npm run build
```

`npm test` runs the Vitest and jsdom tests. `npm run build` type-checks the TypeScript code and builds `dist/`. On pull requests and pushes to main, Studio CI also runs Chromium against the production build to verify query execution, CSV/JSONL downloads and receipt restoration. Run the same browser test locally with `npm run test:e2e`. See the [browser setup and test instructions](e2e/README.md).

## Module acceptance matrix

| Module | What can be verified today | Evidence required for production acceptance |
| --- | --- | --- |
| Multi-database Connect | The Python CLI and native PostgreSQL/MySQL drivers support read-only queries over TLS, incremental consumption, bounded JSONL previews and third-party drivers. The Rust reader provides bounded PostgreSQL previews for supported types. | Verify each supported database distribution and driver combination. Verify desktop connection handling separately in the native host. |
| Pangrova Python/Rust SDKs and shared contract | The [cross-language client contract](DESIGN.md#11-cross-language-client-contract) specifies the protocol and acceptance criteria. | Pin a matching server version and its Java DTOs or official contract fixtures. Compare states, errors, Arrow schemas and values under the same read-only identity. Verify installation, recovery, cancellation and draining. |
| Connections and metadata | Browser demo connections, object tree and SQL editor. | Establish an authenticated connection through the Rust client and macOS Keychain. Run SHOW and LIMIT 0 under the current role. |
| Query lifecycle | Simulated local submission, progress, cancellation and restart notices. | Verify real receipts, idempotent submission, draining after cancellation and restart recovery in Standalone and on a two-worker cluster. |
| Results, export and profiles | Table and JSON previews, demo profiles, and CSV/JSONL downloads of retained rows. | Share one Flight read. Verify types, million-row exports, Arrow IPC/Parquet, memory and disk limits, cancellation cleanup and actual query profiles. |
| Business Data Agent | An injectable streaming provider. The default provider produces structured answers from demo data. | Verify actual read-only queries, evidence provenance, context and row budgets, terminal states and cancellation. |
| Dashboards | Dashboards in browser storage and portable JSON files. | Verify stable IDs, file round trips, independent widget refresh under a read-only role, and isolation of query failures. |
| MCP, desktop and operations | MCP policy UI and decision tests, plus a browser build. | Verify rmcp transport and actual authorization, redaction, resource limits, the Tauri desktop app, Keychain, clean-machine installation and native end-to-end operation. |

See [Testing and acceptance](DESIGN.md#18-testing-and-acceptance) for the full scenarios and exit criteria.
