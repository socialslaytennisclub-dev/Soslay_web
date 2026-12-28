import "server-only";
import { z } from "zod";
import { activityTypes } from "@/content/activity";
import { SESSION_DESCRIPTION_MAX } from "@/lib/session-limits";
import { matchVenue } from "@/lib/kuy-activity";
import { wibAt } from "@/lib/format";
import { incomeCorrectionNote } from "@/lib/kuy-participant";
import { fromWibLocal, visibleUntilFor } from "@/lib/visible-until";
import { PUBLIC_SITE_URL } from "@/lib/wa-invite";
import { importActivityRows, type ImportActivityInput } from "@/server/admin/actions/import-activity";
import { discardSessionCover, kuyCoverUrlError, setSessionCoverFromKuy, uploadKuyCover } from "@/server/admin/kuy-cover";
import { addParticipantManual, importKuyRows, lookupParticipant, participantIncome, previewKuyRows, removeParticipants, updateParticipantPayment } from "@/server/admin/actions/play";
import { findMemberByPhone, normalizeIndoPhone, searchMembers } from "@/server/admin/identity";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { localPhone, samePhone } from "@/lib/wa-invite";
import { toKuyRows, type KuyRowInput } from "@/server/admin/kuy-import";
import { getSession, venueOptions } from "@/server/admin/sessions-repo";
import { saveSession, type SessionInput } from "@/server/admin/actions/sessions";
import { ACTIVITY_REF, adminLink, describeChanges, findActivities, resolveActivityId, sessionInputFrom } from "@/server/mcp/activities";
import { FINANCE_TOOLS } from "@/server/mcp/finance";
import { LINEUP_TOOLS } from "@/server/mcp/lineup";
import { OFFICE_TOOLS } from "@/server/mcp/office";
import { participantLine, paymentChange, paymentLock, pickParticipants, removeLock } from "@/server/mcp/participants";

/**
 * Alat MCP Slay Club untuk Claude: lihat venue, preview, lalu import activity dari event Kuyy.
 * Claude membaca halaman event Kuyy & file peserta (.xlsx) sendiri, lalu mengirim isinya ke sini — aturan
 * impor sama persis dengan form Activities → Import dari Kuyy (lihat import-activity.ts).
 * Foto cover: Claude mengirim link gambar event dari halaman Kuyy, server mengunduh & meng-upload-nya (kuy-cover.ts).
 */

const COVER_URL_HINT =
  'Link gambar event dari halaman Kuyy (static.kuyy.app) — ambil dari <meta property="og:image"> (versi tanpa akhiran "_640" = resolusi penuh)';

const TYPE_SLUGS = activityTypes.map((t) => t.slug) as [string, ...string[]];

const participant = z.object({
  reg_no: z.string().trim().min(1).describe('Kolom "Registration Number" (mis. "G8") — wajib, kunci impor ulang'),
  name: z.string().describe('Kolom "Name"'),
  email: z.string().optional(),
  phone: z.string().optional().describe("Nomor HP apa adanya (+62…, 08…)"),
  instagram: z.string().optional(),
  level: z.string().optional().describe('Kolom "Tennis Leveling" apa adanya'),
  kuy_username: z.string().optional().describe('Kolom "Username"'),
  status: z.string().optional().describe('Kolom "User Status" ("going" = ikut)'),
  refunded: z.boolean().optional().describe('true bila kolom "Refund Time" terisi'),
  amount: z.number().optional().describe('Kolom "Total Transaction" (Rupiah)'),
  ticket: z.string().optional().describe('Kolom "Pass Title"'),
  ticket_price: z.number().optional().describe('Kolom "Pass Revenue"'),
  payment_method: z.string().optional().describe('Kolom "Payment Method"'),
});

