"use client";

import { useMemo, useState } from "react";
import { productPage, type ProductOptionGroup } from "@/content/products";
import { markSoldOut, selectOption, type VariantStock } from "@/lib/variant-stock";

/**
 * Pilihan varian (halaman produk & Order Now): grup dengan satu pilihan (mis. Fit "Relaxed Fit") langsung terpilih,
 * nilai yang stoknya habis ditandai "Habis" dan tidak bisa dipilih, pilihan sesudahnya yang jadi habis dikosongkan.
 * Stok yang berubah setelah halaman dibuka tetap ditolak RPC pesanan saat checkout.
 */
export function useVariantSelection(baseOptions: ProductOptionGroup[], variants: VariantStock[] | undefined) {
  const [selection, setSelection] = useState<Record<string, string>>(() =>
    Object.fromEntries(baseOptions.filter((g) => g.values.length === 1).map((g) => [g.key, g.values[0].value])),
  );
  const options = useMemo(() => markSoldOut(baseOptions, variants, selection), [baseOptions, variants, selection]);
  const select = (key: string, value: string) => setSelection((current) => selectOption(baseOptions, variants, current, key, value));
  /** Grup yang belum dipilih → pesan per grup ("Select Size first."). Kosong = lengkap. */
  const missing = (): Record<string, string> => Object.fromEntries(options.filter((g) => !selection[g.key]).map((g) => [g.key, productPage.chooseFirst(g.label)]));
  return { options, selection, select, missing };
}
