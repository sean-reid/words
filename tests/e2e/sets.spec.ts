import { expect, test, type Page } from "@playwright/test";

const RING = "/ring";

const bar = (page: Page, name: string) =>
  page.locator(`#legend [data-set="${name}"]`);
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

test("a bracket filters to the kernel or the grounding set", async ({
  page,
}) => {
  await ready(page);
  await bar(page, "kernel").click();
  await expect(page).toHaveURL(/\?set=kernel$/);
  await expect(page.locator("#set h2")).toHaveText("Kernel, 448 words");
  await expect(page.locator("#set .note").first()).toContainText(
    "includes the core",
  );
  await page.getByLabel("Include function words").check();
  await expect(page.locator("#set h2")).toHaveText("Kernel, 450 words");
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
  for (const b of await page.locator("#legend button").all()) {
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
