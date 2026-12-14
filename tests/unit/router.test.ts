import { describe, expect, it } from "vitest";
import {
  carrySearch,
  parseRoute,
  routePath,
  shouldIntercept,
} from "../../src/app/router";

describe("parseRoute", () => {
  it.each([
    ["/", { kind: "index" }],
    ["", { kind: "index" }],
    ["/webster-1913", { kind: "dict", dict: "webster-1913" }],
    ["/webster-1913/", { kind: "dict", dict: "webster-1913" }],
    [
      "/webster-1913/light",
      { kind: "word", dict: "webster-1913", word: "light" },
    ],
    [
      "/wordnet/ice%20cream",
      { kind: "word", dict: "wordnet", word: "ice cream" },
    ],
    ["/wordnet/caf%C3%A9", { kind: "word", dict: "wordnet", word: "café" }],
    ["/wordnet/a%2Fb", { kind: "word", dict: "wordnet", word: "a/b" }],
    ["/a/b/c", { kind: "notfound" }],
    ["/wordnet/%E0%A4%A", { kind: "notfound" }],
  ])("%s", (path, route) => {
    expect(parseRoute(path)).toEqual(route);
  });

  it("round-trips through routePath", () => {
    for (const word of ["light", "ice cream", "a/b", "café", "100%"]) {
      const r = { kind: "word", dict: "wordnet", word } as const;
      expect(parseRoute(routePath(r))).toEqual(r);
    }
    expect(routePath({ kind: "index" })).toBe("/");
  });
});

describe("shouldIntercept", () => {
  const here = { origin: "https://words.example", pathname: "/", search: "" };
  const click = (patch = {}) => ({
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...patch,
  });
  const link = (href: string, attrs: Record<string, string> = {}) => ({
    href,
    target: attrs.target ?? "",
    hasAttribute: (n: string) => n in attrs,
  });

  it("takes plain same-origin clicks", () => {
    expect(
      shouldIntercept(click(), link("https://words.example/wordnet"), here),
    ).toBe(true);
  });

  it.each([
    ["a middle click", click({ button: 1 }), link("https://words.example/x")],
    ["cmd", click({ metaKey: true }), link("https://words.example/x")],
    ["ctrl", click({ ctrlKey: true }), link("https://words.example/x")],
    ["shift", click({ shiftKey: true }), link("https://words.example/x")],
    ["alt", click({ altKey: true }), link("https://words.example/x")],
    [
      "prevented",
      click({ defaultPrevented: true }),
      link("https://words.example/x"),
    ],
    ["another origin", click(), link("https://example.org/x")],
    [
      "a new tab",
      click(),
      link("https://words.example/x", { target: "_blank" }),
    ],
    ["a download", click(), link("https://words.example/x", { download: "" })],
    ["an api path", click(), link("https://words.example/api/health")],
    ["a data path", click(), link("https://words.example/data/latest.json")],
    ["a same-page hash", click(), link("https://words.example/#top")],
  ])("leaves %s to the browser", (_n, c, a) => {
    expect(shouldIntercept(c, a, here)).toBe(false);
  });
});

describe("carrySearch", () => {
  const here = { pathname: "/webster-1913", search: "?set=core" };
  it("keeps the query on links within the dictionary", () => {
    expect(carrySearch("/webster-1913/sun", here)).toBe(
      "/webster-1913/sun?set=core",
    );
    expect(carrySearch("/webster-1913/sun#a", here)).toBe(
      "/webster-1913/sun?set=core#a",
    );
  });
  it("leaves other dictionaries, the index and explicit queries alone", () => {
    expect(carrySearch("/wordnet/sun", here)).toBe("/wordnet/sun");
    expect(carrySearch("/", here)).toBe("/");
    expect(carrySearch("/webster-1913?set=used", here)).toBe(
      "/webster-1913?set=used",
    );
    expect(
      carrySearch("/webster-1913/sun", { pathname: "/x", search: "" }),
    ).toBe("/webster-1913/sun");
  });
});
