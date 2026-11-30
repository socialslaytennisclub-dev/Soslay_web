import "server-only";
import { cache } from "react";
import { findProduct } from "@/content/products";
import { toMemberKudos } from "@/lib/kudos";
import { DEMO_MEMBER_KUDOS } from "../kudos-demo";
import { LEVEL_LABEL, POINTS_REASON_LABEL } from "@/lib/admin-labels";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { getDataset, orderCustomer, type DataMember, type Dataset } from "./dataset";
import { memberLedger } from "./points-repo";
import { displayStatus } from "./session-rows";
import { countSegmentsLive, listMembersLive, sidebarCountsLive } from "./member-list";
import { jakartaWeekStart, TIERS } from "./demo-data";
import { DAY, pctDelta, startOfTodayWib } from "./time";
import type {
  MemberChoice,
  MemberDetail,
  MemberForm,
  MemberNote,
  MemberListItem,
  MemberKudosSummary,
  MemberReviewList,
  MemberSpend,
  MemberSpendItem,
  MembersQuery,
  MembersResult,
  MemberActivity,
  MemberTimelineItem,
  OverviewData,
  Segment,
  PointsReason,
  TennisLevel,
  TopSpenders,
} from "./types";

/**
 * Akses data admin Members & Overview. Sumber data = getDataset(): Supabase kalau env diisi,
 * data demo kalau belum — halaman admin tidak perlu tahu bedanya.
 */

export const MEMBERS_PAGE_SIZE = 10;

function toListItem(d: Dataset, m: DataMember): MemberListItem {
  const stats = d.stats(m.id);
  return {
    id: m.id,
    memberCode: m.memberCode,
    fullName: m.fullName,
    email: m.email,
    kuyId: m.kuyId,
    instagram: m.instagram,
    city: m.city,
    level: m.level,
    tier: stats.tier,
    status: stats.status,
    joinedAt: m.joinedAt.toISOString(),
    sessionsAttended: stats.sessionsAttended,
    pointsBalance: stats.pointsBalance,
    lastPlayedAt: stats.lastPlayedAt?.toISOString() ?? null,
    lookingFor: m.lookingFor,
    eventTypes: m.eventTypes,
    playFrequency: m.playFrequency,
  };
}

const allMembers = (d: Dataset) => d.members.map((m) => toListItem(d, m));

function isNew(m: MemberListItem, now: Date) {
  return now.getTime() - new Date(m.joinedAt).getTime() < 30 * DAY;
}

function matchesTab(m: MemberListItem, tab: MembersQuery["tab"], now: Date) {
  if (tab === "active") return m.status === "active";
  if (tab === "new") return isNew(m, now);
  if (tab === "today") return new Date(m.joinedAt).getTime() >= startOfTodayWib(now).getTime();
  if (tab === "inactive") return m.status === "inactive";
  return true;
}

function applyFilters(list: MemberListItem[], query: MembersQuery, now: Date) {
  const q = query.q?.trim().toLowerCase();
  return list.filter(
    (m) =>
      matchesTab(m, query.tab, now) &&
      (!q || [m.fullName, m.email, m.kuyId, m.instagram, m.memberCode].some((v) => v.toLowerCase().includes(q))) &&
      (!query.tier || m.tier === query.tier) &&
      (!query.level || m.level === query.level) &&
      (!query.city || m.city.startsWith(query.city)) &&
      (!query.frequency || m.playFrequency === query.frequency) &&
      (!query.interest || m.lookingFor.includes(query.interest) || m.eventTypes.includes(query.interest)),
  );
}

function sortMembers(list: MemberListItem[], sort: MembersQuery["sort"] = "last_played", dir: MembersQuery["dir"] = "desc") {
  const sign = dir === "asc" ? 1 : -1;
  const key = (m: MemberListItem): string | number =>
    sort === "name" ? m.fullName : sort === "points" ? m.pointsBalance : sort === "joined" ? m.joinedAt : m.lastPlayedAt ?? "";
  return [...list].sort((a, b) => (key(a) > key(b) ? sign : key(a) < key(b) ? -sign : 0));
}

