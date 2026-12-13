export type DefPart = string | { text: string; id: number };

export interface DefSense {
  pos?: string;
  parts: DefPart[];
}

export interface Definitions {
  first: number;
  count: number;
  senses(id: number): DefSense[];
}

const MAGIC = "WGD1";
const HEADER = 16;

export function decodeDefs(buf: ArrayBuffer, nodes?: number): Definitions {
  const bytes = new Uint8Array(buf);
  if (bytes.length < HEADER) {
    throw new Error(`${MAGIC}: file is truncated (${bytes.length} bytes)`);
  }
  const strict = new TextDecoder("utf-8", { fatal: true });
  const magic = new TextDecoder().decode(bytes.subarray(0, 4));
  if (magic !== MAGIC) throw new Error(`expected magic ${MAGIC}, got ${magic}`);
  const view = new DataView(buf);
  const n = view.getUint32(4, true);
  const first = view.getUint32(8, true);
  const count = view.getUint32(12, true);
  if (nodes !== undefined && n !== nodes) {
    throw new Error(`${MAGIC}: ${n} nodes, expected ${nodes}`);
  }
  if (first + count > n) {
    throw new Error(`${MAGIC}: nodes ${first}+${count} outside ${n}`);
  }
  if (count > bytes.length - HEADER) {
    throw new Error(`${MAGIC}: more nodes than bytes`);
  }

  let at = HEADER;
  const varint = (): number => {
    let x = 0;
    for (let shift = 0; ; shift += 7) {
      if (at >= bytes.length || shift > 28) {
        throw new Error(`${MAGIC}: bad varint`);
      }
      const b = bytes[at++]!;
      x += (b & 0x7f) * 2 ** shift;
      if (b < 0x80) return x;
    }
  };
  const text = (from: number, to: number): string => {
    try {
      return strict.decode(bytes.subarray(from, to));
    } catch {
      throw new Error(`${MAGIC}: string is not valid UTF-8`);
    }
  };
  const string = (): string => {
    const len = varint();
    if (at + len > bytes.length) {
      throw new Error(`${MAGIC}: string overruns the file`);
    }
    return text(at, (at += len));
  };

  const posCount = varint();
  if (posCount > bytes.length - at) {
    throw new Error(`${MAGIC}: more parts of speech than bytes`);
  }
  const table: string[] = [];
  for (let i = 0; i < posCount; i++) table.push(string());

  const nodesOut: DefSense[][] = [];
  for (let u = 0; u < count; u++) {
    const senses: DefSense[] = [];
    const senseCount = varint();
    if (senseCount > bytes.length - at) {
      throw new Error(`${MAGIC}: more senses than bytes`);
    }
    for (let s = 0; s < senseCount; s++) {
      const pos = varint();
      if (pos > table.length) {
        throw new Error(`${MAGIC}: unknown part of speech ${pos}`);
      }
      const len = varint();
      if (at + len > bytes.length) {
        throw new Error(`${MAGIC}: string overruns the file`);
      }
      const from = at;
      at += len;
      const parts: DefPart[] = [];
      const linkCount = varint();
      if (linkCount > bytes.length - at) {
        throw new Error(`${MAGIC}: more links than bytes`);
      }
      let end = 0;
      for (let k = 0; k < linkCount; k++) {
        const start = end + varint();
        const run = varint();
        const id = varint();
        if (run === 0 || start + run > len) {
          throw new Error(`${MAGIC}: link outside its sense`);
        }
        if (id >= n) throw new Error(`${MAGIC}: node ${id} out of range`);
        if (start > end) parts.push(text(from + end, from + start));
        parts.push({ text: text(from + start, from + start + run), id });
        end = start + run;
      }
      if (end < len || parts.length === 0) {
        parts.push(text(from + end, from + len));
      }
      const sense: DefSense = { parts };
      if (pos > 0) sense.pos = table[pos - 1]!;
      senses.push(sense);
    }
    nodesOut.push(senses);
  }
  if (at !== bytes.length) throw new Error(`${MAGIC}: trailing bytes`);

  return {
    first,
    count,
    senses(id) {
      if (!Number.isInteger(id) || id < first || id >= first + count) {
        throw new RangeError(`word id ${id} outside this shard`);
      }
      return nodesOut[id - first]!;
    },
  };
}
