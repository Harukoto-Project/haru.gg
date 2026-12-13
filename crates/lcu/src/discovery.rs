use std::path::{Path, PathBuf};

use crate::{ConnectionInfo, Protocol};

pub(crate) struct Endpoint {
    pub info: ConnectionInfo,
    pub lockfile: Option<PathBuf>,
}

pub(crate) fn is_lockfile_path(path: &Path) -> bool {
    path.file_name() == Some(std::ffi::OsStr::new("lockfile"))
}

pub(crate) async fn discover(override_path: Option<&Path>) -> Option<Endpoint> {
    if let Some(path) = override_path {
        if !is_lockfile_path(path) {
            return None;
        }
        return endpoint_from_lockfile(path.to_owned()).await;
    }

    #[cfg(windows)]
    if let Some(endpoint) = discover_windows().await {
        return Some(endpoint);
    }

    for path in standard_paths() {
        if let Some(endpoint) = endpoint_from_lockfile(path).await {
            return Some(endpoint);
        }
    }
    None
}

async fn endpoint_from_lockfile(path: PathBuf) -> Option<Endpoint> {
    let info = read_lockfile(&path).await?;
    Some(Endpoint {
        info,
        lockfile: Some(path),
    })
}

pub(crate) async fn read_lockfile(path: &Path) -> Option<ConnectionInfo> {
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
async fn discover_windows() -> Option<Endpoint> {
    let processes = match tokio::task::spawn_blocking(windows_processes).await {
        Ok(Ok(processes)) => processes,
        Ok(Err(message)) => {
            log::warn!("{message}");
            return None;
        }
        Err(_) => {
            log::warn!("LCU WMI discovery task failed");
            return None;
        }
    };
    for process in processes {
        let lockfile = process
            .executable_path
            .as_deref()
            .and_then(|exe| Path::new(exe).parent())
            .map(|directory| directory.join("lockfile"));
        if let Some(path) = &lockfile
            && let Some(info) = read_lockfile(path).await
        {
            return Some(Endpoint { info, lockfile });
        }
        if let Some(info) = process
            .command_line
            .as_deref()
            .and_then(|command| connection_from_command(process.process_id, command))
        {
            return Some(Endpoint { info, lockfile });
        }
    }
    None
}

#[cfg(windows)]
fn windows_processes() -> Result<Vec<LeagueProcess>, &'static str> {
    let connection = wmi::WMIConnection::new().map_err(|_| "LCU WMI connection failed")?;
    connection
        .raw_query("SELECT ProcessId, CommandLine, ExecutablePath FROM Win32_Process WHERE Name = 'LeagueClientUx.exe'")
        .map_err(|_| "LCU WMI process query failed")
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
        let path = directory.path().join("lockfile");
        assert!(discover(Some(&path)).await.is_none());
        std::fs::write(&path, "LeagueClient:42:1234:sample:https").unwrap();
        let endpoint = discover(Some(&path)).await.unwrap();
        assert_eq!(endpoint.info.port, 1234);
        assert_eq!(endpoint.lockfile.as_deref(), Some(path.as_path()));
        std::fs::write(&path, "LeagueClient:43:2345:another:https").unwrap();
        assert_eq!(read_lockfile(&path).await.unwrap().port, 2345);
        let other = directory.path().join("other");
        std::fs::copy(&path, &other).unwrap();
        assert!(discover(Some(&other)).await.is_none());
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
