fn main() {
    const COMMANDS: &[&str] = &[
        "connection_profile",
        "start_preview",
        "finish_preview",
        "cancel_preview",
    ];
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("build desktop application manifest");
}
