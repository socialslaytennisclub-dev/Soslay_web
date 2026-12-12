import "server-only";
import type { ShippingMethod } from "@/lib/checkout";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import { products as catalog } from "@/content/products";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { currentActor, type Actor } from "@/lib/supabase/actor";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { closeExpiredSessions } from "@/server/close-sessions";
import * as demo from "./demo-data";
import { getAdminSession } from "./session";
import type { BookingStatus, MemberStatus, OrderStatus, PaymentStatus, TennisLevel, Tier } from "./types";

/**
 * Satu sumber data untuk semua repo admin. Mode demo → ./demo-data. Mode live → tabel
 * Supabase dimuat sekali per request (React cache) memakai sesi admin, jadi RLS tetap berlaku.
 *
 * Skala Soslay (±500–1.500 member, puluhan ribu booking per tahun) masih nyaman dimuat
 * utuh lalu diagregasi di server. Kalau tumbuh jauh di atas itu, pindahkan agregasi ke
 * view/RPC Postgres — tanda tangan repo tidak berubah.
 */

import { DAY } from "./time";

export type DataMember = demo.DemoMember & { memberCode: string; tier?: Tier; status?: MemberStatus };
export type DataSession = demo.DemoSession & {
  /** Slug halaman publik /activity/sesi/<slug>; tanpa nilai (mode demo) → tidak ada halaman detail. */
  slug?: string;
  kuyUrl?: string | null;
  /** Toggle "Booking via Kuyy" (kolom book_via_kuy); tanpa nilai (mode demo) → true. */
  bookViaKuy?: boolean;
  /** URL foto cover dari Storage (null → foto venue). */
  coverPath?: string | null;
  visibleUntil?: Date | null;
  crew?: { name: string; role: "Host" | "Coach" | "Fotografer" }[];
  courts?: string[];
  /** Kota, tipe & foto venue dari tabel venues (List of Venue). Tanpa ini (mode demo) → content/venues. */
  venue?: { city: string; type: string; image: string };
  /** Waktu sesi dibuat di admin (untuk urutan "Baru ditambahkan"). */
  createdAt?: Date;
};
export type DataBooking = demo.DemoBooking & { source?: "website" | "kuy" | "admin"; guests?: number; checkedIn?: boolean };
export type DataOrder = demo.DemoOrder & {
  /** Nama & nomor pembeli di order (dipakai bila order tidak tertaut member — mis. order lama yang diinput admin). */
  buyer?: { name: string; phone: string };
  detail?: {
    paymentMethod: string | null;
    channel: string;
    subtotal: number;
    shippingFee: number;
    discount: number;
    grandTotal: number;
    address: string;
    courier: string | null;
    trackingNumber: string | null;
  };
  /** Order checkout website (bayar transfer): opsi kirim, bukti menunggu, jumlah tolak. */
  shop?: { method: ShippingMethod; hasPendingProof: boolean; proofAt: string | null; rejections: number };
  /** Order tanpa checkout website (mis. order lama yang diinput admin) dengan bukti transfer menunggu verifikasi. */
  proofPending?: { at: string };
};
export type MemberStats = demo.DemoMemberStats;

export type Dataset = {
  live: boolean;
  now: Date;
  members: DataMember[];
  sessions: DataSession[];
  bookings: DataBooking[];
  orders: DataOrder[];
  memberById: Map<string, DataMember>;
  sessionById: Map<string, DataSession>;
  bookingsOf: (memberId: string) => DataBooking[];
  bookingsOfSession: (sessionId: string) => DataBooking[];
  /**
   * Keterisian sesi: daftar peserta (impor Kuyy / roster, termasuk ghost member) + booking aktif yang belum
   * ada di daftar itu — satu angka untuk Activities, Overview & okupansi venue (SQL session_fill_counts).
   */
  filled: (sessionId: string) => number;
  /** Bagian keterisian dari pembeli paket trip (Tennis Escape: "x paket + y satuan"). */
  tripFilled: (sessionId: string) => number;
  ordersOf: (memberId: string) => DataOrder[];
  stats: (memberId: string) => MemberStats;
};

