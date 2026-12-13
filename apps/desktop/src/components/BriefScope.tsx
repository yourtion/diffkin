import { entryKey, type Entry } from "../lib/overview";

import { invoke } from "@tauri-apps/api/core";

export async function projectRules(entries: Entry[]) {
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
export function scopeRows(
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
export function BriefScope({
  rows,
  choose,
  disabled,
}: {
  rows: ReturnType<typeof scopeRows>;
  choose: (key: string, value: boolean | "context") => void;
  disabled: boolean;
}) {
  const background = rows.filter((r) => r.context).length;
  const count = rows.filter((r) => r.included).length;
  return (
    <details className="brief-scope">
      <summary>
        AI 速览范围 · 审查 {count} · 上下文 {background} · 忽略 {rows.length - count - background}
      </summary>
      <p>
        仅影响本次速览。勾选即审查。上下文默认仅随同一快照首批发送，不能引用。Cargo.lock 和
        pnpm-lock.yaml 作上下文时仅提取包版本变化。敏感路径按文件名拦截，仍需检查预览。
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
