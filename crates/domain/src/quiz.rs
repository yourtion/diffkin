use crate::{ExplanationProvider, ExplanationTool, LocalApiConnection};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct QuizEvidence {
    pub id: u32,
    pub path: String,
    pub diff: String,
}

#[derive(Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReviewQuizSource {
    pub snapshot_id: String,
    pub file_id: String,
    pub starts: Vec<u32>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct PreparedQuiz {
    pub review: bool,
    pub id: String,
    pub evidence: Vec<QuizEvidence>,
    pub added: u32,
    pub removed: u32,
    pub question_count: u8,
    pub tools: Vec<ExplanationTool>,
}

#[derive(Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuizRequest {
    pub prepared_id: String,
    pub provider: ExplanationProvider,
    pub model: String,
    #[ts(optional)]
    pub connection: Option<LocalApiConnection>,
    #[ts(optional)]
    pub prompt_template: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuizQuestion {
    pub prompt: String,
    pub choices: [String; 4],
    pub correct_index: u8,
    pub explanation: String,
    pub evidence_ids: Vec<u32>,
}

#[derive(Debug, Clone, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChangeQuiz {
    pub questions: Vec<QuizQuestion>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct QuizResult {
    pub prepared_id: String,
    pub quiz: ChangeQuiz,
}
