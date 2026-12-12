import "server-only";
import { participantRemoveLock } from "@/lib/session-lock";
import type { SessionDetail, SessionParticipant } from "@/server/admin/types";

/**
 * Bantuan MCP untuk peserta activity: daftar & pemilihan peserta untuk dihapus. Tidak ada jalur simpan
 * sendiri — tool memanggil aksi admin di actions/play.ts (lookupParticipant, addParticipantManual,
 * previewKuyRows / importKuyRows, removeParticipants).
 */

const SOURCE = { website: "booking website", kuy: "import Kuyy", admin: "tambahan admin", trip: "paket trip" } as const;
const PAYMENT = { pending: "belum bayar", paid: "lunas", failed: "gagal", refunded: "refund" } as const;

/** Aturan hapus yang sama dengan tombol hapus di editor activity (SessionEditor). null = boleh dihapus. */
export function removeLock(s: SessionDetail, p: SessionParticipant): string | null {
  const inMatch = new Set(s.matches.flatMap((m) => [...m.a, ...m.b]));
  return participantRemoveLock({
    trip: p.source === "trip",
    checkedIn: p.checkedIn,
    inMatch: inMatch.has(p.id),
    finished: s.displayStatus === "completed",
    adminRow: p.source === "admin" && p.id !== p.memberId,
  });
}

export function participantLine(s: SessionDetail, p: SessionParticipant): string {
  const who = p.memberCode ? `member ${p.memberCode}` : p.memberId ? "member" : `belum daftar (ghost${p.ghostActivities ? `, ${p.ghostActivities} aktivitas` : ""})`;
  const lock = removeLock(s, p);
  return [
    `- ${p.name} · ${who}`,
    `  id: ${p.id} · ${SOURCE[p.source]} · ${p.status === "waitlisted" ? "waitlist" : "terdaftar"} · ${PAYMENT[p.payment]}${p.editablePayment ? ` Rp${p.editablePayment.amount.toLocaleString("id-ID")}` : ""}${p.checkedIn ? " · sudah check-in" : ""}${p.guests ? ` · +${p.guests} tamu` : ""}`,
    `  ${lock ? `Tidak bisa dihapus: ${lock}` : "Bisa dihapus"}`,
  ].join("\n");
}

/**
 * Peserta yang dimaksud: id peserta (dari list_participants), ID Soslay, atau nama persis (tanpa beda
 * huruf besar/kecil). Nama yang dipakai lebih dari satu peserta ditolak — minta id-nya.
 */
export function pickParticipants(s: SessionDetail, refs: string[]): { picked: SessionParticipant[] } | { error: string } {
  const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");
  const code = (v: string) => v.replace(/[\s-]/g, "").toLowerCase();
  const picked: SessionParticipant[] = [];
  for (const ref of refs) {
    const r = ref.trim();
    const byId = s.participants.filter((p) => p.id === r);
    const byCode = byId.length ? [] : s.participants.filter((p) => p.memberCode && code(p.memberCode) === code(r));
    const byName = byId.length || byCode.length ? [] : s.participants.filter((p) => norm(p.name) === norm(r));
    const hits = byId.length ? byId : byCode.length ? byCode : byName;
    if (!hits.length) return { error: `Peserta "${r}" tidak ada di activity ini — lihat list_participants.` };
    if (hits.length > 1) return { error: `Ada ${hits.length} peserta bernama "${r}" — pakai id-nya dari list_participants.` };
    if (!picked.includes(hits[0])) picked.push(hits[0]);
  }
  return { picked };
}
