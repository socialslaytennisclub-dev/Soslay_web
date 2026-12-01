"use server";

import { revalidatePath } from "next/cache";
import { MAX_REJECTIONS, REJECT_REASONS, trackingUrlError } from "@/lib/checkout";
import { todayWib } from "@/lib/finance/format";
import { wibAt } from "@/lib/format";
import { isManualOrderStatus, MANUAL_ORDER_STATUS, type ManualOrderStatus } from "@/lib/manual-order";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { demoOrders, nextDemoCode } from "@/server/shop/demo-store";
import { getDataset } from "../dataset";
import { demoManualOrders } from "../demo-manual-orders";
import { productChoices } from "../catalog-repo";
import { findMemberByPhone, normalizeIndoPhone, searchMembers, type MemberIdentity } from "../identity";
import { shopFinanceSettings } from "../orders-repo";
import { audit, confirmLinkResult, done, fail, refreshPaths, requireEditor, type ActionResult, type ConfirmLinkResult } from "./common";

/**
 * Proses order Shop (ADM-03): verifikasi bukti transfer, lalu per opsi pengiriman —
 * J&T: input resi → dikirim · Instant: kurir + link lacak → dikirim → diterima ·
 * Pickup: siap diambil → sudah diambil. Batal manual wajib alasan.
 */

export type OrderUpdate =
  | { action: "ship"; courier: string; tracking: string; trackingUrl?: string }
  | { action: "ready_pickup" }
  | { action: "complete" }
  /** Order lama Menunggu bayar (tanpa bukti) → lunas & Perlu dikirim; dana sudah dicek admin. */
  | { action: "mark_paid"; paidOn: string }
  | { action: "cancel"; reason: string };

export type PaymentReview = { approve: true; fundsConfirmed: boolean } | { approve: false; reason: string; message: string };

const refreshOrder = (code: string) => {
  refreshPaths("/admin/orders");
  revalidatePath("/akun/order");
  revalidatePath(`/akun/pesanan/${code}`);
};

export async function reviewPayment(code: string, review: PaymentReview): Promise<ActionResult> {
  if (!review.approve) {
    if (!REJECT_REASONS.includes(review.reason as (typeof REJECT_REASONS)[number])) return fail("Pilih alasan penolakan.");
    if (review.reason === "Lainnya" && !review.message.trim()) return fail("Tulis pesan untuk member.");
  } else if (!review.fundsConfirmed) return fail("Centang dulu: dana sudah masuk di mutasi rekening.");

  // Mode demo: pesanan checkout lokal (memori server dev) bisa diverifikasi tanpa Supabase.
  if (!isSupabaseConfigured) return demoManualOrders().has(code) ? reviewManualDemo(code, review) : reviewDemo(code, review);

  const auth = await requireEditor("orders");
  if ("error" in auth) return fail(auth.error);
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("review_payment_proof", review.approve
    ? { p_code: code, p_approve: true, p_funds_confirmed: true }
    : { p_code: code, p_approve: false, p_reason: review.reason, p_message: review.message });
  if (error) return fail(error.message);
  const r = data as { result: "approved" | "rejected" | "cancelled"; points?: number; count?: number; manual?: boolean };
  const { data: order } = await supabase.from("orders").select("id").eq("code", code).maybeSingle();
  const message =
    r.result === "approved"
      ? `#${code} lunas → Perlu dikirim. Pemasukan tercatat di Keuangan${r.points ? ` · +${r.points} Slay Point` : ""}.`
      : r.result === "cancelled"
        ? `Bukti #${code} ditolak ke-${MAX_REJECTIONS} → pesanan dibatalkan & stok dilepas. Hubungi member via WhatsApp.`
        : r.manual
          ? `Pembayaran order lama #${code} ditolak → Menunggu bayar (tanpa batas waktu). Tandai lunas setelah dana masuk, atau batalkan.`
          : `Bukti #${code} ditolak (ke-${r.count} dari maks ${MAX_REJECTIONS}). Member diminta upload ulang, batas +24 jam.`;
  await audit(auth.userId, review.approve ? `menyetujui pembayaran #${code}` : `menolak bukti #${code}: ${review.reason}`, "order", order?.id as string | undefined);
  refreshOrder(code);
  return done(message);
}

