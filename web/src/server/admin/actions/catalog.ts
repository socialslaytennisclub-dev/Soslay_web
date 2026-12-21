"use server";

import { slugify } from "@/lib/text";
import { redirect } from "next/navigation";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { discardUploads, uploadPublicImage } from "../../storage";
import { canonicalTshirtFit, fitSkuPart, hasFitVariants, TSHIRT_CATEGORY, TSHIRT_FITS } from "@/lib/product-fit";
import { planVariantSync, type ExistingVariant } from "@/lib/product-variants";
import { isKnownCity, isVenueSport, isVenueTimezone, VENUE_FACILITIES, VENUE_SURFACES } from "@/lib/venue-options";
import { monthKey } from "../time";
import type { ProductForm, VenueForm } from "../types";
import { audit, done, fail, PUBLIC_SESSION_PATHS, refreshPaths, requireEditor, type ActionResult } from "./common";

/** Simpan Products & Venues dari admin ke Supabase; website Shop / Venue ikut diperbarui. */

const isImagePath = (p: string) => /^(\/images\/|https:\/\/)/.test(p);

// ── Products ────────────────────────────────────────────────────────────────
function refreshShop(slug?: string) {
  refreshPaths("/shop", "/", ["/shop/[slug]", "page"], "/admin/products", ...(slug ? [`/admin/products/${slug}`] : []));
}

function validateProduct(p: ProductForm): string | null {
  if (!p.name.trim()) return "Nama produk wajib diisi.";
  if (!p.sku.trim()) return "SKU wajib diisi.";
  if (!["apparel", "socks", "pin", "figure", "racket", "accessory"].includes(p.category)) return "Kategori tidak dikenal.";
  if (p.subtitle.length > 80) return "Subjudul maksimal 80 karakter.";
  if (!Number.isInteger(p.price) || p.price < 0) return "Harga tidak valid.";
  if (p.compareAtPrice !== null && (!Number.isInteger(p.compareAtPrice) || p.compareAtPrice < p.price)) return "Harga coret harus lebih besar dari harga jual.";
  if (!["draft", "active", "archived"].includes(p.status)) return "Status tidak dikenal.";
  if (!p.variants.length) return "Minimal satu varian.";
  if (p.variants.some((v) => !v.value.trim() || !Number.isInteger(v.stock) || v.stock < 0)) return "Setiap varian butuh nama dan stok ≥ 0.";
  if (new Set(p.variants.map((v) => v.value.trim().toLowerCase())).size !== p.variants.length) return "Nama varian tidak boleh dobel.";
  if (hasFitVariants(p) && p.variants.some((v) => p.fits.some((f) => !Number.isInteger(v.fitStock?.[f]) || v.fitStock![f] < 0))) return "Isi stok ≥ 0 untuk setiap Fit.";
  if (p.images.some((i) => !isImagePath(i.path)) || (p.cardImage && !isImagePath(p.cardImage))) return "Path foto harus diawali /images/ atau https://.";
  return null;
}

type Supabase = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/** Fit yang sudah tersimpan untuk produk T-Shirt ini (atribut + varian); kosong untuk produk baru/bukan T-Shirt. */
async function storedTshirtFits(supabase: Supabase, id: string | null): Promise<Set<string> | { error: string }> {
  if (!id) return new Set();
  const { data, error } = await supabase.from("products").select("category, attributes, product_variants(options)").eq("id", id).maybeSingle();
  if (error) return { error: `Gagal membaca produk: ${error.message}` };
  if (data?.category !== TSHIRT_CATEGORY) return new Set();
  const fits = [
    (data.attributes as Record<string, string> | null)?.fit,
    ...((data.product_variants as { options: Record<string, string> }[] | null) ?? []).map((v) => v.options?.fit),
  ];
  return new Set(fits.filter((f): f is string => Boolean(f)).map((f) => f.trim()));
}

