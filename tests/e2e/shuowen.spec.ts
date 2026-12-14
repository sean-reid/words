import { expect, test } from "@playwright/test";
import { blobPath, blobPaths } from "./fixtures/blobs";

const DICT = "/shuowen";

test("a single character is searchable and opens its word view", async ({
  page,
}) => {
  await page.goto(DICT);
  const search = page.locator("#search");
  await expect(search).toBeEnabled();
  await search.fill("元");
  await page.locator(".ws-suggest li", { hasText: "元" }).click();
  await expect(page).toHaveURL(`${DICT}/${encodeURIComponent("元")}`);
  await expect(page.locator("#word h1")).toHaveText("元");
});

test("a character outside the BMP round-trips through the URL", async ({
  page,
}) => {
  await page.goto(`${DICT}/${encodeURIComponent("𡠗")}`);
  await expect(page.locator("#word h1")).toHaveText("𡠗");
  await expect(page).toHaveURL(`${DICT}/${encodeURIComponent("𡠗")}`);
});

test("suggestions and Enter wait for the end of an IME composition", async ({
  page,
}) => {
  await page.goto(DICT);
  const search = page.locator("#search");
  await expect(search).toBeEnabled();
  await search.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.dispatchEvent(new CompositionEvent("compositionstart"));
    el.value = "元";
    el.dispatchEvent(new InputEvent("input", { isComposing: true }));
  });
  await expect(page.locator(".ws-suggest li")).toHaveCount(0);
  const enter = (init: { isComposing?: boolean; keyCode?: number }) =>
    search.evaluate(async (el: HTMLInputElement, init) => {
      const e = new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        isComposing: init.isComposing ?? false,
      });
      if (init.keyCode)
        Object.defineProperty(e, "keyCode", { value: init.keyCode });
      el.dispatchEvent(e);
      await new Promise((r) => setTimeout(r, 100));
    }, init);
  await enter({ isComposing: true });
  await expect(page).toHaveURL(DICT);
  await search.evaluate((el: HTMLInputElement) => {
    el.dispatchEvent(new CompositionEvent("compositionend", { data: "元" }));
  });
  await expect(page.locator(".ws-suggest li", { hasText: "元" })).toBeVisible();
  await search.evaluate((el: HTMLInputElement) => {
    el.dispatchEvent(new CompositionEvent("compositionstart"));
  });
  await enter({ keyCode: 229 });
  await expect(page).toHaveURL(DICT);
});

test("a character shows how it is built and its component links to that character", async ({
  page,
  request,
}) => {
  const requested: string[] = [];
  page.on("request", (r) => requested.push(new URL(r.url()).pathname));
  await page.goto(`${DICT}/${encodeURIComponent("元")}`);
  const line = page.locator("#word .ws-structure");
  await expect(line).toHaveText("From 一 and 兀.");
  expect(requested).toContain(
    await blobPath(request, "shuowen", "structure.bin"),
  );
  await line.getByRole("link", { name: "一" }).click();
  await expect(page).toHaveURL(`${DICT}/${encodeURIComponent("一")}`);
  await expect(page.locator("#word h1")).toHaveText("一");
  await expect(page.locator("#word .ws-structure")).toHaveCount(0);
});

test("phonetics, readings and descriptions of form read as sentences", async ({
  page,
}) => {
  await page.goto(`${DICT}/${encodeURIComponent("玖")}`);
  await expect(page.locator("#word .ws-structure")).toHaveText(
    "From 玉, sounds like 久. Read like 芑.",
  );
  await page.goto(`${DICT}/${encodeURIComponent("玤")}`);
  await expect(page.locator("#word .ws-structure")).toHaveText(
    "From 玉, sounds like 丰. Read like 瓜瓞菶菶 (詩).",
  );
  await page.goto(`${DICT}/${encodeURIComponent("包")}`);
  await expect(page.locator("#word .ws-structure")).toHaveText(
    "Picture: 象人褢妊; 象子未成形也.",
  );
  await page.goto(`${DICT}/${encodeURIComponent("䞪")}`);
  await expect(page.locator("#word .ws-structure")).toHaveText(
    "From 走, sounds like 匠.",
  );
});

test("a dictionary without structure never asks for structure.bin", async ({
  page,
  request,
}) => {
  const requested: string[] = [];
  page.on("request", (r) => requested.push(new URL(r.url()).pathname));
  await page.goto("/webster-1913/sun");
  await expect(page.locator("#word h1")).toHaveText("sun");
  await expect(page.locator("#word .ws-structure")).toHaveCount(0);
  const own = await blobPaths(request, "webster-1913");
  expect(requested).toContain(own.get("graph.bin"));
  const structure = await blobPath(request, "shuowen", "structure.bin");
  expect(requested).not.toContain(structure);
});

test("Han headings are not slanted and only the Han runs are marked Traditional Chinese", async ({
  page,
}, info) => {
  await page.goto(`${DICT}/${encodeURIComponent("元")}`);
  const h1 = page.locator("#word h1");
  await expect(h1).toHaveText("元");
  const style = await h1.evaluate((el) => {
    const c = getComputedStyle(el);
    return { synthesis: c.fontSynthesis, style: c.fontStyle };
  });
  expect(style.style).toBe("italic");
  expect(style.synthesis).not.toContain("style");
  expect(style.synthesis).toContain("small-caps");
  expect(style.synthesis).toContain("weight");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(h1).toHaveAttribute("lang", "zh-Hant");
  await expect(page.locator("#word .ws-structure a").first()).toHaveAttribute(
    "lang",
    "zh-Hant",
  );
  await expect(page.locator("#search")).toHaveAttribute("lang", "zh-Hant");
  await page.screenshot({ path: info.outputPath("han.png") });

  await page.locator("#picker-button").click();
  await page
    .locator("#picker-panel")
    .getByRole("link", { name: "Webster's 1913" })
    .click();
  await expect(page).toHaveURL("/webster-1913");
  await expect(
    page.locator('[lang]:not([lang="en"], #picker-panel *)'),
  ).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});
