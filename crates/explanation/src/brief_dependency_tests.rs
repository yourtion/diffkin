use super::tests::{options, sample};
use super::*;
use std::sync::Arc;

fn build(opts: BriefOptions, files: &[(String, Arc<FileAnalysis>)]) -> PreparedBrief {
    let mut opts = opts;
    opts.sources = files
        .iter()
        .map(|(repo, f)| BriefSource {
            snapshot_id: repo.clone(),
            file_id: f.file.summary.id.clone(),
        })
        .collect();
    prepare(
        opts,
        |source| {
            Ok(files
                .iter()
                .find(|(repo, f)| {
                    *repo == source.snapshot_id && f.file.summary.id == source.file_id
                })
                .unwrap()
                .1
                .clone())
        },
        &AtomicBool::new(false),
    )
    .unwrap()
}
fn fixture(repo: &str, path: &str, body: &str) -> (String, Arc<FileAnalysis>) {
    let mut f = sample(body);
    let summary = &mut Arc::make_mut(&mut f).file.summary;
    summary.id = path.into();
    summary.path = path.into();
    (repo.into(), f)
}
fn evidence(p: &PreparedBrief) -> HashSet<Location> {
    p.evidence.iter().flatten().copied().collect()
}
fn bytes(p: &PreparedBrief) -> u32 {
    p.preview
        .batches
        .iter()
        .filter(|b| b.reused.is_none())
        .map(|b| b.bytes)
        .sum()
}
fn populate(cache: &mut BriefCache, p: &mut PreparedBrief) {
    cache.restore(p, |_| Ok("repo".into())).unwrap();
    for (i, locations) in p.evidence.iter().enumerate() {
        let &(file, block, after, line) = locations.iter().next().unwrap();
        cache.remember(
            p,
            i,
            &BriefAnswer {
                rejected: 0,
                points: vec![BriefPoint {
                    file,
                    block,
                    line,
                    side: if after {
                        ExplanationSide::After
                    } else {
                        ExplanationSide::Before
                    },
                    title: "test".into(),
                    detail: "evidence".into(),
                    kind: BriefKind::Summary,
                }],
            },
        );
    }
}
#[test]
fn incremental_rechecks_linked_files_and_keeps_unrelated_answers() {
    let mut files = [
        fixture(
            "one",
            "views/app.ts",
            "import {x} from '../lib';\nexport const n=x;",
        ),
        fixture("one", "lib/index.ts", "export {x} from '../core/value';"),
        fixture(
            "one",
            "core/value.ts",
            "import '../views/app';\nexport const x=1;",
        ),
        fixture(
            "one",
            "docs/example.ts",
            "// import '../views/app';\nconst text=\"import '../core/value'\";",
        ),
    ];
    let mut opts = options();
    opts.by_module = true;
    let directory = build(opts.clone(), &files);
    opts.by_module = false;
    opts.by_dependency = true;
    opts.reuse_profile = Some("service".into());
    let mut linked = build(opts.clone(), &files);
    assert_eq!(linked.preview.dependency_count, 3);
    assert_eq!(linked.preview.batches.len(), 2);
    assert_eq!(directory.preview.batches.len(), 4);
    assert_eq!(evidence(&linked), evidence(&directory));
    assert!(!linked.preview.batches[0].prompt.contains("docs/example"));
    assert_eq!(linked.preview.batches[0].file_count, 3);
    let mut cache = BriefCache::default();
    populate(&mut cache, &mut linked);
    let restore = |cache: &mut BriefCache, mut p: PreparedBrief| {
        cache.restore(&mut p, |_| Ok("repo".into())).unwrap();
        p
    };
    for (id, _) in &mut files {
        *id = "two".into();
    }
    let same = restore(&mut cache, build(opts.clone(), &files));
    assert_eq!(bytes(&same), 0);
    let mut stale = build(opts.clone(), &files);
    // Simulate stale line coordinates without changing file identity.
    stale.evidence[0] = HashSet::from([(0, 100, true, 100)]);
    assert!(restore(&mut cache, stale).preview.batches[0]
        .reused
        .is_none());
    let mut other = build(opts.clone(), &files);
    cache.restore(&mut other, |_| Ok("other".into())).unwrap();
    assert_eq!(bytes(&other), bytes(&linked));
    for field in 0..4 {
        let mut changed = opts.clone();
        match field {
            0 => changed.model.push('x'),
            1 => changed.intent.push('x'),
            2 => changed.reuse_profile = Some("other".into()),
            _ => changed.responses = true,
        }
        assert!(restore(&mut cache, build(changed, &files))
            .preview
            .batches
            .iter()
            .all(|b| b.reused.is_none()));
    }
    files[2] = fixture(
        "two",
        "core/value.ts",
        "import '../views/app';\nexport const x=2;",
    );
    let updated = restore(&mut cache, build(opts.clone(), &files));
    assert!(updated.preview.batches[0].reused.is_none());
    assert!(updated.preview.batches[1].reused.is_some());
    files[2] = fixture(
        "two",
        "core/value.ts",
        "import '../views/app';\nexport const x=1;",
    );
    files[3] = fixture("two", "docs/example.ts", "const note='updated';");
    let docs = restore(&mut cache, build(opts, &files));
    assert!(docs.preview.batches[0].reused.is_some());
    assert!(docs.preview.batches[1].reused.is_none());
    eprintln!(
        "directory={} linked={} unchanged={} core={} docs={}",
        bytes(&directory),
        bytes(&linked),
        bytes(&same),
        bytes(&updated),
        bytes(&docs)
    );
}

