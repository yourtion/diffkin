//! Trusted application profiles. Requests carry an opaque ID, never a command.
use super::{invalid, local_api, process, ModelTask};
use diffkin_domain::{LocalApiConnection, RepositoryError};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{atomic::AtomicBool, Mutex, OnceLock},
    time::{Duration, Instant},
};
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub model: String,
    pub responses: bool,
    pub source: Source,
    pub ttl_minutes: u32,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Source {
    Manual,
    Environment { variable: String },
    Command { program: String, args: Vec<String> },
}
impl Profile {
    pub fn validate(&self) -> Result<(), RepositoryError> {
        local_api::endpoint(&self.base_url)?;
        if [&self.name, &self.model, &self.base_url]
            .iter()
            .any(|v| v.is_empty() || v.trim() != v.as_str() || v.chars().any(char::is_control))
            || self.name.len() > 120
            || self.model.len() > 200
            || self.ttl_minutes > 1440
        {
            return Err(invalid("请检查服务名、模型、地址和缓存时间"));
        }
        match &self.source {
            Source::Environment { variable }
                if variable.is_empty()
                    || variable.len() > 128
                    || !variable
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'_') =>
            {
                return Err(invalid("请输入有效的环境变量名"))
            }
            Source::Command { program, args } => {
                if !cfg!(unix) {
                    return Err(invalid("外部命令暂支持 macOS 和 Linux"));
                }
                if !Path::new(program).is_absolute()
                    || program.len() > 2048
                    || args.len() > 64
                    || args.iter().map(String::len).sum::<usize>() > 4096
                    || args
                        .iter()
                        .chain([program])
                        .any(|s| s.chars().any(char::is_control))
                {
                    return Err(invalid("请使用可信程序的绝对路径，参数逐项填写"));
                }
            }
            _ => {}
        }
        Ok(())
    }
    fn read(&self, cancel: &AtomicBool) -> Result<String, RepositoryError> {
        let value = match &self.source {
            Source::Manual => return Err(invalid("请重新输入该服务的会话密钥")),
            Source::Environment { variable } => {
                std::env::var(variable).map_err(|_| invalid("应用未读取到指定环境变量"))?
            }
            Source::Command { program, args } => {
                let scratch = super::Scratch::new()?;
                let mut cmd = super::isolated_command(Path::new(program), &scratch.0);
                cmd.args(args);
                process::run(&mut cmd, "", cancel, Duration::from_secs(10), None).map_err(|e| {
                    match e {
                        RepositoryError::Cancelled { .. } => e,
                        RepositoryError::BudgetExceeded { .. } => invalid("凭据命令超时或输出过长"),
                        _ => invalid("凭据命令失败，请检查程序路径、权限和登录状态"),
                    }
                })?
            }
        };
        let key = value
            .strip_suffix("\r\n")
            .or_else(|| value.strip_suffix('\n'))
            .unwrap_or(&value);
        validate_key(key)?;
        Ok(key.to_owned())
    }
}
fn validate_key(key: &str) -> Result<(), RepositoryError> {
    if key.is_empty() || key.len() > 4096 || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(invalid("凭据必须为单行非空密钥，最长 4096 字节"));
    }
    Ok(())
}

