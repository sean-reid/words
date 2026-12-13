import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLoader } from "../../src/app/data";
import { decodeDefs } from "../../src/data/defs";
import { decodeWords } from "../../src/data/format";
import { buildFixture } from "../../scripts/fixture.mjs";
import { VERSION, laidOut, serve } from "./bucket";

const enc = new TextEncoder();
const bytesOf = (s: string) => Array.from(enc.encode(s));

function varint(x: number): number[] {
  const b: number[] = [];
  for (; x >= 0x80; x = Math.floor(x / 128)) b.push((x % 128) | 0x80);
  return [...b, x];
}

const u32 = (x: number) => [x & 255, (x >> 8) & 255, (x >> 16) & 255, x >>> 24];

function file(
  n: number,
  first: number,
  count: number,
  body: number[],
  magic = "WGD1",
): ArrayBuffer {
  const head = [...bytesOf(magic), ...u32(n), ...u32(first), ...u32(count)];
  return new Uint8Array([...head, ...body]).buffer;
}

const str = (s: string) => [...varint(enc.encode(s).length), ...bytesOf(s)];
const sense = (pos: number, text: string, links: number[][] = []) => [
  ...varint(pos),
  ...str(text),
  ...varint(links.length),
  ...links.flatMap(([gap, len, id]) => [
    ...varint(gap!),
    ...varint(len!),
    ...varint(id!),
  ]),
];

describe("defs shard decoder", () => {
  it("reads senses, parts of speech and links by byte offset", () => {
    const body = [
      ...varint(1),
      ...str("noun"),
      ...varint(2),
      ...sense(1, "ab дом cd", [[3, 6, 4]]),
      ...sense(0, "plain"),
      ...varint(0),
    ];
    const d = decodeDefs(file(6, 2, 2, body), 6);
    expect(d.first).toBe(2);
    expect(d.count).toBe(2);
    expect(d.senses(2)).toEqual([
      { pos: "noun", parts: ["ab ", { text: "дом", id: 4 }, " cd"] },
      { parts: ["plain"] },
    ]);
    expect(d.senses(3)).toEqual([]);
    expect(() => d.senses(1)).toThrow(RangeError);
    expect(() => d.senses(4)).toThrow(RangeError);
  });

  it("keeps a link at either end of a sense without empty parts", () => {
    const body = [...varint(0), ...varint(1), ...sense(0, "star", [[0, 4, 0]])];
    expect(decodeDefs(file(1, 0, 1, body)).senses(0)).toEqual([
      { parts: [{ text: "star", id: 0 }] },
    ]);
  });

  const ok = [...varint(0), ...varint(1), ...sense(0, "ab", [[0, 2, 0]])];

  it("rejects corrupt input", () => {
    expect(() => decodeDefs(file(1, 0, 1, ok))).not.toThrow();
    expect(() => decodeDefs(file(1, 0, 1, ok, "WGS1"))).toThrow(/magic WGD1/);
    expect(() => decodeDefs(new ArrayBuffer(10))).toThrow(/truncated/);
    expect(() => decodeDefs(file(1, 0, 1, ok), 2)).toThrow(/expected 2/);
    expect(() => decodeDefs(file(1, 0, 1, [...ok, 0]))).toThrow(/trailing/);
    expect(() => decodeDefs(file(1, 0, 1, ok.slice(0, -1)))).toThrow(
      /bad varint/,
    );
    expect(() => decodeDefs(file(3, 2, 2, ok))).toThrow(/outside 3/);
  });

  it("rejects a count the file cannot hold before allocating", () => {
    expect(() => decodeDefs(file(2 ** 31, 0, 2 ** 31, [0]))).toThrow(
      /more nodes than bytes/,
    );
    expect(() => decodeDefs(file(1, 0, 1, [...varint(2 ** 28), 0]))).toThrow(
      /more parts of speech than bytes/,
    );
    expect(() => decodeDefs(file(1, 0, 1, [0, ...varint(2 ** 28), 0]))).toThrow(
      /more senses than bytes/,
    );
    expect(() =>
      decodeDefs(file(1, 0, 1, [0, 1, 0, ...str("a"), ...varint(2 ** 28)])),
    ).toThrow(/more links than bytes/);
  });

  it("rejects strings that overrun the file or are not UTF-8", () => {
    expect(() => decodeDefs(file(1, 0, 1, [0, 1, 0, 9, 0x61]))).toThrow(
      /overruns/,
    );
    expect(() => decodeDefs(file(1, 0, 1, [1, 9, 0x61]))).toThrow(/overruns/);
    expect(() =>
      decodeDefs(file(1, 0, 1, [0, 1, 0, 2, 0xc3, 0x28, 0])),
    ).toThrow(/not valid UTF-8/);
    expect(() =>
      decodeDefs(file(1, 0, 1, [1, 2, 0xff, 0xfe, 1, 0, 1, 0, 0, 0])),
    ).toThrow(/not valid UTF-8/);
  });

  it("rejects a link that leaves its sense or splits a character", () => {
    const sensed = (links: number[][], text = "abcd") => [
      0,
      1,
      ...sense(0, text, links),
    ];
    expect(() => decodeDefs(file(5, 0, 1, sensed([[2, 3, 0]])))).toThrow(
      /link outside its sense/,
    );
    expect(() => decodeDefs(file(5, 0, 1, sensed([[5, 1, 0]])))).toThrow(
      /link outside its sense/,
    );
    expect(() => decodeDefs(file(5, 0, 1, sensed([[0, 0, 0]])))).toThrow(
      /link outside its sense/,
    );
    expect(() =>
      decodeDefs(
        file(
          5,
          0,
          1,
          sensed([
            [0, 2, 0],
            [0, 3, 1],
          ]),
        ),
      ),
    ).toThrow(/link outside its sense/);
    expect(() => decodeDefs(file(5, 0, 1, sensed([[1, 1, 0]], "дом")))).toThrow(
      /not valid UTF-8/,
    );
  });

  it("rejects a node id out of range and an unknown part of speech", () => {
    expect(() =>
      decodeDefs(file(5, 0, 1, [0, 1, ...sense(0, "ab", [[0, 2, 5]])])),
    ).toThrow(/node 5 out of range/);
    expect(() => decodeDefs(file(5, 0, 1, [0, 1, ...sense(1, "ab")]))).toThrow(
      /unknown part of speech 1/,
    );
  });
});

