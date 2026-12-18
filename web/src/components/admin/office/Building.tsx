"use client";

import { useFrame } from "@react-three/fiber";
import { useState, type ReactNode } from "react";
import * as THREE from "three";
import type { AgentLook, DeskExtra, OfficeAgent, RoomId } from "@/lib/office/types";
import { GEO } from "./geometry";
import { CAFE_SEATS, CAFE_TABLES, DESKS, FUN_DOOR, PADEL, PRODUK_DOOR, FUN_SEATS, FUN_SOFAS, MEETING_CENTER, MEETING_CHAIRS, OWNER_GUEST_CHAIRS, ROOMS, TOWNHALL_CHAIRS, cafeSeat, deskSeat, meetingSeat, placeFacing, type Desk, type Rect } from "./layout";
import { ScopeContext, useMat } from "./materials";
import type { OfficeStore } from "./store";

type V3 = [number, number, number];
type MatOpts = { opacity?: number; emissive?: string; emissiveIntensity?: number; roughness?: number; metalness?: number };

const C = {
  white: "#f7f7f5",
  offWhite: "#ebebe7",
  floor: "#f1f0ec",
  tile: "#e6e5e0",
  glass: "#bfe0ee",
  chair: "#3b3e4b",
  wood: "#9a6a43",
  woodDark: "#6e4a2f",
  leaf: "#5e9c4b",
  leaf2: "#7db85a",
  leaf3: "#4c8a3e",
  trunk: "#7a5434",
  pot: "#f3f1ec",
  grass: "#8cc46a",
  screen: "#23262f",
};

function Box({ p, s, c, o, r, cast = true }: { p: V3; s: V3; c: string; o?: MatOpts; r?: V3; cast?: boolean }) {
  const mat = useMat();
  return <mesh geometry={GEO.box} position={p} scale={s} rotation={r} material={mat(c, o)} castShadow={cast} receiveShadow />;
}

function Cyl({ p, r, h, c, o }: { p: V3; r: number; h: number; c: string; o?: MatOpts }) {
  const mat = useMat();
  return <mesh geometry={GEO.cylinder} position={p} scale={[r, h, r]} material={mat(c, o)} castShadow receiveShadow />;
}

function Ball({ p, s, c, o }: { p: V3; s: number | V3; c: string; o?: MatOpts }) {
  const mat = useMat();
  return <mesh geometry={GEO.sphere} position={p} scale={s} material={mat(c, o)} castShadow receiveShadow />;
}

function Scope({ id, children }: { id: string; children: ReactNode }) {
  return <ScopeContext.Provider value={id}>{children}</ScopeContext.Provider>;
}

// ── Dinding ──────────────────────────────────────────────────────────────────
type Seg = [number, number, number, number]; // x0, z0, x1, z1 (sejajar sumbu)

/** Tebal dinding padat; tiap ujung dipanjangkan setengahnya supaya pojok tertutup. */
const WALL_T = 0.28;

/**
 * Dinding padat. Ujungnya dipanjangkan setengah tebal supaya pojok tertutup — kecuali ujung di `open`, tempat
 * dinding ini menyambung lurus dengan dinding lain (kalau keduanya dipanjangkan, bagian yang bertumpuk punya
 * permukaan sebidang dan berkedip / z-fighting). Dinding arah z sedikit lebih tebal & tinggi dari dinding arah x,
 * jadi di pojok siku permukaannya tidak pernah persis sebidang.
 */
function SolidWall({ seg, h = 3, open }: { seg: Seg; h?: number; open?: "start" | "end" | "both" }) {
  const [x0, z0, x1, z1] = seg;
  const horiz = z0 === z1;
  const e = horiz ? 0 : 0.004;
  const t = WALL_T + e;
  const hh = h + e;
  // Perpanjangan tiap ujung (start = sisi x0/z0, end = sisi x1/z1), searah segmen.
  const a = open === "start" || open === "both" ? 0 : WALL_T / 2;
  const b = open === "end" || open === "both" ? 0 : WALL_T / 2;
  const dir = Math.sign(horiz ? x1 - x0 : z1 - z0) || 1;
  const len = Math.abs(horiz ? x1 - x0 : z1 - z0) + a + b;
  const mid = ((horiz ? x0 + x1 : z0 + z1) + dir * (b - a)) / 2;
  return (
    <Box
      p={horiz ? [mid, hh / 2, z0] : [x0, hh / 2, mid]}
      s={horiz ? [len, hh, t] : [t, hh, len]}
      c={C.white}
    />
  );
}

function GlassWall({ seg, h = 1.45, base = 0.12, sill = true, open }: { seg: Seg; h?: number; base?: number; sill?: boolean; open?: "start" | "end" | "both" }) {
  const [x0, z0, x1, z1] = seg;
  const horiz = z0 === z1;
  const len = Math.abs(horiz ? x1 - x0 : z1 - z0);
  // Plint & list atas sedikit lebih panjang dari kaca supaya pojok antar dinding kaca tertutup rapat — kecuali
  // ujung `open` yang menyambung lurus dengan dinding lain (tumpukan sebidang berkedip). Bagian arah z sedikit
  // lebih tebal & tinggi (seperti SolidWall), jadi di pojok siku permukaannya tidak pernah persis sebidang.
  const e = horiz ? 0 : 0.004;
  const a = open === "start" || open === "both" ? 0 : 0.04;
  const b = open === "end" || open === "both" ? 0 : 0.04;
  const dir = Math.sign(horiz ? x1 - x0 : z1 - z0) || 1;
  const shift = (dir * (b - a)) / 2;
  const cx = (x0 + x1) / 2 + (horiz ? shift : 0);
  const cz = (z0 + z1) / 2 + (horiz ? 0 : shift);
  const size = (w: number, hh: number, extra = a + b): V3 => (horiz ? [len + extra, hh, w] : [w, hh, len + extra]);
  const pane: V3 = horiz ? [len, h, 0.05] : [0.05, h, len];
  return (
    <>
      {sill && <Box p={[cx, (base + e) / 2, cz]} s={size(0.16 + e, base + e)} c={C.offWhite} />}
      <Box p={[(x0 + x1) / 2, base + h / 2, (z0 + z1) / 2]} s={pane} c={C.glass} o={{ opacity: 0.3, roughness: 0.1 }} cast={false} />
      <Box p={[cx, base + h + 0.03, cz]} s={size(0.08 + e, 0.06 + e)} c={C.offWhite} cast={false} />
    </>
  );
}

/** Dinding rendah depan/kanan: pagar putih + kaca, supaya isi ruangan tetap terlihat. */
function LowWall({ seg, open }: { seg: Seg; open?: "start" | "end" | "both" }) {
  const [x0, z0, x1, z1] = seg;
  const horiz = z0 === z1;
  // Dipanjangkan setengah tebal di tiap ujung (seperti SolidWall) supaya pojok tidak bolong — kecuali ujung `open`
  // yang menyambung lurus dengan pagar lain. Arah z sedikit lebih tebal & tinggi supaya pojok siku tidak berkedip.
  const e = horiz ? 0 : 0.004;
  const a = open === "start" || open === "both" ? 0 : 0.14;
  const b = open === "end" || open === "both" ? 0 : 0.14;
  const dir = Math.sign(horiz ? x1 - x0 : z1 - z0) || 1;
  const len = Math.abs(horiz ? x1 - x0 : z1 - z0) + a + b;
  const mid = ((horiz ? x0 + x1 : z0 + z1) + dir * (b - a)) / 2;
  const hh = 0.7 + e;
  return (
    <>
      <Box p={horiz ? [mid, hh / 2, z0] : [x0, hh / 2, mid]} s={horiz ? [len, hh, 0.28 + e] : [0.28 + e, hh, len]} c={C.white} />
      {/* Tanpa plint kaca: plint itu dulu bertumpuk persis di atas pagar putih dan berkedip. */}
      <GlassWall seg={seg} h={0.9} base={0.7} sill={false} open={open} />
    </>
  );
}

function Floor({ rect, c, y = 0.02 }: { rect: Rect; c: string; y?: number }) {
  const mat = useMat();
  return (
    <mesh
      geometry={GEO.plane}
      rotation={[-Math.PI / 2, 0, 0]}
      position={[(rect.x0 + rect.x1) / 2, y, (rect.z0 + rect.z1) / 2]}
      scale={[rect.x1 - rect.x0, rect.z1 - rect.z0, 1]}
      material={mat(c, { roughness: 0.9 })}
      receiveShadow
    />
  );
}

const HIT_MAT = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });

/** Lantai yang bisa diklik untuk memfokus ruangan. */
function RoomHit({ id, onRoom }: { id: RoomId; onRoom: (id: RoomId) => void }) {
  const r = ROOMS[id].rect;
  return (
    <mesh
      geometry={GEO.plane}
      rotation={[-Math.PI / 2, 0, 0]}
      position={[(r.x0 + r.x1) / 2, 0.08, (r.z0 + r.z1) / 2]}
      scale={[r.x1 - r.x0, r.z1 - r.z0, 1]}
      material={HIT_MAT}
      onClick={(e) => {
        e.stopPropagation();
        onRoom(id);
      }}
    />
  );
}

// ── Perabot ──────────────────────────────────────────────────────────────────
export function Plant({ p, s = 1, pot = C.pot }: { p: [number, number]; s?: number; pot?: string }) {
  const [x, z] = p;
  return (
    <>
      <Cyl p={[x, 0.22 * s, z]} r={0.26 * s} h={0.44 * s} c={pot} />
      <Ball p={[x, 0.75 * s, z]} s={[0.4 * s, 0.45 * s, 0.4 * s]} c={C.leaf} />
      <Ball p={[x + 0.18 * s, 1.0 * s, z - 0.1 * s]} s={0.28 * s} c={C.leaf2} />
      <Ball p={[x - 0.16 * s, 1.08 * s, z + 0.08 * s]} s={0.24 * s} c={C.leaf3} />
    </>
  );
}

function Tree({ p, s = 1 }: { p: [number, number]; s?: number }) {
  const [x, z] = p;
  return (
    <>
      <Cyl p={[x, 0.9 * s, z]} r={0.16 * s} h={1.8 * s} c={C.trunk} />
      <Ball p={[x, 2.4 * s, z]} s={1.2 * s} c={C.leaf} />
      <Ball p={[x + 0.7 * s, 2.0 * s, z + 0.3 * s]} s={0.85 * s} c={C.leaf2} />
      <Ball p={[x - 0.6 * s, 2.1 * s, z - 0.3 * s]} s={0.9 * s} c={C.leaf3} />
      <Ball p={[x + 0.1 * s, 3.1 * s, z - 0.1 * s]} s={0.75 * s} c={C.leaf2} />
    </>
  );
}

function Chair({ p, facing = 0, c = C.chair }: { p: [number, number]; facing?: number; c?: string }) {
  const [x, z] = p;
  // Sandaran di belakang orang yang duduk (berlawanan arah hadap).
  const bx = x - Math.sin(facing) * 0.27;
  const bz = z - Math.cos(facing) * 0.27;
  return (
    <>
      <Cyl p={[x, 0.2, z]} r={0.05} h={0.4} c="#9aa0ad" />
      <Box p={[x, 0.42, z]} s={[0.55, 0.08, 0.55]} c={c} r={[0, facing, 0]} />
      <Box p={[bx, 0.75, bz]} s={[0.52, 0.6, 0.07]} c={c} r={[0, facing, 0]} />
    </>
  );
}

/** Kaki bintang lima + roda (kursi kerja). Lokal: pusat di (0,0). */
function StarBase({ r, metal }: { r: number; metal: string }) {
  return (
    <>
      {Array.from({ length: 5 }, (_, i) => {
        const a = (i / 5) * Math.PI * 2;
        return (
          <group key={i} rotation={[0, a, 0]}>
            <Box p={[0, 0.07, r / 2]} s={[0.05, 0.035, r]} c={metal} o={{ metalness: 0.6, roughness: 0.35 }} />
            <Ball p={[0, 0.035, r]} s={0.035} c="#1d1f25" />
          </group>
        );
      })}
    </>
  );
}

/**
 * Kursi kerja (meja staf, meeting, tamu owner): dudukan empuk, sandaran melengkung ke belakang,
 * tiang gas & kaki bintang. Dipakai semua meja termasuk owner (hitam). Permukaan dudukan
 * di y = `seat` (0,46 standar; kursi owner dinaikkan, lihat SEAT_TOP / BIG_SEAT_TOP di Chibi).
 */
function OfficeChair({ p, facing = 0, c = C.chair, seat = 0.46 }: { p: [number, number]; facing?: number; c?: string; seat?: number }) {
  const metal = "#9aa0ad";
  const up = seat - 0.46; // tiang gas dipanjangkan, sisanya ikut naik
  return (
    <group position={[p[0], 0, p[1]]} rotation={[0, facing, 0]}>
      <StarBase r={0.27} metal={metal} />
      <Cyl p={[0, 0.24 + up / 2, 0]} r={0.035} h={0.3 + up} c={metal} o={{ metalness: 0.6, roughness: 0.35 }} />
      <group position={[0, up, 0]}>
        <Box p={[0, 0.4, 0]} s={[0.5, 0.12, 0.5]} c={c} o={{ roughness: 0.9 }} />
        <Box p={[0, 0.455, 0.02]} s={[0.46, 0.02, 0.44]} c={c} o={{ roughness: 0.95 }} />
        {/* Penyangga & sandaran, sedikit miring ke belakang. */}
        <Box p={[0, 0.56, -0.25]} s={[0.06, 0.24, 0.04]} c={metal} o={{ metalness: 0.6, roughness: 0.35 }} />
        <Box p={[0, 0.86, -0.29]} s={[0.48, 0.5, 0.07]} r={[-0.12, 0, 0]} c={c} o={{ roughness: 0.9 }} />
      </group>
    </group>
  );
}

/**
 * Papan sticky note di dinding (papan gabus berbingkai, kolom-kolom kanban dengan kertas tempel warna-warni).
 * `p` = titik tengah papan di depan permukaan dinding; papan menghadap +z sebelum diputar `rot`.
 */
function StickyBoard({ p, w = 2.2, h = 1.2, rot = 0, seed = 0 }: { p: [number, number]; w?: number; h?: number; rot?: number; seed?: number }) {
  const [x, z] = p;
  const notes = ["#ffe66d", "#ffb3c7", "#9be7ff", "#b8f2a0", "#ffc97a"];
  const cols = Math.max(3, Math.round(w / 0.55));
  const colW = (w - 0.2) / cols;
  const y0 = 1.55;
  return (
    <group position={[x, 0, z]} rotation={[0, rot, 0]}>
      <Box p={[0, y0, 0]} s={[w + 0.1, h + 0.1, 0.04]} c="#8a6a4a" cast={false} />
      <Box p={[0, y0, 0.025]} s={[w, h, 0.02]} c="#c9a479" cast={false} />
      {Array.from({ length: cols }, (_, ci) => {
        const cx = -w / 2 + 0.1 + colW * (ci + 0.5);
        const count = 2 + ((ci * 7 + seed * 3) % 3);
        return (
          <group key={ci}>
            {/* Judul kolom */}
            <Box p={[cx, y0 + h / 2 - 0.1, 0.04]} s={[colW * 0.8, 0.06, 0.005]} c="#ffffff" cast={false} />
            {Array.from({ length: count }, (_, ni) => (
              <Box
                key={ni}
                p={[cx + (((ni + ci + seed) % 3) - 1) * 0.03, y0 + h / 2 - 0.32 - ni * 0.25, 0.04]}
                s={[0.2, 0.2, 0.006]}
                r={[0, 0, (((ni * 5 + ci * 3 + seed) % 5) - 2) * 0.05]}
                c={notes[(ni * 2 + ci + seed) % notes.length]}
                cast={false}
              />
            ))}
          </group>
        );
      })}
    </group>
  );
}

function Shelf({ p, w = 2, h = 2, rot = 0, c = C.woodDark }: { p: [number, number]; w?: number; h?: number; rot?: number; c?: string }) {
  const [x, z] = p;
  const books = ["#d26b4a", "#4a7bd2", "#e3c04d", "#5aa06b", "#8a5fc4"];
  return (
    <group position={[x, 0, z]} rotation={[0, rot, 0]}>
      <Box p={[0, h / 2, 0]} s={[w, h, 0.45]} c={c} />
      {[0.45, 1.0, 1.55].filter((y) => y < h - 0.2).map((y, i) => (
        <group key={y}>
          {books.map((c, j) => (
            <Box key={c} p={[-w / 2 + 0.25 + j * ((w - 0.5) / 4), y + 0.18, 0.12]} s={[0.14, 0.34 - ((i + j) % 3) * 0.05, 0.3]} c={c} cast={false} />
          ))}
        </group>
      ))}
    </group>
  );
}

/** Laptop semua meja: abu-abu aluminium (space gray). */
const LAPTOP = "#9da1a8";

