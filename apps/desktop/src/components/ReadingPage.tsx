import { useEffect, useState } from "react";
import { message, type DiffkinClient } from "../lib/client";
import type { FileAnalysisCache } from "../lib/file-analysis-cache";
import { statusNames, entryKey, readExcerpt, type Excerpt, type Entry } from "../lib/overview";

export function ReadingPage({
  entries,
  api,
  cache,
  onFile,
  visible,
}: {
  visible: boolean;
  entries: Entry[];
  api: DiffkinClient;
  cache: FileAnalysisCache;
  onFile: (entry: Entry) => void;
}) {
  const [results, setResults] = useState<Record<string, Excerpt>>({});
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    async function read() {
      for (const entry of entries) {
        let summary: Excerpt;
        try {
          summary = await readExcerpt(entry, api, cache, controller.signal);
        } catch (cause) {
          summary = { lines: [], events: [], stats: "", note: message(cause) };
        }
        if (controller.signal.aborted) return;
        const key = entryKey(entry);
        setResults((current) => ({ ...current, [key]: summary }));
      }
    }
    void read();
    return () => controller.abort();
  }, [entries, api, cache, visible]);
  return entries.map((entry) => {
    const item = results[entryKey(entry)];
    return (
      <article className="reading-excerpt" key={entryKey(entry)}>
        <header>
          <span>{statusNames[entry.file.status]}</span>
          <strong>
            {entry.repository.label} / {entry.file.path}
          </strong>
          <code>{item?.stats}</code>
          <button onClick={() => onFile(entry)}>文件对照</button>
        </header>
        {item ? (
          <>
            {item.events.length > 0 && <p>{item.events.join(" · ")}</p>}
            {item.lines.length > 0 && (
              <pre>
                {item.lines.map((line, i) => (
                  <code className={line.startsWith("+") ? "addition" : "deletion"} key={i}>
                    {line}
                  </code>
                ))}
              </pre>
            )}
            {item.note && <p>{item.note}</p>}
          </>
        ) : (
          <p>正在读取改动…</p>
        )}
      </article>
    );
  });
}
