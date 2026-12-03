"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { audit, refreshRoster, requireEditor, type ActionResult } from "./common";

/** Admin: setujui / tolak bukti transfer booking activity di website (RPC review_booking_proof). */
export async function reviewBookingProof(
  sessionId: string,
  proofId: string,
  decision: { approve: true } | { approve: false; reason: string; message: string },
): Promise<ActionResult> {
  const auth = await requireEditor("activities");
  if ("error" in auth) return { ok: false, error: auth.error };
  if (!decision.approve && decision.reason === "Lainnya" && !decision.message.trim()) return { ok: false, error: "Tulis pesan untuk member." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("review_booking_proof", {
    p_proof: proofId,
    p_approve: decision.approve,
    p_reason: decision.approve ? null : decision.reason,
    p_message: decision.approve ? null : decision.message,
  });
  if (error) return { ok: false, error: error.message };
  await audit(auth.userId, decision.approve ? "menyetujui bukti transfer booking website" : `menolak bukti transfer booking website (${decision.reason})`, "session", sessionId);
  refreshRoster(sessionId, "/akun/aktivitas", ["/akun/aktivitas/[slug]", "layout"], ["/activity/sesi/[slug]", "page"]);
  return { ok: true, message: decision.approve ? "Pembayaran disetujui — booking lunas." : "Bukti ditolak — member diminta upload ulang." };
}
