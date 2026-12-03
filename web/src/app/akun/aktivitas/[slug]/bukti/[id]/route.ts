import { isSupabaseConfigured } from "@/lib/supabase/env";
import { getMemberSession } from "@/server/member/user";
import { PROOF_BUCKET } from "@/server/shop/orders";
import { privateFileUrl } from "@/server/storage";

/** GET /akun/aktivitas/:slug/bukti/:id → bukti transfer booking milik member sendiri (signed URL 5 menit). */
export async function GET(_request: Request, { params }: RouteContext<"/akun/aktivitas/[slug]/bukti/[id]">) {
  const { id } = await params;
  if (!isSupabaseConfigured) return new Response("Bukti tidak ditemukan.", { status: 404 });
  const { supabase, user } = await getMemberSession();
  if (!user) return new Response("Masuk dulu.", { status: 401 });
  // RLS "read booking proofs": hanya bukti booking milik sendiri yang terbaca.
  const { data } = await supabase.from("booking_payment_proofs").select("file_path").eq("id", id).maybeSingle();
  if (!data?.file_path) return new Response("Bukti tidak ditemukan.", { status: 404 });
  const url = await privateFileUrl(PROOF_BUCKET, data.file_path);
  if (!url) return new Response("SUPABASE_SERVICE_ROLE_KEY belum dipasang di server.", { status: 503 });
  return Response.redirect(url, 302);
}
