import "server-only";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseAdminClient, hasServiceRoleKey } from "@/lib/supabase/admin";
import { DEFAULT_ROSTER } from "@/lib/office/roster";
import { AGENT_STATUSES, type AgentStatus, type OfficeAgent, type OfficeAgentStatus, type OfficeData, type OfficeLogEntry, type OfficeSession, type OwnerMeeting, type RoomId } from "@/lib/office/types";
import { getDataset } from "./dataset";

/**
 * Data modul Kantor. Pegawai & status dari tabel office_agents / office_status / office_status_log
 * (diisi routine Claude Duet lewat tool update_office_status). Selama tabelnya belum ada atau belum
 * terisi → daftar bawaan + status contoh (demo: true). Sesi tenis selalu dari data activity.
 *
 * Tabel office_* dikunci RLS tanpa policy: hanya dibaca server (service role) setelah cek login admin.
 */

const ROOMS: RoomId[] = ["lobi", "owner", "meeting", "townhall", "operasional", "produk", "development", "lapangan"];

/** Slot update routine terakhir (09, 12, 15, 18, 21 WIB) sebelum `now` — untuk status contoh. */
function lastSlot(now: Date) {
  const wib = new Date(now.getTime() + 7 * 3600_000);
  const h = wib.getUTCHours();
  const slot = [21, 18, 15, 12, 9].find((s) => h >= s);
  const d = new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate(), slot ?? 21, 0) - 7 * 3600_000);
  return slot === undefined ? new Date(d.getTime() - 86_400_000) : d;
}

function demoStatuses(now: Date): { statuses: OfficeAgentStatus[]; log: OfficeLogEntry[]; updatedAt: string } {
  const at = lastSlot(now).toISOString();
  const base = { overtime: false, overtimeSince: null, meeting: null, ownerChatAt: null, updatedAt: at, source: "demo" as const };
  const zero = { working: 0, waiting: 0, review: 0, blocked: 0 };
  const statuses: OfficeAgentStatus[] = [
    { ...base, agentId: "angga", status: "working", bubble: "Cek laporan minggu ini", counts: zero, summary: [] },
    {
      ...base,
      agentId: "sarah",
      status: "review",
      bubble: "Siap dicek: laporan keuangan pribadi pagi ini",
      counts: { ...zero, review: 1, working: 1 },
      summary: ["Laporan transaksi pribadi kemarin", "Ide konten personal brand minggu ini"],
      overtime: true,
      overtimeSince: at,
    },
    {
      ...base,
      agentId: "ara",
      status: "waiting",
      bubble: "Nunggu kamu: buat venue baru",
      counts: { ...zero, waiting: 1, review: 1, working: 1 },
      summary: ["Venue baru perlu dibuat dulu untuk activity Kuyy", "Rekap keuangan Social Slay kemarin", "Siapkan invoice sesi akhir pekan"],
      meeting: { with: "kira", reason: "Koordinasi jadwal dan konten mabar akhir pekan" },
    },
    { ...base, agentId: "kira", status: "idle", bubble: "Kosong, siap disuruh", counts: zero, summary: [] },
    { ...base, agentId: "dinan", status: "idle", bubble: "Kosong, siap disuruh", counts: zero, summary: [] },
    {
      ...base,
      agentId: "cindy",
      status: "review",
      bubble: "Siap dicek: ide reels minggu ini",
      counts: { ...zero, review: 1 },
      summary: ["Ide reels minggu ini"],
    },
  ];
  const earlier = new Date(new Date(at).getTime() - 3 * 3600_000).toISOString();
  const log: OfficeLogEntry[] = [
    { agentId: "ara", at, status: "waiting", bubble: "Nunggu kamu: buat venue baru" },
    { agentId: "ara", at: earlier, status: "review", bubble: "Siap dicek: rekap keuangan Social Slay kemarin" },
    { agentId: "cindy", at, status: "review", bubble: "Siap dicek: ide reels minggu ini" },
    { agentId: "cindy", at: earlier, status: "working", bubble: "Lagi tulis naskah reels" },
    { agentId: "sarah", at, status: "review", bubble: "Siap dicek: laporan keuangan pribadi pagi ini" },
    { agentId: "sarah", at: earlier, status: "working", bubble: "Lagi susun ide konten personal brand" },
    { agentId: "kira", at: earlier, status: "working", bubble: "Lagi nulis caption" },
  ];
  return { statuses, log, updatedAt: at };
}

