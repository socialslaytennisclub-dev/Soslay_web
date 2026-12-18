import type { RoomId } from "@/lib/office/types";

/**
 * Tata letak satu lantai kantor (satuan ≈ meter). x ke kanan, z ke arah penonton, y ke atas.
 * Gedung: x −20..14, z −14..14. Lapangan tenis di luar gedung sebelah kanan.
 */

export type Vec2 = [number, number];
export type Rect = { x0: number; x1: number; z0: number; z1: number };

/** Lapangan padel (skala sama dengan tenis, ±0,75): 15 × 7,5, net di tengah sumbu x. */
export const PADEL = { x0: 16.25, x1: 31.25, z0: -20.25, z1: -12.75, cx: 23.75, cz: -16.5 };

export const BUILDING: Rect = { x0: -20, x1: 14, z0: -14, z1: 14 };

export const ROOMS: Record<RoomId, { label: string; rect: Rect; soon?: boolean }> = {
  produk: { label: "Produk", rect: { x0: -20, x1: -9, z0: -14, z1: -5 } },
  development: { label: "Development", rect: { x0: -9, x1: 2, z0: -14, z1: -5 } },
  townhall: { label: "Town hall", rect: { x0: 2, x1: 14, z0: -14, z1: -2 } },
  operasional: { label: "Operasional", rect: { x0: -20, x1: -3, z0: -5, z1: 6 } },
  meeting: { label: "Meeting kecil", rect: { x0: -2, x1: 3, z0: 1.5, z1: 7.5 } },
  lobi: { label: "Lobi", rect: { x0: -20, x1: -3, z0: 8, z1: 14 } },
  // Di taman depan lobi (luar gedung), kiri jalan masuk: tidak mengubah ruangan yang ada.
  kafe: { label: "Coffee shop", rect: { x0: -14, x1: -6.8, z0: 15.6, z1: 20.6 } },
  // Sayap barat, di kiri Operasional (masuk lewat pintu di dinding barat Operasional).
  hiburan: { label: "Entertainment", rect: { x0: -32, x1: -20, z0: -5, z1: 6 } },
  owner: { label: "Ruang owner", rect: { x0: 3, x1: 14, z0: 2, z1: 14 } },
  lapangan: { label: "Lapangan tenis", rect: { x0: 17.5, x1: 29.5, z0: -10, z1: 12 } },
  // Di belakang lapangan tenis (arah dinding belakang gedung), memanjang sejajar sumbu x.
  padel: { label: "Lapangan padel", rect: { x0: 15.5, x1: 32, z0: -21.5, z1: -11.5 } },
};

export const ROOM_ORDER: RoomId[] = ["lobi", "kafe", "hiburan", "owner", "meeting", "townhall", "operasional", "produk", "development", "lapangan", "padel"];

export const rectCenter = (r: Rect): Vec2 => [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2];

/** Ruangan tempat titik (x, z) berada (untuk meredupkan karakter di luar ruangan yang difokus). */
export function roomAt(x: number, z: number): RoomId | "outside" | "hall" {
  for (const id of ROOM_ORDER) {
    const r = ROOMS[id].rect;
    if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return id;
  }
  const b = BUILDING;
  return x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 ? "hall" : "outside";
}