/** Logo apel tipis di punggung layar laptop (bulat + gigitan + daun), sedikit lebih terang dari bodi. */
function AppleMark({ o, logoColor = "#e4e6ea", bodyColor = LAPTOP, size = 1, z = 0.017 }: { o?: MatOpts; logoColor?: string; bodyColor?: string; size?: number; z?: number }) {
  const mat = useMat();
  const logo = mat(logoColor, { ...o, roughness: 0.3, metalness: 0.2 });
  const body = mat(bodyColor, o);
  const flat: V3 = [Math.PI / 2, 0, 0];
  return (
    <group position={[0, 0.01 * size, z]} scale={size}>
      <mesh geometry={GEO.cylinder} rotation={flat} scale={[0.048, 0.004, 0.052]} material={logo} />
      <mesh geometry={GEO.cylinder} position={[0.046, 0.012, 0.001]} rotation={flat} scale={[0.018, 0.004, 0.018]} material={body} />
      <mesh geometry={GEO.box} position={[0.008, 0.066, 0]} rotation={[0, 0, -0.6]} scale={[0.014, 0.028, 0.004]} material={logo} />
    </group>
  );
}

const SILVER = "#d7d9dd";

/**
 * Setup Tech Lead: dua monitor besar berdampingan (sedikit melengkung ke arah kursi) di atas rak monitor kayu.
 * Dari kamera terlihat punggung monitor: aluminium perak dengan logo apel hitam dan stand pelat perak.
 * Di depan (sisi kursi): keyboard + trackpad putih dan mouse.
 */
function DualMonitor({ x, z, o }: { x: number; z: number; o?: MatOpts }) {
  const riserY = 0.89;
  const monitor = (side: -1 | 1) => (
    <group key={side} position={[x + side * 0.47, 0, z + 0.2]} rotation={[0, side * 0.14, 0]}>
      {/* Badan monitor (punggung perak menghadap kamera), layar hitam menghadap kursi */}
      <Box p={[0, 1.3, 0]} s={[0.92, 0.54, 0.035]} c={SILVER} o={o} />
      <Box p={[0, 1.3, -0.019]} s={[0.9, 0.52, 0.005]} c="#121318" o={o} cast={false} />
      <group position={[0, 1.31, 0.018]}>
        <AppleMark o={o} logoColor="#16171b" bodyColor={SILVER} size={1.25} z={0} />
      </group>
      {/* Stand: pelat tegak di belakang monitor + kaki pipih */}
      <Box p={[0, 1.04, 0.05]} s={[0.17, 0.3, 0.02]} c={SILVER} o={o} />
      <Box p={[0, riserY + 0.012, 0]} s={[0.19, 0.012, 0.17]} c={SILVER} o={o} cast={false} />
    </group>
  );
  return (
    <>
      {/* Rak monitor kayu */}
      <Box p={[x, riserY, z + 0.2]} s={[1.9, 0.03, 0.34]} c="#a8764a" o={o} />
      <Box p={[x - 0.88, 0.83, z + 0.2]} s={[0.05, 0.09, 0.3]} c="#2a2b30" o={o} />
      <Box p={[x + 0.88, 0.83, z + 0.2]} s={[0.05, 0.09, 0.3]} c="#2a2b30" o={o} />
      {monitor(-1)}
      {monitor(1)}
      {/* Keyboard + trackpad (satu alas putih) dan mouse */}
      <Box p={[x - 0.05, 0.79, z - 0.22]} s={[0.62, 0.02, 0.17]} c="#f1f1f3" o={o} cast={false} />
      <Box p={[x - 0.2, 0.802, z - 0.22]} s={[0.3, 0.006, 0.14]} c="#dcdde1" o={o} cast={false} />
      <Box p={[x + 0.47, 0.792, z - 0.2]} s={[0.08, 0.022, 0.13]} c="#f4f4f6" o={o} cast={false} />
    </>
  );
}

/** Permukaan meja staf (atas daun meja). */
const DESK_TOP = 0.775;

/** Barang tambahan di meja (AgentLook.extras), diletakkan di sisi meja yang tidak dipakai laptop / monitor. */
function DeskExtraItem({ kind, x, z, o }: { kind: DeskExtra; x: number; z: number; o?: MatOpts }) {
  const y = DESK_TOP;
  switch (kind) {
    case "camera":
      // Kamera mirrorless, lensa menghadap ke depan meja.
      return (
        <group position={[x + 0.72, y, z - 0.05]} rotation={[0, 0.45, 0]}>
          <Box p={[0, 0.085, 0]} s={[0.26, 0.17, 0.1]} c="#1e1f24" o={o} />
          <Box p={[-0.085, 0.185, 0]} s={[0.07, 0.04, 0.08]} c="#2b2c31" o={o} />
          <Box p={[0.08, 0.18, 0]} s={[0.05, 0.03, 0.05]} c="#9a9ea6" o={o} />
          <Box p={[0.02, 0.08, 0.1]} s={[0.12, 0.12, 0.11]} c="#2b2c31" o={o} />
          <Box p={[0.02, 0.08, 0.158]} s={[0.09, 0.09, 0.01]} c="#4f6585" o={o} cast={false} />
        </group>
      );
    case "editor":
      // Meja editor video: monitor timeline, konsol edit (tombol warna) dan headphone.
      return (
        <>
          <Box p={[x - 0.7, y + 0.1, z + 0.3]} s={[0.06, 0.2, 0.06]} c="#9aa0ad" o={o} />
          <Box p={[x - 0.7, y + 0.36, z + 0.3]} s={[0.62, 0.36, 0.04]} c="#1c1d24" o={o} />
          {["#e45b5b", "#f2b544", "#4fa3e0", "#7bc96f"].map((c, i) => (
            <Box key={c} p={[x - 0.78 + i * 0.05, y + 0.26 + i * 0.05, z + 0.277]} s={[0.36, 0.03, 0.006]} c={c} o={o} cast={false} />
          ))}
          <group position={[x - 0.62, y, z - 0.28]} rotation={[0, 0.15, 0]}>
            <Box p={[0, 0.02, 0]} s={[0.34, 0.04, 0.14]} c="#26272e" o={o} />
            {["#e45b5b", "#f2b544", "#4fa3e0", "#d9dbe0"].map((c, i) => (
              <Box key={c} p={[-0.12 + i * 0.065, 0.045, -0.02]} s={[0.045, 0.012, 0.045]} c={c} o={o} cast={false} />
            ))}
            <Cyl p={[0.11, 0.05, 0.02]} r={0.035} h={0.02} c="#9a9ea6" o={o} />
          </group>
          <group position={[x + 0.72, y, z - 0.1]} rotation={[0, -0.5, 0]}>
            <Box p={[-0.09, 0.03, 0]} s={[0.07, 0.06, 0.1]} c="#2a2b30" o={o} />
            <Box p={[0.09, 0.03, 0]} s={[0.07, 0.06, 0.1]} c="#2a2b30" o={o} />
            <Box p={[0, 0.03, -0.06]} s={[0.2, 0.025, 0.03]} c="#3a3b42" o={o} />
          </group>
        </>
      );
    case "coffee":
      // Cangkir kopi panas di sisi depan kanan meja.
      return (
        <group position={[x + 0.84, y, z - 0.26]}>
          <Cyl p={[0, 0.06, 0]} r={0.055} h={0.12} c="#f4f1ea" o={o} />
          <Cyl p={[0, 0.118, 0]} r={0.047} h={0.006} c="#4a2c1a" o={o} />
          <Box p={[0.07, 0.06, 0]} s={[0.025, 0.06, 0.02]} c="#f4f1ea" o={o} />
          <Cyl p={[0, 0.003, 0]} r={0.08} h={0.006} c="#d9d4c8" o={o} />
        </group>
      );
    case "tumbler":
      // Tumbler kopi putih dengan pita & tutup hijau, sedotan hijau.
      return (
        <group position={[x + 0.76, y, z + 0.05]}>
          <Cyl p={[0, 0.13, 0]} r={0.06} h={0.26} c="#f4f4f1" o={o} />
          <Cyl p={[0, 0.14, 0]} r={0.062} h={0.06} c="#1e6b47" o={o} />
          <Cyl p={[0, 0.275, 0]} r={0.058} h={0.03} c="#1e6b47" o={o} />
          <Box p={[0.015, 0.34, 0]} s={[0.012, 0.11, 0.012]} c="#1e6b47" o={o} r={[0, 0, -0.15]} />
        </group>
      );
    case "album":
      // Album foto tertutup dengan foto di sampul, satu foto lepas di sampingnya.
      return (
        <group position={[x - 0.7, y, z - 0.08]} rotation={[0, 0.25, 0]}>
          <Box p={[0, 0.03, 0]} s={[0.4, 0.06, 0.32]} c="#8b5e3c" o={o} />
          <Box p={[0.012, 0.03, 0]} s={[0.38, 0.045, 0.3]} c="#f3efe6" o={o} cast={false} />
          <Box p={[0, 0.061, 0]} s={[0.22, 0.004, 0.17]} c="#ffffff" o={o} cast={false} />
          <Box p={[0, 0.064, 0.01]} s={[0.18, 0.004, 0.12]} c="#7fa7c9" o={o} cast={false} />
          <Box p={[0, 0.065, -0.035]} s={[0.18, 0.004, 0.04]} c="#86b46a" o={o} cast={false} />
          <Box p={[0.3, 0.004, 0.12]} s={[0.14, 0.006, 0.1]} c="#ffffff" o={o} r={[0, -0.4, 0]} cast={false} />
          <Box p={[0.3, 0.008, 0.12]} s={[0.11, 0.004, 0.07]} c="#e6b38a" o={o} r={[0, -0.4, 0]} cast={false} />
        </group>
      );
  }
}

