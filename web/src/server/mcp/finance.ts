import "server-only";
import { z } from "zod";
import { formatRupiahPlain } from "@/lib/admin-labels";
import { accountBalances } from "@/lib/finance/reports";
import type { FinAccount, FinCategory, FinTx, FinanceData } from "@/lib/finance/types";
import { selectableCategory } from "@/lib/finance/views";
import { PUBLIC_SITE_URL } from "@/lib/wa-invite";
import { deleteTransaction, saveTransaction } from "@/server/admin/actions/finance";
import { financeRole, getFinanceData } from "@/server/admin/finance-repo";
import { getAdminSession } from "@/server/admin/session";

/**
 * Alat MCP Keuangan: Claude mencatat transaksi dari email notifikasi (Kuyy, KlikBCA Bisnis) atau permintaan admin.
 * Tidak ada jalur simpan sendiri — semua lewat saveTransaction (form Catat transaksi di admin), jadi validasi,
 * izin (Super Admin / Pencatat keuangan), RLS & Log aktivitas sama persis dengan mencatat manual.
 *
 * Dua sumber dana Social Slay: Rekening BCA Social Slay (akun utama, bank_main) dan Pocket Social Slay (pocket).
 *  · Penarikan saldo Kuyy → masuk Pocket Social Slay (sejak 16 Des 2026; sebelumnya Rekening BCA). Tiket Kuyy sejak go-live sudah tercatat otomatis sebagai pemasukan
 *    di akun "Saldo Kuyy", jadi bagian yang ada di Saldo Kuyy dicatat sebagai TRANSFER (bukan pemasukan lagi, supaya
 *    omzet tidak dobel); sisanya (tiket sebelum go-live yang belum pernah tercatat) dicatat sebagai pemasukan Tiket.
 *    Sejak 1 Des 2026 selalu transfer penuh: tiket bisa ditarik sebelum activity-nya jalan, jadi Saldo Kuyy boleh
 *    minus sementara sampai activity selesai (pemasukan tiket tidak dobel).
 *  · Reimburse: owner membayar dulu pakai uang pribadi, lalu Pocket mentransfer ke rekening pribadi owner →
 *    PENGELUARAN dari Pocket dengan kategori sesuai barangnya (mis. Agoda → hotel), keterangan "dibayar <owner>".
 */

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
const text = (t: string, isError = false): ToolResult => ({ content: [{ type: "text", text: t }], ...(isError && { isError }) });
const rp = (v: number) => (v < 0 ? `−${formatRupiahPlain(-v)}` : formatRupiahPlain(v));
const KEUANGAN_LINK = `Buka di admin: ${PUBLIC_SITE_URL}/admin/keuangan/transaksi`;
/** Penarikan Kuyy sejak tanggal ini selalu dicatat sebagai transfer penuh (keputusan admin, 16 Des 2026). */
const FULL_TRANSFER_FROM = "2026-12-01";
const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// ── Memuat data & akses ───────────────────────────────────────────────────────
async function loadFinance(): Promise<FinanceData | ToolResult> {
  const session = await getAdminSession();
  if (session.mode === "denied") return text("Sesi akun MCP tidak aktif — cek MCP_ACTOR_EMAIL.", true);
  if (!financeRole(session)) {
    return text("Akun MCP (MCP_ACTOR_EMAIL) belum punya akses Keuangan. Di admin → Settings & Roles, beri role akun itu izin Keuangan (lihat = Pencatat keuangan, edit = akses penuh).", true);
  }
  return getFinanceData();
}

// ── Pencocokan akun / kategori / activity / trip ─────────────────────────────
const ACCOUNT_ALIASES: Record<string, string> = { bca: "bank_main", rekening: "bank_main", bank: "bank_main", pocket: "pocket", kuyy: "kuyy", kuy: "kuyy", kas: "cash", tunai: "cash", pg: "payment_gateway" };

export function resolveAccount(data: FinanceData, ref: string): FinAccount | { error: string } {
  const active = data.accounts.filter((a) => a.isActive);
  const q = norm(ref);
  const hit =
    active.find((a) => a.id === ref.trim()) ??
    active.find((a) => norm(a.name) === q) ??
    active.find((a) => a.systemKey === ref.trim()) ??
    (() => {
      const byName = active.filter((a) => norm(a.name).includes(q));
      if (byName.length === 1) return byName[0];
      const alias = Object.entries(ACCOUNT_ALIASES).find(([k]) => q.split(" ").includes(k))?.[1];
      return alias ? (active.find((a) => a.systemKey === alias) ?? active.find((a) => norm(a.name).includes(alias))) : undefined;
    })();
  return hit ?? { error: `Akun "${ref}" tidak ditemukan. Akun aktif: ${active.map((a) => a.name).join(", ")}.` };
}

