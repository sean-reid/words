import type { Metrics } from "../data/format";

export interface Counts {
  defined: number;
  helps: number;
  mutual: number;
}

const SELF_LOOP = 16;
const UNREACHABLE = 255;

const n = (x: number, one: string, many: string) =>
  `${x.toLocaleString("en-US")} ${x === 1 ? one : many}`;

function standing(m: Metrics, id: number): string {
  const depth = m.depth[id]!;
  const away =
    depth > 0 && depth !== UNREACHABLE
      ? ` It is ${n(depth, "step", "steps")} from the kernel.`
      : "";
  switch (m.band[id]) {
    case 0:
      return "In the core.";
    case 1:
      return "In the kernel, outside the core.";
    case 2:
      return `Outside the kernel, but used to define other words.${away}`;
    case 3:
      return `Never used to define another word.${away}`;
    default:
      return "Can't be reached from the kernel.";
  }
}

function loop(m: Metrics, id: number): string {
  if (m.flags[id]! & SELF_LOOP) return "Its definition uses the word itself.";
  const len = m.shortestCycle[id]!;
  if (len < 2) return "";
  return `The shortest definition loop through it is ${n(len, "word", "words")} long.`;
}

export function describe(m: Metrics, id: number, counts: Counts): string {
  const parts = [
    standing(m, id),
    `Defined by ${n(counts.defined, "word", "words")}, helps define ${counts.helps.toLocaleString("en-US")}.`,
  ];
  if (counts.mutual > 0) {
    parts.push(
      counts.mutual === 1
        ? "1 of them both defines it and is defined by it."
        : `${counts.mutual.toLocaleString("en-US")} of them both define it and are defined by it.`,
    );
  }
  const l = loop(m, id);
  if (l) parts.push(l);
  return parts.join(" ");
}
