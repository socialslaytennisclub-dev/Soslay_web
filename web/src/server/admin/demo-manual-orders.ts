import "server-only";
import { orderStage } from "@/lib/checkout";
import { getShopCatalog } from "@/server/public/products";
import type { MyOrder } from "@/server/shop/types";
import type { DataOrder } from "./dataset";
import type { ManualProof } from "./types";

/**
 * Mode demo (tanpa Supabase): order lama dari "Input order lama" disimpan di memori proses `next dev`, supaya
 * alur per tab (Verifikasi, Perlu dikirim, …) bisa dicoba lokal. Hilang saat server restart.
 */
export type DemoManualOrder = DataOrder & {
  proof: ManualProof | null;
  paidAt?: string;
  shippedAt?: string;
  completedAt?: string;
  cancelledAt?: string;
  cancelReason?: string;
};

const g = globalThis as typeof globalThis & { __soslayDemoManualOrders?: Map<string, DemoManualOrder> };
const store: Map<string, DemoManualOrder> = (g.__soslayDemoManualOrders ??= new Map());

export const demoManualOrders = (): Map<string, DemoManualOrder> => store;

/**
 * Mode demo: order lama yang sudah lunas → tampilan "Pesanan saya" (sama dengan aturan live: order lama tampil ke
 * member setelah lunas). `code` → hanya order itu. Demo hanya punya satu member dan pencarian member di form tidak jalan tanpa Supabase (order
 * lama demo selalu tercatat sebagai tamu), jadi semua order lama lunas ikut tampil — supaya alurnya bisa dicek lokal.
 */
export async function demoManualMyOrders(code?: string): Promise<MyOrder[]> {
  const paid = (code ? [store.get(code)] : [...store.values()]).filter((o): o is DemoManualOrder => o?.payment === "paid");
  if (!paid.length) return [];
  const { products } = await getShopCatalog();
  const byName = new Map(products.map((p) => [p.name, p]));
  // Order lama tanpa opsi pengiriman → "jnt" sebagai bawaan, sama dengan toMyOrder.
  const method = "jnt";
  return paid.map((o) => {
    const d = o.detail!;
    return {
      code: o.code,
      placedAt: o.placedAt.toISOString(),
      stage: orderStage({ status: o.status, payment: o.payment, hasPendingProof: false, rejections: 0, method }),
      method,
      items: o.items.map((i) => ({ name: i.name, variant: i.variant, image: byName.get(i.name)?.image ?? "", price: i.price, quantity: i.quantity })),
      subtotal: d.subtotal,
      shippingFee: d.shippingFee,
      uniqueCode: 0,
      total: d.grandTotal,
      payDeadline: null,
      recipient: { name: o.buyer?.name ?? "", phone: o.buyer?.phone ?? "", address: d.address, city: "", postalCode: "" },
      distanceKm: null,
      pin: null,
      bank: null,
      weightGrams: null,
      courier: d.courier,
      trackingNumber: d.trackingNumber,
      trackingUrl: null,
      pickup: null,
      proofs: [],
      rejections: 0,
      pointsAwarded: 0,
      paidAt: o.paidAt ?? null,
      shippedAt: o.shippedAt ?? null,
      completedAt: o.completedAt ?? null,
      cancelledAt: o.cancelledAt ?? null,
      cancelReason: o.cancelReason ?? null,
      offline: true,
      paymentMethod: d.paymentMethod,
    };
  });
}
