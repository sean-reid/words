import { expect, test } from "@playwright/test";

test("search, word view, list links and the path finder", async ({
  page,
}, info) => {
  await page.goto("/");

  const find = page.getByRole("combobox", { name: "Find a word" });
  await find.fill("s");
  const options = page.getByRole("option");
  await expect(options).toHaveText(["sky", "star", "sun"]);
  await find.press("ArrowDown");
  await find.press("ArrowDown");
  await find.press("ArrowDown");
  await expect(find).toHaveAttribute("aria-activedescendant", /-2$/);
  await expect(options.nth(2)).toHaveAttribute("aria-selected", "true");
  await find.press("Enter");

  const word = page.locator("#word");
  await expect(word.getByRole("heading", { level: 1 })).toHaveText("sun");
  await expect(word.locator(".ws-lede")).toContainText(
    "In the core. Defined by 3 words, helps define 4. 2 of them both define it",
  );
  const definedBy = word.locator(".ws-cols > div").first();
  await expect(definedBy.getByRole("link")).toHaveCount(3);
  await expect(
    word.locator(".ws-cols > div").nth(1).getByRole("link"),
  ).toHaveCount(4);

  await find.fill("Twi");
  await expect(options).toHaveText(["twilight"]);
  await page.screenshot({
    path: `${process.env.SHOTS ?? info.outputPath("")}/suggest-${info.project.name}.png`,
  });
  await find.press("Escape");
  await expect(options).toHaveCount(0);

  await definedBy.getByRole("link", { name: "star" }).click();
  await expect(word.getByRole("heading", { level: 1 })).toHaveText("star");
  await expect(page).toHaveURL(/\/demo\/star$/);

  const modified = await page.evaluate(() => {
    const a = document.querySelector<HTMLAnchorElement>("#word .ws-words a")!;
    let prevented: boolean | undefined;
    addEventListener(
      "click",
      (e) => {
        prevented = e.defaultPrevented;
        e.preventDefault();
      },
      { once: true },
    );
    a.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
      }),
    );
    return prevented;
  });
  expect(modified).toBe(false);
  await expect(page).toHaveURL(/\/demo\/star$/);

  await word.getByRole("link", { name: "Close" }).click();
  await expect(word.getByRole("heading")).toHaveCount(0);
  await expect(page).toHaveURL(/\/demo\/$/);

  const from = page.getByLabel("From");
  const to = page.getByLabel("To");
  await from.fill("light");
  await from.press("Enter");
  await to.fill("gloom");
  await to.press("Enter");
  const result = page.locator(".ws-result");
  await expect(result).toHaveText("light → dark → gloom");
  await expect(result.getByRole("link", { name: "dark" })).toHaveAttribute(
    "href",
    "/demo/dark",
  );

  await to.fill("light");
  await to.press("Enter");
  await from.fill("gloom");
  await from.press("Enter");
  await expect(result).toHaveText("No path from gloom to light.");

  await page.getByLabel("Skip function words").check();
  await from.fill("of");
  await from.press("Enter");
  await to.fill("gloom");
  await to.press("Enter");
  await expect(result).toHaveText("of → gloom");

  await find.fill("sun");
  await find.press("Enter");
  await page.screenshot({
    path: `${process.env.SHOTS ?? info.outputPath("")}/demo-${info.project.name}.png`,
    fullPage: true,
  });
});

test("touch targets are at least 44px", async ({ page }) => {
  await page.goto("/demo/sun");
  for (const sel of [".ws-close", ".ws-input", ".ws-toggle"]) {
    const box = (await page.locator(sel).first().boundingBox())!;
    expect(box.height, sel).toBeGreaterThanOrEqual(44);
  }
});

test("the word view states the map cap with the real neighbour count", async ({
  page,
}) => {
  await page.goto("/demo/sun?cap=3");
  await expect(page.locator("#word .ws-cap")).toHaveText(
    "The map shows 3 of 5 neighbours.",
  );
  await page.goto("/demo/sun");
  await expect(page.locator("#word .ws-cap")).toHaveCount(0);
});
