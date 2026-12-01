import "server-only";
import type { DataOrder } from "./dataset";
import type { ManualProof } from "./types";

/**
 * Mode demo (tanpa Supabase): order lama dari "Input order lama" disimpan di memori proses `next dev`, supaya
 * alur per tab (Verifikasi, Perlu dikirim, …) bisa dicoba lokal. Hilang saat server restart.
 */
export type DemoManualOrder = DataOrder & { proof: ManualProof | null };

const g = globalThis as typeof globalThis & { __soslayDemoManualOrders?: Map<string, DemoManualOrder> };
const store: Map<string, DemoManualOrder> = (g.__soslayDemoManualOrders ??= new Map());

export const demoManualOrders = (): Map<string, DemoManualOrder> => store;