/**
 * Fit yang disimpan. Bukan T-Shirt: `fit` apa adanya (atribut). T-Shirt: `fits` dibakukan ke pilihan (beda huruf
 * besar/kecil diterima); Fit lama di luar pilihan hanya boleh kalau produk tersimpan sudah T-Shirt dengan Fit itu.
 * Satu Fit → atribut tetap; beberapa → varian per Fit (`variantFits` = [kunci di fitStock form, nilai tersimpan]).
 */
async function productFits(supabase: Supabase, input: ProductForm): Promise<{ attributeFit: string; variantFits: [string, string][] } | { error: string }> {
  if (input.category !== TSHIRT_CATEGORY) return { attributeFit: input.fit.trim(), variantFits: [] };
  const pairs: [string, string][] = [];
  let stored: Set<string> | undefined;
  for (const raw of input.fits) {
    const fit = raw.trim();
    if (!fit) continue;
    let value = canonicalTshirtFit(fit);
    if (!value) {
      if (!stored) {
        const result = await storedTshirtFits(supabase, input.id);
        if (!(result instanceof Set)) return result;
        stored = result;
      }
      if (!stored.has(fit)) return { error: `Fit T-Shirt harus ${TSHIRT_FITS.join(" atau ")}.` };
      value = fit;
    }
    if (!pairs.some(([, v]) => v === value)) pairs.push([raw, value]);
  }
  return pairs.length === 1 ? { attributeFit: pairs[0][1], variantFits: [] } : { attributeFit: "", variantFits: pairs };
}

export async function saveProduct(input: ProductForm): Promise<ActionResult> {
  const auth = await requireEditor("products");
  if ("error" in auth) return fail(auth.error);
  const invalid = validateProduct(input);
  if (invalid) return fail(invalid);

  const supabase = await createSupabaseServerClient();
  const fitResult = await productFits(supabase, input);
  if ("error" in fitResult) return fail(fitResult.error);
  const { attributeFit: fit, variantFits } = fitResult;
  const row = {
    name: input.name.trim(),
    subtitle: input.subtitle.trim() || null,
    sku: input.sku.trim().toUpperCase(),
    category: input.category,
    attributes: Object.fromEntries(
      Object.entries({ fit, color: input.color.trim() }).filter(([, value]) => value),
    ),
    price: input.price,
    compare_at_price: input.compareAtPrice,
    description: input.description.trim() || null,
    details: input.details.map((d) => d.trim()).filter(Boolean),
    material: input.material.trim() || null,
    status: input.status,
    is_featured: input.featured,
    show_size_guide: input.sizeGuide,
    card_image: input.cardImage.trim() || null,
  };

  let id = input.id;
  let slug = input.slug;
  if (id) {
    const { error } = await supabase.from("products").update(row).eq("id", id);
    if (error) return fail(error.code === "23505" ? "SKU sudah dipakai produk lain." : `Gagal menyimpan: ${error.message}`);
  } else {
    slug = `${slugify(input.name)}-${crypto.randomUUID().slice(0, 4)}`;
    const { data, error } = await supabase.from("products").insert({ ...row, slug }).select("id").single();
    if (error) return fail(error.code === "23505" ? "SKU sudah dipakai produk lain." : `Gagal membuat produk: ${error.message}`);
    id = data.id as string;
  }

  // Foto: ganti seluruh daftar (urutan = urutan di form, foto pertama = cover).
  await supabase.from("product_images").delete().eq("product_id", id);
  if (input.images.length) {
    const { error } = await supabase
      .from("product_images")
      .insert(input.images.map((img, i) => ({ product_id: id, path: img.path, alt: img.alt || input.name, position: img.position || null, sort_order: i })));
    if (error) return fail(`Produk tersimpan, tapi foto gagal: ${error.message}`);
  }

  // Varian: satu baris per pilihan (order lama menyimpan snapshot nama, aman).
  const key = input.optionKey.trim();
  const sku = row.sku;
  // T-Shirt beberapa Fit: satu varian per Fit × pilihan, mis. SOS-APP-010-OVERSIZED-M → {"fit":"Oversized Fit","size":"M"}.
  const wanted = input.variants.flatMap((v) => {
    const name = slugify(v.value).toUpperCase() || "DEFAULT";
    const options = key ? { [key]: v.value.trim() } : {};
    if (variantFits.length < 2) return [{ product_id: id, sku: `${sku}-${name}`, options, stock: v.stock }];
    return variantFits.map(([formFit, fit]) => ({
      product_id: id,
      sku: `${sku}-${fitSkuPart(fit)}${key ? `-${name}` : ""}`,
      options: { ...options, fit },
      stock: v.fitStock?.[formFit] ?? 0,
    }));
  });
  // Baris lama dipakai ulang (order pending tetap terhubung → stok kembali saat batal); hanya sisa yang dihapus.
  // Tanpa transaksi: kalau gagal di tengah, simpan ulang menyelesaikannya (loader menggabungkan sisa varian lama).
  const retry = "Simpan sekali lagi untuk menyelesaikan.";
  const { data: existing, error: existingError } = await supabase.from("product_variants").select("id, sku, options").eq("product_id", id);
  if (existingError) return fail(`Produk tersimpan, tapi varian gagal dibaca: ${existingError.message}`);
  const plan = planVariantSync((existing ?? []) as ExistingVariant[], wanted, fit);
  if (plan.deletes.length) {
    const { error } = await supabase.from("product_variants").delete().in("id", plan.deletes);
    if (error) return fail(`Produk tersimpan, tapi varian lama gagal dihapus: ${error.message}. ${retry}`);
  }
  for (const { id: variantId, row: w } of plan.updates) {
    const { error } = await supabase.from("product_variants").update({ sku: w.sku, options: w.options, stock: w.stock }).eq("id", variantId);
    if (error) return fail(`Produk tersimpan, tapi varian gagal: ${error.message}. ${retry}`);
  }
  if (plan.inserts.length) {
    const { error } = await supabase.from("product_variants").insert(plan.inserts);
    if (error) return fail(`Produk tersimpan, tapi varian gagal: ${error.message}. ${retry}`);
  }

  await audit(auth.userId, `${input.id ? "mengubah" : "menambah"} produk ${row.name}`, "product", id);
  refreshShop(slug);
  if (!input.id) redirect(`/admin/products/${slug}?saved=1`);
  return done(input.status === "active" ? "Produk tersimpan dan tampil di Shop." : "Produk tersimpan (tidak tampil di Shop).");
}

