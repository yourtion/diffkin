use glob::{MatchOptions, Pattern};
use std::{fs, io::Read, path::Path};

fn apply(text: &str, paths: &[String]) -> Result<Vec<String>, String> {
    let doc = text
        .parse::<toml::Table>()
        .map_err(|_| "无法解析 .diffkin.toml")?;
    let table = doc
        .get("ai")
        .and_then(|v| v.get("review"))
        .and_then(|v| v.as_table())
        .ok_or("缺少 [ai.review]")?;
    let mut out = vec![String::new(); paths.len()];
    let mut count = 0;
    for (field, value) in table {
        if !matches!(
            field.as_str(),
            "ignore" | "include" | "context" | "use_default_rules"
        ) {
            return Err(format!("未知速览规则 {field}"));
        }
        if field == "use_default_rules" && !value.is_bool() {
            return Err("use_default_rules 需要布尔值".into());
        }
    }
    if table.get("use_default_rules").and_then(|v| v.as_bool()) == Some(false) {
        out.fill("include".into())
    }
    for field in ["ignore", "context", "include"] {
        let Some(list) = table.get(field) else {
            continue;
        };
        for item in list.as_array().ok_or("规则需要路径数组")? {
            count += 1;
            let pat = item.as_str().ok_or("路径需要字符串")?;
            if pat.is_empty() || pat.len() > 256 || count > 128 || pat.matches('*').count() > 12 {
                return Err("路径规则过长或过多".into());
            }
            let glob = Pattern::new(pat).map_err(|_| "无效路径模式")?;
            for (slot, path) in out.iter_mut().zip(paths) {
                if glob.matches_with(
                    path,
                    MatchOptions {
                        require_literal_separator: true,
                        ..Default::default()
                    },
                ) {
                    *slot = format!("{field} {pat}")
                }
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn brief_rules(
    snapshot_id: String,
    paths: Vec<String>,
    state: tauri::State<'_, crate::Shared>,
) -> Result<Vec<String>, String> {
    let root = state
        .snapshot(&snapshot_id)
        .map_err(|_| "快照已失效")?
        .manifest(0, 0)
        .repository;
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&root).join(".diffkin.toml");
        let meta = match fs::symlink_metadata(&path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Ok(vec![String::new(); paths.len()])
            }
            Err(_) => return Err("无法检查项目规则".into()),
            Ok(m) => m,
        };
        if !meta.is_file() || meta.len() > 32768 {
            return Err("仅支持 32 KiB 内的普通规则文件".into());
        }
        let mut text = String::new();
        fs::File::open(path)
            .and_then(|f| f.take(32769).read_to_string(&mut text))
            .map_err(|_| "无法读取项目规则")?;
        if text.len() > 32768 {
            return Err("项目规则过大".into());
        }
        apply(&text, &paths)
    })
    .await
    .map_err(|_| "读取规则失败")?
}

#[test]
fn project_patterns() {
    let paths = ["a.ts", "docs/api/x.md", "docs/x.md", "vendor/x.ts"].map(String::from);
    assert_eq!(apply("[ai.review]\nignore=['vendor/**','**/*.md']\ncontext=['docs/**']\ninclude=['docs/api/**']",&paths).unwrap(),["","include docs/api/**","context docs/**","ignore vendor/**"]);
    assert!(apply("[ai.review]\ncommand='echo'", &paths).is_err());
}
