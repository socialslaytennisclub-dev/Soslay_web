import type { ProductOptionGroup } from "@/content/products";

/** Stok satu varian produk di database (product_variants), mis. {"fit":"Oversize","size":"L"} → 0. */
export type VariantStock = { options: Record<string, string>; stock: number };

const fits = (v: VariantStock, selection: Record<string, string | undefined>, skip?: string) =>
  Object.entries(v.options).every(([k, value]) => k === skip || selection[k] === undefined || selection[k] === value);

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
 * yang cocok dengan pilihan lain yang sudah dipilih (mis. ukuran L habis untuk Fit Oversize). Tanpa data varian
 * (konten statis / mode demo) atau grup yang tidak diatur per varian (atribut tetap) → tidak ada yang ditandai.
 */
export function markSoldOut(groups: ProductOptionGroup[], variants: VariantStock[] | undefined, selection: Record<string, string | undefined>): ProductOptionGroup[] {
  if (!variants?.length) return groups;
  return groups.map((g) => {
    if (!variants.some((v) => g.key in v.options)) return g;
    const inStock = (value: string) => variants.some((v) => v.stock > 0 && (v.options[g.key] ?? value) === value && fits(v, selection, g.key));
    return { ...g, values: g.values.map((value) => (inStock(value.value) ? value : { ...value, soldOut: true })) };
  });
}

/**
 * Pembeli memilih `value` di grup `key`: pilihan grup lain yang jadi habis karenanya (mis. ukuran L setelah Fit
 * diganti) dikosongkan, supaya dipilih ulang.
 */
export function selectOption(groups: ProductOptionGroup[], variants: VariantStock[] | undefined, selection: Record<string, string>, key: string, value: string): Record<string, string> {
  const next = { ...selection, [key]: value };
  const soldOut = markSoldOut(groups, variants, next).filter((g) => g.key !== key && g.values.some((v) => v.soldOut && v.value === next[g.key]));
  for (const g of soldOut) delete next[g.key];
  return next;
}
