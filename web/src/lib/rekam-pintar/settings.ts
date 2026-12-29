/** Angka Rekam Pintar yang bisa diubah dari panel debug (disimpan di browser). */
export type RecSettings = {
  /** Pemain diam sekian detik di posisi servis → mulai klip. */
  stillSec: number;
  /** Detik maksimal sebelum servis dipukul yang ikut disimpan (pantulan bola). */
  preServeSec: number;
  /** Detik tanpa rally → klip selesai. */
  quietSec: number;
  /** Detik tanpa servis → klip dibuang. */
  noServeSec: number;
  /** Berapa kali per detik gambar dianalisis. */
  detectFps: number;
  /** Suara pukulan: berapa dB di atas suara latar. */
  hitDb: number;
  /** Suara lemah: belum tentu pukulan, tapi cukup untuk "ragu → simpan". */
  weakHitDb: number;
  /** Kecepatan lari (m/detik) yang dianggap rally masih berjalan. */
  runSpeed: number;
  bitrateMbps: number;
  saveFull: boolean;
};

export const DEFAULT_SETTINGS: RecSettings = {
  stillSec: 1,
  preServeSec: 10,
  quietSec: 2,
  noServeSec: 20,
  detectFps: 8,
  hitDb: 18,
  weakHitDb: 11,
  runSpeed: 2.5,
  bitrateMbps: 8,
  saveFull: false,
};

type NumberKey = { [K in keyof RecSettings]: RecSettings[K] extends number ? K : never }[keyof RecSettings];

export const SETTING_FIELDS: { key: NumberKey; label: string; min: number; max: number; step: number }[] = [
  { key: "stillSec", label: "Diam sebelum mulai (dtk)", min: 0.3, max: 5, step: 0.1 },
  { key: "preServeSec", label: "Simpan sebelum servis (dtk)", min: 1, max: 20, step: 1 },
  { key: "quietSec", label: "Tanpa rally → selesai (dtk)", min: 0.5, max: 10, step: 0.5 },
  { key: "noServeSec", label: "Tanpa servis → buang (dtk)", min: 5, max: 60, step: 1 },
  { key: "detectFps", label: "Analisis per detik", min: 2, max: 15, step: 1 },
  { key: "hitDb", label: "Pukulan jelas (dB)", min: 6, max: 40, step: 1 },
  { key: "weakHitDb", label: "Pukulan ragu (dB)", min: 3, max: 30, step: 1 },
  { key: "runSpeed", label: "Lari = rally (m/dtk)", min: 1, max: 6, step: 0.1 },
  { key: "bitrateMbps", label: "Kualitas video (Mbps)", min: 2, max: 20, step: 1 },
];

const KEY = "soslay.rekam-pintar.settings";

export function loadSettings(): RecSettings {
  const settings = { ...DEFAULT_SETTINGS };
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<RecSettings>;
    for (const { key, min, max } of SETTING_FIELDS) {
      const value = stored[key];
      if (typeof value === "number" && value >= min && value <= max) settings[key] = value;
    }
    settings.saveFull = stored.saveFull === true;
  } catch {
    // Isi rusak / penyimpanan diblokir → pakai angka awal.
  }
  return settings;
}

export function saveSettings(settings: RecSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Mode privat: angka hanya berlaku sampai halaman ditutup.
  }
}
