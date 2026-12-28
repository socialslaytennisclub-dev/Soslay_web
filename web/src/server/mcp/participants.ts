import "server-only";
import { formatRupiahPlain, PAYMENT_CHANNEL_LABEL } from "@/lib/admin-labels";
import { todayWib } from "@/lib/finance/format";
import { doubleIncomeWarning, kuyPaymentPatch } from "@/lib/kuy-participant";
import { participantRemoveLock } from "@/lib/session-lock";
import { normName } from "@/lib/text";
import { changedPhoneError, samePhone } from "@/lib/wa-invite";
import type { SessionDetail, SessionParticipant } from "@/server/admin/types";

/**
 * Bantuan MCP untuk peserta activity: daftar, pemilihan peserta, aturan hapus & ubah pembayaran. Tidak ada
 * jalur simpan sendiri — tool memanggil aksi admin di actions/play.ts (lookupParticipant, addParticipantManual,
 * previewKuyRows / importKuyRows, removeParticipants, updateParticipantPayment).
 */

const SOURCE = { website: "booking website", kuy: "import Kuyy", admin: "tambahan admin", trip: "paket trip" } as const;
const PAYMENT = { pending: "belum bayar", paid: "lunas", failed: "gagal", refunded: "refund" } as const;

/** Aturan hapus yang sama dengan tombol hapus di editor activity (SessionEditor). null = boleh dihapus. */
export function removeLock(s: SessionDetail, p: SessionParticipant): string | null {
  const inMatch = new Set(s.matches.flatMap((m) => [...m.a, ...m.b]));
  return participantRemoveLock({
    trip: p.source === "trip",
    checkedIn: p.checkedIn,
    inMatch: inMatch.has(p.id),
    finished: s.displayStatus === "completed",
    listRow: p.kuyImport || (p.source === "admin" && p.id !== p.memberId),
  });
}

export function participantLine(s: SessionDetail, p: SessionParticipant): string {
  const who = p.memberCode ? `member ${p.memberCode}` : p.memberId ? "member" : `belum daftar (ghost${p.ghostActivities ? `, ${p.ghostActivities} aktivitas` : ""})`;
  const lock = removeLock(s, p);
  return [
    `- ${p.name} · ${who}`,
    `  id: ${p.id}${p.regNo ? ` · no. registrasi ${p.regNo}` : ""} · ${SOURCE[p.source]} · ${p.status === "waitlisted" ? "waitlist" : "terdaftar"} · ${PAYMENT[p.payment]}${p.editablePayment ? ` ${formatRupiahPlain(p.editablePayment.amount)} via ${PAYMENT_CHANNEL_LABEL[p.editablePayment.via]}` : ""}${p.checkedIn ? " · sudah check-in" : ""}${p.guests ? ` · +${p.guests} tamu` : ""}`,
    `  Pembayaran: ${paymentLock(p) ?? `bisa diubah (update_participant_payment)${p.needsKuyUsername ? ", wajib isi kuy_username: username Kuyy-nya kosong, belum masuk Keuangan" : ""}`}${p.paidOn ? ` · dibayar ${p.paidOn}` : ""}`,
    `  ${lock ? `Tidak bisa dihapus: ${lock}` : "Bisa dihapus"}`,
  ].join("\n");
}

/**
 * Pembayaran yang bisa diubah sama dengan menu ⋮ → Ubah pembayaran di admin: hanya peserta file Kuyy &
 * tambahan admin (editablePayment). null = boleh diubah, selain itu alasannya.
 */
export function paymentLock(p: SessionParticipant): string | null {
  if (p.editablePayment) return null;
  if (p.source === "trip") return "tidak bisa diubah di sini — pembeli paket trip, pembayarannya diatur di Peserta & pembayaran trip.";
  return "tidak bisa diubah di sini — booking website, pembayarannya lewat kartu Pembayaran booking website (bukti transfer) di admin.";
}

export type PaymentPatch = { amount?: number; payment?: "paid" | "pending"; via?: "kuy" | "manual"; name?: string; phone?: string; kuy_username?: string; paid_on?: string };
export type PaymentInput = { amount: number; payment: "paid" | "pending"; via: "kuy" | "manual"; name?: string; phone?: string; kuyUsername?: string; paidOn?: string };

/**
 * Isian drawer "Ubah pembayaran" (ParticipantPayment.tsx) untuk peserta ini + field yang dikirim, beserta
 * baris "lama → baru". Tamu (belum member) → nama & nomor HP ikut dikirim seperti di drawer.
 */
