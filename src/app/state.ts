import type { Dataset } from "./data";
import type { Selection } from "./sets";
import type { Route } from "./router";

export interface Store<T> {
  get(): T;
  set(value: T): void;
  subscribe(listener: (value: T) => void): () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<(value: T) => void>();
  return {
    get: () => value,
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      for (const fn of [...listeners]) fn(value);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const settings = createStore({ functionWords: false });
export const route = createStore<Route>({ kind: "index" });
export const dataset = createStore<Dataset | null>(null);
export const activeSet = createStore<Selection | null>(null);
