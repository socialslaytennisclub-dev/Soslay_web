import type { ProductForm } from "@/server/admin/types";

/** Kategori T-Shirt: Fit dipilih dari daftar tetap (editor produk + validasi simpan). */
export const TSHIRT_CATEGORY = "apparel" satisfies ProductForm["category"];

export const TSHIRT_FITS = ["Oversized Fit", "Regular Fit"] as const;

/** Ejaan baku pilihan Fit T-Shirt ("oversized fit " → "Oversized Fit"); null kalau bukan salah satu pilihan. */
export const canonicalTshirtFit = (value: string): string | null => {
  const v = value.trim().toLowerCase();
  return TSHIRT_FITS.find((f) => f.toLowerCase() === v) ?? null;
};