function DeskProp({ desk, look, ghost }: { desk: Desk; look?: AgentLook; ghost: boolean }) {
  const { x, z } = desk;
  const o = ghost ? { opacity: 0.45 } : undefined;
  const prop = look?.prop ?? "laptop";
  return (
    <>
      {prop === "monitors" ? (
        <>
          <Box p={[x - 0.42, 1.08, z + 0.25]} s={[0.75, 0.45, 0.05]} c={C.screen} o={o} />
          <Box p={[x + 0.42, 1.08, z + 0.25]} s={[0.75, 0.45, 0.05]} c={C.screen} o={o} />
          <Box p={[x, 0.84, z + 0.27]} s={[0.1, 0.18, 0.1]} c="#9aa0ad" o={o} />
        </>
      ) : prop === "dual_monitor" ? (
        <DualMonitor x={x} z={z} o={o} />
      ) : (
        <>
          <Box p={[x, 0.795, z + 0.02]} s={[0.62, 0.03, 0.42]} c={LAPTOP} o={o} />
          <group position={[x, 1.0, z + 0.24]} rotation={[-0.15, 0, 0]}>
            <Box p={[0, 0, 0]} s={[0.62, 0.4, 0.03]} c={LAPTOP} o={o} />
            <AppleMark o={o} />
          </group>
        </>
      )}
      {prop === "calendar" && (
        <>
          <Box p={[x - 0.8, 0.86, z + 0.05]} s={[0.3, 0.22, 0.05]} c="#ffffff" o={o} r={[-0.3, 0.3, 0]} />
          <Box p={[x - 0.8, 0.95, z + 0.06]} s={[0.3, 0.05, 0.05]} c="#e45b5b" o={o} r={[-0.3, 0.3, 0]} />
          <Box p={[x + 0.8, 0.8, z - 0.05]} s={[0.22, 0.05, 0.3]} c="#2d2f3a" o={o} />
        </>
      )}
      {prop === "notebook" && <Box p={[x + 0.75, 0.79, z - 0.05]} s={[0.35, 0.03, 0.45]} c="#e8a04f" o={o} r={[0, 0.2, 0]} />}
      {prop === "tablet" && <Box p={[x + 0.72, 0.79, z - 0.1]} s={[0.5, 0.03, 0.36]} c="#2d2f3a" o={o} r={[0, -0.2, 0]} />}
      {look?.extras?.map((e) => <DeskExtraItem key={e} kind={e} x={x} z={z} o={o} />)}
      {prop === "tripod" && (
        <group position={[x + 1.55, 0, z + 0.4]}>
          {[0, 2.1, 4.2].map((a) => (
            <Box key={a} p={[Math.sin(a) * 0.18, 0.6, Math.cos(a) * 0.18]} s={[0.03, 1.2, 0.03]} c="#1f1f27" r={[Math.cos(a) * 0.15, 0, -Math.sin(a) * 0.15]} />
          ))}
          <Box p={[0, 1.3, 0]} s={[0.04, 0.3, 0.04]} c="#1f1f27" />
          <Box p={[0, 1.5, 0]} s={[0.16, 0.28, 0.03]} c="#1f1f27" r={[0, -0.6, 0]} />
        </group>
      )}
    </>
  );
}

function DeskUnit({ desk, look, ghost }: { desk: Desk; look?: AgentLook; ghost: boolean }) {
  const { x, z, big } = desk;
  const o = ghost ? { opacity: 0.45 } : undefined;
  const top = C.white;
  const w = big ? 2.8 : 2.1;
  const d = big ? 1.25 : 0.95;
  return (
    <>
      <Box p={[x, 0.74, z]} s={[w, 0.07, d]} c={top} o={o} />
      {big ? (
        <Box p={[x, 0.37, z + 0.15]} s={[w - 0.1, 0.72, d - 0.3]} c={C.offWhite} o={o} />
      ) : (
        <>
          <Box p={[x - w / 2 + 0.05, 0.37, z]} s={[0.06, 0.72, d - 0.08]} c={C.offWhite} o={o} />
          <Box p={[x + w / 2 - 0.05, 0.37, z]} s={[0.06, 0.72, d - 0.08]} c={C.offWhite} o={o} />
        </>
      )}
      <DeskProp desk={desk} look={look} ghost={ghost} />
      {big ? (
        <OfficeChair p={deskSeat(desk)} c="#1f2024" seat={0.6} />
      ) : (
        <OfficeChair p={deskSeat(desk)} c={ghost ? "#8d909b" : C.chair} />
      )}
    </>
  );
}

function Desks({ room, agents }: { room: RoomId; agents: OfficeAgent[] }) {
  return (
    <>
      {DESKS.filter((d) => d.room === room).map((d) => {
        const agent = agents.find((a) => a.id === d.id);
        return <DeskUnit key={d.id} desk={d} look={agent?.look} ghost={!agent?.active} />;
      })}
    </>
  );
}

// ── Lapangan tenis ──────────────────────────────────────────────────────────
export const COURT = { x0: 19.5, x1: 27.5, z0: -8, z1: 10, cx: 23.5, cz: 1 };

function Court() {
  const line = "#ffffff";
  const L = (x0: number, z0: number, x1: number, z1: number) => (
    <Box key={`${x0}${z0}${x1}${z1}`} p={[(x0 + x1) / 2, 0.1, (z0 + z1) / 2]} s={[Math.max(0.07, x1 - x0), 0.01, Math.max(0.07, z1 - z0)]} c={line} cast={false} />
  );
  const { x0, x1, z0, z1, cx, cz } = COURT;
  const r = ROOMS.lapangan.rect;
  const posts: [number, number][] = [];
  for (let x = r.x0 + 0.3; x <= r.x1 - 0.2; x += 3) posts.push([x, r.z0 + 0.3], [x, r.z1 - 0.3]);
  for (let z = r.z0 + 3.3; z <= r.z1 - 0.3; z += 3) posts.push([r.x0 + 0.3, z], [r.x1 - 0.3, z]);
  return (
    <>
      <Box p={[(r.x0 + r.x1) / 2, 0.03, (r.z0 + r.z1) / 2]} s={[r.x1 - r.x0, 0.06, r.z1 - r.z0]} c="#3f9a5b" cast={false} />
      <Box p={[cx, 0.08, cz]} s={[x1 - x0, 0.02, z1 - z0]} c="#3f6fc6" cast={false} />
      {L(x0, z0, x0, z1)}
      {L(x1, z0, x1, z1)}
      {L(x0 + 1, z0, x0 + 1, z1)}
      {L(x1 - 1, z0, x1 - 1, z1)}
      {L(x0, z0, x1, z0)}
      {L(x0, z1, x1, z1)}
      {L(x0 + 1, cz - 4.8, x1 - 1, cz - 4.8)}
      {L(x0 + 1, cz + 4.8, x1 - 1, cz + 4.8)}
      {L(cx, cz - 4.8, cx, cz + 4.8)}
      {/* Net */}
      <Box p={[x0 - 0.4, 0.55, cz]} s={[0.08, 1.1, 0.08]} c="#2a2d36" />
      <Box p={[x1 + 0.4, 0.55, cz]} s={[0.08, 1.1, 0.08]} c="#2a2d36" />
      <Box p={[cx, 0.5, cz]} s={[x1 - x0 + 0.8, 0.85, 0.03]} c="#1f2230" o={{ opacity: 0.55 }} cast={false} />
      <Box p={[cx, 0.95, cz]} s={[x1 - x0 + 0.8, 0.07, 0.05]} c="#ffffff" />
      {/* Pagar */}
      {posts.map(([x, z]) => (
        <Box key={`${x}-${z}`} p={[x, 1.3, z]} s={[0.07, 2.6, 0.07]} c="#3a4a40" />
      ))}
      <Box p={[(r.x0 + r.x1) / 2, 1.3, r.z0 + 0.3]} s={[r.x1 - r.x0 - 0.6, 2.6, 0.02]} c="#2f4a3a" o={{ opacity: 0.18 }} cast={false} />
      <Box p={[r.x0 + 0.3, 1.3, (r.z0 + r.z1) / 2]} s={[0.02, 2.6, r.z1 - r.z0 - 0.6]} c="#2f4a3a" o={{ opacity: 0.18 }} cast={false} />
      <Box p={[r.x1 - 0.3, 1.3, (r.z0 + r.z1) / 2]} s={[0.02, 2.6, r.z1 - r.z0 - 0.6]} c="#2f4a3a" o={{ opacity: 0.18 }} cast={false} />
      {/* Bangku */}
      <Box p={[r.x0 + 1.1, 0.4, cz + 3]} s={[0.5, 0.08, 2]} c={C.wood} />
      <Box p={[r.x0 + 1.1, 0.2, cz + 3]} s={[0.4, 0.4, 0.1]} c="#555" />
    </>
  );
}

