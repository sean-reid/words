import { appendFileSync, readFileSync } from "node:fs";
import { matrixIds } from "./data-index.mjs";

const ids = matrixIds(readFileSync(process.argv[2], "utf8")).join(",");
console.log(`ids=${ids}`);
if (process.env.GITHUB_OUTPUT)
  appendFileSync(process.env.GITHUB_OUTPUT, `ids=${ids}\n`);
