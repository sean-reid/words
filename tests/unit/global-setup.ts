import { buildFixture } from "../../scripts/fixture.mjs";

export default function setup() {
  if (!process.env.WORDGRAPH_OUT) {
    const out = buildFixture();
    if (out) process.env.WORDGRAPH_OUT = out;
  }
}
