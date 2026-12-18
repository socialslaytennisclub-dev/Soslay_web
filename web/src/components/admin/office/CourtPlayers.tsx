"use client";
/* eslint-disable react-hooks/immutability -- three.js/R3F: objek, mixer & material memang diubah imperatif di useFrame. */

import { useFrame, useLoader } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { RoomId } from "@/lib/office/types";
import { GEO } from "./geometry";
import { ModelBoundary } from "./ModelBody";

/**
 * Pemain & fotografer di lapangan saat sesi berlangsung (model GLB). Pemain main ganda campuran:
 * tiap sisi satu pria + satu wanita, bola bergiliran menyilang (A1 → B1 → A2 → B2). Semua memakai
 * satu jam bersama, jadi pukulan tiap pemain jatuh tepat saat bola tiba di kepala raketnya.
 */

const CHAR = "/office/characters";
export const COURT_MODELS = { man: `${CHAR}/tennis-man.glb`, woman: `${CHAR}/tennis-woman.glb`, photographer: `${CHAR}/photographer.glb` } as const;

/** Tinggi model di dunia (sama dengan pegawai kantor). */
const HEIGHT = 2.3;
/**
 * Pegangan raket di tulang tangan kanan (ruang lokal tulang, satuan rig ≈ meter). Di rig ini jari ke +Y
 * dan ibu jari ke +X: gagang melintang di telapak, kepala raket keluar di sisi ibu jari (+X) dan sedikit
 * condong ke arah jari, seperti genggaman forehand.
 */
const GRIP = { pos: [0.0, 0.08, 0.0] as const, rot: [0, 0, -Math.PI / 2 + 0.45] as const };
/** Titik tengah kepala raket di ruang raket (gagang di titik asal, kepala ke +Y). */
const HEAD = { tennis: 0.5, padel: 0.33 } as const;

export type Racket = keyof typeof HEAD;

type Rig = { gltf: GLTF; scale: number };

function useRig(url: string): Rig {
  const gltf = useLoader(GLTFLoader, url);
  return useMemo(() => {
    const box = new THREE.Box3().setFromObject(gltf.scene);
    return { gltf, scale: HEIGHT / Math.max(0.001, box.max.y - box.min.y) };
  }, [gltf]);
}

/** Pinggul dikunci di tempat (x/z frame pertama) supaya pemain tidak bergeser dari posnya. */
function inPlace(clip: THREE.AnimationClip) {
  const out = clip.clone();
  for (const t of out.tracks) {
    if (!/hips\.position$/i.test(t.name)) continue;
    const [x0, , z0] = [t.values[0], t.values[1], t.values[2]];
    for (let i = 0; i < t.values.length; i += 3) {
      t.values[i] = x0;
      t.values[i + 2] = z0;
    }
  }
  return out;
}

/** Penghujung klip dilebur ke pose awal → diputar berulang tanpa loncatan. */
function closeLoop(clip: THREE.AnimationClip, w = 0.35) {
  const out = clip.clone();
  const end = out.duration;
  const q0 = new THREE.Quaternion();
  const q1 = new THREE.Quaternion();
  for (const t of out.tracks) {
    const size = t.getValueSize();
    for (let k = 0; k < t.times.length; k++) {
      const into = t.times[k] - (end - w);
      if (into <= 0) continue;
      const f = THREE.MathUtils.smoothstep(into / w, 0, 1);
      const o = k * size;
      if (t instanceof THREE.QuaternionKeyframeTrack) {
        q0.fromArray(t.values, 0);
        q1.fromArray(t.values, o).slerp(q0, f).toArray(t.values, o);
      } else for (let j = 0; j < size; j++) t.values[o + j] += (t.values[j] - t.values[o + j]) * f;
    }
  }
  return out;
}

const findBone = (root: THREE.Object3D, re: RegExp) => {
  let hit: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (!hit && re.test(o.name)) hit = o;
  });
  return hit as THREE.Object3D | null;
};

