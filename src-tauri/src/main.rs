mod profile;

use pangrova_connect_native::desktop::{CommandError, DesktopPreview, DesktopSession};
use profile::ConnectionLabel;
use tauri::{Manager, State, WindowEvent};

#[tauri::command]
fn connection_profile(label: State<'_, ConnectionLabel>) -> ConnectionLabel {
    label.inner().clone()
}

#[tauri::command]
async fn start_preview(
    session: State<'_, DesktopSession>,
    sql: String,
) -> Result<u64, CommandError> {
    session.start(sql)
}

#[tauri::command]
async fn finish_preview(
    session: State<'_, DesktopSession>,
    run_id: u64,
) -> Result<DesktopPreview, CommandError> {
    session.finish(run_id).await
}

#[tauri::command]
fn cancel_preview(session: State<'_, DesktopSession>, run_id: u64) -> Result<(), CommandError> {
    session.cancel(run_id)
}

fn main() {
    let profile = match profile::from_input() {
        Ok(profile) => profile,
        Err(message) => {
            eprintln!("{message}");
            std::process::exit(2);
        }
    };
    let (label, session) = profile.into_session();
    let result = tauri::Builder::default()
        .manage(label)
        .manage(session)
        .invoke_handler(tauri::generate_handler![
            connection_profile,
            start_preview,
            finish_preview,
            cancel_preview
        ])
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::Destroyed) {
                window.state::<DesktopSession>().shutdown();
            }
        })
        .build(tauri::generate_context!());
    let Ok(app) = result else {
        eprintln!("Pangrova Studio could not create its native window.");
        std::process::exit(1);
    };
    app.run(|handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            let session = handle.state::<DesktopSession>();
            tauri::async_runtime::block_on(session.shutdown_and_wait());
        }
    });
}
