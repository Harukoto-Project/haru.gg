use std::{path::PathBuf, time::Duration};

use serde::{Deserialize, Serialize};
use tokio::{sync::watch, time};

use crate::{
    ChampSelect, Client, ConnectionInfo,
    client::READY_CHECK,
    discovery::discover,
    wamp::{self, Socket},
};

const POLL_INTERVAL: Duration = Duration::from_secs(2);

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LcuSettings {
    pub auto_accept: bool,
    pub lockfile_path: Option<PathBuf>,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LcuStatus {
    #[default]
    Disconnected,
    Connecting,
    Connected,
}

#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LcuSnapshot {
    pub connection: LcuStatus,
    pub gameflow: Option<String>,
    pub champ_select: Option<ChampSelect>,
}

struct Session {
    info: ConnectionInfo,
    client: Client,
    socket: Option<Socket>,
}

#[derive(Default)]
struct Runner {
    session: Option<Session>,
    ready_endpoint: Option<ConnectionInfo>,
    ready: ReadyCheckGuard,
    lockfile_path: Option<PathBuf>,
}

enum Wake {
    Settings,
    Poll,
    Event(bool),
}

pub async fn run(
    mut settings: watch::Receiver<LcuSettings>,
    snapshots: watch::Sender<LcuSnapshot>,
) {
    let mut runner = Runner::default();
    let mut poll = time::interval(POLL_INTERVAL);
    poll.set_missed_tick_behavior(time::MissedTickBehavior::Skip);

    loop {
        let socket = runner
            .session
            .as_mut()
            .and_then(|session| session.socket.as_mut());
        let wake = tokio::select! {
            biased;
            change = settings.changed() => {
                if change.is_err() { break; }
                Wake::Settings
            }
            _ = poll.tick() => Wake::Poll,
            event = async { wamp::wait_for_change(socket.expect("active socket")).await }, if socket.is_some() => Wake::Event(event),
        };
        let config = settings.borrow_and_update().clone();
        tokio::select! {
            biased;
            change = settings.changed() => {
                if change.is_err() { break; }
                poll.reset_immediately();
            }
            _ = runner.update(wake, &config, &snapshots) => {}
        }
    }
}

impl Runner {
    async fn update(
        &mut self,
        wake: Wake,
        settings: &LcuSettings,
        snapshots: &watch::Sender<LcuSnapshot>,
    ) {
        let path_changed = self.lockfile_path != settings.lockfile_path;
        if path_changed {
            self.lockfile_path.clone_from(&settings.lockfile_path);
            self.session = None;
            publish(snapshots, LcuSnapshot::default());
        }
        if path_changed || matches!(wake, Wake::Poll) || self.session.is_none() {
            self.discover(settings, snapshots).await;
        }

        let Some(session) = &mut self.session else {
            return;
        };
        if matches!(wake, Wake::Event(false)) {
            session.socket = None;
        }
        if snapshots.borrow().connection != LcuStatus::Connected {
            publish(
                snapshots,
                LcuSnapshot {
                    connection: LcuStatus::Connecting,
                    ..Default::default()
                },
            );
        }
        let Ok(phase) = session.client.gameflow_phase().await else {
            session.socket = None;
            publish(snapshots, LcuSnapshot::default());
            return;
        };

        let champ_select = if phase == "ChampSelect" {
            match session.client.champ_select().await {
                Ok(draft) => draft,
                Err(_) => snapshots.borrow().champ_select.clone(),
            }
        } else {
            None
        };

        let in_ready_check = phase == "ReadyCheck";
        publish(
            snapshots,
            LcuSnapshot {
                connection: LcuStatus::Connected,
                gameflow: Some(phase),
                champ_select,
            },
        );

        if in_ready_check {
            if let Ok(check) = session.client.get(READY_CHECK).await
                && self.ready.should_accept(&check, settings.auto_accept)
            {
                let _ = session.client.accept_ready_check().await;
            }
        } else {
            self.ready = ReadyCheckGuard::default();
        }

        if session.socket.is_none() && !matches!(wake, Wake::Event(false)) {
            session.socket = wamp::open(&session.client).await;
        }
    }

