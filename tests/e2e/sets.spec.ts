import { expect, test, type Page } from "@playwright/test";
import { scan } from "./fixtures/pixels";

const RING = "/ring";

const bar = (page: Page, name: string) =>
  page.locator(`#legend [data-set="${name}"]:not(.twin)`);
const list = (page: Page) => page.locator("#set .wordlist li");

async function ready(page: Page, path = RING) {
  await page.goto(path);
  await expect(page.locator("#search")).toBeEnabled();
}

test("a segment of the bar filters to that set and the URL carries it", async ({
  page,
}, info) => {
  await ready(page);
  await expect(page.locator("#set")).toBeHidden();
  await bar(page, "core").click();
  await expect(page).toHaveURL(/\/ring\?set=core$/);
  await expect(bar(page, "core")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#set h2")).toHaveText("Core, 448 words");
  await expect(list(page)).toHaveCount(200);
  await expect(page.locator("#set .note").first()).toHaveText(
    "2 function words hidden",
  );
  await page.screenshot({ path: info.outputPath("set-core.png") });
});

test("the kernel tab and the grounding line filter to their sets", async ({
  page,
}) => {
  await ready(page);
  await bar(page, "kernel").click();
  await expect(page).toHaveURL(/\?set=kernel$/);
  await expect(page.locator("#set h2")).toHaveText("Kernel, 608 words");
  await expect(page.locator("#set .note").first()).toContainText(
    "includes the core",
  );
  await page.locator("#function-words").check();
  await expect(page.locator("#set h2")).toHaveText("Kernel, 612 words");
  await bar(page, "grounding").click();
  await expect(page).toHaveURL(/\?set=grounding$/);
  await expect(bar(page, "grounding")).toHaveAttribute("aria-pressed", "true");
  await expect(bar(page, "kernel")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#set h2")).toContainText("Grounding set, ");
  const count = Number(
    (await page.locator("#set h2").textContent())!
      .match(/([\d,]+) words?$/)![1]!
      .replace(",", ""),
  );
  await expect(list(page)).toHaveCount(Math.min(count, 200));
});

test("Show more pages the list and the set survives a reload", async ({
  page,
}) => {
  await ready(page, `${RING}?set=core`);
  await expect(list(page)).toHaveCount(200);
  const more = page.locator("#set [data-more]");
  await more.click();
  await expect(list(page)).toHaveCount(400);
  await more.click();
  await expect(list(page)).toHaveCount(448);
  await expect(more).toBeHidden();
  await page.reload();
  await expect(page.locator("#set h2")).toHaveText("Core, 448 words");
  await expect(bar(page, "core")).toHaveAttribute("aria-pressed", "true");
});

test("selecting the set again clears it, and back and forward follow", async ({
  page,
}) => {
  await ready(page);
  await bar(page, "core").click();
  await expect(list(page)).toHaveCount(200);
  await bar(page, "core").click();
  await expect(page).toHaveURL(/\/ring$/);
  await expect(page.locator("#set")).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(/\?set=core$/);
  await expect(list(page)).toHaveCount(200);
  await page.goBack();
  await expect(page).toHaveURL(/\/ring$/);
  await expect(page.locator("#set")).toBeHidden();
  await page.goForward();
  await expect(bar(page, "core")).toHaveAttribute("aria-pressed", "true");
});

test("an unknown set is ignored", async ({ page }) => {
  await ready(page, `${RING}?set=bogus`);
  await expect(page.locator("#set")).toBeHidden();
  await expect(page.locator("#legend [aria-pressed=true]")).toHaveCount(0);
});

test("a listed word opens its view and keeps the filter", async ({ page }) => {
  await ready(page, `${RING}?set=core`);
  const first = list(page).first().locator("a");
  const word = (await first.textContent())!;
  await first.click();
  await expect(page).toHaveURL(new RegExp(`/ring/${word}\\?set=core$`));
  await expect(page.locator("#word h1")).toHaveText(word);
  await expect(page.locator("#set h2")).toHaveText("Core, 448 words");
  await page.keyboard.press("Escape");
  await expect(bar(page, "core")).toHaveAttribute("aria-pressed", "true");
});

test("the bar is operable by keyboard and its targets are 44px", async ({
  page,
}) => {
  await ready(page);
  await bar(page, "never-used").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\?set=never-used$/);
  await expect(bar(page, "never-used")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page).toHaveURL(/\/ring$/);
  for (const b of await page.locator("#legend button:visible").all()) {
    const box = (await b.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
  const bars = (await page.locator(".bar").boundingBox())!;
  const vw = page.viewportSize()!.width;
  expect(bars.x + bars.width).toBeLessThanOrEqual(vw);
});

test("the legend counts match the dictionary", async ({ page }, info) => {
  await ready(page, "/webster-1913?set=kernel");
  await expect(page.locator("#legend")).toContainText("Core 3");
  await expect(bar(page, "kernel")).toContainText("Kernel");
  await expect(page.locator("#set h2")).toContainText("Kernel, ");
  await page.screenshot({
    path: info.outputPath("set-webster.png"),
    fullPage: true,
  });
});

// The map's box, cut off where the legend starts so the legend's own red marks stay out.
async function mapArea(page: Page) {
  const map = (await page.locator("#map").boundingBox())!;
  const legend = (await page.locator("#legend").boundingBox())!;
  const bottom = Math.min(map.y + map.height, legend.y);
  return { top: map.y, bottom, left: map.x, right: map.x + map.width };
}

// Accent (#b3301b) pixels in the map, which sits above the legend.
const accent = async (page: Page) => {
  const area = await mapArea(page);
  return scan(
    page,
    (d, w, h, a) => {
      let n = 0;
      for (let y = Math.max(0, a.top); y < Math.min(h, a.bottom); y++) {
        for (let x = Math.max(0, a.left); x < Math.min(w, a.right); x++) {
          const i = 4 * (y * w + x);
          if (d[i]! - d[i + 1]! > 60 && d[i]! - d[i + 2]! > 60) n++;
        }
      }
      return n;
    },
    area,
  );
};

const WEBSTER = "/webster-1913";
const show = (page: Page, set: string) =>
  page.locator(`#summary [data-set="${set}"]`);

test("the grounding set is drawn in the accent colour on the map", async ({
  page,
}, info) => {
  await ready(page);
  await expect(page.locator("#progress")).toBeEmpty();
  expect(await accent(page)).toBe(0);
  await bar(page, "grounding").click();
  await expect(page).toHaveURL(/\?set=grounding$/);
  await expect.poll(() => accent(page)).toBeGreaterThan(10);
  await page.screenshot({
    path: info.outputPath("set-grounding.png"),
    fullPage: true,
  });
});

test("the longest shortest cycle links its words, shows on the map and survives a reload", async ({
  page,
}, info) => {
  await ready(page, WEBSTER);
  const chain = page.locator("#summary .chain a");
  await expect(chain).toHaveText(["bright", "light", "bright"]);
  expect(await accent(page)).toBe(0);
  await show(page, "cycle").click();
  await expect(page).toHaveURL(/\?set=cycle$/);
  await expect(show(page, "cycle")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#set h2")).toHaveText(
    "Longest shortest loop, 2 words",
  );
  await expect.poll(() => accent(page)).toBeGreaterThan(10);
  await page.screenshot({
    path: info.outputPath("set-cycle.png"),
    fullPage: true,
  });
  await page.reload();
  await expect(page.locator("#set h2")).toHaveText(
    "Longest shortest loop, 2 words",
  );
  await chain.first().click();
  await expect(page).toHaveURL(/\/webster-1913\/bright\?set=cycle$/);
  await expect(page.locator("#word h1")).toHaveText("bright");
  await show(page, "cycle").click();
  await expect(page).toHaveURL(/\/webster-1913\/bright$/);
  await expect(page.locator("#set")).toBeHidden();
});

test("islands list each group and one island can be chosen", async ({
  page,
}, info) => {
  await ready(page, WEBSTER);
  await show(page, "islands").click();
  await expect(page).toHaveURL(/\?set=islands$/);
  await expect(page.locator("#set h2")).toHaveText(
    "Islands, 1 island, 2 words",
  );
  await expect(page.locator("#set .island a")).toHaveText(["dog", "hound"]);
  await page.screenshot({
    path: info.outputPath("set-islands.png"),
    fullPage: true,
  });
  await page.locator("#set .island > button").click();
  await expect(page).toHaveURL(/\?set=island&w=dog$/);
  await expect(page.locator("#set h2")).toHaveText("Island, 2 words");
  await expect(show(page, "islands")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#legend .chip")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.reload();
  await expect(page.locator("#set h2")).toHaveText("Island, 2 words");
  await page.goBack();
  await expect(page.locator("#set h2")).toHaveText(
    "Islands, 1 island, 2 words",
  );
  await show(page, "islands").click();
  await expect(page.locator("#set")).toBeHidden();
  await ready(page, `${WEBSTER}?set=island`);
  await expect(page.locator("#set")).toBeHidden();
});

for (const word of ["zzzz", "sun"]) {
  test(`an island view for ${word} is dropped when it names no island`, async ({
    page,
  }) => {
    await ready(page, `${WEBSTER}?set=island&w=${word}`);
    await expect(page).toHaveURL(/\/webster-1913$/);
    await expect(page.locator("#set")).toBeHidden();
    await expect(show(page, "islands")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
}

test("the loop keeps the camera still when function words are toggled", async ({
  page,
}) => {
  await ready(page, `${WEBSTER}?set=cycle`);
  await expect(page.locator("#progress")).toBeEmpty();
  const map = page.locator("#map");
  const box = (await map.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.9);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -600);
  await page.waitForTimeout(700);
  const before = await map.screenshot();
  await page.locator("#function-words").check();
  await page.waitForTimeout(900);
  expect((await map.screenshot()).equals(before)).toBe(true);
});

test("a path found while the loop is shown outlives it", async ({ page }) => {
  await ready(page, `${WEBSTER}?set=cycle`);
  const inputs = page.locator("#path input[type=search]");
  await inputs.nth(0).fill("light");
  await page.locator("#path .ws-suggest li", { hasText: "light" }).click();
  await inputs.nth(1).fill("moon");
  await page.locator("#path .ws-suggest li", { hasText: "moon" }).click();
  await expect(page.locator("#path .ws-chain")).toContainText("moon");
  await page.locator("#map").scrollIntoViewIfNeeded();
  await expect.poll(() => accent(page)).toBeGreaterThan(10);
  await show(page, "cycle").click();
  await expect(page).toHaveURL(/\/webster-1913$/);
  await page.locator("#map").scrollIntoViewIfNeeded();
  await expect.poll(() => accent(page)).toBeGreaterThan(10);
});

test("a single hidden function word is counted in the singular", async ({
  page,
}) => {
  await ready(page, `${WEBSTER}?set=kernel`);
  const notes = page.locator("#set > .note");
  await expect(notes.nth(1)).toHaveText("1 function word hidden");
});

test("a long loop shows its head and closing word until expanded", async ({
  page,
}) => {
  await ready(page);
  const chain = page.locator("#summary .chain");
  const visible = chain.locator("a:visible");
  await expect(visible).toHaveCount(13);
  await expect(visible.first()).toHaveText(
    (await visible.last().textContent())!,
  );
  await expect(chain).toContainText("…");
  const more = page.locator("#summary [data-expand]");
  await expect(more).toHaveText("Show all 450 words");
  await more.click();
  await expect(visible).toHaveCount(451);
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await more.click();
  await expect(visible).toHaveCount(13);
  await expect(more).toHaveText("Show all 450 words");
  await expect(more.locator(".num")).toHaveCount(1);
});

const opacities = (page: Page) =>
  page
    .locator("#legend .bar button")
    .evaluateAll((bs) => bs.map((b) => Number(getComputedStyle(b).opacity)));

test("the bar fades only the segments outside the selection", async ({
  page,
}) => {
  await ready(page, WEBSTER);
  expect(await opacities(page)).toEqual([1, 1, 1, 1, 1]);
  await bar(page, "kernel").click();
  await expect.poll(() => opacities(page)).toEqual([1, 1, 0.35, 0.35, 0.35]);
  await bar(page, "grounding").click();
  await expect.poll(() => opacities(page)).toEqual([1, 1, 0.35, 0.35, 0.35]);
  await bar(page, "never-used").click();
  await expect.poll(() => opacities(page)).toEqual([0.35, 0.35, 0.35, 1, 0.35]);
  await show(page, "cycle").click();
  await expect.poll(() => opacities(page)).toEqual([1, 1, 1, 1, 1]);
  await bar(page, "core").click();
  await page.reload();
  await expect.poll(() => opacities(page)).toEqual([1, 0.35, 0.35, 0.35, 0.35]);
});

test("pressing Show on map leaves the map in view", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await ready(page, WEBSTER);
  const button = show(page, "islands");
  await button.scrollIntoViewIfNeeded();
  const before = (await button.boundingBox())!.y;
  await button.click();
  await expect(page.locator("#set h2")).toBeVisible();
  const box = (await page.locator("#map").boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(900);
  expect(Math.abs((await button.boundingBox())!.y - before)).toBeLessThan(2);
  await page.screenshot({ path: info.outputPath("islands-viewport.png") });
});

// Dark and accent pixels inside the map, which stays in view above the legend.
const mapPixels = async (page: Page) => {
  await page.locator("#map").scrollIntoViewIfNeeded();
  const area = await mapArea(page);
  return scan(
    page,
    (d, w, h, a) => {
      let dark = 0;
      let red = 0;
      for (let y = Math.max(0, a.top); y < Math.min(h, a.bottom); y++) {
        for (let x = Math.max(0, a.left); x < Math.min(w, a.right); x++) {
          const i = 4 * (y * w + x);
          if (d[i]! < 140 && d[i + 1]! < 140 && d[i + 2]! < 140) dark++;
          if (d[i]! - d[i + 1]! > 60 && d[i]! - d[i + 2]! > 60) red++;
        }
      }
      return { dark, red };
    },
    area,
  );
};

const lit = async (page: Page, query: string) => {
  await ready(page, `${RING}${query}`);
  await expect(page.locator("#progress")).toBeEmpty();
  await page.waitForTimeout(300);
  return mapPixels(page);
};

test("a band lights its words and dims the rest of the map", async ({
  page,
}) => {
  const none = await lit(page, "");
  const core = await lit(page, "?set=core");
  const tails = await lit(page, "?set=kernel-rest");
  const empty = await lit(page, "?set=unreachable");
  expect(empty.dark).toBeLessThan(none.dark * 0.1);
  expect(core.dark).toBeGreaterThan(none.dark * 1.2);
  expect(tails.dark).toBeGreaterThan(empty.dark * 5);
  expect(tails.dark).toBeLessThan(core.dark * 0.8);
});

test("the kernel lights more of the map than the core it contains", async ({
  page,
}) => {
  const core = await lit(page, "?set=core");
  const kernel = await lit(page, "?set=kernel");
  expect(kernel.dark).toBeGreaterThan(core.dark * 1.15);
});

test("islands are drawn in the accent colour and the rest dims", async ({
  page,
}) => {
  const none = await lit(page, "");
  expect(none.red).toBe(0);
  const islands = await lit(page, "?set=islands");
  expect(islands.red).toBeGreaterThan(60);
  expect(islands.dark).toBeLessThan(none.dark * 0.1);
});

async function checkFit(page: Page): Promise<string | null> {
  let sliver: string | null = null;
  for (const seg of await page.locator("#legend .bar [data-band]").all()) {
    const key = (await seg.getAttribute("data-set"))!;
    const twin = page.locator(`#legend .twin[data-set="${key}"]`);
    const box = (await seg.boundingBox())!;
    const name = (await seg.locator("span").first().boundingBox())!;
    if ((await seg.getAttribute("data-fits")) === "true") {
      expect(name.x + name.width).toBeLessThanOrEqual(box.x + box.width);
      await expect(twin).toBeHidden();
      await expect(seg).not.toHaveAttribute("aria-hidden");
    } else {
      await expect(twin).toBeVisible();
      await expect(seg).toHaveAttribute("aria-hidden", "true");
      await expect(seg).toHaveAttribute("tabindex", "-1");
      sliver ??= key;
    }
  }
  return sliver;
}

test("the bar names its wide segments and lists the slivers under it", async ({
  page,
}, info) => {
  await ready(page, WEBSTER);
  await expect(page.locator("#legend .bar [data-fits]")).toHaveCount(5);
  await checkFit(page);
  const line = await page.locator("#legend .under").evaluate((u) => {
    const s = getComputedStyle(u, "::before");
    return {
      w: parseFloat(s.width),
      of: u.clientWidth,
      share: parseFloat(u.style.getPropertyValue("--g")) / 100,
    };
  });
  expect(line.share).toBeGreaterThan(0);
  expect(line.w / line.of).toBeCloseTo(line.share, 2);
  await page.locator("#legend").screenshot({
    path: info.outputPath("legend-webster.png"),
  });
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 375, height: 740 });
  await expect(page.locator("#legend .twin:visible").first()).toBeVisible();
  const sliver = (await checkFit(page))!;
  expect(sliver).not.toBeNull();
  await page.locator(`#legend .twin[data-set="${sliver}"]`).click();
  await expect(page).toHaveURL(new RegExp(`\\?set=${sliver}$`));
  const twin = page.locator(`#legend .twin[data-set="${sliver}"]`);
  await expect(bar(page, sliver)).toHaveAttribute("aria-pressed", "true");
  await expect(twin).toHaveAttribute("aria-pressed", "true");
  for (const seg of await page.locator("#legend .bar [data-band]").all()) {
    const band = await seg.getAttribute("data-band");
    await expect(page.locator(`#legend [data-twin="${band}"]`)).toHaveAttribute(
      "data-in",
      (await seg.getAttribute("data-in"))!,
    );
  }
  await page.setViewportSize(size);
  await expect
    .poll(() => page.locator("#legend .bar [data-fits=false]").count())
    .toBeLessThanOrEqual(size.width > 375 ? 4 : 5);
  await checkFit(page);
});
