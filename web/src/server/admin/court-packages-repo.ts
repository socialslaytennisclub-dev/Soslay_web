import "server-only";
import { cache } from "react";
import type { FinanceData } from "@/lib/finance/types";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getDataset } from "./dataset";

/**
 * Paket sewa lapangan (bayar di muka untuk N sesi di satu venue). Baris transaksinya (bayar, pemakaian per
 * activity, sisa saat ditutup) dibuat database — finance_sync_court_venue di migrasi
 * 20261216010000_finance_court_packages — dengan source "court_package" & source_ref "cp:<id>:pay|use|close".
 */
export type CourtPackage = {
  id: string;
  venueId: string;
  title: string;
  sessionsTotal: number;
  totalAmount: number;
  paidOn: string;
  startDate: string;
  accountId: string;
  note: string | null;
  closedOn: string | null;
  createdAt: string;
};

export type CourtVenue = { id: string; name: string; isActive: boolean };

export type CourtPackageLink = { txId: string; code: string; sessionId: string | null; title: string; date: string; amount: number };

export type CourtPackageView = CourtPackage & {
  venueName: string;
  accountName: string;
  /** Biaya per sesi (total ÷ N, dibulatkan ke bawah — sisa pembulatan di slot terakhir). */
  perSession: number;
  used: number;
  /** Nilai yang sudah dibebankan (pemakaian + sisa saat ditutup). */
  expensed: number;
  /** Sisa nilai yang belum dibebankan. */
  remaining: number;
  status: "active" | "used_up" | "closed";
  links: CourtPackageLink[];
  closeTx: CourtPackageLink | null;
};

type PackageRow = {
  id: string;
  venue_id: string;
  title: string;
  sessions_total: number;
  total_amount: number | string;
  paid_on: string;
  start_date: string;
  account_id: string;
  note: string | null;
  closed_on: string | null;
  created_at: string;
};

/** Paket aktif (belum dihapus) + daftar venue. Mode demo: belum ada paket; venue dari data demo. */
export const getCourtPackages = cache(async (): Promise<{ packages: CourtPackage[]; venues: CourtVenue[] }> => {
  if (!isSupabaseConfigured) {
    const ds = await getDataset();
    const names = [...new Set(ds.sessions.map((s) => s.venueName).filter((n) => n && n !== "—"))].sort();
    return { packages: [], venues: names.map((n) => ({ id: n, name: n, isActive: true })) };
  }
  const supabase = await createSupabaseServerClient();
  const [pk, vn] = await Promise.all([
    supabase.from("finance_court_packages").select("id, venue_id, title, sessions_total, total_amount, paid_on, start_date, account_id, note, closed_on, created_at").is("deleted_at", null).order("start_date", { ascending: false }).order("created_at", { ascending: false }),
    supabase.from("venues").select("id, name, is_active").order("name"),
  ]);
  if (pk.error) throw new Error(`Gagal memuat paket lapangan: ${pk.error.message}`);
  if (vn.error) throw new Error(`Gagal memuat venue: ${vn.error.message}`);
  return {
    packages: ((pk.data ?? []) as PackageRow[]).map((p) => ({
      id: p.id,
      venueId: p.venue_id,
      title: p.title,
      sessionsTotal: p.sessions_total,
      totalAmount: Number(p.total_amount),
      paidOn: p.paid_on,
      startDate: p.start_date,
      accountId: p.account_id,
      note: p.note,
      closedOn: p.closed_on,
      createdAt: p.created_at,
    })),
    venues: ((vn.data ?? []) as { id: string; name: string; is_active: boolean }[]).map((v) => ({ id: v.id, name: v.name, isActive: v.is_active })),
  };
});

/** Susun tampilan paket dari transaksi otomatisnya (yang dibuat database). */
export function courtPackageViews(data: FinanceData, packages: CourtPackage[], venues: CourtVenue[]): CourtPackageView[] {
  const venueName = new Map(venues.map((v) => [v.id, v.name]));
  const accountName = new Map(data.accounts.map((a) => [a.id, a.name]));
  const sessions = new Map(data.sessions.map((s) => [s.id, s]));
  const byRef = new Map<string, FinanceData["transactions"]>();
  for (const t of data.transactions) {
    if (t.source !== "court_package" || !t.sourceRef) continue;
    const list = byRef.get(t.sourceRef) ?? [];
    list.push(t);
    byRef.set(t.sourceRef, list);
  }
  return packages.map((p) => {
    const links = (byRef.get(`cp:${p.id}:use`) ?? [])
      .map((t): CourtPackageLink => {
        const s = t.sessionId ? sessions.get(t.sessionId) : undefined;
        return { txId: t.id, code: t.code, sessionId: t.sessionId, title: s?.title ?? t.description, date: t.date, amount: t.amount };
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
    const close = (byRef.get(`cp:${p.id}:close`) ?? [])[0];
    const closeTx = close ? { txId: close.id, code: close.code, sessionId: null, title: close.description, date: close.date, amount: close.amount } : null;
    const expensed = links.reduce((s, l) => s + l.amount, 0) + (closeTx?.amount ?? 0);
    const used = links.length;
    return {
      ...p,
      venueName: venueName.get(p.venueId) ?? "—",
      accountName: accountName.get(p.accountId) ?? "—",
      perSession: Math.floor(p.totalAmount / p.sessionsTotal),
      used,
      expensed,
      remaining: p.totalAmount - expensed,
      status: p.closedOn ? "closed" : used >= p.sessionsTotal ? "used_up" : "active",
      links,
      closeTx,
    };
  });
}
