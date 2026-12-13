use super::{invalid, parse_output, ModelTask};
use diffkin_domain::{ExplanationProvider, LocalApiConnection, RepositoryError};
use reqwest::{Client, Url};
use serde_json::{json, Value};
use std::{
    net::IpAddr,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

pub(super) fn endpoint(base: &str) -> Result<Url, RepositoryError> {
    let bad = || invalid("请填写 HTTPS API 基础地址，或本机 HTTP 地址");
    let mut url = Url::parse(base.trim()).map_err(|_| bad())?;
    let local = url.host_str().is_some_and(|host| {
        host == "localhost"
            || host
                .trim_matches(['[', ']'])
                .parse::<IpAddr>()
                .is_ok_and(|ip| ip.is_loopback())
    });
    if base.len() > 2048
        || url.host_str().is_none()
        || !(url.scheme() == "https" || (local && url.scheme() == "http"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(bad());
    }
    url.path_segments_mut()
        .map_err(|_| bad())?
        .pop_if_empty()
        .push("chat")
        .push("completions");
    Ok(url)
}

pub(super) fn generate(
    connection: &LocalApiConnection,
    model: &str,
    task: ModelTask,
    cancel: &AtomicBool,
) -> Result<Value, RepositoryError> {
    generate_with(
        connection,
        model,
        task,
        cancel,
        Options::new(connection, &|_| {}),
    )
}

pub(super) struct Options<'a> {
    pub responses: bool,
    pub stream: bool,
    pub effort: Option<diffkin_domain::BriefEffort>,
    pub progress: &'a dyn Fn(Value),
}
impl<'a> Options<'a> {
    pub fn new(connection: &LocalApiConnection, progress: &'a dyn Fn(Value)) -> Self {
        Self {
            responses: connection.responses.unwrap_or(false),
            stream: connection.generation.as_ref().is_some_and(|g| g.stream),
            effort: connection.generation.as_ref().and_then(|g| g.effort),
            progress,
        }
    }
}

pub(super) fn generate_with(
    connection: &LocalApiConnection,
    model: &str,
    task: ModelTask,
    cancel: &AtomicBool,
    options: Options<'_>,
) -> Result<Value, RepositoryError> {
    let mut url = endpoint(&connection.base_url)?;
    let responses = options.responses;
    if connection.profile_id.is_some() && connection.responses != Some(responses) {
        return Err(invalid("请按所选服务的接口重新预览"));
    }
    if responses {
        url.path_segments_mut()
            .unwrap()
            .pop()
            .pop()
            .push("responses");
    }
    if model.trim().is_empty() {
        return Err(invalid("请填写模型 API 的模型名称"));
    }
    let key = super::credentials::resolve(connection, model, cancel, false)?;
    if key.len() > 4096 || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(invalid("API 密钥格式无效"));
    }
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| invalid("无法启动模型 API 连接"))?;
    runtime.block_on(async {
        let call = request(
            url,
            model,
            &key,
            task,
            options,
            connection
                .profile_id
                .as_ref()
                .map(|_| || super::credentials::resolve(connection, model, cancel, true)),
        );
        tokio::pin!(call);
        loop {
            if cancel.load(Ordering::Relaxed) {
                return Err(RepositoryError::Cancelled {
                    message: "AI 请求已取消".into(),
                });
            }
            if let Ok(result) = tokio::time::timeout(Duration::from_millis(25), call.as_mut()).await
            {
                return result;
            }
        }
    })
}

