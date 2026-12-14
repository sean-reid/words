import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  decide,
  entryFrom,
  fingerprint,
  inputKey,
  matrixIds,
  mergeIndex,
  selectPrune,
  toolHash,
  // @ts-expect-error plain script without types
} from "../../scripts/data-index.mjs";

const h = (c: string) => c.repeat(64);

const entry = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  url: "https://example.org/",
  licence: "MIT",
  nodes: 3,
  edges: 2,
  kernel: 1,
  core: 1,
  meta: h("a"),
  thumb: h("b"),
  inputKey: "k1",
  sourceSha: "s1",
  fingerprint: "",
  ...over,
});

function tool(extra: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "tool-"));
  mkdirSync(join(root, "src", "sub"), { recursive: true });
  mkdirSync(join(root, "data"));
  mkdirSync(join(root, "target"));
  writeFileSync(join(root, "src", "main.rs"), "fn main() {}");
  writeFileSync(join(root, "src", "sub", "a.rs"), "a");
  writeFileSync(join(root, "data", "words.txt"), "w");
  writeFileSync(join(root, "Cargo.toml"), "[package]");
  writeFileSync(join(root, "Cargo.lock"), "lock");
  for (const [name, body] of Object.entries(extra)) {
    writeFileSync(join(root, name), body);
  }
  return root;
}

