import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { ReviewControls } from "../lib/reviews";
import type { FileAnalysis } from "@diffkin/protocol";
import { message, type DiffkinClient } from "../lib/client";
import type { FileAnalysisCache } from "../lib/file-analysis-cache";
import { changedBlocks, entryKey, readAnalysis, statusNames, type Entry } from "../lib/overview";

export type ReadingSelection = {
  entry: Entry;
  analysis: NonNullable<FileAnalysis["analysis"]>;
  rawStart: number;
};

export function ReadingPage({
  entries,
  review,
  multi,
  api,
  cache,
  onFile,
  onExplain,
  onReady,
  visible,
}: {
  visible: boolean;
  entries: Entry[];
  review: ReviewControls;
  multi: boolean;
  api: DiffkinClient;
  cache: FileAnalysisCache;
  onFile: (entry: Entry) => void;
  onReady: () => void;
  onExplain: (selection: ReadingSelection, trigger: HTMLButtonElement) => void;
}) {
  const { rememberBasis } = review;
  const [results, setResults] = useState<Record<string, FileAnalysis | string>>({});
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    async function read() {
      for (const entry of entries) {
        let result: FileAnalysis | string;
        try {
          result = await readAnalysis(entry, api, cache, controller.signal);
        } catch (cause) {
          result = message(cause);
        }
        if (controller.signal.aborted) return;
        if (typeof result === "object") rememberBasis(entryKey(entry), result);
        setResults((current) => ({ ...current, [entryKey(entry)]: result }));
      }
    }
    void read();
    return () => controller.abort();
  }, [entries, api, cache, visible, rememberBasis]);
  useLayoutEffect(() => {
    if (visible && entries.every((entry) => Object.hasOwn(results, entryKey(entry)))) onReady();
  }, [entries, results, visible, onReady]);
  return entries.map((entry) => {
    const result = results[entryKey(entry)];
    const analysis = typeof result === "object" ? result.analysis : null;
    return (
      <article
        data-review-row
        tabIndex={-1}
        className="reading-excerpt"
        data-status={entry.file.status}
        key={entryKey(entry)}
      >
        <header>
          <input
            type="checkbox"
            aria-label={`审查 ${multi ? entry.repository.label + " / " : ""}${entry.file.path}`}
            checked={review.checked(entry)}
            disabled={review.busy || typeof result !== "object"}
            onChange={() => {
              if (typeof result === "object") review.toggle(entry, result);
            }}
          />
          <span>{statusNames[entry.file.status]}</span>
          <strong>
            {multi && entry.repository.label + " / "}
            {entry.file.path}
          </strong>
          {analysis && (
            <code>
              +{analysis.raw.added} −{analysis.raw.removed}
            </code>
          )}
          <button onClick={() => onFile(entry)}>文件对照</button>
        </header>
        {analysis ? (
          <ReadingBlocks
            analysis={analysis}
            onExplain={(rawStart, trigger) => onExplain({ entry, analysis, rawStart }, trigger)}
          />
        ) : (
          <p>
            {typeof result === "string"
              ? result
              : result
                ? result.notice || "请在文件对照中核对元数据。"
                : "正在读取改动…"}
          </p>
        )}
      </article>
    );
  });
}

export function ReadingBlocks({
  analysis,
  only,
  onExplain,
}: {
  analysis: ReadingSelection["analysis"];
  only?: { start: number; end: number; highlight?: number };
  onExplain?: (rawStart: number, trigger: HTMLButtonElement) => void;
}) {
  const [limit, setLimit] = useState(1);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const blocks = useMemo(
    () =>
      changedBlocks(analysis).filter(
        (block) => !only || (block.start === only.start && block.end === only.end),
      ),
    [analysis, only],
  );
  if (only && !blocks.length) return <p role="alert">未找到对应的冻结差异块，请重新比较。</p>;
  return (
    <>
      {!blocks.length && <p>无文本增删，请在文件对照中核对路径和文件属性。</p>}
      {blocks.slice(0, limit).map(({ start, end, label }) => {
        const from =
          !expanded.has(start) && only?.highlight !== undefined
            ? Math.max(start, Math.min(end - 48, only.highlight - 20))
            : start;
        return (
          <section className="reading-block" key={start} aria-label={label}>
            <div className="reading-block-heading">
              <span>{label}</span>
              {onExplain && (
                <button onClick={(event) => onExplain(start, event.currentTarget)}>
                  解释这段变化
                </button>
              )}
            </div>
            <pre>
              {analysis.raw.lines
                .slice(from, expanded.has(start) ? end : Math.min(from + 48, end))
                .map((line, i) => (
                  <code
                    className={line.kind === "insert" ? "addition" : "deletion"}
                    key={i}
                    data-evidence={only?.highlight === from + i || undefined}
                  >
                    <span className="old-line">{line.oldLine}</span>
                    <span className="new-line">{line.newLine}</span>
                    <span className="edit-sign">{line.kind === "insert" ? "+" : "−"}</span>
                    <span>{line.text.replace(/(?:\r\n?|\n)$/, "")}</span>
                  </code>
                ))}
            </pre>
            {end - start > 48 && (
              <button
                className="expand-lines"
                aria-expanded={expanded.has(start)}
                onClick={() =>
                  setExpanded((previous) => {
                    const next = new Set(previous);
                    if (!next.delete(start)) next.add(start);
                    return next;
                  })
                }
              >
                {expanded.has(start) ? "收起长块" : `展开剩余 ${end - start - 48} 行`}
              </button>
            )}
          </section>
        );
      })}
      {analysis.events.length > 0 && (
        <p>
          {analysis.events
            .slice(0, 2)
            .map((event) => event.title)
            .join(" · ")}
        </p>
      )}
      {blocks.length > limit && (
        <button onClick={() => setLimit(limit + 6)}>展开后续差异 · {blocks.length - limit}</button>
      )}
    </>
  );
}
