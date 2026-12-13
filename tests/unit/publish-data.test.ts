import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
// @ts-expect-error plain script without types
import { publishDict, publishLatest } from "../../scripts/publish-data.mjs";

const VERSION = "2026-12-12.7";
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function fixture(
  patch: Record<string, unknown> = {},
  fileMeta: Record<string, unknown> = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "publish-"));
  const bytes = Buffer.from("graph bytes");
  writeFileSync(join(dir, "graph.bin"), bytes);
  const meta = {
    id: "demo",
    name: "Demo",
    url: "https://example.org/",
    licence: "MIT",
    nodes: 3,
    edges: 2,
    kernel: 1,
    core: 1,
    files: [
      {
        file: "graph.bin",
        bytes: bytes.length,
        sha256: sha(bytes),
        ...fileMeta,
      },
    ],
    ...patch,
  };
  writeFileSync(join(dir, "meta.json"), JSON.stringify(meta));
  return dir;
}

describe("publishDict", () => {
  it("uploads each file and meta.json under the version", async () => {
    const put = vi.fn();
    await publishDict(fixture(), "demo", VERSION, {}, put);
    expect(put.mock.calls.map((c) => c[0])).toEqual([
      `${VERSION}/demo/graph.bin`,
      `${VERSION}/demo/meta.json`,
    ]);
    expect(put.mock.calls[0]?.[2]).toBe("application/octet-stream");
    expect(put.mock.calls[1]?.[2]).toBe("application/json");
  });

  it("uploads an svg as image/svg+xml", async () => {
    const dir = fixture();
    const svg = Buffer.from("<svg/>");
    writeFileSync(join(dir, "thumb.svg"), svg);
    const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
    meta.files.push({ file: "thumb.svg", bytes: svg.length, sha256: sha(svg) });
    writeFileSync(join(dir, "meta.json"), JSON.stringify(meta));
    const put = vi.fn();
    await publishDict(dir, "demo", VERSION, {}, put);
    const call = put.mock.calls.find((c) => c[0].endsWith("thumb.svg"));
    expect(call?.[2]).toBe("image/svg+xml");
  });

  const bad: [string, () => string, string, string][] = [
    [
      "a wrong sha256",
      () => fixture({}, { sha256: "0".repeat(64) }),
      "demo",
      VERSION,
    ],
    ["a wrong size", () => fixture({}, { bytes: 3 }), "demo", VERSION],
    ["a bad version", () => fixture(), "demo", "2026-12-12"],
    ["an id mismatch", () => fixture(), "other", VERSION],
  ];
  it.each(bad)("rejects %s before any put", async (_n, make, id, version) => {
    const put = vi.fn();
    await expect(publishDict(make(), id, version, {}, put)).rejects.toThrow();
    expect(put).not.toHaveBeenCalled();
  });
});

describe("publishLatest", () => {
  function metaDir(patch: Record<string, unknown> = {}) {
    const root = mkdtempSync(join(tmpdir(), "latest-"));
    mkdirSync(join(root, "demo"));
    const meta = readFileSync(join(fixture(patch), "meta.json"));
    writeFileSync(join(root, "demo", "meta.json"), meta);
    return root;
  }

  it("writes the summary of every dictionary", async () => {
    const put = vi.fn();
    await publishLatest(VERSION, metaDir(), ["demo"], {}, put);
    expect(put.mock.calls[0]?.[0]).toBe("latest.json");
    const body = JSON.parse(readFileSync(put.mock.calls[0]?.[1], "utf8"));
    expect(body).toEqual({
      version: VERSION,
      dictionaries: [
        {
          id: "demo",
          name: "Demo",
          url: "https://example.org/",
          licence: "MIT",
          nodes: 3,
          edges: 2,
          kernel: 1,
          core: 1,
        },
      ],
    });
  });

  it("rejects a meta.json missing a summary field before any put", async () => {
    const put = vi.fn();
    await expect(
      publishLatest(
        VERSION,
        metaDir({ licence: undefined }),
        ["demo"],
        {},
        put,
      ),
    ).rejects.toThrow(/licence/);
    expect(put).not.toHaveBeenCalled();
  });
});
