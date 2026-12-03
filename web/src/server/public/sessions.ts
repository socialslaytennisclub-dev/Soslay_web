import "server-only";
import { cache } from "react";
import { isActivityType, sessions as contentSessions, type Session, type TennisLevel } from "@/content/activity";
import { shiftDemoDates } from "@/lib/demo-dates";
import { CITY_TIMEZONE, cityOf, type City } from "@/lib/format";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabasePublicClient } from "@/lib/supabase/public";
import { KUYY_PROFILE_URL } from "@/lib/kuyy";
import { getMemberSession } from "@/server/member/user";

/**
 * Sesi untuk website (Activity, Venue detail). Dengan Supabase: sesi yang dibuat/diubah di
 * admin (RLS hanya mengembalikan sesi publik yang sudah tayang). Tanpa Supabase: konten statis.
 */

/** Sesi lama tidak perlu dimuat: website hanya menampilkan beberapa sesi terakhir. */
const PAST_WINDOW_DAYS = 120; // = jendela venue tersembunyi di migrasi 20261101020000_hidden_venue_scope.sql

type Row = {
  id: string;
  slug: string;
  title: string;
  type_slug: string;
  created_at: string;
  starts_at: string;
  ends_at: string;
  cover_path: string | null;
  kuy_booking_url: string | null;
  /** Tanpa kolom (migrasi belum dijalankan) → undefined = Booking via Kuyy. */
  book_via_kuy?: boolean;
  is_featured: boolean;
  show_on_homepage: boolean;
  visible_until: string | null;
  price: number;
  capacity: number;
  recommended_levels: TennisLevel[];
  venues: { name: string; slug: string; is_active: boolean; city: string; address: string | null; cover_path: string | null } | null;
};

/** Tanggal & jam lokal venue ("2026-10-18", "07:00"). */
export function localParts(iso: string, city: City) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: CITY_TIMEZONE[city],
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

/**
 * Mode demo (tanpa Supabase): jadwal contoh digeser ke depan supaya halaman Activity tidak kosong.
 * Fallback saat database error tetap memakai tanggal asli (sesi contoh tidak boleh tampil seolah
 * bisa dibooking di website production).
 */
const demoSessions = () => shiftDemoDates(contentSessions);

const SESSION_COLUMNS =
  "id, slug, title, type_slug, created_at, starts_at, ends_at, cover_path, kuy_booking_url, book_via_kuy, is_featured, show_on_homepage, visible_until, price, capacity, recommended_levels, venues(name, slug, is_active, city, address, cover_path)";

export const getWebsiteSessions = cache(async (): Promise<Session[]> => {
  if (!isSupabaseConfigured) return demoSessions();

  const since = new Date(Date.now() - PAST_WINDOW_DAYS * 86_400_000).toISOString();
  const client = createSupabasePublicClient();
  const fetchSessions = (columns: string) =>
    client.from("sessions").select(columns).in("status", ["published", "completed"]).gte("starts_at", since).order("starts_at").limit(500);
  const [first, { data: slots }] = await Promise.all([
    fetchSessions(SESSION_COLUMNS),
    // Sisa slot sesi mendatang (bookings tidak bisa dibaca publik → fungsi SECURITY DEFINER).
    client.rpc("public_session_slots"),
  ]);
  // Kolom book_via_kuy (migrasi 20261203010000) belum ada → muat tanpa kolom itu (= Booking via Kuyy), bukan jadwal statis.
  const { data, error } = first.error && /book_via_kuy/.test(first.error.message) ? await fetchSessions(SESSION_COLUMNS.replace(" book_via_kuy,", "")) : first;
  // Database tidak bisa dihubungi → tetap tampilkan jadwal statis, jangan halaman error.
  if (error || !data) {
    console.error("[sessions] gagal memuat dari Supabase:", error?.message);
    return contentSessions;
  }
  return toWebsiteSessions(data as unknown as Row[], slots as SlotRow[] | null);
});

/**
 * Sesi dengan visibilitas "Member" (admin › Publikasi › Visibilitas) — hanya untuk member yang login.
 * Dibaca dengan sesi login (RLS), jadi halaman publik yang di-cache tetap tanpa sesi ini. Tanpa login → [].
 */
export const getMemberOnlySessions = cache(async (): Promise<Session[]> => {
  if (!isSupabaseConfigured) return [];
  const { supabase, user } = await getMemberSession();
  if (!user) return [];
  const since = new Date(Date.now() - PAST_WINDOW_DAYS * 86_400_000).toISOString();
  const [{ data, error }, { data: slots }] = await Promise.all([
    supabase
      .from("sessions")
      .select(SESSION_COLUMNS)
      .eq("visibility", "members")
      .in("status", ["published", "completed"])
      // RLS sudah menyaring publish_at untuk member biasa; akun tim admin melihat semua → saring juga di sini.
      .or(`publish_at.is.null,publish_at.lte.${new Date().toISOString()}`)
      .gte("starts_at", since)
      .order("starts_at")
      .limit(200),
    supabase.rpc("public_session_slots"),
  ]);
  if (error || !data) {
    if (error) console.error("[sessions] gagal memuat sesi member:", error.message);
    return [];
  }
  return toWebsiteSessions(data as unknown as Row[], slots as SlotRow[] | null);
});

type SlotRow = { session_id: string; slots_left: number };

/** Baris sesi + sisa slot → Session website (venue tak terbaca, tipe asing, atau lewat "tampil sampai" disaring). */
function toWebsiteSessions(rows: Row[], slots: SlotRow[] | null): Session[] {
  const slotsLeft = new Map((slots ?? []).map((r) => [r.session_id, r.slots_left]));
  const now = Date.now();
  return rows.flatMap((s): Session[] => {
    if (!s.venues) {
      // Join venue kosong = venue tidak terbaca publik (RLS) → sesi hilang dari website; catat supaya kelihatan.
      console.warn(`[sessions] sesi ${s.slug} disembunyikan: venue tidak terbaca`);
      return [];
    }
    if (!isActivityType(s.type_slug)) return [];
    if (s.visible_until && new Date(s.visible_until).getTime() < now && new Date(s.starts_at).getTime() > now) return [];
    const city = cityOf(s.venues.city);
    const start = localParts(s.starts_at, city);
    const end = localParts(s.ends_at, city);
    return [
      {
        slug: s.slug,
        title: s.title,
        createdAt: s.created_at,
        type: s.type_slug,
        venue: { name: s.venues.name, city, address: s.venues.address ?? undefined, slug: s.venues.is_active ? s.venues.slug : undefined },
        date: start.date,
        start: start.time,
        end: end.time,
        image: s.cover_path || s.venues.cover_path || "/images/home/activity-weekly-mabar.webp",
        bookingUrl: s.kuy_booking_url || KUYY_PROFILE_URL,
        bookViaKuy: s.book_via_kuy,
        featured: s.is_featured || s.show_on_homepage,
        price: s.price,
        capacity: s.capacity,
        slotsLeft: slotsLeft.get(s.id),
        levels: s.recommended_levels ?? [],
      },
    ];
  });
}