function groupBy<T>(rows: T[], key: (row: T) => string) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = map.get(k);
    if (list) list.push(row);
    else map.set(k, [row]);
  }
  return map;
}

function index(members: DataMember[], sessions: DataSession[], bookings: DataBooking[], orders: DataOrder[]) {
  const bookingsByMember = groupBy(bookings, (b) => b.memberId);
  const bookingsBySession = groupBy(bookings, (b) => b.sessionId);
  const ordersByMember = groupBy(orders, (o) => o.memberId);
  return {
    memberById: new Map(members.map((m) => [m.id, m])),
    sessionById: new Map(sessions.map((s) => [s.id, s])),
    bookingsByMember,
    ordersByMember,
    bookingsOf: (id: string) => bookingsByMember.get(id) ?? [],
    bookingsOfSession: (id: string) => bookingsBySession.get(id) ?? [],
    ordersOf: (id: string) => ordersByMember.get(id) ?? [],
  };
}

/** Mode demo: peserta paket = member DEMO_TRIP_BUNDLE di activity trip demo. */
function demoTripFilled() {
  const bundle = new Set(demo.DEMO_TRIP_BUNDLE.map((m) => m.id));
  const counts = new Map<string, number>();
  for (const b of demo.bookings) if (b.sessionId.startsWith(demo.DEMO_TRIP_ID) && bundle.has(b.memberId)) counts.set(b.sessionId, (counts.get(b.sessionId) ?? 0) + 1);
  return (id: string) => counts.get(id) ?? 0;
}

/** Mode demo (tanpa daftar peserta): keterisian = booking aktif. */
function activeBookingCounts(bookings: DataBooking[]) {
  const counts = new Map<string, number>();
  for (const b of bookings) if (b.status !== "cancelled" && b.status !== "waitlisted") counts.set(b.sessionId, (counts.get(b.sessionId) ?? 0) + 1);
  return (id: string) => counts.get(id) ?? 0;
}

// ── Demo ────────────────────────────────────────────────────────────────────
function buildDemoDataset(): Dataset {
  const members = demo.members.map((m) => ({ ...m, memberCode: demo.memberCode(m) }));
  const { memberById, sessionById, bookingsOf, bookingsOfSession, ordersOf } = index(members, demo.sessions, demo.bookings, demo.orders);
  return {
    live: false,
    now: demo.DEMO_NOW,
    members,
    sessions: demo.sessions,
    bookings: demo.bookings,
    orders: demo.orders,
    memberById,
    sessionById,
    bookingsOf,
    bookingsOfSession,
    filled: activeBookingCounts(demo.bookings),
    tripFilled: demoTripFilled(),
    ordersOf,
    stats: demo.memberStats,
  };
}
let demoDataset: Dataset | undefined;

// ── Live (Supabase) ─────────────────────────────────────────────────────────
/** PostgREST membatasi 1.000 baris per request → hitung dulu, lalu ambil semua halaman paralel. */
/** Keterisian semua sesi (RPC session_fill_counts, satu baris per sesi, per halaman 1000). */
export async function fetchFillCounts(client: SupabaseClient): Promise<Map<string, { filled: number; trip: number }>> {
  const PAGE = 1000;
  const counts = new Map<string, { filled: number; trip: number }>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client.rpc("session_fill_counts").order("session_id").range(from, from + PAGE - 1);
    if (error) throw new Error(`Gagal memuat keterisian sesi: ${error.message}`);
    for (const r of (data ?? []) as { session_id: string; filled: number; trip_filled: number }[]) counts.set(r.session_id, { filled: r.filled, trip: r.trip_filled });
    if ((data?.length ?? 0) < PAGE) return counts;
  }
}

