import "server-only";
import { scoreTarget, usesLineup } from "@/lib/americano";
import { cache } from "react";
import QRCode from "qrcode";
import { memberSessions, splitSessions } from "@/content/member";
import { LEVEL_LABEL, PARTICIPANT_SOURCE_LABEL } from "@/lib/admin-labels";
import { cityOf, cityOffset, type City } from "@/lib/format";
import { currentRoundOf } from "@/lib/rounds";
import { sessionClosesAt } from "@/lib/session-close";
import { compareStandings, DEFAULT_PODIUM_BONUS, DEFAULT_REVIEW_POINTS, effectivePodiumBonus, toPodiumBonus, type PodiumBonus } from "@/lib/standings";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { TennisLevel } from "@/server/admin/types";
import { localParts } from "@/server/public/sessions";
import { closeExpiredSessions } from "@/server/close-sessions";
import type { SessionKudos } from "@/lib/kudos";
import { checkInOpensAt } from "./check-in";
import { demoKudosSection } from "../kudos-demo";
import { loadSessionKudos } from "./kudos";
import { getMyRatingQueue } from "./player-rating";
import { getMemberSession } from "./user";
import { KUYY_PROFILE_URL } from "@/lib/kuyy";
import { DEMO_HOST_NAMES, DEMO_HOST_SLUG, DEMO_HOST_TARGET, demoHostState } from "./demo-host";

/**
 * Detail sesi untuk peserta (Figma UIF-06 · Activity Detail): info sesi, e-ticket + QR,
 * info pendaftaran, daftar peserta, line-up & leaderboard. Hanya untuk member yang punya
 * booking di sesi itu. Semua dibaca dengan klien member: sesi & line-up lewat RLS, daftar peserta
 * lewat RPC `session_roster` (nama & level saja, tanpa email / HP). Tanpa Supabase → data contoh.
 */

export type DetailPhase = "upcoming" | "live" | "done";

export type DetailPerson = { id: string; name: string; level: string; source: string; me: boolean; checkedIn: boolean; /** Punya akun Soslay → dapat Slay Point. */ member: boolean; };

export type DetailMatch = {
  /** null di mode demo. */
  id: string | null;
  round: number;
  court: number;
  a: string[];
  b: string[];
  /** Id roster keempat pemain (sama dengan DetailPerson.id) — untuk hitung yang sudah hadir. */
  playerIds: string[];
  scoreA: number | null;
  scoreB: number | null;
  /** Tim member yang login di match ini (null = tidak main). */
  mySide: "a" | "b" | null;
};

/** `played` = match berskor, `total` = match yang dijadwalkan untuk pemain itu. */
export type DetailStanding = { id: string; name: string; points: number; wins: number; diff: number; played: number; total: number; me: boolean };

