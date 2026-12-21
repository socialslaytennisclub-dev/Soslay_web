import { formatAngka, formatSigned } from "./format";
import type {
  BonusKey,
  BookingStatus,
  MemberStatus,
  OrderStatus,
  PaymentStatus,
  PointsReason,
  RedemptionStatus,
  RewardCategory,
  SessionDisplayStatus,
  Tier,
} from "@/server/admin/types";

/** Label tampilan admin (Bahasa Indonesia) untuk nilai enum database. */

export const TIER_LABEL: Record<Tier, string> = { basic: "Basic", silver: "Silver", gold: "Gold", platinum: "Platinum" };

/** Asal peserta sesi (kolom "Via"). */
export const PARTICIPANT_SOURCE_LABEL: Record<"website" | "kuy" | "admin" | "trip", string> = { website: "Website", kuy: "Kuy", admin: "Admin", trip: "Paket trip" };
/** Jalur bayar peserta impor Kuyy: lewat Kuyy atau langsung (transfer, mis. BCA). */
export const PAYMENT_CHANNEL_LABEL: Record<"kuy" | "manual", string> = { kuy: "Kuy", manual: "Manual" };

export { LEVEL_LABEL } from "./levels";

export const MEMBER_STATUS_LABEL: Record<MemberStatus, string> = { active: "Aktif", inactive: "Tidak aktif", suspended: "Ditangguhkan" };

export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  registered: "Terdaftar",
  waitlisted: "Waitlist",
  cancelled: "Batal",
  attended: "Hadir",
  no_show: "No-show",
};

/** Jenis pengeluaran member (Total spent & Member spent terbanyak). */
export const SPEND_KIND_LABEL = { activity: "Activity", trip: "Trip", shop: "Shop" } as const;
export const PAYMENT_LABEL: Record<PaymentStatus, string> = { pending: "Menunggu", paid: "Lunas", failed: "Gagal", refunded: "Refund" };

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  pending: "Belum",
  processing: "Perlu dikirim",
  shipped: "Dikirim",
  completed: "Selesai",
  cancelled: "Dibatalkan",
};

const rupiah = new Intl.NumberFormat("id-ID");

/** 48600000 → "Rp48,6 jt" · 1200000 → "Rp1,2 jt" · 220000 → "Rp220.000". */
export function formatRupiahShort(value: number): string {
  if (value >= 1_000_000) {
    return `Rp${(value / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} jt`;
  }
  return `Rp${rupiah.format(value)}`;
}

export function formatRupiahPlain(value: number): string {
  return `Rp${rupiah.format(value)}`;
}

const shortDate = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" });

/** ISO → "27 Sep". */
export function formatShortDate(iso: string | null): string {
  return iso ? shortDate.format(new Date(iso)).replace(".", "") : "—";
}

// ── Slay Point & Reward ─────────────────────────────────────────────────────
export const REWARD_CATEGORY_LABEL: Record<RewardCategory, string> = { merch: "Merch", product: "Produk", session: "Sesi", voucher: "Voucher", experience: "Pengalaman" };

/** Reward fisik → dikirim (J&T / Instant, ongkir ditransfer member) atau diambil di activity; selain itu → kode voucher. */
export const isPhysicalReward = (c: RewardCategory) => c === "merch" || c === "product";

export const REDEMPTION_STATUS_LABEL: Record<RedemptionStatus, string> = { pending: "Menunggu", approved: "Disetujui", fulfilled: "Selesai", rejected: "Ditolak" };

export const POINTS_REASON_LABEL: Record<PointsReason, string> = { attendance: "Kehadiran", purchase: "Belanja", bonus: "Bonus", redeem: "Penukaran", adjustment: "Manual" };

export const BONUS_LABEL: Record<BonusKey, { label: string; hint: string }> = {
  signup: { label: "Member baru", hint: "Langsung setelah akun dibuat" },
  review: { label: "Review sesi", hint: "Review pertama member untuk sebuah sesi (sekali per sesi)" },
  birthday: { label: "Ulang tahun", hint: "Dikirim jam 08.00 di hari ulang tahun" },
  referral: { label: "Ajak teman", hint: "Untuk kamu & teman, setelah teman hadir 1×" },
  testimonial: { label: "Testimoni disetujui", hint: "Teks atau video yang tampil di homepage" },
  streak: { label: "Streak 4 minggu", hint: "Hadir 4 minggu berturut-turut" },
};

/** "1.250 pts" / "−300 pts"; `signed` menambah "+" untuk angka positif. */
export const formatPoints = (n: number, signed = false) => `${signed || n < 0 ? formatSigned(n) : formatAngka(n)} pts`;

/** Status tampilan sesi di daftar Activities. */
export const SESSION_STATUS_LABEL: Record<SessionDisplayStatus, string> = {
  almost_full: "Hampir penuh",
  published: "Published",
  full: "Penuh",
  draft: "Draft",
  scheduled: "Terjadwal",
  completed: "Selesai",
  cancelled: "Dibatalkan",
};

/**
 * Log aktivitas: aksi lama tersimpan sebagai kode ("venue.photo_upload") → label biasa. Aksi baru sudah
 * ditulis sebagai kalimat; kode lain yang belum dikenal dibuat terbaca ("foo.bar_baz" → "foo bar baz"; kalimat biasa tidak diubah).
 */
const AUDIT_ACTION_LABEL: Record<string, string> = {
  "venue.photo_upload": "mengupload foto venue",
  "reward.photo_upload": "mengupload foto reward",
  "session.cover_upload": "mengupload foto cover sesi",
};

export const auditActionLabel = (action: string) =>
  AUDIT_ACTION_LABEL[action] ?? (/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/i.test(action) ? action.replace(/[._-]/g, " ") : action);