/** Muat semua baris tabel per halaman 1.000. `order` default "id"; `unique` (default "id") menjamin urutan stabil antar halaman. */
async function fetchAll<T>(
  client: SupabaseClient,
  table: string,
  columns: string,
  { order = "id", unique = "id" }: { order?: string; unique?: string } = {},
): Promise<T[]> {
  const PAGE = 1000;
  // Urutan wajib unik supaya halaman paralel tidak dobel / terlewat saat nilai `order` kembar.
  const query = (withCount = false) => {
    const q = client.from(table).select(columns, withCount ? { count: "exact" } : undefined).order(order);
    return unique === order ? q : q.order(unique);
  };
  const first = await query(true).range(0, PAGE - 1);
  if (first.error) throw new Error(`Gagal memuat ${table}: ${first.error.message}`);
  const total = first.count ?? 0;
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, Math.ceil(total / PAGE) - 1) }, async (_, i) => {
      const from = (i + 1) * PAGE;
      const { data, error } = await query().range(from, from + PAGE - 1);
      if (error) throw new Error(`Gagal memuat ${table}: ${error.message}`);
      return (data ?? []) as T[];
    }),
  );
  const rows = [...((first.data ?? []) as T[]), ...rest.flat()];
  // Baris baru masuk setelah hitungan awal → halaman terakhir penuh; lanjutkan sampai halaman tidak penuh.
  for (let from = rows.length; rows.length % PAGE === 0 && rows.length > 0; from += PAGE) {
    const { data, error } = await query().range(from, from + PAGE - 1);
    if (error) throw new Error(`Gagal memuat ${table}: ${error.message}`);
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

const slugByProductName = new Map(catalog.map((p) => [p.name, p.slug]));

// Enum database → label yang dipakai UI (sama dengan data demo).
export const FREQUENCY: Record<string, string> = { rarely: "First time / Rarely", monthly: "1–2x/month", weekly: "1x/week", twice_weekly: "2–3x/week", often: "4x+/week" };
const FORMAT: Record<string, string> = { singles: "Singles", doubles: "Doubles", both: "Both" };
const HAND: Record<string, string> = { right: "Right", left: "Left", both: "Both" };
const CREW: Record<string, "Host" | "Coach" | "Fotografer"> = { host: "Host", coach: "Coach", photographer: "Fotografer" };

type ProfileRow = {
  id: string; member_code: string; full_name: string; email: string; phone: string | null; city: string | null; birth_date: string | null;
  gender: string | null; kuy_id: string | null; instagram: string | null; tier: Tier; status: MemberStatus; tennis_level: TennisLevel | null;
  play_frequency: string | null; play_format: string | null; dominant_hand: string | null; playing_since: string | null;
  looking_for: string[]; event_types: string[]; joined_at: string;
};
const PROFILE_COLUMNS =
  "id, member_code, full_name, email, phone, city, birth_date, gender, kuy_id, instagram, tier, status, tennis_level, play_frequency, play_format, dominant_hand, playing_since, looking_for, event_types, joined_at";
type StatsRow = { member_id: string; points_balance: number; points_earned: number; total_spent: number };
type SessionRow = {
  id: string; slug: string; title: string; type_slug: string; description: string | null; court_label: string | null; starts_at: string; ends_at: string;
  capacity: number; price: number; points_per_attendance: number; status: demo.SessionStatus; publish_at: string | null;
  visibility: "public" | "members" | "link"; waitlist_enabled: boolean; members_only: boolean; /** Tanpa kolom (migrasi belum dijalankan) → undefined = true. */ book_via_kuy?: boolean; show_on_homepage: boolean;
  recommended_levels: TennisLevel[]; series_id: string | null; kuy_booking_url: string | null; visible_until: string | null; cover_path: string | null; created_at: string;
  trip_id: string | null; trip_order: number | null; sold_single: boolean; single_quota: number | null;
  venues: { name: string; courts: string[]; city: string; venue_type: string | null; cover_path: string | null } | null;
  session_crew: { role: string; staff_members: { full_name: string } | null }[];
};
type BookingRow = { session_id: string; member_id: string; status: BookingStatus; payment_status: PaymentStatus; source: "website" | "kuy" | "admin"; guests: number; checked_in_at: string | null; created_at: string };
type OrderRowDb = {
  code: string; member_id: string | null; status: OrderStatus; payment_status: PaymentStatus; payment_method: string | null; channel: string;
  subtotal: number; shipping_fee: number; discount: number; total: number; shipping_address: string; courier: string | null; tracking_number: string | null;
  recipient_name: string; recipient_phone: string; placed_at: string; order_items: { product_name: string; options: { label?: string } & Record<string, string>; unit_price: number; quantity: number }[];
  shipping_method: ShippingMethod | null; proof_rejections: number; order_payment_proofs: { status: string; uploaded_at: string }[];
};

const SESSION_COLUMNS =
  "id, slug, title, type_slug, description, court_label, starts_at, ends_at, capacity, price, points_per_attendance, status, publish_at, visibility, waitlist_enabled, members_only, book_via_kuy, show_on_homepage, recommended_levels, series_id, kuy_booking_url, visible_until, cover_path, created_at, trip_id, trip_order, sold_single, single_quota, venues(name, courts, city, venue_type, cover_path), session_crew(role, staff_members(full_name))";

async function loadLive(): Promise<Dataset> {
  const client = await createSupabaseServerClient();
  const now = new Date();
  const fetchRows = () => Promise.all([
    fetchAll<ProfileRow>(client, "profiles", PROFILE_COLUMNS, { order: "joined_at" }),
    fetchAll<StatsRow>(client, "member_stats", "member_id, points_balance, points_earned, total_spent", { order: "member_id", unique: "member_id" }),
    // Kolom book_via_kuy (migrasi 20261203010000) belum ada → muat tanpa kolom itu (= Booking via Kuyy), jangan gagal.
    fetchAll<SessionRow>(client, "sessions", SESSION_COLUMNS, { order: "starts_at" }).catch((e: Error) =>
      /book_via_kuy/.test(e.message) ? fetchAll<SessionRow>(client, "sessions", SESSION_COLUMNS.replace(" book_via_kuy,", ""), { order: "starts_at" }) : Promise.reject(e),
    ),
    fetchAll<BookingRow>(client, "bookings", "session_id, member_id, status, payment_status, source, guests, checked_in_at, created_at", { order: "created_at" }),
    fetchAll<OrderRowDb>(
      client,
      "orders",
      "code, member_id, status, payment_status, payment_method, channel, subtotal, shipping_fee, discount, total, shipping_address, courier, tracking_number, recipient_name, recipient_phone, placed_at, shipping_method, proof_rejections, order_items(product_name, options, unit_price, quantity), order_payment_proofs(status, uploaded_at)",
      { order: "placed_at" },
    ),
    fetchFillCounts(client),
  ]);
  // Sesi yang lewat jeda tapi belum tertutup (cron belum jalan) ditutup paralel dengan pemuatan data —
  // biasanya tidak ada yang ditutup, jadi tidak perlu menunggu RPC ini dulu. Kalau ada yang baru
  // ditutup (status & bonus berubah), muat ulang sekali supaya data tetap benar.
  const [closed, loaded] = await Promise.all([closeExpiredSessions(client), fetchRows()]);
  const [profiles, statsRows, sessionRows, bookingRows, orderRows, fillBySession] = closed ? await fetchRows() : loaded;

  const members: DataMember[] = profiles.map((p, i) => ({
    id: p.id,
    seq: i + 1,
    memberCode: p.member_code,
    fullName: p.full_name,
    email: p.email,
    phone: p.phone ?? "",
    kuyId: p.kuy_id ?? "",
    instagram: p.instagram ?? "",
    city: p.city ?? "",
    level: p.tennis_level ?? "beginner",
    joinedAt: new Date(p.joined_at),
    birthDate: p.birth_date ?? "",
    gender: (p.gender as demo.DemoMember["gender"]) ?? "undisclosed",
    playFrequency: FREQUENCY[p.play_frequency ?? ""] ?? "",
    playFormat: FORMAT[p.play_format ?? ""] ?? "",
    hand: HAND[p.dominant_hand ?? ""] ?? "",
    playingSince: p.playing_since ?? "",
    lookingFor: p.looking_for ?? [],
    eventTypes: p.event_types ?? [],
    activity: 0,
    suspended: p.status === "suspended",
    tier: p.tier,
    status: p.status,
  }));

  const sessions: DataSession[] = sessionRows.map((s) => ({
    id: s.id,
    slug: s.slug,
    title: s.title,
    typeSlug: s.type_slug,
    description: s.description ?? "",
    venueName: s.venues?.name ?? "—",
    venue: s.venues ? { city: s.venues.city, type: s.venues.venue_type ?? "", image: s.venues.cover_path ?? "" } : undefined,
    court: s.court_label ?? "",
    courts: s.venues?.courts ?? [],
    startsAt: new Date(s.starts_at),
    endsAt: new Date(s.ends_at),
    capacity: s.capacity,
    price: s.price,
    pointsPerAttendance: s.points_per_attendance,
    status: s.status,
    publishAt: s.publish_at ? new Date(s.publish_at) : null,
    visibility: s.visibility,
    waitlistEnabled: s.waitlist_enabled,
    membersOnly: s.members_only,
    showOnHomepage: s.show_on_homepage,
    recommendedLevels: s.recommended_levels ?? [],
    repeatWeekly: Boolean(s.series_id),
    kuyUrl: s.kuy_booking_url,
    bookViaKuy: s.book_via_kuy ?? true,
    coverPath: s.cover_path,
    tripId: s.trip_id ?? undefined,
    tripOrder: s.trip_order ?? undefined,
    soldSingle: s.sold_single,
    singleQuota: s.single_quota,
    visibleUntil: s.visible_until ? new Date(s.visible_until) : null,
    createdAt: new Date(s.created_at),
    crew: s.session_crew.filter((c) => c.staff_members).map((c) => ({ name: c.staff_members!.full_name, role: CREW[c.role] ?? "Host" })),
  }));

  const bookings: DataBooking[] = bookingRows.map((b) => ({
    sessionId: b.session_id,
    memberId: b.member_id,
    status: b.status,
    payment: b.payment_status,
    createdAt: new Date(b.created_at),
    source: b.source,
    guests: b.guests,
    checkedIn: Boolean(b.checked_in_at),
  }));

  // Order tanpa member (tamu, mis. order lama yang diinput admin) ikut tampil dengan nama pembeli di order.
  const orders: DataOrder[] = orderRows
    .map((o) => {
      const pending = o.order_payment_proofs.find((p) => p.status === "pending");
      return {
      code: o.code,
      memberId: o.member_id ?? "",
      buyer: { name: o.recipient_name, phone: o.recipient_phone },
      items: o.order_items.map((it) => ({
        productSlug: slugByProductName.get(it.product_name) ?? "",
        name: it.product_name,
        variant: it.options?.label ?? Object.values(it.options ?? {}).join(", "),
        price: it.unit_price,
        quantity: it.quantity,
      })),
      // `total` di UI lama = nilai produk; ongkir & diskon ada di `detail`.
      total: o.subtotal,
      payment: o.payment_status,
      status: o.status,
      placedAt: new Date(o.placed_at),
      detail: {
        paymentMethod: o.payment_method,
        channel: o.channel,
        subtotal: o.subtotal,
        shippingFee: o.shipping_fee,
        discount: o.discount,
        grandTotal: o.total,
        address: o.shipping_address,
        courier: o.courier,
        trackingNumber: o.tracking_number,
      },
      shop: o.shipping_method
        ? {
            method: o.shipping_method,
            hasPendingProof: Boolean(pending),
            proofAt: pending?.uploaded_at ?? null,
            rejections: o.proof_rejections,
          }
        : undefined,
      proofPending: !o.shipping_method && pending ? { at: pending.uploaded_at } : undefined,
      };
    })
    .sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime());

  const { memberById, sessionById, bookingsByMember, bookingsOf, bookingsOfSession, ordersOf } = index(members, sessions, bookings, orders);
  const statsById = new Map(statsRows.map((s) => [s.member_id, s]));
  const statsCache = new Map<string, MemberStats>();

  const stats = (id: string): MemberStats => {
    const cached = statsCache.get(id);
    if (cached) return cached;
    const member = memberById.get(id);
    let sessionsAttended = 0;
    let noShows = 0;
    let hoursPlayed = 0;
    let lastPlayedAt: Date | null = null;
    for (const b of bookingsByMember.get(id) ?? []) {
      const s = sessionById.get(b.sessionId);
      if (!s) continue;
      if (b.status === "attended") {
        sessionsAttended++;
        hoursPlayed += (s.endsAt.getTime() - s.startsAt.getTime()) / 3_600_000;
        if (!lastPlayedAt || s.startsAt > lastPlayedAt) lastPlayedAt = s.startsAt;
      }
      if (b.status === "no_show") noShows++;
    }
    const row = statsById.get(id);
    // "Tidak aktif" = belum main 60 hari (kecuali member baru) — diturunkan, tidak disimpan.
    const inactive = !lastPlayedAt || now.getTime() - lastPlayedAt.getTime() > 60 * DAY;
    const isNew = member ? now.getTime() - member.joinedAt.getTime() < 30 * DAY : false;
    const status: MemberStatus = member?.status === "suspended" ? "suspended" : inactive && !isNew ? "inactive" : "active";
    const result: MemberStats = {
      sessionsAttended,
      noShows,
      hoursPlayed,
      lastPlayedAt,
      pointsEarned: Number(row?.points_earned ?? 0),
      pointsBalance: Number(row?.points_balance ?? 0),
      totalSpent: Number(row?.total_spent ?? 0),
      tier: member?.tier ?? "basic",
      status,
    };
    statsCache.set(id, result);
    return result;
  };

  return {
    live: true,
    now,
    members,
    sessions,
    bookings,
    orders,
    memberById,
    sessionById,
    bookingsOf,
    bookingsOfSession,
    filled: (id: string) => fillBySession.get(id)?.filled ?? 0,
    tripFilled: (id: string) => fillBySession.get(id)?.trip ?? 0,
    ordersOf,
    stats,
  };
}