function reviewDemo(code: string, review: PaymentReview): ActionResult {
  const o = demoOrders().get(code);
  if (!o) return fail("Mode demo: sambungkan Supabase untuk menyimpan.");
  const proof = o.proofs.find((p) => p.status === "pending");
  if (!proof || o.status !== "pending") return fail("Tidak ada bukti yang menunggu verifikasi.");
  const now = new Date().toISOString();
  if (review.approve) {
    proof.status = "approved";
    proof.reviewedAt = now;
    Object.assign(o, { payment: "paid", status: "processing", paidAt: now, pointsAwarded: Math.floor(o.subtotal / 10000) });
    refreshOrder(code);
    return done(`#${code} lunas → Perlu dikirim (mode demo).`);
  }
  Object.assign(proof, { status: "rejected", rejectReason: review.reason, rejectMessage: review.message.trim() || null, reviewedAt: now });
  o.rejections += 1;
  const cancelled = o.rejections >= MAX_REJECTIONS;
  if (cancelled) Object.assign(o, { status: "cancelled", payment: "failed", cancelledAt: now, cancelReason: `Bukti transfer ditolak ${MAX_REJECTIONS}×` });
  else o.payDeadline = new Date(Date.now() + 86_400_000).toISOString();
  refreshOrder(code);
  return done(cancelled ? `#${code} dibatalkan (tolak ke-${MAX_REJECTIONS}).` : `Bukti #${code} ditolak (ke-${o.rejections}).`);
}

