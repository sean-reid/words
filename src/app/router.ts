export type Route =
  | { kind: "index" }
  | { kind: "dict"; dict: string }
  | { kind: "word"; dict: string; word: string }
  | { kind: "notfound" };

export function parseRoute(pathname: string): Route {
  const segments = pathname.split("/").filter((s) => s !== "");
  try {
    const [dict, word, ...rest] = segments.map(decodeURIComponent);
    if (rest.length > 0) return { kind: "notfound" };
    if (dict === undefined) return { kind: "index" };
    if (word === undefined) return { kind: "dict", dict };
    return { kind: "word", dict, word };
  } catch {
    return { kind: "notfound" };
  }
}

export function routePath(route: Route): string {
  switch (route.kind) {
    case "dict":
      return `/${encodeURIComponent(route.dict)}`;
    case "word":
      return `/${encodeURIComponent(route.dict)}/${encodeURIComponent(route.word)}`;
    default:
      return "/";
  }
}

interface ClickLike {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

interface LinkLike {
  href: string;
  target: string;
  hasAttribute(name: string): boolean;
}

export function shouldIntercept(
  e: ClickLike,
  a: LinkLike,
  here: { origin: string; pathname: string; search: string },
): boolean {
  if (e.defaultPrevented || e.button !== 0) return false;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  if (a.hasAttribute("download") || (a.target && a.target !== "_self")) {
    return false;
  }
  let url: URL;
  try {
    url = new URL(a.href, here.origin);
  } catch {
    return false;
  }
  if (url.origin !== here.origin) return false;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/data/")) {
    return false;
  }
  const samePage = url.pathname === here.pathname && url.search === here.search;
  return !(samePage && url.hash !== "");
}

export interface Router {
  navigate(path: string, replace?: boolean): void;
}

export type Cause = "load" | "pop" | "nav";

export function startRouter(
  onRoute: (route: Route, cause: Cause) => void,
): Router {
  const show = (cause: Cause) => onRoute(parseRoute(location.pathname), cause);
  document.addEventListener("click", (e) => {
    const a = (e.target as Element | null)?.closest?.("a[href]");
    if (!(a instanceof HTMLAnchorElement)) return;
    if (!shouldIntercept(e, a, location)) return;
    e.preventDefault();
    const url = new URL(a.href);
    navigate(url.pathname + url.search + url.hash);
  });
  addEventListener("popstate", () => show("pop"));
  function navigate(path: string, replace = false): void {
    if (path === location.pathname + location.search + location.hash) return;
    if (replace) history.replaceState(null, "", path);
    else history.pushState(null, "", path);
    show("nav");
  }
  show("load");
  return { navigate };
}
