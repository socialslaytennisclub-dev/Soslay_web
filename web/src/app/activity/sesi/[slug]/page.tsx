import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ActivityDetail } from "@/components/activity/ActivityDetail/ActivityDetail";
import { Footer } from "@/components/layout/Footer/Footer";
import { Navbar } from "@/components/layout/Navbar/Navbar";
import { myBookingState } from "@/server/member/web-booking";
import { getWebsiteSessionDetail } from "@/server/public/session-detail";

export async function generateMetadata({ params }: PageProps<"/activity/sesi/[slug]">): Promise<Metadata> {
  const session = await getWebsiteSessionDetail((await params).slug);
  return session ? { title: `${session.title} — SOSLAY`, description: session.description?.slice(0, 160) ?? undefined } : {};
}

/**
 * Detail activity yang dibooking langsung di website (toggle admin "Booking via Kuyy" mati).
 * Dirender per request: tombol Join bergantung pada member yang login & bookingnya.
 */
export default async function ActivitySessionPage({ params }: PageProps<"/activity/sesi/[slug]">) {
  const { slug } = await params;
  const session = await getWebsiteSessionDetail(slug);
  if (!session) notFound();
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
