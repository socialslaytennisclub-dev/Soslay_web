import * as THREE from "three";

/** Geometri dasar bersama (ukuran satuan, diskalakan per mesh) supaya ratusan mesh hemat memori. */
export const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  /** Radius 1, tinggi total 3 (skala y × 3 = tinggi). */
  capsule: new THREE.CapsuleGeometry(1, 1, 6, 14),
  sphere: new THREE.SphereGeometry(1, 24, 16),
  cylinder: new THREE.CylinderGeometry(1, 1, 1, 24),
  cone: new THREE.ConeGeometry(1, 1, 18),
  torus: new THREE.TorusGeometry(1, 0.12, 8, 24),
  plane: new THREE.PlaneGeometry(1, 1),
  /** Setengah cincin (lengkung senyum / kelopak), di bidang XY. */
  arc: new THREE.TorusGeometry(1, 0.16, 8, 20, Math.PI),
  /** Setengah lingkaran bawah (mulut terbuka), menghadap +Z. */
  halfDisc: new THREE.CircleGeometry(1, 20, Math.PI, Math.PI),
};
