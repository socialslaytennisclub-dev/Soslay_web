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
const LOUPE = 120;
const ZOOM = 4;
const clamp = (v: number) => Math.min(2.6, Math.max(-1.6, v));

type Props = {
  corners: Corners;
  /** Video kamera / gambar uji, untuk kaca pembesar. */
  mediaRef: RefObject<HTMLVideoElement | HTMLCanvasElement | null>;
  onChange: (corners: Corners) => void;
  /** Titik dilepas: layar boleh menyesuaikan ukuran gambar supaya semua titik muat. */
  onSettle: (corners: Corners) => void;
};

/** 4 titik sudut lapangan yang bisa digeser. Titik boleh keluar gambar bila sudutnya tidak terlihat. */
export function CornerMarker({ corners, mediaRef, onChange, onSettle }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const loupeRef = useRef<HTMLCanvasElement>(null);
  const grab = useRef<{ index: number; dx: number; dy: number } | null>(null);
  const [active, setActive] = useState<number | null>(null);

  const move = (index: number, point: Point) => {
    const next = corners.map((c, i) => (i === index ? { x: clamp(point.x), y: clamp(point.y) } : c)) as Corners;
    onChange(next);
    drawLoupe(next[index]);
  };

  const drawLoupe = (at: Point) => {
    const media = mediaRef.current;
    const context = loupeRef.current?.getContext("2d");
    const box = rootRef.current?.getBoundingClientRect();
    if (!media || !context || !box) return;
    const [width, height] = media instanceof HTMLVideoElement ? [media.videoWidth, media.videoHeight] : [media.width, media.height];
    const size = (LOUPE / ZOOM / box.width) * width;
    context.fillStyle = "#000";
    context.fillRect(0, 0, LOUPE, LOUPE);
    context.drawImage(media, at.x * width - size / 2, at.y * height - size / 2, size, size, 0, 0, LOUPE, LOUPE);
    context.strokeStyle = "#d7ff00";
    context.beginPath();
    context.moveTo(LOUPE / 2, 0);
    context.lineTo(LOUPE / 2, LOUPE);
    context.moveTo(0, LOUPE / 2);
    context.lineTo(LOUPE, LOUPE / 2);
    context.stroke();
  };

  const position = (event: PointerEvent) => {
    const box = rootRef.current!.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  };

  const onDown = (index: number) => (event: PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const p = position(event);
    // Jarak jari ke titik dipertahankan, jadi titiknya tidak tertutup jari.
    grab.current = { index, dx: corners[index].x - p.x, dy: corners[index].y - p.y };
    setActive(index);
    drawLoupe(corners[index]);
  };
  const onMove = (event: PointerEvent) => {
    if (!grab.current) return;
    const p = position(event);
    move(grab.current.index, { x: p.x + grab.current.dx, y: p.y + grab.current.dy });
  };
  const onUp = () => {
    if (grab.current) onSettle(corners);
    grab.current = null;
    setActive(null);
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
          onBlur={() => onSettle(corners)}
        />
      ))}
      <canvas ref={loupeRef} width={LOUPE} height={LOUPE} className={styles.loupe} data-visible={active !== null} aria-hidden />
    </div>
  );
}
