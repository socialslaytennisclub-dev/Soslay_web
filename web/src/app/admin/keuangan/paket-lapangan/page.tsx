import type { Metadata } from "next";
import { CourtPackagesView } from "@/components/admin/finance/CourtPackages";
import { FinanceTabs, PageHead } from "@/components/admin/finance/FinanceUI";
import { AdminTopbar } from "@/components/admin/shell/AdminTopbar";
import { courtPackageViews, getCourtPackages } from "@/server/admin/court-packages-repo";
import { financePage } from "@/server/admin/finance-page";
import pageStyles from "../../page.module.css";

export const metadata: Metadata = { title: "Paket lapangan" };

/** Keuangan → Paket lapangan: sewa lapangan bayar di muka untuk N sesi, dibebankan per activity. */
export default async function CourtPackagesPage() {
  const ctx = await financePage("full");
  if (!ctx) return null;
  const { data, role } = ctx;
  const { packages, venues } = await getCourtPackages();
  const views = courtPackageViews(data, packages, venues);
  const accounts = data.accounts.filter((a) => a.isActive && (a.type === "bank" || a.type === "cash")).map((a) => ({ id: a.id, name: a.name }));
  const fallback = data.settings.defaultBankAccountId ?? data.accounts.find((a) => a.systemKey === "bank_main")?.id ?? "";
  const defaultAccountId = accounts.some((a) => a.id === fallback) ? fallback : (accounts[0]?.id ?? "");
  return (
    <>
      <AdminTopbar breadcrumb="Keuangan / Paket lapangan" title="Keuangan" />
      <div className={pageStyles.content}>
        <PageHead title="Paket lapangan" subtitle="Sewa lapangan yang dibayar sekali di depan untuk beberapa sesi — biayanya dibagi rata ke tiap activity." />
        <FinanceTabs active="paket" role={role} />
        <CourtPackagesView packages={views} venues={venues} accounts={accounts} defaultAccountId={defaultAccountId} today={data.today} />
      </div>
    </>
  );
}
