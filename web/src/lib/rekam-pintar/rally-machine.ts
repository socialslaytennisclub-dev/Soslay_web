import { COURT_LENGTH, serveEnd, type CourtEnd, type Point } from "./court";
import type { RecSettings } from "./settings";

/**
 * Aturan kapan klip dimulai, disimpan, dan dibuang. Murni (tanpa browser) supaya bisa diuji:
 * `npm run rekam:check`. Semua waktu = detik di video.
 */
export type Player = Point & { id: number; armsUp: boolean };
export type Hit = { t: number; strong: boolean };
/** siaga: belum ada klip · servis: klip berjalan, menunggu servis · rally · jeda: antar-rally */
export type RecState = "siaga" | "servis" | "rally" | "jeda";

export type RecAction =
  | { type: "start"; t: number; from: number; reason: string }
  | { type: "commit"; t: number; from: number; reason: string; hitAt: number; unsure: boolean }
  | { type: "end"; t: number; at: number; reason: string }
  | { type: "discard"; t: number; from: number; reason: string };

type Settings = Pick<RecSettings, "stillSec" | "preServeSec" | "quietSec" | "noServeSec" | "runSpeed">;
type Track = { t: number; x: number; y: number }[];

const HISTORY_SEC = 6;
/** Tangan di atas kepala dalam rentang ini sebelum/sesudah suara pukulan = gerakan servis. */
const SERVE_BEFORE = 1.5;
const SERVE_AFTER = 0.4;
/** Dua pukulan dalam rentang ini = rally, walau gerakan servisnya tidak terlihat. */
const EXCHANGE_SEC = 4;

const endName = (end: CourtEnd) => (end === "near" ? "dekat" : "jauh");

/** Jarak di lapangan. Kedalaman di sisi jauh sangat bergetar (sedikit piksel), jadi bobotnya kecil. */
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, (a.y - b.y) * (Math.max(a.y, b.y) > COURT_LENGTH / 2 ? 0.25 : 1));

export class RallyMachine {
  state: RecState = "siaga";
  private tracks = new Map<number, Track>();
  private hits: Hit[] = [];
  private armsUp: number[] = [];
  private lastRun = -Infinity;
  private lastSeen = -Infinity;
  private lastT: number | null = null;
  /** Pemain dianggap hilang setelah selama ini. Lebih longgar di HP yang analisisnya lambat. */
  private forgetSec = 1;
  /** Awal klip yang sedang berjalan & akhir klip terakhir (klip tidak boleh tumpang tindih). */
  private from = 0;
  private lastEnd = 0;

  constructor(private settings: Settings) {}

  update(settings: Settings) {
    this.settings = settings;
  }

  hit(hit: Hit) {
    this.hits.push(hit);
  }

  /** Waktu paling awal yang masih mungkin dibutuhkan klip — sebelum itu boleh dibuang dari memori. */
  get keepFrom(): number {
    const now = this.lastT ?? 0;
    if (this.state === "servis") return this.from;
    return Math.max(this.lastEnd, now - this.settings.preServeSec - this.settings.stillSec - EXCHANGE_SEC);
  }

  /**
   * `players` null = analisis gambar tidak tersedia, putuskan dari suara saja.
   * `lostAt` = gambar kamera terputus sejak detik itu (HP terkunci, kamera diambil app lain).
   */
  step(t: number, players: Player[] | null, lostAt: number | null = null): RecAction[] {
    const actions: RecAction[] = [];
    if (lostAt !== null) {
      actions.push(...this.finish(lostAt, "gambar terputus"));
      this.tracks.clear();
    }
    this.forgetSec = Math.max(1, 2.5 * (t - (this.lastT ?? t)));
    this.lastT = t;
    if (players?.length) this.lastSeen = t;
    if (players) this.track(t, players);

    const cutoff = t - this.settings.noServeSec - this.settings.preServeSec - HISTORY_SEC;
    this.hits = this.hits.filter((h) => h.t > cutoff).sort((a, b) => a.t - b.t);
    this.armsUp = this.armsUp.filter((a) => a > cutoff);

    if (this.state === "siaga" || this.state === "jeda") this.idle(t, players, actions);
    if (this.state === "servis") this.awaitServe(t, players, actions);
    if (this.state === "rally") this.watchRally(t, actions);
    return actions;
  }

  /** Stop ditekan (atau gambar terputus): putuskan nasib klip yang masih berjalan. */
  finish(t: number, reason = "stop ditekan"): RecAction[] {
    const actions: RecAction[] = [];
    if (this.state === "servis") this.timeout(t, reason, actions);
    if (this.state === "rally") this.end(t, Math.min(t, this.lastActivity() + this.settings.quietSec), reason, actions);
    return actions;
  }

