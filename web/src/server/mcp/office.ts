import "server-only";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { AGENT_STATUSES, OWNER_CHAT_REFRESH_MIN, OWNER_CHAT_TTL_MIN, OWNER_MEETING_TTL_MIN, SMALL_MEETING_MAX, OFF_EXPIRED_BUBBLE, STATUS_LABEL, offExpired, ownerChatActive, wibDay, type AgentStatus, type OfficeMeeting } from "@/lib/office/types";
import { getAdminSession } from "@/server/admin/session";
import { DEFAULT_ROSTER } from "@/lib/office/roster";
import { PUBLIC_SITE_URL } from "@/lib/wa-invite";

/**
 * Alat MCP modul Kantor: routine Claude Duet (tiap 3 jam, 09.00–22.00 WIB) mengirim status semua
 * pegawai sekaligus. Default dry_run: tampilkan dulu, simpan dengan dry_run false.
 *
 * Isi yang boleh tampil hanya ringkasan umum. Tool menolak teks yang memuat nominal rupiah, nomor HP,
 * email atau link — sama dengan aturan di prompt routine.
 */

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
const text = (t: string, isError = false): ToolResult => ({ content: [{ type: "text", text: t }], ...(isError && { isError }) });

const FORBIDDEN: [RegExp, string][] = [
  [/\b(?:rp|idr)\.?\s?\d|(?<![\d.,])\d{1,3}(?:[.,]\d{3})+(?![\d.,])|\d+(?:[.,]\d+)?\s?(?:rb|ribu|jt|juta|k)\b/i, "nominal uang"],
  [/(?:\+62|\b62|\b0)8\d[\d\s-]{6,}/, "nomor HP"],
  [/[\w.+-]+@[\w-]+\.[\w.]+/, "email"],
  [/https?:\/\/|www\./i, "link"],
];

const shortText = (max: number) => z.string().trim().min(1).max(max);

/** Daftar id pegawai untuk deskripsi alat, dari daftar bawaan (mis. "dinan = Wanda" bila nama beda dari id). */
const AGENT_IDS = DEFAULT_ROSTER.map((a) => (a.name.toLowerCase() === a.id ? a.id : `${a.id} = ${a.name}`)).join(", ");

/** Pembagian tugas Sarah / Ara — dipakai deskripsi alat dan instruksi server MCP. */
export const OFFICE_SPLIT_GUIDE =
  "Pembagian tugas: urusan pribadi owner (personal brand Arya, keuangan BCA pribadi owner — hanya dibaca dan dilaporkan, tidak dicatat) → sarah; urusan Social Slay Club (keuangan Social Slay: booking Ayo dicocokkan dengan activity Kuyy, BCA Bisnis, pembayaran Social Slay dari BCA pribadi; activity Kuyy yang belum ada di Slay Club, venue baru, invoice, jadwal, daftar tugas, koordinasi dengan channel divisi lain) → ara.";

/** Ngobrol dengan owner, meeting dengan owner, ngobrol di Everything — dipakai deskripsi alat dan instruksi server MCP. */
export const OFFICE_CHAT_GUIDE = `Lagi ngobrol sama owner (owner_chat): saat owner mulai mengobrol langsung denganmu di channel-mu (bukan routine terjadwal), panggil update_office_status untuk dirimu sendiri saja cukup {agent: id-mu, owner_chat: true} — status, bubble, counts, summary dan overtime kosongkan supaya status dan daftar tugasmu tetap (boleh langsung dry_run false); selama obrolan masih berjalan, panggil lagi dengan owner_chat true paling lama tiap ${OWNER_CHAT_REFRESH_MIN} menit; begitu obrolan selesai (owner pamit, tugas sudah dijawab, atau tidak ada balasan), panggil dengan owner_chat false dan status/bubble/counts/summary pekerjaanmu yang sebenarnya. Kalau tugas “nunggu kamu” sudah dijawab owner (termasuk di luar jam kerja), segera kirim status barumu supaya karakter tidak lembur menunggu. Routine terjadwal tidak mengisi owner_chat. Tanpa pembaruan ${OWNER_CHAT_TTL_MIN} menit obrolan dianggap selesai (karakter kembali ke mejanya). Meeting dengan owner (owner_meeting): dipakai dari channel Everything. Saat owner bilang mau meeting dengan beberapa karakter (mis. “aku mau meeting sama Ara sama Sarah”), panggil update_office_status dengan owner_meeting {active true, participants [id karakter, tanpa owner], topic singkat} dan statuses boleh kosong (boleh langsung dry_run false). Ruang meeting kecil muat owner + ${SMALL_MEETING_MAX} karakter; lebih dari ${SMALL_MEETING_MAX} karakter otomatis pindah ke town hall. Selama meeting berjalan perbarui paling lama tiap 20 menit; begitu owner bilang selesai / tidak ada aktivitas lagi, panggil owner_meeting {active false}. Tanpa pembaruan ${OWNER_MEETING_TTL_MIN} menit meeting dianggap selesai dan karakter kembali ke mejanya. Ngobrol di Everything (main_chat): saat owner mengobrol di channel Everything, panggil update_office_status dengan {main_chat: true} (statuses boleh kosong, boleh langsung dry_run false) — Mia (resepsionis) berjalan ke meja owner; selama obrolan berjalan panggil lagi paling lama tiap ${OWNER_CHAT_REFRESH_MIN} menit, begitu selesai panggil {main_chat: false}. Tanpa pembaruan ${OWNER_CHAT_TTL_MIN} menit obrolan dianggap selesai.`;

