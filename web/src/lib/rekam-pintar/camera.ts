/** Kamera belakang + mikrofon. Pengolah suara HP dimatikan: ia meredam bunyi pukulan. */
export function openCamera(deviceId?: string): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    video: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: "environment" } }),
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 30, max: 30 },
    },
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
}

export const stopStream = (stream: MediaStream | null) => stream?.getTracks().forEach((track) => track.stop());

export type Lens = { id: string; label: string };

/** Lensa belakang yang ditawarkan browser. Nama lensa baru terbaca setelah izin kamera diberikan. */
export async function backLenses(): Promise<Lens[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === "videoinput" && d.deviceId && !/front|depan|facetime/i.test(d.label))
    .map((d, i) => ({ id: d.deviceId, label: d.label || `Kamera ${i + 1}` }));
}

/** Yang kurang di browser ini, atau null bila semua ada. */
export function missingFeature(): string | null {
  if (!window.isSecureContext) return "Halaman harus dibuka lewat HTTPS.";
  if (/Instagram|FBAN|FBAV|WhatsApp|Line\//i.test(navigator.userAgent)) return "Kamu membuka ini dari dalam aplikasi lain. Buka di Safari atau Chrome.";
  if (!("VideoEncoder" in window) || !("OffscreenCanvas" in window) || !navigator.storage?.getDirectory || !navigator.mediaDevices)
    return "Browser ini belum mendukung. Pakai iPhone dengan iOS 18 ke atas atau Chrome Android terbaru.";
  // iOS 17 belum bisa mengambil gambar kamera langsung ke encoder.
  if (Number(navigator.userAgent.match(/iPhone OS (\d+)_/)?.[1] ?? 18) < 18) return "Perbarui iPhone ke iOS 18 atau lebih baru dulu.";
  return null;
}

/** Tab Private di Safari punya penyimpanan, tetapi setiap pemakaiannya gagal: rekaman tidak akan tersimpan. */
export async function storageBlocked(): Promise<string | null> {
  try {
    const root = await navigator.storage.getDirectory();
    await root.getDirectoryHandle("rekam-pintar", { create: true });
    return null;
  } catch {
    return "Penyimpanan browser tidak bisa dipakai. Kalau ini tab Private / Incognito, buka link-nya di tab biasa.";
  }
}

type Battery = { level: number };
/** Persen baterai, atau null (Safari tidak menyediakannya). */
export async function batteryLevel(): Promise<number | null> {
  const nav = navigator as Navigator & { getBattery?: () => Promise<Battery> };
  const battery = await nav.getBattery?.().catch(() => null);
  return battery ? Math.round(battery.level * 100) : null;
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Unduhan file besar membaca URL ini beberapa saat setelah klik.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

export function spoken(seconds: number) {
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  return [minutes && `${minutes} mnt`, (total % 60 || !minutes) && `${total % 60} dtk`].filter(Boolean).join(" ");
}

export const megabytes = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1).replace(".", ",")} GB` : `${Math.round(bytes / 1e6)} MB`);
