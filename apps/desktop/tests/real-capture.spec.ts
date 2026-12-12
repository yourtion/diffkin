import { openOverviewFile } from "./overview-helpers";
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { ComparisonManifest, FileAnalysis, ReviewPage } from "@diffkin/protocol";

// Optional local acceptance: real frozen CLI output, mocked transport only.
// Source bodies stay in temporary files and are never committed as test fixtures.
const inputs = (process.env.DIFFKIN_ACCEPTANCE_JSON ?? "").split(",").filter(Boolean);
for (const input of inputs) {
  const capture = JSON.parse(readFileSync(input, "utf8")) as {
    manifest: ComparisonManifest;
    files: FileAnalysis[];
    review?: Omit<ReviewPage, "offset">;
  };
  test(`review every file in real capture ${input.split("/").at(-1)}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript((capture) => {
      Object.defineProperty(window, "isTauri", { value: true });
      Object.defineProperty(window, "__TAURI_INTERNALS__", {
        value: {
          invoke: async (command: string, args: Record<string, unknown>) => {
            if (command === "preferences_save" || command === "preferences_load") return null;
            if (command === "cancel_job") return;
            if (command === "list_repository_refs")
              return {
                repository: capture.manifest.repository,
                refs: [],
                currentBranch: null,
                offset: 0,
                nextOffset: null,
                truncated: false,
                warnings: [],
              };
            if (command === "open_comparison") return capture.manifest;
            if (command === "preview_file")
              return capture.files.find((item) => item.file.summary.id === args.fileId)?.file;
            if (command === "request_file")
              return capture.files.find((item) => item.file.summary.id === args.fileId);
            if (command === "review_page" && capture.review) {
              const offset = Number(args.offset);
              return {
                ...capture.review,
                offset,
                entries: capture.review.entries.slice(offset, offset + 16),
              };
            }
            if (command === "list_changes") return { ...capture.manifest, files: [] };
            throw new Error(`Unexpected command ${command}`);
          },
        },
      });
    }, capture);
    await page.goto("/");
    await page.getByRole("button", { name: "开始审查", exact: true }).click();
    await page.getByLabel("Git 仓库路径").fill(capture.manifest.repository);
    await page.getByLabel("比较模式").selectOption(capture.manifest.mode);
    if (capture.manifest.mode === "commits") {
      await page
        .getByRole("textbox", { name: "基准（修改前）", exact: true })
        .fill(capture.manifest.baseLabel);
      await page
        .getByRole("textbox", { name: "目标（修改后）", exact: true })
        .fill(capture.manifest.headLabel);
    }
    await page.getByRole("button", { name: "开始比较", exact: true }).click();
    await expect(page.locator(".overview-total strong")).toHaveText(
      capture.manifest.totalFiles.toLocaleString(),
    );
    await page.screenshot({ path: `test-results/overview-${input.split("/").at(-1)}.png` });
    if (capture.review) {
      await page.getByRole("button", { name: "本地复核", exact: true }).click();
      const total = capture.manifest.totalFiles;
      await expect(page.locator(".scan-progress")).toContainText(`全局索引 ${total}/${total}`);
      const flags = capture.review.entries.reduce((n, item) => n + item.flags.length, 0);
      await expect(page.locator(".review-tabs button").first()).toContainText(
        "复核清单 · " + flags,
      );
      await page.screenshot({ path: "test-results/real-review-index.png" });
      await page.getByRole("button", { name: "差异分组", exact: true }).click();
      if (capture.review.entries.some((entry) => entry.hunks.length)) {
        await page.getByRole("button", { name: "查看差异", exact: true }).first().click();
        await expect(page.locator(".local-review .reading-block")).toBeVisible();
      }
      await page.getByRole("button", { name: "影响范围", exact: true }).click();
    }
    const firstArea = page.locator(".impact-groups button").first();
    await firstArea.click();
    const reader = page.getByRole("region", { name: "范围内的改动" });
    await expect(reader.locator(".reading-excerpt").first()).not.toContainText("正在读取改动");
    await page.screenshot({ path: `test-results/split-${input.split("/").at(-1)}.png` });
    await openOverviewFile(page);
    await page.getByRole("button", { name: "变更详情", exact: true }).click();
    for (const file of capture.manifest.files) {
      await page.getByLabel("筛选文件").fill(file.path);
      const button = page
        .locator(".file-item")
        .filter({ has: page.locator(".file-name", { hasText: file.path }) })
        .first();
      await button.click();
      await expect(page.locator(".file-heading h2")).toHaveText(file.path);
      await expect(page.getByRole("button", { name: "标记已审查", exact: true })).toBeEnabled();
      await page.getByRole("button", { name: "标记已审查", exact: true }).click();
      await expect(page.getByRole("alert")).toHaveCount(0);
    }
    await expect(page.locator("footer")).toContainText(
      `已审查 ${capture.manifest.totalFiles}/${capture.manifest.totalFiles}`,
    );
    await page.screenshot({
      path: `test-results/real-${input.split("/").at(-1)}.png`,
      fullPage: true,
    });
  });
}