// ── Titik jalan ───────────────────────────────────────────────────────────────
export const OUT: Vec2 = [-5, 19];
export const DOOR: Vec2 = [-5, 14];
/** Depan meja resepsionis: pegawai menyapa di sini saat datang & pulang. */
export const GREET: Vec2 = [-12.5, 11.4];
export const RECEPTIONIST_SEAT: Vec2 = [-12.5, 9];
const LOBBY_EXIT: Vec2 = [-4.5, 9.4];
export const HUB: Vec2 = [-2.4, 7];
const CORRIDOR: Vec2 = [-2.4, 0.6];
/** Lorong tengah Operasional (antara dua baris meja). */
const OPS_AISLE_Z = 0.9;
const pathLength = (p: Vec2[]) => p.reduce((n, q, i) => (i ? n + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);
/** Pintu kaca Produk ↔ Operasional (dinding z −5), segaris lorong meja x −10,6. */
export const PRODUK_DOOR = { x0: -11.4, x1: -9.8 };

export const MEETING_CENTER: Vec2 = [0.5, 4.5];
export const TOWNHALL_STAGE: Vec2 = [8, -12];

/** Meja: posisi meja (pusat) dan arah duduk (selalu menghadap +z, ke penonton, seperti mockup). */
export type Desk = { id: string; room: RoomId; x: number; z: number; big?: boolean };

export const DESKS: Desk[] = [
  // Meja owner di tengah ruangan, sejajar meja Sarah (bersebelahan, dipisah lorong OWNER_LANE_X).
  { id: "angga", room: "owner", x: 7.2, z: 7.4, big: true },
  // Meja PA berderet di sisi kanan ruang owner (Ara, Sarah, Wanda); jalannya lewat lorong OWNER_LANE_X di kirinya.
  { id: "ara", room: "owner", x: 11.6, z: 10 },
  { id: "sarah", room: "owner", x: 11.6, z: 7.4 },
  { id: "dinan", room: "owner", x: 11.6, z: 4.8 },
  { id: "luna", room: "operasional", x: -16.5, z: -1.5 },
  { id: "kira", room: "operasional", x: -12, z: -1.5 },
  { id: "cindy", room: "operasional", x: -16.5, z: 3.6 },
  { id: "dinda", room: "operasional", x: -12, z: 3.6 },
  { id: "raka", room: "operasional", x: -7.5, z: 3.6 },
  { id: "nadia", room: "produk", x: -16.5, z: -9 },
  { id: "andy", room: "produk", x: -12, z: -9 },
  // Tech Lead di depan-tengah; Developer & QA di baris belakang, kiri-kanan (lorong samping meja tidak terhalang
  // meja Steve). Lorong depan tetap z -6,6.
  { id: "steve", room: "development", x: -3.5, z: -8 },
  { id: "arif", room: "development", x: -6.5, z: -11 },
  { id: "putri", room: "development", x: -1.3, z: -11 },
];

export const deskSeat = (d: Desk): Vec2 => [d.x, d.z - (d.big ? 1.3 : 1.0)];

/** Ruang kerja dengan lorong di antara baris meja (pindah antar meja cukup lewat lorong itu). */
const AISLE_ROOMS: RoomId[] = ["operasional", "produk", "development"];

/** Ruang owner: lorong antara meja owner (x ≤ 8,6) dan deret meja PA (x ≥ 10,55), lalu ke pintu (z 6,6). */
const OWNER_LANE_X = 9.7;
const OWNER_DOOR_Z = 6.6;
/** Dari dalam ruang owner keluar pintu ke HUB. */
const OWNER_DOOR_PATH: Vec2[] = [[4.2, OWNER_DOOR_Z], [2, OWNER_DOOR_Z], HUB];
/**
 * Lajur di belakang kursi owner (kursi di z meja − 1,3; sandaran ±0,3): pegawai PA & tamu meja owner lewat sini
 * ke pintu, tidak menembus celah sempit antara kursi owner dan mejanya (meja owner sejajar pintu).
 */
const OWNER_BACK_Z = DESKS.find((d) => d.big)!.z - 2.2;

/** Titik dari depan meja sampai HUB, per ruangan. */
function roomToHub(desk: Desk): Vec2[] {
  const [sx, sz] = deskSeat(desk);
  switch (desk.room) {
    case "operasional":
      return [[sx + 1.4, sz], [sx + 1.4, OPS_AISLE_Z], CORRIDOR, HUB];
    case "owner":
      return desk.big ? [[sx - 1.8, sz], ...OWNER_DOOR_PATH] : [[OWNER_LANE_X, sz], [OWNER_LANE_X, OWNER_BACK_Z], [4.2, OWNER_BACK_Z], ...OWNER_DOOR_PATH];
    case "produk": {
      // Lewat pintu ke Operasional, lalu lorong Operasional ke koridor.
      const door = (PRODUK_DOOR.x0 + PRODUK_DOOR.x1) / 2;
      const lane: Vec2[] = Math.abs(sx + 1.4 - door) < 0.05 ? [] : [[sx + 1.4, -6.6]];
      return [[sx + 1.4, sz], ...lane, [door, -6.6], [door, -5], [door, -2.5], [door, OPS_AISLE_Z], CORRIDOR, HUB];
    }
    case "development":
      return [[sx + 1.4, sz], [sx + 1.4, -6.6], [-1, -6.6], [-1, -3], CORRIDOR, HUB];
    default:
      return [HUB];
  }
}

export type Place =
  | { kind: "out" }
  | { kind: "desk"; desk: Desk }
  | { kind: "townhall"; seat: number }
  | { kind: "meeting"; seat: number }
  | { kind: "ownerchat"; seat: number }
  /** Istirahat siang: duduk di coffee shop / berdiri ngobrol di lobi. */
  | { kind: "cafe"; seat: number }
  | { kind: "lobby"; spot: number }
  /** Owner berdiri bicara di depan panggung town hall, menghadap penonton. */
  | { kind: "stage" }
  | { kind: "fun"; seat: number }
  /** Dance party di town hall: berdiri berjoget di panggung atau di lantai depan panggung. */
  | { kind: "dance"; spot: number }
  /** Mia (resepsionis): di samping meja resepsionis, di dalam (belakang meja), atau duduk di kursinya. */
  | { kind: "reception"; spot: ReceptionSpot }
  /** Mia menghampiri meja pegawai: berdiri di sebelah kursi, menghadap laptop. */
  | { kind: "visit"; desk: Desk; owner?: boolean }
  /** Mia ikut ngobrol di lobi saat istirahat: berdiri di sebelah pegawai yang berdiri di titik lobi `spot`. */
  | { kind: "mingle"; spot: number }
  /** Mia catwalk di lorong tengah town hall saat dance party: 0 = belakang, 1 = tengah depan (tempat joget). */
  | { kind: "runway"; spot: number };

// ── Mia (resepsionis) ───────────────────────────────────────────────────────
export type ReceptionSpot = "inside" | "seat";
/** Meja resepsionis: x −14,2–−10,8, z 9,6–10,4; kursi di belakangnya (z 9) menghadap pintu (+z). */
const RECEPTION: Record<ReceptionSpot, { p: Vec2; facing: number }> = {
  inside: { p: [-11.4, 9.0], facing: 0 }, // di dalam, belakang meja, menghadap pintu
  seat: { p: RECEPTIONIST_SEAT, facing: 0 },
};
/** Simpul depan meja resepsionis (di luar jalur ke meja tamu) tempat semua jalur Mia di lobi bertemu. */
const RECEPTION_JOIN: Vec2 = [-10.3, 10.6];
const receptionPath = (spot: ReceptionSpot): Vec2[] =>
  spot === "inside"
    ? [RECEPTION.inside.p, [-10.3, 9.0], RECEPTION_JOIN]
    : [RECEPTION.seat.p, RECEPTION.inside.p, [-10.3, 9.0], RECEPTION_JOIN];
/**
 * Titik berdiri di sebelah kanan kursi pegawai. Mia sedikit ke depan (ke arah laptop); owner sedikit ke
 * belakang (memantau dari samping kursi), jadi keduanya tidak bertumpuk bila mampir ke meja yang sama.
 */
export const visitSpot = (d: Desk, owner = false): Vec2 => {
  const [sx, sz] = deskSeat(d);
  return [sx + 1.25, sz + (owner ? -0.45 : 0.35)]; // agak berjarak supaya pegawai & tamu sama-sama terlihat
};
/** Lorong tengah town hall (antara kolom kursi ke-4 dan ke-5). */
export const RUNWAY: Vec2[] = [
  [8.15, -3.0],
  [8.15, -10.0],
];

// ── Entertainment room ──────────────────────────────────────────────────────
export type FunActivity = "game" | "tv" | "massage";
/** Sofa main PS (2) & sofa nonton Netflix (2) menghadap TV di dinding utara (−z); kursi pijat (2) di dinding barat. */
export const FUN_SOFAS = { game: -28.4, tv: -23.6, z: -1.9, half: 0.45 };
export const FUN_SEATS: { p: Vec2; facing: number; act: FunActivity }[] = [
  { p: [FUN_SOFAS.game - FUN_SOFAS.half, FUN_SOFAS.z], facing: Math.PI, act: "game" },
  { p: [FUN_SOFAS.game + FUN_SOFAS.half, FUN_SOFAS.z], facing: Math.PI, act: "game" },
  { p: [FUN_SOFAS.tv - FUN_SOFAS.half, FUN_SOFAS.z], facing: Math.PI, act: "tv" },
  { p: [FUN_SOFAS.tv + FUN_SOFAS.half, FUN_SOFAS.z], facing: Math.PI, act: "tv" },
  { p: [-31, 2.3], facing: Math.PI / 2, act: "massage" },
  { p: [-31, 3.9], facing: Math.PI / 2, act: "massage" },
];
/** Urutan pengisian: orang pertama-ketiga mencoba tiga kegiatan berbeda. */
const FUN_ORDER = [0, 2, 4, 1, 3, 5];
const funSeatOf = (i: number) => FUN_SEATS[FUN_ORDER[Math.min(i, FUN_ORDER.length - 1)]];
export const funActivity = (i: number): FunActivity => funSeatOf(i).act;
/** Pintu tembus di dinding barat Operasional (x = −20), sejajar lorong antar baris meja (z = 0,9). */
export const FUN_DOOR = { z0: 0.1, z1: 1.7 };
const FUN_AISLE_Z = 0.9;
/** Lorong depan TV (untuk sofa) & lorong depan kursi pijat (x). */
const FUN_TV_LANE_Z = -3.4;
const FUN_MASSAGE_LANE_X = -29.9;

/** Tempat yang ditempati sambil berdiri (bukan duduk). */
export const standsAt = (p: Place) =>
  p.kind === "lobby" || p.kind === "stage" || p.kind === "dance" || p.kind === "visit" || p.kind === "runway" || p.kind === "mingle" || (p.kind === "reception" && p.spot === "inside");
/** Titik owner di depan panggung (di lorong tengah, antara panggung dan baris kursi pertama). */
export const STAGE_SPOT: Vec2 = [8.15, -10.7];

// ── Dance party (town hall) ─────────────────────────────────────────────────
/** Panggung town hall (lihat Building.tsx): kotak x 4–12, z −14–−11,6, tinggi 0,45. */
const STAGE_TOP = { x0: 4, x1: 12, z0: -14, z1: -11.6, h: 0.45 };
/** Tinggi lantai di (x, z): di atas panggung naik 0,45. */
export const floorY = (x: number, z: number) =>
  x > STAGE_TOP.x0 && x < STAGE_TOP.x1 && z > STAGE_TOP.z0 && z < STAGE_TOP.z1 ? STAGE_TOP.h : 0;
/**
 * Titik joget: 6 di panggung (dua baris zig-zag, di antara speaker x 4,6 / 11,4, kiri podium x 10,2) dan
 * 10 di lantai depan panggung (dua baris zig-zag, baris kursi pertama di z −8,6). Baris digeser setengah
 * jarak supaya dari sudut kamera isometrik penari tidak saling menutupi; jarak antar titik ≥ 1,5 dan lorong
 * catwalk Mia (x 8,15) dibiarkan kosong. Cukup untuk 16 penari (semua pegawai + owner).
 */
export const DANCE_SPOTS: Vec2[] = [
  // Panggung
  [5.6, -12.3],
  [7.2, -12.3],
  [8.8, -12.3],
  [6.4, -13.4],
  [8.0, -13.4],
  [9.6, -13.4],
  // Lantai, baris dekat panggung
  [3.7, -10.8], // rak buku dinding kiri di x ≤ 2,83, z −10,8…−9,2 (jarak ≥ 0,85)
  [5.0, -10.8],
  [6.6, -10.8],
  [9.7, -10.8],
  [11.4, -10.8],
  [13.1, -10.8],
  // Lantai, baris dekat kursi (zig-zag)
  [4.15, -9.6],
  [5.8, -9.6],
  [10.55, -9.6],
  [12.25, -9.6],
];
/** Enam titik pertama DANCE_SPOTS ada di panggung, sisanya di lantai. */
export const DANCE_STAGE_SPOTS = 6;
const DANCE_LANE_Z = -10.3;
/**
 * Lajur ke titik panggung: di lantai, di antara baris lantai depan (z −10,8) dan tepi panggung (z −11,6),
 * supaya kaki tidak menembus sisi depan panggung saat menyusur; naik panggung tegak lurus dari sini.
 */
const DANCE_STAGE_LANE_Z = -11.25;
/** Penari di lantai saling berhadapan ke tengah lantai joget; penari panggung menghadap penonton. */
const DANCE_CENTER: Vec2 = [8.2, -10.4];
const danceSpot = (i: number) => DANCE_SPOTS[i % DANCE_SPOTS.length];

// ── Coffee shop & lobi (istirahat siang) ────────────────────────────────────
/** Meja bundar coffee shop; tiap meja 2 kursi berhadapan (kiri menghadap +x, kanan menghadap −x). */
export const CAFE_TABLES: Vec2[] = [
  [-11, 16.9],
  [-8.4, 16.9],
  [-9.7, 19.3],
];
const CAFE_SEAT_DX = 0.75;
export const CAFE_SEATS = CAFE_TABLES.length * 2;
const cafeTable = (i: number) => CAFE_TABLES[Math.floor(Math.min(i, CAFE_SEATS - 1) / 2)];
export function cafeSeat(i: number): Vec2 {
  const [x, z] = cafeTable(i);
  return [x + (i % 2 ? CAFE_SEAT_DX : -CAFE_SEAT_DX), z];
}
/** Lorong di depan (sisi gedung) tiap baris meja. */
const cafeLane = (i: number) => cafeTable(i)[1] - 0.9;
/** Ujung jalan setapak depan pintu, tempat belok ke coffee shop. */
const CAFE_GATE: Vec2 = [-5, 15.3];

/** Titik berdiri ngobrol di lobi: dua kelompok (sekitar meja tamu dan dekat dinding barat), diisi berpasangan. */
const LOBBY_GROUPS: { center: Vec2; spots: Vec2[] }[] = [
  { center: [-8.6, 11.1], spots: [[-9.9, 10.5], [-7.3, 10.5], [-8.6, 9.8]] },
  { center: [-16, 11.2], spots: [[-16.9, 10.6], [-15.1, 10.6], [-16, 11.9]] },
];
const LOBBY_ORDER: [number, number][] = [[0, 0], [0, 1], [1, 0], [1, 1], [0, 2], [1, 2]];
export const LOBBY_SPOTS = LOBBY_ORDER.length;
const lobbyGroup = (i: number) => LOBBY_ORDER[Math.min(i, LOBBY_SPOTS - 1)];
export function lobbySpot(i: number): Vec2 {
  const [g, k] = lobbyGroup(i);
  return LOBBY_GROUPS[g].spots[k];
}
/** Sebelah kanan pegawai di titik lobi i (dilihat dari tengah kelompok), sedikit keluar dari lingkaran. */
function mingleSpot(i: number): Vec2 {
  const [x, z] = lobbySpot(i);
  const [cx, cz] = LOBBY_GROUPS[lobbyGroup(i)[0]].center;
  const l = Math.hypot(x - cx, z - cz) || 1;
  const [dx, dz] = [(x - cx) / l, (z - cz) / l];
  return [x - dz * 1.1 + dx * 0.2, z + dx * 1.1 + dz * 0.2];
}

/** Kursi tamu di seberang meja owner (menghadap owner) untuk karakter yang lagi ngobrol sama owner. */
const OWNER_DESK = DESKS.find((d) => d.big)!;
export const OWNER_GUEST_CHAIRS: Vec2[] = [
  [OWNER_DESK.x, OWNER_DESK.z + 1.4],
  [OWNER_DESK.x + 1.3, OWNER_DESK.z + 1.4],
  [OWNER_DESK.x - 1.3, OWNER_DESK.z + 1.4],
];
const ownerGuestSeat = (i: number): Vec2 => OWNER_GUEST_CHAIRS[Math.min(i, OWNER_GUEST_CHAIRS.length - 1)];
/** Lorong di belakang kursi tamu (antara meja owner dan dinding depan). */
const OWNER_AISLE_Z = OWNER_DESK.z + 2.3;

export function placeSeat(p: Place): Vec2 {
  switch (p.kind) {
    case "out":
      return OUT;
    case "desk":
      return deskSeat(p.desk);
    case "townhall":
      return townhallSeat(p.seat);
    case "stage":
      return STAGE_SPOT;
    case "meeting":
      return meetingSeat(p.seat);
    case "ownerchat":
      return ownerGuestSeat(p.seat);
    case "cafe":
      return cafeSeat(p.seat);
    case "lobby":
      return lobbySpot(p.spot);
    case "fun":
      return funSeatOf(p.seat).p;
    case "dance":
      return danceSpot(p.spot);
    case "reception":
      return RECEPTION[p.spot].p;
    case "visit":
      return visitSpot(p.desk, p.owner);
    case "runway":
      return RUNWAY[p.spot];
    case "mingle":
      return mingleSpot(p.spot);
  }
}

/** Arah hadap saat duduk (radian, 0 = menghadap +z). */
export function placeFacing(p: Place): number {
  if (p.kind === "townhall" || p.kind === "ownerchat") return Math.PI; // menghadap panggung / owner (−z)
  if (p.kind === "stage") return 0; // menghadap penonton (+z)
  if (p.kind === "reception") return RECEPTION[p.spot].facing;
  if (p.kind === "runway") return 0; // menghadap penonton
  if (p.kind === "visit") {
    const [x, z] = visitSpot(p.desk, p.owner);
    // Mia melihat ke laptop; owner melihat ke pegawai yang duduk (gestur ngobrol).
    if (p.owner) {
      const [sx, sz] = deskSeat(p.desk);
      return Math.atan2(sx - x, sz + 0.2 - z);
    }
    return Math.atan2(p.desk.x - x, p.desk.z - 0.25 - z);
  }
  if (p.kind === "dance") {
    const [x, z] = danceSpot(p.spot);
    if (floorY(x, z)) return 0;
    return Math.atan2(DANCE_CENTER[0] - x, DANCE_CENTER[1] - z) + ((p.spot % 3) - 1) * 0.35;
  }
  if (p.kind === "cafe") return p.seat % 2 ? -Math.PI / 2 : Math.PI / 2; // berhadapan di meja
  if (p.kind === "fun") return funSeatOf(p.seat).facing;
  if (p.kind === "lobby" || p.kind === "mingle") {
    const [x, z] = p.kind === "lobby" ? lobbySpot(p.spot) : mingleSpot(p.spot);
    const [cx, cz] = LOBBY_GROUPS[lobbyGroup(p.spot)[0]].center;
    return Math.atan2(cx - x, cz - z);
  }
  if (p.kind === "meeting") {
    const [x, z] = meetingSeat(p.seat);
    return Math.atan2(MEETING_CENTER[0] - x, MEETING_CENTER[1] - z);
  }
  return 0;
}

/** Kursi town hall: baris depan di tengah lebih dulu. */
export const TOWNHALL_CHAIRS: Vec2[] = (() => {
  const out: Vec2[] = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 9; col++) {
      const x = 3.6 + col * 1.1 + (col >= 4 ? 0.9 : 0); // lorong di tengah
      out.push([x, -8.6 + row * 1.25]);
    }
  }
  return out;
})();

