"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { AdminIcon } from "@/components/admin/ui/AdminIcon";
import { AdminButton } from "@/components/admin/ui/AdminUI";
import { toast } from "@/components/admin/ui/Toaster";
import { cx } from "@/lib/cx";
import { amountDigits, amountDisplay, dateLabel, rp } from "@/lib/finance/format";
import { closeCourtPackage, deleteCourtPackage, saveCourtPackage, syncCourtPackage, type CourtPackageFieldErrors } from "@/server/admin/actions/court-packages";
import type { CourtPackageView, CourtVenue } from "@/server/admin/court-packages-repo";
import styles from "./Finance.module.css";
import own from "./CourtPackages.module.css";
import { FinanceModal } from "./FinanceModal";

type Option = { id: string; name: string };
type Form = { id?: string; venueId: string; title: string; sessionsTotal: string; totalAmount: string; paidOn: string; startDate: string; accountId: string; note: string };

const STATUS: Record<CourtPackageView["status"], { label: string; cls: string }> = {
  active: { label: "Aktif", cls: styles.pillLime },
  used_up: { label: "Kuota habis", cls: styles.pillNavy },
  closed: { label: "Ditutup", cls: styles.pillPink },
};

/** Keuangan → Paket lapangan: daftar paket sewa lapangan bayar di muka + form buat / ubah / tutup. */
export function CourtPackagesView({ packages, venues, accounts, defaultAccountId, today }: { packages: CourtPackageView[]; venues: CourtVenue[]; accounts: Option[]; defaultAccountId: string; today: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [form, setForm] = useState<Form | null>(null);
  const [fields, setFields] = useState<CourtPackageFieldErrors>({});
  const [closing, setClosing] = useState<{ pkg: CourtPackageView; date: string } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const blank = (): Form => ({ venueId: "", title: "", sessionsTotal: "10", totalAmount: "", paidOn: today, startDate: today, accountId: defaultAccountId, note: "" });
  const edit = (p: CourtPackageView): Form => ({ id: p.id, venueId: p.venueId, title: p.title, sessionsTotal: String(p.sessionsTotal), totalAmount: String(p.totalAmount), paidOn: p.paidOn, startDate: p.startDate, accountId: p.accountId, note: p.note ?? "" });
  const openForm = (f: Form) => {
    setFields({});
    setForm(f);
  };

  const run = (fn: () => Promise<{ ok: boolean }>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      toast.result(r as Parameters<typeof toast.result>[0]);
      if (r.ok) {
        after?.();
        router.refresh();
      }
    });

  const submit = () => {
    if (!form) return;
    start(async () => {
      const r = await saveCourtPackage({ ...form, sessionsTotal: Number(form.sessionsTotal || 0), totalAmount: Number(form.totalAmount || 0) });
      if (!r.ok) {
        setFields(r.fields ?? {});
        if (!r.fields) toast.result(r);
        return;
      }
      toast.result(r);
      setForm(null);
      router.refresh();
    });
  };

  const n = Number(form?.sessionsTotal || 0);
  const total = Number(form?.totalAmount || 0);
  const preview = n > 0 && total > 0 ? Math.floor(total / n) : null;
  const venueOptions = venues.filter((v) => v.isActive || v.id === form?.venueId);
  const err = (k: keyof CourtPackageFieldErrors) => fields[k] && <span className={styles.errorText}>{fields[k]}</span>;

  return (
    <>
      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <div>
            <h3 className={styles.panelTitle}>Paket sewa lapangan</h3>
            <p className={styles.panelSub}>
              Bayar sekali di depan untuk beberapa sesi. Biaya dibagi rata per sesi dan otomatis dikaitkan ke activity di venue yang sama (urut tanggal, mulai tanggal berlaku) sampai kuota habis — laba per activity tetap terlacak.
            </p>
          </div>
          <AdminButton variant="primary" icon="plus-bold" onClick={() => openForm(blank())}>
            Buat paket
          </AdminButton>
        </div>

        {packages.length === 0 ? (
          <div className={styles.empty}>
            <span className={styles.emptyIcon}>
              <AdminIcon name="calendar-dots" size={26} />
            </span>
            <p className={styles.emptyTitle}>Belum ada paket lapangan</p>
            <p>Catat pembayaran paket (mis. 10 sesi di satu venue) — biayanya masuk ke tiap activity secara otomatis.</p>
          </div>
        ) : (
          <div className={own.list}>
            {packages.map((p) => {
              const st = STATUS[p.status];
              const expanded = openId === p.id;
              return (
                <article key={p.id} className={own.card}>
                  <div className={own.cardHead}>
                    <div className={own.cardTitle}>
                      <strong>{p.title}</strong>
                      <span className={styles.muted}>
                        {p.venueName} · dibayar {dateLabel(p.paidOn)} dari {p.accountName} · berlaku mulai {dateLabel(p.startDate)}
                        {p.closedOn && ` · ditutup ${dateLabel(p.closedOn)}`}
                      </span>
                    </div>
                    <span className={cx(styles.pill, st.cls)}>{st.label}</span>
                  </div>

                  <div className={own.stats}>
                    <div>
                      <span className={own.statLabel}>Sesi terpakai</span>
                      <span className={own.statValue}>
                        {p.used} / {p.sessionsTotal}
                      </span>
                    </div>
                    <div>
                      <span className={own.statLabel}>Biaya per sesi</span>
                      <span className={own.statValue}>{rp(p.perSession)}</span>
                    </div>
                    <div>
                      <span className={own.statLabel}>Total bayar</span>
                      <span className={own.statValue}>{rp(p.totalAmount)}</span>
                    </div>
                    <div>
                      <span className={own.statLabel}>Sisa nilai</span>
                      <span className={own.statValue}>{rp(p.remaining)}</span>
                    </div>
                  </div>
                  <div className={own.bar} aria-hidden>
                    <i style={{ width: `${Math.min(100, (p.used / p.sessionsTotal) * 100)}%` }} />
                  </div>
                  {p.note && <p className={own.note}>{p.note}</p>}

                  <div className={own.cardActions}>
                    <button type="button" className={styles.link} onClick={() => setOpenId(expanded ? null : p.id)} aria-expanded={expanded}>
                      <AdminIcon name={expanded ? "caret-down" : "caret-right"} size={14} /> {p.links.length} activity terkait
                    </button>
                    <span className={own.spacer} />
                    <button type="button" className={styles.link} disabled={pending} onClick={() => openForm(edit(p))}>
                      <AdminIcon name="pencil-simple" size={14} /> Ubah
                    </button>
                    {p.closedOn ? (
                      <button type="button" className={styles.link} disabled={pending} onClick={() => run(() => closeCourtPackage(p.id, null))}>
                        Buka lagi
                      </button>
                    ) : (
                      <button type="button" className={styles.link} disabled={pending} onClick={() => setClosing({ pkg: p, date: today })}>
                        Tutup paket
                      </button>
                    )}
                    <button type="button" className={styles.link} disabled={pending} onClick={() => run(() => syncCourtPackage(p.id))}>
                      <AdminIcon name="arrows-clockwise" size={14} /> Sinkron
                    </button>
                    <button
                      type="button"
                      className={cx(styles.link, own.danger)}
                      disabled={pending}
                      onClick={() => {
                        if (window.confirm(`Hapus "${p.title}"? Transaksi bayar & biaya per activity-nya ikut dihapus.`)) run(() => deleteCourtPackage(p.id));
                      }}
                    >
                      Hapus
                    </button>
                  </div>

                  {expanded && (
                    <ul className={own.links}>
                      {p.links.length === 0 && <li className={styles.muted}>Belum ada activity di venue ini sejak {dateLabel(p.startDate)}.</li>}
                      {p.links.map((l, i) => (
                        <li key={l.txId}>
                          <span className={own.slot}>{i + 1}</span>
                          {l.sessionId ? <Link href={`/admin/keuangan/event/${l.sessionId}`}>{l.title}</Link> : <span>{l.title}</span>}
                          <span className={styles.muted}>{dateLabel(l.date)}</span>
                          <span className={own.amount}>{rp(l.amount)}</span>
                        </li>
                      ))}
                      {p.closeTx && (
                        <li>
                          <span className={own.slot}>–</span>
                          <span>Sisa tidak terpakai (dibebankan saat ditutup)</span>
                          <span className={styles.muted}>{dateLabel(p.closeTx.date)}</span>
                          <span className={own.amount}>{rp(p.closeTx.amount)}</span>
                        </li>
                      )}
                    </ul>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <FinanceModal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? "Ubah paket lapangan" : "Buat paket lapangan"}
        subtitle="Uang keluar di tanggal bayar (pindah ke akun Sewa dibayar di muka); biaya sewa diakui per activity."
        footer={
          <>
            <span className={styles.footNote}>{preview !== null ? `≈ ${rp(preview)} per sesi (sisa pembulatan di sesi terakhir)` : "Biaya per sesi = total ÷ jumlah sesi"}</span>
            <div className={styles.actions}>
              <AdminButton onClick={() => setForm(null)}>Batal</AdminButton>
              <AdminButton variant="primary" disabled={pending} onClick={submit}>
                {form?.id ? "Simpan" : "Buat paket"}
              </AdminButton>
            </div>
          </>
        }
      >
        {form && (
          <div className={own.form}>
            <label className={styles.field}>
              <span>Venue</span>
              <select className={cx(styles.input, fields.venueId && styles.inputError)} value={form.venueId} onChange={(e) => setForm({ ...form, venueId: e.target.value })}>
                <option value="">Pilih venue…</option>
                {venueOptions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
              {err("venueId")}
            </label>
            <div className={styles.fieldRow}>
              <label className={styles.field}>
                <span>Jumlah sesi</span>
                <input className={cx(styles.input, fields.sessionsTotal && styles.inputError)} inputMode="numeric" value={form.sessionsTotal} onChange={(e) => setForm({ ...form, sessionsTotal: e.target.value.replace(/\D/g, "").slice(0, 3) })} />
                {err("sessionsTotal")}
              </label>
              <label className={styles.field}>
                <span>Total bayar</span>
                <span className={styles.money}>
                  <span>Rp</span>
                  <input className={cx(styles.input, fields.totalAmount && styles.inputError)} inputMode="numeric" value={amountDisplay(form.totalAmount)} onChange={(e) => setForm({ ...form, totalAmount: amountDigits(e.target.value) })} />
                </span>
                {err("totalAmount")}
              </label>
              <label className={styles.field}>
                <span>Tanggal bayar</span>
                <input type="date" className={cx(styles.input, fields.paidOn && styles.inputError)} max={today} value={form.paidOn} onChange={(e) => setForm({ ...form, paidOn: e.target.value })} />
                {err("paidOn")}
              </label>
              <label className={styles.field}>
                <span>Mulai berlaku</span>
                <input type="date" className={cx(styles.input, fields.startDate && styles.inputError)} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
                <small>Activity di venue ini sejak tanggal ini dikaitkan otomatis.</small>
                {err("startDate")}
              </label>
            </div>
            <label className={styles.field}>
              <span>Akun sumber</span>
              <select className={cx(styles.input, fields.accountId && styles.inputError)} value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })}>
                <option value="">Pilih akun…</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              {err("accountId")}
            </label>
            <label className={styles.field}>
              <span>
                Nama paket <span className={styles.optional}>(opsional)</span>
              </span>
              <input className={styles.input} maxLength={120} placeholder={`Paket ${form.sessionsTotal || "N"} sesi · ${venues.find((v) => v.id === form.venueId)?.name ?? "venue"}`} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </label>
            <label className={styles.field}>
              <span>
                Catatan <span className={styles.optional}>(opsional)</span>
              </span>
              <input className={styles.input} maxLength={500} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </label>
          </div>
        )}
      </FinanceModal>

      <FinanceModal
        open={!!closing}
        onClose={() => setClosing(null)}
        title="Tutup paket lapangan"
        subtitle={closing ? `${closing.pkg.title} · ${closing.pkg.used} dari ${closing.pkg.sessionsTotal} sesi terpakai` : undefined}
        footer={
          <div className={styles.actions}>
            <AdminButton onClick={() => setClosing(null)}>Batal</AdminButton>
            <AdminButton variant="primary" disabled={pending || !closing?.date} onClick={() => closing && run(() => closeCourtPackage(closing.pkg.id, closing.date), () => setClosing(null))}>
              Tutup paket
            </AdminButton>
          </div>
        }
      >
        {closing && (
          <div className={own.form}>
            <p className={styles.muted}>
              Sisa nilai yang belum terpakai{closing.pkg.remaining > 0 ? ` (saat ini ${rp(closing.pkg.remaining)})` : ""} dibebankan sebagai Sewa lapangan di tanggal tutup. Activity setelah tanggal ini tidak lagi masuk paket.
            </p>
            <label className={styles.field}>
              <span>Tanggal tutup</span>
              <input type="date" className={styles.input} min={closing.pkg.startDate} max={today} value={closing.date} onChange={(e) => setClosing({ ...closing, date: e.target.value })} />
            </label>
          </div>
        )}
      </FinanceModal>
    </>
  );
}
