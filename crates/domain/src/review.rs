use serde::Serialize;
use ts_rs::TS;

/// Bump when changing partitioning, evidence or rule semantics.
pub const REVIEW_INDEX_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "kebab-case")]
pub enum ReviewGroup {
    Behavior,
    Test,
    Config,
    Generated,
    Format,
    Unassigned,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "kebab-case")]
pub enum IndexState {
    Complete,
    NoTextChange,
    Metadata,
    Partial,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
pub enum ReviewRule {
    R01,
    R04,
    R05,
    R08,
    R11,
    R12,
    R15,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFlag {
    pub rule: ReviewRule,
    /// One-based added line. File-level rules never invent a source location.
    pub after_line: Option<u32>,
    pub raw_index: Option<u32>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct ReviewHunk {
    pub id: String,
    /// Half-open interval in AnalysisResult.raw.lines.
    pub start: u32,
    pub end: u32,
    pub group: ReviewGroup,
    pub added: u32,
    pub removed: u32,
    pub before_line: Option<u32>,
    pub after_line: Option<u32>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct ReviewIndexEntry {
    pub file_id: String,
    pub basis: String,
    pub state: IndexState,
    pub hunks: Vec<ReviewHunk>,
    pub flags: Vec<ReviewFlag>,
    pub flags_truncated: bool,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct ReviewPage {
    pub version: u32,
    pub snapshot_id: String,
    pub total_files: u32,
    pub offset: u32,
    pub entries: Vec<ReviewIndexEntry>,
}
