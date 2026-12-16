import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OfficeModule } from "@/components/admin/office/OfficeModule";
import { AdminTopbar } from "@/components/admin/shell/AdminTopbar";
import { getOfficeData } from "@/server/admin/office-repo";
import { canAccess, getAdminSession } from "@/server/admin/session";

export const metadata: Metadata = { title: "Kantor — Admin SOSLAY", robots: { index: false, follow: false } };

/** ?jam=HH:MM → waktu hari ini (WIB) pada jam itu. */
function simStart(jam: unknown): number | null {
  const m = typeof jam === "string" ? /^(\d{1,2})[:.](\d{2})$/.exec(jam) : null;
  if (!m) return null;
  const wibToday = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  return Date.parse(`${wibToday}T${m[1].padStart(2, "0")}:${m[2]}:00+07:00`);
}

/**
 * Modul Kantor: pegawai AI Slay Club sebagai karakter chibi 3D di kantor isometrik.
 * ?jam=HH:MM (WIB) & ?cepat=N → jam simulasi untuk mengetes adegan datang/pulang, lembur & malam.
 */
export default async function KantorPage({ searchParams }: PageProps<"/admin/kantor">) {
  const session = await getAdminSession();
  if (!canAccess(session, "overview")) notFound();
  const { jam, cepat } = await searchParams;
  const data = await getOfficeData();

  const start = simStart(jam);
  const speed = Math.min(120, Math.max(1, Number(cepat) || 1));

  return (
    <>
      <AdminTopbar breadcrumb="Umum / Kantor" title="Kantor" />
      <OfficeModule initial={data} sim={{ start, speed }} />
    </>
  );
}
