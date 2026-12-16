"use server";

import { todayWib } from "@/lib/finance/format";
import { canPayVenue } from "@/lib/finance/types";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { done, fail, type ActionResult } from "./common";
import { financeLog, refreshFinance, requireFinance, ymd } from "./finance-auth";

/**
 * Paket sewa lapangan (Keuangan → Paket lapangan). Aksi ini hanya menulis baris finance_court_packages;
 * transaksi bayar / pemakaian per activity / sisa saat ditutup dibuat trigger database
 * (finance_sync_court_venue) supaya activity yang dibuat lewat jalur mana pun ikut terkait otomatis.
 */

type PackageRow = { id: string; venue_id: string; title: string; sessions_total: number; total_amount: number; paid_on: string; start_date: string; account_id: string; note: string | null; closed_on: string | null };
const PACKAGE_COLS = "id, venue_id, title, sessions_total, total_amount, paid_on, start_date, account_id, note, closed_on";
const log = (actorId: string, id: string, action: string, before: unknown, after: unknown) => financeLog(actorId, "court_package", id, action, before, after);

/** Satu paket aktif (belum dihapus). */
async function findPackage(id: string): Promise<PackageRow | null> {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("finance_court_packages").select(PACKAGE_COLS).eq("id", id).is("deleted_at", null).maybeSingle();
  return (data as PackageRow | null) ?? null;
}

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
  const auth = await requireFinance("full");
  if ("error" in auth) return { ok: false, error: auth.error };
  const supabase = await createSupabaseServerClient();
  const [existing, { data: venue }, { data: account }] = await Promise.all([
    input.id ? findPackage(input.id) : Promise.resolve(null),
    supabase.from("venues").select("id, name").eq("id", input.venueId).maybeSingle(),
    supabase.from("finance_accounts").select("id, type, is_active").eq("id", input.accountId).maybeSingle(),
  ]);
  if (input.id && !existing) return { ok: false, error: "Paket tidak ditemukan." };
  const today = todayWib();

  const sessionsTotal = Math.round(Number(input.sessionsTotal));
  const totalAmount = Math.round(Number(input.totalAmount));
  const fields: CourtPackageFieldErrors = {};
  if (!venue) fields.venueId = "Pilih venue.";
  if (!Number.isInteger(sessionsTotal) || sessionsTotal < 1 || sessionsTotal > 500) fields.sessionsTotal = "Jumlah sesi 1–500.";
  if (!Number.isInteger(totalAmount) || totalAmount <= 0) fields.totalAmount = "Total bayar harus lebih dari 0.";
  else if (Number.isInteger(sessionsTotal) && sessionsTotal > 0 && totalAmount < sessionsTotal) fields.totalAmount = "Total bayar terlalu kecil untuk jumlah sesinya.";
  if (!ymd.test(input.paidOn)) fields.paidOn = "Isi tanggal bayar.";
  else if (input.paidOn > today) fields.paidOn = "Tanggal bayar tidak boleh di masa depan.";
  if (!ymd.test(input.startDate)) fields.startDate = "Isi tanggal mulai berlaku.";
  else if (existing?.closed_on && input.startDate > existing.closed_on) fields.startDate = "Mulai berlaku tidak boleh setelah tanggal paket ditutup.";
  // Venue dibayar dari rekening / kas (bukan Saldo Kuyy / payment gateway). Saldo akun tidak dicek: paket bisa
  // dibayar sebelum go-live Keuangan, saat saldo akun di Keuangan belum lengkap.
  if (!account || (!account.is_active && account.id !== existing?.account_id) || !canPayVenue(account)) fields.accountId = "Pilih rekening / kas sumber pembayaran.";
  if (Object.keys(fields).length) return { ok: false, error: `${Object.keys(fields).length} isian perlu diperbaiki.`, fields };

  const row = {
    venue_id: venue!.id as string,
    title: (input.title?.trim() || `Paket ${sessionsTotal} sesi · ${venue!.name as string}`).slice(0, 120),
    sessions_total: sessionsTotal,
    total_amount: totalAmount,
    paid_on: input.paidOn,
    start_date: input.startDate,
    account_id: account!.id as string,
    note: input.note?.trim().slice(0, 500) || null,
    updated_by: auth.userId,
  };
  if (existing) {
    const { error } = await supabase.from("finance_court_packages").update(row).eq("id", existing.id);
    if (error) return { ok: false, error: `Gagal menyimpan: ${error.message}` };
    await log(auth.userId, existing.id, `ubah paket lapangan ${row.title}`, existing, row);
    refreshFinance();
    return { ok: true, message: "Paket lapangan diperbarui — activity terkait dihitung ulang." };
  }
  const { data: created, error } = await supabase.from("finance_court_packages").insert({ ...row, created_by: auth.userId }).select("id").single();
  if (error || !created) return { ok: false, error: `Gagal menyimpan: ${error?.message}` };
  await log(auth.userId, created.id as string, `buat paket lapangan ${row.title}`, null, row);
  refreshFinance();
  return { ok: true, message: "Paket lapangan dibuat — activity di venue ini dikaitkan otomatis." };
}

/** Tutup paket (sisa nilai dibebankan di tanggal tutup) atau buka lagi (`closedOn` null). */
export async function closeCourtPackage(id: string, closedOn: string | null): Promise<ActionResult> {
  const auth = await requireFinance("full");
  if ("error" in auth) return fail(auth.error);
  const pkg = await findPackage(id);
  if (!pkg) return fail("Paket tidak ditemukan.");
  if (closedOn !== null) {
    if (!ymd.test(closedOn)) return fail("Isi tanggal tutup.");
    if (closedOn < pkg.start_date) return fail("Tanggal tutup tidak boleh sebelum paket mulai berlaku.");
    if (closedOn > todayWib()) return fail("Tanggal tutup tidak boleh di masa depan.");
  }
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("finance_court_packages").update({ closed_on: closedOn, updated_by: auth.userId }).eq("id", id);
  if (error) return fail(`Gagal menyimpan: ${error.message}`);
  await log(auth.userId, id, `${closedOn ? "tutup" : "buka lagi"} paket lapangan ${pkg.title}`, { closed_on: pkg.closed_on }, { closed_on: closedOn });
  refreshFinance();
  return done(closedOn ? "Paket ditutup — sisa nilainya dibebankan di tanggal tutup." : "Paket dibuka lagi.");
}

/** Hapus paket (salah input): semua transaksinya ikut dihapus, activity bisa masuk paket lain di venue itu. */
export async function deleteCourtPackage(id: string): Promise<ActionResult> {
  const auth = await requireFinance("full");
  if ("error" in auth) return fail(auth.error);
  const pkg = await findPackage(id);
  if (!pkg) return fail("Paket tidak ditemukan.");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("finance_court_packages").update({ deleted_at: new Date().toISOString(), updated_by: auth.userId }).eq("id", id);
  if (error) return fail(`Gagal menghapus: ${error.message}`);
  await log(auth.userId, id, `hapus paket lapangan ${pkg.title}`, pkg, null);
  refreshFinance();
  return done("Paket lapangan dihapus beserta transaksinya.");
}

/** Hitung ulang kaitan activity semua paket di venue paket ini. */
export async function syncCourtPackage(id: string): Promise<ActionResult> {
  const auth = await requireFinance("full");
  if ("error" in auth) return fail(auth.error);
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("finance_court_package_sync", { p_package: id });
  if (error) return fail(`Gagal sinkron: ${error.message}`);
  refreshFinance();
  return done("Paket lapangan disinkron ulang.");
}
