import { createHash } from "node:crypto";
import {
  appendFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  decide,
  entryFrom,
  fingerprint,
  isNewEntry,
  mergeIndex,
  parseIndex,
  selectPrune,
  sha256,
  toolHash,
} from "./data-index.mjs";
import { pool } from "./publish-data.mjs";
import { deriveCredentials, r2Client } from "./r2-s3.mjs";

const DATA_URL = process.env.DATA_URL ?? "https://words.seanre.id/data";
const IDENTITY = { "accept-encoding": "identity" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchIndex(base = DATA_URL, fetcher = fetch) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetcher(`${base}/latest.json`);
    if (res.status === 404) return { index: null, text: "" };
    if (res.ok) {
      const text = await res.text();
      return { index: parseIndex(text), text };
    }
    if (attempt === 4) throw new Error(`latest.json: ${res.status}`);
    await sleep(1000 * attempt);
  }
}

export async function headFingerprint(url, fetcher = fetch) {
  try {
    const res = await fetcher(url, { method: "HEAD", headers: IDENTITY });
    return res.ok ? fingerprint(res.headers) : "";
  } catch {
    return "";
  }
}

export async function planSource(opts, fetcher = fetch) {
  const only = opts.only ?? [];
  const { index } = await fetchIndex(opts.dataUrl ?? DATA_URL, fetcher);
  const previous = index?.dictionaries.find((e) => e.id === opts.id);
  const pinnedSha = opts.sha256 || opts.sourceSha || "";
  const filtered = only.length > 0 && !only.includes(opts.id);
  const fp =
    opts.fingerprint ??
    (pinnedSha || filtered ? "" : await headFingerprint(opts.url, fetcher));
  const plan = decide({
    id: opts.id,
    pinnedSha,
    fingerprint: fp,
    previous: previous && isNewEntry(previous) ? previous : undefined,
    tool: opts.tool ?? toolHash(),
    params: {},
    force: Boolean(opts.force),
    only,
  });
  return { ...plan, fingerprint: fp };
}

export async function fetchSource(
  { url, dest, expectSha = "", attempts = 5 },
  fetcher = fetch,
  wait = sleep,
) {
  const hashFile = async (file) => {
    const h = createHash("sha256");
    for await (const chunk of createReadStream(file)) h.update(chunk);
    return h.digest("hex");
  };
  if (existsSync(dest)) {
    const sha = await hashFile(dest);
    if (!expectSha || sha === expectSha) return { sha, downloaded: false };
  }
  mkdirSync(dirname(dest), { recursive: true });
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetcher(url, { headers: IDENTITY });
      if (!res.ok || !res.body) throw new Error(`${url}: ${res.status}`);
      const h = createHash("sha256");
      let size = 0;
      await pipeline(
        Readable.fromWeb(res.body),
        new Transform({
          transform(chunk, _e, cb) {
            h.update(chunk);
            size += chunk.length;
            cb(null, chunk);
          },
        }),
        createWriteStream(dest),
      );
      const length = Number(res.headers.get("content-length"));
      if (length && size !== length) {
        throw new Error(`${url}: got ${size} bytes of ${length}`);
      }
      return { sha: h.digest("hex"), downloaded: true };
    } catch (e) {
      if (attempt === attempts) throw e;
      console.error(`download attempt ${attempt} failed: ${e.message}`);
      await wait(5000 * attempt);
    }
  }
}

export function buildResult({ id, status, outDir, published, plan }) {
  const result = { id, status };
  if (plan?.fingerprint) result.fingerprint = plan.fingerprint;
  if (plan?.sourceSha) result.sourceSha = plan.sourceSha;
  if (status === "built") {
    const meta = JSON.parse(readFileSync(join(outDir, "meta.json"), "utf8"));
    result.entry = entryFrom(meta, {
      meta: published.meta,
      inputKey: plan.key,
      sourceSha: plan.sourceSha,
      fingerprint: plan.fingerprint ?? "",
    });
  }
  return result;
}

export function readResults(dir) {
  const out = [];
  const walkDir = (d) => {
    for (const name of readdirSync(d).sort()) {
      const path = join(d, name);
      if (statSync(path).isDirectory()) walkDir(path);
      else if (name === "result.json")
        out.push(JSON.parse(readFileSync(path, "utf8")));
    }
  };
  walkDir(dir);
  return out;
}

export async function verifyBuilt(
  index,
  built,
  { base = DATA_URL, fetcher = fetch, width = 32, wait = sleep } = {},
) {
  for (const id of built) {
    const entry = index.dictionaries.find((e) => e.id === id);
    const res = await retryGet(
      `${base}/blobs/${entry.meta}`,
      fetcher,
      "GET",
      wait,
    );
    const bytes = Buffer.from(await res.arrayBuffer());
    if (sha256(bytes) !== entry.meta) {
      throw new Error(`${id}: meta blob does not hash to ${entry.meta}`);
    }
    const meta = JSON.parse(bytes.toString("utf8"));
    const hashes = [...new Set(meta.files.map((f) => f.sha256))];
    await pool(hashes, width, async (hash) => {
      const head = await retryGet(
        `${base}/blobs/${hash}`,
        fetcher,
        "HEAD",
        wait,
      );
      if (!head.ok) throw new Error(`${id}: blob ${hash} is missing`);
    });
  }
}

