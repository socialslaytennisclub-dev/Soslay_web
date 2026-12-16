"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { AgentLook, RoomId } from "@/lib/office/types";
import { GREET, HUB, fromHub, placeFacing, placeSeat, route, roomAt, type Place, type Vec2 } from "./layout";
import type { OfficeStore } from "./store";
import { GEO } from "./geometry";

/**
 * Karakter chibi 3D dari bentuk dasar (tanpa file model): kepala besar, badan kecil, rambut per gaya.
 * Berjalan antar tempat lewat jalur di layout.ts; saat duduk gerakannya mengikuti pose:
 *  · type  — mengetik (kerja)
 *  · coffee — santai, sesekali minum kopi
 *  · wave  — menoleh ke depan & melambai (nunggu kamu)
 *  · still — diam (terhambat, siap dicek, meeting, town hall)
 *  · rally — pemain tenis (lapangan), · photo — fotografer
 */

export type Pose = "type" | "coffee" | "wave" | "still" | "rally" | "photo";

type Props = {
  id: string;
  look: AgentLook;
  place: Place;
  pose: Pose;
  store: OfficeStore;
  /** Ruangan yang difokus: karakter di ruangan lain meredup. */
  focus: RoomId | null;
  onSelect?: (id: string) => void;
  /** Langsung di tempat saat pertama muncul (tanpa adegan datang). */
  instant?: boolean;
  /** Posisi tetap (pemain lapangan) — tanpa jalur. */
  fixed?: { x: number; z: number; facing: number; sit?: boolean };
  /** Fase gerak (pemain lapangan). */
  phase?: number;
};

const WALK_SPEED = 2.7;
/** Karakter diperbesar supaya terbaca dari kamera isometrik; ukuran dasar ≈ 1,6 m. */
const SCALE = 1.45;
/** Tinggi pinggul saat duduk (dalam ukuran dasar) → di dunia ≈ dudukan kursi 0,42. */
const SEAT_Y = 0.42 / SCALE;

type Step = { to: Vec2; wait?: number; act?: "wave" | "tidy" };
type MoveState = {
  x: number;
  z: number;
  facing: number;
  steps: Step[];
  act: Step["act"] | null;
  moving: boolean;
  visible: boolean;
  carry: boolean;
  current: Place;
  /** Asal jalur yang sedang ditempuh + titik yang sudah dilewati (untuk dialihkan di tengah jalan). */
  origin: Place;
  trail: Vec2[];
  dim: number;
  t: number;
};

const placeKey = (p: Place) => JSON.stringify(p.kind === "desk" ? { k: "desk", d: p.desk.id } : p);

function useMaterials(look: AgentLook) {
  // Kunci isi (bukan objek): data dimuat ulang tiap menit → objek look baru, warna sama.
  const lookKey = JSON.stringify(look);
  const out = useMemo(() => {
    const make = (c: string) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.65 });
    const m = {
      skin: make(look.skin),
      hair: make(look.hair),
      shirt: make(look.shirt),
      pants: make(look.pants),
      shoe: make("#2b2b33"),
      eye: make("#1a1420"),
      cheek: make("#f29b9b"),
      white: make("#ffffff"),
      accent: make(look.suit ? "#c23b3b" : "#d7ff00"),
      cup: make("#f5f0e3"),
      bag: make("#8a5a3b"),
      racket: make("#d7ff00"),
      camera: make("#1f1f27"),
    };
    const bases = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.color.clone()])) as Record<keyof typeof m, THREE.Color>;
    return { m, bases };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookKey]);
  // Lepas material lama dari GPU saat diganti / karakter hilang.
  useEffect(() => () => Object.values(out.m).forEach((mat) => mat.dispose()), [out]);
  return out;
}

