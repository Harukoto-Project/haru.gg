use std::{path::PathBuf, time::Duration};

use serde::{Deserialize, Serialize};
use tokio::{
    sync::watch,
    time::{self, Instant},
};

use crate::{
    ChampSelect, Client, ConnectionInfo,
    client::READY_CHECK,
    discovery::{self, Endpoint},
    wamp::{self, Socket},
};

const POLL_INTERVAL: Duration = Duration::from_secs(2);
const PHASE_FAILURE_LIMIT: u8 = 3;
const ACCEPT_ATTEMPT_LIMIT: u8 = 3;
const ACCEPT_RETRY_DELAY: Duration = Duration::from_secs(1);

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LcuSettings {
    pub auto_accept: bool,
    pub lockfile_path: Option<PathBuf>,
}

impl LcuSettings {
    pub fn has_valid_lockfile_path(&self) -> bool {
        self.lockfile_path
            .as_deref()
            .is_none_or(discovery::is_lockfile_path)
    }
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
    endpoint: Endpoint,
    client: Client,
    socket: Option<Socket>,
    phase_failures: u8,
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
        if self.session.is_none() {
            if let Some(endpoint) = discovery::discover(settings.lockfile_path.as_deref()).await {
                self.connect(endpoint, snapshots);
            }
        } else if matches!(wake, Wake::Poll)
            && let Some(session) = &self.session
            && let Some(path) = &session.endpoint.lockfile
            && let Some(info) = discovery::read_lockfile(path).await
            && !same_endpoint(&session.endpoint.info, &info)
        {
            self.connect(
                Endpoint {
                    info,
                    lockfile: Some(path.clone()),
                },
                snapshots,
            );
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
        let phase = match session.client.gameflow_phase().await {
            Ok(phase) => {
                session.phase_failures = 0;
                phase
            }
            Err(error) => {
                session.phase_failures += 1;
                log::warn!(
                    "LCU gameflow request failed ({}/{PHASE_FAILURE_LIMIT}): {}",
                    session.phase_failures,
                    error.diagnostic()
                );
                if session.phase_failures >= PHASE_FAILURE_LIMIT {
                    self.session = None;
                    publish(snapshots, LcuSnapshot::default());
                }
                return;
            }
        };

        let champ_select = if phase == "ChampSelect" {
            match session.client.champ_select().await {
                Ok(draft) => draft,
                Err(error) => {
                    log::warn!("LCU champion select request failed: {}", error.diagnostic());
                    snapshots.borrow().champ_select.clone()
                }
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
            match session.client.get(READY_CHECK).await {
                Ok(check) => {
                    if let Some(attempt) =
                        self.ready
                            .start_attempt(&check, settings.auto_accept, Instant::now())
                    {
                        match session.client.accept_ready_check().await {
                            Ok(()) => attempt.succeed(),
                            Err(error) => {
                                log::warn!(
                                    "LCU ready check acceptance failed: {}",
                                    error.diagnostic()
                                );
                            }
                        }
                    }
                }
                Err(error) => log::warn!("LCU ready check request failed: {}", error.diagnostic()),
            }
        } else {
            self.ready = ReadyCheckGuard::default();
        }

        if session.socket.is_none() && !matches!(wake, Wake::Event(false)) {
            session.socket = wamp::open(&session.client).await;
        }
    }

    fn connect(&mut self, endpoint: Endpoint, snapshots: &watch::Sender<LcuSnapshot>) {
        self.session = None;
        let client = match Client::new(&endpoint.info) {
            Ok(client) => client,
            Err(error) => {
                log::warn!("LCU client initialization failed: {}", error.diagnostic());
                publish(snapshots, LcuSnapshot::default());
                return;
            }
        };
        if !self
            .ready_endpoint
            .as_ref()
            .is_some_and(|previous| same_endpoint(previous, &endpoint.info))
        {
            self.ready = ReadyCheckGuard::default();
            self.ready_endpoint = Some(endpoint.info.clone());
        }
        publish(
            snapshots,
            LcuSnapshot {
                connection: LcuStatus::Connecting,
                ..Default::default()
            },
        );
        self.session = Some(Session {
            endpoint,
            client,
            socket: None,
            phase_failures: 0,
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
    finished: bool,
    attempts: u8,
    retry_after: Option<Instant>,
    last_elapsed: Option<f64>,
}

impl ReadyCheckGuard {
    fn start_attempt(
        &mut self,
        check: &ReadyCheck,
        enabled: bool,
        now: Instant,
    ) -> Option<ReadyCheckAttempt<'_>> {
        if check.state != "InProgress" {
            if matches!(
                check.state.as_str(),
                "EveryoneReady" | "StrangerNotReady" | "PartyNotReady"
            ) {
                *self = Self::default();
            }
            return None;
        }
        if let Some(elapsed) = check.timer {
            if self
                .last_elapsed
                .is_some_and(|previous| previous - elapsed > 1.0)
            {
                *self = Self::default();
            }
            self.last_elapsed = Some(elapsed);
        }
        if matches!(check.player_response.as_str(), "Accepted" | "Declined") {
            self.finished = true;
        }
        if !enabled
            || self.finished
            || check.player_response != "None"
            || self.attempts >= ACCEPT_ATTEMPT_LIMIT
            || self.retry_after.is_some_and(|deadline| now < deadline)
        {
            return None;
        }
        self.attempts += 1;
        Some(ReadyCheckAttempt(self))
    }
}

struct ReadyCheckAttempt<'a>(&'a mut ReadyCheckGuard);

impl ReadyCheckAttempt<'_> {
    fn succeed(self) {
        self.0.finished = true;
    }
}

impl Drop for ReadyCheckAttempt<'_> {
    fn drop(&mut self) {
        self.0.retry_after = Some(Instant::now() + ACCEPT_RETRY_DELAY);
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
    fn retries_failed_or_cancelled_posts_after_delay_up_to_the_limit() {
        let mut guard = ReadyCheckGuard::default();
        let pending = check("InProgress", "None", 2.0);
        let mut now = Instant::now();
        for _ in 0..ACCEPT_ATTEMPT_LIMIT {
            assert!(guard.start_attempt(&pending, false, now).is_none());
            drop(guard.start_attempt(&pending, true, now).unwrap());
            now = guard.retry_after.unwrap();
            assert!(
                guard
                    .start_attempt(&pending, true, now - Duration::from_millis(1))
                    .is_none()
            );
        }
        assert!(guard.start_attempt(&pending, true, now).is_none());
        assert!(
            guard
                .start_attempt(&check("StrangerNotReady", "None", 5.0), true, now)
                .is_none()
        );
        guard.start_attempt(&pending, true, now).unwrap().succeed();
        assert!(
            guard
                .start_attempt(&pending, true, now + ACCEPT_RETRY_DELAY)
                .is_none()
        );
    }

    #[test]
    fn skips_manual_responses_and_detects_a_new_check_after_missed_events() {
        let mut guard = ReadyCheckGuard::default();
        let now = Instant::now();
        for (state, response, elapsed) in [
            ("InProgress", "Declined", 1.0),
            ("InProgress", "Accepted", 5.0),
            ("Invalid", "None", 0.0),
            ("InProgress", "None", 4.8),
        ] {
            assert!(
                guard
                    .start_attempt(&check(state, response, elapsed), true, now)
                    .is_none()
            );
        }
        assert!(
            guard
                .start_attempt(&check("InProgress", "None", 0.5), true, now)
                .is_some()
        );
    }
}
