import { createHash, createHmac } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain script without types
import { publishDict, remoteStore } from "../../scripts/publish-data.mjs";
import {
  deriveCredentials,
  parseList,
  r2Client,
  retryDelay,
  // @ts-expect-error plain script without types
} from "../../scripts/r2-s3.mjs";

const ID = "token-id";
const TOKEN = "token-value";
const SECRET = createHash("sha256").update(TOKEN).digest("hex");
const sha = (b: Buffer | string) =>
  createHash("sha256").update(b).digest("hex");
const hmac = (k: Buffer | string, d: string) =>
  createHmac("sha256", k).update(d).digest();

interface Stored {
  body: Buffer;
  type?: string;
  encoding?: string;
}

// Verifies the signature from the AWS Signature Version 4 specification, independently of the signer under test.
function signatureOk(
  method: string,
  url: string,
  headers: Record<string, string | string[] | undefined>,
  body: Buffer,
): boolean {
  const auth = String(headers.authorization ?? "");
  const m =
    /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/auto\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(
      auth,
    );
  if (!m || m[1] !== ID) return false;
  const [, , day, signed, signature] = m;
  const [path = "", query = ""] = url.split("?");
  const canonicalQuery = query
    .split("&")
    .filter(Boolean)
    .map((p) => (p.includes("=") ? p : `${p}=`))
    .sort()
    .join("&");
  const canonicalHeaders = signed!
    .split(";")
    .map((h) => `${h}:${String(headers[h] ?? "").trim()}\n`)
    .join("");
  const payload = String(headers["x-amz-content-sha256"]);
  if (payload !== "UNSIGNED-PAYLOAD" && payload !== sha(body)) return false;
  const canonical = [
    method,
    path,
    canonicalQuery,
    canonicalHeaders,
    signed,
    payload,
  ].join("\n");
  const stamp = String(headers["x-amz-date"]);
  const scope = `${day}/auto/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha(canonical)].join("\n");
  const key = hmac(
    hmac(hmac(hmac(`AWS4${SECRET}`, day!), "auto"), "s3"),
    "aws4_request",
  );
  return createHmac("sha256", key).update(toSign).digest("hex") === signature;
}

describe("R2 over S3", () => {
  let server: Server;
  let endpoint = "";
  const objects = new Map<string, Stored>();
  const log: string[] = [];
  let active = 0;
  let peak = 0;
  let delayMs = 0;
  let failures: { status: number; retryAfter?: string }[] = [];
  let unsigned = 0;

  beforeEach(async () => {
    objects.clear();
    log.length = 0;
    peak = active = unsigned = 0;
    delayMs = 0;
    failures = [];
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", async () => {
        active++;
        peak = Math.max(peak, active);
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        const body = Buffer.concat(chunks);
        const url = req.url ?? "";
        const respond = (status: number, text = "", h = {}) => {
          active--;
          res.writeHead(status, h);
          res.end(text);
        };
        if (!signatureOk(req.method ?? "", url, req.headers, body)) {
          unsigned++;
          return respond(
            403,
            "<Error><Code>SignatureDoesNotMatch</Code></Error>",
          );
        }
        const fail = failures.shift();
        if (fail) {
          return respond(
            fail.status,
            "slow down",
            fail.retryAfter ? { "retry-after": fail.retryAfter } : {},
          );
        }
        const [path = "", query = ""] = url.split("?");
        const key = decodeURIComponent(path).replace(/^\/words\/?/, "");
        log.push(`${req.method} ${key || `?${query}`}`);
        if (req.method === "PUT") {
          objects.set(key, {
            body,
            type: req.headers["content-type"],
            encoding: req.headers["content-encoding"] as string | undefined,
          });
          return respond(200);
        }
        if (req.method === "DELETE") {
          objects.delete(key);
          return respond(204);
        }
        if (key === "") {
          const q = new URLSearchParams(query);
          const prefix = q.get("prefix") ?? "";
          const max = Number(q.get("max-keys"));
          const after = q.get("continuation-token") ?? "";
          const all = [...objects.keys()]
            .filter((k) => k.startsWith(prefix) && k > after)
            .sort();
          const page = all.slice(0, max);
          const more = all.length > max;
          return respond(
            200,
            `<ListBucketResult><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${page.at(-1)}</NextContinuationToken>` : ""}${page.map((k) => `<Contents><Key>${k}</Key><Size>${objects.get(k)!.body.length}</Size></Contents>`).join("")}</ListBucketResult>`,
          );
        }
        const found = objects.get(key);
        return found ? respond(200, found.body.toString()) : respond(404);
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterEach(() => new Promise((r) => server.close(r)));

  const client = (
    wait: (ms: number) => Promise<void> = async () => {},
    secretAccessKey = SECRET,
  ) =>
    r2Client({
      accountId: "acct",
      bucket: "words",
      endpoint,
      credentials: { accessKeyId: ID, secretAccessKey },
      wait,
      log: () => {},
    });
  const file = (text: string) => {
    const path = join(mkdtempSync(join(tmpdir(), "s3-")), "f");
    writeFileSync(path, text);
    return path;
  };

  it("signs a put, stores the type and encoding, and reads it back", async () => {
    await client().put("blobs/ab", file("hello"), "image/svg+xml", "gzip");
    expect(unsigned).toBe(0);
    expect(objects.get("blobs/ab")).toMatchObject({
      type: "image/svg+xml",
      encoding: "gzip",
    });
    expect(await client().getText("blobs/ab")).toBe("hello");
    expect(await client().getText("blobs/none")).toBe("");
  });

  it("names a missing R2 permission on a 403 and does not retry", async () => {
    const wait = vi.fn(async () => {});
    failures = [{ status: 403 }];
    await expect(
      client(wait).put("blobs/ab", file("x"), "application/json"),
    ).rejects.toThrow(/403.*lacks R2 object read and write permission/);
    expect(wait).not.toHaveBeenCalled();
  });

  it("puts the S3 error code in the 403 message", async () => {
    await expect(
      client(async () => {}, "wrong").put(
        "blobs/ab",
        file("x"),
        "application/json",
      ),
    ).rejects.toThrow(/403 SignatureDoesNotMatch.*runner clock/);
  });

  it("retries a 429 after the Retry-After seconds, then a 503 with backoff", async () => {
    failures = [
      { status: 429, retryAfter: "7" },
      { status: 503 },
      { status: 503 },
    ];
    const waits: number[] = [];
    await client(async (ms: number) => void waits.push(ms)).put(
      "blobs/ab",
      file("x"),
      "application/json",
    );
    expect(waits).toEqual([7000, 1000, 2000]);
    expect(objects.has("blobs/ab")).toBe(true);
  });

  it("gives up after repeated 503s", async () => {
    failures = Array.from({ length: 10 }, () => ({ status: 503 }));
    await expect(
      client().put("blobs/ab", file("x"), "application/json"),
    ).rejects.toThrow(/503/);
  });

  it("lists by prefix across pages", async () => {
    for (let i = 0; i < 5; i++)
      objects.set(`blobs/ab${i}`, { body: Buffer.from("x") });
    objects.set("other/x", { body: Buffer.from("x") });
    const keys = await client().listObjects("blobs/");
    expect(keys.map((o: { key: string }) => o.key)).toEqual(
      [0, 1, 2, 3, 4].map((i) => `blobs/ab${i}`),
    );
  });

  it("finds existing blobs with one list per two-character prefix", async () => {
    const have = [
      "aa".padEnd(64, "1"),
      "aa".padEnd(64, "2"),
      "bb".padEnd(64, "3"),
    ];
    for (const h of have) objects.set(`blobs/${h}`, { body: Buffer.from("x") });
    const want = [...have, "aa".padEnd(64, "9"), "cc".padEnd(64, "4")];
    const found = await client().existing(want);
    expect([...found].sort()).toEqual([...have].sort());
    expect(log.filter((l) => l.startsWith("GET ?"))).toHaveLength(3);
  });

  describe("publishing a dictionary", () => {
    const env = () => ({
      CLOUDFLARE_ACCOUNT_ID: "acct",
      R2_ACCESS_KEY_ID: ID,
      R2_SECRET_ACCESS_KEY: SECRET,
      R2_ENDPOINT: endpoint,
    });
    function dictionary(shards: number) {
      const dir = mkdtempSync(join(tmpdir(), "dict-"));
      const files = [];
      const names = [
        "graph.bin",
        ...Array.from({ length: shards }, (_, i) => `d${i}.bin`),
      ];
      for (const [i, name] of names.entries()) {
        const body = Buffer.from(`${name} ${i} `.repeat(50));
        writeFileSync(join(dir, name), body);
        files.push({ file: name, bytes: body.length, sha256: sha(body) });
      }
      writeFileSync(
        join(dir, "meta.json"),
        JSON.stringify({ id: "demo", files }),
      );
      return dir;
    }

    it("uploads blobs in parallel under the cap, meta.json last, and a repeat uploads nothing", async () => {
      const dir = dictionary(120);
      delayMs = 3;
      const store = await remoteStore(env());
      const first = await publishDict(
        dir,
        "demo",
        {},
        store.put,
        store.existing,
      );
      expect(first.uploaded).toBe(122);
      expect(peak).toBeGreaterThan(8);
      expect(peak).toBeLessThanOrEqual(32);
      const puts = log.filter((l) => l.startsWith("PUT "));
      expect(puts.at(-1)).toBe(`PUT blobs/${first.meta}`);
      expect(unsigned).toBe(0);
      expect(objects.get(`blobs/${first.meta}`)?.encoding).toBeUndefined();
      expect(
        [...objects.values()].filter((o) => o.encoding === "gzip").length,
      ).toBeGreaterThan(100);

      log.length = 0;
      const again = await publishDict(
        dir,
        "demo",
        {},
        store.put,
        store.existing,
      );
      expect(again).toMatchObject({ uploaded: 0, reused: 122 });
      expect(log.some((l) => l.startsWith("PUT "))).toBe(false);
    });

    it("never puts meta.json when a blob fails for good", async () => {
      const dir = dictionary(10);
      failures = Array.from({ length: 200 }, () => ({ status: 400 }));
      const store = await remoteStore(env());
      await expect(
        publishDict(dir, "demo", {}, store.put, store.existing),
      ).rejects.toThrow(/400/);
      expect(objects.size).toBe(0);
    });
  });
});

