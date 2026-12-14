import { expect, test } from "@playwright/test";
import { blobPath } from "./fixtures/blobs";

const DICT = "/webster-1913";

test("health answers", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(await res.json()).toEqual({ ok: true });
});

test("the icons are served as images, not the app page", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const hrefs = await page
    .locator('link[rel="icon"], link[rel="apple-touch-icon"]')
    .evaluateAll((ls) => ls.map((l) => (l as HTMLLinkElement).href));
  expect(hrefs).toHaveLength(3);
  for (const href of [...hrefs, "/favicon.ico"]) {
    const res = await request.get(href);
    expect(res.status(), href).toBe(200);
    expect(res.headers()["content-type"], href).toMatch(/^image\//);
    const body = await res.body();
    const magic = href.endsWith(".ico")
      ? "00000100"
      : href.endsWith(".png")
        ? "89504e47"
        : "3c737667";
    expect(body.subarray(0, 4).toString("hex"), href).toBe(magic);
  }
});

test("the index lists the dictionary with its numbers and a thumbnail", async ({
  page,
}, info) => {
  await page.goto("/");
  const row = page.locator(".dicts li").first();
  await expect(row.getByRole("link")).toContainText("Webster");
  await expect(row).toContainText("12 words");
  await expect(row).toContainText("22 links");
  await expect(row).toContainText("6 in the kernel");
  const img = row.locator("img");
  await expect
    .poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath("index.png"), fullPage: true });
});

test("a dictionary opens on the summary with the mount points", async ({
  page,
}, info) => {
  await page.goto(DICT);
  await expect(page).toHaveTitle("Webster's 1913 · words");
  await expect(page.locator("#map")).toBeVisible();
  await expect(page.locator("#word")).toBeEmpty();
  await expect(page.locator("#search")).toBeVisible();
  const summary = page.locator("#summary");
  await expect(summary.locator("section h2")).toHaveText([
    "Size",
    "The kernel",
    "Grounding set",
    "Cycles",
    "Synonym rings",
    "Most used",
    "Islands",
  ]);
  await expect(summary.locator("section").first()).toContainText(
    "12 words, 22 links",
  );
  await expect(page.locator("#legend")).toContainText("Core 3");
  await expect(page.locator("footer")).toContainText("Public domain");
  await expect(page.locator("#progress")).toBeEmpty();
  await page.screenshot({ path: info.outputPath("dict.png"), fullPage: true });
});

test("touch targets are at least 44px", async ({ page }) => {
  await page.goto(DICT);
  await expect(page.locator("#summary")).not.toBeEmpty();
  const boxes = page.locator(
    "header .mark, header button, header input, footer a, .toggle",
  );
  for (const box of await boxes.all()) {
    expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
});

test("the function-word toggle changes Most used", async ({ page }) => {
  await page.goto(DICT);
  const items = page.locator("#ranks li a");
  await expect(items.first()).toBeVisible();
  const before = await items.allTextContents();
  expect(before).not.toContain("of");
  const box = page.locator("#summary").getByLabel("Include function words");
  await box.check();
  await expect(items.filter({ hasText: /^of$/ })).toHaveCount(1);
  await box.uncheck();
  expect(await items.allTextContents()).toEqual(before);
});

test("the shortest path and the summary share one function-word setting", async ({
  page,
}) => {
  await page.goto(DICT);
  const summaryBox = page
    .locator("#summary")
    .getByLabel("Include function words");
  const pathBox = page
    .locator("#path-section")
    .getByLabel("Include function words");
  await expect(pathBox).toBeVisible();
  await expect(pathBox).not.toBeChecked();
  await pathBox.check();
  await expect(summaryBox).toBeChecked();
  await expect(
    page.locator("#ranks li a").filter({ hasText: /^of$/ }),
  ).toHaveCount(1);
  await summaryBox.uncheck();
  await expect(pathBox).not.toBeChecked();

  const section = page.locator("#path-section");
  await section.getByLabel("From").fill("light");
  await section.getByLabel("From").press("Enter");
  await section.getByLabel("To").fill("gloom");
  await section.getByLabel("To").press("Enter");
  const result = section.locator(".ws-result");
  await expect(result).toHaveText("light → dark → gloom");
  const shown = await result.locator("a").first().elementHandle();
  await summaryBox.check();
  await expect(pathBox).toBeChecked();
  await expect.poll(() => shown!.evaluate((a) => a.isConnected)).toBe(false);
  await expect(result).toHaveText("light → dark → gloom");
});

test("an unknown dictionary shows not found", async ({ page }) => {
  await page.goto("/no-such-dictionary");
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
  await expect(page).toHaveTitle("Not found · words");
});

test("links navigate in page and back and forward work", async ({ page }) => {
  await page.goto("/");
  await page.locator(".dicts h2 a").first().click();
  await expect(page).toHaveURL(DICT);
  await expect(page.locator("#summary")).toContainText("12 words");
  await page.getByRole("link", { name: "words", exact: true }).click();
  await expect(page).toHaveURL("/");
  await expect(page.locator(".dicts")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(DICT);
  await expect(page.locator("#summary")).toContainText("12 words");
  await page.goForward();
  await expect(page).toHaveURL("/");
  await page.goto(`${DICT}/light`);
  await expect(page).toHaveTitle("light · Webster's 1913 · words");
  await expect(page.locator("#summary")).toContainText("12 words");
});

test("a failed data load shows a retry line", async ({ page }) => {
  await page.route("**/data/latest.json", (r) => r.fulfill({ status: 503 }));
  await page.goto(DICT);
  await expect(page.getByRole("alert")).toContainText("Could not load");
  await page.unroute("**/data/latest.json");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator("#summary")).toContainText("12 words");
});

test("a second route to the same dictionary mid-load still finishes", async ({
  page,
  request,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const graph = await blobPath(request, "webster-1913", "graph.bin");
  await page.route(`**${graph}`, async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto(DICT);
  await expect(page.locator("#summary")).toContainText("12 words");
  await expect(page.locator("#progress")).toContainText("Loading");
  await page.evaluate(() => {
    const a = document.createElement("a");
    a.href = "/webster-1913/light";
    a.id = "to-word";
    a.textContent = "light";
    document.body.append(a);
  });
  await page.locator("#to-word").click();
  await expect(page).toHaveTitle("light · Webster's 1913 · words");
  await expect(page.locator("#progress")).toContainText("Loading");
  release();
  await expect(page.locator("#progress")).toBeEmpty();
  await expect(page.locator("#summary")).toContainText("12 words");
});

test("focus moves to the heading after each route", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".dicts")).toBeVisible();
  await expect(page.locator("h1")).toBeFocused();
  await page.locator(".dicts h2 a").first().click();
  await expect(page.locator("#summary")).toContainText("12 words");
  await expect(page.locator("h1")).toBeFocused();
});