function resolveCategory(data: FinanceData, kind: "income" | "expense", ref: string): FinCategory | { error: string } {
  const options = data.categories.filter((c) => c.kind === kind && selectableCategory(data, c));
  const q = norm(ref);
  const hit =
    options.find((c) => c.id === ref.trim() || norm(c.name) === q) ??
    (() => {
      const byName = options.filter((c) => norm(c.name).includes(q) || q.includes(norm(c.name)));
      if (byName.length === 1) return byName[0];
      const byKeyword = options.filter((c) => c.keywords.some((k) => q.includes(norm(k)) && norm(k).length >= 3));
      return byKeyword.length === 1 ? byKeyword[0] : undefined;
    })();
  return (
    hit ?? {
      error: `Kategori ${kind === "income" ? "pemasukan" : "pengeluaran"} "${ref}" tidak jelas. Pilih salah satu: ${options.map((c) => c.name).join(", ")}. Belum ada yang cocok → tanyakan admin (kategori baru dibuat di Keuangan → Pengaturan).`,
    }
  );
}

function resolveActivity(data: FinanceData, ref: string): string | { error: string } {
  const q = norm(ref);
  const hits = data.sessions.filter((s) => s.id === ref.trim() || norm(s.title).includes(q));
  if (hits.length === 1) return hits[0].id;
  if (!hits.length) return { error: `Activity "${ref}" tidak ditemukan — pakai id dari list_activities.` };
  return { error: `"${ref}" cocok dengan ${hits.length} activity — pakai id-nya:\n${hits.slice(0, 10).map((s) => `- ${s.id} · ${s.title} · ${s.startsAt.slice(0, 10)}`).join("\n")}` };
}

function resolveTrip(data: FinanceData, ref: string): string | { error: string } {
  const q = norm(ref);
  const hits = data.trips.filter((t) => t.id === ref.trim() || norm(t.title).includes(q));
  if (hits.length === 1) return hits[0].id;
  return { error: hits.length ? `"${ref}" cocok dengan beberapa trip: ${hits.map((t) => `${t.title} (${t.id})`).join(", ")}` : `Trip "${ref}" tidak ditemukan. Trip: ${data.trips.map((t) => t.title).join(", ") || "—"}.` };
}

// ── Tampilan ─────────────────────────────────────────────────────────────────
const TYPE_LABEL: Record<FinTx["type"], string> = { income: "Pemasukan", expense: "Pengeluaran", transfer: "Transfer", owner_withdrawal: "Penarikan pemilik", owner_contribution: "Setor modal" };

function txLine(data: FinanceData, t: FinTx): string {
  const acc = (id: string | null) => data.accounts.find((a) => a.id === id)?.name ?? "—";
  const cat = data.categories.find((c) => c.id === t.categoryId)?.name;
  const where = t.type === "transfer" ? `${acc(t.accountId)} → ${acc(t.toAccountId)}` : acc(t.accountId);
  return `- ${t.code} · ${t.date} · ${TYPE_LABEL[t.type]} ${rp(t.amount)} · ${where}${cat ? ` · ${cat}` : ""} · ${t.description}${t.note ? ` (${t.note})` : ""}`;
}

/** Transaksi dengan tanggal & nominal sama di akun yang sama — kemungkinan sudah pernah dicatat (email dobel). */
function duplicates(data: FinanceData, date: string, amounts: number[], accountIds: string[]): FinTx[] {
  return data.transactions.filter(
    (t) => t.date === date && amounts.includes(t.amount) && (accountIds.includes(t.accountId) || (t.toAccountId !== null && accountIds.includes(t.toAccountId))),
  );
}

const balanceOn = (data: FinanceData, accountId: string, date: string) => accountBalances(data, date).get(accountId) ?? 0;

// ── Simpan lewat form Catat transaksi ────────────────────────────────────────
type TxDraft = {
  type: "income" | "expense" | "transfer";
  date: string;
  amount: number;
  accountId: string;
  toAccountId?: string;
  fee?: number;
  categoryId?: string;
  description?: string;
  counterparty?: string;
  note?: string;
  sessionId?: string;
  tripId?: string;
};

/** Transaksi dari kode TRX-… atau id. Baris biaya transfer → arahkan ke transfer induknya. */
function findTx(data: FinanceData, ref: string): FinTx | { error: string } {
  const q = ref.trim().toUpperCase();
  const tx = data.transactions.find((t) => t.id === ref.trim() || t.code.toUpperCase() === q);
  if (!tx) return { error: `Transaksi "${ref}" tidak ditemukan — cari kodenya dengan list_transactions.` };
  if (tx.parentId) {
    const parent = data.transactions.find((t) => t.id === tx.parentId);
    return { error: `${tx.code} adalah biaya transfer milik ${parent?.code ?? "transfer lain"} — ubah / hapus lewat transfer induknya (fee).` };
  }
  return tx;
}

/** Biaya transfer (baris pengeluaran anak) dari sebuah transfer. */
const feeOf = (data: FinanceData, tx: FinTx) => data.transactions.filter((t) => t.parentId === tx.id).reduce((s, t) => s + t.amount, 0);

