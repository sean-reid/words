import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { decodeGraph, decodeLayout, decodeWords } from "../../src/data/format";
import { shortestPath } from "../../src/graph/path";
import { mapData } from "./fixtures/data-dir";

const out = join(mapData, "mini");
const dev = "http://127.0.0.1:5174";

const buf = (f: string) => {
  const b = readFileSync(join(out, f));
  return b.buffer.slice(
    b.byteOffset,
    b.byteOffset + b.byteLength,
  ) as ArrayBuffer;
};
const words = decodeWords(buf("words.bin"));
const graph = decodeGraph(buf("graph.bin"));
const { xy } = decodeLayout(buf("layout.bin"));

interface Size {
  w: number;
  h: number;
}
type Pt = [number, number];

// Screen position of a node in the home view.
const home = ({ w, h }: Size, id: number): Pt => {
  const k = 0.92 * Math.min(w, h);
  return [
    w / 2 + (xy[2 * id]! / 65535 - 0.5) * k,
    h / 2 + (xy[2 * id + 1]! / 65535 - 0.5) * k,
  ];
};
const neighbours = (id: number) => [
  ...graph.outAdj.subarray(graph.outOff[id]!, graph.outOff[id + 1]!),
  ...graph.inAdj.subarray(graph.inOff[id]!, graph.inOff[id + 1]!),
];

