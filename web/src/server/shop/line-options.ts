import "server-only";
import { variantLabel } from "@/lib/checkout";
import { variantFor } from "@/lib/variant-stock";
import { getShopCatalog } from "@/server/public/products";
import type { CheckoutLine } from "./types";

/**
 * Cek item keranjang sebelum pesanan dibuat → pesan jelas, bukan galat RPC. null = semua item bisa dipesan.
 *  · Grup pilihan yang sekarang wajib belum dipilih (mis. Fit setelah T-Shirt diberi dua Fit dari admin, sementara
 *    keranjang tamu di localStorage masih {"size":"M"}) → minta pilih ulang.
 *  · Varian stoknya habis / kurang (mis. ukuran jadi 0 saat pembeli masih di halaman atau checkout). RPC pesanan
 *    tetap mengecek ulang stok saat menyimpan.
 */
export async function lineProblem(lines: CheckoutLine[]): Promise<string | null> {
  const { products, details } = await getShopCatalog();
  for (const line of lines) {
    const detail = details[line.slug];
    const name = products.find((p) => p.slug === line.slug)?.name ?? line.slug;
    const group = detail?.options.find((g) => g.values.length > 1 && !line.options?.[g.key]);
    if (group) {
      const choice = group.label.replace(/^Select\s+/i, "");
      return `Pilih ${choice} untuk ${name} lagi: hapus dari keranjang, lalu tambahkan ulang dari halaman produknya.`;
    }
    const variant = detail?.variants && variantFor(detail.variants, line.options ?? {});
    if (variant && variant.stock < line.quantity) {
      const label = variantLabel(line.slug, line.options ?? {});
      const item = `${name}${label ? ` (${label})` : ""}`;
      return variant.stock > 0 ? `Stok ${item} tinggal ${variant.stock}.` : `Stok ${item} sudah habis: hapus dari keranjang, lalu pilih ukuran atau varian lain.`;
    }
  }
  return null;
}
