import {
  SCHEMA_VERSION,
  RULE_VERSION,
  METADATA_RULE_VERSION,
  type ComparisonManifest,
  type FileAnalysis,
  type FileSummary,
  type WorkspaceSession,
} from "@diffkin/protocol";
import { entryKey, type Entry } from "./overview";

export type ReviewControls = {
  checked: (entry: Entry) => boolean;
  toggle: (entry: Entry, result?: FileAnalysis) => void;
  busy: boolean;
  rememberBasis: (key: string, result: FileAnalysis) => void;
};

export function reviewKey(manifest: ComparisonManifest, file: FileSummary, basis: string) {
  return `${manifest.id}:${file.id}:${file.beforeId}:${file.afterId}:${basis}`;
}
export function analysisBasis(data: FileAnalysis) {
  return data.analysis
    ? `${data.analysis.schemaVersion}:${data.analysis.ruleVersion}`
    : METADATA_RULE_VERSION;
}
export function readReviews(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem("diffkin.reviews.v1") ?? "[]");
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string").slice(-4096)
      : [];
  } catch {
    return [];
  }
}

// Resolve saved reviews against the complete catalog without loading file bodies.
// Once a file is open, its actual analysis takes precedence over protocol defaults.
export function reviewedEntries(
  entries: Entry[],
  workspaceReviews: WorkspaceSession["reviews"] | undefined,
  snapshotId: WorkspaceSession["activeSnapshotId"] | undefined,
  reviews: string[],
  bases: Record<string, string>,
) {
  const result = new Set<string>();
  const stored = new Set(reviews);
  const workspace = new Map<string, Set<string>>();
  for (const { state, basis } of workspaceReviews ?? []) {
    if (
      state !== "reviewed" ||
      basis.workspaceSnapshotId !== snapshotId ||
      basis.schemaVersion !== SCHEMA_VERSION
    )
      continue;
    const key = JSON.stringify([
      basis.repositoryId,
      basis.repositorySnapshotId,
      basis.fileId,
      basis.beforeId,
      basis.afterId,
    ]);
    const rules = workspace.get(key) ?? new Set<string>();
    rules.add(
      basis.ruleVersion === METADATA_RULE_VERSION
        ? METADATA_RULE_VERSION
        : `${basis.schemaVersion}:${basis.ruleVersion}`,
    );
    workspace.set(key, rules);
  }
  if (workspaceReviews ? !workspace.size : !stored.size) return result;
  for (const entry of entries) {
    const { snapshot, file, repository } = entry;
    const id = entryKey(entry);
    const actual = bases[id];
    const rules =
      workspaceReviews &&
      workspace.get(
        JSON.stringify([
          repository.repositoryId,
          snapshot.id,
          file.id,
          file.beforeId,
          file.afterId,
        ]),
      );
    const matches = (basis: string) =>
      workspaceReviews ? rules?.has(basis) : stored.has(reviewKey(snapshot, file, basis));
    if (
      actual
        ? matches(actual)
        : matches(`${SCHEMA_VERSION}:${RULE_VERSION}`) || matches(METADATA_RULE_VERSION)
    )
      result.add(id);
  }
  return result;
}
