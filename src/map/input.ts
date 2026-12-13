import { type View, panBy, zoomAt } from "./geometry";

export interface InputHost {
  canvas: HTMLCanvasElement;
  size(): [number, number];
  view(): View;
  setView(v: View): void;
  stopAnim(): void;
  hit(x: number, y: number, touch: boolean): number;
  tap(id: number | null): void;
  escape(): void;
}

interface Finger {
  x: number;
  y: number;
  x0: number;
  y0: number;
}

const PAN_KEYS: Record<string, [number, number]> = {
  ArrowLeft: [1, 0],
  ArrowRight: [-1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
};

export function attachInput(h: InputHost): void {
  const { canvas } = h;
  const fingers = new Map<number, Finger>();
  let moved = false;

  const point = (e: PointerEvent | WheelEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const zoom = (factor: number, x: number, y: number) => {
    const [w, ht] = h.size();
    h.setView(zoomAt(h.view(), w, ht, factor, x, y));
  };
  const pan = (dx: number, dy: number) => {
    const [w, ht] = h.size();
    h.setView(panBy(h.view(), w, ht, dx, dy));
  };
  const pinch = () => {
    const [a, b] = [...fingers.values()];
    if (!a || !b) return { cx: 0, cy: 0, d: 0 };
    return {
      cx: (a.x + b.x) / 2,
      cy: (a.y + b.y) / 2,
      d: Math.hypot(a.x - b.x, a.y - b.y),
    };
  };

  canvas.addEventListener("pointerdown", (e) => {
    if ((e.pointerType === "mouse" && e.button !== 0) || fingers.size >= 2)
      return;
    h.stopAnim();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // synthetic or already-released pointers cannot be captured
    }
    const [x, y] = point(e);
    if (fingers.size === 0) moved = false;
    fingers.set(e.pointerId, { x, y, x0: x, y0: y });
    if (fingers.size > 1) moved = true;
  });

  canvas.addEventListener("pointermove", (e) => {
    const f = fingers.get(e.pointerId);
    const [x, y] = point(e);
    if (!f) {
      if (e.pointerType === "mouse") {
        canvas.style.cursor = h.hit(x, y, false) >= 0 ? "pointer" : "grab";
      }
      return;
    }
    if (fingers.size === 2) {
      const before = pinch();
      f.x = x;
      f.y = y;
      const after = pinch();
      const [w, ht] = h.size();
      let v = panBy(
        h.view(),
        w,
        ht,
        after.cx - before.cx,
        after.cy - before.cy,
      );
      if (before.d > 0) {
        v = zoomAt(v, w, ht, after.d / before.d, after.cx, after.cy);
      }
      h.setView(v);
      return;
    }
    if (!moved && Math.hypot(x - f.x0, y - f.y0) > 5) moved = true;
    if (moved) pan(x - f.x, y - f.y);
    f.x = x;
    f.y = y;
  });

  const release = (e: PointerEvent, cancelled: boolean) => {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    fingers.delete(e.pointerId);
    for (const rest of fingers.values()) {
      rest.x0 = rest.x;
      rest.y0 = rest.y;
    }
    if (cancelled || moved || fingers.size > 0) return;
    const id = h.hit(f.x, f.y, e.pointerType !== "mouse");
    h.tap(id >= 0 ? id : null);
  };
  canvas.addEventListener("pointerup", (e) => release(e, false));
  canvas.addEventListener("pointercancel", (e) => release(e, true));

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      h.stopAnim();
      const [x, y] = point(e);
      const lines =
        e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? h.size()[1] : 1;
      const dy = e.deltaY * lines;
      zoom(Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0016)), x, y);
    },
    { passive: false },
  );

  canvas.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const [w, ht] = h.size();
    const step = 0.15 * Math.min(w, ht);
    const dir = PAN_KEYS[e.key];
    if (e.key === "+" || e.key === "=") zoom(1.4, w / 2, ht / 2);
    else if (e.key === "-" || e.key === "_") zoom(1 / 1.4, w / 2, ht / 2);
    else if (dir) pan(dir[0] * step, dir[1] * step);
    else if (e.key === "Escape") h.escape();
    else return;
    e.preventDefault();
  });
}