export function Chibi({ id, look, place, pose, store, focus, onSelect, instant = true, fixed, phase = 0 }: Props) {
  const root = useRef<THREE.Group>(null);
  const hips = useRef<THREE.Group>(null);
  const upper = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const armL = useRef<THREE.Group>(null);
  const armR = useRef<THREE.Group>(null);
  const legL = useRef<THREE.Group>(null);
  const legR = useRef<THREE.Group>(null);
  const cup = useRef<THREE.Mesh>(null);
  const bag = useRef<THREE.Mesh>(null);
  const racket = useRef<THREE.Group>(null);
  const cam = useRef<THREE.Mesh>(null);
  const { m, bases } = useMaterials(look);

  // Keadaan gerak (imperatif, tidak memicu render). Diisi sekali saat karakter pertama muncul.
  const st = useRef<MoveState | null>(null);
  if (st.current === null) {
    const s: MoveState = {
      x: 0,
      z: 0,
      facing: 0,
      steps: [],
      act: null,
      moving: false,
      visible: true,
      carry: false,
      current: place,
      origin: place,
      trail: [],
      dim: 1,
      t: [...id].reduce((h, c) => h + c.charCodeAt(0), 0) % 10,
    };
    st.current = s;
    if (fixed) {
      s.x = fixed.x;
      s.z = fixed.z;
      s.facing = fixed.facing;
    } else if (instant || place.kind === "out") {
      [s.x, s.z] = placeSeat(place);
      s.facing = placeFacing(place);
      s.visible = place.kind !== "out";
    } else {
      // Datang dari luar lewat lobi.
      [s.x, s.z] = placeSeat({ kind: "out" });
      s.visible = true;
      s.current = s.origin = { kind: "out" };
    }
  }

  // Tempat tujuan berubah → susun jalur baru.
  const key = placeKey(place);
  useEffect(() => {
    if (fixed) return;
    const s = st.current!;
    const from = s.current;
    const midWalk = s.moving && s.steps.length > 0;
    if (placeKey(from) === key && !midWalk) return;
    let pts: Vec2[];
    let walkBack = false;
    if (midWalk) {
      // Dialihkan di tengah jalan: lanjut/kembali ke HUB lewat titik jalur lama (tidak memotong tembok), baru ke tujuan baru.
      const here: Vec2 = [s.x, s.z];
      const ahead = s.steps.map((x) => x.to);
      const hubAhead = ahead.indexOf(HUB);
      const hubBehind = s.trail.lastIndexOf(HUB);
      if (hubAhead >= 0) pts = [here, ...ahead.slice(0, hubAhead + 1), ...fromHub(place).slice(1)];
      else if (hubBehind >= 0) pts = [here, ...s.trail.slice(hubBehind).reverse(), ...fromHub(place).slice(1)];
      else {
        walkBack = true;
        pts = [here, ...[...s.trail].reverse(), ...route(s.origin, place).slice(1)];
      }
    } else {
      pts = route(from, place);
    }
    const steps: Step[] = [];
    if (from.kind === "desk" && place.kind === "out") steps.push({ to: [s.x, s.z], wait: 2.4, act: "tidy" });
    for (const p of pts.slice(1)) steps.push(p === GREET ? { to: p, wait: 1.3, act: "wave" } : { to: p });
    s.steps = steps;
    s.moving = true;
    s.visible = true;
    s.carry = from.kind === "out" || place.kind === "out";
    s.origin = midWalk ? s.origin : from;
    // Jalur lokal (tanpa HUB) yang dialihkan: simpan titik yang sudah dilewati supaya pengalihan berikutnya tetap bisa kembali ke asal.
    s.trail = walkBack ? [...s.trail, pts[0]] : [pts[0]];
    s.current = place;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useFrame((_, dt) => {
    const s = st.current!;
    const g = root.current;
    if (!g) return;
    dt = Math.min(dt, 0.1);
    s.t += dt;
    const t = s.t + phase;

    // ── Gerak sepanjang jalur ──
    let walking = false;
    if (s.moving) {
      const step = s.steps[0];
      if (!step) {
        s.moving = false;
        s.carry = false;
        s.act = null;
        if (s.current.kind === "out") s.visible = false;
        else s.facing = placeFacing(s.current);
      } else {
        const dx = step.to[0] - s.x;
        const dz = step.to[1] - s.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.02) {
          const v = Math.min(d, WALK_SPEED * dt);
          s.x += (dx / d) * v;
          s.z += (dz / d) * v;
          const target = Math.atan2(dx, dz);
          let diff = target - s.facing;
          diff = Math.atan2(Math.sin(diff), Math.cos(diff));
          s.facing += diff * Math.min(1, dt * 10);
          walking = true;
          s.act = null;
        } else if (step.wait && step.wait > 0) {
          s.act = step.act ?? null;
          step.wait -= dt;
          if (step.act === "wave") {
            // Menghadap resepsionis.
            const target = Math.PI;
            s.facing += Math.atan2(Math.sin(target - s.facing), Math.cos(target - s.facing)) * Math.min(1, dt * 8);
          }
        } else {
          s.trail.push(step.to);
          s.steps.shift();
        }
      }
    }

    g.visible = s.visible;
    g.position.set(s.x, 0, s.z);
    g.rotation.y = s.facing;

    const seated = fixed ? Boolean(fixed.sit) : !s.moving && s.current.kind !== "out";
    const standingPose = fixed !== undefined && !fixed.sit;
    const hipY = seated ? SEAT_Y : 0.5;
    if (hips.current) hips.current.position.y = hipY + (walking ? Math.abs(Math.sin(t * 9)) * 0.05 : 0);

    // ── Kaki ──
    const swing = walking ? Math.sin(t * 9) * 0.6 : 0;
    if (legL.current && legR.current) {
      if (seated) {
        legL.current.rotation.x = -1.5;
        legR.current.rotation.x = -1.5;
      } else if (pose === "rally" && standingPose) {
        const sh = Math.sin(t * 3) * 0.25;
        legL.current.rotation.x = sh;
        legR.current.rotation.x = -sh;
      } else {
        legL.current.rotation.x = swing;
        legR.current.rotation.x = -swing;
      }
    }

    // ── Lengan & kepala ──
    const L = armL.current;
    const R = armR.current;
    const H = head.current;
    if (L && R && H) {
      // Kepala sedikit mendongak supaya wajah terlihat dari kamera atas.
      let lx = 0, lz = 0.12, rx = 0, rz = -0.12, hy = 0, hx = -0.18;
      let showCup = false;
      if (walking) {
        lx = -swing * 0.8;
        rx = swing * 0.8;
      } else if (s.act === "wave") {
        rz = -2.6 + Math.sin(t * 10) * 0.35;
      } else if (s.act === "tidy") {
        lx = -1.1 + Math.sin(t * 6) * 0.25;
        rx = -1.1 + Math.cos(t * 6) * 0.25;
        hx = 0.25;
      } else if (seated || fixed) {
        switch (pose) {
          case "type":
            lx = -1.15 + Math.sin(t * 14) * 0.08;
            rx = -1.15 + Math.cos(t * 13) * 0.08;
            lz = 0.25;
            rz = -0.25;
            hx = -0.05;
            break;
          case "coffee": {
            const sip = Math.max(0, Math.sin(t * 0.9)) ** 6;
            rx = -0.6 - sip * 1.3;
            rz = -0.35 + sip * 0.15;
            hx = -0.18 - sip * 0.2;
            hy = Math.sin(t * 0.4) * 0.15;
            showCup = true;
            break;
          }
          case "wave":
            rz = -2.6 + Math.sin(t * 8) * 0.35;
            lx = -0.9;
            hy = Math.sin(t * 2) * 0.08;
            break;
          case "rally": {
            const sw = Math.sin(t * Math.PI * 1.25);
            rx = -0.6 + sw * 0.9;
            rz = -0.5 - sw * 0.4;
            lx = -0.4;
            break;
          }
          case "photo":
            lx = -1.4;
            rx = -1.4;
            lz = 0.35;
            rz = -0.35;
            hx = -0.1;
            break;
          default:
            lx = -0.5;
            rx = -0.5;
            hy = Math.sin(t * 0.5) * 0.1;
        }
      }
      L.rotation.set(lx, 0, lz);
      R.rotation.set(rx, 0, rz);
      H.rotation.set(hx, hy, 0);
      if (cup.current) cup.current.visible = showCup || (walking && s.carry && id.length % 2 === 0);
      if (bag.current) bag.current.visible = walking && s.carry && id.length % 2 === 1;
    }
    if (racket.current) racket.current.visible = pose === "rally";
    if (cam.current) cam.current.visible = pose === "photo";
    if (upper.current) upper.current.rotation.x = seated && pose === "type" ? 0.08 : 0;

    // ── Redup saat ruangan lain difokus ──
    const room = roomAt(s.x, s.z);
    const target = !focus || focus === room ? 1 : 0.32;
    if (Math.abs(target - s.dim) > 0.002) {
      s.dim += (target - s.dim) * Math.min(1, dt * 5);
      for (const k of Object.keys(m) as (keyof typeof m)[]) m[k].color.copy(bases[k]).multiplyScalar(s.dim);
    }

    const prev = store.agents.get(id);
    const headY = ((seated ? SEAT_Y : 0.5) + 1.3) * SCALE;
    if (prev) {
      prev.x = s.x;
      prev.y = headY;
      prev.z = s.z;
      prev.visible = s.visible;
      prev.room = room;
      prev.seated = seated;
    } else store.agents.set(id, { x: s.x, y: headY, z: s.z, visible: s.visible, room, seated });
  });

  useEffect(() => () => void store.agents.delete(id), [id, store]);

  const hair = look.hairStyle;
  return (
    <group
      ref={root}
      onClick={
        onSelect
          ? (e) => {
              e.stopPropagation();
              onSelect(id);
            }
          : undefined
      }
      onPointerOver={onSelect ? () => (document.body.style.cursor = "pointer") : undefined}
      onPointerOut={onSelect ? () => (document.body.style.cursor = "") : undefined}
    >
      <group scale={SCALE}>
      <group ref={hips} position={[0, 0.5, 0]}>
        {/* Kaki: berporos di pinggul */}
        <group ref={legL} position={[-0.11, 0, 0]}>
          <mesh geometry={GEO.capsule} material={m.pants} scale={[0.085, 0.16, 0.085]} position={[0, -0.24, 0]} castShadow />
          <mesh geometry={GEO.sphere} material={m.shoe} scale={[0.11, 0.08, 0.15]} position={[0, -0.47, 0.04]} castShadow />
        </group>
        <group ref={legR} position={[0.11, 0, 0]}>
          <mesh geometry={GEO.capsule} material={m.pants} scale={[0.085, 0.16, 0.085]} position={[0, -0.24, 0]} castShadow />
          <mesh geometry={GEO.sphere} material={m.shoe} scale={[0.11, 0.08, 0.15]} position={[0, -0.47, 0.04]} castShadow />
        </group>

        <group ref={upper}>
          {/* Badan */}
          <mesh geometry={GEO.capsule} material={m.shirt} scale={[0.22, 0.17, 0.18]} position={[0, 0.27, 0]} castShadow />
          {look.suit && (
            <>
              <mesh geometry={GEO.box} material={m.white} scale={[0.12, 0.2, 0.02]} position={[0, 0.4, 0.18]} />
              <mesh geometry={GEO.box} material={m.accent} scale={[0.04, 0.18, 0.02]} position={[0, 0.38, 0.195]} />
            </>
          )}
          {/* Lengan: berporos di bahu */}
          <group ref={armL} position={[-0.27, 0.46, 0]}>
            <mesh geometry={GEO.capsule} material={m.shirt} scale={[0.07, 0.11, 0.07]} position={[0, -0.17, 0]} castShadow />
            <mesh geometry={GEO.sphere} material={m.skin} scale={0.075} position={[0, -0.36, 0]} />
          </group>
          <group ref={armR} position={[0.27, 0.46, 0]}>
            <mesh geometry={GEO.capsule} material={m.shirt} scale={[0.07, 0.11, 0.07]} position={[0, -0.17, 0]} castShadow />
            <mesh geometry={GEO.sphere} material={m.skin} scale={0.075} position={[0, -0.36, 0]} />
            <mesh ref={cup} geometry={GEO.cylinder} material={m.cup} scale={[0.09, 0.13, 0.09]} position={[0, -0.4, 0.06]} visible={false} />
            <mesh ref={bag} geometry={GEO.box} material={m.bag} scale={[0.26, 0.22, 0.1]} position={[0.04, -0.48, 0]} visible={false} />
            <group ref={racket} position={[0, -0.38, 0.05]} visible={false}>
              <mesh geometry={GEO.cylinder} material={m.camera} scale={[0.03, 0.3, 0.03]} position={[0, -0.12, 0.1]} rotation={[1.2, 0, 0]} />
              <mesh geometry={GEO.torus} material={m.racket} scale={0.17} position={[0, -0.2, 0.36]} rotation={[0.3, 0, 0]} />
            </group>
          </group>
          <mesh ref={cam} geometry={GEO.box} material={m.camera} scale={[0.26, 0.16, 0.14]} position={[0, 0.72, 0.32]} visible={false} />

          {/* Kepala */}
          <group ref={head} position={[0, 0.82, 0]}>
            <mesh geometry={GEO.sphere} material={m.skin} scale={[0.37, 0.35, 0.34]} castShadow />
            {/* Mata, pipi, mulut */}
            <mesh geometry={GEO.sphere} material={m.eye} scale={[0.045, 0.06, 0.03]} position={[-0.12, -0.01, 0.31]} />
            <mesh geometry={GEO.sphere} material={m.eye} scale={[0.045, 0.06, 0.03]} position={[0.12, -0.01, 0.31]} />
            <mesh geometry={GEO.sphere} material={m.white} scale={0.014} position={[-0.105, 0.015, 0.338]} />
            <mesh geometry={GEO.sphere} material={m.white} scale={0.014} position={[0.135, 0.015, 0.338]} />
            <mesh geometry={GEO.sphere} material={m.cheek} scale={[0.05, 0.025, 0.02]} position={[-0.2, -0.09, 0.27]} />
            <mesh geometry={GEO.sphere} material={m.cheek} scale={[0.05, 0.025, 0.02]} position={[0.2, -0.09, 0.27]} />
            {look.glasses && (
              <>
                <mesh geometry={GEO.torus} material={m.eye} scale={0.075} position={[-0.12, -0.01, 0.33]} />
                <mesh geometry={GEO.torus} material={m.eye} scale={0.075} position={[0.12, -0.01, 0.33]} />
              </>
            )}
            {/* Rambut */}
            <mesh geometry={GEO.sphere} material={m.hair} scale={[0.39, 0.31, 0.35]} position={[0, 0.13, -0.06]} castShadow />
            <mesh
              geometry={GEO.sphere}
              material={m.hair}
              scale={hair === "side" ? [0.34, 0.12, 0.2] : [0.3, 0.1, 0.18]}
              position={hair === "side" ? [0.06, 0.2, 0.2] : [0, 0.22, 0.18]}
              rotation={[0.3, 0, hair === "side" ? -0.35 : 0]}
            />
            {(hair === "long" || hair === "ponytail" || hair === "bob") && (
              <mesh
                geometry={GEO.capsule}
                material={m.hair}
                scale={hair === "bob" ? [0.4, 0.12, 0.3] : hair === "long" ? [0.34, 0.17, 0.22] : [0.11, 0.1, 0.11]}
                position={hair === "bob" ? [0, -0.06, -0.08] : hair === "long" ? [0, -0.2, -0.14] : [0, -0.08, -0.38]}
                castShadow
              />
            )}
            {hair === "bun" && <mesh geometry={GEO.sphere} material={m.hair} scale={0.15} position={[0, 0.4, -0.12]} castShadow />}
          </group>
        </group>
      </group>
      </group>
    </group>
  );
}
