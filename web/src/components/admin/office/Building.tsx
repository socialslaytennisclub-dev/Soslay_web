"use client";

import type { ReactNode } from "react";
import * as THREE from "three";
import type { AgentLook, OfficeAgent, RoomId } from "@/lib/office/types";
import { GEO } from "./geometry";
import { DESKS, MEETING_CENTER, MEETING_CHAIRS, OWNER_GUEST_CHAIRS, ROOMS, TOWNHALL_CHAIRS, deskSeat, type Desk, type Rect } from "./layout";
import { ScopeContext, useMat } from "./materials";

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

function SolidWall({ seg, h = 3 }: { seg: Seg; h?: number }) {
  const [x0, z0, x1, z1] = seg;
  const t = 0.28;
  const horiz = z0 === z1;
  return (
    <Box
      p={[(x0 + x1) / 2, h / 2, (z0 + z1) / 2]}
      s={horiz ? [Math.abs(x1 - x0) + t, h, t] : [t, h, Math.abs(z1 - z0) + t]}
      c={C.white}
    />
  );
}

function GlassWall({ seg, h = 1.45, base = 0.12 }: { seg: Seg; h?: number; base?: number }) {
  const [x0, z0, x1, z1] = seg;
  const horiz = z0 === z1;
  const len = Math.abs(horiz ? x1 - x0 : z1 - z0);
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const size = (w: number, hh: number): V3 => (horiz ? [len, hh, w] : [w, hh, len]);
  return (
    <>
      <Box p={[cx, base / 2, cz]} s={size(0.16, base)} c={C.offWhite} />
      <Box p={[cx, base + h / 2, cz]} s={size(0.05, h)} c={C.glass} o={{ opacity: 0.3, roughness: 0.1 }} cast={false} />
      <Box p={[cx, base + h + 0.03, cz]} s={size(0.08, 0.06)} c={C.offWhite} cast={false} />
    </>
  );
}

