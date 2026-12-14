import {
  type Grid,
  type View,
  BANDS,
  baseScale,
  buildGrid,
  clampView,
  fitView,
  focusZoom,
  homeView,
  idsInRect,
  nearest,
  ringRadii,
  ruleRadii,
  toData,
  toScreen,
} from "./geometry";
import { layoutCaptions, spreadRadii } from "./captions";
import { attachInput } from "./input";
import { NEIGHBOURHOOD_CAP, neighbourhood, rankOf } from "./neighbourhood";
import {
  type Highlight,
  type Palette,
  type Renderer,
  type Rgb,
  createRenderer,
} from "./gl";
import { Collider, labelBudget } from "./labels";
import { requestRareHan } from "./rare-han";

export interface MapData {
  n: number;
  xy: Uint16Array;
  order: Uint32Array;
  band: Uint8Array;
  flags: Uint8Array;
  outOff: Uint32Array;
  outAdj: Uint32Array;
  inOff: Uint32Array;
  inAdj: Uint32Array;
  word(id: number): string;
}
export { NEIGHBOURHOOD_CAP };

export interface MapOptions {
  hideFunctionWords?: boolean;
  /** Words outside this set dim and go unlabelled. */
  highlight?: Highlight | null;
  /** Words shorter than this many letters get no label. Default 3. */
  minLabel?: number;
  /** Asks for the Words Han face when a label needs it. */
  rareHan?: boolean;
}
export interface MapView {
  select(id: number | null): void;
  focus(id: number): void;
  zoom(): number;
  showPath(ids: number[] | null): void;
  setOptions(o: MapOptions): void;
  onPick(cb: (id: number | null) => void): void;
  resize(): void;
  destroy(): void;
}

const FUNCTION_WORD = 8;
const U16 = 65535;
const GRID_LIMIT = 15000;
const WALK_LIMIT = 100000;
const HAN =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const FALLBACK = {
  paper: "#f4efe6",
  ink: "#1b1a17",
  soft: "#625c51",
  rule: "#c9c1b1",
  accent: "#b3301b",
  serif: '"Words Serif", Georgia, serif',
  mono: '"JetBrains Mono", ui-monospace, monospace',
};

interface Theme {
  css: typeof FALLBACK;
  palette: Palette;
}

