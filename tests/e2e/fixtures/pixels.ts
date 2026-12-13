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
