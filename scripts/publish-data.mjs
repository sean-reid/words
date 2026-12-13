import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BUCKET = "words";
const ATTEMPTS = 3;
const VERSION = /^\d{4}-\d{2}-\d{2}\.\d+$/;
const TYPES = {
  ".json": "application/json",
  ".bin": "application/octet-stream",
};

const usage = `usage:
  publish-data.mjs dict <dir> <id> <version> [--local] [--persist-to <dir>]
  publish-data.mjs latest <version> <metadir> <id>... [--local] [--persist-to <dir>]`;

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

function parse(argv) {
  const positional = [];
  const opts = { local: false, persist: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--local") opts.local = true;
    else if (argv[i] === "--persist-to")
      opts.persist = argv[++i] ?? fail(usage);
    else positional.push(argv[i]);
  }
  return { positional, opts };
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function put(key, file, type, opts) {
  const args = ["wrangler", "r2", "object", "put", `${BUCKET}/${key}`];
  args.push("--file", file, "--content-type", type, "--force");
  args.push(opts.local ? "--local" : "--remote");
  if (opts.persist) args.push("--persist-to", opts.persist);
  for (let attempt = 1; ; attempt++) {
    const r = spawnSync("npx", args, { stdio: "inherit" });
    if (r.status === 0) return;
    if (attempt === ATTEMPTS)
      fail(`upload of ${key} failed after ${ATTEMPTS} attempts`);
    console.error(`upload of ${key} failed, retrying`);
    await sleep(5000 * 2 ** (attempt - 1));
  }
}

const typeOf = (name) =>
  TYPES[name.slice(name.lastIndexOf("."))] ?? "application/octet-stream";

function readMeta(dir) {
  return JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
}

async function publishDict(dir, id, version, opts) {
  if (!VERSION.test(version)) fail(`bad version ${version}`);
  const meta = readMeta(dir);
  if (meta.id !== id) fail(`meta.json is for ${meta.id}, not ${id}`);
  if (!Array.isArray(meta.files) || meta.files.length === 0)
    fail("meta.json lists no files");
  const uploads = meta.files.map((f) => {
    const path = join(dir, f.file);
    const bytes = readFileSync(path);
    if (bytes.length !== f.bytes)
      fail(`${f.file} is ${bytes.length} bytes, meta says ${f.bytes}`);
    const got = sha256(bytes);
    if (got !== f.sha256)
      fail(`${f.file} sha256 ${got} does not match meta ${f.sha256}`);
    return { name: f.file, path };
  });
  uploads.push({ name: "meta.json", path: join(dir, "meta.json") });
  for (const u of uploads) {
    await put(`${version}/${id}/${u.name}`, u.path, typeOf(u.name), opts);
    console.log(
      `uploaded ${version}/${id}/${u.name} (${statSync(u.path).size} bytes)`,
    );
  }
}

async function publishLatest(version, metaDir, ids, opts) {
  if (!VERSION.test(version)) fail(`bad version ${version}`);
  if (ids.length === 0) fail(usage);
  const dictionaries = ids.map((id) => {
    const m = readMeta(join(metaDir, id));
    if (m.id !== id) fail(`meta for ${id} says ${m.id}`);
    const { name, url, licence, nodes, edges, kernel, core } = m;
    return { id, name, url, licence, nodes, edges, kernel, core };
  });
  const file = join(metaDir, "latest.json");
  const body = JSON.stringify({ version, dictionaries });
  writeFileSync(file, body);
  await put("latest.json", file, "application/json", opts);
  console.log(`uploaded latest.json for ${version}`);
}

const { positional, opts } = parse(process.argv.slice(2));
const [mode, ...rest] = positional;
if (mode === "dict" && rest.length === 3)
  await publishDict(rest[0], rest[1], rest[2], opts);
else if (mode === "latest" && rest.length >= 3)
  await publishLatest(rest[0], rest[1], rest.slice(2), opts);
else fail(usage);
