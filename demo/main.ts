import { decodeGraph, decodeMetrics, decodeWords } from "../src/data/format";
import "../src/ui/word.css";
import { type Dataset, plainClick } from "../src/ui/context";
import { attachPath } from "../src/ui/path";
import { attachSearch } from "../src/ui/search";
import { renderWord } from "../src/ui/word";

const bin = async (f: string) => (await fetch(`/demo-data/${f}`)).arrayBuffer();
const data: Dataset = {
  dict: "demo",
  words: decodeWords(await bin("words.bin")),
  graph: decodeGraph(await bin("graph.bin")),
  metrics: decodeMetrics(await bin("metrics.bin")),
};

const el = document.getElementById("word")!;
const cap =
  Number(new URLSearchParams(location.search).get("cap")) || undefined;
const view = (id: number) =>
  renderWord(el, { data, id, cap, hideFunctionWords: false, onClose: close });
const route = () => {
  const word = decodeURIComponent(location.pathname.split("/")[2] ?? "");
  const id = word ? data.words.find(word) : -1;
  if (id >= 0) view(id);
  else el.replaceChildren();
};
function close() {
  history.pushState(null, "", "/demo/");
  route();
}
const show = (id: number) => {
  history.pushState(
    null,
    "",
    `/demo/${encodeURIComponent(data.words.word(id))}`,
  );
  view(id);
};
document.addEventListener("click", (e) => {
  const a = (e.target as Element).closest<HTMLAnchorElement>(
    "a[href^='/demo/']",
  );
  if (!a || e.defaultPrevented || !plainClick(e)) return;
  e.preventDefault();
  show(data.words.find(decodeURIComponent(a.pathname.split("/")[2]!)));
});
addEventListener("popstate", route);

attachSearch(document.getElementById("find") as HTMLInputElement, {
  words: data.words,
  onPick: (id) => show(id),
});
const pathEl = document.getElementById("path")!;
attachPath(pathEl, {
  data,
  onPath: (ids) => (pathEl.dataset.path = ids ? ids.join(",") : ""),
});
route();

const lists = new URLSearchParams(location.search).get("lists");
if (lists) {
  const [defined, helps] = lists.split(",").map(Number) as [number, number];
  const n = Math.max(defined, helps) + 1;
  const flags = Uint8Array.from({ length: n }, (_, i) => (i % 5 === 0 ? 8 : 0));
  const synthetic: Dataset = {
    dict: "demo",
    words: {
      n,
      word: (i) => `w${i}`,
      find: () => -1,
      prefix: () => [],
    },
    graph: data.graph,
    metrics: {
      n,
      pagerank: new Float32Array(n),
      scc: new Uint32Array(n),
      band: new Uint8Array(n),
      depth: new Uint8Array(n),
      shortestCycle: new Uint8Array(n),
      flags,
    },
  };
  const ids = (k: number) => Array.from({ length: k }, (_, i) => i + 1);
  renderWord(el, {
    data: synthetic,
    id: 0,
    nb: { defined: ids(defined), helps: ids(helps), mutual: [] },
    hideFunctionWords: new URLSearchParams(location.search).has("hide"),
  });
} else route();
