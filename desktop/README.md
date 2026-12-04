# Native PostgreSQL Workbench

The desktop host packages the Studio React assets in a Tauri 2 window. Enter a query in the SQL editor and select **Run** or press the editor shortcut. **Cancel** stops the active preview. Opening the window or changing the editor text sends no SQL.

## Build and launch

Install Node 24, a recent stable Rust toolchain and the [Tauri desktop prerequisites](https://v2.tauri.app/start/prerequisites/) for the host OS. From the repository root run:

```sh
npm ci
npm run build
cargo build --locked --manifest-path src-tauri/Cargo.toml
./src-tauri/target/debug/pangrova-studio-desktop
```

Launch the executable in a terminal. It prompts for the TCP host, port, database, read-only user, optional CA file and a hidden password before opening the window. Use a PostgreSQL role with SELECT privileges on the intended objects. The host verifies TLS using system roots or the supplied CA. Reopen the application to change connections.

A local launcher can instead pass `--profile-stdin` and write one UTF-8 JSON line containing `host`, `port`, `database`, `user`, `password` and optional `caFile` to a private pipe. The line is limited to 16 KiB. The host keeps the credential in process memory for this session. The WebView receives the public connection label. Saving credentials to macOS Keychain is a separate integration.

## Query lifetime and results

The window calls `start_preview` after the user submits SQL. The native service registers a single active run and returns its ID. Only that ID can finish or cancel the run. Window destruction initiates cancellation, and orderly application exit allows the service to drain. Database cancellation is best effort when a connection is lost. The 30-second query deadline also limits server execution.

The host invokes the [native PostgreSQL reader](../clients/rust/README.md) directly. A successful preview returns the ordered labels and positional values after the transaction completes. Repeated labels remain distinct. Each preview is bounded to 500 rows and at most 1 MiB of encoded results. The grid identifies truncation, renders SQL nulls explicitly and preserves the reader's lossless representations for large integers and binary data. An error or cancellation clears pending results.

## Acceptance

The Linux GUI workflow builds the packaged window and exercises the editor over WebDriver in Xvfb, using WebKitGTK and a temporary TLS-enabled PostgreSQL server. It checks positional results, truncation, cancellation and session cleanup through the real window. The native command-service tests exercise the same reader and run ownership separately.

macOS uses WKWebView. A macOS GUI run and native Keychain access each require their own evidence. This build produces a local executable; installer packaging, signing and notarization are outside this slice.
