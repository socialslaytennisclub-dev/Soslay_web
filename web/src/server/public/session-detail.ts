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
export type WebsiteSessionDetail = Session & { description: string | null; mapsUrl: string };

const mapsSearch = (s: Session) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([s.venue.name, s.venue.address].filter(Boolean).join(", "))}`;

export const getWebsiteSessionDetail = cache(async (slug: string): Promise<WebsiteSessionDetail | null> => {
  const session = (await getWebsiteSessions()).find((s) => s.slug === slug);
  if (!session) return null;
  if (!isSupabaseConfigured) return { ...session, description: null, mapsUrl: mapsSearch(session) };
  const { data } = await createSupabasePublicClient()
    .from("sessions")
    .select("description, venues(maps_url)")
    .eq("slug", slug)
    .maybeSingle<{ description: string | null; venues: { maps_url: string | null } | null }>();
  return { ...session, description: data?.description?.trim() || null, mapsUrl: data?.venues?.maps_url || mapsSearch(session) };
});
