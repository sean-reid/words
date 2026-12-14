import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function setup(load: () => Promise<unknown>) {
  const fn = vi.fn<(font: string, text: string) => Promise<unknown>>(() =>
    load(),
  );
  vi.stubGlobal("document", { fonts: { load: fn } });
  const { requestRareHan } = await import("../../src/map/rare-han");
  return { fn, requestRareHan };
}

describe("requestRareHan", () => {
  it("asks once per face and ignores common text", async () => {
    const { fn, requestRareHan } = await setup(() => Promise.resolve([]));
    requestRareHan("元");
    requestRareHan("𡠗");
    requestRareHan("𡠘");
    requestRareHan("䞪");
    expect(fn.mock.calls.map((c) => c[1])).toEqual(["𡠗", "䞪"]);
  });

  it("does not ask again after a failed load", async () => {
    const { fn, requestRareHan } = await setup(() =>
      Promise.reject(new Error("offline")),
    );
    requestRareHan("𡠗");
    await Promise.resolve();
    await Promise.resolve();
    requestRareHan("𡠗");
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
