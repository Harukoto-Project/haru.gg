use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct PatchVersion(pub String);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct ChampionId(pub u32);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Champion {
    pub id: ChampionId,
    pub key: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChampionStats {
    pub champion_id: ChampionId,
    pub games: u64,
    pub win_rate: f64,
}

pub trait DataDragon {
    type Error: std::error::Error;

    fn patches(&self) -> Result<Vec<PatchVersion>, Self::Error>;
    fn champions(&self, patch: &PatchVersion) -> Result<Vec<Champion>, Self::Error>;
}

pub trait StatsSource {
    type Error: std::error::Error;

    fn champion_stats(&self, patch: &PatchVersion) -> Result<Vec<ChampionStats>, Self::Error>;
}

pub trait PatchCache<T> {
    type Error: std::error::Error;

    fn load(&self, patch: &PatchVersion) -> Result<Option<T>, Self::Error>;
    fn save(&mut self, patch: &PatchVersion, entry: &T) -> Result<(), Self::Error>;
}
