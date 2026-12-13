use serde::Deserialize;

pub const BASE_URL: &str = "https://127.0.0.1:2999/liveclientdata";

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameStats {
    pub game_time: f64,
    pub game_mode: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivePlayer {
    pub level: u32,
    pub current_gold: f64,
}

pub trait LiveClient {
    type Error: std::error::Error;

    fn game_stats(&self) -> Result<GameStats, Self::Error>;
    fn active_player(&self) -> Result<ActivePlayer, Self::Error>;
}
