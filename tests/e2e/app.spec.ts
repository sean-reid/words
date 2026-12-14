import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { decodeLayout, decodeWords } from "../../src/data/format";
import { blobPath } from "./fixtures/blobs";
import { mapData } from "./fixtures/data-dir";
import { lineShare, scan, type Pt } from "./fixtures/pixels";

const DICT = "/webster-1913";
const out = join(mapData, "mini");
const buf = (f: string) => {
  const b = readFileSync(join(out, f));
  return b.buffer.slice(
    b.byteOffset,
    b.byteOffset + b.byteLength,
  ) as ArrayBuffer;
};
const words = decodeWords(buf("words.bin"));
const { xy } = decodeLayout(buf("layout.bin"));

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Where a word sits on the page in the home view of the map.
const onPage = (box: Box, word: string): [number, number] => {
  const id = words.find(word);
  const k = 0.92 * Math.min(box.width, box.height);
  return [
    box.x + box.width / 2 + (xy[2 * id]! / 65535 - 0.5) * k,
    box.y + box.height / 2 + (xy[2 * id + 1]! / 65535 - 0.5) * k,
  ];
};

const accentPixels = (page: Page, box: Box) =>
  scan(
    page,
    (d, w, _h, b) => {
      let n = 0;
      for (let y = Math.ceil(b.y); y < b.y + b.height; y++) {
        for (let x = Math.ceil(b.x); x < b.x + b.width; x++) {
          const i = 4 * (y * w + x);
          if (d[i]! - d[i + 1]! > 25 && d[i]! - d[i + 2]! > 25) n++;
        }
      }
      return n;
    },
    box,
  );

const mapAccent = async (page: Page) => {
  const map = page.locator("#map");
  await map.scrollIntoViewIfNeeded();
  return accentPixels(page, (await map.boundingBox())!);
};

// Share of the points along each word-to-word segment that are accent coloured.
const shareAlong = async (page: Page, pairs: [string, string][]) => {
  const map = page.locator("#map");
  await map.scrollIntoViewIfNeeded();
  const box = (await map.boundingBox())!;
  return lineShare(
    page,
    pairs.map(([a, b]): [Pt, Pt] => [onPage(box, a), onPage(box, b)]),
  );
};

const darkness = async (page: Page, word: string) => {
  const map = page.locator("#map");
  await map.scrollIntoViewIfNeeded();
  const [x, y] = onPage((await map.boundingBox())!, word);
  return scan(
    page,
    (d, w, h, c) => {
      let n = 0;
      for (let j = Math.round(c[1]!) - 4; j <= c[1]! + 4; j++) {
        for (let i = Math.round(c[0]!) - 4; i <= c[0]! + 4; i++) {
          if (i < 0 || j < 0 || i >= w || j >= h) continue;
          n += 255 - d[4 * (j * w + i)]!;
        }
      }
      return n;
    },
    [x, y],
  );
};

const gateData = async (page: Page, request: APIRequestContext) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const graph = await blobPath(request, "webster-1913", "graph.bin");
  await page.route(`**${graph}`, async (route) => {
    await gate;
    await route.continue();
  });
  return release;
};

async function open(page: Page, path = DICT) {
  await page.goto(path);
  await expect(page.locator("#search")).toBeEnabled();
  await expect(page.locator("#map canvas")).toHaveCount(2);
  const map = page.locator("#map");
  await map.scrollIntoViewIfNeeded();
  return map;
}

const wordHeading = (page: Page) => page.locator("#word h1");

test("clicking a word on the map opens its word view and URL", async ({
  page,
}, info) => {
  const map = await open(page);
  await expect(page.locator("#word")).toBeEmpty();
  const box = (await map.boundingBox())!;
  const before = await accentPixels(page, box);
  await page.mouse.click(...onPage(box, "moon"));
  await expect(page).toHaveURL(`${DICT}/moon`);
  await expect(wordHeading(page)).toHaveText("moon");
  await expect(wordHeading(page)).toBeFocused();
  await expect(page).toHaveTitle("moon · Webster's 1913 · words");
  await expect(page.locator("#word")).toContainText("Defined by");
  await expect(
    page.locator("#word .ws-cols a", { hasText: "star" }),
  ).toBeVisible();
  await map.scrollIntoViewIfNeeded();
  const after = (await map.boundingBox())!;
  await expect
    .poll(() => accentPixels(page, after))
    .toBeGreaterThan(before + 20);
  await page.screenshot({ path: info.outputPath("picked.png") });
});

