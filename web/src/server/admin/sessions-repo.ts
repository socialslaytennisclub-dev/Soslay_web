import "server-only";
import { generateLineup, usesLineup, scoreTarget, seededRandom } from "@/lib/americano";
import { lineupPlayers } from "@/lib/lineup-plan";
import { ratedLevelMap } from "@/lib/player-level";
import { sessionClosesAt } from "@/lib/session-close";
import { defaultSessionVenue, venueChoices } from "./catalog-repo";
import { getDataset, type DataSession } from "./dataset";
import { venueList } from "@/content/venues";
import { activityTypeLabels } from "./demo-data";
import { isFinished, toRow } from "./session-rows";
import { listTripDetails, tripDisplayStatus, tripSummary } from "./trips-repo";
import { DEFAULT_PLAY, loadSessionPlay, NO_PHOTOS } from "./play-repo";
import { DEFAULT_PODIUM_BONUS } from "@/lib/standings";
import { DAY } from "./time";
import type { ActivityListRow, SessionDetail, SessionParticipant, SessionSort, SessionsQuery, SessionsResult } from "./types";
import { demoAdminKudos, demoKudosTop } from "../kudos-demo";
import { loadSessionKudosAdmin } from "./session-kudos";
import { loadKudosTop } from "../member/kudos";
import type { KudosTop } from "@/lib/kudos";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadSessionReviews } from "./session-reviews";
import { loadWebPayments, type WebPaymentRow } from "./web-payments";
import { isActivityType, sessionPagePath } from "@/content/activity";
import { PAST_WINDOW_DAYS } from "@/server/public/sessions";

/**
 * Halaman detail publik hanya ada untuk sesi yang tayang (aturan getWebsiteSessions): published/completed,
 * sudah lewat jadwal publish, belum lewat "Tampil di website sampai", mulai ≤ 120 hari lalu. Selain itu → /activity.
 * (Venue nonaktif tidak dicek: website tetap menampilkan sesinya lewat venue_has_visible_session.)
 */
function previewHref(s: DataSession, now: Date): string {
  const t = now.getTime();
  const shown =
    (s.status === "published" || s.status === "completed") &&
    !(s.publishAt && s.publishAt.getTime() > t) &&
    isActivityType(s.typeSlug) &&
    // "Tampil di website sampai" hanya mengatur daftar — sesi Link tetap terbuka lewat URL-nya.
    !(s.visibility !== "link" && s.visibleUntil && s.visibleUntil.getTime() < t && s.startsAt.getTime() > t) &&
    // Jendela 120 hari hanya untuk daftar; sesi Link dibuka lewat fungsi per slug tanpa jendela.
    (s.visibility === "link" || s.startsAt.getTime() >= t - PAST_WINDOW_DAYS * DAY);
  return s.slug && shown ? sessionPagePath(s.slug) : "/activity";
}

/**
 * Data Activities (tabel sessions + session_fill). Sama seperti repo.ts: data demo sampai
 * Supabase tersambung, tanda tangan fungsi tetap.
 */

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

function inTab(s: DataSession, tab: SessionsQuery["tab"], now: Date) {
  if (tab === "completed") return isFinished(s, now);
  if (tab === "draft") return s.status === "draft";
  if (tab === "archived") return s.status === "cancelled";
  // Mendatang termasuk sesi yang sedang berjalan (sudah mulai, belum ditutup). Draft yang jadwalnya
  // lewat tetap hanya di tab Draft.
  return s.status !== "cancelled" && !isFinished(s, now) && sessionClosesAt(s.endsAt) >= now.getTime();
}

/** Mode demo tidak menyimpan waktu dibuat → anggap dibuat 3 minggu sebelum sesi. */
const createdAt = (s: DataSession) => s.createdAt ?? new Date(s.startsAt.getTime() - 21 * DAY);

type Sortable = { startsAt: number; title: string; created: number };
const SORT_KEY: Record<SessionSort, (a: Sortable, b: Sortable) => number> = {
  schedule: (a, b) => a.startsAt - b.startsAt,
  title: (a, b) => a.title.localeCompare(b.title, "id") || a.startsAt - b.startsAt,
  created: (a, b) => a.created - b.created,
};

