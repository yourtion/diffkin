use crate::{ExplanationProvider, ExplanationSide, LocalApiConnection};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Clone, Copy, Deserialize, Serialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum BriefEffort {
    Low,
    Medium,
    High,
}

#[derive(Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BriefSource {
    pub snapshot_id: String,
    pub file_id: String,
}

#[derive(Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BriefOptions {
    #[serde(default)]
    pub responses: bool,
    #[serde(default)]
    pub stream: bool,
    pub effort: Option<BriefEffort>,
    #[serde(default)]
    pub by_module: bool,
    #[serde(default)]
    pub by_dependency: bool,
    pub reuse_profile: Option<String>,
    #[serde(default)]
    pub repeat_context: bool,
    #[serde(default)]
    pub context: Vec<BriefSource>,
    pub sources: Vec<BriefSource>,
    pub intent: String,
    pub template: String,
    pub provider: ExplanationProvider,
    pub base_url: String,
    pub model: String,
}

#[derive(Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct BriefBatch {
    pub reused: Option<BriefAnswer>,
    pub prompt: String,
    pub bytes: u32,
    pub file_count: u32,
    pub block_count: u32,
}

#[derive(Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct BriefPreview {
    pub dependency_count: u32,
    pub id: String,
    pub batches: Vec<BriefBatch>,
    pub system: String,
    pub file_count: u32,
    pub skipped: u32,
    pub block_count: u32,
}

#[derive(Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BriefRequest {
    pub prepared_id: String,
    pub batch: u32,
    pub connection: Option<LocalApiConnection>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum BriefKind {
    Summary,
    Risk,
}

#[derive(Clone, Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BriefPoint {
    pub kind: BriefKind,
    pub title: String,
    pub detail: String,
    pub file: u32,
    pub block: u32,
    pub side: ExplanationSide,
    pub line: u32,
}

#[derive(Clone, Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct BriefAnswer {
    pub points: Vec<BriefPoint>,
    pub rejected: u32,
}