test("an empty click on the map goes back to the dictionary", async ({
  page,
}) => {
  const map = await open(page, `${DICT}/moon`);
  await expect(wordHeading(page)).toHaveText("moon");
  const box = (await map.boundingBox())!;
  await page.mouse.click(box.x + 4, box.y + 4);
  await expect(page).toHaveURL(DICT);
  await expect(page.locator("#word")).toBeEmpty();
});

test("search finds a word and opens it", async ({ page }, info) => {
  await open(page);
  const search = page.locator("#search");
  await search.fill("su");
  await page.locator(".ws-suggest li", { hasText: "sun" }).click();
  await expect(page).toHaveURL(`${DICT}/sun`);
  await expect(wordHeading(page)).toHaveText("sun");
  await expect(wordHeading(page)).toBeFocused();
  await search.fill("twil");
  await search.press("Enter");
  await expect(page).toHaveURL(`${DICT}/twilight`);
  await page.screenshot({ path: info.outputPath("search.png") });
});

test("search is disabled with a reason on the index page", async ({ page }) => {
  await page.goto("/");
  const search = page.locator("#search");
  await expect(search).toBeDisabled();
  await expect(search).toHaveAttribute("placeholder", /dictionary/);
  await page.goto(DICT);
  await expect(search).toBeEnabled();
  await search.fill("moon");
  await page.getByRole("link", { name: "words", exact: true }).click();
  await expect(page).toHaveURL("/");
  await expect(search).toBeDisabled();
  await expect(search).toHaveValue("");
});

test("search stays disabled while the dictionary loads", async ({
  page,
  request,
}) => {
  const release = await gateData(page, request);
  await page.goto(DICT);
  const search = page.locator("#search");
  await expect(page.locator("#progress")).toContainText("Loading");
  await expect(search).toBeDisabled();
  await expect(search).toHaveAttribute("placeholder", /dictionary/);
  release();
  await expect(search).toBeEnabled();
  await expect(search).toHaveAttribute("placeholder", "Find a word");
});

test("leaving mid-load mounts nothing and a later visit works", async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const release = await gateData(page, request);
  await page.goto(`${DICT}/moon`);
  await expect(page.locator("#progress")).toContainText("Loading");
  await page.getByRole("link", { name: "words", exact: true }).click();
  await expect(page.locator(".dicts")).toBeVisible();
  release();
  await page.waitForTimeout(500);
  await expect(page.locator("canvas")).toHaveCount(0);
  await expect(page.locator("#search")).toBeDisabled();
  await page.locator(".dicts h2 a").first().click();
  await expect(page.locator("#map canvas")).toHaveCount(2);
  await expect(page.locator("#search")).toBeEnabled();
  expect(errors).toEqual([]);
});

test("a map chunk that fails to load shows a retry and keeps the summary", async ({
  page,
}) => {
  await page.route("**/assets/explorer-*.js", (r) => r.abort());
  await page.goto(DICT);
  const alert = page.locator("#map [role=alert]");
  await expect(alert).toContainText("Could not load the map");
  await expect(page.locator("#summary")).toContainText("12 words");
  await expect(page.locator("#search")).toBeDisabled();
  await page.unroute("**/assets/explorer-*.js");
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator("#map canvas")).toHaveCount(2);
  await expect(alert).toHaveCount(0);
  await expect(page.locator("#search")).toBeEnabled();
});

test("a mount that throws tears down what it attached and offers a retry", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const flag = window as { boom?: boolean };
    const after = Element.prototype.after;
    Element.prototype.after = function (this: Element, ...nodes) {
      if (this.id === "search" && flag.boom) throw new Error("boom");
      return after.apply(this, nodes);
    };
    flag.boom = true;
  });
  await page.goto(DICT);
  const alert = page.locator("#map [role=alert]");
  await expect(alert).toContainText("Could not load the map");
  await expect(page.locator("canvas")).toHaveCount(0);
  await expect(page.locator("#path-section")).toBeHidden();
  await expect(page.locator("#path-section input")).toHaveCount(0);
  await expect(page.locator("#search")).toBeDisabled();
  await expect(page.locator("#summary")).toContainText("12 words");
  await page.evaluate(() => ((window as { boom?: boolean }).boom = false));
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator("#map canvas")).toHaveCount(2);
  await expect(page.locator("#search")).toBeEnabled();
});

