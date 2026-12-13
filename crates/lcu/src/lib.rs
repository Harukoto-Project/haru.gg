mod actions;
mod champ_select;
mod client;
mod discovery;
mod runner;
mod tls;
mod wamp;

pub use actions::{RuneLoadout, Spells};
pub use champ_select::{ChampSelect, ChampSelectPlayer, ChampSelectTimer};
pub use client::{Client, ClientError};
pub use runner::{LcuSettings, LcuSnapshot, LcuStatus, run};

use std::{fmt, str::FromStr};

use thiserror::Error;

#[derive(Clone, PartialEq, Eq)]
pub struct ConnectionInfo {
    pub name: String,
    pub pid: u32,
    pub port: u16,
    pub password: String,
    pub protocol: Protocol,
}

impl fmt::Debug for ConnectionInfo {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("ConnectionInfo")
            .field("name", &self.name)
            .field("pid", &self.pid)
            .field("port", &self.port)
            .field("protocol", &self.protocol)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Protocol {
    Http,
    Https,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum LockfileError {
    #[error("expected five nonempty lockfile fields")]
    InvalidFields,
    #[error("invalid process ID")]
    InvalidPid,
    #[error("invalid port")]
    InvalidPort,
    #[error("unsupported protocol")]
    InvalidProtocol,
}

impl FromStr for ConnectionInfo {
    type Err = LockfileError;

    fn from_str(lockfile: &str) -> Result<Self, Self::Err> {
        let fields = lockfile.trim_end_matches(['\r', '\n']);
        let mut fields = fields.split(':');
        let values: [_; 5] =
            std::array::from_fn(|_| fields.next().filter(|field| !field.is_empty()));
        let [
            Some(name),
            Some(pid),
            Some(port),
            Some(password),
            Some(protocol),
        ] = values
        else {
            return Err(LockfileError::InvalidFields);
        };
        if [name, pid, port, password, protocol]
            .iter()
            .any(|field| field.contains(['\r', '\n']))
            || fields.next().is_some()
        {
            return Err(LockfileError::InvalidFields);
        }

        Ok(Self {
            name: name.into(),
            pid: pid
                .parse::<std::num::NonZeroU32>()
                .map_err(|_| LockfileError::InvalidPid)?
                .get(),
            port: port
                .parse::<std::num::NonZeroU16>()
                .map_err(|_| LockfileError::InvalidPort)?
                .get(),
            password: password.into(),
            protocol: match protocol {
                "http" => Protocol::Http,
                "https" => Protocol::Https,
                _ => return Err(LockfileError::InvalidProtocol),
            },
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConnectionState {
    Disconnected,
    Connecting,
    Connected(ConnectionInfo),
}

pub trait LcuClient {
    type Error: std::error::Error;

    fn connect(&mut self, connection: ConnectionInfo) -> Result<(), Self::Error>;
    fn disconnect(&mut self);
    fn state(&self) -> &ConnectionState;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_lockfile_with_crlf_and_redacts_password_from_debug() {
        let info: ConnectionInfo = "LeagueClient:1234:2998:test-password:https\r\n"
            .parse()
            .unwrap();
        assert_eq!(info.port, 2998);
        assert_eq!(info.protocol, Protocol::Https);
        assert!(!format!("{info:?}").contains(&info.password));
    }

    #[test]
    fn rejects_invalid_port_and_extra_fields() {
        assert_eq!(
            "LeagueClient:1:0:a:https".parse::<ConnectionInfo>(),
            Err(LockfileError::InvalidPort)
        );
        assert_eq!(
            "LeagueClient:1:2998:a:https:extra".parse::<ConnectionInfo>(),
            Err(LockfileError::InvalidFields)
        );
    }
}
