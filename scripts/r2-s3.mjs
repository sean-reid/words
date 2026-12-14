import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { AwsClient } from "aws4fetch";

const API = "https://api.cloudflare.com/client/v4";
const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const ATTEMPTS = 6;
const PAGE = 1000;

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class R2Error extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function retryDelay(attempt, retryAfter, now = Date.now()) {
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) return Math.min(seconds, 120) * 1000;
    const at = Date.parse(retryAfter);
    if (!Number.isNaN(at)) return Math.min(Math.max(at - now, 0), 120_000);
  }
  return Math.min(500 * 2 ** (attempt - 1), 30_000);
}

// The S3 key pair of an API token is the token's id and the SHA-256 of its value
// (https://developers.cloudflare.com/r2/api/tokens/).
export async function deriveCredentials(
  token,
  accountId,
  env = process.env,
  fetcher = fetch,
) {
  if (env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY) {
    return {
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    };
  }
  if (!token) throw new R2Error("CLOUDFLARE_API_TOKEN is not set");
  const endpoints = [`${API}/user/tokens/verify`];
  if (accountId) endpoints.push(`${API}/accounts/${accountId}/tokens/verify`);
  for (const url of endpoints) {
    const res = await fetcher(url, {
      headers: { authorization: `Bearer ${token}` },
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body?.success && body.result?.id) {
      return { accessKeyId: body.result.id, secretAccessKey: sha256(token) };
    }
  }
  throw new R2Error("could not resolve the id of CLOUDFLARE_API_TOKEN");
}

const decode = (s) =>
  s
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");

export function parseList(xml) {
  const keys = [...xml.matchAll(/<Contents>(.*?)<\/Contents>/gs)].map((m) => ({
    key: decode(/<Key>([^<]*)<\/Key>/.exec(m[1])?.[1] ?? ""),
    size: Number(/<Size>(\d+)<\/Size>/.exec(m[1])?.[1] ?? 0),
  }));
  const next = /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(
    xml,
  );
  const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
  return { keys, next: truncated && next ? decode(next[1]) : null };
}

const encodeKey = (key) => key.split("/").map(encodeURIComponent).join("/");

export function r2Client({
  accountId,
  bucket,
  credentials,
  endpoint = `https://${accountId}.r2.cloudflarestorage.com`,
  wait = sleep,
  log = console.error,
}) {
  const aws = new AwsClient({
    ...credentials,
    service: "s3",
    region: "auto",
    retries: 0,
  });

  async function send(label, url, init) {
    for (let attempt = 1; ; attempt++) {
      let res;
      try {
        res = await aws.fetch(url, init);
      } catch (e) {
        if (attempt === ATTEMPTS) {
          throw new R2Error(`${label} failed: ${e.message}`);
        }
        await wait(retryDelay(attempt));
        continue;
      }
      if (res.ok) return res;
      const detail = await res.text().catch(() => "");
      if (res.status === 403) {
        const code = /<Code>([^<]*)<\/Code>/.exec(detail)?.[1] ?? "";
        const hint =
          code && code !== "AccessDenied"
            ? "check the derived credentials and the runner clock"
            : "CLOUDFLARE_API_TOKEN lacks R2 object read and write permission for this bucket";
        throw new R2Error(
          `${label} was refused (403 ${code || "no code"}): ${hint}`,
          403,
        );
      }
      if (!RETRYABLE.has(res.status) || attempt === ATTEMPTS) {
        throw new R2Error(
          `${label} failed with ${res.status} ${detail.slice(0, 200)}`,
          res.status,
        );
      }
      const delay = retryDelay(attempt, res.headers.get("retry-after"));
      log(`${label}: ${res.status}, retrying in ${delay} ms`);
      await wait(delay);
    }
  }

  const objectUrl = (key) => `${endpoint}/${bucket}/${encodeKey(key)}`;

  return {
    async put(key, file, type, encoding) {
      const headers = { "content-type": type };
      if (encoding) headers["content-encoding"] = encoding;
      await send(`put ${key}`, objectUrl(key), {
        method: "PUT",
        headers,
        body: readFileSync(file),
      });
    },
    async getText(key) {
      try {
        return await (
          await send(`get ${key}`, objectUrl(key), { method: "GET" })
        ).text();
      } catch (e) {
        if (e.status === 404) return "";
        throw e;
      }
    },
    async delete(key) {
      await send(`delete ${key}`, objectUrl(key), { method: "DELETE" });
    },
    async listObjects(prefix) {
      const keys = [];
      let token = null;
      do {
        const q = new URLSearchParams({
          "list-type": "2",
          prefix,
          "max-keys": String(PAGE),
        });
        if (token) q.set("continuation-token", token);
        const res = await send(`list ${prefix}`, `${endpoint}/${bucket}?${q}`, {
          method: "GET",
        });
        const page = parseList(await res.text());
        keys.push(...page.keys);
        token = page.next;
      } while (token);
      return keys;
    },
    async existing(hashes, width = 16) {
      const groups = new Map();
      for (const h of hashes) {
        const p = h.slice(0, 2);
        groups.set(p, [...(groups.get(p) ?? []), h]);
      }
      const found = new Set();
      const queue = [...groups];
      const worker = async () => {
        for (let g = queue.shift(); g; g = queue.shift()) {
          const have = new Set(
            (await this.listObjects(`blobs/${g[0]}`)).map((o) => o.key),
          );
          for (const h of g[1]) if (have.has(`blobs/${h}`)) found.add(h);
        }
      };
      await Promise.all(Array.from({ length: width }, worker));
      return found;
    },
  };
}
