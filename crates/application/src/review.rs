//! Deterministic summaries of frozen changes. Neither source nor repository paths
//! are copied into the desktop index. One page holds the analysis gate at a time.
mod rules;

use diffkin_domain::{
    AnalysisResult, ComparisonManifest, FileSummary, FrozenFile, IndexState, LineKind,
    Presentation, RepositoryError, ReviewGroup, ReviewHunk, ReviewIndexEntry, ReviewPage,
    REVIEW_INDEX_VERSION, SCHEMA_VERSION,
};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

pub const PAGE_SIZE: usize = 16;
const MAX_HUNKS: usize = 2048;
const PAGE_TIME: Duration = Duration::from_millis(200);

fn check(cancel: &AtomicBool) -> Result<(), RepositoryError> {
    if cancel.load(Ordering::Relaxed) {
        return Err(RepositoryError::Cancelled {
            message: "Review cancelled".into(),
        });
    }
    Ok(())
}

pub fn page(
    manifest: ComparisonManifest,
    offset: u32,
    read: impl Fn(&str) -> Result<FrozenFile, RepositoryError>,
    cancel: &AtomicBool,
) -> Result<ReviewPage, RepositoryError> {
    check(cancel)?;
    let start = Instant::now();
    let mut entries = Vec::new();
    let mut hunks = 0;
    for summary in manifest.files.iter().take(PAGE_SIZE) {
        check(cancel)?;
        let entry = match read(&summary.id)
            .and_then(|file| index_file(&manifest.id, summary, file, cancel))
        {
            Ok(entry) => entry,
            Err(err @ (RepositoryError::Cancelled { .. } | RepositoryError::Stale { .. })) => {
                return Err(err)
            }
            Err(_) => empty(&manifest.id, summary, "failed", IndexState::Failed),
        };
        hunks += entry.hunks.len();
        entries.push(entry);
        if hunks >= MAX_HUNKS || start.elapsed() >= PAGE_TIME {
            break;
        }
    }
    check(cancel)?;
    Ok(ReviewPage {
        version: REVIEW_INDEX_VERSION,
        snapshot_id: manifest.id,
        total_files: manifest.total_files,
        offset,
        entries,
    })
}

fn empty(snapshot: &str, file: &FileSummary, rule: &str, state: IndexState) -> ReviewIndexEntry {
    let mut hash = Sha256::new();
    hash.update(REVIEW_INDEX_VERSION.to_be_bytes());
    hash.update(SCHEMA_VERSION.to_be_bytes());
    for value in [
        snapshot,
        &file.id,
        file.before_id.as_deref().unwrap_or_default(),
        file.after_id.as_deref().unwrap_or_default(),
        rule,
    ] {
        hash.update((value.len() as u64).to_be_bytes());
        hash.update(value);
    }
    let mut entry = ReviewIndexEntry {
        file_id: file.id.clone(),
        basis: format!("{:x}", hash.finalize()),
        state,
        hunks: Vec::new(),
        flags: Vec::new(),
        flags_truncated: false,
    };
    rules::path_flags(file, &mut entry);
    entry
}

fn index_file(
    snapshot: &str,
    summary: &FileSummary,
    file: FrozenFile,
    cancel: &AtomicBool,
) -> Result<ReviewIndexEntry, RepositoryError> {
    if summary.id != file.summary.id
        || summary.before_id != file.summary.before_id
        || summary.after_id != file.summary.after_id
    {
        return Err(RepositoryError::Stale {
            message: "Index file does not match the frozen manifest".into(),
        });
    }
    let result = crate::analyze_file(file, cancel)?;
    let file = &result.file;
    let Some(analysis) = result.analysis else {
        let partial = file.before_truncated
            || file.after_truncated
            || !diffkin_analysis::supports_detail(
                file.before.as_deref().unwrap_or_default(),
                file.after.as_deref().unwrap_or_default(),
            );
        return Ok(empty(
            snapshot,
            summary,
            diffkin_domain::METADATA_RULE_VERSION,
            if partial {
                IndexState::Partial
            } else {
                IndexState::Metadata
            },
        ));
    };
    let mut entry = empty(
        snapshot,
        summary,
        &analysis.rule_version,
        IndexState::Complete,
    );
    let base_group = rules::group(file);
    let proven = proven_edits(&analysis);
    let lines = &analysis.raw.lines;
    let mut start = 0;
    while start < lines.len() {
        check(cancel)?;
        if lines[start].kind == LineKind::Equal {
            start += 1;
            continue;
        }
        if entry.hunks.len() == MAX_HUNKS {
            entry.state = IndexState::Partial;
            break;
        }
        let mut end = start;
        let mut hash = Sha256::new();
        hash.update(&entry.basis);
        hash.update((start as u32).to_be_bytes());
        let mut added = 0;
        let mut before_line = None;
        let mut after_line = None;
        let mut format = true;
        while end < lines.len() && lines[end].kind != LineKind::Equal {
            let line = &lines[end];
            format &= proven.contains(&(end as u32));
            let insert = line.kind == LineKind::Insert;
            added += u32::from(insert);
            hash.update([u8::from(insert)]);
            hash.update((line.text.len() as u32).to_be_bytes());
            hash.update(&line.text);
            before_line = before_line.or(line.old_line);
            after_line = after_line.or(line.new_line);
            end += 1;
        }
        hash.update((end as u32).to_be_bytes());
        entry.hunks.push(ReviewHunk {
            id: format!("{:x}", hash.finalize()),
            start: start as u32,
            end: end as u32,
            group: if format {
                ReviewGroup::Format
            } else {
                base_group
            },
            added,
            removed: (end - start) as u32 - added,
            before_line,
            after_line,
        });
        start = end;
    }
    if entry.hunks.is_empty() {
        entry.state = IndexState::NoTextChange;
    }
    rules::scan(file, lines, &mut entry, cancel)?;
    Ok(entry)
}

// A structural event can overlap other edits. Only explicit, fully proven
// format events qualify, and every edit in a hunk must qualify independently.
fn proven_edits(analysis: &AnalysisResult) -> HashSet<u32> {
    let covered: HashSet<_> = analysis
        .coverage
        .iter()
        .filter(|item| item.presentation == Presentation::FoldedFormat)
        .flat_map(|item| item.event_ids.iter().map(move |id| (item.raw_edit_id, id)))
        .collect();
    analysis
        .events
        .iter()
        .filter(|event| {
            event.facets == ["format"]
                && event
                    .raw_edit_ids
                    .iter()
                    .all(|id| covered.contains(&(*id, &event.id)))
        })
        .flat_map(|event| event.raw_edit_ids.iter().copied())
        .collect()
}
