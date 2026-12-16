import type { Metadata } from "next";
import Link from "next/link";
import { AdminSidebar } from "@/components/admin/shell/AdminSidebar";
import { NotificationsProvider } from "@/components/admin/shell/Notifications";
import { Toaster } from "@/components/admin/ui/Toaster";
import { hasServiceRoleKey } from "@/lib/supabase/admin";
import { pendingRedemptionCount } from "@/server/admin/points-repo";
import { getAdminNotifications } from "@/server/admin/notifications";
import { getSidebarCounts } from "@/server/admin/repo";
import { canAccess, getAdminSession } from "@/server/admin/session";
import type { AdminModule } from "@/server/admin/types";
import { signOut } from "@/server/auth/actions";
import styles from "./layout.module.css";

export const metadata: Metadata = {
  title: { default: "Admin — SOSLAY", template: "%s — Admin SOSLAY" },
  robots: { index: false, follow: false },
};

/** Menu sidebar per modul izin (Slay Point & Reward ikut izin Members/CRM). */
const MODULE_HREFS: Record<AdminModule, string[]> = {
  overview: ["/admin", "/admin/kantor"],
  members: ["/admin/members", "/admin/points"],
  activities: ["/admin/activities"],
  venues: ["/admin/venues"],
  products: ["/admin/products"],
  orders: ["/admin/orders"],
  content: ["/admin/konten"],
  settings: ["/admin/settings"],
  finance: ["/admin/keuangan"],
};

/**
 * Admin CMS & CRM (Figma 25:3056). Mode demo tanpa Supabase; setelah tersambung hanya staf
 * aktif (staff_members) yang bisa masuk, dan menu mengikuti izin role-nya. RLS tetap
 * menjadi penjaga utama di database.
 */
export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const session = await getAdminSession();

  if (session.mode === "denied") {
    return (
      <main className={styles.denied}>
        <h1>Akses admin belum aktif</h1>
        <p>
          {session.email ? `Akun ${session.email} belum terdaftar sebagai tim Soslay.` : "Masuk dulu dengan akun tim Soslay."} Minta Super Admin
          mengundang kamu dari Settings & Roles.
        </p>
        <div className={styles.deniedActions}>
          <Link href="/">Kembali ke website</Link>
          <form action={signOut}>
            <input type="hidden" name="to" value="admin" />
            <button type="submit">Masuk dengan akun lain</button>
          </form>
        </div>
      </main>
    );
  }

  const sidebar = getSidebarCounts();
  const redemptions = pendingRedemptionCount();
  // Lonceng memuat hitungannya sendiri paralel; order & penukaran memakai hitungan badge sidebar yang sama.
  const [counts, pendingRedemptions, notifications] = await Promise.all([
    sidebar,
    redemptions,
    getAdminNotifications(session, sidebar.then((c) => c.ordersToProcess), redemptions),
  ]);
  const hiddenHrefs = (Object.keys(MODULE_HREFS) as AdminModule[]).filter((m) => !canAccess(session, m)).flatMap((m) => MODULE_HREFS[m]);

  return (
    <div className={styles.shell}>
      <AdminSidebar
        memberCount={counts.members}
        ordersToProcess={counts.ordersToProcess}
        pendingRedemptions={pendingRedemptions}
        user={{ name: session.name, role: session.role }}
        hiddenHrefs={hiddenHrefs}
        canSignOut={session.mode === "live"}
      />
      <div className={styles.main}>
        {/* Env server yang hilang baru ketahuan saat member gagal upload — tampilkan ke tim sejak awal. */}
        {session.mode === "live" && !hasServiceRoleKey() && (
          <p className={styles.envWarning} role="alert">
            <strong>SUPABASE_SERVICE_ROLE_KEY belum dipasang di server.</strong> Upload foto (member & admin), tambah member, dan undang tim tidak
            berfungsi. Isi di Vercel → Settings → Environment Variables (Production), lalu redeploy.
          </p>
        )}
        <NotificationsProvider items={notifications}>{children}</NotificationsProvider>
      </div>
      <Toaster />
    </div>
  );
}
