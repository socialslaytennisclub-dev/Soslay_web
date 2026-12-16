"use server";

import { revalidatePath } from "next/cache";
import { accountBalances } from "@/lib/finance/reports";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getCourtPackages } from "../court-packages-repo";
import { financeRole, getFinanceData } from "../finance-repo";
import { getAdminSession } from "../session";
import { audit, done, fail, type ActionResult } from "./common";

/**
 * Paket sewa lapangan (Keuangan → Paket lapangan). Aksi ini hanya menulis baris finance_court_packages;
 * transaksi bayar / pemakaian per activity / sisa saat ditutup dibuat trigger database
 * (finance_sync_court_venue) supaya activity yang dibuat lewat jalur mana pun ikut terkait otomatis.
 */

async function requireFinanceFull(): Promise<{ userId: string } | { error: string }> {
  const session = await getAdminSession();
  if (session.mode === "demo") return { error: "Mode demo: sambungkan Supabase untuk menyimpan." };
  if (session.mode === "denied") return { error: "Sesi admin berakhir — masuk lagi lewat /masuk/admin." };
  if (financeRole(session) !== "full") return { error: "Hanya Super Admin yang bisa mengatur paket lapangan." };
  return { userId: session.userId };
}

async function log(actorId: string, entityId: string, action: string, before: unknown, after: unknown) {
  const supabase = await createSupabaseServerClient();
  await Promise.all([
    supabase.from("finance_audit_logs").insert({ entity: "court_package", entity_id: entityId, action, before: before ?? null, after: after ?? null, actor_id: actorId }),
    audit(actorId, `Keuangan · ${action}`, "finance_court_package", entityId),
  ]);
}

const refresh = () => revalidatePath("/admin/keuangan", "layout");
const ymd = /^\d{4}-\d{2}-\d{2}$/;

export type CourtPackageInput = {
  id?: string;
  venueId: string;
  title?: string;
  sessionsTotal: number;
  totalAmount: number;
  paidOn: string;
  startDate: string;
  accountId: string;
  note?: string;
};
export type CourtPackageFieldErrors = Partial<Record<"venueId" | "sessionsTotal" | "totalAmount" | "paidOn" | "startDate" | "accountId", string>>;
export type CourtPackageResult = { ok: true; message: string } | { ok: false; error: string; fields?: CourtPackageFieldErrors };

export async function saveCourtPackage(input: CourtPackageInput): Promise<CourtPackageResult> {
  const auth = await requireFinanceFull();
  if ("error" in auth) return { ok: false, error: auth.error };
  const [data, { packages, venues }] = await Promise.all([getFinanceData(), getCourtPackages()]);
  const existing = input.id ? packages.find((p) => p.id === input.id) : undefined;
  if (input.id && !existing) return { ok: false, error: "Paket tidak ditemukan." };

  const sessionsTotal = Math.round(Number(input.sessionsTotal));
  const totalAmount = Math.round(Number(input.totalAmount));
  const venue = venues.find((v) => v.id === input.venueId);
  const account = data.accounts.find((a) => a.id === input.accountId);
  const fields: CourtPackageFieldErrors = {};
  if (!venue) fields.venueId = "Pilih venue.";
  if (!Number.isInteger(sessionsTotal) || sessionsTotal < 1 || sessionsTotal > 500) fields.sessionsTotal = "Jumlah sesi 1–500.";
  if (!Number.isInteger(totalAmount) || totalAmount <= 0) fields.totalAmount = "Total bayar harus lebih dari 0.";
  else if (Number.isInteger(sessionsTotal) && sessionsTotal > 0 && totalAmount < sessionsTotal) fields.totalAmount = "Total bayar terlalu kecil untuk jumlah sesinya.";
  if (!ymd.test(input.paidOn)) fields.paidOn = "Isi tanggal bayar.";
  else if (input.paidOn > data.today) fields.paidOn = "Tanggal bayar tidak boleh di masa depan.";
  if (!ymd.test(input.startDate)) fields.startDate = "Isi tanggal mulai berlaku.";
  else if (existing?.closedOn && input.startDate > existing.closedOn) fields.startDate = "Mulai berlaku tidak boleh setelah tanggal paket ditutup.";
  if (!account || (!account.isActive && account.id !== existing?.accountId) || account.type === "prepaid") fields.accountId = "Pilih akun sumber pembayaran.";
  // Sama dengan transfer manual: tidak boleh melebihi saldo akun sumber di tanggal bayar (kecuali Saldo Kuyy).
  if (!fields.totalAmount && !fields.paidOn && !fields.accountId && account && account.systemKey !== "kuyy") {
    const own = existing && existing.accountId === account.id && existing.paidOn <= input.paidOn ? existing.totalAmount : 0;
    const balance = (accountBalances(data, input.paidOn).get(account.id) ?? 0) + own;
    if (totalAmount > balance) fields.totalAmount = `Melebihi saldo ${account.name} pada tanggal itu (Rp${balance.toLocaleString("id-ID")}).`;
  }
  if (Object.keys(fields).length) return { ok: false, error: `${Object.keys(fields).length} isian perlu diperbaiki.`, fields };

  const row = {
    venue_id: venue!.id,
    title: (input.title?.trim() || `Paket ${sessionsTotal} sesi · ${venue!.name}`).slice(0, 120),
    sessions_total: sessionsTotal,
    total_amount: totalAmount,
    paid_on: input.paidOn,
    start_date: input.startDate,
    account_id: account!.id,
    note: input.note?.trim().slice(0, 500) || null,
    updated_by: auth.userId,
  };
  const supabase = await createSupabaseServerClient();
  if (existing) {
    const { error } = await supabase.from("finance_court_packages").update(row).eq("id", existing.id);
    if (error) return { ok: false, error: `Gagal menyimpan: ${error.message}` };
    await log(auth.userId, existing.id, `ubah paket lapangan ${row.title}`, existing, row);
    refresh();
    return { ok: true, message: "Paket lapangan diperbarui — activity terkait dihitung ulang." };
  }
  const { data: created, error } = await supabase.from("finance_court_packages").insert({ ...row, created_by: auth.userId }).select("id").single();
  if (error || !created) return { ok: false, error: `Gagal menyimpan: ${error?.message}` };
  await log(auth.userId, created.id as string, `buat paket lapangan ${row.title}`, null, row);
  refresh();
  return { ok: true, message: "Paket lapangan dibuat — activity di venue ini dikaitkan otomatis." };
}

