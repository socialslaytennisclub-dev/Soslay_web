"use client";
/* eslint-disable react-hooks/immutability -- three.js/R3F: kamera, scene & objek memang diubah imperatif di useFrame. */

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { AgentLook, OfficeAgent, RoomId } from "@/lib/office/types";
import { Building, COURT, COURT_LAMPS } from "./Building";
import { Chibi, type Pose } from "./Chibi";
import { GEO } from "./geometry";
import { RECEPTIONIST_SEAT, ROOMS, ROOM_ORDER, rectCenter, type Place, type Rect } from "./layout";
import { BankContext, MaterialBank } from "./materials";
import type { OfficeStore } from "./store";

export type SceneProps = {
  agents: OfficeAgent[];
  places: Map<string, Place>;
  poses: Map<string, Pose>;
  focus: RoomId | null;
  store: OfficeStore;
  daylight: number;
  litRooms: Set<RoomId>;
  live: boolean;
  receptionist: boolean;
  onSelect: (id: string) => void;
  onRoom: (id: RoomId) => void;
};

/** Arah kamera isometrik (dari titik fokus ke kamera). */
const DIR = new THREE.Vector3(0.34, 0.92, 1).normalize();
const WHOLE: Rect = { x0: -20.5, x1: 29.8, z0: -14.5, z1: 15 };

const RECEPTIONIST_LOOK: AgentLook = { skin: "#f2c7a3", hair: "#2b1d16", hairStyle: "bun", shirt: "#0d0f4f", pants: "#1d2038" };
const PLAYER_LOOKS: AgentLook[] = [
  { skin: "#f0c29b", hair: "#1c1820", hairStyle: "short", shirt: "#ffffff", pants: "#0d0f4f" },
  { skin: "#f6cfac", hair: "#4a2c1d", hairStyle: "ponytail", shirt: "#d7ff00", pants: "#ffffff" },
  { skin: "#e3ad82", hair: "#16141c", hairStyle: "side", shirt: "#0d0f4f", pants: "#ffffff" },
  { skin: "#f3c9a4", hair: "#6b3d22", hairStyle: "bob", shirt: "#ffffff", pants: "#2d3150" },
];
const PHOTOGRAPHER_LOOK: AgentLook = { skin: "#e9b98f", hair: "#1b1716", hairStyle: "short", shirt: "#3b3b46", pants: "#22242e" };

function CameraRig({ focus }: { focus: RoomId | null }) {
  const { camera, size } = useThree();
  const cur = useRef<{ c: THREE.Vector3; zoom: number } | null>(null);

  const target = useMemo(() => {
    const r = focus ? ROOMS[focus].rect : WHOLE;
    const pad = focus ? 1.2 : 0;
    const rect = { x0: r.x0 - pad, x1: r.x1 + pad, z0: r.z0 - pad, z1: r.z1 + pad };
    const [cx, cz] = rectCenter(rect);
    const f = DIR.clone().negate();
    const right = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, f).normalize();
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const x of [rect.x0, rect.x1]) for (const z of [rect.z0, rect.z1]) for (const y of [0, 2.6]) {
      const v = new THREE.Vector3(x - cx, y, z - cz);
      const a = v.dot(right);
      const b = v.dot(up);
      minX = Math.min(minX, a);
      maxX = Math.max(maxX, a);
      minY = Math.min(minY, b);
      maxY = Math.max(maxY, b);
    }
    // Pusat proyeksi (bukan pusat lantai) supaya ruangan pas di tengah panel.
    const center = new THREE.Vector3(cx, 0, cz).addScaledVector(right, (minX + maxX) / 2).addScaledVector(up, (minY + maxY) / 2);
    return { center, w: maxX - minX, h: maxY - minY };
  }, [focus]);

  useFrame((_, dt) => {
    const zoom = Math.min(size.width / target.w, size.height / target.h) * (focus ? 1.12 : 1.1);
    if (!cur.current) cur.current = { c: target.center.clone(), zoom };
    const k = 1 - Math.exp(-dt * 3.2);
    cur.current.c.lerp(target.center, k);
    cur.current.zoom += (zoom - cur.current.zoom) * k;
    const cam = camera as THREE.OrthographicCamera;
    cam.position.copy(cur.current.c).addScaledVector(DIR, 80);
    cam.lookAt(cur.current.c);
    if (Math.abs(cam.zoom - cur.current.zoom) > 0.001) {
      cam.zoom = cur.current.zoom;
      cam.updateProjectionMatrix();
    }
  });
  return null;
}

