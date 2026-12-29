"use client";

import { useRef } from "react";
import { Button } from "@/components/ui";
import { spoken } from "@/lib/rekam-pintar/camera";
import type { RecSession } from "@/lib/rekam-pintar/sessions";
import { PhoneScreen } from "./PhoneScreen";
import styles from "./RekamPintar.module.css";

type Props = {
  /** Browser tidak mendukung: alasannya. */
  blocked: string | null;
  denied: boolean;
  /** Kamera / video dari galeri sedang dibuka. */
  busy: "camera" | "file" | null;
  message: string | null;
  sessions: RecSession[];
  onAllow: () => void;
  onFile: (file: File) => void;
  onOpen: (session: RecSession) => void;
};

const when = (time: number) => new Date(time).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** RL-1b · Izin kamera. Juga pintu ke rekaman yang masih ada di browser ("Nanti saja" di RL-5). */
export function PermissionScreen({ blocked, denied, busy, message, sessions, onAllow, onFile, onOpen }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const locked = busy !== null || blocked !== null;
  return (
    <PhoneScreen title="Izinkan kamera & mikrofon" subtitle="Dibutuhkan untuk rekam pintar.">
      <section className={styles.card}>
        <h2>Kamera</h2>
        <p>Merekam rally dan membaca gerakan kamu.</p>
      </section>
      <section className={styles.card}>
        <h2>Mikrofon</h2>
        <p>Mengenali suara pukulan supaya potongannya pas.</p>
      </section>
      <section className={styles.info}>
        <h2>Yang disimpan</h2>
        <p>Video tetap di HP kamu dan tidak diunggah.</p>
      </section>
      {message && (
        <p className={styles.warning} role="alert">
          {message}
        </p>
      )}
      {blocked && (
        <p className={styles.warning} role="alert">
          {blocked}
        </p>
      )}
      {denied && (
        <section className={styles.warning} role="alert">
          <h2>Kamera atau mikrofon ditolak</h2>
          <p>iPhone: Pengaturan → Aplikasi → Safari → Kamera & Mikrofon → Izinkan.</p>
          <p>Android: ketuk ikon di kiri alamat web → Izin → Kamera & Mikrofon → Izinkan.</p>
          <p>Lalu muat ulang halaman ini.</p>
        </section>
      )}
      <Button onClick={onAllow} disabled={locked}>
        {busy === "camera" ? "Membuka kamera…" : "Izinkan"}
      </Button>
      <Button variant="indigo" onClick={() => {
          // Dikosongkan sebelum memilih, bukan sesudahnya: file yang baru dipilih tidak boleh ikut terlepas.
          if (fileRef.current) fileRef.current.value = "";
          fileRef.current?.click();
        }} disabled={locked}>
        {busy === "file" ? "Membuka video…" : "Pilih video dari galeri"}
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept="video/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
        }}
      />
      <Button variant="secondary" href="/">
        Nanti saja
      </Button>
      {sessions.length > 0 && (
        <section className={styles.saved}>
          <h2>Masih ada di browser</h2>
          {sessions.map((session) => (
            <button key={session.id} type="button" className={styles.row} onClick={() => onOpen(session)}>
              <span>
                <strong>{when(session.createdAt)}</strong>
                <small>
                  {session.rallies.length || session.clips.length} rally · {session.status === "siap" ? spoken(session.rallies.reduce((s, r) => s + r.duration, 0)) : "belum digabung"}
                </small>
              </span>
              <span className={styles.tag}>Buka</span>
            </button>
          ))}
        </section>
      )}
    </PhoneScreen>
  );
}
