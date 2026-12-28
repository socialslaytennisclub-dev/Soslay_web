/**
 * Uji aturan peserta impor Kuyy yang dipakai admin & MCP: hapus setelah selesai, melengkapi impor lama tanpa
 * username, peringatan sebelum impor. Akibatnya di Keuangan diuji di scripts/check-migrations.mjs.
 *
 *   npm run kuy:check
 */
import { doubleIncomeWarning, importWarnings, incomeCorrectionNote, isKuyImport, kuyPaymentPatch, needsKuyUsername, type ImportPerson } from "../src/lib/kuy-participant";
import { participantRemoveLock } from "../src/lib/session-lock";
import type { SessionDetail, SessionParticipant } from "../src/server/admin/types";
import { participantLine, paymentChange, paymentLock, removeLock } from "../src/server/mcp/participants";
import { check, done } from "./_check";

// ── Mana yang impor Kuyy (AC 6, 8) ──
const row = { source: "kuy", kuyUsername: null, regNo: "U3", bookingSource: null };
check(isKuyImport({ ...row, kuyUsername: "budi" }), "username terisi = impor Kuyy");
check(isKuyImport(row) && needsKuyUsername(row), "impor lama tamu tanpa username");
check(needsKuyUsername({ ...row, bookingSource: "kuy" }), "impor lama member (booking dari Kuyy)");
check(!isKuyImport({ ...row, regNo: "B-123", bookingSource: "kuy" }), "salinan booking (B-…) bukan impor Kuyy");
check(!isKuyImport({ ...row, regNo: "B1", bookingSource: "website" }), "salinan booking website lama (B1) bukan impor Kuyy");
check(needsKuyUsername({ ...row, bookingSource: "website" }), "nomor Kuyy (U3) tetap impor Kuyy walau member itu juga booking di website");
check(!isKuyImport({ ...row, source: "website" }) && !isKuyImport({ ...row, source: "admin" }) && !isKuyImport({ ...row, source: "trip" }), "website / admin / trip bukan impor Kuyy");
check(!needsKuyUsername({ ...row, kuyUsername: "budi" }), "username sudah ada tidak diminta lagi");

// ── Hapus (AC 1, 2, 15): aturan admin & MCP satu fungsi ──
const kuyGuest: SessionParticipant = {
  id: "p1", memberId: null, name: "Budi Tamu", kuyId: "", memberCode: "", ghostActivities: 1, phone: "81234567890", level: null, payment: "paid",
  editablePayment: { amount: 0, via: "kuy" }, regNo: "U3", kuyImport: true, needsKuyUsername: true, paidOn: "", status: "registered", source: "kuy", checkedIn: false, guests: 0,
};
const website: SessionParticipant = { ...kuyGuest, id: "m1", memberId: "m1", name: "Web", source: "website", regNo: null, kuyImport: false, needsKuyUsername: false, editablePayment: null };
const websiteCopy: SessionParticipant = { ...website, id: "p2", source: "kuy", regNo: "B1" };
const session = (over: Partial<SessionDetail> = {}) => ({ displayStatus: "completed", startsAt: "2026-12-27T08:00:00Z", matches: [], ...over }) as unknown as SessionDetail;
const inMatch = [{ a: ["p1", "x"], b: ["y", "z"] }] as unknown as SessionDetail["matches"];
check(removeLock(session(), kuyGuest) === null, "AC1 impor Kuyy bisa dihapus setelah selesai");
check(removeLock(session(), { ...kuyGuest, source: "admin", kuyImport: false }) === null, "tambahan admin tetap bisa dihapus setelah selesai");
check(Boolean(removeLock(session(), { ...kuyGuest, checkedIn: true })?.includes("check-in")), "AC1 sudah check-in tetap terkunci");
check(Boolean(removeLock(session({ matches: inMatch }), kuyGuest)?.includes("Koreksi hasil")), "AC1 masih di skor: ganti nama dulu");
for (const p of [website, websiteCopy]) check(Boolean(removeLock(session(), p)?.includes("impor Kuyy & tambahan admin")), `AC15 alasan booking website (${p.id})`);
check(Boolean(removeLock(session(), { ...kuyGuest, source: "trip", kuyImport: false })?.includes("paket trip")), "pembeli trip tetap terkunci");
const before = { trip: false, checkedIn: false, inMatch: false, finished: false, listRow: false };
check(participantRemoveLock(before) === null, "sesi belum selesai: booking website tetap bisa dihapus");
check(participantRemoveLock({ ...before, inMatch: true }) === "Sudah masuk line-up / skor — atur ulang line-up dulu sebelum menghapus.", "sesi belum selesai: alasan line-up tidak berubah");
// AC 3
const note = incomeCorrectionNote("Budi", 210000);
check(note.includes("Budi") && note.split("210.000").length === 3 && note.includes("koreksi minus"), `AC3 konfirmasi: ${note}`);