type AgentRow = { id: string; name: string; role: string; role_short: string; room: string; channels: string[] | null; channel_url: string | null; active: boolean; is_owner: boolean };
type StatusRow = {
  agent_id: string;
  status: string;
  bubble: string;
  counts: Partial<OfficeAgentStatus["counts"]> | null;
  summary: string[] | null;
  overtime: boolean;
  overtime_since: string | null;
  meeting: { with?: string; reason?: string } | null;
  owner_chat_at: string | null;
  updated_at: string;
  source: string;
};

type LiveData = {
  agents: OfficeAgent[];
  statuses: OfficeAgentStatus[];
  log: OfficeLogEntry[];
  updatedAt: string | null;
  mainChannelUrl: string | null;
  ownerMeeting: OwnerMeeting | null;
  ownerMainChatAt: string | null;
};

/** Ada database (Supabase + service role)? Tanpa itu modul memakai status contoh (demo lokal). */
const hasDb = () => isSupabaseConfigured && hasServiceRoleKey();

async function loadLive(): Promise<LiveData | null> {
  if (!hasDb()) return null;
  const db = createSupabaseAdminClient();
  if (!db) return null;
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [agentsRes, statusRes, logRes, settingRes, mainChatRes] = await Promise.all([
    db.from("office_agents").select("id,name,role,role_short,room,channels,channel_url,active,is_owner").order("sort"),
    db.from("office_status").select("agent_id,status,bubble,counts,summary,overtime,overtime_since,meeting,owner_chat_at,updated_at,source"),
    db.from("office_status_log").select("agent_id,at,status,bubble").gte("at", since).order("at", { ascending: false }).limit(200),
    db.from("office_settings").select("main_channel_url,owner_meeting").maybeSingle(),
    // Terpisah: kolom main_chat_at baru (migrasi 20261218040000); belum ada → abaikan tanpa mengganggu pengaturan lain.
    db.from("office_settings").select("main_chat_at").maybeSingle(),
  ]);
  // Tabel belum dipasang (migrasi belum dijalankan) → pakai data bawaan.
  if (agentsRes.error || !agentsRes.data?.length) return null;

  const agents: OfficeAgent[] = (agentsRes.data as AgentRow[]).map((r) => {
    const fallback = DEFAULT_ROSTER.find((a) => a.id === r.id);
    return {
      id: r.id,
      name: r.name,
      role: r.role,
      roleShort: r.role_short,
      room: (ROOMS as string[]).includes(r.room) ? (r.room as RoomId) : "operasional",
      channels: r.channels ?? [],
      channelUrl: r.channel_url,
      active: r.active,
      owner: r.is_owner,
      routine: fallback?.routine,
      duties: fallback?.duties,
      look: fallback?.look ?? DEFAULT_ROSTER[2].look,
    };
  });
  if (statusRes.error) console.error("[Kantor] gagal membaca office_status:", statusRes.error.message);
  const statuses: OfficeAgentStatus[] = ((statusRes.data ?? []) as StatusRow[]).map((r) => ({
    agentId: r.agent_id,
    status: (AGENT_STATUSES as readonly string[]).includes(r.status) ? (r.status as AgentStatus) : "idle",
    bubble: r.bubble,
    counts: { working: 0, waiting: 0, review: 0, blocked: 0, ...(r.counts ?? {}) },
    summary: (r.summary ?? []).slice(0, 3),
    overtime: r.overtime,
    overtimeSince: r.overtime_since,
    meeting: r.meeting?.with ? { with: r.meeting.with, reason: r.meeting.reason ?? "" } : null,
    ownerChatAt: r.owner_chat_at ?? null,
    updatedAt: r.updated_at,
    source: r.source === "claude-code" ? "claude-code" : "duet",
  }));
  const log: OfficeLogEntry[] = ((logRes.data ?? []) as { agent_id: string; at: string; status: string; bubble: string }[]).map((r) => ({
    agentId: r.agent_id,
    at: r.at,
    status: (AGENT_STATUSES as readonly string[]).includes(r.status) ? (r.status as AgentStatus) : "idle",
    bubble: r.bubble,
  }));
  const updatedAt = statuses.reduce<string | null>((max, s) => (!max || s.updatedAt > max ? s.updatedAt : max), null);
  const setting = settingRes.data as { main_channel_url: string | null; owner_meeting: { participants?: string[]; topic?: string | null; updated_at?: string } | null } | null;
  const m = setting?.owner_meeting;
  const ownerMeeting = m?.participants?.length && m.updated_at ? { participants: m.participants, topic: m.topic ?? null, updatedAt: m.updated_at } : null;
  const ownerMainChatAt = (mainChatRes.data as { main_chat_at: string | null } | null)?.main_chat_at ?? null;
  return { agents, statuses, log, updatedAt, mainChannelUrl: setting?.main_channel_url ?? null, ownerMeeting, ownerMainChatAt };
}