async fn request(
    url: Url,
    model: &str,
    key: &str,
    task: ModelTask,
    options: Options<'_>,
    refresh: Option<impl Fn() -> Result<String, RepositoryError>>,
) -> Result<Value, RepositoryError> {
    let io = || RepositoryError::IoFailure {
        message: "无法连接模型 API，请检查服务地址与网络连接".into(),
    };
    let timeout = || RepositoryError::BudgetExceeded {
        message: "模型 API 请求超时".into(),
    };
    let transport = |e: reqwest::Error| if e.is_timeout() { timeout() } else { io() };
    let client = Client::builder()
        .no_proxy()
        .resolve_to_addrs(
            "localhost",
            &[
                std::net::SocketAddr::from(([127, 0, 0, 1], 0)),
                std::net::SocketAddr::from((std::net::Ipv6Addr::LOCALHOST, 0)),
            ],
        )
        .redirect(reqwest::redirect::Policy::none())
        .timeout(task.timeout)
        .build()
        .map_err(transport)?;

    let Options {
        stream,
        responses,
        effort,
        progress,
    } = options;
    let system = super::system_prompt(ExplanationProvider::Openai, task.instructions, &task.schema);
    let input = task
        .input
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| task.input.to_string());
    let mut body = json!({"model":model,"stream":stream});
    if responses {
        body["store"] = json!(false);
        body["instructions"] = json!(system);
        body["input"] = json!(input);
    } else {
        body["messages"] =
            json!([{"role":"system","content":system},{"role":"user","content":input}]);
        if stream {
            body["stream_options"] = json!({"include_usage":true});
        }
    }
    if let Some(effort) = effort {
        if responses {
            body["reasoning"] = json!({"effort":effort});
        } else {
            body["reasoning_effort"] = json!(effort);
        }
    }
    let send = |key: &str| {
        let mut request = client.post(url.clone()).json(&body);
        if !key.is_empty() {
            request = request.bearer_auth(key);
        }
        request.send()
    };
    let mut response = send(key).await.map_err(transport)?;
    if let Some(refresh) =
        refresh.filter(|_| response.status() == reqwest::StatusCode::UNAUTHORIZED)
    {
        drop(response);
        response = send(&refresh()?).await.map_err(transport)?;
    }
    if !response.status().is_success() {
        return Err(invalid(format!(
            "模型 API 返回 HTTP {}，请检查地址、模型和密钥",
            response.status().as_u16()
        )));
    }

    let mut decoder = Decoder::default();
    let mut bytes = Vec::new();
    let mut offset = 0;
    while let Some(chunk) = response.chunk().await.map_err(transport)? {
        if bytes.len() + chunk.len() > 512 * 1024 {
            return Err(RepositoryError::BudgetExceeded {
                message: "模型 API 响应超过 512 KiB".into(),
            });
        }
        bytes.extend_from_slice(&chunk);
        if stream {
            while offset < bytes.len() {
                let start = offset;
                let end = bytes[start..]
                    .iter()
                    .position(|&b| b == b'\n')
                    .map(|n| n + start)
                    .unwrap_or(bytes.len());
                offset = end;
                if end == bytes.len() {
                    break;
                }
                let line =
                    std::str::from_utf8(&bytes[decoder.start..end]).map_err(|_| malformed())?;
                offset += 1;
                decoder.start = offset;
                decoder.line(line.trim_end_matches('\r'), responses, progress)?;
            }
        }
    }
    if stream {
        if !decoder.complete || decoder.start != bytes.len() || !decoder.data.is_empty() {
            return Err(malformed());
        }
        return parse_output(ExplanationProvider::Openai, &decoder.text);
    }
    let result: Value = serde_json::from_slice(&bytes).map_err(|_| malformed())?;
    usage(&result, progress);
    let text = if responses {
        if result["status"] != "completed" {
            return Err(malformed());
        }
        result["output"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|item| item["type"] == "message")
            .flat_map(|item| item["content"].as_array().into_iter().flatten())
            .filter(|item| item["type"] == "output_text")
            .filter_map(|item| item["text"].as_str())
            .collect::<String>()
    } else {
        let choice = &result["choices"][0];
        if choice["finish_reason"]
            .as_str()
            .is_some_and(|reason| reason != "stop")
        {
            return Err(malformed());
        }
        choice["message"]["content"]
            .as_str()
            .ok_or_else(malformed)?
            .to_owned()
    };
    parse_output(ExplanationProvider::Openai, &text)
}