export type MemberSessionDetail = {
  id: string;
  slug: string;
  title: string;
  description: string;
  typeLabel: string;
  city: City;
  date: string;
  start: string;
  end: string;
  startsAt: string;
  endsAt: string;
  /** Ditutup otomatis (jam selesai + jeda 30 menit, lib/session-close) — batas check-in & fase live. */
  closesAt: string;
  /** Check-in dibuka 30 menit sebelum mulai. */
  checkInAt: string;
  phase: DetailPhase;
  venue: { name: string; address: string; mapsUrl: string | null };
  format: { label: string; /** null = tanpa target poin (Rotating Partner): skor bebas. */ targetPoints: number | null; courts: number; rounds: number; lineup: boolean; leaderboardMode: "points" | "wins"; attendancePoints: number; /** Slay Point juara 1 / 2 / 3 activity ini. */ podiumBonus: PodiumBonus };
  capacity: number;
  levels: string[];
  /** null = host yang tidak ikut main (tanpa booking) — tanpa e-ticket & info pendaftaran. */
  ticket: { code: string; qrSvg: string; holder: string; type: string; status: "registered" | "attended"; /** null = belum check-in / waktunya tidak tercatat. */ checkedInAt: string | null } | null;
  registration: { sourceLabel: string; paid: boolean; amount: number; orderId: string | null; registeredAt: string; kuyUrl: string | null; /** Booking langsung di website (bayar transfer, halaman /bayar). */ viaWeb?: boolean } | null;
  people: DetailPerson[];
  matches: DetailMatch[];
  standings: DetailStanding[];
  showLeaderboard: boolean;
  /** Ronde yang sedang dimainkan (null = belum ada line-up). */
  currentRound: number | null;
  /** Ronde yang sudah dimulai host lewat "Mulai Ronde" (Figma UIF-13). */
  startedRounds: number[];
  /** Ditunjuk sebagai host sesi ini (chip "Kamu host" + Panel Host). */
  isHost: boolean;
  /** Boleh memberi review: sesi selesai & punya booking aktif atau host sesi (sama dengan submit_session_review). */
  canReview: boolean;
  /** Member yang login punya match di line-up (bukan sekadar peserta / host). */
  plays: boolean;
  /** Host & sesi masih berjalan → boleh input / ubah skor (dicek ulang di database). */
  canScore: boolean;
  /** Host / admin sudah menekan "Mulai Activity" (sesi live sebelum jam jadwal). */
  liveStarted: boolean;
  /** Sesi diakhiri lewat "Akhiri Activity" (null = selesai karena jadwal lewat / belum selesai). */
  ended: { at: string; byMe: boolean; /** Ditutup otomatis setelah jeda (tanpa Akhiri Activity). */ auto: boolean } | null;
  /** Foto sesi dari admin (Figma S3 · tab Foto); null = belum diunggah. */
  photos: { albumUrl: string; coverUrl: string | null; count: number | null; postedAt: string | null } | null;
  /** Review milik member ini (S3-P · tab Review). */
  myReview: MyReview | null;
  /** Review semua peserta & host activity ini (session_reviews_for), terbaru di atas. */
  reviews: SessionReviewItem[];
  /** Review bisa dikirim / diubah sampai saat ini (7 hari setelah sesi). */
  reviewUntil: string;
  /** Slay Point untuk review pertama (Aturan poin → Review sesi); 0 = tidak ada poin. */
  reviewPoints: number;
  /** Host activity selesai: peserta hadir yang belum ia nilai levelnya (penilaian level beta). */
  ratePending: number;
  /** Bagian kudos (BR-23) untuk pemberi eligible setelah sesi diakhiri; null = tidak bisa memberi. */
  kudos: SessionKudos | null;
  /** Slay Point dari sesi ini untuk member yang login (hadir, bonus juara, review, kudos). */
  myPoints: { label: string; delta: number }[];
  /** Mode demo (tanpa Supabase): aksi kudos hanya lokal. */
  demo: boolean;
  /** Waktu data dibaca (ms) — patokan "sekarang" untuk tampilan (tombol Mulai Activity, kunci review). */
  fetchedAt: number;
};

export type MyReview = {
  rating: number;
  highlights: string[];
  host: number | null;
  venue: number | null;
  format: number | null;
  comment: string;
  testimonial: boolean;
  updatedAt: string;
};

/** Satu review di tab Review (nama depan saja; tanpa kontak / flag testimoni). */
export type SessionReviewItem = {
  memberId: string;
  name: string;
  isHost: boolean;
  me: boolean;
  rating: number;
  host: number | null;
  venue: number | null;
  format: number | null;
  highlights: string[];
  comment: string | null;
  at: string;
};

type ReviewRow = { member_id: string; name: string; is_host: boolean; rating: number; host_rating: number | null; venue_rating: number | null; format_rating: number | null; highlights: string[] | null; comment: string | null; updated_at: string };

const REVIEW_WINDOW_MS = 7 * 86_400_000;

const FORMAT_LABEL: Record<string, string> = {
  none: "Fun game",
  americano: "Americano Doubles",
  rotating: "Rotating Partner",
  round_robin: "Round robin",
  knockout: "Knockout",
};


