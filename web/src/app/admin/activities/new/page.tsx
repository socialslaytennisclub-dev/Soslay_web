import type { Metadata } from "next";
import { SessionEditor } from "@/components/admin/activities/SessionEditor";
import { TRIP_TYPE } from "@/lib/trips";
import { AdminTopbar } from "@/components/admin/shell/AdminTopbar";
import { AdminButton, Card } from "@/components/admin/ui/AdminUI";
import { attendancePointDefaults } from "@/server/admin/points-repo";
import { memberChoices } from "@/server/admin/repo";
import { activityTypeOptions, getSessionDraft, venueOptions } from "@/server/admin/sessions-repo";
import pageStyles from "../../page.module.css";

export const metadata: Metadata = { title: "Buat sesi" };

/** Form Buat sesi; `?from=<id>` = Duplikat dari sesi lain. */
export default async function AdminNewSessionPage({ searchParams }: PageProps<"/admin/activities/new">) {
  const from = (await searchParams).from;
  const fromId = Array.isArray(from) ? from[0] : from;
  const [draft, pointDefaults, venues, members] = await Promise.all([getSessionDraft(fromId), attendancePointDefaults(), venueOptions(), memberChoices()]);
  // Sesi baru (bukan duplikat) memakai Slay Point default dari Aturan poin.
  // Dari form Buat trip: pilih tipe lain → kembali ke form sesi dengan tipe itu.
  const type = (await searchParams).type;
  const typeSlug = Array.isArray(type) ? type[0] : type;
  if (!fromId && typeSlug && typeSlug !== TRIP_TYPE && activityTypeOptions().some((t) => t.slug === typeSlug)) draft.typeSlug = typeSlug;
  if (!fromId) draft.pointsPerAttendance = pointDefaults[draft.typeSlug] ?? draft.pointsPerAttendance;

  return (
    <>
      <AdminTopbar breadcrumb="CMS / Activities / Buat sesi" title={fromId ? "Duplikat sesi" : "Buat sesi"} />
      <div className={pageStyles.content}>
        {venues.length ? (
          <SessionEditor key={fromId ?? "new"} session={draft} types={activityTypeOptions()} venues={venues} mode="new" pointDefaults={pointDefaults} members={members} />
        ) : (
          // Database tanpa venue (mis. preview baru): sesi butuh venue → ajak tambah venue dulu, bukan form yang crash.
          <Card title="Belum ada venue" subtitle="Setiap sesi butuh venue. Tambahkan venue dulu, lalu kembali ke sini untuk membuat sesi.">
            <AdminButton href="/admin/venues/new" variant="primary" icon="plus-bold">
              Tambah venue
            </AdminButton>
          </Card>
        )}
      </div>
    </>
  );
}
