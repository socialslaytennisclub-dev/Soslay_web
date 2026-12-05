import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ActivityDetail } from "@/components/activity/ActivityDetail/ActivityDetail";
import { Footer } from "@/components/layout/Footer/Footer";
import { Navbar } from "@/components/layout/Navbar/Navbar";
import { getMemberSession } from "@/server/member/user";
import { myBookingState } from "@/server/member/web-booking";
import { getWebsiteSessionDetail } from "@/server/public/session-detail";
import { isMemberOnlySlug } from "@/server/public/sessions";
import { sessionPagePath } from "@/content/activity";

/** Meta description (preview link WhatsApp/Google): satu baris, maks. 160 karakter. */
function metaDescription(text: string | null): string | undefined {
  const flat = text?.replace(/\s+/g, " ").trim();
  if (!flat) return undefined;
  return flat.length > 160 ? `${flat.slice(0, 159).trimEnd()}…` : flat;
}

export async function generateMetadata({ params }: PageProps<"/activity/sesi/[slug]">): Promise<Metadata> {
  const session = await getWebsiteSessionDetail((await params).slug);
  if (!session) return {};
  return { title: `${session.title} — SOSLAY`, description: metaDescription(session.description), robots: session.unlisted ? { index: false } : undefined };
}

/**
 * Detail activity — semua tombol Booking website mengarah ke sini. Via Kuyy (toggle admin aktif) → tombol
 * "Book on Kuyy"; via website → Join + bayar transfer. Dirender per request: tombol Join bergantung pada
 * member yang login & bookingnya.
 */
export default async function ActivitySessionPage({ params }: PageProps<"/activity/sesi/[slug]">) {
  const { slug } = await params;
  const path = sessionPagePath(slug);
  // Juga untuk activity via Kuyy: booking website yang masih ada (toggle dinyalakan lagi) tetap ke bayar/tiket.
  const [session, { booking }] = await Promise.all([getWebsiteSessionDetail(slug), myBookingState(slug)]);
  if (!session) {
    // Bisa jadi activity khusus member (visibilitas "Member") yang link-nya dibagikan → minta Masuk dulu, lalu kembali ke sini.
    if ((await isMemberOnlySlug(slug)) && !(await getMemberSession()).user) redirect(`/masuk?next=${encodeURIComponent(path)}`);
    notFound();
  }
  const now = new Date().getTime();
  return (
    <>
      <Navbar signInNext={path} />
      <main>
        <ActivityDetail session={session} booking={booking} now={now} />
      </main>
      <Footer />
    </>
  );
}