fn malformed() -> RepositoryError {
    invalid("模型 API 响应格式无效或未完整返回，请检查接口类型、流式支持和输出长度")
}

fn usage(result: &Value, progress: &dyn Fn(Value)) {
    let u = &result["usage"];
    if let (Some(input), Some(output)) = (
        u["input_tokens"]
            .as_u64()
            .or_else(|| u["prompt_tokens"].as_u64()),
        u["output_tokens"]
            .as_u64()
            .or_else(|| u["completion_tokens"].as_u64()),
    ) {
        progress(json!({"inputTokens":input,"outputTokens":output}));
    }
    for field in ["input_tokens_details", "prompt_tokens_details"] {
        if let Some(n) = u[field]["cached_tokens"].as_u64() {
            progress(json!({"cached":n}));
            break;
        }
    }
}

#[derive(Default)]
struct Decoder {
    start: usize,
    data: String,
    text: String,
    complete: bool,
    stopped: bool,
}
impl Decoder {
    fn line(
        &mut self,
        line: &str,
        responses: bool,
        progress: &dyn Fn(Value),
    ) -> Result<(), RepositoryError> {
        if let Some(data) = line.strip_prefix("data:") {
            self.data.push_str(data);
            self.data.push('\n');
        }
        if !line.is_empty() || self.data.is_empty() {
            return Ok(());
        }
        let data = std::mem::take(&mut self.data);
        if data.trim() == "[DONE]" {
            if !responses {
                self.complete = self.stopped;
            }
            return Ok(());
        }
        let event: Value = serde_json::from_str(&data).map_err(|_| malformed())?;
        if !event["error"].is_null() || self.complete {
            return Err(malformed());
        }
        let delta = if responses {
            match event["type"].as_str() {
                Some("response.output_text.delta") => event["delta"].as_str(),
                Some("response.completed") => {
                    let result = &event["response"];
                    if result["status"] != "completed" {
                        return Err(malformed());
                    }
                    usage(result, progress);
                    self.complete = true;
                    None
                }
                Some("response.failed" | "response.incomplete" | "error") => {
                    return Err(malformed())
                }
                _ => None,
            }
        } else {
            usage(&event, progress);
            let choice = &event["choices"][0];
            if let Some(reason) = choice["finish_reason"].as_str() {
                if reason != "stop" {
                    return Err(malformed());
                }
                self.stopped = true;
            }
            choice["delta"]["content"].as_str()
        };
        if let Some(text) = delta.filter(|t| !t.is_empty()) {
            self.text.push_str(text);
            progress(json!({"delta":text}));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
    };

    #[test]
    fn streams_require_completion_and_never_publish_reasoning() {
        for (responses, event) in [
            (true, json!({"type":"response.incomplete"})),
            (true, json!({"type":"response.failed"})),
            (false, json!({"choices":[{"finish_reason":"length"}]})),
            (false, json!({"error":{"message":"private"}})),
        ] {
            let mut decoder = Decoder::default();
            let reject = |_| panic!("unexpected progress");
            decoder
                .line(&format!("data: {event}"), responses, &reject)
                .unwrap();
            assert!(decoder.line("", responses, &reject).is_err());
            assert!(!decoder.complete);
        }
        let mut decoder = Decoder::default();
        for line in [
            r#"data: {"choices":[{"delta":{"reasoning_content":"private"}}]}"#,
            "",
            "data: [DONE]",
            "",
        ] {
            decoder
                .line(line, false, &|_| panic!("unexpected progress"))
                .unwrap();
        }
        assert!(!decoder.complete);
        assert!(decoder.text.is_empty());
    }

    #[test]
    fn accepts_https_and_loopback_http_without_embedded_credentials() {
        for base in [
            "http://127.0.0.1:11434/v1/",
            "http://[::1]/v1",
            "http://localhost/v1",
            "https://models.example/v1",
        ] {
            assert_eq!(endpoint(base).unwrap().path(), "/v1/chat/completions");
        }
        for base in [
            "http://example.com/v1",
            "http://localhost.example.com",
            "http://user:pw@localhost",
            "http://127.0.0.1/?key=secret",
            "http://localhost#test",
            "file:///tmp/f",
            "https://user:pw@models.example/v1",
        ] {
            assert!(endpoint(base).is_err());
        }
    }

    #[test]
    fn cancelling_drops_a_pending_http_call() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1", listener.local_addr().unwrap());
        let cancel = AtomicBool::new(false);
        std::thread::scope(|threads| {
            let signal = &cancel;
            threads.spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut request = [0; 8192];
                assert!(stream.read(&mut request).unwrap() > 0);
                signal.store(true, Ordering::Relaxed);
                while stream.read(&mut request).unwrap_or(0) > 0 {}
            });
            let result = generate(
                &LocalApiConnection {
                    generation: None,
                    profile_id: None,
                    responses: None,
                    base_url: url,
                    api_key: None,
                },
                "local",
                ModelTask {
                    instructions: "system",
                    schema: json!({}),
                    input: json!({}),
                    timeout: Duration::from_secs(4),
                },
                &cancel,
            );
            assert!(matches!(result, Err(RepositoryError::Cancelled { .. })));
        });
    }

    #[test]
    fn chat_completions_sends_optional_bearer_and_bounds_error_disclosure() {
        for (key, status) in [(Some("test-key"), 200), (None, 401)] {
            let socket = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = socket.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut stream, _) = socket.accept().unwrap();
                let mut reader = BufReader::new(&stream);
                let mut header = String::new();
                loop {
                    let mut line = String::new();
                    assert!(reader.read_line(&mut line).unwrap() > 0);
                    if line == "\r\n" {
                        break;
                    }
                    header.push_str(&line.to_lowercase());
                }
                assert!(header.starts_with("post /v1/chat/completions "));
                assert_eq!(
                    header.contains("authorization: bearer test-key"),
                    key.is_some()
                );
                let size: usize = header
                    .lines()
                    .find_map(|l| l.strip_prefix("content-length: "))
                    .unwrap()
                    .parse()
                    .unwrap();
                let mut body = vec![0; size];
                reader.read_exact(&mut body).unwrap();
                let data: Value = serde_json::from_slice(&body).unwrap();
                assert_eq!(data["model"], "test-model");
                assert_eq!(
                    data["messages"][1]["content"],
                    if key.is_some() {
                        "查看 src/a：{{path}}"
                    } else {
                        r#"{"frozen":true}"#
                    }
                );
                let body = if status == 200 {
                    let answer = json!({"summary":"已核对", "reviewPoints":["src/a"]});
                    json!({"choices":[{"finish_reason":"stop","message":{"content":answer.to_string()}}]}).to_string()
                } else {
                    "private response detail".into()
                };
                write!(stream,"HTTP/1.1 {status} Status\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
            });
            let connection = LocalApiConnection {
                generation: None,
                profile_id: None,
                responses: None,
                base_url: format!("http://{address}/v1"),
                api_key: key.map(String::from),
            };
            let cancel = AtomicBool::new(false);
            if status == 200 {
                let result = crate::overview(
                    &connection,
                    "test-model",
                    "查看 {{files}}：{{diff}}",
                    diffkin_domain::OverviewContext {
                        scope: "当前比较".into(),
                        summary: "1 个文件".into(),
                        files: "src/a".into(),
                        diff: "{{path}}".into(),
                    },
                    &cancel,
                )
                .unwrap();
                assert_eq!(result.summary, "已核对");
                assert_eq!(result.review_points, ["src/a"]);
            } else {
                let result = generate(
                    &connection,
                    "test-model",
                    ModelTask {
                        instructions: "system",
                        schema: json!({}),
                        input: json!({"frozen":true}),
                        timeout: Duration::from_secs(3),
                    },
                    &cancel,
                );
                let error = result.unwrap_err().to_string();
                assert!(error.contains("401") && !error.contains("private response detail"));
            }
            server.join().unwrap();
        }
    }
}