const activityInput = z.object({
  title: z.string().min(1).describe("Judul event Kuyy apa adanya"),
  type: z.enum(TYPE_SLUGS).describe(`Tipe activity: ${activityTypes.map((t) => `${t.slug} = ${t.label}`).join(", ")}. Mabar → weekly-mabar; social hanya untuk padel (social/brunch tenis → match-day)`),
  venue: z.string().min(1).describe("Nama venue (dari halaman Kuyy) — dicocokkan ke daftar venue Slay Club"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Tanggal WIB, YYYY-MM-DD"),
  start: z.string().regex(/^\d{2}:\d{2}$/).describe("Jam mulai WIB, HH:MM"),
  end: z.string().regex(/^\d{2}:\d{2}$/).describe("Jam selesai WIB, HH:MM"),
  price: z.number().int().min(0).describe("Harga tiket per orang (Rupiah)"),
  capacity: z.number().int().min(1).optional().describe("Kuota peserta; kosong = jumlah peserta yang ikut (wajib diisi bila belum ada peserta)"),
  description: z.string().max(SESSION_DESCRIPTION_MAX).optional().describe(`Deskripsi event apa adanya dari Kuyy, maks. ${SESSION_DESCRIPTION_MAX} karakter`),
  kuy_url: z.string().optional().describe("Link event Kuyy"),
  status: z.enum(["published", "draft"]).optional().describe("Default published"),
  // Sesi Claude dengan daftar tool lama mengirim parameter baru sebagai teks ("0") → diubah ke angka.
  // Teks kosong / bukan angka tetap ditolak (tidak diam-diam jadi 0 poin).
  points: z
    .preprocess((v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : v), z.number().int().min(0).max(10_000))
    .optional()
    .describe("Slay Point per kehadiran; kosong = default tipe activity. 0 = peserta tidak dapat poin (mis. event yang sudah lewat lalu baru diimpor)"),
  cover_url: z.string().optional().describe(`${COVER_URL_HINT}. Dipakai sebagai foto cover activity; kosong = foto venue`),
  participants: z
    .array(participant)
    .max(500)
    .default([])
    .describe("Semua baris peserta dari file export Kuyy (.xlsx); kosong / tidak diisi = event belum ada pendaftar → activity dibuat tanpa peserta"),
});

type ActivityArgs = z.infer<typeof activityInput>;

const toRowInput = (p: z.infer<typeof participant>): KuyRowInput => ({
  regNo: p.reg_no,
  name: p.name,
  email: p.email,
  phone: p.phone,
  instagram: p.instagram,
  level: p.level,
  username: p.kuy_username,
  status: p.status,
  refunded: p.refunded,
  amount: p.amount,
  ticket: p.ticket,
  ticketPrice: p.ticket_price,
  paymentMethod: p.payment_method,
});

type PreviewRow = Extract<Awaited<ReturnType<typeof previewKuyRows>>, { ok: true }>["preview"]["rows"][number];
const previewLine = (r: PreviewRow) =>
  `- ${r.member?.name ?? r.name}: ${r.skipReason ? `DILEWATI (${r.skipReason})` : r.member ? `member ${r.member.code} (cocok via ${r.member.by})` : r.ghost ? `belum daftar, ghost lama (${r.ghost.activities} aktivitas)` : "belum daftar, ghost baru"}${r.existing && !r.skipReason ? " · sudah tercatat di sesi" : ""}${r.warnings.map((w) => `\n  Peringatan: ${w}`).join("")}`;
/** Baris ringkas jumlah peringatan; [] bila tidak ada. */
const warningCount = (rows: PreviewRow[]) => {
  const n = rows.filter((r) => r.warnings.length && !r.existing).length;
  return n ? [`${n} peserta punya peringatan: tunjukkan ke admin sebelum menyimpan (tetap boleh dilanjutkan).`] : [];
};

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
const text = (t: string, isError = false): ToolResult => ({ content: [{ type: "text", text: t }], ...(isError && { isError }) });

/** Venue Slay Club yang cocok dengan nama dari Kuyy, atau pesan daftar venue yang ada. */
async function resolveVenue(name: string): Promise<string | { error: string }> {
  const venues = await venueOptions();
  const exact = venues.find((v) => v.name.toLowerCase() === name.trim().toLowerCase());
  const hit = exact?.name ?? matchVenue(name, venues.map((v) => v.name));
  return hit ?? { error: `Venue "${name}" belum ada di Slay Club. Venue yang ada: ${venues.map((v) => v.name).join(", ")}. Tambahkan dulu di admin → Venues, atau pakai salah satu nama itu.` };
}

async function toInput(args: ActivityArgs): Promise<{ input: ImportActivityInput; rows: KuyRowInput[]; venueNote: string } | { error: string }> {
  if (!args.participants.length && !args.capacity) return { error: "Belum ada peserta — isi kuota (capacity) dari halaman Kuyy." };
  const venue = await resolveVenue(args.venue);
  if (typeof venue !== "string") return venue;
  const rows = args.participants.map(toRowInput);
  const going = toKuyRows(rows).filter((r) => !r.skipReason).length;
  return {
    rows,
    venueNote: venue.toLowerCase() === args.venue.trim().toLowerCase() ? venue : `${venue} (dari "${args.venue}")`,
    input: {
      title: args.title.trim(),
      typeSlug: args.type,
      description: args.description?.trim() ?? "",
      venueName: venue,
      date: args.date,
      start: args.start,
      end: args.end,
      price: args.price,
      capacity: Math.max(args.capacity ?? 0, going, 1),
      kuyUrl: args.kuy_url?.trim() ?? "",
      status: args.status ?? "published",
      points: args.points,
    },
  };
}

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const TIME = z.string().regex(/^\d{2}:\d{2}$/);
const LEVELS = ["beginner", "beginner_intermediate", "intermediate", "intermediate_advanced", "advanced"] as const;

const listInput = z.object({
  date: DATE.optional().describe("Tanggal activity (WIB), YYYY-MM-DD"),
  date_from: DATE.optional().describe("Mulai tanggal (WIB), YYYY-MM-DD"),
  date_to: DATE.optional().describe("Sampai tanggal (WIB), YYYY-MM-DD"),
  query: z.string().optional().describe("Potongan judul atau slug (tanpa beda huruf besar/kecil)"),
  limit: z.number().int().min(1).max(50).default(20).describe("Maks. hasil, default 20"),
});

/** Patch parsial: hanya field yang dikirim yang berubah. Nama & aturan sama dengan form edit activity admin. */
const updateInput = z.object({
  activity: z.string().min(1).describe(ACTIVITY_REF),
  dry_run: z.boolean().default(false).describe("true = tampilkan perubahan TANPA menyimpan (tunjukkan ke admin dulu)"),
  title: z.string().min(1).optional(),
  type: z.enum(TYPE_SLUGS).optional().describe(`Tipe activity: ${activityTypes.map((t) => `${t.slug} = ${t.label}`).join(", ")}`),
  description: z.string().max(SESSION_DESCRIPTION_MAX).optional().describe(`Maks. ${SESSION_DESCRIPTION_MAX} karakter; "" = kosongkan`),
  venue: z.string().min(1).optional().describe("Nama venue — dicocokkan ke daftar venue Slay Club (list_venues)"),
  court: z.string().optional().describe('Label court, mis. "Court 2"; "" = kosongkan'),
  date: DATE.optional().describe("Tanggal WIB, YYYY-MM-DD (jam tetap kecuali start/end ikut dikirim)"),
  start: TIME.optional().describe("Jam mulai WIB, HH:MM"),
  end: TIME.optional().describe("Jam selesai WIB, HH:MM"),
  price: z.number().int().min(0).optional().describe("Harga per orang (Rupiah)"),
  capacity: z.number().int().min(1).optional().describe("Kuota; tidak boleh di bawah jumlah peserta terdaftar"),
  points: z.number().int().min(0).max(10_000).optional().describe("Slay Point per kehadiran"),
  levels: z.array(z.enum(LEVELS)).optional().describe("Level yang direkomendasikan; [] = semua level"),
  waitlist: z.boolean().optional().describe("Waitlist aktif"),
  members_only: z.boolean().optional().describe("Khusus member"),
  book_via_kuy: z.boolean().optional().describe("Toggle Booking via Kuyy: true = tombol booking ke Kuyy (kuy_url), false = booking langsung di website"),
  kuy_url: z.string().optional().describe('Link event Kuyy untuk tombol Booking; "" = halaman Soslay di Kuyy'),
  status: z.enum(["draft", "published", "scheduled", "cancelled"]).optional().describe("scheduled = published, tampil di website 2 minggu sebelum sesi"),
  visibility: z.enum(["public", "members", "link"]).optional().describe("public, members = khusus member yang login, link = hanya lewat link"),
  visible_until: z
    .string()
    .regex(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})?$/)
    .optional()
    .describe('Tampil di website sampai (WIB), "YYYY-MM-DDTHH:MM"; "" = sampai sesi mulai'),
  homepage: z.boolean().optional().describe("Tampil di homepage"),
  photo_album_url: z.string().optional().describe('Link folder Google Drive album foto sesi; "" = kosongkan'),
  photo_count: z.number().int().min(0).nullable().optional().describe("Jumlah foto di album; null = kosongkan"),
  match_format: z.enum(["none", "americano", "rotating"]).optional().describe("Format pertandingan"),
  court_count: z.number().int().min(1).max(12).optional(),
  round_count: z.number().int().min(1).max(40).optional(),
  target_points: z.number().int().min(1).optional().describe("Target poin per pertandingan (americano)"),
  leaderboard_mode: z.enum(["points", "wins"]).optional(),
  show_leaderboard: z.boolean().optional().describe("Leaderboard live tampil"),
  podium_bonus: z.tuple([z.number().int().min(0), z.number().int().min(0), z.number().int().min(0)]).optional().describe("Slay Point bonus juara 1/2/3"),
});

