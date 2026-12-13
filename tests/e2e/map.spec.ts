import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { decodeLayout, decodeWords } from "../../src/data/format";

const out = resolve("node_modules/.cache/map-data/mini");
const dev = "http://127.0.0.1:5174";

const buf = (f: string) => {
  const b = readFileSync(join(out, f));
  return b.buffer.slice(
    b.byteOffset,
    b.byteOffset + b.byteLength,
  ) as ArrayBuffer;
};

test.beforeAll(() => {
  if (existsSync(join(out, "metrics.bin"))) return;
  const tool = join("tools", "wordgraph");
  execFileSync(
    "cargo",
    [
      "build",
      "--release",
      "--locked",
      "--manifest-path",
      join(tool, "Cargo.toml"),
    ],
    {
      stdio: "inherit",
    },
  );
  execFileSync(
    join(tool, "target", "release", "wordgraph"),
    ["webster-1913", join(tool, "tests", "fixtures", "webster-mini.txt"), out],
    { stdio: "inherit" },
  );
});

// The accent is #b3301b: red clearly above green and blue.
async function accentPixels(page: Page): Promise<number> {
  const png = await page.locator("canvas").first().screenshot();
  return page.evaluate(async (b64) => {
    const img = await createImageBitmap(
      await (await fetch(`data:image/png;base64,${b64}`)).blob(),
    );
    const c = new OffscreenCanvas(img.width, img.height);
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4)
      if (d[i]! > 150 && d[i]! - d[i + 1]! > 70 && d[i]! - d[i + 2]! > 70) n++;
    return n;
  }, png.toString("base64"));
}

async function inkPixels(page: Page): Promise<number> {
  const png = await page.locator("canvas").first().screenshot();
  return page.evaluate(async (b64) => {
    const img = await createImageBitmap(
      await (await fetch(`data:image/png;base64,${b64}`)).blob(),
    );
    const c = new OffscreenCanvas(img.width, img.height);
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! < 200) n++;
    return n;
  }, png.toString("base64"));
}

for (const [width, height] of [
  [375, 740],
  [768, 1024],
  [1440, 900],
] as const) {
  test.describe(`${width}px`, () => {
    test.use({ baseURL: dev, viewport: { width, height } });

    test("renders, picks, selects, clears", async ({ page }, info) => {
      test.skip(info.project.name !== "desktop", "sizes are set in the test");
      const words = decodeWords(buf("words.bin"));
      const { xy } = decodeLayout(buf("layout.bin"));
      await page.goto("/map.html?d=mini");
      await page.waitForSelector("html[data-ready]");
      const canvas = page.locator("canvas").first();
      await expect(canvas).toHaveAttribute("role", "img");
      await expect(canvas).toHaveAttribute("aria-label", /12 words/);

      expect(await inkPixels(page)).toBeGreaterThan(20);
      expect(await accentPixels(page)).toBe(0);

      const id = words.find("moon");
      expect(id).toBeGreaterThanOrEqual(0);
      const box = (await canvas.boundingBox())!;
      const k = 0.92 * Math.min(box.width, box.height);
      const at = {
        x: box.x + box.width / 2 + (xy[2 * id]! / 65535 - 0.5) * k,
        y: box.y + box.height / 2 + (xy[2 * id + 1]! / 65535 - 0.5) * k,
      };

      await page.mouse.click(at.x, at.y);
      expect(await page.evaluate(() => window.demo.picks)).toEqual([id]);

      await page.mouse.click(box.x + 3, box.y + 3);
      expect(await page.evaluate(() => window.demo.picks)).toEqual([id, null]);

      await page.evaluate((i) => window.demo.map.select(i), id);
      await expect.poll(() => accentPixels(page)).toBeGreaterThan(30);
      await page.screenshot({
        path: info.outputPath(`map-${width}-selected.png`),
      });

      await canvas.focus();
      await page.keyboard.press("Escape");
      await expect.poll(() => accentPixels(page)).toBe(0);
      expect((await page.evaluate(() => window.demo.picks)).at(-1)).toBeNull();
      await page.screenshot({ path: info.outputPath(`map-${width}.png`) });
    });
  });
}