// ── Members ─────────────────────────────────────────────────────────────────
export async function listMembers(query: MembersQuery): Promise<MembersResult> {
  if (isSupabaseConfigured) return listMembersLive(query, MEMBERS_PAGE_SIZE);
  const d = await getDataset();
  const everyone = allMembers(d);
  const filtered = sortMembers(applyFilters(everyone, query, d.now), query.sort, query.dir);
  const pageCount = Math.max(1, Math.ceil(filtered.length / MEMBERS_PAGE_SIZE));
  const page = Math.min(Math.max(1, query.page ?? 1), pageCount);
  return {
    items: filtered.slice((page - 1) * MEMBERS_PAGE_SIZE, page * MEMBERS_PAGE_SIZE),
    total: filtered.length,
    page,
    pageSize: MEMBERS_PAGE_SIZE,
    pageCount,
    counts: {
      all: everyone.length,
      active: everyone.filter((m) => m.status === "active").length,
      new: everyone.filter((m) => isNew(m, d.now)).length,
      today: everyone.filter((m) => matchesTab(m, "today", d.now)).length,
      inactive: everyone.filter((m) => m.status === "inactive").length,
    },
    cities: [...new Set(everyone.map((m) => m.city).filter(Boolean))].sort(),
  };
}

/** Semua member yang lolos filter (untuk Export CSV). */
export async function exportMembers(query: MembersQuery): Promise<MemberListItem[]> {
  const d = await getDataset();
  return sortMembers(applyFilters(allMembers(d), { ...query, page: undefined }, d.now), query.sort, query.dir);
}

/** Segmen tersimpan (tabel member_segments) — filter disimpan sebagai query. */
/** Calon member: ghost member yang belum daftar (dari impor Kuyy & "Tambah member" saat email gagal). */
export type PendingMember = { id: string; name: string; email: string | null; phone: string | null };
export type PendingMembers = {
  /** Ditambahkan admin (Tambah member / tamu manual), bukan dari impor Kuyy — 50 terbaru. */
  added: PendingMember[];
  /** Jumlah seluruhnya (bisa > added.length). */
  addedTotal: number;
  /** Peserta impor Kuyy yang belum daftar — cukup jumlahnya. */
  fromKuyy: number;
  error?: string;
};

export const listPendingMembers = cache(async (): Promise<PendingMembers> => {
  if (!isSupabaseConfigured) return { added: [], addedTotal: 0, fromKuyy: 0 };
  const supabase = await createSupabaseServerClient();
  const [added, all] = await Promise.all([
    // Anti-join: ghost tanpa baris peserta dari impor Kuyy = ditambahkan admin (Tambah member saat email
    // gagal, atau tamu manual di panel peserta — source "admin").
    supabase
      .from("ghost_members")
      .select("id, full_name, email, phone, last_seen_at, session_participants!left(id)", { count: "exact" })
      .is("claimed_by", null)
      .eq("session_participants.source", "kuy")
      .is("session_participants", null)
      .order("last_seen_at", { ascending: false })
      .limit(50),
    supabase.from("ghost_members").select("id", { count: "exact", head: true }).is("claimed_by", null),
  ]);
  const error = added.error ?? all.error;
  if (error) {
    console.error(`[listPendingMembers] ${error.message}`);
    return { added: [], addedTotal: 0, fromKuyy: 0, error: error.message };
  }
  const rows = added.data ?? [];
  const addedTotal = added.count ?? rows.length;
  return {
    added: rows.map((g) => ({ id: g.id as string, name: g.full_name as string, email: g.email as string | null, phone: g.phone as string | null })),
    // Total tambahan manual (bukan hanya 50 yang dimuat) → sisanya benar-benar dari impor Kuyy.
    addedTotal,
    fromKuyy: Math.max(0, (all.count ?? 0) - addedTotal),
  };
});

export const listSegments = cache(async (): Promise<Segment[]> => {
  const defs: Omit<Segment, "count">[] = [
    { id: "gold-jakarta", name: "Gold+ di Jakarta", query: { tier: "gold", city: "Jakarta" } },
    { id: "beginner-new", name: "Beginner baru (30 hari)", query: { tab: "new", level: "beginner" } },
    { id: "inactive", name: "Belum main 60 hari", query: { tab: "inactive" } },
    { id: "trip", name: "Minat Tennis Trip", query: { interest: "Tennis Trip / Destination" } },
    { id: "dining", name: "Suka Tennis + Dining", query: { interest: "Tennis + Dining" } },
  ];
  // Segmen yang disimpan tim (member_segments) setelah segmen bawaan.
  if (isSupabaseConfigured) {
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase.from("member_segments").select("id, name, filter").order("created_at");
    for (const row of data ?? []) defs.push({ id: row.id as string, name: row.name as string, query: row.filter as MembersQuery, custom: true });
    const counts = await countSegmentsLive(defs.map((segment) => segment.query));
    return defs.map((segment, i) => ({ ...segment, count: counts[i] }));
  }
  const d = await getDataset();
  const everyone = allMembers(d);
  return defs.map((segment) => ({ ...segment, count: applyFilters(everyone, segment.query, d.now).length }));
});

const spendDate = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" });