type UpdateArgs = z.infer<typeof updateInput>;

/** Isian form edit + field yang dikirim Claude. */
async function patched(base: SessionInput, a: UpdateArgs): Promise<SessionInput | { error: string }> {
  let venueName = base.venueName;
  if (a.venue !== undefined) {
    const venue = await resolveVenue(a.venue);
    if (typeof venue !== "string") return venue;
    venueName = venue;
  }
  const pick = <T,>(v: T | undefined, fallback: T) => (v === undefined ? fallback : v);
  const next: SessionInput = {
    ...base,
    title: pick(a.title, base.title),
    typeSlug: pick(a.type, base.typeSlug),
    description: pick(a.description, base.description),
    venueName,
    court: pick(a.court, base.court),
    date: pick(a.date, base.date),
    start: pick(a.start, base.start),
    end: pick(a.end, base.end),
    price: pick(a.price, base.price),
    capacity: pick(a.capacity, base.capacity),
    points: pick(a.points, base.points),
    levels: pick(a.levels, base.levels),
    waitlist: pick(a.waitlist, base.waitlist),
    membersOnly: pick(a.members_only, base.membersOnly),
    bookViaKuy: pick(a.book_via_kuy, base.bookViaKuy),
    kuyUrl: pick(a.kuy_url, base.kuyUrl),
    status: pick(a.status, base.status),
    visibility: pick(a.visibility, base.visibility),
    homepage: pick(a.homepage, base.homepage),
    photos: { ...base.photos, albumUrl: pick(a.photo_album_url, base.photos.albumUrl), count: pick(a.photo_count, base.photos.count) },
    play: {
      ...base.play,
      matchFormat: pick(a.match_format, base.play.matchFormat),
      courtCount: pick(a.court_count, base.play.courtCount),
      roundCount: pick(a.round_count, base.play.roundCount),
      targetPoints: pick(a.target_points, base.play.targetPoints),
      leaderboardMode: pick(a.leaderboard_mode, base.play.leaderboardMode),
      showLeaderboard: pick(a.show_leaderboard, base.play.showLeaderboard),
      podiumBonus: pick<[number, number, number] | null>(a.podium_bonus, base.play.podiumBonus),
    },
  };
  // Tanggal / jam mulai diubah tanpa visible_until → ikut digeser, sama dengan form admin (pratinjau dry_run menampilkannya).
  const schedule = (i: SessionInput) => ({ start: wibAt(i.date, i.start), end: wibAt(i.date, i.end) });
  next.visibleUntil = visibleUntilFor(a.visible_until, fromWibLocal(base.visibleUntil), schedule(base), schedule(next));
  return next;
}

