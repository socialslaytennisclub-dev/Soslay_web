"use client";

import { useFrame } from "@react-three/fiber";
import { Suspense, useCallback, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { AgentLook, RoomId } from "@/lib/office/types";
import { GREET, HUB, floorY, fromHub, placeFacing, placeSeat, route, roomAt, standsAt, type Place, type Vec2 } from "./layout";
import type { OfficeStore } from "./store";
import { GEO } from "./geometry";
import { ModelBody, ModelBoundary, type Motion } from "./ModelBody";

/**
 * Karakter chibi 3D dari bentuk dasar (tanpa file model): kepala besar, badan kecil, rambut per gaya.
 * Berjalan antar tempat lewat jalur di layout.ts; saat duduk gerakannya mengikuti pose:
 *  · type  — mengetik (kerja)
 *  · coffee — santai, sesekali minum kopi
 *  · wave  — menoleh ke depan & melambai (nunggu kamu)
 *  · still — diam (terhambat, siap dicek, meeting, town hall)
 *  · rally — pemain tenis (lapangan), · photo — fotografer
 */

export type Pose = "type" | "coffee" | "wave" | "still" | "rally" | "photo" | "dance"
  // Pose berdiri khusus model 3D (Mia): tangan di pinggang, bingung, catwalk (saat jalan), dan dua gerakan dance.
  | "hip" | "confused" | "catwalk" | "dance_pop" | "dance_bubble";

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
/** Jarak mulai menghindar, geser samping terjauh dari jalur, dan jarak aman saat berjalan beriringan. */
const AVOID_R = 1.8;
const SIDE_MAX = 0.75;
const FOLLOW_GAP = 1.3;
const MIN_SEP = 0.85;
/** Jalan halus: percepatan saat mulai, perlambatan menjelang berhenti, dan jarak potong belokan. */
const WALK_ACCEL = 6;
const WALK_DECEL = 5;
const CORNER_CUT = 0.4;
/** Selisih sudut terpendek (−π..π) dari `from` ke `to`. */
const angleDiff = (to: number, from: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/**
 * Penghindar tabrakan untuk yang sedang berjalan: orang di depan (berdiri, berjalan berlawanan/memotong)
 * dilewati dengan bergeser ke kanan jalur (aturan "jaga kanan" → dua orang berpapasan pasti ke sisi
 * berlawanan); orang searah di depan diikuti pelan, tidak disalip menembus.
 */
function avoidance(store: OfficeStore, id: string, x: number, z: number, ux: number, uz: number) {
  let side = 0;
  let slow = 1;
  for (const [oid, o] of store.agents) {
    if (oid === id || !o.visible || o.seated) continue;
    const rx = o.x - x;
    const rz = o.z - z;
    const dist = Math.hypot(rx, rz);
    if (dist > AVOID_R || dist < 1e-4) continue;
    const along = rx * ux + rz * uz;
    // Positif = orang itu di sisi kiri jalur.
    const lat = rx * -uz + rz * ux;
    if (along < -0.4) continue;
    const sameDir = o.walking && (o.ux ?? 0) * ux + (o.uz ?? 0) * uz > 0.5;
    // Seberapa harus mengalah: 1 = berhenti dulu, 0 = tidak perlu.
    const yieldBy = (gap: number) => Math.max(0, Math.min(1, (gap - dist) / (gap - 0.7)));
    if (sameDir) {
      // Di belakang → ikuti pelan; bersebelahan → yang id-nya "lebih besar" mengalah supaya tidak menyatu.
      const behind = along > 0.3;
      const abreast = Math.abs(along) <= 0.3 && id > oid;
      if ((behind || abreast) && Math.abs(lat) < 0.9) slow = Math.min(slow, 1 - 0.9 * yieldBy(FOLLOW_GAP));
      continue;
    }
    // Memotong / berpapasan / orang berdiri di jalur: perlambat bila sudah dekat di depan. Dua orang yang
    // sama-sama berjalan memotong: hanya satu yang mengalah (urutan id) supaya tidak bertemu bersamaan.
    if (along > 0 && Math.abs(lat) < 1 && (!o.walking || id > oid)) slow = Math.min(slow, 1 - 0.85 * yieldBy(1.4));
    const w = 1 - dist / AVOID_R;
    // Sudah jelas di kiri → geser kanan; di kanan → geser kiri; tepat di depan → jaga kanan.
    side += (lat < -0.15 ? 1 : -1) * w * 1.6;
  }
  return { side: Math.max(-1, Math.min(1, side)) * SIDE_MAX, slow };
}
/** Karakter diperbesar supaya terbaca dari kamera isometrik; ukuran dasar ≈ 1,6 m. */
const SCALE = 1.45;
/** Tinggi pinggul saat duduk (dalam ukuran dasar) → di dunia ≈ dudukan kursi 0,42. */
const SEAT_Y = 0.42 / SCALE;

type Step = { to: Vec2; wait?: number; act?: "wave" | "tidy" };
/** Permukaan dudukan kursi kerja biasa & kursi owner yang dinaikkan (OfficeChair `seat` di Building). */
const SEAT_TOP = 0.46;
const BIG_SEAT_TOP = 0.6;

type MoveState = {
  x: number;
  z: number;
  facing: number;
  /** Tinggi lantai di bawah kaki (naik ke panggung town hall), dihaluskan. */
  y: number;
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
  /** Duduk di frame sebelumnya + sisa detik menunggu animasi berdiri model 3D sebelum jalan. */
  wasSeated: boolean;
  hold: number;
  /** Geser samping sementara untuk menghindari orang lain (ditambahkan ke posisi jalur) + arah jalan. */
  ox: number;
  oz: number;
  ux: number;
  uz: number;
  /** Kecepatan jalan saat ini (naik/turun halus). */
  speed: number;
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
      shoe: make(look.shoes ?? "#2b2b33"),
      iris: make(look.face?.iris ?? "#1a1420"),
      mouth: make("#7a3b35"),
      mouthIn: make("#8a2f2f"),
      brow: make(look.hair),
      // Brewok tipis: warna rambut transparan di atas kulit.
      stubble: new THREE.MeshStandardMaterial({ color: look.hair, roughness: 0.9, transparent: true, opacity: 0.06, depthWrite: false }),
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
  // Wajah detail: kedip, alis, dan mulut mengikuti ekspresi.
  const eyes = useRef<THREE.Group>(null);
  const brows = useRef<THREE.Group>(null);
  const smile = useRef<THREE.Mesh>(null);
  const grin = useRef<THREE.Group>(null);
  // Durasi animasi berdiri dari kursi model GLB (0 = tidak ada / chibi biasa).
  const standUp = useRef(0);
  const onStandUp = useCallback((sec: number) => {
    standUp.current = sec;
  }, []);
  // Keadaan gerak untuk model GLB (dibaca ModelBody tiap frame).
  const motion = useRef<Motion>({ walking: false, seated: false, seatTop: SEAT_TOP, pose, act: null, place: place.kind, dim: 1 });
  const { m, bases } = useMaterials(look);

  // Keadaan gerak (imperatif, tidak memicu render). Diisi sekali saat karakter pertama muncul.
  const st = useRef<MoveState | null>(null);
  if (st.current === null) {
    const s: MoveState = {
      x: 0,
      z: 0,
      facing: 0,
      y: 0,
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
      wasSeated: false,
      hold: 0,
      ox: 0,
      oz: 0,
      ux: 0,
      uz: 1,
      speed: 0,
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
    let avoidX = 0;
    let avoidZ = 0;
    // Model 3D berdiri dulu dari kursi (animasi stand_up) sebelum mulai jalan.
    if (s.moving && s.wasSeated) s.hold = standUp.current;
    if (s.hold > 0) s.hold -= dt;
    else if (s.moving) {
      // Belokan dipotong sedikit: begitu dekat titik belok (dan tidak berhenti di situ), langsung arahkan ke titik berikutnya.
      while (s.steps.length > 1 && !(s.steps[0].wait && s.steps[0].wait > 0) && Math.hypot(s.steps[0].to[0] - s.x, s.steps[0].to[1] - s.z) < CORNER_CUT) {
        s.trail.push(s.steps[0].to);
        s.steps.shift();
      }
      const step = s.steps[0];
      const turnTo = s.current.kind === "out" ? null : placeFacing(s.current);
      if (!step && turnTo !== null && Math.abs(angleDiff(turnTo, s.facing)) > 0.06) {
        // Sampai: berputar pelan menghadap arah tempatnya dulu, baru duduk / diam.
        s.facing += angleDiff(turnTo, s.facing) * Math.min(1, dt * 7);
        s.speed = 0;
      } else if (!step) {
        s.moving = false;
        s.carry = false;
        s.act = null;
        s.speed = 0;
        if (s.current.kind === "out") s.visible = false;
        else if (turnTo !== null) s.facing = turnTo;
      } else {
        const dx = step.to[0] - s.x;
        const dz = step.to[1] - s.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.02) {
          s.ux = dx / d;
          s.uz = dz / d;
          // Hindari orang lain: geser ke samping jalur (dikecilkan menjelang tujuan akhir supaya tetap pas di kursi/titik).
          const av = avoidance(store, id, s.x + s.ox, s.z + s.oz, s.ux, s.uz);
          const taper = s.steps.length === 1 ? Math.min(1, d / 1.5) : 1;
          avoidX = -s.uz * av.side * taper;
          avoidZ = s.ux * av.side * taper;
          // Kecepatan naik pelan saat mulai jalan, turun pelan menjelang berhenti (tujuan akhir / titik tunggu).
          const stops = s.steps.length === 1 || Boolean(step.wait && step.wait > 0);
          const cap = WALK_SPEED * av.slow;
          const brake = stops ? Math.sqrt(2 * WALK_DECEL * d) : Infinity;
          s.speed = Math.min(s.speed + WALK_ACCEL * dt, cap, Math.max(0.35, brake));
          const v = Math.min(d, s.speed * dt);
          s.x += s.ux * v;
          s.z += s.uz * v;
          s.facing += angleDiff(Math.atan2(dx, dz), s.facing) * Math.min(1, dt * 7);
          walking = true;
          s.act = null;
        } else if (step.wait && step.wait > 0) {
          s.act = step.act ?? null;
          s.speed = 0;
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

    // Geser hindar dihaluskan (tidak meloncat), kembali ke jalur bila jalan sudah lega.
    const ease = Math.min(1, dt * 4);
    s.ox += (avoidX - s.ox) * ease;
    s.oz += (avoidZ - s.oz) * ease;
    if (walking) {
      // Pengaman terakhir (mis. di persimpangan): badan tidak boleh lebih dekat dari MIN_SEP ke orang lain.
      for (const [oid, o] of store.agents) {
        if (oid === id || !o.visible || o.seated) continue;
        let rx = s.x + s.ox - o.x;
        let rz = s.z + s.oz - o.z;
        let dist = Math.hypot(rx, rz);
        if (dist >= MIN_SEP) continue;
        if (dist < 1e-3) [rx, rz, dist] = [-s.uz * (id < oid ? 1 : -1), s.ux * (id < oid ? 1 : -1), 1];
        // Sama-sama berjalan → masing-masing menjauh separuh; orang yang diam → yang berjalan menjauh penuh.
        const push = (MIN_SEP - Math.max(dist, 1e-3)) * (o.walking ? 0.5 : 1);
        s.ox += (rx / dist) * push;
        s.oz += (rz / dist) * push;
      }
      const len = Math.hypot(s.ox, s.oz);
      if (len > 1.1) [s.ox, s.oz] = [(s.ox / len) * 1.1, (s.oz / len) * 1.1];
    }
    const px = s.x + s.ox;
    const pz = s.z + s.oz;

    g.visible = s.visible;
    // Naik/turun panggung: tinggi lantai dihaluskan seperti melangkah.
    s.y += (floorY(s.x, s.z) - s.y) * Math.min(1, dt * 12);
    const dancing = pose === "dance" && !walking && !s.moving && s.current.kind === "dance";
    // Joget: badan bergoyang ke kiri-kanan dan sedikit memutar (chibi & model 3D tanpa klip dance).
    const groove = dancing ? Math.sin(t * 4.2) : 0;
    // Model 3D tanpa klip dance: seluruh badan ikut menghentak naik-turun (chibi biasa lewat pinggul).
    g.position.set(px, s.y + (dancing && look.model ? Math.abs(Math.sin(t * 4.2)) * 0.06 : 0), pz);
    g.rotation.y = s.facing + groove * 0.35;

    // Berdiri ngobrol di lobi saat istirahat: diam tapi tidak duduk.
    const seated = fixed ? Boolean(fixed.sit) : !s.moving && s.current.kind !== "out" && !standsAt(s.current);
    const standingPose = fixed !== undefined && !fixed.sit;
    const hipY = seated ? SEAT_Y : 0.5;
    if (hips.current) {
      hips.current.position.y = hipY + (walking ? Math.abs(Math.sin(t * 9)) * 0.05 : dancing ? Math.abs(Math.sin(t * 4.2)) * 0.08 : 0);
      hips.current.rotation.z = dancing ? groove * 0.12 : 0;
    }

    // ── Kaki ──
    const swing = walking ? Math.sin(t * 9) * 0.6 : 0;
    if (legL.current && legR.current) {
      if (seated) {
        legL.current.rotation.x = -1.5;
        legR.current.rotation.x = -1.5;
      } else if (dancing) {
        legL.current.rotation.x = Math.max(0, groove) * 0.5;
        legR.current.rotation.x = Math.max(0, -groove) * 0.5;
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
      } else if (dancing) {
        // Tangan diangkat bergantian mengikuti ketukan, kepala mengangguk.
        lz = 1.6 + Math.sin(t * 4.2) * 0.9;
        rz = -1.6 + Math.sin(t * 4.2 + Math.PI) * 0.9;
        lx = Math.sin(t * 2.1) * 0.4;
        rx = Math.cos(t * 2.1) * 0.4;
        hx = -0.18 + Math.abs(Math.sin(t * 4.2)) * 0.15;
        hy = groove * 0.2;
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

    // ── Ekspresi (wajah detail): tertawa saat melambai, fokus saat mengetik, selain itu senyum ──
    if (eyes.current && brows.current && smile.current && grin.current) {
      const expr = !walking && (s.act === "wave" || dancing || (seated && pose === "wave")) ? "grin" : !walking && seated && pose === "type" ? "focus" : "smile";
      const cycle = (t + id.length * 0.7) % 4.2;
      const blink = cycle < 0.13 ? 0.12 : 1;
      eyes.current.scale.y = expr === "grin" ? Math.min(blink, 0.8) : blink;
      brows.current.position.y = expr === "grin" ? 0.02 : expr === "focus" ? -0.012 : 0;
      brows.current.children.forEach((b, i) => (b.rotation.z = (i ? -1 : 1) * (expr === "focus" ? -0.22 : 0.1)));
      smile.current.visible = expr !== "grin";
      smile.current.scale.set(expr === "focus" ? 0.045 : 0.07, expr === "focus" ? 0.02 : 0.045, 0.05);
      grin.current.visible = expr === "grin";
    }

    // ── Redup saat ruangan lain difokus ──
    const room = roomAt(s.x, s.z);
    const target = !focus || focus === room ? 1 : 0.32;
    if (Math.abs(target - s.dim) > 0.002) {
      s.dim += (target - s.dim) * Math.min(1, dt * 5);
      for (const k of Object.keys(m) as (keyof typeof m)[]) m[k].color.copy(bases[k]).multiplyScalar(s.dim);
    }

    const mo = motion.current;
    mo.walking = walking;
    mo.seated = seated;
    s.wasSeated = seated;
    const cur = s.current;
    mo.seatTop = cur.kind === "desk" && cur.desk.big ? BIG_SEAT_TOP : SEAT_TOP;
    mo.pose = dancing ? "dance" : pose === "dance" ? "still" : pose;
    mo.act = s.act ?? null;
    mo.place = s.current.kind;
    mo.dim = s.dim;

    const prev = store.agents.get(id);
    const headY = ((seated ? SEAT_Y : 0.5) + 1.3) * SCALE + s.y;
    if (prev) {
      prev.x = px;
      prev.y = headY;
      prev.z = pz;
      prev.visible = s.visible;
      prev.room = room;
      prev.seated = seated;
      prev.walking = walking;
      prev.ux = s.ux;
      prev.uz = s.uz;
    } else store.agents.set(id, { x: px, y: headY, z: pz, visible: s.visible, room, seated, walking, ux: s.ux, uz: s.uz });
  });

  useEffect(() => () => void store.agents.delete(id), [id, store]);

  const hair = look.hairStyle;
  const chibiBody = (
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
            {look.shortSleeves ? (
              <>
                <mesh geometry={GEO.capsule} material={m.shirt} scale={[0.078, 0.055, 0.078]} position={[0, -0.07, 0]} castShadow />
                <mesh geometry={GEO.capsule} material={m.skin} scale={[0.058, 0.08, 0.058]} position={[0, -0.22, 0]} castShadow />
              </>
            ) : (
              <mesh geometry={GEO.capsule} material={m.shirt} scale={[0.07, 0.11, 0.07]} position={[0, -0.17, 0]} castShadow />
            )}
            <mesh geometry={GEO.sphere} material={m.skin} scale={0.075} position={[0, -0.36, 0]} />
          </group>
          <group ref={armR} position={[0.27, 0.46, 0]}>
            {look.shortSleeves ? (
              <>
                <mesh geometry={GEO.capsule} material={m.shirt} scale={[0.078, 0.055, 0.078]} position={[0, -0.07, 0]} castShadow />
                <mesh geometry={GEO.capsule} material={m.skin} scale={[0.058, 0.08, 0.058]} position={[0, -0.22, 0]} castShadow />
              </>
            ) : (
              <mesh geometry={GEO.capsule} material={m.shirt} scale={[0.07, 0.11, 0.07]} position={[0, -0.17, 0]} castShadow />
            )}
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
            {look.face ? (
              <DetailedFace m={m} face={look.face} eyes={eyes} brows={brows} smile={smile} grin={grin} />
            ) : (
              <>
                {/* Mata, pipi */}
                <mesh geometry={GEO.sphere} material={m.eye} scale={[0.045, 0.06, 0.03]} position={[-0.12, -0.01, 0.31]} />
                <mesh geometry={GEO.sphere} material={m.eye} scale={[0.045, 0.06, 0.03]} position={[0.12, -0.01, 0.31]} />
                <mesh geometry={GEO.sphere} material={m.white} scale={0.014} position={[-0.105, 0.015, 0.338]} />
                <mesh geometry={GEO.sphere} material={m.white} scale={0.014} position={[0.135, 0.015, 0.338]} />
                <mesh geometry={GEO.sphere} material={m.cheek} scale={[0.05, 0.025, 0.02]} position={[-0.2, -0.09, 0.27]} />
                <mesh geometry={GEO.sphere} material={m.cheek} scale={[0.05, 0.025, 0.02]} position={[0.2, -0.09, 0.27]} />
              </>
            )}
            {look.glasses && (
              <>
                <mesh geometry={GEO.torus} material={m.eye} scale={0.075} position={[-0.12, -0.01, 0.33]} />
                <mesh geometry={GEO.torus} material={m.eye} scale={0.075} position={[0.12, -0.01, 0.33]} />
              </>
            )}
            {/* Rambut */}
            {hair === "spiky" ? (
              <SpikyHair m={m.hair} />
            ) : (
              <>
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
              </>
            )}
          </group>
        </group>
      </group>
      </group>
  );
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
      {look.model ? (
        <ModelBoundary fallback={chibiBody}>
          {/* Selama file model diunduh, tampilkan chibi dulu supaya karakter langsung terlihat. */}
          <Suspense fallback={chibiBody}>
            <ModelBody model={look.model} motion={motion} onStandUp={onStandUp} />
          </Suspense>
        </ModelBoundary>
      ) : (
        chibiBody
      )}
    </group>
  );
}

type Mats = ReturnType<typeof useMaterials>["m"];
type Ref<T> = React.RefObject<T | null>;

/**
 * Wajah detail (design sheet owner): mata putih + iris + pupil + kilau, garis kelopak, alis, telinga,
 * hidung kecil, mulut (senyum / tertawa dengan gigi), brewok tipis & tahi lalat opsional.
 * Koordinat di ruang kepala (bola 0,37 × 0,35 × 0,34, wajah menghadap +Z).
 */
function DetailedFace({ m, face, eyes, brows, smile, grin }: { m: Mats; face: NonNullable<AgentLook["face"]>; eyes: Ref<THREE.Group>; brows: Ref<THREE.Group>; smile: Ref<THREE.Mesh>; grin: Ref<THREE.Group> }) {
  return (
    <>
      {/* Telinga */}
      {[-1, 1].map((sx) => (
        <mesh key={sx} geometry={GEO.sphere} material={m.skin} scale={[0.05, 0.085, 0.06]} position={[sx * 0.355, -0.03, -0.01]} castShadow />
      ))}
      {/* Mata: berkedip lewat skala Y grup ini */}
      <group ref={eyes} position={[0, -0.005, 0]}>
        {[-1, 1].map((sx) => (
          <group key={sx} position={[sx * 0.125, 0, 0]}>
            <mesh geometry={GEO.sphere} material={m.white} scale={[0.066, 0.07, 0.03]} position={[0, 0, 0.31]} />
            <mesh geometry={GEO.sphere} material={m.iris} scale={[0.05, 0.058, 0.028]} position={[0, -0.004, 0.318]} />
            <mesh geometry={GEO.sphere} material={m.eye} scale={[0.026, 0.03, 0.024]} position={[0, -0.004, 0.325]} />
            <mesh geometry={GEO.sphere} material={m.white} scale={0.015} position={[sx * 0.012 + 0.012, 0.022, 0.343]} />
            {/* Garis kelopak atas */}
            <mesh geometry={GEO.arc} material={m.eye} scale={[0.068, 0.066, 0.06]} position={[0, -0.004, 0.322]} />
          </group>
        ))}
      </group>
      {/* Alis: tebal, sedikit melengkung */}
      <group ref={brows}>
        {[-1, 1].map((sx) => (
          <mesh key={sx} geometry={GEO.box} material={m.brow} scale={[0.1, 0.024, 0.03]} position={[sx * 0.125, 0.105, 0.31]} rotation={[-0.3, 0, -sx * 0.1]} />
        ))}
      </group>
      {/* Hidung */}
      <mesh geometry={GEO.sphere} material={m.skin} scale={[0.028, 0.022, 0.02]} position={[0, -0.075, 0.328]} />
      {/* Mulut: senyum tertutup (skala diatur per ekspresi) / tertawa dengan gigi */}
      <mesh ref={smile} geometry={GEO.arc} material={m.mouth} scale={[0.07, 0.045, 0.05]} position={[0, -0.13, 0.31]} rotation={[0.35, 0, Math.PI]} />
      <group ref={grin} position={[0, -0.13, 0.318]} rotation={[0.38, 0, 0]} visible={false}>
        <mesh geometry={GEO.halfDisc} material={m.mouthIn} scale={[0.085, 0.075, 1]} />
        <mesh geometry={GEO.box} material={m.white} scale={[0.14, 0.024, 0.004]} position={[0, -0.011, 0.002]} />
      </group>
      {/* Pipi */}
      {[-1, 1].map((sx) => (
        <mesh key={sx} geometry={GEO.sphere} material={m.cheek} scale={[0.045, 0.02, 0.02]} position={[sx * 0.21, -0.085, 0.26]} />
      ))}
      {/* Brewok tipis: kumis, dagu, rahang */}
      {face.stubble && (
        <>
          <mesh geometry={GEO.sphere} material={m.stubble} scale={[0.075, 0.018, 0.02]} position={[0, -0.103, 0.322]} rotation={[0.3, 0, 0]} />
          <mesh geometry={GEO.sphere} material={m.stubble} scale={[0.12, 0.05, 0.05]} position={[0, -0.225, 0.25]} rotation={[0.7, 0, 0]} />
        </>
      )}
      {face.mole && <mesh geometry={GEO.sphere} material={m.eye} scale={0.011} position={[-0.085, -0.205, 0.278]} />}
    </>
  );
}

/**
 * Rambut tebal bertekstur (design sheet owner): tudung + jumbai runcing yang setengah tertanam di
 * permukaan tudung, condong ke depan, plus poni yang jatuh ke dahi. Dihitung sekali.
 */
const CAP = { c: new THREE.Vector3(0, 0.15, -0.05), r: new THREE.Vector3(0.385, 0.29, 0.35) };
const SPIKY_TUFTS = (() => {
  const up = new THREE.Vector3(0, 1, 0);
  const out: { p: THREE.Vector3; q: THREE.Quaternion; s: [number, number, number] }[] = [];
  const add = (phi: number, theta: number, sweep: THREE.Vector3, s: [number, number, number], inset = 0.9) => {
    // Titik di permukaan elipsoid tudung (phi dari puncak, theta 0 = depan).
    const n = new THREE.Vector3(Math.sin(phi) * Math.sin(theta), Math.cos(phi), Math.sin(phi) * Math.cos(theta));
    const p = new THREE.Vector3(n.x * CAP.r.x, n.y * CAP.r.y, n.z * CAP.r.z).multiplyScalar(inset).add(CAP.c);
    const q = new THREE.Quaternion().setFromUnitVectors(up, n.clone().add(sweep).normalize());
    out.push({ p, q, s });
  };
  const forward = new THREE.Vector3(0.12, 0, 1.3);
  const top: [number, number, number] = [0.13, 0.17, 0.1];
  for (const [phi, thetas] of [
    [0.15, [0]],
    [0.55, [-2.4, -1.6, -0.8, 0, 0.8, 1.6, 2.4, Math.PI]],
    [0.95, [-2.2, -1.2, -0.45, 0.45, 1.2, 2.2, Math.PI]],
  ] as [number, number[]][]) {
    thetas.forEach((th, i) => add(phi, th + (i % 2 ? 0.12 : -0.08), forward, top));
  }
  // Poni: ujung ke bawah-depan, sedikit menyapu ke samping.
  [-0.6, -0.3, 0, 0.3, 0.6].forEach((th) => add(1.3, th, new THREE.Vector3(0.6, -1.4, 0.6), [0.12, 0.2, 0.07], 0.97));
  return out;
})();

function SpikyHair({ m }: { m: THREE.Material }) {
  return (
    <>
      <mesh geometry={GEO.sphere} material={m} scale={CAP.r.toArray()} position={CAP.c.toArray()} castShadow />
      {SPIKY_TUFTS.map((t, i) => (
        <mesh key={i} geometry={GEO.cone} material={m} scale={t.s} position={t.p} quaternion={t.q} castShadow />
      ))}
    </>
  );
}
