import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { DataMember } from "./dataset";

/**
 * Pembayaran booking activity di website (toggle "Booking via Kuyy" mati) untuk kartu admin
 * "Pembayaran booking website": status transfer per member + bukti yang menunggu verifikasi.
 */
export type WebPaymentStage = "awaiting_payment" | "awaiting_verification" | "reupload" | "paid";

export type WebPaymentProof = {
  id: string;
  fileName: string;
  mime: string;
  senderName: string;
  senderBank: string;
  amount: number;
  transferDate: string;
  note: string | null;
  uploadedAt: string;
};

export type WebPaymentRow = {
  bookingId: string;
  memberName: string;
  memberCode: string;
  total: number;
  uniqueCode: number;
  payDeadline: string | null;
  rejections: number;
  createdAt: string;
  stage: WebPaymentStage;
  /** Bukti yang menunggu verifikasi (stage awaiting_verification). */
  proof: WebPaymentProof | null;
};

type Row = {
  id: string;
  member_id: string;
  payment_status: string;
  amount: number;
  unique_code: number;
  pay_deadline: string | null;
  proof_rejections: number;
  created_at: string;
  booking_payment_proofs: { id: string; status: string; file_name: string; mime: string; sender_name: string; sender_bank: string; amount: number; transfer_date: string; note: string | null; uploaded_at: string }[];
};

export async function loadWebPayments(sessionId: string, members: Map<string, DataMember>): Promise<WebPaymentRow[]> {
  const supabase = await createSupabaseServerClient();
  await supabase.rpc("expire_web_bookings");
  const { data } = await supabase
    .from("bookings")
    .select(
      "id, member_id, payment_status, amount, unique_code, pay_deadline, proof_rejections, created_at, booking_payment_proofs(id, status, file_name, mime, sender_name, sender_bank, amount, transfer_date, note, uploaded_at)",
    )
    .eq("session_id", sessionId)
    .eq("source", "website")
    // Hanya alur bayar transfer website (kode unik / batas bayar) — bukan booking lama berkolom default.
    .or("pay_deadline.not.is.null,unique_code.gt.0")
    .neq("status", "cancelled")
    .order("created_at")
    .returns<Row[]>();
  return (data ?? []).map((b) => {
    const pending = b.booking_payment_proofs.find((p) => p.status === "pending");
    const stage: WebPaymentStage =
      b.payment_status === "paid" ? "paid" : pending ? "awaiting_verification" : b.booking_payment_proofs.some((p) => p.status === "rejected") ? "reupload" : "awaiting_payment";
    const m = members.get(b.member_id);
    return {
      bookingId: b.id,
      memberName: m?.fullName ?? "Member",
      memberCode: m?.memberCode ?? "",
      total: b.amount,
      uniqueCode: b.unique_code,
      payDeadline: b.pay_deadline,
      rejections: b.proof_rejections,
      createdAt: b.created_at,
      stage,
      proof: pending
        ? {
            id: pending.id,
            fileName: pending.file_name,
            mime: pending.mime,
            senderName: pending.sender_name,
            senderBank: pending.sender_bank,
            amount: pending.amount,
            transferDate: pending.transfer_date,
            note: pending.note,
            uploadedAt: pending.uploaded_at,
          }
        : null,
    };
  });
}
