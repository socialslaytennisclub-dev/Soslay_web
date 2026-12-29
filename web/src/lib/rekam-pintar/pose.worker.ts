import { PoseLandmarker, type NormalizedLandmark } from "@mediapipe/tasks-vision";
import { COURT_LENGTH, COURT_WIDTH, courtMap, type Corners, type CourtMap } from "./court";
import type { Player } from "./rally-machine";

/**
 * Pembaca pose pemain. Model pose melihat gambar 224 px, jadi pemain di baseline jauh hilang bila
 * seluruh gambar dikirim. Karena itu yang dikirim hanya potongan: sekitar pemain yang sudah
 * ditemukan, ditambah potongan baseline yang dicek bergiliran untuk mencari pemain baru.
 */
const MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
const CROP = 320;
/** Lebar satu potongan baseline (meter) dan banyaknya potongan baru per gambar. */
const TILE_M = 4.6;
const TILES_PER_FRAME = 2;
const MAX_TRACKS = 4;

/** Kotak pemain untuk panel debug, dalam 0–1 dari gambar. */
export type PlayerBox = Player & { box: { x: number; y: number; w: number; h: number } };
export type PoseRequest = { type: "init" } | { type: "corners"; corners: Corners } | { type: "frame"; id: number; bitmap: ImageBitmap };
export type PoseReply = { type: "ready"; delegate: string } | { type: "failed"; error: string } | { type: "players"; id: number; players: PlayerBox[]; error?: string };

/** MediaPipe mengirim statistik pemakaian ke Google. Di sini diblokir: tidak ada yang keluar dari HP. */
const realFetch = self.fetch.bind(self);
self.fetch = (input, init) =>
  String(input instanceof Request ? input.url : input).startsWith("https://odml.pa.googleapis.com/") ? Promise.reject(new TypeError("diblokir")) : realFetch(input, init);

type Square = { x: number; y: number; size: number };
type Track = { id: number; footX: number; footY: number; height: number; missed: number };
type Found = { footX: number; footY: number; height: number; armsUp: boolean };

const canvas = new OffscreenCanvas(CROP, CROP);
const context = canvas.getContext("2d", { willReadFrequently: false })!;
let landmarker: PoseLandmarker | null = null;
let corners: Corners | null = null;
let map: { court: CourtMap; tiles: Square[]; width: number; height: number } | null = null;
let tracks: Track[] = [];
let nextId = 1;
let nextTile = 0;

/** WASM ikut di-deploy bersama web ini: CDN publik bisa sangat lambat (13 MB), dan versinya selalu sama dengan paketnya. */
const wasmFiles = (module: boolean) =>
  module
    ? {
        wasmLoaderPath: new URL("@mediapipe/tasks-vision/vision_wasm_module_internal.js", import.meta.url).href,
        wasmBinaryPath: new URL("@mediapipe/tasks-vision/vision_wasm_module_internal.wasm", import.meta.url).href,
      }
    : {
        wasmLoaderPath: new URL("@mediapipe/tasks-vision/vision_wasm_internal.js", import.meta.url).href,
        wasmBinaryPath: new URL("@mediapipe/tasks-vision/vision_wasm_internal.wasm", import.meta.url).href,
      };

/** Bundler boleh membungkus worker ini sebagai module atau klasik; berkas WASM-nya harus yang sejenis. */
function isModuleWorker() {
  try {
    (self as unknown as { importScripts: () => void }).importScripts();
    return false;
  } catch {
    return true;
  }
}

async function init(): Promise<string> {
  const files = wasmFiles(isModuleWorker());
  const create = (delegate: "GPU" | "CPU") =>
    PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: MODEL, delegate },
      runningMode: "IMAGE",
      numPoses: 2,
      minPoseDetectionConfidence: 0.4,
      minPosePresenceConfidence: 0.4,
    });
  try {
    landmarker = await create("GPU");
    return "GPU";
  } catch {
    landmarker = await create("CPU");
    return "CPU";
  }
}

function layout(width: number, height: number) {
  if (map?.width === width && map.height === height) return map;
  const court = corners && courtMap(corners, width, height);
  if (!court) return null;
  const tiles: Square[] = [];
  const count = Math.ceil((COURT_WIDTH + 2) / (TILE_M * 0.8));
  for (let i = 0; i < count; i++) {
    // Selang-seling dekat/jauh supaya kedua baseline sama sering dicek.
    for (const y of [-1, COURT_LENGTH + 1.5]) {
      const x = -1 + ((COURT_WIDTH + 2) * (i + 0.5)) / count;
      const size = court.scaleAt({ x, y }) * TILE_M;
      const foot = court.toImage({ x, y });
      const tile = { x: foot.x - size / 2, y: foot.y - size * 0.8, size };
      if (tile.x < width && tile.x + size > 0 && tile.y < height && tile.y + size > 0) tiles.push(tile);
    }
  }
  map = { court, tiles, width, height };
  return map;
}

