import "../ui/word.css";
import { createMap, type MapData, type MapView } from "../map";
import { dictHref, wordHref } from "../ui/context";
import { attachPath } from "../ui/path";
import { attachSearch } from "../ui/search";
import { renderMissing, renderWord } from "../ui/word";
import type { Dataset } from "./data";
import type { Route } from "./router";
import type { Store } from "./state";

export interface Host {
  map: HTMLElement;
  word: HTMLElement;
  path: HTMLElement;
  search: HTMLInputElement;
  navigate(path: string): void;
  route: Store<Route>;
  settings: Store<{ functionWords: boolean }>;
}

function mapData({ words, graph, metrics, layout }: Dataset): MapData {
  return {
    n: words.n,
    xy: layout.xy,
    order: layout.order,
    band: metrics.band,
    flags: metrics.flags,
    outOff: graph.outOff,
    outAdj: graph.outAdj,
    inOff: graph.inOff,
    inAdj: graph.inAdj,
    word: (id) => words.word(id),
  };
}

export function mountExplorer(host: Host, data: Dataset): () => void {
  const dict = data.dict.id;
  const ui = {
    dict,
    words: data.words,
    graph: data.graph,
    metrics: data.metrics,
  };
  let map: MapView | undefined;
  try {
    map = createMap(host.map, mapData(data), {
      hideFunctionWords: !host.settings.get().functionWords,
    });
  } catch {
    const note = document.createElement("p");
    note.className = "retry";
    note.setAttribute("role", "alert");
    note.textContent =
      "The map needs WebGL, which this browser does not offer.";
    host.map.append(note);
  }
  map?.onPick((id) =>
    host.navigate(
      id === null ? dictHref(dict) : wordHref(dict, data.words.word(id)),
    ),
  );

  const section = host.path.closest("section");
  const finder = attachPath(host.path, {
    data: ui,
    onPath: (ids) => map?.showPath(ids),
  });
  section?.removeAttribute("hidden");
  const detach = attachSearch(host.search, {
    words: data.words,
    onPick: (_, word) => host.navigate(wordHref(dict, word)),
  });

  let shown = -2;
  const paint = () => {
    const r = host.route.get();
    const hide = !host.settings.get().functionWords;
    map?.setOptions({ hideFunctionWords: hide });
    if (r.kind !== "word" || r.dict !== dict) {
      host.word.classList.remove("ws-word");
      host.word.replaceChildren();
      if (shown !== -1) map?.select(null);
      shown = -1;
      return;
    }
    const close = () => host.navigate(dictHref(dict));
    const id = data.words.find(r.word);
    if (id < 0) {
      renderMissing(host.word, dict, r.word, close);
    } else {
      renderWord(host.word, {
        data: ui,
        id,
        hideFunctionWords: hide,
        onClose: close,
      });
    }
    if (id !== shown) {
      map?.select(id < 0 ? null : id);
      if (id >= 0) map?.focus(id);
    }
    shown = id;
  };
  const offRoute = host.route.subscribe(paint);
  const offSettings = host.settings.subscribe(paint);
  paint();
  if (shown >= 0) host.word.querySelector("h1")?.focus({ preventScroll: true });

  return () => {
    offRoute();
    offSettings();
    detach();
    finder.destroy();
    section?.setAttribute("hidden", "");
    host.word.classList.remove("ws-word");
    host.word.replaceChildren();
    map?.destroy();
  };
}
