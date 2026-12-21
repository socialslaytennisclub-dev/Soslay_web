import type { ProductOptionGroup } from "@/content/products";

/** Stok satu varian produk di database (product_variants), mis. {"fit":"Oversize","size":"L"} → 0. */
export type VariantStock = { options: Record<string, string>; stock: number };


/**
 * Varian yang dipakai checkout untuk pilihan lengkap ini — sama dengan RPC place_shop_order_for: opsi varian
 * termuat di pilihan, ambil yang paling spesifik. undefined = tidak ada varian yang cocok.
 */
export function variantFor(variants: VariantStock[], selection: Record<string, string>): VariantStock | undefined {
  let best: VariantStock | undefined;
  for (const v of variants) {
    const size = Object.keys(v.options).length;
    if (Object.entries(v.options).every(([k, value]) => selection[k] === value) && (!best || size > Object.keys(best.options).length)) best = v;
  }
  return best;
}

/**
 * Grup pilihan dengan nilai yang habis ditandai `soldOut`: nilai grup yang diatur per varian, tanpa varian berstok
 * yang cocok dengan pilihan di grup SEBELUMNYA (urutan tampil: Fit → Warna → Ukuran). Mis. ukuran L habis untuk Fit
 * Oversize; Fit tidak ikut habis hanya karena ukuran yang sudah dipilih — ganti Fit lalu ukurannya dikosongkan
 * (selectOption). Tanpa data varian (konten statis / mode demo) atau grup yang tidak diatur per varian (atribut
 * tetap) → tidak ada yang ditandai.
 */
export function markSoldOut(groups: ProductOptionGroup[], variants: VariantStock[] | undefined, selection: Record<string, string | undefined>): ProductOptionGroup[] {
  if (!variants?.length) return groups;
  return groups.map((g, i) => {
    if (!variants.some((v) => g.key in v.options)) return g;
    const prior = groups.slice(0, i).map((p) => p.key).filter((k) => selection[k] !== undefined);
    const fits = (v: VariantStock) => prior.every((k) => v.options[k] === undefined || v.options[k] === selection[k]);
    const inStock = (value: string) => variants.some((v) => v.stock > 0 && (v.options[g.key] ?? value) === value && fits(v));
    return { ...g, values: g.values.map((value) => (inStock(value.value) ? value : { ...value, soldOut: true })) };
  });
}

/**
 * Pembeli memilih `value` di grup `key`: pilihan grup sesudahnya yang jadi habis karenanya (mis. ukuran L setelah
 * Fit diganti) dikosongkan, supaya dipilih ulang.
 */
export function selectOption(groups: ProductOptionGroup[], variants: VariantStock[] | undefined, selection: Record<string, string>, key: string, value: string): Record<string, string> {
  const next = { ...selection, [key]: value };
  const soldOut = markSoldOut(groups, variants, next).filter((g) => g.key !== key && g.values.some((v) => v.soldOut && v.value === next[g.key]));
  for (const g of soldOut) delete next[g.key];
  return next;
}
