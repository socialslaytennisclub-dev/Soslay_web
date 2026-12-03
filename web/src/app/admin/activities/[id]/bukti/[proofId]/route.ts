import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { canAccess, getAdminSession } from "@/server/admin/session";
import { PROOF_BUCKET } from "@/server/shop/orders";
import { privateFileUrl } from "@/server/storage";

/** GET /admin/activities/:id/bukti/:proofId → bukti transfer booking website (signed URL 5 menit), setelah cek akses Activities. */
export async function GET(_request: Request, { params }: RouteContext<"/admin/activities/[id]/bukti/[proofId]">) {
  const { id, proofId } = await params;
  if (!isSupabaseConfigured) return new Response("Bukti tidak ditemukan.", { status: 404 });
  const session = await getAdminSession();
  if (session.mode !== "live" || !canAccess(session, "activities")) return new Response("Tidak punya akses Activities.", { status: 403 });
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("booking_payment_proofs").select("file_path, bookings!inner(session_id)").eq("id", proofId).eq("bookings.session_id", id).maybeSingle();
  if (!data?.file_path) return new Response("Bukti tidak ditemukan.", { status: 404 });
  const url = await privateFileUrl(PROOF_BUCKET, data.file_path);
  if (!url) return new Response("SUPABASE_SERVICE_ROLE_KEY belum dipasang di server.", { status: 503 });
  return Response.redirect(url, 302);
}
