import { useState } from "react";
import type { GenerationOptions } from "@diffkin/protocol";
import type { ModelProgress } from "../lib/explanation-client";

export function useGeneration() {
  const [options, setOptions] = useState<GenerationOptions>({ stream: false, effort: null });
  const [draft, setDraft] = useState("");
  const [received, setReceived] = useState(0);
  function start(current: () => boolean) {
    setDraft("");
    setReceived(0);
    return ({ delta, received }: ModelProgress) => {
      if (!current()) return;
      if (delta) setDraft((previous) => (previous + delta).slice(-1200));
      if (received !== undefined) setReceived(received);
    };
  }
  return { options, setOptions, draft, received, start };
}
export function GenerationFields({
  generation,
  disabled,
  quiz = false,
}: {
  generation: ReturnType<typeof useGeneration>;
  disabled: boolean;
  quiz?: boolean;
}) {
  const { options, setOptions } = generation;
  return (
    <div className="generation-fields">
      <label>
        推理深度
        <select
          disabled={disabled}
          value={options.effort ?? ""}
          onChange={(e) =>
            setOptions({
              ...options,
              effort: (e.target.value || null) as GenerationOptions["effort"],
            })
          }
        >
          <option value="">模型默认</option>
          <option value="low">低</option>
          <option value="medium">中</option>
          <option value="high">高</option>
        </select>
      </label>
      <label>
        <input
          type="checkbox"
          disabled={disabled}
          checked={options.stream}
          onChange={(e) => setOptions({ ...options, stream: e.target.checked })}
        />
        {quiz ? "流式接收（隐藏答案）" : "流式输出"}
      </label>
    </div>
  );
}
export function DraftOutput({ text }: { text: string }) {
  if (!text) return null;
  return (
    <details open className="brief-preview">
      <summary>生成中 · 未校验的 JSON 片段</summary>
      <pre data-stream>{text}</pre>
    </details>
  );
}