function look(bitmap: ImageBitmap, { x, y, size }: Square): Found[] {
  context.fillStyle = "#000";
  context.fillRect(0, 0, CROP, CROP);
  context.drawImage(bitmap, x, y, size, size, 0, 0, CROP, CROP);
  const result = landmarker!.detect(canvas);
  const found = result.landmarks.map((l) => person(l, x, y, size)).filter((f): f is Found => f !== null);
  result.close();
  return found;
}

const NOSE = 0;
const SHOULDERS = [11, 12];
const WRISTS = [15, 16];
const HIPS = [23, 24];
const FEET = [27, 28, 29, 30];

function person(l: NormalizedLandmark[], x: number, y: number, size: number): Found | null {
  if ([...SHOULDERS, ...HIPS].some((i) => (l[i].visibility ?? 0) < 0.5)) return null;
  const footY = Math.max(...FEET.map((i) => l[i].y));
  const height = (footY - l[NOSE].y) / 0.92;
  if (height <= 0) return null;
  return {
    footX: x + ((l[27].x + l[28].x) / 2) * size,
    footY: y + footY * size,
    height: height * size,
    armsUp: WRISTS.some((i) => (l[i].visibility ?? 0) > 0.4 && l[i].y < l[NOSE].y - 0.06 * height),
  };
}

/** Pemain di sekitar lapangan dengan tinggi masuk akal — bukan penonton, bayangan, atau court sebelah. */
function plausible({ footX, footY, height }: Found, court: CourtMap) {
  const at = court.toCourt({ x: footX, y: footY });
  if (!(at.x > -3 && at.x < COURT_WIDTH + 3 && at.y > -6 && at.y < COURT_LENGTH + 7)) return false;
  const meters = height / court.scaleAt(at);
  return meters > 0.9 && meters < 2.8;
}

/** Kaki di tempat yang sama, atau kepala di tempat yang sama (badan atas saja yang terbaca). */
function samePerson(a: Found, b: Found) {
  const height = Math.max(a.height, b.height);
  const near = (dx: number, dy: number, limit: number) => Math.hypot(dx, dy) < limit * height;
  const headGap = a.footY - a.height - (b.footY - b.height);
  return near(a.footX - b.footX, a.footY - b.footY, 0.35) || near(a.footX - b.footX, headGap, 0.25);
}

function detect(bitmap: ImageBitmap): PlayerBox[] {
  const view = layout(bitmap.width, bitmap.height);
  if (!view || !landmarker) return [];
  const { court, tiles } = view;
  const found: Found[] = [];
  const add = (f: Found) => {
    if (!plausible(f, court)) return;
    const twin = found.findIndex((o) => samePerson(o, f));
    if (twin < 0) found.push(f);
    else if (f.height > found[twin].height) found[twin] = f;
  };
  for (const { footX, footY, height } of tracks) {
    const size = height * 1.9;
    look(bitmap, { x: footX - size / 2, y: footY - size * 0.78, size }).forEach(add);
  }
  for (let i = 0; i < Math.min(TILES_PER_FRAME, tiles.length); i++) look(bitmap, tiles[nextTile++ % tiles.length]).forEach(add);

  const next: (Track & { armsUp?: boolean })[] = [];
  const free = new Set(tracks);
  for (const f of found) {
    let best: Track | null = null;
    let nearest = 0.8 * f.height;
    for (const track of free) {
      const d = Math.hypot(track.footX - f.footX, track.footY - f.footY);
      if (d < nearest) [best, nearest] = [track, d];
    }
    if (best) free.delete(best);
    next.push({ id: best?.id ?? nextId++, footX: f.footX, footY: f.footY, height: f.height, missed: 0, armsUp: f.armsUp });
  }
  const seen = next.slice(0, MAX_TRACKS);
  // Pemain yang hilang sebentar (tertutup / buram) tetap dicari di tempat terakhirnya.
  tracks = [...seen, ...[...free].map((t) => ({ ...t, missed: t.missed + 1 })).filter((t) => t.missed <= 4)].slice(0, MAX_TRACKS);

  return seen.map(({ id, footX, footY, height, armsUp }) => ({
    id,
    ...court.toCourt({ x: footX, y: footY }),
    armsUp: armsUp ?? false,
    box: {
      x: (footX - height * 0.25) / bitmap.width,
      y: (footY - height) / bitmap.height,
      w: (height * 0.5) / bitmap.width,
      h: height / bitmap.height,
    },
  }));
}

const reply = (message: PoseReply) => self.postMessage(message);
const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

self.onmessage = async ({ data }: MessageEvent<PoseRequest>) => {
  if (data.type === "init") {
    try {
      reply({ type: "ready", delegate: await init() });
    } catch (error) {
      reply({ type: "failed", error: text(error) });
    }
  } else if (data.type === "corners") {
    corners = data.corners;
    map = null;
    tracks = [];
  } else {
    try {
      reply({ type: "players", id: data.id, players: detect(data.bitmap) });
    } catch (error) {
      reply({ type: "players", id: data.id, players: [], error: text(error) });
    } finally {
      data.bitmap.close();
    }
  }
};
