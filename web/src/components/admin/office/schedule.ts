import type { OfficeAgent, OfficeAgentStatus } from "@/lib/office/types";

/**
 * Jam kerja kantor: Senin–Minggu 09.00–18.00 WIB. Pegawai datang satu per satu lewat lobi sebelum
 * 09.00 dan pulang satu per satu mulai 18.00; yang lembur (status overtime) tetap di kantor.
 * Adegan datang/pulang mengikuti jam di halaman, bukan jadwal update status.
 */

export const WORK_START = 9 * 60;
export const WORK_END = 18 * 60;

/** Menit sejak 00.00 WIB. */
export function wibMinutes(ms: number) {
  const d = new Date(ms + 7 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
}

export function wibClock(ms: number) {
  const m = Math.floor(wibMinutes(ms));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}.${String(m % 60).padStart(2, "0")}`;
}

/** Jam datang pegawai ke-i (08.30, 08.34, …) dan jam pulangnya (18.00, 18.02, …). */
export const arriveAt = (i: number) => 8 * 60 + 30 + i * 4;
export const leaveAt = (i: number) => WORK_END + i * 2;

export function isPresent(index: number, minutes: number, status: OfficeAgentStatus | undefined) {
  if (minutes >= arriveAt(index) && minutes < leaveAt(index)) return true;
  // Lembur: tetap/datang lagi di luar jam kerja selama ada aktivitas baru di channel-nya.
  return Boolean(status?.overtime);
}

/** Resepsionis lobi (bukan pegawai AI): datang paling awal, pulang paling akhir. */
export const receptionistPresent = (minutes: number) => minutes >= 8 * 60 + 20 && minutes < WORK_END + 25;

/**
 * Seberapa terang siang (1) atau malam (0). Senja 17.30–18.30, fajar 05.30–06.30.
 */
export function daylight(minutes: number) {
  const ramp = (m: number, from: number, to: number) => Math.min(1, Math.max(0, (m - from) / (to - from)));
  if (minutes < 12 * 60) return ramp(minutes, 5.5 * 60, 6.5 * 60);
  return 1 - ramp(minutes, 17.5 * 60, 18.5 * 60);
}

export function presentAgents(agents: OfficeAgent[], statuses: Map<string, OfficeAgentStatus>, minutes: number) {
  const active = agents.filter((a) => a.active);
  return new Set(active.filter((a, i) => isPresent(i, minutes, statuses.get(a.id))).map((a) => a.id));
}
