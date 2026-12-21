import "server-only";
import { cache } from "react";
import {
  productDetails as contentDetails,
  products as contentProducts,
  type Product,
  type ProductCategory,
  type ProductDetail,
  type ProductOptionGroup,
} from "@/content/products";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabasePublicClient } from "@/lib/supabase/public";
import { sortFits, TSHIRT_CATEGORY } from "@/lib/product-fit";

/**
 * Katalog Shop untuk website. Dengan Supabase: produk berstatus "active" yang dikelola di
 * admin (harga, stok varian, foto, deskripsi). Pilihan varian kaya (type/warna) dari konten
 * statis tetap dipakai bila ada; produk baru memakai varian dari database.
 */

export type ShopCatalog = { products: Product[]; details: Record<string, ProductDetail> };

type Row = {
  slug: string;
  sku: string;
  name: string;
  subtitle: string | null;
  category: ProductCategory;
  price: number;
  compare_at_price: number | null;
  description: string | null;
  details: string[];
  material: string | null;
  is_featured: boolean;
  show_size_guide: boolean;
  /** Atribut tetap, mis. {"fit":"Relaxed Fit","color":"Washed Black"}. */
  attributes: Record<string, string> | null;
  /** Foto kartu Shop (mockup); null → foto galeri pertama. */
  card_image: string | null;
  product_images: { path: string; alt: string; position: string | null; sort_order: number }[];
  product_variants: { options: Record<string, string>; stock: number }[];
};

const OPTION_LABEL: Record<string, string> = { size: "Select Size", grip: "Select Grip", type: "Select Type", color: "Select Color", fit: "Select Fit" };

/** Warna atribut → swatch (Figma: "Select Color · Washed Black"). Nama lain tampil sebagai chip. */
const COLOR_HEX: Record<string, string> = { white: "#FFFFFF", black: "#1C1C1C", "washed black": "#5F5F5F", navy: "#0A084A", lime: "#CAF100", cream: "#EFE6D2" };

/** Urutan grup di halaman produk (Figma: Fit → Color → Size). JSONB tidak menjaga urutan kunci. */
const OPTION_ORDER = ["type", "fit", "color", "size", "grip"];
const optionRank = (key: string) => (OPTION_ORDER.includes(key) ? OPTION_ORDER.indexOf(key) : OPTION_ORDER.length);
const SIZE_ORDER = ["XS", "S", "M", "L", "XL", "XXL", "XXXL"];

/** Grup pilihan dari atribut produk (satu nilai) + varian database (mis. {"size":"L"}) — satu grup per kunci. */
function optionsFromVariants(variants: Row["product_variants"], attributes: Row["attributes"]): ProductOptionGroup[] {
  const groups = new Map<string, Set<string>>();
  for (const [key, value] of Object.entries(attributes ?? {})) if (value) groups.set(key, new Set([value]));
  for (const v of variants) for (const [key, value] of Object.entries(v.options ?? {})) groups.set(key, (groups.get(key) ?? new Set()).add(value));
  return [...groups]
    .sort(([a], [b]) => optionRank(a) - optionRank(b))
    .map(([key, values]) => ({
      key,
      label: OPTION_LABEL[key] ?? `Select ${key}`,
      values: (key === "fit" ? sortFits([...values]) : [...values])
        .sort((a, b) => (key === "size" ? SIZE_ORDER.indexOf(a) - SIZE_ORDER.indexOf(b) : 0))
        .map((value) => ({ value, label: value, hex: key === "color" ? COLOR_HEX[value.toLowerCase()] : undefined })),
    }));
}

/**
 * Pilihan di halaman produk. Produk dengan pilihan bawaan konten: konten tetap dipakai, ditambah atribut tetap dari
 * admin (Fit/Warna) yang belum ada di konten. Produk dengan varian per Fit (T-Shirt beberapa Fit): grup dari database
 * menang, grup konten yang tidak ada di database tetap ikut. Grup konten "type" T-Shirt (Oversize/Regular) sama dengan
 * Fit → dilewati begitu Fit diatur dari admin, supaya tidak ada dua pilihan fit.
 */
function productOptions(p: Row, contentOptions: ProductOptionGroup[] | undefined): ProductOptionGroup[] {
  const hasFitVariants = p.product_variants.some((v) => v.options?.fit);
  const fromDb = optionsFromVariants(hasFitVariants ? p.product_variants : [], p.attributes);
  if (!contentOptions) return hasFitVariants ? fromDb : optionsFromVariants(p.product_variants, p.attributes);
  if (p.category === TSHIRT_CATEGORY && fromDb.some((g) => g.key === "fit")) contentOptions = contentOptions.filter((g) => g.key !== "type");
  const merged = hasFitVariants
    ? [...fromDb, ...contentOptions.filter((g) => !fromDb.some((d) => d.key === g.key))]
    : [...contentOptions, ...fromDb.filter((d) => !contentOptions.some((g) => g.key === d.key))];
  return merged.sort((a, b) => optionRank(a.key) - optionRank(b.key));
}

export const getShopCatalog = cache(async (): Promise<ShopCatalog> => {
  const fallback = { products: contentProducts, details: contentDetails };
  if (!isSupabaseConfigured) return fallback;

  const { data, error } = await createSupabasePublicClient()
    .from("products")
    .select("slug, sku, name, subtitle, category, price, compare_at_price, description, details, material, is_featured, show_size_guide, attributes, card_image, product_images(path, alt, position, sort_order), product_variants(options, stock)")
    .eq("status", "active")
    .order("sort_order");
  if (error || !data) {
    console.error("[products] gagal memuat dari Supabase:", error?.message);
    return fallback;
  }

  const products: Product[] = [];
  const details: Record<string, ProductDetail> = {};
  for (const p of data as unknown as Row[]) {
    const images = [...p.product_images].sort((a, b) => a.sort_order - b.sort_order);
    const content = contentProducts.find((c) => c.slug === p.slug);
    const contentDetail = contentDetails[p.slug];
    const cover = images[0];
    products.push({
      slug: p.slug,
      sku: p.sku,
      name: p.name,
      subtitle: p.subtitle ?? undefined,
      category: p.category,
      price: p.price,
      compareAtPrice: p.compare_at_price ?? undefined,
      image: p.card_image ?? cover?.path ?? content?.image ?? "/images/home/product-a-piece-of-bali.webp",
      imagePosition: p.card_image ? undefined : (cover?.position ?? content?.imagePosition),
      featured: p.is_featured,
      stock: p.product_variants.reduce((sum, v) => sum + v.stock, 0),
    });
    details[p.slug] = {
      description: p.description ?? contentDetail?.description ?? "",
      details: p.details?.length ? p.details : (contentDetail?.details ?? []),
      material: p.material ?? contentDetail?.material ?? "",
      options: productOptions(p, contentDetail?.options),
      gallery: images.length ? images.map((i) => ({ src: i.path, alt: i.alt || p.name, position: i.position ?? undefined })) : (contentDetail?.gallery ?? []),
      sizeGuide: p.show_size_guide,
      variants: p.product_variants.map((v) => ({ options: v.options ?? {}, stock: v.stock })),
    };
  }
  return { products, details };
});
