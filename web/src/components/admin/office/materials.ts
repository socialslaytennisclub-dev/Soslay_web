import { createContext, useContext } from "react";
import * as THREE from "three";

/**
 * Material per ruangan: setiap ruangan (dan "outside") punya set material sendiri supaya bisa
 * diredupkan bersama saat ruangan lain difokus. Warna dasar disimpan, lalu dikali faktor redup.
 */

type Entry = { mat: THREE.MeshStandardMaterial; base: THREE.Color; baseEmissive: number };
type Scope = { entries: Entry[]; factor: number };

export class MaterialBank {
  scopes = new Map<string, Scope>();
  private cache = new Map<string, THREE.MeshStandardMaterial>();

  get(scope: string, color: string, opts: { opacity?: number; emissive?: string; emissiveIntensity?: number; roughness?: number; metalness?: number } = {}) {
    const key = `${scope}|${color}|${opts.opacity ?? 1}|${opts.emissive ?? ""}|${opts.emissiveIntensity ?? 0}|${opts.roughness ?? 0.8}|${opts.metalness ?? 0}`;
    let mat = this.cache.get(key);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        color,
        roughness: opts.roughness ?? 0.8,
        metalness: opts.metalness ?? 0,
        transparent: opts.opacity !== undefined && opts.opacity < 1,
        opacity: opts.opacity ?? 1,
        depthWrite: !(opts.opacity !== undefined && opts.opacity < 0.6),
        emissive: opts.emissive ? new THREE.Color(opts.emissive) : undefined,
        emissiveIntensity: opts.emissiveIntensity ?? 0,
      });
      this.cache.set(key, mat);
      let s = this.scopes.get(scope);
      if (!s) this.scopes.set(scope, (s = { entries: [], factor: 1 }));
      s.entries.push({ mat, base: mat.color.clone(), baseEmissive: mat.emissiveIntensity });
    }
    return mat;
  }

  /** Geser faktor redup tiap scope menuju target (1 = normal). */
  update(targetOf: (scope: string) => number, dt: number) {
    for (const [name, s] of this.scopes) {
      const target = targetOf(name);
      if (Math.abs(target - s.factor) < 0.002) continue;
      s.factor += (target - s.factor) * Math.min(1, dt * 5);
      for (const e of s.entries) {
        e.mat.color.copy(e.base).multiplyScalar(s.factor);
        e.mat.emissiveIntensity = e.baseEmissive * s.factor;
      }
    }
  }

  dispose() {
    for (const m of this.cache.values()) m.dispose();
  }
}

export const BankContext = createContext<MaterialBank | null>(null);
export const ScopeContext = createContext<string>("outside");

/** Pembuat material untuk ruangan saat ini. */
export function useMat() {
  const bank = useContext(BankContext)!;
  const scope = useContext(ScopeContext);
  return (color: string, opts?: Parameters<MaterialBank["get"]>[2]) => bank.get(scope, color, opts);
}