function viewOf(dir: string, name: string): ArrayBuffer {
  const b = readFileSync(join(dir, name));
  return b.buffer.slice(
    b.byteOffset,
    b.byteOffset + b.byteLength,
  ) as ArrayBuffer;
}

describe.skipIf(!process.env.WORDGRAPH_OUT)(
  "defs written by the Webster fixture",
  () => {
    const out = process.env.WORDGRAPH_OUT!;
    let words: ReturnType<typeof decodeWords>;
    let shard: ReturnType<typeof decodeDefs>;
    beforeAll(() => {
      words = decodeWords(viewOf(out, "words.bin"));
      shard = decodeDefs(viewOf(out, "defs/000.bin"), words.n);
    });

    it("covers every word and links tokens to the words they name", () => {
      expect(shard.first).toBe(0);
      expect(shard.count).toBe(words.n);
      const star = shard.senses(words.find("star"));
      expect(star).toHaveLength(1);
      const linked = star[0]!.parts.flatMap((p) =>
        typeof p === "string" ? [] : [[p.text, words.word(p.id)]],
      );
      expect(linked).toEqual([
        ["bright", "bright"],
        ["light", "light"],
        ["sky", "sky"],
        ["sun", "sun"],
      ]);
    });

    it("leaves function words as plain text", () => {
      const star = shard.senses(words.find("star"))[0]!;
      const text = star.parts
        .map((p) => (typeof p === "string" ? p : p.text))
        .join("");
      expect(text).toBe("A bright point of light in the sky, like the sun.");
      const named = star.parts
        .filter((p) => typeof p !== "string")
        .map((p) => (typeof p === "string" ? p : p.text));
      expect(named).not.toContain("of");
      expect(named).not.toContain("the");
    });

    it("links name the in-neighbours of the word in graph.bin", async () => {
      const { decodeGraph } = await import("../../src/data/format");
      const g = decodeGraph(viewOf(out, "graph.bin"));
      const flags = new Uint8Array(
        viewOf(out, "metrics.bin"),
        8 + 8 * words.n + 3 * words.n,
        words.n,
      );
      for (let v = 0; v < words.n; v++) {
        const got = new Set(
          shard
            .senses(v)
            .flatMap((s) => s.parts)
            .flatMap((p) => (typeof p === "string" ? [] : [p.id])),
        );
        const want = new Set<number>();
        for (let u = 0; u < words.n; u++) {
          const outs = g.outAdj.subarray(g.outOff[u]!, g.outOff[u + 1]!);
          if (outs.includes(v) && !(flags[u]! & 8)) want.add(u);
        }
        expect([...got].sort(), words.word(v)).toEqual([...want].sort());
      }
    });
  },
);