function townhallSeat(i: number): Vec2 {
  // Urutan duduk: baris depan, mulai dari tengah.
  const order = [3, 4, 2, 5, 1, 6, 0, 7, 8];
  const row = Math.floor(i / 9);
  return TOWNHALL_CHAIRS[row * 9 + order[i % 9]];
}

export const MEETING_CHAIRS = 4;
const meetingPoint = (i: number, r: number): Vec2 => {
  const a = (i / MEETING_CHAIRS) * Math.PI * 2 + Math.PI / 4;
  return [MEETING_CENTER[0] + Math.sin(a) * r, MEETING_CENTER[1] + Math.cos(a) * r];
};
/** Kursi meeting ke-i (0 = depan-kanan, searah jarum jam). */
export const meetingSeat = (i: number): Vec2 => meetingPoint(i, 1.45);
/**
 * Titik di celah samping kursi meeting ke-i (jarak `r` dari tengah meja), di sisi yang searah jalan keluar:
 * kursi 0, 1 & 3 keluar memutar ke arah sudut kecil, kursi 2 ke arah sudut besar.
 */
const meetingSide = (i: number, r: number): Vec2 => {
  const a = (i / MEETING_CHAIRS) * Math.PI * 2 + Math.PI / 4 + (i === 2 ? 0.45 : -0.45);
  return [MEETING_CENTER[0] + Math.sin(a) * r, MEETING_CENTER[1] + Math.cos(a) * r];
};

