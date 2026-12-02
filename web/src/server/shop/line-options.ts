import "server-only";
import { getShopCatalog } from "@/server/public/products";
import type { CheckoutLine } from "./types";

/**
 * Item keranjang yang belum memilih grup pilihan yang sekarang wajib (mis. Fit setelah T-Shirt diberi dua Fit dari
 * admin, sementara keranjang tamu di localStorage masih {"size":"M"}) → pesan minta pilih ulang, bukan galat RPC
 * "Produk tidak tersedia lagi". null = semua item lengkap.
 */
export async function missingChoice(lines: CheckoutLine[]): Promise<string | null> {
  const { products, details } = await getShopCatalog();
  for (const line of lines) {
    const group = details[line.slug]?.options.find((g) => g.values.length > 1 && !line.options?.[g.key]);
    if (!group) continue;
    const name = products.find((p) => p.slug === line.slug)?.name ?? line.slug;
    const choice = group.label.replace(/^Select\s+/i, "");
    return `Pilih ${choice} untuk ${name} lagi: hapus dari keranjang, lalu tambahkan ulang dari halaman produknya.`;
  }
  return null;
}
