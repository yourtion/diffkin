import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import type { useReviewCatalog } from "../lib/use-review-catalog";
import type { ReviewControls } from "../lib/reviews";
import type { FileStatus, RepositorySnapshot } from "@diffkin/protocol";
import { message, type DiffkinClient } from "../lib/client";
import type { FileAnalysisCache } from "../lib/file-analysis-cache";
import { CaptureNotices } from "./CaptureNotices";
import "./overview.css";

import { statusNames, entryKey, type Entry } from "../lib/overview";
import { ReadingPage, type ReadingSelection } from "./ReadingPage";
import { ExplanationPanel } from "./ExplanationPanel";
import { LocalReview } from "./LocalReview";
import { OverviewAI } from "./OverviewAI";

type View = "areas" | "read" | "files" | "review";
type Scope = { repository: string; directory: string };
const order: FileStatus[] = ["added", "modified", "deleted", "renamed", "type-changed", "conflict"];
const ordered = (counts: Map<FileStatus, number>) =>
  Array.from(counts).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
const readingSize = 6;
const indexSize = 30;
const all: Scope = { repository: "", directory: "" };
type ReadingPosition = {
  scope: Scope;
  status: FileStatus | "";
  query: string;
  mode: View;
  page: number;
  scroll: number;
};

function readPosition(key: string | null): ReadingPosition {
  const initial: ReadingPosition = {
    scope: all,
    status: "",
    query: "",
    mode: "areas",
    page: 0,
    scroll: 0,
  };
  try {
    if (!key) return initial;
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      value &&
      typeof value.scope?.repository === "string" &&
      typeof value.scope.directory === "string" &&
      (["areas", "read", "files", "review"] as const).includes(value.mode) &&
      Number.isSafeInteger(value.page) &&
      value.page >= 0 &&
      Number.isFinite(value.scroll) &&
      value.scroll >= 0
    )
      return {
        ...value,
        status: Object.hasOwn(statusNames, value.status) ? value.status : "",
        query: typeof value.query === "string" ? value.query : "",
      };
  } catch {
    // A damaged or unavailable local preference does not prevent opening an audit.
  }
  return initial;
}