/** Ruang owner keluar lewat kiri meja: dari samping kanan kursi memutar di belakang kursi (tidak menembusnya). */
const behindVisit = (desk: Desk, v: Vec2): Vec2 => [v[0], deskSeat(desk)[1] - 0.9];

function toHub(p: Place): Vec2[] {
  switch (p.kind) {
    case "out":
      return [OUT, DOOR, GREET, LOBBY_EXIT, HUB];
    case "desk":
      return [deskSeat(p.desk), ...roomToHub(p.desk)];
    case "townhall": {
      const s = townhallSeat(p.seat);
      return [s, [8.15, s[1]], [8.15, -3], [4, -1.2], CORRIDOR, HUB];
    }
    case "stage":
      return [STAGE_SPOT, [8.15, -3], [4, -1.2], CORRIDOR, HUB];
    case "reception":
      // Sofa langsung ke pintu keluar lobi (tidak balik ke depan meja resepsionis).
      return [...receptionPath(p.spot), LOBBY_EXIT, HUB];
    case "mingle":
      return [mingleSpot(p.spot), ...toHub({ kind: "lobby", spot: p.spot }).slice(1)];
    case "visit": {
      const v = visitSpot(p.desk, p.owner);
      if (p.desk.room !== "owner") return [v, ...roomToHub(p.desk)];
      const back = behindVisit(p.desk, v);
      const hub = roomToHub(p.desk).slice(1);
      // Meja owner: dari belakang kursi lurus ke sisi pintu (bukan serong menyerempet sandaran kursi owner).
      return [v, back, ...(p.desk.big ? [[4.2, back[1]] as Vec2] : [[OWNER_LANE_X, back[1]] as Vec2]), ...hub];
    }
    case "runway":
      return [RUNWAY[p.spot], [8.15, -3], [4, -1.2], CORRIDOR, HUB];
    case "dance": {
      // Lorong tengah antar kursi → lajur depan panggung → titiknya (naik panggung lurus ke atas).
      const s = danceSpot(p.spot);
      // Titik panggung: naik lewat lorong tengah (x 8,15) lalu menyusuri celah di antara baris lantai dan baris
      // depan panggung, jadi tidak menembus penari lantai yang sudah joget.
      const up: Vec2[] = p.spot % DANCE_SPOTS.length < DANCE_STAGE_SPOTS ? [[s[0], DANCE_STAGE_LANE_Z], [8.15, DANCE_STAGE_LANE_Z]] : [[s[0], DANCE_LANE_Z]];
      return [s, ...up, [8.15, DANCE_LANE_Z], [8.15, -3], [4, -1.2], CORRIDOR, HUB];
    }
    case "meeting":
      // Masuk/keluar kursi lewat celah samping kursi (bukan menembus sandaran), lalu lewat sisi luar karpet
      // (kursi 1 & 2 di belakang meja memutar dulu), tidak menembus meja.
      return [
        meetingSeat(p.seat),
        meetingSide(p.seat, 1.5),
        meetingSide(p.seat, 2.1),
        ...(p.seat === 1 ? [meetingPoint(0, 2.1)] : p.seat === 2 ? [meetingPoint(3, 2.1)] : []),
        [MEETING_CENTER[0] - 2.4, MEETING_CENTER[1] + 1.8],
        HUB,
      ];
    case "ownerchat": {
      // Masuk/keluar lewat celah di sebelah kiri kursi (antar kursi), bukan dari belakang sandaran.
      const s = ownerGuestSeat(p.seat);
      const side = s[0] - 0.65;
      return [s, [side, s[1]], [side, OWNER_AISLE_Z], [4.6, OWNER_AISLE_Z], ...OWNER_DOOR_PATH];
    }
    case "cafe": {
      // Keluar lewat pintu depan, lalu menyusuri lorong di depan baris mejanya.
      const s = cafeSeat(p.seat);
      const lane = cafeLane(p.seat);
      return [s, [s[0], lane], [-6.2, lane], CAFE_GATE, DOOR, LOBBY_EXIT, HUB];
    }
    case "fun": {
      // Sofa: lewat lorong depan TV; kursi pijat: lewat depan kursi. Lalu pintu tembus & lorong antar meja Operasional.
      const { p: s, act } = funSeatOf(p.seat);
      const inner: Vec2[] =
        act === "massage"
          ? [[FUN_MASSAGE_LANE_X, s[1]], [FUN_MASSAGE_LANE_X, FUN_AISLE_Z]]
          : [[s[0], FUN_TV_LANE_Z], [-21.2, FUN_TV_LANE_Z], [-21.2, FUN_AISLE_Z]];
      return [s, ...inner, [-18.8, FUN_AISLE_Z], CORRIDOR, HUB];
    }
    case "lobby": {
      const s = lobbySpot(p.spot);
      // Kelompok barat lewat depan resepsionis supaya tidak menembus mejanya.
      return lobbyGroup(p.spot)[0] === 1 ? [s, GREET_PASS, LOBBY_EXIT, HUB] : [s, LOBBY_EXIT, HUB];
    }
  }
}
/** Titik lewat depan resepsionis (sama dengan GREET, tapi bukan GREET supaya tidak memicu lambaian). */
const GREET_PASS: Vec2 = [GREET[0], GREET[1]];