export async function updateOrder(code: string, update: OrderUpdate): Promise<ActionResult> {
  if (update.action === "cancel" && !update.reason.trim()) return fail("Tulis alasan pembatalan.");
  if (update.action === "mark_paid" && (!/^\d{4}-\d{2}-\d{2}$/.test(update.paidOn) || update.paidOn > todayWib())) return fail("Isi tanggal bayar (tidak boleh di masa depan).");
  const badUrl = update.action === "ship" ? trackingUrlError(update.trackingUrl) : null;
  if (badUrl) return fail(badUrl);
  if (!isSupabaseConfigured && demoOrders().has(code)) return updateDemo(code, update);
  if (!isSupabaseConfigured && demoManualOrders().has(code)) return updateManualDemo(code, update);

  const auth = await requireEditor("orders");
  if ("error" in auth) return fail(auth.error);
  const supabase = await createSupabaseServerClient();

  const { data: order } = await supabase.from("orders").select("id, status, payment_status, shipping_method, channel, placed_at, order_payment_proofs(status)").eq("code", code).maybeSingle();
  if (!order) return fail("Order tidak ditemukan.");
  const now = new Date().toISOString();
  const method = order.shipping_method as string | null;

  let change: Record<string, unknown>;
  let message: string;
  if (update.action === "ship") {
    if (method !== "instant" && !update.tracking.trim()) return fail("Isi nomor resi dulu sebelum menandai dikirim.");
    if (method === "instant" && !update.courier.trim()) return fail("Isi nama kurir (GoSend / GrabExpress).");
    if (order.payment_status !== "paid") return fail("Order belum dibayar.");
    if (!["pending", "processing"].includes(order.status as string)) return fail("Order ini sudah diproses.");
    change = {
      status: "shipped",
      courier: update.courier.trim(),
      tracking_number: update.tracking.trim().toUpperCase() || null,
      tracking_url: update.trackingUrl?.trim() || null,
      shipped_at: now,
    };
    message = `#${code} ditandai dikirim (${update.courier}).`;
  } else if (update.action === "ready_pickup") {
    if (method !== "pickup" || order.status !== "processing") return fail("Hanya pesanan Pickup yang sudah lunas yang bisa ditandai siap diambil.");
    change = { status: "shipped", shipped_at: now };
    message = `#${code} siap diambil di sesi Mabar.`;
  } else if (update.action === "complete") {
    if (order.status !== "shipped") return fail("Hanya order yang sedang dikirim / siap diambil yang bisa diselesaikan.");
    change = { status: "completed", completed_at: now };
    message = method === "pickup" ? `#${code} sudah diambil — selesai.` : `#${code} selesai — diterima customer.`;
  } else if (update.action === "mark_paid") {
    // Hanya order lama (bukan checkout website — yang itu lewat verifikasi bukti transfer).
    if (order.channel !== "manual" || order.status !== "pending" || order.payment_status !== "pending") return fail("Hanya order lama yang menunggu bayar yang bisa ditandai lunas.");
    if (order.order_payment_proofs.some((p) => p.status === "pending")) return fail("Order ini punya bukti transfer yang menunggu verifikasi — setujui dari panel.");
    if (update.paidOn < todayWib(new Date(order.placed_at as string))) return fail("Tanggal bayar tidak boleh sebelum tanggal order.");
    // Tanggal bayar sebenarnya (12.00 WIB, sama dengan Input order lama) — Keuangan & aturan go-live memakai tanggal ini.
    change = { status: "processing", payment_status: "paid", paid_at: wibAt(update.paidOn, "12:00").toISOString() };
    message = `#${code} lunas → Perlu dikirim. Pemasukan mengikuti aturan Keuangan (go-live & otomatis Shop).`;
  } else {
    if (!["pending", "processing"].includes(order.status as string)) return fail("Order yang sudah dikirim / siap diambil tidak bisa dibatalkan.");
    change = { status: "cancelled", cancelled_at: now, cancel_reason: update.reason.trim(), ...(order.payment_status === "pending" ? { payment_status: "failed" } : {}) };
    message = `#${code} dibatalkan, stok dilepas.${order.payment_status === "paid" ? " Proses refund manual & koreksi Keuangan." : ""}`;
  }

  const { error } = await supabase.from("orders").update(change).eq("id", order.id);
  if (error) return fail(`Gagal menyimpan: ${error.message}`);
  const verb = { ship: "menandai dikirim", ready_pickup: "menandai siap diambil", complete: "menyelesaikan", mark_paid: "menandai lunas", cancel: "membatalkan" }[update.action];
  await audit(auth.userId, `${verb} #${code}${update.action === "cancel" ? `: ${update.reason.trim()}` : ""}`, "order", order.id as string);
  refreshOrder(code);
  return done(message);
}

function updateDemo(code: string, update: OrderUpdate): ActionResult {
  const o = demoOrders().get(code)!;
  const now = new Date().toISOString();
  if (update.action === "ship") Object.assign(o, { status: "shipped", courier: update.courier, trackingNumber: update.tracking.trim().toUpperCase() || null, trackingUrl: update.trackingUrl?.trim() || null, shippedAt: now });
  else if (update.action === "ready_pickup") Object.assign(o, { status: "shipped", shippedAt: now });
  else if (update.action === "complete") Object.assign(o, { status: "completed", completedAt: now });
  else if (update.action === "mark_paid") return fail("Pesanan checkout website dibayar lewat verifikasi bukti transfer.");
  else Object.assign(o, { status: "cancelled", payment: o.payment === "paid" ? "paid" : "failed", cancelledAt: now, cancelReason: update.reason.trim() });
  refreshOrder(code);
  return done(`#${code} diperbarui (mode demo).`);
}

// ── Input order lama (pembelian di luar checkout website) ─────────────────────

export type OrderMemberOption = Pick<MemberIdentity, "id" | "fullName" | "memberCode" | "phone">;

/** Saran member untuk "Input order lama" (nama, ID Soslay, Kuy ID, nomor HP). */
export async function searchOrderMembers(query: string): Promise<{ ok: true; members: OrderMemberOption[] } | { ok: false; error: string }> {
  const auth = await requireEditor("orders");
  if ("error" in auth) return { ok: false, error: auth.error };
  const members = await searchMembers(query);
  return { ok: true, members: members.map(({ id, fullName, memberCode, phone }) => ({ id, fullName, memberCode, phone })) };
}

