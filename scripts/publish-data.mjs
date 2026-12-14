import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { deriveCredentials, r2Client } from "./r2-s3.mjs";

const BUCKET = "words";
const ATTEMPTS = 3;
const MAX_BYTES = 300 * 1024 * 1024;
const MAX_IN_FLIGHT = 512 * 1024 * 1024;
const TYPES = {
  ".json": "application/json",
  ".bin": "application/octet-stream",
  ".svg": "image/svg+xml",
};

const usage = `usage:
  publish-data.mjs dict <dir> <id> [--result <file>] [--local] [--persist-to <dir>]
  publish-data.mjs index <latest.json> [<previous.json>] [--local] [--persist-to <dir>]`;

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const typeOf = (name) =>
  TYPES[name.slice(name.lastIndexOf("."))] ?? "application/octet-stream";
const readMeta = (dir) =>
  JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));

const gzipped = (name) => name.endsWith(".bin");

const run = (cmd, args) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: "inherit" });
    child.on("error", () => resolve(1));
    child.on("close", (code) => resolve(code ?? 1));
  });

export async function wranglerPut(key, file, type, opts, encoding) {
  const args = ["wrangler", "r2", "object", "put", `${BUCKET}/${key}`];
  args.push("--file", file, "--content-type", type, "--force");
  if (encoding) args.push("--content-encoding", encoding);
  args.push(opts.local ? "--local" : "--remote");
  if (opts.persist) args.push("--persist-to", opts.persist);
  for (let attempt = 1; ; attempt++) {
    if ((await run("npx", args)) === 0) return;
    if (attempt === ATTEMPTS)
      throw new Error(`upload of ${key} failed after ${ATTEMPTS} attempts`);
    console.error(`upload of ${key} failed, retrying`);
    await sleep(5000 * 2 ** (attempt - 1));
  }
}

const WIDTH = Number(process.env.R2_CONCURRENCY) || 32;

export async function pool(items, width, fn) {
  const queue = [...items];
  const results = [];
  let failure;
  const worker = async () => {
    for (let item = queue.shift(); item && !failure; item = queue.shift()) {
      try {
        results.push(await fn(item));
      } catch (e) {
        failure ??= { error: e };
      }
    }
  };
  await Promise.all(Array.from({ length: width }, worker));
  if (failure) throw failure.error;
  return results;
}

// Admits an upload when its size fits under the cap; one over the cap runs alone.
export function byteGate(cap) {
  let held = 0;
  const waiting = [];
  const admit = () => {
    while (waiting.length > 0) {
      const next = waiting[0];
      if (held > 0 && held + next.size > cap) return;
      waiting.shift();
      held += next.size;
      next.go();
    }
  };
  return async (size, fn) => {
    await new Promise((go) => {
      waiting.push({ size, go });
      admit();
    });
    try {
      return await fn();
    } finally {
      held -= size;
      admit();
    }
  };
}