async function save(d: TxDraft, id?: string) {
  const f = new FormData();
  const put = (k: string, v: string | number | undefined) => v !== undefined && v !== "" && f.set(k, String(v));
  put("id", id);
  put("type", d.type);
  put("date", d.date);
  put("amount", d.amount);
  put("accountId", d.accountId);
  put("toAccountId", d.toAccountId);
  put("fee", d.fee);
  put("categoryId", d.categoryId);
  put("description", d.description);
  put("counterparty", d.counterparty);
  put("note", d.note);
  put("sessionId", d.sessionId);
  put("tripId", d.tripId);
  return saveTransaction(f);
}

function draftLine(data: FinanceData, d: TxDraft): string {
  const acc = (id?: string) => data.accounts.find((a) => a.id === id)?.name ?? "—";
  const cat = data.categories.find((c) => c.id === d.categoryId)?.name;
  const where = d.type === "transfer" ? `${acc(d.accountId)} → ${acc(d.toAccountId)}` : `${d.type === "income" ? "masuk ke" : "dari"} ${acc(d.accountId)}`;
  const fee = d.type === "transfer" && d.fee ? ` · biaya ${rp(d.fee)} dicatat sebagai pengeluaran di ${acc(d.toAccountId)}` : "";
  return `- ${d.date} · ${TYPE_LABEL[d.type]} ${rp(d.amount)} · ${where}${cat ? ` · ${cat}` : ""}${d.description ? ` · "${d.description}"` : ""}${d.counterparty ? ` · pihak: ${d.counterparty}` : ""}${d.note ? ` · catatan: ${d.note}` : ""}${fee}`;
}

/** Pratinjau / simpan beberapa draft berurutan (berhenti di yang gagal, yang sudah tersimpan dilaporkan). */
async function commit(data: FinanceData, drafts: TxDraft[], opts: { dryRun: boolean; allowDuplicate: boolean; head: string[] }): Promise<ToolResult> {
  const dups = drafts.flatMap((d) => duplicates(data, d.date, [d.amount, d.amount - (d.fee ?? 0)], [d.accountId, ...(d.toAccountId ? [d.toAccountId] : [])]));
  const unique = [...new Map(dups.map((t) => [t.id, t])).values()];
  const dupBlock = unique.length ? ["", "⚠️ Mungkin sudah pernah dicatat (tanggal, nominal & akun sama):", ...unique.map((t) => txLine(data, t))] : [];
  if (opts.dryRun) {
    return text(
      [
        ...opts.head,
        "Akan dicatat (BELUM disimpan):",
        ...drafts.map((d) => draftLine(data, d)),
        ...dupBlock,
        "",
        unique.length
          ? "Tanyakan admin apakah ini transaksi yang sama. Bila memang transaksi baru, simpan dengan dry_run false dan allow_duplicate true."
          : "Tunjukkan ke admin; setelah setuju panggil lagi dengan dry_run false.",
      ].join("\n"),
    );
  }
  if (unique.length && !opts.allowDuplicate) return text([...opts.head, "Belum disimpan — ada transaksi serupa:", ...dupBlock.slice(2), "", "Bila admin bilang ini transaksi baru, panggil lagi dengan allow_duplicate true."].join("\n"), true);
  const saved: string[] = [];
  for (const d of drafts) {
    const res = await save(d);
    if (!res.ok) {
      const fields = "fields" in res && res.fields ? Object.values(res.fields).join("; ") : "";
      return text([...opts.head, ...(saved.length ? ["Sudah tersimpan:", ...saved] : []), `Gagal menyimpan ${draftLine(data, d).slice(2)}: ${res.error}${fields ? ` — ${fields}` : ""}`].join("\n"), true);
    }
    saved.push(`- ${res.message}`);
  }
  return text([...opts.head, "Tersimpan:", ...saved, KEUANGAN_LINK].join("\n"));
}

// ── Skema input ──────────────────────────────────────────────────────────────
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Tanggal uang bergerak (WIB), YYYY-MM-DD — dari email / mutasi");
const rupiah = z.number().int().positive().max(10_000_000_000);
const accountRef = "Akun: nama (mis. \"Rekening BCA Social Slay\", \"Pocket Social Slay\"), singkatan (bca, pocket, kuyy, kas) atau id dari finance_overview";
const dryRun = z.boolean().default(true).describe("true (default) = pratinjau TANPA menyimpan; false = simpan, HANYA setelah admin setuju");
const allowDuplicate = z.boolean().default(false).describe("true = tetap simpan walau ada transaksi dengan tanggal, nominal & akun sama (setelah admin memastikan ini transaksi baru)");
const link = {
  activity: z.string().optional().describe("Kaitkan ke activity (id dari list_activities atau judul) — muncul di Keuangan → Per event"),
  trip: z.string().optional().describe("Kaitkan ke trip Tennis Escape (id atau judul), mis. hotel / transport trip"),
};

