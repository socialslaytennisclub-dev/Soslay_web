"use client";
/* eslint-disable react-hooks/immutability -- three.js/R3F: kamera, scene & objek memang diubah imperatif di useFrame. */

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { AgentLook, OfficeAgent, RoomId } from "@/lib/office/types";
import { Building, COURT, COURT_LAMPS } from "./Building";
import { Chibi, type Pose } from "./Chibi";
import { COURT_MODELS, CourtBall, CourtPhotographer, CourtPlayer, type CourtSpot, type Racket } from "./CourtPlayers";
import type { MiaState } from "./mia";
import { MIA } from "@/lib/office/roster";
import { PartyFx } from "./PartyFx";
import { PADEL, ROOMS, ROOM_ORDER, rectCenter, type Place, type Rect } from "./layout";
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
  /** Ada sesi padel berlangsung: pemain & lampu di lapangan padel. */
  padelLive: boolean;
  /** Mia (resepsionis): tempat & pose dari useMia, null sebelum jam halaman siap. */
  mia: MiaState | null;
  /** Dance party berjalan: town hall dihias lampu disco, lantai berkedip & confetti. */
  party?: boolean;
  /** Mode demo ?berdiri=…: karakter ini berdiri diam di lobi (bukan di tempatnya). */
  standing?: string[];
  onSelect: (id: string) => void;
  onRoom: (id: RoomId) => void;
};

/** Arah kamera isometrik (dari titik fokus ke kamera). */
const DIR = new THREE.Vector3(0.34, 0.92, 1).normalize();
const WHOLE: Rect = { x0: -32.5, x1: 32, z0: -21.5, z1: 15 };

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
    const zoom = Math.min(size.width / target.w, size.height / target.h) * (focus ? 1.12 : 1.0);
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

function Lights({ daylight, litRooms, courtLights, padelLights }: { daylight: number; litRooms: Set<RoomId>; courtLights: boolean; padelLights: boolean }) {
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
    courtRefs.current.forEach((l, i) => {
      if (l) l.intensity += (((i < 2 ? courtLights : padelLights) ? nightK * 3.4 : 0) - l.intensity) * Math.min(1, dt * 3);
    });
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
      <pointLight
        ref={(l) => {
          courtRefs.current[2] = l;
        }}
        position={[PADEL.cx, 6, PADEL.cz]}
        color="#fff6d8"
        intensity={0}
        distance={13}
        decay={0}
      />
    </>
  );
}

type Hitter = { url: string; racket: Racket; spot: CourtSpot };

/** Lama satu putaran rally (detik): tiap pemain memukul sekali per putaran, bola 4 kali menyeberang. */
const TENNIS_PERIOD = 4.9;
const PADEL_PERIOD = 4.2;

/**
 * Ganda campuran, urut giliran memukul: A-pria → B-pria → A-wanita → B-wanita (bola menyilang).
 * Tenis: net melintang di sumbu z; sisi A menghadap +z.
 */
const TENNIS_HITTERS: Hitter[] = [
  { url: COURT_MODELS.man, racket: "tennis", spot: { x: COURT.cx - 2, z: COURT.cz - 6.6, facing: 0 } },
  { url: COURT_MODELS.man, racket: "tennis", spot: { x: COURT.cx + 2, z: COURT.cz + 6.6, facing: Math.PI } },
  { url: COURT_MODELS.woman, racket: "tennis", spot: { x: COURT.cx + 2, z: COURT.cz - 5.2, facing: 0 } },
  { url: COURT_MODELS.woman, racket: "tennis", spot: { x: COURT.cx - 2, z: COURT.cz + 5.2, facing: Math.PI } },
];

/** Padel: net di sumbu x; tiap sisi pria di belakang, wanita di depan (dekat net). */
const PADEL_HITTERS: Hitter[] = [
  { url: COURT_MODELS.man, racket: "padel", spot: { x: PADEL.cx - 5.6, z: PADEL.cz - 1.6, facing: Math.PI / 2 } },
  { url: COURT_MODELS.man, racket: "padel", spot: { x: PADEL.cx + 5.6, z: PADEL.cz + 1.6, facing: -Math.PI / 2 } },
  { url: COURT_MODELS.woman, racket: "padel", spot: { x: PADEL.cx - 2.6, z: PADEL.cz + 1.6, facing: Math.PI / 2 } },
  { url: COURT_MODELS.woman, racket: "padel", spot: { x: PADEL.cx + 2.6, z: PADEL.cz - 1.6, facing: -Math.PI / 2 } },
];

