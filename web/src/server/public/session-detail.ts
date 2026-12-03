import "server-only";
import { cache } from "react";
import type { Session } from "@/content/activity";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabasePublicClient } from "@/lib/supabase/public";
import { getWebsiteSessions } from "./sessions";

/**
 * Detail satu activity untuk halaman publik /activity/sesi/<slug> (booking langsung di website).
 * Data kartu dari getWebsiteSessions (aturan tayang yang sama); deskripsi & link peta dibaca terpisah.
 */
export type WebsiteSessionDetail = Session & {
  description: string | null;
  mapsUrl: string;
  /** Nama depan peserta (urut waktu daftar) — kartu "Participants"; null = tidak terbaca (migrasi belum dijalankan). */
  people: string[] | null;
};

/** Mode demo: deskripsi & peserta contoh supaya tampilan halaman bisa dicek. */
const DEMO_DESCRIPTION = `Mabar Beginner to Upper Beginner (not suitable for newbies).

Inclusion:
- New balls provided
- 1 ball boy
- 1 professional photographer — edited photos within 24 hours

Match rules:
- 4 set games, deuce once (sudden death after the first deuce)
- Non-refundable, except rain before play (100% refund)

See you on court!`;
const DEMO_PEOPLE = ["Cindy", "Faris", "Viandra", "Andre", "Wulan", "Jessica", "Fajar"];

const mapsSearch = (s: Session) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([s.venue.name, s.venue.address].filter(Boolean).join(", "))}`;

export const getWebsiteSessionDetail = cache(async (slug: string): Promise<WebsiteSessionDetail | null> => {
  const session = (await getWebsiteSessions()).find((s) => s.slug === slug);
  if (!session) return null;
  if (!isSupabaseConfigured) {
    const filled = session.capacity !== undefined && session.slotsLeft !== undefined ? session.capacity - session.slotsLeft : 0;
    return { ...session, description: DEMO_DESCRIPTION, mapsUrl: mapsSearch(session), people: DEMO_PEOPLE.slice(0, filled) };
  }
  const client = createSupabasePublicClient();
  const { data } = await client
    .from("sessions")
    .select("id, description, venues(maps_url)")
    .eq("slug", slug)
    .maybeSingle<{ id: string; description: string | null; venues: { maps_url: string | null } | null }>();
  // Fungsi publik (20261203050000) belum ada → kartu Participants tanpa nama.
  const { data: people, error } = data ? await client.rpc("public_session_people", { p_session: data.id }) : { data: null, error: null };
  return {
    ...session,
    description: data?.description?.trim() || null,
    mapsUrl: data?.venues?.maps_url || mapsSearch(session),
    people: error || !people ? null : (people as { first_name: string }[]).map((p) => p.first_name),
  };
});
