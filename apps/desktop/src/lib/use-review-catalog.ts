import { useEffect, useMemo, useState } from "react";
import type { ComparisonManifest, RepositorySnapshot } from "@diffkin/protocol";
import { message, type DiffkinClient } from "./client";

// Full manifests and manually loaded pages live only as long as their snapshots.
// A failed full-catalog request must not hide files reached via "load more".
export function useReviewCatalog(
  repositories: RepositorySnapshot[],
  api: DiffkinClient,
  current: ComparisonManifest | null,
) {
  const [catalogs, setCatalogs] = useState<Record<string, ComparisonManifest>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const manifests = useMemo(
    () => repositories.flatMap((repo) => (repo.manifest ? [repo.manifest] : [])),
    [repositories],
  );
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const ids = new Set(manifests.map((item) => item.id));
      function retain<T>(records: Record<string, T>) {
        if (Object.keys(records).every((id) => ids.has(id))) return records;
        return Object.fromEntries(Object.entries(records).filter(([id]) => ids.has(id)));
      }
      setErrors(retain);
      setCatalogs((previous) => {
        const next = retain(previous);
        const base = manifests.find((item) => item.id === current?.id);
        if (current && base && current.files.length > (next[current.id] ?? base).files.length)
          return { ...next, [current.id]: current };
        return next;
      });
    });
    return () => {
      active = false;
    };
  }, [current, manifests]);
  const pending = manifests.find(
    (item) => !errors[item.id] && (catalogs[item.id] ?? item).files.length < item.totalFiles,
  );
  const id = pending?.id;
  const totalFiles = pending?.totalFiles;
  useEffect(() => {
    if (!id) return;
    let active = true;
    async function load(snapshotId: string) {
      try {
        const catalog = await api.catalog(snapshotId);
        if (!active) return;
        if (catalog.id !== snapshotId || catalog.files.length !== totalFiles)
          throw new Error("清单不完整");
        setCatalogs((previous) => ({ ...previous, [snapshotId]: catalog }));
      } catch (cause) {
        if (active) setErrors((previous) => ({ ...previous, [snapshotId]: message(cause) }));
      }
    }
    void load(id);
    return () => {
      active = false;
    };
  }, [id, totalFiles, api]);
  const entries = useMemo(
    () =>
      repositories.flatMap((repo) => {
        const snapshot = repo.manifest && (catalogs[repo.manifest.id] ?? repo.manifest);
        return snapshot
          ? snapshot.files.map((file) => ({
              repository: repo,
              snapshot,
              file,
              directory: file.path.includes("/")
                ? file.path.slice(0, file.path.lastIndexOf("/"))
                : ".",
            }))
          : [];
      }),
    [repositories, catalogs],
  );
  const total = repositories.reduce((sum, repo) => sum + (repo.manifest?.totalFiles ?? 0), 0);
  return {
    entries,
    total,
    errors,
    catalogs,
    retry: () => {
      setErrors({});
    },
  };
}
