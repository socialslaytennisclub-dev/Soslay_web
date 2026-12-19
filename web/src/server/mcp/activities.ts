import "server-only";
import { wibAt, wibParts } from "@/lib/format";
import { PUBLIC_SITE_URL } from "@/lib/wa-invite";
import type { SessionInput } from "@/server/admin/actions/sessions";
import { getDataset, type DataSession } from "@/server/admin/dataset";
import { toRow } from "@/server/admin/session-rows";
import type { SessionDetail } from "@/server/admin/types";

/**
 * Bantuan MCP untuk activity yang sudah ada: cari (list_activities) & isi form edit (update_activity).
 * update_activity tidak punya jalur simpan sendiri — isian form edit admin dibentuk ulang dari getSession
 * (sama dengan SessionEditor), field yang dikirim Claude ditimpa, lalu disimpan lewat saveSession.
 */

// Data segar: panggilan MCP (runAsActor) tidak memakai cache dataset lintas request (lihat cachedLive di dataset.ts).

export const ACTIVITY_REF = "ID activity, link admin-nya (…/admin/activities/<id>), slug, atau link halaman publiknya (…/activity/sesi/<slug>)";
export const adminLink = (id: string) => `Buka di admin: ${PUBLIC_SITE_URL}/admin/activities/${id}`;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** ID activity dari ID / link admin, atau slug / link halaman publik (…/activity/sesi/<slug>). */
export async function resolveActivityId(ref: string): Promise<string | null> {
  const raw = ref.trim();
  const uuid = raw.match(UUID)?.[0];
  if (uuid) return uuid.toLowerCase();
  const last = raw.replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop() ?? "";
  if (!last) return null;
  const slug = last.toLowerCase();
  const { sessions } = await getDataset();
  // ID persis (mode demo memakai ID bukan UUID), lalu slug.
  return sessions.find((s) => s.id === last)?.id ?? sessions.find((s) => s.slug?.toLowerCase() === slug)?.id ?? null;
}

export type ActivityFilter = { date?: string; date_from?: string; date_to?: string; query?: string; limit: number };

/** Activity yang cocok, urut jadwal. Tanpa filter tanggal (dari / sampai) & teks → mulai hari ini (WIB). */
export async function findActivities(f: ActivityFilter) {
  const d = await getDataset();
  const q = f.query?.trim().toLowerCase();
  // Default "mulai hari ini" hanya tanpa filter apa pun — date_to saja = semua activity sampai tanggal itu.
  const from = f.date ?? f.date_from ?? (q || f.date_to ? undefined : wibParts(d.now).date);
  const to = f.date ?? f.date_to;
  const match = (s: DataSession) => {
    const day = wibParts(s.startsAt).date;
    if (from && day < from) return false;
    if (to && day > to) return false;
    return !q || s.title.toLowerCase().includes(q) || Boolean(s.slug?.toLowerCase().includes(q)) || s.id === q;
  };
  const hits = d.sessions.filter(match).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  return {
    total: hits.length,
    rows: hits.slice(0, f.limit).map((s) => {
      const row = toRow(d, s);
      const start = wibParts(s.startsAt);
      return {
        id: s.id,
        slug: s.slug ?? null,
        title: s.title,
        type: s.typeSlug,
        date: start.date,
        start: start.time,
        end: wibParts(s.endsAt).time,
        venue: s.venueName,
        price: s.price,
        capacity: s.capacity,
        booked: row.booked,
        status: row.displayStatus,
        bookViaKuy: s.bookViaKuy ?? true,
        kuyUrl: s.kuyUrl ?? "",
        tripActivity: Boolean(s.tripId),
      };
    }),
  };
}

/** "2026-12-20T09:00" (WIB) — format input "Tampil di website sampai" di form edit; null → "" (sampai sesi mulai). */
const wibLocal = (iso: string | null) => {
  if (!iso) return "";
  const p = wibParts(iso);
  return `${p.date}T${p.time}`;
};

