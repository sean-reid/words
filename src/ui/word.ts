import { neighbours } from "../graph/neighbours";
import { describe } from "../graph/describe";
import { capNote } from "../map/neighbourhood";
import { type Dataset, dictHref, link, plainClick } from "./context";

export interface WordContext {
  data: Dataset;
  id: number;
  hideFunctionWords: boolean;
  onClose?(): void;
}

const SHOWN = 18;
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

function column(title: string, ids: number[], data: Dataset): HTMLElement {
  const col = document.createElement("div");
  const h = document.createElement("h2");
  h.textContent = title;
  const p = document.createElement("p");
  p.className = "ws-words";
  let expanded = false;
  const paint = () => {
    const shown = expanded ? ids : ids.slice(0, SHOWN);
    const nodes: (Node | string)[] = [];
    shown.forEach((id, i) => {
      if (i > 0) nodes.push(", ");
      nodes.push(link(data.dict, data.words.word(id)));
    });
    const rest = ids.length - shown.length;
    if (rest > 0) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "ws-more";
      more.append("and ", numbered(rest.toLocaleString("en-US")), " more");
      more.addEventListener("click", () => {
        expanded = true;
        paint();
      });
      nodes.push(" ", more);
    }
    if (nodes.length === 0) nodes.push("None.");
    p.replaceChildren(...nodes);
  };
  paint();
  col.append(h, p);
  return col;
}

export function renderWord(el: HTMLElement, ctx: WordContext): void {
  const { data, id } = ctx;
  const { words, graph, metrics, dict } = data;
  const nb = neighbours(graph, metrics, id);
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
  const note = capNote(nb.defined.length + nb.helps.length - nb.mutual.length);
  const cap = document.createElement("p");
  cap.className = "ws-cap";
  if (note) cap.append(numbered(note));
  const cols = document.createElement("div");
  cols.className = "ws-cols";
  cols.append(
    column("Defined by", keep(nb.defined), data),
    column("Helps define", keep(nb.helps), data),
  );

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
  const line = document.createElement("p");
  line.className = "ws-lede";
  line.textContent = "That word is not in this dictionary.";
  el.classList.add("ws-word");
  el.replaceChildren(close, h1, line);
}