  private track(t: number, players: Player[]) {
    for (const { id, x, y, armsUp } of players) {
      const track = this.tracks.get(id) ?? [];
      track.push({ t, x, y });
      while (track[0].t < t - HISTORY_SEC) track.shift();
      this.tracks.set(id, track);
      if (armsUp && serveEnd({ x, y })) this.armsUp.push(t);
      // Kecepatan dari ±0,5 detik terakhir, bukan antar-gambar: getaran kecil tidak terbaca sebagai lari.
      const past = track.findLast((p) => t - p.t >= 0.45);
      if (past && t - past.t < this.forgetSec && distance(track[track.length - 1], past) / (t - past.t) >= this.settings.runSpeed) this.lastRun = t;
    }
    for (const [id, track] of this.tracks) if (t - track[track.length - 1].t > this.forgetSec) this.tracks.delete(id);
  }

  /** Pemain yang diam di posisi servis selama `stillSec` terakhir. */
  private stance(t: number): CourtEnd | null {
    for (const track of this.tracks.values()) {
      const last = track[track.length - 1];
      const end = serveEnd(last);
      if (!end || t - last.t > 0.5) continue;
      const start = track.findLastIndex((p) => last.t - p.t >= this.settings.stillSec);
      if (start < 0) continue;
      const tolerance = end === "near" ? 0.4 : 0.6;
      if (track.slice(start).every((p) => distance(p, last) <= tolerance)) return end;
    }
    return null;
  }

  private idle(t: number, players: Player[] | null, actions: RecAction[]) {
    const recent = this.hits.filter((h) => h.t > this.lastEnd && h.t >= t - EXCHANGE_SEC);
    const end = this.stance(t);
    if (end) {
      this.from = Math.max(this.lastEnd, t - this.settings.stillSec, 0);
      this.state = "servis";
      actions.push({ type: "start", t, from: this.from, reason: `pemain diam ${this.settings.stillSec} dtk di baseline ${endName(end)}` });
      return;
    }
    // Ragu → tetap rekam: rally terdengar, tapi posisi servisnya tidak terlihat.
    // Pemain terlihat tapi tidak lari = kemungkinan bunyi court sebelah, jadi tidak dihitung.
    const blind = players === null || t - this.lastSeen > EXCHANGE_SEC;
    if (recent.filter((h) => h.strong).length >= 2 && (blind || t - this.lastRun < EXCHANGE_SEC)) {
      this.from = Math.max(this.lastEnd, recent[0].t - this.settings.preServeSec, 0);
      const reason = "ragu: ada pukulan beruntun tanpa posisi servis";
      actions.push({ type: "start", t, from: this.from, reason });
      this.commit(t, recent[0].t, reason, true, actions);
    }
  }

  private awaitServe(t: number, players: Player[] | null, actions: RecAction[]) {
    const hits = this.hits.filter((h) => h.t >= this.from);
    const serve = hits.find((h) => this.armsUp.some((a) => a >= h.t - SERVE_BEFORE && a <= h.t + SERVE_AFTER));
    if (serve) return this.commit(t, serve.t, "servis: tangan di atas kepala + suara pukulan", false, actions);

    // Pantulan bola sebelum servis juga berbunyi, jadi dua bunyi saja belum cukup: harus ada yang lari.
    const strong = hits.filter((h) => h.strong);
    const first = strong.find((h, i) => strong[i + 1] && strong[i + 1].t - h.t <= EXCHANGE_SEC && (players === null || this.lastRun > h.t));
    if (first) return this.commit(t, first.t, "ragu: pukulan beruntun + pemain lari, gerakan servis tidak terlihat", true, actions);

    if (t - this.from >= this.settings.noServeSec) this.timeout(t, `tidak ada servis dalam ${this.settings.noServeSec} dtk`, actions);
  }

  private timeout(t: number, reason: string, actions: RecAction[]) {
    const evidence = [...this.hits.map((h) => h.t), ...this.armsUp].filter((e) => e >= this.from).sort((a, b) => a - b);
    if (evidence.length) {
      this.commit(t, evidence[0], `ragu: ${reason}, tapi ada bunyi / gerakan servis`, true, actions);
      this.watchRally(t, actions);
      return;
    }
    actions.push({ type: "discard", t, from: this.from, reason });
    this.state = "jeda";
    // Yang dibuang tidak boleh memotong 10 detik sebelum servis berikutnya, jadi lastEnd tidak digeser.
    this.tracks.clear();
  }

  private commit(t: number, serveAt: number, reason: string, unsure: boolean, actions: RecAction[]) {
    this.from = Math.max(this.from, serveAt - this.settings.preServeSec);
    this.state = "rally";
    actions.push({ type: "commit", t, from: this.from, hitAt: serveAt, reason, unsure });
  }

  private lastActivity() {
    return Math.max(this.from, this.lastRun, this.hits.at(-1)?.t ?? -Infinity, this.armsUp.at(-1) ?? -Infinity);
  }

  private watchRally(t: number, actions: RecAction[]) {
    const at = this.lastActivity() + this.settings.quietSec;
    if (t >= at) this.end(t, at, `${this.settings.quietSec} dtk tanpa rally`, actions);
  }

  private end(t: number, at: number, reason: string, actions: RecAction[]) {
    actions.push({ type: "end", t, at, reason });
    this.lastEnd = at;
    this.state = "jeda";
    this.tracks.clear();
  }
}
