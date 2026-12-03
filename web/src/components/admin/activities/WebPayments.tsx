"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { MAX_REJECTIONS, REJECT_REASONS } from "@/lib/checkout";
import { formatRupiahPlain } from "@/lib/admin-labels";
import { reviewBookingProof } from "@/server/admin/actions/web-payments";
import type { WebPaymentRow, WebPaymentStage } from "@/server/admin/web-payments";
import { FormCard } from "../ui/AdminForm";
import { AdminButton, Badge } from "../ui/AdminUI";
import { toast } from "../ui/Toaster";
import styles from "./WebPayments.module.css";

const STAGE: Record<WebPaymentStage, { label: string; tone: "neutral" | "indigo" | "lime" | "pink" }> = {
  awaiting_payment: { label: "Menunggu transfer", tone: "neutral" },
  awaiting_verification: { label: "Perlu verifikasi", tone: "indigo" },
  reupload: { label: "Menunggu upload ulang", tone: "pink" },
  paid: { label: "Lunas", tone: "lime" },
};

const timeFmt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
const dateFmt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" });

/**
 * Kartu "Pembayaran booking website" di editor activity (booking langsung di website): status transfer tiap
 * member + verifikasi bukti — Setujui (booking lunas, masuk Keuangan "Bayar manual") / Tolak (upload ulang).
 */
export function WebPayments({ sessionId, rows: all }: { sessionId: string; rows: WebPaymentRow[] }) {
  // Yang sudah lunas cukup tampil di "Peserta & absensi" — kartu ini hanya untuk yang masih perlu ditindaklanjuti.
  const rows = all.filter((r) => r.stage !== "paid");
  const paid = all.length - rows.length;
  const review = rows.filter((r) => r.stage === "awaiting_verification").length;
  return (
    <FormCard
      title="Pembayaran booking website"
      subtitle={`Transfer ke rekening Soslay + kode unik · ${review ? `${review} bukti perlu diverifikasi` : "tidak ada bukti yang menunggu"}`}
    >
      {rows.length === 0 ? (
        <p className={styles.empty}>
          {paid
            ? `Semua booking website sudah lunas (${paid}) — lihat di Peserta & absensi.`
            : "Belum ada booking dari website. Booking muncul di sini begitu member menekan Join di halaman activity."}
        </p>
      ) : (
        <ul className={styles.list}>
          {rows.map((r) => (
            <PaymentRow key={r.bookingId} sessionId={sessionId} row={r} />
          ))}
          {paid > 0 && <li className={styles.muted}>{paid} booking website sudah lunas — ada di Peserta & absensi.</li>}
        </ul>
      )}
    </FormCard>
  );
}

function PaymentRow({ sessionId, row: r }: { sessionId: string; row: WebPaymentRow }) {
  const router = useRouter();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState<string>(REJECT_REASONS[0]);
  const [message, setMessage] = useState("");
  const [saving, start] = useTransition();
  const stage = STAGE[r.stage];
  const last = r.rejections + 1 >= MAX_REJECTIONS;

  const decide = (approve: boolean) =>
    start(async () => {
      const result = await reviewBookingProof(sessionId, r.proof!.id, approve ? { approve: true } : { approve: false, reason, message });
      toast.result(result);
      if (result.ok) {
        setRejecting(false);
        router.refresh();
      }
    });

  return (
    <li className={styles.row}>
      <div className={styles.head}>
        <span className={styles.who}>
          <strong>{r.memberName}</strong>
          <span className={styles.muted}>{r.memberCode || "—"} · booking {timeFmt.format(new Date(r.createdAt))}</span>
        </span>
        <span className={styles.amount}>
          <strong>{formatRupiahPlain(r.total)}</strong>
          {r.uniqueCode > 0 && <span className={styles.muted}>kode unik {r.uniqueCode}</span>}
        </span>
        <Badge tone={stage.tone} dot>
          {stage.label}
        </Badge>
      </div>
      {(r.stage === "awaiting_payment" || r.stage === "reupload") && r.payDeadline && (
        <p className={styles.muted}>
          Batas bayar {timeFmt.format(new Date(r.payDeadline))} WIB — lewat batas tanpa bukti, booking batal otomatis.
          {r.rejections > 0 && ` Ditolak ${r.rejections}× dari maks ${MAX_REJECTIONS}.`}
        </p>
      )}
      {r.proof && (
        <div className={styles.proof}>
          <a className={styles.file} href={`/admin/activities/${sessionId}/bukti/${r.proof.id}`} target="_blank" rel="noreferrer">
            Lihat bukti · {r.proof.fileName}
          </a>
          <dl className={styles.kv}>
            <div>
              <dt>Pengirim</dt>
              <dd>
                {r.proof.senderName} · {r.proof.senderBank}
              </dd>
            </div>
            <div>
              <dt>Jumlah</dt>
              <dd className={r.proof.amount !== r.total ? styles.mismatch : undefined}>
                {formatRupiahPlain(r.proof.amount)}
                {r.proof.amount !== r.total && " (beda dengan tagihan)"}
              </dd>
            </div>
            <div>
              <dt>Tanggal transfer</dt>
              <dd>{dateFmt.format(new Date(`${r.proof.transferDate}T12:00:00+07:00`))}</dd>
            </div>
            {r.proof.note && (
              <div>
                <dt>Catatan</dt>
                <dd>{r.proof.note}</dd>
              </div>
            )}
          </dl>
          {rejecting ? (
            <div className={styles.reject}>
              <fieldset className={styles.reasons}>
                <legend>Alasan penolakan</legend>
                {REJECT_REASONS.map((x) => (
                  <label key={x}>
                    <input type="radio" name={`reason-${r.bookingId}`} checked={reason === x} onChange={() => setReason(x)} /> {x}
                  </label>
                ))}
              </fieldset>
              <textarea rows={2} maxLength={300} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Pesan untuk member (tampil di halaman pembayaran)" />
              <p className={styles.muted}>
                {last ? `Penolakan ke-${MAX_REJECTIONS} — booking dibatalkan & slot dilepas. Hubungi member via WhatsApp.` : "Member diminta upload ulang; batas bayar diperpanjang 24 jam (paling lambat jam mulai)."}
              </p>
              <div className={styles.actions}>
                <AdminButton size="sm" onClick={() => setRejecting(false)} disabled={saving}>
                  Batal
                </AdminButton>
                <AdminButton size="sm" variant="primary" icon="x" onClick={() => decide(false)} disabled={saving}>
                  {saving ? "Menyimpan…" : last ? "Tolak & batalkan booking" : "Tolak & minta upload ulang"}
                </AdminButton>
              </div>
            </div>
          ) : (
            <div className={styles.actions}>
              <AdminButton size="sm" icon="x" onClick={() => setRejecting(true)} disabled={saving}>
                Tolak
              </AdminButton>
              <AdminButton size="sm" variant="primary" icon="check-bold" onClick={() => decide(true)} disabled={saving}>
                {saving ? "Menyimpan…" : "Setujui pembayaran"}
              </AdminButton>
            </div>
          )}
        </div>
      )}
    </li>
  );
}