/** Redupkan ruangan lain saat satu ruangan difokus. */
function Dimmer({ bank, focus }: { bank: MaterialBank; focus: RoomId | null }) {
  useFrame((_, dt) => bank.update((scope) => (!focus || scope === focus ? 1 : 0.3), Math.min(dt, 0.1)));
  return null;
}

/** Proyeksikan label/gelembung HTML ke posisi 3D-nya. */
function OverlaySync({ store, focus }: { store: OfficeStore; focus: RoomId | null }) {
  const { camera, size } = useThree();
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    for (const { el, anchor } of store.overlays.values()) {
      let room: string;
      if (anchor.kind === "agent") {
        const a = store.agents.get(anchor.id);
        if (!a || !a.visible) {
          el.style.visibility = "hidden";
          continue;
        }
        v.set(a.x, (anchor.foot ? 0 : a.y) + anchor.dy, a.z);
        room = a.room;
      } else {
        v.set(anchor.x, anchor.y, anchor.z);
        room = anchor.room;
      }
      v.project(camera);
      const x = ((v.x + 1) / 2) * size.width;
      const y = ((1 - v.y) / 2) * size.height;
      el.style.visibility = "visible";
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      const dim = focus && focus !== room;
      el.dataset.dim = dim ? "1" : "0";
    }
  });
  return null;
}

function Lights({ daylight, litRooms, courtLights }: { daylight: number; litRooms: Set<RoomId>; courtLights: boolean }) {
  const { scene } = useThree();
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const dl = useRef(daylight);
  const roomLights = useRef<(THREE.PointLight | null)[]>([]);
  const courtRefs = useRef<(THREE.PointLight | null)[]>([]);
  const day = useMemo(() => new THREE.Color("#e9f1f6"), []);
  const night = useMemo(() => new THREE.Color("#121a33"), []);
  const sunDay = useMemo(() => new THREE.Color("#fff3df"), []);
  const moon = useMemo(() => new THREE.Color("#7f93d6"), []);

  useEffect(() => {
    scene.background = new THREE.Color();
  }, [scene]);

  useFrame((_, dt) => {
    dl.current += (daylight - dl.current) * Math.min(1, dt * 1.5);
    const d = dl.current;
    if (scene.background instanceof THREE.Color) scene.background.copy(night).lerp(day, d);
    if (sun.current) {
      sun.current.intensity = 0.25 + d * 1.75;
      sun.current.color.copy(moon).lerp(sunDay, d);
    }
    if (hemi.current) {
      hemi.current.intensity = 0.25 + d * 1.15;
      hemi.current.color.copy(moon).lerp(day, d);
    }
    const nightK = 1 - d;
    ROOM_ORDER.forEach((id, i) => {
      const l = roomLights.current[i];
      if (!l) return;
      const want = litRooms.has(id) ? nightK * 3.2 : 0;
      l.intensity += (want - l.intensity) * Math.min(1, dt * 3);
    });
    for (const l of courtRefs.current) if (l) l.intensity += ((courtLights ? nightK * 3.4 : 0) - l.intensity) * Math.min(1, dt * 3);
  });

  return (
    <>
      <hemisphereLight ref={hemi} args={["#ffffff", "#b5c4a6", 1]} />
      <directionalLight
        ref={sun}
        position={[22, 34, 18]}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-38}
        shadow-camera-right={38}
        shadow-camera-top={30}
        shadow-camera-bottom={-30}
        shadow-camera-near={1}
        shadow-camera-far={110}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
      />
      {ROOM_ORDER.map((id, i) => {
        const r = ROOMS[id].rect;
        const [cx, cz] = rectCenter(r);
        const reach = Math.hypot(r.x1 - r.x0, r.z1 - r.z0) * 0.62 + 2;
        return (
          <pointLight
            key={id}
            ref={(l) => {
              roomLights.current[i] = l;
            }}
            position={[cx, 3.6, cz]}
            color="#ffd7a1"
            intensity={0}
            distance={reach}
            decay={0}
          />
        );
      })}
      {COURT_LAMPS.slice(0, 2).map(([x], i) => (
        <pointLight
          key={x}
          ref={(l) => {
            courtRefs.current[i] = l;
          }}
          position={[COURT.cx, 6, i === 0 ? COURT.z0 + 3 : COURT.z1 - 3]}
          color="#fff6d8"
          intensity={0}
          distance={16}
          decay={0}
        />
      ))}
    </>
  );
}

