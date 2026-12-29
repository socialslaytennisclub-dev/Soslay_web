"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Chip, Icon, ProgressBar, Text } from "@/components/ui";
import { clock, downloadBlob, megabytes, spoken } from "@/lib/rekam-pintar/camera";
import type { Rally, RecSession } from "@/lib/rekam-pintar/sessions";
import { PhoneScreen } from "./PhoneScreen";
import styles from "./RekamPintar.module.css";

/** Video gabungan yang sudah dibuka dari penyimpanan browser. */
export type OpenedVideo = { session: RecSession; file: File; url: string };

const totalOf = (session: RecSession) => session.rallies.reduce((sum, r) => sum + r.duration, 0);

export function MergingScreen({ clips, ratio }: { clips: number; ratio: number }) {
  return (
    <PhoneScreen title="Menggabungkan klip" subtitle="Kualitas video tetap, tidak diproses ulang.">
      <section className={styles.card}>
        <h2>{clips} rally jadi 1 video</h2>
        <ProgressBar value={Math.round(ratio * 100)} max={100} label="Menggabungkan klip" />
        <p>Biarkan halaman tetap terbuka.</p>
      </section>
    </PhoneScreen>
  );
}

type MergedProps = { video: OpenedVideo; /** Alasan rekaman berhenti sendiri. */ message: string | null; onRallies: () => void; onLater: () => void; onSave: () => void };

/** RL-5 · Klip digabung. */
export function MergedScreen({ video: { session, url }, message, onRallies, onLater, onSave }: MergedProps) {
  const total = totalOf(session);
  return (
    <main className={styles.phone}>
      <div className={styles.content} data-first>
        <Text as="h1" variant="title-24" tone="primary">
          {session.rallies.length} rally jadi 1 video
        </Text>
        <p className={styles.note}>
          {spoken(session.matchSec)} match → {spoken(total)} aksi. Jeda antar-rally sudah dibuang.
        </p>
        {message && (
          <p className={styles.warning} role="alert">
            {message}
          </p>
        )}
        <div className={styles.thumb}>
          {/* #t: Safari baru menampilkan gambar pertama bila diminta. */}
          <video src={`${url}#t=0.1`} muted playsInline preload="metadata" aria-label="Pratinjau video gabungan" />
          <Chip className={styles.thumbChip}>{spoken(total)}</Chip>
        </div>
        <p className={styles.info}>Video aman sementara di browser. Lihat dulu, lalu simpan ke galeri sekali saja.</p>
        <Button onClick={onRallies}>Mulai Analisis</Button>
        <Button variant="secondary" onClick={onLater}>
          Nanti saja
        </Button>
        <button type="button" className={styles.textButton} onClick={onSave}>
          Simpan video dulu
        </button>
      </div>
    </main>
  );
}

type RalliesProps = { video: OpenedVideo; onBack: () => void; onSave: () => void };