/** Satu pembayaran dari fungsi database member_spend / member_spend_items (aturan ada di migrasi 20261124010000). */
type SpendRow = {
  member_id?: string;
  kind: MemberSpendItem["kind"];
  /** activity: id sesi · trip: id pembayaran · shop: kode order. */
  ref: string;
  title: string | null;
  payment_kind: string | null;
  at: string;
  amount: number;
};
const TRIP_PAYMENT_KIND: Record<string, string> = { dp: "DP", installment: "Cicilan", settlement: "Pelunasan" };

/** Mode demo (tanpa database): hanya order shop lunas — peserta, booking & trip demo tidak punya nominal. */
function demoSpendRows(d: Dataset): SpendRow[] {
  return d.orders
    .filter((o) => o.memberId && o.payment === "paid" && o.total > 0)
    .map((o) => ({ member_id: o.memberId, kind: "shop", ref: o.code, title: null, payment_kind: null, at: o.placedAt.toISOString(), amount: o.total }));
}

/** Baris pembayaran → kartu "Total spent": judul & keterangan dari dataset (sesi, order). */
function toMemberSpend(d: Dataset, memberId: string, rows: SpendRow[], incomplete: boolean): MemberSpend {
  const orders = new Map(d.ordersOf(memberId).map((o) => [o.code, o]));
  const items: MemberSpendItem[] = rows.map((r) => {
    if (r.kind === "activity") {
      const s = d.sessionById.get(r.ref);
      return { kind: r.kind, title: s?.title ?? r.title ?? "Activity", detail: s ? `${s.venueName} · ${spendDate.format(s.startsAt)}` : "Activity", at: r.at, amount: r.amount };
    }
    if (r.kind === "trip") {
      const detail = `${TRIP_PAYMENT_KIND[r.payment_kind ?? ""] ?? "Pembayaran"} · ${spendDate.format(new Date(r.at))}`;
      return { kind: r.kind, title: r.title ?? "Trip", detail, at: r.at, amount: r.amount };
    }
    const o = orders.get(r.ref);
    const name = o?.items[0]?.name ?? "Order shop";
    // Order tukar poin (channel 'reward'): yang dibayar hanya ongkir, bukan barangnya.
    const title = o?.detail?.channel === "reward" ? `Ongkir tukar poin · ${name}` : o && o.items.length > 1 ? `${name} +${o.items.length - 1} lainnya` : name;
    return { kind: r.kind, title, detail: `Order #${r.ref}`, at: r.at, amount: r.amount };
  });
  items.sort((a, b) => b.at.localeCompare(a.at));

  const totals = { activity: { amount: 0, count: 0 }, trip: { amount: 0, count: 0 }, shop: { amount: 0, count: 0 } };
  for (const i of items) {
    totals[i.kind].amount += i.amount;
    totals[i.kind].count++;
  }
  // Trip dihitung per paket (satu pendaftaran per trip per member), bukan per DP / cicilan.
  totals.trip.count = new Set(items.filter((i) => i.kind === "trip").map((i) => i.title)).size;
  const { activity: activities, trip: trips, shop } = totals;
  return { total: activities.amount + trips.amount + shop.amount, activities, trips, shop, items, incomplete };
}

async function loadSpend(d: Dataset, memberId: string): Promise<MemberSpend> {
  if (!d.live) return toMemberSpend(d, memberId, demoSpendRows(d).filter((r) => r.member_id === memberId), false);
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("member_spend", { p_member: memberId });
  return toMemberSpend(d, memberId, (data ?? []) as SpendRow[], Boolean(error));
}

type TopSpendRow = { member_id: string; activities: number; trips: number; shop: number; total: number; spenders: number };

/** Mode demo: peringkat dari order shop lunas (sama dengan member_spend_top di database). */
function demoTopSpend(d: Dataset): TopSpendRow[] {
  const byMember = new Map<string, number>();
  for (const r of demoSpendRows(d)) byMember.set(r.member_id!, (byMember.get(r.member_id!) ?? 0) + r.amount);
  const name = (id: string) => d.memberById.get(id)?.fullName ?? "";
  const ranked = [...byMember].filter(([id]) => d.memberById.has(id)).sort(([a, x], [b, y]) => y - x || name(a).localeCompare(name(b), "id"));
  return ranked.map(([member_id, shop]) => ({ member_id, activities: 0, trips: 0, shop, total: shop, spenders: ranked.length }));
}

/**
 * Member dengan total spent terbesar (kartu Overview) — dihitung di database (member_spend_top, aturan yang sama
 * dengan kartu "Total spent"). Security definer: staf dengan izin Members melihat angka utuh walau tanpa izin
 * Activities. Ghost member (belum punya akun) belum punya member_id, jadi belum masuk peringkat.
 */
