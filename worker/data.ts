export interface DataEnv {
  DATA: R2Bucket;
}

const IMMUTABLE = "public, max-age=31536000, immutable";
const POINTER = "public, max-age=60";
const TYPES: Record<string, string> = {
  json: "application/json",
  bin: "application/octet-stream",
};

const notFound = () =>
  Response.json(
    { error: "not found" },
    { status: 404, headers: { "cache-control": "public, max-age=60" } },
  );

const VERSION = /^\d{4}-\d{2}-\d{2}\.\d+$/;

export function dataKey(pathname: string): string | null {
  let rest: string;
  try {
    rest = decodeURIComponent(pathname.slice("/data/".length));
  } catch {
    return null;
  }
  if (rest.includes("\\")) return null;
  if (rest === "latest.json") return rest;
  const segments = rest.split("/");
  if (segments.some((s) => s === "" || s.startsWith("."))) return null;
  if (segments.length < 3 || !VERSION.test(segments[0] ?? "")) return null;
  return rest;
}

const cacheControl = (key: string) =>
  key === "latest.json" ? POINTER : IMMUTABLE;

function contentType(obj: R2Object, key: string): string {
  const stored = obj.httpMetadata?.contentType;
  if (stored) return stored;
  const ext = key.slice(key.lastIndexOf(".") + 1);
  return TYPES[ext] ?? "application/octet-stream";
}

type ByteRange = { offset: number; length: number };

function parseRange(
  header: string,
  size: number,
): ByteRange | "ignore" | "unsatisfiable" {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return "ignore";
  if (m[1] === "") {
    const n = Number(m[2]);
    if (n === 0 || size === 0) return "unsatisfiable";
    return { offset: Math.max(size - n, 0), length: Math.min(n, size) };
  }
  const start = Number(m[1]);
  if (m[2] !== "" && Number(m[2]) < start) return "ignore";
  if (start >= size) return "unsatisfiable";
  const end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  return { offset: start, length: end - start + 1 };
}

const rangeNotSatisfiable = (size: number) =>
  new Response(null, {
    status: 416,
    headers: { "content-range": `bytes */${size}` },
  });

const etags = (value: string) =>
  value.split(",").map((t) => t.trim().replace(/^W\//, ""));

function preconditionStatus(h: Headers, obj: R2Object): 200 | 304 | 412 {
  const uploaded = Math.floor(obj.uploaded.getTime() / 1000) * 1000;
  const date = (name: string) => Date.parse(h.get(name) ?? "");
  const ifMatch = h.get("if-match");
  if (ifMatch !== null && ifMatch.trim() !== "*") {
    if (!etags(ifMatch).includes(obj.httpEtag)) return 412;
  }
  const unmodifiedSince = date("if-unmodified-since");
  if (ifMatch === null && uploaded > unmodifiedSince) return 412;
  const ifNoneMatch = h.get("if-none-match");
  if (ifNoneMatch !== null) {
    const tags = etags(ifNoneMatch);
    return tags.includes("*") || tags.includes(obj.httpEtag) ? 304 : 200;
  }
  return uploaded <= date("if-modified-since") ? 304 : 200;
}

export async function handleData(
  request: Request,
  env: DataEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("method not allowed", {
      status: 405,
      headers: { allow: "GET, HEAD" },
    });
  }
  const url = new URL(request.url);
  const key = dataKey(url.pathname);
  if (!key) return notFound();

  const h = request.headers;
  const rangeHeader = h.get("range");
  const plain =
    request.method === "GET" &&
    rangeHeader === null &&
    !h.has("if-none-match") &&
    !h.has("if-modified-since") &&
    !h.has("if-match") &&
    !h.has("if-unmodified-since");
  const encoded = key.split("/").map(encodeURIComponent).join("/");
  const cacheKey = new Request(`${url.origin}/data/${encoded}`);
  if (plain) {
    const cached = await caches.default.match(cacheKey);
    if (cached) return cached;
  }

  let range: ByteRange | undefined;
  if (rangeHeader !== null) {
    const head = await env.DATA.head(key);
    if (!head) return notFound();
    const parsed = parseRange(rangeHeader, head.size);
    if (parsed === "unsatisfiable") return rangeNotSatisfiable(head.size);
    if (parsed !== "ignore") range = parsed;
  }

  let obj = await env.DATA.get(key, { onlyIf: h, range });
  if (!obj) return notFound();

  if (!("body" in obj)) {
    const status = preconditionStatus(h, obj);
    if (status === 412) return new Response(null, { status });
    if (status === 304) {
      return new Response(null, {
        status,
        headers: {
          etag: obj.httpEtag,
          "cache-control": cacheControl(key),
          "last-modified": obj.uploaded.toUTCString(),
        },
      });
    }
    obj = await env.DATA.get(key, { range });
    if (!obj || !("body" in obj)) return notFound();
  }

  const headers = new Headers({
    etag: obj.httpEtag,
    "accept-ranges": "bytes",
    "cache-control": cacheControl(key),
    "content-type": contentType(obj, key),
    "last-modified": obj.uploaded.toUTCString(),
  });
  if (range) {
    const last = range.offset + range.length - 1;
    headers.set("content-range", `bytes ${range.offset}-${last}/${obj.size}`);
  }
  headers.set("content-length", String(range ? range.length : obj.size));

  if (request.method === "HEAD") {
    await obj.body.cancel();
    return new Response(null, { status: range ? 206 : 200, headers });
  }

  const res = new Response(obj.body, { status: range ? 206 : 200, headers });
  if (plain) ctx.waitUntil(caches.default.put(cacheKey, res.clone()));
  return res;
}
