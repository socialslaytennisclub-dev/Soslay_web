"use client";

import { useFrame, useLoader } from "@react-three/fiber";
import { Component, useEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { CharacterModel, ModelClip } from "@/lib/office/types";
import type { Pose } from "./Chibi";
import type { Place } from "./layout";

/**
 * Tubuh karakter dari file GLB (model 3D + rig + animasi, lihat docs/kantor-karakter-kit). Gerak
 * (jalur, duduk, menghadap) tetap diatur Chibi; komponen ini hanya memilih & memutar klip animasi
 * sesuai keadaan yang ditulis Chibi ke `motion` tiap frame.
 */

export type Motion = {
  walking: boolean;
  seated: boolean;
  /** Tinggi permukaan dudukan kursi yang sedang diduduki (dunia). */
  seatTop: number;
  pose: Pose;
  act: "wave" | "tidy" | null;
  place: Place["kind"];
  dim: number;
};

type Transition = "sit_down" | "stand_up";

/** Tinggi seluruh model di dunia (sama dengan chibi yang diperbesar agar terbaca dari kamera isometrik). */
const DEFAULT_HEIGHT = 2.3;
/** Jarak sendi pinggul di atas dudukan kursi saat duduk (tebal pantat model). */
const HIP_ABOVE_SEAT = 0.16;
/**
 * Posisi pinggul saat duduk, relatif ke titik duduk (arah hadap = +z): sedikit di belakang tengah,
 * pantat menempel ke sandaran. Animasi duduk Mixamo menggeser pinggul ke belakang/samping; kita
 * kembalikan supaya pas di atas dudukan.
 */
const SEAT_HIP_Z = -0.14;

/** Salinan klip yang berjalan mundur (waktu dibalik, nilai tiap keyframe ikut dibalik urutannya). */
function reversed(clip: THREE.AnimationClip) {
  const d = clip.duration;
  const tracks = clip.tracks.map((tr) => {
    const t = tr.clone();
    const n = t.times.length;
    const size = t.getValueSize();
    const times = new Float32Array(n);
    const values = new Float32Array(t.values.length);
    for (let i = 0; i < n; i++) {
      times[i] = d - tr.times[n - 1 - i];
      values.set(tr.values.subarray((n - 1 - i) * size, (n - i) * size), i * size);
    }
    t.times = times;
    t.values = values;
    return t;
  });
  return new THREE.AnimationClip(`${clip.name}#rev`, d, tracks);
}

/** Klip yang diminta → urutan cadangan bila klip itu tidak ada di file. */
const FALLBACK: Record<ModelClip, ModelClip[]> = {
  idle: ["idle"],
  walk: ["walk", "idle"],
  wave: ["wave", "idle"],
  sit: ["sit", "idle"],
  sit_alt: ["sit_alt", "sit", "idle"],
  sit_alt2: ["sit_alt2", "sit", "idle"],
  sit_alt3: ["sit_alt3", "sit", "idle"],
  sit_type: ["sit_type", "sit", "idle"],
  sit_drink: ["sit_drink", "sit", "idle"],
  sit_wave: ["sit_wave", "sit", "idle"],
  sit_talk: ["sit_talk", "sit", "idle"],
  sit_meeting: ["sit_meeting"],
  dance: ["dance", "idle"],
  dance_alt: ["dance_alt", "dance", "idle"],
  dance_alt2: ["dance_alt2", "dance", "idle"],
  hip: ["hip", "idle"],
  talk: ["talk", "idle"],
  confused: ["confused", "idle"],
  catwalk: ["catwalk", "walk", "idle"],
  dance_pop: ["dance_pop", "dance", "idle"],
  dance_bubble: ["dance_bubble", "dance", "idle"],
  sit_down: ["sit_down"],
  stand_up: ["stand_up"],
};

const LOOP_FIX: ModelClip[] = ["catwalk", "dance", "dance_alt", "dance_alt2", "dance_pop", "dance_bubble", "hip", "talk", "confused"];

/** Klip yang diputar bergantian bila file punya lebih dari satu (kunci = klip dasar dari clipFor). */
const VARIANTS: Partial<Record<ModelClip, ModelClip[]>> = {
  dance: ["dance", "dance_alt", "dance_alt2"],
  sit: ["sit", "sit_alt", "sit_alt2", "sit_alt3"],
};

/** Klip untuk gerak saat ini; `has` = klip yang tersedia di file (sit_meeting hanya bila ada). */
export function clipFor(m: Motion, has: (c: ModelClip) => boolean = () => false): ModelClip {
  if (m.walking) return m.pose === "catwalk" ? "catwalk" : "walk";
  if (m.act === "wave") return "wave";
  if (!m.seated) {
    const p = m.pose;
    if (p === "dance" || p === "hip" || p === "confused" || p === "dance_pop" || p === "dance_bubble") return p;
    // Bicara di depan town hall / ngobrol berdiri saat istirahat di lobi.
    return m.place === "stage" || m.place === "lobby" ? "talk" : "idle";
  }
  if ((m.place === "meeting" || m.place === "townhall") && has("sit_meeting")) return "sit_meeting";
  if (m.place === "ownerchat") return "sit_talk";
  if (m.pose === "type") return "sit_type";
  if (m.pose === "coffee") return "sit_drink";
  if (m.pose === "wave") return "sit_wave";
  return "sit";
}

/** Tinggi pinggul di pose dasar (satuan lokal rig). */
function hipsY(root: THREE.Object3D) {
  let y = 0;
  root.traverse((o) => {
    if (!y && /hips$/i.test(o.name)) y = o.position.y;
  });
  return y;
}

/** Tulang pertama yang namanya cocok (mis. /head$/i → "mixamorigHead", bukan "mixamorigHeadTop_End"). */
function findBone(root: THREE.Object3D, re: RegExp): THREE.Object3D | null {
  let found: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (!found && (o as THREE.Bone).isBone && re.test(o.name)) found = o;
  });
  return found;
}

