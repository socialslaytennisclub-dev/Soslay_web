import type { RoomId } from "@/lib/office/types";

/**
 * Keadaan bersama scene 3D ↔ lapisan HTML (label, gelembung, tombol) tanpa render ulang React:
 * scene menulis posisi karakter tiap frame, lalu memproyeksikan semua overlay ke layar.
 */

export type Anchor = { kind: "agent"; id: string; dy: number; foot?: boolean } | { kind: "point"; x: number; y: number; z: number; room: RoomId | "outside" };

type Overlay = { el: HTMLElement; anchor: Anchor };

export type OfficeStore = {
  /** Posisi kaki karakter (x, z) & ruangan tempatnya sekarang. */
  agents: Map<string, { x: number; y: number; z: number; visible: boolean; room: string; seated: boolean; walking?: boolean; ux?: number; uz?: number }>;
  overlays: Map<string, Overlay>;
  register: (key: string, anchor: Anchor) => (el: HTMLElement | null) => void;
};

export function createStore(): OfficeStore {
  const overlays = new Map<string, Overlay>();
  return {
    agents: new Map(),
    overlays,
    register: (key, anchor) => (el) => {
      if (el) overlays.set(key, { el, anchor });
      else overlays.delete(key);
    },
  };
}