test("on a phone the word view scrolls into view after a tap", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "mobile", "needs the narrow layout");
  await page.setViewportSize({ width: 375, height: 480 });
  const map = await open(page);
  const box = (await map.boundingBox())!;
  expect(
    await page.evaluate(() => document.getElementById("word")!.offsetTop),
  ).toBeGreaterThan(480);
  await page.touchscreen.tap(...onPage(box, "moon"));
  await expect(page).toHaveURL(`${DICT}/moon`);
  await expect(wordHeading(page)).toBeInViewport();
  await page.screenshot({ path: info.outputPath("phone-word.png") });
});

test("the back button restores the earlier selection on the map", async ({
  page,
}) => {
  await open(page);
  const quiet = await mapAccent(page);
  const search = page.locator("#search");
  for (const w of ["sun", "moon"]) {
    await search.fill(w);
    await search.press("Enter");
    await expect(page).toHaveURL(`${DICT}/${w}`);
  }
  await expect.poll(() => mapAccent(page)).toBeGreaterThan(quiet + 20);
  const moon = await mapAccent(page);
  await page.goBack();
  await expect(page).toHaveURL(`${DICT}/sun`);
  await expect(wordHeading(page)).toHaveText("sun");
  await expect.poll(() => mapAccent(page)).not.toBe(moon);
  await expect.poll(() => mapAccent(page)).toBeGreaterThan(quiet + 20);
  await page.goBack();
  await expect(page).toHaveURL(DICT);
  await expect(page.locator("#word")).toBeEmpty();
  await expect.poll(() => mapAccent(page)).toBeLessThan(quiet + 5);
  await page.goForward();
  await expect(wordHeading(page)).toHaveText("sun");
  await expect.poll(() => mapAccent(page)).toBeGreaterThan(quiet + 20);
});

test("back and forward leave focus where it was", async ({ page }) => {
  await open(page);
  const search = page.locator("#search");
  for (const w of ["sun", "moon"]) {
    await search.fill(w);
    await search.press("Enter");
    await expect(wordHeading(page)).toHaveText(w);
  }
  await expect(wordHeading(page)).toBeFocused();
  const toggle = page.locator("#function-words");
  await toggle.focus();
  await page.goBack();
  await expect(wordHeading(page)).toHaveText("sun");
  await expect(toggle).toBeFocused();
  await page.goForward();
  await expect(wordHeading(page)).toHaveText("moon");
  await expect(toggle).toBeFocused();
});

test("focus held while the dataset lands stays put", async ({
  page,
  request,
}) => {
  const release = await gateData(page, request);
  await page.goto(`${DICT}/moon`);
  const toggle = page.locator("#function-words");
  await toggle.focus();
  await expect(page.locator("#progress")).toContainText("Loading");
  release();
  await expect(page.locator("#search")).toBeEnabled();
  await expect(wordHeading(page)).toHaveText("moon");
  await expect(toggle).toBeFocused();
});

test("a word route loaded cold focuses the word heading", async ({ page }) => {
  await open(page, `${DICT}/moon`);
  await expect(wordHeading(page)).toBeFocused();
});

test("a path between two words is listed and drawn on the map", async ({
  page,
}, info) => {
  const map = await open(page);
  const before = await mapAccent(page);
  const inputs = page.locator("#path input[type=search]");
  await inputs.nth(0).fill("light");
  await page.locator("#path .ws-suggest li", { hasText: "light" }).click();
  await inputs.nth(1).fill("moon");
  await page.locator("#path .ws-suggest li", { hasText: "moon" }).click();
  const chain = page.locator("#path .ws-chain");
  await expect(chain).toContainText("light");
  await expect(chain).toContainText("moon");
  expect(await chain.locator("a").count()).toBeGreaterThan(2);
  await expect.poll(() => mapAccent(page)).toBeGreaterThan(before + 150);
  await map.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("path-map.png") });

  await inputs.nth(1).fill("");
  await expect(chain).toHaveCount(0);
  await expect.poll(() => mapAccent(page)).toBeLessThan(before + 20);

  await inputs.nth(1).fill("moon");
  await page.locator("#path .ws-suggest li", { hasText: "moon" }).click();
  await chain.locator("a", { hasText: "star" }).click();
  await expect(page).toHaveURL(`${DICT}/star`);
  await expect(wordHeading(page)).toHaveText("star");
  await expect(chain).toContainText("moon");
});

const pickPath = async (page: Page, from: string, to: string) => {
  const inputs = page.locator("#path input[type=search]");
  await inputs.nth(0).fill(from);
  await page.locator("#path .ws-suggest li", { hasText: from }).click();
  await inputs.nth(1).fill(to);
  await page.locator("#path .ws-suggest li", { hasText: to }).click();
};

