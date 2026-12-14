import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import {
  byteGate,
  publishDict,
  publishIndex,
  // @ts-expect-error plain script without types
} from "../../scripts/publish-data.mjs";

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

function withShards(count: number) {
  const dir = fixture();
  const listing = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
  mkdirSync(join(dir, "defs"), { recursive: true });
  for (let i = 0; i < count; i++) {
    const name = `defs/${String(i).padStart(3, "0")}.bin`;
    const bytes = Buffer.from(`shard ${i} `.repeat(200));
    writeFileSync(join(dir, name), bytes);
    listing.files.push({ file: name, bytes: bytes.length, sha256: sha(bytes) });
  }
  writeFileSync(join(dir, "meta.json"), JSON.stringify(listing));
  return { dir, listing };
}

describe("publishDict", () => {
  it("stores each file and meta.json under the hash of its bytes, meta.json last", async () => {
    const dir = fixture();
    const put = vi.fn();
    const stats = await publishDict(dir, "demo", {}, put);
    const metaHash = sha(readFileSync(join(dir, "meta.json")));
    expect(put.mock.calls.map((c) => c[0])).toEqual([
      `blobs/${sha(Buffer.from("graph bytes"))}`,
      `blobs/${metaHash}`,
    ]);
    expect(put.mock.calls[0]?.[2]).toBe("application/octet-stream");
    expect(put.mock.calls[1]?.[2]).toBe("application/json");
    expect(stats).toMatchObject({ meta: metaHash, uploaded: 2, reused: 0 });
  });

  it("skips blobs the store already has, and stores a shared file once", async () => {
    const { dir, listing } = withShards(3);
    const same = Buffer.from("shard 0 ".repeat(200));
    listing.files.push({
      file: "defs/copy.bin",
      bytes: same.length,
      sha256: sha(same),
    });
    writeFileSync(join(dir, "defs", "copy.bin"), same);
    writeFileSync(join(dir, "meta.json"), JSON.stringify(listing));
    const have = sha(Buffer.from("shard 1 ".repeat(200)));
    const put = vi.fn();
    const existing = vi.fn(async () => new Set([have]));
    const stats = await publishDict(dir, "demo", {}, put, existing);
    const keys = put.mock.calls.map((c) => c[0]);
    expect(keys).not.toContain(`blobs/${have}`);
    expect(keys.filter((k) => k === `blobs/${sha(same)}`)).toHaveLength(1);
    expect(stats.reused).toBe(1);
    expect(stats.uploaded).toBe(4);
  });

  it("uploads nothing when the meta blob and every file are present", async () => {
    const dir = fixture();
    const put = vi.fn();
    const all = [
      sha(Buffer.from("graph bytes")),
      sha(readFileSync(join(dir, "meta.json"))),
    ];
    const stats = await publishDict(
      dir,
      "demo",
      {},
      put,
      async () => new Set(all),
    );
    expect(put).not.toHaveBeenCalled();
    expect(stats.uploaded).toBe(0);
  });

  it("gzips a compressible .bin and passes the encoding to put", async () => {
    const dir = mkdtempSync(join(tmpdir(), "publish-"));
    const raw = Buffer.alloc(4096, 7);
    writeFileSync(join(dir, "graph.bin"), raw);
    writeFileSync(
      join(dir, "meta.json"),
      JSON.stringify({
        id: "demo",
        files: [{ file: "graph.bin", bytes: raw.length, sha256: sha(raw) }],
      }),
    );
    const seen: { key: string; body: Buffer; encoding?: string }[] = [];
    const put = vi.fn(async (key, file, _type, _opts, encoding) => {
      seen.push({ key, body: readFileSync(file), encoding });
    });
    await publishDict(dir, "demo", {}, put);
    const [bin, meta] = seen;
    expect(bin?.key).toBe(`blobs/${sha(raw)}`);
    expect(bin?.encoding).toBe("gzip");
    expect(bin!.body.length).toBeLessThan(raw.length);
    expect(sha(gunzipSync(bin!.body))).toBe(sha(raw));
    expect(meta?.encoding).toBeUndefined();
    expect(existsSync(put.mock.calls[0]?.[1])).toBe(false);
  });

  it("uploads a .bin as is when gzip does not shrink it", async () => {
    const seen: { body: Buffer; encoding?: string }[] = [];
    const put = vi.fn(async (_key, file, _type, _opts, encoding) => {
      seen.push({ body: readFileSync(file), encoding });
    });
    await publishDict(fixture(), "demo", {}, put);
    expect(seen[0]?.encoding).toBeUndefined();
    expect(seen[0]?.body.toString()).toBe("graph bytes");
  });

  it("checks the sha256 of the decoded bytes before compressing", async () => {
    const put = vi.fn();
    await expect(
      publishDict(fixture({}, { sha256: "0".repeat(64) }), "demo", {}, put),
    ).rejects.toThrow(/sha256/);
    expect(put).not.toHaveBeenCalled();
  });

  it("uploads an svg as image/svg+xml", async () => {
    const dir = fixture();
    const svg = Buffer.from("<svg/>");
    writeFileSync(join(dir, "thumb.svg"), svg);
    const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
    meta.files.push({ file: "thumb.svg", bytes: svg.length, sha256: sha(svg) });
    writeFileSync(join(dir, "meta.json"), JSON.stringify(meta));
    const put = vi.fn();
    await publishDict(dir, "demo", {}, put);
    const call = put.mock.calls.find((c) => c[0] === `blobs/${sha(svg)}`);
    expect(call?.[2]).toBe("image/svg+xml");
  });

  it("uploads shards gzipped, overlapping remotely up to the cap and one at a time locally", async () => {
    const { dir } = withShards(100);
    let active = 0;
    let peak = 0;
    const keys: string[] = [];
    const put = vi.fn(async (key) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 2));
      keys.push(key);
      active--;
    });
    await publishDict(dir, "demo", {}, put);
    expect(keys).toHaveLength(102);
    expect(keys.at(-1)).toBe(
      `blobs/${sha(readFileSync(join(dir, "meta.json")))}`,
    );
    expect(peak).toBeGreaterThan(8);
    expect(peak).toBeLessThanOrEqual(32);
    peak = 0;
    await publishDict(dir, "demo", { local: true }, put);
    expect(peak).toBe(1);
  });

  it("stops queueing after a failure, waits for uploads in flight, and never uploads meta.json", async () => {
    const { dir } = withShards(200);
    const metaKey = `blobs/${sha(readFileSync(join(dir, "meta.json")))}`;
    const first = `blobs/${sha(Buffer.from("shard 40 ".repeat(200)))}`;
    const started: string[] = [];
    let settled = 0;
    const put = vi.fn(async (key: string) => {
      started.push(key);
      await new Promise((r) => setTimeout(r, key === first ? 5 : 30));
      settled++;
      if (key === first) throw new Error("first in time");
    });
    await expect(publishDict(dir, "demo", {}, put)).rejects.toThrow(
      "first in time",
    );
    expect(started.length).toBeLessThan(202);
    expect(started).not.toContain(metaKey);
    expect(settled).toBe(started.length);
  });

  const bad: [string, () => string, string][] = [
    ["a wrong sha256", () => fixture({}, { sha256: "0".repeat(64) }), "demo"],
    ["a wrong size", () => fixture({}, { bytes: 3 }), "demo"],
    ["an id mismatch", () => fixture(), "other"],
  ];
  it.each(bad)("rejects %s before any put", async (_n, make, id) => {
    const put = vi.fn();
    await expect(publishDict(make(), id, {}, put)).rejects.toThrow();
    expect(put).not.toHaveBeenCalled();
  });
});