/** Klip pinjaman dari rig lain: gerak pinggul diskalakan ke tinggi rig ini (tidak melayang / tenggelam). */
function scaleHips(clip: THREE.AnimationClip, ratio: number) {
  const out = clip.clone();
  // Panjang tulang lain (posisi / skala sendi) milik rig pemberi pinjaman: dibuang supaya tidak meregangkan
  // rig ini (mis. tulang kepala Kira jauh lebih panjang → leher memanjang). holdMissing mengisinya dari rig sendiri.
  out.tracks = out.tracks.filter((t) => /hips\.position$/i.test(t.name) || !/\.(position|scale)$/.test(t.name));
  for (const t of out.tracks) if (/hips\.position$/i.test(t.name)) for (let i = 0; i < t.values.length; i++) t.values[i] *= ratio;
  return out;
}

/**
 * Klip pinjaman tidak menggerakkan sendi yang tidak ada di rig peminjam (mis. jari): tanpa track, three
 * mengembalikannya ke pose bind (jari lurus terbuka). Tahan sendi itu di frame pertama klip milik sendiri.
 */
function holdMissing(clip: THREE.AnimationClip, own: THREE.AnimationClip | undefined) {
  if (!own) return clip;
  const have = new Set(clip.tracks.map((t) => t.name));
  const extra = own.tracks
    .filter((t) => !have.has(t.name))
    .map((t) => {
      const n = t.getValueSize();
      const Track = t.constructor as new (name: string, times: number[], values: number[]) => THREE.KeyframeTrack;
      return new Track(t.name, [0], Array.from(t.values.slice(0, n)));
    });
  return extra.length ? new THREE.AnimationClip(clip.name, clip.duration, [...clip.tracks, ...extra]) : clip;
}

/** Translasi pinggul (root motion) di klip jalan: x/z dikunci ke frame pertama supaya jalan di tempat & loop mulus. */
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

/**
 * Klip berulang yang awal & akhirnya tidak nyambung (mis. dance yang bergeser atau pose akhir beda)
 * → loop dibuat mulus: geser pinggul dihapus, titik akhir dipilih yang posenya paling mirip awal,
 * lalu bagian penghujung disatukan pelan ke pose awal.
 */
