import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const budget = 60 * 1024;
const html = readFileSync("dist/index.html", "utf8");
const scripts = [
  ...html.matchAll(
    /<(?:script|link)[^>]+(?:src|href)="\/(assets\/[^"]+\.js)"/g,
  ),
].map((m) => m[1]);
if (scripts.length === 0) {
  console.error("no first-load scripts found in dist/index.html");
  process.exit(1);
}
const known = new Set(readdirSync("dist/assets").map((f) => `assets/${f}`));
let total = 0;
for (const s of scripts) {
  if (!known.has(s)) throw new Error(`missing ${s}`);
  total += gzipSync(readFileSync(join("dist", s))).length;
}
console.log(
  `first-load JS: ${(total / 1024).toFixed(1)} KB gzipped of ${budget / 1024} KB`,
);
if (total > budget) process.exit(1);
