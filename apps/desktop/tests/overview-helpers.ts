import type { Page } from "@playwright/test";

export async function openOverviewFile(page: Page, name?: string) {
  await page.getByRole("button", { name: "文件索引", exact: true }).click();
  const files = page.getByRole(
    "button",
    name ? { name: "对照 " + name, exact: true } : { name: /^对照 / },
  );
  await files.first().click();
}
