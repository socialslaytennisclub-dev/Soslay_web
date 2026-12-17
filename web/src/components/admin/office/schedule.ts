import type { OfficeAgent, OfficeAgentStatus } from "@/lib/office/types";

/**
 * Jam kerja kantor: Senin–Minggu 09.00–18.00 WIB. Pegawai datang satu per satu lewat lobi sebelum
 * 09.00 dan pulang satu per satu mulai 18.00; yang lembur (status overtime) tetap di kantor.
 * Pegawai yang punya pekerjaan terjadwal sebelum itu (agent.routine) sudah datang ARRIVE_LEAD menit
 * sebelum jadwal paling awalnya.
 * Adegan datang/pulang mengikuti jam di halaman, bukan jadwal update status.
 */

export const WORK_END = 18 * 60;

/** Menit sejak 00.00 WIB. */
export function wibMinutes(ms: number) {
  const d = new Date(ms + 7 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
}

export function wibClock(ms: number) {
  const m = Math.floor(wibMinutes(ms));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}.${String(m % 60).padStart(2, "0")}`;
}

/**
 * Jam datang bawaan pegawai ke-i (08.30, 08.32.5, …, paling lambat 08.58 — semua sudah di meja sebelum 09.00)
 * dan jam pulangnya (18.00, 18.02, …). Yang disuruh owner datang lebih pagi memakai agent.routine (lihat bawah).
 */
export const arriveAt = (i: number) => 8 * 60 + 30 + Math.min(i * 2.5, 28);
export const leaveAt = (i: number) => WORK_END + i * 2;

/** Berapa menit sebelum pekerjaan terjadwal paling awal pegawai sudah sampai di kantor. */
export const ARRIVE_LEAD = 5;

/** Batas lembur dini hari (menit WIB). */
export const OVERTIME_UNTIL = 3 * 60;

const hhmm = (s: string) => {
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(s.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Jam datang karena jadwal kerja (menit WIB), atau null bila tidak ada jadwal sebelum jam datang bawaan. */
export function scheduledArrival(agent: OfficeAgent): number | null {
  const times = (agent.routine ?? []).map((r) => hhmm(r.at)).filter((m): m is number => m !== null);
  return times.length ? Math.min(...times) - ARRIVE_LEAD : null;
}

/** Jam datang pegawai: yang paling awal antara jam bawaan dan (jadwal paling awal − ARRIVE_LEAD). */
export function arrivalFor(agent: OfficeAgent, index: number) {
  const s = scheduledArrival(agent);
  return s === null ? arriveAt(index) : Math.min(arriveAt(index), s);
}

/** Ada tugas yang menunggu owner (status "nunggu kamu" atau hitungan waiting > 0). */
export const waitsForOwner = (s: OfficeAgentStatus | undefined) => Boolean(s && (s.status === "waiting" || s.counts.waiting > 0));

/**
 * Alasan lembur: "waiting" = masih ada tugas yang menunggu owner (tetap di meja sampai dijawab),
 * "activity" = ada aktivitas baru di channel di luar jam kerja (status overtime). Hanya berlaku dari
 * jam pulang sampai dini hari (03.00); pagi hari karakter datang lewat lobi seperti biasa.
 */
export type OvertimeReason = "waiting" | "activity";

export function overtimeReason(index: number, minutes: number, status: OfficeAgentStatus | undefined): OvertimeReason | null {
  if (!(minutes >= leaveAt(index) || minutes < OVERTIME_UNTIL)) return null;
  if (status?.status === "off") return null; // sudah disuruh pulang: tidak lembur
  if (waitsForOwner(status)) return "waiting";
  return status?.overtime ? "activity" : null;
}

/**
 * Owner tidak punya jam kerja: ada di kantor selama Slay Admin terbuka. Kantor hanya terlihat dari modul
 * Kantor di admin, jadi selama halaman ini dibuka owner selalu ada (kapan pun jamnya).
 */
export const ownerPresent = () => true;

export function isPresent(arrive: number, index: number, minutes: number, status: OfficeAgentStatus | undefined) {
  if (status?.status === "off") return false; // pulang: keluar lewat lobi, tidak di meja
  if (minutes >= arrive && minutes < leaveAt(index)) return true;
  return overtimeReason(index, minutes, status) !== null;
}

/** Pegawai yang sedang lembur beserta alasannya. */
export function overtimeReasons(agents: OfficeAgent[], statuses: Map<string, OfficeAgentStatus>, minutes: number) {
  const out = new Map<string, OvertimeReason>();
  agents
    .filter((a) => a.active)
    .forEach((a, i) => {
      if (a.owner) return; // owner tidak lembur: datang & pulang mengikuti sesinya
      const r = overtimeReason(i, minutes, statuses.get(a.id));
      if (r) out.set(a.id, r);
    });
  return out;
}

/**
 * Seberapa terang siang (1) atau malam (0). Senja 17.30–18.30, fajar 05.30–06.30.
 */
export function daylight(minutes: number) {
  const ramp = (m: number, from: number, to: number) => Math.min(1, Math.max(0, (m - from) / (to - from)));
  if (minutes < 12 * 60) return ramp(minutes, 5.5 * 60, 6.5 * 60);
  return 1 - ramp(minutes, 17.5 * 60, 18.5 * 60);
}

// ── Istirahat siang ────────────────────────────────────────────────────────
export const LUNCH_START = 12 * 60;
export const LUNCH_END = 13 * 60;

/** Hash string → bilangan bulat tak bertanda (FNV-1a), untuk acakan yang tetap per hari. */
export function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export type BreakSpot = { where: "cafe" | "lobby" | "fun"; slot: number };

/**
 * Istirahat siang 12.00–13.00 WIB. Yang statusnya masih "Kerja" tetap di meja. Sisanya istirahat
 * (mulai 12.00–12.11, selesai 12.51–13.00) di coffee shop, entertainment room (PS, Netflix, kursi
 * pijat) atau ngobrol berdiri di lobi, diacak tetap
 * per hari (`day`). Pembagian dihitung dari semua yang istirahat hari itu supaya tidak berpindah
 * tempat di tengah istirahat; yang sendirian di lobi dipindah ke coffee shop (ngobrol butuh teman).
 */
export function lunchBreak(
  agents: OfficeAgent[],
  statuses: Map<string, OfficeAgentStatus>,
  minutes: number,
  day: number,
  caps: { cafe: number; lobby: number; fun: number },
) {
  const out = new Map<string, BreakSpot>();
  if (minutes < LUNCH_START || minutes >= LUNCH_END) return out;
  const resting = agents
    // Owner selalu ikut istirahat (bebas: ngopi, ngobrol di lobi, atau entertainment).
    .filter((a) => a.active && (a.owner || statuses.get(a.id)?.status !== "working"))
    .sort((a, b) => hash(`${a.id}|${day}`) - hash(`${b.id}|${day}`));
  const groups: Record<BreakSpot["where"], string[]> = { cafe: [], lobby: [], fun: [] };
  const order: BreakSpot["where"][] = ["cafe", "lobby", "fun"];
  for (const a of resting) {
    const pick = hash(`${a.id}|${day}|w`) % 3;
    // Tempat pilihan penuh → coba tempat berikutnya.
    const where = [0, 1, 2].map((k) => order[(pick + k) % 3]).find((w) => groups[w].length < caps[w]);
    if (where) groups[where].push(a.id);
  }
  if (groups.lobby.length === 1) {
    const to = groups.cafe.length < caps.cafe ? "cafe" : groups.fun.length < caps.fun ? "fun" : null;
    if (to) groups[to].push(groups.lobby.pop()!);
  }
  const spots = new Map<string, BreakSpot>();
  for (const where of order) groups[where].forEach((id, slot) => spots.set(id, { where, slot }));
  for (const [id, spot] of spots) {
    const start = LUNCH_START + (hash(`${id}|${day}|s`) % 12);
    const end = LUNCH_END - (hash(`${id}|${day}|e`) % 10);
    if (minutes >= start && minutes < end) out.set(id, spot);
  }
  return out;
}

/** Yang ada di kantor. `chatting` = lagi ngobrol sama owner: selalu ada (datang dulu bila belum). */
export function presentAgents(agents: OfficeAgent[], statuses: Map<string, OfficeAgentStatus>, minutes: number, chatting: Set<string> = new Set()) {
  const active = agents.filter((a) => a.active);
  return new Set(
    active
      .filter((a, i) => chatting.has(a.id) || (a.owner ? ownerPresent() : isPresent(arrivalFor(a, i), i, minutes, statuses.get(a.id))))
      .map((a) => a.id),
  );
}