const listInput = z.object({
  from: date.optional().describe("Dari tanggal (YYYY-MM-DD)"),
  to: date.optional().describe("Sampai tanggal (YYYY-MM-DD)"),
  account: z.string().optional().describe(accountRef),
  type: z.enum(["income", "expense", "transfer", "owner_withdrawal", "owner_contribution"]).optional(),
  query: z.string().optional().describe("Cari di keterangan / pihak / catatan / kode TRX"),
  amount: z.number().int().optional().describe("Nominal persis (Rupiah)"),
  limit: z.number().int().min(1).max(200).default(30),
});

const txRef = z.string().min(1).describe("Kode transaksi TRX-… (dari list_transactions) atau id-nya");

const updateTxInput = z.object({
  transaction: txRef,
  date: date.optional(),
  amount: rupiah.optional().describe("Nominal baru (Rupiah). Transfer: jumlah yang keluar dari akun asal"),
  account: z.string().optional().describe(`${accountRef}. Pemasukan: akun penerima; pengeluaran / transfer: akun asal`),
  to_account: z.string().optional().describe("Transfer saja: akun tujuan baru"),
  fee: z.number().int().min(0).optional().describe("Transfer saja: biaya / potongan baru (0 = hapus biaya)"),
  category: z.string().optional().describe("Pemasukan / pengeluaran: kategori baru"),
  description: z.string().max(200).optional(),
  counterparty: z.string().max(120).optional(),
  note: z.string().max(500).optional().describe('Catatan baru; "" = kosongkan'),
  dry_run: dryRun,
});

const deleteTxInput = z.object({
  transaction: txRef,
  reason: z.string().max(200).optional().describe("Alasan, mis. \"salah catat — tidak ada di email penarikan\""),
  confirm: z.boolean().default(false).describe("false (default) = hanya tampilkan yang akan dihapus; true = hapus, HANYA setelah admin setuju"),
});

const recordInput = z.object({
  type: z.enum(["income", "expense", "transfer"]).describe("income = pemasukan, expense = pengeluaran, transfer = pindah uang antar akun Social Slay"),
  date,
  amount: rupiah.describe("Nominal (Rupiah). Transfer: jumlah yang keluar dari akun asal"),
  account: z.string().min(1).describe(`${accountRef}. Pemasukan: akun yang menerima; pengeluaran / transfer: akun asal`),
  to_account: z.string().optional().describe("Transfer saja: akun tujuan"),
  fee: z.number().int().min(0).optional().describe("Transfer saja: biaya / potongan (dicatat sebagai pengeluaran di akun tujuan)"),
  category: z.string().optional().describe("Pemasukan / pengeluaran: nama kategori (lihat finance_overview)"),
  description: z.string().max(200).optional().describe("Keterangan singkat; kosong = nama kategori — pihak"),
  counterparty: z.string().max(120).optional().describe("Vendor / pembayar, mis. Agoda"),
  note: z.string().max(500).optional().describe("Catatan, mis. nomor referensi email / mutasi"),
  ...link,
  allow_duplicate: allowDuplicate,
  dry_run: dryRun,
});

const withdrawalInput = z.object({
  date,
  amount: rupiah.describe("Nominal yang MASUK ke akun tujuan (dari email penarikan Kuyy / mutasi)"),
  fee: z.number().int().min(0).default(0).describe("Potongan Kuyy saat penarikan, bila email menyebutkannya (jumlah ditarik − jumlah diterima). Tidak ada → 0"),
  to_account: z.string().default("pocket").describe(`${accountRef}. Default Pocket Social Slay (penarikan Kuyy masuk ke Pocket)`),
  reference: z.string().max(120).optional().describe("Nomor / ID penarikan Kuyy atau referensi mutasi BCA"),
  mode: z
    .enum(["auto", "transfer", "income"])
    .default("auto")
    .describe(
      "auto (disarankan) = penarikan sejak 2026-12-01: seluruhnya transfer Saldo Kuyy → Pocket (Saldo Kuyy boleh minus bila tiket activity yang belum selesai ikut ditarik). Sebelum itu: bagian yang ada di Saldo Kuyy = transfer, sisanya pemasukan Tiket activity. transfer / income = paksa salah satu (hanya bila admin minta)",
    ),
  note: z.string().max(400).optional().describe("Catatan tambahan, mis. \"email Kuyy + KlikBCA Bisnis 2 Des\""),
  allow_duplicate: allowDuplicate,
  dry_run: dryRun,
});

const reimburseInput = z.object({
  date: date.describe("Tanggal transfer reimburse dari Pocket ke rekening pribadi owner (YYYY-MM-DD)"),
  amount: rupiah.describe("Nominal reimburse (Rupiah)"),
  item: z.string().min(1).max(120).describe("Barang / jasa yang dibayar owner, mis. \"Agoda\" atau \"Hotel Agoda trip Bali\""),
  category: z.string().min(1).describe("Kategori pengeluaran sesuai barangnya (lihat finance_overview); tidak jelas → tanyakan admin"),
  paid_by: z.string().min(1).max(80).describe("Nama owner yang membayar dulu & menerima reimburse"),
  from_account: z.string().default("pocket").describe(`${accountRef}. Default Pocket Social Slay`),
  vendor: z.string().max(120).optional().describe("Vendor bila beda dari item, mis. Agoda"),
  note: z.string().max(300).optional().describe("Catatan tambahan, mis. nomor booking"),
  ...link,
  allow_duplicate: allowDuplicate,
  dry_run: dryRun,
});