export async function listSessions(query: SessionsQuery): Promise<SessionsResult> {
  const [d, tripDetails] = await Promise.all([getDataset(), listTripDetails()]);
  const { sessions, now } = d;
  const tab = query.tab ?? "upcoming";
  // Tab Mendatang default 30 hari ke depan; tab lain tanpa batas tanggal kecuali dipilih.
  const days = query.range && query.range !== "all" ? Number(query.range) : tab === "upcoming" && query.range !== "all" ? 30 : 0;
  const range = days ? { from: isoDay(now), to: isoDay(new Date(now.getTime() + days * DAY)) } : null;
  const q = query.q?.trim().toLowerCase();
  // Default: mendatang & draft dari jadwal terdekat; selesai & arsip dari yang terbaru.
  const sort = query.sort ?? "schedule";
  const dir = query.dir ?? (query.sort ? (sort === "title" ? "asc" : "desc") : tab === "upcoming" || tab === "draft" ? "asc" : "desc");
  const sign = dir === "asc" ? 1 : -1;

  // Activity trip tampil di bawah baris induk trip, bukan sebagai baris sendiri.
  const standalone = sessions.filter((s) => !s.tripId);
  const sessionRows = standalone
    .filter((s) => inTab(s, tab, now))
    .filter((s) => !range || (isoDay(s.startsAt) >= range.from && isoDay(s.startsAt) <= range.to))
    .filter((s) => !q || s.title.toLowerCase().includes(q) || s.venueName.toLowerCase().includes(q))
    .filter((s) => !query.type || s.typeSlug === query.type)
    .filter((s) => !query.venue || s.venueName === query.venue)
    .map((s) => ({ kind: "session" as const, session: s, startsAt: s.startsAt.getTime(), title: s.title, created: createdAt(s).getTime() }));

  // Trip: satu baris induk di tanggal mulai trip (filter Tipe "Trip" = hanya trip).
  const today = isoDay(now);
  const trips = tripDetails.map((trip) => ({ trip, display: tripDisplayStatus(trip, today) }));
  const tripInTab = (t: (typeof trips)[number], which: SessionsQuery["tab"]) =>
    which === "draft" ? t.display === "draft" : which === "archived" ? t.display === "cancelled" : which === "completed" ? t.display === "completed" : t.display === "published";
  const tripRows = trips
    .filter((t) => tripInTab(t, tab))
    .filter(({ trip }) => !range || (trip.startsOn <= range.to && trip.endsOn >= range.from))
    .filter(({ trip }) => !q || [trip.title, trip.area, ...trip.activities.flatMap((a) => [a.title, a.venueName])].some((v) => v.toLowerCase().includes(q)))
    .filter(() => !query.type || query.type === "trip")
    .filter(({ trip }) => !query.venue || trip.activities.some((a) => a.venueName === query.venue))
    .map(({ trip, display }) => ({
      kind: "trip" as const,
      item: { trip, summary: tripSummary(trip), display },
      startsAt: Date.parse(`${trip.startsOn}T00:00:00+07:00`),
      title: trip.title,
      created: Date.parse(`${trip.startsOn}T00:00:00+07:00`) - 60 * DAY,
    }));
  const sessionsOnly = query.type === "trip" ? [] : sessionRows;
  const rows = [...sessionsOnly, ...tripRows]
    .sort((a, b) => sign * SORT_KEY[sort](a, b))
    .slice(0, 60)
    .map((r): ActivityListRow => (r.kind === "session" ? { kind: "session", session: toRow(d, r.session) } : { kind: "trip", item: r.item }));

  return {
    rows,
    counts: {
      upcoming: standalone.filter((s) => inTab(s, "upcoming", now)).length + trips.filter((t) => tripInTab(t, "upcoming")).length,
      completed: standalone.filter((s) => inTab(s, "completed", now)).length + trips.filter((t) => tripInTab(t, "completed")).length,
      draft: standalone.filter((s) => s.status === "draft").length + trips.filter((t) => tripInTab(t, "draft")).length,
      archived: standalone.filter((s) => s.status === "cancelled").length + trips.filter((t) => tripInTab(t, "archived")).length,
    },
    venues: [...new Set(sessions.map((s) => s.venueName))].sort(),
    types: [...Object.entries(activityTypeLabels).map(([slug, label]) => ({ slug, label })), { slug: "trip", label: "Trip" }],
    range,
    sort,
    dir,
  };
}

