/**
 * Modul Kantor (admin): pegawai AI Slay Club sebagai karakter chibi 3D di kantor isometrik.
 * Tipe bersama server (API /api/admin/office) dan klien (scene 3D + panel).
 */

export type RoomId = "lobi" | "owner" | "meeting" | "townhall" | "operasional" | "produk" | "development" | "lapangan";

/**
 * Status utama pegawai, urut prioritas: yang menunggu owner paling atas (nunggu kamu → siap dicek →
 * kerja → terhambat → santai). "off" = pulang: karakter keluar kantor sampai pergantian hari WIB.
 */
export const AGENT_STATUSES = ["waiting", "review", "working", "blocked", "idle", "off"] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const STATUS_LABEL: Record<AgentStatus | "inactive" | "away", string> = {
  waiting: "Nunggu kamu",
  review: "Siap dicek",
  working: "Kerja",
  blocked: "Terhambat",
  idle: "Santai",
  off: "Pulang",
  inactive: "Belum aktif",
  away: "Sudah pulang",
};

/** Tampilan karakter chibi (semua dibuat di kode). */
export type AgentLook = {
  skin: string;
  hair: string;
  hairStyle: "short" | "side" | "long" | "bob" | "bun" | "ponytail";
  shirt: string;
  pants: string;
  glasses?: boolean;
  suit?: boolean;
  /** Barang khas di meja. */
  prop?: "calendar" | "tripod" | "notebook" | "tablet" | "monitors" | "laptop";
};

export type OfficeAgent = {
  id: string;
  name: string;
  /** Peran lengkap, mis. "PA Social Slay". */
  role: string;
  /** Peran singkat di label nama, mis. "PA". */
  roleShort: string;
  room: RoomId;
  channels: string[];
  /** Link channel Claude Duet karakter ini (hanya bisa dibuka akun owner). */
  channelUrl: string | null;
  active: boolean;
  owner?: boolean;
  /**
   * Pekerjaan terjadwal harian (jam WIB "HH:MM"). Jam datang karakter dihitung dari yang paling awal,
   * jadi kalau jadwalnya berubah, jam datangnya ikut. Diambil dari roster per id.
   */
  routine?: { at: string; task: string }[];
  /** Lingkup tanggung jawab, ditampilkan di Inspector. Diambil dari roster per id. */
  duties?: string[];
  look: AgentLook;
};

export type OfficeMeeting = { with: string; reason: string };

export type OfficeAgentStatus = {
  agentId: string;
  status: AgentStatus;
  bubble: string;
  counts: { working: number; waiting: number; review: number; blocked: number };
  /** Maks. 3 baris ringkasan untuk Inspector. */
  summary: string[];
  /** Tetap di kantor setelah 18.00 (ada tugas/aktivitas baru di channel-nya). */
  overtime: boolean;
  overtimeSince: string | null;
  meeting: OfficeMeeting | null;
  /**
   * Terakhir kali agent melapor "lagi ngobrol sama owner" (null = tidak). Dianggap selesai bila
   * lebih lama dari OWNER_CHAT_TTL_MIN menit tidak diperbarui.
   */
  ownerChatAt: string | null;
  updatedAt: string;
  source: "duet" | "claude-code" | "demo";
};

export type OwnerMeeting = { participants: string[]; topic: string | null; updatedAt: string };

/** Meeting dengan owner dianggap selesai bila tidak diperbarui selama ini (menit). */
export const OWNER_MEETING_TTL_MIN = 30;
/** Ruang meeting kecil: 4 kursi, satu untuk owner → maks. 3 karakter. Lebih dari itu pindah ke town hall. */
export const SMALL_MEETING_MAX = 3;

/** Nomor hari kalender WIB (UTC+7) dari waktu dalam milidetik. */
export const wibDay = (ms: number) => Math.floor((ms + 7 * 3600_000) / 86_400_000);

/**
 * "Pulang" hanya berlaku di hari WIB saat dilaporkan. Laporan off dari hari sebelumnya dianggap santai
 * (OFF_EXPIRED_BUBBLE), jadi karakter datang lagi seperti biasa sampai ada laporan baru.
 */
export const offExpired = (s: { status: string; updatedAt: string }, today: number) => s.status === "off" && wibDay(Date.parse(s.updatedAt)) !== today;
export const OFF_EXPIRED_BUBBLE = "Belum ada laporan baru";

/** Masih segar: diperbarui kurang dari ttlMin menit lalu (toleransi 1 menit jam yang sedikit di depan). */
const fresh = (iso: string | null | undefined, nowMs: number, ttlMin: number) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) && nowMs - t < ttlMin * 60_000 && nowMs >= t - 60_000;
};

export const ownerMeetingActive = (m: OwnerMeeting | null | undefined, nowMs: number) => Boolean(m?.participants.length) && fresh(m?.updatedAt, nowMs, OWNER_MEETING_TTL_MIN);

/** Obrolan dengan owner dianggap selesai bila tidak diperbarui selama ini (menit). */
export const OWNER_CHAT_TTL_MIN = 5;
/** Agent memperbarui owner_chat paling lama tiap sekian menit (di bawah TTL supaya tidak putus). */
export const OWNER_CHAT_REFRESH_MIN = 3;

export const ownerChatActive = (s: Pick<OfficeAgentStatus, "ownerChatAt"> | undefined, nowMs: number) => fresh(s?.ownerChatAt, nowMs, OWNER_CHAT_TTL_MIN);

export type OfficeLogEntry = { agentId: string; at: string; status: AgentStatus; bubble: string };

export type OfficeSession = {
  id: string;
  title: string;
  venueName: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  booked: number;
};

export type OfficeData = {
  agents: OfficeAgent[];
  statuses: OfficeAgentStatus[];
  log: OfficeLogEntry[];
  /** Waktu update status terakhir (routine Duet), null bila belum pernah. */
  updatedAt: string | null;
  /** Activity yang sedang berlangsung (mabar live) dan 3 sesi terdekat. */
  liveSession: OfficeSession | null;
  sessions: OfficeSession[];
  /** Link channel utama Claude Duet (untuk brief town hall). */
  mainChannelUrl: string | null;
  /** Meeting owner dengan beberapa karakter (dilaporkan dari channel Everything), null bila tidak ada. */
  ownerMeeting: OwnerMeeting | null;
  demo: boolean;
  generatedAt: string;
};
