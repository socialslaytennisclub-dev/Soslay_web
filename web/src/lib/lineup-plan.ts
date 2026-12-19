import { generateLineup, type LevelWeights } from "./americano";
import { lineupNtrp } from "./player-level";
import type { SessionMatch, SessionParticipant } from "@/server/admin/types";

/**
 * Acak line-up dari peserta + line-up tersimpan + format — satu aturan untuk tombol "Generate otomatis / Acak
 * ulang" di admin (LineupCard) dan alat MCP generate_lineup. Murni (tanpa I/O), dipakai client & server.
 */

/** Pemain line-up: peserta yang tidak waitlist. */
export const lineupPlayers = (participants: SessionParticipant[]) => participants.filter((p) => p.status !== "waitlisted");

/** Bobot level acak per pemain (lib/player-level lineupNtrp): nilai host → level profil / kolom level Kuyy → 3.0. */
export const lineupLevels = (players: SessionParticipant[]): LevelWeights => Object.fromEntries(players.map((p) => [p.id, lineupNtrp(p.ratedNtrp, p.level)]));

/**
 * Ronde pertama yang boleh diacak / diubah: setelah ronde berskor terakhir, dan setelah ronde terjauh yang sudah
 * dimulai host bila `startedThrough` diisi (MCP; admin tidak mengunci ronde yang dimulai tanpa skor).
 */
export const firstOpenRound = (matches: Pick<SessionMatch, "round" | "scoreA">[], startedThrough = 0) =>
  Math.max(startedThrough, ...matches.filter((m) => m.scoreA !== null).map((m) => m.round)) + 1;

/**
 * Line-up baru: ronde sebelum `fromRound` dipertahankan apa adanya (ikut dihitung keseimbangannya), ronde
 * `fromRound`…`rounds` diacak ulang (match lama di ronde itu diganti).
 */
export function planLineup({
  players,
  matches,
  courts,
  rounds,
  levels,
  rand,
  startedThrough,
}: {
  players: string[];
  matches: SessionMatch[];
  courts: number;
  rounds: number;
  levels: LevelWeights;
  rand?: () => number;
  startedThrough?: number;
}): { fromRound: number; matches: SessionMatch[] } {
  const fromRound = firstOpenRound(matches, startedThrough);
  const keep = matches.filter((m) => m.round < fromRound);
  const plan = generateLineup({ players, courts, rounds }, { fromRound, history: keep, levels, rand });
  return { fromRound, matches: [...keep, ...plan.map((m) => ({ ...m, scoreA: null, scoreB: null }))] };
}

/**
 * Tukar dua pemain di satu ronde (dropdown slot admin & MCP update_lineup): keduanya main → bertukar posisi; satu
 * istirahat → masuk menggantikan. Match yang `locked` (berskor) tidak disentuh.
 */
export const swapInRound = (matches: SessionMatch[], round: number, p: string, q: string, locked: (m: SessionMatch) => boolean = () => false) => {
  const sw = (x: string) => (x === p ? q : x === q ? p : x);
  return matches.map((m): SessionMatch => (m.round === round && !locked(m) ? { ...m, a: [sw(m.a[0]), sw(m.a[1])], b: [sw(m.b[0]), sw(m.b[1])] } : m));
};

/** Keadaan line-up activity yang menentukan hasil acak / tukar (MCP generate_lineup & update_lineup). */
type LineupState = { players: string[]; levels: LevelWeights; courts: number; rounds: number; started: number; matches: SessionMatch[] };

/** Hash FNV-1a 32-bit (8 hex) — cukup untuk mendeteksi perubahan, bukan pengaman. */
function fnv1a(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}
const matchRows = (list: SessionMatch[]) => list.map((m) => [m.round, m.court, m.a, m.b, m.scoreA, m.scoreB]);

/**
 * Sidik jari pratinjau MCP: peserta aktif (urut), level, format, ronde dimulai & line-up tersimpan — ditambah
 * line-up hasil perubahan (`after`, update_lineup) supaya kode simpan hanya berlaku untuk tukar yang sama persis
 * dengan pratinjau. Keadaan / isi tukar berubah → kode lain → simpan ditolak.
 */
export const lineupFingerprint = (s: LineupState, after?: SessionMatch[]) =>
  fnv1a(JSON.stringify([s.players, s.players.map((p) => s.levels[p]), s.courts, s.rounds, s.started, matchRows(s.matches), after ? matchRows(after) : null]));

/** Nama pendek pemain: nama depan; kalau ada yang sama, tambah inisial nama belakang. */
export function shortNames(players: Pick<SessionParticipant, "id" | "name">[]) {
  const first = (n: string) => n.trim().split(/\s+/)[0] ?? n;
  const count = new Map<string, number>();
  for (const p of players) count.set(first(p.name).toLowerCase(), (count.get(first(p.name).toLowerCase()) ?? 0) + 1);
  return new Map(
    players.map((p) => {
      const parts = p.name.trim().split(/\s+/);
      const dup = (count.get(first(p.name).toLowerCase()) ?? 0) > 1 && parts.length > 1;
      return [p.id, dup ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0]];
    }),
  );
}
