import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { FileAnalysis } from "@diffkin/protocol";
import { message, type DiffkinClient } from "../lib/client";
import type { FileAnalysisCache } from "../lib/file-analysis-cache";
import {
  changedBlocks,
  entryKey,
  readAnalysis,
  shorten,
  statusNames,
  type Entry,
} from "../lib/overview";

export type ReadingSelection = {
  entry: Entry;
  analysis: NonNullable<FileAnalysis["analysis"]>;
  rawStart: number;
};

export function ReadingPage({
  entries,
  api,
  cache,
  onFile,
  onExplain,
  onReady,
  visible,
}: {
  visible: boolean;
  entries: Entry[];
  api: DiffkinClient;
  cache: FileAnalysisCache;
  onFile: (entry: Entry) => void;
  onReady: () => void;
  onExplain: (selection: ReadingSelection, trigger: HTMLButtonElement) => void;
}) {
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
        setResults((current) => ({ ...current, [entryKey(entry)]: result }));
      }
    }
    void read();
    return () => controller.abort();
  }, [entries, api, cache, visible]);
  useLayoutEffect(() => {
    if (visible && entries.every((entry) => Object.hasOwn(results, entryKey(entry)))) onReady();
  }, [entries, results, visible, onReady]);
  return entries.map((entry) => {
    const result = results[entryKey(entry)];
    const analysis = typeof result === "object" ? result.analysis : null;
    return (
      <article className="reading-excerpt" key={entryKey(entry)}>
        <header>
          <span>{statusNames[entry.file.status]}</span>
          <strong>
            {entry.repository.label} / {entry.file.path}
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

function ReadingBlocks({
  analysis,
  onExplain,
}: {
  analysis: ReadingSelection["analysis"];
  onExplain: (rawStart: number, trigger: HTMLButtonElement) => void;
}) {
  const [limit, setLimit] = useState(1);
  const blocks = useMemo(() => changedBlocks(analysis), [analysis]);
  return (
    <>
      {blocks.slice(0, limit).map(({ start, end, label }) => (
        <section className="reading-block" key={start} aria-label={label}>
          <div className="reading-block-heading">
            <span>{label}</span>
            <button onClick={(event) => onExplain(start, event.currentTarget)}>解释这段变化</button>
          </div>
          <pre>
            {analysis.raw.lines.slice(start, Math.min(start + 24, end)).map((line, i) => (
              <code className={line.kind === "insert" ? "addition" : "deletion"} key={i}>
                {line.kind === "insert" ? "+" : "−"} {line.oldLine ?? line.newLine}
                {"  "}
                {shorten(line.text.replace(/\r?\n$/, ""), 500)}
              </code>
            ))}
          </pre>
          {end - start > 24 && <p>显示前 24 行，共 {end - start} 行 · 可打开文件对照继续阅读</p>}
        </section>
      ))}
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
