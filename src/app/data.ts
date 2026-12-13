import {
  type Graph,
  type Metrics,
  type Structure,
  type Words,
  decodeGraph,
  decodeLayout,
  decodeMetrics,
  decodeStructure,
  decodeWords,
} from "../data/format";
import type { DefSense, Definitions } from "../data/defs";

export interface DictSummary {
  id: string;
  name: string;
  url: string;
  licence: string;
  nodes: number;
  edges: number;
  kernel: number;
  core: number;
}

export interface Index {
  version: string;
  dictionaries: DictSummary[];
}

export interface FileInfo {
  file: string;
  bytes: number;
  gzip: number;
  sha256: string;
}

type Ranked = [string, number][];

export interface Meta {
  id: string;
  name: string;
  url: string;
  licence: string;
  nodes: number;
  edges: number;
  bands: number[];
  self_loops: number;
  never_used: number;
  kernel: number;
  core: number;
  grounding_set: number;
  two_cycles: number;
  three_cycles: number;
  longest_shortest_cycle: string[];
  largest_cliques: string[][];
  top_used: Ranked;
  content: { top_used: Ranked; largest_cliques: string[][] };
  weak_components: number;
  islands: string[][];
  files: FileInfo[];
  defs_shard?: number;
}

export type Layout = ReturnType<typeof decodeLayout>;

export interface Dataset {
  dict: DictSummary;
  meta: Meta;
  words: Words;
  graph: Graph;
  metrics: Metrics;
  layout: Layout;
  structure?: () => Promise<Structure | null>;
  definitions?: (id: number) => Promise<DefSense[] | null>;
}

export interface Progress {
  loaded: number;
  total: number;
}

const STRUCTURE = "structure.bin";
const shardFile = (i: number) => `defs/${String(i).padStart(3, "0")}.bin`;
const BINARIES = ["words.bin", "graph.bin", "layout.bin", "metrics.bin"];

export function createLoader(base = "/data", fetcher: typeof fetch = fetch) {
  let index: Promise<Index> | undefined;
  const metas = new Map<string, Promise<Meta>>();
  const datasets = new Map<string, Promise<Dataset>>();
  const watchers = new Map<string, Set<(p: Progress) => void>>();

  async function get(url: string): Promise<Response> {
    const res = await fetcher(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res;
  }

  async function download(
    url: string,
    onBytes: (n: number) => void,
  ): Promise<ArrayBuffer> {
    const res = await get(url);
    if (!res.body) {
      const buf = await res.arrayBuffer();
      onBytes(buf.byteLength);
      return buf;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
      onBytes(value.length);
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out.buffer;
  }

  const remember = <T>(
    cache: Map<string, Promise<T>>,
    key: string,
    make: () => Promise<T>,
  ): Promise<T> => {
    let p = cache.get(key);
    if (!p) {
      p = make();
      cache.set(key, p);
      p.catch(() => cache.delete(key));
    }
    return p;
  };

  const structures = new Map<string, Promise<Structure | null>>();
  const shards = new Map<string, Promise<Definitions | null>>();

  const loadIndex = (): Promise<Index> => {
    index ??= get(`${base}/latest.json`)
      .then((r) => r.json() as Promise<Index>)
      .catch((e: unknown) => {
        index = undefined;
        throw e;
      });
    return index;
  };

  async function loadMeta(id: string): Promise<Meta> {
    const { version } = await loadIndex();
    return remember(metas, id, async () =>
      (await get(`${base}/${version}/${id}/meta.json`)).json(),
    );
  }

  async function loadDataset(
    id: string,
    onProgress?: (p: Progress) => void,
  ): Promise<Dataset> {
    const idx = await loadIndex();
    const dict = idx.dictionaries.find((d) => d.id === id);
    if (!dict) throw new Error(`unknown dictionary ${id}`);
    const meta = await loadMeta(id);
    const set = watchers.get(id) ?? new Set();
    if (onProgress) {
      set.add(onProgress);
      watchers.set(id, set);
    }
    const loading = remember(datasets, id, async () => {
      const sizes = new Map(meta.files.map((f) => [f.file, f.bytes]));
      const total = BINARIES.reduce((sum, f) => sum + (sizes.get(f) ?? 0), 0);
      let loaded = 0;
      const tick = (n: number) => {
        loaded += n;
        for (const fn of watchers.get(id) ?? []) fn({ loaded, total });
      };
      try {
        const [w, g, l, m] = await Promise.all(
          BINARIES.map((f) =>
            download(`${base}/${idx.version}/${id}/${f}`, tick),
          ),
        );
        const words = decodeWords(w!);
        const structure = meta.files.some((f) => f.file === STRUCTURE)
          ? () =>
              remember(structures, id, async () => {
                try {
                  const buf = await download(
                    `${base}/${idx.version}/${id}/${STRUCTURE}`,
                    () => {},
                  );
                  return decodeStructure(buf, words.n);
                } catch {
                  structures.delete(id);
                  return null;
                }
              })
          : undefined;
        const size = meta.defs_shard;
        const listed = new Set(meta.files.map((f) => f.file));
        const definitions =
          size && size > 0
            ? async (node: number): Promise<DefSense[] | null> => {
                const index = Math.floor(node / size);
                if (!listed.has(shardFile(index))) return null;
                const shard = await remember(
                  shards,
                  `${id}/${index}`,
                  async () => {
                    try {
                      const [buf, { decodeDefs }] = await Promise.all([
                        download(
                          `${base}/${idx.version}/${id}/${shardFile(index)}`,
                          () => {},
                        ),
                        import("../data/defs"),
                      ]);
                      const decoded = decodeDefs(buf, words.n);
                      if (decoded.first !== index * size) {
                        throw new Error(
                          `${shardFile(index)} starts at ${decoded.first}`,
                        );
                      }
                      return decoded;
                    } catch {
                      shards.delete(`${id}/${index}`);
                      return null;
                    }
                  },
                );
                try {
                  return shard ? shard.senses(node) : null;
                } catch {
                  return null;
                }
              }
            : undefined;
        return {
          dict,
          meta,
          structure,
          definitions,
          words,
          graph: decodeGraph(g!),
          layout: decodeLayout(l!),
          metrics: decodeMetrics(m!),
        };
      } finally {
        watchers.delete(id);
      }
    });
    try {
      return await loading;
    } finally {
      if (onProgress) set.delete(onProgress);
    }
  }

  const thumbUrl = (version: string, id: string) =>
    `${base}/${version}/${id}/thumb.svg`;

  return { index: loadIndex, meta: loadMeta, dataset: loadDataset, thumbUrl };
}

export type Loader = ReturnType<typeof createLoader>;
