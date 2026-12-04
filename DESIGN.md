# Pangrova Agent product design, problem definition and delivery plan

- Document status: Draft for review
- Date: 2026-11-29
- Project directory: `pangrova-agent`
- Working product name: Pangrova Studio
- Initial platform: macOS
- Client delivery order: Python → Rust → Rust desktop
- Constraints: keep this project independent, prioritize the Python and Rust clients, and make no changes to the Pangrova server runtime.

---

## 2026-12-04 Multi-database client scope

Pangrova Studio supports multiple database engines. The first Python Connect client uses native PostgreSQL and Oracle MySQL drivers for local authentication, read-only queries and streaming results. Other databases can supply a locally installed driver. The [Connect design](clients/python/CONNECT.md) defines the interface and acceptance criteria. The native Rust PostgreSQL reader in this repository handles one read-only query through a bounded portal and returns a JSONL preview for supported types. The [Rust client guide](clients/rust/README.md) documents supported types, limits and the executable example. The browser Workbench and Data Agent currently run on local demo data. The Pangrova-specific HTTP/Flight, two-worker and Tauri desktop designs below are acceptance targets for the future Pangrova connector and graphical client.

## 0. Reader’s guide

The document covers:

1. How people use Pangrova today and why they need this product.
2. Where target users encounter problems in real workflows.
3. Why the proposed product differs from a general SQL GUI, BI tool or cluster console.
4. The first release’s scope, exclusions and user experience.
5. Why the Python and Rust clients come first.
6. The scope, contract, release process and acceptance criteria for each client.
7. How the Rust desktop app builds on the Rust client.
8. How to implement the architecture, data flow, security, releases and tests.
9. Delivery stages and the evidence required to accept each one.
10. How each scenario maps to a problem, capability, client interface and acceptance criterion.

Two decisions supersede the earlier proposal:

- Drop the desktop app’s direct dependency on the Java client.
- Deliver the Python and Rust clients first, then build the desktop product around the Rust client.

The Pangrova Coordinator, Query, Security and Metadata server runtimes stay as they are. Additions belong in the client SDKs, contract tests, release tooling and the `pangrova-agent` desktop project.

---

## 1. Executive summary

### 1.1 Product in one sentence

The proposed Pangrova Agent is a macOS desktop SQL workbench that uses the Rust client to connect to an existing Pangrova cluster, browse lakehouse data, run distributed SQL, inspect query execution, export results and use an AI agent on a controlled connection.

### 1.2 Problem to solve

Pangrova already has a CLI, JDBC and a Java HTTP SDK. It lacks:

- A native Python Arrow client.
- A native Rust Arrow Flight client.
- A complete desktop workbench.
- Consistent result ownership and export behavior.
- A supported MCP interface for end users.

Users piece together the workflow across a terminal, Java programs and one-off scripts. Pangrova Agent is intended to provide that workflow in one product.

### 1.3 Technical direction

1. Define the cross-language client contract and real-cluster tests.
2. Deliver the Python client.
3. Deliver the Rust client.
4. Build the desktop app with Tauri 2, React/TypeScript and a Rust core.
5. Route desktop access to Pangrova exclusively through the Rust client.
6. Do not introduce a Java sidecar.
7. Keep the server runtime unchanged.

### 1.4 Why deliver the clients first?

The Rust desktop app needs a verified protocol implementation. Building the Python and Rust clients first lets the team:

- Verify the HTTP control plane and Arrow Flight data plane independently.
- Establish stable DTOs, error models and lifecycle semantics.
- Test Java/Python/Rust behavior against the same cases.
- Identify authentication, TLS, idempotency, receipt recovery and single-consumer issues early.
- Keep desktop responsibilities focused on UI, policy, ResultOwner and the agent.
- Make the clients reusable throughout the Pangrova ecosystem.

### 1.5 First-release success criteria

- Python performs a real authenticated query and returns a PyArrow RecordBatchReader.
- Rust performs a real authenticated query and returns an Arrow RecordBatch stream.
- Both clients match the Java client’s behavior.
- Contract tests cover single-consumer results, idempotency, cancellation, recovery and error codes.
- The Rust desktop app completes UI → Coordinator → Worker → Flight → UI through the Rust client.
- A user runs their first query within five minutes.
- Large exports do not load the entire result into memory.
- Credentials remain in Keychain.
- End-to-end tests pass against a real two-worker cluster.

---

## 2. Background and motivation

### 2.1 Existing Pangrova interfaces

The main entry points are:

- CLI SQL shell.
- JDBC driver.
- Java HTTP SDK.
- REST catalog API.
- Documentation and examples.

The server repository has a `/ui` route and `/api/queries` and `/api/workers` endpoints. Its production classpath contains no web UI resources. The existing `webui/index.html` is a test fixture.

### 2.2 A typical workflow today

1. Open a terminal or Java program.
2. Configure the Coordinator, authentication, TLS, catalog and schema.
3. Run `SHOW`, `DESCRIBE` or `SELECT` with the CLI or ad hoc code.
4. Obtain a query ID and check the status manually.
5. Wait for results.
6. Handle the single-use Flight cursor.
7. Copy results to a file or a temporary script.
8. Look up audit or profile information separately when a query is slow.
9. Send SQL to a colleague who must configure their own connection.
10. Write an MCP server for agent use cases.

This workflow works, but the repeated setup is expensive for frequent users.

### 2.3 Main difficulties

- Repeated connection and session configuration.
- Slow object discovery.
- Poor visibility into distributed query state.
- Single-use Flight results that are difficult to coordinate.
- Large exports that require custom code.
- Disconnected steps when diagnosing slow queries.
- Query work that is hard to reuse.
- Few user-facing controls for agent access.
- No first-class SDK for Python or Rust users.

### 2.4 Why a desktop product?

- Store credentials in the system Keychain.
- Keep connections, history and files local.
- Run the MCP server directly.
- Work without a vendor cloud account.
- Extend existing Pangrova clusters without modifying them.
- Support long-running, interactive query sessions.

### 2.5 Why clients first?

The desktop app should consume a stable SDK. The following protocol responsibilities belong outside the UI:

- HTTP DTOs.
- Owner routing.
- Receipt recovery.
- Arrow Flight tickets.
- TLS/mTLS.
- Idempotency.
- Error classification.

Solving these once serves Python automation, Rust tools and the desktop app.

---

## 3. Target users and tasks

