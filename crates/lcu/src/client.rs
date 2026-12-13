use std::{net::Ipv4Addr, sync::Arc, time::Duration};

use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{Method, Response, StatusCode, header};
use rustls::ClientConfig;
use serde::de::DeserializeOwned;
use thiserror::Error;

use crate::{ChampSelect, ConnectionInfo, Protocol, champ_select::Session};

pub(crate) const PHASE: &str = "/lol-gameflow/v1/gameflow-phase";
pub(crate) const CHAMP_SELECT: &str = "/lol-champ-select/v1/session";
pub(crate) const READY_CHECK: &str = "/lol-matchmaking/v1/ready-check";
pub(crate) const TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Debug, Error)]
pub enum ClientError {
    #[error("LCU requires HTTPS")]
    InsecureProtocol,
    #[error("could not load the Riot TLS root certificate")]
    TlsConfiguration,
    #[error("LCU request failed")]
    Request(#[from] reqwest::Error),
    #[error("LCU returned an invalid response")]
    InvalidResponse,
    #[error("no writable rune page is available")]
    NoWritableRunePage,
    #[error("the item set needs a UID or title")]
    MissingItemSetIdentity,
}

impl ClientError {
    pub(crate) fn diagnostic(&self) -> String {
        match self {
            Self::Request(error) if error.is_timeout() => "request timed out".into(),
            Self::Request(error) if error.is_connect() => "connection failed".into(),
            Self::Request(error) if error.is_decode() => "response decoding failed".into(),
            Self::Request(error) => match error.status() {
                Some(status) => format!("HTTP status {}", status.as_u16()),
                None => self.to_string(),
            },
            _ => self.to_string(),
        }
    }
}

pub struct Client {
    http: reqwest::Client,
    authority: String,
    authorization: header::HeaderValue,
    pub(crate) tls: Arc<ClientConfig>,
    pub(crate) write_lock: tokio::sync::Mutex<()>,
}

impl Client {
    pub fn new(connection: &ConnectionInfo) -> Result<Self, ClientError> {
        if connection.protocol != Protocol::Https {
            return Err(ClientError::InsecureProtocol);
        }
        let authority = format!("{}:{}", Ipv4Addr::LOCALHOST, connection.port);
        let mut authorization = header::HeaderValue::from_str(&format!(
            "Basic {}",
            STANDARD.encode(format!("riot:{}", connection.password))
        ))
        .map_err(|_| ClientError::InvalidResponse)?;
        authorization.set_sensitive(true);

        let tls = crate::tls::config()?;
        let http = reqwest::Client::builder()
            .tls_backend_preconfigured(tls.clone())
            .https_only(true)
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .timeout(TIMEOUT)
            .build()?;
        Ok(Self {
            http,
            authority,
            authorization,
            tls: Arc::new(tls),
            write_lock: tokio::sync::Mutex::new(()),
        })
    }

    pub(crate) fn websocket_url(&self) -> String {
        format!("wss://{}/", self.authority)
    }

    pub(crate) fn authorization(&self) -> header::HeaderValue {
        self.authorization.clone()
    }

    pub(crate) fn request(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        self.http
            .request(method, format!("https://{}{path}", self.authority))
            .header(header::AUTHORIZATION, self.authorization())
    }

    pub(crate) async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T, ClientError> {
        Ok(send(self.request(Method::GET, path)).await?.json().await?)
    }

    pub async fn gameflow_phase(&self) -> Result<String, ClientError> {
        self.get(PHASE).await
    }

    pub async fn champ_select(&self) -> Result<Option<ChampSelect>, ClientError> {
        let response = self.request(Method::GET, CHAMP_SELECT).send().await?;
        if response.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        let session: Session = check_status(response)?.json().await?;
        Ok(Some(session.into()))
    }

    pub(crate) async fn accept_ready_check(&self) -> Result<(), ClientError> {
        send(self.request(Method::POST, "/lol-matchmaking/v1/ready-check/accept")).await?;
        Ok(())
    }
}

pub(crate) async fn send(request: reqwest::RequestBuilder) -> Result<Response, ClientError> {
    check_status(request.send().await?)
}

fn check_status(response: Response) -> Result<Response, ClientError> {
    if response.status().is_success() {
        return Ok(response);
    }
    response.error_for_status()?;
    Err(ClientError::InvalidResponse)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_riot_auth_and_loopback_tls_for_both_transports() {
        let info = "LeagueClient:1:2998:sample:https".parse().unwrap();
        let client = Client::new(&info).unwrap();
        let request = client.request(Method::GET, PHASE).build().unwrap();
        assert_eq!(
            request.url().as_str(),
            format!("https://127.0.0.1:2998{PHASE}")
        );
        assert_eq!(client.websocket_url(), "wss://127.0.0.1:2998/");
        assert_eq!(
            request.headers()[header::AUTHORIZATION],
            "Basic cmlvdDpzYW1wbGU="
        );
        assert!(request.headers()[header::AUTHORIZATION].is_sensitive());
        assert!(matches!(
            Client::new(&ConnectionInfo {
                protocol: Protocol::Http,
                ..info
            }),
            Err(ClientError::InsecureProtocol)
        ));
    }
}