export async function publishDict(
  dir,
  id,
  opts = {},
  put = wranglerPut,
  existing = async () => new Set(),
) {
  const meta = readMeta(dir);
  if (meta.id !== id) throw new Error(`meta.json is for ${meta.id}, not ${id}`);
  if (!Array.isArray(meta.files) || meta.files.length === 0) {
    throw new Error("meta.json lists no files");
  }
  const blobs = new Map();
  for (const f of meta.files) {
    const path = join(dir, f.file);
    const bytes = readFileSync(path);
    if (bytes.length !== f.bytes) {
      throw new Error(
        `${f.file} is ${bytes.length} bytes, meta says ${f.bytes}`,
      );
    }
    if (bytes.length > MAX_BYTES) {
      throw new Error(
        `${f.file} is ${bytes.length} bytes, over the ${MAX_BYTES} byte put limit`,
      );
    }
    const got = sha256(bytes);
    if (got !== f.sha256)
      throw new Error(
        `${f.file} sha256 ${got} does not match meta ${f.sha256}`,
      );
    if (!blobs.has(got)) {
      blobs.set(got, { name: f.file, path, size: bytes.length });
    }
  }
  const metaBytes = readFileSync(join(dir, "meta.json"));
  const metaHash = sha256(metaBytes);
  const scratch = mkdtempSync(join(tmpdir(), "publish-"));
  const stats = { meta: metaHash, uploaded: 0, reused: 0, bytes: 0 };
  const gate = byteGate(
    opts.maxBytes ?? (Number(process.env.R2_MAX_BYTES) || MAX_IN_FLIGHT),
  );
  const upload = (hash, u) => gate(u.size, () => send(hash, u));
  const send = async (hash, u) => {
    let { path } = u;
    let size = u.size;
    let encoding;
    const bytes = readFileSync(path);
    if (sha256(bytes) !== hash) {
      throw new Error(`${u.name} changed on disk after it was checked`);
    }
    if (gzipped(u.name)) {
      const packed = gzipSync(bytes, { level: 9 });
      if (packed.length < size) {
        path = join(scratch, hash);
        writeFileSync(path, packed);
        size = packed.length;
        encoding = "gzip";
      }
    }
    console.log(
      `uploading blobs/${hash} ${u.name} (${size} bytes${encoding ? `, ${encoding}` : ""})`,
    );
    await put(`blobs/${hash}`, path, typeOf(u.name), opts, encoding);
    stats.uploaded++;
    stats.bytes += size;
  };
  try {
    const present = await existing([...blobs.keys(), metaHash]);
    stats.reused = [...blobs.keys()].filter((h) => present.has(h)).length;
    const missing = [...blobs].filter(([hash]) => !present.has(hash));
    await pool(missing, opts.local ? 1 : WIDTH, ([hash, u]) => upload(hash, u));
    if (present.has(metaHash)) stats.reused++;
    else
      await upload(metaHash, {
        name: "meta.json",
        path: join(dir, "meta.json"),
        size: metaBytes.length,
      });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return stats;
}

export async function publishIndex(
  latestFile,
  previousFile,
  opts = {},
  put = wranglerPut,
) {
  if (previousFile) {
    console.log("uploading previous.json");
    await put("previous.json", previousFile, "application/json", opts);
  }
  console.log("uploading latest.json");
  await put("latest.json", latestFile, "application/json", opts);
}

function parse(argv) {
  const positional = [];
  const opts = { local: false, persist: null, result: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--local") opts.local = true;
    else if (argv[i] === "--persist-to") opts.persist = argv[++i] ?? "";
    else if (argv[i] === "--result") opts.result = argv[++i] ?? "";
    else positional.push(argv[i]);
  }
  return { positional, opts };
}

export async function remoteStore(env = process.env) {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  if (!accountId) throw new Error("CLOUDFLARE_ACCOUNT_ID is not set");
  const credentials = await deriveCredentials(
    env.CLOUDFLARE_API_TOKEN,
    accountId,
    env,
  );
  const client = r2Client({
    accountId,
    bucket: BUCKET,
    credentials,
    endpoint: env.R2_ENDPOINT || undefined,
  });
  return {
    put: (key, file, type, _opts, encoding) =>
      client.put(key, file, type, encoding),
    existing: async (hashes) => client.existing(hashes),
  };
}

async function main() {
  const { positional, opts } = parse(process.argv.slice(2));
  const [mode, ...rest] = positional;
  const store = opts.local
    ? { put: wranglerPut, existing: async () => new Set() }
    : await remoteStore();
  if (mode === "dict" && rest.length === 2) {
    const stats = await publishDict(
      rest[0],
      rest[1],
      opts,
      store.put,
      store.existing,
    );
    console.log(
      `${rest[1]}: ${stats.uploaded} uploaded (${stats.bytes} bytes), ${stats.reused} already stored`,
    );
    if (opts.result) writeFileSync(opts.result, JSON.stringify(stats));
  } else if (mode === "index" && rest.length >= 1 && rest.length <= 2) {
    await publishIndex(rest[0], rest[1], opts, store.put);
  } else throw new Error(usage);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((e) => {
    console.error(`error: ${e.message}`);
    process.exit(1);
  });
}
