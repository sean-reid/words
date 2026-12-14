import { expect, type Page, test } from "@playwright/test";

const DICT = "/webster-1913";
const FAKES = ["Fake One", "Fake Two", "Fake Three"];
const WIDTHS = [320, 360, 375, 768, 1024, 1440];

interface Latest {
  version: string;
  dictionaries: { id: string; name: string }[];
}

async function withFakes(page: Page): Promise<Latest> {
  const published: Latest = { version: "", dictionaries: [] };
  await page.route("**/data/latest.json", async (route) => {
    const res = await route.fetch();
    const latest = (await res.json()) as Latest;
    const [first] = latest.dictionaries;
    for (const name of FAKES) {
      latest.dictionaries.push({
        ...first!,
        id: name.toLowerCase().replaceAll(" ", "-"),
        name,
      });
    }
    Object.assign(published, latest);
    await route.fulfill({ response: res, json: latest });
  });
  return published;
}

const button = (page: Page) => page.locator("#picker-button");
const panel = (page: Page) => page.locator("#picker-panel");
const entries = (page: Page) => panel(page).locator("li a[data-id]");

async function ready(page: Page, path = "/") {
  await page.goto(path);
  await expect(button(page)).toBeEnabled();
}

for (const width of WIDTHS) {
  for (const path of ["/", DICT]) {
    test(`the header is one line at ${width}px on ${path}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 800 });
      await withFakes(page);
      await ready(page, path);
      const header = (await page.locator("header").boundingBox())!;
      expect(header.height).toBe(66);
      const parts = await page
        .locator("header .mark, #picker-button, #search")
        .evaluateAll((els) =>
          els.map((e) => {
            const b = e.getBoundingClientRect();
            return { top: b.top, bottom: b.bottom, right: b.right };
          }),
        );
      for (const p of parts) {
        expect(p.top).toBeGreaterThanOrEqual(0);
        expect(p.bottom).toBeLessThanOrEqual(66);
        expect(p.right).toBeLessThanOrEqual(width);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await button(page).click();
      await expect(panel(page)).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      const box = (await panel(page).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(800);
      if (width <= 600) expect(box.width).toBe(width);
      await page.screenshot({
        path: info.outputPath(`picker-${width}.png`),
      });
    });
  }
}

test("the panel lists every published dictionary, grouped, with counts and thumbnails", async ({
  page,
}) => {
  const published = await withFakes(page);
  await ready(page);
  await button(page).click();
  const latest = published.dictionaries;
  expect(latest.length).toBeGreaterThanOrEqual(6);
  await expect(entries(page)).toHaveCount(latest.length);
  const ids = await entries(page).evaluateAll((as) =>
    as.map((a) => a.getAttribute("data-id")),
  );
  expect(ids.sort()).toEqual(latest.map((d) => d.id).sort());
  const hrefs = await entries(page).evaluateAll((as) =>
    as.map((a) => a.getAttribute("href")),
  );
  expect(hrefs.sort()).toEqual(latest.map((d) => `/${d.id}`).sort());
  const groups = panel(page).locator(".pgroup");
  await expect(groups.first()).toHaveText("English");
  await expect(groups.last()).toHaveText("Other");
  for (const name of FAKES) {
    await expect(panel(page).getByRole("link", { name })).toBeVisible();
  }
  const webster = panel(page).locator('a[data-id="webster-1913"]');
  await expect(webster).toContainText("12 words");
  await expect(webster.locator("img")).toHaveJSProperty("complete", true);
  expect(
    await webster
      .locator("img")
      .evaluate((i: HTMLImageElement) => i.naturalWidth),
  ).toBeGreaterThan(0);
  await expect(
    panel(page).getByRole("link", { name: "All dictionaries" }),
  ).toHaveAttribute("href", "/");
  for (const a of await entries(page).all()) {
    expect((await a.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
});

test("thumbnails load when the panel first opens, not before", async ({
  page,
}) => {
  const thumbs: string[] = [];
  page.on("request", (r) => {
    if (r.resourceType() === "image" && r.url().includes("/data/"))
      thumbs.push(r.url());
  });
  await page.goto(DICT);
  await expect(page.locator("#summary")).toContainText("12 words");
  await expect(button(page)).toBeEnabled();
  expect(thumbs).toHaveLength(0);
  await button(page).click();
  await expect.poll(() => thumbs.length).toBeGreaterThan(0);
});

test("the button discloses the panel and says which dictionary is open", async ({
  page,
}) => {
  await ready(page);
  await expect(button(page)).toHaveText("Dictionaries");
  await expect(button(page)).toHaveAttribute("aria-expanded", "false");
  await expect(button(page)).toHaveAttribute("aria-controls", "picker-panel");
  await expect(panel(page)).toBeHidden();
  await button(page).click();
  await expect(button(page)).toHaveAttribute("aria-expanded", "true");
  await expect(panel(page)).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Dictionaries" }),
  ).toBeVisible();
  await expect(
    panel(page).getByRole("link", { name: "All dictionaries" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    entries(page).locator("xpath=self::*[@aria-current]"),
  ).toHaveCount(0);
  await button(page).click();
  await expect(panel(page)).toBeHidden();

  await page.goto(DICT);
  await expect(button(page)).toHaveText("Webster's 1913");
  await button(page).click();
  const current = panel(page).locator("a[aria-current]");
  await expect(current).toHaveCount(1);
  await expect(current).toHaveAttribute("data-id", "webster-1913");
});

test("Escape closes the panel and returns focus to the button", async ({
  page,
}) => {
  await ready(page, DICT);
  await button(page).click();
  await page.keyboard.press("Tab");
  await expect(entries(page).first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await expect(button(page)).toBeFocused();
  await expect(button(page)).toHaveAttribute("aria-expanded", "false");
});

test("a click outside closes the panel", async ({ page }) => {
  await ready(page, DICT);
  await button(page).click();
  await expect(panel(page)).toBeVisible();
  await page.locator("#search").click({ force: true });
  await expect(panel(page)).toBeHidden();
  await button(page).click();
  await expect(panel(page)).toBeVisible();
  await page.locator("aside h1").click();
  await expect(panel(page)).toBeHidden();
});

test("Tab walks the entries and leaving the panel closes it", async ({
  page,
}) => {
  await ready(page, DICT);
  await expect(page.locator("#search")).toBeEnabled();
  await button(page).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  const count = await entries(page).count();
  for (let i = 0; i < count; i++) {
    await page.keyboard.press("Tab");
    await expect(entries(page).nth(i)).toBeFocused();
  }
  await page.keyboard.press("Tab");
  await expect(panel(page).locator(".pall")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#search")).toBeFocused();
  await expect(panel(page)).toBeHidden();
});

test("choosing an entry navigates and closes the panel", async ({ page }) => {
  await ready(page);
  await button(page).click();
  await panel(page).locator('a[data-id="shuowen"]').click();
  await expect(page).toHaveURL("/shuowen");
  await expect(panel(page)).toBeHidden();
  await expect(button(page)).toHaveText("Shuowen 說文解字");
  await expect(page).toHaveTitle("Shuowen 說文解字 · words");
  await button(page).click();
  await expect(panel(page).locator("a[aria-current]")).toHaveAttribute(
    "data-id",
    "shuowen",
  );
  await panel(page).getByRole("link", { name: "All dictionaries" }).click();
  await expect(page).toHaveURL("/");
  await expect(panel(page)).toBeHidden();
  await expect(button(page)).toHaveText("Dictionaries");
  await expect(page.locator(".dicts")).toBeVisible();
});

test("opening the panel does not move the page or the map", async ({
  page,
}) => {
  await ready(page, DICT);
  await expect(page.locator("#summary")).toContainText("12 words");
  await expect(page.locator("#progress")).toBeEmpty();
  await expect(page.locator("#ranks li").first()).toBeVisible();
  await expect(page.locator("#search")).toBeEnabled();
  const before = await page.locator("#map").boundingBox();
  const aside = await page.locator("aside").boundingBox();
  await button(page).click();
  await expect(panel(page)).toBeVisible();
  expect(await page.locator("#map").boundingBox()).toEqual(before);
  expect(await page.locator("aside").boundingBox()).toEqual(aside);
});

test("a long list scrolls inside the panel", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 420 });
  await withFakes(page);
  await ready(page);
  await button(page).click();
  const box = (await panel(page).boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(420);
  expect(
    await panel(page).evaluate((p) => p.scrollHeight > p.clientHeight),
  ).toBe(true);
});

test("Escape closes the panel even when focus is outside it", async ({
  page,
}) => {
  await ready(page, DICT);
  await button(page).click();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await expect(button(page)).toBeFocused();
});

test("a modified click leaves the panel open and Enter on the current entry returns focus", async ({
  page,
}) => {
  await ready(page, DICT);
  await button(page).click();
  await panel(page)
    .locator('a[data-id="wordnet"]')
    .click({ modifiers: ["ControlOrMeta"] });
  await expect(panel(page)).toBeVisible();
  await expect(page).toHaveURL(DICT);
  await page.keyboard.press("Escape");
  await button(page).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(panel(page).locator('a[data-id="webster-1913"]')).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeHidden();
  await expect(button(page)).toBeFocused();
});

test("when the dictionary list fails to load the page says so and the button is off", async ({
  page,
}) => {
  await page.route("**/data/latest.json", (r) => r.fulfill({ status: 500 }));
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Could not load");
  await expect(button(page)).toBeDisabled();
  await expect(button(page)).toHaveAttribute(
    "title",
    "Could not load the dictionaries",
  );
  await expect(panel(page)).toBeHidden();
  await page.unroute("**/data/latest.json");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(button(page)).toBeEnabled();
  await expect(button(page)).not.toHaveAttribute("title", /.+/);
});

test("the page behind the mobile sheet does not scroll and scrolling returns on close", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 600 });
  await withFakes(page);
  await ready(page);
  await page.evaluate(() => (document.documentElement.style.overflow = "auto"));
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await page.evaluate(() => scrollTo(0, 0));
  await button(page).click();
  expect(
    await page.evaluate(
      () => getComputedStyle(document.documentElement).overflow,
    ),
  ).toBe("hidden");
  await page.mouse.move(100, 300);
  await page.mouse.wheel(0, 300);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.keyboard.press("Escape");
  expect(
    await page.evaluate(() => document.documentElement.style.overflow),
  ).toBe("auto");
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
});

test("going back closes the panel", async ({ page }) => {
  await ready(page);
  await button(page).click();
  await panel(page).locator('a[data-id="webster-1913"]').click();
  await expect(page).toHaveURL(DICT);
  await button(page).click();
  await expect(panel(page)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/");
  await expect(panel(page)).toBeHidden();
  await expect(button(page)).toHaveAttribute("aria-expanded", "false");
});

for (const width of [320, 360, 375]) {
  test(`at ${width}px the button reads in full and search stays usable`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    await ready(page, DICT);
    const search = page.locator("#search");
    await expect(search).toBeEnabled();
    const label = await page
      .locator(".plabel")
      .evaluate((l) => l.scrollWidth <= l.clientWidth);
    expect(label).toBe(true);
    const box = (await search.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    if (width < 370) {
      expect(box.width).toBe(44);
      await search.click();
      await expect(search).toBeFocused();
      const open = (await search.boundingBox())!;
      expect(open.width).toBeGreaterThan(200);
      expect(open.x).toBeGreaterThanOrEqual(0);
      expect(open.x + open.width).toBeLessThanOrEqual(width);
      expect(open.y + open.height).toBeLessThanOrEqual(66);
      await page.keyboard.press("Escape");
      await expect(search).not.toBeFocused();
      expect((await search.boundingBox())!.width).toBe(44);
    } else {
      expect(box.width).toBeGreaterThanOrEqual(80);
    }
  });
}
