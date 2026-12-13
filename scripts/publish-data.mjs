import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const BUCKET = "words";
const ATTEMPTS = 3;
// Local puts share one sqlite store, so only remote puts overlap.
const PARALLEL = 8;
const MAX_BYTES = 300 * 1024 * 1024;
const VERSION = /^\d{4}-\d{2}-\d{2}\.\d+$/;
const TYPES = {
  ".json": "application/json",
  ".bin": "application/octet-stream",
  ".svg": "image/svg+xml",
};
const SUMMARY = ["name", "url", "licence", "nodes", "edges", "kernel", "core"];

const usage = `usage:
  publish-data.mjs dict <dir> <id> <version> [--local] [--persist-to <dir>]
  publish-data.mjs latest <version> <metadir> <id>... [--local] [--persist-to <dir>]`;

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const typeOf = (name) =>
  TYPES[name.slice(name.lastIndexOf("."))] ?? "application/octet-stream";
const readMeta = (dir) =>
  JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));

function checkVersion(version) {
  if (!VERSION.test(version)) throw new Error(`bad version ${version}`);
}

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

export async function publishDict(
  dir,
  id,
  version,
  opts = {},
  put = wranglerPut,
) {
  checkVersion(version);
  const meta = readMeta(dir);
  if (meta.id !== id) throw new Error(`meta.json is for ${meta.id}, not ${id}`);
  if (!Array.isArray(meta.files) || meta.files.length === 0) {
    throw new Error("meta.json lists no files");
  }
  const uploads = meta.files.map((f) => {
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
    return { name: f.file, path, size: bytes.length, bytes };
  });
  const metaPath = join(dir, "meta.json");
  const metaUpload = {
    name: "meta.json",
    path: metaPath,
    size: readFileSync(metaPath).length,
  };
  const scratch = mkdtempSync(join(tmpdir(), "publish-"));
  const upload = async (u) => {
    const key = `${version}/${id}/${u.name}`;
    let { path, size } = u;
    let encoding;
    if (gzipped(u.name)) {
      const packed = gzipSync(u.bytes, { level: 9 });
      if (packed.length < size) {
        path = join(scratch, u.name.replaceAll("/", "-"));
        writeFileSync(path, packed);
        size = packed.length;
        encoding = "gzip";
      }
    }
    console.log(
      `uploading ${key} (${size} bytes${encoding ? `, ${encoding}` : ""})`,
    );
    await put(key, path, typeOf(u.name), opts, encoding);
  };
  try {
    const queue = [...uploads];
    let failed = false;
    const worker = async () => {
      for (let u = queue.shift(); u && !failed; u = queue.shift()) {
        await upload(u).catch((e) => {
          failed = true;
          throw e;
        });
      }
    };
    const width = opts.local ? 1 : PARALLEL;
    const done = await Promise.allSettled(
      Array.from({ length: width }, worker),
    );
    const error = done.find((r) => r.status === "rejected");
    if (error) throw error.reason;
    await upload(metaUpload);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export async function publishLatest(
  version,
  metaDir,
  ids,
  opts = {},
  put = wranglerPut,
) {
  checkVersion(version);
  if (ids.length === 0) throw new Error(usage);
  const dictionaries = ids.map((id) => {
    const m = readMeta(join(metaDir, id));
    if (m.id !== id) throw new Error(`meta for ${id} says ${m.id}`);
    const missing = SUMMARY.filter((k) => m[k] === undefined);
    if (missing.length > 0)
      throw new Error(`meta for ${id} lacks ${missing.join(", ")}`);
    return { id, ...Object.fromEntries(SUMMARY.map((k) => [k, m[k]])) };
  });
  const file = join(metaDir, "latest.json");
  writeFileSync(file, JSON.stringify({ version, dictionaries }));
  console.log(`uploading latest.json for ${version}`);
  await put("latest.json", file, "application/json", opts);
}

function parse(argv) {
  const positional = [];
  const opts = { local: false, persist: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--local") opts.local = true;
    else if (argv[i] === "--persist-to") opts.persist = argv[++i] ?? "";
    else positional.push(argv[i]);
  }
  return { positional, opts };
}

async function main() {
  const { positional, opts } = parse(process.argv.slice(2));
  const [mode, ...rest] = positional;
  if (mode === "dict" && rest.length === 3)
    await publishDict(rest[0], rest[1], rest[2], opts);
  else if (mode === "latest" && rest.length >= 3) {
    await publishLatest(rest[0], rest[1], rest.slice(2), opts);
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