describe("toolHash", () => {
  it("is stable and changes with any file of the source, data or manifests", () => {
    const root = tool();
    const base = toolHash(root);
    expect(toolHash(root)).toBe(base);
    for (const file of [
      "src/main.rs",
      "src/sub/a.rs",
      "data/words.txt",
      "Cargo.toml",
      "Cargo.lock",
    ]) {
      const other = tool({ [file]: "changed" });
      expect(toolHash(other), file).not.toBe(base);
    }
  });

  it("ignores build output and moves with a new file", () => {
    const base = toolHash(tool());
    expect(toolHash(tool({ "target/junk": "x" }))).toBe(base);
    expect(toolHash(tool({ "src/new.rs": "x" }))).not.toBe(base);
  });

  it("hashes the real tool tree", () => {
    expect(toolHash()).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("inputKey", () => {
  const base = { sourceSha: "s", tool: "t", id: "d", params: { a: 1 } };
  it("depends on the source, the tool, the id and the parameters, not their order", () => {
    const key = inputKey(base);
    expect(inputKey({ ...base, sourceSha: "s2" })).not.toBe(key);
    expect(inputKey({ ...base, tool: "t2" })).not.toBe(key);
    expect(inputKey({ ...base, id: "e" })).not.toBe(key);
    expect(inputKey({ ...base, params: { a: 2 } })).not.toBe(key);
    expect(inputKey({ ...base, params: { b: 1, a: 1 } })).toBe(
      inputKey({ ...base, params: { a: 1, b: 1 } }),
    );
    expect(inputKey({ ...base, params: { a: 1, b: 1 } })).not.toBe(key);
  });
});

describe("fingerprint", () => {
  it("needs a validator, and moves with each header", () => {
    const f = (o: Record<string, string>) => fingerprint(new Headers(o));
    expect(f({ "content-length": "5" })).toBe("");
    const base = { etag: '"a"', "last-modified": "x", "content-length": "5" };
    expect(f(base)).toMatch(/^[0-9a-f]{64}$/);
    expect(f({ ...base, etag: '"b"' })).not.toBe(f(base));
    expect(f({ ...base, "content-length": "6" })).not.toBe(f(base));
    expect(f({ etag: '"a"' })).not.toBe("");
  });
});

describe("decide", () => {
  const prev = entry("d", {
    inputKey: inputKey({ sourceSha: "s1", tool: "t", id: "d", params: {} }),
    fingerprint: "fp",
  });
  const base = { id: "d", tool: "t", params: {}, force: false, only: [] };

  it("skips a pinned source whose key matches the recorded one", () => {
    expect(
      decide({ ...base, pinnedSha: "s1", fingerprint: "", previous: prev }),
    ).toMatchObject({ action: "skip", sourceSha: "s1" });
  });

  it("builds on a tool change, a new source, a new dictionary, or force", () => {
    const pinned = {
      ...base,
      pinnedSha: "s1",
      fingerprint: "",
      previous: prev,
    };
    expect(decide({ ...pinned, tool: "t2" }).action).toBe("build");
    expect(decide({ ...pinned, pinnedSha: "s2" }).action).toBe("build");
    expect(decide({ ...pinned, previous: undefined }).action).toBe("build");
    expect(decide({ ...pinned, force: true }).action).toBe("build");
  });

  it("reuses the recorded source sha when the HEAD fingerprint matches", () => {
    const d = decide({
      ...base,
      pinnedSha: "",
      fingerprint: "fp",
      previous: prev,
    });
    expect(d).toMatchObject({ action: "skip", sourceSha: "s1" });
  });

  it("downloads when the fingerprint moved, is missing, or nothing was recorded", () => {
    for (const fp of ["other", ""]) {
      expect(
        decide({ ...base, pinnedSha: "", fingerprint: fp, previous: prev }),
      ).toEqual({ action: "build", sourceSha: "", key: "" });
    }
    expect(
      decide({ ...base, pinnedSha: "", fingerprint: "fp", previous: undefined })
        .action,
    ).toBe("build");
  });

  it("filters out ids outside only", () => {
    expect(
      decide({
        ...base,
        only: ["x"],
        pinnedSha: "s1",
        fingerprint: "",
        previous: prev,
      }).action,
    ).toBe("filtered");
    expect(
      decide({
        ...base,
        only: ["d"],
        pinnedSha: "s1",
        fingerprint: "",
        previous: prev,
      }).action,
    ).toBe("skip");
  });
});

describe("entryFrom", () => {
  it("copies the summary and the thumbnail hash", () => {
    const meta = {
      id: "d",
      name: "D",
      url: "u",
      licence: "l",
      nodes: 1,
      edges: 2,
      kernel: 3,
      core: 4,
      files: [{ file: "thumb.svg", sha256: h("t") }],
    };
    expect(entryFrom(meta, { meta: h("m") })).toEqual({
      id: "d",
      name: "D",
      url: "u",
      licence: "l",
      nodes: 1,
      edges: 2,
      kernel: 3,
      core: 4,
      thumb: h("t"),
      meta: h("m"),
    });
    expect(() => entryFrom({ ...meta, licence: undefined }, {})).toThrow(
      /licence/,
    );
    expect(() => entryFrom({ ...meta, files: [] }, {})).toThrow(/thumb\.svg/);
  });
});

describe("mergeIndex", () => {
  const previous = {
    version: "2026-12-01.1",
    dictionaries: [entry("a"), entry("b")],
  };
  const built = (id: string, over = {}) => ({
    id,
    status: "built",
    entry: entry(id, { meta: h("c"), inputKey: "k2", ...over }),
  });

  it("replaces a rebuilt entry in place and keeps the rest", () => {
    const r = mergeIndex({
      previous,
      results: [built("b"), { id: "a", status: "skipped" }],
      version: "v2",
    });
    expect(r.changed).toBe(true);
    expect(r.index.version).toBe("v2");
    expect(r.index.dictionaries.map((e: { id: string }) => e.id)).toEqual([
      "a",
      "b",
    ]);
    expect(r.index.dictionaries[1].meta).toBe(h("c"));
    expect(r.index.dictionaries[0]).toEqual(entry("a"));
    expect(r.built).toEqual(["b"]);
  });

  it("appends a new dictionary", () => {
    const r = mergeIndex({ previous, results: [built("c")], version: "v2" });
    expect(r.index.dictionaries.map((e: { id: string }) => e.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("keeps the previous entry of a failed dictionary and reports it", () => {
    const r = mergeIndex({
      previous,
      results: [{ id: "a", status: "failed" }, built("b")],
      version: "v2",
    });
    expect(r.failed).toEqual(["a"]);
    expect(r.index.dictionaries[0]).toEqual(entry("a"));
    expect(r.changed).toBe(true);
  });

  it("omits a failed dictionary that never had a build", () => {
    const r = mergeIndex({
      previous,
      results: [{ id: "z", status: "failed" }],
      version: "v2",
    });
    expect(r.failed).toEqual(["z"]);
    expect(r.changed).toBe(false);
    expect(r.index).toBe(previous);
  });

  it("is unchanged when everything was skipped or filtered", () => {
    const r = mergeIndex({
      previous,
      results: [
        { id: "a", status: "skipped" },
        { id: "b", status: "filtered" },
      ],
      version: "v2",
    });
    expect(r.changed).toBe(false);
    expect(r.index.version).toBe("2026-12-01.1");
  });

  it("records a moved fingerprint on a skipped dictionary", () => {
    const r = mergeIndex({
      previous,
      results: [
        { id: "a", status: "skipped", fingerprint: "new", sourceSha: "s1" },
      ],
      version: "v2",
    });
    expect(r.changed).toBe(true);
    expect(r.index.dictionaries[0].fingerprint).toBe("new");
  });

  it("drops an entry the matrix no longer has when every expected dictionary reported", () => {
    const results = [{ id: "a", status: "skipped" }];
    const full = mergeIndex({
      previous,
      results,
      version: "v2",
      expected: ["a"],
    });
    expect(full.changed).toBe(true);
    expect(full.index.dictionaries.map((e: { id: string }) => e.id)).toEqual([
      "a",
    ]);
  });

  it.each([
    ["no expected list", undefined, [{ id: "a", status: "skipped" }]],
    ["an empty expected list", [], [{ id: "a", status: "skipped" }]],
    ["no results at all", ["a", "b"], []],
    ["one result missing", ["a", "b"], [{ id: "a", status: "skipped" }]],
    [
      "an unexpected result",
      ["a"],
      [
        { id: "a", status: "skipped" },
        { id: "x", status: "failed" },
      ],
    ],
  ])("keeps every entry with %s", (_n, expected, results) => {
    const r = mergeIndex({ previous, results, version: "v2", expected });
    expect(r.index.dictionaries).toHaveLength(2);
    expect(r.changed).toBe(false);
  });

  it("keeps a failed dictionary on a covered run", () => {
    const r = mergeIndex({
      previous,
      results: [
        { id: "a", status: "skipped" },
        { id: "b", status: "failed" },
      ],
      version: "v2",
      expected: ["a", "b"],
    });
    expect(r.index.dictionaries).toHaveLength(2);
    expect(r.changed).toBe(false);
  });

  it("reads the ids of the real matrix", () => {
    const ids = matrixIds(readFileSync(".github/workflows/data.yml", "utf8"));
    expect(ids).toContain("webster-1913");
    expect(ids).toContain("shuowen");
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(8);
  });

  it("publishes nothing when there is no index and nothing built", () => {
    const r = mergeIndex({
      previous: null,
      results: [{ id: "a", status: "failed" }],
      version: "v1",
    });
    expect(r.changed).toBe(false);
  });

  it("starts an index when there is none, and carries old-shape entries by path", () => {
    expect(
      mergeIndex({ previous: null, results: [built("a")], version: "v1" }).index
        .dictionaries,
    ).toHaveLength(1);
    const old = {
      version: "2026-11-01.3",
      dictionaries: [
        { id: "a", name: "A" },
        { id: "b", name: "B" },
      ],
    };
    const r = mergeIndex({
      previous: old,
      results: [built("b"), { id: "a", status: "failed" }],
      version: "v2",
    });
    expect(r.index.dictionaries[0]).toEqual({
      id: "a",
      name: "A",
      path: "2026-11-01.3/a",
    });
    expect(r.index.dictionaries[1].meta).toBe(h("c"));
  });

  it("leaves an old-shape index alone when nothing built", () => {
    const old = {
      version: "2026-11-01.3",
      dictionaries: [{ id: "a", name: "A" }],
    };
    const r = mergeIndex({
      previous: old,
      results: [{ id: "a", status: "failed" }],
      version: "v2",
    });
    expect(r.changed).toBe(false);
    expect(r.index).toBe(old);
  });
});

describe("selectPrune", () => {
  const meta = (...hashes: string[]) => ({
    files: hashes.map((x) => ({ file: "f", sha256: x })),
  });
  const key = (k: string, size = 10) => ({ key: k, size });

  it("deletes unreferenced blobs and old versions, and keeps everything either index references", () => {
    const current = {
      version: "v",
      dictionaries: [entry("a", { meta: h("1") })],
    };
    const previous = {
      version: "v0",
      dictionaries: [entry("a", { meta: h("2") })],
    };
    const metas = new Map([
      [h("1"), meta(h("3"), h("4"))],
      [h("2"), meta(h("4"), h("5"))],
    ]);
    const keys = [
      key("latest.json"),
      key("previous.json"),
      ...["1", "2", "3", "4", "5"].map((c) => key(`blobs/${h(c)}`)),
      key(`blobs/${h("6")}`, 100),
      key(`blobs/${h("7")}`, 200),
      key("2026-11-01.3/a/graph.bin", 1000),
      key("2026-11-01.3/a/meta.json", 1),
    ];
    const r = selectPrune({ keys, indexes: [current, previous], metas });
    expect(r.remove.map((o: { key: string }) => o.key).sort()).toEqual(
      [
        `blobs/${h("6")}`,
        `blobs/${h("7")}`,
        "2026-11-01.3/a/graph.bin",
        "2026-11-01.3/a/meta.json",
      ].sort(),
    );
    expect(r.bytes).toBe(1301);
    expect(r.kept).toHaveLength(7);
  });

  it("keeps the versioned files of a dictionary an index still points at", () => {
    const current = {
      version: "2026-11-01.3",
      dictionaries: [{ id: "a" }, entry("b", { meta: h("1") })],
    };
    const metas = new Map([[h("1"), meta()]]);
    const keys = [
      key("2026-11-01.3/a/graph.bin"),
      key("2026-11-01.3/b/graph.bin"),
      key("2026-10-01.1/a/graph.bin"),
    ];
    const r = selectPrune({ keys, indexes: [current, null], metas });
    expect(r.remove.map((o: { key: string }) => o.key)).toEqual([
      "2026-11-01.3/b/graph.bin",
      "2026-10-01.1/a/graph.bin",
    ]);
  });

  it("never selects latest.json, previous.json or keys it does not recognise", () => {
    const current = { version: "v", dictionaries: [] };
    const keys = [
      key("latest.json"),
      key("previous.json"),
      key("notes.txt"),
      key("blobs/short"),
      key("blobs/"),
    ];
    const r = selectPrune({ keys, indexes: [current, null], metas: new Map() });
    expect(r.remove).toEqual([]);
    expect(r.unknown.map((o: { key: string }) => o.key)).toEqual([
      "notes.txt",
      "blobs/short",
      "blobs/",
    ]);
  });

  it("refuses to choose when a referenced meta is not loaded", () => {
    const current = { version: "v", dictionaries: [entry("a")] };
    expect(() =>
      selectPrune({ keys: [], indexes: [current], metas: new Map() }),
    ).toThrow(/not loaded/);
  });
});
