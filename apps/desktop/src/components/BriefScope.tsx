import { useRef, createContext, useContext, useMemo, useState, useEffect } from "react";
import { message } from "../lib/client";
import { entryKey, type Entry } from "../lib/overview";

import { invoke } from "@tauri-apps/api/core";

async function projectRules(entries: Entry[]) {
  const rules: Record<string, string> = {};
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const id = entry.snapshot.id;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(entry);
  }
  for (const [snapshotId, files] of groups) {
    const matches = await invoke<string[]>("brief_rules", {
      snapshotId,
      paths: files.map((e) => e.file.path),
    });
    files.forEach((entry, i) => {
      rules[entryKey(entry)] = matches[i];
    });
  }
  return rules;
}

function classify({ file }: Entry) {
  const paths = [file.path, file.oldPath ?? ""];
  if (
    paths.some((p) =>
      /(^|\/)(\.env(?:\..*)?|id_(?:rsa|ed25519|ecdsa|dsa)|[^/]+\.(?:pem|key|p12|pfx))$/i.test(p),
    )
  )
    return "敏感路径";
  if (
    /(^|\/)(dist|vendor|generated|__generated__|docs\/acceptance)\/|(^|[/.])generated\.|\.pb\.go$|(^|\/)CHANGELOG\.md$/i.test(
      file.path,
    )
  )
    return "生成物或历史记录";
  return "";
}
const backgroundPath =
  /(^|\/)(README\.md|DESIGN\.md|AGENTS\.md|docs\/architecture\.md|Cargo\.lock|pnpm-lock\.yaml)$/i;
function scopeRows(
  entries: Entry[],
  choices: Record<string, boolean | "context">,
  rules: Record<string, string>,
) {
  const mixed = new Set(
    entries
      .filter((e) => !classify(e) && !backgroundPath.test(e.file.path))
      .map((e) => e.snapshot.id),
  );
  return entries.map((entry) => {
    const key = entryKey(entry),
      reason = classify(entry);
    const blocked = reason === "敏感路径";
    const rule = rules[key];
    const background =
      mixed.has(entry.snapshot.id) && !reason && backgroundPath.test(entry.file.path);
    const mode = blocked
      ? false
      : (choices[key] ??
        (rule
          ? rule.startsWith("context ")
            ? "context"
            : rule.startsWith("include")
          : background
            ? "context"
            : !reason));
    return {
      entry,
      key,
      reason: blocked ? reason : rule || reason,
      blocked,
      included: mode === true,
      context: mode === "context",
    };
  });
}
type Choices = Record<string, boolean | "context">;
type Policy = {
  scope: string;
  choices: Choices;
  rules: Record<string, string> | null;
  revision: number;
};
export function useFilePolicy(entries: Entry[], scope: string, complete: boolean) {
  const [saved, set] = useState<Policy>({ scope, rules: null, choices: {}, revision: 0 });
  const current = useMemo(
    () =>
      saved.scope === scope
        ? saved
        : { scope, rules: null, choices: {}, revision: saved.revision + 1 },
    [saved, scope],
  );
  const rows = useMemo(
    () => scopeRows(entries, current.choices, current.rules ?? {}),
    [entries, current],
  );
  const index = useMemo(
    () => new Map(rows.map((r) => [JSON.stringify([r.entry.snapshot.id, r.entry.file.id]), r])),
    [rows],
  );
  function update(change: Partial<Pick<Policy, "choices" | "rules">>) {
    set((prev) =>
      prev === saved ? { ...current, ...change, revision: current.revision + 1 } : prev,
    );
  }
  return { current, update, entries, index, complete };
}
export const FilePolicy = createContext<ReturnType<typeof useFilePolicy> | null>(null);
export function usePolicy() {
  const value = useContext(FilePolicy);
  if (!value) throw new Error("缺少 AI 文件范围");
  return value;
}
export function useScopeRows(entries: Entry[]) {
  const { index } = usePolicy();
  return useMemo(
    () => entries.flatMap((e) => index.get(JSON.stringify([e.snapshot.id, e.file.id])) ?? []),
    [entries, index],
  );
}
export function BriefScope({
  rows,
  disabled = false,
}: {
  rows: ReturnType<typeof scopeRows>;
  disabled?: boolean;
}) {
  const { current, update, entries, complete } = usePolicy();
  const { choices, rules } = current;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(0);
  useEffect(
    () => () => {
      active.current++;
    },
    [],
  );
  async function load() {
    const id = ++active.current;
    setLoading(true);
    setError("");
    try {
      const rules = await projectRules(entries);
      if (active.current === id) update({ rules });
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  }
  function choose(key: string, value: boolean | "context") {
    update({ choices: { ...choices, [key]: value } });
  }
  disabled = disabled || loading;
  const background = rows.filter((r) => r.context).length;
  const count = rows.filter((r) => r.included).length;
  return (
    <details className="brief-scope">
      <summary>
        AI 文件范围 · 审查 {count} · 上下文 {background} · 忽略 {rows.length - count - background}
      </summary>
      <p>
        当前比较的各 AI
        面板共享选择。勾选即审查。上下文仅用于综述和速览，默认随速览首批发送。Cargo.lock 和
        pnpm-lock.yaml 作上下文时仅提取包版本变化。敏感路径按文件名拦截，仍需检查预览。
      </p>
      <p>
        <button disabled={disabled || !complete} onClick={() => void load()}>
          {loading ? "读取中…" : "读取项目规则"}
        </button>
        {!complete && "清单完整后可读取规则"}
        {rules && (
          <>
            {" "}
            已匹配 {Object.values(rules).filter(Boolean).length} 项{" "}
            <button disabled={disabled} onClick={() => update({ rules: null })}>
              停用项目规则
            </button>
          </>
        )}
        {Object.keys(choices).length > 0 && (
          <button disabled={disabled} onClick={() => update({ choices: {} })}>
            清除临时选择
          </button>
        )}
        {error && <span role="alert">{error}</span>}
      </p>
      <div>
        {rows.map(({ key, entry, included, context, reason, blocked }) => (
          <div key={key}>
            <label>
              <input
                type="checkbox"
                checked={included}
                disabled={disabled || blocked}
                onChange={(e) => choose(key, e.target.checked)}
              />
              {entry.repository.label} / {entry.file.path} {reason && " · " + reason}
            </label>
            {!blocked && (
              <button disabled={disabled} onClick={() => choose(key, context ? false : "context")}>
                {context ? "仅作上下文 · 点击忽略" : "设为上下文"}
              </button>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}