| User | Primary goal | Current friction | Product benefit |
|---|---|---|---|
| Pangrova evaluator | Validate SQL or a connector quickly | CLI/JDBC setup | First query in five minutes |
| Data engineer | Inspect tables, write SQL and export data | Switching tools | A continuous workflow |
| Analytics engineer | Explore data, save work and define metrics | Difficult metadata discovery and reuse | Object tree and dashboards |
| Platform engineer or DBA | Diagnose distributed queries | State and profiles are scattered | Lifecycle and diagnostic views |
| Python user | Access Arrow results programmatically | No official SDK | Streaming PyArrow client |
| Rust user | Integrate with high-performance applications | No official SDK | Native Rust client |
| Agent user | Let an agent query the lakehouse | Credential and authorization risks | Local MCP and read-only roles |

Core jobs to be done:

- Find a table when I do not know where the data lives.
- Submit SQL quickly and see the actual state.
- Browse and export large results safely.
- See where a slow query spent its time.
- Reuse SQL and dashboards.
- Use an agent without handing over database credentials.
- Understand that a disconnected query may still have been submitted.

---

## 4. Core scenarios

### 4.1 First-time Pangrova evaluation

An engineer has just received the address of a test cluster.

Today they must read the quickstart, start the CLI and configure the connection and catalog.

Target workflow:

1. Open the app.
2. Create a connection.
3. Enter the URL, authentication and TLS settings.
4. Test Connection displays DNS, TCP, TLS, authentication and health checks.
5. Enter a known catalog and schema.
6. Load the schemas and tables.
7. Run a sample query.
8. View the streaming result.

Acceptance: run the first query within five minutes with the existing server and without writing an ad hoc Java program.

### 4.2 Automated data access from Python

A data engineer needs to pass Pangrova query results directly to pandas, Polars or PyTorch.

Today they write HTTP/Flight scripts and manage state and cursors themselves.

Target workflow:

1. Run `pip install pangrova-client`.
2. Create a client.
3. Submit SQL.
4. Wait for the result.
5. Obtain a PyArrow RecordBatchReader.
6. Process batches as they arrive.
7. Cancel or close.

Acceptance: preserve types, stream without collecting the entire result into a Python list, and support synchronous and asynchronous entry points.

### 4.3 Rust service integration

A Rust application needs to query Pangrova and process Arrow data.

Without a Rust SDK, the application must wrap a Java sidecar or implement the protocol itself.

Target workflow:

1. Add the `pangrova-client` Cargo dependency.
2. Configure the endpoint, authentication and TLS.
3. Submit asynchronously.
4. Await status.
5. Obtain a `RecordBatch` stream.
6. Cancel or drop it.
7. Handle errors consistently.

Acceptance: run without a JVM, use Tokio and Arrow Flight, provide stable idempotency and pass real-cluster contract tests.

### 4.4 Daily lakehouse exploration

Choose a connection → expand a catalog and schema → open a table → inspect its structure → insert the qualified name → run SQL → save the query.

Product behavior:

- Use SQL `SHOW SCHEMAS/TABLES`.
- Use `SELECT * ... LIMIT 0` to get columns.
- Cache metadata.
- Run an actual query for a table preview.
- Mark results as unordered when there is no ORDER BY.

Acceptance: hide unauthorized objects, retain drafts across context switches and allow independent preview cancellation.

### 4.5 Queueing, execution and cancellation

Run → Accepted/Queued → Planning → Scheduling → Running → ResultStreaming → Finished.

Product behavior:

- Drive the UI from a state machine.
- Display Cancelling after the user selects Cancel.
- Wait for drained or terminal status.
- Read STREAM results during Running or Finishing.
- Avoid indefinite spinners.

Acceptance: match actual server state. CANCEL_ACCEPTED must not appear as completion.

### 4.6 Large result exports

Export → choose Arrow IPC/Parquet/JSONL/CSV → stream through the same ResultOwner → show progress and cancellation → publish atomically.

Acceptance:

- Export one million rows without loading the entire result onto the heap.
- Repeated clicks do not open a second cursor.
- Arrow IPC preserves schema and extensions.
- Protect CSV against formula injection.
- A cancelled partial file never appears as a successful export.

### 4.7 Slow-query diagnosis

Query completes → open Profile → inspect wall/CPU time → rows → memory/spill/shuffle → attempts and execution graph → save SQL.

Acceptance: users can view only their own profiles. Display unavailable data explicitly and never invent an examined-row count.

### 4.8 Production safeguards

Production indicator → read-only first release → confirmation for future writes → server-side RBAC authorization → audit by query ID.

Acceptance: server-side RBAC applies independently of the client. Local approval cannot confer server authorization.

### 4.9 Agent queries

Dedicated read-only connection → enable MCP → configure allowlist, caps and redaction → agent invokes tools → audit activity → stop when the app closes.

Acceptance: reject unauthenticated requests, invalid Origins and limit violations. Show in App returns no rows. No write tools are exposed. Prompt injection cannot change policy.

### 4.10 Dashboard sharing

Create a widget from a query → save `.dashboard.json` → commit to Git → colleague maps the connection alias → refresh widgets independently.

Acceptance: exclude credentials, produce deterministic diffs, use a read-only role and isolate individual widget failures.

### 4.11 Disconnection, timeout and restart

Submission times out → OutcomeUnknown → no automatic resubmission → user explicitly chooses a new query → recover receipt control state after restart.

Acceptance: avoid duplicate writes and automatic re-execution. A consumed result must not appear to have been recovered.

---

## 5. Problem definition and root causes

### 5.1 An SQL editor alone is insufficient

An editor alone leaves metadata, state, results, export, profiles, permissions and agent integration unresolved.

### 5.2 The existing APIs need application-level coordination

The core APIs exist and target developers. Users need an application to coordinate them and present a coherent workflow.

### 5.3 Separate control and data planes

HTTP handles submit/state/cancel/recovery. Arrow Flight carries results. Both the clients and the desktop app must coordinate the two paths.

### 5.4 Results are transient

Flight tickets have a limited lifetime. Once claimed, a cursor cannot be replayed. A single ResultOwner must manage it.

### 5.5 Metadata and authorization have different semantics

The REST catalog uses a fixed service identity. SQL SHOW has some permission gaps. The desktop app cannot infer read access from an object appearing in a listing.

### 5.6 The cross-language contract is incomplete

