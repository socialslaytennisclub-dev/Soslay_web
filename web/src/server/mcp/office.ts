import "server-only";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { STATUS_LABEL, type AgentStatus } from "@/lib/office/types";
import { getAdminSession } from "@/server/admin/session";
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

const STATUSES = ["waiting", "review", "working", "blocked", "idle"] as const;
const FORBIDDEN: [RegExp, string][] = [
  [/\brp\.?\s?\d|\d{1,3}(?:[.,]\d{3}){1,}/i, "nominal uang"],
  [/(?:\+62|\b62|\b0)8\d[\d\s-]{6,}/, "nomor HP"],
  [/[\w.+-]+@[\w-]+\.[\w.]+/, "email"],
  [/https?:\/\/|www\./i, "link"],
];

const shortText = (max: number) => z.string().trim().min(1).max(max);

const agentStatus = z.object({
  agent: z.string().trim().min(1).describe("id pegawai di office_agents (ara, kira, dinan, cindy, sarah, angga, …). Tugas pribadi owner → sarah; tugas Social Slay Club → ara"),
  status: z.enum(STATUSES).describe("waiting = nunggu kamu, review = siap dicek, working = kerja, blocked = terhambat, idle = santai"),
  bubble: shortText(80).describe('Satu kalimat umum, mis. "Nunggu kamu: rencana video" — tanpa nama klien, nominal, nomor HP, link'),
  counts: z
    .object({ working: z.number().int().min(0).max(99), waiting: z.number().int().min(0).max(99), review: z.number().int().min(0).max(99), blocked: z.number().int().min(0).max(99) })
    .partial()
    .default({})
    .describe("Jumlah tugas terbuka per keadaan"),
  summary: z.array(shortText(80)).max(3).default([]).describe("Maks. 3 baris tugas untuk Inspector, urut: yang nunggu owner dulu, lalu siap dicek, terhambat, lalu yang sedang dikerjakan (sesuai counts)"),
  overtime: z.boolean().default(false).describe("true = ada tugas/aktivitas baru di channel ini di luar jam kerja (lembur)"),
  meeting: z
    .object({ with: z.string().trim().min(1), reason: shortText(80) })
    .optional()
    .describe("Pekerjaan dioper ke channel pegawai lain: id pegawai itu & satu kalimat alasannya (diputar sebagai adegan meeting)"),
});

const updateInput = z.object({
  statuses: z.array(agentStatus).min(1).max(30).describe("Status semua pegawai yang punya channel"),
  dry_run: z.boolean().default(true).describe("true (default) = tampilkan TANPA menyimpan; false = simpan"),
});

function checkText(label: string, value: string): string | null {
  for (const [re, what] of FORBIDDEN) if (re.test(value)) return `${label} memuat ${what} — tulis ringkasan umum tanpa ${what}.`;
  return null;
}

export const OFFICE_TOOLS = [
  {
    name: "update_office_status",
    description:
      "Modul Kantor (admin /admin/kantor): kirim status semua pegawai AI sekaligus dari daftar tugas channel Claude Duet. Status utama per pegawai dengan prioritas: waiting (ada tugas Ready for you) > review (selesai, tinggal ditandai) > working > blocked > idle. Panggil dry_run true dulu, lalu dry_run false untuk menyimpan. Pembagian tugas: urusan pribadi owner (personal brand Arya, keuangan BCA pribadi owner — hanya dibaca dan dilaporkan, tidak dicatat) → sarah; urusan Social Slay Club (keuangan Social Slay: booking Ayo dicocokkan dengan activity Kuyy, BCA Bisnis, pembayaran Social Slay dari BCA pribadi; activity Kuyy yang belum ada di Slay Club, venue baru, invoice, jadwal, daftar tugas, koordinasi dengan channel divisi lain) → ara.",
    schema: updateInput,
    run: async (args: z.infer<typeof updateInput>): Promise<ToolResult> => {
      const errors: string[] = [];
      for (const s of args.statuses) {
        for (const [label, value] of [["bubble", s.bubble], ...s.summary.map((l, i) => [`summary[${i}]`, l]), ...(s.meeting ? [["meeting.reason", s.meeting.reason]] : [])] as [string, string][]) {
          const err = checkText(`${s.agent}.${label}`, value);
          if (err) errors.push(err);
        }
      }
      if (errors.length) return text(`Ditolak:\n${errors.map((e) => `- ${e}`).join("\n")}`, true);

      const preview = args.statuses.map((s) => `- ${s.agent}: ${STATUS_LABEL[s.status as AgentStatus]} — "${s.bubble}"${s.overtime ? " (lembur)" : ""}${s.meeting ? ` · meeting dengan ${s.meeting.with}` : ""}`).join("\n");
      if (!isSupabaseConfigured) return text(`Mode demo (tanpa database) — tidak disimpan.\n${preview}`);

      const session = await getAdminSession();
      if (session.mode === "denied") return text("Sesi akun MCP tidak aktif — cek MCP_ACTOR_EMAIL.", true);
      const db = createSupabaseAdminClient();
      if (!db) return text("SUPABASE_SERVICE_ROLE_KEY belum dipasang di server.", true);

      const { data: agents, error } = await db.from("office_agents").select("id");
      if (error) return text("Tabel office_agents belum ada — jalankan migrasi 20261216020000_office.sql dulu.", true);
      const known = new Set((agents ?? []).map((a: { id: string }) => a.id));
      const unknown = args.statuses.flatMap((s) => [s.agent, ...(s.meeting ? [s.meeting.with] : [])]).filter((id) => !known.has(id));
      if (unknown.length) return text(`Pegawai tidak dikenal: ${[...new Set(unknown)].join(", ")}. Yang ada: ${[...known].join(", ")}.`, true);

      if (args.dry_run) return text(`Pratinjau (belum disimpan):\n${preview}\n\nSimpan dengan dry_run false.`);

      const now = new Date().toISOString();
      const { data: prev } = await db.from("office_status").select("agent_id,status,bubble,overtime,overtime_since");
      const prevBy = new Map(((prev ?? []) as { agent_id: string; status: string; bubble: string; overtime: boolean; overtime_since: string | null }[]).map((p) => [p.agent_id, p]));
      const rows = args.statuses.map((s) => {
        const p = prevBy.get(s.agent);
        return {
          agent_id: s.agent,
          status: s.status,
          bubble: s.bubble,
          counts: { working: 0, waiting: 0, review: 0, blocked: 0, ...s.counts },
          summary: s.summary,
          overtime: s.overtime,
          overtime_since: s.overtime ? (p?.overtime ? p.overtime_since : now) : null,
          meeting: s.meeting ?? null,
          updated_at: now,
          source: "duet",
        };
      });
      const up = await db.from("office_status").upsert(rows, { onConflict: "agent_id" });
      if (up.error) return text(`Gagal menyimpan: ${up.error.message}`, true);
      // Riwayat 7 hari: hanya baris yang berubah.
      const changed = args.statuses.filter((s) => {
        const p = prevBy.get(s.agent);
        return !p || p.status !== s.status || p.bubble !== s.bubble;
      });
      if (changed.length) await db.from("office_status_log").insert(changed.map((s) => ({ agent_id: s.agent, at: now, status: s.status, bubble: s.bubble })));
      await db.from("office_status_log").delete().lt("at", new Date(Date.now() - 7 * 86_400_000).toISOString());
      return text(`Tersimpan ${rows.length} status (${changed.length} berubah).\nLihat: ${PUBLIC_SITE_URL}/admin/kantor`);
    },
  },
] as const;
