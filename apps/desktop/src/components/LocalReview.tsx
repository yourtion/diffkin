import { BriefScope, useScopeRows, usePolicy } from "./BriefScope";
import { useMemo, useState } from "react";
import type {
  IndexState,
  RepositorySnapshot,
  ReviewFlag,
  ReviewGroup,
  ReviewHunk,
  ReviewRule,
} from "@diffkin/protocol";
import { type DiffkinClient } from "../lib/client";
import { entryKey, type Entry } from "../lib/overview";
import type { FileAnalysisCache } from "../lib/file-analysis-cache";
import { useLocalReview } from "../lib/use-local-review";
import { Evidence } from "./Evidence";
import { ReviewBrief } from "./ReviewBrief";
import { ReviewQuiz } from "./ReviewQuiz";
import { ReviewShare } from "./ReviewShare";
import type { QuizScore } from "./QuizSheet";
import "./local-review.css";

const groups: Record<ReviewGroup, string> = {
  behavior: "行为改动",
  test: "测试",
  config: "配置",
  generated: "可能为生成文件",
  format: "纯格式",
  unassigned: "未归类",
};
const states: Record<IndexState, string> = {
  complete: "已分析",
  "no-text-change": "无文本变化",
  metadata: "仅元数据",
  partial: "部分分析",
  failed: "分析失败",
};
const rules: Record<ReviewRule, string> = {
  R01: "新增告警压制或类型绕过",
  R04: "可能吞掉异常",
  R05: "测试可能被跳过或限定",
  R08: "快照文件变化",
  R11: "新增或调整依赖声明",
  R12: "构建、CI 或环境配置变化",
  R15: "新增待办标记",
};
const decisions = {
  open: "待复核",
  verified: "已核实无问题",
  issue: "确认有问题",
  dismissed: "已忽略",
};
type Decision = keyof typeof decisions;
type Item = { entry: Entry; key: string; hunk?: ReviewHunk; flag?: ReviewFlag; note?: string };
type Props = {
  active: boolean;
  settingsOpen: boolean;
  repositories: RepositorySnapshot[];
  workspaceSnapshotId: string | null;
  matches: Entry[];
  api: DiffkinClient;
  cache: FileAnalysisCache;
  onFile: (entry: Entry) => void;
  total: number;
  reviewed: number;
  catalogSize: number;
  scope: string;
};

const storage = "diffkin.review-decisions.v1";
function loadDecisions() {
  const saved = new Map<string, Decision>();
  try {
    const records = JSON.parse(localStorage.getItem(storage) ?? "[]");
    if (Array.isArray(records))
      for (const record of records.slice(-4096)) {
        if (
          Array.isArray(record) &&
          typeof record[0] === "string" &&
          Object.hasOwn(decisions, record[1])
        )
          saved.set(record[0], record[1]);
      }
  } catch {
    /* A bad local preference must not prevent reading. */
  }
  return saved;
}

