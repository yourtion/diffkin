import { useEffect, useMemo, useState } from "react";
import {
  REVIEW_INDEX_VERSION,
  type RepositorySnapshot,
  type ReviewIndexEntry,
} from "@diffkin/protocol";
import { message, type DiffkinClient } from "./client";

// The owner is keyed by the workspace snapshot and ordered repository identities.
// One IPC at a time lets interactive analysis acquire the gate between pages.
type Scan = {
  files: Map<string, ReviewIndexEntry>;
  error?: string;
};
export function useLocalReview(
  api: DiffkinClient,
  repositories: RepositorySnapshot[],
  active: boolean,
) {
  const [paused, setPaused] = useState(false);
  const [scans, setScans] = useState(new Map<string, Scan>());
  const next = repositories.find((repo) => {
    const scan = scans.get(repo.repositoryId);
    return repo.manifest && !scan?.error && (scan?.files.size ?? 0) < repo.manifest.totalFiles;
  });
  const repoId = next?.repositoryId;
  const id = next?.manifest?.id;
  const total = next?.manifest?.totalFiles;
  const current = repoId ? scans.get(repoId)?.files : undefined;
  useEffect(() => {
    if (!active || paused || !repoId || !id) return;
    const jobId = crypto.randomUUID();
    const offset = current?.size ?? 0;
    let cancelled = false;
    let finished = false;
    function publish(scan: Scan) {
      finished = true;
      if (!cancelled && repoId) setScans((previous) => new Map(previous).set(repoId, scan));
    }
    void api
      .reviewPage(id, offset, jobId)
      .then((page) => {
        if (cancelled) return;
        if (
          page.snapshotId !== id ||
          page.offset !== offset ||
          page.totalFiles !== total ||
          page.version !== REVIEW_INDEX_VERSION ||
          !page.entries.length ||
          page.entries.length + offset > page.totalFiles
        )
          throw new Error("索引与当前快照不一致");
        const files = new Map(current);
        for (const entry of page.entries) {
          if (files.has(entry.fileId)) throw new Error("索引中出现重复文件");
          files.set(entry.fileId, entry);
        }
        publish({ files });
      })
      .catch((error) => publish({ files: current ?? new Map(), error: message(error) }));
    return () => {
      cancelled = true;
      if (!finished) void api.cancel(jobId).catch(() => {});
    };
  }, [api, active, paused, id, repoId, total, current]);
  const done = useMemo(
    () => Array.from(scans.values()).reduce((n, scan) => n + scan.files.size, 0),
    [scans],
  );
  function retry() {
    setScans(
      (previous) => new Map(Array.from(previous, ([key, scan]) => [key, { files: scan.files }])),
    );
    setPaused(false);
  }
  return { scans, done, paused, setPaused, retry, running: !!next };
}