/** Jalan pintas di dalam ruang owner (tanpa lewat pintu): meja PA ↔ kursi tamu, dan owner ↔ mampir ke meja PA. */
function ownerRoomRoute(from: Place, to: Place): Vec2[] | null {
  const own = from.kind === "desk" ? from : to.kind === "desk" ? to : null;
  const pa = from.kind === "visit" ? from : to.kind === "visit" ? to : null;
  if (own?.desk.big && own.desk.room === "owner" && pa && pa.desk.room === "owner" && !pa.desk.big) {
    // Dari kursi owner lurus ke lorong, menyusuri lorong, lalu memutar di belakang kursi PA ke sampingnya.
    const seat = deskSeat(own.desk);
    const v = visitSpot(pa.desk, pa.owner);
    const back = behindVisit(pa.desk, v);
    const path: Vec2[] = [seat, [OWNER_LANE_X, seat[1]], [OWNER_LANE_X, back[1]], back, v];
    return from === own ? path : path.reverse();
  }
  const desk = from.kind === "desk" ? from : to.kind === "desk" ? to : null;
  const chat = from.kind === "ownerchat" ? from : to.kind === "ownerchat" ? to : null;
  if (!desk || !chat || desk.desk.room !== "owner" || desk.desk.big) return null;
  const seat = deskSeat(desk.desk);
  const guest = ownerGuestSeat(chat.seat);
  const gap = OWNER_LANE_X;
  // Masuk kursi tamu lewat celah di sebelah kirinya (bukan dari belakang sandaran).
  const side = guest[0] - 0.65;
  const path: Vec2[] = [seat, [gap, seat[1]], [gap, OWNER_AISLE_Z], [side, OWNER_AISLE_Z], [side, guest[1]], guest];
  return from.kind === "desk" ? path : path.reverse();
}