/** Dinding rendah depan/kanan: pagar putih + kaca, supaya isi ruangan tetap terlihat. */
function LowWall({ seg }: { seg: Seg }) {
  const [x0, z0, x1, z1] = seg;
  const horiz = z0 === z1;
  const len = Math.abs(horiz ? x1 - x0 : z1 - z0);
  return (
    <>
      <Box p={[(x0 + x1) / 2, 0.35, (z0 + z1) / 2]} s={horiz ? [len, 0.7, 0.28] : [0.28, 0.7, len]} c={C.white} />
      <GlassWall seg={seg} h={0.9} base={0.7} />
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

function Shelf({ p, w = 2, h = 2, rot = 0 }: { p: [number, number]; w?: number; h?: number; rot?: number }) {
  const [x, z] = p;
  const books = ["#d26b4a", "#4a7bd2", "#e3c04d", "#5aa06b", "#8a5fc4"];
  return (
    <group position={[x, 0, z]} rotation={[0, rot, 0]}>
      <Box p={[0, h / 2, 0]} s={[w, h, 0.45]} c={C.woodDark} />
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
      ) : (
        <>
          <Box p={[x, 0.795, z + 0.02]} s={[0.62, 0.03, 0.42]} c="#c9ccd4" o={o} />
          <Box p={[x, 1.0, z + 0.24]} s={[0.62, 0.4, 0.03]} c="#cfd2da" o={o} r={[-0.15, 0, 0]} />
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
  const top = big ? C.wood : C.white;
  const w = big ? 2.8 : 2.1;
  const d = big ? 1.25 : 0.95;
  return (
    <>
      <Box p={[x, 0.74, z]} s={[w, 0.07, d]} c={top} o={o} />
      {big ? (
        <Box p={[x, 0.37, z + 0.15]} s={[w - 0.1, 0.72, d - 0.3]} c={C.woodDark} o={o} />
      ) : (
        <>
          <Box p={[x - w / 2 + 0.05, 0.37, z]} s={[0.06, 0.72, d - 0.08]} c={C.offWhite} o={o} />
          <Box p={[x + w / 2 - 0.05, 0.37, z]} s={[0.06, 0.72, d - 0.08]} c={C.offWhite} o={o} />
        </>
      )}
      <DeskProp desk={desk} look={look} ghost={ghost} />
      {big ? (
        <>
          <Box p={[deskSeat(desk)[0], 0.45, deskSeat(desk)[1]]} s={[0.85, 0.3, 0.75]} c="#7b4a2c" />
          <Box p={[deskSeat(desk)[0], 0.95, deskSeat(desk)[1] - 0.38]} s={[0.9, 1.0, 0.2]} c="#7b4a2c" />
        </>
      ) : (
        <Chair p={deskSeat(desk)} c={ghost ? "#8d909b" : C.chair} />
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

/** Tiang lampu lapangan; kepala lampu menyala saat malam & ada mabar. */
export const COURT_LAMPS: [number, number][] = [
  [18, -9.5],
  [29, -9.5],
  [18, 11.5],
  [29, 11.5],
];

function CourtLamps({ on }: { on: boolean }) {
  return (
    <>
      {COURT_LAMPS.map(([x, z]) => (
        <group key={`${x}${z}`}>
          <Box p={[x, 2.6, z]} s={[0.12, 5.2, 0.12]} c="#4a4e58" />
          <Box p={[x + (x < 23 ? 0.35 : -0.35), 5.2, z]} s={[0.7, 0.2, 0.4]} c={on ? "#fff3c4" : "#d8d8d8"} o={on ? { emissive: "#fff1b0", emissiveIntensity: 2 } : undefined} />
        </group>
      ))}
    </>
  );
}

// ── Seluruh lantai ──────────────────────────────────────────────────────────
type BuildingProps = { agents: OfficeAgent[]; onRoom: (id: RoomId) => void; courtLights: boolean };

export function Building({ agents, onRoom, courtLights }: BuildingProps) {
  const R = ROOMS;
  return (
    <>
      <Scope id="outside">
        {/* Rumput & jalan setapak */}
        <Box p={[4, -0.29, 1]} s={[80, 0.5, 60]} c={C.grass} cast={false} />
        <Box p={[-5, -0.01, 18.5]} s={[3, 0.02, 9]} c="#e4e1da" cast={false} />
        <Box p={[-5, 0.02, 14.9]} s={[2, 0.02, 1.0]} c="#3a3d48" cast={false} />
        {(
          [
            [-23.5, -12], [-24, -6], [-23.5, 0], [-24, 6], [-23.5, 12], [-18, -17.5], [-11, -17.8], [-4, -17.5], [4, -17.8], [11, -17.5],
            [16, -15], [15.8, -6], [32, -12], [32.5, -2], [32, 8], [31.5, 15], [-16, 17.5], [10, 18.5], [16.5, 16], [3, 18.6],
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
        <LowWall seg={[-3.8, 14, 3, 14]} />
        <LowWall seg={[14, -2, 14, 2]} />
        <SolidWall seg={[-20, 6, -20, 8]} />
        <Plant p={[-1.2, 10.5]} s={1.1} />
        <Plant p={[2.2, 12.8]} s={1.2} />
        <Plant p={[-2.6, -4]} s={1} />
      </Scope>

      <Scope id="produk">
        <Floor rect={R.produk.rect} c={C.tile} />
        <SolidWall seg={[-20, -14, -9, -14]} />
        <SolidWall seg={[-20, -14, -20, -5]} />
        <SolidWall seg={[-9, -14, -9, -7.4]} h={2.6} />
        <SolidWall seg={[-9, -5.8, -9, -5]} h={2.6} />
        <GlassWall seg={[-20, -5, -9, -5]} />
        <Desks room="produk" agents={agents} />
        <Shelf p={[-14.3, -13.5]} w={2.4} h={2.2} />
        <Plant p={[-19.2, -13.2]} />
        <Plant p={[-9.8, -13.2]} s={0.9} />
        <RoomHit id="produk" onRoom={onRoom} />
      </Scope>

      <Scope id="development">
        <Floor rect={R.development.rect} c={C.tile} />
        <SolidWall seg={[-9, -14, 2, -14]} />
        <GlassWall seg={[-9, -5, -1.6, -5]} />
        <GlassWall seg={[0.4, -5, 2, -5]} />
        <Desks room="development" agents={agents} />
        <Shelf p={[-3.8, -13.5]} w={1.8} h={2.2} />
        <Plant p={[1.2, -13.2]} />
        <RoomHit id="development" onRoom={onRoom} />
      </Scope>

      <Scope id="townhall">
        <Floor rect={R.townhall.rect} c="#ecebe6" />
        <SolidWall seg={[2, -14, 14, -14]} h={3.2} />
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
        <SolidWall seg={[-20, -5, -20, 6]} />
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
          const a = (i / MEETING_CHAIRS) * Math.PI * 2 + Math.PI / 4;
          const p: [number, number] = [MEETING_CENTER[0] + Math.sin(a) * 1.45, MEETING_CENTER[1] + Math.cos(a) * 1.45];
          return <Chair key={i} p={p} facing={a + Math.PI} c="#9a9ea8" />;
        })}
        <RoomHit id="meeting" onRoom={onRoom} />
      </Scope>

      <Scope id="lobi">
        <Floor rect={R.lobi.rect} c={C.floor} />
        <SolidWall seg={[-20, 8, -20, 14]} />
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

      <Scope id="owner">
        <Floor rect={R.owner.rect} c="#f0ece4" />
        <Box p={[8.5, 0.05, 8.6]} s={[9.6, 0.02, 9.6]} c="#a07b5a" cast={false} />
        <GlassWall seg={[3, 2, 14, 2]} h={1.7} />
        <GlassWall seg={[3, 2, 3, 5.8]} h={1.7} />
        <GlassWall seg={[3, 7.6, 3, 14]} h={1.7} />
        <LowWall seg={[14, 2, 14, 14]} />
        <LowWall seg={[3, 14, 14, 14]} />
        <Desks room="owner" agents={agents} />
        {OWNER_GUEST_CHAIRS.map((p) => (
          <Chair key={`guest-${p[0]}`} p={p} facing={Math.PI} c="#c9b8a6" />
        ))}
        <Shelf p={[6.4, 2.5]} w={2.6} h={2.2} />
        <Shelf p={[9.2, 2.5]} w={1.6} h={2.2} />
        <Plant p={[4, 2.9]} s={1.1} />
        <Plant p={[13.2, 2.9]} s={1.1} />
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
    </>
  );
}