Java defines the full behavior. Python and Rust do not yet implement it. An independent protocol implementation in the desktop app would introduce a second source of truth.

### 5.7 Agents introduce a trust boundary

An agent may read and transmit data, be influenced by prompt injection, invoke many tools or request out-of-scope fields. Giving it an unrestricted SQL interface would leave these risks unaddressed.

### 5.8 Outside the first release

The first release excludes:

- Engine performance work.
- Worker scheduling.
- Connector write capabilities.
- Server-side multi-tenant management.
- A data governance platform.
- Fully automatic NL2SQL.

---

## 6. Product design decisions

### 6.1 SQL first

The intended users express their work in SQL. The first release focuses on writing SQL, completion, query state, results and diagnostics. A partial drag-and-drop query builder is outside its scope.

### 6.2 Read-only first release

Verify connections, metadata, state, results, exports and recovery first. Writes add approval, impact assessment, idempotency and connector capability checks and come later.

### 6.3 No inline cell editing

Pangrova DML requires distributed planning, worker execution and a fenced commit. Result rows have no stable identity for editing. Inline updates would imply guarantees the system cannot make.

### 6.4 Preserve the existing server

- Reuse existing APIs.
- Read metadata through SQL.
- Fetch profiles through a client-side HTTP adapter.
- Reduce or disable capabilities the client cannot implement reliably.
- Keep security enforcement on the server.

### 6.5 Python before Rust

Python validates the high-level API, PyArrow integration and real data types. Rust validates the lower-level protocol, Tokio, Arrow Flight and the desktop performance requirements. Shared contract fixtures keep their behavior consistent.

### 6.6 Tauri and Rust for the desktop

Once the Rust client is ready, the desktop app uses:

- A Tauri 2 native shell.
- A Rust core.
- A React/TypeScript WebView.
- Direct calls to the Rust SDK.
- An Arrow IPC binary channel.
- Local MCP through rmcp.

This design avoids a Java sidecar and a second protocol implementation in the UI.

### 6.7 A single ResultOwner

The server permits one consumer. The UI, export, dashboard widget and MCP Show-in-App must share the same owner for a query and its result.

### 6.8 Why Arrow IPC is a viable export target

The planned Rust client consumes Arrow Flight `RecordBatch` values directly, preserving the schema and extension types. Once the Flight client is implemented, the planned desktop app can write Arrow IPC. Enable Parquet after verifying its type mappings.

### 6.9 MCP comes later

MCP depends on a stable client facade, QuerySupervisor, ResultOwner, policy, audit and Keychain. Delivering the clients first separates protocol issues from agent and UI issues.

### 6.10 Security boundaries

- A client-side read-only setting cannot authorize access.
- SQL keyword classification cannot authorize access.
- Local audit records do not constitute compliance logs.
- Redaction cannot substitute for authorization.
- Server-side RBAC has final authority.
- Enforce read-only access with a server-side read-only role.

### 6.11 Product principles

1. The client presents the engine’s capabilities.
2. Report state accurately.
3. Assign one ResultOwner per query.
4. Preserve data types.
5. Keep sensitive capabilities disabled by default.
6. Explicitly disable unsupported capabilities.
7. Keep operations local by default.
8. Complete and verify each workflow before extending it.
9. Never simulate server capabilities as real.
10. Share the same core across the UI, MCP and dashboards.

---

## 7. Product scope and priorities

### 7.1 P0: clients

- Python synchronous and asynchronous clients.
- Rust asynchronous client.
- HTTP control plane.
- Arrow Flight result stream.
- Basic/Bearer authentication.
- TLS/mTLS.
- Stable idempotency.
- Owner routing and receipt recovery.
- Cancellation and draining.
- SQL metadata helpers.
- Profile helper.
- Consistent error model.
- Contract tests.
- Releases on PyPI and crates.io.

### 7.2 P1: read-only desktop

- Connections.
- Object tree.
- SQL editor.
- QuerySupervisor.
- ResultOwner.
- State, cancellation and recovery.
- Table, JSON and detail views.
- Saved queries and history.
- Arrow IPC/Parquet/JSONL/CSV.
- Profile.
- Keychain.

### 7.3 P2: dashboards

- `.dashboard.json` files.
- Widgets.
- Charts.
- Refresh.
- Git.
- Read-only roles.

### 7.4 P3: MCP Read

- rmcp.
- Blocked/Show in App/Read modes.
- Schema, query, explain and profile tools.
- Caps, redaction and audit.
- Loopback and stdio transports.
- Security tests.

### 7.5 Later work

- Selected DML operations.
- MCP Write.
- Team policies.
- SSH.
- Browser-based OAuth.
- Windows and Linux.

### 7.6 Non-goals

- Server runtime changes.
- An embedded engine.
- MongoDB document editing.
- A JavaScript shell.
- An aggregation pipeline.
- Direct result-set editing.
- Import, migration or synchronization.
- Cluster management.
- A built-in model.
- Multi-query transactions.

---

## 8. User experience

### 8.1 Information architecture

- Workbench: connections, object tree, SQL, results and Profile.
- Saved: named queries, history and files.
- Dashboards.
- Agent: MCP, permissions and audit.
- Settings/Diagnostics.

### 8.2 Main window

```text
┌─────────────┬──────────────────────────────────────┬──────────────┐
│ Sidebar     │ Toolbar / Connection / Environment  │ Inspector     │
│             ├──────────────────────────────────────┤              │
│ Connections │ SQL Editor                           │ Table Schema  │
│ Catalogs    │                                      │ Query State   │
│ Schemas     ├──────────────────────────────────────┤ Profile       │
│ Tables      │ Results: Table / JSON / Row Detail  │ Agent Context │
│ Saved       ├──────────────────────────────────────┤              │
│ Dashboards  │ Status Bar                           │              │
│ Agent       │                                      │              │
└─────────────┴──────────────────────────────────────┴──────────────┘
```

### 8.3 Connections

Group settings into basic information, authentication and networking. Test Connection displays each step. Store secrets in Keychain and only references in connection JSON.

### 8.4 Object tree

- The user configures catalogs.
- Load schemas and tables on demand.
- Isolate errors to the affected branch.
- Expose global search only when supported.
- Refresh explicitly.

### 8.5 Editor

- Multiple tabs.
- Draft recovery.
- Column completion.
- Persistent Run and Cancel controls.
- Saving does not execute SQL.
- Rerunning from history creates a new query.
- No multi-statement batch execution.
- Separate session property configuration.