type SessionRow = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  type_slug: string;
  starts_at: string;
  ends_at: string;
  status: string;
  capacity: number;
  kuy_booking_url: string | null;
  recommended_levels: TennisLevel[];
  match_format: string;
  court_count: number;
  round_count: number;
  target_points: number;
  leaderboard_mode: "points" | "wins";
  points_per_attendance: number;
  podium_bonus: number[] | null;
  show_live_leaderboard: boolean;
  live_started_at: string | null;
  ended_at: string | null;
  ended_by: string | null;
  current_round: number | null;
  started_rounds: number[] | null;
  photo_album_url: string | null;
  photo_cover_path: string | null;
  photo_count: number | null;
  photos_posted_at: string | null;
  activity_types: { label: string } | null;
  venues: { name: string; city: string; address: string | null; maps_url: string | null } | null;
};

type RosterRow = { id: string; member_id: string | null; name: string; tennis_level: TennisLevel | null; source: string; checked_in: boolean };

type MatchRow = { id: string; round_no: number; court_no: number; a1: string; a2: string; b1: string; b2: string; score_a: number | null; score_b: number | null };

/** Kode booking yang dibaca panitia: "SLY-3110-9F2A1C" (tanggal sesi + potongan id booking). */
function bookingCode(bookingId: string, date: string) {
  const [, month, day] = date.split("-");
  return `SLY-${day}${month}-${bookingId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
}

/**
 * SVG QR per isi — isinya tetap (id booking), jadi disimpan di memori server: halaman sesi live
 * dimuat ulang tiap 20 detik oleh setiap peserta. Dibatasi supaya cache tidak tumbuh tanpa batas.
 */
const QR_CACHE_LIMIT = 500;
const qrCache = new Map<string, Promise<string>>();

function qrSvg(value: string) {
  let svg = qrCache.get(value);
  if (!svg) {
    svg = QRCode.toString(value, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#0a084a", light: "#ffffff" } });
    svg.catch(() => qrCache.delete(value));
    if (qrCache.size >= QR_CACHE_LIMIT) qrCache.delete(qrCache.keys().next().value!);
    qrCache.set(value, svg);
  }
  return svg;
}

function phaseOf(s: Pick<SessionRow, "status" | "starts_at" | "ends_at" | "live_started_at" | "ended_at">, now: number): DetailPhase {
  if (s.status === "completed" || s.ended_at || sessionClosesAt(s.ends_at) < now) return "done";
  if (s.live_started_at || new Date(s.starts_at).getTime() <= now) return "live";
  return "upcoming";
}

/** Leaderboard dari skor yang sudah masuk: poin = skor tim di tiap match yang dimainkan, diff = selisih skornya. */
function standingsOf(matches: MatchRow[], names: Map<string, string>, myIds: Set<string>, mode: "points" | "wins"): DetailStanding[] {
  const table = new Map<string, DetailStanding>();
  const row = (id: string) => {
    let r = table.get(id);
    if (!r) table.set(id, (r = { id, name: names.get(id) ?? "Pemain", points: 0, wins: 0, diff: 0, played: 0, total: 0, me: myIds.has(id) }));
    return r;
  };
  for (const m of matches) {
    for (const id of [m.a1, m.a2, m.b1, m.b2]) row(id).total += 1;
    if (m.score_a === null || m.score_b === null) continue;
    for (const [team, own, other] of [
      [[m.a1, m.a2], m.score_a, m.score_b],
      [[m.b1, m.b2], m.score_b, m.score_a],
    ] as const) {
      for (const id of team) {
        const r = row(id);
        r.points += own;
        r.diff += own - other;
        r.played += 1;
        if (own > other) r.wins += 1;
      }
    }
  }
  return [...table.values()].sort((x, y) => compareStandings(x, y, mode) || x.name.localeCompare(y.name));
}

export const getMySessionDetail = cache(async (slug: string): Promise<MemberSessionDetail | null> => {
  if (!isSupabaseConfigured) return demoDetail(slug);

  const { supabase, user } = await getMemberSession();
  if (!user) return null;

  // RLS: member boleh membaca sesi yang ia ikuti / yang ia host (termasuk visibilitas Link).
  const readSession = () =>
    supabase
      .from("sessions")
      .select(
        "id, slug, title, description, type_slug, starts_at, ends_at, status, capacity, kuy_booking_url, recommended_levels, match_format, court_count, round_count, target_points, leaderboard_mode, points_per_attendance, podium_bonus, show_live_leaderboard, live_started_at, ended_at, ended_by, current_round, started_rounds, photo_album_url, photo_cover_path, photo_count, photos_posted_at, activity_types(label), venues(name, city, address, maps_url)",
      )
      .eq("slug", slug)
      .maybeSingle<SessionRow>();
  let { data: session } = await readSession();
  // Lewat jeda tapi belum tertutup (cron belum jalan) → tutup sekarang (status + bonus juara), baca ulang.
  if (session?.status === "published" && !session.ended_at && sessionClosesAt(session.ends_at) < Date.now() && (await closeExpiredSessions(supabase))) {
    ({ data: session } = await readSession());
  }
  if (!session?.venues || session.status === "draft" || session.status === "cancelled") return null;

  // Akses: punya booking aktif (peserta) atau ditunjuk sebagai host sesi ini.
  const [{ data: booking }, { data: assigned }] = await Promise.all([
    // "*": pay_deadline / unique_code (migrasi 20261203020000) ikut bila sudah ada, tanpa gagal bila belum.
    supabase.from("bookings").select("*").eq("session_id", session.id).eq("member_id", user.id).neq("status", "cancelled").maybeSingle(),
    supabase.rpc("is_assigned_host", { p_session: session.id }),
  ]);
  if (!booking && assigned !== true) return null;
  // Booking lewat alur bayar transfer di website (book_session_web: kode unik / batas bayar). Booking lama
  // berkolom default (source 'website', payment 'pending') bukan alur ini — tetap tampil seperti biasa.
  const viaWeb = !!booking && booking.source === "website" && (booking.pay_deadline != null || Number(booking.unique_code) > 0);

  // Review & Slay Point sesi hanya dipakai setelah sesi selesai (tab Hasil / Review) — sebelum itu
  // tidak di-query, karena halaman live dimuat ulang setiap host menyimpan skor / check-in.
  const fetchedAt = Date.now();
  const done = phaseOf(session, fetchedAt) === "done";
  const canReview = done && (Boolean(booking) || assigned === true);
  const [{ data: myRows }, { data: roster }, { data: matches }, { data: canScore }, qr, { data: review }, { data: ledger }, { data: reviewPoints }, { data: allReviews }, kudos, rateQueue] = await Promise.all([
    // Baris peserta milik sendiri (RLS) — untuk no. registrasi Kuyy & jumlah bayar. Bisa lebih dari
    // satu (impor Kuyy + tambahan manual admin), jadi ambil semua: yang pertama untuk data daftar.
    supabase.from("session_participants").select("id, full_name, kuy_reg_no, checked_in_at, amount").eq("session_id", session.id).eq("member_id", user.id).order("imported_at"),
    supabase.rpc("session_roster", { p_session: session.id }),
    supabase.from("session_matches").select("id, round_no, court_no, a1, a2, b1, b2, score_a, score_b").eq("session_id", session.id).order("round_no").order("court_no").returns<MatchRow[]>(),
    supabase.rpc("is_session_host", { p_session: session.id }),
    // Isi QR = id booking, supaya pemindai panitia nanti bisa langsung menandai check-in.
    booking ? qrSvg(`soslay:booking:${booking.id}`) : null,
    canReview
      ? supabase
          .from("session_reviews")
          .select("rating, highlights, host_rating, venue_rating, format_rating, comment, testimonial, updated_at")
          .eq("session_id", session.id)
          .eq("member_id", user.id)
          .maybeSingle()
      : { data: null },
    // Poin dari sesi ini: lewat booking, atau session_id (host tanpa booking: poin review).
    canReview
      ? supabase
          .from("points_ledger")
          .select("delta, reason, note, is_podium")
          .eq("member_id", user.id)
          .or(booking ? `booking_id.eq.${booking.id},session_id.eq.${session.id}` : `session_id.eq.${session.id}`)
          .order("created_at")
      : { data: [] },
    canReview ? supabase.rpc("review_bonus_points") : { data: DEFAULT_REVIEW_POINTS },
    canReview ? supabase.rpc("session_reviews_for", { p_session: session.id }) : { data: [] },
    // Kudos (BR-23): daftar penerima + kudos saya, hanya setelah sesi diakhiri.
    done ? loadSessionKudos(supabase, session.id) : null,
    // Penilaian level (beta): peserta yang belum dinilai host ini — RPC mengembalikan kosong untuk non-host.
    done && assigned === true ? getMyRatingQueue(session.id) : null,
  ]);

  // Member tampil dengan nama Soslay (RPC sudah memilih nama profil bila terhubung).
  const people: DetailPerson[] = ((roster ?? []) as RosterRow[])
    .map((p) => ({
      id: p.id,
      name: p.name,
      level: p.tennis_level ? LEVEL_LABEL[p.tennis_level] : "Level belum diisi",
      source: PARTICIPANT_SOURCE_LABEL[p.source as keyof typeof PARTICIPANT_SOURCE_LABEL] ?? "Website",
      me: p.member_id === user.id,
      checkedIn: p.checked_in,
      member: p.member_id !== null,
    }))
    .sort((x, y) => Number(y.me) - Number(x.me));

  const names = new Map(people.map((p) => [p.id, p.name]));
  const mine = myRows?.[0] ?? null;
  const myIds = new Set((myRows ?? []).map((r) => r.id as string));
  const matchRows = matches ?? [];
  const side = (m: MatchRow): DetailMatch["mySide"] => (myIds.has(m.a1) || myIds.has(m.a2) ? "a" : myIds.has(m.b1) || myIds.has(m.b2) ? "b" : null);
  const city = cityOf(session.venues.city);
  const start = localParts(session.starts_at, city);

  return {
    id: session.id,
    slug: session.slug,
    title: session.title,
    description: session.description ?? "",
    typeLabel: session.activity_types?.label ?? "Sesi",
    city,
    date: start.date,
    start: start.time,
    end: localParts(session.ends_at, city).time,
    startsAt: session.starts_at,
    endsAt: session.ends_at,
    closesAt: new Date(sessionClosesAt(session.ends_at)).toISOString(),
    checkInAt: checkInOpensAt(session.starts_at, session.live_started_at),
    phase: phaseOf(session, fetchedAt),
    venue: { name: session.venues.name, address: session.venues.address ?? session.venues.city, mapsUrl: session.venues.maps_url },
    format: {
      label: FORMAT_LABEL[session.match_format] ?? "Fun game",
      targetPoints: scoreTarget(session.match_format, session.target_points),
      courts: session.court_count,
      rounds: session.round_count,
      lineup: usesLineup(session.match_format),
      leaderboardMode: session.leaderboard_mode,
      attendancePoints: session.points_per_attendance,
      podiumBonus: effectivePodiumBonus(toPodiumBonus(session.podium_bonus)),
    },
    capacity: session.capacity,
    levels: (session.recommended_levels ?? []).map((l) => LEVEL_LABEL[l]),
    // Booking website yang menunggu transfer: tanpa e-ticket / QR / check-in mandiri sampai pembayaran
    // diverifikasi (Info Pendaftaran menampilkan tombol bayar).
    ticket:
      booking && qr && !(viaWeb && booking.payment_status !== "paid")
        ? {
            code: bookingCode(booking.id as string, start.date),
            qrSvg: qr,
            holder: people.find((p) => p.me)?.name ?? mine?.full_name ?? "Member",
            type: "Player",
            status: booking.status === "attended" || mine?.checked_in_at ? "attended" : "registered",
            checkedInAt: mine?.checked_in_at ?? booking.checked_in_at ?? null,
          }
        : null,
    registration: booking
      ? {
          sourceLabel: booking.source === "kuy" ? "Dibayar via Kuyy" : booking.source === "admin" ? "Didaftarkan admin" : "Daftar via website",
          paid: booking.payment_status === "paid",
          amount: mine?.amount || (booking.amount as number) || 0,
          orderId: mine?.kuy_reg_no && !mine.kuy_reg_no.startsWith("ROW") && !mine.kuy_reg_no.startsWith("ADM") ? mine.kuy_reg_no : null,
          registeredAt: booking.created_at as string,
          kuyUrl: viaWeb ? null : session.kuy_booking_url,
          viaWeb,
        }
      : null,
    people,
    matches: matchRows.map((m) => ({
      id: m.id,
      round: m.round_no,
      court: m.court_no,
      a: [m.a1, m.a2].map((id) => names.get(id) ?? "Pemain"),
      b: [m.b1, m.b2].map((id) => names.get(id) ?? "Pemain"),
      playerIds: [m.a1, m.a2, m.b1, m.b2],
      scoreA: m.score_a,
      scoreB: m.score_b,
      mySide: side(m),
    })),
    standings: standingsOf(matchRows, names, myIds, session.leaderboard_mode),
    showLeaderboard: session.show_live_leaderboard,
    currentRound: session.current_round ?? currentRoundOf(matchRows),
    startedRounds: session.started_rounds ?? [],
    isHost: assigned === true,
    canReview,
    plays: matchRows.some((m) => side(m) !== null),
    // Hak host berakhir saat sesi ditutup (can_run_session di database) — termasuk tutup otomatis.
    canScore: canScore === true && !done,
    liveStarted: !!session.live_started_at,
    ended: session.ended_at ? { at: session.ended_at, byMe: session.ended_by === user.id, auto: session.ended_by === null } : null,
    photos: session.photo_album_url
      ? { albumUrl: session.photo_album_url, coverUrl: session.photo_cover_path, count: session.photo_count, postedAt: session.photos_posted_at }
      : null,
    myReview: review
      ? {
          rating: review.rating as number,
          highlights: (review.highlights as string[]) ?? [],
          host: review.host_rating as number | null,
          venue: review.venue_rating as number | null,
          format: review.format_rating as number | null,
          comment: (review.comment as string | null) ?? "",
          testimonial: review.testimonial as boolean,
          updatedAt: review.updated_at as string,
        }
      : null,
    reviews: ((allReviews ?? []) as ReviewRow[]).map((r) => ({
      memberId: r.member_id,
      name: r.name,
      isHost: r.is_host,
      me: r.member_id === user.id,
      rating: r.rating,
      host: r.host_rating,
      venue: r.venue_rating,
      format: r.format_rating,
      highlights: r.highlights ?? [],
      comment: r.comment,
      at: r.updated_at,
    })),
    // Sama dengan RPC submit_session_review: 7 hari sejak diakhiri host, atau sejak ditutup otomatis.
    reviewUntil: new Date((session.ended_at ? new Date(session.ended_at).getTime() : sessionClosesAt(session.ends_at)) + REVIEW_WINDOW_MS).toISOString(),
    reviewPoints: typeof reviewPoints === "number" ? reviewPoints : DEFAULT_REVIEW_POINTS,
    fetchedAt,
    demo: false,
    ratePending: rateQueue?.filter((p) => !p.rated).length ?? 0,
    kudos,
    myPoints: ((ledger ?? []) as { delta: number; reason: string; note: string | null; is_podium: boolean }[]).map((r) => ({
      // is_podium juga menandai baris "Koreksi bonus juara" (Koreksi hasil).
      label: r.reason === "attendance" ? "Hadir" : r.is_podium ? "Bonus juara" : /^Review/.test(r.note ?? "") ? "Review" : /^Kudos/.test(r.note ?? "") ? "Kudos" : "Bonus",
      delta: r.delta,
    })),
  };
});

/** Mode demo (tanpa Supabase): detail dari sesi contoh di content/member. */
async function demoDetail(slug: string): Promise<MemberSessionDetail | null> {
  if (slug === DEMO_HOST_SLUG) return demoHostDetail();
  const s = memberSessions.find((x) => x.slug === slug);
  if (!s) return null;
  const offset = cityOffset(s.city);
  const startsAt = new Date(`${s.date}T${s.start}:00${offset}`).toISOString();
  const endsAt = new Date(`${s.date}T${s.end}:00${offset}`).toISOString();
  const now = Date.now();
  const names = ["Arya Putra Dewangga", "Kevin Wijaya", "Anitya Ayu Silfia", "Nadia Salsabila", "Yudi Sadewa", "Agatha Putri", "Ardi Nugroho", "Fadil Rahman"];
  return {
    id: s.slug,
    slug: s.slug,
    title: s.title,
    description: "Di format Americano, kamu berganti partner setiap ronde. Poin individu dihitung dari skor tim di setiap match yang kamu mainkan.",
    typeLabel: s.title,
    city: s.city,
    date: s.date,
    start: s.start,
    end: s.end,
    startsAt,
    endsAt,
    closesAt: new Date(sessionClosesAt(endsAt)).toISOString(),
    checkInAt: checkInOpensAt(startsAt, null),
    phase: s.status === "done" ? "done" : "upcoming",
    venue: { name: s.venue, address: s.city, mapsUrl: null },
    format: { label: "Americano Doubles", targetPoints: 21, courts: 2, rounds: 7, lineup: true, leaderboardMode: "points", attendancePoints: 50, podiumBonus: [...DEFAULT_PODIUM_BONUS] },
    capacity: 8,
    levels: ["Beginner", "Intermediate"],
    ticket: { code: bookingCode("9f2a1c00", s.date), qrSvg: await qrSvg(`soslay:booking:demo-${s.slug}`), holder: names[0], type: "Player", status: s.status === "done" ? "attended" : "registered", checkedInAt: null },
    registration: { sourceLabel: "Dibayar via Kuyy", paid: true, amount: 150_000, orderId: "U1", registeredAt: new Date(new Date(startsAt).getTime() - 14 * 86_400_000).toISOString(), kuyUrl: KUYY_PROFILE_URL },
    people: names.map((name, i) => ({ id: String(i), name, level: ["Intermediate", "Advanced", "Beginner"][i % 3], source: i % 2 ? "Kuy" : "Website", me: i === 0, checkedIn: s.status === "done", member: true })),
    matches: [],
    standings: [],
    showLeaderboard: true,
    currentRound: null,
    startedRounds: [],
    isHost: false,
    canReview: s.status === "done",
    plays: false,
    canScore: false,
    liveStarted: false,
    ended: null,
    photos: null,
    myReview: null,
    reviews: [],
    reviewUntil: new Date(sessionClosesAt(endsAt) + REVIEW_WINDOW_MS).toISOString(),
    reviewPoints: DEFAULT_REVIEW_POINTS,
    ratePending: 0,
    // Kudos contoh: sesi selesai terbaru seolah baru diakhiri kemarin (jendela masih terbuka), sesi lama read-only.
    kudos:
      s.status === "done"
        ? demoKudosSection(
            names.map((name, i) => ({ id: String(i), name, me: i === 0 })),
            splitSessions(memberSessions).past[0]?.slug === s.slug ? now - 86_400_000 : sessionClosesAt(endsAt),
            now,
          )
        : null,
    myPoints: [],
    demo: true,
    fetchedAt: now,
  };
}

/** Mode demo: activity live yang kamu host & ikut main (Panel Host bisa dicoba; state di demo-host.ts). */
async function demoHostDetail(): Promise<MemberSessionDetail> {
  const st = demoHostState();
  const now = Date.now();
  const startsAt = new Date(st.startedAt).toISOString();
  const endsAt = new Date(st.startedAt + 3 * 3600_000).toISOString();
  const start = localParts(startsAt, "Jakarta");
  const end = localParts(endsAt, "Jakarta");
  const names = new Map(DEMO_HOST_NAMES.map((n, i) => [String(i), n]));
  const myIds = new Set(["0"]);
  const side = (m: MatchRow): DetailMatch["mySide"] => (myIds.has(m.a1) || myIds.has(m.a2) ? "a" : myIds.has(m.b1) || myIds.has(m.b2) ? "b" : null);
  const ended = st.endedAt !== null;
  return {
    id: DEMO_HOST_SLUG,
    slug: DEMO_HOST_SLUG,
    title: "Americano Night (demo host)",
    description: "Contoh activity live untuk mencoba Panel Host: input skor, lanjut ronde, urungkan skor, akhiri activity.",
    typeLabel: "Mabar Session",
    city: "Jakarta",
    date: start.date,
    start: start.time,
    end: end.time,
    startsAt,
    endsAt,
    closesAt: new Date(sessionClosesAt(endsAt)).toISOString(),
    checkInAt: checkInOpensAt(startsAt, null),
    phase: ended ? "done" : "live",
    venue: { name: "AYANA Midplaza Jakarta", address: "Jakarta", mapsUrl: null },
    format: { label: "Americano Doubles", targetPoints: DEMO_HOST_TARGET, courts: 2, rounds: 7, lineup: true, leaderboardMode: "points", attendancePoints: 50, podiumBonus: [...DEFAULT_PODIUM_BONUS] },
    capacity: 8,
    levels: ["Beginner", "Intermediate"],
    ticket: { code: bookingCode("d3a0b0c7", start.date), qrSvg: await qrSvg("soslay:booking:demo-host"), holder: DEMO_HOST_NAMES[0], type: "Player", status: "attended", checkedInAt: startsAt },
    registration: { sourceLabel: "Dibayar via Kuyy", paid: true, amount: 150_000, orderId: "U1", registeredAt: new Date(st.startedAt - 7 * 86_400_000).toISOString(), kuyUrl: KUYY_PROFILE_URL },
    people: DEMO_HOST_NAMES.map((name, i) => ({ id: String(i), name, level: ["Intermediate", "Advanced", "Beginner"][i % 3], source: i % 2 ? "Kuy" : "Website", me: i === 0, checkedIn: true, member: true })),
    matches: st.matches.map((m) => ({
      id: m.id,
      round: m.round_no,
      court: m.court_no,
      a: [m.a1, m.a2].map((id) => names.get(id) ?? "Pemain"),
      b: [m.b1, m.b2].map((id) => names.get(id) ?? "Pemain"),
      playerIds: [m.a1, m.a2, m.b1, m.b2],
      scoreA: m.score_a,
      scoreB: m.score_b,
      mySide: side(m),
    })),
    standings: standingsOf(st.matches, names, myIds, "points"),
    showLeaderboard: true,
    currentRound: st.currentRound,
    startedRounds: [...st.startedRounds],
    isHost: true,
    canReview: false,
    plays: true,
    canScore: !ended,
    liveStarted: true,
    ended: ended ? { at: new Date(st.endedAt!).toISOString(), byMe: true, auto: false } : null,
    photos: null,
    myReview: null,
    reviews: [],
    reviewUntil: new Date(sessionClosesAt(endsAt) + REVIEW_WINDOW_MS).toISOString(),
    reviewPoints: DEFAULT_REVIEW_POINTS,
    ratePending: 0,
    kudos: null,
    myPoints: [],
    demo: true,
    fetchedAt: now,
  };
}
