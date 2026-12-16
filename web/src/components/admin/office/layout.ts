import type { RoomId } from "@/lib/office/types";

/**
 * Tata letak satu lantai kantor (satuan ≈ meter). x ke kanan, z ke arah penonton, y ke atas.
 * Gedung: x −20..14, z −14..14. Lapangan tenis di luar gedung sebelah kanan.
 */

export type Vec2 = [number, number];
export type Rect = { x0: number; x1: number; z0: number; z1: number };

export const BUILDING: Rect = { x0: -20, x1: 14, z0: -14, z1: 14 };

export const ROOMS: Record<RoomId, { label: string; rect: Rect; soon?: boolean }> = {
  produk: { label: "Produk", rect: { x0: -20, x1: -9, z0: -14, z1: -5 }, soon: true },
  development: { label: "Development", rect: { x0: -9, x1: 2, z0: -14, z1: -5 }, soon: true },
  townhall: { label: "Town hall", rect: { x0: 2, x1: 14, z0: -14, z1: -2 } },
  operasional: { label: "Operasional", rect: { x0: -20, x1: -3, z0: -5, z1: 6 } },
  meeting: { label: "Meeting kecil", rect: { x0: -2, x1: 3, z0: 1.5, z1: 7.5 } },
  lobi: { label: "Lobi", rect: { x0: -20, x1: -3, z0: 8, z1: 14 } },
  owner: { label: "Ruang owner", rect: { x0: 3, x1: 14, z0: 2, z1: 14 } },
  lapangan: { label: "Lapangan", rect: { x0: 17.5, x1: 29.5, z0: -10, z1: 12 } },
};

export const ROOM_ORDER: RoomId[] = ["lobi", "owner", "meeting", "townhall", "operasional", "produk", "development", "lapangan"];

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

export const MEETING_CENTER: Vec2 = [0.5, 4.5];
export const TOWNHALL_STAGE: Vec2 = [8, -12];

/** Meja: posisi meja (pusat) dan arah duduk (selalu menghadap +z, ke penonton, seperti mockup). */
export type Desk = { id: string; room: RoomId; x: number; z: number; big?: boolean };

export const DESKS: Desk[] = [
  { id: "angga", room: "owner", x: 7.2, z: 9, big: true },
  { id: "sarah", room: "owner", x: 11.6, z: 10 },
  { id: "ara", room: "operasional", x: -16.5, z: -1.5 },
  { id: "kira", room: "operasional", x: -12, z: -1.5 },
  { id: "dinan", room: "operasional", x: -7.5, z: -1.5 },
  { id: "cindy", room: "operasional", x: -16.5, z: 3.6 },
  { id: "dito", room: "operasional", x: -12, z: 3.6 },
  { id: "raka", room: "operasional", x: -7.5, z: 3.6 },
  { id: "nadia", room: "produk", x: -16.5, z: -9 },
  { id: "bima", room: "produk", x: -12, z: -9 },
  { id: "dev-1", room: "development", x: -6, z: -9 },
  { id: "dev-2", room: "development", x: -1.5, z: -9 },
];

export const deskSeat = (d: Desk): Vec2 => [d.x, d.z - (d.big ? 1.3 : 1.0)];

/** Titik dari depan meja sampai HUB, per ruangan. */
function roomToHub(room: RoomId, seat: Vec2): Vec2[] {
  const [sx, sz] = seat;
  switch (room) {
    case "operasional":
      return [[sx + 1.4, sz], [sx + 1.4, 0.9], CORRIDOR, HUB];
    case "owner":
      return [[sx - 1.8, sz], [4.2, 6.6], [2, 6.6], HUB];
    case "produk":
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
  | { kind: "ownerchat"; seat: number };

/** Kursi tamu di seberang meja owner (menghadap owner) untuk karakter yang lagi ngobrol sama owner. */
export const OWNER_GUEST_CHAIRS: Vec2[] = [
  [7.2, 10.4],
  [8.5, 10.4],
  [5.9, 10.4],
];
const ownerGuestSeat = (i: number): Vec2 => OWNER_GUEST_CHAIRS[Math.min(i, OWNER_GUEST_CHAIRS.length - 1)];
/** Lorong di belakang kursi tamu (antara meja owner dan dinding depan). */
const OWNER_AISLE_Z = 11.3;

export function placeSeat(p: Place): Vec2 {
  switch (p.kind) {
    case "out":
      return OUT;
    case "desk":
      return deskSeat(p.desk);
    case "townhall":
      return townhallSeat(p.seat);
    case "meeting":
      return meetingSeat(p.seat);
    case "ownerchat":
      return ownerGuestSeat(p.seat);
  }
}

/** Arah hadap saat duduk (radian, 0 = menghadap +z). */
export function placeFacing(p: Place): number {
  if (p.kind === "townhall" || p.kind === "ownerchat") return Math.PI; // menghadap panggung / owner (−z)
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

function toHub(p: Place): Vec2[] {
  switch (p.kind) {
    case "out":
      return [OUT, DOOR, GREET, LOBBY_EXIT, HUB];
    case "desk":
      return [deskSeat(p.desk), ...roomToHub(p.desk.room, deskSeat(p.desk))];
    case "townhall": {
      const s = townhallSeat(p.seat);
      return [s, [8.15, s[1]], [8.15, -3], [4, -1.2], CORRIDOR, HUB];
    }
    case "meeting":
      // Keluar lewat sisi luar karpet (kursi 1 & 2 di belakang meja memutar dulu), tidak menembus meja.
      return [
        meetingSeat(p.seat),
        meetingPoint(p.seat, 2.1),
        ...(p.seat === 1 ? [meetingPoint(0, 2.1)] : p.seat === 2 ? [meetingPoint(3, 2.1)] : []),
        [MEETING_CENTER[0] - 2.4, MEETING_CENTER[1] + 1.8],
        HUB,
      ];
    case "ownerchat": {
      const s = ownerGuestSeat(p.seat);
      return [s, [s[0], OWNER_AISLE_Z], [4.6, OWNER_AISLE_Z], [4.2, 6.6], [2, 6.6], HUB];
    }
  }
}

/** Jalan pintas di dalam ruang owner: meja Sarah ↔ kursi tamu, tanpa keluar ruangan. */
function ownerRoomRoute(from: Place, to: Place): Vec2[] | null {
  const desk = from.kind === "desk" ? from : to.kind === "desk" ? to : null;
  const chat = from.kind === "ownerchat" ? from : to.kind === "ownerchat" ? to : null;
  if (!desk || !chat || desk.desk.room !== "owner" || desk.desk.big) return null;
  const seat = deskSeat(desk.desk);
  const guest = ownerGuestSeat(chat.seat);
  const gap = 9.7; // celah antara meja owner dan meja PA
  const path: Vec2[] = [seat, [gap, seat[1]], [gap, OWNER_AISLE_Z], [guest[0], OWNER_AISLE_Z], guest];
  return from.kind === "desk" ? path : path.reverse();
}

/** Jalur dari HUB ke tempat tujuan (titik pertama = HUB). */
export const fromHub = (p: Place): Vec2[] => toHub(p).reverse();

/** Jalur dari satu tempat ke tempat lain (lewat HUB). Titik pertama = posisi awal. */
export function route(from: Place, to: Place): Vec2[] {
  const local = ownerRoomRoute(from, to);
  if (local) return local;
  const a = toHub(from);
  const b = toHub(to).reverse();
  return [...a, ...b.slice(1)];
}