### 8.6 Results

Show result kind, rows read and retained, elapsed time, truncation, query ID and export.

Views: Table, JSON, Row Detail, Error, Plan and Empty.

Sorting and filtering apply only to the retained preview. Label their scope explicitly.

### 8.7 Profile

Keep the profile with its query tab, SQL and query ID. Display attempts, timing, memory, I/O and the execution graph.

### 8.8 Export

Formats: Arrow IPC, Parquet, typed JSONL and CSV.

Display the path, overwrite policy, schema, permissions and disk information. Show streaming progress and support cancellation. A failed export must not leave a file that appears complete.

### 8.9 Dashboards

Use a grid layout, separate editing from execution, maintain independent widget state and keep the file format suitable for Git.

### 8.10 Agent

Expose connection permissions, MCP configuration and Activity/Audit. Before enabling the agent, tell users that data may reach the agent provider. The first release has no Write toggle.

### 8.11 Keyboard and accessibility

Provide keyboard actions for run, cancel, changing focus, switching views, save, history and closing tabs. Support VoiceOver labels and use more than color to indicate state.

---

## 9. Python client design

### 9.1 Distribution

- Proposed PyPI package name is `pangrova-client`.
- Pure Python implementation.
- PyArrow dependency.
- Python 3.10+ support.
- Synchronous and asynchronous APIs.
- Type annotations and documentation.
- Omit Rust extensions from the first release to keep builds simple.

### 9.2 Core API

```python
from pangrova import Client, QueryWait

client = Client(
    coordinator="https://pangrova.example.com",
    catalog="iceberg",
    schema="analytics",
    auth=ClientAuth.bearer(token),
)

query = client.submit(
    "SELECT * FROM events LIMIT 100",
    idempotency_key="stable-request-id",
)

status = query.wait(QueryWait.RESULT_OR_TERMINAL)
if status.has_result:
    with query.stream() as reader:
        for batch in reader:
            ...
```

The asynchronous version uses `AsyncClient` and an async iterator.

### 9.3 Capabilities

- Query submission, state, cancellation and recovery over HTTP.
- A stable Idempotency-Key.
- Basic and Bearer authentication.
- HTTPS trust configuration.
- TLS and mTLS for Flight.
- PyArrow Flight DoGet.
- RecordBatchReader.
- Cancellation and drop behavior.
- SQL metadata helpers.
- A Profile helper.
- Consistent error types.
- Synchronous and asynchronous operations.
- Connection pooling and timeouts.

### 9.4 Metadata

- `show_schemas(catalog)`.
- `show_tables(catalog, schema)`.
- `table_schema(catalog, schema, table)` uses `LIMIT 0`.
- The client does not wrap the REST catalog.
- Global catalog enumeration cannot serve as a production authorization list.

### 9.5 Result types

A directly returned PyArrow RecordBatchReader preserves these types.

- int64/uint64.
- decimal128/256.
- Timestamps and their time zones.
- Binary values.
- Lists, maps and structs.
- UUIDs.
- VECTOR extension values with an explicit mapping, or an explicit rejection if unsupported.

Keep results in Arrow by default to avoid losing types during conversion to pandas.

### 9.6 Idempotency and unknown outcomes

- Generate a stable key for each logical request.
- A network timeout transitions the submission to `SubmissionOutcomeUnknown`.
- Retrying with the same key returns the same query.
- Stop automatic retries after 10 minutes.
- Disable automatic retries for writes by default.

### 9.7 Error model

- `AuthenticationError`.
- `AuthorizationError`.
- `QueryRejectedError`.
- `QueryFailedError`.
- `SubmissionOutcomeUnknown`.
- `ResultExpiredError`.
- `ResultAlreadyClaimedError`.
- `TransportError`.
- `TlsError`.
- `ProtocolError`.

Errors retain the server error code, query ID and request ID without exposing credentials.

### 9.8 Tests

- Unit tests for DTOs, the state machine, retries and errors.
- Contract tests using the same fixtures as the Java client.
- Integration tests against real Standalone and Cluster deployments.
- Arrow schema round-trip tests.
- Cancellation tests for queued, running and streaming queries.
- Receipt recovery tests.
- TLS, mTLS and RBAC tests.
- Installation from a wheel.

### 9.9 Python acceptance criteria

- The package runs after `pip install`.
- A real SELECT returns a RecordBatchReader.
- The client streams results without collecting all rows into a list.
- Cancellation and draining behave correctly.
- Results preserve their types.
- Behavior matches the Java and Rust contracts.
- Documentation and examples are complete.

---

## 10. Rust client design

### 10.1 Distribution

- Proposed crates.io package name is `pangrova-client`.
- Asynchronous API by default.
- Tokio.
- reqwest.
- tonic/arrow-flight.
- Arrow RecordBatch.
- DTOs using serde.
- Feature flags for tls, mtls and native-roots.
- No JVM or Java sidecar.

### 10.2 Core API

```rust
use pangrova_client::{Client, ClientConfig, WaitTarget};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let client = Client::new(ClientConfig {
        coordinator: "https://pangrova.example.com".into(),
        catalog: Some("iceberg".into()),
        schema: Some("analytics".into()),
        ..Default::default()
    }).await?;

    let query = client.submit(
        "SELECT * FROM events LIMIT 100",
        Default::default(),
        Some("stable-request-id".into()),
    ).await?;

    query.wait(WaitTarget::ResultOrTerminal).await?;
    let mut stream = query.stream().await?;
    while let Some(batch) = stream.try_next().await? {
        // RecordBatch
    }
    Ok(())
}
```

### 10.3 Modules

```text
pangrova-client/
├── config/
├── auth/
├── tls/
├── http/
├── query/
├── flight/
├── metadata/
├── profile/
├── error/
└── tests/
```

### 10.4 Capabilities

- HTTP control plane.
- Stable idempotency.
- Owner routing.
- Receipt recovery.
- Cancellation and draining.
- Arrow Flight DoGet.
- RecordBatch streams.
- TLS/mTLS.
- SQL metadata helpers.
- A Profile helper.
- Multiple endpoints.
- Timeouts and backpressure.
- Consistent errors.

### 10.5 Flight implementation

- Use the `arrow-flight` crate.
- Treat tickets as opaque bytes and pass them through without decoding.
- Read the `DoGet` stream.
- Obtain the schema from Flight.
- Map call cancellation to drop/cancel.
- Set a per-batch idle timeout.
- Limit allocator memory use.
- Configure TLS trust roots and mTLS independently.