// Sejajar net, tidak menempati bangku (bangku di z cz+2…cz+4).
const TENNIS_PHOTOGRAPHER: CourtSpot = { x: COURT.x0 - 1.1, z: COURT.cz + 0.6, facing: Math.PI / 2 };
const PADEL_PHOTOGRAPHER: CourtSpot = { x: PADEL.cx - 3.2, z: PADEL.z1 + 0.65, facing: Math.PI };

/** Pemain lapangan (model GLB) + bola yang menyatu dengan pukulan mereka; chibi selama model dimuat. */
function CourtGame({ hitters, period, room, focus, store, arc, idPrefix }: { hitters: Hitter[]; period: number; room: RoomId; focus: RoomId | null; store: OfficeStore; arc: number; idPrefix: string }) {
  return (
    <>
      {hitters.map((h, i) => (
        <CourtPlayer
          key={i}
          url={h.url}
          racket={h.racket}
          spot={h.spot}
          slot={i}
          slots={hitters.length}
          period={period}
          room={room}
          focus={focus}
          fallback={<Chibi id={`${idPrefix}-${i}`} look={PLAYER_LOOKS[i % PLAYER_LOOKS.length]} place={{ kind: "out" }} pose="rally" store={store} focus={focus} fixed={h.spot} phase={i * 0.4} />}
        />
      ))}
      <CourtBall hitters={hitters} period={period} arc={arc} />
    </>
  );
}

function Scene(props: SceneProps) {
  const { agents, places, poses, focus, store, daylight, litRooms, live, padelLive, mia, party, standing, onSelect, onRoom } = props;
  const bank = useMemo(() => new MaterialBank(), []);
  useEffect(() => () => bank.dispose(), [bank]);
  const courtLights = live && daylight < 0.6;
  const padelLights = padelLive && daylight < 0.6;

  return (
    <BankContext.Provider value={bank}>
      <CameraRig focus={focus} />
      <Dimmer bank={bank} focus={focus} />
      <OverlaySync store={store} focus={focus} />
      <Lights daylight={daylight} litRooms={litRooms} courtLights={courtLights} padelLights={padelLights} />
      <Building agents={agents} onRoom={onRoom} courtLights={courtLights} padelLights={padelLights} store={store} />
      {party && <PartyFx />}

      {agents
        .filter((a) => a.active)
        .map((a) => {
          const k = standing?.indexOf(a.id) ?? -1;
          // Demo: berdiri berjajar di lobi, menghadap kamera.
          const fixed = k >= 0 ? { x: -9 + k * 1.4, z: 10.5, facing: 0.3 } : undefined;
          return (
            <Chibi key={a.id} id={a.id} look={a.look} place={places.get(a.id) ?? { kind: "out" }} pose={poses.get(a.id) ?? "still"} store={store} focus={focus} onSelect={onSelect} fixed={fixed} />
          );
        })}

      {mia && <Chibi id={MIA.id} look={MIA.look} place={mia.place} pose={mia.pose} store={store} focus={focus} onSelect={onSelect} />}

      {live && (
        <>
          <CourtGame hitters={TENNIS_HITTERS} period={TENNIS_PERIOD} room="lapangan" focus={focus} store={store} arc={1.3} idPrefix="pemain" />
          <CourtPhotographer spot={TENNIS_PHOTOGRAPHER} room="lapangan" focus={focus} fallback={<Chibi id="fotografer" look={PHOTOGRAPHER_LOOK} place={{ kind: "out" }} pose="photo" store={store} focus={focus} fixed={TENNIS_PHOTOGRAPHER} />} />
        </>
      )}

      {padelLive && (
        <>
          <CourtGame hitters={PADEL_HITTERS} period={PADEL_PERIOD} room="padel" focus={focus} store={store} arc={0.7} idPrefix="padel" />
          <CourtPhotographer spot={PADEL_PHOTOGRAPHER} room="padel" focus={focus} offset={2.5} fallback={<Chibi id="fotografer-padel" look={PHOTOGRAPHER_LOOK} place={{ kind: "out" }} pose="photo" store={store} focus={focus} fixed={PADEL_PHOTOGRAPHER} />} />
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
