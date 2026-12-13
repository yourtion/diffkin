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
export function scopeRows(
  entries: Entry[],
  choices: Record<string, boolean>,
  rules: Record<string, string>,
) {
  return entries.map((entry) => {
    const key = entryKey(entry),
      reason = classify(entry);
    const blocked = reason === "敏感路径";
    const rule = rules[key];
    return {
      entry,
      key,
      reason: blocked ? reason : rule || reason,
      blocked,
      included: !blocked && (choices[key] ?? (rule ? rule.startsWith("include") : !reason)),
    };
  });
}
export function BriefScope({
  rows,
  choose,
  disabled,
}: {
  rows: ReturnType<typeof scopeRows>;
  choose: (key: string, value: boolean) => void;
  disabled: boolean;
}) {
  const count = rows.filter((r) => r.included).length;
  return (
    <details className="brief-scope">
      <summary>
        AI 速览范围 · 审查 {count} · 忽略 {rows.length - count}
      </summary>
      <p>仅影响本次速览。取消勾选后不发送该文件。敏感路径按文件名拦截，仍需检查预览。</p>
      <div>
        {rows.map(({ key, entry, included, reason, blocked }) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={included}
              disabled={disabled || blocked}
              onChange={(e) => choose(key, e.target.checked)}
            />
            {entry.repository.label} / {entry.file.path} {reason && " · " + reason}
          </label>
        ))}
      </div>
    </details>
  );
}
