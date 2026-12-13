use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{Client, ClientError, client::send};

const PAGES: &str = "/lol-perks/v1/pages";
const CURRENT_PAGE: &str = "/lol-perks/v1/currentpage";
const INVENTORY: &str = "/lol-perks/v1/inventory";
const HARU_PAGE: &str = "Haru.GG";
const MY_SELECTION: &str = "/lol-champ-select/v1/session/my-selection";
const CURRENT_SUMMONER: &str = "/lol-summoner/v1/current-summoner";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuneLoadout {
    pub primary_style_id: i32,
    pub sub_style_id: i32,
    pub selected_perk_ids: Vec<i32>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Spells {
    pub spell1_id: i64,
    pub spell2_id: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunePage {
    id: i32,
    name: String,
    is_editable: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RuneInventory {
    can_add_custom_page: bool,
    custom_page_count: u32,
    owned_page_count: u32,
}

#[derive(Debug, PartialEq, Eq)]
enum RuneTarget {
    Create,
    Update(i32),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Summoner {
    summoner_id: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ItemSets {
    item_sets: Vec<Value>,
    #[serde(flatten)]
    metadata: serde_json::Map<String, Value>,
}

impl Client {
    pub async fn apply_runes(&self, loadout: &RuneLoadout) -> Result<i32, ClientError> {
        let _write = self.write_lock.lock().await;
        let pages: Vec<RunePage> = self.get(PAGES).await?;
        let inventory: RuneInventory = self.get(INVENTORY).await?;
        let target = match rune_target(&pages, &inventory, None) {
            Some(target) => target,
            None => {
                let current = self.get(CURRENT_PAGE).await?;
                rune_target(&pages, &inventory, Some(&current))
                    .ok_or(ClientError::NoWritableRunePage)?
            }
        };
        let body = json!({
            "name": HARU_PAGE,
            "primaryStyleId": loadout.primary_style_id,
            "subStyleId": loadout.sub_style_id,
            "selectedPerkIds": loadout.selected_perk_ids,
            "current": true,
        });
        let id = match target {
            RuneTarget::Create => {
                let page: RunePage = send(self.request(Method::POST, PAGES).json(&body))
                    .await?
                    .json()
                    .await?;
                page.id
            }
            RuneTarget::Update(id) => {
                let mut body = body;
                body["id"] = json!(id);
                send(
                    self.request(Method::PUT, &format!("{PAGES}/{id}"))
                        .json(&body),
                )
                .await?;
                id
            }
        };
        if id <= 0 {
            return Err(ClientError::InvalidResponse);
        }
        send(self.request(Method::PUT, CURRENT_PAGE).json(&id)).await?;
        Ok(id)
    }

    pub async fn apply_spells(&self, spells: Spells) -> Result<(), ClientError> {
        send(self.request(Method::PATCH, MY_SELECTION).json(&spells)).await?;
        Ok(())
    }

    pub async fn apply_item_set(&self, item_set: Value) -> Result<(), ClientError> {
        let _write = self.write_lock.lock().await;
        let summoner: Summoner = self.get(CURRENT_SUMMONER).await?;
        if summoner.summoner_id == 0 {
            return Err(ClientError::InvalidResponse);
        }
        let path = format!("/lol-item-sets/v1/item-sets/{}/sets", summoner.summoner_id);
        let mut sets: ItemSets = self.get(&path).await?;
        upsert_item_set(&mut sets.item_sets, item_set)?;
        send(self.request(Method::PUT, &path).json(&sets)).await?;
        Ok(())
    }
}

fn existing_haru_page(pages: &[RunePage]) -> Option<i32> {
    pages
        .iter()
        .find(|page| page.is_editable && page.id > 0 && page.name == HARU_PAGE)
        .map(|page| page.id)
}

fn has_page_capacity(inventory: &RuneInventory) -> bool {
    inventory.can_add_custom_page && inventory.custom_page_count < inventory.owned_page_count
}

fn rune_target(
    pages: &[RunePage],
    inventory: &RuneInventory,
    current: Option<&RunePage>,
) -> Option<RuneTarget> {
    if let Some(id) = existing_haru_page(pages) {
        return Some(RuneTarget::Update(id));
    }
    if has_page_capacity(inventory) {
        return Some(RuneTarget::Create);
    }
    current
        .filter(|page| page.is_editable && page.id > 0)
        .map(|page| RuneTarget::Update(page.id))
}

fn identity(item_set: &Value, property: &str) -> Option<String> {
    item_set
        .get(property)?
        .as_str()
        .filter(|value| !value.trim().is_empty())
        .map(str::to_owned)
}

fn upsert_item_set(sets: &mut Vec<Value>, mut incoming: Value) -> Result<(), ClientError> {
    let uid = identity(&incoming, "uid");
    let title = identity(&incoming, "title");
    let existing = match (&uid, &title) {
        (Some(uid), _) => sets.iter().position(|set| set["uid"].as_str() == Some(uid)),
        (None, Some(title)) => sets
            .iter()
            .position(|set| set["title"].as_str() == Some(title)),
        (None, None) => return Err(ClientError::MissingItemSetIdentity),
    };
    if uid.is_none() {
        let uid = existing
            .and_then(|index| identity(&sets[index], "uid"))
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        incoming["uid"] = json!(uid);
    }
    if let Some(index) = existing {
        sets[index] = incoming;
    } else {
        sets.push(incoming);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(id: i32, name: &str, is_editable: bool) -> RunePage {
        RunePage {
            id,
            name: name.into(),
            is_editable,
        }
    }

    #[test]
    fn chooses_haru_page_then_capacity_then_editable_current_page() {
        let free = RuneInventory {
            can_add_custom_page: true,
            custom_page_count: 1,
            owned_page_count: 2,
        };
        let full = RuneInventory {
            custom_page_count: 2,
            ..free
        };
        let locked = RuneInventory {
            can_add_custom_page: false,
            ..free
        };
        let current = page(5, "Mine", true);
        let preset = page(1, "Preset", false);
        assert_eq!(
            rune_target(
                &[page(1, HARU_PAGE, false), page(4, HARU_PAGE, true)],
                &free,
                Some(&current)
            ),
            Some(RuneTarget::Update(4))
        );
        assert_eq!(
            rune_target(&[], &free, Some(&current)),
            Some(RuneTarget::Create)
        );
        assert_eq!(
            rune_target(&[], &full, Some(&current)),
            Some(RuneTarget::Update(5))
        );
        assert_eq!(rune_target(&[], &locked, Some(&preset)), None);
        assert_eq!(rune_target(&[], &full, None), None);
    }

    #[test]
    fn updates_uid_first_and_preserves_unrelated_sets_and_metadata() {
        let mut list: ItemSets = serde_json::from_value(json!({
            "accountId": 25,
            "timestamp": 91,
            "extra": 42,
            "itemSets": [
                {"uid": "user", "title": "Mine", "futureField": ["keep"]},
                {"uid": "haru", "title": "Old Haru.GG"}
            ]
        }))
        .unwrap();
        let other = list.item_sets[0].clone();
        upsert_item_set(
            &mut list.item_sets,
            json!({"uid": "haru", "title": "Haru.GG"}),
        )
        .unwrap();
        upsert_item_set(
            &mut list.item_sets,
            json!({"title": "Haru.GG", "blocks": []}),
        )
        .unwrap();
        assert_eq!(list.item_sets.len(), 2);
        assert_eq!(list.item_sets[0], other);
        assert_eq!(
            list.item_sets[1],
            json!({"uid": "haru", "title": "Haru.GG", "blocks": []})
        );
        assert_eq!(serde_json::to_value(list).unwrap()["extra"], 42);
    }

    #[test]
    fn preserves_a_user_set_with_the_same_title_when_uid_is_provided() {
        let user = json!({"uid": "user", "title": "Haru.GG"});
        let mut sets = vec![user.clone()];
        upsert_item_set(&mut sets, json!({"uid": "haru", "title": "Haru.GG"})).unwrap();
        assert_eq!(sets.len(), 2);
        assert_eq!(sets[0], user);
        assert_eq!(sets[1]["uid"], "haru");
    }

    #[test]
    fn inserts_new_title_only_once_and_rejects_missing_identity() {
        let mut list = Vec::new();
        assert!(matches!(
            upsert_item_set(&mut list, json!({})),
            Err(ClientError::MissingItemSetIdentity)
        ));
        upsert_item_set(&mut list, json!({"title": "Haru.GG"})).unwrap();
        let uid = list[0]["uid"].clone();
        upsert_item_set(&mut list, json!({"title": "Haru.GG", "blocks": []})).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["uid"], uid);
        assert!(uid.as_str().is_some_and(|uid| !uid.is_empty()));
    }
}
