import {
  decodeGraph,
  decodeLayout,
  decodeMetrics,
  decodeWords,
} from "../../../src/data/format";
import { type MapData, type MapView, createMap } from "../../../src/map";

declare global {
  interface Window {
    demo: {
      map: MapView;
      data: MapData;
      picks: (number | null)[];
      bench(frames: number): Promise<{
        frames: number;
        avgMs: number;
        p95Ms: number;
        workMs: number;
      }>;
    };
  }
}

const params = new URLSearchParams(location.search);
const dir = `/__data/${params.get("d") ?? "mini"}`;
const get = async (f: string) => (await fetch(`${dir}/${f}`)).arrayBuffer();

const [w, g, l, m] = await Promise.all(
  ["words", "graph", "layout", "metrics"].map((f) => get(`${f}.bin`)),
);
const words = decodeWords(w!);
const graph = decodeGraph(g!);
const layout = decodeLayout(l!);
const metrics = decodeMetrics(m!);
const data: MapData = {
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

const container = document.getElementById("map")!;
const map = createMap(container, data, {
  hideFunctionWords: params.has("hide"),
});
const picks: (number | null)[] = [];
map.onPick((id) => picks.push(id));
const canvas = container.querySelector("canvas")!;

// Pans through real pointer events and times each frame, with a 1px readback to include GPU work.
async function bench(frames: number) {
  const gl = canvas.getContext("webgl2")!;
  const px = new Uint8Array(4);
  const rect = canvas.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const fire = (type: string, x: number, y: number) =>
    canvas.dispatchEvent(
      new PointerEvent(type, {
        pointerId: 1,
        pointerType: "mouse",
        clientX: x,
        clientY: y,
        bubbles: true,
      }),
    );
  canvas.dispatchEvent(
    new WheelEvent("wheel", {
      deltaY: -600,
      clientX: cx,
      clientY: cy,
      cancelable: true,
    }),
  );
  canvas.setPointerCapture = () => {};
  fire("pointerdown", cx, cy);
  const gaps: number[] = [];
  const work: number[] = [];
  let last = performance.now();
  for (let i = 0; i < frames; i++) {
    const a = (i / 40) * Math.PI;
    fire(
      "pointermove",
      cx + 140 * Math.sin(a) - (i ? 0 : 0),
      cy + 90 * Math.cos(a),
    );
    await new Promise((r) => requestAnimationFrame(r));
    const t = performance.now();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    work.push(performance.now() - t);
    gaps.push(t - last);
    last = t;
  }
  fire("pointerup", cx, cy);
  gaps.shift();
  const sorted = [...gaps].sort((x, y) => x - y);
  const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
  return {
    frames: gaps.length,
    avgMs: mean(gaps),
    p95Ms: sorted[Math.floor(sorted.length * 0.95)]!,
    workMs: mean(work),
  };
}

window.demo = { map, data, picks, bench };
document.documentElement.dataset.ready = "1";