/** Tampil/sembunyi di Shop (switch di tabel Products). */
export async function setProductVisible(slug: string, visible: boolean): Promise<ActionResult> {
  const auth = await requireEditor("products");
  if ("error" in auth) return fail(auth.error);
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.from("products").update({ status: visible ? "active" : "draft" }).eq("slug", slug).select("id, name");
  if (error || !data?.length) return fail(`Gagal mengubah: ${error?.message ?? "produk tidak ditemukan"}`);
  await audit(auth.userId, `${visible ? "menampilkan" : "menyembunyikan"} produk ${data[0].name}`, "product", data[0].id);
  refreshShop(slug);
  return done(visible ? `${data[0].name} tampil di Shop.` : `${data[0].name} disembunyikan dari Shop.`);
}

export async function deleteProduct(id: string): Promise<ActionResult> {
  const auth = await requireEditor("products");
  if ("error" in auth) return fail(auth.error);
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.from("products").delete().eq("id", id).select("name, slug");
  if (error || !data?.length) return fail(`Gagal menghapus: ${error?.message ?? "produk tidak ditemukan"}`);
  await audit(auth.userId, `menghapus produk ${data[0].name}`, "product", id);
  refreshShop(data[0].slug);
  redirect("/admin/products?deleted=1");
}

// ── Venues ──────────────────────────────────────────────────────────────────
/** Card venue di Participant Guide (/venue/[slug]/guide) juga dari master → ikut disegarkan. */
function refreshVenues(slug?: string) {
  refreshPaths("/venue", ["/venue/kota/[city]", "page"], ...PUBLIC_SESSION_PATHS, ["/venue/[slug]/guide", "page"], "/admin/venues", ...(slug ? [`/admin/venues/${slug}`] : []));
}

