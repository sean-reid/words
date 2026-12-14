import { expect, test } from "@playwright/test";

const page_ = (dict: string, word: string) =>
  `/${dict}/${encodeURIComponent(word)}`;

test("a Japanese headword is searchable and its gloss links whole words", async ({
  page,
}) => {
  await page.goto("/wiktionary-ja");
  const search = page.locator("#search");
  await expect(search).toBeEnabled();
  await search.fill("青");
  await page.locator(".ws-suggest li", { hasText: "青" }).first().click();
  await expect(page).toHaveURL(page_("wiktionary-ja", "青"));
  await expect(page.locator("#word h1")).toHaveText("青");
  const def = page.locator("#word .ws-def");
  await expect(def).toContainText("グリーン");
  await def.getByRole("link", { name: "草木", exact: true }).first().click();
  await expect(page).toHaveURL(page_("wiktionary-ja", "草木"));
  await expect(page.locator("#word h1")).toHaveText("草木");
});

test("a Chinese gloss links a multi-character word as one link", async ({
  page,
}) => {
  await page.goto(page_("wiktionary-zh", "電子計算機"));
  const def = page.locator("#word .ws-def");
  await def.getByRole("link", { name: "電腦", exact: true }).first().click();
  await expect(page).toHaveURL(page_("wiktionary-zh", "電腦"));
  await expect(page.locator("#word h1")).toHaveText("電腦");
});

test("a Vietnamese word is found from decomposed input and links its multi-syllable words", async ({
  page,
}) => {
  await page.goto("/wiktionary-vi");
  const search = page.locator("#search");
  await expect(search).toBeEnabled();
  await search.fill("nước".normalize("NFD"));
  await expect(page.locator(".ws-suggest li").first()).toHaveText("nước");
  await search.press("Enter");
  await expect(page).toHaveURL(page_("wiktionary-vi", "nước"));
  const def = page.locator("#word .ws-def");
  const link = def.getByRole("link", { name: "Chất lỏng", exact: true });
  await expect(link.first()).toHaveAttribute(
    "href",
    /ch%E1%BA%A5t%20l%E1%BB%8Fng$/,
  );
  await link.first().click();
  await expect(page).toHaveURL(page_("wiktionary-vi", "chất lỏng"));
  await expect(page.locator("#word h1")).toHaveText("chất lỏng");
});