export function LocalReview({
  active,
  settingsOpen,
  repositories,
  workspaceSnapshotId,
  matches,
  api,
  cache,
  onFile,
  total,
  catalogSize,
  reviewed,
  scope,
}: Props) {
  const { scans, done, paused, setPaused, retry, running } = useLocalReview(
    api,
    repositories,
    active,
  );
  const [saved, setSaved] = useState(loadDecisions);
  const [writeFailed, setWriteFailed] = useState(false);
  function decide(key: string, value: Decision) {
    const next = new Map(saved);
    next.delete(key);
    if (value !== "open") next.set(key, value);
    if (next.size > 4096) next.delete(next.keys().next().value!);
    setSaved(next);
    try {
      localStorage.setItem(storage, JSON.stringify(Array.from(next)));
      setWriteFailed(false);
    } catch {
      setWriteFailed(true);
    }
  }
  const [tab, setTab] = useState<"flags" | "groups" | "summary" | "brief" | "quiz">("flags");
  const [latest, setLatest] = useState<{ scope: string; group: string; score: QuizScore } | null>(
    null,
  );
  const rows = useScopeRows(matches);
  const quizScope = JSON.stringify([scope, usePolicy().current.revision]);
  const included = new Set(rows.filter((row) => row.included).map((row) => row.entry));
  const score = latest?.scope === quizScope ? latest.score : null;
  const [group, setGroup] = useState("");
  const [status, setStatus] = useState("");
  const [location, setLocation] = useState({ scope: "", page: 0 });
  const [expanded, setExpanded] = useState("");
  const { flags, blocks, counts, truncated } = useMemo(() => {
    const flags: Item[] = [],
      blocks: Item[] = [];
    const counts = new Map<string, number>();
    let truncated = 0;
    function count(key: string) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    if (!active) return { flags, blocks, counts, truncated };
    for (const entry of matches) {
      const repo = entry.repository.repositoryId;
      const data = scans.get(repo)?.files.get(entry.file.id);
      if (!data) {
        count("pending");
        continue;
      }
      count(data.state);
      if (data.flagsTruncated) truncated++;
      const key = entryKey(entry);
      if (data.state !== "complete") blocks.push({ entry, key, note: states[data.state] });
      for (const hunk of data.hunks) {
        count(hunk.group);
        blocks.push({ entry, key: key + hunk.id, hunk });
      }
      for (const flag of data.flags) {
        const raw = flag.rawIndex;
        const hunk =
          raw === null ? undefined : data.hunks.find((h) => h.start <= raw && raw < h.end);
        // The opaque basis already binds the repository snapshot, file, content and rules.
        const identity = JSON.stringify([
          workspaceSnapshotId,
          workspaceSnapshotId ? repo : null,
          data.basis,
          flag.rule,
          raw,
        ]);
        flags.push({ entry, key: identity, hunk, flag });
      }
    }
    return { flags, blocks, counts, truncated };
  }, [matches, scans, workspaceSnapshotId, active]);
  if (!active) return null;
  const failed = repositories.filter((repo) => scans.get(repo.repositoryId)?.error);
  const unavailable = repositories.filter((repo) => !repo.manifest).length;
  const decision = (item: Item) => saved.get(item.key) ?? "open";
  const issues = flags.filter((item) => decision(item) === "issue");
  const open = flags.filter((item) => decision(item) === "open").length;
  const items =
    tab === "summary"
      ? issues
      : tab === "brief" || tab === "quiz"
        ? []
        : tab === "flags"
          ? flags.filter((item) => !status || decision(item) === status)
          : blocks.filter((item) => !group || (item.hunk?.group ?? "other") === group);
  const pageKey = JSON.stringify([scope, tab, group, status]);
  const page = Math.max(
    0,
    Math.min(location.scope === pageKey ? location.page : 0, Math.ceil(items.length / 20) - 1),
  );
  const incomplete =
    done < total ||
    unavailable ||
    catalogSize < total ||
    truncated ||
    counts.get("partial") ||
    counts.get("failed") ||
    counts.get("metadata");
  const numbers = new Map(
    tab === "summary" ? matches.map((entry, i) => [entry, i + 1] as const) : [],
  );
  return (
    <section className="local-review" aria-label="本地复核">
      <div className="scan-progress">
        <strong>
          全局索引 {done}/{total}
        </strong>
        <progress max={total || 1} value={done} aria-label="本地索引进度" />
        {running && (
          <button onClick={() => setPaused(!paused)}>{paused ? "继续分析" : "暂停分析"}</button>
        )}
        <span>索引仅在本机生成 · AI 按需发送</span>
      </div>
      {failed.length > 0 && (
        <p role="alert">
          {failed
            .map((repo) => repo.label + " · " + scans.get(repo.repositoryId)?.error)
            .join("，")}{" "}
          <button onClick={retry}>重试未完成的索引</button>
        </p>
      )}
      {writeFailed && <p role="alert">复核决定仅保存在当前会话中。</p>}
      <div className="review-tabs">
        <button aria-pressed={tab === "flags"} onClick={() => setTab("flags")}>
          复核清单 · {flags.length}
        </button>
        <button aria-pressed={tab === "groups"} onClick={() => setTab("groups")}>
          差异分组
        </button>
        <button aria-pressed={tab === "brief"} onClick={() => setTab("brief")}>
          AI 速览
        </button>
        <button aria-pressed={tab === "quiz"} onClick={() => setTab("quiz")}>
          跨文件自测
        </button>
        <button aria-pressed={tab === "summary"} onClick={() => setTab("summary")}>
          结论
        </button>
        {tab === "flags" && (
          <select aria-label="复核结果" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">全部结果</option>
            {Object.entries(decisions).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        )}
        {tab === "groups" && (
          <select aria-label="差异分组" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">全部差异</option>
            {Object.entries(groups).map(([key, label]) => (
              <option key={key} value={key}>
                {label} · {counts.get(key) ?? 0}
              </option>
            ))}
            <option value="other">文件状态</option>
          </select>
        )}
      </div>
      <p className="review-coverage">
        当前范围 · 已分析 {counts.get("complete") ?? 0} · 无文本变化{" "}
        {counts.get("no-text-change") ?? 0} · 仅元数据 {counts.get("metadata") ?? 0} · 部分分析{" "}
        {counts.get("partial") ?? 0} · 失败 {counts.get("failed") ?? 0} · 未分析{" "}
        {counts.get("pending") ?? 0}
      </p>
      {unavailable > 0 && <p>另有 {unavailable} 个仓库不可用。</p>}
      {truncated > 0 && <p>有 {truncated} 个文件达到提示上限，请对照原始差异。</p>}
      {tab === "summary" && (
        <div className="review-conclusion">
          <strong>
            已处理 {flags.length - open}/{flags.length} · 待复核 {open} · 确认有问题 {issues.length}
          </strong>
          <p>
            {incomplete ? "存在未覆盖的内容，请核对文件状态。" : ""}
            文件已审查 {reviewed}/{matches.length}。规则只提供线索，验证结果未关联。
          </p>
          <p>
            {score
              ? "最近一次自测 · " +
                latest?.group +
                " · " +
                (score.graded ? "答对 " + score.correct + "/" + score.graded : "未评分") +
                " · 不确定 " +
                score.unsure +
                " · 争议 " +
                score.disputed
              : "当前范围暂无自测评分。"}
          </p>
          <ReviewShare
            key={scope}
            paths={matches.map((entry) => entry.file.path)}
            report={{
              files: matches.length,
              reviewed,
              incomplete: Boolean(incomplete),
              pending: open,
              handled: flags.length - open,
              groups: Object.fromEntries(
                Object.entries(groups).map(([id, label]) => [label, counts.get(id) ?? 0]),
              ),
              issues: issues.map(({ entry, flag }) => ({
                file: numbers.get(entry)!,
                rule: flag!.rule,
                afterLine: flag!.afterLine,
              })),
            }}
          />
          <h4>已确认的问题</h4>
        </div>
      )}
      {tab === "brief" && !settingsOpen && (
        <ReviewBrief key={scope} entries={matches} api={api} cache={cache} />
      )}
      {tab === "quiz" && !settingsOpen && (
        <>
          <BriefScope rows={rows} />
          <ReviewQuiz
            key={quizScope}
            blocks={blocks.filter((block) => included.has(block.entry))}
            groups={groups}
            onScore={(group, score) => setLatest(score ? { scope: quizScope, group, score } : null)}
          />
        </>
      )}
      {tab !== "brief" && tab !== "quiz" && !items.length && (
        <p className="overview-empty">
          {running && !paused
            ? "正在建立索引…"
            : tab === "summary"
              ? "当前没有已确认的问题"
              : tab === "flags"
                ? "当前范围没有匹配的复核提示"
                : "当前范围没有匹配的差异"}
        </p>
      )}
      {items.slice(page * 20, page * 20 + 20).map((item) => {
        const { entry, key, hunk, flag, note } = item;
        const path =
          (repositories.length > 1 ? entry.repository.label + " / " : "") + entry.file.path;
        const line = flag?.afterLine ?? hunk?.afterLine;
        return (
          <article key={key} className="review-item">
            <div>
              <strong>
                {flag
                  ? (flag.rule === "R15" ? "提示" : "建议") +
                    " · " +
                    flag.rule +
                    " " +
                    rules[flag.rule]
                  : hunk
                    ? groups[hunk.group]
                    : note}
              </strong>
              <span>
                {tab === "summary" && "文件 " + numbers.get(entry) + " · "}
                {path}
                {line ? " · 改后 L" + line : hunk?.beforeLine ? " · 改前 L" + hunk.beforeLine : ""}
              </span>
              {hunk && (
                <code>
                  +{hunk.added} −{hunk.removed}
                </code>
              )}
            </div>
            <div>
              {hunk && (
                <button
                  aria-expanded={expanded === key}
                  onClick={() => setExpanded(expanded === key ? "" : key)}
                >
                  {expanded === key ? "收起差异" : "查看差异"}
                </button>
              )}
              <button onClick={() => onFile(entry)}>文件对照</button>
              {flag && (
                <select
                  aria-label={"复核决定 " + flag.rule + " " + path}
                  value={decision(item)}
                  onChange={(e) => decide(key, e.target.value as Decision)}
                >
                  {Object.entries(decisions).map(([value, label]) => (
                    <option value={value} key={value}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {expanded === key && hunk && (
              <Evidence entry={entry} hunk={hunk} flag={flag} api={api} cache={cache} />
            )}
          </article>
        );
      })}
      {items.length > 20 && (
        <nav className="overview-pagination" aria-label="复核分页">
          <button
            disabled={page === 0}
            onClick={() => setLocation({ scope: pageKey, page: page - 1 })}
          >
            上一页
          </button>
          <span>
            {page + 1} / {Math.ceil(items.length / 20)}
          </span>
          <button
            disabled={(page + 1) * 20 >= items.length}
            onClick={() => setLocation({ scope: pageKey, page: page + 1 })}
          >
            下一页
          </button>
        </nav>
      )}
    </section>
  );
}
