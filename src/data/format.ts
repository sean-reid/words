const utf8 = new TextDecoder();
const BLOCK = 16;

function header(buf: ArrayBuffer, magic: string, minLength: number): number {
  if (buf.byteLength < Math.max(8, minLength)) {
    throw new Error(`${magic}: file is truncated (${buf.byteLength} bytes)`);
  }
  const got = utf8.decode(new Uint8Array(buf, 0, 4));
  if (got !== magic) throw new Error(`expected magic ${magic}, got ${got}`);
  return new DataView(buf).getUint32(4, true);
}

function expectLength(magic: string, buf: ArrayBuffer, want: number): void {
  if (buf.byteLength !== want) {
    throw new Error(`${magic}: expected ${want} bytes, got ${buf.byteLength}`);
  }
}

export interface Words {
  n: number;
  word(id: number): string;
  find(word: string): number;
  prefix(p: string, limit: number): number[];
}

function compare(a: Uint8Array, b: Uint8Array): number {
  const m = Math.min(a.length, b.length);
  for (let i = 0; i < m; i++) {
    const d = a[i]! - b[i]!;
    if (d !== 0) return d;
  }
  return a.length - b.length;
}

export function decodeWords(buf: ArrayBuffer): Words {
  const n = header(buf, "WGW1", 12);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const blocks = view.getUint32(8, true);
  if (blocks !== Math.ceil(n / BLOCK)) {
    throw new Error(`WGW1: ${blocks} blocks for ${n} words`);
  }
  if (buf.byteLength < 12 + 4 * (blocks + 1)) {
    throw new Error("WGW1: file is truncated");
  }
  const offsets = new Uint32Array(buf, 12, blocks + 1);
  if (offsets[blocks] !== buf.byteLength) {
    throw new Error(
      `WGW1: expected ${offsets[blocks]} bytes, got ${buf.byteLength}`,
    );
  }
  let prevOff = 12 + 4 * (blocks + 1);
  for (let k = 0; k <= blocks; k++) {
    if (offsets[k]! < prevOff)
      throw new Error(`WGW1: bad offset for block ${k}`);
    prevOff = offsets[k]!;
  }

  let at = 0;
  let end = 0;
  const varint = (): number => {
    let x = 0;
    for (let shift = 0; ; shift += 7) {
      if (at >= end || shift > 28) {
        throw new Error("WGW1: bad varint");
      }
      const b = bytes[at++]!;
      x += (b & 0x7f) * 2 ** shift;
      if (b < 0x80) return x;
    }
  };
  // Walks block `k`, calling `visit` with each word's bytes; stops when it returns true.
  const walk = (
    k: number,
    visit: (i: number, w: Uint8Array) => boolean,
  ): void => {
    at = offsets[k]!;
    end = offsets[k + 1]!;
    let cur = new Uint8Array(0);
    const count = Math.min(BLOCK, n - k * BLOCK);
    for (let i = 0; i < count; i++) {
      const shared = i === 0 ? 0 : varint();
      const len = varint();
      if (shared > cur.length || at + len > end) {
        throw new Error("WGW1: corrupt block");
      }
      const next = new Uint8Array(shared + len);
      next.set(cur.subarray(0, shared));
      next.set(bytes.subarray(at, at + len), shared);
      at += len;
      cur = next;
      if (visit(k * BLOCK + i, cur)) return;
    }
  };

  // Last block whose first word is <= key, or -1.
  const lastBlockAtOrBefore = (key: Uint8Array): number => {
    let lo = 0;
    let hi = blocks - 1;
    let block = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      let first: Uint8Array = new Uint8Array(0);
      walk(mid, (_, w) => ((first = w), true));
      if (compare(first, key) <= 0) {
        block = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return block;
  };

  return {
    n,
    word(id) {
      if (!Number.isInteger(id) || id < 0 || id >= n) {
        throw new RangeError(`word id ${id} out of range`);
      }
      let out = "";
      walk(id >> 4, (i, w) => {
        if (i !== id) return false;
        out = utf8.decode(w);
        return true;
      });
      return out;
    },
    find(word) {
      const key = new TextEncoder().encode(word);
      const block = lastBlockAtOrBefore(key);
      if (block < 0) return -1;
      let found = -1;
      walk(block, (i, w) => {
        const c = compare(w, key);
        if (c === 0) found = i;
        return c >= 0;
      });
      return found;
    },
    prefix(p, limit) {
      const key = new TextEncoder().encode(p);
      const out: number[] = [];
      if (limit <= 0) return out;
      let done = false;
      for (
        let k = Math.max(0, lastBlockAtOrBefore(key));
        k < blocks && !done;
        k++
      ) {
        walk(k, (i, w) => {
          const c = compare(w.subarray(0, key.length), key);
          if (c > 0) return (done = true);
          if (c === 0) {
            out.push(i);
            if (out.length >= limit) return (done = true);
          }
          return false;
        });
      }
      return out;
    },
  };
}

export interface Graph {
  n: number;
  m: number;
  outOff: Uint32Array;
  outAdj: Uint32Array;
  inOff: Uint32Array;
  inAdj: Uint32Array;
}

export function decodeGraph(buf: ArrayBuffer): Graph {
  const n = header(buf, "WGG1", 12);
  const m = new DataView(buf).getUint32(8, true);
  const bytes = new Uint8Array(buf);
  const outOff = new Uint32Array(n + 1);
  const outAdj = new Uint32Array(m);
  let at = 12;
  const varint = (): number => {
    let x = 0;
    for (let shift = 0; ; shift += 7) {
      if (at >= bytes.length) throw new Error("WGG1: file is truncated");
      const b = bytes[at++]!;
      x += (b & 0x7f) * 2 ** shift;
      if (b < 0x80) return x;
    }
  };
  let e = 0;
  for (let u = 0; u < n; u++) {
    const deg = varint();
    if (e + deg > m) throw new Error("WGG1: degrees exceed the edge count");
    let prev = 0;
    for (let k = 0; k < deg; k++) {
      prev += varint();
      if (prev >= n) throw new Error(`WGG1: neighbour ${prev} out of range`);
      outAdj[e++] = prev;
    }
    outOff[u + 1] = e;
  }
  if (e !== m || at !== bytes.length)
    throw new Error("WGG1: length does not match the edge count");

  const inOff = new Uint32Array(n + 1);
  for (let k = 0; k < m; k++) inOff[outAdj[k]! + 1]!++;
  for (let v = 0; v < n; v++) inOff[v + 1]! += inOff[v]!;
  const next = inOff.slice(0, n);
  const inAdj = new Uint32Array(m);
  for (let u = 0; u < n; u++) {
    for (let k = outOff[u]!; k < outOff[u + 1]!; k++) {
      inAdj[next[outAdj[k]!]!++] = u;
    }
  }
  return { n, m, outOff, outAdj, inOff, inAdj };
}

export function decodeLayout(buf: ArrayBuffer): {
  n: number;
  xy: Uint16Array;
  order: Uint32Array;
} {
  const n = header(buf, "WGL1", 8);
  const orderAt = (8 + 4 * n + 3) & ~3;
  expectLength("WGL1", buf, orderAt + 4 * n);
  return {
    n,
    xy: new Uint16Array(buf, 8, 2 * n),
    order: new Uint32Array(buf, orderAt, n),
  };
}

export interface Metrics {
  n: number;
  pagerank: Float32Array;
  scc: Uint32Array;
  band: Uint8Array;
  depth: Uint8Array;
  shortestCycle: Uint8Array;
  flags: Uint8Array;
}

export function decodeMetrics(buf: ArrayBuffer): Metrics {
  const n = header(buf, "WGM1", 8);
  expectLength("WGM1", buf, 8 + 12 * n);
  const bytes = (k: number) => new Uint8Array(buf, 8 + 8 * n + k * n, n);
  return {
    n,
    pagerank: new Float32Array(buf, 8, n),
    scc: new Uint32Array(buf, 8 + 4 * n, n),
    band: bytes(0),
    depth: bytes(1),
    shortestCycle: bytes(2),
    flags: bytes(3),
  };
}

export type StructureRole =
  "component" | "phonetic" | "reading" | "form" | "variant";

const ROLES: StructureRole[] = [
  "component",
  "phonetic",
  "reading",
  "form",
  "variant",
];

export type StructureRef =
  | { role: StructureRole; id: number }
  | { role: StructureRole; ch: string }
  | { role: StructureRole; text: string; note?: string };

export interface Structure {
  n: number;
  refs(id: number): StructureRef[];
}

export function decodeStructure(buf: ArrayBuffer, nodes?: number): Structure {
  const n = header(buf, "WGS1", 8);
  if (nodes !== undefined && n !== nodes) {
    throw new Error(`WGS1: ${n} nodes, expected ${nodes}`);
  }
  const bytes = new Uint8Array(buf);
  if (n > bytes.length - 8) throw new Error("WGS1: more nodes than bytes");
  const strict = new TextDecoder("utf-8", { fatal: true });
  const offsets = new Uint32Array(n + 1);
  let at = 8;
  const varint = (): number => {
    let x = 0;
    for (let shift = 0; ; shift += 7) {
      if (at >= bytes.length || shift > 28) {
        throw new Error("WGS1: bad varint");
      }
      const b = bytes[at++]!;
      x += (b & 0x7f) * 2 ** shift;
      if (b < 0x80) return x;
    }
  };
  const string = (len: number): string => {
    if (at + len > bytes.length) {
      throw new Error("WGS1: string overruns the file");
    }
    try {
      return strict.decode(bytes.subarray(at, (at += len)));
    } catch {
      throw new Error("WGS1: string is not valid UTF-8");
    }
  };
  for (let u = 0; u < n; u++) {
    offsets[u] = at;
    for (let k = varint(); k > 0; k--) {
      const tag = varint();
      if (tag > 0x7fffffff || tag >> 2 >= ROLES.length) {
        throw new Error(`WGS1: unknown role ${Math.floor(tag / 4)}`);
      }
      const v = varint();
      const kind = tag & 3;
      if (kind === 0 && v >= n) {
        throw new Error(`WGS1: node ${v} out of range`);
      } else if (kind === 1) {
        if (v > 0x10ffff || (v >= 0xd800 && v < 0xe000)) {
          throw new Error(`WGS1: bad character ${v}`);
        }
      } else if (kind >= 2) {
        string(v);
        if (kind === 3) string(varint());
      }
    }
  }
  offsets[n] = at;
  if (at !== bytes.length) throw new Error("WGS1: trailing bytes");

  return {
    n,
    refs(id) {
      if (!Number.isInteger(id) || id < 0 || id >= n) {
        throw new RangeError(`word id ${id} out of range`);
      }
      at = offsets[id]!;
      const out: StructureRef[] = [];
      for (let k = varint(); k > 0; k--) {
        const tag = varint();
        const v = varint();
        const role = ROLES[tag >> 2]!;
        const kind = tag & 3;
        if (kind === 0) out.push({ role, id: v });
        else if (kind === 1) out.push({ role, ch: String.fromCodePoint(v) });
        else {
          const text = string(v);
          out.push(
            kind === 3
              ? { role, text, note: string(varint()) }
              : { role, text },
          );
        }
      }
      return out;
    },
  };
}
