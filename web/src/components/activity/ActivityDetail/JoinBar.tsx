"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui";
import { joinSession } from "@/server/member/web-booking-actions";
import type { WebBookingStage } from "@/server/member/web-booking";
import styles from "./ActivityDetail.module.css";

const rupiah = new Intl.NumberFormat("id-ID");

type Props = {
  slug: string;
  price: number;
  /** Sisa slot (undefined = tidak diketahui, mis. mode demo). */
  slotsLeft?: number;
  started: boolean;
  booking: { stage: WebBookingStage; viaWeb: boolean } | null;
};

/** Bar bawah halaman activity: harga + "Join" (1 member 1 slot; belum login → Masuk lalu kembali ke sini). */
export function JoinBar({ slug, price, slotsLeft, started, booking }: Props) {
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const full = slotsLeft !== undefined && slotsLeft <= 0;

  const join = () => {
    setError(undefined);
    start(async () => {
      // Berhasil → server mengalihkan ke halaman bayar / Masuk; yang kembali ke sini hanya error.
      const result = await joinSession(slug);
      if (!result.ok) setError(result.error);
    });
  };

  let action;
  if (booking) {
    const unpaid = booking.viaWeb && (booking.stage === "awaiting_payment" || booking.stage === "reupload");
    action = (
      <Button href={unpaid ? `/akun/aktivitas/${slug}/bayar` : `/akun/aktivitas/${slug}`} variant="arrow">
        {unpaid ? "Complete payment" : booking.stage === "awaiting_verification" ? "Payment in review" : "You're in — view ticket"}
      </Button>
    );
  } else if (started) {
    action = (
      <Button variant="arrow" disabled>
        Booking closed
      </Button>
    );
  } else if (full) {
    action = (
      <Button variant="arrow" disabled>
        Fully booked
      </Button>
    );
  } else {
    action = (
      <Button variant="arrow" onClick={join} disabled={pending}>
        {pending ? "Booking…" : "Join"}
      </Button>
    );
  }

  return (
    <div className={styles.bar}>
      <div className={styles.barInner}>
        <p className={styles.barPrice}>
          <span>{price > 0 ? "Price per person" : "Free"}</span>
          {price > 0 && <strong>Rp{rupiah.format(price)}</strong>}
        </p>
        <div className={styles.barAction}>
          {action}
          {error && (
            <p className={styles.barError} role="alert">
              {error}
            </p>
          )}
          {!booking && !started && !full && (
            <p className={styles.barHint}>
              1 slot per member · <Link href="/akun/aktivitas">My activities</Link>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