/** RL-7 · Semua rally: nomor, durasi, tombol putar. */
export function RalliesScreen({ video: { session, url }, onBack, onSave }: RalliesProps) {
  const playerRef = useRef<HTMLVideoElement>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);

  const play = (index: number, rally: Rally) => {
    const player = playerRef.current;
    if (!player) return;
    if (selected === index && playing) return player.pause();
    const inside = selected === index && player.currentTime < rally.start + rally.duration - 0.2;
    // Sedikit setelah awal: pembulatan waktu bisa menampilkan gambar terakhir rally sebelumnya.
    if (!inside) player.currentTime = rally.start + 0.02;
    setSelected(index);
    void player.play().catch(() => {});
  };

  // Berhenti di akhir rally, jangan lanjut ke rally berikutnya.
  useEffect(() => {
    const player = playerRef.current;
    const rally = selected === null ? null : session.rallies[selected];
    if (!player || !rally || !playing) return;
    let frame = 0;
    const watch = () => {
      if (player.currentTime >= rally.start + rally.duration - 0.05) player.pause();
      else frame = requestAnimationFrame(watch);
    };
    watch();
    return () => cancelAnimationFrame(frame);
  }, [playing, selected, session]);

  return (
    <PhoneScreen
      back={{ label: "Match selesai", onClick: onBack }}
      title="Semua rally"
      subtitle={`${session.rallies.length} rally · ${spoken(totalOf(session))}`}
    >
      <video
        ref={playerRef}
        className={styles.player2}
        data-visible={selected !== null}
        src={url}
        playsInline
        preload="auto"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
      <ol className={styles.rallies}>
        {session.rallies.map((rally, i) => {
          const active = selected === i && playing;
          return (
            <li key={rally.start}>
              <button type="button" className={styles.row} data-active={selected === i} onClick={() => play(i, rally)} aria-label={`${active ? "Jeda" : "Putar"} rally ${i + 1}, ${spoken(rally.duration)}`}>
                <span className={styles.play} data-playing={active} aria-hidden />
                <strong>
                  Rally {i + 1} · {clock(rally.duration)}
                </strong>
              </button>
            </li>
          );
        })}
      </ol>
      <Button onClick={onSave}>Simpan ke galeri</Button>
    </PhoneScreen>
  );
}

type SaveProps = { video: OpenedVideo; onBack: () => void; onShared: () => void; onDelete: () => Promise<void> };

/** RL-10 · Simpan & bersihkan. */
export function SaveScreen({ video: { session, file }, onBack, onShared, onDelete }: SaveProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const download = () => {
    downloadBlob(file, file.name);
    onShared();
  };

  const share = async () => {
    setMessage(null);
    const data = { files: [file] };
    if (!navigator.canShare?.(data)) return download();
    setBusy(true);
    try {
      await navigator.share(data);
      onShared();
    } catch (error) {
      // AbortError = user menutup menu simpan sendiri.
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        setMessage("Menu simpan gagal dibuka, videonya diunduh sebagai gantinya.");
        download();
      }
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await onDelete();
    } catch {
      setMessage("Gagal menghapus dari browser. Coba lagi.");
      setBusy(false);
    }
  };

  return (
    <PhoneScreen
      back={{ label: "Semua rally", onClick: onBack }}
      title="Simpan ke galeri"
      subtitle={`${session.rallies.length} rally · ${spoken(totalOf(session))} · ${megabytes(file.size)}`}
    >
      <section className={styles.card}>
        <h2>1. Membuat video</h2>
        <ProgressBar value={100} max={100} label="Membuat video" />
        <p>Selesai</p>
      </section>
      <section className={styles.card}>
        <h2>2. Menu simpan HP</h2>
        <p>iPhone: pilih &quot;Simpan Video&quot;. Kalau tidak ada, simpan ke Files dulu. Android: cek folder Download.</p>
        <Button variant="indigo" onClick={() => void share()} disabled={busy}>
          Buka menu simpan
        </Button>
        <button type="button" className={styles.textButton} onClick={download} disabled={busy}>
          Unduh saja
        </button>
      </section>
      {message && (
        <p className={styles.warning} role="alert">
          {message}
        </p>
      )}
      {session.sharedAt !== undefined && (
        <>
          <section className={styles.confirm}>
            <h2>Videonya sudah ada di galeri?</h2>
            <p>Cek dulu galerimu. Setelah dihapus dari browser, video tidak bisa dikembalikan dari sini.</p>
            <Button onClick={() => void remove()} disabled={busy}>
              Sudah, hapus dari browser
            </Button>
            <Button variant="secondary" onClick={() => void share()} disabled={busy}>
              Belum, simpan lagi
            </Button>
          </section>
          <p className={styles.note}>
            <Icon name="clock" size={14} /> Tidak dijawab? Setelah 24 jam, video terhapus saat halaman ini dibuka lagi.
          </p>
        </>
      )}
    </PhoneScreen>
  );
}
