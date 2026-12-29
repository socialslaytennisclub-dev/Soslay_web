import type { Hit } from "./rally-machine";

/**
 * Pencari suara pukulan: bunyi pendek yang naik tiba-tiba jauh di atas suara latar.
 * Suara bicara / angin naik pelan, jadi tidak ikut terhitung.
 */
const FRAME_SEC = 0.005;
const REFRACTORY_SEC = 0.2;
const RISE_DB = 6;
/** Di bawah ini dianggap hening (dBFS), supaya desis mikrofon tidak terbaca sebagai pukulan. */
const MIN_DB = -58;
/** Mikrofon baru menyala: suara latar belum dikenal. */
const WARMUP_SEC = 0.3;

export class HitDetector {
  private previous = 0;
  private energy = 0;
  private count = 0;
  /** Suara latar (dB), mengikuti pelan. */
  private floor: number | null = null;
  private recent: number[] = [];
  private lastHit = -Infinity;
  private startedAt: number | null = null;

  constructor(private thresholds: { hitDb: number; weakHitDb: number }) {}

  update(thresholds: { hitDb: number; weakHitDb: number }) {
    this.thresholds = thresholds;
  }

  process(samples: Float32Array, sampleRate: number, start: number): Hit[] {
    const hits: Hit[] = [];
    const size = Math.max(1, Math.round(sampleRate * FRAME_SEC));
    for (let i = 0; i < samples.length; i++) {
      // Selisih antar-sampel menonjolkan nada tinggi (pukulan) dan menekan gemuruh angin.
      const diff = samples[i] - this.previous;
      this.previous = samples[i];
      this.energy += diff * diff;
      if (++this.count < size) continue;
      const db = 10 * Math.log10(this.energy / size + 1e-10);
      this.energy = 0;
      this.count = 0;
      const hit = this.frame(db, start + i / sampleRate);
      if (hit) hits.push(hit);
    }
    return hits;
  }

  private frame(db: number, t: number): Hit | null {
    this.startedAt ??= t;
    this.floor ??= db;
    if (t - this.startedAt < WARMUP_SEC) {
      this.floor += (db - this.floor) * 0.1;
      this.recent = [db];
      return null;
    }
    const floor = Math.max(this.floor, MIN_DB - this.thresholds.weakHitDb);
    const before = this.recent.length ? Math.max(...this.recent) : db;
    this.recent.push(db);
    if (this.recent.length > 4) this.recent.shift();
    // Turun cepat, naik pelan: satu pukulan tidak menaikkan suara latar.
    this.floor += (db - this.floor) * (db < this.floor ? 0.05 : 0.004);

    const above = db - floor;
    if (db < MIN_DB || above < this.thresholds.weakHitDb || db - before < RISE_DB || t - this.lastHit < REFRACTORY_SEC) return null;
    this.lastHit = t;
    return { t, strong: above >= this.thresholds.hitDb };
  }
}
