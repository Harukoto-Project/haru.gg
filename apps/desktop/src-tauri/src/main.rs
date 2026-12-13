#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod lcu;
mod overlay;
mod updater;

fn main() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .filter(|metadata| metadata.target().starts_with("haru_lcu::"))
                .build(),
        )
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_shell::init())
        .manage(updater::UpdaterState::default())
        .manage(overlay::OverlayState::default())
        .setup(lcu::setup)
        .invoke_handler(tauri::generate_handler![
            updater::update_settings,
            updater::set_update_channel,
            updater::check_update,
            updater::install_update,
            overlay::overlay_running,
            overlay::start_overlay,
            lcu::lcu_snapshot,
            lcu::lcu_settings,
            lcu::set_lcu_settings,
            overlay::stop_overlay
        ])
        .build(tauri::generate_context!())
        .expect("failed to initialize Haru.GG")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                let _ = overlay::stop(app);
            }
        });
}
