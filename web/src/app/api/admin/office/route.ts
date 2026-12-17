import { getOfficeData } from "@/server/admin/office-repo";
import { canAccess, getAdminSession } from "@/server/admin/session";

/** Data modul Kantor untuk halaman /admin/kantor (dipanggil ulang tiap 5 detik selama tab terlihat). Hanya admin. */
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

export async function GET() {
  const session = await getAdminSession();
  if (session.mode === "denied" || !canAccess(session, "overview")) {
    return Response.json({ error: "Butuh login admin." }, { status: 401, headers: NO_STORE });
  }
  return Response.json(await getOfficeData(), { headers: NO_STORE });
}