### 10.6 Error model

Rust defines the following typed error variants.

- `Unauthenticated`.
- `Forbidden`.
- `NotFound`.
- `IdempotencyConflict`.
- `SubmissionOutcomeUnknown`.
- `QueryFailed`.
- `ResultExpired`.
- `ResultAlreadyClaimed`.
- `Transport`.
- `Tls`.
- `Protocol`.

Preserve the error source chain, query ID, request ID and retryable flag.

### 10.7 Tests

- Rust unit and property tests.
- Contract fixtures.
- Real-cluster tests.
- TLS/mTLS.
- Arrow types.
- Cancellation.
- Recovery.
- Memory use and backpressure.
- Cargo packaging.
- Documentation tests.

### 10.8 Rust acceptance criteria

- The crate works as a Cargo dependency.
- The client runs without a JVM.
- A real SELECT returns RecordBatch values.
- Behavior matches Java and Python.
- Single-consumer semantics are explicit.
- Drop and cancellation behave correctly.
- Idempotency is stable.
- The macOS universal build passes.
- Documentation and examples are complete.

---

## 11. Cross-language client contract

### 11.1 Sources of the shared contract

Use the existing Java DTOs and observed server behavior as the baseline for all three languages. Preserve the server source and derive the following shared artifacts.

- JSON fixtures.
- Arrow schema fixtures.
- Error fixtures.
- State transition fixtures.
- OpenAPI-style documentation.
- A compatibility matrix.

### 11.2 Control plane contract

- `POST /v1/query/submit`.
- `GET /v1/query/{id}/state`.
- `GET /v1/query/{id}/receipt-recovery`.
- `POST /v1/query/{id}/cancel`.
- `GET /v1/query/profile/{id}/json`.
- `GET /v1/health`.
- `GET /v1/server/info`.

### 11.3 Request contract

- SQL.
- Session properties.
- Idempotency-Key.
- Observer UUID.
- Owner route ticket.
- Authentication header.
- TLS configuration.

### 11.4 Response contract

- Query ID.
- Canonical state.
- Result disposition.
- Result endpoint.
- Column names, which may be empty.
- Owner endpoint.
- Error code and detail.
- Drained status.
- Version.

### 11.5 Result contract

- A single consumer.
- Forward-only reads.
- No replay after claim.
- The schema comes from Flight.
- Tickets are opaque.
- Retention is limited.
- Dropping a stream does not cancel the query on the server.
- After the server accepts cancellation, continue to check whether the query has drained.

### 11.6 Conformance tests

Conformance tests compare the following behavior using the same SQL, cluster and permissions.

- Query ID behavior in Java, Python and Rust.
- State sequences.
- Error codes.
- Arrow schemas.
- Row values.
- Cancellation outcomes.
- Idempotent replay.
- Recovery.
- TLS failures.

### 11.7 Version policy

- Client major and minor versions.
- Minimum server version.
- Arrow/Flight protocol versions.
- A compatibility matrix.
- No automatic downgrade.
- Advertise new features through capability discovery or the documentation.

---

## 12. Rust desktop architecture

### 12.1 Technology stack

- Tauri 2.
- Rust core.
- React/TypeScript.
- The `pangrova-client` Rust crate.
- Arrow IPC channel.
- rmcp.
- macOS Keychain.
- Local SQLite.
- Tauri signing, notarization and updating.

### 12.2 Architecture diagram

```text
Pangrova Agent.app
├── WKWebView
│   └── React UI
│       ├── Connection
│       ├── Explorer
│       ├── SQL Editor
│       ├── Result Grid
│       ├── Profile
│       ├── Export
│       ├── Dashboard
│       └── Agent
├── Tauri Rust Core
│   ├── Pangrova Rust Client
│   ├── QuerySupervisor
│   ├── ResultOwner
│   ├── MetadataProvider
│   ├── ExportWriter
│   ├── PolicyEngine
│   ├── Keychain
│   └── LocalStore
├── MCP Host
│   └── rmcp Server
└── Pangrova Cluster
    ├── HTTPS control plane
    └── Arrow Flight result plane
```

### 12.3 Project structure

```text
pangrova-agent/
├── src/                         # React UI
├── src-tauri/
│   ├── src/
│   │   ├── client/              # Rust client facade
│   │   ├── query/               # QuerySupervisor
│   │   ├── result/              # ResultOwner
│   │   ├── metadata/
│   │   ├── export/
│   │   ├── policy/
│   │   ├── storage/
│   │   ├── dashboard/
│   │   └── mcp/
│   ├── capabilities/
│   └── tauri.conf.json
├── contracts/
├── tests/
└── DESIGN.md
```

### 12.4 Threading model

- Tauri Core manages global state.
- Tokio runs HTTP and Flight operations.
- A single ResultOwner task consumes the stream.
- The channel sends Arrow IPC data as an `ArrayBuffer`.
- Credentials stay outside the UI.
- On exit, shut down MCP, then ResultOwner, then the client.

### 12.5 IPC

- Send control operations through typed Tauri commands.
- Send results through `Channel<ArrayBuffer>`.
- Arrow IPC frames carry schema, batch, end and error messages.
- Implement credit-based flow control and backpressure at the application layer.
- Keep large result transfers out of JSON arrays.
- The WebView has no direct access to Keychain.

### 12.6 Security

- Minimize capabilities.
- Apply a content security policy (CSP).
- Exclude remote scripts.
- Exclude generic shell commands.
- Validate file paths in Rust.
- Restrict MCP to loopback and use a token.
- Keep Keychain access in the core.
- Require user authorization for export paths.

---

## 13. Detailed technical design

### 13.1 Connections and credentials

A saved connection contains the URL, endpoints, default catalog and schema, time zone and locale, authentication type, TLS settings, environment, client read-only setting and Keychain references.

Keychain stores passwords, Bearer tokens, private keys and their passphrases.

Test Connection reports the DNS, TCP, TLS, authentication and health stages separately.

### 13.2 Metadata

- Users configure catalogs.
- Use SHOW SCHEMAS/TABLES.
- Obtain columns with LIMIT 0.
- Apply a cache TTL.
- Support refresh of individual items.
- Exclude global search.
- Surface permission errors explicitly. An error must not appear as an empty result.

### 13.3 Editor

