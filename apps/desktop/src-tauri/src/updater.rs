use std::time::{Duration, Instant};

use semver::Version;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State, async_runtime::Mutex, ipc::Channel};
use tauri_plugin_store::StoreExt;
use tauri_plugin_updater::{Update, UpdaterExt};

const SETTINGS_FILE: &str = "settings.json";
const CHANNEL_KEY: &str = "updateChannel";
const DEV_ENDPOINT: &str =
    "https://github.com/Harukoto-Project/haru.gg/releases/download/dev/latest.json";
const DEV_STAGED_ENDPOINT: &str =
    "https://github.com/Harukoto-Project/haru.gg/releases/download/dev/latest.next.json";
const STABLE_ENDPOINT: &str =
    "https://github.com/Harukoto-Project/haru.gg/releases/latest/download/latest.json";

#[derive(Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateChannel {
    #[default]
    Dev,
    Stable,
}

impl UpdateChannel {
    fn from_version(version: &Version) -> Self {
        match version.pre.as_str().split('.').next() {
            Some("dev") => Self::Dev,
            _ => Self::Stable,
        }
    }

    fn accepts(self, current: &Version, offered: &Version) -> bool {
        if Self::from_version(offered) != self {
            return false;
        }

        if Self::from_version(current) != self {
            return true;
        }

        offered.cmp_precedence(current).is_gt()
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Dev => "dev",
            Self::Stable => "stable",
        }
    }

    fn endpoints(self) -> &'static [&'static str] {
        match self {
            Self::Dev => &[DEV_ENDPOINT, DEV_STAGED_ENDPOINT, DEV_ENDPOINT],
            Self::Stable => &[STABLE_ENDPOINT],
        }
    }
}

#[derive(Default)]
pub struct UpdaterState(Mutex<UpdateSession>);

#[derive(Default)]
struct UpdateSession {
    pending: Option<Update>,
    installed: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSettings {
    channel: UpdateChannel,
    enabled: bool,
    installer_exits_app: bool,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    downloaded: u64,
    total: Option<u64>,
}

fn signed_updates_enabled(app: &AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|config| config.get("pubkey"))
        .and_then(|pubkey| pubkey.as_str())
        .is_some_and(|pubkey| !pubkey.trim().is_empty())
}

fn read_channel(app: &AppHandle) -> Result<UpdateChannel, String> {
    let store = app
        .store_builder(SETTINGS_FILE)
        .disable_auto_save()
        .build()
        .map_err(|error| error.to_string())?;
    Ok(
        match store
            .get(CHANNEL_KEY)
            .as_ref()
            .and_then(|value| value.as_str())
        {
            Some("stable") => UpdateChannel::Stable,
            _ => UpdateChannel::Dev,
        },
    )
}

#[tauri::command]
pub fn update_settings(app: AppHandle) -> Result<UpdateSettings, String> {
    Ok(UpdateSettings {
        channel: read_channel(&app)?,
        enabled: signed_updates_enabled(&app),
        installer_exits_app: cfg!(windows),
    })
}

#[tauri::command]
pub async fn set_update_channel(
    app: AppHandle,
    state: State<'_, UpdaterState>,
    channel: UpdateChannel,
) -> Result<(), String> {
    let mut session = state.0.lock().await;
    if session.installed {
        return Err("先に Haru.GG を再起動してください。".into());
    }

    let store = app
        .store_builder(SETTINGS_FILE)
        .disable_auto_save()
        .build()
        .map_err(|error| error.to_string())?;
    let previous = store.get(CHANNEL_KEY);
    store.set(CHANNEL_KEY, channel.as_str());
    if let Err(error) = store.save() {
        match previous {
            Some(value) => store.set(CHANNEL_KEY, value),
            None => {
                store.delete(CHANNEL_KEY);
            }
        }
        return Err(error.to_string());
    }
    session.pending = None;
    Ok(())
}

#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
) -> Result<Option<String>, String> {
    let mut session = state.0.lock().await;
    if session.installed {
        return Err("先に Haru.GG を再起動してください。".into());
    }
    session.pending = None;
    if !signed_updates_enabled(&app) {
        return Err("このビルドでは自動更新を利用できません。".into());
    }

    let channel = read_channel(&app)?;
    let endpoints = channel
        .endpoints()
        .iter()
        .map(|endpoint| endpoint.parse::<tauri::Url>())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    let updater = app
        .updater_builder()
        .version_comparator(move |current, release| channel.accepts(&current, &release.version))
        .endpoints(endpoints)
        .and_then(|builder| builder.timeout(Duration::from_secs(15)).build())
        .map_err(|error| error.to_string())?;
    session.pending = updater
        .check()
        .await
        .map_err(|error| error.to_string())?
        .map(|mut update| {
            update.timeout = Some(Duration::from_secs(600));
            update
        });
    Ok(session
        .pending
        .as_ref()
        .map(|update| update.version.clone()))
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
    on_progress: Channel<DownloadProgress>,
) -> Result<(), String> {
    let mut session = state.0.lock().await;
    let update = session
        .pending
        .as_ref()
        .ok_or("先に更新を確認してください。")?;
    let mut downloaded = 0;
    let mut last_event: Option<Instant> = None;
    let bytes = update
        .download(
            |length, total| {
                downloaded += length as u64;
                if last_event.is_none_or(|event| event.elapsed() >= Duration::from_millis(100))
                    || total == Some(downloaded)
                {
                    let _ = on_progress.send(DownloadProgress { downloaded, total });
                    last_event = Some(Instant::now());
                }
            },
            || {},
        )
        .await
        .map_err(|error| error.to_string())?;

    crate::overlay::stop(&app)?;
    update.install(bytes).map_err(|error| error.to_string())?;
    session.pending = None;
    session.installed = true;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_channel_transitions_and_only_newer_same_channel_versions() {
        use UpdateChannel::{Dev, Stable};

        for (channel, current, offered, expected) in [
            (Dev, "0.1.0", "0.1.0-dev.3", true),
            (Stable, "0.1.1-dev.3", "0.1.0", true),
            (Stable, "0.1.0", "0.1.0", false),
            (Stable, "0.1.1", "0.1.0", false),
            (Stable, "0.1.0", "0.1.1", true),
            (Dev, "0.1.0-dev.9", "0.1.0-dev.10", true),
            (Dev, "0.1.0-dev.10", "0.1.0-dev.9", false),
            (Dev, "0.1.0-dev.10", "0.1.0-dev.10", false),
            (Dev, "0.1.0-dev.10", "0.1.1", false),
            (Stable, "0.1.0", "0.1.1-dev.1", false),
        ] {
            let current = Version::parse(current).unwrap();
            let offered = Version::parse(offered).unwrap();
            assert_eq!(channel.accepts(&current, &offered), expected);
        }
    }
}