export const getTopSpenders = cache(async (limit = 5): Promise<TopSpenders> => {
  const live = isSupabaseConfigured
    ? createSupabaseServerClient().then((supabase) => supabase.rpc("member_spend_top", { p_limit: limit }))
    : null;
  const [d, result] = await Promise.all([getDataset(), live]);
  const rows = result ? ((result.data ?? []) as TopSpendRow[]) : demoTopSpend(d).slice(0, limit);
  const members = rows.flatMap((r) => {
    const m = d.memberById.get(r.member_id);
    if (!m) return [];
    const amounts = { total: Number(r.total), activities: Number(r.activities), trips: Number(r.trips), shop: Number(r.shop) };
    return [{ id: m.id, fullName: m.fullName, memberCode: m.memberCode, ...amounts }];
  });
  return { members, spenders: rows[0]?.spenders ?? 0, incomplete: Boolean(result?.error) };
});

/**
 * Kudos member untuk admin: agregat yang diterima lewat RPC member_kudos (anonim, sama dengan kartu profil member;
 * admin Members/Activities diizinkan) + jumlah kudos aktif yang ia berikan (RLS "admin read kudos").
 */
async function loadMemberKudos(d: Dataset, memberId: string): Promise<MemberKudosSummary> {
  if (!d.live) return memberId === "m0001" ? { received: DEMO_MEMBER_KUDOS, given: 14 } : { received: toMemberKudos(null), given: 0 };
  const supabase = await createSupabaseServerClient();
  const [received, given] = await Promise.all([
    supabase.rpc("member_kudos", { p_member: memberId }),
    supabase.from("kudos").select("id", { count: "exact", head: true }).eq("giver_member_id", memberId).is("deleted_at", null),
  ]);
  return { received: received.error ? null : toMemberKudos(received.data), given: given.error ? null : (given.count ?? 0) };
}

/** Kudos member untuk tab Ringkasan detail member (dimuat hanya di tab itu). */
export async function getMemberKudos(memberId: string): Promise<MemberKudosSummary> {
  return loadMemberKudos(await getDataset(), memberId);
}

type MemberReviewRow = {
  session_id: string;
  rating: number;
  host_rating: number | null;
  venue_rating: number | null;
  format_rating: number | null;
  highlights: string[] | null;
  comment: string | null;
  testimonial: boolean;
  updated_at: string;
};

/** Batas review yang ditampilkan di tab Review detail member. */
const REVIEW_LIMIT = 50;

/**
 * Review yang pernah diberikan member, satu per activity, terbaru dulu (maks. REVIEW_LIMIT; RLS admin
 * Activities / Members). Dimuat hanya di tab Review.
 */
export async function getMemberReviews(memberId: string): Promise<MemberReviewList> {
  const d = await getDataset();
  let rows: MemberReviewRow[] = [];
  let total = 0;
  if (d.live) {
    const supabase = await createSupabaseServerClient();
    const { data, count, error } = await supabase
      .from("session_reviews")
      .select("session_id, rating, host_rating, venue_rating, format_rating, highlights, comment, testimonial, updated_at", { count: "exact" })
      .eq("member_id", memberId)
      .order("updated_at", { ascending: false })
      .limit(REVIEW_LIMIT)
      .returns<MemberReviewRow[]>();
    if (error) return { items: [], total: 0, failed: true };
    rows = data ?? [];
    total = count ?? rows.length;
  } else if (memberId === "m0001") {
    // Contoh mode demo: review di activity terakhir yang dihadiri.
    const last = d.bookingsOf(memberId).filter((b) => b.status === "attended").map((b) => d.sessionById.get(b.sessionId)).filter(Boolean).sort((a, b) => b!.startsAt.getTime() - a!.startsAt.getTime())[0];
    if (last) rows = [{ session_id: last.id, rating: 5, host_rating: 5, venue_rating: 4, format_rating: 5, highlights: ["Host ramah", "Rotasi seru"], comment: "Seru banget, ketemu partner baru. Next mau ikut lagi!", testimonial: true, updated_at: new Date(last.startsAt.getTime() + 3 * 3600_000).toISOString() }];
    total = rows.length;
  }
  const items = rows.map((r) => {
    const s = d.sessionById.get(r.session_id);
    return {
      sessionId: r.session_id,
      sessionTitle: s?.title ?? "Activity",
      venueName: s?.venueName ?? "",
      startsAt: s?.startsAt.toISOString() ?? null,
      rating: r.rating,
      host: r.host_rating,
      venue: r.venue_rating,
      format: r.format_rating,
      highlights: r.highlights ?? [],
      comment: r.comment,
      testimonial: r.testimonial,
      at: r.updated_at,
    };
  });
  return { items, total, failed: false };
}

