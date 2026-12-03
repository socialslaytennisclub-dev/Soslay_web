import { CircleAlert, CircleCheck, Clock, FileText, Hourglass, Info, XCircle } from "lucide-react";
import Link from "next/link";
import { transferHowTo, verificationSla, type ShopBank } from "@/content/checkout";
import { whatsappUrl } from "@/content/social";
import { fmtDate, fmtDateTime, fmtDayDate, fmtTime, MAX_REJECTIONS, rp } from "@/lib/checkout";
import { cx } from "@/lib/cx";
import type { MyWebBooking } from "@/server/member/web-booking";
import styles from "@/components/checkout/Checkout.module.css";
import { Card, CheckoutShell, KV, TotalWithCode } from "@/components/checkout/CheckoutParts";
import { CopyButton, Countdown, ProofForm, ReplaceProof } from "@/components/checkout/OrderClient";

/**
 * Halaman bayar booking activity di website (/akun/aktivitas/<slug>/bayar): transfer + kode unik,
 * upload bukti, menunggu verifikasi, upload ulang setelah ditolak, lunas, atau batal.
 */
export function BookingPayView({ booking: b, bank, memberName }: { booking: MyWebBooking; bank: ShopBank; memberName: string }) {
  const crumbs = [
    { label: "My activities", href: "/akun/aktivitas" },
    { label: b.title, href: `/activity/sesi/${b.slug}` },
    { label: "Pembayaran" },
  ];
  const back = { label: "Aktivitas saya", href: "/akun/aktivitas" };
  const subtitle = `${b.typeLabel} · ${fmtDayDate(b.startsAt)} · ${fmtTime(b.startsAt)}–${fmtTime(b.endsAt)} · ${b.venueName}`;
  const pendingProof = b.proofs.find((p) => p.status === "pending");
  const lastRejected = b.proofs.find((p) => p.status === "rejected");
  const proofHref = (id: string) => `/akun/aktivitas/${b.slug}/bukti/${id}`;

  const summary = (
    <aside className={styles.aside}>
      <Card title="Ringkasan booking">
        <KV
          rows={[
            ["Activity", b.title],
            ["Jadwal", `${fmtDayDate(b.startsAt)} · ${fmtTime(b.startsAt)}–${fmtTime(b.endsAt)}`],
            ["Venue", b.venueName],
            ["Peserta", "1 orang"],
            ["Harga", rp(b.price)],
            ...(b.uniqueCode ? [["Kode unik", rp(b.uniqueCode).replace("Rp", "+Rp")] as [string, string]] : []),
          ]}
        />
        <div className={styles.totalBox}>
          <span className={styles.muted}>Total</span>
          <TotalWithCode total={b.total} className={styles.bigTotal} />
        </div>
      </Card>
      {b.stage !== "paid" && (
        <a href={whatsappUrl(`Halo admin Soslay, saya ada kendala pembayaran booking ${b.title} (${fmtDayDate(b.startsAt)}).`)} target="_blank" rel="noreferrer" className={styles.helpLink}>
          <span>Ada kendala transfer? Chat admin via WhatsApp ›</span>
        </a>
      )}
    </aside>
  );

  // ── Menunggu transfer / upload ulang ──
  if (b.stage === "awaiting_payment" || b.stage === "reupload") {
    return (
      <CheckoutShell breadcrumb={crumbs} back={back} title={b.stage === "reupload" ? "Upload ulang bukti transfer" : "Selesaikan pembayaran"} subtitle={subtitle} step={null}>
        <div className={styles.body}>
          <div className={styles.main}>
            {b.stage === "reupload" && lastRejected ? (
              <div className={styles.rejected} role="alert">
                <CircleAlert size={24} />
                <div className={styles.rejectedBody}>
                  <p className={styles.rejectedTitle}>Bukti transfer belum bisa diverifikasi</p>
                  <p className={styles.rejectedReason}>Alasan: {lastRejected.rejectReason}</p>
                  {lastRejected.rejectMessage && <p className={styles.heroText}>Pesan admin: “{lastRejected.rejectMessage}”</p>}
                  {b.payDeadline && (
                    <p className={styles.rejectedDeadline}>
                      Upload ulang sebelum {fmtDayDate(b.payDeadline)} · {fmtTime(b.payDeadline)} WIB. Penolakan ke-{b.rejections} dari maks {MAX_REJECTIONS}.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              b.payDeadline && (
                <div className={styles.deadline}>
                  <div className={styles.deadlineText}>
                    <Clock size={22} />
                    <div>
                      <p className={styles.deadlineTitle}>
                        Transfer sebelum {fmtDayDate(b.payDeadline)} · {fmtTime(b.payDeadline)} WIB
                      </p>
                      <p className={styles.muted}>Lewat batas waktu tanpa bukti transfer, booking dibatalkan otomatis dan slot dilepas.</p>
                    </div>
                  </div>
                  <Countdown deadline={b.payDeadline} />
                </div>
              )
            )}

            <Card title="Transfer ke rekening berikut">
              <div className={styles.bankBox}>
                <div className={styles.bankRow}>
                  <span className={styles.bankLogo}>{bank.short}</span>
                  <span className={styles.personText} style={{ flex: 1 }}>
                    <span className={styles.muted}>{bank.bank} · No. rekening</span>
                    <span className={styles.bankNumber}>{bank.accountNo}</span>
                    <span className={styles.muted}>a.n. {bank.accountName}</span>
                  </span>
                </div>
                <CopyButton value={bank.accountNo.replace(/\s/g, "")} label="Salin no. rekening" />
              </div>
              <div className={styles.totalBox}>
                <span className={styles.muted}>Total transfer</span>
                <TotalWithCode total={b.total} className={styles.bigTotal} />
                <CopyButton value={String(b.total)} label="Salin jumlah" />
              </div>
              {b.uniqueCode > 0 && (
                <p className={cx(styles.note, styles.noteLime)}>
                  <Info size={16} />
                  <span>Transfer tepat sampai 3 digit terakhir (kode unik {b.uniqueCode}) supaya admin bisa langsung mencocokkan pembayaranmu.</span>
                </p>
              )}
              <div className={styles.items} style={{ gap: 8 }}>
                <p className={styles.strong} style={{ fontSize: 14 }}>
                  Cara transfer
                </p>
                <ol className={styles.howTo}>
                  {transferHowTo(bank).map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ol>
              </div>
            </Card>

            <Card title="Upload bukti transfer" aside={<span className={styles.cardAside}>JPG, PNG, PDF · maks 5 MB</span>}>
              <ProofForm
                code={b.bookingId}
                booking={{ slug: b.slug, id: b.bookingId }}
                total={b.total}
                previous={lastRejected ?? undefined}
                defaultSender={memberName}
                helper="Bayar nanti? Booking tersimpan di Aktivitas saya — upload bukti bisa dilakukan dari sana sebelum batas waktu."
              />
            </Card>
          </div>
          {summary}
        </div>
      </CheckoutShell>
    );
  }

  const hero = {
    awaiting_verification: {
      icon: <Hourglass size={28} />,
      tone: "",
      title: "Bukti transfer terkirim",
      text: `Slot kamu sudah diamankan. Admin mengecek mutasi rekening dan memverifikasi pembayaranmu ${verificationSla}.`,
    },
    paid: {
      icon: <CircleCheck size={28} />,
      tone: styles.heroIconGreen,
      title: "Pembayaran terverifikasi",
      text: "Kamu terdaftar di activity ini. E-ticket & QR check-in ada di halaman detail sesi.",
    },
    cancelled: {
      icon: <XCircle size={28} />,
      tone: styles.heroIconRed,
      title: "Booking dibatalkan",
      text:
        b.rejections >= MAX_REJECTIONS
          ? "Bukti transfer ditolak 3 kali, jadi booking dibatalkan. Hubungi admin bila kamu sudah transfer."
          : "Tidak ada bukti transfer sampai batas waktu, jadi slot dilepas. Kamu bisa booking lagi selama slot masih ada.",
    },
  }[b.stage];

  return (
    <CheckoutShell breadcrumb={crumbs} back={back} title={hero.title} subtitle={subtitle} step={null}>
      <div className={styles.body}>
        <div className={styles.main}>
          <Card>
            <div className={styles.hero}>
              <span className={cx(styles.heroIcon, hero.tone)}>{hero.icon}</span>
              <div className={styles.items} style={{ gap: 8 }}>
                <p className={styles.heroTitle}>{hero.title}</p>
                <p className={styles.heroText}>{hero.text}</p>
              </div>
            </div>
          </Card>

          {b.stage === "awaiting_verification" && pendingProof && (
            <Card title="Bukti transfer kamu" aside={<ReplaceProof code={b.bookingId} booking={{ slug: b.slug, id: b.bookingId }} total={b.total} previous={pendingProof} defaultSender={memberName} />}>
              <div className={styles.person}>
                <a href={proofHref(pendingProof.id)} target="_blank" rel="noreferrer" className={cx(styles.filePreview, styles.filePreviewLarge)} aria-label="Lihat bukti transfer">
                  {pendingProof.mime.startsWith("image/") ? (
                    // eslint-disable-next-line @next/next/no-img-element -- file privat lewat route ber-otorisasi
                    <img src={proofHref(pendingProof.id)} alt="Bukti transfer" />
                  ) : (
                    <FileText size={28} />
                  )}
                </a>
                <KV
                  rows={[
                    ["Pengirim", `${pendingProof.senderName} · ${pendingProof.senderBank}`],
                    ["Jumlah", rp(pendingProof.amount)],
                    ["Tanggal transfer", fmtDate(`${pendingProof.transferDate}T12:00:00+07:00`)],
                    ["Dikirim", fmtDateTime(pendingProof.uploadedAt)],
                  ]}
                />
              </div>
              <p className={styles.note}>
                <Info size={16} />
                <span>Bukti masih bisa diganti selama belum diverifikasi admin.</span>
              </p>
            </Card>
          )}

          <div className={styles.actionsRow}>
            {b.stage === "cancelled" ? (
              <Link href={`/activity/sesi/${b.slug}`} className={styles.primary}>
                Lihat activity
              </Link>
            ) : (
              <Link href={`/akun/aktivitas/${b.slug}`} className={styles.primary}>
                Lihat detail sesi
              </Link>
            )}
          </div>
        </div>
        {summary}
      </div>
    </CheckoutShell>
  );
}
