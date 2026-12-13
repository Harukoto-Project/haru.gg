use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChampSelect {
    pub local_player_cell_id: i64,
    pub assigned_position: Option<String>,
    pub allies: Vec<ChampSelectPlayer>,
    pub enemies: Vec<ChampSelectPlayer>,
    pub ally_bans: Vec<i32>,
    pub enemy_bans: Vec<i32>,
    pub timer: ChampSelectTimer,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChampSelectPlayer {
    pub cell_id: i64,
    pub assigned_position: Option<String>,
    pub picked_champion_id: Option<i32>,
    pub hovered_champion_id: Option<i32>,
    pub is_picking: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChampSelectTimer {
    pub phase: String,
    pub remaining_ms: i64,
    pub ends_at_ms: Option<i64>,
    pub total_ms: i64,
    pub is_infinite: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Session {
    local_player_cell_id: i64,
    #[serde(default)]
    my_team: Vec<Player>,
    #[serde(default)]
    their_team: Vec<Player>,
    #[serde(default)]
    actions: Vec<Vec<Action>>,
    #[serde(default)]
    bans: Bans,
    #[serde(default)]
    timer: Option<Timer>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Timer {
    phase: String,
    adjusted_time_left_in_phase: i64,
    total_time_in_phase: i64,
    internal_now_in_epoch_ms: i64,
    is_infinite: bool,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Bans {
    #[serde(default)]
    my_team_bans: Vec<i32>,
    #[serde(default)]
    their_team_bans: Vec<i32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Player {
    cell_id: i64,
    assigned_position: Option<String>,
    #[serde(default)]
    champion_id: i32,
    #[serde(default)]
    champion_pick_intent: i32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Action {
    actor_cell_id: i64,
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    champion_id: i32,
    #[serde(default)]
    completed: bool,
    #[serde(default)]
    is_in_progress: bool,
    is_ally_action: Option<bool>,
}

impl From<Session> for ChampSelect {
    fn from(session: Session) -> Self {
        let actions: Vec<_> = session.actions.iter().flatten().collect();
        let mut allies = map_team(&session.my_team, &actions);
        let mut enemies = map_team(&session.their_team, &actions);
        let assigned_position = allies
            .iter()
            .find(|player| player.cell_id == session.local_player_cell_id)
            .and_then(|player| player.assigned_position.clone());
        let mut ally_bans = session.bans.my_team_bans;
        let mut enemy_bans = session.bans.their_team_bans;
        ally_bans.retain(|id| *id > 0);
        enemy_bans.retain(|id| *id > 0);
        for action in &actions {
            let ally = action.is_ally_action.or_else(|| {
                if allies
                    .iter()
                    .any(|player| player.cell_id == action.actor_cell_id)
                {
                    Some(true)
                } else if enemies
                    .iter()
                    .any(|player| player.cell_id == action.actor_cell_id)
                {
                    Some(false)
                } else {
                    None
                }
            });
            let Some(ally) = ally else { continue };
            if action.kind == "ban" && action.completed && action.champion_id > 0 {
                let bans = if ally {
                    &mut ally_bans
                } else {
                    &mut enemy_bans
                };
                if !bans.contains(&action.champion_id) {
                    bans.push(action.champion_id);
                }
            }
            if action.kind == "pick" && (action.completed || action.is_in_progress) {
                let team = if ally { &mut allies } else { &mut enemies };
                if !team
                    .iter()
                    .any(|player| player.cell_id == action.actor_cell_id)
                {
                    team.push(map_player(
                        &Player {
                            cell_id: action.actor_cell_id,
                            assigned_position: None,
                            champion_id: 0,
                            champion_pick_intent: 0,
                        },
                        &actions,
                    ));
                }
            }
        }
        let timer = session.timer.unwrap_or_default();
        let remaining_ms = timer.adjusted_time_left_in_phase.max(0);
        Self {
            local_player_cell_id: session.local_player_cell_id,
            assigned_position,
            allies,
            enemies,
            ally_bans,
            enemy_bans,
            timer: ChampSelectTimer {
                phase: timer.phase,
                remaining_ms,
                ends_at_ms: (!timer.is_infinite && timer.internal_now_in_epoch_ms > 0)
                    .then(|| timer.internal_now_in_epoch_ms.saturating_add(remaining_ms)),
                total_ms: timer.total_time_in_phase.max(0),
                is_infinite: timer.is_infinite,
            },
        }
    }
}

fn map_team(team: &[Player], actions: &[&Action]) -> Vec<ChampSelectPlayer> {
    team.iter()
        .map(|player| map_player(player, actions))
        .collect()
}

fn map_player(player: &Player, actions: &[&Action]) -> ChampSelectPlayer {
    let pick = actions.iter().rev().find(|action| {
        action.actor_cell_id == player.cell_id
            && action.kind == "pick"
            && (action.is_in_progress || action.completed)
    });
    let selected = positive_id(player.champion_id);
    let intent = positive_id(player.champion_pick_intent);
    let (picked_champion_id, hovered_champion_id) = match pick {
        Some(action) if action.completed => (selected.or(positive_id(action.champion_id)), None),
        Some(action) => (
            None,
            positive_id(action.champion_id).or(intent).or(selected),
        ),
        None => (selected, intent.filter(|id| Some(*id) != selected)),
    };
    ChampSelectPlayer {
        cell_id: player.cell_id,
        assigned_position: player
            .assigned_position
            .clone()
            .filter(|position| !position.is_empty()),
        picked_champion_id,
        hovered_champion_id,
        is_picking: pick.is_some_and(|action| action.is_in_progress && !action.completed),
    }
}

fn positive_id(id: i32) -> Option<i32> {
    (id > 0).then_some(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_draft_actions_picks_intent_bans_and_timer() {
        let session: Session =
            serde_json::from_str(include_str!("../fixtures/champ-select.json")).unwrap();
        let draft = ChampSelect::from(session);
        assert_eq!(draft.local_player_cell_id, 1);
        assert_eq!(draft.assigned_position.as_deref(), Some("middle"));
        assert_eq!(draft.allies[0].picked_champion_id, Some(103));
        assert_eq!(draft.allies[0].hovered_champion_id, None);
        assert_eq!(draft.allies[1].picked_champion_id, None);
        assert_eq!(draft.allies[1].hovered_champion_id, Some(51));
        assert!(draft.allies[1].is_picking);
        assert_eq!(draft.allies[2].hovered_champion_id, Some(16));
        assert!(!draft.allies[2].is_picking);
        assert_eq!(draft.enemies[0].picked_champion_id, Some(24));
        assert_eq!(draft.enemies[1].hovered_champion_id, Some(11));
        assert_eq!(draft.ally_bans, [157]);
        assert_eq!(draft.enemy_bans, [55, 777]);
        assert_eq!(draft.timer.phase, "BAN_PICK");
        assert_eq!(draft.timer.remaining_ms, 11000);
        assert_eq!(draft.timer.ends_at_ms, Some(1700000011000));
    }

    #[test]
    fn allows_actionless_selection_and_infinite_timer() {
        let session: Session = serde_json::from_value(serde_json::json!({
            "localPlayerCellId": 0,
            "myTeam": [{"cellId": 0, "championId": 450, "championPickIntent": 450}],
            "timer": {"phase": "FINALIZATION", "adjustedTimeLeftInPhase": -1, "totalTimeInPhase": 0, "isInfinite": true}
        })).unwrap();
        let draft = ChampSelect::from(session);
        assert_eq!(draft.allies[0].picked_champion_id, Some(450));
        assert_eq!(draft.allies[0].hovered_champion_id, None);
        assert_eq!(draft.assigned_position, None);
        assert_eq!(draft.timer.remaining_ms, 0);
        assert_eq!(draft.timer.ends_at_ms, None);
    }

    #[test]
    fn allows_null_positions_and_missing_timer_fields() {
        for timer in [
            serde_json::Value::Null,
            serde_json::json!({"phase": "BAN_PICK"}),
        ] {
            let session: Session = serde_json::from_value(serde_json::json!({
                "localPlayerCellId": 1,
                "myTeam": [{"cellId": 1, "assignedPosition": null}],
                "theirTeam": [{"cellId": 2}],
                "timer": timer,
            }))
            .unwrap();
            let draft = ChampSelect::from(session);
            assert_eq!(draft.assigned_position, None);
            assert_eq!(draft.enemies[0].assigned_position, None);
            assert_eq!(
                draft.timer.phase,
                timer["phase"].as_str().unwrap_or_default()
            );
            assert_eq!(draft.timer.remaining_ms, 0);
            assert_eq!(draft.timer.total_ms, 0);
            assert_eq!(draft.timer.ends_at_ms, None);
        }
    }
}
