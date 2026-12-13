use haru_lcu::{LcuSettings, LcuSnapshot};
use tauri::{App, AppHandle, Emitter, EventTarget, Manager, State, async_runtime::Mutex};
use tauri_plugin_store::StoreExt;
use tokio::sync::watch;

const SETTINGS_FILE: &str = "lcu-settings.json";
const SETTINGS_KEY: &str = "lcu";
const SNAPSHOT_EVENT: &str = "lcu:snapshot";

pub struct LcuState {
    settings: watch::Sender<LcuSettings>,
    snapshot: watch::Receiver<LcuSnapshot>,
    save: Mutex<()>,
}

pub fn setup(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let store = app
        .store_builder(SETTINGS_FILE)
        .disable_auto_save()
        .build()?;
    let initial = store
        .get(SETTINGS_KEY)
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default();
    let (settings, config) = watch::channel(initial);
    let (snapshots, mut snapshot) = watch::channel(LcuSnapshot::default());
    app.manage(LcuState {
        settings,
        snapshot: snapshot.clone(),
        save: Mutex::new(()),
    });
    tauri::async_runtime::spawn(haru_lcu::run(config, snapshots));

    let handle = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        while snapshot.changed().await.is_ok() {
            let value = snapshot.borrow_and_update().clone();
            let _ = handle.emit_to(EventTarget::webview_window("main"), SNAPSHOT_EVENT, value);
        }
    });
    Ok(())
}

#[tauri::command]
pub fn lcu_snapshot(state: State<'_, LcuState>) -> LcuSnapshot {
    state.snapshot.borrow().clone()
}

#[tauri::command]
pub fn lcu_settings(state: State<'_, LcuState>) -> LcuSettings {
    state.settings.borrow().clone()
}

#[tauri::command]
pub async fn set_lcu_settings(
    app: AppHandle,
    state: State<'_, LcuState>,
    settings: LcuSettings,
) -> Result<(), String> {
    if !settings.has_valid_lockfile_path() {
        return Err("ファイル名が lockfile のパスを指定してください。".into());
    }
    let _save = state.save.lock().await;
    let store = app
        .store_builder(SETTINGS_FILE)
        .disable_auto_save()
        .build()
        .map_err(|error| error.to_string())?;
    let previous = store.get(SETTINGS_KEY);
    let value = serde_json::to_value(&settings).map_err(|error| error.to_string())?;
    store.set(SETTINGS_KEY, value);
    if let Err(error) = store.save() {
        match previous {
            Some(value) => store.set(SETTINGS_KEY, value),
            None => {
                store.delete(SETTINGS_KEY);
            }
        }
        return Err(error.to_string());
    }
    state.settings.send_replace(settings);
    Ok(())
}
