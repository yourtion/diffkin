import { useEffect, useRef, useState } from "react";
import type {
  BriefEffort,
  BriefPreview,
  BriefAnswer,
  ExplanationProvider,
} from "@diffkin/protocol";
import { message, type DiffkinClient } from "../lib/client";
import type { Entry } from "../lib/overview";
import type { FileAnalysisCache } from "../lib/file-analysis-cache";
import { explanationClient } from "../lib/explanation-client";
import { aiSettings, providerNames, rememberSettings } from "../lib/local-ai";
import { savedPrompt } from "../lib/prompts";
import { ApiFields, useApiConnection } from "./ApiFields";
import { PromptEditor } from "./PromptEditor";
import { RequestTimer } from "./RequestTimer";
import { Evidence } from "./Evidence";

type Props = { entries: Entry[]; api: DiffkinClient; cache: FileAnalysisCache };
type Result = BriefAnswer | string;
export function ReviewBrief({ entries, api, cache }: Props) {
  const [responses, setResponses] = useState(false);
  const [stream, setStream] = useState(false);
  const [effort, setEffort] = useState<BriefEffort | null>(null);
  const [byModule, setByModule] = useState(false);
  const [draft, setDraft] = useState("");
  const [usage, setUsage] = useState<Record<number, number>>({});
  const [intent, setIntent] = useState("");
  const [template, setTemplate] = useState(() => savedPrompt("brief"));
  const [provider, setProvider] = useState<ExplanationProvider>(
    () => aiSettings().provider ?? "openai",
  );
  const [cliModel, setCliModel] = useState("");
  const connection = useApiConnection();
  const http = provider === "openai";
  const model = http ? connection.model.trim() : cliModel.trim();
  const [preview, setPreview] = useState<BriefPreview | null>(null);
  const [results, setResults] = useState<Record<number, Result>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [expanded, setExpanded] = useState("");
  const current = useRef<string | null>(null);
  function stop() {
    const id = current.current;
    current.current = null;
    if (id) void explanationClient.cancel(id).catch(() => {});
  }
  useEffect(() => stop, []);
  function invalidate() {
    setPreview(null);
    setUsage({});
    setResults({});
    setError("");
    setExpanded("");
  }
  async function prepare() {
    if (current.current) return;
    invalidate();
    const id = crypto.randomUUID();
    current.current = id;
    setBusy("正在本机准备冻结差异…");
    try {
      const prepared = await explanationClient.briefPrepare(
        {
          responses: http && (connection.profile?.responses ?? responses),
          stream: http && stream,
          effort: http ? effort : null,
          byModule,
          sources: entries.map((entry) => ({
            snapshotId: entry.snapshot.id,
            fileId: entry.file.id,
          })),
          intent,
          template,
          provider,
          baseUrl: http ? connection.request.baseUrl : "",
          model,
        },
        id,
      );
      if (current.current === id) setPreview(prepared);
    } catch (cause) {
      if (current.current === id) setError(message(cause));
    } finally {
      if (current.current === id) {
        current.current = null;
        setBusy("");
      }
    }
  }
  const pending =
    preview?.batches.map((_, index) => index).filter((i) => typeof results[i] !== "object") ?? [];
  async function send() {
    if (!preview || current.current) return;
    setError("");
    rememberSettings(provider, connection.request.baseUrl, model);
    // A retry supersedes the previous failure, while completed batches stay visible.
    setResults((previous) =>
      Object.fromEntries(Object.entries(previous).filter(([, value]) => typeof value !== "string")),
    );
    for (const index of pending) {
      const id = crypto.randomUUID();
      current.current = id;
      setBusy("正在请求第 " + (index + 1) + " / " + preview.batches.length + " 批");
      setDraft("");
      setUsage((previous) => {
        const next = { ...previous };
        delete next[index];
        return next;
      });
      let result: Result;
      try {
        result = await explanationClient.briefRun(
          { preparedId: preview.id, batch: index, connection: http ? connection.request : null },
          id,
          ({ delta, cached }) => {
            if (current.current !== id) return;
            if (delta) setDraft((previous) => (previous + delta).slice(-1200));
            if (cached !== undefined) setUsage((previous) => ({ ...previous, [index]: cached }));
          },
        );
      } catch (cause) {
        result = message(cause);
      }
      if (current.current !== id) return;
      setResults((previous) => ({ ...previous, [index]: result }));
      // Stop on an error so a bad connection cannot consume the remaining requests.
      if (typeof result === "string") break;
    }
    current.current = null;
    setBusy("");
  }
  const disabled = !!busy;
  const completed = Object.values(results).filter((result) => typeof result === "object").length;
  const cited = Object.values(results).flatMap((result) =>
    typeof result === "string" ? [] : result.points,
  );
  const citedFiles = new Set(cited.map((point) => point.file)).size;
  const citedBlocks = new Set(cited.map((point) => point.file + "/" + point.block)).size;
  return (
    <section className="review-brief" aria-label="AI 速览与风险">
      <div className="brief-settings" onChangeCapture={invalidate}>
        <label>
          修改意图（可选）
          <textarea
            rows={2}
            value={intent}
            disabled={disabled}
            onChange={(e) => setIntent(e.target.value)}
            placeholder="这次要解决什么问题？只填写可以发给模型的内容。"
          />
        </label>
        <label>
          模型服务
          <select
            disabled={disabled}
            value={provider}
            onChange={(e) => {
              setProvider(e.target.value as ExplanationProvider);
              setCliModel("");
            }}
          >
            {Object.entries(providerNames).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {http ? (
          <ApiFields connection={connection} disabled={disabled} collapsible />
        ) : (
          !(provider === "acp" || provider === "trae") && (
            <label>
              CLI 模型（可选）
              <input
                value={cliModel}
                disabled={disabled}
                onChange={(e) => setCliModel(e.target.value)}
              />
            </label>
          )
        )}
        {http && (
          <>
            <label>
              速览接口
              <select
                value={(connection.profile?.responses ?? responses) ? "responses" : "chat"}
                disabled={disabled || !!connection.profile}
                onChange={(e) => setResponses(e.target.value === "responses")}
              >
                <option value="chat">Chat Completions</option>
                <option value="responses">Responses</option>
              </select>
            </label>
            <label>
              推理深度
              <select
                value={effort ?? ""}
                disabled={disabled}
                onChange={(e) => setEffort((e.target.value || null) as BriefEffort | null)}
              >
                <option value="">模型默认</option>
                <option value="low">低</option>
                <option value="medium">中</option>
                <option value="high">高</option>
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={stream}
                disabled={disabled}
                onChange={(e) => setStream(e.target.checked)}
              />
              流式输出
            </label>
          </>
        )}
        <label>
          <input
            type="checkbox"
            checked={byModule}
            disabled={disabled}
            onChange={(e) => setByModule(e.target.checked)}
          />
          按目录分批
        </label>
        {byModule && (
          <p>每批附同一快照内所选文件的相对路径索引。不同目录分别请求，可能增加费用。</p>
        )}
        <PromptEditor
          mode="brief"
          value={template}
          disabled={disabled}
          onChange={(value) => {
            invalidate();
            setTemplate(value);
          }}
        />
      </div>
      <p>
        当前范围 {entries.length}{" "}
        个文件。预览只在本机生成，确认后会发送相对路径、意图和冻结差异。模型判断需人工核实。
      </p>
      {!busy && (
        <button
          disabled={!entries.length || (http && !connection.ready)}
          onClick={() => void prepare()}
        >
          {preview ? "重新准备预览" : "准备发送预览"}
        </button>
      )}
      {busy && (
        <output>
          {busy} {preview && <RequestTimer key={busy} />}{" "}
          <button
            onClick={() => {
              stop();
              setBusy("");
              setError("已取消，保留已完成的批次。");
            }}
          >
            取消速览
          </button>
        </output>
      )}
      {busy && preview && draft && (
        <details open className="brief-preview">
          <summary>生成中 · 未校验的 JSON 片段</summary>
          <pre data-stream>{draft}</pre>
        </details>
      )}
      {error && <p role="alert">{error}</p>}
      {preview && (
        <>
          <div className="brief-preview">
            <strong>
              {http ? connection.request.baseUrl : providerNames[provider]} · {model || "默认模型"}
            </strong>
            <p>
              预览包含 {preview.fileCount} 个文件、{preview.blockCount} 个差异块，跳过{" "}
              {preview.skipped} 个无文本差异或不可分析文件。
            </p>
            <p>
              有效引用覆盖 {citedFiles}/{preview.fileCount} 个文件、{citedBlocks}/
              {preview.blockCount} 个差异块。未引用的部分仍需人工核对。
            </p>
            <details>
              <summary>系统提示和输出格式</summary>
              <pre>{preview.system}</pre>
            </details>
            {preview.batches.map((batch, index) => (
              <details key={index}>
                <summary>
                  第 {index + 1} 批 · {batch.fileCount} 个文件 · {batch.blockCount} 块 ·{" "}
                  {usage[index] !== undefined && <>前缀命中 {usage[index]} token · </>}
                  {batch.bytes} 字节 ·{" "}
                  {typeof results[index] === "object"
                    ? "已完成"
                    : typeof results[index] === "string"
                      ? "失败"
                      : "待完成"}
                </summary>
                <pre>{batch.prompt}</pre>
              </details>
            ))}
            <div className="brief-actions">
              <span>
                已完成 {completed}/{preview.batches.length} 批
              </span>
              {!busy && !!pending.length && (
                <button className="primary" onClick={() => void send()}>
                  确认发送{completed ? "剩余" : ""} {pending.length} 批
                </button>
              )}
            </div>
          </div>
          {Object.entries(results).map(([batch, result]) => {
            const title = "第 " + (Number(batch) + 1) + " 批";
            if (typeof result === "string")
              return (
                <p role="alert" key={batch}>
                  {title} · {result}
                </p>
              );
            return (
              <div key={batch}>
                {result.rejected > 0 && (
                  <p>
                    {title} · 已过滤 {result.rejected} 条无效或重复结论
                  </p>
                )}
                {result.points.map((point, i) => {
                  const entry = entries[point.file];
                  if (!entry) return null;
                  const id = batch + "-" + i;
                  return (
                    <article key={id} className="review-item">
                      <strong>
                        {point.kind === "risk" ? "AI 风险提示" : "AI 速览"} · {point.title}
                      </strong>
                      <p>{point.detail}</p>
                      <button
                        aria-expanded={expanded === id}
                        onClick={() => setExpanded(expanded === id ? "" : id)}
                      >
                        {entry.repository.label} / {entry.file.path} ·{" "}
                        {point.side === "before" ? "改前" : "改后"} L{point.line}
                      </button>
                      {expanded === id && (
                        <Evidence entry={entry} point={point} api={api} cache={cache} />
                      )}
                    </article>
                  );
                })}
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}