export type ManualOrderInput = {
  memberId?: string;
  name?: string;
  phone?: string;
  /** Tahap awal order — mengikuti tab asal di halaman Orders (bawaan: Selesai & Lunas). */
  status?: ManualOrderStatus;
  /** Status pembayaran yang dimaksud admin — harus cocok dengan tahap (Selesai wajib lunas, Menunggu bayar tidak lunas, …). */
  paymentStatus?: string;
  /** Tanggal (YYYY-MM-DD, WIB): tanggal bayar (order lunas), tanggal transfer (verifikasi) atau tanggal order. */
  paidOn: string;
  paymentMethod: string;
  items: { productName: string; variant: string; quantity: number; unitPrice: number }[];
  shippingFee: number;
  courier: string;
  address: string;
  /** Nomor resi (Dikirim / Selesai, opsional). */
  trackingNumber?: string;
  /** Alasan batal (wajib untuk Dibatalkan). */
  cancelReason?: string;
  /** Nomor tamu milik satu member: id member = tautkan (dikonfirmasi admin), false = tetap tamu. */
  linkMember?: string | false;
};

/** Kombinasi status/pembayaran (juga dicek ulang di RPC). null = valid. */
function manualStatusError(status: ManualOrderStatus, paymentStatus: string | undefined, input: ManualOrderInput, total: number): string | null {
  const rule = MANUAL_ORDER_STATUS[status];
  if (paymentStatus !== undefined && paymentStatus !== rule.payment) {
    return rule.payment === "paid"
      ? "Order Perlu dikirim, Dikirim & Selesai harus sudah lunas."
      : rule.payment === "pending"
        ? "Order Menunggu bayar & Verifikasi belum boleh lunas."
        : "Order Dibatalkan dicatat sebagai belum/gagal bayar.";
  }
  if (status === "cancelled" && !input.cancelReason?.trim()) return "Tulis alasan pembatalan.";
  if (status === "awaiting_verification" && total <= 0) return "Order yang perlu diverifikasi harus punya total lebih dari Rp0.";
  return null;
}

/** Berhasil → `code` order baru (dibuka di panel setelah disimpan). */
export type ManualOrderResult = ActionResult & { code?: string };

/**
 * Catat pembelian merch lama (channel "manual") dengan tahap awal sesuai tab asal: Menunggu bayar, Perlu verifikasi
 * (bukti transfer dicatat admin, disetujui/ditolak dari panel), Perlu dikirim, Dikirim, Selesai (bawaan) atau
 * Dibatalkan. Nomor tamu milik tepat satu member → admin diminta konfirmasi dulu (confirmLink, sama seperti tamu
 * activity / paket trip). Pemasukan Keuangan mengikuti trigger orders_finance: hanya order lunas dengan tanggal bayar
 * ≥ go-live di Pengaturan Keuangan. Stok & Slay Point tidak berubah.
 */