/** Activity dari id / slug / link (sama dengan update_activity), lengkap dengan pesertanya. */
async function loadActivity(ref: string) {
  const id = await resolveActivityId(ref);
  const session = id ? await getSession(id) : null;
  return session ?? text(`Activity "${ref}" tidak ditemukan — cari dulu dengan list_activities.`, true);
}

const addInput = z.object({
  activity: z.string().min(1).describe(ACTIVITY_REF),
  member: z.string().optional().describe("Member Slay Club: ID Soslay (SOS …), Kuy ID, Reclub ID, nomor HP, atau nama. Kosongkan untuk tamu yang belum daftar (isi full_name + phone)"),
  full_name: z.string().optional().describe("Tamu belum daftar: nama lengkap (jadi ghost member)"),
  phone: z.string().optional().describe("Tamu belum daftar: nomor HP / WhatsApp (wajib untuk tamu)"),
  email: z.string().optional().describe("Tamu belum daftar: email (opsional)"),
  dry_run: z.boolean().default(false).describe("true = cek siapa yang akan ditambahkan TANPA menyimpan"),
});

const importInput = z.object({
  activity: z.string().min(1).describe(ACTIVITY_REF),
  participants: z.array(participant).min(1).max(500).describe("Baris peserta dari file export Kuyy (.xlsx) — aturan sama dengan import XLSX di activity"),
  dry_run: z.boolean().default(false).describe("true = preview kecocokan member TANPA menyimpan (tunjukkan ke admin dulu)"),
});

const paymentInput = z.object({
  activity: z.string().min(1).describe(ACTIVITY_REF),
  participant: z.string().min(1).describe("Peserta: id dari list_participants, ID Soslay, atau nama persis"),
  amount: z.number().int().min(0).max(100_000_000).optional().describe("Nominal yang dibayar (Rupiah), mis. DP atau harga yang benar"),
  payment: z.enum(["paid", "pending"]).optional().describe("Status bayar: paid = lunas, pending = belum bayar"),
  via: z.enum(["kuy", "manual"]).optional().describe("Jalur bayar: kuy = lewat Kuyy (masuk Saldo Kuyy), manual = bayar langsung / transfer (masuk akun bayar manual, mis. BCA)"),
  name: z.string().optional().describe("Hanya tamu (belum member): ganti nama"),
  phone: z.string().optional().describe("Hanya tamu (belum member): ganti nomor HP"),
  kuy_username: z.string().optional().describe('Username Kuyy (kolom "Username"). Wajib untuk impor Kuyy lama yang username-nya kosong; selain itu jangan dikirim'),
  paid_on: DATE.optional().describe('Hanya impor Kuyy: tanggal bayar (WIB) YYYY-MM-DD, kolom "Join date" di file Kuyy. Catatan saja, Keuangan memakai tanggal activity'),
  link_member: z
    .union([z.string().min(1), z.literal(false)])
    .optional()
    .describe("Jawaban konfirmasi penautan: id member (dari pesan konfirmasi) = tautkan tamu ke akun member itu; false = tetap tamu"),
  dry_run: z.boolean().default(false).describe("true = tampilkan perubahan lama → baru TANPA menyimpan"),
});

const removeInput = z.object({
  activity: z.string().min(1).describe(ACTIVITY_REF),
  participants: z.array(z.string().min(1)).min(1).max(100).describe("Peserta yang dihapus: id dari list_participants, ID Soslay, atau nama persis"),
  confirm: z.boolean().default(false).describe("false (default) = hanya tampilkan siapa yang akan dihapus; true = hapus, HANYA setelah admin setuju"),
});

