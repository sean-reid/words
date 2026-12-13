import "../ui/word.css";
import { createMap, type MapData, type MapView } from "../map";
import { dictHref, wordHref } from "../ui/context";
import { attachPath } from "../ui/path";
import { attachSearch } from "../ui/search";
import { renderMissing, renderWord } from "../ui/word";
import { type Neighbours, neighbours } from "../graph/neighbours";
import type { Dataset } from "./data";
import type { Route } from "./router";
import type { Store } from "./state";

export interface Host {
  map: HTMLElement;
  word: HTMLElement;
  path: HTMLElement;
  search: HTMLInputElement;
  navigate(path: string, replace?: boolean): void;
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

const CACHED = 6;

const idle = (): boolean => {
  const at = document.activeElement;
  return !at || at === document.body || at.matches("aside > h1");
};

export function mountExplorer(host: Host, data: Dataset): () => void {
  const undo: (() => void)[] = [];
  const teardown = () => {
    for (const f of undo.splice(0).reverse()) f();
  };
  try {
    mount(host, data, (f) => undo.push(f));
  } catch (e) {
    teardown();
    throw e;
  }
  return teardown;
}

function mount(host: Host, data: Dataset, onExit: (f: () => void) => void) {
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
    onExit(() => map?.destroy());
  } catch {
    const note = document.createElement("p");
    note.className = "retry";
    note.setAttribute("role", "alert");
    note.textContent =
      "The map needs WebGL, which this browser does not offer.";
    host.map.append(note);
    onExit(() => note.remove());
  }

  let viaMap = false;
  let pathActive = false;
  const reveal = () => {
    if (host.word.getBoundingClientRect().top > innerHeight - 48) {
      host.word.scrollIntoView({ block: "start" });
    }
  };
  const go = (
    path: string,
    o: { replace?: boolean; viaMap?: boolean; reveal?: boolean } = {},
  ) => {
    viaMap = !!o.viaMap;
    try {
      host.navigate(path, o.replace);
    } finally {
      viaMap = false;
    }
    if (o.reveal) reveal();
  };
  map?.onPick((id) =>
    id === null
      ? go(dictHref(dict), { replace: true, viaMap: true })
      : go(wordHref(dict, data.words.word(id)), { viaMap: true, reveal: true }),
  );

  const section = host.path.closest("section");
  const finder = attachPath(host.path, {
    data: ui,
    onPath: (ids) => {
      pathActive = ids !== null;
      map?.showPath(ids);
    },
  });
  onExit(() => {
    finder.destroy();
    section?.setAttribute("hidden", "");
  });
  section?.removeAttribute("hidden");
  onExit(
    attachSearch(host.search, {
      words: data.words,
      onPick: (_, word) => go(wordHref(dict, word), { reveal: true }),
    }),
  );

  const cache = new Map<number, Neighbours>();
  const neighboursOf = (id: number): Neighbours => {
    let nb = cache.get(id);
    if (nb) cache.delete(id);
    else nb = neighbours(data.graph, data.metrics, id);
    cache.set(id, nb);
    if (cache.size > CACHED) cache.delete(cache.keys().next().value!);
    return nb;
  };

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
    const close = () => host.navigate(dictHref(dict), true);
    const id = data.words.find(r.word);
    if (id < 0) {
      renderMissing(host.word, dict, r.word, close);
    } else {
      renderWord(host.word, {
        data: ui,
        id,
        nb: neighboursOf(id),
        hideFunctionWords: hide,
        onClose: close,
      });
    }
    if (id !== shown) {
      map?.select(id < 0 ? null : id);
      if (id >= 0 && !viaMap && !pathActive) map?.focus(id);
    }
    shown = id;
  };
  onExit(host.route.subscribe(paint));
  onExit(host.settings.subscribe(paint));
  onExit(() => {
    host.word.classList.remove("ws-word");
    host.word.replaceChildren();
  });
  paint();
  if (shown >= 0 && idle()) {
    host.word.querySelector("h1")?.focus({ preventScroll: true });
  }
}
