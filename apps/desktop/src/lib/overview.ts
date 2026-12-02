import type { DiffkinClient } from "./client";
import type { FileAnalysisCache } from "./file-analysis-cache";
import type {
  ComparisonManifest,
  FileAnalysis,
  FileStatus,
  FileSummary,
  RepositorySnapshot,
} from "@diffkin/protocol";
export const statusNames: Record<FileStatus, string> = {
  modified: "修改",
  added: "新增",
  deleted: "删除",
  renamed: "重命名",
  "type-changed": "类型变化",
  conflict: "冲突",
};
export type Entry = {
  repository: RepositorySnapshot;
  snapshot: ComparisonManifest;
  file: FileSummary;
  directory: string;
};
export type Excerpt = { lines: string[]; events: string[]; note: string; stats: string };
export const entryKey = (entry: Entry) =>
  JSON.stringify([entry.repository.repositoryId, entry.snapshot.id, entry.file.id]);

export function shorten(text: string, limit: number) {
  if (text.length <= limit) return text;
  const end = limit - 1;
  const last = text.charCodeAt(end - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? end - 1 : end) + "…";
}

export async function readAnalysis(
  entry: Entry,
  api: DiffkinClient,
  cache: FileAnalysisCache,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const hit = cache.get(entry.snapshot.id, entry.file.id);
  if (hit) return hit;
  const job = crypto.randomUUID();
  const cancel = () => {
    void api.cancel(job).catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const result = await api.file(entry.snapshot.id, entry.file.id, job);
    signal.throwIfAborted();
    if (
      result.file.summary.id !== entry.file.id ||
      (result.analysis && result.analysis.schemaVersion !== 1)
    )
      throw new Error("文件分析结果与当前快照不符");
    cache.remember(entry.snapshot.id, result);
    return result;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export async function readExcerpt(
  entry: Entry,
  api: DiffkinClient,
  cache: FileAnalysisCache,
  signal: AbortSignal,
) {
  return excerpt(await readAnalysis(entry, api, cache, signal));
}

export function changedBlocks(analysis: NonNullable<FileAnalysis["analysis"]>) {
  const blocks: { start: number; end: number; label: string }[] = [];
  for (const [index, line] of analysis.raw.lines.entries()) {
    if (line.kind === "equal") continue;
    const previous = blocks.at(-1);
    if (previous?.end === index) {
      previous.end++;
    } else {
      blocks.push({
        start: index,
        end: index + 1,
        label: `差异块 ${blocks.length + 1} · ${line.oldLine !== null ? `改前 L${line.oldLine}` : `改后 L${line.newLine}`}`,
      });
    }
  }
  return blocks;
}

function excerpt(result: FileAnalysis): Excerpt {
  const analysis = result.analysis;
  if (!analysis)
    return {
      lines: [],
      events: [],
      stats: "",
      note: result.notice || "可在文件对照中核对原文和元数据。",
    };
  const lines: string[] = [];
  const remaining = {
    insert: 6 - Math.min(3, analysis.raw.removed),
    delete: 6 - Math.min(3, analysis.raw.added),
  };
  for (const line of analysis.raw.lines) {
    if (line.kind === "equal" || !remaining[line.kind]) continue;
    remaining[line.kind]--;
    const content = line.text.replace(/\r?\n$/, "");
    lines.push(
      `${line.kind === "delete" ? "−" : "+"} ${line.oldLine ?? line.newLine}  ${shorten(content, 240)}`,
    );
    if (lines.length === 6) break;
  }
  const notes = [result.notice, ...result.file.summary.notices];
  if (result.file.beforeTruncated || result.file.afterTruncated) notes.push("仅含有限预览");
  if (analysis.raw.added + analysis.raw.removed > lines.length)
    notes.push(`摘录 ${lines.length} 行改动`);
  return {
    lines,
    events: analysis.events.slice(0, 2).map((event) => event.title),
    note: notes.filter(Boolean).join(" · "),
    stats: `+${analysis.raw.added}  −${analysis.raw.removed}`,
  };
}