function seamless(clip: THREE.AnimationClip) {
  const FPS = 30;
  let out = clip.clone();
  const q0 = new THREE.Quaternion();
  const q1 = new THREE.Quaternion();
  const poseErr = (c: THREE.AnimationClip, time: number) => {
    let sum = 0;
    for (const t of c.tracks) {
      if (!(t instanceof THREE.QuaternionKeyframeTrack)) continue;
      q0.fromArray(t.values, 0);
      q1.fromArray(new THREE.QuaternionLinearInterpolant(t.times, t.values, 4, new Float32Array(4)).evaluate(time), 0);
      sum += q0.angleTo(q1);
    }
    return sum;
  };
  // 1) Titik akhir terbaik di 40% terakhir (pose paling mirip frame pertama).
  const T = out.duration;
  const endErr = poseErr(out, T);
  let best = T;
  let bestErr = endErr;
  for (let time = T * 0.6; time < T; time += 1 / FPS) {
    const e = poseErr(out, time);
    if (e < bestErr) [best, bestErr] = [time, e];
  }
  if (best < T - 0.5 && bestErr < endErr * 0.7) out = THREE.AnimationUtils.subclip(out, out.name, 0, Math.round(best * FPS), FPS);
  const end = out.duration;
  // 2) Hapus geser pinggul (maju/samping) secara linear: goyangnya tetap, tapi akhir = awal.
  for (const t of out.tracks) {
    if (!/hips\.position$/i.test(t.name) || t.values.length < 6) continue;
    const n = t.values.length;
    const dx = t.values[n - 3] - t.values[0];
    const dz = t.values[n - 1] - t.values[2];
    for (let i = 0, k = 0; i < n; i += 3, k++) {
      const f = end > 0 ? t.times[k] / end : 0;
      t.values[i] -= dx * f;
      t.values[i + 2] -= dz * f;
    }
  }
  // 3) Penghujung dilebur ke pose awal supaya sambungan loop tidak meloncat.
  const W = Math.min(0.5, end * 0.15);
  for (const t of out.tracks) {
    const size = t.getValueSize();
    for (let k = 0; k < t.times.length; k++) {
      const into = t.times[k] - (end - W);
      if (into <= 0) continue;
      const w = THREE.MathUtils.smoothstep(into / W, 0, 1);
      const o = k * size;
      if (t instanceof THREE.QuaternionKeyframeTrack) {
        q0.fromArray(t.values, 0);
        q1.fromArray(t.values, o).slerp(q0, w).toArray(t.values, o);
      } else {
        for (let j = 0; j < size; j++) t.values[o + j] += (t.values[j] - t.values[o + j]) * w;
      }
    }
  }
  return out;
}

/** Rotasi tulang (tanpa jari) sebuah klip di waktu `time`. */
function poseOf(clip: THREE.AnimationClip, time: number) {
  const out = new Map<string, THREE.Quaternion>();
  for (const t of clip.tracks) {
    if (!(t instanceof THREE.QuaternionKeyframeTrack) || /(Thumb|Index|Middle|Ring|Pinky)\d/i.test(t.name)) continue;
    const v = new THREE.QuaternionLinearInterpolant(t.times, t.values, 4, new Float32Array(4)).evaluate(time);
    out.set(t.name, new THREE.Quaternion().fromArray(v));
  }
  return out;
}

/** Waktu di klip `to` yang posenya paling mirip pose `from` pada `fromTime` (untuk menyambung tanpa gerakan tambahan). */
function bestStart(from: THREE.AnimationClip, fromTime: number, to: THREE.AnimationClip) {
  const ref = poseOf(from, fromTime);
  let best = 0;
  let bestErr = Infinity;
  for (let time = 0; time < to.duration; time += 0.1) {
    let err = 0;
    for (const [name, q] of poseOf(to, time)) {
      const r = ref.get(name);
      if (r) err += r.angleTo(q);
    }
    if (err < bestErr) [best, bestErr] = [time, err];
  }
  return best;
}