type Swing = {
  clip: THREE.AnimationClip;
  /** Waktu di klip saat kepala raket paling cepat (= saat memukul bola). */
  contact: number;
  /** Posisi kepala raket saat memukul, relatif ke kaki pemain yang menghadap +z (satuan dunia). */
  head: THREE.Vector3;
};

const swings = new WeakMap<GLTF, Map<Racket, Swing>>();

/** Klip pukulan + saat kontak, dihitung sekali per model: kepala raket diikuti per 1/30 detik. */
function swingOf({ gltf, scale }: Rig, racket: Racket): Swing {
  const cached = swings.get(gltf)?.get(racket);
  if (cached) return cached;
  const src = gltf.animations.find((a) => /tennis|forehand|forhend/i.test(a.name)) ?? gltf.animations[0];
  const clip = closeLoop(inPlace(src));
  const scene = cloneSkinned(gltf.scene);
  const hand = findBone(scene, /RightHand$/);
  const tip = new THREE.Object3D();
  if (hand) {
    const grip = new THREE.Group();
    grip.position.set(...GRIP.pos);
    grip.rotation.set(...GRIP.rot);
    tip.position.y = HEAD[racket];
    grip.add(tip);
    hand.add(grip);
  }
  const mixer = new THREE.AnimationMixer(scene);
  mixer.clipAction(clip).play();
  const p = new THREE.Vector3();
  const prev = new THREE.Vector3();
  let contact = 0;
  let fastest = -1;
  const head = new THREE.Vector3(0.5, 1.1, 0.4);
  for (let i = 0, n = Math.floor(clip.duration * 30); i <= n; i++) {
    mixer.setTime(i / 30);
    scene.updateMatrixWorld(true);
    tip.getWorldPosition(p);
    const v = i ? p.distanceTo(prev) : 0;
    if (v > fastest) [fastest, contact] = [v, i / 30];
    if (v >= fastest) head.copy(p).multiplyScalar(scale);
    prev.copy(p);
  }
  mixer.stopAllAction();
  const swing = { clip, contact, head };
  const map = swings.get(gltf) ?? new Map<Racket, Swing>();
  map.set(racket, swing);
  swings.set(gltf, map);
  return swing;
}

function useDim(mats: { mat: THREE.MeshStandardMaterial; base: THREE.Color }[], focus: RoomId | null, room: RoomId) {
  const dim = useRef(1);
  return (dt: number) => {
    const target = !focus || focus === room ? 1 : 0.32;
    if (Math.abs(target - dim.current) < 0.002) return;
    dim.current += (target - dim.current) * Math.min(1, dt * 5);
    for (const e of mats) e.mat.color.copy(e.base).multiplyScalar(dim.current);
  };
}

/** Salinan model + material sendiri (supaya bisa diredupkan per karakter) + bayangan. */
function useInstance(rig: Rig) {
  const { gltf } = rig;
  return useMemo(() => {
    const scene = cloneSkinned(gltf.scene) as THREE.Group;
    const mats: { mat: THREE.MeshStandardMaterial; base: THREE.Color }[] = [];
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      const mt = (mesh.material as THREE.MeshStandardMaterial).clone();
      mesh.material = mt;
      if (mt.color) mats.push({ mat: mt, base: mt.color.clone() });
    });
    return { scene, mats };
  }, [gltf]);
}

// ── Raket ─────────────────────────────────────────────────────────────────────

const RACKET_COLORS = {
  frame: "#d7ff00",
  throat: "#0d0f4f",
  grip: "#f4f4f4",
  butt: "#0d0f4f",
  strings: "#f1f3e6",
  padelFace: "#0d0f4f",
  padelRim: "#d7ff00",
  padelHole: "#05061f",
};

function useRacketMaterials() {
  return useMemo(() => {
    const m = (color: string, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.1, ...extra });
    return {
      frame: m(RACKET_COLORS.frame),
      throat: m(RACKET_COLORS.throat),
      grip: m(RACKET_COLORS.grip, { roughness: 0.8 }),
      butt: m(RACKET_COLORS.butt),
      strings: m(RACKET_COLORS.strings, { roughness: 0.9, transparent: true, opacity: 0.85 }),
      padelFace: m(RACKET_COLORS.padelFace, { roughness: 0.6 }),
      padelRim: m(RACKET_COLORS.padelRim),
      padelHole: m(RACKET_COLORS.padelHole, { roughness: 1 }),
    };
  }, []);
}

