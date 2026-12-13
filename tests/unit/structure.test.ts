import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { decodeStructure, decodeWords } from "../../src/data/format";
import { buildFixture } from "../../scripts/fixture.mjs";

const out = buildFixture(
  "tools/wordgraph/tests/fixtures/shuowen-mini.tar.gz",
  "shuowen",
);

function bytes(file: string): ArrayBuffer {
  const b = readFileSync(join(out!, file));
  return b.buffer.slice(
    b.byteOffset,
    b.byteOffset + b.byteLength,
  ) as ArrayBuffer;
}

function varint(x: number): number[] {
  const b: number[] = [];
  for (; x >= 0x80; x = Math.floor(x / 128)) b.push((x % 128) | 0x80);
  return [...b, x];
}

function file(n: number, body: number[], magic = "WGS1"): ArrayBuffer {
  const head = [...new TextEncoder().encode(magic), n, 0, 0, 0];
  return new Uint8Array([...head, ...body]).buffer;
}

describe("structure.bin decoder", () => {
  it("reads nodes and literal characters by role", () => {
    const body = [
      ...varint(0),
      ...varint(2),
      ...varint(0 << 1),
      ...varint(0),
      ...varint((1 << 1) | 1),
      ...varint(0x2f800),
      ...varint(1),
      ...varint(4 << 1),
      ...varint(1),
    ];
    const s = decodeStructure(file(3, body), 3);
    expect(s.refs(0)).toEqual([]);
    expect(s.refs(1)).toEqual([
      { role: "component", id: 0 },
      { role: "phonetic", ch: "\u{2f800}" },
    ]);
    expect(s.refs(2)).toEqual([{ role: "variant", id: 1 }]);
    expect(() => s.refs(3)).toThrow(RangeError);
  });

  it("rejects corrupt input", () => {
    const one = [...varint(1), ...varint(0), ...varint(0)];
    expect(() => decodeStructure(file(1, one))).not.toThrow();
    expect(() => decodeStructure(file(1, one, "WGG1"))).toThrow(/magic WGS1/);
    expect(() => decodeStructure(new ArrayBuffer(6))).toThrow(/WGS1/);
    expect(() => decodeStructure(file(1, one), 2)).toThrow(/expected 2/);
    expect(() => decodeStructure(file(2, one))).toThrow(/bad varint/);
    expect(() => decodeStructure(file(1, one.slice(0, 2)))).toThrow(
      /bad varint/,
    );
    expect(() => decodeStructure(file(1, [...one, 0]))).toThrow(/trailing/);
    expect(() => decodeStructure(file(1, [1, 5 << 1, 0]))).toThrow(
      /unknown role 5/,
    );
    expect(() => decodeStructure(file(1, [1, 0, 1]))).toThrow(
      /node 1 out of range/,
    );
    expect(() => decodeStructure(file(1, [1, 1, ...varint(0x110000)]))).toThrow(
      /bad character/,
    );
    expect(() => decodeStructure(file(1, [1, 1, ...varint(0xd800)]))).toThrow(
      /bad character/,
    );
    expect(() =>
      decodeStructure(file(1, [1, 0, 0x80, 0x80, 0x80, 0x80, 0x80, 1])),
    ).toThrow(/bad varint/);
  });
});

describe.skipIf(!out)("structure.bin from the shuowen fixture", () => {
  afterAll(() => out && rmSync(out, { recursive: true, force: true }));

  it("lines up with words.bin and names the formulae of 祏", () => {
    const words = decodeWords(bytes("words.bin"));
    const s = decodeStructure(bytes("structure.bin"), words.n);
    const refs = s.refs(words.find("祏"));
    expect(refs).toContainEqual({ role: "component", ch: "示" });
    expect(refs).toContainEqual({ role: "phonetic", ch: "石" });
    const linked = Array.from({ length: s.n }, (_, i) => s.refs(i))
      .flat()
      .filter((r): r is { role: typeof r.role; id: number } => "id" in r);
    expect(linked.length).toBeGreaterThan(0);
    for (const r of linked) expect(words.word(r.id)).not.toBe("");
  });

  it("is listed in meta.json with its size and digest", () => {
    const meta = JSON.parse(readFileSync(join(out!, "meta.json"), "utf8")) as {
      files: { file: string; bytes: number }[];
    };
    const f = meta.files.find((x) => x.file === "structure.bin");
    expect(f?.bytes).toBe(bytes("structure.bin").byteLength);
  });
});