async function loadNotes(memberId: string): Promise<MemberNote[]> {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("member_notes")
    .select("id, body, created_at, staff_members(full_name)")
    .eq("member_id", memberId)
    .order("created_at", { ascending: false });
  return (data ?? []).map((n) => ({
    id: n.id as string,
    body: n.body as string,
    at: n.created_at as string,
    author: ((n.staff_members as unknown as { full_name: string } | null)?.full_name ?? "Tim").split(" ")[0],
  }));
}

const TIMELINE_LIMIT = 30;
const POINTS_TIMELINE_LIMIT = 40;

/**
 * Satu transaksi Slay Point → baris riwayat aktivitas. Catatan ledger berbentuk "<asal> · <sesi / rincian>"
 * (mis. "Bonus juara #1 · Mabar Sore", "Review sesi · Mabar Sore") → asal jadi judul, sisanya keterangan.
 */
function pointsTimelineItem(e: { at: string; reason: PointsReason; note: string; delta: number; by: string }): MemberTimelineItem {
  // Kehadiran tercatat "Hadir di sesi · <judul>" (data lama: "Hadir di sesi") → "Hadir di <judul>" seperti tampilan Semua.
  const parts = e.reason === "attendance" ? e.note.replace(/^Hadir di sesi( · )?/, "").split(" · ") : e.note.split(" · ");
  const [head, ...rest] = parts;
  const title = e.reason === "attendance" ? (head?.trim() ? `Hadir di ${head.trim()}` : "Hadir di sesi") : head?.trim() || POINTS_REASON_LABEL[e.reason];
  const who = e.by === "Sistem" || e.by === "Check-in" ? "otomatis" : `oleh ${e.by}`;
  return {
    kind: "points",
    title,
    detail: [...rest, `Slay Point ${POINTS_REASON_LABEL[e.reason].toLowerCase()} · ${who}`].join(" · "),
    at: e.at,
    badge: pointsBadge(e.delta),
  };
}

function pointsBadge(delta: number): MemberTimelineItem["badge"] {
  return delta > 0 ? { label: `+${delta.toLocaleString("id-ID")} pts`, tone: "lime" } : { label: `−${Math.abs(delta).toLocaleString("id-ID")} pts`, tone: "pink" };
}

/**
 * Isi tab Aktivitas (hanya dimuat di tab itu).
 *  · points — transaksi Slay Point terbaru, termasuk kehadiran (nominal asli ledger).
 *  · all — riwayat member (getMember) + Slay Point selain kehadiran & belanja (keduanya sudah tampil sebagai
 *    "Hadir di …" / "Membeli …"); badge kehadiran memakai nominal ledger, bukan poin sesi saat ini.
 * failed = sebagian riwayat poin gagal dimuat (layar memberi tahu, bukan menampilkannya sebagai kosong).
 */
export async function getMemberActivity(member: MemberDetail, view: "all" | "points"): Promise<MemberActivity> {
  if (view === "points") {
    const ledger = await memberLedger(member.id, { limit: POINTS_TIMELINE_LIMIT });
    return { items: (ledger ?? []).map(pointsTimelineItem), failed: ledger === null };
  }
  const attendedSessions = member.timeline.flatMap((i) => (i.kind === "attended" && i.sessionId ? [i.sessionId] : []));
  const [other, attendance] = await Promise.all([
    memberLedger(member.id, { limit: TIMELINE_LIMIT, exclude: ["attendance", "purchase"] }),
    memberLedger(member.id, { limit: attendedSessions.length, reason: "attendance", sessionIds: attendedSessions }),
  ]);
  const earned = new Map((attendance ?? []).map((e) => [e.sessionId, e.delta]));
  const base = member.timeline.map((i) => {
    const delta = i.kind === "attended" && i.sessionId ? earned.get(i.sessionId) : undefined;
    return delta === undefined ? i : { ...i, badge: pointsBadge(delta) };
  });
  const items = [...base, ...(other ?? []).map(pointsTimelineItem)].sort((a, b) => b.at.localeCompare(a.at)).slice(0, TIMELINE_LIMIT);
  return { items, failed: other === null || attendance === null };
}

