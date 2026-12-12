import { useEffect, useState } from "react";
import type { FileAnalysis, ReviewHunk, ReviewFlag, BriefPoint } from "@diffkin/protocol";
import { message, type DiffkinClient } from "../lib/client";
import { changedBlocks, readAnalysis, type Entry } from "../lib/overview";
import type { FileAnalysisCache } from "../lib/file-analysis-cache";
import { ReadingBlocks } from "./ReadingPage";
export function Evidence({
  entry,
  hunk,
  flag,
  point,
  api,
  cache,
}: {
  api: DiffkinClient;
  cache: FileAnalysisCache;
  entry: Entry;
  hunk?: ReviewHunk;
  flag?: ReviewFlag;
  point?: BriefPoint;
}) {
  const [result, setResult] = useState<FileAnalysis | string>();
  useEffect(() => {
    const controller = new AbortController();
    void readAnalysis(entry, api, cache, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult(data);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult(message(error));
      });
    return () => controller.abort();
  }, [entry, api, cache]);
  if (!result) return <p>正在读取冻结差异…</p>;
  if (typeof result === "string" || !result.analysis)
    return <p role="alert">{typeof result === "string" ? result : "请在文件对照中核对原始内容"}</p>;
  const block = hunk ?? changedBlocks(result.analysis).find((item) => item.start === point?.block);
  const highlight = point
    ? result.analysis.raw.lines.findIndex(
        (line, i) =>
          block &&
          i >= block.start &&
          i < block.end &&
          (point.side === "before" ? line.oldLine : line.newLine) === point.line,
      )
    : (flag?.rawIndex ?? undefined);
  if (!block || highlight === -1) return <p role="alert">引用与当前差异不匹配</p>;
  return (
    <section className="reading-excerpt" data-status={entry.file.status}>
      <ReadingBlocks
        analysis={result.analysis}
        only={{ start: block.start, end: block.end, highlight }}
      />
    </section>
  );
}