/** Jalur dari HUB ke tempat tujuan (titik pertama = HUB). */
export const fromHub = (p: Place): Vec2[] => toHub(p).reverse();

/** Jalur dari satu tempat ke tempat lain (lewat HUB). Titik pertama = posisi awal. */
export function route(from: Place, to: Place): Vec2[] {
  const local = ownerRoomRoute(from, to);
  if (local) return local;
  // Pindah di lobi resepsionis / di lorong catwalk: langsung, tidak lewat HUB.
  if (from.kind === "reception" && to.kind === "reception") return [...receptionPath(from.spot), ...receptionPath(to.spot).reverse().slice(1)];
  if (from.kind === "runway" && to.kind === "runway") return [RUNWAY[from.spot], RUNWAY[to.spot]];
  // Meja resepsionis ↔ ngobrol di lobi: langsung (kelompok barat lewat depan resepsionis).
  const rec = from.kind === "reception" ? from : to.kind === "reception" ? to : null;
  const mg = from.kind === "mingle" ? from : to.kind === "mingle" ? to : null;
  if (rec && mg) {
    const path: Vec2[] = [...receptionPath(rec.spot), ...(lobbyGroup(mg.spot)[0] === 1 ? [GREET_PASS] : []), mingleSpot(mg.spot)];
    return from.kind === "reception" ? path : path.reverse();
  }
  const a = toHub(from);
  const b = toHub(to);
  // Meja ↔ meja (atau mampir ke meja) di ruangan kerja yang sama: lewat lorong antar baris meja saja.
  const deskOf = (p: Place) => (p.kind === "desk" || p.kind === "visit" ? p.desk : null);
  const da = deskOf(from);
  const db = deskOf(to);
  if (da && db && da.room === db.room && AISLE_ROOMS.includes(da.room)) {
    // toHub: [titik, samping meja, lorong, …] → sambung lorong ke lorong.
    return [...a.slice(0, 3), ...b.slice(0, 3).reverse()];
  }
  // Jalur ke HUB yang bertemu lebih awal (mis. dua meja di ruangan yang sama lewat lorong yang sama):
  // belok di titik temu pertama, tidak perlu memutar sampai HUB.
  const same = (p: Vec2, q: Vec2) => Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6;
  const options: Vec2[][] = [[...a, ...b.slice().reverse().slice(1)]];
  for (let i = 1; i < a.length; i++) {
    const j = b.findIndex((q) => same(q, a[i]));
    if (j >= 0) {
      options.push([...a.slice(0, i + 1), ...b.slice(0, j).reverse()]);
      break;
    }
  }
  // Operasional ↔ Produk (lewat pintunya): cukup menyusuri lorong tengah Operasional, tidak ke koridor dulu.
  const onAisle = (p: Vec2) => Math.abs(p[1] - OPS_AISLE_Z) < 1e-6 && p[0] < -3;
  const ia = a.findIndex(onAisle);
  const ib = b.findIndex(onAisle);
  if (ia >= 0 && ib >= 0) options.push([...a.slice(0, ia + 1), ...b.slice(0, ib + 1).reverse()]);
  return options.reduce((best, p) => (pathLength(p) < pathLength(best) ? p : best));
}
