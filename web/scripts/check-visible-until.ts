/**
 * Uji "Tampil di website sampai" ikut jadwal sesi (lib/visible-until) — aturan yang sama di form admin & update_activity.
 *
 *   npm run visible:check
 */
import { fromWibLocal, visibleUntilFor, wibLocal } from "../src/lib/visible-until";
import { check, done } from "./_check";

const at = (v: string) => fromWibLocal(v)!;
/** Isian tersimpan setelah jadwal lama (sesi 2 jam) → baru; `edited` = diubah admin di simpanan yang sama. */
const save = (stored: string, oldStart: string, start: string, end: string, edited?: string) =>
  visibleUntilFor(edited, fromWibLocal(stored), { start: at(oldStart), end: new Date(at(oldStart).getTime() + 2 * 3600_000) }, { start: at(start), end: at(end) });
const expect = (got: string, want: string, msg: string) => check(got === want, `${msg}: dapat "${got}", harusnya "${want}"`);

const START = "2026-12-27T07:00";
// AC1: jadwal digeser, admin tidak mengubah tanggal tampil → ikut geser sebesar selisihnya.
expect(save("2026-12-27T09:00", START, "2026-12-30T07:00", "2026-12-30T09:00"), "2026-12-30T09:00", "AC1 maju 3 hari");
expect(save("2026-12-27T09:00", START, "2026-12-25T07:00", "2026-12-25T09:00"), "2026-12-25T09:00", "AC1 mundur 2 hari");
expect(save("2026-12-27T09:00", START, "2026-12-27T08:30", "2026-12-27T10:30"), "2026-12-27T10:30", "hanya jam berubah (+90 menit)");
expect(save("2026-12-27T23:00", "2026-12-27T20:00", "2026-12-28T01:00", "2026-12-28T02:00"), "2026-12-28T04:00", "melewati pergantian hari WIB");
// AC2: admin mengubah sendiri di simpanan yang sama → nilai admin (termasuk mengosongkan).
expect(save("2026-12-27T09:00", START, "2026-12-30T07:00", "2026-12-30T09:00", "2026-12-29T12:00"), "2026-12-29T12:00", "AC2 nilai admin + jadwal geser");
expect(save("2026-12-27T09:00", START, START, "2026-12-27T09:00", "2026-12-26T20:00"), "2026-12-26T20:00", "AC2 nilai admin tanpa geser jadwal");
expect(save("2026-12-27T09:00", START, "2026-12-30T07:00", "2026-12-30T09:00", ""), "", "AC2 admin mengosongkan");
// AC3: kosong tetap kosong.
expect(save("", START, "2026-12-30T07:00", "2026-12-30T09:00"), "", "AC3 kosong");
// AC4: update_activity memakai aturan yang sama → pratinjau dry_run = nilai yang disimpan (dicek di atas).
// AC5 (owner 24 Des "jaga jaraknya"): batas lebih awal dari jam selesai lama → geser sebesar selisih saja.
expect(save("2026-12-26T20:00", START, "2026-12-30T07:00", "2026-12-30T09:00"), "2026-12-29T20:00", "AC5 tutup H-1 tetap H-1 (contoh Steve)");
expect(save("2026-12-27T08:00", START, "2026-12-27T07:30", "2026-12-27T09:30"), "2026-12-27T08:30", "AC5 geser 30 menit, batas di tengah sesi");
expect(save("2026-12-26T20:00", START, "2026-12-27T06:30", "2026-12-27T08:30"), "2026-12-26T19:30", "AC5 maju 30 menit, tutup H-1");
// AC5: batas sama dengan / sesudah jam selesai lama → tidak lebih awal dari jam selesai baru.
expect(save("2026-12-27T09:00", START, "2026-12-27T07:30", "2026-12-27T09:30"), "2026-12-27T09:30", "AC5 batas = jam selesai, geser 30 menit");
expect(save("2026-12-27T09:00", START, "2026-12-30T07:00", "2026-12-30T12:00"), "2026-12-30T12:00", "AC5 sesi diperpanjang → jam selesai baru");
// AC6: jadwal tidak berubah (atau belum lengkap di form) → tanggal tampil tidak berubah.
expect(save("2026-12-26T20:00", START, START, "2026-12-27T09:00"), "2026-12-26T20:00", "AC6 jadwal sama");
expect(save("", START, START, "2026-12-27T09:00"), "", "AC6 jadwal sama, kosong");
expect(save("2026-12-27T09:00", START, "2026-12-30T07:00", "2026-12-30T"), "2026-12-30T09:00", "jam selesai belum diisi");
expect(save("2026-12-27T09:00", START, "T07:00", "T09:00"), "2026-12-27T09:00", "tanggal belum diisi");
// Sesi yang sudah lewat lalu diundur tetap ikut aturan.
expect(save("2026-12-01T10:00", "2026-12-01T07:00", "2026-12-08T07:00", "2026-12-08T09:00"), "2026-12-08T10:00", "sesi lewat diundur");
expect(wibLocal(fromWibLocal("2026-12-27T09:05")), "2026-12-27T09:05", "isian WIB bolak-balik");

done("✓ tampil di website sampai: ikut geser jadwal, nilai admin menang, kosong tetap kosong, tutup lebih awal jaga jarak, lainnya tidak sebelum jam selesai");