- Multiple tabs.
- Drafts.
- Completion.
- Syntax highlighting.
- Basic formatting.
- Run and Cancel.
- Saved queries and history.
- Session properties.
- No emulation of SET.
- No execution of multi-statement batches.

### 13.4 QuerySupervisor

```text
Draft → Submitting → Accepted → Queued → Planning → Scheduling
      → Running → ResultStreaming → Finished

Submitting → OutcomeUnknown
Running → Cancelling → Cancelled
Any nonterminal → Failed
```

The supervisor follows these lifecycle rules.

- The Rust client uses a stable idempotency key.
- Do not immediately rerun a submission in OutcomeUnknown.
- Wait for RESULT_OR_TERMINAL.
- A STREAM result can be read during Running or Finishing.
- Continue observing state after CANCEL_ACCEPTED.
- Persist the receipt.
- Restore control state on recovery. Already consumed results cannot be restored.

### 13.5 ResultOwner

- Open the Flight stream in one place.
- Read the Arrow schema.
- Consume RecordBatch values in a single task.
- Broadcast the preview.
- Write to one export sink.
- Maintain a window of retained data.
- Track rows, bytes and elapsed time.
- Clean up on close.

The preview has the following behavior.

- Retain N rows/batches by default.
- Indicate truncation explicitly.
- Page locally.
- Avoid rerunning the query.
- Enforce a memory limit.

The export path has the following behavior.

- Write Arrow IPC and Parquet directly.
- Support JSONL and CSV.
- Allow cancellation.
- Commit the output atomically.
- Clean up temporary files.

### 13.6 Export

| Format | Fidelity | Use |
|---|---|---|
| Arrow IPC | High. Preserves schema and extensions. | Preferred format |
| Parquet | High. Type mappings require verification. | Data science |
| Typed JSONL | High, with a schema sidecar. | General interchange |
| CSV | Text-level fidelity | Excel and simple consumers |

CSV enables formula protection by default. The format does not guarantee lossless export.

### 13.7 Profile

The proposed Rust client exposes `profile(query_id)` over the JSON Profile endpoint. The desktop app displays attempts, timing, memory, I/O and the execution graph. The view works without an SVG flame graph.

### 13.8 Writes

The first release disables writes. Later releases may support selected INSERT, UPDATE and DELETE operations. Show the complete SQL for confirmation and require confirmation for every production write. Display unknown impact explicitly. Bind each approval to the SQL hash, connection, principal and expiry. Server-side RBAC makes the final authorization decision. DDL, MERGE and OVERWRITE come later.

### 13.9 Dashboards

- Use `.dashboard.json`.
- Reference the connection by alias.
- Exclude credentials.
- Keep IDs and ordering stable.
- Omit timestamps.
- Use static SQL.
- Give each widget an independent query.
- Use a read-only role.
- Treat imports as untrusted.

### 13.10 MCP

- Use rmcp.
- Disable MCP by default.
- Support stdio or loopback HTTP.
- Choose a random port.
- Use a fresh token each round.
- Check Host and Origin.
- Provide Blocked, Show in App and Read modes.
- Provide schema, query, explain and profile tools.
- Enforce caps, apply redaction and audit activity.
- Exclude write tools.
- Treat data as untrusted.

### 13.11 Core data models

```rust
struct ConnectionSpec {
    id: ConnectionId,
    display_name: String,
    coordinator_urls: Vec<String>,
    default_catalog: Option<String>,
    default_schema: Option<String>,
    auth_type: AuthType,
    control_tls: ControlTlsConfig,
    result_tls: ResultTlsConfig,
    environment: Environment,
    client_read_only: bool,
    keychain_refs: KeychainRefs,
}

struct QueryHandle {
    local_request_id: String,
    connection_id: ConnectionId,
    sql: String,
    session_properties: HashMap<String, String>,
    receipt: Option<SubmitQueryResponse>,
    state: QueryState,
    result_state: ResultState,
}

struct ResultSummary {
    kind: ResultKind,
    schema: SchemaRef,
    rows_read: u64,
    rows_retained: u64,
    preview_truncated: bool,
    elapsed: Duration,
    error: Option<ErrorDetail>,
}

struct AgentPolicy {
    connection_id: ConnectionId,
    access: AgentAccess,
    allowed_catalogs: HashSet<String>,
    allowed_schemas: HashSet<String>,
    max_rows: u64,
    max_bytes: u64,
    timeout: Duration,
    redacted_field_patterns: Vec<String>,
}
```

---

## 14. Security and privacy

### 14.1 Boundaries

- Server-side RBAC has final authority.
- Client policies prevent mistakes and limit agent access.
- Keychain stores credentials.
- The MCP token is for the local server only.
- Local auditing does not provide a compliance log.
- Authorization is required even when data is redacted.

### 14.2 Threats and mitigations

| Threat | Mitigation |
|---|---|
| Accidental SQL writes | Read-only first release, Production indicator and confirmation for future writes |
| Agent access beyond its permissions | Read-only role, allowlist and caps |
| Credential disclosure | Keychain, redacted logs and credentials private to the core |
| Unauthorized MCP access | Disabled by default, loopback binding, token and Origin validation |
| Malicious dashboard file | Read-only role, schema validation and size limits |
| CSV formula injection | Formula protection |
| Prompt injection | Data cannot influence authorization decisions |
| Temporary file disclosure | Mode 0600, cleanup and atomic writes |

### 14.3 Privacy

- No account required.
- No analytics tracking.
- No advertising.
- Users initiate diagnostics.
- Redact diagnostic bundles.
- MCP data may reach the agent provider.
- Inform users that local SQL and dashboard files may contain plaintext data.

---

## 15. Client and desktop releases

### 15.1 Python

- PyPI wheel.
- Python 3.10+.
- PyArrow version matrix.
- Source distribution (sdist).
- API documentation.
- Examples.
- Changelog.

### 15.2 Rust

- crates.io.
- Semantic versioning.
- Feature flags.
- docs.rs.
- Examples.
- Minimum supported Rust version (MSRV).
- Verify with cargo package.
- Changelog.

### 15.3 Desktop

- Universal Tauri bundle.
- Developer ID.
- Hardened runtime.
- Notarization.
- DMG and SHA-256 checksum.
- Signed updater.
- Installation and upgrade on a clean machine.
- Mac App Store distribution in a later phase.

### 15.4 Compatibility matrix