async function retryGet(url, fetcher, method, wait) {
  let failure = "";
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const res = await fetcher(url, { method });
      if (res.ok) return res;
      failure = String(res.status);
    } catch (e) {
      failure = e.message;
    }
    if (attempt < 6) await wait(2000 * attempt);
  }
  throw new Error(`${url}: ${failure}`);
}

export async function pruneRun({ client, dryRun, log = console.log }) {
  const [latestText, previousText] = await Promise.all([
    client.get("latest.json"),
    client.get("previous.json"),
  ]);
  const current = parseIndex(latestText);
  if (!current) throw new Error("latest.json is missing or unreadable");
  const indexes = [current, parseIndex(previousText)];
  const metas = new Map();
  for (const index of indexes) {
    for (const e of index?.dictionaries ?? []) {
      if (isNewEntry(e) && !metas.has(e.meta)) {
        const text = await client.get(`blobs/${e.meta}`);
        if (!text) throw new Error(`meta ${e.meta} of ${e.id} is not stored`);
        metas.set(e.meta, JSON.parse(text));
      }
    }
  }
  const keys = await client.listAll();
  const plan = selectPrune({ keys, indexes, metas });
  log(
    `${keys.length} objects: ${plan.kept.length} referenced, ${plan.unknown.length} unrecognized (kept), ${plan.remove.length} to delete (${plan.bytes} bytes)`,
  );
  for (const o of plan.remove.slice(0, 50)) log(`  ${o.key} ${o.size}`);
  if (plan.remove.length > 50) log(`  and ${plan.remove.length - 50} more`);
  if (dryRun) {
    log("dry run: nothing deleted");
    return plan;
  }
  await pool(plan.remove, 16, (o) => client.delete(o.key));
  log(`deleted ${plan.remove.length} objects (${plan.bytes} bytes)`);
  return plan;
}

function flags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const name = argv[i].slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[name] = true;
    else {
      out[name] = next;
      i++;
    }
  }
  return out;
}

const csv = (s) =>
  String(s ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

function emit(values) {
  for (const [k, v] of Object.entries(values)) {
    console.log(`${k}=${v}`);
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
    }
  }
}

async function adminClient(env = process.env) {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  const credentials = await deriveCredentials(
    env.CLOUDFLARE_API_TOKEN,
    accountId,
    env,
  );
  const s3 = r2Client({ accountId, bucket: "words", credentials });
  return {
    get: (key) => s3.getText(key),
    listAll: () => s3.listObjects(""),
    delete: (key) => s3.delete(key),
  };
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const f = flags(rest);
  if (cmd === "plan") {
    const plan = await planSource({
      id: f.id,
      url: f.url,
      sha256: f.sha256 === true ? "" : f.sha256,
      sourceSha: f["source-sha"] === true ? "" : f["source-sha"],
      force: f.force === "true",
      only: csv(f.only),
      fingerprint: f.fingerprint,
    });
    writeFileSync(f.out, JSON.stringify(plan));
    emit({
      action: plan.action,
      source_sha: plan.sourceSha ?? "",
      key: plan.key ?? "",
      fingerprint: plan.fingerprint ?? "",
    });
  } else if (cmd === "fetch") {
    const { sha, downloaded } = await fetchSource({
      url: f.url,
      dest: f.dest,
      expectSha: f.sha256 || f["source-sha"] || "",
    });
    if (f.sha256 && sha !== f.sha256) {
      throw new Error(`${f.url} hashes to ${sha}, expected ${f.sha256}`);
    }
    emit({ source_sha: sha, downloaded });
  } else if (cmd === "result") {
    const plan = existsSync(f.plan)
      ? JSON.parse(readFileSync(f.plan, "utf8"))
      : {};
    const published = existsSync(f.published)
      ? JSON.parse(readFileSync(f.published, "utf8"))
      : null;
    const result = buildResult({
      id: f.id,
      status: f.status,
      outDir: f.out,
      published,
      plan: { ...plan, sourceSha: f["source-sha"] || plan.sourceSha },
    });
    mkdirSync(dirname(f.file), { recursive: true });
    writeFileSync(f.file, JSON.stringify(result));
  } else if (cmd === "merge") {
    const text = await (await adminClient()).get("latest.json");
    const previous = parseIndex(text);
    const results = readResults(f.results);
    const merged = mergeIndex({
      previous,
      results,
      version: f.version,
      expected: csv(f.expected),
    });
    if (merged.changed) {
      await verifyBuilt(merged.index, merged.built);
      writeFileSync(f.out, JSON.stringify(merged.index));
      writeFileSync(f.previous, text);
    }
    emit({
      changed: merged.changed,
      failed: merged.failed.join(","),
      built: merged.built.join(","),
      has_previous: Boolean(text),
    });
  } else if (cmd === "prune") {
    await pruneRun({
      client: await adminClient(),
      dryRun: f.delete !== "true",
    });
  } else {
    throw new Error("usage: data-ci.mjs plan|fetch|result|merge|prune");
  }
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