const agentStatus = z.object({
  agent: z.string().trim().min(1).describe(`id pegawai di office_agents, huruf kecil (${AGENT_IDS}). Tugas pribadi owner → sarah; tugas Social Slay Club → ara`),
  status: z.enum(AGENT_STATUSES).optional().describe("waiting = nunggu kamu, review = siap dicek, working = kerja, blocked = terhambat, idle = santai, off = pulang (karakter keluar kantor, tidak di meja, sampai pergantian hari WIB). Kosongkan bila tidak berubah (mis. panggilan owner_chat saja)"),
  bubble: shortText(80).optional().describe('Satu kalimat umum, mis. "Nunggu kamu: rencana video" — tanpa nama klien, nominal, nomor HP, link. Kosongkan bila tidak berubah'),
  counts: z
    .object({ working: z.number().int().min(0).max(99), waiting: z.number().int().min(0).max(99), review: z.number().int().min(0).max(99), blocked: z.number().int().min(0).max(99) })
    .partial()
    .optional()
    .describe("Jumlah tugas terbuka per keadaan. Kosongkan bila tidak berubah (mis. saat hanya mengirim owner_chat) — nilai sebelumnya dipakai"),
  summary: z.array(shortText(80)).max(3).optional().describe("Maks. 3 baris tugas untuk Inspector, urut: yang nunggu owner dulu, lalu siap dicek, terhambat, lalu yang sedang dikerjakan (sesuai counts). Kosongkan bila tidak berubah — kecuali saat pindah ke idle/off: tanpa summary & counts daftar lama dikosongkan"),
  overtime: z.boolean().optional().describe("true = ada tugas/aktivitas baru di channel ini di luar jam kerja (lembur). Kosongkan bila tidak berubah"),
  meeting: z
    .object({ with: z.string().trim().min(1), reason: shortText(80) })
    .optional()
    .describe("Pekerjaan dioper ke channel pegawai lain: id pegawai itu & satu kalimat alasannya (diputar sebagai adegan meeting)"),
  owner_chat: z
    .boolean()
    .optional()
    .describe(
      `Lagi ngobrol sama owner: true = owner sedang mengobrol langsung denganmu di channel-mu sekarang (karakter berjalan ke meja owner); false = obrolan selesai (kembali ke meja). Kosongkan bila tidak berubah. Perbarui dengan owner_chat true paling lama tiap ${OWNER_CHAT_REFRESH_MIN} menit selama obrolan berjalan; tanpa pembaruan ${OWNER_CHAT_TTL_MIN} menit dianggap selesai.`,
    ),
});

const ownerMeetingInput = z
  .object({
    active: z.boolean().describe("true = meeting sedang berjalan / diperbarui; false = meeting selesai"),
    participants: z.array(z.string().trim().min(1)).max(12).default([]).describe("id karakter peserta, tanpa owner (mis. [\"ara\", \"sarah\"])"),
    topic: shortText(80).optional().describe("Topik singkat, tanpa nama klien, nominal, nomor HP, email atau link"),
  })
  .describe(
    `Meeting owner dengan beberapa karakter (dari channel Everything). Ruang meeting kecil: owner + maks. ${SMALL_MEETING_MAX} karakter; lebih dari itu di town hall. Tanpa pembaruan ${OWNER_MEETING_TTL_MIN} menit dianggap selesai.`,
  );

