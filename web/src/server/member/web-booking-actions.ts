"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { sessionPagePath } from "@/content/activity";
import { PROOF_MAX_BYTES, PROOF_TYPES } from "@/lib/checkout";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { PROOF_BUCKET } from "@/server/shop/orders";
import { removePrivateFile, uploadPrivateFile } from "@/server/storage";
import { getMemberSession } from "./user";

/** Aksi member untuk booking activity langsung di website: Join & kirim bukti transfer. */

type Result = { ok: true } | { ok: false; error: string };

const DEMO_ERROR = "Mode demo: sambungkan Supabase untuk booking.";

function refresh(slug: string) {
  revalidatePath(sessionPagePath(slug));
  revalidatePath(`/akun/aktivitas/${slug}`, "layout");
  revalidatePath("/akun/aktivitas");
  // Sisa slot di website (Upcoming Activities di detail venue).
  revalidatePath("/venue/[slug]", "page");
}

/**
 * "Join" di halaman activity: wajib login (belum login → Masuk, lalu kembali ke halaman activity),
 * 1 member 1 slot. Berhasil → halaman bayar (atau detail sesi bila activity gratis).
 */
export async function joinSession(slug: string): Promise<Result> {
  if (!isSupabaseConfigured) return { ok: false, error: DEMO_ERROR };
  const { supabase, user } = await getMemberSession();
  if (!user) redirect(`/masuk?next=${encodeURIComponent(sessionPagePath(slug))}`);
  const { data: listed } = await supabase.from("sessions").select("id").eq("slug", slug).maybeSingle();
  // Visibilitas "Link" tidak terbaca lewat RLS → dicari lewat fungsi publik per slug.
  const session = listed ?? ((await supabase.rpc("public_link_session", { p_slug: slug })).data as { id: string } | null);
  if (!session) return { ok: false, error: "Activity tidak ditemukan." };
  const { error } = await supabase.rpc("book_session_web", { p_session: session.id });
  if (error) return { ok: false, error: error.message };
  refresh(slug);
  const { data: booking } = await supabase.from("bookings").select("payment_status").eq("session_id", session.id).eq("member_id", user.id).maybeSingle();
  redirect(booking?.payment_status === "paid" ? `/akun/aktivitas/${slug}` : `/akun/aktivitas/${slug}/bayar`);
}

/** Bukti transfer booking: file (JPG/PNG/PDF ≤ 5 MB) + nama pengirim, bank, jumlah, tanggal, catatan. */
export async function submitBookingProof(slug: string, bookingId: string, form: FormData): Promise<Result> {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Pilih file bukti transfer dulu." };
  if (!PROOF_TYPES[file.type]) return { ok: false, error: "Format harus JPG, PNG, atau PDF." };
  if (file.size > PROOF_MAX_BYTES) return { ok: false, error: "Ukuran file maksimal 5 MB." };
  const fields = {
    sender_name: String(form.get("senderName") ?? "").trim(),
    sender_bank: String(form.get("senderBank") ?? "").trim(),
    amount: Number(String(form.get("amount") ?? "").replace(/\D/g, "")),
    transfer_date: String(form.get("transferDate") ?? ""),
    note: String(form.get("note") ?? "").trim(),
  };
  if (!fields.sender_name || !fields.sender_bank || !fields.amount || !/^\d{4}-\d{2}-\d{2}$/.test(fields.transfer_date)) {
    return { ok: false, error: "Lengkapi nama pengirim, bank, jumlah & tanggal transfer." };
  }
  if (!isSupabaseConfigured) return { ok: false, error: "Mode demo: sambungkan Supabase untuk upload bukti." };

  const { supabase, user } = await getMemberSession();
  if (!user) return { ok: false, error: "Sesi kamu berakhir — masuk lagi untuk upload bukti." };
  // Booking milik sendiri (RLS) sebelum menyimpan file.
  const { data: own } = await supabase.from("bookings").select("id").eq("id", bookingId).eq("member_id", user.id).maybeSingle();
  if (!own) return { ok: false, error: "Booking tidak ditemukan." };
  const upload = await uploadPrivateFile({ bucket: PROOF_BUCKET, file, folder: user.id, maxBytes: PROOF_MAX_BYTES, types: PROOF_TYPES });
  if (!upload.ok) return { ok: false, error: upload.error };
  const { error } = await supabase.rpc("submit_booking_proof", {
    p_booking: bookingId,
    p_proof: { ...fields, path: upload.path, name: file.name, mime: file.type, size: file.size },
  });
  if (error) {
    await removePrivateFile(PROOF_BUCKET, upload.path);
    return { ok: false, error: error.message };
  }
  refresh(slug);
  return { ok: true };
}