/** cache(): generateMetadata & halaman memanggilnya di request yang sama — query cukup sekali. */
export const getMember = cache(async (id: string): Promise<MemberDetail | null> => {
  const d = await getDataset();
  const member = d.memberById.get(id);
  if (!member) return null;
  const stats = d.stats(id);
  const list = toListItem(d, member);

  const memberBookings = d
    .bookingsOf(id)
    .filter((b) => d.sessionById.has(b.sessionId))
    .map((b) => ({ booking: b, session: d.sessionById.get(b.sessionId)! }))
    .sort((a, b) => b.session.startsAt.getTime() - a.session.startsAt.getTime());

  const [spend, notes] = await Promise.all([
    loadSpend(d, id),
    d.live
      ? loadNotes(id)
      : Promise.resolve<MemberNote[]>(
          id === "m0001"
            ? [{ id: "n1", author: "Rara", body: "Suka main pagi, sering bawa teman baru. Kandidat ambassador Bali trip.", at: new Date(d.now.getTime() - 16 * DAY).toISOString() }]
            : [],
        ),
  ]);

  const timeline: MemberTimelineItem[] = [];
  for (const { booking, session } of memberBookings.slice(0, TIMELINE_LIMIT)) {
    const when = `${session.venueName} · ${new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }).format(session.startsAt)}`;
    if (booking.status === "registered") {
      timeline.push({ kind: "booking", title: `Booking ${session.title}`, detail: when, at: booking.createdAt.toISOString(), badge: { label: "Terdaftar", tone: "indigo" } });
    } else if (booking.status === "attended") {
      timeline.push({ kind: "attended", title: `Hadir di ${session.title}`, detail: when, at: session.startsAt.toISOString(), badge: pointsBadge(session.pointsPerAttendance), sessionId: session.id });
    } else if (booking.status === "no_show") {
      timeline.push({ kind: "no_show", title: `Tidak hadir ${session.title}`, detail: when, at: session.startsAt.toISOString(), badge: { label: "No-show", tone: "pink" } });
    }
  }
  for (const order of d.ordersOf(id).slice(0, 3)) {
    timeline.push({
      kind: "purchase",
      title: `Membeli ${order.items[0].name}`,
      detail: `Order #${order.code} · Rp${order.total.toLocaleString("id-ID")}`,
      at: order.placedAt.toISOString(),
      badge: { label: order.payment === "paid" ? "Lunas" : "Menunggu", tone: order.payment === "paid" ? "lime" : "neutral" },
    });
  }
  if (stats.tier !== "basic") {
    const tierInfo = TIERS.find((t) => t.tier === stats.tier)!;
    timeline.push({
      kind: "tier",
      title: `Naik tier ke ${tierInfo.label}`,
      detail: `Mencapai ${tierInfo.minPoints.toLocaleString("id-ID")} Slay Point`,
      at: new Date(d.now.getTime() - 25 * DAY).toISOString(),
      badge: { label: "Tier", tone: "neutral" },
    });
  }
  timeline.sort((a, b) => b.at.localeCompare(a.at));

  const due = stats.sessionsAttended + stats.noShows;
  return {
    ...list,
    phone: member.phone,
    birthDate: member.birthDate || null,
    gender: member.gender,
    reclubId: null,
    playFormat: member.playFormat,
    hand: member.hand,
    playingSince: member.playingSince,
    hoursPlayed: Math.round(stats.hoursPlayed),
    attendanceRate: due ? Math.round((stats.sessionsAttended / due) * 100) : 0,
    spend,
    pointsEarned: stats.pointsEarned,
    timeline: timeline.slice(0, TIMELINE_LIMIT),
    bookings: memberBookings.slice(0, 8).map(({ booking, session }) => ({
      sessionTitle: session.title,
      venueName: session.venueName,
      startsAt: session.startsAt.toISOString(),
      payment: booking.payment,
      status: booking.status,
    })),
    notes,
  };
});

// ── Overview ────────────────────────────────────────────────────────────────
const weekStart = jakartaWeekStart;

const needsProcessing = (o: { status: string; payment: string }) => o.status === "processing" || (o.status === "pending" && o.payment === "paid");

/** Angka badge sidebar (dipakai layout di setiap halaman admin) — tanpa menghitung overview penuh. */
export async function getSidebarCounts() {
  if (isSupabaseConfigured) return sidebarCountsLive();
  const d = await getDataset();
  return { members: d.members.length, ordersToProcess: d.orders.filter(needsProcessing).length };
}

