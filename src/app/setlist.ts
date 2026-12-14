import { findWord } from "../data/lookup";
import { componentsOf, groupBy } from "../graph/components";
import { wordHref } from "../ui/context";
import type { Dataset } from "./data";
import { esc, fmt } from "./html";
import { PAGE, type Selection, members } from "./sets";

export interface ListState {
  selection: Selection | null;
  hideFunction: boolean;
}

interface Chunk {
  html: string;
  next: number;
  words: number;
}

interface Source {
  heading: string;
  notes: string[];
  /** Words in all of the pages. */
  total: number;
  items: number;
  page(from: number): Chunk;
}

const ISLAND_WORDS = 24;

export function mountSetList(
  el: HTMLElement,
  data: Dataset,
): (state: ListState) => void {
  const dict = data.dict.id;
  const link = (id: number) => {
    const w = data.words.word(id);
    return `<li><a href="${esc(wordHref(dict, w))}">${esc(w)}</a></li>`;
  };
  const words = (ids: ArrayLike<number>, from: number, to: number) => {
    let html = "";
    for (let i = from; i < to; i++) html += link(ids[i]!);
    return html;
  };
  const flat = (
    heading: string,
    notes: string[],
    ids: Uint32Array,
  ): Source => ({
    heading,
    notes,
    total: ids.length,
    items: ids.length,
    page(from) {
      const next = Math.min(ids.length, from + PAGE);
      return { html: words(ids, from, next), next, words: next - from };
    },
  });
  const count = (n: number) => `${fmt(n)} ${n === 1 ? "word" : "words"}`;

  function islands(): Source {
    const c = componentsOf(data.graph);
    const g = groupBy(c, data.layout.order);
    const total = g.ids.length - c.sizes[0]!;
    const n = c.sizes.length - 1;
    return {
      heading: `Islands, ${n} ${n === 1 ? "island" : "islands"}, ${count(total)}`,
      notes: ["Every word outside the largest connected group."],
      total,
      items: n,
      page(from) {
        let html = "";
        let shown = 0;
        let k = from;
        while (k < n && shown < PAGE) {
          const c1 = k + 1;
          const lo = g.off[c1]!;
          const size = c.sizes[c1]!;
          const head = data.words.word(g.ids[lo]!);
          const hi = lo + Math.min(size, ISLAND_WORDS);
          const more =
            size > ISLAND_WORDS ? ` and ${fmt(size - ISLAND_WORDS)} more` : "";
          html += `<li class="island"><button type="button" data-set="island" data-word="${esc(head)}">${count(size)}</button><ul class="wordlist">${words(g.ids, lo, hi)}</ul>${more && `<p class="note">${more.trim()}</p>`}</li>`;
          shown += size;
          k++;
        }
        return { html, next: k, words: shown };
      },
    };
  }

  function island(word: string): Source | null {
    const id = findWord(data.words, word);
    if (id < 0) return null;
    const c = componentsOf(data.graph);
    const g = groupBy(c, data.layout.order);
    const k = c.label[id]!;
    const ids = g.ids.subarray(g.off[k]!, g.off[k + 1]!);
    return flat(
      `${k === 0 ? "Main group" : "Island"}, ${count(ids.length)}`,
      [
        k === 0
          ? "This word is in the largest connected group."
          : "Linked to nothing outside this group.",
      ],
      ids,
    );
  }

  function cycle(): Source {
    const chain = data.meta.longest_shortest_cycle;
    const ids = Uint32Array.from(
      chain.map((w) => findWord(data.words, w)).filter((i) => i >= 0),
    );
    return flat(
      `Longest shortest loop, ${count(ids.length)}`,
      ["In loop order."],
      ids,
    );
  }

  function source({ selection, hideFunction }: ListState): Source | null {
    if (!selection) return null;
    const { set, word } = selection;
    if (set.key === "cycle") return cycle();
    if (set.key === "islands") return islands();
    if (set.key === "island") return word ? island(word) : null;
    const got = members(
      set,
      data.layout.order,
      data.metrics.band,
      data.metrics.flags,
      hideFunction,
    );
    const notes = [
      set.note ?? "",
      got.hidden > 0 ? `${fmt(got.hidden)} function words hidden` : "",
    ].filter(Boolean);
    return flat(`${set.name}, ${count(got.ids.length)}`, notes, got.ids);
  }

  let src: Source | null = null;
  let at = 0;
  let shown = 0;
  let key = "";

  const status = () => `${fmt(shown)} of ${fmt(src!.total)} shown`;
  const more = () => {
    if (!src) return;
    const chunk = src.page(at);
    el.querySelector(".pages")!.insertAdjacentHTML("beforeend", chunk.html);
    at = chunk.next;
    shown += chunk.words;
    el.querySelector("[data-shown]")!.textContent = status();
    if (at >= src.items) {
      const btn = el.querySelector<HTMLButtonElement>("[data-more]")!;
      btn.hidden = true;
      el.querySelector<HTMLElement>("#set-title")!.focus();
    }
  };

  el.addEventListener("click", (e) => {
    if ((e.target as Element).closest("[data-more]")) more();
  });

  return (state) => {
    const next = state.selection
      ? `${state.selection.set.key}:${state.selection.word}:${state.hideFunction}`
      : "";
    if (next === key) return;
    key = next;
    src = source(state);
    if (!src) {
      el.hidden = true;
      el.replaceChildren();
      return;
    }
    const first = src.page(0);
    at = first.next;
    shown = first.words;
    const ordered = state.selection!.set.key === "islands";
    el.innerHTML =
      `<h2 id="set-title" tabindex="-1">${esc(src.heading)}</h2>` +
      src.notes.map((n) => `<p class="note">${esc(n)}</p>`).join("") +
      `<ul class="pages ${ordered ? "islands" : "wordlist"}" aria-labelledby="set-title">${first.html}</ul>` +
      `<p class="note" data-shown aria-live="polite">${status()}</p>` +
      `<button type="button" class="more" data-more${at < src.items ? "" : " hidden"}>Show more</button>`;
    el.hidden = false;
  };
}
