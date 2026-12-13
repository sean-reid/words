import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const list = readFileSync("scripts/rare-han-codepoints.txt", "utf8")
  .split("\n")
  .filter((l) => l && !l.startsWith("#"))
  .map((l) => parseInt(l, 16));

const css = readFileSync("src/style.css", "utf8");

// Reads the cmap (format 12 and 4) of a woff2 by decoding it with the platform's brotli.
async function cmapOf(file: string): Promise<Set<number>> {
  const { brotliDecompressSync } = await import("node:zlib");
  const buf = readFileSync(file);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  expect(dv.getUint32(0)).toBe(0x774f4632);
  const numTables = dv.getUint16(12);
  const compressedSize = dv.getUint32(20);
  let pos = 48;
  const base128 = () => {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const b = dv.getUint8(pos++);
      v = v * 128 + (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return v;
  };
  const known = [
    "cmap",
    "head",
    "hhea",
    "hmtx",
    "maxp",
    "name",
    "OS/2",
    "post",
    "cvt ",
    "fpgm",
    "glyf",
    "loca",
    "prep",
    "CFF ",
    "VORG",
    "EBDT",
    "EBLC",
    "gasp",
    "hdmx",
    "kern",
    "LTSH",
    "PCLT",
    "VDMX",
    "vhea",
    "vmtx",
    "BASE",
    "GDEF",
    "GPOS",
    "GSUB",
    "EBSC",
    "JSTF",
    "MATH",
    "CBDT",
    "CBLC",
    "COLR",
    "CPAL",
    "SVG ",
    "sbix",
    "acnt",
    "avar",
    "bdat",
    "bloc",
    "bsln",
    "cvar",
    "fdsc",
    "feat",
    "fmtx",
    "fvar",
    "gvar",
    "hsty",
    "just",
    "lcar",
    "mort",
    "morx",
    "opbd",
    "prop",
    "trak",
    "Zapf",
    "Silf",
    "Glat",
    "Gloc",
    "Feat",
    "Sill",
  ];
  const tables: { tag: string; len: number }[] = [];
  for (let i = 0; i < numTables; i++) {
    const flags = dv.getUint8(pos++);
    const idx = flags & 0x3f;
    const tag =
      idx === 63
        ? buf.subarray(pos, (pos += 4)).toString("latin1")
        : known[idx]!;
    const transform = (flags >> 6) & 3;
    const orig = base128();
    const glyfLike = tag === "glyf" || tag === "loca";
    const transformed = glyfLike ? transform === 0 : transform !== 0;
    tables.push({ tag, len: transformed ? base128() : orig });
  }
  const data = brotliDecompressSync(buf.subarray(pos, pos + compressedSize));
  let off = 0;
  let cmap: Buffer | undefined;
  for (const t of tables) {
    if (t.tag === "cmap") cmap = data.subarray(off, off + t.len);
    off += t.len;
  }
  const c = new DataView(cmap!.buffer, cmap!.byteOffset, cmap!.byteLength);
  const out = new Set<number>();
  for (let i = 0; i < c.getUint16(2); i++) {
    const at = c.getUint32(4 + i * 8 + 4);
    const fmt = c.getUint16(at);
    if (fmt === 12) {
      for (let g = 0; g < c.getUint32(at + 12); g++) {
        const s = c.getUint32(at + 16 + g * 12);
        const e = c.getUint32(at + 20 + g * 12);
        for (let cp = s; cp <= e; cp++) out.add(cp);
      }
    } else if (fmt === 4) {
      const segs = c.getUint16(at + 6) / 2;
      for (let g = 0; g < segs; g++) {
        const e = c.getUint16(at + 14 + g * 2);
        const s = c.getUint16(at + 16 + segs * 2 + g * 2);
        for (let cp = s; cp <= e && cp !== 0xffff; cp++) out.add(cp);
      }
    }
  }
  return out;
}

function faces() {
  return [
    ...css.matchAll(
      /font-family: "Words Han";\s+src: url\("([^"]+)"\)[^;]*;\s+unicode-range: ([^;]+);/g,
    ),
  ].map((m) => ({
    file: `public${m[1]}`,
    ranges: m[2]!.split(",").map((r) => {
      const [a, b = a] = r.trim().slice(2).split("-");
      return [parseInt(a!, 16), parseInt(b!, 16)] as const;
    }),
  }));
}

describe("Words Han", () => {
  it("lists code points in the rare ranges", () => {
    expect(list.length).toBeGreaterThan(3000);
    expect(list.every((c) => c >= 0x3400)).toBe(true);
    expect(new Set(list).size).toBe(list.length);
  });

  it("has the unicode-range of each face inside its font and over the list", async () => {
    const all = faces();
    expect(all).toHaveLength(2);
    const covered = new Set<number>();
    for (const { file, ranges } of all) {
      const cmap = await cmapOf(file);
      for (const c of list) {
        if (ranges.some(([a, b]) => c >= a && c <= b)) {
          expect(cmap.has(c), `U+${c.toString(16)} in ${file}`).toBe(true);
          covered.add(c);
        }
      }
    }
    expect(covered.size).toBe(list.length);
  });

  it("matches the Shuowen commit pinned for the data build", () => {
    const flow = readFileSync(".github/workflows/data.yml", "utf8");
    const pinned = /shuowenjiezi\/shuowen\/tar\.gz\/([0-9a-f]{40})/.exec(
      flow,
    )![1];
    const listed = /^# source ([0-9a-f]{40})$/m.exec(
      readFileSync("scripts/rare-han-codepoints.txt", "utf8"),
    )![1];
    expect(
      listed,
      "run scripts/rare-han.py build after bumping the source",
    ).toBe(pinned);
  });
});
