/**
 * Geometri lapangan: 4 sudut di gambar ↔ meter di lapangan.
 * Koordinat lapangan: x 0–10,97 (sideline ganda kiri → kanan), y 0 (baseline dekat) – 23,77 (baseline jauh).
 */
export const COURT_WIDTH = 10.97;
export const COURT_LENGTH = 23.77;

export type Point = { x: number; y: number };
/** Urutan: dekat-kiri, dekat-kanan, jauh-kanan, jauh-kiri. Nilai 0–1 dari gambar; boleh di luar 0–1. */
export type Corners = [Point, Point, Point, Point];
export type CourtEnd = "near" | "far";

/** Panduan awal = garis hijau di Figma RL-2. */
export const DEFAULT_CORNERS: Corners = [
  { x: 0.2, y: 0.94 },
  { x: 0.8, y: 0.94 },
  { x: 0.6, y: 0.2 },
  { x: 0.4, y: 0.2 },
];

type Matrix = number[];

/** Homografi 3×3 (h33 = 1) dari 4 pasang titik, dengan eliminasi Gauss. */
function homography(from: Point[], to: Point[]): Matrix | null {
  const rows: number[][] = [];
  from.forEach(({ x, y }, i) => {
    const { x: u, y: v } = to[i];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let r = col + 1; r < 8; r++) if (Math.abs(rows[r][col]) > Math.abs(rows[pivot][col])) pivot = r;
    if (Math.abs(rows[pivot][col]) < 1e-9) return null;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const factor = rows[r][col] / rows[col][col];
      for (let c = col; c < 9; c++) rows[r][c] -= factor * rows[col][c];
    }
  }
  return [...rows.map((row, i) => row[8] / row[i]), 1];
}

const apply = (m: Matrix, { x, y }: Point): Point => {
  const w = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
};

export type CourtMap = {
  toCourt: (image: Point) => Point;
  toImage: (court: Point) => Point;
  /** Piksel per meter (mendatar) di titik lapangan itu. */
  scaleAt: (court: Point) => number;
};

/** Sudut dalam piksel gambar (sudah dikali lebar/tinggi). */
export function courtMap(corners: Corners, width: number, height: number): CourtMap | null {
  const image = corners.map((c) => ({ x: c.x * width, y: c.y * height }));
  const court = [
    { x: 0, y: 0 },
    { x: COURT_WIDTH, y: 0 },
    { x: COURT_WIDTH, y: COURT_LENGTH },
    { x: 0, y: COURT_LENGTH },
  ];
  const forward = homography(image, court);
  const back = homography(court, image);
  if (!forward || !back) return null;
  const toImage = (p: Point) => apply(back, p);
  return {
    toCourt: (p) => apply(forward, p),
    toImage,
    scaleAt: (p) => Math.abs(toImage({ x: p.x + 0.5, y: p.y }).x - toImage({ x: p.x - 0.5, y: p.y }).x),
  };
}

/** Sudut membentuk lapangan yang masuk akal: cembung, tidak bersilangan, sisi jauh lebih kecil & di atas. */
export function cornersValid(corners: Corners): boolean {
  const cross = corners.map((a, i) => {
    const b = corners[(i + 1) % 4];
    const c = corners[(i + 2) % 4];
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
  });
  const [nl, nr, fr, fl] = corners;
  return cross.every((v) => v < -1e-4) && fr.x - fl.x < nr.x - nl.x && Math.max(fl.y, fr.y) < Math.min(nl.y, nr.y);
}

export const cornersInFrame = (corners: Point[]) => corners.every(({ x, y }) => x >= 0 && x <= 1 && y >= 0 && y <= 1);

/** Posisi servis: di sekitar luar baseline, di antara sideline ganda (dengan sedikit toleransi). */
export function serveEnd({ x, y }: Point): CourtEnd | null {
  if (x < -0.8 || x > COURT_WIDTH + 0.8) return null;
  if (y >= -3 && y <= 0.7) return "near";
  // Sisi jauh: kesalahan 1 piksel = puluhan cm, jadi toleransinya lebih longgar.
  if (y >= COURT_LENGTH - 1.5 && y <= COURT_LENGTH + 4) return "far";
  return null;
}
