import { describe, expect, it } from "vitest";
import { dictHref, wordHref } from "../../src/ui/context";

describe("hrefs", () => {
  it("percent-encodes each segment", () => {
    expect(wordHref("webster-1913", "ice cream")).toBe(
      "/webster-1913/ice%20cream",
    );
    expect(wordHref("d", "a/b")).toBe("/d/a%2Fb");
    expect(dictHref("d")).toBe("/d");
  });

  it("encodes words made only of dots so they stay one segment", () => {
    expect(wordHref("d", ".")).toBe("/d/%2E");
    expect(wordHref("d", "..")).toBe("/d/%2E%2E");
    expect(wordHref("d", "a.b")).toBe("/d/a.b");
  });
});