export function ChangeOverview({
  catalog,
  review,
  headingRef,
  repositories,
  title,
  api,
  cache,
  visible,
  onFile,
  onUnavailable,
  workspaceId,
  workspaceSnapshotId,
  aiSettingsOpen,
}: {
  catalog: ReturnType<typeof useReviewCatalog>;
  review: ReviewControls;
  headingRef: Ref<HTMLHeadingElement>;
  repositories: RepositorySnapshot[];
  title: string;
  api: DiffkinClient;
  cache: FileAnalysisCache;
  visible: boolean;
  workspaceId: string | null;
  workspaceSnapshotId: string | null;
  aiSettingsOpen: boolean;
  onFile: (entry: Entry) => void;
  onUnavailable: (repo: RepositorySnapshot) => void;
}) {
  const { entries, total, errors, catalogs, retry } = catalog;
  const storageKey = workspaceId ? `diffkin.review-position.${workspaceId}` : null;
  const [initial] = useState(() => readPosition(storageKey));
  const [scope, setScope] = useState(initial.scope);
  const repository = repositories.some((repo) => repo.repositoryId === scope.repository)
    ? scope.repository
    : "";
  const directory = repository === scope.repository ? scope.directory : "";
  const [status, setStatus] = useState(initial.status);
  const [reviewFilter, setReviewFilter] = useState("");
  const [query, setQuery] = useState(initial.query);
  const [mode, setMode] = useState(initial.mode);
  const reading = mode === "read";
  const [requestedPage, setPage] = useState(initial.page);
  const [ai, setAi] = useState<"summary" | ReadingSelection | null>(null);
  const aiTrigger = useRef<HTMLButtonElement>(null);
  const scopeHeading = useRef<HTMLHeadingElement>(null);
  const aiHeading = useRef<HTMLHeadingElement>(null);
  const content = useRef<HTMLElement>(null);
  const scroll = useRef(initial.scroll);
  const restoreScroll = useRef(initial.scroll);
  const applyScroll = useCallback(() => {
    const reader = content.current;
    if (!reader || !restoreScroll.current) return;
    reader.scrollTop = restoreScroll.current;
    scroll.current = reader.scrollTop;
    restoreScroll.current = 0;
  }, []);
  const position = useRef(initial);
  const scrollSave = useRef<number>(0);
  const savePosition = useCallback(() => {
    if (!storageKey) return;
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ ...position.current, scroll: scroll.current }),
      );
    } catch {
      // Reading continues if the app cannot write local preferences.
    }
  }, [storageKey]);
  function closeAi() {
    setAi(null);
    aiTrigger.current?.focus({ preventScroll: true });
  }
  function showAi(selection: "summary" | ReadingSelection, trigger: HTMLButtonElement) {
    aiTrigger.current = trigger;
    setAi(selection);
    requestAnimationFrame(() => aiHeading.current?.focus());
  }
  function choose(next: Scope) {
    setScope(next);
    setPage(0);
    if (mode !== "review") setMode(next.directory ? "read" : "areas");
    if (ai !== "summary") setAi(null);
    if (content.current) content.current.scrollTop = 0;
    scroll.current = 0;
    restoreScroll.current = 0;
  }
  function clearScope() {
    choose(all);
    setStatus("");
    setReviewFilter("");
    setQuery("");
  }
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!visible || aiSettingsOpen) return;
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "p") {
        event.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [visible, aiSettingsOpen]);
  const scoped = useMemo(
    () => entries.filter((item) => !repository || item.repository.repositoryId === repository),
    [entries, repository],
  );
  const areas = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of scoped) counts.set(item.directory, (counts.get(item.directory) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [scoped]);
  const counts = useMemo(() => {
    const counts = new Map<FileStatus, number>();
    for (const item of scoped)
      counts.set(item.file.status, (counts.get(item.file.status) ?? 0) + 1);
    return counts;
  }, [scoped]);
  const checked = review.checked;
  const filterByReview = reviewFilter ? checked : null;
  const matches = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return scoped.filter((entry) => {
      const { file, directory: area } = entry;
      return (
        (!filterByReview || filterByReview(entry) === (reviewFilter === "reviewed")) &&
        (!status || file.status === status) &&
        (!directory || area === directory) &&
        (!needle ||
          file.path.toLocaleLowerCase().includes(needle) ||
          file.oldPath?.toLocaleLowerCase().includes(needle))
      );
    });
  }, [scoped, status, directory, query, filterByReview, reviewFilter]);
  const groups = useMemo(() => {
    const groups = new Map<
      string,
      { entry: Entry; count: number; reviewed: number; statuses: Map<FileStatus, number> }
    >();
    for (const entry of matches) {
      const key = JSON.stringify([entry.repository.repositoryId, entry.directory]);
      const group = groups.get(key) ?? {
        entry,
        count: 0,
        reviewed: 0,
        statuses: new Map<FileStatus, number>(),
      };
      group.count++;
      if (checked(entry)) group.reviewed++;
      group.statuses.set(entry.file.status, (group.statuses.get(entry.file.status) ?? 0) + 1);
      groups.set(key, group);
    }
    return [...groups.values()].sort((a, b) => b.count - a.count);
  }, [matches, checked]);
  const resultCount = mode === "areas" ? groups.length : matches.length;
  const size = reading ? readingSize : indexSize;
  const page = Math.min(requestedPage, Math.max(0, Math.ceil(resultCount / size) - 1));
  const shown = useMemo(() => matches.slice(page * size, (page + 1) * size), [matches, page, size]);
  const areaPage = useMemo(
    () => groups.slice(page * size, (page + 1) * size),
    [groups, page, size],
  );
  const multi = repositories.length > 1;
  const selectedRepo = repositories.find((repo) => repo.repositoryId === repository);
  const scopeTitle = [selectedRepo?.label ?? "全部变更", directory === "." ? "根目录" : directory]
    .filter(Boolean)
    .join(" / ");
  const comparisonRefs = repositories.map((repo) => {
    if (!repo.manifest) return `${repo.label}（不可用）`;
    const refs = repo.revisions ?? [repo.manifest.baseLabel, repo.manifest.headLabel];
    return `${repo.label} · ${refs.join(" → ")}`;
  });
  const scopeText = [
    title,
    ...(selectedRepo ? [comparisonRefs[repositories.indexOf(selectedRepo)]] : comparisonRefs),
    directory || "全部目录",
    status ? statusNames[status] : "全部类型",
    reviewFilter && (reviewFilter === "reviewed" ? "已审查" : "未审查"),
    query && "路径搜索 " + query,
    entries.length < total && "当前仅包含部分清单",
  ]
    .filter(Boolean)
    .join(" · ");
  const scopeKey = JSON.stringify([
    repository,
    directory,
    status,
    query,
    entries.length,
    reviewFilter,
    reviewFilter && matches.map(entryKey),
    repositories.map((repo) => repo.manifest?.id),
  ]);
  const selectedBlock =
    ai && ai !== "summary" && matches.some((entry) => entryKey(entry) === entryKey(ai.entry))
      ? ai
      : null;
  const hasSidebar = visible && matches.length > 0 && (ai === "summary" || !!selectedBlock);
  const showSidebar = hasSidebar && !aiSettingsOpen;
  const [focusRequest, setFocusRequest] = useState<{
    offset: number;
    block: ScrollLogicalPosition;
  } | null>(null);
  function focusFile(index: number) {
    if (index < 0 || index >= matches.length) return;
    const pageSize = mode === "areas" ? readingSize : size;
    if (mode === "areas") setMode("read");
    setPage(Math.floor(index / pageSize));
    setFocusRequest({ offset: index % pageSize, block: mode === "files" ? "nearest" : "start" });
  }
  useLayoutEffect(() => {
    if (!focusRequest) return;
    const row =
      content.current?.querySelectorAll<HTMLElement>("[data-review-row]")[focusRequest.offset];
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: focusRequest.block });
  }, [focusRequest]);
  const firstPending = useMemo(
    () => matches.findIndex((entry) => !checked(entry)),
    [matches, checked],
  );
  useEffect(() => {
    if (!visible || aiSettingsOpen || hasSidebar || mode === "areas" || mode === "review") return;
    function navigate(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        !["j", "k", "n", "e", "Enter"].includes(event.key)
      )
        return;
      const target = event.target;
      if (
        !(target instanceof HTMLElement) ||
        target.isContentEditable ||
        target.closest('input:not([type="checkbox"]), select, textarea, dialog')
      )
        return;
      const reader = content.current;
      if (!reader) return;
      const rows = Array.from(reader.querySelectorAll<HTMLElement>("[data-review-row]"));
      const bounds = reader.getBoundingClientRect();
      const inView = rows.filter((row) => {
        const rect = row.getBoundingClientRect();
        return rect.bottom > bounds.top && rect.top < bounds.bottom;
      });
      const row = inView.find((item) => item.contains(target)) ?? inView[0];
      if (!row) return;
      const index = page * size + rows.indexOf(row);
      if (event.key === "Enter") {
        if (target === row) {
          event.preventDefault();
          onFile(matches[index]);
        }
        return;
      }
      event.preventDefault();
      if (event.key === "e") {
        if (!event.repeat) row.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click();
      } else if (event.key === "n") {
        const next = matches.findIndex((entry, i) => i > index && !checked(entry));
        focusFile(next < 0 ? firstPending : next);
      } else focusFile(index + (event.key === "j" ? 1 : -1));
    }
    window.addEventListener("keydown", navigate);
    return () => window.removeEventListener("keydown", navigate);
  });
  useLayoutEffect(() => {
    if (visible && content.current && !restoreScroll.current)
      content.current.scrollTop = scroll.current;
  }, [visible]);
  useLayoutEffect(() => {
    if (visible && !reading && (entries.length >= total || Object.keys(errors).length))
      applyScroll();
  }, [visible, reading, entries.length, total, errors, applyScroll]);
  useLayoutEffect(() => {
    position.current = { scope, status, query, mode, page: requestedPage, scroll: scroll.current };
    savePosition();
  }, [scope, status, query, mode, requestedPage, savePosition]);
  useEffect(() => {
    if (!storageKey) return;
    window.addEventListener("pagehide", savePosition);
    return () => {
      window.clearTimeout(scrollSave.current);
      savePosition();
      window.removeEventListener("pagehide", savePosition);
    };
  }, [storageKey, savePosition]);
  return (
    <section className="change-overview" aria-label="变更总览" hidden={!visible}>
      <div className="overview-body">
        <header className={reading ? "overview-heading reading-heading" : "overview-heading"}>
          <div>
            <p title={comparisonRefs.join("\n")}>
              {comparisonRefs.length === 1
                ? comparisonRefs[0]
                : `${title} · ${repositories.length} 个仓库`}
            </p>
            <h2 ref={headingRef} tabIndex={-1}>
              变更总览
            </h2>
          </div>
          {multi && !reading && (
            <details className="overview-directions">
              <summary>比较方向</summary>
              <ul>
                {comparisonRefs.map((ref, index) => (
                  <li key={repositories[index].repositoryId}>{ref}</li>
                ))}
              </ul>
            </details>
          )}
          {mode === "areas" && firstPending >= 0 && (
            <button
              className="primary"
              onClick={() => {
                setAi(null);
                focusFile(firstPending);
              }}
            >
              开始审查 →
            </button>
          )}
          <div className="overview-total">
            <strong>{total.toLocaleString()}</strong>
            <span>个变更文件</span>
          </div>
        </header>
        {repositories.map((repo) => (
          <div key={repo.repositoryId}>
            {repo.error && (
              <p className="error">
                {repo.label} · {message(repo.error)}{" "}
                <button onClick={() => onUnavailable(repo)}>查看仓库</button>
              </p>
            )}
            {multi && !!repo.manifest?.warnings.length && (
              <details>
                <summary>{repo.label} · 捕获说明</summary>
                <CaptureNotices warnings={repo.manifest.warnings} />
              </details>
            )}
            {repo.manifest &&
              errors[repo.manifest.id] &&
              catalogs[repo.manifest.id]?.files.length !== repo.manifest.totalFiles && (
                <p role="alert">
                  {repo.label} 清单读取失败 · {errors[repo.manifest.id]}{" "}
                  <button onClick={retry}>重试</button>
                </p>
              )}
          </div>
        ))}
        {entries.length < total && (
          <p className="overview-coverage">
            清单覆盖 {entries.length} / {total} 个文件，以下分布按已读取的路径统计。
          </p>
        )}
        <div className={`overview-grid${hasSidebar ? " with-ai" : ""}`}>
          <aside className="overview-scope" aria-label="变更范围">
            <nav className="scope-nav" aria-label="审查范围">
              <button
                aria-pressed={!repository && !directory && !status && !query && !reviewFilter}
                onClick={clearScope}
              >
                <span>全部变更</span>
                <b>{total}</b>
              </button>
              {multi &&
                repositories.map((repo) => (
                  <button
                    key={repo.repositoryId}
                    aria-pressed={repository === repo.repositoryId}
                    title={comparisonRefs[repositories.indexOf(repo)]}
                    onClick={() => choose({ repository: repo.repositoryId, directory: "" })}
                  >
                    <span>{repo.label}</span>
                    <b>{repo.error ? "不可用" : (repo.manifest?.totalFiles ?? 0)}</b>
                  </button>
                ))}
            </nav>
            <h3>变更分布</h3>
            <div className="status-strip" aria-hidden="true">
              {ordered(counts).map(([kind, count]) => (
                <i key={kind} className={kind} style={{ flex: count }} />
              ))}
            </div>
            <div className="status-filters">
              {ordered(counts).map(([kind, count]) => (
                <button
                  key={kind}
                  aria-pressed={status === kind}
                  onClick={() => {
                    setStatus(status === kind ? "" : kind);
                    if (ai !== "summary") setAi(null);
                    setPage(0);
                  }}
                >
                  <i className={kind} />
                  {statusNames[kind]}
                  <b>{count}</b>
                </button>
              ))}
            </div>
            <label>
              审查状态
              <select
                value={reviewFilter}
                onChange={(e) => {
                  setReviewFilter(e.target.value);
                  setAi(null);
                  setPage(0);
                  if (content.current) content.current.scrollTop = 0;
                }}
              >
                <option value="">全部状态</option>
                <option value="pending">未审查</option>
                <option value="reviewed">已审查</option>
              </select>
            </label>
            {(!multi || selectedRepo) && areas.length > 0 && (
              <label>
                受影响目录
                <select
                  value={directory}
                  onChange={(e) =>
                    choose({
                      repository:
                        e.target.value && !multi ? repositories[0].repositoryId : repository,
                      directory: e.target.value,
                    })
                  }
                >
                  <option value="">全部目录</option>
                  {areas.map(([name, count]) => (
                    <option key={name} value={name}>
                      {name === "." ? "根目录" : name} · {count}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </aside>
          <section
            ref={content}
            className="overview-content"
            aria-label="范围内的改动"
            onScroll={(event) => {
              if (!visible || restoreScroll.current) return;
              scroll.current = event.currentTarget.scrollTop;
              if (storageKey) {
                window.clearTimeout(scrollSave.current);
                scrollSave.current = window.setTimeout(savePosition, 150);
              }
            }}
          >
            <div className="overview-tools">
              <div className="reading-switch">
                {(["areas", "read", "files", "review"] as const).map((value) => (
                  <button
                    key={value}
                    aria-pressed={mode === value}
                    onClick={() => {
                      if (content.current) content.current.scrollTop = 0;
                      setMode(value);
                      setPage(0);
                      setAi(null);
                    }}
                  >
                    {
                      {
                        areas: "影响范围",
                        read: "连续阅读",
                        files: "文件索引",
                        review: "本地复核",
                      }[value]
                    }
                  </button>
                ))}
              </div>
              <input
                type="search"
                ref={search}
                aria-label="搜索变更路径"
                placeholder="搜索变更路径…"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                  if (ai !== "summary") setAi(null);
                }}
              />
            </div>
            <div className="overview-caption">
              <h3 ref={scopeHeading} tabIndex={-1}>
                {scopeTitle}
              </h3>
              <span>
                {matches.length} 个文件{status && ` · ${statusNames[status]}`}
              </span>
              {multi && selectedRepo?.manifest && (
                <code>
                  {(
                    selectedRepo.revisions ?? [
                      selectedRepo.manifest.baseLabel,
                      selectedRepo.manifest.headLabel,
                    ]
                  ).join(" → ")}
                </code>
              )}
              <button
                hidden={mode === "review"}
                disabled={!matches.length}
                aria-expanded={ai === "summary"}
                onClick={(event) =>
                  ai === "summary" ? closeAi() : showAi("summary", event.currentTarget)
                }
              >
                AI 综述
              </button>
            </div>
            <LocalReview
              key={JSON.stringify([
                workspaceSnapshotId,
                repositories.map((repo) => [repo.repositoryId, repo.manifest?.id]),
              ])}
              active={mode === "review" && visible}
              settingsOpen={aiSettingsOpen}
              repositories={repositories}
              workspaceSnapshotId={workspaceSnapshotId}
              matches={matches}
              api={api}
              cache={cache}
              onFile={onFile}
              total={total}
              reviewed={matches.filter(checked).length}
              catalogSize={entries.length}
              scope={scopeKey}
            />
            {mode === "review" ? null : shown.length === 0 ? (
              <p className="overview-empty">
                {total
                  ? "当前范围没有匹配的改动"
                  : repositories.some((repo) => repo.error)
                    ? "可用仓库中没有文件变化"
                    : "当前比较没有文件变化"}
              </p>
            ) : mode === "areas" ? (
              <ul className="impact-groups">
                {areaPage.map(({ entry, count, statuses, reviewed }) => (
                  <li key={entryKey(entry)}>
                    <button
                      onClick={() =>
                        choose({
                          repository: entry.repository.repositoryId,
                          directory: entry.directory,
                        })
                      }
                      aria-label={`阅读 ${entry.repository.label} / ${entry.directory} 的改动`}
                    >
                      <span>
                        {(multi || title !== entry.repository.label) && (
                          <small>{entry.repository.label}</small>
                        )}
                        <strong>{entry.directory === "." ? "根目录" : entry.directory}</strong>
                      </span>
                      <span className="group-mix">
                        {ordered(statuses).map(([kind, n]) => (
                          <span className="index-status" key={kind}>
                            <i className={kind} />
                            {statusNames[kind]} {n}
                          </span>
                        ))}
                      </span>
                      <b>
                        {count} 个文件 · 已审查 {reviewed}/{count} ›
                      </b>
                    </button>
                  </li>
                ))}
              </ul>
            ) : reading ? (
              <ReadingPage
                key={JSON.stringify(shown.map(entryKey))}
                visible={visible}
                onFile={onFile}
                onExplain={showAi}
                onReady={applyScroll}
                entries={shown}
                review={review}
                multi={multi}
                cache={cache}
                api={api}
              />
            ) : (
              <ul className="overview-index">
                {shown.map((entry) => (
                  <li data-review-row tabIndex={-1} key={entryKey(entry)}>
                    <input
                      type="checkbox"
                      aria-label={`审查 ${multi ? entry.repository.label + " / " : ""}${entry.file.path}`}
                      checked={review.checked(entry)}
                      disabled={review.busy}
                      onChange={() => review.toggle(entry)}
                    />
                    <button
                      className="overview-file"
                      aria-label={`对照 ${multi ? entry.repository.label + " / " : ""}${entry.file.path}`}
                      onClick={() => onFile(entry)}
                    >
                      <span className="index-status">
                        <i className={entry.file.status} />
                        {statusNames[entry.file.status]}
                      </span>
                      <span className="index-path">
                        {multi && <small>{entry.repository.label} / </small>}
                        {entry.file.oldPath && <small>{entry.file.oldPath} → </small>}
                        {entry.file.path}
                      </span>
                      <span aria-hidden="true">→</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {mode !== "review" && resultCount > size && (
              <nav aria-label="变更分页" className="overview-pagination">
                <button
                  disabled={page === 0}
                  onClick={() => {
                    setPage(page - 1);
                    if (ai !== "summary") setAi(null);
                  }}
                >
                  上一页
                </button>
                <span>
                  {page * size + 1}–{Math.min((page + 1) * size, resultCount)} / {resultCount}
                </span>
                <button
                  disabled={(page + 1) * size >= resultCount}
                  onClick={() => {
                    setPage(page + 1);
                    if (ai !== "summary") setAi(null);
                  }}
                >
                  下一页
                </button>
              </nav>
            )}
          </section>
          {showSidebar && (
            <aside className="review-ai-sidebar" aria-label="审查助手">
              <div className="review-ai-heading">
                <h2 tabIndex={-1} ref={aiHeading}>
                  审查助手
                </h2>
                {ai === "summary" && <button onClick={closeAi}>关闭综述</button>}
              </div>
              {ai === "summary" && (
                <OverviewAI
                  key={scopeKey}
                  api={api}
                  cache={cache}
                  entries={matches}
                  scope={scopeText}
                />
              )}
              {selectedBlock && (
                <ExplanationPanel
                  key={JSON.stringify([entryKey(selectedBlock.entry), selectedBlock.rawStart])}
                  mode="explain"
                  comparisonId={selectedBlock.entry.snapshot.id}
                  fileId={selectedBlock.entry.file.id}
                  analysis={selectedBlock.analysis}
                  event={null}
                  initialRawStart={selectedBlock.rawStart}
                  onClose={closeAi}
                />
              )}
            </aside>
          )}
        </div>
      </div>
    </section>
  );
}
