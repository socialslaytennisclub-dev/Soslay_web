"use client";

import Image from "next/image";
import Link from "next/link";
import { useId, useState, useTransition, type CSSProperties } from "react";
import { cx } from "@/lib/cx";
import { canonicalTshirtFit, hasFitVariants, sortFits, TSHIRT_CATEGORY, TSHIRT_FITS } from "@/lib/product-fit";
import { deleteProduct, saveProduct } from "@/server/admin/actions/catalog";
import type { ProductForm } from "@/server/admin/types";
import styles from "../activities/SessionEditor.module.css";
import { FormCard, TextArea, Toggle } from "../ui/AdminForm";
import { AdminIcon } from "../ui/AdminIcon";
import { AdminButton, Badge } from "../ui/AdminUI";
import own from "./Catalog.module.css";
import { toast, ToastOnMount } from "../ui/Toaster";

type Props = {
  initial: ProductForm;
  categories: { value: string; label: string }[];
  imageOptions: string[];
  initialNotice?: string;
};

const STATUS = [
  { value: "active", label: "Tampil di Shop" },
  { value: "draft", label: "Draft (tersembunyi)" },
  { value: "archived", label: "Arsip" },
] as const;

const OPTION_KEYS = [
  { value: "size", label: "Ukuran" },
  { value: "grip", label: "Grip" },
  { value: "", label: "Tanpa pilihan" },
];

const digits = (v: string) => v.replace(/\D/g, "");

/** "Tanpa pilihan": semua varian digabung jadi satu baris (stok per Fit ikut dijumlah). */
function mergeVariants(p: ProductForm): ProductForm["variants"][number] {
  const stock = p.variants.reduce((sum, v) => sum + v.stock, 0);
  if (!hasFitVariants(p)) return { value: "default", stock };
  const fitStock = Object.fromEntries(p.fits.map((f) => [f, p.variants.reduce((sum, v) => sum + (v.fitStock?.[f] ?? 0), 0)]));
  return { value: "default", stock, fitStock };
}

