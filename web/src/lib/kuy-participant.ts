import { formatRupiahPlain } from "./admin-labels";
import { isKuyId, KUY_ID_FORMAT_ERROR, normalizeKuyId } from "./auth";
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

/** Impor Kuyy lama tanpa username: belum dihitung Keuangan sampai username-nya diisi. */
export const needsKuyUsername = (row: RosterRow) => !row.kuyUsername && isKuyImport(row);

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
  if (paidOn && (!isDate(paidOn) || paidOn > today)) return { error: "Tanggal bayar tidak valid (tidak boleh di masa depan)." };
  return { username: username || null, paidOn: paidOn && paidOn !== p.paidOn ? paidOn : null };
}

/** YYYY-MM-DD yang benar-benar ada di kalender (bukan 2026-02-31). */
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

/** Tiket yang dibayar sebelum tanggal ini sudah tercatat di Keuangan lewat penarikan saldo Kuyy. */
const WITHDRAWN_BEFORE = "2026-12-01";

/**
 * Peringatan nominal yang bisa tercatat dobel: dibayar lewat Kuyy sebelum 1 Des 2026 untuk activity sejak
 * tanggal itu. Pemasukan memakai tanggal activity, jadi tetap tercatat (tanggal = YYYY-MM-DD, WIB).
 */
export function doubleIncomeWarning(p: { paidOn: string; amount: number; payment: string; via: string; activityDate: string }): string | null {
  const recorded = p.payment === "paid" && p.via === "kuy" && p.amount > 0 && p.activityDate >= WITHDRAWN_BEFORE;
  if (!recorded || !p.paidOn || p.paidOn >= WITHDRAWN_BEFORE) return null;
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

const nameKeys = (p: ImportPerson) => p.names.map((n) => normName(n ?? null).toLowerCase()).filter(Boolean);

/** Alasan dua peserta mungkin orang yang sama; [] = tidak ada yang sama. */
function sameReasons(a: ImportPerson, b: ImportPerson): string[] {
  const phone = localPhone(a.phone ?? "");
  const email = a.email?.trim().toLowerCase();
  const names = nameKeys(b);
  return [
    a.memberId && a.memberId === b.memberId && "akun sama",
    a.ghostId && a.ghostId === b.ghostId && "tamu yang sama",
    phone && phone === localPhone(b.phone ?? "") && "nomor HP sama",
    email && email === b.email?.trim().toLowerCase() && "email sama",
    nameKeys(a).some((n) => names.includes(n)) && "nama sama",
  ].filter((r): r is string => Boolean(r));
}

const label = (p: ImportPerson) => `${normName(p.names.find(Boolean) ?? "")}${p.regNo ? ` (${p.regNo})` : " (booking tanpa nomor registrasi)"}`;

/**
 * Peringatan per nomor registrasi sebelum impor disimpan (admin tetap boleh lanjut): username Kuyy kosong, dan
 * peserta yang mungkin sudah ada di sesi / kembar di file dengan nomor registrasi lain. Antarbaris satu file
 * hanya nama yang dibandingkan: teman yang dibelikan tiket memang memakai kontak pembelinya.
 */
export function importWarnings(rows: (ImportPerson & { username: string })[], existing: ImportPerson[]): Map<string, string[]> {
  const recorded = new Set(existing.map((p) => p.regNo).filter(Boolean));
  const result = new Map<string, string[]>();
  for (const r of rows) {
    const list: string[] = [];
    if (!r.username.trim()) list.push("Username Kuyy kosong: pembayarannya tidak masuk Keuangan sampai username-nya diisi.");
    // Nomor registrasi yang sudah tercatat = impor ulang orang yang sama, bukan dobel.
    if (!recorded.has(r.regNo)) {
      for (const p of existing) {
        const why = sameReasons(r, p);
        if (why.length) list.push(`Mungkin sudah ada di sesi: ${label(p)}, ${why.join(", ")}.`);
      }
    }
    for (const p of rows) {
      if (p.regNo !== r.regNo && nameKeys(r).some((n) => nameKeys(p).includes(n))) list.push(`Mungkin dobel di file ini: ${label(p)}, nama sama.`);
    }
    if (list.length) result.set(r.regNo, list);
  }
  return result;
}