function validateVenue(v: VenueForm): string | null {
  if (!v.name.trim()) return "Nama venue wajib diisi.";
  if (!isKnownCity(v.city)) return "Pilih kota dari daftar.";
  if (!isVenueTimezone(v.timezone)) return "Pilih zona waktu.";
  if (!isVenueSport(v.sport)) return "Pilih tipe olahraga.";
  if (!v.type.trim()) return "Pilih tipe court.";
  if (v.courtColor.trim().length > 60) return "Warna court maksimal 60 karakter.";
  if (!v.address.trim()) return "Alamat lengkap wajib diisi.";
  if (!v.mapsUrl.trim()) return "Link Google Maps wajib diisi.";
  if (!(VENUE_SURFACES as readonly string[]).includes(v.surface)) return "Pilih permukaan lapangan.";
  if (v.facilities.some((f) => !(VENUE_FACILITIES as readonly string[]).includes(f))) return "Fasilitas tidak valid.";
  if (v.coverPath && !isImagePath(v.coverPath)) return "Path foto cover harus diawali /images/ atau https://.";
  if (v.heroPath && !isImagePath(v.heroPath)) return "Path foto hero harus diawali /images/ atau https://.";
  if (v.mapsUrl && !/^https:\/\//.test(v.mapsUrl)) return "Link Maps harus https://.";
  if (!v.courts.length) return "Minimal satu lapangan.";
  if (v.courts.some((c) => !c.trim())) return "Isi nama semua lapangan.";
  if (new Set(v.courts.map((c) => c.trim().toLowerCase())).size !== v.courts.length) return "Nama lapangan tidak boleh sama.";
  return null;
}

export async function saveVenue(form: VenueForm): Promise<ActionResult> {
  const auth = await requireEditor("venues");
  if ("error" in auth) return fail(auth.error);
  // Tab admin yang dibuka sebelum fitur tipe olahraga tidak mengirim `sport` → anggap tennis.
  const input = { ...form, sport: form.sport ?? "tennis" };
  const invalid = validateVenue(input);
  if (invalid) return fail(invalid);

  const supabase = await createSupabaseServerClient();
  const row = {
    name: input.name.trim(),
    city: input.city,
    area: input.area.trim() || null,
    sport: input.sport,
    venue_type: input.type.trim() || null,
    address: input.address.trim() || null,
    maps_url: input.mapsUrl.trim() || null,
    landmark: input.landmark.trim() || null,
    timezone: input.timezone,
    surface: input.surface,
    facilities: input.facilities,
    court_color: input.courtColor.trim() || null,
    tagline: input.tagline.trim().replace(/\s*✦+$/, "") || null,
    description: input.description.trim() || null,
    cover_path: input.coverPath || null,
    hero_path: input.heroPath || null,
    courts: input.courts.map((c) => c.trim()).filter(Boolean),
    is_active: input.active,
    show_on_homepage: input.homepage,
  };

  const slug = input.id ? input.slug : slugify(input.name);
  const write = (values: Partial<typeof row>) =>
    input.id ? supabase.from("venues").update(values).eq("id", input.id) : supabase.from("venues").insert({ ...values, slug, sort_order: 50 });
  let { error } = await write(row);
  // Kolom sport belum ada (migrasi 20261203070000_venue_sport.sql belum dijalankan): venue tennis tetap tersimpan.
  if (error && /\bsport\b/.test(error.message) && (error.code === "PGRST204" || error.code === "42703")) {
    if (input.sport !== "tennis") return fail("Tipe olahraga Padel belum bisa disimpan — jalankan migrasi 20261203070000_venue_sport.sql di Supabase. Kalau sudah, muat ulang schema cache (SQL: NOTIFY pgrst, 'reload schema';) lalu simpan lagi.");
    const withoutSport: Partial<typeof row> = { ...row };
    delete withoutSport.sport;
    ({ error } = await write(withoutSport));
  }
  if (error) {
    if (input.id) return fail(`Gagal menyimpan: ${error.message}`);
    return fail(error.code === "23505" ? "Sudah ada venue dengan nama ini." : `Gagal membuat venue: ${error.message}`);
  }
  await audit(auth.userId, `${input.id ? "mengubah" : "menambah"} venue ${row.name}`, "venue", slug);
  refreshVenues(slug);
  if (!input.id) redirect(`/admin/venues/${slug}?saved=1`);
  return done(input.active ? "Venue tersimpan dan tampil di website." : "Venue tersimpan (disembunyikan dari website).");
}

const VENUE_BUCKET = "venue-photos";

/** Upload foto cover / hero venue ke Storage; URL tersimpan ke venue saat admin menekan Simpan. */
export async function uploadVenuePhoto(formData: FormData): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const auth = await requireEditor("venues");
  if ("error" in auth) return { ok: false, error: auth.error };
  const result = await uploadPublicImage({ bucket: VENUE_BUCKET, file: formData.get("file"), folder: monthKey(new Date()), maxBytes: 5 * 1024 * 1024 });
  if (!result.ok) return result;
  await audit(auth.userId, "mengupload foto venue", "venue_photo", result.path);
  return { ok: true, url: result.url };
}