/** Mode demo: line-up contoh (acak tetap per sesi), dua ronde pertama sudah berskor. */
function demoLineup(sessionId: string, participants: SessionParticipant[], play: SessionDetail["play"]): SessionDetail["matches"] {
  const rand = seededRandom([...sessionId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7));
  const players = lineupPlayers(participants).map((p) => p.id);
  const target = scoreTarget(play.matchFormat, play.targetPoints);
  const randInt = (max: number) => Math.floor(rand() * (max + 1));
  return generateLineup({ players, courts: play.courtCount, rounds: play.roundCount }, { rand, attempts: 8 }).map((m) => {
    const id = `${sessionId}-r${m.round}-c${m.court}`;
    if (m.round > 2) return { ...m, id, scoreA: null, scoreB: null };
    if (target !== null) {
      const a = randInt(target);
      return { ...m, id, scoreA: a, scoreB: target - a };
    }
    // Tanpa target (Rotating Partner): satu tim menang 6, lawannya 0–5.
    const [a, b] = rand() < 0.5 ? [6, randInt(5)] : [randInt(5), 6];
    return { ...m, id, scoreA: a, scoreB: b };
  });
}

/** Mode demo: contoh pembayaran booking website (tampil saat toggle "Booking via Kuyy" dimatikan di editor). */
function demoWebPayments(price: number, now: Date): WebPaymentRow[] {
  const t = now.getTime();
  return [
    {
      bookingId: "demo-wb-1",
      memberName: "Nadia Putri",
      memberCode: "SOS 0102 2610",
      total: price + 217,
      uniqueCode: 217,
      payDeadline: new Date(t + 20 * 3600_000).toISOString(),
      rejections: 0,
      createdAt: new Date(t - 4 * 3600_000).toISOString(),
      stage: "awaiting_verification",
      proof: { id: "demo-proof", fileName: "bukti-bca.jpg", mime: "image/jpeg", senderName: "Nadia Putri", senderBank: "BCA", amount: price + 217, transferDate: new Date(t).toISOString().slice(0, 10), note: null, uploadedAt: new Date(t - 3600_000).toISOString() },
    },
    { bookingId: "demo-wb-2", memberName: "Raka Wibowo", memberCode: "SOS 0233 2611", total: price + 58, uniqueCode: 58, payDeadline: new Date(t + 9 * 3600_000).toISOString(), rejections: 0, createdAt: new Date(t - 15 * 3600_000).toISOString(), stage: "awaiting_payment", proof: null },
    { bookingId: "demo-wb-3", memberName: "Sinta Maharani", memberCode: "SOS 0311 2611", total: price + 731, uniqueCode: 731, payDeadline: null, rejections: 0, createdAt: new Date(t - 30 * 3600_000).toISOString(), stage: "paid", proof: null },
  ];
}

const CREW_POOL = ["Rara Anindya", "Bima Pratama", "Lia Oktaviani", "Gilang Hermawan", "Putri Saraswati"];

