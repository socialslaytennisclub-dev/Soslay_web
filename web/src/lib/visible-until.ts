import { wibAt, wibParts } from "./format";

/** Isian "Tampil di website sampai" (WIB, "2026-12-20T09:00") ↔ Date; "" = kosong (sampai sesi mulai). */
export const wibLocal = (at: string | Date | null): string => {
  if (!at) return "";
  const p = wibParts(at);
  return `${p.date}T${p.time}`;
};
export const fromWibLocal = (value: string): Date | null => {
  if (!value) return null;
  const [date, time] = value.split("T");
  return wibAt(date, time);
};

/** Jam mulai & selesai sesi. */
export type Schedule = { start: Date; end: Date };

/**
 * Jam mulai sesi digeser → "Tampil di website sampai" ikut bergeser sebesar selisihnya (nilainya absolut;
 * tanpa ini sesi yang diundur hilang dari website sebelum tanggal barunya). Batas yang sengaja lebih awal dari
 * jam selesai lama (mis. tutup H-1) tetap menjaga jaraknya; batas lainnya tidak lebih awal dari jam selesai baru.
 * Kosong tetap kosong; jam mulai sama (atau jadwal belum lengkap) → tidak berubah, juga bila hanya jam selesai
 * yang diubah (batas hanya berpengaruh sebelum sesi mulai).
 */
function followStart(until: Date | null, old: Schedule, next: Schedule): Date | null {
  const delta = next.start.getTime() - old.start.getTime();
  if (!until || !delta) return until;
  const shifted = until.getTime() + delta;
  const keepsGap = until.getTime() < old.end.getTime();
  const end = next.end.getTime();
  return new Date(!keepsGap && end > shifted ? end : shifted);
}

/**
 * Isian yang disimpan form admin & update_activity: nilai yang diubah admin sendiri menang (null/undefined =
 * tidak diubah); kalau tidak, nilai tersimpan ikut jadwal baru (followStart).
 */
export function visibleUntilFor(edited: string | null | undefined, stored: Date | null, old: Schedule, next: Schedule): string {
  return edited ?? wibLocal(followStart(stored, old, next));
}
