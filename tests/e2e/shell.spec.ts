import { expect, test } from "@playwright/test";

test("the shell loads", async ({ page }, info) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "words" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("shell.png"), fullPage: true });
});

test("deep paths serve the shell", async ({ page }) => {
  await page.goto("/webster-1913/word");
  await expect(page.getByRole("heading", { name: "words" })).toBeVisible();
});

test("health answers", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(await res.json()).toEqual({ ok: true });
});
