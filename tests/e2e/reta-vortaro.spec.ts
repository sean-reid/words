import { expect, test } from "@playwright/test";

const word = (w: string) => `/reta-vortaro/${encodeURIComponent(w)}`;

test("a derived word's definition links its inflected words to their headwords", async ({
  page,
}) => {
  await page.goto(word("malbona"));
  await expect(page.locator("#word h1")).toHaveText("malbona");
  const def = page.locator("#word .ws-def");
  await expect(def).toContainText("Ne bona, perĉo de vortoj.");
  await expect(def.getByRole("link")).toHaveText(["bona", "vortoj"]);
  await def.getByRole("link", { name: "vortoj" }).click();
  await expect(page).toHaveURL(word("vorto"));
  await expect(page.locator("#word h1")).toHaveText("vorto");
});

test("a headword with a circumflex opens by its own letters", async ({
  page,
}) => {
  await page.goto(word("ĉu"));
  await expect(page.locator("#word h1")).toHaveText("ĉu");
  await expect(page.locator("#word .ws-def")).toContainText(
    "Vorteto kiu demandas",
  );
});

test("the footer states the GPL and links the source repository", async ({
  page,
}) => {
  await page.goto("/reta-vortaro");
  const footer = page.locator("footer");
  await expect(footer.getByRole("link", { name: "GPL-2.0" })).toHaveAttribute(
    "href",
    "https://www.gnu.org/licenses/old-licenses/gpl-2.0.html",
  );
  await expect(
    footer.getByRole("link", { name: "Source: revuloj/revo-fonto" }),
  ).toHaveAttribute("href", "https://github.com/revuloj/revo-fonto");
});
