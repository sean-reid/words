import { type Neighbours, neighbours } from "../graph/neighbours";
import { describe } from "../graph/describe";
import { structureLine } from "./structure";
import { definitionList } from "./definition";
import { capNote } from "../map/neighbourhood";
import { type Dataset, dictHref, link, plainClick, tag } from "./context";

export interface WordContext {
  data: Dataset;
  id: number;
  hideFunctionWords: boolean;
  nb?: Neighbours;
  cap?: number;
  onClose?(): void;
}

const SHOWN = 18;
const STEP = 200;
const LIMIT = 2000;
const FUNCTION_WORD = 8;

function numbered(text: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of text.matchAll(/\d[\d,]*/g)) {
    frag.append(text.slice(last, m.index));
    const span = document.createElement("span");
    span.className = "num";
    span.textContent = m[0];
    frag.append(span);
    last = m.index + m[0].length;
  }
  frag.append(text.slice(last));
  return frag;
}

const count = (n: number) => n.toLocaleString("en-US");

function column(title: string, ids: number[], data: Dataset): HTMLElement {
  const col = document.createElement("div");
  const h = document.createElement("h2");
  h.textContent = title;
  const p = document.createElement("p");
  p.className = "ws-words";
  const tail = document.createElement("span");
  const more = document.createElement("button");
  more.type = "button";
  more.className = "ws-more";
  let shown = 0;
  const reveal = (to: number) => {
    const frag = document.createDocumentFragment();
    for (; shown < to; shown++) {
      if (shown > 0) frag.append(", ");
      frag.append(link(data.dict, data.words.word(ids[shown]!)));
    }
    p.insertBefore(frag, tail);
    const rest = ids.length - shown;
    if (rest <= 0) tail.replaceChildren();
    else if (shown >= LIMIT) {
      tail.replaceChildren(` Top ${count(LIMIT)} by PageRank shown.`);
    } else {
      more.replaceChildren("and ", numbered(count(rest)), " more");
      if (more.parentNode !== tail) tail.replaceChildren(" ", more);
    }
  };
  more.addEventListener("click", () =>
    reveal(Math.min(ids.length, LIMIT, shown + STEP)),
  );
  p.append(tail);
  if (ids.length === 0) p.prepend("None.");
  else reveal(Math.min(ids.length, SHOWN));
  col.append(h, p);
  return col;
}

export function renderWord(el: HTMLElement, ctx: WordContext): void {
  const { data, id } = ctx;
  const { words, graph, metrics, dict } = data;
  const nb = ctx.nb ?? neighbours(graph, metrics, id);
  const keep = (ids: number[]) =>
    ctx.hideFunctionWords
      ? ids.filter((v) => !(metrics.flags[v]! & FUNCTION_WORD))
      : ids;

  const close = document.createElement("a");
  close.className = "ws-close";
  close.href = dictHref(dict);
  close.textContent = "Close";
  close.addEventListener("click", (e) => {
    if (!ctx.onClose || !plainClick(e)) return;
    e.preventDefault();
    ctx.onClose();
  });

  const h1 = document.createElement("h1");
  h1.tabIndex = -1;
  h1.textContent = words.word(id);
  tag(h1, dict);
  const lede = document.createElement("p");
  lede.className = "ws-lede";
  lede.append(
    numbered(
      describe(metrics, id, {
        defined: nb.defined.length,
        helps: nb.helps.length,
        mutual: nb.mutual.length,
      }),
    ),
  );
  const note = capNote(
    nb.defined.length + nb.helps.length - nb.mutual.length,
    ctx.cap,
  );
  const cap = document.createElement("p");
  cap.className = "ws-cap";
  if (note) cap.append(numbered(note));
  const cols = document.createElement("div");
  cols.className = "ws-cols";
  cols.append(
    column("Defined by", keep(nb.defined), data),
    column("Helps define", keep(nb.helps), data),
  );

  void data
    .definitions?.(id)
    .then((senses) => {
      const block = senses && definitionList(senses, dict, words);
      if (block && h1.isConnected) h1.after(block);
    })
    .catch(() => {
      /* a bad shard leaves the page without a definition */
    });

  void data.structure?.().then((s) => {
    try {
      const line = s && structureLine(s, id, data);
      if (line && h1.isConnected) (note ? cap : lede).after(line);
    } catch {
      /* a bad structure file leaves the page without the line */
    }
  });

  el.classList.add("ws-word");
  el.replaceChildren(close, h1, lede, ...(note ? [cap] : []), cols);
}

export function renderMissing(
  el: HTMLElement,
  dict: string,
  word: string,
  onClose?: () => void,
): void {
  const close = document.createElement("a");
  close.className = "ws-close";
  close.href = dictHref(dict);
  close.textContent = "Close";
  close.addEventListener("click", (e) => {
    if (!onClose || !plainClick(e)) return;
    e.preventDefault();
    onClose();
  });
  const h1 = document.createElement("h1");
  h1.tabIndex = -1;
  h1.textContent = word;
  tag(h1, dict);
  const line = document.createElement("p");
  line.className = "ws-lede";
  line.textContent = "That word is not in this dictionary.";
  el.classList.add("ws-word");
  el.replaceChildren(close, h1, line);
}