// ── Lapangan padel ──────────────────────────────────────────────────────────
const TERRACOTTA = "#c4673f";

function PadelCourt() {
  const { x0, x1, z0, z1, cx, cz } = PADEL;
  const r = ROOMS.padel.rect;
  const frame = "#23262e";
  const glassH = 2.2;
  const service = 5.2; // jarak garis servis dari net
  const line = (p: V3, s: V3) => <Box p={p} s={s} c="#ffffff" cast={false} />;
  // Kaca di ujung (penuh) dan 1,5 di tiap ujung sisi panjang; sisanya pagar jaring (tinggi sama).
  const glass = (p: V3, s: V3) => <Box p={p} s={s} c={C.glass} o={{ opacity: 0.28, roughness: 0.1 }} cast={false} />;
  const mesh = (p: V3, s: V3) => <Box p={p} s={s} c="#2f3a34" o={{ opacity: 0.2 }} cast={false} />;
  const posts: [number, number][] = [];
  for (let x = x0; x <= x1 + 0.01; x += 2.5) posts.push([x, z0], [x, z1]);
  for (const z of [z0 + 2.5, z0 + 5]) posts.push([x0, z], [x1, z]);
  return (
    <>
      {/* Pelat beton & permukaan terakota */}
      <Box p={[(r.x0 + r.x1) / 2, 0.03, (r.z0 + r.z1) / 2]} s={[r.x1 - r.x0, 0.06, r.z1 - r.z0]} c="#d6d1c8" cast={false} />
      <Box p={[cx, 0.08, cz]} s={[x1 - x0, 0.02, z1 - z0]} c={TERRACOTTA} cast={false} />
      {line([cx - service, 0.1, cz], [0.07, 0.01, z1 - z0])}
      {line([cx + service, 0.1, cz], [0.07, 0.01, z1 - z0])}
      {line([cx, 0.1, cz], [service * 2, 0.01, 0.07])}
      {/* Net */}
      <Box p={[cx, 0.45, z0 - 0.1]} s={[0.08, 0.9, 0.08]} c={frame} />
      <Box p={[cx, 0.45, z1 + 0.1]} s={[0.08, 0.9, 0.08]} c={frame} />
      <Box p={[cx, 0.42, cz]} s={[0.03, 0.75, z1 - z0 + 0.2]} c="#1f2230" o={{ opacity: 0.55 }} cast={false} />
      <Box p={[cx, 0.82, cz]} s={[0.05, 0.06, z1 - z0 + 0.2]} c="#ffffff" />
      {/* Dinding kaca ujung + jaring di atasnya */}
      {[x0, x1].map((x) => (
        <group key={x}>
          {glass([x, glassH / 2, cz], [0.05, glassH, z1 - z0])}
          {mesh([x, glassH + 0.4, cz], [0.02, 0.8, z1 - z0])}
        </group>
      ))}
      {/* Sisi panjang: kaca 1,5 di dekat ujung, jaring di tengah dengan bukaan masuk dekat net */}
      {[z0, z1].map((z) => (
        <group key={z}>
          {glass([x0 + 0.75, glassH / 2, z], [1.5, glassH, 0.05])}
          {glass([x1 - 0.75, glassH / 2, z], [1.5, glassH, 0.05])}
          {mesh([(x0 + 1.5 + cx - 0.8) / 2, glassH / 2, z], [cx - 0.8 - (x0 + 1.5), glassH, 0.02])}
          {mesh([(cx + 0.8 + x1 - 1.5) / 2, glassH / 2, z], [x1 - 1.5 - (cx + 0.8), glassH, 0.02])}
        </group>
      ))}
      {posts.map(([x, z]) => (
        <Box key={`${x}-${z}`} p={[x, (x === x0 || x === x1 ? glassH + 0.8 : glassH) / 2, z]} s={[0.08, x === x0 || x === x1 ? glassH + 0.8 : glassH, 0.08]} c={frame} />
      ))}
      {[z0, z1].map((z) => (
        <Box key={`rail${z}`} p={[cx, glassH, z]} s={[x1 - x0, 0.06, 0.08]} c={frame} cast={false} />
      ))}
      {/* Bangku di luar sisi depan */}
      <Box p={[cx + 3.2, 0.4, z1 + 0.75]} s={[2, 0.08, 0.5]} c={C.wood} />
      <Box p={[cx + 3.2, 0.2, z1 + 0.75]} s={[0.1, 0.4, 0.4]} c="#555" />
    </>
  );
}

export const PADEL_LAMPS: [number, number][] = [
  [15.9, -21.1],
  [31.6, -21.1],
  [15.9, -11.9],
  [31.6, -11.9],
];

/** Tiang lampu lapangan; kepala lampu menyala saat malam & ada mabar. */
export const COURT_LAMPS: [number, number][] = [
  [18, -9.5],
  [29, -9.5],
  [18, 11.5],
  [29, 11.5],
];

function CourtLamps({ on, lamps = COURT_LAMPS }: { on: boolean; lamps?: [number, number][] }) {
  return (
    <>
      {lamps.map(([x, z]) => (
        <group key={`${x}${z}`}>
          <Box p={[x, 2.6, z]} s={[0.12, 5.2, 0.12]} c="#4a4e58" />
          <Box p={[x + (x < 23 ? 0.35 : -0.35), 5.2, z]} s={[0.7, 0.2, 0.4]} c={on ? "#fff3c4" : "#d8d8d8"} o={on ? { emissive: "#fff1b0", emissiveIntensity: 2 } : undefined} />
        </group>
      ))}
    </>
  );
}

/**
 * Coffee shop di taman depan lobi: dek kayu, kios kopi di sisi barat (dinding tinggi di belakang
 * supaya tidak menutupi meja dari kamera), 3 meja bundar dengan 2 kursi berhadapan.
 */
function CoffeeShop() {
  const r = ROOMS.kafe.rect;
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;
  const kx = r.x0 + 0.8; // pusat meja bar kios
  return (
    <>
      <Box p={[cx, 0.03, cz]} s={[r.x1 - r.x0, 0.06, r.z1 - r.z0]} c="#c49a6c" cast={false} />
      {Array.from({ length: 6 }, (_, i) => (
        <Box key={i} p={[cx, 0.065, r.z0 + 0.4 + i * 0.85]} s={[r.x1 - r.x0, 0.005, 0.03]} c="#a97f55" cast={false} />
      ))}
      {/* Kios: dinding belakang, meja bar, mesin kopi, etalase kue, papan menu, kanopi */}
      <Box p={[r.x0 + 0.1, 1.25, cz]} s={[0.2, 2.5, 4.4]} c="#2f4f4a" />
      <Box p={[r.x0 + 0.22, 1.75, cz]} s={[0.04, 0.8, 2.2]} c="#f4ead6" />
      <Box p={[r.x0 + 0.25, 1.9, cz]} s={[0.02, 0.06, 1.6]} c="#2f4f4a" cast={false} />
      <Box p={[r.x0 + 0.25, 1.68, cz]} s={[0.02, 0.05, 1.3]} c="#7a5434" cast={false} />
      <Box p={[r.x0 + 0.25, 1.5, cz]} s={[0.02, 0.05, 1.5]} c="#7a5434" cast={false} />
      <Box p={[kx, 0.5, cz]} s={[0.9, 1.0, 3.6]} c="#f3efe6" />
      <Box p={[kx, 1.03, cz]} s={[1.0, 0.06, 3.7]} c={C.wood} />
      <Box p={[kx - 0.1, 1.31, cz - 1.05]} s={[0.5, 0.5, 0.45]} c="#2a2d36" />
      <Box p={[kx + 0.1, 1.2, cz - 1.05]} s={[0.12, 0.08, 0.3]} c="#c9ccd4" />
      <Cyl p={[kx + 0.15, 1.11, cz - 0.6]} r={0.05} h={0.1} c={C.white} />
      <Cyl p={[kx + 0.15, 1.11, cz - 0.45]} r={0.05} h={0.1} c={C.white} />
      <Box p={[kx, 1.26, cz + 0.9]} s={[0.6, 0.4, 0.9]} c={C.glass} o={{ opacity: 0.45 }} cast={false} />
      <Ball p={[kx, 1.12, cz + 0.75]} s={[0.1, 0.06, 0.1]} c="#d9a35b" />
      <Ball p={[kx, 1.12, cz + 1.05]} s={[0.1, 0.06, 0.1]} c="#8a5a3a" />
      <Box p={[r.x0 + 0.75, 2.55, cz]} s={[1.5, 0.08, 4.6]} r={[0, 0, -0.18]} c="#c0563b" />
      {[-2.1, -1.05, 0, 1.05, 2.1].map((dz) => (
        <Box key={dz} p={[r.x0 + 1.5, 2.38, cz + dz]} s={[0.04, 0.2, 0.5]} c="#f4ead6" cast={false} />
      ))}
      {/* Meja bundar & kursi */}
      {CAFE_TABLES.map(([x, z]) => (
        <group key={`t${x}${z}`}>
          <Cyl p={[x, 0.02, z]} r={0.22} h={0.03} c="#3a3d48" />
          <Cyl p={[x, 0.36, z]} r={0.05} h={0.72} c="#3a3d48" />
          <Cyl p={[x, 0.73, z]} r={0.42} h={0.04} c={C.white} />
          <Cyl p={[x - 0.18, 0.79, z]} r={0.05} h={0.09} c="#f3efe6" />
          <Cyl p={[x + 0.18, 0.79, z]} r={0.05} h={0.09} c="#f3efe6" />
        </group>
      ))}
      {Array.from({ length: CAFE_SEATS }, (_, i) => (
        <Chair key={i} p={cafeSeat(i)} facing={placeFacing({ kind: "cafe", seat: i })} c="#7a5434" />
      ))}
      <Plant p={[r.x1 - 0.4, r.z1 - 0.4]} s={0.9} />
      <Plant p={[r.x0 + 0.5, r.z1 - 0.35]} s={0.8} />
    </>
  );
}