type RacketMats = ReturnType<typeof useRacketMaterials>;

/** Raket tenis: gagang berbalut grip, leher terbuka (V), kepala oval dengan senar silang. */
function TennisRacket({ m }: { m: RacketMats }) {
  // Kepala oval: lebar 0.25, tinggi 0.32, pusat di y = HEAD.tennis.
  const cy = HEAD.tennis;
  const rx = 0.125;
  const ry = 0.16;
  const strings = useMemo(() => {
    const out: { x: number; y: number; w: number; h: number }[] = [];
    for (let i = -3; i <= 3; i++) {
      const x = (i / 3.6) * rx;
      out.push({ x, y: cy, w: 0.004, h: 2 * ry * Math.sqrt(1 - (x / rx) ** 2) * 0.95 });
    }
    for (let j = -4; j <= 4; j++) {
      const y = (j / 4.6) * ry;
      out.push({ x: 0, y: cy + y, w: 2 * rx * Math.sqrt(1 - (y / ry) ** 2) * 0.95, h: 0.004 });
    }
    return out;
  }, [cy]);
  return (
    <group>
      {/* Gagang + pangkal */}
      <mesh geometry={GEO.cylinder} material={m.grip} scale={[0.017, 0.19, 0.017]} position={[0, 0.02, 0]} castShadow />
      <mesh geometry={GEO.cylinder} material={m.butt} scale={[0.02, 0.025, 0.02]} position={[0, -0.085, 0]} />
      {/* Leher V */}
      {[-1, 1].map((s) => (
        <mesh key={s} geometry={GEO.cylinder} material={m.throat} scale={[0.009, 0.17, 0.009]} position={[s * 0.035, 0.19, 0]} rotation={[0, 0, -s * 0.38]} castShadow />
      ))}
      {/* Bingkai kepala (torus diskalakan jadi oval) */}
      <mesh geometry={GEO.torus} material={m.frame} scale={[rx, ry, 0.09]} position={[0, cy, 0]} castShadow />
      {strings.map((s, i) => (
        <mesh key={i} geometry={GEO.box} material={m.strings} scale={[s.w, s.h, 0.003]} position={[s.x, s.y, 0]} />
      ))}
    </group>
  );
}

