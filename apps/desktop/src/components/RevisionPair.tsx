import { useEffect, useId, useRef, useState } from "react";
import { client, message } from "../lib/client";
import { navigationClient } from "../lib/navigation-client";
import type { ComparisonSpec, BranchRange } from "@diffkin/protocol";
import { comparisonSources, revisionNames } from "../lib/comparison-direction";
import { RevisionPicker } from "./RevisionPicker";

export function RevisionPair({
  spec,
  disabled,
  repositoryLabel = "",
  onChange,
}: {
  spec: ComparisonSpec;
  disabled: boolean;
  repositoryLabel?: string;
  onChange: (next: ComparisonSpec) => void;
}) {
  const id = useId();
  const [base, head] = comparisonSources(spec);
  const [baseName, headName] = revisionNames([base, head]);
  function field(side: "base" | "head", label: string, placeholder: string) {
    return (
      <div className="revision-side">
        <label htmlFor={`${id}-${side}`}>{label}</label>
        <RevisionPicker
          id={`${id}-${side}`}
          repository={spec.repository}
          label={repositoryLabel ? `${repositoryLabel} ${label}` : label}
          value={spec[side] ?? ""}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(value) => onChange({ ...spec, [side]: value || null })}
        />
      </div>
    );
  }
  return (
    <div className="revision-pair">
      {field("base", "基准（修改前）", "HEAD~1")}
      <button
        className="swap-revisions"
        type="button"
        disabled={disabled || base === head}
        aria-label={repositoryLabel ? `${repositoryLabel} 交换比较方向` : "交换比较方向"}
        onClick={() => onChange({ ...spec, base: head, head: base })}
      >
        ⇄ 交换
      </button>
      {field("head", "目标（修改后）", "HEAD")}
      <p className="revision-preview" aria-live="polite">
        {base === head ? (
          <>
            两侧选中了同一版本 <strong>{baseName}</strong>。
          </>
        ) : (
          <>
            查看 <strong title={head}>{headName}</strong> 相对{" "}
            <strong title={base}>{baseName}</strong> 的改动
          </>
        )}
      </p>
      {!disabled && spec.repository.trim() && (
        <BranchPreview
          key={JSON.stringify([spec.repository, base, head])}
          spec={spec}
          apply={(range) => onChange({ ...spec, base: range.mergeBase, head: range.head })}
        />
      )}
    </div>
  );
}

function BranchPreview({
  spec,
  apply,
}: {
  spec: ComparisonSpec;
  apply: (range: BranchRange) => void;
}) {
  const job = useRef<string | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<BranchRange | string | null>(null);
  function cancel() {
    const id = job.current;
    job.current = null;
    if (id) void client.cancel(id).catch(() => {});
  }
  useEffect(() => cancel, []);
  async function resolve() {
    const id = crypto.randomUUID();
    job.current = id;
    setPending(true);
    setResult(null);
    try {
      const range = await navigationClient.branchRange(spec, id);
      if (job.current === id) setResult(range);
    } catch (error) {
      if (job.current === id) setResult(message(error));
    } finally {
      if (job.current === id) {
        job.current = null;
        setPending(false);
      }
    }
  }
  return (
    <div className="branch-preview">
      {pending ? (
        <button
          type="button"
          onClick={() => {
            cancel();
            setPending(false);
          }}
        >
          取消查找
        </button>
      ) : (
        <button type="button" onClick={() => void resolve()}>
          分支审查 · 查找共同基准
        </button>
      )}
      {typeof result === "string" ? (
        <span role="alert">{result}</span>
      ) : result ? (
        <>
          <span>
            原基准 <code title={result.base}>{result.base.slice(0, 10)}</code> · 共同基准{" "}
            <code title={result.mergeBase}>{result.mergeBase.slice(0, 10)}</code> → 目标{" "}
            <code title={result.head}>{result.head.slice(0, 10)}</code>
          </span>
          <button
            type="button"
            onClick={() => {
              apply(result);
              setResult(null);
            }}
          >
            使用共同基准并固定两端
          </button>
        </>
      ) : (
        <span>
          {pending
            ? "正在读取本地历史…"
            : "直接比较使用上方两端。分支审查只看共同基准以来的目标变化。"}
        </span>
      )}
    </div>
  );
}
