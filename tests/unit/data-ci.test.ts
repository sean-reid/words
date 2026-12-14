import { createHash } from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildResult,
  fetchSource,
  planSource,
  pruneRun,
  readResults,
  verifyBuilt,
  // @ts-expect-error plain script without types
} from "../../scripts/data-ci.mjs";
// @ts-expect-error plain script without types
import { inputKey, toolHash } from "../../scripts/data-index.mjs";

const sha = (b: Buffer | string) =>
  createHash("sha256").update(b).digest("hex");
const h = (c: string) => c.repeat(64);
const tmp = () => mkdtempSync(join(tmpdir(), "ci-"));

describe("with a source server", () => {
  let server: Server;
  let base = "";
  let hits = 0;
  let cutFirst = false;
  const encodings: (string | undefined)[] = [];
  const payload = Buffer.from("line\n".repeat(5000));
  let latest: unknown = null;

  beforeEach(async () => {
    hits = 0;
    cutFirst = false;
    encodings.length = 0;
    latest = null;
    server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url === "/data/latest.json") {
        if (latest === null) {
          res.statusCode = 404;
          return res.end();
        }
        return res.end(JSON.stringify(latest));
      }
      if (url === "/source.jsonl") {
        encodings.push(req.headers["accept-encoding"]);
        res.setHeader("etag", '"v1"');
        res.setHeader("content-length", payload.length);
        if (req.method === "HEAD") return res.end();
        hits++;
        if (cutFirst && hits === 1) {
          res.write(payload.subarray(0, 100));
          return res.destroy();
        }
        return res.end(payload);
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterEach(() => new Promise((r) => server.close(r)));

  it("downloads once, hashes the bytes, and reuses a file that still matches", async () => {
    const dest = join(tmp(), "s.jsonl");
    const url = `${base}/source.jsonl`;
    expect(await fetchSource({ url, dest })).toEqual({
      sha: sha(payload),
      downloaded: true,
    });
    expect(readFileSync(dest)).toEqual(payload);
    expect(await fetchSource({ url, dest, expectSha: sha(payload) })).toEqual({
      sha: sha(payload),
      downloaded: false,
    });
    expect(hits).toBe(1);
    const other = await fetchSource({ url, dest, expectSha: h("0") });
    expect(other.downloaded).toBe(true);
    expect(hits).toBe(2);
  });

  it("asks for the bytes as stored, on the HEAD and the download", async () => {
    const url = `${base}/source.jsonl`;
    await planSource({
      id: "d",
      url,
      dataUrl: `${base}/data`,
      tool: "t",
      only: [],
    });
    await fetchSource({ url, dest: join(tmp(), "s.jsonl") });
    expect(encodings).toEqual(["identity", "identity"]);
  });

  it("retries a cut download", async () => {
    cutFirst = true;
    const wait = vi.fn(async () => {});
    const dest = join(tmp(), "s.jsonl");
    const got = await fetchSource(
      { url: `${base}/source.jsonl`, dest },
      fetch,
      wait,
    );
    expect(got.sha).toBe(sha(payload));
    expect(wait).toHaveBeenCalledTimes(1);
  });

  it("fails after the attempts are spent", async () => {
    await expect(
      fetchSource(
        { url: `${base}/missing`, dest: join(tmp(), "x"), attempts: 2 },
        fetch,
        async () => {},
      ),
    ).rejects.toThrow(/404/);
  });

  describe("planSource", () => {
    const entryFor = (over = {}) => ({
      id: "d",
      meta: h("a"),
      inputKey: "",
      sourceSha: sha(payload),
      fingerprint: "",
      ...over,
    });
    const opts = (over = {}) => ({
      id: "d",
      url: `${base}/source.jsonl`,
      dataUrl: `${base}/data`,
      tool: "t",
      only: [],
      ...over,
    });

    it("builds everything when nothing is published", async () => {
      const plan = await planSource(opts({ sha256: sha(payload) }));
      expect(plan).toMatchObject({ action: "build", sourceSha: sha(payload) });
    });

    it("skips a pinned source with an unchanged key, without touching the source", async () => {
      const key = inputKey({
        sourceSha: sha(payload),
        tool: "t",
        id: "d",
        params: {},
      });
      latest = { version: "v", dictionaries: [entryFor({ inputKey: key })] };
      expect((await planSource(opts({ sha256: sha(payload) }))).action).toBe(
        "skip",
      );
      expect(hits).toBe(0);
      expect(
        (await planSource(opts({ sha256: sha(payload), force: true }))).action,
      ).toBe("build");
      expect(
        (await planSource(opts({ sha256: sha(payload), tool: "t2" }))).action,
      ).toBe("build");
    });

    it("skips an unpinned source whose HEAD fingerprint matches the recorded one, and downloads when it moved", async () => {
      const first = await planSource(opts());
      expect(first).toMatchObject({ action: "build", sourceSha: "" });
      expect(first.fingerprint).toMatch(/^[0-9a-f]{64}$/);
      const key = inputKey({
        sourceSha: sha(payload),
        tool: "t",
        id: "d",
        params: {},
      });
      latest = {
        version: "v",
        dictionaries: [
          entryFor({ inputKey: key, fingerprint: first.fingerprint }),
        ],
      };
      expect((await planSource(opts())).action).toBe("skip");
      latest = {
        version: "v",
        dictionaries: [entryFor({ inputKey: key, fingerprint: "old" })],
      };
      expect(await planSource(opts())).toMatchObject({
        action: "build",
        sourceSha: "",
      });
      expect(hits).toBe(0);
    });

    it("re-decides with the hash of the downloaded bytes", async () => {
      const key = inputKey({
        sourceSha: sha(payload),
        tool: "t",
        id: "d",
        params: {},
      });
      latest = {
        version: "v",
        dictionaries: [entryFor({ inputKey: key, fingerprint: "old" })],
      };
      const again = await planSource(
        opts({ sourceSha: sha(payload), fingerprint: "new" }),
      );
      expect(again).toMatchObject({ action: "skip", fingerprint: "new" });
    });

    it("answers filtered without a HEAD", async () => {
      expect((await planSource(opts({ only: ["x"] }))).action).toBe("filtered");
    });

    it("treats an old-shape entry as never built", async () => {
      latest = { version: "2026-11-01.1", dictionaries: [{ id: "d" }] };
      expect((await planSource(opts({ sha256: "s" }))).action).toBe("build");
    });
  });

  it("the plan command writes step outputs", async () => {
    const out = join(tmp(), "out");
    writeFileSync(out, "");
    const plan = join(tmp(), "plan.json");
    const { stdout } = await promisify(execFile)(
      "node",
      [
        "scripts/data-ci.mjs",
        "plan",
        "--id",
        "d",
        "--url",
        `${base}/source.jsonl`,
        "--sha256",
        "abc",
        "--out",
        plan,
      ],
      { env: { ...process.env, DATA_URL: `${base}/data`, GITHUB_OUTPUT: out } },
    );
    expect(stdout).toContain("action=build");
    expect(readFileSync(out, "utf8")).toMatch(
      /^action=build\nsource_sha=abc\nkey=[0-9a-f]{64}\nfingerprint=\n$/,
    );
    expect(JSON.parse(readFileSync(plan, "utf8")).action).toBe("build");
  });
});

describe("buildResult", () => {
  it("builds an entry from meta.json, the published hash and the plan", () => {
    const dir = tmp();
    writeFileSync(
      join(dir, "meta.json"),
      JSON.stringify({
        id: "d",
        name: "D",
        url: "u",
        licence: "l",
        nodes: 1,
        edges: 2,
        kernel: 3,
        core: 4,
        files: [{ file: "thumb.svg", sha256: h("t") }],
      }),
    );
    const r = buildResult({
      id: "d",
      status: "built",
      outDir: dir,
      published: { meta: h("m") },
      plan: { key: "k", sourceSha: "s", fingerprint: "f" },
    });
    expect(r.entry).toEqual({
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
      inputKey: "k",
      sourceSha: "s",
      fingerprint: "f",
    });
    expect(buildResult({ id: "d", status: "failed", plan: {} })).toEqual({
      id: "d",
      status: "failed",
    });
  });

  it("reads results from nested artifact folders in name order", () => {
    const root = tmp();
    for (const id of ["b", "a"]) {
      const dir = join(root, `result-${id}`);
      execFileSync("mkdir", ["-p", dir]);
      writeFileSync(join(dir, "result.json"), JSON.stringify({ id }));
    }
    expect(readResults(root).map((r: { id: string }) => r.id)).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("verifyBuilt", () => {
  const meta = {
    files: [{ sha256: h("1") }, { sha256: h("1") }, { sha256: h("2") }],
  };
  const metaBytes = Buffer.from(JSON.stringify(meta));
  const index = {
    version: "v",
    dictionaries: [{ id: "d", meta: sha(metaBytes) }],
  };
  const served = (missing: string[] = []) =>
    vi.fn(async (url: string, init?: { method?: string }) => {
      const hash = url.split("/").pop()!;
      if (missing.includes(hash)) return new Response(null, { status: 404 });
      if (init?.method === "HEAD") return new Response(null);
      return new Response(metaBytes);
    });

  it("checks the meta hash and that each distinct blob is served", async () => {
    const fetcher = served();
    await verifyBuilt(index, ["d"], { base: "http://x/data", fetcher });
    expect(
      fetcher.mock.calls.filter((c) => c[1]?.method === "HEAD"),
    ).toHaveLength(2);
  });

  it("retries a thrown network error like a bad status", async () => {
    let calls = 0;
    const fetcher = vi.fn(async (_url: string, init?: { method?: string }) => {
      if (calls++ < 2) throw new Error("socket hang up");
      if (init?.method === "HEAD") return new Response(null);
      return new Response(metaBytes);
    });
    const wait = vi.fn(async () => {});
    await verifyBuilt(index, ["d"], { base: "http://x", fetcher, wait });
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it("fails on a missing blob and on a meta that does not hash to its name", async () => {
    await expect(
      verifyBuilt(index, ["d"], {
        base: "http://x",
        fetcher: served([h("2")]),
        wait: async () => {},
      }),
    ).rejects.toThrow(/404/);
    const wrong = { version: "v", dictionaries: [{ id: "d", meta: h("9") }] };
    await expect(
      verifyBuilt(wrong, ["d"], {
        base: "http://x",
        fetcher: served(),
        wait: async () => {},
      }),
    ).rejects.toThrow(/does not hash/);
  });
});

describe("pruneRun", () => {
  function fake() {
    const objects = new Map<string, string>();
    const current = { version: "v", dictionaries: [{ id: "d", meta: h("1") }] };
    objects.set("latest.json", JSON.stringify(current));
    objects.set(
      `blobs/${h("1")}`,
      JSON.stringify({ files: [{ sha256: h("2") }] }),
    );
    objects.set(`blobs/${h("2")}`, "x");
    objects.set(`blobs/${h("3")}`, "stale");
    objects.set("2026-01-01.1/d/graph.bin", "old");
    const deleted: string[] = [];
    return {
      deleted,
      client: {
        get: async (k: string) => objects.get(k) ?? "",
        listAll: async () =>
          [...objects].map(([key, v]) => ({ key, size: v.length })),
        delete: async (k: string) => void deleted.push(k),
      },
    };
  }

  it("prints the selection and deletes nothing on a dry run", async () => {
    const { client, deleted } = fake();
    const log = vi.fn();
    const plan = await pruneRun({ client, dryRun: true, log });
    expect(deleted).toEqual([]);
    expect(plan.remove.map((o: { key: string }) => o.key).sort()).toEqual(
      [`blobs/${h("3")}`, "2026-01-01.1/d/graph.bin"].sort(),
    );
    expect(log.mock.calls.flat().join("\n")).toMatch(/2 to delete \(8 bytes\)/);
  });

  it("deletes only the selection when asked", async () => {
    const { client, deleted } = fake();
    await pruneRun({ client, dryRun: false, log: () => {} });
    expect(deleted.sort()).toEqual(
      [`blobs/${h("3")}`, "2026-01-01.1/d/graph.bin"].sort(),
    );
  });

  it("stops when latest.json is unreadable or a referenced meta is gone", async () => {
    const { client } = fake();
    await expect(
      pruneRun({
        client: { ...client, get: async () => "" },
        dryRun: false,
        log: () => {},
      }),
    ).rejects.toThrow(/latest.json/);
    await expect(
      pruneRun({
        client: {
          ...client,
          get: async (k: string) =>
            k === "latest.json"
              ? JSON.stringify({
                  version: "v",
                  dictionaries: [{ id: "d", meta: h("9") }],
                })
              : "",
        },
        dryRun: false,
        log: () => {},
      }),
    ).rejects.toThrow(/not stored/);
  });
});

it("hashes the tool tree in well under a second", () => {
  const t = Date.now();
  toolHash();
  expect(Date.now() - t).toBeLessThan(1000);
});
