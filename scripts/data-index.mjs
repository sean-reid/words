import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const SUMMARY = [
  "name",
  "url",
  "licence",
  "nodes",
  "edges",
  "kernel",
  "core",
];
const TOOL_PATHS = ["src", "data", "Cargo.toml", "Cargo.lock"];
const HASH = /^[0-9a-f]{64}$/;
const LEGACY = /^(\d{4}-\d{2}-\d{2}\.\d+)\/([^/]+)\//;

export const sha256 = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");

function* walk(dir, rel) {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : 1,
  )) {
    const path = `${rel}/${e.name}`;
    if (e.isDirectory()) yield* walk(join(dir, e.name), path);
    else if (e.isFile()) yield [path, join(dir, e.name)];
  }
}

export function toolHash(root = "tools/wordgraph") {
  const h = createHash("sha256");
  for (const name of TOOL_PATHS) {
    const full = join(root, name);
    let files;
    try {
      files = [...walk(full, name)];
    } catch {
      files = [[name, full]];
    }
    for (const [rel, file] of files) {
      h.update(`${rel}\0${sha256(readFileSync(file))}\n`);
    }
  }
  return h.digest("hex");
}

export function inputKey({ sourceSha, tool, id, params = {} }) {
  const sorted = Object.fromEntries(Object.entries(params).sort());
  return sha256(JSON.stringify([sourceSha, tool, id, sorted]));
}

export function fingerprint(headers) {
  const etag = headers.get("etag") ?? "";
  const modified = headers.get("last-modified") ?? "";
  if (!etag && !modified) return "";
  return sha256(
    [etag, modified, headers.get("content-length") ?? ""].join("|"),
  );
}

export const isNewEntry = (e) => typeof e?.meta === "string";

export function entryPath(index, entry) {
  return entry.path ?? `${index.version}/${entry.id}`;
}

export function parseIndex(text) {
  if (!text) return null;
  const index = JSON.parse(text);
  if (!index || !Array.isArray(index.dictionaries)) return null;
  return index;
}

export function decide({
  id,
  pinnedSha,
  fingerprint: fp,
  previous,
  tool,
  params,
  force,
  only,
}) {
  if (only.length > 0 && !only.includes(id)) return { action: "filtered" };
  const known =
    pinnedSha ||
    (fp && previous?.fingerprint === fp ? (previous.sourceSha ?? "") : "");
  if (!known) return { action: "build", sourceSha: "", key: "" };
  const key = inputKey({ sourceSha: known, tool, id, params });
  if (!force && previous?.inputKey === key) {
    return { action: "skip", sourceSha: known, key };
  }
  return { action: "build", sourceSha: known, key };
}

export function entryFrom(meta, extra) {
  const entry = { id: meta.id };
  for (const k of SUMMARY) {
    if (meta[k] === undefined)
      throw new Error(`meta for ${meta.id} lacks ${k}`);
    entry[k] = meta[k];
  }
  const thumb = meta.files?.find((f) => f.file === "thumb.svg")?.sha256;
  if (!thumb) throw new Error(`meta for ${meta.id} lists no thumb.svg`);
  return { ...entry, thumb, ...extra };
}

// Entries of an index written before content addressing keep their versioned path.
function carried(previous) {
  if (!previous) return [];
  return previous.dictionaries.map((e) =>
    isNewEntry(e) || e.path ? e : { ...e, path: entryPath(previous, e) },
  );
}

export function matrixIds(workflow) {
  return [...workflow.matchAll(/^ {10}- id: ([\w-]+)\s*$/gm)].map((m) => m[1]);
}

export function mergeIndex({ previous, results, version, expected }) {
  let entries = carried(previous);
  const failed = [];
  const built = [];
  let refreshed = false;
  for (const r of results) {
    const at = entries.findIndex((e) => e.id === r.id);
    if (r.status === "failed") failed.push(r.id);
    else if (r.status === "built") {
      built.push(r.id);
      if (at >= 0) entries[at] = r.entry;
      else entries.push(r.entry);
    } else if (r.status === "skipped" && at >= 0 && r.fingerprint) {
      const next = { ...entries[at], fingerprint: r.fingerprint };
      if (r.sourceSha) next.sourceSha = r.sourceSha;
      if (JSON.stringify(next) !== JSON.stringify(entries[at]))
        refreshed = true;
      entries[at] = next;
    }
  }
  const reported = new Set(results.map((r) => r.id));
  const covered =
    expected &&
    expected.length > 0 &&
    reported.size === expected.length &&
    expected.every((id) => reported.has(id));
  if (covered) entries = entries.filter((e) => reported.has(e.id));
  const before = JSON.stringify(carried(previous));
  const changed = JSON.stringify(entries) !== before || refreshed;
  const index = changed ? { version, dictionaries: entries } : previous;
  return { index, changed, failed, built };
}

export function referenced(indexes, metas) {
  const blobs = new Set();
  const legacy = new Set();
  for (const index of indexes) {
    if (!index) continue;
    for (const e of index.dictionaries) {
      if (!isNewEntry(e)) {
        legacy.add(entryPath(index, e));
        continue;
      }
      blobs.add(e.meta);
      const meta = metas.get(e.meta);
      if (!meta) throw new Error(`meta ${e.meta} of ${e.id} is not loaded`);
      for (const f of meta.files) blobs.add(f.sha256);
    }
  }
  return { blobs, legacy };
}

export function selectPrune({ keys, indexes, metas }) {
  const { blobs, legacy } = referenced(indexes, metas);
  const remove = [];
  const kept = [];
  const unknown = [];
  for (const o of keys) {
    const key = o.key;
    const m = LEGACY.exec(key);
    if (key === "latest.json" || key === "previous.json") kept.push(o);
    else if (key.startsWith("blobs/")) {
      const hash = key.slice("blobs/".length);
      if (!HASH.test(hash)) unknown.push(o);
      else if (blobs.has(hash)) kept.push(o);
      else remove.push(o);
    } else if (m) {
      if (legacy.has(`${m[1]}/${m[2]}`)) kept.push(o);
      else remove.push(o);
    } else unknown.push(o);
  }
  const bytes = remove.reduce((n, o) => n + (o.size ?? 0), 0);
  return { remove, kept, unknown, bytes };
}
