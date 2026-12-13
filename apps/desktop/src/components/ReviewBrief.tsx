import { useEffect, useRef, useState } from "react";
import type { BriefPreview, BriefAnswer, ExplanationProvider } from "@diffkin/protocol";
import { message, type DiffkinClient } from "../lib/client";
import type { Entry } from "../lib/overview";
import type { FileAnalysisCache } from "../lib/file-analysis-cache";
import { explanationClient, type ModelProgress } from "../lib/explanation-client";
import { aiSettings, providerNames, rememberSettings } from "../lib/local-ai";
import { savedPrompt } from "../lib/prompts";
import { ApiFields, useApiConnection } from "./ApiFields";
import { PromptEditor } from "./PromptEditor";
import { GenerationFields, useGeneration, DraftOutput } from "./Generation";
import { RequestTimer } from "./RequestTimer";
import { Evidence } from "./Evidence";

import { BriefScope, scopeRows, projectRules } from "./BriefScope";
type Props = { entries: Entry[]; api: DiffkinClient; cache: FileAnalysisCache };
type Result = BriefAnswer | string;
export function ReviewBrief({ entries: all, api, cache }: Props) {
  const [choices, setChoices] = useState<Record<string, boolean | "context">>({});
  const [rules, setRules] = useState<Record<string, string> | null>(null);
  const rows = scopeRows(all, choices, rules ?? {});
  async function loadRules() {
    invalidate();
    setBusy("读取项目规则…");
    try {
      setRules(await projectRules(all));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }
  const entries = rows.filter((row) => row.included).map((row) => row.entry);
  const [responses, setResponses] = useState(false);
  const [grouping, setGrouping] = useState<"size" | "directory" | "dependencies">("size");
  const byModule = grouping === "directory";
  const byDependency = grouping === "dependencies";
  const [repeatContext, setRepeatContext] = useState(false);
  const [reuse, setReuse] = useState(false);
  const [cacheStatus, setCacheStatus] = useState("");

  const [tokens, setTokens] = useState<Record<string, [number, number]>>({});
  function record(key: string, { inputTokens, outputTokens }: ModelProgress) {
    if (inputTokens !== undefined && outputTokens !== undefined)
      setTokens((prev) => ({ ...prev, [key]: [inputTokens, outputTokens] }));
  }
  function cost(key: string) {
    const t = tokens[key];
    return (
      t && (
        <span data-usage={key} data-input={t[0]} data-output={t[1]}>
          输入 {t[0]} · 输出 {t[1]} token ·{" "}
        </span>
      )
    );
  }
  const [usage, setUsage] = useState<Record<number, number>>({});
  const [intent, setIntent] = useState("");
  const [template, setTemplate] = useState(() => savedPrompt("brief"));
  const [provider, setProvider] = useState<ExplanationProvider>(
    () => aiSettings().provider ?? "openai",
  );
  const [cliModel, setCliModel] = useState("");
  const connection = useApiConnection();
  const generation = useGeneration();
  const http = provider === "openai";
  const model = http ? connection.model.trim() : cliModel.trim();
  const [preview, setPreview] = useState<BriefPreview | null>(null);
  const [rollup, setRollup] = useState<BriefPreview | null>(null);
  const [summary, setSummary] = useState<Result | null>(null);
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
    setCacheStatus("");
    setPreview(null);
    setRollup(null);
    setSummary(null);
    setUsage({});
    setTokens({});
    setResults({});
    setError("");
    setExpanded("");
  }
  async function clearCache() {
    invalidate();
    setBusy("正在清除本地复核结果…");
    try {
      await explanationClient.clearBriefCache();
      setCacheStatus("已清除本次会话的速览缓存");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy("");
    }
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
          stream: http && generation.options.stream,
          effort: http ? generation.options.effort : null,
          byModule,
          byDependency,
          reuseProfile: byDependency && reuse && http ? (connection.profile?.id ?? null) : null,
          repeatContext,
          context: rows
            .filter((row) => row.context)
            .map(({ entry }) => ({ snapshotId: entry.snapshot.id, fileId: entry.file.id })),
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
      if (current.current === id) {
        setPreview(prepared);
        setResults(
          Object.fromEntries(
            prepared.batches.flatMap((batch, index) =>
              batch.reused ? [[index, batch.reused]] : [],
            ),
          ),
        );
      }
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
  async function aggregate() {
    if (!preview || current.current) return;
    setError("");
    if (!rollup) {
      setBusy("准备汇总…");
      try {
        setRollup(await explanationClient.rollup(preview.id));
      } catch (e) {
        setError(message(e));
      } finally {
        setBusy("");
      }
      return;
    }
    const id = crypto.randomUUID();
    current.current = id;
    setBusy("正在跨批汇总");
    setSummary(null);
    const onProgress = generation.start(() => current.current === id);
    try {
      const answer = await explanationClient.briefRun(
        { preparedId: rollup.id, batch: 0, connection: http ? connection.request : null },
        id,
        (event) => {
          if (current.current === id) {
            record("summary", event);
            onProgress(event);
          }
        },
      );
      if (current.current === id) setSummary(answer);
    } catch (e) {
      if (current.current === id) setSummary(message(e));
    } finally {
      if (current.current === id) {
        current.current = null;
        setBusy("");
      }
    }
  }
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
      const onProgress = generation.start(() => current.current === id);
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
          (event) => {
            const { delta, cached } = event;
            if (current.current !== id) return;
            record(String(index), event);
            onProgress({ delta });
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
            <GenerationFields generation={generation} disabled={disabled} />
          </>
        )}
        <label>
          <input
            type="checkbox"
            data-directory
            checked={byModule}
            disabled={disabled}
            onChange={(e) => setGrouping(e.target.checked ? "directory" : "size")}
          />
          按目录分批
        </label>
        <label>
          <input
            data-dependencies
            type="checkbox"
            disabled={disabled}
            checked={byDependency}
            onChange={(e) => setGrouping(e.target.checked ? "dependencies" : "size")}
          />
          按依赖分批
        </label>
        {byDependency && (
          <>
            <p>
              同一快照内按 JS / TS
              相对导入合并，未关联文件按目录排列，小目录可合批。每组附相关路径和导入编号，超限仍会拆批。
            </p>
            {http && connection.profile ? (
              <label>
                <input
                  data-reuse
                  type="checkbox"
                  disabled={disabled}
                  checked={reuse}
                  onChange={(e) => setReuse(e.target.checked)}
                />
                复用未变化的速览结果
              </label>
            ) : (
              <p>选择已保存的 API 服务后可开启增量复核。</p>
            )}
            {http && connection.profile && reuse && (
              <p>本次会话最多保留 32 批，30 分钟内可复用。关闭复用可强制重新生成。</p>
            )}
            <button type="button" disabled={disabled} onClick={() => void clearCache()}>
              清除速览缓存
            </button>
            {cacheStatus && <output>{cacheStatus}</output>}
          </>
        )}
        {byModule && (
          <p>每批附同一快照内所选文件的相对路径索引。不同目录分别请求，可能增加费用。</p>
        )}
        {rows.some((row) => row.context) && (
          <label>
            <input
              type="checkbox"
              data-repeat-context
              disabled={disabled}
              checked={repeatContext}
              onChange={(e) => setRepeatContext(e.target.checked)}
            />
            每批附上上下文（默认仅同一快照首批，重复发送会增加用量）
          </label>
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
      <div>
        <button disabled={disabled} onClick={() => void loadRules()}>
          读取项目规则
        </button>
        {rules && (
          <>
            {" "}
            已匹配 {Object.values(rules).filter(Boolean).length} 项{" "}
            <button
              disabled={disabled}
              onClick={() => {
                invalidate();
                setRules(null);
              }}
            >
              停用项目规则
            </button>
          </>
        )}
        {Object.keys(choices).length > 0 && (
          <button
            disabled={disabled}
            onClick={() => {
              invalidate();
              setChoices({});
            }}
          >
            清除临时选择
          </button>
        )}
      </div>
      <BriefScope
        rows={rows}
        disabled={disabled}
        choose={(key, value) => {
          invalidate();
          setChoices({ ...choices, [key]: value });
        }}
      />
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
      {busy && preview && <DraftOutput text={generation.draft} />}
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
            {byDependency && (
              <p data-batch-stats>
                静态导入关系 {preview.dependencyCount} 条 · 本地复用{" "}
                {preview.batches.filter((batch) => batch.reused).length} 批 · 待发送{" "}
                {pending.length} 批（{pending.reduce((sum, i) => sum + preview.batches[i].bytes, 0)}{" "}
                字节用户提示词）
              </p>
            )}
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
                  {cost(String(index))}
                  {usage[index] !== undefined && <>前缀命中 {usage[index]} token · </>}
                  {batch.bytes} 字节 ·{" "}
                  {batch.reused
                    ? "本地复用"
                    : typeof results[index] === "object"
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
          {!pending.length && completed > 1 && (
            <section className="brief-rollup">
              <h4>跨批全局汇总</h4>
              {cost("summary")}
              <p>仅汇总同一快照内已定位的结论，可能包含源码片段。另需一次请求，原批次结果保留。</p>
              {rollup && (
                <details open className="brief-preview">
                  <summary>汇总请求 · {rollup.batches[0].bytes} 字节用户提示词</summary>
                  <pre>{rollup.system}</pre>
                  <pre>{rollup.batches[0].prompt}</pre>
                </details>
              )}
              {!busy && (!summary || typeof summary === "string") && (
                <button onClick={() => void aggregate()}>
                  {rollup ? "确认发送汇总" : "准备汇总预览"}
                </button>
              )}
            </section>
          )}
          {(
            [...(summary ? [["summary", summary]] : []), ...Object.entries(results)] as [
              string,
              Result,
            ][]
          ).map(([batch, result]) => {
            const title =
              batch === "summary"
                ? "跨批汇总"
                : "第 " +
                  (Number(batch) + 1) +
                  " 批" +
                  (preview.batches[Number(batch)].reused ? "（本地复用）" : "");
            if (typeof result === "string")
              return (
                <p role="alert" key={batch}>
                  {title} · {result}
                </p>
              );
            return (
              <div key={batch} data-result={batch}>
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
                    <article key={id} className="review-item" data-kind={point.kind}>
                      <strong>
                        {batch === "summary" && "跨批汇总 · "}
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
