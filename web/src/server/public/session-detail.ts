import "server-only";
import { cache } from "react";
import type { Session } from "@/content/activity";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabasePublicClient } from "@/lib/supabase/public";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getMemberSession } from "@/server/member/user";
import { getLinkSession, getMemberOnlySessions, getWebsiteSessions } from "./sessions";

/**
 * Detail satu activity untuk halaman publik /activity/sesi/<slug> (booking langsung di website).
 * Data kartu dari getWebsiteSessions (aturan tayang yang sama); deskripsi & link peta dibaca terpisah.
 */
export type WebsiteSessionDetail = Session & {
  description: string | null;
  mapsUrl: string;
  /** Nama depan peserta (urut waktu daftar) — kartu "Participants"; null = tidak terbaca (migrasi belum dijalankan). */
  people: string[] | null;
  /** Visibilitas "Link": hanya bisa dibuka lewat URL — jangan diindeks mesin pencari. */
  unlisted?: boolean;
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

/** Deskripsi, link peta & nama peserta satu activity (RLS / fungsi publik menentukan yang terbaca). */
const loadExtra = (client: SupabaseClient, slug: string) =>
  Promise.all([
    client.from("sessions").select("description, venues(maps_url)").eq("slug", slug).maybeSingle<{ description: string | null; venues: { maps_url: string | null } | null }>(),
    // Fungsi publik (20261203050000) belum ada → error → kartu Participants tanpa nama.
    client.rpc("public_session_people", { p_slug: slug }),
  ]);

export const getWebsiteSessionDetail = cache(async (slug: string): Promise<WebsiteSessionDetail | null> => {
  // Deskripsi & peserta dimuat paralel dengan daftar sesi (satu putaran, bukan tiga berurutan).
  const client = isSupabaseConfigured ? createSupabasePublicClient() : null;
  let extra = client ? loadExtra(client, slug) : null;
  let session = (await getWebsiteSessions()).find((s) => s.slug === slug);
  if (!session && client) {
    // Visibilitas "Member": hanya untuk member yang login — satu sesi dibaca dengan sesi login (tanpa login → 404).
    const { supabase, user } = await getMemberSession();
    if (user) {
      extra = loadExtra(supabase, slug);
      [session] = await getMemberOnlySessions(slug);
    }
  }
  // Visibilitas "Link": tidak tampil di daftar, terbuka bagi siapa pun yang punya URL-nya. Deskripsi & peta dari
  // fungsi per slug (RLS menyembunyikannya); nama peserta dari `extra` yang sudah berjalan.
  const link = !session && client ? await getLinkSession(slug) : null;
  if (link) session = link.session;
  if (!session) return null;
  if (!extra) {
    const filled = session.capacity !== undefined && session.slotsLeft !== undefined ? session.capacity - session.slotsLeft : 0;
    return { ...session, description: DEMO_DESCRIPTION, mapsUrl: mapsSearch(session), people: DEMO_PEOPLE.slice(0, filled) };
  }
  const [{ data }, { data: people, error }] = await extra;
  return {
    ...session,
    description: (link ? link.description : data?.description)?.trim() || null,
    mapsUrl: (link ? link.mapsUrl : data?.venues?.maps_url) || mapsSearch(session),
    people: error || !people ? null : (people as { first_name: string }[]).map((p) => p.first_name),
    unlisted: link ? true : undefined,
  };
});
