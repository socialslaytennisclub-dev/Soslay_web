import "server-only";
import { generateLineup } from "@/lib/americano";

/**
 * Mode demo (tanpa Supabase): satu activity live yang kamu host & ikut main — untuk mencoba Panel Host
 * (input skor, lanjut ronde, urungkan skor, akhiri activity) di /akun/aktivitas/demo-host-live.
 * State di memori server (hilang saat server dimulai ulang); aturan mengikuti RPC save_match_score:
 * total skor = target, ronde belum dimulai tidak bisa diisi, court terakhir terisi → ronde berikutnya live.
 */
export const DEMO_HOST_SLUG = "demo-host-live";
export const DEMO_HOST_TARGET = 21;
export const DEMO_HOST_NAMES = ["Arya Putra Dewangga", "Kevin Wijaya", "Anitya Ayu Silfia", "Nadia Salsabila", "Yudi Sadewa", "Agatha Putri", "Ardi Nugroho", "Fadil Rahman"];

export type DemoMatch = { id: string; round_no: number; court_no: number; a1: string; a2: string; b1: string; b2: string; score_a: number | null; score_b: number | null };
type State = { matches: DemoMatch[]; currentRound: number; startedRounds: number[]; startedAt: number; endedAt: number | null };

const store = globalThis as unknown as { __soslayDemoHost?: State };

function fresh(): State {
  let seed = 20261203;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const players = DEMO_HOST_NAMES.map((_, i) => String(i));
  const matches = generateLineup({ players, courts: 2, rounds: 7 }, { rand, attempts: 8 }).map((m, i) => ({
    id: `demo-m${i + 1}`,
    round_no: m.round,
    court_no: m.court,
    a1: m.a[0],
    a2: m.a[1],
    b1: m.b[0],
    b2: m.b[1],
    // Ronde 1 sudah selesai; ronde 2 sedang live tanpa skor.
    score_a: m.round === 1 ? [13, 9][m.court - 1] : null,
    score_b: m.round === 1 ? [8, 12][m.court - 1] : null,
  }));
  return { matches, currentRound: 2, startedRounds: [1, 2], startedAt: Date.now() - 50 * 60_000, endedAt: null };
}

export function demoHostState(): State {
  return (store.__soslayDemoHost ??= fresh());
}

/** Mulai ulang skenario (link "Reset demo" di halaman). */
export function resetDemoHost() {
  store.__soslayDemoHost = fresh();
}

/** Ronde belum dimainkan (belum dimulai & belum ada skor) — sama dengan session_next_round di SQL. */
const unplayed = (s: State, round: number) => !s.startedRounds.includes(round) && !s.matches.some((m) => m.round_no === round && m.score_a !== null);
const nextRound = (s: State, round: number) => Math.min(...s.matches.filter((m) => m.round_no > round && unplayed(s, m.round_no)).map((m) => m.round_no));

export function demoSaveScore(matchId: string, a: number, b: number): string | null {
  const s = demoHostState();
  if (s.endedAt) return "Sesi sudah diakhiri — skor terkunci.";
  const m = s.matches.find((x) => x.id === matchId);
  if (!m) return "Match tidak ditemukan.";
  if (!s.startedRounds.includes(m.round_no)) return `Ronde ${m.round_no} belum dimulai — skor bisa diisi setelah ronde ini live.`;
  if (a === 0 && b === 0) return "Skor masih 0–0 — isi skor kedua tim.";
  if (a + b !== DEMO_HOST_TARGET) return `Total skor kedua tim harus ${DEMO_HOST_TARGET} poin.`;
  m.score_a = a;
  m.score_b = b;
  // Court terakhir ronde live terisi → ronde berikutnya otomatis live.
  if (m.round_no === s.currentRound && s.matches.filter((x) => x.round_no === s.currentRound).every((x) => x.score_a !== null)) {
    const next = nextRound(s, s.currentRound);
    if (Number.isFinite(next)) {
      s.currentRound = next;
      if (!s.startedRounds.includes(next)) s.startedRounds.push(next);
    }
  }
  return null;
}

export function demoClearScore(matchId: string): string | null {
  const s = demoHostState();
  if (s.endedAt) return "Sesi sudah diakhiri — skor terkunci.";
  const m = s.matches.find((x) => x.id === matchId);
  if (!m) return "Match tidak ditemukan.";
  m.score_a = null;
  m.score_b = null;
  return null;
}

export function demoStartRound(round: number): string | null {
  const s = demoHostState();
  if (s.endedAt) return "Sesi sudah diakhiri.";
  if (!s.matches.some((m) => m.round_no === round)) return `Ronde ${round} belum ada di line-up.`;
  if (round !== s.currentRound && s.matches.every((m) => m.round_no !== round || m.score_a !== null)) return `Ronde ${round} sudah selesai — pilih ronde yang belum dimainkan.`;
  s.currentRound = round;
  if (!s.startedRounds.includes(round)) s.startedRounds.push(round);
  return null;
}

export function demoEndActivity(): string | null {
  const s = demoHostState();
  if (s.endedAt) return "Sesi sudah diakhiri.";
  s.endedAt = Date.now();
  return null;
}
