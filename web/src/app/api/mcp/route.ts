import type { NextRequest } from "next/server";
import { runAsActor } from "@/lib/supabase/actor";
import { OWNER_CHAT_REFRESH_MIN, OWNER_CHAT_TTL_MIN } from "@/lib/office/types";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { mcpActor, mcpKeyOk } from "@/server/mcp/actor";
import { callTool, toolList } from "@/server/mcp/tools";

/**
 * Server MCP Slay Club (Streamable HTTP, tanpa sesi) — connector untuk Claude: import activity dari
 * event Kuyy lewat chat. URL connector: https://<domain>/api/mcp?key=<MCP_TOKEN>. Semua tulisan memakai
 * akun tim MCP_ACTOR_EMAIL (lihat server/mcp/actor).
 */

export const dynamic = "force-dynamic";

const PROTOCOL = "2025-06-18";
const INSTRUCTIONS =
  `Slay Club: import activity dari event Kuyy. Alur: (1) baca halaman event Kuyy (judul, tanggal, jam, venue, harga, kuota, deskripsi, link gambar event dari og:image untuk cover_url) dan file export peserta Kuyy (.xlsx) dari admin; (2) panggil preview_activity_import dan tunjukkan ringkasannya; (3) setelah admin setuju, panggil import_activity dengan data yang sama. Event yang belum ada pendaftarnya → participants kosong dan isi capacity (activity dibuat tanpa peserta). Activity yang sudah ada belum punya cover → set_activity_cover. Mengubah activity yang sudah ada: cari dengan list_activities (tanggal / judul / slug), panggil update_activity dengan dry_run true dan tunjukkan perubahannya, lalu simpan setelah admin setuju — kirim hanya field yang berubah. Peserta activity: list_participants untuk melihat; add_participant untuk satu member (ID Soslay / Kuy ID / nomor HP / nama) atau tamu (full_name + phone) — panggil dengan dry_run true dulu, tunjukkan siapa yang akan ditambahkan, lalu simpan setelah admin setuju (cocok lewat nama → simpan dengan ID Soslay-nya); import_participants (dry_run true dulu) untuk banyak baris dari file Kuyy; update_participant_payment untuk nominal / status bayar / jalur bayar (Kuy atau Manual) satu peserta — dry_run true dulu, simpan setelah admin setuju; bila diminta konfirmasi penautan ke member, tanyakan admin lalu kirim link_member; remove_participant hanya menampilkan siapa yang akan dihapus — hapus dengan confirm true setelah admin setuju. Event yang sudah lewat lalu baru diimpor: admin biasanya memakai points 0 (tanpa Slay Point) — tanyakan bila belum jelas. Keuangan (dua sumber dana: Rekening BCA Social Slay & Pocket Social Slay): panggil finance_overview dulu untuk akun, saldo & kategori. Penarikan saldo Kuyy ke rekening BCA (email penarikan Kuyy / notifikasi KlikBCA Bisnis) → record_kuyy_withdrawal, satu panggilan per penarikan, mode auto (sejak 1 Des 2026 seluruhnya transfer Saldo Kuyy → Pocket Social Slay (tujuan bawaan), Saldo Kuyy boleh minus sementara bila tiket activity yang belum selesai ikut ditarik; sebelum itu transfer dari Saldo Kuyy bila tiketnya sudah tercatat, sisanya pemasukan Tiket activity — jangan dicatat dobel). Reimburse dari Pocket ke rekening pribadi owner untuk barang yang dibayar owner → record_reimbursement sebagai pengeluaran dengan kategori sesuai barangnya (mis. Agoda, dibayar owner). Transaksi lain → record_transaction. Koreksi transaksi yang sudah tercatat (salah nominal / tanggal / akun / biaya, mis. setelah dicocokkan dengan email): cari kodenya dengan list_transactions, lalu update_transaction (dry_run true dulu, kirim hanya field yang berubah) atau delete_transaction untuk salah catat / dobel (tanpa confirm hanya menampilkan; hapus dengan confirm true setelah admin setuju). Semua alat keuangan default dry_run true: tunjukkan pratinjau, simpan dengan dry_run false setelah admin setuju; ada peringatan transaksi serupa → tanyakan admin, jangan langsung allow_duplicate. Kategori tidak jelas → tanyakan admin. Modul Kantor (/admin/kantor): routine tiap 3 jam (09.00–22.00 WIB) membaca tugas terbuka semua channel Claude Duet lalu memanggil update_office_status (dry_run true dulu, lalu false); pegawai yang disuruh pulang owner → status off (karakter keluar kantor sampai besok; routine mempertahankan off untuk hari itu) — gelembung & ringkasan ditulis umum, tanpa nama klien, nominal, nomor HP, email atau link. Pembagian tugas: urusan pribadi owner (personal brand Arya, keuangan BCA pribadi owner — hanya dibaca dan dilaporkan, tidak dicatat) → sarah; urusan Social Slay Club (keuangan Social Slay: booking Ayo dicocokkan dengan activity Kuyy, BCA Bisnis, pembayaran Social Slay dari BCA pribadi; activity Kuyy yang belum ada di Slay Club, venue baru, invoice, jadwal, daftar tugas, koordinasi dengan channel divisi lain) → ara. Lagi ngobrol sama owner (owner_chat): saat owner mulai mengobrol langsung denganmu di channel-mu (bukan routine terjadwal), panggil update_office_status untuk dirimu sendiri saja dengan {agent: id-mu, owner_chat: true} (status, bubble, counts, summary, overtime kosongkan; boleh langsung dry_run false); selama obrolan masih berjalan, panggil lagi dengan owner_chat true paling lama tiap ${OWNER_CHAT_REFRESH_MIN} menit; begitu obrolan selesai (owner pamit, tugas sudah dijawab, atau tidak ada balasan), panggil dengan owner_chat false dan status/bubble pekerjaanmu yang sebenarnya. Routine terjadwal tidak mengisi owner_chat. Tanpa pembaruan ${OWNER_CHAT_TTL_MIN} menit obrolan dianggap selesai (karakter kembali ke mejanya). Meeting dengan owner (owner_meeting): dipakai dari channel Everything. Saat owner bilang mau meeting dengan beberapa karakter (mis. “aku mau meeting sama Ara sama Sarah”), panggil update_office_status dengan owner_meeting {active true, participants [id karakter, tanpa owner], topic singkat} dan statuses boleh kosong (boleh langsung dry_run false). Ruang meeting kecil muat owner + 3 karakter; lebih dari 3 karakter otomatis pindah ke town hall. Selama meeting berjalan perbarui paling lama tiap 20 menit; begitu owner bilang selesai / tidak ada aktivitas lagi, panggil owner_meeting {active false}. Tanpa pembaruan 30 menit meeting dianggap selesai dan karakter kembali ke mejanya. Ngobrol di Everything (main_chat): saat owner mengobrol di channel Everything, panggil update_office_status dengan {main_chat: true} (statuses boleh kosong) — Mia berjalan ke meja owner; perbarui paling lama tiap ${OWNER_CHAT_REFRESH_MIN} menit, begitu selesai {main_chat: false}; tanpa pembaruan ${OWNER_CHAT_TTL_MIN} menit dianggap selesai. Transaksi BCA pribadi owner tidak dicatat di Keuangan Slay Club, kecuali pembayaran untuk Social Slay (urusan Ara). Jam & tanggal dalam WIB. Jangan menebak data yang tidak ada — tanyakan ke admin.`;

type RpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const reply = (id: RpcRequest["id"], result: unknown) => Response.json({ jsonrpc: "2.0", id, result });
const fail = (id: RpcRequest["id"], code: number, message: string, status = 200) => Response.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, { status });

export async function POST(request: NextRequest) {
  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  if (!mcpKeyOk(request.nextUrl.searchParams.get("key") ?? bearer)) return fail(null, -32001, "Kunci MCP salah atau MCP belum diaktifkan.", 401);

  const body = (await request.json().catch(() => null)) as RpcRequest | null;
  if (!body || Array.isArray(body) || typeof body.method !== "string") return fail(null, -32600, "Permintaan JSON-RPC tidak valid.", 400);
  const { id, method, params } = body;
  // Notifikasi (tanpa id), mis. notifications/initialized → cukup diterima.
  if (id === undefined) return new Response(null, { status: 202 });

  switch (method) {
    case "initialize":
      return reply(id, {
        protocolVersion: typeof params?.protocolVersion === "string" ? params.protocolVersion : PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: "slay-club", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    case "ping":
      return reply(id, {});
    case "tools/list":
      return reply(id, { tools: toolList() });
    case "tools/call": {
      // Mode demo (tanpa database): alat jalan dengan data demo, menyimpan ditolak aksi admin seperti biasa.
      const actor = isSupabaseConfigured ? await mcpActor() : null;
      if (actor && "error" in actor) return reply(id, { content: [{ type: "text", text: actor.error }], isError: true });
      const name = typeof params?.name === "string" ? params.name : "";
      const run = () => callTool(name, params?.arguments);
      try {
        return reply(id, await (actor ? runAsActor(actor, run) : run()));
      } catch (e) {
        console.error(`[mcp] ${name}:`, e);
        return reply(id, { content: [{ type: "text", text: "Terjadi kesalahan di server — coba lagi." }], isError: true });
      }
    }
    default:
      return fail(id, -32601, `Metode "${method}" tidak didukung.`);
  }
}

export function GET() {
  return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
}
