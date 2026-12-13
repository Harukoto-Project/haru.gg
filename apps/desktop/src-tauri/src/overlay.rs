use std::sync::Mutex;

use tauri::{AppHandle, Manager};
use tauri_plugin_shell::{
    ShellExt,
    process::{CommandChild, CommandEvent},
};

const SIDECAR: &str = "haru-gg-overlay";
const BUNDLED_SIDECAR: &str = "binaries/haru-gg-overlay";

#[derive(Default)]
pub struct OverlayState(Mutex<Option<CommandChild>>);

#[tauri::command]
pub fn overlay_running(app: AppHandle) -> Result<bool, String> {
    let state = app.state::<OverlayState>();
    let running = state.0.lock().map_err(|error| error.to_string())?;
    Ok(running.is_some())
}

#[tauri::command]
pub fn start_overlay(app: AppHandle) -> Result<(), String> {
    let state = app.state::<OverlayState>();
    let mut running = state.0.lock().map_err(|error| error.to_string())?;
    if running.is_some() {
        return Ok(());
    }
    if !app
        .config()
        .bundle
        .external_bin
        .as_ref()
        .is_some_and(|bins| bins.iter().any(|bin| bin == BUNDLED_SIDECAR))
    {
        return Err("このビルドにはオーバーレイが同梱されていません。".into());
    }

    let (mut events, child) = app
        .shell()
        .sidecar(SIDECAR)
        .and_then(|command| command.kill_on_drop(true).spawn())
        .map_err(|error| error.to_string())?;
    let pid = child.pid();
    *running = Some(child);
    drop(running);

    tauri::async_runtime::spawn(async move {
        while let Some(event) = events.recv().await {
            if matches!(event, CommandEvent::Terminated(_)) {
                break;
            }
        }
        let state = app.state::<OverlayState>();
        if let Ok(mut running) = state.0.lock()
            && running.as_ref().is_some_and(|child| child.pid() == pid)
        {
            *running = None;
        }
    });
    Ok(())
}

pub fn stop(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<OverlayState>();
    let mut running = state.0.lock().map_err(|error| error.to_string())?;
    if let Some(child) = running.take() {
        child.kill().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn stop_overlay(app: AppHandle) -> Result<(), String> {
    stop(&app)
}