/** Raket padel: papan padat berlubang, bingkai tipis, gagang pendek. */
function PadelRacket({ m }: { m: RacketMats }) {
  const cy = HEAD.padel;
  const holes = useMemo(() => {
    const out: [number, number][] = [];
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) if (Math.hypot(c / 2.4, r / 2.6) < 1) out.push([c * 0.035, cy + 0.02 + r * 0.038]);
    return out;
  }, [cy]);
  return (
    <group>
      <mesh geometry={GEO.cylinder} material={m.grip} scale={[0.018, 0.14, 0.018]} position={[0, 0.01, 0]} castShadow />
      <mesh geometry={GEO.cylinder} material={m.butt} scale={[0.021, 0.02, 0.021]} position={[0, -0.065, 0]} />
      <mesh geometry={GEO.box} material={m.padelRim} scale={[0.05, 0.08, 0.03]} position={[0, 0.11, 0]} castShadow />
      {/* Kepala: silinder pipih (elips) menghadap ±z */}
      <mesh geometry={GEO.cylinder} material={m.padelRim} scale={[0.13, 0.034, 0.15]} position={[0, cy, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow />
      <mesh geometry={GEO.cylinder} material={m.padelFace} scale={[0.12, 0.036, 0.14]} position={[0, cy, 0]} rotation={[Math.PI / 2, 0, 0]} />
      {holes.map(([x, y], i) => (
        <mesh key={i} geometry={GEO.cylinder} material={m.padelHole} scale={[0.008, 0.038, 0.008]} position={[x, y, 0]} rotation={[Math.PI / 2, 0, 0]} />
      ))}
    </group>
  );
}

// ── Pemain ────────────────────────────────────────────────────────────────────

export type CourtSpot = { x: number; z: number; facing: number };

type PlayerProps = {
  url: string;
  racket: Racket;
  spot: CourtSpot;
  /** Giliran memukul dalam satu putaran rally (0..slots-1). */
  slot: number;
  slots: number;
  /** Lama satu putaran rally (detik): tiap pemain memukul sekali per putaran. */
  period: number;
  room: RoomId;
  focus: RoomId | null;
};

function PlayerBody({ url, racket, spot, slot, slots, period, room, focus }: PlayerProps) {
  const rig = useRig(url);
  const { scene, mats } = useInstance(rig);
  const swing = useMemo(() => swingOf(rig, racket), [rig, racket]);
  const mixer = useMemo(() => new THREE.AnimationMixer(scene), [scene]);
  const action = useMemo(() => mixer.clipAction(swing.clip), [mixer, swing]);
  const rm = useRacketMaterials();
  const allMats = useMemo(() => [...mats, ...Object.values(rm).map((mat) => ({ mat, base: mat.color.clone() }))], [mats, rm]);
  const dim = useDim(allMats, focus, room);
  const hand = useMemo(() => findBone(scene, /RightHand$/), [scene]);
  const grip = useRef<THREE.Group>(null);

  // Raket ditempel ke tulang tangan kanan (ikut setiap gerak pukulan).
  useEffect(() => {
    const g = grip.current;
    if (!g || !hand) return;
    hand.add(g);
    return () => {
      hand.remove(g);
    };
  }, [hand]);

  useEffect(() => {
    action.play();
    return () => {
      mixer.stopAllAction();
      allMats.forEach((e) => e.mat.dispose());
    };
  }, [action, mixer, allMats]);

  useFrame(({ clock }, dt) => {
    const dur = swing.clip.duration;
    const p = (((clock.elapsedTime - (slot * period) / slots) % period) + period) % period;
    action.time = (swing.contact + (p / period) * dur) % dur;
    mixer.update(0);
    dim(dt);
  });

  return (
    <group position={[spot.x, 0, spot.z]} rotation={[0, spot.facing, 0]}>
      <group scale={rig.scale}>
        <primitive object={scene} />
      </group>
      {/* Wadah raket; dipindah ke tulang tangan saat dipasang (lihat useEffect). */}
      <group ref={grip} position={GRIP.pos} rotation={GRIP.rot}>
        {racket === "tennis" ? <TennisRacket m={rm} /> : <PadelRacket m={rm} />}
      </group>
    </group>
  );
}

/** Pemain GLB; selama model dimuat (atau gagal dimuat) tampil chibi. */
export function CourtPlayer(props: PlayerProps & { fallback: ReactNode }) {
  const { fallback, ...rest } = props;
  return (
    <ModelBoundary fallback={fallback}>
      <Suspense fallback={fallback}>
        <PlayerBody {...rest} />
      </Suspense>
    </ModelBoundary>
  );
}

// ── Bola ──────────────────────────────────────────────────────────────────────

type BallProps = {
  /** Pemain urut giliran memukul (slot 0..n-1). */
  hitters: { url: string; racket: Racket; spot: CourtSpot }[];
  period: number;
  /** Tinggi lengkung bola (tenis lebih tinggi dari padel). */
  arc: number;
  color?: string;
};

/** Titik kepala raket saat memukul untuk tiap pemain (dunia). */
function useContactPoints(hitters: BallProps["hitters"]) {
  const man = useRig(COURT_MODELS.man);
  const woman = useRig(COURT_MODELS.woman);
  return useMemo(
    () =>
      hitters.map((h) => {
        const rig = h.url === COURT_MODELS.woman ? woman : man;
        const head = swingOf(rig, h.racket).head.clone().applyAxisAngle(new THREE.Object3D().up, h.spot.facing);
        return new THREE.Vector3(h.spot.x + head.x, Math.max(0.35, head.y), h.spot.z + head.z);
      }),
    [hitters, man, woman],
  );
}

function BallBody({ hitters, period, arc, color = "#d7ff00" }: BallProps) {
  const pts = useContactPoints(hitters);
  const ref = useRef<THREE.Mesh>(null);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color, emissive: "#a8c400", emissiveIntensity: 0.3 }), [color]);
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m || pts.length < 2) return;
    const leg = period / pts.length;
    const t = ((clock.elapsedTime % period) + period) % period;
    const k = Math.floor(t / leg);
    const u = (t - k * leg) / leg;
    const a = pts[k % pts.length];
    const b = pts[(k + 1) % pts.length];
    // Memantul sekali di sisi penerima (70% jalur), lalu naik ke raket penerima.
    const B = 0.7;
    const x = a.x + (b.x - a.x) * u;
    const z = a.z + (b.z - a.z) * u;
    let y: number;
    if (u < B) {
      const s = u / B;
      y = a.y * (1 - s) + 0.06 * s + 4 * arc * s * (1 - s);
    } else {
      const s = (u - B) / (1 - B);
      y = 0.06 * (1 - s) + b.y * s + 4 * arc * 0.35 * s * (1 - s);
    }
    m.position.set(x, y, z);
  });
  return <mesh ref={ref} geometry={GEO.sphere} scale={0.1} material={mat} castShadow />;
}