/** Sesi padel: kategori "Padel Social" (slug social) atau judulnya menyebut padel. Selain itu tenis. */
const sportOf = (s: { typeSlug: string; title: string }): OfficeSession["sport"] => (s.typeSlug === "social" || /padel/i.test(s.title) ? "padel" : "tennis");

async function loadSessions(): Promise<{ live: OfficeSession | null; padelLive: OfficeSession | null; upcoming: OfficeSession[] }> {
  const d = await getDataset();
  // Mode demo memakai tanggal contoh tetap (DEMO_NOW) → geser ke jam sekarang supaya ada "sesi terdekat".
  const shift = d.live ? 0 : Date.now() - d.now.getTime();
  const now = Date.now() - shift;
  const toSession = (s: (typeof d.sessions)[number]): OfficeSession => ({
    id: s.id,
    title: s.title,
    venueName: s.venueName,
    startsAt: new Date(s.startsAt.getTime() + shift).toISOString(),
    endsAt: new Date(s.endsAt.getTime() + shift).toISOString(),
    capacity: s.capacity,
    booked: Math.min(d.filled(s.id), s.capacity),
    sport: sportOf(s),
  });
  const playable = d.sessions.filter((s) => (s.status === "published" || s.status === "completed") && !s.tripId);
  const liveOf = (sport: OfficeSession["sport"]) => {
    const s = playable.find((x) => sportOf(x) === sport && x.startsAt.getTime() <= now && x.endsAt.getTime() > now);
    return s ? toSession(s) : null;
  };
  const soon = playable
    .filter((s) => s.status === "published" && s.startsAt.getTime() > now)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const upcoming = (["tennis", "padel"] as const).flatMap((sport) => soon.filter((s) => sportOf(s) === sport).slice(0, 3).map(toSession));
  return { live: liveOf("tennis"), padelLive: liveOf("padel"), upcoming };
}

export async function getOfficeData(): Promise<OfficeData> {
  const now = new Date();
  // Gagal baca tidak menjatuhkan halaman, tapi dicatat di log server (Vercel) supaya tidak diam-diam "Belum ada laporan".
  const [live, sessions] = await Promise.all([
    loadLive().catch((e) => {
      console.error("[Kantor] gagal membaca tabel office_*:", e);
      return null;
    }),
    loadSessions().catch((e) => {
      console.error("[Kantor] gagal membaca sesi tenis:", e);
      return { live: null, padelLive: null, upcoming: [] };
    }),
  ]);
  // Status contoh HANYA tanpa database (demo lokal). Di production tabel yang belum terisi (atau gagal dibaca)
  // berarti "belum ada laporan": tanpa tugas, tanpa lembur — bukan tugas contoh yang tampak sungguhan.
  // OFFICE_SIMULATE_EMPTY=1 (hanya untuk tes lokal): tiru production yang tabelnya belum terisi.
  const demo = !hasDb() && process.env.OFFICE_SIMULATE_EMPTY !== "1";
  const demoData = demo ? demoStatuses(now) : null;
  return {
    agents: live?.agents ?? DEFAULT_ROSTER,
    statuses: demoData?.statuses ?? live?.statuses ?? [],
    log: demoData?.log ?? live?.log ?? [],
    updatedAt: demoData?.updatedAt ?? live?.updatedAt ?? null,
    liveSession: sessions.live,
    padelLiveSession: sessions.padelLive,
    sessions: sessions.upcoming,
    mainChannelUrl: live?.mainChannelUrl ?? null,
    ownerMeeting: live?.ownerMeeting ?? null,
    ownerMainChatAt: live?.ownerMainChatAt ?? null,
    demo,
    generatedAt: now.toISOString(),
  };
}
