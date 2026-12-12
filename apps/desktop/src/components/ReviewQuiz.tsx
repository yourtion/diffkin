import { useState } from "react";
import type { ReviewHunk, ReviewQuizSource } from "@diffkin/protocol";
import type { Entry } from "../lib/overview";
import { ReviewQuizForm } from "./ExplanationPanel";
import type { QuizScore } from "./QuizSheet";

export function ReviewQuiz({
  blocks,
  groups,
  onScore,
}: {
  blocks: { entry: Entry; hunk?: ReviewHunk }[];
  groups: Record<string, string>;
  onScore: (group: string, score: QuizScore | null) => void;
}) {
  const [group, setGroup] = useState("");
  const [sources, setSources] = useState<ReviewQuizSource[] | null>(null);
  const selected = new Map<Entry, ReviewQuizSource>();
  let count = 0;
  for (const { entry, hunk } of blocks) {
    if (!hunk || hunk.group === "format" || (group && hunk.group !== group)) continue;
    const item = selected.get(entry) ?? {
      snapshotId: entry.snapshot.id,
      fileId: entry.file.id,
      starts: [] as number[],
    };
    item.starts.push(hunk.start);
    selected.set(entry, item);
    count++;
  }
  return (
    <>
      <label>
        自测范围{" "}
        <select
          value={group}
          onChange={(event) => {
            setGroup(event.target.value);
            setSources(null);
          }}
        >
          <option value="">全部可出题分组</option>
          {Object.entries(groups)
            .filter(([id]) => id !== "format")
            .map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
        </select>
      </label>
      <p>
        已索引范围内可选 {selected.size} 个文件、{count}{" "}
        个差异块。纯格式和无文本差异的内容不参与自测。
      </p>
      {sources ? (
        <>
          <p>
            本次已选 {sources.length} 个文件、{sources.reduce((n, s) => n + s.starts.length, 0)}{" "}
            个差异块。生成前请核对源码片段和服务设置。离开面板后仅保留本次评分摘要。
          </p>
          <button onClick={() => setSources(null)}>重新选择范围</button>
          <ReviewQuizForm
            sources={sources}
            onScore={(score) => onScore(groups[group] ?? "全部可出题分组", score)}
          />
        </>
      ) : count ? (
        <button onClick={() => setSources(Array.from(selected.values()))}>准备自测预览</button>
      ) : (
        <p>当前没有可出题的差异，未评分。</p>
      )}
    </>
  );
}
