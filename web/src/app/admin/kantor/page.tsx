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
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  const wibToday = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  return Date.parse(`${wibToday}T${m[1].padStart(2, "0")}:${m[2]}:00+07:00`);
}

/**
 * Modul Kantor: pegawai AI Slay Club sebagai karakter chibi 3D di kantor isometrik.
 * ?jam=HH:MM (WIB) & ?cepat=N → jam simulasi untuk mengetes adegan datang/pulang, lembur & malam.
 * Mode demo: ?ngobrol=ara,sarah (ngobrol sama owner) dan ?meeting=ara,sarah[&topik=...] (meeting dengan
 * owner; lebih dari 3 karakter → town hall), lama adegan ?demo_detik=N (bawaan 45), dan ?berdiri=sarah
 * (berdiri diam di lobi, untuk melihat animasi idle), ?kafe=sarah (jalan ke coffee shop lalu duduk ngopi), ?hiburan=sarah,ara (ke entertainment room: PS, Netflix, kursi pijat), ?pulang=ara (disuruh pulang: keluar kantor), ?pesta=1 (dance party di town hall), ?everything=1 (owner ngobrol di channel Everything: Mia ke meja owner), ?main=tenis,padel (sesi terdekat dianggap berlangsung: pemain di lapangan).
 */
export default async function KantorPage({ searchParams }: PageProps<"/admin/kantor">) {
  const session = await getAdminSession();
  if (!canAccess(session, "overview")) notFound();
  const { jam, cepat, ngobrol, meeting, topik, demo_detik, berdiri, kafe, hiburan, pulang, pesta, everything, main } = await searchParams;
  const data = await getOfficeData();

  const start = simStart(jam);
  const speed = Math.min(120, Math.max(1, Number(cepat) || 1));
  const ids = (v: unknown) =>
    typeof v === "string"
      ? v
          .split(",")
          .map((x) => x.trim().toLowerCase())
          .filter((x) => /^[a-z0-9-]{2,32}$/.test(x))
          .slice(0, 12)
      : [];
  const demoScenes = {
    chat: ids(ngobrol),
    meeting: ids(meeting),
    stand: ids(berdiri),
    cafe: ids(kafe),
    fun: ids(hiburan),
    off: ids(pulang),
    play: ids(main),
    party: pesta === "1",
    mainChat: everything === "1",
    topic: typeof topik === "string" && topik.trim() ? topik.trim().slice(0, 80) : null,
    seconds: Math.min(600, Math.max(10, Number(demo_detik) || 45)),
  };

  return (
    <>
      <AdminTopbar breadcrumb="Umum / Kantor" title="Kantor" />
      <OfficeModule initial={data} sim={{ start, speed }} demoScenes={demoScenes} />
    </>
  );
}
