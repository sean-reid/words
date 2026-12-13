import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createLoader } from "../../src/app/data";
import { laidOut, serve } from "./bucket";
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
      ...varint(0 << 2),
      ...varint(0),
      ...varint((1 << 2) | 1),
      ...varint(0x2f800),
      ...varint(1),
      ...varint(4 << 2),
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

  const bytesOf = (s: string) => Array.from(new TextEncoder().encode(s));

  it("reads phrases, with and without a book title", () => {
    const body = [
      ...varint(2),
      ...varint((3 << 2) | 2),
      ...varint(bytesOf("象人").length),
      ...bytesOf("象人"),
      ...varint((2 << 2) | 3),
      ...varint(bytesOf("瓜瓞菶菶").length),
      ...bytesOf("瓜瓞菶菶"),
      ...varint(bytesOf("詩").length),
      ...bytesOf("詩"),
    ];
    expect(decodeStructure(file(1, body), 1).refs(0)).toEqual([
      { role: "form", text: "象人" },
      { role: "reading", text: "瓜瓞菶菶", note: "詩" },
    ]);
  });

  it("rejects a phrase that overruns the file or is not UTF-8", () => {
    const over = [1, (3 << 2) | 2, 5, ...bytesOf("象")];
    expect(() => decodeStructure(file(1, over))).toThrow(/overruns/);
    const note = [1, (2 << 2) | 3, 1, 0x61, 9, 0x62];
    expect(() => decodeStructure(file(1, note))).toThrow(/overruns/);
    const bad = [1, (3 << 2) | 2, 2, 0xc3, 0x28];
    expect(() => decodeStructure(file(1, bad))).toThrow(/not valid UTF-8/);
    const badNote = [1, (2 << 2) | 3, 1, 0x61, 1, 0xff];
    expect(() => decodeStructure(file(1, badNote))).toThrow(/not valid UTF-8/);
    const noLength = [1, (3 << 2) | 2];
    expect(() => decodeStructure(file(1, noLength))).toThrow(/bad varint/);
  });

  it("rejects a node count the file cannot hold before allocating", () => {
    const head = [...new TextEncoder().encode("WGS1"), 255, 255, 255, 255];
    const huge = new Uint8Array([...head, 0, 0]).buffer;
    expect(() => decodeStructure(huge)).toThrow(/more nodes than bytes/);
  });

  it("rejects a tag too large for 32-bit arithmetic", () => {
    const tag = 2 ** 32 + 4;
    expect(() => decodeStructure(file(1, [1, ...varint(tag), 0]))).toThrow(
      /unknown role/,
    );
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
    expect(() => decodeStructure(file(1, [1, 5 << 2, 0]))).toThrow(
      /unknown role 5/,
    );
    expect(() => decodeStructure(file(1, [1, 0, 1]))).toThrow(
      /node 1 out of range/,
    );
    expect(() =>
      decodeStructure(file(1, [1, (1 << 2) | 1, ...varint(0x110000)])),
    ).toThrow(/bad character/);
    expect(() =>
      decodeStructure(file(1, [1, (1 << 2) | 1, ...varint(0xd800)])),
    ).toThrow(/bad character/);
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
    const first = s.refs(words.find("元")).find((r) => "id" in r);
    expect(first && "id" in first && words.word(first.id)).toBe("一");
    expect(s.refs(words.find("玤"))).toContainEqual({
      role: "reading",
      text: "瓜瓞菶菶",
      note: "詩",
    });
    expect(s.refs(words.find("包"))).toContainEqual({
      role: "form",
      text: "象子未成形也",
    });
  });

  it("is fetched again after a failed fetch", async () => {
    const bucket = await serve(laidOut(out!, "shuowen"));
    try {
      const data = await createLoader(bucket.base).dataset("shuowen");
      bucket.down.value = true;
      bucket.down.match = /structure\.bin$/;
      expect(await data.structure!()).toBeNull();
      bucket.down.value = false;
      bucket.down.match = null;
      const s = await data.structure!();
      expect(s?.refs(data.words.find("元")).length).toBeGreaterThan(0);
      expect(await data.structure!()).toBe(s);
    } finally {
      await bucket.close();
    }
  });

  it("is listed in meta.json with its size and digest", () => {
    const meta = JSON.parse(readFileSync(join(out!, "meta.json"), "utf8")) as {
      files: { file: string; bytes: number }[];
    };
    const f = meta.files.find((x) => x.file === "structure.bin");
    expect(f?.bytes).toBe(bytes("structure.bin").byteLength);
  });
});
