import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildFixture } from "../../scripts/fixture.mjs";

const fixtures = "tools/wordgraph/tests/fixtures";
const CASES = [
  ["webster-1913", `${fixtures}/webster-mini.txt`],
  ["shuowen", `${fixtures}/shuowen-mini.tar.gz`],
  ["wordnet", `${fixtures}/wordnet-senses`],
  ["wiktionary-en", `${fixtures}/wiktionary.jsonl`],
  ["wiktionary-fr", `${fixtures}/wiktionary-fr.jsonl`],
  ["toki-pona", `${fixtures}/toki-pona.toml`],
] as const;

function files(dir: string, rel = ""): string[] {
  return readdirSync(join(dir, rel)).flatMap((name) => {
    const path = join(rel, name);
    return statSync(join(dir, path)).isDirectory() ? files(dir, path) : [path];
  });
}

describe.skipIf(!process.env.WORDGRAPH_OUT)("tool output", () => {
  it.each(CASES)(
    "is byte-identical across runs for %s",
    (id, input) => {
      const a = buildFixture(input, id)!;
      const b = buildFixture(input, id)!;
      const names = files(a);
      expect(names).toContain("meta.json");
      expect(files(b)).toEqual(names);
      for (const name of names) {
        expect(
          readFileSync(join(a, name)).equals(readFileSync(join(b, name))),
          name,
        ).toBe(true);
      }
    },
    60_000,
  );
});