export function createMap(
  container: HTMLElement,
  data: MapData,
  opts: MapOptions = {},
): MapView {
  const { n } = data;
  let options: MapOptions = { ...opts };
  let view: View = homeView();
  let selected = -1;
  let path: number[] | null = null;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let raf = 0;
  let anim = 0;
  let destroyed = false;
  let rank: Uint32Array | undefined;
  let uploaded: Uint8Array | null = null;
  let pick: (id: number | null) => void = () => {};
  const grid: Grid = buildGrid(data.xy, n);
  const rules = ruleRadii(ringRadii(data.xy, data.band));
  const words = new Map<number, string>();
  const wordOf = (id: number) => {
    let w = words.get(id);
    if (w === undefined) words.set(id, (w = data.word(id)));
    return w;
  };

  if (getComputedStyle(container).position === "static")
    container.style.position = "relative";
  const canvas = document.createElement("canvas");
  canvas.setAttribute("role", "img");
  canvas.setAttribute(
    "aria-label",
    `Map of the dictionary: ${n.toLocaleString("en-US")} words in rings from the core outward`,
  );
  canvas.tabIndex = 0;
  canvas.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;touch-action:none;outline-offset:-2px";
  const overlay = document.createElement("canvas");
  overlay.setAttribute("aria-hidden", "true");
  overlay.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
  container.append(canvas, overlay);
  const ctx = overlay.getContext("2d")!;
  const probe = document.createElement("canvas").getContext("2d")!;

  const toRgb = (c: string): Rgb => {
    probe.fillStyle = "#000";
    probe.fillStyle = c;
    const hex = probe.fillStyle;
    if (hex.startsWith("#")) {
      return [1, 3, 5].map(
        (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
      ) as Rgb;
    }
    const m = hex.match(/[\d.]+/g)!.map(Number);
    return [m[0]! / 255, m[1]! / 255, m[2]! / 255];
  };
  const readTheme = (): Theme => {
    const s = getComputedStyle(container);
    const v = (name: string, fb: string) =>
      s.getPropertyValue(name).trim() || fb;
    const css = {
      paper: v("--paper", FALLBACK.paper),
      ink: v("--ink", FALLBACK.ink),
      soft: v("--ink-soft", FALLBACK.soft),
      rule: v("--rule", FALLBACK.rule),
      accent: v("--accent", FALLBACK.accent),
      serif: v("--serif", FALLBACK.serif),
      mono: v("--mono", FALLBACK.mono),
    };
    const bands = Array.from({ length: BANDS }, (_, b) =>
      toRgb(v(`--grey-${b}`, css.ink)),
    );
    return {
      css,
      palette: { paper: toRgb(css.paper), accent: toRgb(css.accent), bands },
    };
  };
  let theme = readTheme();

  let renderer: Renderer;
  const neighbours = (id: number): number[] | null => {
    if (id < 0) return null;
    rank ??= rankOf(data.order);
    return neighbourhood(data, rank, id);
  };
  const build = () => {
    renderer = createRenderer(canvas, data);
    renderer.setNeighbourhood(selected, neighbours(selected));
    renderer.setMarks(uploaded);
  };

  const schedule = () => {
    if (!raf && !destroyed) raf = requestAnimationFrame(frame);
  };

  function frame() {
    raf = 0;
    if (destroyed || !width || !height) return;
    const k = baseScale(width, height) * view.z;
    renderer.draw({
      x: view.x,
      y: view.y,
      k,
      width,
      height,
      dpr,
      hideFunction: !!options.hideFunctionWords,
      highlight: options.highlight ?? null,
      palette: theme.palette,
    });
    drawOverlay(k);
  }

  const sx = (id: number, k: number) =>
    (data.xy[2 * id]! / U16 - view.x) * k + width / 2;
  const sy = (id: number, k: number) =>
    (data.xy[2 * id + 1]! / U16 - view.y) * k + height / 2;

  function drawOverlay(k: number) {
    const { css } = theme;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const compact = width < 600;
    const collider = new Collider(width, height);
    const [cx, cy] = toScreen(view, width, height, 0.5, 0.5);

    const rings = spreadRadii(rules, k);
    ctx.lineWidth = 1;
    ctx.strokeStyle = css.rule;
    for (const { r } of rings) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, 2 * Math.PI);
      ctx.stroke();
    }

    ctx.font = `500 ${compact ? 9 : 10.5}px ${css.mono}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillStyle = css.soft;
    const captions = layoutCaptions(
      rings,
      { cx, cy, width, height },
      (t) => ctx.measureText(t).width,
      collider,
    );
    for (const c of captions) ctx.fillText(c.text, c.left, c.y);

    if (path) drawPath(k);

    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    ctx.strokeStyle = css.paper;
    const size = compact ? 11.5 : 13;
    const fontPlain = `${size}px ${css.serif}`;
    let shown = 0;
    let visible = 0;
    const onPath = path && new Set(path);
    const budget = labelBudget(width, height, view.z, n);
    const label = (id: number, font: string, fill: string, lift: number) => {
      const text = wordOf(id);
      if (options.rareHan) requestRareHan(text);
      ctx.font = HAN.test(text) ? font.replace("italic ", "") : font;
      const w = ctx.measureText(text).width;
      const x0 = sx(id, k);
      const x = lift
        ? Math.max(w / 2 + 4, Math.min(width - w / 2 - 4, x0))
        : x0;
      const y = sy(id, k) - lift;
      if (lift === 0 && !collider.place({ x, y, w, h: size * 1.2 }))
        return false;
      ctx.lineWidth = 3;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = fill;
      ctx.fillText(text, x, y);
      return true;
    };
    if (selected >= 0) {
      const w = wordOf(selected).length * size * 0.55;
      collider.add({
        x: sx(selected, k),
        y: sy(selected, k) - 18,
        w,
        h: size * 1.5,
      });
    }
    const hl = options.highlight;
    const outside = (id: number) =>
      !!hl &&
      (hl.marks
        ? !hl.marks[id]
        : !((hl.bands >> data.band[id]!) & 1) && !(data.flags[id]! & hl.flags));
    const consider = (id: number): boolean => {
      if (outside(id)) return false;
      if (wordOf(id).length < (options.minLabel ?? 3)) return false;
      visible++;
      if (
        id !== selected &&
        !onPath?.has(id) &&
        label(id, fontPlain, hl?.accent ? css.accent : css.ink, 0)
      )
        shown++;
      return shown >= budget || visible >= 1500;
    };
    const onScreen = (id: number) => {
      const x = sx(id, k);
      const y = sy(id, k);
      return x >= -20 && y >= -10 && x <= width + 20 && y <= height + 10;
    };
    const [u0, v0] = toData(view, width, height, -20, -10);
    const [u1, v1] = toData(view, width, height, width + 20, height + 10);
    const cells = idsInRect(grid, u0, v0, u1, v1, GRID_LIMIT);
    if (cells) {
      rank ??= rankOf(data.order);
      const keys = new Uint32Array(cells.length);
      let c = 0;
      for (const id of cells) {
        if (!(data.flags[id]! & FUNCTION_WORD) && onScreen(id)) {
          keys[c++] = rank[id]!;
        }
      }
      for (const key of keys.subarray(0, c).sort()) {
        if (consider(data.order[key]!)) break;
      }
    } else {
      const walk = Math.min(n, WALK_LIMIT);
      for (let i = 0; i < walk; i++) {
        const id = data.order[i]!;
        if (data.flags[id]! & FUNCTION_WORD || !onScreen(id)) continue;
        if (consider(id)) break;
      }
    }
    if (path) {
      for (const id of path) {
        if (id !== selected) {
          label(
            id,
            `italic 600 ${compact ? 12 : 14}px ${css.serif}`,
            css.accent,
            10,
          );
        }
      }
    }
    if (selected >= 0)
      label(
        selected,
        `italic 600 ${compact ? 15 : 17}px ${css.serif}`,
        css.accent,
        18,
      );
  }

  function drawPath(k: number) {
    if (!path) return;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = theme.css.accent;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    path.forEach((id, i) => {
      const x = sx(id, k);
      const y = sy(id, k);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = theme.css.paper;
    for (const id of path) {
      ctx.beginPath();
      ctx.arc(sx(id, k), sy(id, k), 4.5, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
    }
  }

  function resize() {
    if (destroyed) return;
    const w = container.clientWidth;
    const h = container.clientHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!w || !h) return;
    width = w;
    height = h;
    overlay.width = Math.round(w * dpr);
    overlay.height = Math.round(h * dpr);
    theme = readTheme();
    schedule();
  }

  const setView = (v: View) => {
    view = clampView(v);
    schedule();
  };
  const stopAnim = () => {
    cancelAnimationFrame(anim);
    anim = 0;
  };

  function animateTo(to: View) {
    stopAnim();
    const from = view;
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const t0 = performance.now();
    const step = (now: number) => {
      const t = reduce ? 1 : Math.min(1, (now - t0) / 550);
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      setView({
        x: from.x + (to.x - from.x) * e,
        y: from.y + (to.y - from.y) * e,
        z: from.z * (to.z / from.z) ** e,
      });
      anim = t < 1 ? requestAnimationFrame(step) : 0;
    };
    anim = requestAnimationFrame(step);
  }

  function focus(id: number) {
    if (destroyed || !(id >= 0 && id < n) || !width) return;
    animateTo(
      clampView({
        x: data.xy[2 * id]! / U16,
        y: data.xy[2 * id + 1]! / U16,
        z: focusZoom(view.z, n),
      }),
    );
  }

  function showPath(ids: number[] | null) {
    if (destroyed) return;
    const valid = ids?.filter((i) => i >= 0 && i < n) ?? [];
    path = valid.length > 1 ? valid : null;
    schedule();
    if (!path || !width) return;
    const k = baseScale(width, height) * view.z;
    const inView = path.every((id) => {
      const x = sx(id, k);
      const y = sy(id, k);
      return x >= 0 && y >= 0 && x <= width && y <= height;
    });
    if (inView) return;
    const pts = path.map((id): [number, number] => [
      data.xy[2 * id]! / U16,
      data.xy[2 * id + 1]! / U16,
    ]);
    animateTo(fitView(pts, width, height));
  }

  function select(id: number | null) {
    if (destroyed) return;
    selected = id !== null && id >= 0 && id < n ? id : -1;
    renderer.setNeighbourhood(selected, neighbours(selected));
    schedule();
  }

  const hit = (x: number, y: number, touch: boolean) => {
    const [ux, uy] = toData(view, width, height, x, y);
    return nearest(
      grid,
      ux,
      uy,
      (touch ? 14 : 7) / (baseScale(width, height) * view.z),
    );
  };
  attachInput({
    canvas,
    size: () => [width, height],
    view: () => view,
    setView,
    stopAnim,
    hit,
    tap: (id) => pick(id),
    escape: () => {
      select(null);
      pick(null);
    },
  });
  canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => {
    if (destroyed) return;
    build();
    schedule();
  });

  let ro: ResizeObserver | undefined;
  let mo: MutationObserver | undefined;
  let dprQuery: MediaQueryList | undefined;
  const scheme = window.matchMedia("(prefers-color-scheme: dark)");
  const onDpr = () => {
    resize();
    watchDpr();
  };
  const watchDpr = () => {
    dprQuery?.removeEventListener("change", onDpr);
    dprQuery = window.matchMedia(
      `(resolution: ${window.devicePixelRatio}dppx)`,
    );
    dprQuery.addEventListener("change", onDpr, { once: true });
  };
  const teardown = () => {
    destroyed = true;
    cancelAnimationFrame(anim);
    cancelAnimationFrame(raf);
    ro?.disconnect();
    mo?.disconnect();
    scheme.removeEventListener("change", resize);
    dprQuery?.removeEventListener("change", onDpr);
    document.fonts?.removeEventListener("loadingdone", schedule);
    canvas.remove();
    overlay.remove();
  };

  try {
    build();
    ro = new ResizeObserver(resize);
    ro.observe(container);
    mo = new MutationObserver(resize);
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    });
    scheme.addEventListener("change", resize);
    watchDpr();
    document.fonts?.addEventListener("loadingdone", schedule);
    void document.fonts?.ready.then(schedule);
    resize();
  } catch (e) {
    teardown();
    throw e;
  }

  return {
    select,
    focus,
    zoom: () => view.z,
    showPath,
    setOptions(o) {
      if (destroyed) return;
      options = { ...options, ...o };
      const marks = options.highlight?.marks ?? null;
      if (marks !== uploaded) renderer.setMarks((uploaded = marks));
      schedule();
    },
    onPick(cb) {
      pick = cb;
    },
    resize,
    destroy() {
      if (destroyed) return;
      renderer.destroy();
      teardown();
    },
  };
}
