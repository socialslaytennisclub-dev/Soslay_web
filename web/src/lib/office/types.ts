/**
 * Modul Kantor (admin): pegawai AI Slay Club sebagai karakter chibi 3D di kantor isometrik.
 * Tipe bersama server (API /api/admin/office) dan klien (scene 3D + panel).
 */

export type RoomId = "lobi" | "owner" | "meeting" | "townhall" | "operasional" | "produk" | "development" | "lapangan";

/** Status utama pegawai, urut prioritas (lihat rencana: nunggu kamu → siap dicek → kerja → terhambat → santai). */
export type AgentStatus = "waiting" | "review" | "working" | "blocked" | "idle";

export const STATUS_LABEL: Record<AgentStatus | "inactive" | "away", string> = {
  waiting: "Nunggu kamu",
  review: "Siap dicek",
  working: "Kerja",
  blocked: "Terhambat",
  idle: "Santai",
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
  updatedAt: string;
  source: "duet" | "claude-code" | "demo";
};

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
  demo: boolean;
  generatedAt: string;
};