struct Cached {
    value: String,
    expires: Option<Instant>,
}
#[derive(Default)]
struct Vault {
    directory: Option<PathBuf>,
    profiles: Vec<Profile>,
    cache: HashMap<String, Cached>,
}
static VAULT: OnceLock<Mutex<Vault>> = OnceLock::new();
fn vault() -> Result<std::sync::MutexGuard<'static, Vault>, RepositoryError> {
    VAULT
        .get()
        .ok_or_else(|| invalid("凭据服务不可用"))?
        .lock()
        .map_err(|_| invalid("凭据服务不可用"))
}
const FILE: &str = "ai-services.json";
pub fn init(directory: PathBuf) {
    let path = directory.join(FILE);
    let profiles = match std::fs::read(&path) {
        Ok(data) => match serde_json::from_slice::<Vec<Profile>>(&data) {
            Ok(p) if p.len() <= 32 && p.iter().all(|s| s.validate().is_ok()) => p,
            _ => return,
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(_) => return,
    };
    let _ = VAULT.set(Mutex::new(Vault {
        directory: Some(directory),
        profiles,
        cache: HashMap::new(),
    }));
}
impl Vault {
    fn persist(&mut self, next: Vec<Profile>) -> Result<(), RepositoryError> {
        let dir = self.directory.as_ref().unwrap();
        let io = |_| invalid("无法写入本地 AI 服务配置");
        std::fs::create_dir_all(dir).map_err(io)?;
        let tmp = dir.join(Uuid::new_v4().to_string());
        std::fs::write(
            &tmp,
            serde_json::to_vec(&next).map_err(|_| invalid("配置格式错误"))?,
        )
        .map_err(io)?;
        std::fs::rename(tmp, dir.join(FILE)).map_err(io)?;
        self.profiles = next;
        Ok(())
    }
    fn get(&self, id: &str) -> Result<Profile, RepositoryError> {
        self.profiles
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or_else(|| invalid("服务已变更，请重新选择"))
    }
    fn key(&mut self, profile: &Profile, cancel: &AtomicBool) -> Result<String, RepositoryError> {
        self.cache
            .retain(|_, item| item.expires.is_none_or(|t| t > Instant::now()));
        if let Some(item) = self.cache.get(&profile.id) {
            return Ok(item.value.clone());
        }
        let value = profile.read(cancel)?;
        if profile.ttl_minutes > 0 {
            self.cache.insert(
                profile.id.clone(),
                Cached {
                    value: value.clone(),
                    expires: Some(
                        Instant::now() + Duration::from_secs(u64::from(profile.ttl_minutes) * 60),
                    ),
                },
            );
        }
        Ok(value)
    }
}
pub fn list() -> Result<Vec<Profile>, RepositoryError> {
    Ok(vault()?.profiles.clone())
}
pub fn save(mut profile: Profile, manual: Option<String>) -> Result<Profile, RepositoryError> {
    profile.validate()?;
    let mut v = vault()?;
    let mut next = v.profiles.clone();
    if next.len() >= 32 || next.iter().any(|p| p.name == profile.name) {
        return Err(invalid("请使用不同的服务名称，最多 32 个服务"));
    }
    profile.id = Uuid::new_v4().to_string();
    if let Some(key) = &manual {
        if !matches!(profile.source, Source::Manual) {
            return Err(invalid("动态凭据不能附带密钥"));
        }
        validate_key(key)?;
    }
    next.push(profile.clone());
    v.persist(next)?;
    if let Some(value) = manual {
        v.cache.insert(
            profile.id.clone(),
            Cached {
                value,
                expires: None,
            },
        );
    }
    Ok(profile)
}
pub fn manage(id: &str, action: &str, manual: Option<String>) -> Result<(), RepositoryError> {
    let mut v = vault()?;
    let profile = v.get(id)?;
    let cancel = AtomicBool::new(false);
    match action {
        "delete" => {
            let mut next = v.profiles.clone();
            next.retain(|p| p.id != id);
            v.persist(next)?;
            v.cache.remove(id);
        }
        "clear" => {
            v.cache.remove(id);
        }
        "refresh" => {
            v.cache.remove(id);
            if matches!(profile.source, Source::Manual) {
                let value = manual.unwrap_or_default();
                validate_key(&value)?;
                v.cache.insert(
                    id.to_owned(),
                    Cached {
                        value,
                        expires: None,
                    },
                );
            } else {
                v.key(&profile, &cancel)?;
            }
        }
        "test" => {
            drop(v);
            let connection = LocalApiConnection {
                generation: None,
                base_url: profile.base_url,
                api_key: None,
                profile_id: Some(profile.id),
                responses: Some(profile.responses),
            };
            let result = local_api::generate(
                &connection,
                &profile.model,
                ModelTask {
                    instructions: "仅返回 JSON 对象，ok 为 true。",
                    schema: json!({"type":"object","properties":{"ok":{"type":"boolean"}}}),
                    input: json!("ping"),
                    timeout: Duration::from_secs(30),
                },
                &cancel,
            )?;
            if result["ok"] != true {
                return Err(invalid("已连接，但模型未返回预期测试结果"));
            }
        }
        _ => return Err(invalid("未知凭据操作")),
    }
    Ok(())
}

pub(super) fn resolve(
    connection: &LocalApiConnection,
    model: &str,
    cancel: &AtomicBool,
    refresh: bool,
) -> Result<String, RepositoryError> {
    let Some(id) = connection.profile_id.as_deref() else {
        return Ok(connection.api_key.clone().unwrap_or_default());
    };
    let mut v = vault()?;
    let p = v.get(id)?;
    if p.base_url != connection.base_url
        || p.model != model
        || connection.api_key.is_some()
        || Some(p.responses) != connection.responses
    {
        return Err(invalid("凭据与服务配置不匹配，请重新选择服务"));
    }
    if refresh {
        v.cache.remove(id);
        if matches!(p.source, Source::Manual) {
            return Err(invalid("模型 API 返回 HTTP 401，请更新会话密钥"));
        }
    }
    v.key(&p, cancel)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    fn profile(source: Source) -> Profile {
        Profile {
            id: String::new(),
            name: "example".into(),
            model: "model".into(),
            base_url: "http://localhost:1111/v1".into(),
            responses: false,
            source,
            ttl_minutes: 15,
        }
    }
    #[test]
    fn validates_command_and_rejects_bad_outputs() {
        let mut p = profile(Source::Command {
            program: "relative".into(),
            args: vec![],
        });
        assert!(p.validate().is_err());
        let cancel = AtomicBool::new(false);
        for value in ["", "one\ntwo", "secret key", &"s".repeat(4097)] {
            p.source = Source::Command {
                program: "/bin/echo".into(),
                args: vec![value.into()],
            };
            assert!(p.read(&cancel).is_err());
        }
        p.source = Source::Command {
            program: "/bin/echo".into(),
            args: vec!["$HOME".into()],
        };
        assert_eq!(p.read(&cancel).unwrap(), "$HOME");
        p.source = Source::Environment {
            variable: "DIFFKIN_NONEXISTENT_183944".into(),
        };
        assert!(p.read(&cancel).is_err());
        p.source = Source::Environment {
            variable: "CARGO_PKG_NAME".into(),
        };
        assert_eq!(p.read(&cancel).unwrap(), env!("CARGO_PKG_NAME"));
        assert!(profile(Source::Environment {
            variable: "A=B".into()
        })
        .validate()
        .is_err());
    }

    #[test]
    fn profiles_bind_credentials_expire_and_retry_only_one_unauthorized_response() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        init(dir.clone());
        let manual = save(profile(Source::Manual), Some("session-secret".into())).unwrap();
        assert!(!std::fs::read_to_string(dir.join(FILE))
            .unwrap()
            .contains("session-secret"));
        manage(&manual.id, "clear", None).unwrap();
        assert!(manage(&manual.id, "test", None).is_err());
        manage(&manual.id, "delete", None).unwrap();
        let secret = dir.join("fixture");
        std::fs::write(&secret, "first").unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut p = profile(Source::Command {
            program: "/bin/cat".into(),
            args: vec![secret.display().to_string()],
        });
        p.base_url = format!("http://{}/v1", listener.local_addr().unwrap());
        let p = save(p, None).unwrap();
        let conn = LocalApiConnection {
            generation: None,
            profile_id: Some(p.id.clone()),
            base_url: p.base_url.clone(),
            responses: Some(false),
            api_key: None,
        };
        let cancel = AtomicBool::new(false);
        let read = || resolve(&conn, &p.model, &cancel, false).unwrap();
        assert_eq!(read(), "first");
        std::fs::write(&secret, "second").unwrap();
        assert_eq!(read(), "first");
        vault().unwrap().cache.get_mut(&p.id).unwrap().expires = Some(Instant::now());
        assert_eq!(read(), "second");
        let mut wrong = conn.clone();
        wrong.base_url.push_str("/other");
        assert!(resolve(&wrong, &p.model, &cancel, false).is_err());
        assert!(resolve(&conn, "other", &cancel, false).is_err());
        wrong = conn.clone();
        wrong.responses = Some(true);
        assert!(resolve(&wrong, &p.model, &cancel, false).is_err());
        std::fs::write(&secret, "third").unwrap();
        let server = std::thread::spawn(move || {
            for (key, code) in [
                ("second", 401),
                ("third", 200),
                ("third", 401),
                ("third", 401),
            ] {
                let (mut socket, _) = listener.accept().unwrap();
                let mut r = BufReader::new(&socket);
                let mut headers = String::new();
                while !headers.ends_with("\r\n\r\n") {
                    assert!(r.read_line(&mut headers).unwrap() > 0);
                }
                assert!(headers.contains(&format!("Bearer {key}\r\n")));
                let n: usize = headers
                    .to_ascii_lowercase()
                    .lines()
                    .find_map(|l| l.strip_prefix("content-length: "))
                    .unwrap()
                    .parse()
                    .unwrap();
                let mut body = vec![0; n];
                r.read_exact(&mut body).unwrap();
                let data = json!({"choices":[{"message":{"content":"{\"ok\":true}"}}]}).to_string();
                write!(socket,"HTTP/1.1 {code} status\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{data}",data.len()).unwrap();
            }
        });
        manage(&p.id, "test", None).unwrap();
        assert!(
            matches!(manage(&p.id,"test",None),Err(RepositoryError::Unsupported{message}) if message.contains("401"))
        );
        server.join().unwrap();
        manage(&p.id, "delete", None).unwrap();
        assert!(resolve(&conn, &p.model, &cancel, false).is_err());
        assert!(!vault().unwrap().cache.contains_key(&p.id));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
