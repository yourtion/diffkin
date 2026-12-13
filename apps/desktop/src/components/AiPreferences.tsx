import { invoke } from "@tauri-apps/api/core";
import { message } from "../lib/client";
import { useState, useEffect } from "react";
import { apiEndpoint, rememberApiConnection } from "../lib/local-ai";
import { savedPrompt, savePrompt } from "../lib/prompts";
import { ApiFields, useApiConnection } from "./ApiFields";
import { PromptEditor } from "./PromptEditor";

const tasks = {
  overview: "AI 综述",
  brief: "分批速览与风险",
  explain: "代码解释",
  quiz: "变更测验",
  mrQuiz: "跨文件自测",
} as const;

type Source =
  | { kind: "manual" }
  | { kind: "environment"; variable: string }
  | { kind: "command"; program: string; args: string[] };
type Service = {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  responses: boolean;
  source: Source;
  ttlMinutes: number;
};
export function AiPreferences() {
  const connection = useApiConnection();
  const [saved, setSaved] = useState("");
  const [services, setServices] = useState<Service[]>([]);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Source["kind"]>("manual");
  const [program, setProgram] = useState("");
  const [args, setArgs] = useState("");
  const [variable, setVariable] = useState("");
  const [ttl, setTtl] = useState(15);
  const [responses, setResponses] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState("");
  const active = services.find((item) => item.id === connection.profile?.id);
  useEffect(() => {
    invoke<Service[]>("ai_profiles")
      .then((list) => {
        if (Array.isArray(list)) setServices(list);
      })
      .catch(() => setSaved("无法读取本机服务列表，仍可手动配置。"));
  }, []);
  function select(profile?: Service) {
    setDeleting(false);
    connection.select(profile);
    setManual("");
    setSaved("");
    setResponses(false);
    setArgs("");
    setVariable("");
    setProgram("");
    setTtl(15);
    setKind("manual");
    setName("");
    if (profile && !rememberApiConnection(profile.baseUrl, profile.model, profile))
      setSaved("未能保存当前服务");
  }
  async function save() {
    const baseUrl = connection.baseUrl.trim(),
      model = connection.model.trim();
    if (!name.trim() && kind === "manual" && !responses) {
      setSaved(rememberApiConnection(baseUrl, model) ? "API 设置已保存" : "未能保存 API 设置");
      return;
    }
    setBusy(true);
    try {
      const source: Source =
        kind === "manual"
          ? { kind }
          : kind === "environment"
            ? { kind, variable: variable.trim() }
            : {
                kind,
                program: program.trim(),
                args: args ? args.split("\n").filter((line) => line.length > 0) : [],
              };
      const profile = await invoke<Service>("ai_profile_save", {
        profile: { id: "", name: name.trim(), baseUrl, model, source, responses, ttlMinutes: ttl },
        manual: kind === "manual" ? connection.key || null : null,
      });
      setServices((old) => [...old, profile]);
      select(profile);
      setSaved("API 设置已保存");
    } catch (e) {
      setSaved(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function manage(action: "test" | "clear" | "refresh" | "delete") {
    if (!active) return;
    setBusy(true);
    setSaved("正在处理…");
    try {
      await invoke("ai_profile_manage", {
        id: active.id,
        action,
        manual: action === "refresh" ? manual || null : null,
      });
      setManual("");
      if (action === "delete") {
        setServices((list) => list.filter((s) => s.id !== active.id));
        select();
        rememberApiConnection(connection.baseUrl, connection.model);
      }
      setSaved(
        { test: "连接测试通过", clear: "已清除缓存", refresh: "已刷新凭据", delete: "已删除服务" }[
          action
        ],
      );
    } catch (e) {
      setSaved(message(e));
    } finally {
      setBusy(false);
    }
  }
  const [mode, setMode] = useState<keyof typeof tasks>("overview");
  const [template, setTemplate] = useState(() => savedPrompt(mode));
  return (
    <details className="ai-preferences">
      <summary>AI 服务与提示词</summary>
      <fieldset disabled={busy} className="service-settings">
        <label>
          已保存服务
          <select
            value={connection.profile?.id ?? ""}
            onChange={(e) => select(services.find((p) => p.id === e.target.value))}
          >
            <option value="">新建或手动配置</option>
            {connection.profile && !active && (
              <option value={connection.profile.id}>未加载 · {connection.profile.name}</option>
            )}
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {!connection.profile && (
          <>
            <button
              type="button"
              onClick={() => {
                connection.changeAddress("https://ark.cn-beijing.volces.com/api/v3");
                connection.setModel("");
                setSaved("请填写接入点 ID 和凭据来源。");
              }}
            >
              填入火山方舟北京区地址
            </button>
            <label>
              服务名称
              <input
                value={name}
                placeholder="留空可快速保存手动 Chat 配置"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              接口协议
              <select
                value={responses ? "responses" : "chat"}
                onChange={(e) => setResponses(e.target.value === "responses")}
              >
                <option value="chat">Chat Completions</option>
                <option value="responses">Responses</option>
              </select>
            </label>
            <label>
              凭据来源
              <select
                value={kind}
                onChange={(e) => {
                  connection.changeKey("");
                  setKind(e.target.value as Source["kind"]);
                }}
              >
                <option value="manual">手动输入</option>
                <option value="environment">环境变量</option>
                <option value="command">外部命令</option>
              </select>
            </label>
          </>
        )}
        <ApiFields connection={connection} disabled={busy} hideKey={kind !== "manual"} />
        {!connection.profile && (
          <>
            {kind === "environment" && (
              <label>
                环境变量名
                <input
                  placeholder="例如 OPENAI_API_KEY"
                  value={variable}
                  onChange={(e) => setVariable(e.target.value)}
                />
              </label>
            )}
            {kind === "command" && (
              <>
                <label>
                  程序绝对路径
                  <input value={program} onChange={(e) => setProgram(e.target.value)} />
                </label>
                <label>
                  命令参数（每行一个）
                  <textarea rows={5} value={args} onChange={(e) => setArgs(e.target.value)} />
                </label>
                <p>
                  仅使用可信程序，标准输出须为单行密钥。程序和参数会保存到本机，请勿填写密钥或使用
                  Shell 执行脚本字符串。
                </p>
              </>
            )}
            {kind !== "manual" && (
              <label>
                缓存分钟数（0 表示不缓存）
                <input
                  type="number"
                  min={0}
                  max={1440}
                  value={ttl}
                  onChange={(e) => setTtl(Number(e.target.value))}
                />
              </label>
            )}
            <button
              type="button"
              disabled={
                !apiEndpoint(connection.baseUrl.trim()) ||
                ((kind !== "manual" || responses || !!name.trim()) &&
                  (!connection.ready || !name.trim()))
              }
              onClick={() => void save()}
            >
              保存 API 设置
            </button>
          </>
        )}
        {active && (
          <>
            {active.source.kind === "manual" ? (
              <label>
                更新会话密钥
                <input
                  autoComplete="off"
                  type="password"
                  value={manual}
                  onChange={(e) => setManual(e.target.value)}
                />
              </label>
            ) : (
              <p>
                {active.source.kind === "command" ? "外部命令" : "环境变量"} · 缓存{" "}
                {active.ttlMinutes} 分钟
              </p>
            )}
            <p>测试会向当前模型发送一次 ping，可能产生费用，不包含源码。</p>
            <div>
              <button type="button" onClick={() => void manage("test")}>
                测试连接
              </button>
              <button
                type="button"
                disabled={active.source.kind === "manual" && !manual}
                onClick={() => void manage("refresh")}
              >
                刷新凭据
              </button>
              <button type="button" onClick={() => void manage("clear")}>
                清除缓存
              </button>
              {deleting ? (
                <>
                  <button type="button" onClick={() => void manage("delete")}>
                    确认删除服务
                  </button>
                  <button type="button" onClick={() => setDeleting(false)}>
                    取消
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setDeleting(true)}>
                  删除服务
                </button>
              )}
            </div>
          </>
        )}
      </fieldset>
      {saved && <output>{saved}</output>}
      <label>
        任务
        <select
          value={mode}
          onChange={(event) => {
            const selected = event.target.value as keyof typeof tasks;
            setMode(selected);
            setTemplate(savedPrompt(selected));
          }}
        >
          {Object.entries(tasks).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <PromptEditor
        mode={mode}
        value={template}
        onChange={(value) => {
          setTemplate(value);
          savePrompt(mode, value);
        }}
        disabled={false}
      />
    </details>
  );
}
