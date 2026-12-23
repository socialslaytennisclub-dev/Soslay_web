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

/**
 * Jam mulai sesi digeser → "Tampil di website sampai" ikut bergeser sebesar selisihnya (nilainya absolut;
 * tanpa ini sesi yang diundur hilang dari website sebelum tanggal barunya), tapi tidak lebih awal dari jam
 * selesai yang baru. Kosong tetap kosong; jam mulai sama (atau jadwal belum lengkap) → tidak berubah.
 */
function followStart(until: Date | null, oldStart: Date, newStart: Date, newEnd: Date): Date | null {
  const delta = newStart.getTime() - oldStart.getTime();
  if (!until || !delta) return until;
  const shifted = until.getTime() + delta;
  const end = newEnd.getTime();
  return new Date(end > shifted ? end : shifted);
}

/**
 * Isian yang disimpan form admin & update_activity: nilai yang diubah admin sendiri menang (null/undefined =
 * tidak diubah); kalau tidak, nilai tersimpan ikut jadwal baru (followStart).
 */
export function visibleUntilFor(edited: string | null | undefined, stored: Date | null, oldStart: Date, newStart: Date, newEnd: Date): string {
  return edited ?? wibLocal(followStart(stored, oldStart, newStart, newEnd));
}
