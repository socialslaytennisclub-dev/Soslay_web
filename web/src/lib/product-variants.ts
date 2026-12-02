/**
 * Sinkron varian produk (admin → product_variants) tanpa menghapus varian yang masih "sama barangnya". Varian yang
 * dihapus ikut menghapus keranjang member (cascade) dan memutus order_items.variant_id (stok order batal tidak kembali),
 * jadi baris lama dipakai ulang sebisa mungkin — termasuk saat T-Shirt berganti dari satu Fit ke beberapa Fit
 * ({"size":"M"} → {"fit":"Oversized Fit","size":"M"}) dan sebaliknya.
 */
export type VariantRow = { sku: string; options: Record<string, string>; stock: number };
export type ExistingVariant = { id: string; sku: string; options: Record<string, string> | null };

const key = (options: Record<string, string>) => JSON.stringify(Object.entries(options).sort(([a], [b]) => a.localeCompare(b)));
const withoutFit = (options: Record<string, string>) => key(Object.fromEntries(Object.entries(options).filter(([k]) => k !== "fit")));

/**
 * Pasangkan varian yang diinginkan dengan baris lama: (1) opsi sama persis, (2) SKU sama, (3) opsi sama kecuali Fit —
 * yang Fit-nya sama dengan `preferFit` (Fit yang tersisa saat kembali ke satu Fit) didahulukan. `wanted` diurutkan
 * dengan Fit pertama lebih dulu, jadi {"size":"M"} lama dipakai untuk Fit pertama.
 */
export function planVariantSync<T extends VariantRow>(existing: ExistingVariant[], wanted: T[], preferFit = "") {
  const free = new Map(existing.map((e) => [e.id, { ...e, options: e.options ?? {} }]));
  const match = new Map<number, string>();
  const claim = (i: number, find: (e: { id: string; sku: string; options: Record<string, string> }) => boolean, prefer?: (e: { options: Record<string, string> }) => boolean) => {
    if (match.has(i)) return;
    const candidates = [...free.values()].filter(find);
    const pick = candidates.find((e) => prefer?.(e)) ?? candidates[0];
    if (!pick) return;
    match.set(i, pick.id);
    free.delete(pick.id);
  };
  wanted.forEach((w, i) => claim(i, (e) => key(e.options) === key(w.options)));
  wanted.forEach((w, i) => claim(i, (e) => e.sku === w.sku));
  wanted.forEach((w, i) =>
    claim(
      i,
      (e) => withoutFit(e.options) === withoutFit(w.options),
      (e) => (e.options.fit ?? "") === (w.options.fit ?? preferFit),
    ),
  );
  return {
    updates: wanted.flatMap((w, i) => (match.has(i) ? [{ id: match.get(i)!, row: w }] : [])),
    inserts: wanted.filter((_, i) => !match.has(i)),
    deletes: [...free.keys()],
  };
}