- Python client version.
- Rust client version.
- Java client version.
- Minimum and maximum verified Coordinator versions.
- Arrow/Flight versions.
- Authentication and TLS.
- Connector.
- Known limitations.

---

## 16. Product rollout

### 16.1 Initial users

- Mac-based teams that already run Pangrova.
- Data engineers who run SQL daily.
- Platform engineers who diagnose distributed queries.
- Early adopters in the Python and Rust ecosystems.

### 16.2 Onboarding

1. Explain local-first operation on the welcome screen.
2. Create a connection using New Connection.
3. Run Test Connection.
4. Enter a catalog and schema.
5. Open a sample query.
6. Run the first query.
7. Save it.
8. Optionally enable the agent.

### 16.3 Examples

- Standalone.
- SELECT.
- SHOW.
- LIMIT 0.
- EXPLAIN.
- Profile.
- Export.
- Python and Rust code.

Label sample data as sample.

### 16.4 Distribution

Phase one: GitHub Releases, Pangrova documentation, the project website, blog posts, demos and early users.

Phase two: Mac App Store, automatic updates, localization and team templates.

### 16.5 Metrics

| Metric | Target |
|---|---|
| Time to first query | Median under 5 minutes |
| Python/Rust installation success rate | Installation outcomes can be diagnosed |
| Contract conformance | 100% of defined cases |
| Query state visibility | Every non-terminal state |
| Export completion rate | Each failure has a reason |
| Profile usage | Validate its diagnostic value |
| MCP enablement rate | Validate the agent use case |
| Credential incidents | 0 |
| Unauthorized access incidents | 0 |

### 16.6 Feedback

- Diagnostic bundles.
- GitHub issues.
- User interviews.
- Release notes.
- Roadmap.
- End-to-end reports.
- Capability matrix.

### 16.7 Business model

The proposal is to make the core clients and desktop app free and open source. Future paid capabilities could include team policies, centralized auditing, SSO, cloud synchronization, scheduled refresh and enterprise support. Basic security features should remain free.

---

## 17. Implementation roadmap

### C0: cross-language contract

Estimated time: 1 week.

- Baseline Java DTOs.
- JSON, Arrow, error and state fixtures.
- Real-cluster test plan.
- Version matrix.
- API documentation.

Exit criterion: Python and Rust implementations share a single verifiable contract.

### C1: Python client

Estimated time: 4–6 weeks.

- Synchronous and asynchronous interfaces.
- HTTP/Flight.
- Authentication and TLS.
- Idempotency, recovery and cancellation.
- Metadata and profiles.
- RecordBatchReader.
- Tests, documentation and wheel.

Exit criterion: real-cluster contract tests pass and the PyPI candidate package installs.

### C2: Rust client

Estimated time: 5–7 weeks.

- Tokio/reqwest/arrow-flight.
- DTOs and errors.
- Idempotency, recovery and cancellation.
- RecordBatch stream.
- TLS and mTLS.
- Metadata and profiles.
- Tests, documentation and crate.

Exit criterion: real-cluster contract tests pass, the Cargo package is publishable and the macOS universal build succeeds.

C1 and C2 can partially overlap after C0.

### C3: client releases and compatibility testing

Estimated time: 2 weeks.

- PyPI and crates.io.
- Java/Python/Rust conformance report.
- Examples.
- Compatibility matrix.
- Security audit.

Exit criterion: all three clients share the same behavioral baseline.

### D0: end-to-end Rust desktop prototype

Estimated time: 2 weeks.

- Tauri skeleton.
- Rust client integration.
- Keychain.
- One SELECT.
- Arrow channel.
- Cancellation.
- Minimal export.
- macOS package.

Exit criterion: complete UI → Rust client → Coordinator → Worker → Flight → UI with the existing server.

### D1: read-only alpha

Estimated time: 6–8 weeks.

- Connections.
- Object tree.
- Editor.
- QuerySupervisor.
- ResultOwner.
- Results.
- Saved queries and history.
- Export.
- Profile.
- Error recovery.

Exit criterion: pass two-worker end-to-end tests, enforce metadata authorization, export one million rows and preserve data types.

### D2: usability and diagnostics

Estimated time: 3–4 weeks.

- Execution graph.
- Tabs and drafts.
- Column layout.
- Formatting.
- Accessibility.
- Performance.
- Diagnostic bundles.

### D3: dashboards

Estimated time: 4 weeks.

- Files.
- Widgets.
- Charts.
- Refresh.
- Git.
- Read-only roles.

### D4: MCP Read

Estimated time: 4–6 weeks.

- rmcp.
- stdio and loopback.
- Schema, query, explain and profile tools.
- Show in App.
- Policy, redaction and audit.
- Security tests.

### D5: release

Estimated time: 4 weeks.

- Signing and notarization.
- Updater.
- Clean-machine testing.
- Documentation and website.
- Compatibility matrix.
- End-to-end and performance reports.

Overall estimates: 8–12 weeks for the clients and 20–28 weeks for the desktop. With overlapping work, the estimate is 6–9 months for a team of 3–4.

---

## 18. Testing and acceptance

### 18.1 Python

- DTOs, state, retries and errors.
- PyArrow Flight.
- RecordBatchReader.
- TLS/mTLS.
- Cancellation.
- Recovery.
- Data types.
- Wheel.

### 18.2 Rust

- Unit and property tests.
- arrow-flight.
- serde.
- Errors.
- TLS/mTLS.
- Cancellation.
- Recovery.
- Memory use and backpressure.
- Cargo packaging and documentation.

### 18.3 Cross-language conformance

Use the same cluster, SQL and permissions to compare:

- Query ID.
- State.
- Error.
- Schema.
- Row values.
- Cancellation.
- Idempotency.
- Recovery.
- TLS.

### 18.4 Desktop end-to-end tests

- Standalone.
- Two workers.
- A real Native deployment.
- Connector.
- PostgreSQL.
- RBAC.
- Fault injection.

Cover:

- UI → Rust client → HTTP → Worker → Flight → UI.
- Running/Finishing.
- Cancellation and draining.
- Restart.
- Single result stream.
- Shared export.
- Permissions.
- Profile.
- Disconnection.

### 18.5 MCP

- Unauthenticated requests.
- Origin.
- Blocked mode.
- Show in App.
- Caps.
- Redaction canary.
- Absence of write tools.
- App shutdown.
- Audit.
- Prompt injection.

### 18.6 Performance