function useCharacter(model: CharacterModel) {
  const borrowUrls = [...new Set(Object.values(model.borrow ?? {}).map((b) => b.url))];
  const loaded = useLoader(GLTFLoader, [model.url, ...borrowUrls]);
  const gltf = loaded[0];
  // Kunci isi, bukan objek: data kantor dimuat ulang berkala → objek model baru dengan isi sama.
  const key = JSON.stringify(model);
  return useMemo(() => {
    const scene = cloneSkinned(gltf.scene) as THREE.Group;
    // Ukuran: skala ke tinggi target, kaki di y = 0.
    const box = new THREE.Box3().setFromObject(gltf.scene);
    const h = Math.max(0.001, box.max.y - box.min.y);
    // Kepala diperbesar (headScale): bagian dari tulang Head ke atas ikut membesar, jadi tinggi total model
    // naik; skala badan dikurangi supaya tinggi totalnya tetap `height`.
    const headBone = model.headScale ? findBone(gltf.scene, /head$/i) : null;
    const headTop = headBone ? box.max.y - headBone.getWorldPosition(new THREE.Vector3()).y : 0;
    const grow = headBone ? 1 + ((model.headScale ?? 1) - 1) * (headTop / h) : 1;
    const scale = (model.height ?? DEFAULT_HEIGHT) / (h * grow);
    // Material per karakter (bisa diredupkan sendiri) + bayangan.
    const mats: { mat: THREE.MeshStandardMaterial; base: THREE.Color }[] = [];
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // Kotak batas animasi bisa berbeda dari pose diam → jangan dipotong kamera.
      mesh.frustumCulled = false;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const cloned = list.map((mt) => {
        const c = mt.clone();
        if ((c as THREE.MeshStandardMaterial).color) mats.push({ mat: c as THREE.MeshStandardMaterial, base: (c as THREE.MeshStandardMaterial).color.clone() });
        return c;
      });
      mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0];
    });
    let hips: THREE.Object3D | null = null;
    const head = model.headScale ? findBone(scene, /head$/i) : null;
    const feet: THREE.Object3D[] = [];
    scene.traverse((o) => {
      if (!hips && /hips$/i.test(o.name)) hips = o;
      if (/(foot|toebase|toe_end)$/i.test(o.name)) feet.push(o);
    });
    // Nama klip di file → nama klip Kantor (model.clips memetakan bila namanya berbeda).
    const byName = new Map(gltf.animations.map((a) => [a.name, a]));
    const clips = new Map<ModelClip, THREE.AnimationClip>();
    for (const name of Object.keys(FALLBACK) as ModelClip[]) {
      const lend = model.borrow?.[name];
      const other = lend ? loaded[1 + borrowUrls.indexOf(lend.url)] : null;
      let clip = other ? other.animations.find((a) => a.name === lend!.clip) : byName.get(model.clips?.[name] ?? name);
      // Pinjaman: gerak pinggul diskalakan ke rig ini. Jalan: kunci maju-mundur pinggul.
      if (clip && other) {
        const ratio = hipsY(other.scene) ? hipsY(gltf.scene) / hipsY(other.scene) : 1;
        clip = scaleHips(clip, ratio);
      }
      if (clip && (name === "walk" || name === "catwalk" || model.inPlace?.includes(name))) clip = inPlace(clip);
      // Joget, catwalk dkk. berulang terus → sambungan loop dibuat mulus.
      // Varian "chain" diputar utuh satu kali per giliran (tidak perlu dipotong jadi loop).
      const chained = (["dance", "sit"] as const).some((g) => model.cycle?.[g] === "chain" && VARIANTS[g]!.includes(name));
      if (clip && LOOP_FIX.includes(name) && !chained) clip = seamless(clip);
      const trim = model.trim?.[name];
      if (clip && trim) clip = THREE.AnimationUtils.subclip(clip, `${clip.name}#${name}`, Math.round(trim[0] * 30), Math.round(trim[1] * 30), 30);
      if (clip && model.reverse?.includes(name)) clip = reversed(clip);
      // Sesudah dipotong (subclip membuang key di luar rentang): sendi yang tidak digerakkan klip pinjaman ditahan.
      if (clip && other) clip = holdMissing(clip, byName.get(model.clips?.idle ?? "idle") ?? gltf.animations[0]);
      if (clip) clips.set(name, clip);
    }
    // Tinggi sendi kaki terendah saat berdiri (pose dasar): batas bawah telapak selama duduk & transisi.
    const v = new THREE.Vector3();
    gltf.scene.updateWorldMatrix(true, true);
    let sole = Infinity;
    gltf.scene.traverse((o) => {
      if (/(foot|toebase|toe_end)$/i.test(o.name)) sole = Math.min(sole, (o.getWorldPosition(v).y - box.min.y) * scale);
    });
    // Sesudah transisi: klip duduk / berdiri berikutnya dimulai dari frame yang posenya paling mirip akhir transisi.
    const after = new Map<ModelClip, number>();
    const sitDown = clips.get("sit_down");
    const standUp = clips.get("stand_up");
    for (const [name, clip] of clips) {
      if (name === "sit_down" || name === "stand_up") continue;
      const src = name.startsWith("sit") ? sitDown : standUp;
      if (src) after.set(name, bestStart(src, src.duration, clip));
    }
    // Varian yang tersedia di file per kelompok (hanya kelompok dengan lebih dari satu varian).
    const pools = new Map<ModelClip, ModelClip[]>();
    for (const [g, list] of Object.entries(VARIANTS) as [ModelClip, ModelClip[]][]) {
      const have = list.filter((c) => clips.has(c));
      if (have.length > 1) pools.set(g, have);
    }
    // Gerak maju pinggul bawaan animasi berdiri (dipakai ModelBody supaya badan condong maju dulu lalu bangkit).
    const standTrack = (standUp?.tracks.find((t) => /hips\.position$/i.test(t.name)) as THREE.VectorKeyframeTrack | undefined) ?? null;
    return { scene, scale, footY: -box.min.y * scale, sole: sole < Infinity ? sole : 0.04, mats, hips: hips as THREE.Object3D | null, head, feet, clips, after, standTrack, pools };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gltf, key]);
}

