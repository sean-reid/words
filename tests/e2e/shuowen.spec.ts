import { expect, test } from "@playwright/test";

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