- Python/Rust streaming throughput.
- Desktop cold start.
- Initial display of 1,000 rows.
- Export of one million rows.
- Memory and disk limits.
- Responsive UI during processing.

### 18.7 Release

- Wheel and crate.
- Universal app.
- Signing and notarization.
- Installation and upgrade.
- Documentation.
- End-to-end tests.
- Performance report.

---

## 19. Scenario-to-acceptance traceability matrix

| Scenario | Problem | Capability | Implementation support | Acceptance |
|---|---|---|---|---|
| First evaluation | Setup cost | Guided connection | Health check/client | 5 minutes |
| Python data access | No SDK | Python RecordBatchReader | PyArrow Flight | Streaming type fidelity |
| Rust integration | No SDK | Rust RecordBatch | arrow-flight | No JVM, contract tests pass |
| Daily exploration | Metadata discovery | Object tree | SQL SHOW/LIMIT 0 | Respects authorization |
| Queued/running query | Opaque state | State machine | Await/cancel | Correct drained status |
| Large export | Memory use and single-use stream | ResultOwner | Arrow stream | One million rows |
| Slow query | Scattered diagnostics | Profile | JSON adapter | Graph and timing |
| Production safeguards | Accidental writes | Read-only mode and confirmation | Client and RBAC | RBAC still applies when the client is bypassed |
| Agent | Credentials and permissions | MCP | rmcp/client facade | Reject unauthorized and over-limit requests |
| Dashboard | Hard-to-reuse work | Local JSON | Widget query | Credential-free, reviewable diff |
| Disconnection | Duplicate submission | OutcomeUnknown | Idempotency and recovery | No duplicate submission |

---

## 20. Risks and open questions

### 20.1 Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Python/Rust Flight interoperability | Client delays | Real interoperability trial in C0 |
| Differences in Arrow type mapping | Data loss | Cross-language schema fixtures |
| Multiple consumers of one result stream | Data loss | ResultOwner |
| REST catalog permissions | Unauthorized access | SQL metadata |
| Client-side SQL classification | Security risk | Use a read-only role and keep classification out of authorization |
| Tauri large-table performance | Poor user experience | Early benchmarks and virtualization |
| Data leaving via MCP | Privacy risk | Disabled by default, user notice and least privilege |
| Tampering with local audit records | Incorrect compliance conclusions | Document their role as a personal tool |
| Missing release tooling | Distribution blocked | Dedicated release work in C3 |
| Scope growth | Delays | Deliver clients first, then work in phases |

### 20.2 Open questions

1. Product name.
2. Python package name and Rust crate name.
3. Whether to release the clients to public registries first.
4. Whether synchronous and asynchronous Python interfaces ship together.
5. Rust MSRV and Arrow version.
6. Whether universal builds will support Intel Macs.
7. Whether MCP requires a read-only role.
8. Whether dashboards require a read-only role.
9. Apple Developer infrastructure.
10. Initial pilot users.

---

## 21. Design decision changes

| Earlier proposal | Current decision | Reason |
|---|---|---|
| Desktop depends directly on the Java client | Dropped | Deliver Python and Rust clients first, as requested |
| Compose Desktop | Dropped | Adopt the Rust design |
| Tauri + Rust implements its own protocol | Dropped | Deliver the supported Rust client first |
| Java sidecar | Dropped | Unnecessary |
| JSONL/CSV only in the first release | Expanded | Rust can write Arrow IPC/Parquet directly |
| Java MCP SDK | Dropped | Use rmcp |
| Modify the server | Dropped | Keep the server runtime unchanged |
| REST catalog object tree | Dropped | SQL SHOW + LIMIT 0 |
| Automatic submission retry | Disabled by default | Stable idempotency and explicit unknown outcomes |
| Rerun SQL for pagination | Prohibited | Single-consumer results |
| MCP Write in v1 | Deferred | No server-side approval or audit contract |

---

## 22. References and code evidence

### Pangrova source code

- `pangrova-client/pangrova-client-http/src/main/java/org/pangrova/client/http/PangrovaRestClient.java`
- `pangrova-client/pangrova-client-http/src/main/java/org/pangrova/client/http/QueryExecution.java`
- `pangrova-transport/pangrova-transport-client/src/main/java/org/pangrova/transport/client/ResultCursor.java`
- `pangrova-transport/pangrova-transport-client/src/main/java/org/pangrova/transport/client/FlightResultFetcher.java`
- `pangrova-transport/pangrova-transport-client/src/main/java/org/pangrova/transport/client/ColumnDescriptor.java`
- `pangrova-transport/pangrova-transport-client/src/main/java/org/pangrova/transport/client/ArrowBatchDecoder.java`
- `pangrova-server/pangrova-server-coordinator/src/main/java/org/pangrova/server/coordinator/http/endpoint/QueryResource.java`
- `pangrova-server/pangrova-server-coordinator/src/main/java/org/pangrova/server/coordinator/http/endpoint/catalog/CatalogRestOperations.java`
- `pangrova-coordination/pangrova-coordination-control/src/main/java/org/pangrova/coordinator/query/statement/ShowDescribeExecutor.java`
- `pangrova-query/src/main/java/org/pangrova/query/profiling/QueryProfileService.java`
- `pangrova-query/src/main/java/org/pangrova/query/api/journal/QueryAcceptance.java`
- `pangrova-worker/src/main/java/org/pangrova/worker/result/ResultReadTickets.java`
- `docs/getting-started/roadmap.md`
- `docs/indexing/index-ddl.md`
- `docs/sql-reference/session.md`
- `docs/getting-started/connectors/index.md`

### External references

- Tallhorn home: https://tallhorn.app/
- Tallhorn AI/MCP: https://tallhorn.app/features/ai-agents/
- Tallhorn dashboards: https://tallhorn.app/features/dashboards/
- PyArrow Flight: https://arrow.apache.org/docs/python/flight.html
- Arrow Flight for Rust: https://docs.rs/arrow-flight/latest/arrow_flight/
- Tauri 2: https://v2.tauri.app/
- Tauri process model: https://v2.tauri.app/concept/process-model/
- Official Rust MCP SDK: https://github.com/modelcontextprotocol/rust-sdk
- JDK Packaging Tool: https://openjdk.org/jeps/343
- Maven Central Search API, query for `org.pangrova`: https://search.maven.org/solrsearch/select?q=g:%22org.pangrova%22&rows=50&wt=json