describe("the loader and definition shards", () => {
  const out = buildFixture();
  afterAll(() => out && rmSync(out, { recursive: true, force: true }));

  it.skipIf(!out)(
    "fetches the shard of the word, memoises it, and fetches again after a failure",
    async () => {
      const bucket = await serve(laidOut(out!));
      try {
        const data = await createLoader(bucket.base).dataset("webster-1913");
        const id = data.words.find("sun");
        const shardUrl = `/data/${VERSION}/webster-1913/defs/000.bin`;
        bucket.down.value = true;
        bucket.down.match = /defs\/000\.bin$/;
        expect(await data.definitions!(id)).toBeNull();
        bucket.down.value = false;
        bucket.down.match = null;
        const senses = await data.definitions!(id);
        expect(senses?.[0]?.parts.length).toBeGreaterThan(1);
        await data.definitions!(data.words.find("star"));
        expect(bucket.hits.filter((h) => h === shardUrl)).toHaveLength(2);
      } finally {
        await bucket.close();
      }
    },
  );

  it.skipIf(!out)("asks only for the shard that holds the word", async () => {
    const bucket = await serve(laidOut(out!));
    try {
      const real = (u: string) => fetch(u);
      const meta = await (
        await real(`${bucket.base}/${VERSION}/webster-1913/meta.json`)
      ).json();
      const n = meta.nodes as number;
      const size = 4;
      const shards = Math.ceil(n / size);
      meta.defs_shard = size;
      for (let i = 0; i < shards; i++) {
        meta.files.push({ file: `defs/00${i}.bin`, bytes: 0, gzip: 0 });
      }
      const asked: string[] = [];
      const fetcher = (async (url: string) => {
        if (url.endsWith("/meta.json")) return Response.json(meta);
        const m = /defs\/00(\d)\.bin$/.exec(url);
        if (!m) return real(url);
        asked.push(m[0]);
        const first = Number(m[1]) * size;
        const count = Math.min(size, n - first);
        const body = [
          0,
          ...Array.from({ length: count }, (_, k) => [
            1,
            ...sense(0, `node ${first + k}`),
          ]).flat(),
        ];
        return new Response(file(n, first, count, body));
      }) as typeof fetch;
      const data = await createLoader(bucket.base, fetcher).dataset(
        "webster-1913",
      );
      const last = n - 1;
      expect((await data.definitions!(last))?.[0]?.parts).toEqual([
        `node ${last}`,
      ]);
      await data.definitions!(last - 1);
      expect(asked).toEqual([`defs/00${Math.floor(last / size)}.bin`]);
      await data.definitions!(0);
      expect(asked).toEqual([
        `defs/00${Math.floor(last / size)}.bin`,
        "defs/000.bin",
      ]);
    } finally {
      await bucket.close();
    }
  });

  it.skipIf(!out)(
    "treats a shard in the wrong place as a failed load",
    async () => {
      const bucket = await serve(laidOut(out!));
      try {
        const meta = await (
          await fetch(`${bucket.base}/${VERSION}/webster-1913/meta.json`)
        ).json();
        const n = meta.nodes as number;
        meta.defs_shard = 4;
        for (let i = 0; i < Math.ceil(n / 4); i++) {
          meta.files.push({ file: `defs/00${i}.bin`, bytes: 0, gzip: 0 });
        }
        const fetcher = (async (url: string) => {
          if (url.endsWith("/meta.json")) return Response.json(meta);
          if (!/defs\/00\d\.bin$/.test(url)) return fetch(url);
          return new Response(
            file(n, 0, n, [0, ...Array.from({ length: n }, () => 0)]),
          );
        }) as typeof fetch;
        const data = await createLoader(bucket.base, fetcher).dataset(
          "webster-1913",
        );
        // The stub covers every node, so only the first-node check can refuse it.
        expect(await data.definitions!(n - 1)).toBeNull();
      } finally {
        await bucket.close();
      }
    },
  );
});