const updateInput = z.object({
  statuses: z.array(agentStatus).max(30).default([]).describe("Status pegawai yang punya channel (boleh kosong bila hanya mengirim owner_meeting / main_chat)"),
  owner_meeting: ownerMeetingInput.optional(),
  main_chat: z
    .boolean()
    .optional()
    .describe(
      `Owner ngobrol di channel Everything: true = obrolan sedang berjalan (Mia jalan dari resepsionis ke meja owner); false = selesai (Mia kembali). Perbarui dengan true paling lama tiap ${OWNER_CHAT_REFRESH_MIN} menit; tanpa pembaruan ${OWNER_CHAT_TTL_MIN} menit dianggap selesai.`,
    ),
  dry_run: z.boolean().default(true).describe("true (default) = tampilkan TANPA menyimpan; false = simpan"),
});

function checkText(label: string, value: string): string | null {
  for (const [re, what] of FORBIDDEN) if (re.test(value)) return `${label} memuat ${what} — tulis ringkasan umum tanpa ${what}.`;
  return null;
}

const COUNT_KEYS = ["working", "waiting", "review", "blocked"] as const;
export const OFFICE_TOOLS = [
  {
    name: "update_office_status",
    description:
      `Modul Kantor (admin /admin/kantor): kirim status semua pegawai AI sekaligus dari daftar tugas channel Claude Duet. Status utama per pegawai dengan prioritas: waiting (ada tugas Ready for you) > review (selesai, tinggal ditandai) > working > blocked > idle. Pulang (off): saat owner menyuruh pegawai pulang / selesai untuk hari ini, kirim status off dengan bubble singkat (mis. "Pulang lebih awal") — karakter keluar kantor lewat lobi dan tidak terlihat di meja sampai pergantian hari WIB, lalu besok datang seperti biasa. Routine terjadwal mempertahankan status off untuk pegawai yang hari ini sudah disuruh pulang (jangan diganti status lain), kecuali owner memberi tugas baru. Panggil dry_run true dulu, lalu dry_run false untuk menyimpan. ${OFFICE_CHAT_GUIDE} ${OFFICE_SPLIT_GUIDE}`,
    schema: updateInput,
    run: async (args: z.infer<typeof updateInput>): Promise<ToolResult> => {
      const errors: string[] = [];
      const om = args.owner_meeting;
      const mainChat = args.main_chat;
      if (!args.statuses.length && !om && mainChat === undefined) return text("Kirim minimal satu status, owner_meeting atau main_chat.", true);
      if (om?.active && !om.participants.length) errors.push("owner_meeting.participants kosong — sebutkan karakter yang ikut meeting.");
      if (om?.topic) {
        const err = checkText("owner_meeting.topic", om.topic);
        if (err) errors.push(err);
      }
      const dup = args.statuses.map((s) => s.agent).filter((id, i, all) => all.indexOf(id) !== i);
      if (dup.length) errors.push(`Pegawai dikirim lebih dari sekali: ${[...new Set(dup)].join(", ")} — satu entri per pegawai.`);
      for (const s of args.statuses) {
        for (const [label, value] of [...(s.bubble ? [["bubble", s.bubble]] : []), ...(s.summary ?? []).map((l, i) => [`summary[${i}]`, l]), ...(s.meeting ? [["meeting.reason", s.meeting.reason]] : [])] as [string, string][]) {
          const err = checkText(`${s.agent}.${label}`, value);
          if (err) errors.push(err);
        }
      }
      if (errors.length) return text(`Ditolak:\n${errors.map((e) => `- ${e}`).join("\n")}`, true);

      const meetingPreview = om
        ? om.active
          ? `\n- Meeting dengan owner: ${om.participants.join(", ")}${om.topic ? ` — "${om.topic}"` : ""} (${om.participants.length > SMALL_MEETING_MAX ? "town hall" : "ruang meeting kecil"})`
          : "\n- Meeting dengan owner: selesai"
        : "";
      const mainChatNote = mainChat === undefined ? "" : mainChat ? "ngobrol di Everything" : "obrolan Everything selesai";
      const mainChatPreview = mainChatNote && `\n- ${mainChatNote}${mainChat ? " (Mia ke meja owner)" : ""}`;
      const preview = args.statuses.map((s) => `- ${s.agent}: ${s.status ? STATUS_LABEL[s.status as AgentStatus] : "status tetap"}${s.bubble ? ` — "${s.bubble}"` : ""}${s.overtime ? " (lembur)" : ""}${s.meeting ? ` · meeting dengan ${s.meeting.with}` : ""}${s.owner_chat === true ? " · ngobrol sama owner" : s.owner_chat === false ? " · obrolan selesai" : ""}`).join("\n") + meetingPreview + mainChatPreview;
      // Id yang tidak ada di daftar pegawai (database, atau DEFAULT_ROSTER di mode demo) ditolak.
      const ids = [...args.statuses.flatMap((s) => [s.agent, ...(s.meeting ? [s.meeting.with] : [])]), ...(om?.participants ?? [])];
      const unknownIds = (known: Set<string>) => {
        const unknown = ids.filter((id) => !known.has(id));
        return unknown.length ? text(`Pegawai tidak dikenal: ${[...new Set(unknown)].join(", ")}. Yang ada: ${[...known].join(", ")}.`, true) : null;
      };
      if (!isSupabaseConfigured) return unknownIds(new Set(DEFAULT_ROSTER.map((a) => a.id))) ?? text(`Mode demo (tanpa database) — tidak disimpan.\n${preview}`);

      const session = await getAdminSession();
      if (session.mode === "denied") return text("Sesi akun MCP tidak aktif — cek MCP_ACTOR_EMAIL.", true);
      const db = createSupabaseAdminClient();
      if (!db) return text("SUPABASE_SERVICE_ROLE_KEY belum dipasang di server.", true);

      // Laporan main_chat saja (tanpa id pegawai) tidak perlu membaca daftar pegawai.
      if (ids.length) {
        const { data: agents, error } = await db.from("office_agents").select("id");
        if (error) return text("Tabel office_agents belum ada — jalankan migrasi 20261216020000_office.sql dulu.", true);
        const rejected = unknownIds(new Set((agents ?? []).map((a: { id: string }) => a.id)));
        if (rejected) return rejected;
      }

      if (args.dry_run) return text(`Pratinjau (belum disimpan):\n${preview}\n\nSimpan dengan dry_run false.`);

      const now = new Date().toISOString();
      type Prev = { agent_id: string; status: string; bubble: string; counts: Record<string, number> | null; summary: string[] | null; overtime: boolean; overtime_since: string | null; meeting: OfficeMeeting | null; owner_chat_at: string | null; updated_at: string };
      const prevBy = new Map<string, Prev>();
      // Status sebelumnya hanya perlu bila ada status pegawai yang dikirim (bukan laporan meeting / main_chat saja).
      if (args.statuses.length) {
        const { data: prev, error: prevError } = await db.from("office_status").select("agent_id,status,bubble,counts,summary,overtime,overtime_since,meeting,owner_chat_at,updated_at");
        // Tanpa status sebelumnya, field yang dikosongkan bisa terhapus → batalkan saja.
        if (prevError) return text(`Gagal membaca status sebelumnya: ${prevError.message}. Coba lagi.`, true);
        for (const p of (prev ?? []) as Prev[]) prevBy.set(p.agent_id, p);
      }
      // Pegawai baru wajib kirim status + bubble — kecuali laporan owner_chat saja (tanpa status & bubble): status awal santai.
      const missing = args.statuses
        .filter((s) => !prevBy.has(s.agent) && (!s.status || !s.bubble) && (s.status || s.bubble || s.owner_chat === undefined))
        .map((s) => s.agent);
      if (missing.length) return text(`Pegawai belum punya status — kirim status dan bubble untuk: ${missing.join(", ")}.`, true);
      const rows = args.statuses.map((s) => {
        const p = prevBy.get(s.agent);
        // Field yang dikosongkan memakai nilai sebelumnya (mis. panggilan owner_chat tidak menghapus daftar tugas).
        // Update tanpa status (mis. owner_chat) di hari berikutnya tidak boleh menghidupkan "off" kemarin lewat updated_at baru.
        const stale = !s.status && !!p && offExpired({ status: p.status, updatedAt: p.updated_at }, wibDay(Date.parse(now)));
        const status = stale ? "idle" : (s.status ?? p?.status ?? "idle"); // tanpa keduanya hanya laporan owner_chat pertama
        // Status santai / pulang yang dikirim tanpa counts & summary = tidak ada tugas lagi: daftar lama tidak
        // dibawa (kalau dibawa, "Santai" tampil bersama "1 nunggu kamu" dari laporan sebelumnya).
        const cleared = (s.status === "idle" || s.status === "off") && s.status !== p?.status;
        // Pulang tidak pernah lembur.
        const overtime = status === "off" ? false : (s.overtime ?? p?.overtime ?? false);
        return {
          agent_id: s.agent,
          status,
          bubble: s.bubble ?? (stale || !p ? OFF_EXPIRED_BUBBLE : p.bubble),
          counts: { working: 0, waiting: 0, review: 0, blocked: 0, ...(s.counts ?? (cleared ? {} : p?.counts) ?? {}) },
          summary: s.summary ?? (cleared ? [] : p?.summary) ?? [],
          overtime,
          overtime_since: overtime ? (p?.overtime ? p.overtime_since : now) : null,
          meeting: s.meeting ?? null,
          // true = perbarui jam obrolan; false = selesai; kosong = biarkan nilai sebelumnya.
          owner_chat_at: s.owner_chat === true ? now : s.owner_chat === false ? null : (p?.owner_chat_at ?? null),
          updated_at: now,
          source: "duet",
        };
      });
      if (rows.length) {
        const up = await db.from("office_status").upsert(rows, { onConflict: "agent_id" });
        if (up.error) return text(`Gagal menyimpan: ${up.error.message}`, true);
      }
      if (om || mainChat !== undefined) {
        const settings = {
          ...(om && { owner_meeting: om.active ? { participants: [...new Set(om.participants)], topic: om.topic ?? null, updated_at: now } : null }),
          ...(mainChat !== undefined && { main_chat_at: mainChat ? now : null }),
        };
        const res = await db.from("office_settings").update(settings).eq("id", true);
        if (res.error) return text(`Gagal menyimpan meeting / obrolan Everything: ${res.error.message}${mainChat === undefined ? "" : " (sudah jalankan migrasi 20261218040000?)"}`, true);
      }
      // Riwayat 7 hari: hanya perubahan status/bubble. "Berubah" (balasan) = ada yang tampil berbeda di kantor:
      // status, bubble, tugas, lembur, meeting, atau owner_chat dimulai/diperpanjang/diakhiri.
      const statusChanged = (r: (typeof rows)[number], p: Prev | undefined) => !p || r.status !== p.status || r.bubble !== p.bubble;
      const changedCount = rows.filter((r, i) => {
        const p = prevBy.get(r.agent_id);
        const chat = args.statuses[i].owner_chat;
        return (
          statusChanged(r, p) ||
          r.overtime !== p!.overtime ||
          COUNT_KEYS.some((k) => r.counts[k] !== (p!.counts?.[k] ?? 0)) ||
          r.summary.join("\n") !== (p!.summary ?? []).join("\n") ||
          `${r.meeting?.with}|${r.meeting?.reason}` !== `${p!.meeting?.with}|${p!.meeting?.reason}` ||
          chat === true ||
          (chat === false && ownerChatActive({ ownerChatAt: p!.owner_chat_at }, Date.now()))
        );
      }).length;
      const logRows = rows.filter((r) => statusChanged(r, prevBy.get(r.agent_id)));
      if (logRows.length) await db.from("office_status_log").insert(logRows.map((r) => ({ agent_id: r.agent_id, at: now, status: r.status, bubble: r.bubble })));
      if (rows.length) await db.from("office_status_log").delete().lt("at", new Date(Date.now() - 7 * 86_400_000).toISOString());
      return text(`Tersimpan ${rows.length} status (${changedCount} berubah)${om ? (om.active ? " + meeting dengan owner" : " + meeting selesai") : ""}${mainChatNote && ` + ${mainChatNote}`}.\nLihat: ${PUBLIC_SITE_URL}/admin/kantor`);
    },
  },
] as const;
