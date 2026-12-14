import { wordHref } from "../ui/context";
import { esc, fmt } from "./html";
import { PAGE, type SetDef, members } from "./sets";
import type { Dataset } from "./data";

export interface ListState {
  set: SetDef | null;
  hideFunction: boolean;
}

export function mountSetList(
  el: HTMLElement,
  data: Dataset,
): (state: ListState) => void {
  const dict = data.dict.id;
  const { order } = data.layout;
  let shown = 0;
  let ids: Uint32Array = new Uint32Array(0);
  let key = "";

  const items = (from: number, to: number): string =>
    Array.from(ids.subarray(from, to), (id) => {
      const w = data.words.word(id);
      return `<li><a href="${esc(wordHref(dict, w))}">${esc(w)}</a></li>`;
    }).join("");

  const more = () => {
    const next = Math.min(ids.length, shown + PAGE);
    el.querySelector("ul")!.insertAdjacentHTML("beforeend", items(shown, next));
    shown = next;
    const rest = ids.length - shown;
    const btn = el.querySelector<HTMLButtonElement>("[data-more]")!;
    if (rest <= 0) {
      btn.focus();
      btn.hidden = true;
    } else btn.textContent = `Show more (${fmt(rest)} left)`;
    el.querySelector("[data-shown]")!.textContent = `${fmt(shown)} shown`;
  };

  el.addEventListener("click", (e) => {
    if ((e.target as Element).closest("[data-more]")) more();
  });

  return ({ set, hideFunction }) => {
    if (!set) {
      el.hidden = true;
      el.replaceChildren();
      key = "";
      return;
    }
    const next = `${set.key}:${hideFunction}`;
    if (next === key) return;
    key = next;
    const got = members(
      set,
      order,
      data.metrics.band,
      data.metrics.flags,
      hideFunction,
    );
    ids = got.ids;
    shown = Math.min(ids.length, PAGE);
    const note = [
      set.note,
      got.hidden > 0 ? `${fmt(got.hidden)} function words hidden` : "",
    ].filter(Boolean);
    el.innerHTML =
      `<h2 id="set-title" tabindex="-1">${esc(set.name)}, ${fmt(ids.length)} ${ids.length === 1 ? "word" : "words"}</h2>` +
      (note.length ? `<p class="note">${esc(note.join("; "))}</p>` : "") +
      `<ul class="wordlist" aria-labelledby="set-title">${items(0, shown)}</ul>` +
      `<p class="note" data-shown aria-live="polite">${fmt(shown)} shown</p>` +
      `<button type="button" class="more" data-more${ids.length > shown ? "" : " hidden"}>Show more (${fmt(ids.length - shown)} left)</button>`;
    el.hidden = false;
  };
}
