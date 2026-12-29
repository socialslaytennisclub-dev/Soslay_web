import { readFile, removeFiles, removeOrphans } from "./storage";

/** Daftar rekaman di browser ini. Videonya di OPFS, di sini hanya catatannya. */
export type Rally = { start: number; duration: number; reason: string };
export type RecSession = {
  id: string;
  createdAt: number;
  /** rekam: klip belum digabung · siap: satu video + daftar rally */
  status: "rekam" | "siap";
  /** duration 0 = belum sempat ditutup (tab mati di tengah rally). */
  clips: { file: string; duration: number; reason: string }[];
  rallies: Rally[];
  /** Lama match dari Mulai sampai Stop (detik). */
  matchSec: number;
  file?: string;
  size?: number;
  fullFile?: string;
  /** Waktu menu simpan dibuka — 24 jam setelahnya rekaman dihapus. */
  sharedAt?: number;
};

const KEY = "soslay.rekam-pintar.sessions";
const EXPIRE_MS = 24 * 60 * 60 * 1000;

function read(): RecSession[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? (list as RecSession[]) : [];
  } catch {
    return [];
  }
}

/**
 * Rekam & gabung memegang kunci bersama. Pembersihan hanya jalan bila tidak ada yang memegangnya, supaya tab lain
 * tidak menghapus rekaman yang sedang ditulis. Mengembalikan fungsi pelepas kunci.
 */
const LOCK = "soslay.rekam-pintar";
export function holdSessions(): Promise<() => void> {
  return new Promise((resolve, reject) => {
    navigator.locks.request(LOCK, { mode: "shared" }, () => new Promise<void>((release) => resolve(release))).catch(reject);
  });
}

const write = (list: RecSession[]) => localStorage.setItem(KEY, JSON.stringify(list));

export function putSession(session: RecSession) {
  write([session, ...read().filter((s) => s.id !== session.id)]);
}

const filesOf = (s: RecSession) => [...s.clips.map((c) => c.file), s.file, s.fullFile].filter((f): f is string => Boolean(f));

export async function deleteSession(session: RecSession) {
  await removeFiles(filesOf(session));
  write(read().filter((s) => s.id !== session.id));
}

/** Rekaman yang masih ada. Sekaligus membersihkan yang lewat 24 jam, kosong, atau filenya sudah hilang. */
export async function loadSessions(): Promise<RecSession[]> {
  return navigator.locks.request(LOCK, { ifAvailable: true }, (lock) => (lock ? cleanUp(Date.now()) : []));
}

async function cleanUp(now: number): Promise<RecSession[]> {
  const kept: RecSession[] = [];
  for (const session of read()) {
    const expired = session.sharedAt !== undefined && now - session.sharedAt >= EXPIRE_MS;
    const files = session.status === "siap" ? [session.file!] : filesOf(session);
    const exists = (await Promise.all(files.map((name) => readFile(name).then((f) => f.size > 0, () => false)))).some(Boolean);
    if (!expired && exists) kept.push(session);
  }
  write(kept);
  await removeOrphans(new Set(kept.flatMap(filesOf)));
  return kept.sort((a, b) => b.createdAt - a.createdAt);
}