export async function getOverview(weeks = 12): Promise<OverviewData> {
  const d = await getDataset();
  const { bookings, sessions, orders, sessionById } = d;
  const everyone = allMembers(d);
  const now = d.now.getTime();
  const thisWeek = weekStart(d.now).getTime();
  // Awal bulan dalam WIB.
  const wibNow = new Date(now + 7 * 3600_000);
  const monthStart = Date.UTC(wibNow.getUTCFullYear(), wibNow.getUTCMonth(), 1) - 7 * 3600_000;
  const prevMonthStart = Date.UTC(wibNow.getUTCFullYear(), wibNow.getUTCMonth() - 1, 1) - 7 * 3600_000;

  // Booking per minggu (berdasarkan tanggal sesi), `weeks` minggu terakhir termasuk minggu ini.
  const weekly = new Map<number, number>();
  for (const b of bookings) {
    if (b.status === "cancelled" || b.status === "waitlisted") continue;
    const s = sessionById.get(b.sessionId);
    if (!s) continue;
    const key = weekStart(s.startsAt).getTime();
    weekly.set(key, (weekly.get(key) ?? 0) + 1);
  }
  const weeklyBookings = Array.from({ length: weeks }, (_, i) => {
    const start = thisWeek - (weeks - 1 - i) * 7 * DAY;
    return { weekStart: new Date(start).toISOString(), count: weekly.get(start) ?? 0 };
  });

  // KPI booking: booking yang DIBUAT 7 hari terakhir vs 7 hari sebelumnya (minggu berjalan
  // belum selesai, jadi membandingkan per minggu kalender akan selalu terlihat turun).
  const createdBetween = (from: number, to: number) =>
    bookings.filter((b) => b.status !== "cancelled" && b.createdAt.getTime() >= from && b.createdAt.getTime() < to).length;
  const bookingsThisWeek = createdBetween(now - 7 * DAY, now);
  const bookingsLastWeek = createdBetween(now - 14 * DAY, now - 7 * DAY);
  const sessionsThisWeek = sessions.filter((s) => s.status !== "draft" && s.status !== "cancelled" && weekStart(s.startsAt).getTime() === thisWeek);
  const capacityThisWeek = sessionsThisWeek.reduce((sum, s) => sum + s.capacity, 0);
  const bookedThisWeek = sessionsThisWeek.reduce((sum, s) => sum + Math.min(d.filled(s.id), s.capacity), 0);

  const pastBookings = (from: number, to: number) =>
    bookings.filter((b) => {
      const t = sessionById.get(b.sessionId)?.startsAt.getTime() ?? 0;
      return t >= from && t < to && (b.status === "attended" || b.status === "no_show");
    });
  const rate = (list: typeof bookings) => (list.length ? Math.round((list.filter((b) => b.status === "attended").length / list.length) * 100) : 0);
  const last30 = pastBookings(now - 30 * DAY, now);
  const prev30 = pastBookings(now - 60 * DAY, now - 30 * DAY);

  const paidIn = (from: number, to: number) => orders.filter((o) => o.payment === "paid" && o.placedAt.getTime() >= from && o.placedAt.getTime() < to);
  const salesThisMonth = paidIn(monthStart, now + DAY).reduce((s, o) => s + o.total, 0);
  // Bandingkan dengan periode yang sama di bulan lalu (hari ke-1 s/d hari ini).
  const elapsed = now - monthStart;
  const salesPrev = paidIn(prevMonthStart, prevMonthStart + elapsed).reduce((s, o) => s + o.total, 0);

  const active = everyone.filter((m) => m.status === "active").length;
  // Member aktif 30 hari lalu = pernah hadir di jendela 60 hari sebelum tanggal itu.
  const then = now - 30 * DAY;
  const activeThen = new Set(
    bookings
      .filter((b) => b.status === "attended")
      .filter((b) => {
        const t = sessionById.get(b.sessionId)?.startsAt.getTime() ?? 0;
        return t >= then - 60 * DAY && t < then;
      })
      .map((b) => b.memberId),
  ).size;

  const upcoming = sessions
    .filter((s) => s.status === "published" && s.startsAt.getTime() >= now && s.startsAt.getTime() < now + 7 * DAY)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());

  const productSales = new Map<string, { sold: number; revenue: number }>();
  for (const o of paidIn(monthStart - 30 * DAY, now + DAY)) {
    for (const item of o.items) {
      const entry = productSales.get(item.productSlug) ?? { sold: 0, revenue: 0 };
      entry.sold += item.quantity;
      entry.revenue += item.price * item.quantity;
      productSales.set(item.productSlug, entry);
    }
  }

  return {
    generatedAt: d.now.toISOString(),
    kpis: {
      activeMembers: active,
      activeMembersDelta: pctDelta(active, activeThen),
      newMembersThisMonth: everyone.filter((m) => new Date(m.joinedAt).getTime() >= monthStart).length,
      bookingsThisWeek,
      bookingsDelta: pctDelta(bookingsThisWeek, bookingsLastWeek),
      capacityFilled: capacityThisWeek ? Math.round((bookedThisWeek / capacityThisWeek) * 100) : 0,
      salesThisMonth,
      salesDelta: pctDelta(salesThisMonth, salesPrev),
      ordersThisMonth: orders.filter((o) => o.placedAt.getTime() >= monthStart).length,
      attendanceRate: rate(last30),
      attendanceDelta: Math.round((rate(last30) - rate(prev30)) * 10) / 10,
      noShowsThisWeek: pastBookings(thisWeek, now).filter((b) => b.status === "no_show").length,
    },
    weeklyBookings,
    upcomingCount: upcoming.length,
    upcomingSessions: upcoming.slice(0, 4).map((s) => {
      const booked = d.filled(s.id);
      return { id: s.id, title: s.title, venueName: s.venueName, startsAt: s.startsAt.toISOString(), capacity: s.capacity, booked, status: displayStatus(s, booked, d.now) };
    }),
    newestMembers: [...everyone].sort((a, b) => b.joinedAt.localeCompare(a.joinedAt)).slice(0, 5),
    tierDistribution: TIERS.map(({ tier }) => ({ tier, count: everyone.filter((m) => m.tier === tier && m.status !== "suspended").length })),
    levelDistribution: (Object.keys(LEVEL_LABEL) as TennisLevel[]).map((level) => ({
      level,
      count: everyone.filter((m) => m.level === level).length,
    })),
    recentOrders: orders.slice(0, 4).map((o) => ({
      code: o.code,
      customer: orderCustomer(d, o),
      items: `${o.items[0].name} ×${o.items[0].quantity}`,
      total: o.total,
      payment: o.payment,
      status: o.status,
      placedAt: o.placedAt.toISOString(),
    })),
    ordersToProcess: orders.filter(needsProcessing).length,
    topProducts: [...productSales.entries()]
      .sort((a, b) => b[1].revenue - a[1].revenue)
      .slice(0, 4)
      .flatMap(([slug, sale]) => {
        const product = findProduct(slug);
        return product ? [{ name: product.name, image: product.image, ...sale }] : [];
      }),
  };
}