/** Activity & trip opsional → id, atau pesan error. */
function links(data: FinanceData, args: { activity?: string; trip?: string }): { sessionId?: string; tripId?: string } | { error: string } {
  const out: { sessionId?: string; tripId?: string } = {};
  if (args.activity) {
    const s = resolveActivity(data, args.activity);
    if (typeof s !== "string") return s;
    out.sessionId = s;
  }
  if (args.trip) {
    const t = resolveTrip(data, args.trip);
    if (typeof t !== "string") return t;
    out.tripId = t;
  }
  return out;
}

// ── Tools ────────────────────────────────────────────────────────────────────
export const FINANCE_TOOLS = [
  {
    name: "finance_overview",
    description: "Keuangan Slay Club: akun (Rekening BCA Social Slay, Pocket Social Slay, Saldo Kuyy, …) beserta saldonya hari ini, dan kategori pemasukan / pengeluaran yang bisa dipakai. Panggil sebelum mencatat transaksi.",
    schema: z.object({}),
    run: async (): Promise<ToolResult> => {
      const data = await loadFinance();
      if ("content" in data) return data;
      const bal = accountBalances(data, data.today);
      const cats = (kind: "income" | "expense") =>
        data.categories.filter((c) => c.kind === kind && selectableCategory(data, c)).map((c) => `- ${c.name}${c.note ? ` — ${c.note}` : ""}`);
      return text(
        [
          `Saldo per ${data.today}:`,
          ...data.accounts.filter((a) => a.isActive).map((a) => `- ${a.name} (${a.systemKey ?? a.type}): ${rp(bal.get(a.id) ?? 0)} · id ${a.id}${a.note ? ` · ${a.note}` : ""}`),
          "",
          "Kategori pemasukan:",
          ...cats("income"),
          "",
          "Kategori pengeluaran:",
          ...cats("expense"),
          "",
          `Go-live Keuangan: ${data.settings.goLiveDate} (tiket Kuyy activity sejak tanggal ini otomatis masuk Saldo Kuyy saat activity selesai).`,
        ].join("\n"),
      );
    },
  },
  {
    name: "list_transactions",
    description: "Cari transaksi Keuangan (tanggal, akun, jenis, kata kunci, nominal) — mis. untuk mengecek apakah penarikan / reimburse sudah pernah dicatat.",
    schema: listInput,
    run: async (args: z.infer<typeof listInput>): Promise<ToolResult> => {
      const data = await loadFinance();
      if ("content" in data) return data;
      let accountId: string | undefined;
      if (args.account) {
        const a = resolveAccount(data, args.account);
        if ("error" in a) return text(a.error, true);
        accountId = a.id;
      }
      const q = args.query ? norm(args.query) : "";
      const rows = data.transactions.filter(
        (t) =>
          (!args.from || t.date >= args.from) &&
          (!args.to || t.date <= args.to) &&
          (!args.type || t.type === args.type) &&
          (args.amount === undefined || t.amount === args.amount) &&
          (!accountId || t.accountId === accountId || t.toAccountId === accountId) &&
          (!q || norm([t.code, t.description, t.counterparty, t.note].filter(Boolean).join(" ")).includes(q)),
      );
      if (!rows.length) return text("Tidak ada transaksi yang cocok.");
      return text([`${rows.length} transaksi${rows.length > args.limit ? ` (ditampilkan ${args.limit} terbaru)` : ""}:`, ...rows.slice(0, args.limit).map((t) => txLine(data, t))].join("\n"));
    },
  },
  {
    name: "record_transaction",
    description:
      "Catat satu transaksi Keuangan (pemasukan / pengeluaran / transfer antar akun) — sama dengan Keuangan → Catat transaksi di admin. Default dry_run true: tunjukkan pratinjau ke admin, lalu simpan dengan dry_run false setelah admin setuju. Penarikan saldo Kuyy → pakai record_kuyy_withdrawal; reimburse ke owner → record_reimbursement.",
    schema: recordInput,
    run: async (args: z.infer<typeof recordInput>): Promise<ToolResult> => {
      const data = await loadFinance();
      if ("content" in data) return data;
      const account = resolveAccount(data, args.account);
      if ("error" in account) return text(account.error, true);
      const draft: TxDraft = { type: args.type, date: args.date, amount: args.amount, accountId: account.id, description: args.description, note: args.note };
      if (args.type === "transfer") {
        if (!args.to_account) return text("Transfer: isi to_account (akun tujuan).", true);
        const to = resolveAccount(data, args.to_account);
        if ("error" in to) return text(to.error, true);
        draft.toAccountId = to.id;
        draft.fee = args.fee;
      } else {
        if (!args.category) {
          const options = data.categories.filter((c) => c.kind === args.type && selectableCategory(data, c)).map((c) => c.name);
          return text(`Isi category: ${options.join(", ")}.`, true);
        }
        const cat = resolveCategory(data, args.type, args.category);
        if ("error" in cat) return text(cat.error, true);
        const l = links(data, args);
        if ("error" in l) return text(l.error, true);
        Object.assign(draft, { categoryId: cat.id, counterparty: args.counterparty, ...l });
      }
      return commit(data, [draft], { dryRun: args.dry_run, allowDuplicate: args.allow_duplicate, head: [] });
    },
  },
  {
    name: "record_kuyy_withdrawal",
    description:
      "Catat penarikan saldo Kuyy ke Pocket Social Slay (default; akun lain lewat to_account). Mode auto: penarikan sejak 2026-12-01 seluruhnya TRANSFER Saldo Kuyy → Pocket (pemasukan tiket dicatat saat activity selesai; Saldo Kuyy boleh minus sementara bila tiket activity yang belum jalan ikut ditarik). Penarikan sebelum itu: bagian yang ada di Saldo Kuyy = transfer, sisanya (tiket sebelum go-live) PEMASUKAN Tiket activity. Potongan Kuyy → pengeluaran Biaya platform Kuyy. Default dry_run true: tunjukkan pratinjau, simpan setelah admin setuju. Satu panggilan = satu penarikan.",
    schema: withdrawalInput,
    run: async (args: z.infer<typeof withdrawalInput>): Promise<ToolResult> => {
      const data = await loadFinance();
      if ("content" in data) return data;
      const bank = resolveAccount(data, args.to_account);
      if ("error" in bank) return text(bank.error, true);
      const kuyy = data.accounts.find((a) => a.systemKey === "kuyy");
      if (!kuyy) return text("Akun Saldo Kuyy tidak ditemukan di Keuangan.", true);
      const ticket = data.categories.find((c) => c.systemKey === "ticket");
      const kuyyFee = data.categories.find((c) => c.systemKey === "kuyy_fee");
      if (!ticket || (args.fee && !kuyyFee)) return text("Kategori Tiket activity / Biaya platform Kuyy tidak ditemukan.", true);

      const gross = args.amount + args.fee; // jumlah yang keluar dari Kuyy
      const kuyyBalance = balanceOn(data, kuyy.id, args.date);
      // Sejak FULL_TRANSFER_FROM: selalu transfer penuh. Tiket bisa ditarik sebelum activity-nya jalan, padahal
      // pemasukannya baru masuk Saldo Kuyy saat activity selesai → Saldo Kuyy boleh minus sementara (bukan pemasukan
      // baru, supaya tidak dobel). Sebelum tanggal itu: sisa di luar Saldo Kuyy = tiket sebelum go-live → pemasukan.
      const fullTransfer = args.mode === "transfer" || (args.mode === "auto" && args.date >= FULL_TRANSFER_FROM);
      const transferPart = args.mode === "income" ? 0 : fullTransfer ? gross : Math.min(Math.max(kuyyBalance, 0), gross);
      const incomePart = gross - transferPart;
      const negative = transferPart > kuyyBalance;
      const ref = args.reference ? ` · ref ${args.reference}` : "";
      const note = [args.reference && `Ref ${args.reference}`, args.note].filter(Boolean).join(" · ") || undefined;
      const drafts: TxDraft[] = [];
      // Potongan ikut transfer bila muat (biaya transfer harus < jumlah transfer); kalau tidak, dicatat terpisah.
      const feeOnTransfer = args.fee > 0 && transferPart > args.fee;
      if (transferPart > 0) {
        drafts.push({ type: "transfer", date: args.date, amount: transferPart, accountId: kuyy.id, toAccountId: bank.id, fee: feeOnTransfer ? args.fee : undefined, description: `Penarikan saldo Kuyy → ${bank.name}${ref}`, note });
      }
      if (incomePart > 0) {
        drafts.push({ type: "income", date: args.date, amount: incomePart, accountId: bank.id, categoryId: ticket.id, counterparty: "Kuyy", description: `Penarikan saldo Kuyy${transferPart ? " (tiket sebelum go-live)" : ""}${ref}`, note });
      }
      if (args.fee > 0 && !feeOnTransfer) {
        drafts.push({ type: "expense", date: args.date, amount: args.fee, accountId: bank.id, categoryId: kuyyFee!.id, counterparty: "Kuyy", description: `Potongan penarikan saldo Kuyy${ref}`, note });
      }
      const minus = negative
        ? ` Saldo Kuyy di Keuangan pada ${args.date} ${rp(kuyyBalance)} → jadi ${rp(kuyyBalance - transferPart)}: ada tiket activity yang belum selesai ikut ditarik. Minus ini tertutup otomatis saat activity-nya selesai (tiket masuk Saldo Kuyy).`
        : "";
      const why =
        args.mode !== "auto"
          ? `Mode ${args.mode} (dipilih admin).${minus}`
          : fullTransfer
            ? `Penarikan sejak ${FULL_TRANSFER_FROM} → seluruhnya transfer Saldo Kuyy → ${bank.name} (pemasukan tiket dicatat saat activity selesai).${minus}`
          : transferPart === gross
            ? "Seluruhnya ada di Saldo Kuyy (tiket sudah tercatat sebagai pemasukan) → dicatat sebagai transfer, bukan pemasukan baru."
            : transferPart === 0
              ? `Saldo Kuyy di Keuangan pada tanggal itu ${rp(kuyyBalance)} → tiketnya belum pernah tercatat (mis. activity sebelum go-live ${data.settings.goLiveDate}), jadi dicatat sebagai pemasukan Tiket activity.`
              : `Saldo Kuyy di Keuangan ${rp(kuyyBalance)} → bagian itu dicatat sebagai transfer; sisanya ${rp(incomePart)} belum pernah tercatat, jadi pemasukan Tiket activity.`;
      return commit(data, drafts, {
        dryRun: args.dry_run,
        allowDuplicate: args.allow_duplicate,
        head: [`Penarikan saldo Kuyy ${rp(gross)}${args.fee ? ` (potongan ${rp(args.fee)}, diterima ${rp(args.amount)})` : ""} → ${bank.name}, ${args.date}.`, why, `${bank.name} bertambah ${rp(args.amount)}.`, ""],
      });
    },
  },
  {
    name: "record_reimbursement",
    description:
      "Catat reimburse dari Pocket Social Slay ke rekening pribadi owner untuk barang / jasa yang dibayar owner dulu, sebagai PENGELUARAN sesuai barangnya (mis. Agoda → kategori hotel / transport, keterangan \"Agoda · dibayar <owner>\"). Bukan penarikan pemilik. Default dry_run true: tunjukkan pratinjau, simpan setelah admin setuju.",
    schema: reimburseInput,
    run: async (args: z.infer<typeof reimburseInput>): Promise<ToolResult> => {
      const data = await loadFinance();
      if ("content" in data) return data;
      const from = resolveAccount(data, args.from_account);
      if ("error" in from) return text(from.error, true);
      const cat = resolveCategory(data, "expense", args.category);
      if ("error" in cat) return text(cat.error, true);
      const l = links(data, args);
      if ("error" in l) return text(l.error, true);
      const draft: TxDraft = {
        type: "expense",
        date: args.date,
        amount: args.amount,
        accountId: from.id,
        categoryId: cat.id,
        description: `${args.item} · dibayar ${args.paid_by}`,
        counterparty: args.vendor ?? args.item,
        note: [`Reimburse dari ${from.name} ke rekening pribadi ${args.paid_by}`, args.note].filter(Boolean).join(" · "),
        ...l,
      };
      const bal = balanceOn(data, from.id, args.date);
      const warn = bal < args.amount ? [`Catatan: saldo ${from.name} di Keuangan pada ${args.date} ${rp(bal)} — lebih kecil dari reimburse ini (saldo akan minus). Cek apakah ada uang masuk ke ${from.name} yang belum dicatat.`, ""] : [];
      return commit(data, [draft], { dryRun: args.dry_run, allowDuplicate: args.allow_duplicate, head: warn });
    },
  },
  {
    name: "update_transaction",
    description:
      "Ubah transaksi Keuangan yang sudah ada (kode TRX-… dari list_transactions): tanggal, nominal, akun, akun tujuan, biaya transfer, kategori, keterangan, pihak, catatan. Patch parsial: yang tidak dikirim tetap. Jenis transaksi tidak bisa diubah (hapus lalu catat ulang). Lewat form edit Keuangan (aturan & izin sama). Default dry_run true: tunjukkan lama → baru, simpan setelah admin setuju.",
    schema: updateTxInput,
    run: async (args: z.infer<typeof updateTxInput>): Promise<ToolResult> => {
      const data = await loadFinance();
      if ("content" in data) return data;
      const tx = findTx(data, args.transaction);
      if ("error" in tx) return text(tx.error, true);
      if (tx.type !== "income" && tx.type !== "expense" && tx.type !== "transfer") return text(`${tx.code} (${TYPE_LABEL[tx.type]}) tidak bisa diubah lewat Claude — ubah di admin Keuangan.`, true);
      const oldFee = feeOf(data, tx);
      const next: TxDraft = { type: tx.type, date: tx.date, amount: tx.amount, accountId: tx.accountId, toAccountId: tx.toAccountId ?? undefined, fee: oldFee || undefined, categoryId: tx.categoryId ?? undefined, description: tx.description, counterparty: tx.counterparty ?? undefined, note: tx.note ?? undefined, sessionId: tx.sessionId ?? undefined, tripId: tx.tripId ?? undefined };
      if (args.date !== undefined) next.date = args.date;
      if (args.amount !== undefined) next.amount = args.amount;
      if (args.account !== undefined) {
        const a = resolveAccount(data, args.account);
        if ("error" in a) return text(a.error, true);
        next.accountId = a.id;
      }
      if (args.to_account !== undefined || args.fee !== undefined) {
        if (tx.type !== "transfer") return text("to_account & fee hanya untuk transfer.", true);
      }
      if (args.to_account !== undefined) {
        const a = resolveAccount(data, args.to_account);
        if ("error" in a) return text(a.error, true);
        next.toAccountId = a.id;
      }
      if (args.fee !== undefined) next.fee = args.fee || undefined;
      if (args.category !== undefined) {
        if (tx.type === "transfer") return text("Transfer tidak punya kategori.", true);
        const c = resolveCategory(data, tx.type, args.category);
        if ("error" in c) return text(c.error, true);
        next.categoryId = c.id;
      }
      if (args.description !== undefined) next.description = args.description;
      if (args.counterparty !== undefined) next.counterparty = args.counterparty;
      if (args.note !== undefined) next.note = args.note;

      const acc = (id?: string | null) => data.accounts.find((a) => a.id === id)?.name ?? "—";
      const cat = (id?: string | null) => data.categories.find((c) => c.id === id)?.name ?? "—";
      const show = (v: string | undefined | null) => (v ? `"${v}"` : "(kosong)");
      const changes = [
        next.date !== tx.date && `- Tanggal: ${tx.date} → ${next.date}`,
        next.amount !== tx.amount && `- Nominal: ${rp(tx.amount)} → ${rp(next.amount)}`,
        next.accountId !== tx.accountId && `- ${tx.type === "income" ? "Akun" : "Akun asal"}: ${acc(tx.accountId)} → ${acc(next.accountId)}`,
        tx.type === "transfer" && (next.toAccountId ?? null) !== tx.toAccountId && `- Akun tujuan: ${acc(tx.toAccountId)} → ${acc(next.toAccountId)}`,
        tx.type === "transfer" && (next.fee ?? 0) !== oldFee && `- Biaya transfer: ${rp(oldFee)} → ${rp(next.fee ?? 0)}`,
        (next.categoryId ?? null) !== tx.categoryId && `- Kategori: ${cat(tx.categoryId)} → ${cat(next.categoryId)}`,
        next.description !== tx.description && `- Keterangan: ${show(tx.description)} → ${show(next.description)}`,
        (next.counterparty ?? null) !== tx.counterparty && `- Pihak: ${show(tx.counterparty)} → ${show(next.counterparty)}`,
        (next.note ?? null) !== tx.note && `- Catatan: ${show(tx.note)} → ${show(next.note)}`,
      ].filter((l): l is string => Boolean(l));
      const head = `${txLine(data, tx).slice(2)}${oldFee ? ` · biaya transfer ${rp(oldFee)}` : ""}`;
      if (!changes.length) return text(`${head}\nTidak ada perubahan — semua nilai sudah sama.`);
      if (args.dry_run) return text([head, "Perubahan (BELUM disimpan):", ...changes, "", "Tunjukkan ke admin; setelah setuju panggil lagi dengan dry_run false."].join("\n"));
      const res = await save(next, tx.id);
      if (!res.ok) {
        const fields = "fields" in res && res.fields ? Object.values(res.fields).join("; ") : "";
        return text(`Gagal menyimpan ${tx.code}: ${res.error}${fields ? ` — ${fields}` : ""}`, true);
      }
      return text([`${tx.code} diperbarui:`, ...changes, KEUANGAN_LINK].join("\n"));
    },
  },
  {
    name: "delete_transaction",
    description:
      "Hapus transaksi Keuangan (kode TRX-… dari list_transactions), mis. salah catat / dobel. Biaya transfernya ikut terhapus. Bisa dipulihkan dari admin Keuangan. Default hanya menampilkan apa yang akan dihapus; hapus dengan confirm true SETELAH admin setuju.",
    schema: deleteTxInput,
    run: async (args: z.infer<typeof deleteTxInput>): Promise<ToolResult> => {
      const data = await loadFinance();
      if ("content" in data) return data;
      const tx = findTx(data, args.transaction);
      if ("error" in tx) return text(tx.error, true);
      const fee = data.transactions.filter((t) => t.parentId === tx.id);
      const lines = [txLine(data, tx), ...fee.map((t) => `${txLine(data, t)} (biaya transfer, ikut terhapus)`)];
      if (!args.confirm) return text(["Akan dihapus (BELUM dihapus):", ...lines, "", "Tunjukkan ke admin; setelah setuju panggil lagi dengan confirm true."].join("\n"));
      const res = await deleteTransaction(tx.id, args.reason);
      if (!res.ok) return text(`Gagal menghapus ${tx.code}: ${res.error}`, true);
      return text(["Dihapus:", ...lines, res.message, KEUANGAN_LINK].join("\n"));
    },
  },
] as const;
