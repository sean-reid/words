import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { decodeLayout, decodeWords } from "../../src/data/format";
import { mapData } from "./fixtures/data-dir";
import { scan } from "./fixtures/pixels";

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

async function open(page: Page, path = DICT) {
  await page.goto(path);
  await expect(page.locator("#search")).toBeEnabled();
  await expect(page.locator("#map canvas")).toHaveCount(2);
  const map = page.locator("#map");
  await map.scrollIntoViewIfNeeded();
  return map;
}

const mapBox = async (page: Page) =>
  (await page.locator("#map").boundingBox())!;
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
  await expect(page.locator("#word a", { hasText: "star" })).toBeVisible();
  await expect.poll(() => accentPixels(page, box)).toBeGreaterThan(before + 20);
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

test("the back button restores the earlier selection", async ({ page }) => {
  await open(page);
  const search = page.locator("#search");
  for (const w of ["sun", "moon"]) {
    await search.fill(w);
    await search.press("Enter");
    await expect(page).toHaveURL(`${DICT}/${w}`);
  }
  await page.goBack();
  await expect(page).toHaveURL(`${DICT}/sun`);
  await expect(wordHeading(page)).toHaveText("sun");
  await page.goBack();
  await expect(page).toHaveURL(DICT);
  await expect(page.locator("#word")).toBeEmpty();
  await page.goForward();
  await expect(wordHeading(page)).toHaveText("sun");
  await expect(page.locator("#map canvas")).toHaveCount(2);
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

test("the map region keeps its size at every width", async ({ page }) => {
  await open(page);
  const box = await mapBox(page);
  expect(box.width).toBeGreaterThan(300);
  expect(box.height).toBeGreaterThan(300);
});
