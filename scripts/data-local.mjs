import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { publishDict, publishLatest } from "./publish-data.mjs";

const BIN = "tools/wordgraph/target/release/wordgraph";
const usage = `usage: data-local.mjs <id>=<source> ...
  ids: webster-1913, wordnet, wiktionary-en, wiktionary-fr, wiktionary-de, wiktionary-ru, wiktionary-nl, wiktionary-pl, wiktionary-cs, wiktionary-el, wiktionary-simple, wiktionary-pt, wiktionary-es, wiktionary-it, wiktionary-ja, wiktionary-zh, wiktionary-vi, toki-pona, shuowen, reta-vortaro, johnson-1755
  WORDS_DATA is the output directory (default node_modules/.cache/words-data)`;

async function main() {
  const pairs = process.argv.slice(2).map((a) => a.split(/=(.*)/s));
  if (pairs.length === 0 || pairs.some(([id, src]) => !id || !src)) {
    throw new Error(usage);
  }
  const root = resolve(
    process.env.WORDS_DATA ?? "node_modules/.cache/words-data",
  );
  const version = `${new Date().toISOString().slice(0, 10)}.0`;
  const work = mkdtempSync(join(tmpdir(), "words-data-"));
  const manifest = ["--release", "--locked", "--manifest-path"];
  const built = spawnSync(
    "cargo",
    ["build", ...manifest, "tools/wordgraph/Cargo.toml"],
    { stdio: "inherit" },
  );
  if (built.status !== 0) throw new Error("cargo build failed");
  const put = async (key, file) => {
    const dest = join(root, key);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(file, dest);
  };
  try {
    for (const [id, source] of pairs) {
      const run = spawnSync(BIN, [id, resolve(source), join(work, id)], {
        stdio: "inherit",
      });
      if (run.status !== 0) throw new Error(`wordgraph failed for ${id}`);
      await publishDict(join(work, id), id, version, {}, put);
    }
    await publishLatest(
      version,
      work,
      pairs.map(([id]) => id),
      {},
      put,
    );
    console.log(`wrote ${root}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(`error: ${e.message}`);
  process.exit(1);
});