/** Bola rally di lapangan saat mabar berlangsung. */
function RallyBall() {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    const t = clock.elapsedTime / 0.8;
    const leg = Math.floor(t);
    const k = t - leg;
    const forward = leg % 2 === 0;
    const z0 = COURT.cz - 6.2;
    const z1 = COURT.cz + 6.2;
    const xs = [COURT.cx - 2, COURT.cx + 2];
    const xa = xs[leg % 2];
    const xb = xs[(leg + 1) % 2];
    m.position.set(xa + (xb - xa) * k, 0.9 + Math.sin(k * Math.PI) * 1.4, forward ? z0 + (z1 - z0) * k : z1 + (z0 - z1) * k);
  });
  return <mesh ref={ref} geometry={GEO.sphere} scale={0.11} material={useMemo(() => new THREE.MeshStandardMaterial({ color: "#d7ff00", emissive: "#a8c400", emissiveIntensity: 0.3 }), [])} castShadow />;
}

function Scene(props: SceneProps) {
  const { agents, places, poses, focus, store, daylight, litRooms, live, receptionist, onSelect, onRoom } = props;
  const bank = useMemo(() => new MaterialBank(), []);
  useEffect(() => () => bank.dispose(), [bank]);
  const courtLights = live && daylight < 0.6;

  return (
    <BankContext.Provider value={bank}>
      <CameraRig focus={focus} />
      <Dimmer bank={bank} focus={focus} />
      <OverlaySync store={store} focus={focus} />
      <Lights daylight={daylight} litRooms={litRooms} courtLights={courtLights} />
      <Building agents={agents} onRoom={onRoom} courtLights={courtLights} />

      {agents
        .filter((a) => a.active)
        .map((a) => (
          <Chibi key={a.id} id={a.id} look={a.look} place={places.get(a.id) ?? { kind: "out" }} pose={poses.get(a.id) ?? "still"} store={store} focus={focus} onSelect={onSelect} />
        ))}

      {receptionist && (
        <Chibi
          id="resepsionis"
          look={RECEPTIONIST_LOOK}
          place={{ kind: "out" }}
          pose="type"
          store={store}
          focus={focus}
          fixed={{ x: RECEPTIONIST_SEAT[0], z: RECEPTIONIST_SEAT[1], facing: 0, sit: true }}
          onSelect={onSelect}
        />
      )}

      {live && (
        <>
          {[
            { x: COURT.cx - 2, z: COURT.cz - 6.6, f: 0 },
            { x: COURT.cx + 2, z: COURT.cz - 5.2, f: 0 },
            { x: COURT.cx + 2, z: COURT.cz + 6.6, f: Math.PI },
            { x: COURT.cx - 2, z: COURT.cz + 5.2, f: Math.PI },
          ].map((p, i) => (
            <Chibi key={`p${i}`} id={`pemain-${i}`} look={PLAYER_LOOKS[i]} place={{ kind: "out" }} pose="rally" store={store} focus={focus} fixed={{ x: p.x, z: p.z, facing: p.f }} phase={i * 0.4} />
          ))}
          <Chibi id="fotografer" look={PHOTOGRAPHER_LOOK} place={{ kind: "out" }} pose="photo" store={store} focus={focus} fixed={{ x: COURT.x0 - 1.3, z: COURT.cz + 2.5, facing: Math.PI / 2 }} />
          <RallyBall />
        </>
      )}
    </BankContext.Provider>
  );
}

export default function OfficeScene(props: SceneProps) {
  return (
    <Canvas
      orthographic
      // PCFSoftShadowMap (bawaan `shadows`) sudah dihapus di three r18x → pakai PCF biasa.
      shadows="percentage"
      dpr={[1, 2]}
      camera={{ position: [48, 80, 80], zoom: 14, near: 20, far: 160 }}
      gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
    >
      <Scene {...props} />
    </Canvas>
  );
}