export const TOOLS = [
  {
    name: "list_venues",
    description: "Daftar venue & tipe activity di Slay Club (untuk mencocokkan venue dari halaman Kuyy).",
    schema: z.object({}),
    run: async (): Promise<ToolResult> => {
      const venues = await venueOptions();
      return text(
        `Venue:\n${venues.map((v) => `- ${v.name} (${v.city})`).join("\n")}\n\nTipe activity:\n${activityTypes.map((t) => `- ${t.slug}: ${t.label}`).join("\n")}`,
      );
    },
  },
  {
    name: "preview_activity_import",
    description:
      "Cek import activity TANPA menyimpan: venue yang dipakai, peserta yang cocok dengan member Slay Club, yang belum daftar (jadi ghost member), dan yang dilewati. Panggil ini dulu, tunjukkan hasilnya ke admin, baru import_activity setelah admin setuju.",
    schema: activityInput,
    run: async (args: ActivityArgs): Promise<ToolResult> => {
      const prepared = await toInput(args);
      if ("error" in prepared) return text(prepared.error, true);
      // Tanpa peserta → tidak ada yang dicocokkan; cek akses tetap lewat previewKuyRows bila ada baris.
      const res = prepared.rows.length ? await previewKuyRows(null, prepared.input.title, prepared.rows) : null;
      if (res && !res.ok) return text(res.error, true);
      const rows = res?.ok ? res.preview.rows : [];
      const { input } = prepared;
      return text(
        [
          `Activity: ${input.title}`,
          `Venue: ${prepared.venueNote} · ${input.date} ${input.start}–${input.end} WIB · Rp${input.price.toLocaleString("id-ID")} · kapasitas ${input.capacity} · ${input.status}`,
          `Slay Point per kehadiran: ${input.points ?? "default tipe activity"}`,
          `Foto cover: ${!args.cover_url?.trim() ? "tidak ada (pakai foto venue)" : (kuyCoverUrlError(args.cover_url) ?? "dari Kuyy (diunduh & di-upload saat import)")}`,
          !rows.length ? "Peserta: belum ada — activity dibuat tanpa peserta (tambahkan nanti lewat import XLSX di activity itu)" : `Peserta: ${rows.filter((r) => r.member && !r.skipReason).length} member, ${rows.filter((r) => !r.member && !r.skipReason).length} belum daftar, ${rows.filter((r) => r.skipReason).length} dilewati`,
          ...warningCount(rows),
          ...rows.map(previewLine),
          "",
          "Belum disimpan. Panggil import_activity dengan data yang sama untuk membuat activity.",
        ].join("\n"),
      );
    },
  },
  {
    name: "import_activity",
    description:
      "Buat activity di Slay Club + masukkan semua peserta (member dicocokkan, belum daftar jadi ghost member yang otomatis tersambung saat daftar; activity yang sudah lewat → peserta tercatat hadir & dapat Slay Point). Hanya setelah admin menyetujui hasil preview_activity_import.",
    schema: activityInput,
    run: async (args: ActivityArgs): Promise<ToolResult> => {
      const prepared = await toInput(args);
      if ("error" in prepared) return text(prepared.error, true);
      // Foto cover diunduh dulu; gagal → activity tetap dibuat tanpa cover (bisa dipasang lagi lewat set_activity_cover).
      const cover = args.cover_url?.trim() ? await uploadKuyCover(args.cover_url) : null;
      const coverPath = cover?.ok ? cover.url : null;
      // Import gagal (hasil gagal ATAU exception) → cover yang sudah di-upload dibuang lagi.
      let res: Awaited<ReturnType<typeof importActivityRows>>;
      try {
        res = await importActivityRows({ ...prepared.input, coverPath }, prepared.rows);
      } catch (e) {
        await discardSessionCover(coverPath);
        throw e;
      }
      if (!res.ok) {
        await discardSessionCover(coverPath);
        return text(res.error, true);
      }
      const coverNote = !cover ? "Foto cover: tidak ada (pakai foto venue)" : cover.ok ? "Foto cover: dipasang dari Kuyy" : `Foto cover GAGAL: ${cover.error} — activity tetap dibuat; coba lagi dengan set_activity_cover`;
      return text(`${res.message}\nVenue: ${prepared.venueNote}\n${coverNote}\nBuka di admin: ${PUBLIC_SITE_URL}/admin/activities/${res.id}`);
    },
  },
  {
    name: "set_activity_cover",
    description: "Pasang / ganti foto cover activity yang sudah ada di Slay Club dengan gambar event Kuyy (server mengunduh lalu meng-upload ke storage Slay Club).",
    schema: z.object({
      activity: z.string().min(1).describe("ID activity Slay Club, atau link admin-nya (…/admin/activities/<id>)"),
      cover_url: z.string().min(1).describe(COVER_URL_HINT),
    }),
    run: async (args: { activity: string; cover_url: string }): Promise<ToolResult> => {
      const id = args.activity.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0];
      if (!id) return text("ID activity tidak dikenali — kirim ID atau link admin activity-nya.", true);
      const res = await setSessionCoverFromKuy(id, args.cover_url);
      if (!res.ok) return text(res.error, true);
      return text(`Foto cover dipasang di "${res.title}".\nBuka di admin: ${PUBLIC_SITE_URL}/admin/activities/${id}`);
    },
  },
  {
    name: "list_activities",
    description:
      "Cari activity yang sudah ada di Slay Club (mis. hasil import_activity) berdasarkan tanggal, judul, atau slug. Mengembalikan id, slug, judul, tanggal & jam, venue, harga, kuota, peserta, status, toggle Booking via Kuyy & link Kuy. Tanpa filter = activity mulai hari ini.",
    schema: listInput,
    run: async (args: z.infer<typeof listInput>): Promise<ToolResult> => {
      const { total, rows } = await findActivities(args);
      if (!rows.length) return text("Tidak ada activity yang cocok.");
      const lines = rows.map(
        (r) =>
          `- ${r.title}\n  id: ${r.id} · slug: ${r.slug ?? "-"}\n  ${r.date} ${r.start}–${r.end} WIB · ${r.venue} · ${r.type} · Rp${r.price.toLocaleString("id-ID")} · kuota ${r.capacity} (terisi ${r.booked}) · ${r.status}\n  Booking: ${r.bookViaKuy ? `via Kuyy${r.kuyUrl ? ` (${r.kuyUrl})` : " (halaman Soslay di Kuyy)"}` : "langsung di website"}${r.tripActivity ? " · activity trip" : ""}`,
      );
      return text([`${total} activity cocok${total > rows.length ? ` (tampil ${rows.length})` : ""}:`, ...lines].join("\n"));
    },
  },
  {
    name: "update_activity",
    description:
      "Ubah activity yang sudah ada (patch parsial: field yang tidak dikirim tidak berubah). Aturan & penyimpanan sama dengan form edit activity di admin. Cari activity-nya dulu dengan list_activities, panggil dengan dry_run true untuk menunjukkan perubahan ke admin, lalu simpan setelah admin setuju. Foto cover → set_activity_cover; peserta, host & crew tidak diubah di sini.",
    schema: updateInput,
    run: async (args: UpdateArgs): Promise<ToolResult> => {
      const id = await resolveActivityId(args.activity);
      const session = id ? await getSession(id) : null;
      if (!session) return text(`Activity "${args.activity}" tidak ditemukan — cari dulu dengan list_activities.`, true);
      const before = sessionInputFrom(session);
      const after = await patched(before, args);
      if ("error" in after) return text(after.error, true);
      // Cek yang sama dengan form edit sebelum Simpan (saveSession mengecek ulang) — supaya dry run juga menolak.
      if (after.capacity < session.booked) return text(`Sudah ada ${session.booked} peserta terdaftar — kuota minimal ${session.booked}.`, true);
      if (!(wibAt(after.date, after.end) > wibAt(after.date, after.start))) return text("Jam selesai harus setelah jam mulai.", true);
      const changes = describeChanges(before, after);
      const head = `Activity: ${session.title}\nBuka di admin: ${PUBLIC_SITE_URL}/admin/activities/${session.id}`;
      if (!changes.length) return text(`${head}\nTidak ada perubahan — semua nilai sudah sama.`);
      if (args.dry_run) return text([head, "Perubahan (BELUM disimpan):", ...changes, "", "Panggil update_activity lagi tanpa dry_run untuk menyimpan."].join("\n"));
      const res = await saveSession(after);
      if (!res.ok) return text(res.error, true);
      return text([head, "Disimpan:", ...changes, res.message].join("\n"));
    },
  },
  {
    name: "list_participants",
    description: "Daftar peserta activity (member / ghost, nomor registrasi, sumber, status bayar, check-in, dan apakah bisa dihapus). Activity dicari dengan id, slug, atau link.",
    schema: z.object({ activity: z.string().min(1).describe(ACTIVITY_REF) }),
    run: async (args: { activity: string }): Promise<ToolResult> => {
      const s = await loadActivity(args.activity);
      if ("content" in s) return s;
      // Angka terisi yang sama dengan list_activities & admin (termasuk tamu yang dibawa peserta).
      const head = `${s.title} · terisi ${s.booked}/${s.capacity}${s.waitlisted ? ` + ${s.waitlisted} waitlist` : ""} · ${s.participants.length} nama di daftar\n${adminLink(s.id)}`;
      if (!s.participants.length) return text(`${head}\nBelum ada peserta.`);
      return text([head, ...s.participants.map((p) => participantLine(s, p))].join("\n"));
    },
  },
  {
    name: "add_participant",
    description:
      "Tambah satu peserta ke activity: member Slay Club (cari dengan ID Soslay / Kuy ID / nomor HP / nama) atau tamu yang belum daftar (full_name + phone → ghost member). Aturan sama dengan tombol Tambah peserta di admin: dicatat bayar Manual, nominal = harga activity, belum bayar; activity yang sudah selesai → langsung tercatat hadir. Banyak peserta dari file Kuyy → import_participants.",
    schema: addInput,
    run: async (args: z.infer<typeof addInput>): Promise<ToolResult> => {
      const s = await loadActivity(args.activity);
      if ("content" in s) return s;
      const head = `Activity: ${s.title}\n${adminLink(s.id)}`;
      const query = args.member?.trim();
      if (query) {
        const found = await lookupParticipant(s.id, query);
        if (!found.ok) return text(found.error, true);
        let member = found.result.found === "member" ? found.result.member : null;
        if (!member) {
          // Nomor HP yang bukan milik member (mis. ghost / tamu) → jalur tamu, bukan cari nama.
          // Hanya yang jelas berformat nomor HP (0… / 62… / +62…) — Kuy ID / Reclub ID angka bukan nomor HP.
          if (/^(\+?62|0)/.test(query.replace(/[\s-]/g, "")) && normalizeIndoPhone(query)) return text(`Nomor ${query} belum terdaftar sebagai member Slay Club. Kalau dia tamu / belum daftar, tambahkan dengan full_name + phone (nomor ini) — ghost member lama dengan nomor yang sama dipakai ulang.`, true);
          if (/^[\d\s-]+$/.test(query)) return text(`ID "${query}" tidak ditemukan sebagai ID Soslay / Kuy ID / Reclub ID member. Cek lagi ID-nya, atau cari dengan nama / nomor HP.`, true);
          // Bukan ID / nomor → cari nama (sama dengan saran member di admin).
          const byName = await searchMembers(query, 8);
          if (!byName.length) return text(`Member "${query}" tidak ditemukan. Kalau dia belum daftar, tambahkan sebagai tamu (full_name + phone).`, true);
          // Cocok lewat potongan nama ("Rina" → "Marina Kusuma") tidak pernah langsung disimpan: admin memilih,
          // lalu disimpan dengan ID Soslay-nya. Satu kandidat di dry run → ditampilkan seperti biasa di bawah.
          if (byName.length > 1 || !args.dry_run) {
            const options = byName.map((m) => `- ${m.fullName} · ${m.memberCode}${m.kuyId ? ` · Kuy ${m.kuyId}` : ""}`).join("\n");
            return text(`${byName.length > 1 ? `Ada ${byName.length} member yang cocok` : "Cocok lewat nama"} dengan "${query}":\n${options}\nBelum disimpan — pastikan ke admin, lalu panggil lagi dengan member = ID Soslay-nya.`, true);
          }
          member = byName[0];
        }
        if (s.participants.some((p) => p.memberId === member.id)) return text(`${member.fullName} sudah terdaftar di activity ini.`, true);
        if (args.dry_run) {
          const how = member.matchedBy === "nama" ? `cocok lewat nama — simpan dengan member = "${member.memberCode}"` : `cocok via ${member.matchedBy}`;
          return text(`${head}\nAkan ditambahkan: ${member.fullName} (${member.memberCode}, ${how}).\nBelum disimpan — panggil lagi tanpa dry_run.`);
        }
        const res = await addParticipantManual(s.id, { memberId: member.id });
        return res.ok ? text(`${head}\n${res.message}`) : text(res.error, true);
      }
      const fullName = args.full_name?.trim() ?? "";
      if (!fullName || !args.phone?.trim()) return text("Isi member (ID Soslay / Kuy ID / nomor HP / nama), atau full_name + phone untuk tamu yang belum daftar.", true);
      if (args.dry_run) return text(`${head}\nAkan ditambahkan: ${fullName} (${args.phone.trim()}) sebagai tamu / ghost member — kalau nomor HP-nya ternyata terdaftar, dicatat sebagai member itu.\nBelum disimpan — panggil lagi tanpa dry_run.`);
      const res = await addParticipantManual(s.id, { fullName, phone: args.phone, email: args.email ?? "" });
      return res.ok ? text(`${head}\n${res.message}`) : text(res.error, true);
    },
  },
  {
    name: "import_participants",
    description:
      "Tambah / perbarui banyak peserta activity yang sudah ada dari daftar Kuyy (sama dengan Import XLSX dari Kuy di activity: dicocokkan ke member, belum daftar jadi ghost member, impor ulang memperbarui per nomor registrasi). Panggil dengan dry_run true dulu dan tunjukkan hasilnya ke admin, termasuk peringatan username Kuyy kosong & peserta yang mungkin dobel.",
    schema: importInput,
    run: async (args: z.infer<typeof importInput>): Promise<ToolResult> => {
      const s = await loadActivity(args.activity);
      if ("content" in s) return s;
      const rows = args.participants.map(toRowInput);
      const head = `Activity: ${s.title}\n${adminLink(s.id)}`;
      if (args.dry_run) {
        const res = await previewKuyRows(s.id, s.title, rows);
        if (!res.ok) return text(res.error, true);
        const list = res.preview.rows;
        return text(
          [
            head,
            `Peserta: ${list.filter((r) => r.member && !r.skipReason).length} member, ${list.filter((r) => !r.member && !r.skipReason).length} belum daftar, ${list.filter((r) => r.skipReason).length} dilewati`,
            ...warningCount(list),
            ...list.map(previewLine),
            "",
            "Belum disimpan. Panggil import_participants lagi tanpa dry_run untuk menyimpan.",
          ].join("\n"),
        );
      }
      const res = await importKuyRows(s.id, rows);
      return res.ok ? text(`${head}\n${res.message}`) : text(res.error, true);
    },
  },
  {
    name: "update_participant_payment",
    description:
      "Ubah pembayaran satu peserta activity: nominal, status bayar (lunas / belum bayar), dan jalur bayar (Kuy / Manual) — sama dengan menu ⋮ → Ubah pembayaran di admin. Tamu (belum member) juga bisa diganti nama & nomor HP-nya. Hanya peserta import Kuyy & tambahan admin; booking website & paket trip ditolak. Impor Kuyy lama yang username-nya kosong: kirim juga kuy_username, supaya pembayarannya masuk Keuangan. Field yang tidak dikirim tidak berubah. Panggil dengan dry_run true dulu dan tunjukkan perubahannya ke admin.",
    schema: paymentInput,
    run: async (args: z.infer<typeof paymentInput>): Promise<ToolResult> => {
      const s = await loadActivity(args.activity);
      if ("content" in s) return s;
      const picked = pickParticipants(s, [args.participant]);
      if ("error" in picked) return text(picked.error, true);
      const p = picked.picked[0];
      const lock = paymentLock(p);
      if (lock) return text(`Pembayaran ${p.name} ${lock}`, true);
      const change = paymentChange(s, p, args);
      if ("error" in change) return text(change.error, true);
      const head = `Activity: ${s.title} · peserta ${p.name}\n${adminLink(s.id)}`;
      if (!change.changes.length) return text(`${head}\nTidak ada perubahan — semua nilai sudah sama.`);
      const finished = s.displayStatus === "completed";
      const note = finished ? "Activity sudah selesai — perubahan langsung dicatat di Keuangan sebagai koreksi." : "Masuk Keuangan setelah activity selesai, bila lunas.";
      if (args.dry_run) {
        // Sama dengan cek updateParticipantPayment: nomor tamu (lama atau baru) milik satu member → konfirmasi penautan;
        // member itu sudah ikut activity → nomor diganti ditolak, nomor tetap → tetap tamu.
        const phone = !p.memberId && change.input.phone?.trim() ? localPhone(change.input.phone) : "";
        const owner = phone && isSupabaseConfigured ? await findMemberByPhone(phone, { unique: true }) : null;
        // Server menghitung baris daftar peserta saja (bukan booking website: id baris = id member).
        const ownerIn = owner ? s.participants.some((x) => x.memberId === owner.id && x.id !== x.memberId) : false;
        if (owner && ownerIn && !samePhone(phone, p.phone)) return text(`${owner.fullName} sudah ada di activity ini — hapus salah satu barisnya dulu.`, true);
        const link = owner && !ownerIn ? [`Nomor HP ${phone} milik member ${owner.fullName} (${owner.memberCode}) — saat menyimpan, admin akan diminta konfirmasi untuk menautkan peserta ini ke akunnya (link_member).`] : [];
        return text([head, "Perubahan (BELUM disimpan):", ...change.changes, note, ...(change.warning ? [`Peringatan: ${change.warning}`] : []), ...link, "", "Panggil lagi tanpa dry_run untuk menyimpan."].join("\n"));
      }
      const res = await updateParticipantPayment(s.id, p.id, { ...change.input, linkMember: args.link_member });
      if (!res.ok && "confirmLink" in res) {
        const m = res.confirmLink;
        return text(
          `${head}\nBelum disimpan — nomor HP ini milik member ${m.name} (${m.memberCode}). Tanyakan ke admin: tautkan peserta ini ke akunnya? (booking, kehadiran & poin ikut ke member itu)\nYa → panggil lagi dengan link_member = "${m.memberId}". Tidak → link_member = false (tetap tamu).`,
          true,
        );
      }
      return res.ok ? text([head, "Disimpan:", ...change.changes, res.message, ...(change.warning ? [`Peringatan: ${change.warning}`] : [])].join("\n")) : text(res.error, true);
    },
  },
  {
    name: "remove_participant",
    description:
      "Hapus peserta dari activity (satu atau beberapa). Default hanya menampilkan siapa yang akan dihapus; hapus sungguhan dengan confirm true SETELAH admin setuju. Aturan sama dengan tombol hapus di admin: yang sudah check-in, masuk line-up / skor, pembeli paket trip, atau (activity selesai) booking website tidak bisa dihapus. Peserta yang pemasukannya sudah tercatat di Keuangan akan memunculkan koreksi minus: tunjukkan ke admin.",
    schema: removeInput,
    run: async (args: z.infer<typeof removeInput>): Promise<ToolResult> => {
      const s = await loadActivity(args.activity);
      if ("content" in s) return s;
      const res = pickParticipants(s, args.participants);
      if ("error" in res) return text(res.error, true);
      const locked = res.picked.flatMap((p) => {
        const lock = removeLock(s, p);
        return lock ? [`- ${p.name}: ${lock}`] : [];
      });
      if (locked.length) return text(`Tidak ada yang dihapus — peserta ini tidak bisa dihapus:\n${locked.join("\n")}`, true);
      const head = `Activity: ${s.title}\n${adminLink(s.id)}`;
      const names = res.picked.map((p) => `- ${p.name}${p.memberCode ? ` (${p.memberCode})` : ""}`);
      if (!args.confirm) {
        const recorded = s.displayStatus === "completed" ? await participantIncome(res.picked.map((p) => p.id)) : { ok: true as const, income: [] };
        if (!recorded.ok) return text(recorded.error, true);
        const notes = recorded.income.map((i) => incomeCorrectionNote(res.picked.find((p) => p.id === i.id)!.name, i.amount));
        return text([head, `Akan dihapus (${names.length}):`, ...names, ...notes, "", "Belum dihapus. Tunjukkan ke admin; setelah setuju panggil lagi dengan confirm true."].join("\n"));
      }
      const done = await removeParticipants(s.id, res.picked.map((p) => ({ id: p.id, memberId: p.memberId })));
      return done.ok ? text(`${head}\n${done.message}`) : text(done.error, true);
    },
  },
  ...LINEUP_TOOLS,
  ...FINANCE_TOOLS,
  ...OFFICE_TOOLS,
] as const;

// io "input": field ber-default (participants) tidak ditandai wajib untuk Claude.
export const toolList = () => TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: z.toJSONSchema(t.schema, { io: "input" }) }));

export async function callTool(name: string, rawArgs: unknown): Promise<ToolResult> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return text(`Alat "${name}" tidak ada.`, true);
  const parsed = tool.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) return text(`Input tidak valid: ${parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`, true);
  return (tool.run as (args: unknown) => Promise<ToolResult>)(parsed.data);
}
