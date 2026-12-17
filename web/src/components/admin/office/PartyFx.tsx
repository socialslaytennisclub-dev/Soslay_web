"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

/**
 * Suasana dance party di town hall (x 2–14, z −14–−2): lampu sorot warna-warni yang bergerak, disco ball,
 * lantai joget berkedip di depan panggung, layar presentasi berganti warna, dan confetti jatuh.
 */
const COLORS = ["#ff3fa4", "#7b5cff", "#20d4ff", "#ffd23f", "#39e58c"];
const FLOOR = { x0: 3.2, x1: 13.2, z0: -11.5, z1: -9.3, cols: 8, rows: 2 };
const CONFETTI = 140;
/** Angka "acak" tetap per butir (render harus murni, jadi tanpa Math.random). */
const rnd = (i: number, k: number) => {
  const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

export function PartyFx() {
  const tiles = useRef<THREE.Mesh[]>([]);
  const beams = useRef<THREE.Group[]>([]);
  const lights = useRef<THREE.PointLight[]>([]);
  const ball = useRef<THREE.Mesh>(null);
  const screen = useRef<THREE.MeshBasicMaterial>(null);
  const confetti = useRef<THREE.InstancedMesh>(null);

  const mats = useMemo(
    () => ({
      tiles: Array.from({ length: FLOOR.cols * FLOOR.rows }, () => new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false })),
      beams: COLORS.slice(0, 3).map((c) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })),
      ball: new THREE.MeshStandardMaterial({ color: "#e8ecf5", metalness: 0.9, roughness: 0.15, emissive: "#ffffff", emissiveIntensity: 0.25, flatShading: true }),
      confetti: new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    }),
    [],
  );
  const geo = useMemo(
    () => ({
      tile: new THREE.PlaneGeometry(((FLOOR.x1 - FLOOR.x0) / FLOOR.cols) * 0.92, ((FLOOR.z1 - FLOOR.z0) / FLOOR.rows) * 0.92),
      // Kerucut cahaya: puncak di lampu (atas), melebar ke lantai.
      beam: new THREE.ConeGeometry(0.9, 3.6, 24, 1, true).translate(0, -1.8, 0),
      ball: new THREE.IcosahedronGeometry(0.32, 1),
      confetti: new THREE.PlaneGeometry(0.07, 0.11),
    }),
    [],
  );
  useEffect(
    () => () => {
      Object.values(geo).forEach((g) => g.dispose());
      [...mats.tiles, ...mats.beams, mats.ball, mats.confetti].forEach((m) => m.dispose());
    },
    [geo, mats],
  );

  // Confetti: posisi & kecepatan acak, warna per butir.
  const bits = useMemo(
    () =>
      Array.from({ length: CONFETTI }, (_, i) => ({
        x: 2.4 + rnd(i, 1) * 11.2,
        z: -13.6 + rnd(i, 2) * 11.2,
        y: rnd(i, 3) * 3.6,
        v: 0.35 + rnd(i, 4) * 0.45,
        spin: rnd(i, 5) * 6,
        color: new THREE.Color(COLORS[i % COLORS.length]),
      })),
    [],
  );
  useEffect(() => {
    const m = confetti.current;
    if (!m) return;
    bits.forEach((b, i) => m.setColorAt(i, b.color));
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [bits]);

  const tmp = useMemo(() => new THREE.Object3D(), []);
  const col = useMemo(() => new THREE.Color(), []);
  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    // Lantai: pola kotak bergeser mengikuti ketukan (±2 ketukan/detik).
    const beat = Math.floor(t * 2);
    tiles.current.forEach((m, i) => {
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.set(COLORS[(i + beat) % COLORS.length]);
      mat.opacity = (i + beat) % 3 === 0 ? 0.15 : 0.55;
    });
    // Lampu sorot: berayun ke kiri-kanan & depan-belakang, lampu titik berwarna mengikuti ujungnya.
    beams.current.forEach((g, i) => {
      const a = t * (0.7 + i * 0.25) + i * 2.1;
      g.rotation.set(Math.sin(a) * 0.55, 0, Math.cos(a * 0.8) * 0.5);
      const l = lights.current[i];
      if (l) l.position.set(g.position.x - Math.cos(a * 0.8) * 0.5 * 3.4, 0.8, g.position.z + Math.sin(a) * 0.55 * 3.4);
    });
    if (ball.current) ball.current.rotation.y += dt * 1.2;
    if (screen.current) screen.current.color.copy(col.setHSL((t * 0.15) % 1, 0.85, 0.6));
    const m = confetti.current;
    if (m) {
      bits.forEach((b, i) => {
        b.y -= b.v * dt;
        if (b.y < 0.02) b.y = 3.6;
        tmp.position.set(b.x + Math.sin(t * 1.3 + i) * 0.15, b.y, b.z);
        tmp.rotation.set(t * b.spin, t * b.spin * 0.7, 0);
        tmp.updateMatrix();
        m.setMatrixAt(i, tmp.matrix);
      });
      m.instanceMatrix.needsUpdate = true;
    }
  });

  const w = (FLOOR.x1 - FLOOR.x0) / FLOOR.cols;
  const d = (FLOOR.z1 - FLOOR.z0) / FLOOR.rows;
  const beamAt: [number, number][] = [
    [4.5, -6.5],
    [8, -8],
    [11.5, -6.5],
  ];
  return (
    <group>
      {mats.tiles.map((mat, i) => (
        <mesh
          key={i}
          ref={(el) => {
            if (el) tiles.current[i] = el;
          }}
          geometry={geo.tile}
          material={mat}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[FLOOR.x0 + w * ((i % FLOOR.cols) + 0.5), 0.015, FLOOR.z0 + d * (Math.floor(i / FLOOR.cols) + 0.5)]}
        />
      ))}
      {beamAt.map(([x, z], i) => (
        <group
          key={i}
          position={[x, 3.7, z]}
          ref={(el) => {
            if (el) beams.current[i] = el;
          }}
        >
          <mesh geometry={geo.beam} material={mats.beams[i]} />
        </group>
      ))}
      {beamAt.map(([x, z], i) => (
        <pointLight
          key={i}
          ref={(el) => {
            if (el) lights.current[i] = el;
          }}
          position={[x, 0.8, z]}
          color={COLORS[i]}
          intensity={6}
          distance={4.5}
          decay={1.5}
        />
      ))}
      <mesh ref={ball} geometry={geo.ball} material={mats.ball} position={[8, 3.35, -9]} />
      {/* Layar presentasi: warna berganti pelan */}
      <mesh position={[8, 2.3, -13.71]}>
        <planeGeometry args={[4.9, 2.3]} />
        <meshBasicMaterial ref={screen} transparent opacity={0.85} />
      </mesh>
      <instancedMesh ref={confetti} args={[geo.confetti, mats.confetti, CONFETTI]} frustumCulled={false} />
    </group>
  );
}
