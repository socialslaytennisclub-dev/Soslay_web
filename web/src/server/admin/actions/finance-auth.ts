import "server-only";
import { revalidatePath } from "next/cache";
import type { FinanceRole } from "@/lib/finance/types";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { financeRole } from "../finance-repo";
import { getAdminSession } from "../session";
import { audit } from "./common";

/**
 * Helper bersama server action Keuangan (finance.ts, court-packages.ts). Sengaja bukan file "use server":
 * fungsi yang diekspor dari file "use server" otomatis jadi server action yang bisa dipanggil klien.
 */

export type FinanceAuth = { userId: string; name: string; role: FinanceRole };
export const DEMO_ERROR = "Mode demo: sambungkan Supabase untuk menyimpan.";
export const ymd = /^\d{4}-\d{2}-\d{2}$/;

export async function requireFinance(level: "record" | "full"): Promise<FinanceAuth | { error: string }> {
  const session = await getAdminSession();
  if (session.mode === "demo") return { error: DEMO_ERROR };
  if (session.mode === "denied") return { error: "Sesi admin berakhir — masuk lagi lewat /masuk/admin." };
  const role = financeRole(session);
  if (!role) return { error: "Kamu tidak punya akses Keuangan." };
  if (level === "full" && role !== "full") return { error: "Hanya Super Admin yang bisa melakukan ini." };
  return { userId: session.userId, name: session.name, role };
}

export async function financeLog(actorId: string, entity: string, entityId: string | null, action: string, before: unknown, after: unknown) {
  const supabase = await createSupabaseServerClient();
  await Promise.all([
    supabase.from("finance_audit_logs").insert({ entity, entity_id: entityId, action, before: before ?? null, after: after ?? null, actor_id: actorId }),
    audit(actorId, `Keuangan · ${action}`, `finance_${entity}`, entityId ?? undefined),
  ]);
}

export function refreshFinance() {
  revalidatePath("/admin/keuangan", "layout");
}
