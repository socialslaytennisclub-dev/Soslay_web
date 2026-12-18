/**
 * Modul Kantor (admin): pegawai AI Slay Club sebagai karakter chibi 3D di kantor isometrik.
 * Tipe bersama server (API /api/admin/office) dan klien (scene 3D + panel).
 */

/**
 * "kafe" = coffee shop di taman depan lobi, "hiburan" = entertainment room di kanan jalan masuk
 * (tempat istirahat siang, bukan ruangan kerja).
 */
export type RoomId = "lobi" | "kafe" | "hiburan" | "owner" | "meeting" | "townhall" | "operasional" | "produk" | "development" | "lapangan" | "padel";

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
/**
 * Nama klip animasi model 3D karakter. Wajib: idle, walk, sit, sit_type; lainnya opsional
 * (tidak ada → klip terdekat, mis. sit_wave → sit). sit_down & stand_up = transisi sekali main
 * saat tiba di kursi / beranjak dari kursi (tidak ada → langsung pindah).
 */
export type ModelClip = "idle" | "talk" | "walk" | "wave" | "sit" | "sit_alt" | "sit_alt2" | "sit_alt3" | "sit_type" | "sit_drink" | "sit_wave" | "sit_talk" | "sit_meeting" | "dance" | "dance_alt" | "dance_alt2" | "hip" | "confused" | "catwalk" | "dance_pop" | "dance_bubble" | "sit_down" | "stand_up";

/** Model 3D karakter (GLB dari docs/kantor-karakter-kit). Tanpa ini: chibi dari bentuk dasar. */
export type CharacterModel = {
  /** Path di public/, mis. "/office/characters/angga.glb". */
  url: string;
  /** Tinggi di dunia (bawaan 2,3 — setara chibi). */
  height?: number;
  /** Nama klip di file bila berbeda dari nama klip Kantor. */
  clips?: Partial<Record<ModelClip, string>>;
  /** Potong klip ke [mulai, selesai] detik, mis. hanya bagian duduk dari "Walk_to_Sit". */
  trim?: Partial<Record<ModelClip, [number, number]>>;
  /** Klip yang diputar mundur (mis. stand_up dari klip stand-to-sit bila sit-to-stand tidak ada). */
  reverse?: ModelClip[];
  /** Pinjam klip dari file karakter lain (rig Mixamo sama), mis. walk basic bila file sendiri tidak punya. */
  borrow?: Partial<Record<ModelClip, { url: string; clip: string }>>;
  /** Kecepatan putar klip (1 = asli), mis. gaya jalan yang lebih lambat dari jalan karakter. */
  speed?: Partial<Record<ModelClip, number>>;
  /** Klip yang pinggulnya dikunci di tempat (tidak bergeser maju/mundur), mis. dance yang melangkah. */
  inPlace?: ModelClip[];
  /**
   * Cara varian diputar bergantian (dance: dance/dance_alt/dance_alt2; sit: sit/sit_alt…sit_alt3).
   * loop (bawaan) = berurutan, ganti tiap ±2 putaran (min. 8 dtk); chain = berurutan, klip berikutnya mulai
   * tepat sebelum klip sekarang selesai (satu rangkaian, tidak dipotong jadi loop); shuffle = acak, tidak
   * mengulang varian yang sama.
   */
  cycle?: Partial<Record<"dance" | "sit", "loop" | "chain" | "shuffle">>;
  /** Semua duduk (meja, meeting, town hall, ngobrol dengan owner, kafe) memakai varian duduk meja. */
  sitAnywhere?: boolean;
  /**
   * Perbesar kepala (tulang Head) supaya proporsinya chibi seperti karakter lain, mis. 1,3 = kepala 30% lebih
   * besar. `height` tetap tinggi total (badan menyesuaikan).
   */
  headScale?: number;
};

export type AgentLook = {
  /** Model 3D; chibi di bawah tetap dipakai sebagai cadangan bila model gagal dimuat. */
  model?: CharacterModel;
  /** Foto wajah untuk avatar di panel (path di public/, mis. "/office/avatars/angga.png"). */
  avatar?: string;
  skin: string;
  hair: string;
  /** spiky = rambut tebal bertekstur dengan poni jatuh (owner, mengikuti design sheet). */
  hairStyle: "short" | "side" | "long" | "bob" | "bun" | "ponytail" | "spiky";
  shirt: string;
  pants: string;
  glasses?: boolean;
  suit?: boolean;
  /**
   * Wajah detail (design sheet): mata dengan iris warna `iris`, alis, telinga, hidung, mulut yang
   * ikut ekspresi (senyum / fokus / tertawa) dan berkedip. Tanpa ini: wajah chibi sederhana.
   */
  face?: { iris: string; stubble?: boolean; mole?: boolean };
  /** Lengan baju pendek (lengan bawah warna kulit). */
  shortSleeves?: boolean;
  /** Warna sepatu (bawaan gelap). */
  shoes?: string;
  /** Barang khas di meja. */
  prop?: "calendar" | "tripod" | "notebook" | "tablet" | "monitors" | "laptop" | "dual_monitor";
  /** Barang tambahan di meja (di samping prop utama). */
  extras?: DeskExtra[];
};

/** camera = kamera mirrorless; editor = monitor timeline video + headphone; coffee = cangkir kopi; tumbler = tumbler kopi hijau-putih; album = album foto. */
export type DeskExtra = "camera" | "editor" | "coffee" | "tumbler" | "album";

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
/** Owner ngobrol di channel Everything (main_chat): aturan kadaluarsa sama dengan owner_chat. */
export const mainChatActive = (at: string | null | undefined, nowMs: number) => fresh(at, nowMs, OWNER_CHAT_TTL_MIN);

export type OfficeLogEntry = { agentId: string; at: string; status: AgentStatus; bubble: string };

export type OfficeSession = {
  id: string;
  title: string;
  venueName: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  booked: number;
  /** Lapangan tempat sesi tampil di kantor: padel (kategori Padel Social / judul padel) atau tenis. */
  sport: "tennis" | "padel";
};

export type OfficeData = {
  agents: OfficeAgent[];
  statuses: OfficeAgentStatus[];
  log: OfficeLogEntry[];
  /** Waktu update status terakhir (routine Duet), null bila belum pernah. */
  updatedAt: string | null;
  /** Activity yang sedang berlangsung (mabar live) dan 3 sesi terdekat. */
  /** Sesi tenis yang sedang berlangsung. */
  liveSession: OfficeSession | null;
  /** Sesi padel yang sedang berlangsung. */
  padelLiveSession: OfficeSession | null;
  /** Sesi terdekat: maks. 3 tenis + 3 padel (bedakan lewat `sport`). */
  sessions: OfficeSession[];
  /** Link channel utama Claude Duet (untuk brief town hall). */
  mainChannelUrl: string | null;
  /** Meeting owner dengan beberapa karakter (dilaporkan dari channel Everything), null bila tidak ada. */
  ownerMeeting: OwnerMeeting | null;
  /** Terakhir dilaporkan owner ngobrol di channel Everything (null = tidak); Mia ke meja owner selama masih segar. */
  ownerMainChatAt: string | null;
  demo: boolean;
  generatedAt: string;
};
