import { expect, test, type Page } from "@playwright/test";

const enc = (w: string) => `/shuowen/${encodeURIComponent(w)}`;

function watchFaces(page: Page) {
  const got: string[] = [];
  page.on("request", (r) => {
    const p = new URL(r.url()).pathname;
    if (p.startsWith("/fonts/words-han-")) got.push(p.slice(7));
  });
  return got;
}

// Without WebGL the map is not mounted, so only the page's own text can start a download.
const noMap = (page: Page) =>
  page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      kind: string,
      ...rest: unknown[]
    ) {
      return /webgl/.test(kind)
        ? null
        : (get as (...a: unknown[]) => unknown).call(this, kind, ...rest);
    } as typeof get;
  });

// Draws one character with only Words Han and returns its ink, so a blank or boxed
// missing glyph can be told from the real one.
const ink = (page: Page, ch: string) =>
  page.evaluate(async (ch) => {
    await document.fonts.load('32px "Words Han"', ch);
    const c = document.createElement("canvas");
    c.width = c.height = 48;
    const x = c.getContext("2d")!;
    x.font = '32px "Words Han"';
    x.textBaseline = "top";
    x.fillText(ch, 4, 4);
    return Array.from(x.getImageData(0, 0, 48, 48).data).join(",");
  }, ch);

test("a Webster page never asks for a rare face", async ({ page }) => {
  const got = watchFaces(page);
  await page.goto("/webster-1913/sun");
  await expect(page.locator("#word h1")).toHaveText("sun");
  await page.waitForLoadState("networkidle");
  expect(got).toEqual([]);
});

test("rare text on another dictionary fetches neither face, even after Shuowen", async ({
  page,
}) => {
  const got = watchFaces(page);
  await noMap(page);
  await page.goto("/shuowen");
  await expect(page.locator("html")).toHaveAttribute("data-dict", "shuowen");
  await page.locator("#picker-button").click();
  await page
    .locator("#picker-panel")
    .getByRole("link", { name: "Webster's 1913" })
    .click();
  await expect(page).toHaveURL("/webster-1913");
  await expect(page.locator("html")).toHaveAttribute(
    "data-dict",
    "webster-1913",
  );
  got.length = 0;
  await page.evaluate(() => {
    const p = document.createElement("p");
    p.textContent = "\u{20000}\u{3474}";
    document.body.append(p);
  });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState("networkidle");
  expect(got).toEqual([]);
});

test("a Shuowen page fetches only the faces its text needs", async ({
  page,
}) => {
  const got = watchFaces(page);
  await noMap(page);
  await page.goto(enc("玖"));
  await expect(page.locator("#word h1")).toHaveText("玖");
  await page.waitForLoadState("networkidle");
  // The summary lists an Extension A headword, so A loads and B does not.
  expect(await page.locator("body").innerText()).not.toMatch(
    /[\u{20000}-\u{2FA1F}]/u,
  );
  expect(got).toEqual(["words-han-a.woff2"]);
});

test("an Extension B headword fetches the B face and draws its glyph", async ({
  page,
}) => {
  const got = watchFaces(page);
  await noMap(page);
  await page.goto(enc("𡠗"));
  await expect(page.locator("#word h1")).toHaveText("𡠗");
  await page.evaluate(() => document.fonts.ready);
  expect(got).toContain("words-han-b.woff2");
  const h1 = await page
    .locator("#word h1")
    .evaluate((e) => getComputedStyle(e).fontFamily);
  expect(h1).toContain("Words Han");
  const glyph = await ink(page, "𡠗");
  const notdef = await ink(page, "\u{2FFFD}");
  expect(glyph).not.toBe(notdef);
  expect(glyph.split(",").some((v) => v !== "0")).toBe(true);
});

test("an Extension A headword fetches the A face", async ({ page }) => {
  const got = watchFaces(page);
  await noMap(page);
  await page.goto(enc("䞪"));
  await expect(page.locator("#word h1")).toHaveText("䞪");
  await page.evaluate(() => document.fonts.ready);
  expect(got).toContain("words-han-a.woff2");
});

test("map labels with rare characters ask for the face and repaint", async ({
  page,
}, info) => {
  const got = watchFaces(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/shuowen");
  await expect(page.locator("#map canvas")).toHaveCount(2);
  // No Extension B text is in the DOM, so only the canvas can ask for the B face.
  expect(await page.locator("body").innerText()).not.toMatch(
    /[\u{20000}-\u{2FA1F}]/u,
  );
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.fonts].some(
          (f) =>
            f.family.includes("Words Han") &&
            f.unicodeRange.includes("20000") &&
            f.status === "loaded",
        ),
      ),
    )
    .toBe(true);
  expect(got).toContain("words-han-b.woff2");
  await page.screenshot({ path: info.outputPath("map.png") });
});
