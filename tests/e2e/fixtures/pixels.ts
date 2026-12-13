import type { Page } from "@playwright/test";

// Runs `body` over the decoded pixels of a page screenshot, inside the page.
export async function scan<A, T>(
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

export type Pt = [number, number];

// Share of points along the segments that have an accent-tinted pixel within one pixel.
export const lineShare = (page: Page, segs: [Pt, Pt][]) =>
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