describe("deriveCredentials", () => {
  const ok = (id: string) =>
    new Response(JSON.stringify({ success: true, result: { id } }));
  const bad = () =>
    new Response(JSON.stringify({ success: false }), { status: 401 });

  it("uses the token id and the SHA-256 of the token", async () => {
    const fetcher = vi.fn(async () => ok("abc"));
    const got = await deriveCredentials("tok", "acct", {}, fetcher);
    expect(got).toEqual({ accessKeyId: "abc", secretAccessKey: sha("tok") });
    expect(fetcher.mock.calls[0]).toEqual([
      "https://api.cloudflare.com/client/v4/user/tokens/verify",
      { headers: { authorization: "Bearer tok" } },
    ]);
  });

  it("falls back to the account verify endpoint for an account token", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(bad())
      .mockResolvedValueOnce(ok("xyz"));
    const got = await deriveCredentials("tok", "acct", {}, fetcher);
    expect(got.accessKeyId).toBe("xyz");
    expect(fetcher.mock.calls[1]?.[0]).toBe(
      "https://api.cloudflare.com/client/v4/accounts/acct/tokens/verify",
    );
  });

  it("prefers explicit S3 keys and fails without a token", async () => {
    const fetcher = vi.fn();
    expect(
      await deriveCredentials(
        "tok",
        "a",
        { R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s" },
        fetcher,
      ),
    ).toEqual({ accessKeyId: "k", secretAccessKey: "s" });
    expect(fetcher).not.toHaveBeenCalled();
    await expect(deriveCredentials("", "a", {}, fetcher)).rejects.toThrow(
      /not set/,
    );
    await expect(
      deriveCredentials("tok", "a", {}, async () => bad()),
    ).rejects.toThrow(/could not resolve/);
  });
});

describe("retryDelay and parseList", () => {
  it("honours seconds and dates, caps them, and backs off exponentially", () => {
    expect(retryDelay(1, "3")).toBe(3000);
    expect(retryDelay(1, "9999")).toBe(120_000);
    expect(retryDelay(1, new Date(10_000).toUTCString(), 4000)).toBe(6000);
    expect([1, 2, 3, 4].map((a) => retryDelay(a))).toEqual([
      500, 1000, 2000, 4000,
    ]);
  });

  it("reads keys and sizes and the continuation token", () => {
    const xml =
      "<R><IsTruncated>true</IsTruncated><NextContinuationToken>t&amp;1</NextContinuationToken><Contents><Key>a/b</Key><Size>5</Size></Contents></R>";
    expect(parseList(xml)).toEqual({
      keys: [{ key: "a/b", size: 5 }],
      next: "t&1",
    });
  });
});
