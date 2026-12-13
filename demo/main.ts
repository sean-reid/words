import { decodeGraph, decodeMetrics, decodeWords } from "../src/data/format";
import "../src/ui/word.css";
import type { Dataset } from "../src/ui/context";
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
const show = (id: number) => {
  renderWord(el, {
    data,
    id,
    hideFunctionWords: false,
    onClose: () => el.replaceChildren(),
  });
  history.pushState(
    null,
    "",
    `/demo/${encodeURIComponent(data.words.word(id))}`,
  );
};
const route = () => {
  const word = decodeURIComponent(location.pathname.split("/")[2] ?? "");
  const id = word ? data.words.find(word) : -1;
  if (id >= 0) renderWord(el, { data, id, hideFunctionWords: false });
  else el.replaceChildren();
};
document.addEventListener("click", (e) => {
  const a = (e.target as Element).closest<HTMLAnchorElement>(
    "a[href^='/demo/']",
  );
  if (!a || e.defaultPrevented) return;
  e.preventDefault();
  show(data.words.find(decodeURIComponent(a.pathname.split("/")[2]!)));
});
addEventListener("popstate", route);

attachSearch(document.getElementById("find") as HTMLInputElement, {
  words: data.words,
  onPick: (id) => show(id),
});
attachPath(document.getElementById("path")!, { data });
route();
