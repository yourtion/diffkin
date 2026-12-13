use super::*;
use std::collections::BTreeSet;

fn packages(text: &str, cargo: bool) -> BTreeSet<&str> {
    if cargo {
        text.split("[[package]]")
            .skip(1)
            .filter_map(|block| {
                let block = block.trim_start().strip_prefix("name = ")?;
                let (name, rest) = block.split_once('\n')?;
                let version = rest.strip_prefix("version = ")?.lines().next()?;
                Some(&block[..name.len() + 1 + "version = ".len() + version.len()])
            })
            .collect()
    } else {
        text.split_once("\npackages:\n")
            .map(|(_, rest)| {
                rest.lines()
                    .take_while(|l| l.is_empty() || l.starts_with(' '))
                    .filter_map(|l| l.strip_prefix("  ")?.strip_suffix(':'))
                    .filter(|s| !s.starts_with(' ') && s.contains('@'))
                    .collect()
            })
            .unwrap_or_default()
    }
}

pub(super) fn reference(file: &FileAnalysis) -> Result<Value, RepositoryError> {
    let path = &file.file.summary.path;
    let name = path.rsplit('/').next().unwrap_or("");
    if matches!(name, "Cargo.lock" | "pnpm-lock.yaml") {
        let parse = |text: &Option<String>| {
            packages(text.as_deref().unwrap_or_default(), name == "Cargo.lock")
                .into_iter()
                .map(str::to_owned)
                .collect::<BTreeSet<_>>()
        };
        let before = parse(&file.file.before);
        let after = parse(&file.file.after);
        if before.is_empty() && after.is_empty() {
            return Err(invalid("无法提取锁文件版本，请改为审查或忽略"));
        }
        return Ok(
            json!({"path":path,"removed":before.difference(&after).collect::<Vec<_>>(),"added":after.difference(&before).collect::<Vec<_>>()}),
        );
    }
    let analysis = file
        .analysis
        .as_ref()
        .ok_or_else(|| invalid("上下文不可分析，请移除该文件"))?;
    let mut edits = vec![];
    let mut size = 0;
    for line in analysis
        .raw
        .lines
        .iter()
        .filter(|l| l.kind != LineKind::Equal)
    {
        size += line.text.len() + 8;
        if size > 16384 {
            return Err(invalid("上下文超过 16 KiB，请减少上下文文件"));
        }
        edits.push((
            if line.kind == LineKind::Insert {
                "+"
            } else {
                "-"
            },
            &line.text,
        ));
    }
    Ok(json!({"path":path,"changes":edits}))
}

#[test]
fn lock_versions_only() {
    let cargo = packages(
        "[[package]]\nname = \"a\"\nversion = \"1\"\nchecksum = \"private\"",
        true,
    );
    assert_eq!(
        cargo.into_iter().collect::<Vec<_>>(),
        ["\"a\"\nversion = \"1\""]
    );
    assert_eq!(
        packages(
            "version: 9\npackages:\n  a@1:\n    integrity: secret\nsnapshots:\n  b@2:",
            false
        )
        .into_iter()
        .collect::<Vec<_>>(),
        ["a@1"]
    );
}

#[test]
fn context_is_local_and_not_evidence() {
    let mut opts = tests::options();
    let first = opts.sources[0].clone();
    let mut second = first.clone();
    second.snapshot_id = "other".into();
    opts.sources.push(second);
    let mut doc = first;
    doc.file_id = "doc".into();
    opts.context.push(doc);
    let preview = prepare(
        opts,
        |s| {
            let mut file = tests::sample(if s.file_id == "doc" {
                "REFERENCE_ONLY"
            } else {
                "change"
            });
            std::sync::Arc::get_mut(&mut file).unwrap().file.summary.id = s.file_id.clone();
            Ok(file)
        },
        &AtomicBool::new(false),
    )
    .unwrap();
    assert_eq!(preview.preview.batches.len(), 2);
    assert!(preview.preview.batches[0].prompt.contains("REFERENCE_ONLY"));
    assert!(!preview.preview.batches[1].prompt.contains("REFERENCE_ONLY"));
    assert!(preview.evidence[0].iter().all(|loc| loc.0 == 0));
}

#[test]
fn repeated_context_is_opt_in_even_when_one_file_spans_batches() {
    for repeat in [false, true] {
        let mut opts = tests::options();
        opts.repeat_context = repeat;
        let mut doc = opts.sources[0].clone();
        doc.file_id = "doc".into();
        opts.context.push(doc);
        let large = "short change\n".repeat(3000);
        let preview = prepare(
            opts,
            |s| {
                let mut file = tests::sample(if s.file_id == "doc" {
                    "REFERENCE_ONLY"
                } else {
                    &large
                });
                std::sync::Arc::get_mut(&mut file).unwrap().file.summary.id = s.file_id.clone();
                Ok(file)
            },
            &AtomicBool::new(false),
        )
        .unwrap();
        assert!(preview.preview.batches.len() > 1);
        for (i, batch) in preview.preview.batches.iter().enumerate() {
            assert_eq!(batch.prompt.contains("REFERENCE_ONLY"), repeat || i == 0);
            assert!(batch.prompt.len() <= CONTEXT_BYTES);
        }
        assert_eq!(
            preview.evidence.iter().map(|e| e.len()).sum::<usize>(),
            3001
        );
    }
}