// Runs `body` over the decoded pixels of a page screenshot, inside the page.
async function scan<A, T>(
  page: Page,
  body: (d: Uint8ClampedArray, w: number, h: number, arg: A) => T,
  arg: A,
): Promise<T> {
  const b64 = (await page.screenshot()).toString("base64");
  return page.evaluate(
    async ({ b64, src, arg }) => {
      const img = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${b64}`)).blob(),
      );
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      const { data } = g.getImageData(0, 0, img.width, img.height);
      return new Function(
        "d",
        "w",
        "h",
        "arg",
        `return (${src})(d, w, h, arg)`,
      )(data, img.width, img.height, arg);
    },
    { b64, src: body.toString(), arg },
  );
}

// Accent (#b3301b) blended over paper stays clearly redder than green and blue.
const accentIn = (page: Page, centre: Pt, radius: number) =>
  scan(
    page,
    (d, w, h, a) => {
      let n = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (Math.hypot(x - a.c[0], y - a.c[1]) > a.r) continue;
          const i = 4 * (y * w + x);
          if (d[i]! - d[i + 1]! > 25 && d[i]! - d[i + 2]! > 25) n++;
        }
      }
      return n;
    },
    { c: centre, r: radius },
  );

const inkCount = (page: Page) =>
  scan(
    page,
    (d) => {
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! < 200) n++;
      return n;
    },
    null,
  );

// Share of points along the segments that have an accent-tinted pixel within one pixel.
const lineShare = (page: Page, segs: [Pt, Pt][]) =>
  scan(
    page,
    (d, w, h, s) => {
      let hit = 0;
      let all = 0;
      for (const [a, b] of s) {
        for (let t = 0.35; t <= 0.85; t += 0.05) {
          const px = Math.round(a[0] + (b[0] - a[0]) * t);
          const py = Math.round(a[1] + (b[1] - a[1]) * t);
          all++;
          let found = false;
          for (let dy = -1; dy <= 1 && !found; dy++) {
            for (let dx = -1; dx <= 1 && !found; dx++) {
              const x = px + dx;
              const y = py + dy;
              if (x < 0 || y < 0 || x >= w || y >= h) continue;
              const i = 4 * (y * w + x);
              found = d[i]! - d[i + 1]! > 25 && d[i]! - d[i + 2]! > 25;
            }
          }
          if (found) hit++;
        }
      }
      return hit / all;
    },
    segs,
  );

const open = async (page: Page) => {
  await page.goto("/map.html?d=mini");
  await page.waitForSelector("html[data-ready]");
};
const picks = (page: Page) => page.evaluate(() => window.demo.picks);

const sizes: [number, number][] = [
  [375, 740],
  [768, 1024],
  [1440, 900],
];

test.describe("map", () => {
  test.use({ baseURL: dev });
  test.beforeEach(({ baseURL }, info) => {
    test.skip(info.project.name !== "desktop", "sizes are set in the test");
    expect(baseURL).toBe(dev);
  });

  for (const [w, h] of sizes) {
    test(`renders, picks, draws the neighbourhood and clears at ${w}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width: w, height: h });
      await open(page);
      const canvas = page.locator("canvas").first();
      await expect(canvas).toHaveAttribute("role", "img");
      await expect(canvas).toHaveAttribute("aria-label", /12 words/);
      expect(await inkCount(page)).toBeGreaterThan(20);

      const moon = words.find("moon");
      const at = home({ w, h }, moon);
      const segs = neighbours(moon).map((n): [Pt, Pt] => [
        at,
        home({ w, h }, n),
      ]);
      expect(segs.length).toBeGreaterThan(2);
      expect(await lineShare(page, segs)).toBe(0);

      await page.mouse.click(...at);
      expect(await picks(page)).toEqual([moon]);
      await page.mouse.click(3, 3);
      expect(await picks(page)).toEqual([moon, null]);

      await page.evaluate((i) => window.demo.map.select(i), moon);
      await expect.poll(() => lineShare(page, segs)).toBeGreaterThan(0.5);
      await page.screenshot({
        path: info.outputPath(`map-${w}-selected.png`),
      });

      await canvas.focus();
      await page.keyboard.press("Escape");
      await expect.poll(() => lineShare(page, segs)).toBe(0);
      expect((await picks(page)).at(-1)).toBeNull();
      await page.screenshot({ path: info.outputPath(`map-${w}.png`) });
    });
  }

  for (const [w, h] of sizes) {
    test(`draws a path in the accent colour and clears it at ${w}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width: w, height: h });
      await open(page);
      const route = shortestPath(
        graph,
        words.find("light"),
        words.find("moon"),
      );
      expect(route!.length).toBeGreaterThan(2);
      const segs = route!
        .slice(1)
        .map((id, i): [Pt, Pt] => [
          home({ w, h }, route![i]!),
          home({ w, h }, id),
        ]);
      expect(await lineShare(page, segs)).toBe(0);

      await page.evaluate((ids) => window.demo.map.showPath(ids), route!);
      await expect.poll(() => lineShare(page, segs)).toBeGreaterThan(0.9);
      await page.screenshot({ path: info.outputPath(`path-${w}.png`) });

      await page.evaluate(() => window.demo.map.showPath(null));
      await expect.poll(() => lineShare(page, segs)).toBe(0);
    });
  }

  test("a selected node without neighbours still gets its ring", async ({
    page,
  }) => {
    const size = { w: 768, h: 1024 };
    await page.setViewportSize({ width: size.w, height: size.h });
    await open(page);
    await page.evaluate(() => {
      const n = window.demo.data.n;
      window.demo.remount({
        outOff: new Uint32Array(n + 1),
        inOff: new Uint32Array(n + 1),
        outAdj: new Uint32Array(0),
        inAdj: new Uint32Array(0),
      });
    });
    const moon = words.find("moon");
    const at = home(size, moon);
    expect(await accentIn(page, at, 9)).toBe(0);
    await page.evaluate((i) => window.demo.map.select(i), moon);
    await expect.poll(() => accentIn(page, at, 9)).toBeGreaterThan(8);
  });

  test("wheel zoom is clamped and keeps the point under the pointer", async ({
    page,
  }) => {
    const size = { w: 768, h: 1024 };
    await page.setViewportSize({ width: size.w, height: size.h });
    await open(page);
    const before = await page.screenshot();
    const moon = words.find("moon");
    const at = home(size, moon).map(Math.round) as Pt;
    await page.mouse.move(...at);
    await page.mouse.wheel(0, -870);
    await page.waitForTimeout(100);
    await page.mouse.click(...at);
    expect(await picks(page)).toEqual([moon]);

    for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -6000);
    await page.waitForTimeout(100);
    const deepest = await page.screenshot();
    expect(deepest.equals(before)).toBe(false);
    await page.mouse.wheel(0, -6000);
    await page.waitForTimeout(100);
    expect((await page.screenshot()).equals(deepest)).toBe(true);

    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 60000);
    await page.waitForTimeout(100);
    expect((await page.screenshot()).equals(before)).toBe(true);
  });

  test("two-finger pinch zooms about the midpoint and does not pick", async ({
    page,
  }) => {
    const size = { w: 768, h: 1024 };
    await page.setViewportSize({ width: size.w, height: size.h });
    await open(page);
    const a = words.find("moon");
    const b = words.find("star");
    const [ax, ay] = home(size, a);
    const finger = (type: string, id: number, x: number, y: number) =>
      page.evaluate(
        ([type, id, x, y]) =>
          document.querySelector("canvas")!.dispatchEvent(
            new PointerEvent(type as string, {
              pointerId: id as number,
              pointerType: "touch",
              clientX: x as number,
              clientY: y as number,
              bubbles: true,
            }),
          ),
        [type, id, x, y],
      );
    await finger("pointerdown", 11, ax - 30, ay);
    await finger("pointerdown", 12, ax + 30, ay);
    for (let s = 1; s <= 10; s++) {
      await finger("pointermove", 11, ax - 30 - 3 * s, ay);
      await finger("pointermove", 12, ax + 30 + 3 * s, ay);
    }
    await finger("pointerup", 12, ax + 60, ay);
    await finger("pointerup", 11, ax - 60, ay);
    expect(await picks(page)).toEqual([]);
    await finger("pointerdown", 13, ax, ay);
    await finger("pointerup", 13, ax, ay);
    expect(await picks(page)).toEqual([a]);
    const [bx, by] = home(size, b);
    await finger("pointerdown", 14, bx, by);
    await finger("pointerup", 14, bx, by);
    expect((await picks(page)).at(-1)).not.toBe(b);
  });

  test("destroy removes the canvases and stops drawing", async ({ page }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      let calls = 0;
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) => (calls++, raf(cb));
      const map = window.demo.map;
      map.destroy();
      calls = 0;
      map.select(1);
      map.setOptions({ hideFunctionWords: true });
      map.resize();
      map.focus(2);
      map.destroy();
      await new Promise((r) => setTimeout(r, 100));
      window.requestAnimationFrame = raf;
      return {
        calls,
        canvases: document.querySelectorAll("canvas").length,
      };
    });
    expect(result).toEqual({ calls: 0, canvases: 0 });
  });

  test("a lost and restored WebGL context redraws the selection", async ({
    page,
  }) => {
    const size = { w: 768, h: 1024 };
    await page.setViewportSize({ width: size.w, height: size.h });
    await open(page);
    const moon = words.find("moon");
    const at = home(size, moon);
    const segs = neighbours(moon).map((n): [Pt, Pt] => [at, home(size, n)]);
    await page.evaluate((i) => window.demo.map.select(i), moon);
    await expect.poll(() => lineShare(page, segs)).toBeGreaterThan(0.5);
    await page.evaluate(() => {
      const gl = document.querySelector("canvas")!.getContext("webgl2")!;
      const ext = gl.getExtension("WEBGL_lose_context")!;
      Object.assign(window, { lose: ext });
      ext.loseContext();
    });
    await expect.poll(() => lineShare(page, segs)).toBeLessThan(0.2);
    await page.evaluate(() => {
      (window as unknown as { lose: WEBGL_lose_context }).lose.restoreContext();
    });
    await expect.poll(() => lineShare(page, segs)).toBeGreaterThan(0.5);
  });

  test("labels redraw when a late font finishes loading", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route("**/late-serif.woff2", async (route) => {
      await held;
      await route.fulfill({
        body: readFileSync("public/fonts/words-serif.woff2"),
        contentType: "font/woff2",
      });
    });
    const labels = () =>
      page.evaluate(() =>
        document
          .querySelectorAll<HTMLCanvasElement>("#stage canvas")[1]!
          .toDataURL(),
      );
    let fallback: string;
    try {
      await open(page);
      await page.evaluate(() => {
        const face = document.createElement("style");
        face.textContent =
          '@font-face { font-family: "Late Serif"; src: url("/late-serif.woff2"); }';
        document.head.append(face);
        const stage = document.getElementById("stage")!;
        stage.style.setProperty("--serif", '"Late Serif", monospace');
        window.demo.remount();
      });
      await expect
        .poll(() => page.evaluate(() => document.fonts.status))
        .toBe("loading");
      fallback = await labels();
    } finally {
      release();
    }
    await expect
      .poll(() => page.evaluate(() => document.fonts.status))
      .toBe("loaded");
    await expect.poll(async () => (await labels()) === fallback).toBe(false);
  });
});
