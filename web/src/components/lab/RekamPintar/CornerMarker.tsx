"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { COURT_LENGTH, COURT_WIDTH, courtMap, type Corners, type Point } from "@/lib/rekam-pintar/court";
import styles from "./RekamPintar.module.css";

const NAMES = ["Sudut dekat kiri", "Sudut dekat kanan", "Sudut jauh kanan", "Sudut jauh kiri"];
const HALF = COURT_LENGTH / 2;
const SERVICE = 6.4;
const ALLEY = 1.37;
/** Garis di dalam lapangan (meter) — membantu memastikan sudutnya pas. */
const LINES: [Point, Point][] = [
  [{ x: 0, y: HALF }, { x: COURT_WIDTH, y: HALF }],
  [{ x: ALLEY, y: 0 }, { x: ALLEY, y: COURT_LENGTH }],
  [{ x: COURT_WIDTH - ALLEY, y: 0 }, { x: COURT_WIDTH - ALLEY, y: COURT_LENGTH }],
  [{ x: ALLEY, y: HALF - SERVICE }, { x: COURT_WIDTH - ALLEY, y: HALF - SERVICE }],
  [{ x: ALLEY, y: HALF + SERVICE }, { x: COURT_WIDTH - ALLEY, y: HALF + SERVICE }],
];
const LOUPE = 128;
/** Bagian sisi panjang gambar yang tampil di kaca pembesar, dan perbesaran minimumnya terhadap layar. */
const PART = 0.16;
const ZOOM = 2;
/** Jarak kaca pembesar dari titik (px). */
const GAP = 112;
const clamp = (v: number) => Math.min(2.6, Math.max(-1.6, v));

type Props = {
  corners: Corners;
  /** Video kamera / gambar uji, untuk kaca pembesar. */
  mediaRef: RefObject<HTMLVideoElement | HTMLCanvasElement | null>;
  onChange: (corners: Corners) => void;
  /** Titik dilepas. */
  onSettle: () => void;
};

/** 4 titik sudut lapangan yang bisa digeser. Titik boleh keluar gambar bila sudutnya tidak terlihat. */
export function CornerMarker({ corners, mediaRef, onChange, onSettle }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const loupeRef = useRef<HTMLCanvasElement>(null);
  const grab = useRef<{ index: number; dx: number; dy: number } | null>(null);
  const [loupe, setLoupe] = useState<{ left: number; top: number } | null>(null);

  const move = (index: number, point: Point) => {
    const next = corners.map((c, i) => (i === index ? { x: clamp(point.x), y: clamp(point.y) } : c)) as Corners;
    onChange(next);
    if (grab.current) showLoupe(next, index);
  };

  /** Kaca pembesar di dekat titik: gambar yang sama, lebih besar, lengkap dengan garis lapangannya. */
  const showLoupe = (all: Corners, index: number) => {
    const media = mediaRef.current;
    const canvas = loupeRef.current;
    const context = canvas?.getContext("2d");
    const box = rootRef.current?.getBoundingClientRect();
    const screen = rootRef.current?.closest("[data-viewport]")?.getBoundingClientRect();
    if (!media || !canvas || !context || !box || !screen) return;
    const at = all[index];
    const sharp = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(LOUPE * sharp)) canvas.width = canvas.height = Math.round(LOUPE * sharp);
    // Bagian gambar yang tampil tetap sama walau gambarnya diperkecil, dan selalu lebih besar dari di layar.
    const scale = Math.max(LOUPE / (Math.max(box.width, box.height) * PART), ZOOM);
    const [width, height] = [box.width * scale, box.height * scale];
    const spot = (p: Point): [number, number] => [LOUPE / 2 + (p.x - at.x) * width, LOUPE / 2 + (p.y - at.y) * height];
    context.setTransform(sharp, 0, 0, sharp, 0, 0);
    context.fillStyle = "#000";
    context.fillRect(0, 0, LOUPE, LOUPE);
    context.drawImage(media, ...spot({ x: 0, y: 0 }), width, height);
    context.strokeStyle = "#d7ff00";
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(...spot(all[(index + 3) % 4]));
    context.lineTo(...spot(at));
    context.lineTo(...spot(all[(index + 1) % 4]));
    context.stroke();
    context.beginPath();
    context.arc(LOUPE / 2, LOUPE / 2, 5, 0, 2 * Math.PI);
    context.stroke();

    // Di atas jari; kalau tidak muat, di sampingnya ke arah tengah layar.
    const half = LOUPE / 2 + 8;
    const point = { x: box.left + at.x * box.width, y: box.top + at.y * box.height };
    const inside = (v: number, low: number, high: number) => Math.min(high - half, Math.max(low + half, v));
    const y = inside(point.y - GAP, screen.top, screen.bottom);
    const aside = point.y - y < GAP - 10 ? (point.x < screen.left + screen.width / 2 ? GAP : -GAP) : 0;
    const x = inside(point.x + aside, screen.left, screen.right);
    setLoupe({ left: x - LOUPE / 2 - box.left, top: y - LOUPE / 2 - box.top });
  };

  const position = (event: PointerEvent) => {
    const box = rootRef.current!.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  };

  const onDown = (index: number) => (event: PointerEvent<HTMLButtonElement>) => {
    // Bukan geser gambar.
    event.stopPropagation();
    if (grab.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const p = position(event);
    // Jarak jari ke titik dipertahankan, jadi titiknya tidak tertutup jari.
    grab.current = { index, dx: corners[index].x - p.x, dy: corners[index].y - p.y };
    showLoupe(corners, index);
  };
  const onMove = (event: PointerEvent) => {
    if (!grab.current) return;
    const p = position(event);
    move(grab.current.index, { x: p.x + grab.current.dx, y: p.y + grab.current.dy });
  };
  const onUp = () => {
    if (grab.current) onSettle();
    grab.current = null;
    setLoupe(null);
  };
  const onKey = (index: number) => (event: KeyboardEvent) => {
    const step = event.shiftKey ? 0.02 : 0.002;
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (!delta) return;
    event.preventDefault();
    move(index, { x: corners[index].x + delta[0], y: corners[index].y + delta[1] });
  };

  const map = courtMap(corners, 1, 1);

  return (
    <div ref={rootRef} className={styles.marker}>
      <svg className={styles.guide} viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden>
        <polygon points={corners.map((c) => `${c.x},${c.y}`).join(" ")} />
        {map &&
          LINES.map(([from, to], i) => {
            const [a, b] = [map.toImage(from), map.toImage(to)];
            return [a.x, a.y, b.x, b.y].every(Number.isFinite) && <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
          })}
      </svg>
      {corners.map((corner, i) => (
        <button
          key={NAMES[i]}
          type="button"
          className={styles.handle}
          style={{ left: `${corner.x * 100}%`, top: `${corner.y * 100}%` }}
          aria-label={`${NAMES[i]}. Geser, atau pakai tombol panah.`}
          onPointerDown={onDown(i)}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onKeyDown={onKey(i)}
          onBlur={() => onSettle()}
        />
      ))}
      <canvas ref={loupeRef} width={LOUPE} height={LOUPE} className={styles.loupe} style={loupe ?? undefined} data-visible={loupe !== null} aria-hidden />
    </div>
  );
}