/** Tutup paket (sisa nilai dibebankan di tanggal tutup) atau buka lagi (`closedOn` null). */
export async function closeCourtPackage(id: string, closedOn: string | null): Promise<ActionResult> {
  const auth = await requireFinanceFull();
  if ("error" in auth) return fail(auth.error);
  const [data, { packages }] = await Promise.all([getFinanceData(), getCourtPackages()]);
  const pkg = packages.find((p) => p.id === id);
  if (!pkg) return fail("Paket tidak ditemukan.");
  if (closedOn !== null) {
    if (!ymd.test(closedOn)) return fail("Isi tanggal tutup.");
    if (closedOn < pkg.startDate) return fail("Tanggal tutup tidak boleh sebelum paket mulai berlaku.");
    if (closedOn > data.today) return fail("Tanggal tutup tidak boleh di masa depan.");
  }
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("finance_court_packages").update({ closed_on: closedOn, updated_by: auth.userId }).eq("id", id);
  if (error) return fail(`Gagal menyimpan: ${error.message}`);
  await log(auth.userId, id, `${closedOn ? "tutup" : "buka lagi"} paket lapangan ${pkg.title}`, { closed_on: pkg.closedOn }, { closed_on: closedOn });
  refresh();
  return done(closedOn ? "Paket ditutup — sisa nilainya dibebankan di tanggal tutup." : "Paket dibuka lagi.");
}

/** Hapus paket (salah input): semua transaksinya ikut dihapus, activity bisa masuk paket lain di venue itu. */
export async function deleteCourtPackage(id: string): Promise<ActionResult> {
  const auth = await requireFinanceFull();
  if ("error" in auth) return fail(auth.error);
  const { packages } = await getCourtPackages();
  const pkg = packages.find((p) => p.id === id);
  if (!pkg) return fail("Paket tidak ditemukan.");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("finance_court_packages").update({ deleted_at: new Date().toISOString(), updated_by: auth.userId }).eq("id", id);
  if (error) return fail(`Gagal menghapus: ${error.message}`);
  await log(auth.userId, id, `hapus paket lapangan ${pkg.title}`, pkg, null);
  refresh();
  return done("Paket lapangan dihapus beserta transaksinya.");
}

/** Hitung ulang kaitan activity semua paket di venue paket ini. */
export async function syncCourtPackage(id: string): Promise<ActionResult> {
  const auth = await requireFinanceFull();
  if ("error" in auth) return fail(auth.error);
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("finance_court_package_sync", { p_package: id });
  if (error) return fail(`Gagal sinkron: ${error.message}`);
  refresh();
  return done("Paket lapangan disinkron ulang.");
}
