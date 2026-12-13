import { useEffect, useRef, useState } from "react";
import type { OverviewContext, OverviewAnswer } from "@diffkin/protocol";
import { message, type DiffkinClient } from "../lib/client";
import type { FileAnalysisCache } from "../lib/file-analysis-cache";
import { explanationClient } from "../lib/explanation-client";
import { GenerationFields, useGeneration, DraftOutput } from "./Generation";
import { RequestTimer } from "./RequestTimer";
import { rememberSettings } from "../lib/local-ai";
import { savedPrompt, savePrompt } from "../lib/prompts";
import { ApiFields, useApiConnection } from "./ApiFields";
import { PromptEditor } from "./PromptEditor";
import { readExcerpt, shorten, statusNames, type Entry } from "../lib/overview";

export function OverviewAI({
  entries,
  scope,
  api,
  cache,
}: {
  entries: Entry[];
  scope: string;
  api: DiffkinClient;
  cache: FileAnalysisCache;
}) {
  const connection = useApiConnection();
  const generation = useGeneration();
  const [template, setTemplate] = useState(() => savedPrompt("overview"));
  const [context, setContext] = useState<OverviewContext | null>(null);
  const [answer, setAnswer] = useState<OverviewAnswer | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const job = useRef<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    async function prepare() {
      const files = entries
        .slice(0, 60)
        .map(({ repository, file }) =>
          shorten(
            `${repository.label} / ${file.oldPath ? file.oldPath + " → " : ""}${file.path} · ${statusNames[file.status]}`,
            200,
          ),
        );
      const counts = new Map<string, number>();
      const repositoryCounts = new Map<string, number>();
      const repoSamples = new Map<string, Entry>();
      const areaSamples = new Map<string, Entry>();
      for (const entry of entries) {
        const kind = statusNames[entry.file.status];
        counts.set(kind, (counts.get(kind) ?? 0) + 1);
        const repo = entry.repository.repositoryId;
        repositoryCounts.set(repo, (repositoryCounts.get(repo) ?? 0) + 1);
        const area = JSON.stringify([repo, entry.directory]);
        if (!repoSamples.has(repo)) repoSamples.set(repo, entry);
        if (areaSamples.size < 4 && !areaSamples.has(area)) areaSamples.set(area, entry);
      }
      const samples = [
        ...new Set([...repoSamples.values(), ...areaSamples.values(), ...entries.slice(0, 4)]),
      ].slice(0, 4);
      const diff: string[] = [];
      let sourceCount = 0;
      for (const entry of samples) {
        const label = shorten(`${entry.repository.label} / ${entry.file.path}`, 240);
        try {
          const item = await readExcerpt(entry, api, cache, controller.signal);
          if (item.lines.length) sourceCount++;
          diff.push(
            shorten(
              [label, item.stats, ...item.events, ...item.lines, item.note]
                .filter(Boolean)
                .join("\n"),
              2800,
            ),
          );
        } catch {
          if (controller.signal.aborted) return;
          diff.push(label + " · 差异摘录不可用");
        }
      }
      if (!controller.signal.aborted)
        setContext({
          scope: shorten(scope, 2000),
          summary: `共 ${entries.length} 个变更文件，涉及 ${repositoryCounts.size} 个仓库（${shorten([...repositoryCounts].map(([id, n]) => repoSamples.get(id)!.repository.label + " " + n).join("，"), 700)}）。 ${Array.from(counts, ([k, n]) => k + " " + n).join("，")}。列出前 ${files.length} 条路径，抽取 ${samples.length} 个文件，其中 ${sourceCount} 个包含代码差异摘录。`,
          files: files.join("\n"),
          diff: diff.join("\n\n"),
        });
    }
    void prepare();
    return () => controller.abort();
  }, [entries, scope, api, cache]);
  useEffect(
    () => () => {
      if (job.current) void explanationClient.cancel(job.current).catch(() => {});
      job.current = null;
    },
    [],
  );
  async function run() {
    if (!context || !connection.ready || job.current) return;
    const id = crypto.randomUUID();
    job.current = id;
    const onProgress = generation.start(() => job.current === id);
    setRunning(true);
    setError("");
    try {
      rememberSettings("openai", connection.request.baseUrl, connection.model.trim());
      const result = await explanationClient.overview(
        { ...connection.request, generation: generation.options },
        connection.model.trim(),
        template,
        context,
        id,
        onProgress,
      );
      if (job.current === id) setAnswer(result);
    } catch (cause) {
      if (job.current === id) setError(message(cause));
    } finally {
      if (job.current === id) {
        job.current = null;
        setRunning(false);
      }
    }
  }
  return (
    <section className="overview-ai" aria-label="AI 变更综述">
      <h3>AI 变更综述</h3>
      {context ? (
        <>
          <p>{context.scope}</p>
          <p>{context.summary}</p>
          <details>
            <summary>查看模型上下文</summary>
            <pre>{[context.scope, context.files, context.diff].join("\n\n")}</pre>
          </details>
        </>
      ) : (
        <p>正在整理当前范围的冻结差异…</p>
      )}
      <ApiFields connection={connection} disabled={running} collapsible />
      <GenerationFields generation={generation} disabled={running} />
      <PromptEditor
        mode="overview"
        value={template}
        onChange={(value) => {
          setTemplate(value);
          savePrompt("overview", value);
        }}
        disabled={running}
      />
      <p>点击生成后，模板选用的上下文会发送到 {connection.baseUrl}。</p>
      <div className="explanation-actions">
        <button
          className="primary"
          disabled={!context || running || !connection.ready || !template.trim()}
          onClick={() => void run()}
        >
          {running ? "正在生成…" : "生成综述"}
        </button>
        {running && (
          <button
            onClick={() => {
              if (job.current) void explanationClient.cancel(job.current).catch(() => {});
              job.current = null;
              setRunning(false);
            }}
          >
            取消生成
          </button>
        )}
        {running && <RequestTimer />}
      </div>
      {running && <DraftOutput text={generation.draft} />}
      {error && <p role="alert">{error}</p>}
      {answer && (
        <article className="overview-answer">
          <h3>审查摘要</h3>
          <p>{answer.summary}</p>
          <ul>
            {answer.reviewPoints.map((point, i) => (
              <li key={i}>{point}</li>
            ))}
          </ul>
        </article>
      )}
    </section>
  );
}