export function CourtBall(props: BallProps) {
  return (
    <ModelBoundary fallback={null}>
      <Suspense fallback={null}>
        <BallBody {...props} />
      </Suspense>
    </ModelBoundary>
  );
}

// ── Fotografer ────────────────────────────────────────────────────────────────

/** Gerak fotografer bergantian: bersorak (2 kali) lalu "standing reload" (sekali), berulang. */
const PHOTO_CYCLE: { clip: RegExp; loops: number }[] = [
  { clip: /cheer/i, loops: 2 },
  { clip: /reload/i, loops: 1 },
];

function PhotographerBody({ spot, room, focus, offset = 0 }: { spot: CourtSpot; room: RoomId; focus: RoomId | null; offset?: number }) {
  const rig = useRig(COURT_MODELS.photographer);
  const { scene, mats } = useInstance(rig);
  const dim = useDim(mats, focus, room);
  const mixer = useMemo(() => new THREE.AnimationMixer(scene), [scene]);
  const clips = useMemo(
    () => PHOTO_CYCLE.map((c) => rig.gltf.animations.find((a) => c.clip.test(a.name))).filter((c): c is THREE.AnimationClip => !!c).map((c) => inPlace(c)),
    [rig],
  );
  const st = useRef({ idx: -1, left: offset, action: null as THREE.AnimationAction | null });

  useEffect(
    () => () => {
      mixer.stopAllAction();
      mats.forEach((e) => e.mat.dispose());
    },
    [mixer, mats],
  );

  useFrame((_, dt) => {
    const s = st.current;
    s.left -= dt;
    if (clips.length && (s.idx < 0 || s.left <= 0)) {
      s.idx = (s.idx + 1) % clips.length;
      const clip = clips[s.idx];
      const loops = PHOTO_CYCLE[s.idx]?.loops ?? 1;
      const next = mixer.clipAction(clip);
      next.reset().setLoop(THREE.LoopRepeat, Infinity).setEffectiveWeight(1).fadeIn(0.45).play();
      if (s.action && s.action !== next) s.action.fadeOut(0.45);
      s.action = next;
      s.left = clip.duration * loops - 0.2;
    }
    mixer.update(Math.min(dt, 0.1));
    dim(dt);
  });

  return (
    <group position={[spot.x, 0, spot.z]} rotation={[0, spot.facing, 0]}>
      <group scale={rig.scale}>
        <primitive object={scene} />
      </group>
    </group>
  );
}

export function CourtPhotographer(props: { spot: CourtSpot; room: RoomId; focus: RoomId | null; offset?: number; fallback: ReactNode }) {
  const { fallback, ...rest } = props;
  return (
    <ModelBoundary fallback={fallback}>
      <Suspense fallback={fallback}>
        <PhotographerBody {...rest} />
      </Suspense>
    </ModelBoundary>
  );
}