export async function recordManualOrder(input: ManualOrderInput): Promise<ManualOrderResult | ConfirmLinkResult> {
  const status = input.status ?? "completed";
  if (!isManualOrderStatus(status)) return fail("Status order tidak valid.");
  // Tanggal, produk, jumlah, harga & pembeli divalidasi RPC admin_record_manual_order (pesannya sudah jelas);
  // di sini kombinasi status/pembayaran & nomor HP, yang dipakai untuk menautkan ke member.
  const items = input.items.filter((i) => i.productName.trim());
  const shippingFee = Math.max(0, Math.round(input.shippingFee || 0));
  const total = items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0) + shippingFee;
  const statusError = manualStatusError(status, input.paymentStatus, input, total);
  if (statusError) return fail(statusError);
  if (!isSupabaseConfigured) return recordManualDemo({ ...input, items, shippingFee }, status);

  const auth = await requireEditor("orders");
  if ("error" in auth) return fail(auth.error);
  const phone = input.phone?.trim() ? normalizeIndoPhone(input.phone) : null;
  if (input.phone?.trim() && !phone) return fail("Nomor HP tidak valid.");

  let memberId = input.memberId ?? null;
  let linked: string | null = null;
  if (!memberId && phone && input.linkMember !== false) {
    const owner = await findMemberByPhone(phone, { unique: true });
    if (owner && input.linkMember !== owner.id) return confirmLinkResult(owner);
    if (owner) {
      memberId = owner.id;
      linked = owner.fullName;
    }
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_record_manual_order", {
    p: {
      member_id: memberId,
      name: input.name?.trim() ?? "",
      // Format simpan sama dengan profil & peserta: tanpa 0 / 62 di depan.
      phone: phone ?? "",
      status,
      payment_status: MANUAL_ORDER_STATUS[status].payment,
      paid_on: input.paidOn,
      payment_method: input.paymentMethod,
      shipping_fee: shippingFee,
      courier: input.courier,
      address: input.address,
      tracking_number: input.trackingNumber ?? "",
      cancel_reason: input.cancelReason ?? "",
      items: items.map((i) => ({ product_name: i.productName.trim(), variant: i.variant.trim(), quantity: i.quantity, unit_price: i.unitPrice })),
    },
  });
  if (error) return fail(`Gagal menyimpan: ${error.message}`);
  // finance = hasil trigger orders_finance (go-live & otomatis Shop di Pengaturan Keuangan), bukan tebakan di sini.
  const { id, code, finance } = data as { id: string; code: string; finance: boolean };
  await audit(auth.userId, `mencatat order lama #${code} (${MANUAL_ORDER_STATUS[status].label})`, "order", id);
  refreshOrder(code);
  const paid = MANUAL_ORDER_STATUS[status].payment === "paid";
  const financeNote = !paid
    ? "Belum masuk Keuangan (belum lunas)."
    : finance
      ? "Pemasukan tercatat di Keuangan."
      : "Tidak dicatat di Keuangan (tanggal bayar sebelum go-live atau pencatatan otomatis Shop nonaktif).";
  return { ...done(`#${code} tersimpan sebagai order ${MANUAL_ORDER_STATUS[status].label}${linked ? ` · ditautkan ke member ${linked}` : ""}. ${financeNote}`), code };
}

/** Mode demo: order lama disimpan di memori server dev (lihat demo-manual-orders), tanpa Keuangan. */
async function recordManualDemo(input: ManualOrderInput, status: ManualOrderStatus): Promise<ManualOrderResult> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn)) return fail(`Isi ${MANUAL_ORDER_STATUS[status].dateLabel.toLowerCase()}.`);
  if (input.items.length === 0) return fail("Tambahkan minimal satu produk.");
  if (input.items.some((i) => !(i.quantity > 0) || !(i.unitPrice >= 0))) return fail("Lengkapi nama produk, jumlah & harga tiap baris.");
  const d = await getDataset();
  const member = input.memberId ? d.memberById.get(input.memberId) : undefined;
  if (!member && !input.name?.trim()) return fail("Pilih member atau isi nama pembeli.");
  const rule = MANUAL_ORDER_STATUS[status];
  const at = wibAt(input.paidOn, "12:00");
  const subtotal = input.items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
  const code = nextDemoCode();
  const name = input.name?.trim() || member?.fullName || "";
  demoManualOrders().set(code, {
    code,
    memberId: member?.id ?? "",
    buyer: { name, phone: input.phone?.trim() ?? "" },
    items: input.items.map((i) => ({ productSlug: "", name: i.productName.trim(), variant: i.variant.trim(), price: i.unitPrice, quantity: i.quantity })),
    total: subtotal,
    payment: rule.payment,
    status: rule.status,
    placedAt: at,
    // Tanggal di halaman member (Pesanan saya): sama dengan RPC — bayar/kirim/selesai pada tanggal yang diisi admin.
    paidAt: rule.payment === "paid" ? at.toISOString() : undefined,
    shippedAt: status === "shipped" || status === "completed" ? at.toISOString() : undefined,
    completedAt: status === "completed" ? at.toISOString() : undefined,
    detail: {
      paymentMethod: input.paymentMethod || null,
      channel: "manual",
      subtotal,
      shippingFee: input.shippingFee,
      discount: 0,
      grandTotal: subtotal + input.shippingFee,
      address: input.address.trim(),
      courier: input.courier.trim() || null,
      trackingNumber: status === "shipped" || status === "completed" ? input.trackingNumber?.trim().toUpperCase() || null : null,
    },
    proof:
      status === "awaiting_verification"
        ? { amount: subtotal + input.shippingFee, senderBank: input.paymentMethod || "Lainnya", transferDate: input.paidOn, uploadedAt: new Date().toISOString() }
        : null,
  });
  refreshOrder(code);
  return { ...done(`#${code} tersimpan sebagai order ${rule.label} (mode demo).`), code };
}