test("a map click keeps the path and the view", async ({ page }) => {
  const map = await open(page);
  await pickPath(page, "light", "moon");
  const route: [string, string][] = [
    ["light", "star"],
    ["star", "moon"],
  ];
  await expect.poll(() => shareAlong(page, route)).toBeGreaterThan(0.9);
  await map.scrollIntoViewIfNeeded();
  const box = (await map.boundingBox())!;
  await page.mouse.click(...onPage(box, "sun"));
  await expect(wordHeading(page)).toHaveText("sun");
  await page.waitForTimeout(800);
  expect(await shareAlong(page, route)).toBeGreaterThan(0.9);
});

test("a path from a word to itself draws nothing and does not stop focus", async ({
  page,
}) => {
  const map = await open(page);
  const quiet = await mapAccent(page);
  await pickPath(page, "sun", "sun");
  await expect(page.locator("#path .ws-result")).toContainText("sun");
  await page.waitForTimeout(300);
  expect(await mapAccent(page)).toBeLessThan(quiet + 5);
  const search = page.locator("#search");
  await search.fill("moon");
  await search.press("Enter");
  await expect(wordHeading(page)).toHaveText("moon");
  await map.scrollIntoViewIfNeeded();
  const box = (await map.boundingBox())!;
  const centre = {
    x: box.x + box.width / 2 - 25,
    y: box.y + box.height / 2 - 25,
    width: 50,
    height: 50,
  };
  await expect.poll(() => accentPixels(page, centre)).toBeGreaterThan(8);
});

test("a search focuses the map on the word while a path shows", async ({
  page,
}) => {
  const map = await open(page);
  await pickPath(page, "light", "moon");
  await expect.poll(() => mapAccent(page)).toBeGreaterThan(100);
  const search = page.locator("#search");
  await search.fill("sun");
  await search.press("Enter");
  await expect(wordHeading(page)).toHaveText("sun");
  await map.scrollIntoViewIfNeeded();
  const box = (await map.boundingBox())!;
  const centre = {
    x: box.x + box.width / 2 - 25,
    y: box.y + box.height / 2 - 25,
    width: 50,
    height: 50,
  };
  await expect.poll(() => accentPixels(page, centre)).toBeGreaterThan(8);
});

test("a click on the map selects without moving the view", async ({ page }) => {
  const map = await open(page);
  const box = (await map.boundingBox())!;
  await page.mouse.click(...onPage(box, "star"));
  await expect(wordHeading(page)).toHaveText("star");
  await page.waitForTimeout(800);
  const next: [string, string][] = [["star", "sun"]];
  await expect.poll(() => shareAlong(page, next)).toBeGreaterThan(0.5);
});

const history = (page: Page) =>
  page.evaluate(() => ({
    length: window.history.length,
    path: location.pathname,
  }));

const via = (page: Page, word: string) =>
  page
    .locator("#search")
    .fill(word)
    .then(() => page.keyboard.press("Enter"));

test("Close goes back when the previous entry is the dictionary", async ({
  page,
}) => {
  await page.goto("about:blank");
  await open(page);
  await via(page, "moon");
  await expect(page).toHaveURL(`${DICT}/moon`);
  const before = await history(page);
  await page.locator("#word .ws-close").click();
  await expect(page).toHaveURL(DICT);
  await expect(page.locator("#word")).toBeEmpty();
  expect((await history(page)).length).toBe(before.length);
  await page.goBack();
  await expect(page).toHaveURL("about:blank");
});

test("Close replaces the entry when the previous one is another word", async ({
  page,
}) => {
  await open(page);
  await via(page, "sun");
  await expect(page).toHaveURL(`${DICT}/sun`);
  await via(page, "moon");
  await expect(page).toHaveURL(`${DICT}/moon`);
  const before = await history(page);
  await page.locator("#word .ws-close").click();
  await expect(page).toHaveURL(DICT);
  expect((await history(page)).length).toBe(before.length);
  await page.goBack();
  await expect(page).toHaveURL(`${DICT}/sun`);
  await expect(wordHeading(page)).toHaveText("sun");
});

