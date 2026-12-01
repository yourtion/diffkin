import { useEffect, useMemo, useRef, useState, type Ref } from "react";
import type { ComparisonManifest, FileStatus, RepositorySnapshot } from "@diffkin/protocol";
import { message, type DiffkinClient } from "../lib/client";
import type { FileAnalysisCache } from "../lib/file-analysis-cache";
import { CaptureNotices } from "./CaptureNotices";
import "./overview.css";

import { statusNames, entryKey, type Entry } from "../lib/overview";
import { ReadingPage } from "./ReadingPage";
import { OverviewAI } from "./OverviewAI";

export function ChangeOverview({
  headingRef,
  repositories,
  title,
  api,
  cache,
  visible,
  onFile,
  onUnavailable,
}: {
  headingRef: Ref<HTMLHeadingElement>;
  repositories: RepositorySnapshot[];
  title: string;
  api: DiffkinClient;
  cache: FileAnalysisCache;
  visible: boolean;
  onFile: (entry: Entry) => void;
  onUnavailable: (repo: RepositorySnapshot) => void;
}) {
  const [catalogs, setCatalogs] = useState<Record<string, ComparisonManifest>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState(0);
  const [repository, setRepository] = useState("");
  const [directory, setDirectory] = useState("");
  const [status, setStatus] = useState<FileStatus | "">("");
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"areas" | "read" | "files" | "ai">("areas");
  const reading = mode === "read";
  const [page, setPage] = useState(0);
  const [selectedArea, setSelectedArea] = useState("");
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!visible) return;
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "p") {
        event.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [visible]);
  useEffect(() => {
    let active = true;
    async function load() {
      for (const repo of repositories) {
        const snapshot = repo.manifest;
        if (!snapshot || snapshot.files.length >= snapshot.totalFiles) continue;
        try {
          const catalog = await api.catalog(snapshot.id);
          if (!active) return;
          if (catalog.id !== snapshot.id || catalog.files.length !== snapshot.totalFiles)
            throw new Error("清单不完整");
          setCatalogs((current) => ({ ...current, [repo.repositoryId]: catalog }));
        } catch (cause) {
          if (!active) return;
          setErrors((current) => ({ ...current, [repo.repositoryId]: message(cause) }));
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [repositories, api, attempt]);
  const entries = useMemo(
    () =>
      repositories.flatMap((repo) => {
        const snapshot = catalogs[repo.repositoryId] ?? repo.manifest;
        return snapshot
          ? snapshot.files.map((file) => ({
              repository: repo,
              snapshot,
              file,
              directory: file.path.includes("/")
                ? file.path.slice(0, file.path.lastIndexOf("/"))
                : ".",
            }))
          : [];
      }),
    [repositories, catalogs],
  );
  const total = repositories.reduce((sum, repo) => sum + (repo.manifest?.totalFiles ?? 0), 0);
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
  const matches = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return scoped.filter(
      ({ file, directory: area }) =>
        (!status || file.status === status) &&
        (!directory || area === directory) &&
        (!needle ||
          file.path.toLocaleLowerCase().includes(needle) ||
          file.oldPath?.toLocaleLowerCase().includes(needle)),
    );
  }, [scoped, status, directory, query]);
  const groups = useMemo(() => {
    const groups = new Map<
      string,
      { entry: Entry; count: number; statuses: Map<FileStatus, number> }
    >();
    for (const entry of matches) {
      const key = JSON.stringify([entry.repository.repositoryId, entry.directory]);
      const group = groups.get(key) ?? { entry, count: 0, statuses: new Map<FileStatus, number>() };
      group.count++;
      group.statuses.set(entry.file.status, (group.statuses.get(entry.file.status) ?? 0) + 1);
      groups.set(key, group);
    }
    return [...groups.values()].sort((a, b) => b.count - a.count);
  }, [matches]);
  const resultCount = mode === "areas" ? groups.length : matches.length;
  const size = reading ? 6 : 30;
  const shown = useMemo(() => matches.slice(page * size, (page + 1) * size), [matches, page, size]);
  const areaPage = useMemo(
    () => groups.slice(page * size, (page + 1) * size),
    [groups, page, size],
  );
  const selectedGroup = areaPage.find(({ entry }) => entryKey(entry) === selectedArea);
  const selectedEntries = useMemo(
    () =>
      selectedGroup
        ? matches
            .filter(
              (item) =>
                item.repository.repositoryId === selectedGroup.entry.repository.repositoryId &&
                item.directory === selectedGroup.entry.directory,
            )
            .slice(0, 6)
        : [],
    [selectedGroup, matches],
  );
  const multi = repositories.length > 1;
  return (
    <section className="change-overview" aria-label="变更总览" hidden={!visible}>
      <div className="overview-body">
        <header className="overview-heading">
          <div>
            <p>{title}</p>
            <h2 ref={headingRef} tabIndex={-1}>
              变更总览
            </h2>
          </div>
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
            {errors[repo.repositoryId] && !catalogs[repo.repositoryId] && (
              <p role="alert">
                {repo.label} 清单读取失败 · {errors[repo.repositoryId]}{" "}
                <button
                  onClick={() => {
                    setErrors({});
                    setAttempt((n) => n + 1);
                  }}
                >
                  重试
                </button>
              </p>
            )}
          </div>
        ))}
        {entries.length < total && (
          <p className="overview-coverage">
            清单覆盖 {entries.length} / {total} 个文件，以下分布按已读取的路径统计。
          </p>
        )}
        <div className="overview-grid">
          <aside className="overview-scope" aria-label="变更范围">
            {multi && (
              <label>
                仓库
                <select
                  value={repository}
                  onChange={(e) => {
                    setRepository(e.target.value);
                    setDirectory("");
                    setStatus("");
                    setPage(0);
                  }}
                >
                  <option value="">全部仓库（{repositories.length}）</option>
                  {repositories.map((repo) => (
                    <option key={repo.repositoryId} value={repo.repositoryId}>
                      {repo.label} · {repo.error ? "不可用" : (repo.manifest?.totalFiles ?? 0)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <h3>变更分布</h3>
            <div className="status-strip" aria-hidden="true">
              {Array.from(counts, ([kind, count]) => (
                <i key={kind} className={kind} style={{ flex: count }} />
              ))}
            </div>
            <div className="status-filters">
              {Array.from(counts, ([kind, count]) => (
                <button
                  key={kind}
                  aria-pressed={status === kind}
                  onClick={() => {
                    setStatus(status === kind ? "" : kind);
                    setPage(0);
                  }}
                >
                  <i className={kind} />
                  {statusNames[kind]}
                  <b>{count}</b>
                </button>
              ))}
            </div>
            <h3>
              受影响目录 <small>{areas.length}</small>
            </h3>
            <select
              aria-label="受影响目录"
              value={directory}
              onChange={(e) => {
                setDirectory(e.target.value);
                setPage(0);
              }}
            >
              <option value="">全部目录</option>
              {areas.map(([name, count]) => (
                <option key={name} value={name}>
                  {name} · {count}
                </option>
              ))}
            </select>
            <div className="area-bars" hidden={mode === "areas"}>
              {areas.slice(0, 5).map(([name, count]) => (
                <button
                  key={name}
                  aria-pressed={directory === name}
                  title={name}
                  onClick={() => {
                    setDirectory(directory === name ? "" : name);
                    setPage(0);
                  }}
                >
                  <span>{name === "." ? "根目录" : name}</span>
                  <b>{count}</b>
                  <i style={{ width: `${(100 * count) / areas[0][1]}%` }} />
                </button>
              ))}
            </div>
          </aside>
          <section className="overview-content" aria-label="范围内的改动">
            <div className="overview-tools">
              <div className="reading-switch">
                {(["areas", "read", "files", "ai"] as const).map((value) => (
                  <button
                    key={value}
                    aria-pressed={mode === value}
                    onClick={() => {
                      setMode(value);
                      setPage(0);
                    }}
                  >
                    {
                      { areas: "影响范围", read: "连续阅读", files: "文件索引", ai: "AI 综述" }[
                        value
                      ]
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
                }}
              />
            </div>
            <div className="overview-caption">
              <span>
                {directory || "全部目录"} · {status ? statusNames[status] : "全部类型"}
              </span>
              {(query || directory || repository || status) && (
                <button
                  onClick={() => {
                    setQuery("");
                    setDirectory("");
                    setRepository("");
                    setStatus("");
                    setPage(0);
                    setMode("areas");
                  }}
                >
                  查看全部范围
                </button>
              )}
              <span>{matches.length} 个文件</span>
            </div>
            {shown.length === 0 ? (
              <p className="overview-empty">
                {total
                  ? "当前范围没有匹配的改动"
                  : repositories.some((repo) => repo.error)
                    ? "可用仓库中没有文件变化"
                    : "当前比较没有文件变化"}
              </p>
            ) : mode === "ai" ? (
              visible && (
                <OverviewAI
                  key={JSON.stringify([repository, directory, status, query, entries.length])}
                  api={api}
                  cache={cache}
                  entries={matches}
                  scope={[
                    title,
                    repositories
                      .filter((r) => !repository || r.repositoryId === repository)
                      .map(
                        (r) =>
                          r.label +
                          (r.manifest
                            ? " (" +
                              (r.revisions ?? [r.manifest.baseLabel, r.manifest.headLabel]).join(
                                " → ",
                              ) +
                              ")"
                            : " (不可用)"),
                      )
                      .join("，"),
                    directory || "全部目录",
                    status ? statusNames[status] : "全部类型",
                    query && "路径搜索 " + query,
                    entries.length < total && "当前仅包含部分清单",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                />
              )
            ) : mode === "areas" ? (
              <>
                <ul className={"impact-groups" + (selectedGroup ? " with-reader" : "")}>
                  {areaPage.map(({ entry, count, statuses }) => (
                    <li key={entryKey(entry)}>
                      <button
                        aria-pressed={selectedArea === entryKey(entry)}
                        onClick={() =>
                          setSelectedArea(selectedArea === entryKey(entry) ? "" : entryKey(entry))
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
                          {Array.from(statuses, ([kind, n]) => (
                            <span className="index-status" key={kind}>
                              <i className={kind} />
                              {statusNames[kind]} {n}
                            </span>
                          ))}
                        </span>
                        <b>{count} 个文件 →</b>
                      </button>
                    </li>
                  ))}
                </ul>
                {selectedGroup && (
                  <section className="group-reader" aria-label="所选范围的差异">
                    <header>
                      <strong>
                        {selectedGroup.entry.repository.label} / {selectedGroup.entry.directory}
                      </strong>
                      <span>
                        {selectedEntries.length} / {selectedGroup.count} 个文件
                      </span>
                      <button
                        onClick={() => {
                          setRepository(selectedGroup.entry.repository.repositoryId);
                          setDirectory(selectedGroup.entry.directory);
                          setMode("read");
                          setPage(0);
                        }}
                      >
                        展开连续阅读
                      </button>
                      <button onClick={() => setSelectedArea("")}>收起摘录</button>
                    </header>
                    <ReadingPage
                      key={selectedArea}
                      entries={selectedEntries}
                      visible={visible}
                      onFile={onFile}
                      api={api}
                      cache={cache}
                    />
                  </section>
                )}
              </>
            ) : reading ? (
              <ReadingPage
                key={JSON.stringify(shown.map(entryKey))}
                visible={visible}
                onFile={onFile}
                entries={shown}
                cache={cache}
                api={api}
              />
            ) : (
              <ul className="overview-index">
                {shown.map((entry) => (
                  <li key={entryKey(entry)}>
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
            {mode !== "ai" && resultCount > size && (
              <nav aria-label="变更分页" className="overview-pagination">
                <button disabled={page === 0} onClick={() => setPage((n) => n - 1)}>
                  上一页
                </button>
                <span>
                  {page * size + 1}–{Math.min((page + 1) * size, resultCount)} / {resultCount}
                </span>
                <button
                  disabled={(page + 1) * size >= resultCount}
                  onClick={() => setPage((n) => n + 1)}
                >
                  下一页
                </button>
              </nav>
            )}
          </section>
        </div>
      </div>
    </section>
  );
}
