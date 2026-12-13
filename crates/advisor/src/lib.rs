use haru_data::ChampionId;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Role {
    Top,
    Jungle,
    Mid,
    Bottom,
    Support,
}

#[derive(Debug, Clone, Copy)]
pub struct Draft<'a> {
    pub role: Role,
    pub allies: &'a [ChampionId],
    pub enemies: &'a [ChampionId],
    pub pool: &'a [ChampionId],
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Score {
    pub role: f64,
    pub counter: f64,
    pub synergy: f64,
    pub pool: f64,
}

impl Score {
    pub fn total(self) -> f64 {
        self.role + self.counter + self.synergy + self.pool
    }
}

pub trait MatchupRatings {
    fn role(&self, champion: ChampionId, role: Role) -> f64;
    fn counter(&self, champion: ChampionId, enemy: ChampionId) -> f64;
    fn synergy(&self, champion: ChampionId, ally: ChampionId) -> f64;
}

pub fn score(champion: ChampionId, draft: Draft<'_>, ratings: &impl MatchupRatings) -> Score {
    Score {
        role: ratings.role(champion, draft.role),
        counter: draft
            .enemies
            .iter()
            .map(|enemy| ratings.counter(champion, *enemy))
            .sum(),
        synergy: draft
            .allies
            .iter()
            .map(|ally| ratings.synergy(champion, *ally))
            .sum(),
        pool: f64::from(draft.pool.contains(&champion)),
    }
}