/** Sofa dua dudukan menghadap −z (ke TV); permukaan dudukan y = 0,46 seperti kursi kantor. */
function Sofa({ x, z, c }: { x: number; z: number; c: string }) {
  const h = FUN_SOFAS.half;
  return (
    <>
      <Box p={[x, 0.2, z]} s={[1.9, 0.4, 0.8]} c={c} />
      <Box p={[x - h, 0.43, z - 0.02]} s={[0.86, 0.06, 0.72]} c={c} o={{ roughness: 0.95 }} />
      <Box p={[x + h, 0.43, z - 0.02]} s={[0.86, 0.06, 0.72]} c={c} o={{ roughness: 0.95 }} />
      <Box p={[x, 0.65, z + 0.32]} s={[1.9, 0.7, 0.2]} c={c} />
      <Box p={[x - 0.9, 0.38, z]} s={[0.14, 0.36, 0.8]} c={c} />
      <Box p={[x + 0.9, 0.38, z]} s={[0.14, 0.36, 0.8]} c={c} />
    </>
  );
}

/** Kursi pijat menghadap `facing`: dudukan y = 0,46, sandaran tinggi + bantal kepala, sandaran kaki di depan. */
function MassageChair({ p, facing }: { p: [number, number]; facing: number }) {
  return (
    <group position={[p[0], 0, p[1]]} rotation={[0, facing, 0]}>
      <Box p={[0, 0.17, -0.05]} s={[0.7, 0.34, 0.7]} c="#2b2b33" />
      <Box p={[0, 0.4, 0]} s={[0.6, 0.12, 0.6]} c="#3a3a46" o={{ roughness: 0.9 }} />
      <Box p={[0, 0.85, -0.36]} s={[0.62, 0.95, 0.2]} r={[-0.25, 0, 0]} c="#3a3a46" />
      <Box p={[0, 1.33, -0.5]} s={[0.4, 0.22, 0.18]} r={[-0.25, 0, 0]} c="#2b2b33" />
      <Box p={[0, 0.85, -0.255]} s={[0.36, 0.6, 0.02]} r={[-0.25, 0, 0]} c="#c9a227" cast={false} />
      <Box p={[0, 0.2, 0.45]} s={[0.4, 0.3, 0.32]} r={[0.35, 0, 0]} c="#2b2b33" />
      <Box p={[-0.36, 0.3, 0]} s={[0.1, 0.24, 0.6]} c="#2b2b33" />
      <Box p={[0.36, 0.3, 0]} s={[0.1, 0.24, 0.6]} c="#2b2b33" />
    </group>
  );
}

/** Kotak emisif kecil di depan layar TV (piksel game / adegan film). */
function Glow({ p, s, c, k = 1 }: { p: V3; s: [number, number]; c: string; k?: number }) {
  return <Box p={p} s={[s[0], s[1], 0.01]} c={c} o={{ emissive: c, emissiveIntensity: k }} cast={false} />;
}

/**
 * Entertainment room di sayap barat (kiri Operasional): TV PlayStation & TV Netflix di dinding utara
 * (layar menghadap kamera) dengan sofa masing-masing, dua kursi pijat di dinding barat, mesin arcade,
 * bean bag & kulkas camilan. Masuk lewat pintu tembus dari Operasional.
 * TV, layar arcade & neon menyala hanya saat ada orang yang sudah berada di dalam ruangan (posisi dari `store`).
 */
function EntertainmentRoom({ store }: { store: OfficeStore }) {
  const r = ROOMS.hiburan.rect;
  const [tvOn, setTvOn] = useState(false);
  useFrame(() => {
    let inside = false;
    for (const a of store.agents.values()) if (a.visible && a.x > r.x0 && a.x < r.x1 && a.z > r.z0 && a.z < r.z1) inside = true;
    if (inside !== tvOn) setTvOn(inside);
  });
  const fz = r.z0 + 0.16; // muka dinding utara
  const { game, tv, z: sofaZ } = FUN_SOFAS;
  const off = "#121318";
  return (
    <>
      {/* Pelat lantai sayap barat + lantai ruangan */}
      <Box p={[(r.x0 + r.x1) / 2 - 0.1, -0.1, (r.z0 + r.z1) / 2]} s={[r.x1 - r.x0 + 0.4, 0.2, r.z1 - r.z0 + 0.4]} c={C.floor} cast={false} />
      <Floor rect={r} c="#3f3a52" />
      <Box p={[-26, 0.035, -1.2]} s={[10.4, 0.01, 4.6]} c="#5b4f86" cast={false} />
      <SolidWall seg={[r.x0, r.z0, r.x1, r.z0]} />
      <SolidWall seg={[r.x0, r.z0, r.x0, r.z1]} />
      <LowWall seg={[r.x0, r.z1, r.x1, r.z1]} />

      {/* TV PlayStation: bingkai, layar game, rak + konsol & stik */}
      <Box p={[game, 1.4, fz + 0.03]} s={[2.0, 1.15, 0.06]} c="#1a1b20" />
      <Box p={[game, 1.4, fz + 0.07]} s={[1.9, 1.05, 0.02]} c={tvOn ? "#1e3a8a" : off} o={tvOn ? { emissive: "#3b6cff", emissiveIntensity: 0.9 } : { roughness: 0.25 }} cast={false} />
      {tvOn && (
        <>
          <Glow p={[game - 0.45, 1.25, fz + 0.085]} s={[0.26, 0.36]} c="#ffd23f" />
          <Glow p={[game + 0.35, 1.2, fz + 0.085]} s={[0.36, 0.26]} c="#ff4d6d" />
          <Glow p={[game, 0.97, fz + 0.085]} s={[1.8, 0.12]} c="#38d27a" k={0.8} />
          <Glow p={[game - 0.65, 1.8, fz + 0.085]} s={[0.45, 0.06]} c="#ffffff" k={0.8} />
        </>
      )}
      <Box p={[game, 0.25, fz + 0.28]} s={[1.8, 0.5, 0.45]} c="#2a2b33" />
      <Box p={[game - 0.4, 0.55, fz + 0.28]} s={[0.36, 0.1, 0.28]} c="#f2f2f2" />
      <Box p={[game + 0.3, 0.53, fz + 0.3]} s={[0.18, 0.05, 0.1]} c="#1d1f25" />
      <Box p={[game + 0.55, 0.53, fz + 0.3]} s={[0.18, 0.05, 0.1]} c="#f2f2f2" />

      {/* TV Netflix (lebih besar): layar film + logo merah, soundbar */}
      <Box p={[tv, 1.5, fz + 0.03]} s={[2.8, 1.55, 0.06]} c="#1a1b20" />
      <Box p={[tv, 1.5, fz + 0.07]} s={[2.7, 1.45, 0.02]} c={tvOn ? "#2a1a14" : off} o={tvOn ? { emissive: "#c46a3a", emissiveIntensity: 0.9 } : { roughness: 0.25 }} cast={false} />
      {tvOn && (
        <>
          <Glow p={[tv - 1.1, 1.95, fz + 0.085]} s={[0.14, 0.26]} c="#e50914" k={1.2} />
          <Glow p={[tv + 0.15, 1.45, fz + 0.085]} s={[1.2, 0.75]} c="#f0b36a" k={0.7} />
          <Glow p={[tv, 0.88, fz + 0.085]} s={[2.4, 0.04]} c="#e50914" k={0.9} />
        </>
      )}
      <Box p={[tv, 0.25, fz + 0.28]} s={[2.4, 0.5, 0.45]} c="#2a2b33" />
      <Box p={[tv, 0.56, fz + 0.25]} s={[1.4, 0.1, 0.12]} c="#1d1f25" />

      {/* Neon di atas TV */}
      <Box p={[(game + tv) / 2, 2.55, fz + 0.03]} s={[8.4, 0.08, 0.04]} c={tvOn ? "#ff5fd2" : "#7a5a74"} o={tvOn ? { emissive: "#ff5fd2", emissiveIntensity: 1.4 } : undefined} cast={false} />

      <Sofa x={game} z={sofaZ} c="#4a6fa5" />
      <Sofa x={tv} z={sofaZ} c="#b5534a" />

      {/* Kursi pijat di dinding barat + poster */}
      {FUN_SEATS.filter((s) => s.act === "massage").map((s) => (
        <MassageChair key={s.p[1]} p={s.p} facing={s.facing} />
      ))}
      <Box p={[r.x0 + 0.17, 1.7, 3.1]} s={[0.02, 0.9, 1.4]} c="#f2a541" cast={false} />

      {/* Mesin arcade di pojok barat laut */}
      <Box p={[r.x0 + 0.7, 0.85, r.z0 + 0.7]} s={[0.8, 1.7, 0.7]} c="#6a2bb3" />
      <Box p={[r.x0 + 0.7, 1.25, r.z0 + 1.06]} s={[0.62, 0.5, 0.02]} c={tvOn ? "#38d27a" : off} o={tvOn ? { emissive: "#38d27a", emissiveIntensity: 0.9 } : undefined} cast={false} />
      <Box p={[r.x0 + 0.7, 0.9, r.z0 + 1.15]} s={[0.7, 0.08, 0.25]} c="#1d1f25" />

      {/* Bean bag, kulkas camilan, tanaman */}
      <Ball p={[-26.2, 0.3, 3.6]} s={[0.55, 0.32, 0.55]} c="#f2a541" />
      <Ball p={[-24.8, 0.3, 4.3]} s={[0.55, 0.32, 0.55]} c="#38a3a5" />
      <Box p={[-20.8, 0.6, 4.9]} s={[0.7, 1.2, 0.6]} c="#e9edf2" />
      <Box p={[-20.8, 0.95, 4.59]} s={[0.04, 0.3, 0.02]} c="#9aa1ab" cast={false} />
      <Plant p={[r.x0 + 0.5, r.z1 - 0.5]} s={0.9} />
      <Plant p={[r.x1 - 0.6, r.z0 + 0.6]} s={0.8} />
    </>
  );
}