#[test]
fn unselected_ambiguous_and_cross_snapshot_targets_are_not_guessed() {
    let files = [
        fixture(
            "one",
            "a.ts",
            "import './lib';\nimport './missing';\nimport('../app');",
        ),
        fixture("one", "lib.ts", "export const x=1;"),
        fixture("one", "lib.js", "export const x=1;"),
        fixture("two", "missing.ts", "export const y=2;"),
    ];
    let mut opts = options();
    opts.by_dependency = true;
    let p = build(opts, &files);
    assert_eq!(p.preview.dependency_count, 0);
    assert_eq!(p.preview.batches.len(), 2);
    assert!(!p.preview.batches[0].prompt.contains("missing.ts"));
}

#[test]
#[ignore = "requires a local diffkin CLI JSON capture"]
fn compare_capture() {
    let capture: Value = serde_json::from_slice(
        &std::fs::read(std::env::var("DIFFKIN_ACCEPTANCE_JSON").unwrap()).unwrap(),
    )
    .unwrap();
    let cancel = AtomicBool::new(false);
    let files: Vec<_> = capture["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| {
            let file: FrozenFile = serde_json::from_value(v["file"].clone()).unwrap();
            (
                "one".into(),
                Arc::new(diffkin_application::analyze_file(file, &cancel).unwrap()),
            )
        })
        .collect();
    let mut opts = options();
    let ordinary = build(opts.clone(), &files);
    // Replay the desktop defaults on the pinned 51-file fixture.
    let mut policy = opts.clone();
    policy.sources.clear();
    for (id, f) in &files {
        let path = &f.file.summary.path;
        if matches!(
            path.as_str(),
            "README.md" | "docs/architecture.md" | "Cargo.lock"
        ) {
            policy.context.push(BriefSource {
                snapshot_id: id.clone(),
                file_id: f.file.summary.id.clone(),
            });
        } else if path != "packages/protocol/src/generated.ts" {
            policy.sources.push(BriefSource {
                snapshot_id: id.clone(),
                file_id: f.file.summary.id.clone(),
            });
        }
    }

    for repeat in [false, true] {
        policy.repeat_context = repeat;
        for mode in ["size", "directory", "linked"] {
            policy.by_module = mode == "directory";
            policy.by_dependency = mode == "linked";
            let p = prepare(
                policy.clone(),
                |s| {
                    Ok(files
                        .iter()
                        .find(|(_, f)| f.file.summary.id == s.file_id)
                        .unwrap()
                        .1
                        .clone())
                },
                &cancel,
            )
            .unwrap();
            eprintln!(
                "policy repeat={repeat} {mode} files={} batches={} user={}",
                p.preview.file_count,
                p.preview.batches.len(),
                bytes(&p)
            );
        }
    }
    opts.by_module = true;
    let directory = build(opts.clone(), &files);
    opts.by_module = false;
    opts.by_dependency = true;
    opts.reuse_profile = Some("test".into());
    let mut linked = build(opts.clone(), &files);
    let edges = linked
        .preview
        .batches
        .iter()
        .flat_map(|b| {
            let data: Value = serde_json::from_str(&b.prompt).unwrap();
            serde_json::from_value::<Vec<(u32, u32)>>(data["imports"].clone()).unwrap()
        })
        .collect::<HashSet<_>>();
    for (name, p) in [
        ("size", &ordinary),
        ("directory", &directory),
        ("linked", &linked),
    ] {
        assert_eq!(evidence(p), evidence(&ordinary));
        let together = edges
            .iter()
            .filter(|(a, b)| {
                p.evidence.iter().any(|set| {
                    set.iter().any(|loc| loc.0 == *a) && set.iter().any(|loc| loc.0 == *b)
                })
            })
            .count();
        eprintln!(
            "{name} files={} batches={} together={}/{} user={} with_system={}",
            p.preview.file_count,
            p.preview.batches.len(),
            together,
            edges.len(),
            bytes(p),
            bytes(p) as usize + p.preview.batches.len() * p.preview.system.len()
        );
    }

    let mut cache = BriefCache::default();
    populate(&mut cache, &mut linked);
    for path in [
        "apps/desktop/src/App.tsx",
        "apps/desktop/src-tauri/src/main.rs",
    ] {
        let mut updated = files.clone();
        let Some((_, item)) = updated
            .iter_mut()
            .find(|(_, v)| v.file.summary.path == path)
        else {
            continue;
        };
        let mut file = item.file.clone();
        file.after
            .as_mut()
            .unwrap()
            .push_str("\n// incremental probe\n");
        *item = Arc::new(diffkin_application::analyze_file(file, &cancel).unwrap());
        let mut refresh = build(opts.clone(), &updated);
        let full = bytes(&refresh);
        cache.restore(&mut refresh, |_| Ok("repo".into())).unwrap();
        let hits = refresh
            .preview
            .batches
            .iter()
            .filter(|b| b.reused.is_some())
            .count();
        eprintln!(
            "{path}: reused {hits}/{}; pending {} of {full} bytes",
            refresh.preview.batches.len(),
            bytes(&refresh)
        );
    }
}
