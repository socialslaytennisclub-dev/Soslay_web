"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useStickToBottom } from "@/animations/pin";
import { Button } from "@/components/ui";
import { joinSession } from "@/server/member/web-booking-actions";
import type { WebBookingStage } from "@/server/member/web-booking";
import styles from "./ActivityDetail.module.css";

const rupiah = new Intl.NumberFormat("id-ID");

type Props = {
  slug: string;
  /** Booking via Kuyy (toggle admin aktif): tombol membuka link event Kuy / halaman Social Slay di Kuyy, tab baru. */
  kuyUrl?: string;
  /** undefined = harga tidak diketahui (activity via Kuyy tanpa harga di admin) → "See price on Kuyy". */
  price?: number;
  /** Sisa slot (undefined = tidak diketahui, mis. mode demo). */
  slotsLeft?: number;
  started: boolean;
  booking: { stage: WebBookingStage; viaWeb: boolean } | null;
};

/**
 * Bar bawah halaman activity: harga + "Join activity" (1 member 1 slot; belum login → Masuk lalu kembali ke
 * sini) atau, untuk activity via Kuyy, "Book on Kuyy".
 */
export function JoinBar({ slug, kuyUrl, price, slotsLeft, started, booking }: Props) {
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const full = slotsLeft !== undefined && slotsLeft <= 0;
  const canJoin = !kuyUrl && !booking && !started && !full;
  const barRef = useRef<HTMLDivElement>(null);
  // Menempel di bawah layar, tapi berhenti di akhir konten halaman (di atas footer).
  useStickToBottom(barRef);

  const join = () => {
    setError(undefined);
    start(async () => {
      // Berhasil → server mengalihkan ke halaman bayar / Masuk; yang kembali ke sini hanya error.
      const result = await joinSession(slug);
      if (!result.ok) setError(result.error);
    });
  };

  let action: { label: string; href?: string; onClick?: () => void; disabled?: boolean };
  if (booking) {
    const unpaid = booking.viaWeb && (booking.stage === "awaiting_payment" || booking.stage === "reupload");
    action = {
      href: unpaid ? `/akun/aktivitas/${slug}/bayar` : `/akun/aktivitas/${slug}`,
      label: unpaid ? "Complete payment" : booking.stage === "awaiting_verification" ? "Payment in review" : "You're in — view ticket",
    };
  } else if (started) action = { label: "Booking closed", disabled: true };
  else if (full) action = { label: "Fully booked", disabled: true };
  else if (kuyUrl) action = { label: "Book on Kuyy", href: kuyUrl };
  else action = { label: pending ? "Booking…" : "Join activity", onClick: join, disabled: pending };

  return (
    <div ref={barRef} className={styles.bar}>
      <div className={styles.barInner}>
        <p className={styles.barPrice}>
          {/* "Free" memakai ukuran yang sama dengan nominal harga. */}
          {!!price && <span>Price per person</span>}
          <strong>{price ? `Rp${rupiah.format(price)}` : price === undefined ? "See price on Kuyy" : "Free"}</strong>
        </p>
        <div className={styles.barAction}>
          {canJoin && (
            <p className={styles.barHint}>
              1 slot per member · <Link href="/akun/aktivitas">My activities</Link>
            </p>
          )}
          {action.href ? (
            // Link Kuyy (absolut) → tab baru; halaman website di tab yang sama.
            <Button href={action.href} variant="arrow" size="sm" {...(/^https?:/.test(action.href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
              {action.label}
            </Button>
          ) : (
            <Button variant="arrow" size="sm" onClick={action.onClick} disabled={action.disabled}>
              {action.label}
            </Button>
          )}
          {error && (
            <p className={styles.barError} role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