function reviewManualDemo(code: string, review: PaymentReview): ActionResult {
  const o = demoManualOrders().get(code)!;
  if (!o.proof || o.status !== "pending") return fail("Tidak ada bukti yang menunggu verifikasi.");
  o.proof = null;
  if (review.approve) Object.assign(o, { payment: "paid", status: "processing", paidAt: new Date().toISOString() });
  refreshOrder(code);
  return done(review.approve ? `#${code} lunas → Perlu dikirim (mode demo).` : `Bukti #${code} ditolak → Menunggu bayar (mode demo).`);
}

function updateManualDemo(code: string, update: OrderUpdate): ActionResult {
  const o = demoManualOrders().get(code)!;
  if (update.action === "ship") {
    if (o.payment !== "paid" || !["pending", "processing"].includes(o.status)) return fail("Order belum dibayar / sudah diproses.");
    Object.assign(o, { status: "shipped", shippedAt: new Date().toISOString(), detail: { ...o.detail!, courier: update.courier, trackingNumber: update.tracking.trim().toUpperCase() || null } });
  } else if (update.action === "complete") {
    if (o.status !== "shipped") return fail("Hanya order yang sedang dikirim yang bisa diselesaikan.");
    Object.assign(o, { status: "completed", completedAt: new Date().toISOString() });
  } else if (update.action === "mark_paid") {
    if (o.status !== "pending" || o.payment !== "pending" || o.proof) return fail("Hanya order lama yang menunggu bayar yang bisa ditandai lunas.");
    if (update.paidOn < todayWib(o.placedAt)) return fail("Tanggal bayar tidak boleh sebelum tanggal order.");
    Object.assign(o, { status: "processing", payment: "paid", paidAt: wibAt(update.paidOn, "12:00").toISOString() });
  } else if (update.action === "cancel") {
    if (!["pending", "processing"].includes(o.status)) return fail("Order yang sudah dikirim tidak bisa dibatalkan.");
    Object.assign(o, { status: "cancelled", payment: o.payment === "paid" ? "paid" : "failed", proof: null, cancelledAt: new Date().toISOString(), cancelReason: update.reason.trim() });
  } else return fail("Order lama tidak punya opsi Pickup.");
  refreshOrder(code);
  return done(`#${code} diperbarui (mode demo).`);
}

/** Pilihan produk & aturan Keuangan untuk dialog "Input order lama" — dimuat saat dialog dibuka, bukan tiap buka halaman Orders. */
export async function getManualOrderOptions(): Promise<{ ok: true; products: Awaited<ReturnType<typeof productChoices>>; goLive: string | null; autoShop: boolean } | { ok: false; error: string }> {
  // Hanya baca: mode demo tetap boleh melihat katalog (menyimpan tetap ditolak requireEditor di recordManualOrder).
  if (isSupabaseConfigured) {
    const auth = await requireEditor("orders");
    if ("error" in auth) return { ok: false, error: auth.error };
  }
  const [products, finance] = await Promise.all([productChoices(), shopFinanceSettings()]);
  return { ok: true, products, ...finance };
}