    async fn discover(&mut self, settings: &LcuSettings, snapshots: &watch::Sender<LcuSnapshot>) {
        let Some(info) = discover(settings.lockfile_path.as_deref()).await else {
            self.session = None;
            publish(snapshots, LcuSnapshot::default());
            return;
        };
        if self
            .session
            .as_ref()
            .is_some_and(|session| same_endpoint(&session.info, &info))
        {
            return;
        }
        self.session = None;
        publish(
            snapshots,
            LcuSnapshot {
                connection: LcuStatus::Connecting,
                ..Default::default()
            },
        );
        let Ok(client) = Client::new(&info) else {
            publish(snapshots, LcuSnapshot::default());
            return;
        };
        if !self
            .ready_endpoint
            .as_ref()
            .is_some_and(|endpoint| same_endpoint(endpoint, &info))
        {
            self.ready = ReadyCheckGuard::default();
            self.ready_endpoint = Some(info.clone());
        }
        self.session = Some(Session {
            info,
            client,
            socket: None,
        });
    }
}

fn publish(sender: &watch::Sender<LcuSnapshot>, next: LcuSnapshot) {
    sender.send_if_modified(|current| {
        if *current == next {
            return false;
        }
        *current = next;
        true
    });
}

fn same_endpoint(first: &ConnectionInfo, second: &ConnectionInfo) -> bool {
    first.port == second.port && first.password == second.password
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadyCheck {
    state: String,
    player_response: String,
    timer: Option<f64>,
}

#[derive(Default)]
struct ReadyCheckGuard {
    attempted: bool,
    last_elapsed: Option<f64>,
}

impl ReadyCheckGuard {
    fn should_accept(&mut self, check: &ReadyCheck, enabled: bool) -> bool {
        if check.state != "InProgress" {
            if matches!(
                check.state.as_str(),
                "EveryoneReady" | "StrangerNotReady" | "PartyNotReady"
            ) {
                *self = Self::default();
            }
            return false;
        }
        if let Some(elapsed) = check.timer {
            if self
                .last_elapsed
                .is_some_and(|previous| previous - elapsed > 1.0)
            {
                self.attempted = false;
            }
            self.last_elapsed = Some(elapsed);
        }
        if matches!(check.player_response.as_str(), "Accepted" | "Declined") {
            self.attempted = true;
        }
        if !enabled || self.attempted || check.player_response != "None" {
            return false;
        }
        self.attempted = true;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(state: &str, response: &str, timer: f64) -> ReadyCheck {
        ReadyCheck {
            state: state.into(),
            player_response: response.into(),
            timer: Some(timer),
        }
    }

    #[test]
    fn attempts_at_most_once_per_ready_check_even_after_toggle_or_failed_post() {
        let mut guard = ReadyCheckGuard::default();
        assert!(!guard.should_accept(&check("InProgress", "None", 1.0), false));
        assert!(guard.should_accept(&check("InProgress", "None", 2.0), true));
        assert!(!guard.should_accept(&check("InProgress", "None", 2.0), true));
        assert!(!guard.should_accept(&check("InProgress", "None", 2.1), false));
        assert!(!guard.should_accept(&check("InProgress", "None", 2.2), true));
        assert!(!guard.should_accept(&check("StrangerNotReady", "Accepted", 5.0), true));
        assert!(guard.should_accept(&check("InProgress", "None", 0.5), true));
    }

    #[test]
    fn skips_manual_responses_and_detects_a_new_check_after_missed_events() {
        let mut guard = ReadyCheckGuard::default();
        assert!(!guard.should_accept(&check("InProgress", "Declined", 1.0), true));
        assert!(!guard.should_accept(&check("InProgress", "Accepted", 5.0), true));
        assert!(!guard.should_accept(&check("Invalid", "None", 0.0), true));
        assert!(!guard.should_accept(&check("InProgress", "None", 4.8), true));
        assert!(guard.should_accept(&check("InProgress", "None", 0.5), true));
    }
}