test("an empty click inside the map closes the word the same way", async ({
  page,
}) => {
  await page.goto("about:blank");
  const map = await open(page);
  const box = (await map.boundingBox())!;
  await page.mouse.click(...onPage(box, "moon"));
  await expect(page).toHaveURL(`${DICT}/moon`);
  const before = await history(page);
  await map.scrollIntoViewIfNeeded();
  const now = (await map.boundingBox())!;
  await page.mouse.click(now.x + 4, now.y + 4);
  await expect(page).toHaveURL(DICT);
  expect((await history(page)).length).toBe(before.length);
  await page.goBack();
  await expect(page).toHaveURL("about:blank");

  await open(page);
  await via(page, "sun");
  await expect(page).toHaveURL(`${DICT}/sun`);
  await via(page, "moon");
  await expect(page).toHaveURL(`${DICT}/moon`);
  const mid = await history(page);
  await page.locator("#map").scrollIntoViewIfNeeded();
  const again = (await page.locator("#map").boundingBox())!;
  await page.mouse.click(again.x + 4, again.y + 4);
  await expect(page).toHaveURL(DICT);
  expect((await history(page)).length).toBe(mid.length);
  await page.goBack();
  await expect(page).toHaveURL(`${DICT}/sun`);
});

test("function words fade on the map until the toggle is on", async ({
  page,
}) => {
  await open(page);
  const faded = await darkness(page, "of");
  const toggle = page.locator("#function-words");
  await toggle.scrollIntoViewIfNeeded();
  await toggle.check();
  await expect.poll(() => darkness(page, "of")).toBeGreaterThan(faded + 40);
  await toggle.scrollIntoViewIfNeeded();
  await toggle.uncheck();
  await expect.poll(() => darkness(page, "of")).toBeLessThanOrEqual(faded);
});

test("function words appear in the word view when the toggle is on", async ({
  page,
}) => {
  await open(page, `${DICT}/star`);
  const defined = page.locator("#word .ws-cols > div").first();
  await expect(defined).toContainText("light");
  await expect(defined.locator("a", { hasText: /^of$/ })).toHaveCount(0);
  const toggle = page.locator("#function-words");
  await toggle.scrollIntoViewIfNeeded();
  await toggle.check();
  await expect(defined.locator("a", { hasText: /^of$/ })).toHaveCount(1);
  await expect(page.locator("#map canvas")).toHaveCount(2);
  expect(page.url()).toContain(`${DICT}/star`);
  await toggle.uncheck();
  await expect(defined.locator("a", { hasText: /^of$/ })).toHaveCount(0);
});

test("summary words link to their pages", async ({ page }) => {
  await open(page);
  const link = page.locator("#ranks a").first();
  const word = (await link.textContent())!;
  await link.click();
  await expect(page).toHaveURL(`${DICT}/${encodeURIComponent(word)}`);
  await expect(wordHeading(page)).toHaveText(word);
});

test("a path in another case opens the stored word and takes its address", async ({
  page,
}) => {
  await open(page, `${DICT}/Moon`);
  await expect(wordHeading(page)).toHaveText("moon");
  await expect(page).toHaveURL(`${DICT}/moon`);
  await page.goBack();
  await expect(page).not.toHaveURL(`${DICT}/Moon`);
});

test("a word that is not in the dictionary says so", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page, `${DICT}/not%20a%20word`);
  await expect(page.locator("#word")).toContainText("not in this dictionary");
  await expect(wordHeading(page)).toHaveText("not a word");
  await expect(page.locator("#summary")).not.toBeEmpty();
  expect(errors).toEqual([]);
  await page.screenshot({ path: info.outputPath("missing.png") });
  await page.locator("#word .ws-close").click();
  await expect(page).toHaveURL(DICT);
  await expect(page.locator("#word")).toBeEmpty();
});

test("leaving the dictionary removes the map", async ({ page }) => {
  await open(page);
  await page.getByRole("link", { name: "words", exact: true }).click();
  await expect(page.locator("canvas")).toHaveCount(0);
  await expect(page.locator("#path-section")).toHaveCount(0);
});

test("the map fills its region at every width", async ({ page }) => {
  await open(page);
  for (const [w, h] of [
    [375, 740],
    [768, 1024],
    [1440, 900],
    [375, 740],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await expect
      .poll(async () => {
        const region = (await page.locator("#map").boundingBox())!;
        const canvas = (await page
          .locator("#map canvas")
          .first()
          .boundingBox())!;
        return [
          Math.round(region.width) === Math.round(canvas.width),
          Math.round(region.height) === Math.round(canvas.height),
          region.width > 300 && region.height > 300,
        ];
      })
      .toEqual([true, true, true]);
    await expect.poll(() => mapAccent(page)).toBeLessThan(5);
  }
});