/** Isian form edit admin untuk activity ini, persis seperti SessionEditor saat dibuka tanpa diubah. */
export function sessionInputFrom(s: SessionDetail): SessionInput {
  const start = wibParts(s.startsAt);
  return {
    id: s.id,
    title: s.title,
    typeSlug: s.typeSlug,
    description: s.description,
    venueName: s.venueName,
    court: s.court,
    date: start.date,
    start: start.time,
    end: wibParts(s.endsAt).time,
    price: s.price,
    capacity: s.capacity,
    points: s.pointsPerAttendance,
    levels: s.recommendedLevels,
    waitlist: s.waitlistEnabled,
    membersOnly: s.membersOnly,
    bookViaKuy: s.bookViaKuy,
    // Sama dengan SessionEditor: terjadwal tetap terjadwal, sesi yang sudah lewat disimpan sebagai published.
    status: s.displayStatus === "scheduled" ? "scheduled" : s.status === "completed" ? "published" : s.status,
    visibility: s.visibility,
    // Kosong tetap kosong (SessionEditor mengisi jam mulai sesi) — field yang tidak dikirim tidak berubah.
    visibleUntil: wibLocal(s.visibleUntil),
    homepage: s.showOnHomepage,
    kuyUrl: s.kuyUrl,
    coverPath: s.coverPath,
    repeatWeekly: false,
    crew: s.crew,
    crewMembers: s.hosts.map((h) => ({ memberId: h.memberId, role: h.role })),
    photos: { albumUrl: s.photos.albumUrl, coverPath: s.photos.coverPath, count: s.photos.count },
    play: {
      matchFormat: s.play.matchFormat,
      courtCount: s.play.courtCount,
      roundCount: s.play.roundCount,
      targetPoints: s.play.targetPoints,
      leaderboardMode: s.play.leaderboardMode,
      showLeaderboard: s.play.showLeaderboard,
      podiumBonus: s.play.podiumBonus,
    },
  };
}

/**
 * Jadwal diubah tanpa visible_until → "Tampil di website sampai" ikut bergeser sebesar selisih jam mulai
 * (nilainya absolut; tanpa ini activity yang diundur hilang dari website sebelum tanggal barunya).
 * Kosong tetap kosong (= sampai sesi mulai, ikut jadwal sendiri).
 */
export function shiftVisibleUntil(before: SessionInput, after: SessionInput): string {
  if (!before.visibleUntil) return "";
  const delta = wibAt(after.date, after.start).getTime() - wibAt(before.date, before.start).getTime();
  if (!delta) return before.visibleUntil;
  const [date, time] = before.visibleUntil.split("T");
  const p = wibParts(new Date(wibAt(date, time).getTime() + delta));
  return `${p.date}T${p.time}`;
}

const LABEL: Record<string, string> = {
  title: "Judul",
  typeSlug: "Tipe",
  description: "Deskripsi",
  venueName: "Venue",
  court: "Court",
  date: "Tanggal",
  start: "Jam mulai",
  end: "Jam selesai",
  price: "Harga",
  capacity: "Kuota",
  points: "Slay Point",
  levels: "Level",
  waitlist: "Waitlist",
  membersOnly: "Khusus member",
  bookViaKuy: "Booking via Kuyy",
  status: "Status",
  visibility: "Visibilitas",
  visibleUntil: "Tampil di website sampai",
  homepage: "Tampil di homepage",
  kuyUrl: "Link Kuy",
  "photos.albumUrl": "Link album foto",
  "photos.count": "Jumlah foto",
  "play.matchFormat": "Format pertandingan",
  "play.courtCount": "Jumlah court",
  "play.roundCount": "Jumlah ronde",
  "play.targetPoints": "Target poin",
  "play.leaderboardMode": "Leaderboard",
  "play.showLeaderboard": "Leaderboard live",
  "play.podiumBonus": "Bonus juara",
};

const show = (v: unknown): string => {
  if (v === "" || v === null || v === undefined) return "(kosong)";
  if (typeof v === "string") return v.length > 80 ? `"${v.slice(0, 77)}…" (${v.length} karakter)` : `"${v}"`;
  return JSON.stringify(v);
};

/** Baris "Field: lama → baru" untuk field yang berubah. */
export function describeChanges(before: SessionInput, after: SessionInput): string[] {
  const flat = (i: SessionInput): Record<string, unknown> => {
    const { photos, play, ...rest } = i;
    return {
      ...rest,
      "photos.albumUrl": photos.albumUrl,
      "photos.count": photos.count,
      ...Object.fromEntries(Object.entries(play).map(([k, v]) => [`play.${k}`, v])),
    };
  };
  const a = flat(before);
  const b = flat(after);
  return Object.keys(LABEL)
    .filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
    .map((k) => `- ${LABEL[k]}: ${show(a[k])} → ${show(b[k])}`);
}
