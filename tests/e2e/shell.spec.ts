import { expect, test } from "@playwright/test";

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
  const boxes = page.locator("header a, header input, footer a, .toggle");
  for (const box of await boxes.all()) {
    expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
});

for (const width of [375, 920, 1024]) {
  test(`every dictionary link fits on one line at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    let count = 0;
    await page.route("**/data/latest.json", async (route) => {
      const res = await route.fetch();
      const latest = await res.json();
      const [first] = latest.dictionaries;
      for (const name of [
        "Long Name One",
        "Long Name Two",
        "Long Name Three",
      ]) {
        latest.dictionaries.push({
          ...first,
          id: name.toLowerCase().replaceAll(" ", "-"),
          name,
        });
      }
      count = latest.dictionaries.length;
      await route.fulfill({ response: res, json: latest });
    });
    await page.goto("/");
    const links = page.locator("header nav a");
    await expect(links.first()).toBeVisible();
    await expect(links).toHaveCount(count);
    const boxes = await links.evaluateAll((ls) =>
      ls.map((l) => {
        const text = document.createRange();
        text.selectNodeContents(l);
        const tops = [...text.getClientRects()].map((r) => Math.round(r.top));
        const box = l.getBoundingClientRect();
        return {
          right: box.right,
          height: box.height,
          lines: new Set(tops).size,
        };
      }),
    );
    for (const box of boxes) {
      if (width < 900) expect(box.right).toBeLessThanOrEqual(width);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.lines).toBe(1);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  });
}

test("the function-word toggle changes Most used", async ({ page }) => {
  await page.goto(DICT);
  const items = page.locator("#ranks li a");
  await expect(items.first()).toBeVisible();
  const before = await items.allTextContents();
  expect(before).not.toContain("of");
  await page.getByLabel("Include function words").check();
  await expect(items.filter({ hasText: /^of$/ })).toHaveCount(1);
  await page.getByLabel("Include function words").uncheck();
  expect(await items.allTextContents()).toEqual(before);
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
}) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route("**/graph.bin", async (route) => {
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
  await page.locator(`header nav a[aria-current]`).click();
  await expect(page).toHaveURL(DICT);
});