export async function getSession(id: string): Promise<SessionDetail | null> {
  const d = await getDataset();
  const s = d.sessionById.get(id);
  if (!s) return null;
  const row = toRow(d, s);
  const fromBookings = d
    .bookingsOfSession(id)
    .filter((b) => b.status !== "cancelled" && d.memberById.has(b.memberId))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((b, i): SessionParticipant => {
      const m = d.memberById.get(b.memberId)!;
      const source = b.source ?? ((i % 5 === 1 ? "kuy" : i % 7 === 3 ? "admin" : "website") as "website" | "kuy" | "admin");
      return {
        id: m.id,
        memberId: m.id,
        name: m.fullName,
        kuyId: m.kuyId,
        memberCode: m.memberCode,
        ghostActivities: null,
        phone: m.phone,
        level: m.level,
        payment: b.payment,
        status: b.status,
        source,
        // Demo: peserta "Kuy" & tambahan admin (via Manual) memakai harga sesi — supaya form ubah pembayaran bisa dicoba.
        editablePayment: source === "kuy" ? { amount: s.price, via: "kuy" } : source === "admin" ? { amount: s.price, via: "manual" } : null,
        regNo: null,
        kuyImport: false,
        needsKuyUsername: false,
        paidOn: "",
        checkedIn: b.checkedIn ?? b.status === "attended",
        guests: b.guests ?? (i % 9 === 3 ? 1 : 0),
      };
    });
  const finished = isFinished(s, new Date());
  const client = d.live ? await createSupabaseServerClient() : null;
  const [{ play, roster, hosts, matches, photos }, ratedAll, reviewRows, kudosRows, kudosTop, webPayments] = await Promise.all([
    loadSessionPlay(s, d.live, new Map(d.bookingsOfSession(id).map((b) => [b.memberId, b.source]))),
    // Penilaian level oleh host (beta): rata-rata NTRP per member → bobot acak line-up. Dimuat paralel;
    // dipakai hanya untuk format ber-line-up (dicek di bawah).
    client ? client.rpc("session_player_levels", { p_session: s.id }).then(({ data }) => ratedLevelMap(data)) : new Map<string, number>(),
    loadSessionReviews(s.id, d.live && finished),
    loadSessionKudosAdmin(s.id, d.live && finished),
    client ? loadKudosTop(client, s.id) : new Map<string, KudosTop>(),
    d.live ? loadWebPayments(s.id, d.memberById) : demoWebPayments(s.price, d.now),
  ]);
  const ratedLevels = usesLineup(play.matchFormat) ? ratedAll : new Map<string, number>();
  const hostIds = new Set(hosts.filter((h) => h.role === "host").map((h) => h.memberId));
  const reviews = reviewRows.map((r) => ({ ...r, isHost: hostIds.has(r.memberId) }));
  // Daftar peserta (impor Kuyy) menggantikan daftar booking begitu ada; booking yang member-nya belum ada di
  // daftar itu (mis. booking website setelah impor) tetap ikut — sama dengan session_roster & session_fill_counts.
  const inRoster = new Set(roster?.map((p) => p.memberId).filter(Boolean));
  const participants = (roster ? [...roster, ...fromBookings.filter((p) => !inRoster.has(p.memberId))] : fromBookings).map((p, i) => ({
    ...p,
    kudosTop: p.memberId ? (d.live ? (kudosTop.get(p.memberId) ?? null) : demoKudosTop(i)) : null,
    ratedNtrp: p.memberId ? (ratedLevels.get(p.memberId) ?? null) : null,
  }));
  if (!d.live && usesLineup(play.matchFormat)) matches.push(...demoLineup(id, participants, play));
  const seed = Number(id.replace(/\D/g, "")) || 0;
  return {
    ...row,
    tripId: s.tripId,
    description: s.description,
    coverPath: s.coverPath ?? null,
    court: s.court,
    courts: s.courts?.length ? [...new Set([...s.courts, s.court].filter(Boolean))] : ["Court 1", "Court 2", "Court 2 & 3", "Center court"],
    pointsPerAttendance: s.pointsPerAttendance,
    visibility: s.visibility,
    publishAt: s.publishAt?.toISOString() ?? null,
    visibleUntil: s.visibleUntil?.toISOString() ?? null,
    waitlistEnabled: s.waitlistEnabled,
    membersOnly: s.membersOnly,
    bookViaKuy: s.bookViaKuy ?? true,
    previewHref: previewHref(s, d.now),
    webPayments,
    webPaymentsOpen: d.live ? webPayments.filter((r) => r.stage !== "paid").length : 0,
    showOnHomepage: s.showOnHomepage,
    recommendedLevels: s.recommendedLevels,
    repeatWeekly: s.repeatWeekly,
    // Link Kuy contoh hanya untuk mode demo; data live menampilkan apa adanya.
    kuyUrl: d.live ? (s.kuyUrl ?? "") : "",
    crew: s.crew ?? [
      { name: CREW_POOL[seed % CREW_POOL.length], role: "Host" },
      ...(s.typeSlug === "beginner-coaching" || s.typeSlug === "weekly-mabar" ? [{ name: "Bima Pratama", role: "Coach" as const }] : []),
      { name: "Lia Oktaviani", role: "Fotografer" },
    ],
    participants,
    paid: participants.filter((p) => p.payment === "paid" && p.status !== "waitlisted").length,
    checkedIn: participants.filter((p) => p.checkedIn).length,
    play,
    hosts,
    matches,
    photos,
    reviews,
    kudos: d.live ? kudosRows : finished ? demoAdminKudos(participants, s.endsAt.toISOString()) : [],
  };
}