/** Tambah / edit produk Shop. Foto memakai gambar yang sudah ada sampai upload tersedia. */
export function ProductEditor({ initial, categories, imageOptions, initialNotice }: Props) {
  const [p, setP] = useState(initial);
  const [saving, start] = useTransition();
  const set = <K extends keyof ProductForm>(key: K, value: ProductForm[K]) => setP((prev) => ({ ...prev, [key]: value }));
  const isNew = !initial.id && !initial.slug;
  // Fit T-Shirt (bagian "Harga & varian"): pilihan baku + Fit lama milik produk T-Shirt yang sudah tersimpan (dari
  // `initial`, jadi tetap bisa dicentang kembali). Sama dengan aturan simpan di server (productFits).
  const isTshirt = p.category === TSHIRT_CATEGORY;
  const legacyFits = initial.category === TSHIRT_CATEGORY ? initial.fits.filter((f) => !canonicalTshirtFit(f)) : [];
  const fitChoices = [...TSHIRT_FITS, ...legacyFits];
  const multiFit = hasFitVariants(p);
  const singleFit = isTshirt && p.fits.length === 1 ? p.fits[0] : "";
  // Subjudul vs Fit: satu Fit → peringatan bila subjudul menyebut Fit lain; beberapa Fit → bila menyebut salah satunya.
  const mentions = (fit: string) => new RegExp(`\\b${fit.split(" ")[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(p.subtitle);
  const subtitleHint = multiFit
    ? p.fits.some(mentions) && `Subjudul menyebut satu fit, padahal pembeli bisa memilih ${p.fits.join(" atau ")}.`
    : singleFit && TSHIRT_FITS.some((f) => f !== singleFit && mentions(f)) && `Subjudul menyebut fit lain — Fit yang dipilih: ${singleFit}.`;
  const subtitleConflict = Boolean(subtitleHint);
  const subtitleHintId = useId();

  /** Pindah kategori: ke T-Shirt, Fit yang sah ikut jadi pilihan; keluar dari T-Shirt, stok per Fit digabung. */
  const setCategory = (category: ProductForm["category"]) =>
    setP((prev) => {
      if (category === prev.category) return prev;
      if (category === TSHIRT_CATEGORY) {
        const fit = canonicalTshirtFit(prev.fit) ?? (legacyFits.includes(prev.fit.trim()) ? prev.fit.trim() : null);
        return { ...prev, category, fits: fit ? [fit] : [] };
      }
      const fit = prev.category === TSHIRT_CATEGORY && prev.fits.length === 1 ? prev.fits[0] : prev.category === TSHIRT_CATEGORY ? "" : prev.fit;
      return { ...prev, category, fit, fits: [], variants: prev.variants.map((v) => ({ value: v.value, stock: v.stock })) };
    });

  /** Centang/lepas Fit. Dari satu ke dua Fit, stok lama milik Fit pertama; kembali ke satu, stok Fit tersisa dipakai. */
  const toggleFit = (fit: string) => {
    const removing = p.fits.includes(fit);
    const lost = removing && multiFit ? p.variants.reduce((sum, v) => sum + (v.fitStock?.[fit] ?? 0), 0) : 0;
    if (lost > 0 && !window.confirm(`Lepas ${fit}? Stok ${fit} (${lost} pcs) akan dihapus.`)) return;
    setP((prev) => {
      const fits = sortFits(prev.fits.includes(fit) ? prev.fits.filter((f) => f !== fit) : [...prev.fits, fit]);
      const variants = prev.variants.map((v) => {
        if (fits.length <= 1) {
          if (!v.fitStock) return v;
          return { value: v.value, stock: fits[0] ? (v.fitStock[fits[0]] ?? 0) : v.stock };
        }
        const before = v.fitStock ?? (prev.fits[0] ? { [prev.fits[0]]: v.stock } : {});
        const fitStock = Object.fromEntries(fits.map((f) => [f, before[f] ?? 0]));
        return { value: v.value, fitStock, stock: Object.values(fitStock).reduce((a, b) => a + b, 0) };
      });
      return { ...prev, fits, variants };
    });
  };

  const totalStock = p.variants.reduce((sum, v) => sum + v.stock, 0);

  const save = () =>
    start(async () => {
      const result = await saveProduct(p);
      toast.result(result);
    });

  const remove = () => {
    if (!p.id || !window.confirm(`Hapus produk "${p.name}"? Riwayat order tetap tersimpan.`)) return;
    start(async () => {
      const result = await deleteProduct(p.id!);
      if (!result.ok) toast.error(result.error);
    });
  };

  const setVariant = (i: number, change: Partial<ProductForm["variants"][number]>) =>
    set("variants", p.variants.map((v, j) => (j === i ? { ...v, ...change } : v)));
  const setFitStock = (i: number, fit: string, stock: number) => {
    const fitStock = { ...p.variants[i].fitStock, [fit]: stock };
    setVariant(i, { fitStock, stock: Object.values(fitStock).reduce((a, b) => a + b, 0) });
  };
  const newVariant = (): ProductForm["variants"][number] =>
    multiFit ? { value: "", stock: 0, fitStock: Object.fromEntries(p.fits.map((f) => [f, 0])) } : { value: "", stock: 0 };
  const setImage = (i: number, change: Partial<ProductForm["images"][number]>) => set("images", p.images.map((img, j) => (j === i ? { ...img, ...change } : img)));
  const moveImage = (i: number, to: number) => {
    if (to < 0 || to >= p.images.length) return;
    const next = [...p.images];
    const [item] = next.splice(i, 1);
    next.splice(to, 0, item);
    set("images", next);
  };

  return (
    <div className={styles.editor}>
      <div className={styles.bar}>
        <div className={styles.barLeft}>
          <Link href="/admin/products" className={styles.back}>
            <AdminIcon name="caret-left" size={16} />
            Products
          </Link>
          <Badge tone={p.status === "active" ? "lime" : "neutral"} dot>
            {STATUS.find((s) => s.value === p.status)?.label}
          </Badge>
        </div>
        <div className={styles.barActions}>
          {!isNew && (
            <>
              <AdminButton href={`/shop/${p.slug}`} target="_blank" size="sm" icon="eye">
                Lihat di Shop
              </AdminButton>
              <AdminButton size="sm" icon="trash" onClick={remove} disabled={saving}>
                Hapus
              </AdminButton>
            </>
          )}
          <AdminButton variant="primary" size="sm" icon="check-bold" onClick={save} disabled={saving}>
            {saving ? "Menyimpan…" : isNew ? "Simpan produk" : "Simpan perubahan"}
          </AdminButton>
        </div>
      </div>

      {initialNotice && <ToastOnMount text={initialNotice} />}

      <div className={styles.grid}>
        <div className={styles.main}>
          <FormCard title="Info produk" subtitle="Tampil di kartu & halaman detail Shop">
            <div className={styles.cols2}>
              <label className={styles.field}>
                <span className={styles.label}>Nama produk *</span>
                <input className={styles.input} value={p.name} onChange={(e) => set("name", e.target.value)} placeholder="mis. A Piece of Bali" />
              </label>
              <label className={styles.field}>
                <span className={styles.label}>SKU *</span>
                <input className={styles.input} value={p.sku} onChange={(e) => set("sku", e.target.value.toUpperCase())} placeholder="SOS-APP-010" />
              </label>
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${subtitleHintId}-input`}>
                Subjudul kartu
              </label>
              <input
                id={`${subtitleHintId}-input`}
                className={styles.input}
                value={p.subtitle}
                maxLength={80}
                onChange={(e) => set("subtitle", e.target.value)}
                placeholder="mis. Oversized fit T-shirt"
                aria-describedby={subtitleConflict ? subtitleHintId : undefined}
              />
              {subtitleConflict && (
                <span id={subtitleHintId} className={styles.muted}>
                  {subtitleHint}
                </span>
              )}
            </div>
            <fieldset className={styles.fieldset}>
              <legend className={styles.label}>Kategori</legend>
              <div className={styles.segmentWrap}>
                {categories.map((c) => (
                  <button key={c.value} type="button" aria-pressed={p.category === c.value} className={cx(styles.option, p.category === c.value && styles.optionOn)} onClick={() => setCategory(c.value as ProductForm["category"])}>
                    {c.label}
                  </button>
                ))}
              </div>
            </fieldset>
            <div className={styles.cols2}>
              {!isTshirt && (
                <label className={styles.field}>
                  <span className={styles.label}>Fit (opsional)</span>
                  <input className={styles.input} value={p.fit} onChange={(e) => set("fit", e.target.value)} placeholder="mis. Relaxed Fit – Semi-Oversized" />
                </label>
              )}
              <label className={styles.field}>
                <span className={styles.label}>Warna (opsional)</span>
                <input className={styles.input} value={p.color} onChange={(e) => set("color", e.target.value)} placeholder="mis. Washed Black" />
              </label>
            </div>
            <TextArea label="Deskripsi" value={p.description} onChange={(v) => set("description", v)} maxLength={600} rows={4} />
            <TextArea label="Detail produk (satu poin per baris)" value={p.details.join("\n")} onChange={(v) => set("details", v.split("\n"))} maxLength={1200} rows={4} />
            <TextArea label="Material & perawatan" value={p.material} onChange={(v) => set("material", v)} maxLength={400} rows={2} />
          </FormCard>

          <FormCard title="Harga & varian" subtitle={`Total stok ${totalStock}`}>
            <div className={styles.cols2}>
              <label className={styles.field}>
                <span className={styles.label}>Harga jual *</span>
                <span className={styles.affix}>
                  <span className={styles.muted}>Rp</span>
                  <input inputMode="numeric" value={p.price} onChange={(e) => set("price", Number(digits(e.target.value)))} />
                </span>
              </label>
              <label className={styles.field}>
                <span className={styles.label}>Harga coret (opsional)</span>
                <span className={styles.affix}>
                  <span className={styles.muted}>Rp</span>
                  <input inputMode="numeric" value={p.compareAtPrice ?? ""} onChange={(e) => set("compareAtPrice", digits(e.target.value) ? Number(digits(e.target.value)) : null)} />
                </span>
              </label>
            </div>
            {isTshirt && (
              <fieldset className={styles.fieldset}>
                <legend className={styles.label}>Fit tersedia</legend>
                <div className={styles.segmentWrap}>
                  {fitChoices.map((fit) => (
                    <button key={fit} type="button" aria-pressed={p.fits.includes(fit)} className={cx(styles.option, p.fits.includes(fit) && styles.optionOn)} onClick={() => toggleFit(fit)}>
                      {canonicalTshirtFit(fit) ? fit : `${fit} (lama)`}
                    </button>
                  ))}
                </div>
                <span className={styles.muted}>
                  {multiFit ? "Pembeli memilih Fit di halaman produk — isi stok per Fit." : p.fits.length ? "Satu Fit: tampil sebagai info tetap di halaman produk." : "Tanpa Fit: tidak ditampilkan di halaman produk."}
                </span>
              </fieldset>
            )}
            <fieldset className={styles.fieldset}>
              <legend className={styles.label}>Pilihan varian</legend>
              <div className={styles.segmentWrap}>
                {OPTION_KEYS.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    aria-pressed={p.optionKey === o.value}
                    className={cx(styles.option, p.optionKey === o.value && styles.optionOn)}
                    onClick={() => setP((prev) => ({ ...prev, optionKey: o.value, variants: o.value ? prev.variants : [mergeVariants(prev)] }))}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </fieldset>
            <ul className={own.variantList} style={multiFit ? ({ "--fits": p.fits.length } as CSSProperties) : undefined}>
              {multiFit && (
                <li className={cx(own.variantRow, own.variantRowFits)} aria-hidden>
                  <span className={styles.muted}>{p.optionKey ? OPTION_KEYS.find((o) => o.value === p.optionKey)?.label : ""}</span>
                  {p.fits.map((fit) => (
                    <span key={fit} className={styles.muted}>
                      {fit}
                    </span>
                  ))}
                </li>
              )}
              {p.variants.map((v, i) => (
                <li key={i} className={cx(own.variantRow, multiFit && own.variantRowFits)}>
                  {p.optionKey ? (
                    <input className={styles.input} aria-label={`Nama varian ${i + 1}`} value={v.value} onChange={(e) => setVariant(i, { value: e.target.value })} placeholder="mis. XL" />
                  ) : (
                    <span className={styles.label}>Stok</span>
                  )}
                  {multiFit ? (
                    p.fits.map((fit) => (
                      <span key={fit} className={styles.affix}>
                        <input
                          inputMode="numeric"
                          aria-label={`Stok ${v.value} ${fit}`}
                          value={v.fitStock?.[fit] ?? 0}
                          onChange={(e) => setFitStock(i, fit, Number(digits(e.target.value)))}
                        />
                        <span className={styles.muted}>pcs</span>
                      </span>
                    ))
                  ) : (
                    <span className={styles.affix}>
                      <input inputMode="numeric" aria-label={`Stok varian ${v.value}`} value={v.stock} onChange={(e) => setVariant(i, { stock: Number(digits(e.target.value)) })} />
                      <span className={styles.muted}>pcs</span>
                    </span>
                  )}
                  {p.optionKey && p.variants.length > 1 ? (
                    <button type="button" className={styles.iconButton} aria-label={`Hapus varian ${v.value}`} onClick={() => set("variants", p.variants.filter((_, j) => j !== i))}>
                      <AdminIcon name="x" size={14} />
                    </button>
                  ) : (
                    multiFit && <span />
                  )}
                </li>
              ))}
            </ul>
            {p.optionKey && (
              <button type="button" className={styles.addCrew} onClick={() => set("variants", [...p.variants, newVariant()])}>
                <AdminIcon name="plus-bold" size={14} />
                Tambah varian
              </button>
            )}
          </FormCard>

          <FormCard title="Foto" subtitle="Galeri halaman produk · foto pertama = foto utama">
            <ul className={own.imageList}>
              {p.images.map((img, i) => (
                <li key={`${img.path}-${i}`} className={own.imageRow}>
                  <span className={own.imageThumb}>{img.path && <Image src={img.path} alt="" fill sizes="64px" />}</span>
                  <span className={own.imageFields}>
                    <input className={styles.input} aria-label="Path foto" value={img.path} onChange={(e) => setImage(i, { path: e.target.value })} />
                    <input className={styles.input} aria-label="Teks alternatif" value={img.alt} onChange={(e) => setImage(i, { alt: e.target.value })} placeholder="Deskripsi foto (alt)" />
                  </span>
                  <span className={own.imageActions}>
                    <button type="button" className={styles.iconButton} aria-label="Naikkan" disabled={i === 0} onClick={() => moveImage(i, i - 1)}>
                      <AdminIcon name="caret-left" size={14} className={own.rotateUp} />
                    </button>
                    <button type="button" className={styles.iconButton} aria-label="Hapus foto" onClick={() => set("images", p.images.filter((_, j) => j !== i))}>
                      <AdminIcon name="x" size={14} />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            <label className={styles.field}>
              <span className={styles.label}>Tambah foto dari website</span>
              <span className={styles.selectWrap}>
                <select
                  className={cx(styles.input, styles.select)}
                  value=""
                  onChange={(e) => e.target.value && set("images", [...p.images, { path: e.target.value, alt: p.name, position: "" }])}
                >
                  <option value="">Pilih foto…</option>
                  {imageOptions.map((src) => (
                    <option key={src} value={src}>
                      {src.replace("/images/", "")}
                    </option>
                  ))}
                </select>
                <AdminIcon name="caret-down" size={14} />
              </span>
              <span className={styles.muted}>Upload foto baru aktif setelah Supabase Storage disiapkan.</span>
            </label>
            <label className={styles.field}>
              <span className={styles.label}>Foto kartu Shop (mockup)</span>
              <span className={styles.selectWrap}>
                <select className={cx(styles.input, styles.select)} value={p.cardImage} onChange={(e) => set("cardImage", e.target.value)}>
                  <option value="">Sama dengan foto pertama</option>
                  {[...new Set([...p.images.map((img) => img.path), ...imageOptions])].map((src) => (
                    <option key={src} value={src}>
                      {src.replace("/images/", "")}
                    </option>
                  ))}
                </select>
                <AdminIcon name="caret-down" size={14} />
              </span>
            </label>
          </FormCard>
        </div>

        <aside className={styles.side}>
          <FormCard title="Publikasi">
            <label className={styles.field}>
              <span className={styles.label}>Status</span>
              <span className={styles.selectWrap}>
                <select className={cx(styles.input, styles.select)} value={p.status} onChange={(e) => set("status", e.target.value as ProductForm["status"])}>
                  {STATUS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <AdminIcon name="caret-down" size={14} />
              </span>
            </label>
            <Toggle label="Produk unggulan" hint="Tampil di homepage & atas halaman Shop" checked={p.featured} onChange={(v) => set("featured", v)} />
            <Toggle label="Panduan ukuran" hint='Link "Panduan Ukuran" di halaman produk' checked={p.sizeGuide} onChange={(v) => set("sizeGuide", v)} />
          </FormCard>
          {p.images[0] && (
            <FormCard title="Preview kartu">
              <div className={styles.preview}>
                <Image src={p.images[0].path} alt="" fill sizes="300px" />
                <span className={styles.previewText}>
                  <strong>{p.name || "Nama produk"}</strong>
                  <span>Rp{p.price.toLocaleString("id-ID")}</span>
                </span>
              </div>
            </FormCard>
          )}
        </aside>
      </div>
    </div>
  );
}
