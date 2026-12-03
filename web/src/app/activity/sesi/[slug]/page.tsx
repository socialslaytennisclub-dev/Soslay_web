import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ActivityDetail } from "@/components/activity/ActivityDetail/ActivityDetail";
import { Footer } from "@/components/layout/Footer/Footer";
import { Navbar } from "@/components/layout/Navbar/Navbar";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { getMemberSession } from "@/server/member/user";
import { myBookingState } from "@/server/member/web-booking";
import { getWebsiteSessionDetail } from "@/server/public/session-detail";

/** Meta description (preview link WhatsApp/Google): satu baris, maks. 160 karakter. */
function metaDescription(text: string | null): string | undefined {
  const flat = text?.replace(/\s+/g, " ").trim();
  if (!flat) return undefined;
  return flat.length > 160 ? `${flat.slice(0, 159).trimEnd()}…` : flat;
}

export async function generateMetadata({ params }: PageProps<"/activity/sesi/[slug]">): Promise<Metadata> {
  const session = await getWebsiteSessionDetail((await params).slug);
  return session ? { title: `${session.title} — SOSLAY`, description: metaDescription(session.description) } : {};
}

/**
 * Detail activity yang dibooking langsung di website (toggle admin "Booking via Kuyy" mati).
 * Dirender per request: tombol Join bergantung pada member yang login & bookingnya.
 */
export default async function ActivitySessionPage({ params }: PageProps<"/activity/sesi/[slug]">) {
  const { slug } = await params;
  const session = await getWebsiteSessionDetail(slug);
  if (!session) {
    // Bisa jadi activity khusus member (visibilitas "Member") yang link-nya dibagikan → minta Masuk dulu, lalu kembali ke sini.
    if (isSupabaseConfigured && !(await getMemberSession()).user) redirect(`/masuk?next=${encodeURIComponent(`/activity/sesi/${slug}`)}`);
    notFound();
  }
  // Activity yang dibooking lewat Kuyy tidak punya halaman ini — langsung ke Kuyy.
  if (session.bookViaKuy !== false) redirect(session.bookingUrl);
  const state = await myBookingState(slug);
  const now = new Date().getTime();
  return (
    <>
      <Navbar signInNext={`/activity/sesi/${slug}`} />
      <main>
        <ActivityDetail session={session} booking={state.booking} now={now} />
      </main>
      <Footer />
    </>
  );
}
