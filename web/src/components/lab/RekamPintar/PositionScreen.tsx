"use client";

import { useEffect, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { Button, Icon } from "@/components/ui";
import { backLenses, batteryLevel, megabytes, type Lens } from "@/lib/rekam-pintar/camera";
import { cornersValid, type Corners } from "@/lib/rekam-pintar/court";
import { freeSpace } from "@/lib/rekam-pintar/storage";
import { CornerMarker } from "./CornerMarker";
import { useZoomView } from "./useZoomView";
import styles from "./RekamPintar.module.css";

const MIN_SPACE = 500e6;
const LOW_SPACE = 2e9;
const SAMPLE = { width: 48, height: 27 };

type Props = {
  /** Kamera langsung (cek goyang & cahaya) atau gambar pertama video uji. */
  live: boolean;
  aspect: number;
  mediaRef: RefObject<HTMLVideoElement | HTMLCanvasElement | null>;
  media: ReactNode;
  corners: Corners;
  confirmed: boolean;
  lens?: string;
  /** null = model masih dimuat. */
  poseReady: boolean | null;
  onCorners: (corners: Corners) => void;
  onConfirm: () => void;
  onLens: (id: string) => void;
  onStart: () => void;
  onClose: () => void;
};

type View = { steady: boolean; bright: boolean };

/** Kestabilan & cahaya dari gambar kecil, dua kali per detik. */
function useView(live: boolean, mediaRef: Props["mediaRef"]): View | null {
  const [view, setView] = useState<View | null>(null);
  useEffect(() => {
    if (!live) return;
    const canvas = document.createElement("canvas");
    Object.assign(canvas, SAMPLE);
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    let before: Uint8ClampedArray | null = null;
    const timer = window.setInterval(() => {
      const media = mediaRef.current;
      if (!(media instanceof HTMLVideoElement) || media.readyState < 2) return;
      context.drawImage(media, 0, 0, SAMPLE.width, SAMPLE.height);
      const { data } = context.getImageData(0, 0, SAMPLE.width, SAMPLE.height);
      let light = 0;
      let moved = 0;
      for (let i = 0; i < data.length; i += 4) {
        light += data[i + 1];
        if (before && Math.abs(data[i + 1] - before[i + 1]) > 18) moved++;
      }
      const pixels = data.length / 4;
      // Pemain bergerak hanya mengubah sebagian kecil gambar; HP goyang mengubah hampir semuanya.
      if (before) setView({ steady: moved / pixels < 0.2, bright: light / pixels > 45 });
      before = data;
    }, 500);
    return () => window.clearInterval(timer);
  }, [live, mediaRef]);
  return view;
}

function Check({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <li className={styles.check} data-ok={ok}>
      <Icon name={ok ? "check-bold" : "info"} size={14} />
      <span>{children}</span>
    </li>
  );
}

/** RL-2 · Pasang & cek posisi, ditambah penanda 4 sudut lapangan. */
export function PositionScreen(props: Props) {
  const { live, aspect, mediaRef, media, corners, confirmed, lens, poseReady, onCorners, onConfirm, onLens, onStart, onClose } = props;
  const view = useView(live, mediaRef);
  const { ref: viewportRef, view: zoomed, touching, fit, settle, zoomBy, gestures } = useZoomView(aspect, corners);
  const [device, setDevice] = useState<{ space: number | null; battery: number | null; lenses: Lens[] }>({ space: null, battery: null, lenses: [] });

  useEffect(() => {
    void Promise.all([freeSpace(), batteryLevel(), live ? backLenses().catch(() => []) : []]).then(([space, battery, lenses]) =>
      setDevice({ space, battery, lenses }),
    );
  }, [live, lens]);

  const valid = cornersValid(corners);
  const inside = (axis: "x" | "y") => corners.every((c) => c[axis] >= 0 && c[axis] <= 1);
  const full = device.space !== null && device.space < MIN_SPACE;
  const storage = [device.battery !== null && `Baterai ${device.battery}%`, device.space !== null && `ruang ${megabytes(device.space)}`].filter(Boolean).join(" · ");
  const ready = confirmed && valid && !full;

  return (
    <section className={styles.stage} data-mode="position" aria-label="Pasang dan cek posisi">
      <div ref={viewportRef} className={styles.viewport} data-viewport {...gestures}>
        <div
          className={styles.frame}
          data-touching={touching}
          style={{ "--ar": aspect, "--zoom": zoomed.zoom, "--x": `${-zoomed.x * 100}%`, "--y": `${-zoomed.y * 100}%` } as CSSProperties}
        >
          {media}
          <CornerMarker corners={corners} mediaRef={mediaRef} onChange={onCorners} onSettle={settle} />
        </div>
      </div>
      {!confirmed && (
        <div className={styles.zoom} role="group" aria-label="Ukuran gambar">
          <button type="button" onClick={() => zoomBy(1.4)} aria-label="Perbesar gambar">
            <Icon name="plus-bold" size={16} />
          </button>
          <button type="button" onClick={() => zoomBy(1 / 1.4)} aria-label="Perkecil gambar">
            <Icon name="minus-bold" size={16} />
          </button>
          <button type="button" onClick={fit}>
            Pas
          </button>
        </div>
      )}
      <div className={styles.topBar}>
        <button type="button" className={styles.round} onClick={onClose} aria-label="Kembali">
          <Icon name="close" size={20} />
        </button>
        <span className={styles.pill}>{live ? "Pasang di pagar belakang, setinggi ±3 m" : "Mode uji: gambar pertama dari video"}</span>
        {device.lenses.length > 1 && (
          <select className={styles.lens} aria-label="Lensa" value={lens ?? ""} onChange={(e) => onLens(e.target.value)}>
            {!lens && <option value="">Pilih lensa</option>}
            {device.lenses.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        )}
      </div>
      <aside className={styles.panel}>
        <h1 className={styles.panelTitle}>
          <span className={styles.badge} data-ok={ready}>
            <Icon name={ready ? "check-bold" : "map-pin"} size={14} />
          </span>
          {ready ? "Posisi oke" : "Tandai 4 sudut"}
        </h1>
        {!confirmed && <p className={styles.panelText}>Geser 4 titik ke sudut lapangan ganda. Cubit untuk zoom. Sudut tidak terlihat? Perkecil gambar, lalu taruh titiknya di luar gambar.</p>}
        <ul className={styles.checks}>
          <Check ok={inside("y")}>{inside("y") ? "Kedua baseline terlihat" : "Baseline terpotong"}</Check>
          <Check ok={inside("x")}>{inside("x") ? "Kedua sideline ganda terlihat" : "Sisi lapangan bisa terpotong"}</Check>
          {live && view && <Check ok={view.steady}>{view.steady ? "Kamera stabil" : "Kamera bergoyang"}</Check>}
          {live && view && <Check ok={view.bright}>{view.bright ? "Cahaya cukup" : "Terlalu gelap"}</Check>}
          {storage && <Check ok={device.space === null || device.space >= LOW_SPACE}>{full ? `Ruang kurang: ${megabytes(device.space!)}` : storage}</Check>}
          {poseReady === false && <Check ok={false}>Pembaca pose belum siap, deteksi dari suara dulu</Check>}
          {aspect < 1 && <Check ok={false}>Portrait: lebih aman putar HP mendatar</Check>}
        </ul>
        {!valid && <p className={styles.panelText}>Titiknya bersilangan. Baseline jauh ada di atas dan lebih pendek.</p>}
        <div className={styles.panelAction}>
          {confirmed ? (
            <button type="button" className={styles.record} onClick={onStart} disabled={!ready || poseReady === null}>
              <span className={styles.recordRing} aria-hidden>
                <span />
              </span>
              {poseReady === null ? "Menyiapkan…" : live ? "Mulai rekam" : "Mulai uji"}
            </button>
          ) : (
            <Button size="sm" onClick={onConfirm} disabled={!valid}>
              Sudut sudah pas
            </Button>
          )}
        </div>
      </aside>
      {!(inside("x") && inside("y")) && confirmed && (
        <span className={styles.bottomChip}>Sebagian lapangan tidak terlihat: pemain di sana tidak terdeteksi</span>
      )}
    </section>
  );
}
