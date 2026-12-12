use std::{path::Path, process::Command};

#[test]
fn cli_exit_codes_and_json_match_comparison() {
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/correctness");
    let before = fixtures.join("condition.before.ts");
    let after = fixtures.join("condition.after.ts");
    let output = Command::new(env!("CARGO_BIN_EXE_diffkin"))
        .args([&before, &after])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    let json: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(json["schemaVersion"], 1);
    assert_eq!(json["added"], 1);
    let identical = Command::new(env!("CARGO_BIN_EXE_diffkin"))
        .args([&before, &before])
        .output()
        .unwrap();
    assert_eq!(identical.status.code(), Some(0));
    let missing = Command::new(env!("CARGO_BIN_EXE_diffkin"))
        .arg("--unknown")
        .output()
        .unwrap();
    assert_eq!(missing.status.code(), Some(2));
    assert!(missing.stdout.is_empty());
}

#[test]
fn structured_mode_and_repository_cli_share_the_application_results() {
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/correctness");
    let structured = Command::new(env!("CARGO_BIN_EXE_diffkin"))
        .arg("--structure")
        .args([
            fixtures.join("condition.before.ts"),
            fixtures.join("condition.after.ts"),
        ])
        .output()
        .unwrap();
    assert_eq!(structured.status.code(), Some(1));
    let json: serde_json::Value = serde_json::from_slice(&structured.stdout).unwrap();
    assert_eq!(json["raw"]["added"], 1);
    assert!(json["events"].is_array());
    let root = std::env::temp_dir().join(format!("diffkin-cli-repository-{}", std::process::id()));
    fs_create(&root);
    let initialized = Command::new("git")
        .args(["init", "-q"])
        .arg(&root)
        .output()
        .unwrap();
    assert!(initialized.status.success());
    std::fs::write(root.join("new.ts"), "const x = 1;\n").unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_diffkin"))
        .arg("--repo")
        .arg(&root)
        .args(["--mode", "worktree", "--untracked"])
        .output()
        .unwrap();
    assert_eq!(
        output.status.code(),
        Some(1),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let json: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(json["manifest"]["totalFiles"], 1);
    assert_eq!(json["files"][0]["file"]["after"], "const x = 1;\n");
    assert_eq!(json["files"][0]["analysis"]["raw"]["added"], 1);
    for i in 0..20 {
        std::fs::write(root.join(format!("new{i}.ts")), "// TODO: private-content").unwrap();
    }
    let review = Command::new(env!("CARGO_BIN_EXE_diffkin"))
        .arg("--repo")
        .arg(&root)
        .args(["--review", "--untracked"])
        .output()
        .unwrap();
    assert_eq!(review.status.code(), Some(1));
    let text = std::str::from_utf8(&review.stdout).unwrap();
    assert!(!text.contains("private-content") && !text.contains(root.to_str().unwrap()));
    let json: serde_json::Value = serde_json::from_str(text).unwrap();
    let entries = json["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 21);
    assert_eq!(
        entries
            .iter()
            .filter(|entry| entry["flags"][0]["rule"] == "R15")
            .count(),
        20
    );
    let invalid = Command::new(env!("CARGO_BIN_EXE_diffkin"))
        .arg("--repo")
        .arg(&root)
        .args(["--mode", "staged", "--untracked"])
        .output()
        .unwrap();
    assert_eq!(invalid.status.code(), Some(2));
    let _ = std::fs::remove_dir_all(root);
}
fn fs_create(path: &Path) {
    let _ = std::fs::remove_dir_all(path);
    std::fs::create_dir_all(path).unwrap();
}

#[test]
fn scoped_worktree_capture_reads_detailed_index_metadata_only_once() {
    let root = std::env::temp_dir().join(format!("diffkin-cli-scoped-scan-{}", std::process::id()));
    fs_create(&root);
    assert!(Command::new("git")
        .args(["init", "-q"])
        .arg(&root)
        .status()
        .unwrap()
        .success());
    std::fs::write(root.join("picked.txt"), "changed").unwrap();
    std::fs::write(root.join("outside.txt"), "other").unwrap();
    let trace = root.join(".git/git-trace");
    let output = Command::new(env!("CARGO_BIN_EXE_diffkin"))
        .arg("--repo")
        .arg(&root)
        .args(["--untracked", "--path-scope", "picked.txt"])
        .env("GIT_TRACE2_EVENT", &trace)
        .output()
        .unwrap();
    assert_eq!(
        output.status.code(),
        Some(1),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["manifest"]["totalFiles"], 1);
    assert_eq!(report["manifest"]["files"][0]["path"], "picked.txt");
    let events = std::fs::read_to_string(trace).unwrap();
    let mut detailed_scans = 0;
    for line in events.lines() {
        let event: serde_json::Value = serde_json::from_str(line).unwrap();
        if event["event"] != "start" {
            continue;
        }
        let args: Vec<&str> = event["argv"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|arg| arg.as_str())
            .collect();
        if args.contains(&"--debug") {
            detailed_scans += 1;
        }
        if args.contains(&"--debug") || args.contains(&"--others") {
            assert!(args.ends_with(&["--", "picked.txt"]), "{args:?}");
        }
    }
    assert_eq!(detailed_scans, 1);
    std::fs::remove_dir_all(root).unwrap();
}
