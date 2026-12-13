use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use tokio::{net::TcpStream, time::timeout};
use tokio_tungstenite::{
    Connector, MaybeTlsStream, WebSocketStream, connect_async_tls_with_config,
    tungstenite::{Message, client::IntoClientRequest, http::header},
};

use crate::{
    Client,
    client::{CHAMP_SELECT, PHASE, READY_CHECK, TIMEOUT},
};

const TOPICS: [(&str, &str); 3] = [
    ("OnJsonApiEvent_lol-gameflow_v1_gameflow-phase", PHASE),
    ("OnJsonApiEvent_lol-champ-select_v1_session", CHAMP_SELECT),
    ("OnJsonApiEvent_lol-matchmaking_v1_ready-check", READY_CHECK),
];

pub(crate) type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

pub(crate) async fn open(client: &Client) -> Option<Socket> {
    let result = timeout(TIMEOUT, async {
        let mut request = client
            .websocket_url()
            .into_client_request()
            .map_err(|_| "LCU WebSocket request could not be created")?;
        request
            .headers_mut()
            .insert(header::AUTHORIZATION, client.authorization());
        let (mut socket, _) = connect_async_tls_with_config(
            request,
            None,
            true,
            Some(Connector::Rustls(client.tls.clone())),
        )
        .await
        .map_err(|_| "LCU WebSocket connection failed")?;
        for (topic, _) in TOPICS {
            socket
                .send(Message::text(format!(r#"[5,"{topic}"]"#)))
                .await
                .map_err(|_| "LCU WebSocket subscription failed")?;
        }
        Ok::<_, &'static str>(socket)
    })
    .await;
    match result {
        Ok(Ok(socket)) => Some(socket),
        Ok(Err(message)) => {
            log::warn!("{message}");
            None
        }
        Err(_) => {
            log::warn!("LCU WebSocket setup timed out");
            None
        }
    }
}

pub(crate) async fn wait_for_change(socket: &mut Socket) -> bool {
    while let Some(message) = socket.next().await {
        match message {
            Ok(Message::Text(text)) if event_uri(text.as_ref()).is_some() => return true,
            Ok(Message::Ping(_)) => {
                if !matches!(timeout(TIMEOUT, socket.flush()).await, Ok(Ok(()))) {
                    log::warn!("LCU WebSocket ping response failed");
                    return false;
                }
            }
            Ok(Message::Close(_)) => break,
            Ok(_) => {}
            Err(_) => {
                log::warn!("LCU WebSocket receive failed");
                break;
            }
        }
    }
    false
}

#[derive(Deserialize)]
struct EventPayload<'a> {
    uri: &'a str,
}

fn event_uri(message: &str) -> Option<&str> {
    let (code, topic, payload): (u8, &str, EventPayload<'_>) =
        serde_json::from_str(message).ok()?;
    (code == 8 && TOPICS.contains(&(topic, payload.uri))).then_some(payload.uri)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_update_and_delete_and_ignores_unrelated_envelopes() {
        assert_eq!(
            event_uri(
                r#"[8,"OnJsonApiEvent_lol-gameflow_v1_gameflow-phase",{"uri":"/lol-gameflow/v1/gameflow-phase","eventType":"Update","data":"ReadyCheck"}]"#
            ),
            Some(PHASE)
        );
        assert_eq!(
            event_uri(
                r#"[8,"OnJsonApiEvent_lol-champ-select_v1_session",{"uri":"/lol-champ-select/v1/session","eventType":"Delete","data":null}]"#
            ),
            Some(CHAMP_SELECT)
        );
        assert_eq!(
            event_uri(
                r#"[8,"OnJsonApiEvent_lol-matchmaking_v1_ready-check",{"uri":"/lol-matchmaking/v1/ready-check","eventType":"Update","data":{}}]"#
            ),
            Some(READY_CHECK)
        );
        for invalid in [
            "[5,\"OnJsonApiEvent\"]",
            "[8,\"AnotherTopic\",{\"uri\":\"/lol-champ-select/v1/session\"}]",
            "[8,\"OnJsonApiEvent_lol-champ-select_v1_session\",{}]",
            "[8,\"OnJsonApiEvent_lol-champ-select_v1_session\",{\"uri\":0}]",
            "[8,\"OnJsonApiEvent_lol-champ-select_v1_session\",{\"uri\":\"/lol-matchmaking/v1/ready-check\"}]",
            "[8",
        ] {
            assert_eq!(event_uri(invalid), None);
        }
    }
}
