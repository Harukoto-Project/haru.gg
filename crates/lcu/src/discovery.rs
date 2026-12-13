use std::path::{Path, PathBuf};

use crate::{ConnectionInfo, Protocol};

pub(crate) async fn discover(override_path: Option<&Path>) -> Option<ConnectionInfo> {
    if let Some(path) = override_path {
        return read_lockfile(path).await;
    }

    #[cfg(windows)]
    if let Ok(processes) = tokio::task::spawn_blocking(windows_processes).await {
        for process in processes {
            if let Some(info) = process
                .command_line
                .as_deref()
                .and_then(|command| connection_from_command(process.process_id, command))
            {
                return Some(info);
            }
            if let Some(path) = process
                .executable_path
                .as_deref()
                .and_then(|exe| Path::new(exe).parent())
                .map(|directory| directory.join("lockfile"))
                && let Some(info) = read_lockfile(&path).await
            {
                return Some(info);
            }
        }
    }

    for path in standard_paths() {
        if let Some(info) = read_lockfile(&path).await {
            return Some(info);
        }
    }
    None
}

async fn read_lockfile(path: &Path) -> Option<ConnectionInfo> {
    use std::io::Read;

    let path = path.to_owned();
    tokio::task::spawn_blocking(move || {
        if !path.metadata().ok()?.is_file() {
            return None;
        }
        let mut contents = String::new();
        std::fs::File::open(path)
            .ok()?
            .take(4097)
            .read_to_string(&mut contents)
            .ok()?;
        if contents.len() > 4096 {
            return None;
        }
        contents
            .parse::<ConnectionInfo>()
            .ok()
            .filter(|info| info.protocol == Protocol::Https)
    })
    .await
    .ok()
    .flatten()
}

fn standard_paths() -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        let mut paths = vec![PathBuf::from(r"C:\Riot Games\League of Legends\lockfile")];
        if let Some(drive) = std::env::var_os("SystemDrive") {
            let path = PathBuf::from(drive).join(r"\Riot Games\League of Legends\lockfile");
            if !paths.contains(&path) {
                paths.push(path);
            }
        }
        paths
    }

    #[cfg(target_os = "macos")]
    {
        vec![PathBuf::from(
            "/Applications/League of Legends.app/Contents/LoL/lockfile",
        )]
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Vec::new()
    }
}

#[cfg(windows)]
#[derive(serde::Deserialize)]
#[serde(rename_all = "PascalCase")]
struct LeagueProcess {
    process_id: u32,
    command_line: Option<String>,
    executable_path: Option<String>,
}

#[cfg(windows)]
fn windows_processes() -> Vec<LeagueProcess> {
    wmi::WMIConnection::new().and_then(|connection| {
        connection.raw_query(
            "SELECT ProcessId, CommandLine, ExecutablePath FROM Win32_Process WHERE Name = 'LeagueClientUx.exe'",
        )
    }).unwrap_or_default()
}

#[cfg(any(windows, test))]
fn connection_from_command(pid: u32, command: &str) -> Option<ConnectionInfo> {
    let mut port = None;
    let mut password = None;
    for argument in command
        .split_whitespace()
        .map(|value| value.trim_matches('"'))
    {
        if let Some(value) = argument.strip_prefix("--app-port=") {
            port = Some(value.trim_matches('"'));
        } else if let Some(value) = argument.strip_prefix("--remoting-auth-token=") {
            password = Some(value.trim_matches('"'));
        }
    }
    format!("LeagueClientUx:{pid}:{}:{}:https", port?, password?)
        .parse()
        .ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn reads_an_explicit_lockfile_and_observes_replacement_and_removal() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("custom-lockfile");
        assert!(discover(Some(&path)).await.is_none());
        std::fs::write(&path, "LeagueClient:42:1234:sample:https").unwrap();
        assert_eq!(discover(Some(&path)).await.unwrap().port, 1234);
        std::fs::write(&path, "LeagueClient:43:2345:another:https").unwrap();
        assert_eq!(discover(Some(&path)).await.unwrap().port, 2345);
        std::fs::write(&path, "LeagueClient:43:2345:another:http").unwrap();
        assert!(discover(Some(&path)).await.is_none());
        std::fs::remove_file(&path).unwrap();
        assert!(discover(Some(&path)).await.is_none());
    }

    #[test]
    fn extracts_only_lcu_credentials_from_windows_command_line() {
        let info = connection_from_command(42, r#""D:\Riot Games\LeagueClientUx.exe" "--app-port=1234" --remoting-auth-token="sample" --riotclient-app-port=2345 --riotclient-auth-token=other"#).unwrap();
        assert_eq!(info.pid, 42);
        assert_eq!(info.port, 1234);
        assert_eq!(info.password, "sample");
        assert!(connection_from_command(42, "--riotclient-app-port=2345").is_none());
    }
}