/** Isi form edit member — nilai mentah dari tabel profiles (live) atau data demo. */
export async function getMemberForm(id: string): Promise<MemberForm | null> {
  const d = await getDataset();
  const member = d.memberById.get(id);
  if (!member) return null;
  const pointsBalance = d.stats(id).pointsBalance;
  if (d.live) {
    const supabase = await createSupabaseServerClient();
    const { data: p } = await supabase.from("profiles").select("*").eq("id", id).maybeSingle();
    if (!p) return null;
    return {
      id,
      fullName: p.full_name,
      email: p.email,
      phone: p.phone ?? "",
      city: p.city ?? "",
      birthDate: p.birth_date ?? "",
      gender: p.gender ?? "",
      kuyId: p.kuy_id ?? "",
      instagram: p.instagram ?? "",
      level: p.tennis_level ?? "",
      playFrequency: p.play_frequency ?? "",
      playFormat: p.play_format ?? "",
      hand: p.dominant_hand ?? "",
      playingSince: p.playing_since ?? "",
      status: p.status === "suspended" ? "suspended" : "active",
      pointsBalance,
    };
  }
  return {
    id,
    fullName: member.fullName,
    email: member.email,
    phone: member.phone,
    city: member.city,
    birthDate: member.birthDate,
    gender: member.gender,
    kuyId: member.kuyId,
    instagram: member.instagram,
    level: member.level,
    playFrequency: "",
    playFormat: "",
    hand: "",
    playingSince: member.playingSince,
    status: member.suspended ? "suspended" : "active",
    pointsBalance,
  };
}

/** Sesi mendatang yang bisa di-booking-kan untuk member (belum terdaftar). */
export async function bookableSessions(memberId: string) {
  const d = await getDataset();
  const booked = new Set(d.bookingsOf(memberId).filter((b) => b.status !== "cancelled").map((b) => b.sessionId));
  const fmt = new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
  return d.sessions
    .filter((s) => s.status === "published" && s.startsAt > d.now && !booked.has(s.id))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .slice(0, 40)
    .map((s) => ({ id: s.id, label: `${s.title} · ${s.venueName} · ${fmt.format(s.startsAt)}` }));
}

// ── Untuk modul Slay Point ──────────────────────────────────────────────────
/** Semua member yang tidak disuspend (pilihan "Catat penukaran"). */
export async function memberChoices(): Promise<MemberChoice[]> {
  const d = await getDataset();
  return allMembers(d)
    .filter((m) => m.status !== "suspended")
    .map((m) => ({ id: m.id, name: m.fullName, code: m.memberCode, tier: m.tier, balance: m.pointsBalance }))
    .sort((a, b) => a.name.localeCompare(b.name, "id"));
}

/** ID member (tidak disuspend) dalam segmen bawaan atau tersimpan — penerima bonus massal. */
export async function segmentMemberIds(segmentId: string): Promise<string[] | null> {
  const segment = (await listSegments()).find((s) => s.id === segmentId);
  if (!segment) return null;
  const d = await getDataset();
  return applyFilters(allMembers(d), segment.query, d.now)
    .filter((m) => m.status !== "suspended")
    .map((m) => m.id);
}