/** Upload foto venue yang diganti sebelum Simpan → hapus dari Storage (yang masih dipakai venue mana pun aman). */
export async function discardVenueUploads(urls: string[]): Promise<void> {
  const auth = await requireEditor("venues");
  if ("error" in auth) return;
  await discardUploads(VENUE_BUCKET, urls, { table: "venues", columns: ["cover_path", "hero_path"] });
}

/**
 * Hapus venue. Ditolak bila masih ada sesi mendatang (pindahkan / batalkan dulu) atau riwayat
 * sesi (sesi lama tetap menunjuk venue ini — sembunyikan saja dari website).
 */
export async function deleteVenue(id: string): Promise<ActionResult> {
  const auth = await requireEditor("venues");
  if ("error" in auth) return fail(auth.error);
  const supabase = await createSupabaseServerClient();
  // Hitung lewat service role (bila ada): admin Venues tanpa izin Activities tidak melihat sesi draft lewat RLS.
  const reader = createSupabaseAdminClient() ?? supabase;
  const sessions = () => reader.from("sessions").select("id", { count: "exact", head: true }).eq("venue_id", id);
  const [{ data: venue }, upcoming, all] = await Promise.all([
    supabase.from("venues").select("name, slug").eq("id", id).maybeSingle(),
    sessions().gte("ends_at", new Date().toISOString()).neq("status", "cancelled"),
    sessions(),
  ]);
  if (!venue) return fail("Venue tidak ditemukan.");
  if (upcoming.count) return fail(`${venue.name} masih punya ${upcoming.count} sesi mendatang — pindahkan ke venue lain atau batalkan sesinya dulu.`);
  // Sesi lama / dibatalkan tetap menunjuk venue ini (riwayat member) → tidak bisa dihapus.
  if (all.count) return fail(`${venue.name} punya riwayat ${all.count} sesi, jadi tidak bisa dihapus. Matikan "Tampil di website" untuk menyembunyikannya.`);

  const { error } = await supabase.from("venues").delete().eq("id", id);
  if (error) return fail(error.code === "23503" ? `${venue.name} masih dipakai sesi lain — sembunyikan saja dari website.` : `Gagal menghapus: ${error.message}`);
  await audit(auth.userId, `menghapus venue ${venue.name}`, "venue", venue.slug);
  refreshVenues(venue.slug);
  redirect("/admin/venues?deleted=1");
}

export async function setVenueVisible(slug: string, visible: boolean): Promise<ActionResult> {
  const auth = await requireEditor("venues");
  if ("error" in auth) return fail(auth.error);
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.from("venues").update({ is_active: visible }).eq("slug", slug).select("id, name");
  if (error || !data?.length) return fail(`Gagal mengubah: ${error?.message ?? "venue tidak ditemukan"}`);
  await audit(auth.userId, `${visible ? "menampilkan" : "menyembunyikan"} venue ${data[0].name}`, "venue", slug);
  refreshVenues(slug);
  return done(visible ? `${data[0].name} tampil di halaman Venue.` : `${data[0].name} disembunyikan dari website.`);
}