/**
 * Cache singkat lintas request (per sesi login): pindah modul admin dalam DATASET_TTL tidak memuat
 * ulang semua member/booking/order. Dikosongkan oleh invalidateDataset() setiap admin menyimpan
 * (refreshPaths), jadi perubahan sendiri langsung terlihat. Kunci = user id admin (RLS per
 * pengguna) → paling banyak satu entri per admin.
 */
const DATASET_TTL = 20_000;
const liveCache = new Map<string, { at: number; data: Promise<Dataset> }>();

export function invalidateDataset() {
  liveCache.clear();
}

/**
 * MCP (Claude, runAsActor): tidak memakai cache lintas request — simpan lewat MCP menulis seluruh isian
 * form, jadi data basi bisa menimpa perubahan admin. Dimuat segar sekali per panggilan alat (objek Actor
 * dibuat per request), tanpa mengosongkan cache admin lain.
 */
const actorLoads = new WeakMap<Actor, Promise<Dataset>>();

async function cachedLive(): Promise<Dataset> {
  const actor = currentActor();
  if (actor) {
    let load = actorLoads.get(actor);
    if (!load) {
      load = loadLive();
      actorLoads.set(actor, load);
      load.catch(() => actorLoads.get(actor) === load && actorLoads.delete(actor));
    }
    return load;
  }
  const session = await getAdminSession();
  if (session.mode !== "live") return loadLive();
  const key = session.userId;
  const now = Date.now();
  const hit = liveCache.get(key);
  if (hit && now - hit.at < DATASET_TTL) return hit.data;
  const entry = { at: now, data: loadLive() };
  liveCache.set(key, entry);
  // Gagal → jangan simpan, tapi jangan hapus entri lebih baru yang sudah menggantikannya.
  entry.data.catch(() => liveCache.get(key) === entry && liveCache.delete(key));
  return entry.data;
}

/** Data admin untuk request ini (demo atau Supabase). */
export const getDataset = cache(async (): Promise<Dataset> => (isSupabaseConfigured ? cachedLive() : (demoDataset ??= buildDemoDataset())));

/** "Sekarang" versi admin tanpa memuat data: tanggal demo, atau jam asli saat live. */
/** Nama pembeli order: profil member bila tertaut, kalau tidak nama di order (tamu / order lama yang diinput admin). */
export const orderCustomer = (d: Pick<Dataset, "memberById">, o: DataOrder) => d.memberById.get(o.memberId)?.fullName || o.buyer?.name || "—";

export const adminNow = () => (isSupabaseConfigured ? new Date() : demo.DEMO_NOW);