// ── Mengisi impor lama (AC 6, 7, 13) ──
const patch = (input: { kuyUsername?: string; paidOn?: string }, p = {}) => kuyPaymentPatch({ kuyImport: true, needsKuyUsername: true, paidOn: "", ...p }, input, "2026-12-28");
const fails = (r: ReturnType<typeof patch>) => "error" in r;
check(fails(patch({})) && fails(patch({ kuyUsername: " @ " })), "AC6 username wajib");
check(fails(patch({ kuyUsername: "budi santoso" })), "username berspasi ditolak");
check(JSON.stringify(patch({ kuyUsername: " @budi " })) === '{"username":"budi","paidOn":null}', "AC13 tanggal bayar boleh kosong");
check(JSON.stringify(patch({ kuyUsername: "budi", paidOn: "2026-12-20" })) === '{"username":"budi","paidOn":"2026-12-20"}', "AC13 tanggal bayar disimpan");
check(fails(patch({ kuyUsername: "budi", paidOn: "2026-12-29" })) && fails(patch({ kuyUsername: "budi", paidOn: "2026-02-31" })) && fails(patch({ kuyUsername: "budi", paidOn: "20/12/2026" })), "tanggal masa depan / tidak ada / salah format ditolak");
check(fails(patch({ kuyUsername: "lain" }, { needsKuyUsername: false })), "username yang sudah ada tidak bisa diganti");
check(JSON.stringify(patch({ paidOn: "2026-12-20" }, { needsKuyUsername: false, paidOn: "2026-12-20" })) === '{"username":null,"paidOn":null}', "AC7 nilai sama = tidak ada perubahan");
check(fails(patch({ paidOn: "2026-12-20" }, { needsKuyUsername: false, kuyImport: false })), "tanggal bayar hanya untuk impor Kuyy");
// AC 14
const pay = { paidOn: "2026-11-30", amount: 210000, payment: "paid", via: "kuy", activityDate: "2026-12-27" };
check(Boolean(doubleIncomeWarning(pay)?.includes("dobel")), "AC14 dibayar sebelum 1 Des diperingatkan");
for (const [msg, over] of Object.entries({ "sejak 1 Des": { paidOn: "2026-12-01" }, "tanggal kosong": { paidOn: "" }, Rp0: { amount: 0 }, "belum bayar": { payment: "pending" }, "via manual": { via: "manual" }, "activity November": { activityDate: "2026-11-30" } })) {
  check(doubleIncomeWarning({ ...pay, ...over }) === null, `AC14 tanpa peringatan: ${msg}`);
}
// MCP memakai aturan yang sama
check(paymentLock(kuyGuest) === null && paymentLock(website) !== null && paymentLock(websiteCopy) !== null, "AC8 booking website tetap lewat kartu Pembayaran booking website");
check("error" in paymentChange(session(), kuyGuest, { amount: 210000 }), "AC6 MCP: username wajib");
const change = paymentChange(session(), kuyGuest, { amount: 210000, kuy_username: "budi", paid_on: "2026-11-30" });
check("input" in change && change.input.kuyUsername === "budi" && change.input.paidOn === "2026-11-30" && change.changes.length === 3 && Boolean(change.warning), `AC6/14 MCP: ${JSON.stringify(change)}`);
const zero = paymentChange(session(), kuyGuest, { kuy_username: "budi" });
check("input" in zero && zero.input.amount === 0 && zero.changes.length === 1, "AC7 Rp0 (dibayari teman) boleh");
const complete = { ...kuyGuest, needsKuyUsername: false };
const same = paymentChange(session(), complete, { amount: 0, payment: "paid", via: "kuy" });
check("input" in same && !same.changes.length, "AC7 nilai sama: tidak ada perubahan");
check(participantLine(session(), kuyGuest).includes("no. registrasi U3") && !participantLine(session(), website).includes("registrasi"), "AC12 nomor registrasi di list_participants");

// ── Peringatan impor (AC 9, 10, 11) ──
const file = (regNo: string, name: string, over: Partial<ImportPerson> & { username?: string } = {}) => ({ regNo, names: [name], username: "akun", ...over });
const inSession: ImportPerson[] = [{ regNo: "U1", names: ["Budi  Santoso"], memberId: "m9", ghostId: "g9", phone: "081234567890", email: "budi@mail.com" }];
const warn = (r: ReturnType<typeof file>, existing = inSession) => (importWarnings([r], existing).get(r.regNo) ?? []).join("\n");
check(warn(file("U2", "Citra", { username: " " })).includes("Username Kuyy kosong"), "AC9 username kosong");
check(warn(file("U2", "Citra")) === "", "peserta baru yang lengkap tanpa peringatan");
for (const [why, over, name] of [["akun sama", { memberId: "m9" }, "X"], ["tamu yang sama", { ghostId: "g9" }, "X"], ["nomor HP sama", { phone: "+62 812-3456-7890" }, "X"], ["email sama", { email: "BUDI@mail.com" }, "X"], ["nama sama", {}, "budi santoso"]] as const) {
  const w = warn(file("U2", name, over));
  check(w.includes("Budi Santoso (U1)") && w.includes(why), `AC10 ${why}: "${w}"`);
}
check(warn(file("U1", "Budi Santoso")) === "", "nomor registrasi sama = impor ulang, bukan dobel");
check(warn(file("U2", "Budi Santoso"), [{ regNo: "", names: ["Budi Santoso"], memberId: "m9" }]).includes("(booking tanpa nomor registrasi)"), "AC10 sudah booking di website");
const twins = importWarnings([file("U5", "Dewi"), file("U6", "dewi "), file("U7", "Eka", { phone: "0811" }), file("U8", "Fani", { phone: "0811" })], []);
check(Boolean(twins.get("U5")?.[0].includes("(U6)") && twins.get("U6")?.[0].includes("(U5)")), "kembar dalam satu file");
check(!twins.has("U7") && !twins.has("U8"), "teman yang dibelikan tiket (kontak sama, nama beda) tidak dianggap kembar");

done("✓ peserta impor Kuyy: hapus setelah selesai, isi impor lama, tanggal bayar, peringatan impor");