// ── Seluruh lantai ──────────────────────────────────────────────────────────
type BuildingProps = { agents: OfficeAgent[]; onRoom: (id: RoomId) => void; courtLights: boolean; padelLights: boolean; store: OfficeStore };

export function Building({ agents, onRoom, courtLights, padelLights, store }: BuildingProps) {
  const R = ROOMS;
  return (
    <>
      <Scope id="outside">
        {/* Rumput & jalan setapak */}
        <Box p={[-2, -0.29, 1]} s={[92, 0.5, 60]} c={C.grass} cast={false} />
        <Box p={[-5, -0.01, 18.5]} s={[3, 0.02, 9]} c="#e4e1da" cast={false} />
        <Box p={[-5, 0.02, 14.9]} s={[2, 0.02, 1.0]} c="#3a3d48" cast={false} />
        {(
          [
            [-35.5, -12], [-36, -4], [-35.5, 4], [-36, 11], [-24, 12], [-18, -17.5], [-11, -17.8], [-4, -17.5], [4, -17.8], [11, -17.5],
            [14.4, -21], [15.8, -6], [34, -16.5], [32.5, -2], [32, 8], [31.5, 15], [-16, 17.5], [10, 18.5], [16.5, 16], [3, 18.6],
          ] as [number, number][]
        ).map(([x, z], i) => (
          <Tree key={`${x}${z}`} p={[x, z]} s={0.85 + ((i * 37) % 5) * 0.08} />
        ))}
        {/* Pagar tanaman depan ruang owner & antara gedung dan lapangan */}
        {Array.from({ length: 12 }, (_, i) => (
          <Ball key={`h${i}`} p={[3.6 + i * 0.95, 0.4, 15]} s={[0.55, 0.45, 0.5]} c={i % 2 ? C.leaf2 : C.leaf} />
        ))}
        {Array.from({ length: 10 }, (_, i) => (
          <Ball key={`v${i}`} p={[15.8, 0.4, -1 + i * 1.5]} s={[0.5, 0.45, 0.6]} c={i % 2 ? C.leaf : C.leaf3} />
        ))}
        {Array.from({ length: 8 }, (_, i) => (
          <Ball key={`l${i}`} p={[-19 + i * 1.6, 0.38, 15]} s={[0.55, 0.42, 0.5]} c={i % 2 ? C.leaf3 : C.leaf2} />
        ))}
      </Scope>

      <Scope id="hall">
        {/* Pelat lantai gedung */}
        <Box p={[-3, -0.1, 0]} s={[34.4, 0.2, 28.4]} c={C.floor} cast={false} />
        <LowWall seg={[-3.8, 14, 3, 14]} open="end" />
        <LowWall seg={[14, -2, 14, 2]} open="end" />
        <SolidWall seg={[-20, 6, -20, 8]} open="both" />
        <Plant p={[-1.2, 10.5]} s={1.1} />
        <Plant p={[2.2, 12.8]} s={1.2} />
        <Plant p={[-2.6, -4]} s={1} />
      </Scope>

      <Scope id="produk">
        <Floor rect={R.produk.rect} c={C.tile} />
        <SolidWall seg={[-20, -14, -9, -14]} open="end" />
        <SolidWall seg={[-20, -14, -20, -5]} open="end" />
        <SolidWall seg={[-9, -14, -9, -7.4]} h={2.6} />
        <SolidWall seg={[-9, -5.8, -9, -5]} h={2.6} />
        {/* Ambang atas pintu Produk ↔ Development: mengisi celah di antara ujung dinding (yang sudah dipanjangkan
            setengah tebal dinding), tidak bertumpuk — tumpukan permukaan sebidang berkedip (z-fighting). */}
        <Box p={[-9, 2.35, -6.6]} s={[0.28, 0.5, 1.6 - WALL_T]} c={C.white} />
        {/* Dinding kaca ke Operasional dengan bukaan pintu (model sama dengan pintu Development) */}
        <GlassWall seg={[-20, -5, PRODUK_DOOR.x0, -5]} />
        <GlassWall seg={[PRODUK_DOOR.x1, -5, -9, -5]} />
        <Desks room="produk" agents={agents} />
        <Shelf p={[-14.3, -13.5]} w={2.4} h={2.2} />
        {/* Papan sticky note (product planning) di dinding belakang dan dinding kiri */}
        <StickyBoard p={[-17.4, -14 + WALL_T / 2 + 0.02]} w={2.4} />
        <StickyBoard p={[-11.3, -14 + WALL_T / 2 + 0.02]} w={2.0} seed={2} />
        <StickyBoard p={[-20 + WALL_T / 2 + 0.02, -10.6]} w={2.6} rot={Math.PI / 2} seed={4} />
        <Plant p={[-19.2, -13.2]} />
        <Plant p={[-9.8, -13.2]} s={0.9} />
        <RoomHit id="produk" onRoom={onRoom} />
      </Scope>

      <Scope id="development">
        <Floor rect={R.development.rect} c={C.tile} />
        <SolidWall seg={[-9, -14, 2, -14]} open="both" />
        <GlassWall seg={[-9, -5, -1.6, -5]} />
        <GlassWall seg={[0.4, -5, 2, -5]} />
        <Desks room="development" agents={agents} />
        <Shelf p={[-3.8, -13.5]} w={1.8} h={2.2} />
        <Plant p={[1.2, -13.2]} />
        <RoomHit id="development" onRoom={onRoom} />
      </Scope>

      <Scope id="townhall">
        <Floor rect={R.townhall.rect} c="#ecebe6" />
        {/* Tembok belakang lebih tinggi dari layar presentasi (atas layar 3,6) */}
        <SolidWall seg={[2, -14, 14, -14]} h={3.9} open="start" />
        <SolidWall seg={[2, -14, 2, -2]} h={2.6} />
        <SolidWall seg={[14, -14, 14, -2]} h={2.6} />
        <GlassWall seg={[2, -2, 3.2, -2]} />
        <GlassWall seg={[4.8, -2, 14, -2]} />
        <Box p={[8, 0.22, -12.8]} s={[8, 0.45, 2.4]} c="#c89a6b" />
        <Box p={[8, 2.3, -13.8]} s={[5.2, 2.6, 0.12]} c={C.screen} />
        <Box p={[8, 2.3, -13.73]} s={[4.9, 2.3, 0.02]} c="#eef4ff" o={{ emissive: "#dbe8ff", emissiveIntensity: 0.35 }} cast={false} />
        {[0, 1, 2, 3].map((i) => (
          <Box key={i} p={[8.4 + i * 0.55, 1.75 + (0.25 + i * 0.25) / 2, -13.7]} s={[0.35, 0.25 + i * 0.25, 0.02]} c="#4f8df0" cast={false} />
        ))}
        <Box p={[4.6, 1.2, -13.3]} s={[0.5, 1.1, 0.45]} c="#2a2d36" />
        <Box p={[11.4, 1.2, -13.3]} s={[0.5, 1.1, 0.45]} c="#2a2d36" />
        <Box p={[10.2, 0.95, -12.2]} s={[0.6, 1.0, 0.45]} c={C.wood} />
        {TOWNHALL_CHAIRS.map((p) => (
          <Chair key={`${p[0]}${p[1]}`} p={p} facing={Math.PI} />
        ))}
        <Shelf p={[2.6, -10]} w={1.6} h={2.2} rot={Math.PI / 2} />
        <Plant p={[13.2, -13.2]} s={1.1} />
        <Plant p={[13.2, -2.9]} />
        <RoomHit id="townhall" onRoom={onRoom} />
      </Scope>

      <Scope id="operasional">
        <Floor rect={R.operasional.rect} c={C.floor} />
        {/* Dinding barat dengan pintu tembus ke entertainment room */}
        <SolidWall seg={[-20, -5, -20, FUN_DOOR.z0]} open="start" />
        <SolidWall seg={[-20, FUN_DOOR.z1, -20, 6]} open="end" />
        <Box p={[-20, 2.7, (FUN_DOOR.z0 + FUN_DOOR.z1) / 2]} s={[0.28, 0.6, FUN_DOOR.z1 - FUN_DOOR.z0 - WALL_T]} c={C.white} />
        <GlassWall seg={[-20, 6, -6, 6]} />
        <Desks room="operasional" agents={agents} />
        <Plant p={[-19.2, -4.3]} />
        <Plant p={[-19.2, 5.2]} s={0.9} />
        <Plant p={[-4.2, -4.2]} s={0.9} />
        <Plant p={[-5.2, 5.2]} s={0.8} />
        <RoomHit id="operasional" onRoom={onRoom} />
      </Scope>

      <Scope id="meeting">
        <Cyl p={[MEETING_CENTER[0], 0.04, MEETING_CENTER[1]]} r={2.5} h={0.02} c="#d8d3cb" />
        <Cyl p={[MEETING_CENTER[0], 0.37, MEETING_CENTER[1]]} r={0.08} h={0.72} c="#c9ccd4" />
        <Cyl p={[MEETING_CENTER[0], 0.74, MEETING_CENTER[1]]} r={0.7} h={0.05} c={C.white} />
        <Plant p={[MEETING_CENTER[0], MEETING_CENTER[1]]} s={0.35} />
        {Array.from({ length: MEETING_CHAIRS }, (_, i) => {
          const p = meetingSeat(i);
          const a = (i / MEETING_CHAIRS) * Math.PI * 2 + Math.PI / 4;
          return <OfficeChair key={i} p={p} facing={a + Math.PI} c="#9a9ea8" />;
        })}
        <RoomHit id="meeting" onRoom={onRoom} />
      </Scope>

      <Scope id="lobi">
        <Floor rect={R.lobi.rect} c={C.floor} />
        <SolidWall seg={[-20, 8, -20, 14]} open="start" />
        <SolidWall seg={[-20, 8, -6, 8]} h={2.4} />
        <LowWall seg={[-20, 14, -6.2, 14]} />
        {/* Pintu kaca */}
        <Box p={[-5.6, 1.1, 14]} s={[1.1, 2.2, 0.06]} c={C.glass} o={{ opacity: 0.35 }} cast={false} />
        <Box p={[-4.4, 1.1, 14]} s={[1.1, 2.2, 0.06]} c={C.glass} o={{ opacity: 0.35 }} cast={false} />
        <Box p={[-5, 2.25, 14]} s={[2.5, 0.12, 0.2]} c={C.offWhite} />
        {/* Resepsionis */}
        <Box p={[-12.5, 0.5, 10]} s={[3.4, 1.0, 0.8]} c={C.white} />
        <Box p={[-12.5, 1.03, 10]} s={[3.5, 0.06, 0.9]} c="#d9dcd2" />
        <Box p={[-12.9, 1.28, 9.9]} s={[0.55, 0.38, 0.04]} c={C.screen} />
        <Chair p={[-12.5, 9]} />
        <Box p={[-12.5, 1.5, 8.2]} s={[2.4, 0.9, 0.06]} c="#ffffff" />
        <Box p={[-12.5, 1.5, 8.24]} s={[1.4, 0.25, 0.02]} c="#0d0f4f" cast={false} />
        {/* Sofa & meja tamu */}
        <Box p={[-8.6, 0.25, 12.6]} s={[2.6, 0.5, 0.9]} c="#e8dccb" />
        <Box p={[-8.6, 0.65, 13.05]} s={[2.6, 0.6, 0.25]} c="#e1d3bf" />
        <Box p={[-9.95, 0.45, 12.6]} s={[0.25, 0.5, 0.9]} c="#e1d3bf" />
        <Box p={[-7.25, 0.45, 12.6]} s={[0.25, 0.5, 0.9]} c="#e1d3bf" />
        <Box p={[-8.6, 0.05, 11.2]} s={[3.2, 0.02, 2]} c="#5e9aa0" cast={false} />
        <Cyl p={[-8.6, 0.38, 11.1]} r={0.55} h={0.06} c={C.wood} />
        <Cyl p={[-8.6, 0.18, 11.1]} r={0.06} h={0.36} c={C.woodDark} />
        <Plant p={[-19.2, 8.8]} s={1.1} />
        <Plant p={[-19.2, 13.2]} />
        <Plant p={[-6.8, 8.8]} s={1.1} />
        <Plant p={[-15.8, 13.2]} s={0.9} />
        <RoomHit id="lobi" onRoom={onRoom} />
      </Scope>

      <Scope id="kafe">
        <CoffeeShop />
        <RoomHit id="kafe" onRoom={onRoom} />
      </Scope>

      <Scope id="hiburan">
        <EntertainmentRoom store={store} />
        <RoomHit id="hiburan" onRoom={onRoom} />
      </Scope>

      <Scope id="owner">
        <Floor rect={R.owner.rect} c="#f0ece4" />
        <Box p={[8.5, 0.05, 8.6]} s={[9.6, 0.02, 9.6]} c="#d3d6dc" cast={false} />
        <GlassWall seg={[3, 2, 14, 2]} h={1.7} />
        <GlassWall seg={[3, 2, 3, 5.8]} h={1.7} />
        <GlassWall seg={[3, 7.6, 3, 14]} h={1.7} />
        <LowWall seg={[14, 2, 14, 14]} />
        <LowWall seg={[3, 14, 14, 14]} />
        <Desks room="owner" agents={agents} />
        {OWNER_GUEST_CHAIRS.map((p) => (
          <OfficeChair key={`guest-${p[0]}`} p={p} facing={Math.PI} c="#9a9ea8" />
        ))}
        <Shelf p={[6.4, 2.5]} w={2.6} h={2.2} c="#3a3d44" />
        <Shelf p={[9.2, 2.5]} w={1.6} h={2.2} c="#3a3d44" />
        <Plant p={[4, 2.9]} s={1.1} />
        {/* Pojok kanan belakang dibiarkan kosong: jalur memutar di belakang kursi meja Wanda. */}
        <Plant p={[13.2, 13.1]} />
        <Plant p={[4, 13.1]} s={0.9} />
        <Box p={[12, 1.6, 2.2]} s={[1.2, 0.8, 0.05]} c="#f5f1e8" />
        <Box p={[12, 1.6, 2.25]} s={[1.0, 0.6, 0.02]} c="#6e9a7b" cast={false} />
        <RoomHit id="owner" onRoom={onRoom} />
      </Scope>

      <Scope id="lapangan">
        <Court />
        <CourtLamps on={courtLights} />
        <RoomHit id="lapangan" onRoom={onRoom} />
      </Scope>

      <Scope id="padel">
        <PadelCourt />
        <CourtLamps on={padelLights} lamps={PADEL_LAMPS} />
        <RoomHit id="padel" onRoom={onRoom} />
      </Scope>
    </>
  );
}
