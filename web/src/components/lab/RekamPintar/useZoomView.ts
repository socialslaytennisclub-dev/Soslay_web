import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import type { Corners, Point } from "@/lib/rekam-pintar/court";

/** `x`,`y`: titik gambar (0–1) yang ada di tengah layar. `zoom` 1 = gambar pas memenuhi layar. */
type View = { zoom: number; x: number; y: number };

const MIN = 0.2;
const MAX = 6;
/** Jarak titik ke tepi layar (px) supaya lingkarannya utuh dan mudah dipegang. */
const PAD = 30;
/** Ruang tambahan di luar titik yang sudah keluar gambar (bagian dari gambar), untuk menggesernya lagi. */
const ROOM = 0.2;
const between = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Zoom & geser gambar saat menandai sudut: cubit, geser satu jari, atau tombol. */
export function useZoomView(aspect: number, corners: Corners) {
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ zoom: 0.8, x: 0.5, y: 0.5 });
  const [touching, setTouching] = useState(false);
  const fingers = useRef(new Map<number, Point>());
  const latest = useRef(corners);
  useEffect(() => {
    latest.current = corners;
  }, [corners]);

  /** Ukuran layar dan ukuran gambar pada zoom 1 (px). */
  const measure = useCallback(() => {
    const box = ref.current!.getBoundingClientRect();
    const width = Math.min(box.width, box.height * aspect);
    return { box, width, height: width / aspect };
  }, [aspect]);

  /** Seluruh gambar dan keempat titik terlihat. */
  const fit = useCallback(() => {
    const { box, width, height } = measure();
    if (!box.width || !box.height) return;
    const range = (axis: "x" | "y") => {
      const all = latest.current.map((c) => c[axis]);
      const [low, high] = [Math.min(...all), Math.max(...all)];
      return [low < 0 ? low - ROOM : 0, high > 1 ? high + ROOM : 1];
    };
    const [left, right] = range("x");
    const [top, bottom] = range("y");
    const zoom = Math.min((box.width - 2 * PAD) / ((right - left) * width), (box.height - 2 * PAD) / ((bottom - top) * height));
    setView({ zoom: between(zoom, MIN, 1), x: (left + right) / 2, y: (top + bottom) / 2 });
  }, [measure]);

  // Juga saat HP diputar.
  useEffect(() => {
    const observer = new ResizeObserver(fit);
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, [fit]);

  /** Titik dilepas: gambar tetap di tempatnya, kecuali ada titik yang terlalu ke tepi untuk dipegang lagi. */
  const settle = () => {
    const { box, width, height } = measure();
    const near = (at: number, center: number, size: number, limit: number) => Math.abs(at - center) * size * view.zoom > limit / 2 - PAD / 2;
    const lost = latest.current.some((c) => (c.x < 0 || c.x > 1 || c.y < 0 || c.y > 1) && (near(c.x, view.x, width, box.width) || near(c.y, view.y, height, box.height)));
    if (lost) fit();
  };

  /** Perbesar `factor` kali; titik gambar di `from` (px dari tengah layar) pindah ke `to`. */
  const change = (factor: number, from: Point = { x: 0, y: 0 }, to: Point = from) => {
    const { width, height } = measure();
    setView((v) => {
      const zoom = between(v.zoom * factor, MIN, MAX);
      return {
        zoom,
        x: between(v.x + from.x / (width * v.zoom) - to.x / (width * zoom), -1, 2),
        y: between(v.y + from.y / (height * v.zoom) - to.y / (height * zoom), -1, 2),
      };
    });
  };

  const pinch = () => {
    const box = ref.current!.getBoundingClientRect();
    const [a, b = a] = [...fingers.current.values()];
    const middle = { x: (a.x + b.x) / 2 - box.left - box.width / 2, y: (a.y + b.y) / 2 - box.top - box.height / 2 };
    return { middle, gap: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  const release = (event: PointerEvent) => {
    fingers.current.delete(event.pointerId);
    setTouching(fingers.current.size > 0);
  };

  return {
    ref,
    view,
    touching,
    fit,
    settle,
    zoomBy: (factor: number) => change(factor),
    gestures: {
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        if (fingers.current.size >= 2) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        setTouching(true);
      },
      onPointerMove: (event: PointerEvent) => {
        if (!fingers.current.has(event.pointerId)) return;
        const before = pinch();
        fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const after = pinch();
        change(before.gap > 0 && after.gap > 0 ? after.gap / before.gap : 1, before.middle, after.middle);
      },
      onPointerUp: release,
      onPointerCancel: release,
    },
  };
}