export function ModelBody({ model, motion, onStandUp }: { model: CharacterModel; motion: RefObject<Motion>; onStandUp?: (seconds: number) => void }) {
  const { scene, scale, footY, sole, mats, hips, head, feet, clips, after, standTrack, pools } = useCharacter(model);
  const standUp = clips.get("stand_up")?.duration ?? 0;
  useEffect(() => {
    onStandUp?.(standUp);
    return () => onStandUp?.(0);
  }, [standUp, onStandUp]);
  const lift = useRef<THREE.Group>(null);
  const mixer = useMemo(() => new THREE.AnimationMixer(scene), [scene]);
  const state = useRef<{
    clip: THREE.AnimationClip | null;
    action: THREE.AnimationAction | null;
    /** Nama klip yang sedang diputar (untuk tahu kapan baru selesai transisi). */
    name: ModelClip | null;
    dim: number;
    x: number;
    y: number;
    z: number;
    /** Keadaan duduk frame sebelumnya (null = belum ada; tidak memicu transisi saat pertama dimuat). */
    wasSeated: boolean | null;
    trans: Transition | null;
    transLeft: number;
    /** Kelompok varian yang sedang diputar (dance / sit), indeks varian, dan lama varian itu diputar. */
    group: ModelClip | null;
    variantIdx: number;
    variantT: number;
  }>({ clip: null, action: null, name: null, dim: 1, x: 0, y: 0, z: 0, wasSeated: null, trans: null, transLeft: 0, group: null, variantIdx: 0, variantT: 0 });
  const hipPos = useMemo(() => new THREE.Vector3(), []);
  const footPos = useMemo(() => new THREE.Vector3(), []);
  const standAt = useMemo(() => (standTrack ? new THREE.LinearInterpolant(standTrack.times, standTrack.values, 3, new Float32Array(3)) : null), [standTrack]);
  const d0 = useMemo(() => new THREE.Vector3(), []);
  const d1 = useMemo(() => new THREE.Vector3(), []);

  useEffect(
    () => () => {
      mixer.stopAllAction();
      mats.forEach((m) => m.mat.dispose());
    },
    [mixer, mats],
  );

  useFrame((_, dt) => {
    const m = motion.current;
    if (!m) return;
    const st = state.current;
    // Model diganti (mixer baru) → mulai lagi dari klip yang sesuai.
    if (st.action && st.action.getMixer() !== mixer) {
      st.clip = null;
      st.action = null;
    }
    // Transisi sekali main: tiba di kursi → duduk; beranjak → berdiri dulu (Chibi menunggu selama
    // durasi yang dilaporkan lewat onStandUp).
    if (st.wasSeated !== null && m.seated !== st.wasSeated) {
      const t: Transition = m.seated ? "sit_down" : "stand_up";
      const clip = clips.get(t);
      st.trans = clip ? t : null;
      st.transLeft = clip?.duration ?? 0;
    }
    st.wasSeated = m.seated;
    if (st.trans) {
      st.transLeft -= dt;
      if (st.transLeft <= 0 || (st.trans === "sit_down" && !m.seated)) st.trans = null;
    }

    // Pilih klip (dengan cadangan) dan pindah halus.
    let base = st.trans ?? FALLBACK[clipFor(m, (c) => clips.has(c))].find((c) => clips.has(c)) ?? null;
    // sitAnywhere: duduk di mana pun memakai varian duduk meja.
    if (model.sitAnywhere && base?.startsWith("sit") && base !== "sit_down") base = "sit";
    // Beberapa varian (dance / sit) diputar bergantian menurut model.cycle (lihat CharacterModel.cycle).
    const pool = base ? pools.get(base) : undefined;
    if (base && pool) {
      const mode = model.cycle?.[base as "dance" | "sit"] ?? "loop";
      if (st.group !== base) {
        st.group = base;
        st.variantT = 0;
        st.variantIdx = mode === "shuffle" ? Math.floor(Math.random() * pool.length) : 0;
      }
      st.variantT += dt;
      const len = clips.get(pool[st.variantIdx])!.duration / (model.speed?.[pool[st.variantIdx]] ?? 1);
      if (st.variantT >= (mode === "chain" ? Math.max(0.5, len - 0.5) : Math.max(8, len * 2))) {
        const step = mode === "shuffle" ? 1 + Math.floor(Math.random() * (pool.length - 1)) : 1;
        st.variantIdx = (st.variantIdx + step) % pool.length;
        st.variantT = 0;
      }
      base = pool[st.variantIdx];
    } else {
      st.group = null;
    }
    const name = base;
    const wanted = name ? clips.get(name)! : null;
    if (wanted && wanted !== st.clip) {
      const next = mixer.clipAction(wanted);
      const once = name === "sit_down" || name === "stand_up";
      next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
      next.clampWhenFinished = once;
      next.reset();
      // Baru selesai duduk / berdiri: mulai dari pose yang paling mirip, dan pindahnya lebih pelan.
      const fromTrans = st.name === "sit_down" || st.name === "stand_up";
      if (fromTrans && after.has(name!)) next.time = after.get(name!)!;
      const swapVariant = !!st.group && !!st.name && pools.get(st.group)!.includes(st.name);
      // Ganti varian duduk: pinggul ikut berpindah, jadi peralihan lebih panjang supaya halus.
      const fade = swapVariant && st.group === "sit" ? 1 : fromTrans || swapVariant ? 0.5 : 0.25;
      next.setEffectiveTimeScale(model.speed?.[name!] ?? 1);
      next.setEffectiveWeight(1).fadeIn(fade).play();
      st.action?.fadeOut(fade);
      st.clip = wanted;
      st.action = next;
      st.name = name;
    }
    mixer.update(Math.min(dt, 0.1));
    // Sesudah animasi: skala kepala ditimpa (klip bisa punya track skala Head yang mengembalikannya ke 1).
    if (head && model.headScale) head.scale.setScalar(model.headScale);

    // Duduk: geser model supaya pinggul tepat di atas dudukan kursi (tiap animasi duduk beda posisi).
    // Tinggi selalu dari rumus dudukan + pengaman lantai, juga selama transisi: saat masih berdiri
    // pengaman lantai yang menahan, begitu pinggul turun ke kursi rumus dudukan yang mengambil alih,
    // jadi tidak ada "duduk kedua kali" saat transisi selesai.
    // Berdiri: pinggul mulai dari dudukan lalu mengikuti gerak maju bawaan animasi (condong maju, baru
    // bangkit). Posisi hasil berdiri ditahan, dan baru menyatu ke titik karakter sambil mulai berjalan,
    // jadi tidak ada geser tambahan setelah berdiri.
    let targetX = st.x;
    let targetY = 0;
    let targetZ = st.z;
    let k = Math.min(1, dt * 8);
    const standing = name === "stand_up";
    if ((standing || (m.seated && name?.startsWith("sit"))) && hips && lift.current) {
      // Hanya bila klip duduk benar-benar diputar (tanpa klip duduk, model berdiri di meja).
      lift.current.updateWorldMatrix(true, true);
      hips.getWorldPosition(hipPos);
      const hip = lift.current.worldToLocal(hipPos).multiplyScalar(scale);
      targetX = -hip.x;
      targetZ = SEAT_HIP_Z - hip.z;
      // Sudah di kursi: pinggul dikunci langsung di dudukan (tanpa jeda), supaya peralihan dari "turun duduk"
      // ke duduk diam (posisi pinggul tiap klip beda) tidak tampak bergeser maju lalu diam. Hanya awal turun
      // duduk yang tetap halus (dari posisi berdiri ke atas kursi).
      const sitLen = clips.get("sit_down")?.duration ?? 0;
      if (!(st.trans === "sit_down" && sitLen - st.transLeft < 0.35)) k = 1;
      if (standing && standAt && hips.parent && st.action) {
        // Gerak maju pinggul sejak awal animasi berdiri, dalam ruang model.
        hips.parent.localToWorld(d0.fromArray(standAt.evaluate(0)));
        hips.parent.localToWorld(d1.fromArray(standAt.evaluate(Math.min(st.action.time, standTrack!.times[standTrack!.times.length - 1]))));
        lift.current.worldToLocal(d0);
        lift.current.worldToLocal(d1);
        d1.sub(d0).multiplyScalar(scale);
        targetX += d1.x;
        targetZ += d1.z;
        k = 1; // ikuti animasi persis (tanpa jeda lerp) supaya kaki tidak tergelincir
      }
      targetY = m.seatTop + HIP_ABOVE_SEAT - (hip.y + footY);
      // Telapak tidak boleh menembus lantai (kaki panjang di kursi rendah, atau saat masih berdiri).
      let lowest = Infinity;
      for (const f of feet) lowest = Math.min(lowest, lift.current.worldToLocal(f.getWorldPosition(footPos)).y * scale);
      if (lowest < Infinity) targetY = Math.max(targetY, sole - (lowest + footY));
    } else if (m.walking || !st.trans) {
      // Tidak sedang duduk: geser sisa ditahan saat berdiri diam, menyatu pelan saat berjalan.
      targetX = m.walking ? 0 : st.x;
      targetZ = m.walking ? 0 : st.z;
      k = Math.min(1, dt * 3);
    }
    const ky = Math.min(1, dt * 8);
    st.x += (targetX - st.x) * k;
    st.y += (targetY - st.y) * ky;
    st.z += (targetZ - st.z) * k;
    lift.current?.position.set(st.x, footY + st.y, st.z);

    // Redup saat ruangan lain difokus.
    if (Math.abs(m.dim - st.dim) > 0.002) {
      st.dim = m.dim;
      for (const e of mats) e.mat.color.copy(e.base).multiplyScalar(m.dim);
    }
  });

  return (
    <group ref={lift} scale={scale}>
      <primitive object={scene} />
    </group>
  );
}

/** Model gagal dimuat (file hilang / rusak) → tampilkan chibi biasa. */
export class ModelBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error("[Kantor] model karakter gagal dimuat, pakai chibi:", error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
