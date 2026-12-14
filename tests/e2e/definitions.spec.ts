import { expect, test } from "@playwright/test";
import { blobPath, blobPaths } from "./fixtures/blobs";

const shuowen = (ch: string) => `/shuowen/${encodeURIComponent(ch)}`;

test("a word's definition sits right under its heading, ahead of the summary", async ({
  page,
}) => {
  await page.goto("/webster-1913/star");
  const def = page.locator("#word .ws-def");
  await expect(def.locator("ol")).toHaveText(
    "A bright point of light in the sky, like the sun.",
  );
  const order = await page
    .locator("#word")
    .evaluate((el) =>
      [...el.children].map((c) => c.tagName + "." + c.className),
    );
  expect(order.slice(0, 4)).toEqual([
    "A.ws-close",
    "H1.",
    "DIV.ws-def",
    "P.ws-lede",
  ]);
  await expect(def.getByRole("list")).toBeVisible();
  await expect(def.getByRole("listitem")).toHaveCount(1);
  const colour = (sel: string) =>
    page.locator(sel).evaluate((e) => getComputedStyle(e).color);
  expect(await colour("#word .ws-def li")).not.toBe(
    await colour("#word .ws-lede"),
  );
  expect(await colour("#word .ws-def li")).toBe(await colour("body"));
});

test("linked words open their pages and function words stay plain", async ({
  page,
}) => {
  await page.goto("/webster-1913/star");
  const def = page.locator("#word .ws-def");
  await expect(def.getByRole("link")).toHaveText([
    "bright",
    "light",
    "sky",
    "sun",
  ]);
  await def.getByRole("link", { name: "sun" }).click();
  await expect(page).toHaveURL("/webster-1913/sun");
  await expect(page.locator("#word h1")).toHaveText("sun");
  await expect(page.locator("#word .ws-def")).toContainText(
    "The star that gives light",
  );
  await expect(
    page.locator("#word .ws-def").getByRole("link", { name: "star" }),
  ).toBeVisible();
});

test("a Shuowen gloss links its characters", async ({ page }) => {
  await page.goto(shuowen("祏"));
  const def = page.locator("#word .ws-def");
  await expect(def).toContainText("宗廟主也");
  await def.getByRole("link", { name: "一" }).click();
  await expect(page).toHaveURL(shuowen("一"));
  await expect(page.locator("#word h1")).toHaveText("一");
  await expect(page.locator("#word .ws-def")).toContainText("惟初太始");
});

test("a word with many senses folds the rest behind a button", async ({
  page,
}) => {
  await page.goto("/wordnet/set");
  const items = page.locator("#word .ws-def li");
  await expect(items).toHaveCount(8);
  await expect(page.locator("#word .ws-def li:visible")).toHaveCount(5);
  await expect(page.locator("#word .ws-def .ws-pos").first()).toHaveText(
    "noun",
  );
  const more = page.locator("#word .ws-def-more");
  await expect(more).toHaveText("Show all 8 senses");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  const box = await more.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#word .ws-def li:visible")).toHaveCount(8);
  await expect(more).toHaveText("Show all 8 senses");
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Space");
  await expect(page.locator("#word .ws-def li:visible")).toHaveCount(5);
  await expect(more).toHaveText("Show all 8 senses");
  await expect(more).toHaveAttribute("aria-expanded", "false");
});

test("the definition never overflows the page", async ({ page }) => {
  await page.goto("/wordnet/set");
  await expect(page.locator("#word .ws-def li").first()).toBeVisible();
  const width = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(width.scroll).toBeLessThanOrEqual(width.client);
});

test("a shard that fails to load leaves the page without a definition", async ({
  page,
  request,
}) => {
  const shard = await blobPath(request, "webster-1913", "defs/000.bin");
  await page.route(`**${shard}`, (r) => r.fulfill({ status: 503 }));
  await page.goto("/webster-1913/star");
  await expect(page.locator("#word .ws-lede")).toBeVisible();
  await expect(page.locator("#word .ws-def")).toHaveCount(0);
});

test("only the shard holding the word is requested", async ({
  page,
  request,
}) => {
  const requested: string[] = [];
  page.on("request", (r) => requested.push(new URL(r.url()).pathname));
  await page.goto("/webster-1913/star");
  await expect(page.locator("#word .ws-def")).toBeVisible();
  const all = await blobPaths(request, "webster-1913");
  const shards = [...all]
    .filter(([f]) => f.startsWith("defs/"))
    .map(([, p]) => p);
  expect(requested.filter((p) => shards.includes(p))).toEqual([
    all.get("defs/000.bin"),
  ]);
});

test("the definition folds to one line, and the choice holds across words and reloads", async ({
  page,
}) => {
  await page.goto("/webster-1913/star");
  const toggle = page.locator("#word .ws-def-toggle");
  await expect(toggle).toHaveText("Definition");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const box = await toggle.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#word .ws-def ol")).toBeHidden();
  await page.goto("/webster-1913/sun");
  await expect(page.locator("#word .ws-def-toggle")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(page.locator("#word .ws-def ol")).toBeHidden();
  await page.goto("/wordnet/set");
  await expect(page.locator("#word .ws-def-toggle")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(page.locator("#word .ws-def-more")).toBeHidden();
  await page.reload();
  await expect(page.locator("#word .ws-def-toggle")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await page.locator("#word .ws-def-toggle").click();
  await expect(page.locator("#word .ws-def li:visible")).toHaveCount(5);
  await page.goto("/webster-1913/star");
  await expect(page.locator("#word .ws-def-toggle")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
});

test("a browser that refuses storage still shows the definition", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new Error("denied");
      },
    });
  });
  await page.goto("/webster-1913/star");
  await expect(page.locator("#word .ws-def ol")).toBeVisible();
  await page.locator("#word .ws-def-toggle").click();
  await expect(page.locator("#word .ws-def ol")).toBeHidden();
});
