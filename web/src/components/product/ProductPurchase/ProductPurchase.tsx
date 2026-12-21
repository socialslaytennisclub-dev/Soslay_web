"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Icon, Modal, OptionChips } from "@/components/ui";
import { orderPage } from "@/content/member";
import { productPage, sizeGuide, type ProductOptionGroup } from "@/content/products";
import { useCart } from "@/hooks/useCart";
import { writeCheckoutSelection } from "@/lib/cart";
import { flyToCart } from "@/lib/fly-to-cart";
import { markSoldOut, selectOption, variantFor, type VariantStock } from "@/lib/variant-stock";
import { useDialog } from "@/hooks/useDialog";
import styles from "./ProductPurchase.module.css";

type ProductPurchaseProps = {
  product: { slug: string; name: string; price: number; image: string };
  options: ProductOptionGroup[];
  /** Stok per varian (database) → ukuran / varian habis ditandai "Habis" dan tidak bisa dipilih. */
  variants?: VariantStock[];
  soldOut: boolean;
  showSizeGuide?: boolean;
};

/**
 * Figma 375:2552 — pilih varian, "Add to Bag" & "Buy Now".
 * Validasi: semua grup varian wajib dipilih. Keranjang disimpan via useCart (localStorage).
 */
export function ProductPurchase({ product, options: baseOptions, variants, soldOut, showSizeGuide }: ProductPurchaseProps) {
  const router = useRouter();
  const cart = useCart();
  const sizeDialog = useDialog();
  // Grup dengan satu pilihan (mis. Fit "Relaxed Fit") langsung terpilih.
  const [selection, setSelection] = useState<Record<string, string>>(() =>
    Object.fromEntries(baseOptions.filter((group) => group.values.length === 1).map((group) => [group.key, group.values[0].value])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string>();
  const options = markSoldOut(baseOptions, variants, selection);

  const select = (key: string, value: string) => {
    // Ganti Fit/Warna bisa membuat ukuran yang sudah dipilih jadi habis → kosongkan supaya dipilih ulang.
    setSelection((current) => selectOption(baseOptions, variants, current, key, value));
    setErrors((current) => ({ ...current, [key]: "" }));
    setStatus(undefined);
  };

  /** true jika semua varian sudah dipilih; kalau belum, tampilkan pesan per grup. */
  const validate = () => {
    const missing = Object.fromEntries(
      options.filter((group) => !selection[group.key]).map((group) => [group.key, productPage.chooseFirst(group.label)]),
    );
    setErrors(missing);
    if (Object.keys(missing).length) return false;
    // Cadangan bila stok berubah di layar: varian habis tidak masuk keranjang (server juga menolak saat checkout).
    if (variants && variantFor(variants, selection)?.stock === 0) {
      setStatus(productPage.variantSoldOut);
      return false;
    }
    return true;
  };

  const addToBag = () => {
    if (!validate()) return false;
    cart.add({ productSlug: product.slug, name: product.name, price: product.price, image: product.image, options: selection });
    setStatus(productPage.added);
    return true;
  };

  /** Buy Now (Figma 2a): lewati keranjang, langsung Checkout untuk produk ini saja. */
  const buyNow = () => {
    if (!validate()) return;
    writeCheckoutSelection({ source: "buy", items: [{ productSlug: product.slug, name: product.name, price: product.price, image: product.image, options: selection, quantity: 1 }] });
    router.push(orderPage.checkout.href);
  };

  return (
    <div className={styles.purchase}>
      <div className={styles.options}>
        {options.map((group) => (
          <OptionChips
            key={group.key}
            label={group.label}
            options={group.values}
            value={selection[group.key]}
            onChange={(value) => select(group.key, value)}
            error={errors[group.key] || undefined}
            aside={
              group.key === "size" && showSizeGuide ? (
                <button type="button" className={styles.sizeGuide} onClick={sizeDialog.open}>
                  <Icon name="ruler" />
                  {sizeGuide.title}
                </button>
              ) : undefined
            }
          />
        ))}
      </div>

      <div className={styles.actions}>
        {soldOut ? (
          <Button variant="secondary" disabled className={styles.full}>
            {productPage.soldOut}
          </Button>
        ) : (
          <>
            {/* Tombol selebar kolom → efek magnetic dibuat sangat halus */}
            <Button variant="secondary" onClick={(event) => addToBag() && flyToCart(event.currentTarget)} className={styles.full}>
              {productPage.addToBag}
            </Button>
            <Button variant="primary" onClick={buyNow} className={styles.full} data-magnetic="0.06">
              {productPage.buyNow}
            </Button>
          </>
        )}
        <p className={styles.status} role="status" aria-live="polite">
          {status}
        </p>
      </div>

      {showSizeGuide && (
        <Modal dialogRef={sizeDialog.dialogRef} title={sizeGuide.title} onClose={sizeDialog.close} onBackdropClick={sizeDialog.onBackdropClick}>
          <table className={styles.table}>
            <thead>
              <tr>
                {sizeGuide.columns.map((column) => (
                  <th key={column} scope="col">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sizeGuide.rows.map(([size, ...values]) => (
                <tr key={size}>
                  <th scope="row">{size}</th>
                  {values.map((value, i) => (
                    <td key={i}>{value} cm</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className={styles.tableNote}>{sizeGuide.note}</p>
        </Modal>
      )}
    </div>
  );
}
