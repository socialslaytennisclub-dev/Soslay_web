import type { OrderStage } from "@/lib/checkout";
import type { OrderStatus, OrdersTab, PaymentStatus } from "@/server/admin/types";

/**
 * "Input order lama" (Admin Orders): tahap awal order lama mengikuti tab yang sedang dibuka. Sama dengan pemetaan di
 * RPC admin_record_manual_order (migrasi 20261201000000) — ubah keduanya bersamaan.
 */
export type ManualOrderStatus = Exclude<OrderStage, "reupload" | "ready_pickup">;

export const MANUAL_ORDER_STATUS: Record<
  ManualOrderStatus,
  { label: string; tab: Exclude<OrdersTab, "all">; status: OrderStatus; payment: PaymentStatus; dateLabel: string; note: string }
> = {
  awaiting_payment: { label: "Menunggu bayar", tab: "awaiting", status: "pending", payment: "pending", dateLabel: "Tanggal order", note: "Belum dibayar — tandai lunas dari panel order setelah dana masuk." },
  awaiting_verification: { label: "Perlu verifikasi", tab: "verify", status: "pending", payment: "pending", dateLabel: "Tanggal transfer", note: "Sudah transfer, dana belum dicek — setujui atau tolak dari panel order." },
  processing: { label: "Perlu dikirim", tab: "to_process", status: "processing", payment: "paid", dateLabel: "Tanggal bayar", note: "Lunas, barang belum dikirim." },
  shipped: { label: "Dikirim", tab: "shipped", status: "shipped", payment: "paid", dateLabel: "Tanggal bayar", note: "Lunas & sedang dikirim." },
  completed: { label: "Selesai", tab: "completed", status: "completed", payment: "paid", dateLabel: "Tanggal bayar", note: "Lunas & sudah diterima pembeli." },
  cancelled: { label: "Dibatalkan", tab: "cancelled", status: "cancelled", payment: "failed", dateLabel: "Tanggal order", note: "Batal sebelum dibayar." },
};

export const MANUAL_ORDER_STATUSES = Object.keys(MANUAL_ORDER_STATUS) as ManualOrderStatus[];

/** Tab asal → tahap awal form. Dari tab Semua: Selesai & Lunas (perilaku lama). */
export const manualStatusForTab = (tab: OrdersTab | undefined): ManualOrderStatus =>
  MANUAL_ORDER_STATUSES.find((s) => MANUAL_ORDER_STATUS[s].tab === tab) ?? "completed";

export const isManualOrderStatus = (value: unknown): value is ManualOrderStatus => typeof value === "string" && value in MANUAL_ORDER_STATUS;
