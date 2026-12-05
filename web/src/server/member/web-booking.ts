import "server-only";
import { cache } from "react";
import { activityTypeLabel, isActivityType, sessions as contentSessions } from "@/content/activity";
import { shiftDemoDates } from "@/lib/demo-dates";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { PROOF_COLUMNS, toProof, type ProofRow } from "@/server/shop/orders";
import type { ProofView } from "@/server/shop/types";
import { getMemberSession } from "./user";

/**
 * Booking activity langsung di website (toggle admin "Booking via Kuyy" mati) — halaman bayar member
 * /akun/aktivitas/<slug>/bayar. Status turunan, sama dengan pesanan Shop:
 *   awaiting_payment = menunggu transfer · awaiting_verification = ada bukti 'pending'
 *   reupload = bukti terakhir ditolak · paid = lunas · cancelled = batal (lewat batas / tolak ke-3 / dibatalkan)
 */
export type WebBookingStage = "awaiting_payment" | "awaiting_verification" | "reupload" | "paid" | "cancelled";

export type MyWebBooking = {
  bookingId: string;
  slug: string;
  title: string;
  typeLabel: string;
  startsAt: string;
  endsAt: string;
  venueName: string;
  price: number;
  uniqueCode: number;
  /** Total transfer = harga + kode unik. */
  total: number;
  stage: WebBookingStage;
  payDeadline: string | null;
  rejections: number;
  createdAt: string;
  proofs: ProofView[];
};

type Row = {
  id: string;
  status: string;
  payment_status: string;
  source: string;
  amount: number;
  unique_code: number;
  pay_deadline: string | null;
  proof_rejections: number;
  created_at: string;
  sessions: { slug: string; title: string; type_slug: string; starts_at: string; ends_at: string; price: number; venues: { name: string } | null } | null;
  booking_payment_proofs: ProofRow[];
};

export function webBookingStage(b: { status: string; payment_status: string }, proofs: ProofView[]): WebBookingStage {
  if (b.status === "cancelled") return "cancelled";
  if (b.payment_status === "paid") return "paid";
  if (proofs.some((p) => p.status === "pending")) return "awaiting_verification";
  if (proofs.some((p) => p.status === "rejected")) return "reupload";
  return "awaiting_payment";
}

/** Mode demo: booking contoh menunggu transfer (untuk melihat tampilan halaman bayar). */
function demoBooking(slug: string): MyWebBooking | null {
  const s = shiftDemoDates(contentSessions).find((x) => x.slug === slug);
  if (!s) return null;
  const startsAt = new Date(`${s.date}T${s.start}:00+07:00`).toISOString();
  const price = s.price ?? 150_000;
  return {
    bookingId: "demo-booking",
    slug,
    title: s.title,
    typeLabel: activityTypeLabel(s.type),
    startsAt,
    endsAt: new Date(`${s.date}T${s.end}:00+07:00`).toISOString(),
    venueName: s.venue.name,
    price,
    uniqueCode: 123,
    total: price + 123,
    stage: "awaiting_payment",
    payDeadline: new Date(Math.min(Date.now() + 24 * 3600_000, new Date(startsAt).getTime())).toISOString(),
    rejections: 0,
    createdAt: new Date().toISOString(),
    proofs: [],
  };
}

/** Booking web milik member yang login untuk activity ini (termasuk yang batal); null = tidak ada. */
export const getMyWebBooking = cache(async (slug: string): Promise<MyWebBooking | null> => {
  if (!isSupabaseConfigured) return demoBooking(slug);
  const { supabase, user } = await getMemberSession();
  if (!user) return null;
  // Booking lewat batas bayar tanpa bukti → batal dulu, supaya halaman menampilkan status terbaru.
  await supabase.rpc("expire_web_bookings");
  const { data } = await supabase
    .from("bookings")
    .select(
      `id, status, payment_status, source, amount, unique_code, pay_deadline, proof_rejections, created_at,
       sessions!inner(slug, title, type_slug, starts_at, ends_at, price, venues(name)), booking_payment_proofs(${PROOF_COLUMNS})`,
    )
    .eq("member_id", user.id)
    .eq("source", "website")
    .eq("sessions.slug", slug)
    .maybeSingle<Row>();
  if (!data?.sessions) return null;
  const s = data.sessions;
  const proofs = [...(data.booking_payment_proofs ?? [])].sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at)).map(toProof);
  return {
    bookingId: data.id,
    slug: s.slug,
    title: s.title,
    typeLabel: isActivityType(s.type_slug) ? activityTypeLabel(s.type_slug) : "Activity",
    startsAt: s.starts_at,
    endsAt: s.ends_at,
    venueName: s.venues?.name ?? "—",
    price: data.amount - data.unique_code,
    uniqueCode: data.unique_code,
    total: data.amount,
    stage: webBookingStage(data, proofs),
    payDeadline: data.pay_deadline,
    rejections: data.proof_rejections,
    createdAt: data.created_at,
    proofs,
  };
});

/** Status booking member untuk tombol Join di halaman publik: null = belum booking / tidak login. */
export async function myBookingState(slug: string): Promise<{ loggedIn: boolean; booking: { stage: WebBookingStage; viaWeb: boolean } | null }> {
  if (!isSupabaseConfigured) return { loggedIn: false, booking: null };
  const { supabase, user } = await getMemberSession();
  if (!user) return { loggedIn: false, booking: null };
  const { data } = await supabase
    .from("bookings")
    .select("status, payment_status, source, pay_deadline, unique_code, sessions!inner(slug), booking_payment_proofs(status)")
    .eq("member_id", user.id)
    .eq("sessions.slug", slug)
    .neq("status", "cancelled")
    .maybeSingle<{ status: string; payment_status: string; source: string; pay_deadline: string | null; unique_code: number; booking_payment_proofs: { status: ProofView["status"] }[] }>();
  if (!data) return { loggedIn: true, booking: null };
  const proofs = (data.booking_payment_proofs ?? []).map((p) => ({ status: p.status }) as ProofView);
  // Booking web lewat batas bayar tanpa bukti menunggu → batalkan (aturan expire_web_bookings), tombol kembali
  // "Join". RPC tulis ini hanya dipanggil bila memang ada yang kedaluwarsa, bukan di setiap tampilan halaman.
  const expired =
    data.source === "website" && data.status === "registered" && data.payment_status === "pending" &&
    data.pay_deadline !== null && new Date(data.pay_deadline).getTime() < Date.now() && !proofs.some((p) => p.status === "pending");
  if (expired) {
    await supabase.rpc("expire_web_bookings");
    return { loggedIn: true, booking: null };
  }
  const viaWeb = data.source === "website" && (data.pay_deadline !== null || data.unique_code > 0);
  return { loggedIn: true, booking: { stage: webBookingStage(data, proofs), viaWeb } };
}
