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

const TOPIC: &str = "OnJsonApiEvent";

pub(crate) type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

pub(crate) async fn open(client: &Client) -> Option<Socket> {
    timeout(TIMEOUT, async {
        let mut request = client.websocket_url().into_client_request().ok()?;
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
        .ok()?;
        socket
            .send(Message::text(format!(r#"[5,"{TOPIC}"]"#)))
            .await
            .ok()?;
        Some(socket)
    })
    .await
    .ok()
    .flatten()
}

pub(crate) async fn wait_for_change(socket: &mut Socket) -> bool {
    while let Some(Ok(message)) = socket.next().await {
        match message {
            Message::Text(text) => {
                if event_uri(text.as_ref())
                    .is_some_and(|uri| matches!(uri, PHASE | CHAMP_SELECT | READY_CHECK))
                {
                    return true;
                }
            }
            Message::Ping(_) => {
                if !matches!(timeout(TIMEOUT, socket.flush()).await, Ok(Ok(()))) {
                    return false;
                }
            }
            Message::Close(_) => break,
            _ => {}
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
    if code != 8 || topic != TOPIC {
        return None;
    }
    Some(payload.uri)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_update_and_delete_and_ignores_unrelated_envelopes() {
        assert_eq!(
            event_uri(
                r#"[8,"OnJsonApiEvent",{"uri":"/lol-gameflow/v1/gameflow-phase","eventType":"Update","data":"ReadyCheck"}]"#
            ),
            Some(PHASE)
        );
        assert_eq!(
            event_uri(
                r#"[8,"OnJsonApiEvent",{"uri":"/lol-champ-select/v1/session","eventType":"Delete","data":null}]"#
            ),
            Some(CHAMP_SELECT)
        );
        for invalid in [
            "[5,\"OnJsonApiEvent\"]",
            "[8,\"AnotherTopic\",{\"uri\":\"/lol-champ-select/v1/session\"}]",
            "[8,\"OnJsonApiEvent\",{}]",
            "[8,\"OnJsonApiEvent\",{\"uri\":0}]",
            "[8",
        ] {
            assert_eq!(event_uri(invalid), None);
        }
    }
}
