"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { batteryLevel, spoken } from "@/lib/rekam-pintar/camera";
import type { RecStatus } from "@/lib/rekam-pintar/recorder";
import styles from "./RekamPintar.module.css";

type Props = {
  status: RecStatus | null;
  aspect: number;
  media: ReactNode;
  showPlayers: boolean;
  /** 0–1 di mode uji, null untuk kamera. */
  progress: number | null;
  stopping: boolean;
  onStop: () => void;
};

const HINT = { siaga: "Menunggu servis", servis: "Menunggu servis dipukul", rally: "Rally berjalan", jeda: "Menunggu servis berikutnya" } as const;

/** HP diputar setelah mulai: gambar & sudut lapangan tidak cocok lagi. */
function useRotated() {
  const [rotated, setRotated] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(orientation: portrait)");
    const initial = query.matches;
    const onChange = () => setRotated(query.matches !== initial);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return rotated;
}

/** RL-3 Merekam & RL-4 Jeda — layar yang sama, beda status. */
export function RecordScreen({ status, aspect, media, showPlayers, progress, stopping, onStop }: Props) {
  const [battery, setBattery] = useState<number | null>(null);
  const rotated = useRotated();
  useEffect(() => {
    const read = () => void batteryLevel().then(setBattery);
    read();
    const timer = window.setInterval(read, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const state = status?.state ?? "siaga";
  const recording = state === "servis" || state === "rally";
  const rallies = status?.rallies ?? 0;
  const details = recording
    ? [status && `${Math.min(status.width, status.height)}p`, battery !== null && progress === null && `Baterai ${battery}%`]
    : [`${rallies} rally tersimpan`, rallies > 0 && spoken(status?.savedSec ?? 0)];

  return (
    <section className={styles.stage} data-mode="record" aria-label="Rekam">
      <div className={styles.viewport}>
        <div className={styles.frame} style={{ "--ar": aspect } as CSSProperties}>
          {media}
          {showPlayers &&
            status?.players.map(({ id, box, armsUp }) => (
              <span
                key={id}
                className={styles.player}
                data-arms={armsUp}
                style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
              >
                {id}
              </span>
            ))}
        </div>
      </div>
      <div className={styles.topBar}>
        <span className={styles.state} data-recording={recording} role="status">
          {recording ? `●  MEREKAM · Rally ${rallies + 1}` : `${state === "jeda" ? "JEDA" : "SIAGA"} · tidak disimpan`}
        </span>
        <span className={styles.pill}>{details.filter(Boolean).join(" · ")}</span>
        {progress !== null && <span className={styles.pill}>Mode uji {Math.round(progress * 100)}%</span>}
        {rotated && progress === null && <span className={styles.state}>HP berputar, kembalikan ke posisi awal</span>}
      </div>
      <span className={styles.bottomChip}>{stopping ? "Menyimpan rally terakhir…" : HINT[state]}</span>
      <button type="button" className={styles.stop} onClick={onStop} disabled={stopping} aria-label="Stop rekam">
        <span />
      </button>
    </section>
  );
}
