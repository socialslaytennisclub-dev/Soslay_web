import { formatRupiahPlain } from "./admin-labels";
import { isKuyId, isValidIsoDate, KUY_ID_FORMAT_ERROR, normalizeKuyId } from "./auth";
import { normName } from "./text";
import { localPhone } from "./wa-invite";

/**
 * Aturan peserta impor Kuyy yang dipakai bersama admin, server & MCP: mana yang termasuk impor Kuyy, dan
 * peringatan sebelum impor disimpan.
 */

type RosterRow = {
  source: string;
  kuyUsername: string | null;
  regNo: string | null;
  /** Asal booking member ini di activity yang sama; null = tamu / belum punya booking. */
  bookingSource: string | null;
};

/**
 * Baris dari file Kuyy, termasuk impor lama yang username Kuyy-nya kosong. Salinan booking di daftar peserta
 * ("B-…"; dulu "B1", "B2" dengan source bawaan "kuy") bukan impor Kuyy: bayarnya lewat booking itu.
 */
export function isKuyImport({ source, kuyUsername, regNo, bookingSource }: RosterRow): boolean {
  if (source !== "kuy") return false;
  if (kuyUsername) return true;
  const copied = /^B-/.test(regNo ?? "") || (/^B\d+$/.test(regNo ?? "") && (bookingSource ?? "kuy") !== "kuy");
  return !copied;
}

/**
 * Username Kuyy & tanggal bayar yang disimpan bersama pembayaran impor Kuyy; null = tidak diubah. Username
 * wajib untuk impor lama yang masih kosong, dan tidak bisa diganti sesudahnya.
 */
export function kuyPaymentPatch(
  p: { kuyImport: boolean; needsKuyUsername: boolean; paidOn: string },
  input: { kuyUsername?: string; paidOn?: string },
  today: string,
): { username: string | null; paidOn: string | null } | { error: string } {
  const username = normalizeKuyId(input.kuyUsername ?? "");
  const paidOn = input.paidOn?.trim() ?? "";
  if (p.needsKuyUsername && !username) return { error: "Isi username Kuyy peserta ini dulu, supaya pembayarannya terbaca sebagai impor Kuyy." };
  if (!p.needsKuyUsername && username) return { error: "Username Kuyy hanya diisi untuk peserta impor Kuyy yang username-nya masih kosong." };
  if (username && !isKuyId(username)) return { error: KUY_ID_FORMAT_ERROR };
  if (paidOn && !p.kuyImport) return { error: "Tanggal bayar hanya untuk peserta impor Kuyy." };
  if (paidOn && (!isValidIsoDate(paidOn) || paidOn > today)) return { error: "Tanggal bayar tidak valid (tidak boleh di masa depan)." };
  return { username: username || null, paidOn: paidOn && paidOn !== p.paidOn ? paidOn : null };
}

/**
 * Penarikan Kuyy sejak tanggal ini selalu dicatat sebagai transfer penuh (keputusan admin, 16 Des 2026). Tiket
 * yang dibayar sebelumnya sudah tercatat sebagai pemasukan lewat penarikan.
 */
export const KUYY_FULL_TRANSFER_FROM = "2026-12-01";

/**
 * Peringatan nominal yang bisa tercatat dobel: dibayar lewat Kuyy sebelum 1 Des 2026 untuk activity sejak
 * tanggal itu. Pemasukan memakai tanggal activity, jadi tetap tercatat (tanggal = YYYY-MM-DD, WIB).
 */
export function doubleIncomeWarning(p: { paidOn: string; amount: number; payment: string; via: string; activityDate: string }): string | null {
  const recorded = p.payment === "paid" && p.via === "kuy" && p.amount > 0 && p.activityDate >= KUYY_FULL_TRANSFER_FROM;
  if (!recorded || !p.paidOn || p.paidOn >= KUYY_FULL_TRANSFER_FROM) return null;
  return "Dibayar sebelum 1 Des 2026: pemasukannya tetap tercatat dan bisa dobel dengan penarikan Kuyy. Cek dulu di Keuangan.";
}

/** Isi konfirmasi hapus untuk peserta yang pemasukannya sudah tercatat (admin & MCP). */
export const incomeCorrectionNote = (name: string, amount: number) =>
  `Pemasukan ${name} sebesar ${formatRupiahPlain(amount)} sudah tercatat di Keuangan. Kalau dihapus, akan muncul koreksi minus ${formatRupiahPlain(amount)}.`;

/** Peserta yang dibandingkan saat impor (sudah di sesi, atau baris file). */
export type ImportPerson = {
  regNo: string;
  names: (string | null | undefined)[];
  memberId?: string | null;
  ghostId?: string | null;
  phone?: string | null;
  email?: string | null;
};

/** Pembanding yang sudah dirapikan sekali per orang (file bisa ratusan baris). */
const keysOf = (p: ImportPerson) => ({
  person: p,
  names: p.names.map((n) => normName(n ?? null).toLowerCase()).filter(Boolean),
  phone: localPhone(p.phone ?? ""),
  email: p.email?.trim().toLowerCase(),
});
type Keys = ReturnType<typeof keysOf>;

const sameName = (a: Keys, b: Keys) => a.names.some((n) => b.names.includes(n));

/** Alasan dua peserta mungkin orang yang sama; [] = tidak ada yang sama. */
function sameReasons(a: Keys, b: Keys): string[] {
  return [
    a.person.memberId && a.person.memberId === b.person.memberId && "akun sama",
    a.person.ghostId && a.person.ghostId === b.person.ghostId && "tamu yang sama",
    a.phone && a.phone === b.phone && "nomor HP sama",
    a.email && a.email === b.email && "email sama",
    sameName(a, b) && "nama sama",
  ].filter((r): r is string => Boolean(r));
}

const label = ({ person: p }: Keys) => `${normName(p.names.find(Boolean) ?? "")}${p.regNo ? ` (${p.regNo})` : " (booking tanpa nomor registrasi)"}`;

/**
 * Peringatan per nomor registrasi sebelum impor disimpan (admin tetap boleh lanjut): username Kuyy kosong, dan
 * peserta yang mungkin sudah ada di sesi / kembar di file dengan nomor registrasi lain. Antarbaris satu file
 * hanya nama yang dibandingkan: teman yang dibelikan tiket memang memakai kontak pembelinya.
 */
export function importWarnings(rows: (ImportPerson & { username: string })[], existing: ImportPerson[]): Map<string, string[]> {
  const recorded = new Set(existing.map((p) => p.regNo).filter(Boolean));
  const inSession = existing.map(keysOf);
  const inFile = rows.map((r) => ({ ...keysOf(r), regNo: r.regNo, username: r.username.trim() }));
  const result = new Map<string, string[]>();
  for (const r of inFile) {
    const list: string[] = [];
    if (!r.username) list.push("Username Kuyy kosong: pembayarannya tidak masuk Keuangan sampai username-nya diisi.");
    // Nomor registrasi yang sudah tercatat = impor ulang orang yang sama, bukan dobel.
    if (!recorded.has(r.regNo)) {
      for (const p of inSession) {
        const why = sameReasons(r, p);
        if (why.length) list.push(`Mungkin sudah ada di sesi: ${label(p)}, ${why.join(", ")}.`);
      }
    }
    for (const p of inFile) {
      if (p.regNo !== r.regNo && sameName(r, p)) list.push(`Mungkin dobel di file ini: ${label(p)}, nama sama.`);
    }
    if (list.length) result.set(r.regNo, list);
  }
  return result;
}