/** Untuk form "Buat sesi": daftar venue + lapangan (tabel venues saat live). */
export async function venueOptions() {
  return venueChoices();
}

/**
 * Isi awal form "Buat sesi". Dengan `fromId` (Duplikat): salin sesi itu ke minggu berikutnya
 * sebagai draft tanpa peserta; tanpa `fromId`: sesi kosong Sabtu depan 07.00–11.00.
 */
export async function getSessionDraft(fromId?: string): Promise<SessionDetail> {
  const source = fromId ? await getSession(fromId) : null;
  const now = (await getDataset()).now.getTime();
  const WEEK = 7 * DAY;
  if (source) {
    const shift = (iso: string) => {
      let t = new Date(iso).getTime() + WEEK;
      while (t < now) t += WEEK;
      return new Date(t).toISOString();
    };
    return {
      ...source,
      id: "",
      title: `${source.title} (salinan)`,
      // Tiap event Kuyy punya link sendiri — jangan ikut tersalin ke sesi baru.
      kuyUrl: "",
      // Duplikat selalu mulai dari default "Booking via Kuyy" aktif; admin mematikannya sendiri bila perlu.
      bookViaKuy: true,
      previewHref: "/activity",
      webPayments: [],
      webPaymentsOpen: 0,
      startsAt: shift(source.startsAt),
      endsAt: shift(source.endsAt),
      status: "draft",
      displayStatus: "draft",
      publishAt: null,
      visibleUntil: null,
      booked: 0,
      waitlisted: 0,
      participants: [],
      paid: 0,
      checkedIn: 0,
      // Bonus juara ikut disalin; activity sumber dengan aturan lama (null, sebelum bonus per activity) →
      // activity baru memakai default 10 / 0 / 0.
      play: {
        ...source.play,
        podiumBonus: source.play.podiumBonus ?? [...DEFAULT_PODIUM_BONUS],
        liveStartedAt: null,
        endedAt: null,
        startedThrough: 0,
      },
      hosts: [],
      matches: [],
      photos: NO_PHOTOS,
      reviews: [],
      kudos: [],
    };
  }
  // Sabtu berikutnya 07.00 WIB (00.00 UTC).
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() + ((6 - start.getUTCDay() + 7) % 7 || 7));
  start.setUTCHours(0, 0, 0, 0);
  // Venue dari List of Venue (database) — sama dengan sumber kota & tipe di daftar Activities.
  const venue = (await defaultSessionVenue()) ?? { ...venueList[0], courts: [] as string[] };
  return {
    id: "",
    title: "",
    typeSlug: "weekly-mabar",
    typeLabel: activityTypeLabels["weekly-mabar"] ?? "Mabar Session",
    image: venue.image,
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 4 * 3600_000).toISOString(),
    venueName: venue.name,
    venueCity: venue.city,
    venueType: venue.type,
    capacity: 24,
    booked: 0,
    waitlisted: 0,
    price: 150_000,
    status: "draft",
    displayStatus: "draft",
    description: "",
    coverPath: null,
    court: venue.courts[0] ?? "Court 1",
    courts: venue.courts.length ? venue.courts : ["Court 1", "Court 2", "Court 2 & 3", "Center court"],
    pointsPerAttendance: 50,
    visibility: "public",
    publishAt: null,
    visibleUntil: null,
    waitlistEnabled: true,
    membersOnly: false,
    bookViaKuy: true,
    previewHref: "/activity",
    webPayments: [],
    webPaymentsOpen: 0,
    showOnHomepage: false,
    recommendedLevels: [],
    repeatWeekly: false,
    kuyUrl: "",
    crew: [{ name: "Rara Anindya", role: "Host" }],
    participants: [],
    paid: 0,
    checkedIn: 0,
    play: DEFAULT_PLAY,
    hosts: [],
    matches: [],
    photos: NO_PHOTOS,
    reviews: [],
    kudos: [],
  };
}

export function activityTypeOptions() {
  return Object.entries(activityTypeLabels).map(([slug, label]) => ({ slug, label }));
}