describe("byteGate", () => {
  it("holds the bytes in flight under the cap and lets an oversize job run alone", async () => {
    const gate = byteGate(100);
    let held = 0;
    let peak = 0;
    const run = (size: number) =>
      gate(size, async () => {
        held += size;
        peak = Math.max(peak, held);
        await new Promise((r) => setTimeout(r, 3));
        held -= size;
      });
    await Promise.all([
      ...Array.from({ length: 12 }, () => run(40)),
      run(250),
      run(40),
    ]);
    expect(peak).toBe(250);
    held = 0;
    peak = 0;
    await Promise.all(Array.from({ length: 12 }, () => run(40)));
    expect(peak).toBe(80);
  });

  it("holds the file bytes in flight under the cap", async () => {
    const { dir, listing } = withShards(40);
    const cap = 5000;
    const sizes = new Map<string, number>(
      listing.files.map((f: { sha256: string; bytes: number }) => [
        `blobs/${f.sha256}`,
        f.bytes,
      ]),
    );
    sizes.set(
      `blobs/${sha(readFileSync(join(dir, "meta.json")))}`,
      readFileSync(join(dir, "meta.json")).length,
    );
    const largest = Math.max(...sizes.values());
    let held = 0;
    let peak = 0;
    let most = 0;
    let active = 0;
    const put = vi.fn(async (key: string) => {
      const size = sizes.get(key)!;
      held += size;
      active++;
      peak = Math.max(peak, held);
      most = Math.max(most, active);
      await new Promise((r) => setTimeout(r, 3));
      held -= size;
      active--;
    });
    await publishDict(dir, "demo", { maxBytes: cap }, put);
    expect(put).toHaveBeenCalledTimes(sizes.size);
    expect(peak).toBeLessThanOrEqual(Math.max(cap, largest));
    expect(most).toBeGreaterThan(1);
    expect(peak).toBeGreaterThan(largest);
  });

  it("fails when a file changes between the check and its upload", async () => {
    const dir = fixture();
    const put = vi.fn();
    const existing = async () => {
      writeFileSync(join(dir, "graph.bin"), "tampered!!");
      return new Set<string>();
    };
    await expect(publishDict(dir, "demo", {}, put, existing)).rejects.toThrow(
      /changed on disk/,
    );
    expect(put).not.toHaveBeenCalled();
  });
});

describe("publishIndex", () => {
  it("puts previous.json, then latest.json", async () => {
    const put = vi.fn();
    await publishIndex("/x/latest.json", "/x/previous.json", {}, put);
    expect(put.mock.calls.map((c) => c[0])).toEqual([
      "previous.json",
      "latest.json",
    ]);
    expect(put.mock.calls.every((c) => c[2] === "application/json")).toBe(true);
  });

  it("puts only latest.json when there is no previous", async () => {
    const put = vi.fn();
    await publishIndex("/x/latest.json", undefined, {}, put);
    expect(put.mock.calls.map((c) => c[0])).toEqual(["latest.json"]);
  });
});
