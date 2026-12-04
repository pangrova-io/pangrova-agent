//! One native-only connection and one query lane for a desktop host.

use std::io;
use std::sync::{Arc, Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::runtime::Handle;
use tokio::sync::{oneshot, watch};
use tokio::task::JoinHandle;

use crate::{ConnectionSpec, PreviewLimits, ReadError, read_preview_until};

const MAX_ROWS: usize = 500;
const MAX_BYTES: usize = 1024 * 1024;
const MAX_RUN_ID: u64 = (1 << 53) - 1;

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopPreview {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Value>>,
    pub truncated: bool,
    pub row_bytes: usize,
}

#[derive(Debug, Serialize)]
pub struct CommandError {
    pub code: &'static str,
    pub message: String,
}

impl CommandError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
    fn unknown_run() -> Self {
        Self::new("unknownRun", "This query run is no longer available.")
    }
}

enum Engine {
    Postgres,
    MySql,
}

struct Connection {
    engine: Engine,
    spec: ConnectionSpec,
    password: String,
}

type Outcome = Result<DesktopPreview, CommandError>;

struct Run {
    id: u64,
    cancel: Option<oneshot::Sender<()>>,
    result: Option<JoinHandle<Outcome>>,
    done: watch::Receiver<bool>,
}

impl Run {
    fn has_exited(&self) -> bool {
        *self.done.borrow() || self.done.has_changed().is_err()
    }

    fn cancel(&mut self) {
        if let Some(cancel) = self.cancel.take() {
            let _ = cancel.send(());
        }
    }
}

#[derive(Default)]
struct State {
    closed: bool,
    last_id: u64,
    run: Option<Run>,
}

/// Credentials enter through native setup. Only results and command errors
/// implement Serialize for IPC.
pub struct DesktopSession {
    connection: Arc<Connection>,
    state: Mutex<State>,
}

impl DesktopSession {
    pub fn new(spec: ConnectionSpec, password: String) -> Self {
        Self::with_engine(Engine::Postgres, spec, password)
    }

    /// Create a session backed by a dedicated Oracle MySQL connection per run.
    pub fn mysql(spec: ConnectionSpec, password: String) -> Self {
        Self::with_engine(Engine::MySql, spec, password)
    }

    fn with_engine(engine: Engine, spec: ConnectionSpec, password: String) -> Self {
        Self {
            connection: Arc::new(Connection {
                engine,
                spec,
                password,
            }),
            state: Mutex::default(),
        }
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Register a native-issued ID before returning it to the caller. An
    /// uncollected completed result can be replaced by the next run.
    pub fn start(&self, sql: String) -> Result<u64, CommandError> {
        let mut state = self.state();
        if state.closed {
            return Err(CommandError::new(
                "closed",
                "The desktop session is closed.",
            ));
        }
        if state.run.as_ref().is_some_and(|run| !run.has_exited()) {
            return Err(CommandError::new("busy", "A query is still active."));
        }
        let runtime = Handle::try_current()
            .map_err(|_| CommandError::new("unavailable", "The query runtime is unavailable."))?;
        if state.last_id == MAX_RUN_ID {
            return Err(CommandError::new(
                "unavailable",
                "The session has exhausted its run IDs.",
            ));
        }
        let id = state.last_id + 1;
        let (cancel, cancelled) = oneshot::channel();
        let (finished, done) = watch::channel(false);
        let connection = Arc::clone(&self.connection);
        let task = runtime.spawn(async move {
            let result = preview(&connection, &sql, cancelled).await;
            finished.send_replace(true);
            result
        });
        state.last_id = id;
        state.run = Some(Run {
            id,
            cancel: Some(cancel),
            result: Some(task),
            done,
        });
        Ok(id)
    }

    /// Wait for the result once, without holding the session mutex across I/O.
    pub async fn finish(&self, id: u64) -> Outcome {
        let task = {
            let mut state = self.state();
            state
                .run
                .as_mut()
                .filter(|run| run.id == id)
                .ok_or_else(CommandError::unknown_run)?
                .result
                .take()
                .ok_or_else(|| {
                    CommandError::new("busy", "This result already has a waiting caller.")
                })?
        };
        let result = task.await.unwrap_or_else(|_| {
            Err(CommandError::new(
                "unavailable",
                "The query task stopped unexpectedly.",
            ))
        });
        let mut state = self.state();
        if state.run.as_ref().is_some_and(|run| run.id == id) {
            state.run = None;
        }
        result
    }

    /// Acknowledges a request for this ID. The final outcome comes from finish.
    pub fn cancel(&self, id: u64) -> Result<(), CommandError> {
        let mut state = self.state();
        let run = state
            .run
            .as_mut()
            .filter(|run| run.id == id)
            .ok_or_else(CommandError::unknown_run)?;
        run.cancel();
        Ok(())
    }

    fn close(&self) -> Option<watch::Receiver<bool>> {
        let mut state = self.state();
        state.closed = true;
        let run = state.run.as_mut()?;
        run.cancel();
        Some(run.done.clone())
    }

    pub fn shutdown(&self) {
        self.close();
    }

    /// Signal cancellation immediately, then drain while Tokio is still alive.
    pub async fn shutdown_and_wait(&self) {
        if let Some(mut done) = self.close() {
            let _ = done.wait_for(|finished| *finished).await;
        }
    }
}

impl Drop for DesktopSession {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Frame {
    Columns { columns: Vec<String> },
    Row { row: Vec<Value> },
}

async fn preview(connection: &Connection, sql: &str, cancelled: oneshot::Receiver<()>) -> Outcome {
    let mut preview = DesktopPreview::default();
    let mut row_budget = MAX_BYTES;
    let mut oversized_header = false;
    let limits = PreviewLimits {
        max_rows: MAX_ROWS,
        max_bytes: MAX_BYTES,
    };
    let sink = |record: &[u8]| {
        match serde_json::from_slice(record)? {
            Frame::Columns { columns } => {
                preview.columns = columns;
                // Reserve the serialized envelope, including the largest possible rowBytes.
                preview.row_bytes = MAX_BYTES;
                let envelope = serde_json::to_vec(&preview)?.len();
                preview.row_bytes = 0;
                row_budget = MAX_BYTES.checked_sub(envelope).ok_or_else(|| {
                    oversized_header = true;
                    io::Error::from(io::ErrorKind::FileTooLarge)
                })?;
            }
            Frame::Row { row } => {
                if record.len() > row_budget - preview.row_bytes {
                    preview.truncated = true;
                    return Err(io::ErrorKind::FileTooLarge.into());
                }
                preview.row_bytes += record.len();
                preview.rows.push(row);
            }
        }
        Ok(())
    };
    let cancel = async {
        let _ = cancelled.await;
    };
    let outcome = match connection.engine {
        Engine::Postgres => {
            read_preview_until(
                &connection.spec,
                &connection.password,
                sql,
                limits,
                sink,
                cancel,
            )
            .await
        }
        Engine::MySql => {
            crate::mysql::read(
                &connection.spec,
                &connection.password,
                sql,
                limits,
                sink,
                cancel,
            )
            .await
        }
    };
    match outcome {
        Ok(summary) => {
            preview.truncated = summary.truncated;
            Ok(preview)
        }
        Err(ReadError::Output) if preview.truncated => Ok(preview),
        Err(ReadError::Output) if oversized_header => Err(CommandError::new(
            "queryFailed",
            "The column metadata exceeds the desktop preview budget.",
        )),
        Err(ReadError::Cancelled) => Err(CommandError::new("cancelled", "Query cancelled.")),
        Err(error) => Err(CommandError::new("queryFailed", error.to_string())),
    }
}
