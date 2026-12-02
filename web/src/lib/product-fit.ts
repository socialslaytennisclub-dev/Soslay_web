import type { ProductForm } from "@/server/admin/types";

/** Kategori T-Shirt: Fit dipilih dari daftar tetap (editor produk + validasi simpan). */
export const TSHIRT_CATEGORY = "apparel" satisfies ProductForm["category"];

export const TSHIRT_FITS = ["Oversized Fit", "Regular Fit"] as const;

/** Ejaan baku pilihan Fit T-Shirt ("oversized fit " → "Oversized Fit"); null kalau bukan salah satu pilihan. */
export const canonicalTshirtFit = (value: string): string | null => {
  const v = value.trim().toLowerCase();
  return TSHIRT_FITS.find((f) => f.toLowerCase() === v) ?? null;
};

/** Urutan tampil Fit: pilihan baku dulu (Oversized → Regular), lalu Fit lama sesuai urutan asal. */
export const sortFits = (fits: string[]): string[] => {
  const rank = (f: string) => {
    const i = TSHIRT_FITS.findIndex((t) => t === f);
    return i < 0 ? TSHIRT_FITS.length : i;
  };
  return [...fits].sort((a, b) => rank(a) - rank(b));
};

/** T-Shirt dengan lebih dari satu Fit → varian = Fit × pilihan (stok per kombinasi). */
export const hasFitVariants = (p: Pick<ProductForm, "category" | "fits">): boolean => p.category === TSHIRT_CATEGORY && p.fits.length > 1;

/** Potongan SKU varian untuk Fit: "Oversized Fit" → "OVERSIZED". */
export const fitSkuPart = (fit: string): string =>
  fit
    .replace(/\s*fit$/i, "")
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .toUpperCase() || "FIT";

/** Label varian untuk daftar (Orders → Input order lama): "M · Oversized Fit". */
export const variantLabels = (p: Pick<ProductForm, "category" | "fits" | "optionKey" | "variants">): string[] => {
  if (hasFitVariants(p)) return p.variants.flatMap((v) => p.fits.map((fit) => (p.optionKey ? `${v.value} · ${fit}` : fit)));
  return p.optionKey ? p.variants.map((v) => v.value) : [];
};
