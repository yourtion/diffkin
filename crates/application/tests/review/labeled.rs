use super::{file, index};
use diffkin_domain::ReviewRule::{self, *};

type Finding = (ReviewRule, Option<u32>);

// Relative path, before, after, expected rule and new-side line (None for file evidence).
const CASES: &[(&str, &str, &str, &[Finding])] = &[
    (
        "src/read.ts",
        "const id = input.id;\n",
        "// @ts-ignore\nconst id = input.id;\n",
        &[(R01, Some(1))],
    ),
    (
        "src/load.tsx",
        "export function load() {\n  return data;\n}\n",
        "export function load() {\n  return data as any; // FIXME\n}\n",
        &[(R01, Some(2)), (R15, Some(2))],
    ),
    (
        "src/read.rs",
        "fn read() {}\n",
        "#[allow(dead_code)]\nfn read() {}\n",
        &[(R01, Some(1))],
    ),
    (
        "parser.py",
        "id = parse()\n",
        "id = parse()  # type: ignore[arg-type]\n",
        &[(R01, Some(1))],
    ),
    (
        "src/guide.ts",
        "export type Id = string;\n",
        "// Avoid casting as any here\nexport type Id = string;\n",
        &[],
    ),
    ("src/removed.ts", "// @ts-ignore\nrun();\n", "run();\n", &[]),
    (
        "src/load.js",
        "load();\n",
        "try { load(); } catch (err) {}\n",
        &[(R04, Some(1))],
    ),
    (
        "src/run.ts",
        "start();\nrun();\n",
        "start();\ntry { run(); } catch {\n\n}\n",
        &[(R04, Some(2))],
    ),
    (
        "fetch.py",
        "fetch()\n",
        "try:\n    fetch()\nexcept OSError:\n    pass\n",
        &[(R04, Some(3))],
    ),
    (
        "src/fail.js",
        "run();\n",
        "try { run(); } catch {\n  fail();\n}\n",
        &[],
    ),
    (
        "src/comment.js",
        "read();\n",
        "// catch {} loses errors\nread();\n",
        &[],
    ),
    (
        "src/auth.test.ts",
        "test('login', login);\n",
        "test.only('login', login);\n",
        &[(R05, Some(1))],
    ),
    (
        "tests/load.rs",
        "#[test]\nfn load() {}\n",
        "#[test]\n#[ignore = \"slow\"]\nfn load() {}\n",
        &[(R05, Some(2))],
    ),
    (
        "LoginTest.java",
        "@Test\nvoid login() {}\n",
        "@Test\n@Ignore(\"slow\")\nvoid login() {}\n",
        &[(R05, Some(2))],
    ),
    (
        "test_cache.py",
        "def test_cache(): pass\n",
        "@pytest.mark.skipif(offline, reason='offline')\ndef test_cache(): pass\n",
        &[(R05, Some(1))],
    ),
    ("src/data.ts", "test.run();\n", "test.skip(1);\n", &[]),
    (
        "SortTest.kt",
        "fun sort() {}\n",
        "@IgnoreCase\nfun sort() {}\n",
        &[],
    ),
    (
        "test_data.py",
        "def test_data(): pass\n",
        "@pytest.mark.skippable\ndef test_data(): pass\n",
        &[],
    ),
    ("tests/ui.snap", "red\n", "green\n", &[(R08, None)]),
    ("__snapshots__/a.txt", "one\n", "two\n", &[(R08, None)]),
    ("snapshots/a.snapshot", "one\n", "two\n", &[]),
    (
        "app/package.json",
        r#"{"peerDependencies":{"ui":"^1"}}"#,
        r#"{"peerDependencies":{"ui":"^2"}}"#,
        &[(R11, None)],
    ),
    (
        "lib/Cargo.toml",
        "[target.'cfg(unix)'.dependencies]\n",
        "[target.'cfg(unix)'.dependencies]\nlibc = '0.2'\n",
        &[(R11, None)],
    ),
    (
        "Cargo.toml",
        "[workspace.dependencies]\nfoo = '1'\n",
        "[workspace.dependencies]\nfoo = '2'\n",
        &[(R11, None)],
    ),
    (
        "old/package.json",
        r#"{"dependencies":{"a":"1"}}"#,
        r#"{"dependencies":{}}"#,
        &[],
    ),
    (
        "util/Cargo.toml",
        "[dependencies]\na='1'\nb='2'\n",
        "[dependencies]\nb='2'\na='1'\n",
        &[],
    ),
    (
        ".github/workflows/test.yml",
        "name: CI\n",
        "name: Tests\n",
        &[(R12, None)],
    ),
    (
        "app/.env.example",
        "PORT=80\n",
        "PORT=8080\n",
        &[(R12, None)],
    ),
    ("docs/ci.yml", "name: CI\n", "name: Tests\n", &[]),
    (
        "src/lib.rs",
        "// TODO earlier\nfn run() {}\n",
        "// TODO earlier\nfn run() {}\n// XXX investigate\n// TODO follow up\n",
        &[(R15, Some(3)), (R15, Some(4))],
    ),
    ("constants.py", "COUNT = 1\n", "TODO_COUNT = 1\n", &[]),
    (
        "src/clean.go",
        "// FIXME\npackage clean\n",
        "package clean\n",
        &[],
    ),
];

#[test]
fn labeled_edits_match_rules_and_evidence() {
    let mut hits = 0;
    let mut extra = Vec::new();
    let mut missed = Vec::new();
    for &(path, before, after, expected) in CASES {
        let entry = index(file(path, before, after));
        assert!(!entry.flags_truncated, "{path}");
        let mut pending = expected.to_vec();
        for flag in entry.flags {
            assert_eq!(
                flag.after_line.is_some(),
                flag.raw_index.is_some(),
                "{path}"
            );
            let finding = (flag.rule, flag.after_line);
            if let Some(i) = pending.iter().position(|&item| item == finding) {
                pending.swap_remove(i);
                hits += 1;
            } else {
                extra.push((path, finding));
            }
        }
        missed.extend(pending.into_iter().map(|finding| (path, finding)));
    }
    eprintln!(
        "{} edits, TP={hits}, FP={}, FN={}",
        CASES.len(),
        extra.len(),
        missed.len()
    );
    assert!(
        extra.is_empty() && missed.is_empty(),
        "unexpected: {extra:?}\nmissing: {missed:?}"
    );
}