export function paymentChange(s: SessionDetail, p: SessionParticipant, patch: PaymentPatch): { input: PaymentInput; changes: string[]; warning: string | null } | { error: string } {
  const current = p.editablePayment!;
  const guest = !p.memberId;
  if (!guest && (patch.name !== undefined || patch.phone !== undefined)) return { error: `${p.name} member Slay Club — nama & nomor HP-nya mengikuti profil member, tidak diubah di sini.` };
  // Status gagal / refund tidak bisa disimpan lewat drawer (hanya lunas / belum bayar) — jangan diam-diam jadi
  // lunas saat yang diubah hanya nominal / via: admin harus memilih statusnya sendiri.
  if ((p.payment === "failed" || p.payment === "refunded") && !patch.payment) {
    return { error: `Status bayar ${p.name} saat ini ${PAYMENT[p.payment]} — sebutkan status barunya (payment: paid = lunas, pending = belum bayar); kalau tidak, statusnya akan berubah jadi lunas.` };
  }
  const kuy = kuyPaymentPatch(p, { kuyUsername: patch.kuy_username, paidOn: patch.paid_on }, todayWib());
  if ("error" in kuy) return kuy;
  const before = { amount: current.amount, payment: p.payment, via: current.via };
  const input: PaymentInput = {
    amount: patch.amount ?? before.amount,
    payment: patch.payment ?? (before.payment === "pending" ? "pending" : "paid"),
    via: patch.via ?? before.via,
    ...(guest ? { name: patch.name ?? p.name, phone: patch.phone ?? p.phone } : {}),
    ...(kuy.username ? { kuyUsername: kuy.username } : {}),
    ...(kuy.paidOn ? { paidOn: kuy.paidOn } : {}),
  };
  if (guest) {
    if (!input.name!.trim()) return { error: "Isi nama peserta." };
    const phoneError = changedPhoneError(input.phone!, p.phone);
    if (phoneError) return { error: phoneError };
  }
  const label = PAYMENT;
  const changes = [
    kuy.username && `- Username Kuyy: (kosong) → ${kuy.username} (mulai dihitung Keuangan)`,
    input.amount !== before.amount && `- Nominal: ${formatRupiahPlain(before.amount)} → ${formatRupiahPlain(input.amount)}`,
    input.payment !== before.payment && `- Status bayar: ${label[before.payment]} → ${label[input.payment]}`,
    input.via !== before.via && `- Via: ${PAYMENT_CHANNEL_LABEL[before.via]} → ${PAYMENT_CHANNEL_LABEL[input.via]}`,
    kuy.paidOn && `- Tanggal bayar: ${p.paidOn || "(kosong)"} → ${kuy.paidOn} (catatan, Keuangan memakai tanggal activity)`,
    // Pembanding nama sama dengan server (normName): beda spasi bukan perubahan.
    guest && normName(input.name!) !== normName(p.name) && `- Nama: "${p.name}" → "${normName(input.name!)}"`,
    guest && !samePhone(input.phone, p.phone) && `- Nomor HP: ${p.phone || "(kosong)"} → ${input.phone}`,
  ].filter((l): l is string => Boolean(l));
  const warning = kuy.username || kuy.paidOn ? doubleIncomeWarning({ ...input, paidOn: kuy.paidOn ?? p.paidOn, activityDate: todayWib(new Date(s.startsAt)) }) : null;
  return { input, changes, warning };
}

/**
 * Peserta yang dimaksud: id peserta (dari list_participants), ID Soslay, atau nama persis (tanpa beda
 * huruf besar/kecil). Nama yang dipakai lebih dari satu peserta ditolak — minta id-nya.
 */
export function pickParticipants(s: SessionDetail, refs: string[]): { picked: SessionParticipant[] } | { error: string } {
  const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");
  const code = (v: string) => v.replace(/[\s-]/g, "").toLowerCase();
  const picked: SessionParticipant[] = [];
  for (const ref of refs) {
    const r = ref.trim();
    const byId = s.participants.filter((p) => p.id === r);
    const byCode = byId.length ? [] : s.participants.filter((p) => p.memberCode && code(p.memberCode) === code(r));
    const byName = byId.length || byCode.length ? [] : s.participants.filter((p) => norm(p.name) === norm(r));
    const hits = byId.length ? byId : byCode.length ? byCode : byName;
    if (!hits.length) return { error: `Peserta "${r}" tidak ada di activity ini — lihat list_participants.` };
    if (hits.length > 1) return { error: `Ada ${hits.length} peserta bernama "${r}" — pakai id-nya dari list_participants.` };
    if (!picked.includes(hits[0])) picked.push(hits[0]);
  }
  return { picked };
}
