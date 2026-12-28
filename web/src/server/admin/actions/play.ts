"use server";

import { formatRupiahPlain, PAYMENT_CHANNEL_LABEL, PAYMENT_LABEL } from "@/lib/admin-labels";
import { isEmail } from "@/lib/auth";
import { todayWib } from "@/lib/finance/format";
import { wibAt } from "@/lib/format";
import { importWarnings, isKuyImport, kuyPaymentPatch, type ImportPerson } from "@/lib/kuy-participant";
import { isSessionEnded, isSessionFinished, participantRemoveLock, participantsLockReason } from "@/lib/session-lock";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { normName } from "@/lib/text";
import { changedPhoneError, localPhone, phoneFormatError, samePhone } from "@/lib/wa-invite";
import { getDataset } from "../dataset";
import { ownContacts, parseKuyExport, toKuyRows, type KuyRow, type KuyRowInput } from "../kuy-import";
import { findMemberById, findMemberByIdentifier, findMemberByPhone, findMembersForImport, type MemberIdentity } from "../identity";
import { getAdminSession } from "../session";
import type { KuyImportPreview, KuyImportPreviewRow, SessionMatch } from "../types";
import { audit, confirmLinkResult, refreshPaths, refreshRoster, requireEditor, type ActionResult, type ConfirmLinkResult } from "./common";

/**
 * Aksi permainan sesi (admin): impor peserta dari export XLSX Kuyy dan simpan line-up.
 * Peserta dicocokkan ke member Soslay lewat email, lalu telepon, lalu Kuy ID (username
 * Kuyy hanya dipakai kalau unik di file — tamu yang dibelikan tiket memakai username pembeli).
 * Peserta yang belum jadi member diundang daftar lewat link wa.me (tanpa API WhatsApp) ke
 * nomor dari file Kuyy — admin yang menekan kirim di WhatsApp.
 */

/** Cara mengundang peserta yang tidak cocok dengan member mana pun. */
const inviteVia = (r: KuyRow, member: KuyImportPreviewRow["member"]): KuyImportPreviewRow["invite"] =>
  r.skipReason || member ? null : r.phone.length >= 9 ? "whatsapp" : "none";

const XLSX_MAX_BYTES = 5 * 1024 * 1024;

async function readUpload(formData: FormData): Promise<{ name: string; size: number; parsed: ReturnType<typeof parseKuyExport> } | { error: string }> {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Pilih file XLSX dari Kuyy dulu." };
  if (!/\.xlsx$/i.test(file.name)) return { error: "Format harus .xlsx (export peserta Kuyy)." };
  if (file.size > XLSX_MAX_BYTES) return { error: "Ukuran file maksimal 5 MB." };
  try {
    return { name: file.name, size: file.size, parsed: parseKuyExport(await file.arrayBuffer()) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "File tidak bisa dibaca." };
  }
}

async function matchMembers(rows: KuyRow[]): Promise<Map<string, KuyImportPreviewRow["member"]>> {
  const contact = ownContacts(rows);
  const usernameCount = new Map<string, number>();
  for (const r of rows) usernameCount.set(r.username.toLowerCase(), (usernameCount.get(r.username.toLowerCase()) ?? 0) + 1);
  // Kandidat member: live → hanya yang cocok dengan kontak di file, lewat service role (lihat findMembersForImport);
  // demo → data demo. Tidak memakai getDataset di live: RLS menyembunyikan member dari staf tanpa izin Members.
  const candidates: { id: string; fullName: string; memberCode: string; kuyId: string; email: string; phone: string }[] = isSupabaseConfigured
    ? await findMembersForImport({
        emails: [...contact.values()].map((c) => c.email),
        phones: [...contact.values()].map((c) => c.phone),
        kuyIds: rows.filter((r) => r.username && usernameCount.get(r.username.toLowerCase()) === 1).map((r) => r.username.toLowerCase()),
      })
    : (await getDataset()).members;
  const byEmail = new Map(candidates.filter((m) => m.email).map((m) => [m.email.toLowerCase(), m]));
  const byPhone = new Map(candidates.filter((m) => m.phone).map((m) => [localPhone(m.phone), m]));
  const byKuy = new Map(candidates.filter((m) => m.kuyId).map((m) => [m.kuyId.toLowerCase(), m]));

  const result = new Map<string, KuyImportPreviewRow["member"]>();
  for (const r of rows) {
    const { email, phone } = contact.get(r.regNo)!;
    const hit =
      (email && byEmail.get(email) && { m: byEmail.get(email)!, by: "email" as const }) ||
      (phone && byPhone.get(phone) && { m: byPhone.get(phone)!, by: "telepon" as const }) ||
      (r.username && usernameCount.get(r.username.toLowerCase()) === 1 && byKuy.get(r.username.toLowerCase()) && { m: byKuy.get(r.username.toLowerCase())!, by: "Kuy ID" as const }) ||
      null;
    result.set(r.regNo, hit ? { id: hit.m.id, name: hit.m.fullName, code: hit.m.memberCode, username: hit.m.kuyId, by: hit.by } : null);
  }
  return result;
}

type Supabase = Awaited<ReturnType<typeof createSupabaseServerClient>>;
type GhostRow = { id: string; kuy_id: string | null; email: string | null; phone: string | null; full_name: string; tennis_level: string | null };

/** Username Kuyy yang benar-benar milik peserta (bukan pembeli yang membelikan tiket tamu). */
function ownKuyIds(rows: KuyRow[]) {
  const count = new Map<string, number>();
  for (const r of rows) if (r.username) count.set(r.username.toLowerCase(), (count.get(r.username.toLowerCase()) ?? 0) + 1);
  return new Map(rows.map((r) => [r.regNo, r.username && count.get(r.username.toLowerCase()) === 1 ? r.username.toLowerCase() : ""]));
}

/**
 * Cari ghost member (peserta belum daftar dari aktivitas sebelumnya) untuk tiap baris yang
 * tidak cocok dengan member: Kuy ID milik sendiri → email → telepon.
 */
async function findGhosts(supabase: Supabase, rows: KuyRow[]): Promise<Map<string, GhostRow>> {
  const own = ownKuyIds(rows);
  const contact = ownContacts(rows);
  const kuy = [...new Set([...own.values()].filter(Boolean))];
  const emails = [...new Set([...contact.values()].map((c) => c.email).filter(Boolean))];
  const phones = [...new Set([...contact.values()].map((c) => c.phone).filter((p) => p.length >= 9))];
  const filters = [kuy.length && `kuy_id.in.(${kuy.map((k) => `"${k}"`).join(",")})`, emails.length && `email.in.(${emails.map((e) => `"${e}"`).join(",")})`, phones.length && `phone.in.(${phones.join(",")})`].filter(Boolean);
  if (!filters.length) return new Map();
  const { data } = await supabase.from("ghost_members").select("id, kuy_id, email, phone, full_name, tennis_level").is("claimed_by", null).or(filters.join(","));
  const ghosts = (data ?? []) as GhostRow[];
  const result = new Map<string, GhostRow>();
  for (const r of rows) {
    const k = own.get(r.regNo);
    const { email, phone } = contact.get(r.regNo)!;
    const hit =
      (k && ghosts.find((g) => g.kuy_id?.toLowerCase() === k)) ||
      (email && ghosts.find((g) => g.email?.toLowerCase() === email)) ||
      (phone.length >= 9 && ghosts.find((g) => g.phone === phone)) ||
      null;
    if (hit) result.set(r.regNo, hit);
  }
  return result;
}

async function ghostActivityCounts(supabase: Supabase, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const { data } = await supabase.from("session_participants").select("ghost_id").in("ghost_id", ids);
  const counts = new Map<string, number>();
  for (const r of data ?? []) counts.set(r.ghost_id as string, (counts.get(r.ghost_id as string) ?? 0) + 1);
  return counts;
}

/**
 * Baca file & tampilkan preview (siapa yang cocok dengan member) — belum menyimpan apa pun.
 * `sessionId` null = activity belum dibuat (Import activity): belum ada peserta tercatat.
 */
export async function previewKuyImport(sessionId: string | null, formData: FormData): Promise<PreviewResult> {
  const denied = await previewAccess();
  if (denied) return denied;
  const upload = await readUpload(formData);
  if ("error" in upload) return { ok: false, error: upload.error };
  return previewRows(sessionId, upload.name, upload.size, upload.parsed.eventTitle, upload.parsed.rows);
}

/** Preview dari daftar peserta (Claude lewat MCP membaca file Kuyy sendiri) — aturan sama dengan file. */
export async function previewKuyRows(sessionId: string | null, eventTitle: string, input: KuyRowInput[]): Promise<PreviewResult> {
  const denied = await previewAccess();
  if (denied) return denied;
  const rows = rowsFromInput(input);
  if ("error" in rows) return { ok: false, error: rows.error };
  return previewRows(sessionId, "Claude (MCP)", 0, eventTitle, rows);
}

type PreviewResult = { ok: true; preview: KuyImportPreview } | { ok: false; error: string };

async function previewAccess(): Promise<{ ok: false; error: string } | null> {
  const session = await getAdminSession();
  if (session.mode === "denied") return { ok: false, error: "Tidak punya akses." };
  if (session.mode === "live") {
    const auth = await requireEditor("activities");
    if ("error" in auth) return { ok: false, error: auth.error };
  }
  return null;
}

const MAX_ROWS = 500;

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const rupiah = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1_000_000_000 ? v : undefined);

/**
 * Daftar peserta dari luar file (MCP / pemanggil aksi langsung): tiap kolom dicek tipenya (yang tidak sesuai
 * diabaikan), waktu bayar harus tanggal yang valid, lalu dinormalkan dengan aturan yang sama dengan file.
 */
function rowsFromInput(input: unknown): KuyRow[] | { error: string } {
  const invalid = { error: `Daftar peserta tidak valid (1–${MAX_ROWS} peserta, tiap peserta wajib punya nama).` };
  if (!Array.isArray(input) || !input.length || input.length > MAX_ROWS) return invalid;
  const list: KuyRowInput[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") return invalid;
    const r = item as Record<string, unknown>;
    const name = str(r.name);
    if (name === undefined) return invalid;
    const paidMs = Date.parse(str(r.paidAt) ?? "");
    list.push({
      regNo: str(r.regNo),
      name,
      email: str(r.email),
      phone: str(r.phone),
      instagram: str(r.instagram),
      level: str(r.level),
      username: str(r.username),
      status: str(r.status),
      refunded: r.refunded === true,
      amount: rupiah(r.amount),
      paymentMethod: str(r.paymentMethod),
      ticket: str(r.ticket),
      ticketPrice: rupiah(r.ticketPrice),
      paidAt: Number.isFinite(paidMs) ? new Date(paidMs).toISOString() : null,
    });
  }
  return toKuyRows(list);
}

async function previewRows(sessionId: string | null, fileName: string, fileSize: number, eventTitle: string, parsedRows: KuyRow[]): Promise<PreviewResult> {
  const session = await getAdminSession();
  if (!parsedRows.length) return { ok: false, error: "Tidak ada peserta di file ini." };

  const members = await matchMembers(parsedRows);
  let existing: Participants = { regNos: new Set(), memberRegNo: new Map(), usernames: new Map(), people: [] };
  let booked: ImportPerson[] = [];
  let ghosts = new Map<string, GhostRow>();
  let ghostCounts = new Map<string, number>();
  const supabase = session.mode === "live" ? await createSupabaseServerClient() : null;
  if (supabase && sessionId) {
    const [read, web] = await Promise.all([existingParticipants(supabase, sessionId), websiteBookers(supabase, sessionId)]);
    if (!read || !web) return { ok: false, error: "Gagal membaca peserta yang sudah tercatat — coba lagi." };
    existing = read;
    booked = web.filter((b) => !read.memberRegNo.has(b.memberId!));
  }
  const rows = skipRepeatMembers(parsedRows, members, existing);
  if (supabase) {
    ghosts = await findGhosts(supabase, rows.filter((r) => !members.get(r.regNo)));
    ghostCounts = await ghostActivityCounts(supabase, [...new Set([...ghosts.values()].map((g) => g.id))]);
  }
  const warnings = importWarnings(
    rows
      .filter((r) => !r.skipReason)
      .map((r) => {
        const member = members.get(r.regNo);
        return { regNo: r.regNo, username: r.username || (existing.usernames.get(r.regNo) ?? ""), names: [r.name, member?.name], memberId: member?.id, ghostId: ghosts.get(r.regNo)?.id, phone: r.phone, email: r.email };
      }),
    [...existing.people, ...booked],
  );
  return {
    ok: true,
    preview: {
      fileName,
      fileSize,
      eventTitle,
      rows: rows.map((r) => ({
        regNo: r.regNo,
        name: r.name,
        email: r.email,
        phone: r.phone,
        instagram: r.instagram,
        level: r.level,
        levelRaw: r.levelRaw,
        username: r.username,
        amount: r.amount,
        paymentMethod: r.paymentMethod,
        ticket: r.ticket,
        ticketPrice: r.ticketPrice,
        skipReason: r.skipReason,
        member: members.get(r.regNo) ?? null,
        existing: existing.regNos.has(r.regNo) || alreadyInAs(existing, members.get(r.regNo)?.id, r.regNo),
        invite: inviteVia(r, members.get(r.regNo) ?? null),
        ghost: ghosts.has(r.regNo) ? { activities: ghostCounts.get(ghosts.get(r.regNo)!.id) ?? 0 } : null,
        warnings: warnings.get(r.regNo) ?? [],
      })),
    },
  };
}

/**
 * Simpan peserta dari file yang sama (dibaca ulang di server, bukan dari preview client).
 * Impor ulang memperbarui data per nomor registrasi; check-in yang sudah ada dipertahankan.
 * Kecuali sesi sudah selesai: absensi, skor & poin sudah dibagikan per baris, jadi hanya nomor
 * registrasi BARU yang ditambahkan — baris lama tidak ditimpa (member_id-nya tidak boleh pindah).
 */
export async function importKuyParticipants(sessionId: string, formData: FormData): Promise<ActionResult> {
  const auth = await requireEditor("activities");
  if ("error" in auth) return { ok: false, error: auth.error };
  const upload = await readUpload(formData);
  if ("error" in upload) return { ok: false, error: upload.error };
  // Hanya baris yang dicentang admin di preview (kalau dikirim); baris dilewati tetap diabaikan.
  const selected = parseSelected(formData.get("selected"));
  if (selected === "invalid") return { ok: false, error: "Pilihan peserta tidak terbaca — buka preview lagi." };
  return importRows(auth.userId, sessionId, upload.parsed.rows, selected);
}

/** Impor dari daftar peserta (Claude lewat MCP) — aturan sama dengan file Kuyy. */
export async function importKuyRows(sessionId: string, input: KuyRowInput[]): Promise<ActionResult> {
  const auth = await requireEditor("activities");
  if ("error" in auth) return { ok: false, error: auth.error };
  const rows = rowsFromInput(input);
  if ("error" in rows) return { ok: false, error: rows.error };
  return importRows(auth.userId, sessionId, rows, null);
}

async function importRows(userId: string, sessionId: string, parsedRows: KuyRow[], selected: Set<string> | null): Promise<ActionResult> {
  const supabase = await createSupabaseServerClient();
  const [state, existing] = await Promise.all([sessionState(supabase, sessionId), existingParticipants(supabase, sessionId)]);
  if ("error" in state) return { ok: false, error: state.error };
  if (!existing) return { ok: false, error: "Gagal membaca peserta yang sudah tercatat — coba lagi." };
  const members = await matchMembers(parsedRows);
  const picked = skipRepeatMembers(parsedRows, members, existing).filter((r) => !r.skipReason && (!selected || selected.has(r.regNo)));
  // Member yang sudah ada di sesi lewat nomor lain (mis. ditambah manual) tidak dicatat dua kali;
  // sesi selesai → baris lama juga tidak ditimpa.
  const rows = picked.filter((r) => !alreadyInAs(existing, members.get(r.regNo)?.id, r.regNo) && !(state.finished && existing.regNos.has(r.regNo)));
  const kept = picked.length - rows.length;
  if (!rows.length) {
    return { ok: false, error: kept ? "Semua peserta di file ini sudah tercatat di sesi — tidak ada yang diubah." : "Tidak ada peserta yang dipilih untuk diimpor." };
  }
  // Sesi selesai → peserta susulan memang ikut main: langsung tercatat hadir (sama dengan tambah manual).
  const checkIn = state.finished ? lateCheckIn(userId) : null;

  // Belum member → ghost member: pakai yang sudah ada (aktivitas sebelumnya) atau buat baru.
  const guests = rows.filter((r) => !members.get(r.regNo));
  const ghostOf = new Map<string, string>();
  // Ghost baru dari impor ini — dihapus lagi bila impor gagal di tengah (tidak ada ghost yatim tanpa activity).
  const createdGhosts: string[] = [];
  const fail = async (error: string): Promise<ActionResult> => {
    await Promise.all(createdGhosts.map((id) => dropUnusedGhost(supabase, id)));
    return { ok: false, error };
  };
  if (guests.length) {
    const known = await findGhosts(supabase, guests);
    const own = ownKuyIds(rows);
    const contact = ownContacts(rows);
    const now = new Date().toISOString();
    for (const r of guests) {
      const g = known.get(r.regNo);
      const { email, phone } = contact.get(r.regNo)!;
      if (g) {
        await supabase
          .from("ghost_members")
          .update({
            full_name: r.name,
            last_seen_at: now,
            kuy_id: g.kuy_id ?? (own.get(r.regNo) || null),
            email: g.email ?? (email || null),
            phone: g.phone ?? (phone || null),
            tennis_level: r.level ?? g.tennis_level,
          })
          .eq("id", g.id);
        ghostOf.set(r.regNo, g.id);
        continue;
      }
      const ghostRow = { kuy_id: own.get(r.regNo) || null, full_name: r.name, email: email || null, phone: phone || null, tennis_level: r.level };
      let { data: created, error: ghostError } = await supabase.from("ghost_members").insert(ghostRow).select("id").single();
      // Kuy ID sudah dipakai ghost yang telah diklaim member lain → simpan tanpa Kuy ID.
      if (ghostError?.code === "23505") ({ data: created, error: ghostError } = await supabase.from("ghost_members").insert({ ...ghostRow, kuy_id: null }).select("id").single());
      if (ghostError || !created) return fail(`Gagal mencatat peserta ${r.name}: ${ghostError?.message ?? "coba lagi"}`);
      createdGhosts.push(created.id as string);
      ghostOf.set(r.regNo, created.id as string);
      // Baris berikutnya di file yang sama orangnya (nomor registrasi sama, atau kontak miliknya
      // sendiri sama) memakai ghost ini juga — tiket tamu dengan kontak pembeli tidak.
      for (const other of guests) {
        const o = contact.get(other.regNo)!;
        if (other !== r && !known.has(other.regNo) && (other.regNo === r.regNo || (email && o.email === email) || (phone.length >= 9 && o.phone === phone))) {
          known.set(other.regNo, { id: created.id as string, kuy_id: own.get(r.regNo) || null, email: email || null, phone: phone || null, full_name: r.name, tennis_level: r.level });
        }
      }
    }
  }

  const { error } = await supabase.from("session_participants").upsert(
    rows.map((r) => ({
      session_id: sessionId,
      kuy_reg_no: r.regNo,
      member_id: members.get(r.regNo)?.id ?? null,
      ghost_id: ghostOf.get(r.regNo) ?? null,
      full_name: r.name,
      email: r.email || null,
      phone: r.phone || null,
      instagram: r.instagram || null,
      tennis_level: r.level,
      // Username yang sudah diisi admin (impor lama) tidak dikosongkan lagi oleh file tanpa username.
      kuy_username: r.username || existing.usernames.get(r.regNo) || null,
      amount: r.amount,
      payment_method: r.paymentMethod || null,
      // Waktu bayar → tanggal pendapatan Keuangan (A-8). Nilai kosong tidak menimpa waktu yang
      // sudah tersimpan (trigger session_participants_keep_paid_at).
      paid_at: r.paidAt,
      ...checkIn,
    })),
    { onConflict: "session_id,kuy_reg_no" },
  );
  if (error) return fail(`Gagal mengimpor: ${error.message}`);

  // ID Soslay ↔ Kuy ID: member yang cocok lewat email/telepon tapi belum punya Kuy ID di profilnya
  // → username Kuyy miliknya sendiri (bukan pembeli tiket) disambungkan ke profil Soslay-nya.
  const own = ownKuyIds(rows);
  const linkable = rows.filter((r) => members.get(r.regNo) && !members.get(r.regNo)!.username && own.get(r.regNo));
  const admin = createSupabaseAdminClient();
  let linked = 0;
  if (admin && linkable.length) {
    for (const r of linkable) {
      const { data: free } = await supabase.rpc("kuy_id_available", { p_kuy_id: own.get(r.regNo) });
      if (!free) continue;
      const { error: linkError } = await admin.from("profiles").update({ kuy_id: r.username }).eq("id", members.get(r.regNo)!.id).is("kuy_id", null);
      if (!linkError) linked++;
    }
  }

  const matched = rows.filter((r) => members.get(r.regNo)).length;
  await audit(userId, `mengimpor ${rows.length} peserta Kuyy`, "session", sessionId);
  refreshRoster(sessionId);
  const parts = [`${rows.length} peserta diimpor`, `${matched} cocok dengan member Soslay`];
  if (linked) parts.push(`${linked} Kuy ID disambungkan ke ID Soslay`);
  if (guests.length) parts.push(`${guests.length} belum member dicatat sebagai ghost member — undang daftar lewat tombol WA`);
  if (kept) parts.push(`${kept} sudah tercatat sebelumnya, tidak diubah`);
  if (state.finished) parts.push(matched ? "sesi sudah selesai, otomatis tercatat hadir (+poin kehadiran member)" : "sesi sudah selesai, otomatis tercatat hadir");
  return { ok: true, message: `${parts.join(" · ")}.` };
}

/**
 * Simpan line-up. Match yang sudah ada skornya terkunci (tidak boleh berubah); sisanya diganti.
 * Kalau sesi belum punya peserta import, peserta booking dijadikan daftar peserta dulu.
 */
export async function saveLineup(sessionId: string, matches: Omit<SessionMatch, "scoreA" | "scoreB">[]): Promise<ActionResult> {
  const auth = await requireEditor("activities");
  if ("error" in auth) return { ok: false, error: auth.error };
  const supabase = await createSupabaseServerClient();

  const { data: session } = await supabase.from("sessions").select("court_count, round_count, ended_at, status").eq("id", sessionId).single();
  if (!session) return { ok: false, error: "Sesi tidak ditemukan." };
  if (isSessionEnded({ status: session.status as string, endedAt: session.ended_at as string | null })) return { ok: false, error: "Sesi sudah diakhiri — pakai \"Koreksi hasil\"." };

  // Peserta booking (id = member id) yang belum ada di daftar peserta → baris session_participants. Juga saat
  // daftar sudah terisi impor Kuyy: booking website setelah impor ikut bisa masuk line-up.
  const [{ data: existing }, { data: booked }] = await Promise.all([
    supabase.from("session_participants").select("id, member_id").eq("session_id", sessionId),
    supabase
      .from("bookings")
      .select("member_id, amount, source, payment_status, profiles(full_name, email, phone, instagram, tennis_level)")
      .eq("session_id", sessionId)
      .in("status", ["registered", "attended"]),
  ]);
  let roster = existing ?? [];
  const inRoster = new Set(roster.map((r) => r.member_id as string | null).filter(Boolean));
  type Booked = { member_id: string; amount: number; source: "website" | "kuy" | "admin"; payment_status: string; profiles: { full_name: string; email: string; phone: string | null; instagram: string | null; tennis_level: string | null } | null };
  const rows = ((booked ?? []) as unknown as Booked[])
    .filter((b) => !inRoster.has(b.member_id))
    .map((b) => ({
      session_id: sessionId,
      member_id: b.member_id,
      // Unik per member (nomor B1, B2… bisa bentrok dengan salinan sebelumnya).
      kuy_reg_no: `B-${b.member_id}`,
      full_name: b.profiles?.full_name ?? "Member",
      email: b.profiles?.email ?? null,
      phone: b.profiles?.phone ?? null,
      instagram: b.profiles?.instagram ?? null,
      tennis_level: b.profiles?.tennis_level ?? null,
      amount: b.amount,
      // Ikut sumber & status bayar booking-nya (website / admin) — bukan baris file Kuyy. Tanpa status ini
      // baris admin memakai default kolom "paid" dan langsung masuk Keuangan saat activity selesai.
      source: b.source,
      payment_status: b.payment_status === "paid" ? ("paid" as const) : ("pending" as const),
      ...(b.source === "admin" ? { payment_channel: "manual" as const } : {}),
    }));
  if (rows.length) {
    const { data, error } = await supabase.from("session_participants").insert(rows).select("id, member_id");
    if (error) return { ok: false, error: `Gagal menyiapkan peserta: ${error.message}` };
    roster = [...roster, ...(data ?? [])];
  }
  const idOf = new Map<string, string>();
  for (const r of roster ?? []) {
    idOf.set(r.id as string, r.id as string);
    if (r.member_id) idOf.set(r.member_id as string, r.id as string);
  }

  const resolved = [];
  const usedPerRound = new Map<number, Set<string>>();
  for (const m of matches) {
    if (m.round < 1 || m.round > session.round_count || m.court < 1 || m.court > session.court_count) return { ok: false, error: `Ronde ${m.round} · Court ${m.court} di luar format sesi (${session.round_count} ronde · ${session.court_count} court) — muat ulang halaman lalu acak ulang.` };
    const ids = [...m.a, ...m.b].map((p) => idOf.get(p));
    if (ids.some((p) => !p)) return { ok: false, error: `Ada pemain di Ronde ${m.round} yang bukan peserta sesi ini.` };
    const used = usedPerRound.get(m.round) ?? new Set<string>();
    for (const p of ids) {
      if (used.has(p!)) return { ok: false, error: `Ada pemain yang main dua kali di Ronde ${m.round}.` };
      used.add(p!);
    }
    usedPerRound.set(m.round, used);
    resolved.push({ session_id: sessionId, round_no: m.round, court_no: m.court, a1: ids[0]!, a2: ids[1]!, b1: ids[2]!, b2: ids[3]! });
  }

  const { data: scored } = await supabase.from("session_matches").select("round_no, court_no, a1, a2, b1, b2").eq("session_id", sessionId).not("score_a", "is", null);
  const lockedKey = (r: { round_no: number; court_no: number }) => `${r.round_no}:${r.court_no}`;
  const locked = new Map((scored ?? []).map((r) => [lockedKey(r), r]));
  for (const r of resolved) {
    const l = locked.get(lockedKey(r));
    if (l && [l.a1, l.a2, l.b1, l.b2].join() !== [r.a1, r.a2, r.b1, r.b2].join()) return { ok: false, error: `Ronde ${r.round_no} · Court ${r.court_no} sudah ada skornya — tidak bisa diubah.` };
  }

  const { error: delError } = await supabase.from("session_matches").delete().eq("session_id", sessionId).is("score_a", null);
  if (delError) return { ok: false, error: `Gagal menyimpan line-up: ${delError.message}` };
  const fresh = resolved.filter((r) => !locked.has(lockedKey(r)));
  if (fresh.length) {
    const { error } = await supabase.from("session_matches").insert(fresh);
    if (error) return { ok: false, error: `Gagal menyimpan line-up: ${error.message}` };
  }
  await audit(auth.userId, `menyimpan line-up (${resolved.length} match)`, "session", sessionId);
  refreshPaths(`/admin/activities/${sessionId}`);
  return { ok: true, message: `Line-up tersimpan · ${resolved.length} match.` };
}

/**
 * Skor match oleh admin/host. Total harus = target poin sesi (dicek lagi oleh RPC
 * save_match_score); skor dari host langsung final dan masuk leaderboard.
 */
export async function saveMatchScore(sessionId: string, matchId: string, scoreA: number, scoreB: number): Promise<ActionResult> {
  const auth = await requireEditor("activities");
  if ("error" in auth) return { ok: false, error: auth.error };
  if (![scoreA, scoreB].every((n) => Number.isInteger(n) && n >= 0)) return { ok: false, error: "Skor tidak valid." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("save_match_score", { p_match: matchId, p_score_a: scoreA, p_score_b: scoreB });
  if (error) return { ok: false, error: `Gagal menyimpan skor: ${error.message}` };
  await audit(auth.userId, `menyimpan skor ${scoreA}–${scoreB}`, "session_match", matchId);
  refreshPaths(`/admin/activities/${sessionId}`);
  return { ok: true, message: `Skor ${scoreA}–${scoreB} tersimpan · court terkunci.` };
}

/**
 * Koreksi hasil activity yang sudah berakhir: seluruh line-up + skor diganti, lalu bonus juara dihitung
 * ulang oleh RPC correct_session_result (bonus lama dikoreksi lewat baris baru, bukan dihapus). Hanya admin.
 */
export async function correctSessionResult(sessionId: string, matches: SessionMatch[]): Promise<ActionResult> {
  const auth = await requireEditor("activities");
  if ("error" in auth) return { ok: false, error: auth.error };
  if (matches.some((m) => [m.scoreA, m.scoreB].some((n) => n !== null && !(Number.isInteger(n) && n >= 0)))) return { ok: false, error: "Skor tidak valid." };
  const supabase = await createSupabaseServerClient();

  // Slot = id peserta, atau member id untuk peserta booking — RPC menyiapkan baris pesertanya dalam transaksi yang sama.
  const rows = [];
  for (const m of matches) {
    const [a1, a2, b1, b2] = [...m.a, ...m.b];
    if (!a1 || !a2 || !b1 || !b2) return { ok: false, error: `Ronde ${m.round} · Court ${m.court} belum lengkap 4 pemain.` };
    rows.push({ round_no: m.round, court_no: m.court, a1, a2, b1, b2, score_a: m.scoreA, score_b: m.scoreB });
  }

  const { data: changed, error } = await supabase.rpc("correct_session_result", { p_session: sessionId, p_matches: rows });
  if (error) return { ok: false, error: `Gagal menyimpan koreksi: ${error.message}` };
  const scored = matches.filter((m) => m.scoreA !== null).length;
  await audit(auth.userId, `mengoreksi hasil activity (${matches.length} match, ${scored} berskor, bonus juara ${changed ?? 0} member disesuaikan)`, "session", sessionId);
  refreshPaths(`/admin/activities/${sessionId}`, ["/akun/aktivitas/[slug]", "page"]);
  return { ok: true, message: changed ? `Koreksi tersimpan · bonus juara ${changed} member disesuaikan.` : "Koreksi tersimpan · juara tidak berubah." };
}

/** Alasan data peserta sesi terkunci (aktivitas sudah dikerjakan), atau null kalau boleh dihapus. */
async function participantsLock(supabase: Supabase, sessionId: string): Promise<string | null> {
  const [{ data: session }, { count: scored }, { count: checkedIn }] = await Promise.all([
    supabase.from("sessions").select("starts_at, status, ended_at").eq("id", sessionId).maybeSingle(),
    supabase.from("session_matches").select("id", { count: "exact", head: true }).eq("session_id", sessionId).not("score_a", "is", null),
    supabase.from("session_participants").select("id", { count: "exact", head: true }).eq("session_id", sessionId).not("checked_in_at", "is", null),
  ]);
  if (!session) return "Sesi tidak ditemukan.";
  return participantsLockReason({
    startsAt: session.starts_at as string,
    status: session.status as string,
    endedAt: session.ended_at as string | null,
    scoredMatches: scored ?? 0,
    checkedIn: checkedIn ?? 0,
  });
}

/**
 * Hapus peserta terpilih dari sesi (satu atau banyak). Peserta impor Kuyy / tambahan admin → baris
 * session_participants dihapus + booking member-nya dibatalkan; peserta dari booking → booking dibatalkan.
 * Aturan per peserta (participantRemoveLock): belum check-in, belum masuk line-up / skor; setelah activity
 * selesai hanya impor Kuyy & tambahan admin. Satu saja yang terkunci → seluruh permintaan ditolak. Pemasukan
 * peserta di Keuangan dikoreksi database (trigger finance_on_participant).
 */
export async function removeParticipants(sessionId: string, participants: { id: string; memberId: string | null }[]): Promise<ActionResult> {
  const auth = await requireEditor("activities");
  if ("error" in auth) return { ok: false, error: auth.error };
  if (!participants.length) return { ok: false, error: "Pilih peserta dulu." };
  const supabase = await createSupabaseServerClient();
  const rosterIds = participants.filter((p) => p.id !== p.memberId).map((p) => p.id);
  const bookingMembers = participants.filter((p) => p.id === p.memberId).map((p) => p.memberId!);
  const [state, { data: matches }, { data: rows }, { data: bookingRows }] = await Promise.all([
    sessionState(supabase, sessionId),
    supabase.from("session_matches").select("a1, a2, b1, b2").eq("session_id", sessionId),
    rosterIds.length
      ? supabase.from("session_participants").select("id, full_name, member_id, checked_in_at, source, kuy_username, kuy_reg_no").eq("session_id", sessionId).in("id", rosterIds)
      : Promise.resolve({ data: [] }),
    // Check-in peserta booking website ada di bookings — ikut dicek seperti baris daftar peserta.
    bookingMembers.length
      ? supabase.from("bookings").select("member_id").eq("session_id", sessionId).in("member_id", bookingMembers).not("checked_in_at", "is", null)
      : Promise.resolve({ data: [] }),
  ]);
  if ("error" in state) return { ok: false, error: state.error };
  if ((rows?.length ?? 0) !== rosterIds.length) return { ok: false, error: "Sebagian peserta tidak ditemukan — muat ulang halaman." };
  const inMatch = new Set((matches ?? []).flatMap((m) => [m.a1, m.a2, m.b1, m.b2] as string[]));
  // Aturan yang sama dengan tombol hapus di editor, satu daftar untuk baris peserta & booking website
  // (booking website bukan baris tambahan admin; check-in-nya ada di bookings).
  const bookingCheckedIn = new Set((bookingRows ?? []).map((b) => b.member_id as string));
  const kuyIds = await kuyImportIds(supabase, sessionId, rows!);
  if (!kuyIds) return { ok: false, error: "Gagal membaca booking peserta — coba lagi." };
  const candidates = [
    ...rows!.map((r) => ({ id: r.id as string, label: `${r.full_name}: `, trip: r.source === "trip", checkedIn: Boolean(r.checked_in_at), listRow: r.source === "admin" || kuyIds.has(r.id as string) })),
    ...bookingMembers.map((id) => ({ id, label: "", trip: false, checkedIn: bookingCheckedIn.has(id), listRow: false })),
  ];
  for (const c of candidates) {
    const lock = participantRemoveLock({ trip: c.trip, checkedIn: c.checkedIn, inMatch: inMatch.has(c.id), finished: state.finished, listRow: c.listRow });
    if (lock) return { ok: false, error: `${c.label}${lock}` };
  }
  // Activity selesai: booking Kuyy ikut dihapus bersama barisnya → uang yang tercatat lewat booking itu tidak boleh tertinggal.
  const kuyMembers = state.finished ? rows!.flatMap((r) => (r.member_id && kuyIds.has(r.id as string) ? [r.member_id as string] : [])) : [];
  const recorded = await bookingIncomeError(sessionId, kuyMembers, ["kuy", "admin"]);
  if (recorded) return { ok: false, error: recorded };
  const names: string[] = [];

  if (rows!.length) {
    const { error } = await supabase.from("session_participants").delete().in("id", rosterIds);
    if (error) return { ok: false, error: `Gagal menghapus: ${error.message}` };
    const memberIds = await withoutTripBuyers(supabase, sessionId, rows!.map((r) => r.member_id as string | null));
    // Activity selesai: baris Kuyy dobel dihapus tanpa menyentuh booking website milik member itu.
    const webMembers = memberIds.filter((id) => !kuyMembers.includes(id));
    if (memberIds.length) {
      // Booking hasil impor / tambahan admin dihapus; booking yang dibuat member sendiri di website
      // dibatalkan — keduanya supaya sesi hilang dari My Activities member itu.
      const bookings = () => supabase.from("bookings");
      await Promise.all([
        bookings().delete().eq("session_id", sessionId).eq("status", "registered").in("member_id", memberIds).in("source", ["kuy", "admin"]),
        bookings().update({ status: "cancelled" }).eq("session_id", sessionId).eq("status", "registered").in("member_id", webMembers).eq("source", "website"),
      ]);
    }
    names.push(...rows!.map((r) => r.full_name as string));
  }
  if (bookingMembers.length) {
    const { data, error } = await supabase
      .from("bookings")
      .update({ status: "cancelled" })
      .eq("session_id", sessionId)
      .in("member_id", bookingMembers)
      .in("status", ["registered", "waitlisted"])
      .select("member_id, profiles(full_name)");
    if (error) return { ok: false, error: `Gagal menghapus: ${error.message}` };
    if ((data?.length ?? 0) < bookingMembers.length) return { ok: false, error: "Sebagian peserta sudah check-in atau booking-nya tidak ditemukan." };
    names.push(...(data as unknown as { profiles: { full_name: string } | null }[]).map((b) => b.profiles?.full_name ?? "member"));
  }

  await audit(auth.userId, `menghapus ${names.length} peserta dari sesi: ${names.join(", ")}`, "session", sessionId);
  refreshRoster(sessionId, "/admin/activities");
  return { ok: true, message: names.length === 1 ? `${names[0]} dihapus dari peserta sesi.` : `${names.length} peserta dihapus dari sesi.` };
}

/** Pemasukan bersih otomatis per sumber ("sp:<peserta>" / "bk:<booking>"); null bila gagal dibaca (service role, lihat participantIncome). */
async function recordedIncome(refs: string[]): Promise<Map<string, number> | null> {
  if (!refs.length) return new Map();
  const { data, error } =
    (await createSupabaseAdminClient()?.from("finance_transactions").select("source_ref, amount").in("source", ["kuyy_import", "ticket_manual_paid"]).in("source_ref", refs).is("deleted_at", null)) ?? { data: null, error: true };
  if (error) return null;
  const net = new Map<string, number>();
  for (const t of data ?? []) net.set(t.source_ref as string, (net.get(t.source_ref as string) ?? 0) + Number(t.amount));
  return net;
}

/**
 * Alasan pembayaran member ini sudah tercatat lewat booking-nya ("Tandai Lunas" / bukti transfer website), bukan
 * lewat baris peserta; null = belum. `sources` membatasi asal booking yang dicek.
 */
async function bookingIncomeError(sessionId: string, memberIds: string[], sources = ["website", "kuy", "admin"]): Promise<string | null> {
  if (!memberIds.length) return null;
  const supabase = await createSupabaseServerClient();
  const { data: bookings, error } = await supabase.from("bookings").select("id").eq("session_id", sessionId).in("member_id", memberIds).in("source", sources);
  const net = error ? null : await recordedIncome(bookings.map((b) => `bk:${b.id}`));
  if (!net) return "Gagal membaca pemasukan peserta di Keuangan — coba lagi.";
  return [...net.values()].some((v) => v > 0) ? "Pembayaran peserta ini sudah tercatat di Keuangan lewat booking-nya, jadi tidak diubah dari sini supaya tidak dobel atau tertinggal." : null;
}

export type ParticipantIncome = { id: string; amount: number };

/**
 * Pemasukan yang sudah tercatat di Keuangan per peserta (hanya yang ada) — ditampilkan di konfirmasi hapus,
 * karena menghapusnya menambah koreksi minus sebesar itu. Dibaca lewat service role: staf Activities belum
 * tentu punya izin Keuangan, dan RLS akan membuatnya terlihat seperti tanpa pemasukan.
 */
export async function participantIncome(participantIds: string[]): Promise<{ ok: true; income: ParticipantIncome[] } | { ok: false; error: string }> {
  if (!isSupabaseConfigured) return { ok: true, income: [] };
  const auth = await requireEditor("activities");
  if ("error" in auth) return { ok: false, error: auth.error };
  const net = await recordedIncome(participantIds.map((id) => `sp:${id}`));
  if (!net) return { ok: false, error: "Gagal membaca pemasukan peserta di Keuangan — coba lagi." };
  return { ok: true, income: participantIds.map((id) => ({ id, amount: net.get(`sp:${id}`) ?? 0 })).filter((i) => i.amount > 0) };
}

/**
 * Member yang bookingnya boleh ikut dihapus setelah baris pesertanya dihapus: bukan pembeli paket trip
 * (database langsung mendaftarkan mereka lagi lewat paket — bookingnya tetap dipakai).
 */
async function withoutTripBuyers(supabase: Supabase, sessionId: string, ids: (string | null)[]): Promise<string[]> {
  const memberIds = ids.filter((id): id is string => Boolean(id));
  if (!memberIds.length) return [];
  const { data } = await supabase.from("session_participants").select("member_id").eq("session_id", sessionId).eq("source", "trip").in("member_id", memberIds);
  const buyers = new Set((data ?? []).map((r) => r.member_id as string));
  return memberIds.filter((id) => !buyers.has(id));
}

/**
 * Kosongkan semua peserta & absensi hasil impor Kuyy (untuk diganti impor data baru).
 * Line-up ikut terhapus; booking (Kuyy / tambahan manual) member yang belum hadir dihapus. Ditolak kalau
 * aktivitas sudah dikerjakan (mulai / selesai / ada skor / ada yang check-in).
 */
export async function clearParticipants(sessionId: string): Promise<ActionResult> {
  const auth = await requireEditor("activities");
  if ("error" in auth) return { ok: false, error: auth.error };
  const supabase = await createSupabaseServerClient();
  const locked = await participantsLock(supabase, sessionId);
  if (locked) return { ok: false, error: locked };

  // Pembeli paket trip tetap (bukan hasil impor Kuyy).
  const { data: removed, error } = await supabase.from("session_participants").delete().eq("session_id", sessionId).neq("source", "trip").select("member_id");
  if (error) return { ok: false, error: `Gagal menghapus: ${error.message}` };
  const memberIds = await withoutTripBuyers(supabase, sessionId, (removed ?? []).map((r) => r.member_id as string | null));
  if (memberIds.length) {
    await supabase.from("bookings").delete().eq("session_id", sessionId).in("source", ["kuy", "admin"]).eq("status", "registered").in("member_id", memberIds);
  }

  await audit(auth.userId, `mengosongkan ${removed?.length ?? 0} peserta sesi`, "session", sessionId);
  refreshRoster(sessionId, "/admin/activities");
  return { ok: true, message: `${removed?.length ?? 0} peserta & absensi dihapus · line-up ikut dikosongkan. Silakan impor data baru.` };
}


/**
 * Ghost member ternyata member terdaftar → diklaim (seperti trigger claim_ghost_member saat daftar) dan
 * baris tamunya di activity lain ikut ditautkan, kecuali activity yang sudah memuat member itu.
 * Dijalankan SEBELUM baris yang diedit disimpan: ghost diklaim dulu (tidak bisa diambil pendaftar lain di
 * tengah jalan); ada yang gagal → semuanya dikembalikan & simpan dibatalkan. `undo` dipakai bila simpan
 * baris utamanya gagal.
 */
async function claimGhostFor(
  supabase: Supabase,
  ghostId: string,
  memberId: string,
  exceptId: string,
): Promise<{ error: string } | { sessions: string[]; undo: () => Promise<unknown> }> {
  const { data: claimed, error: claimError } = await supabase
    .from("ghost_members")
    .update({ claimed_by: memberId, claimed_at: new Date().toISOString() })
    .eq("id", ghostId)
    .is("claimed_by", null)
    .select("id");
  if (claimError) return { error: claimError.message };
  if (!claimed?.length) return { error: "tamu ini baru saja ditautkan ke member lain — muat ulang halaman" };
  let ids: string[] = [];
  const undo = () =>
    Promise.all([
      ids.length ? supabase.from("session_participants").update({ member_id: null }).in("id", ids) : null,
      supabase.from("ghost_members").update({ claimed_by: null, claimed_at: null }).eq("id", ghostId).eq("claimed_by", memberId),
    ]);
  const fail = async (message: string) => {
    await undo();
    return { error: message };
  };

  const { data: rows, error: readError } = await supabase.from("session_participants").select("id, session_id").eq("ghost_id", ghostId).is("member_id", null).neq("id", exceptId);
  if (readError) return fail(readError.message);
  if (!rows?.length) return { sessions: [], undo };
  const { data: taken, error: takenError } = await supabase.from("session_participants").select("session_id").eq("member_id", memberId).in("session_id", rows.map((r) => r.session_id as string));
  if (takenError) return fail(takenError.message);
  const busy = new Set((taken ?? []).map((r) => r.session_id as string));
  const moving = rows.filter((r) => !busy.has(r.session_id as string));
  if (moving.length) {
    const { error } = await supabase.from("session_participants").update({ member_id: memberId }).in("id", moving.map((r) => r.id as string));
    if (error) return fail(error.message);
    ids = moving.map((r) => r.id as string);
  }
  return { sessions: [...new Set(moving.map((r) => r.session_id as string))], undo };
}

/** Ghost yang tidak dipakai baris mana pun lagi (dan belum diklaim) dihapus — tidak menyangkut ke pendaftar lain. */
async function dropUnusedGhost(supabase: Supabase, ghostId: string) {
  const { count, error } = await supabase.from("session_participants").select("id", { count: "exact", head: true }).eq("ghost_id", ghostId);
  if (!error && !count) await supabase.from("ghost_members").delete().eq("id", ghostId).is("claimed_by", null);
}

/**
 * Ubah pembayaran peserta hasil impor Kuyy atau tambahan admin: nominal, status & jalur bayar (mis. bayar DP,
 * salah harga di file, atau bayar langsung transfer ke BCA → via Manual: uangnya masuk akun bayar manual,
 * bukan Saldo Kuyy). Peserta yang belum member (tamu) juga bisa diganti nama & nomor HP-nya; data member
 * diubah di profilnya. Boleh kapan saja, juga setelah activity selesai: nominal peserta lunas masuk Keuangan
 * begitu activity selesai, perubahan sesudahnya dicatat sebagai koreksi (trigger finance_on_participant).
 * Impor Kuyy lama tanpa username: username wajib diisi di simpanan yang sama, sejak itu ikut dihitung Keuangan.
 */

export async function updateParticipantPayment(
  sessionId: string,
  participantId: string,
  // linkMember: jawaban admin atas konfirmasi "tautkan ke member?" — id member (ya) / false (tetap tamu).
  input: { amount: number; payment: "paid" | "pending"; via: "kuy" | "manual"; name?: string; phone?: string; linkMember?: string | false; kuyUsername?: string; paidOn?: string },
): Promise<ActionResult | ConfirmLinkResult> {
  const auth = await requireEditor("activities");
  if ("error" in auth) return { ok: false, error: auth.error };
  const { amount, payment, via } = input;
  if (!Number.isInteger(amount) || amount < 0 || amount > 100_000_000) return { ok: false, error: "Nominal tidak valid." };
  if (payment !== "paid" && payment !== "pending") return { ok: false, error: "Status bayar tidak valid." };
  if (via !== "kuy" && via !== "manual") return { ok: false, error: "Jalur bayar tidak valid." };
  const supabase = await createSupabaseServerClient();
  const { data: row } = await supabase
    .from("session_participants")
    .select("id, member_id, ghost_id, full_name, phone, source, kuy_username, kuy_reg_no, paid_at")
    .eq("id", participantId)
    .eq("session_id", sessionId)
    .maybeSingle();
  const kuyIds = row && (await kuyImportIds(supabase, sessionId, [row]));
  // Bukan impor Kuyy / tambahan admin (mis. salinan booking website) → pembayarannya tidak diubah di sini.
  if (!row || !kuyIds || (row.source !== "admin" && !kuyIds.has(participantId))) return { ok: false, error: "Peserta tidak ditemukan — muat ulang halaman." };
  const kuyImport = kuyIds.has(participantId);
  const needsKuyUsername = kuyImport && !row.kuy_username;
  const kuy = kuyPaymentPatch({ kuyImport, needsKuyUsername, paidOn: row.paid_at ? todayWib(new Date(row.paid_at as string)) : "" }, input, todayWib());
  if ("error" in kuy) return { ok: false, error: kuy.error };

  // Nama & nomor HP hanya untuk tamu (belum member) — data member mengikuti profilnya.
  const guest = !row.member_id && input.name !== undefined;
  const name = normName(input.name ?? "");
  if (guest && !name) return { ok: false, error: "Isi nama peserta." };
  const phoneError = guest ? changedPhoneError(input.phone ?? "", row.phone as string | null) : null;
  if (phoneError) return { ok: false, error: phoneError };
  const phone = guest && input.phone?.trim() ? localPhone(input.phone) : null;
  // Nomor yang sama dengan format lain (0812… / 812…) bukan perubahan.
  const detailsChanged = guest && (name !== normName(row.full_name as string | null) || !samePhone(phone, row.phone as string | null));

  // Nomor tamu milik member terdaftar (mis. tamu yang baru daftar sesudah activity, juga bila nomornya sudah
  // tersimpan sebelum ia daftar) → baris ini ditautkan ke akunnya setelah admin mengonfirmasi; booking, status
  // hadir & poin mengikuti lewat trigger, sama seperti saat member mendaftar. Nomor dipakai >1 profil → tidak
  // ditautkan (tidak jelas siapa).
  let member = guest && phone && input.linkMember !== false ? await findMemberByPhone(phone, { unique: true }) : null;
  if (member) {
    const { count } = await supabase.from("session_participants").select("id", { count: "exact", head: true }).eq("session_id", sessionId).eq("member_id", member.id);
    if (count) {
      // Admin mengganti nomor ke member yang sudah ikut → baris dobel. Nomor tidak diubah (mis. member
      // mendaftarkan temannya dengan nomornya sendiri) → tetap tamu, pembayaran tetap bisa disimpan.
      if (!samePhone(phone, row.phone as string | null)) return { ok: false, error: `${member.fullName} sudah ada di activity ini — hapus salah satu barisnya dulu.` };
      member = null;
    }
  }
  if (member && input.linkMember !== member.id) {
    return confirmLinkResult(member);
  }
  // Mulai dihitung Keuangan dari baris ini → pastikan uangnya belum tercatat lewat booking member itu.
  const payer = member?.id ?? (row.member_id as string | null);
  const recorded = needsKuyUsername && payer ? await bookingIncomeError(sessionId, [payer]) : null;
  if (recorded) return { ok: false, error: recorded };
  // Nama tidak diubah (beda huruf besar/kecil tetap sama) → tamu ini memang orang yang sama: ghost-nya diklaim &
  // riwayat activity lainnya ikut pindah. Nama diubah → slotnya dipakai orang lain: hanya baris ini yang ditautkan.
  const claimGhost = Boolean(member && row.ghost_id && name.toLowerCase() === normName(row.full_name as string | null).toLowerCase());
  const link = member && claimGhost ? await claimGhostFor(supabase, row.ghost_id as string, member.id, participantId) : null;
  if (link && "error" in link) return { ok: false, error: `Gagal menautkan riwayat tamu: ${link.error}` };

  // Data tamu (ghost member) mengikuti perubahan nama / nomor tanpa mengubah riwayat orang lain:
  //  1. nomor baru sudah tercatat sebagai tamu lain (mis. orang pengganti yang sempat ditambahkan admin) → pakai tamu itu;
  //  2. tamu ini hanya ada di activity ini → datanya dibetulkan (mis. salah ketik);
  //  3. pernah ikut activity lain → slotnya digantikan orang lain: dipisah jadi tamu baru.
  let ghost: { kind: "reuse" | "new"; id: string } | { kind: "fix" } | null = null;
  if (detailsChanged && row.ghost_id && !member) {
    const [{ data: known }, { count: elsewhere }] = await Promise.all([
      phone ? supabase.from("ghost_members").select("id").eq("phone", phone).is("claimed_by", null).neq("id", row.ghost_id).limit(1).maybeSingle() : Promise.resolve({ data: null }),
      supabase.from("session_participants").select("id", { count: "exact", head: true }).eq("ghost_id", row.ghost_id).neq("id", participantId),
    ]);
    if (known) {
      const { count: twin } = await supabase.from("session_participants").select("id", { count: "exact", head: true }).eq("session_id", sessionId).eq("ghost_id", known.id).neq("id", participantId);
      if (twin) return { ok: false, error: "Tamu dengan nomor ini sudah ada di activity ini — hapus baris dobelnya dulu, lalu simpan lagi." };
      ghost = { kind: "reuse", id: known.id as string };
    } else if (elsewhere) {
      const { data: created, error: ghostError } = await supabase.from("ghost_members").insert({ full_name: name, phone }).select("id").single();
      if (ghostError || !created) return { ok: false, error: `Gagal mencatat tamu: ${ghostError?.message ?? "coba lagi"}` };
      ghost = { kind: "new", id: created.id as string };
    } else {
      ghost = { kind: "fix" };
    }
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from("session_participants")
    // *_edited_at → import ulang file Kuyy tidak menimpa nominal / nama & nomor ini (trigger keep_import_edits).
    .update({
      amount,
      payment_status: payment,
      payment_channel: via,
      amount_edited_at: now,
      ...(kuy.username ? { kuy_username: kuy.username } : {}),
      ...(kuy.paidOn ? { paid_at: wibAt(kuy.paidOn, "12:00").toISOString() } : {}),
      ...(member
        ? { member_id: member.id, full_name: member.fullName, phone, email: member.email || null, details_edited_at: now, ...(claimGhost ? {} : { ghost_id: null }) }
        : detailsChanged
          ? { full_name: name, phone, details_edited_at: now, ...(ghost && "id" in ghost ? { ghost_id: ghost.id } : {}) }
          : {}),
    })
    .eq("id", participantId)
    .eq("session_id", sessionId);
  if (error) {
    // Tamu baru yang dibuat untuk perubahan ini tidak jadi dipakai.
    if (ghost?.kind === "new") await supabase.from("ghost_members").delete().eq("id", ghost.id);
    // Riwayat tamu yang sudah dipindah & klaim ghost-nya dikembalikan.
    if (link) await link.undo();
    return { ok: false, error: `Gagal menyimpan: ${error.message}` };
  }
  const who = member ? member.fullName : guest ? name : (row.full_name as string);
  const status = `${PAYMENT_LABEL[payment].toLowerCase()} · via ${PAYMENT_CHANNEL_LABEL[via]}`;
  const moved = link?.sessions ?? [];
  await Promise.all([
    ghost?.kind === "fix" ? supabase.from("ghost_members").update({ full_name: name, phone }).eq("id", row.ghost_id).is("claimed_by", null) : null,
    // Ditautkan sebagai orang lain (nama diubah) → ghost lama yang tak terpakai lagi tidak dibiarkan menggantung.
    member && !claimGhost && row.ghost_id ? dropUnusedGhost(supabase, row.ghost_id as string) : null,
    member ? audit(auth.userId, `menautkan tamu ${row.full_name} ke member ${member.fullName} (nomor HP)`, "session", sessionId) : null,
    audit(auth.userId, `mengubah pembayaran ${who}: ${formatRupiahPlain(amount)} · ${status}`, "session", sessionId),
  ]);
  // Hanya penautan tamu → member yang bisa mengubah sisa slot (baris tamu + booking member itu jadi satu).
  const touched = [...(member ? [`/admin/members/${member.id}`] : []), ...moved.map((id) => `/admin/activities/${id}`)];
  if (member) refreshRoster(sessionId, ...touched);
  else refreshPaths(`/admin/activities/${sessionId}`, ...touched);
  const linked = member ? ` · ${row.full_name} ditautkan ke member ${member.fullName} (${member.memberCode})${moved.length ? `, ${moved.length} activity lain ikut pindah` : ""}` : "";
  return { ok: true, message: `Pembayaran ${who} disimpan · ${formatRupiahPlain(amount)} · ${status}${linked}.` };
}

// ── Tambah peserta manual (admin) ──────────────────────────────────────────

export type ParticipantLookup =
  | { found: "member"; member: Pick<MemberIdentity, "id" | "fullName" | "memberCode" | "kuyId" | "email" | "phone" | "level" | "matchedBy">; alreadyIn: boolean }
  | { found: "none" };

/**
 * Tambah peserta tetap boleh kapan saja — juga setelah sesi selesai (mis. data Kuyy atau walk-in
 * baru dicatat sesudah main). Hanya admin editor "activities" yang bisa memanggil aksi ini.
 * `finished` dipakai untuk aturan khusus sesi selesai (lihat addParticipantManual & impor Kuyy).
 */
async function sessionState(supabase: Supabase, sessionId: string): Promise<{ error: string } | { finished: boolean; price: number }> {
  const { data: session } = await supabase.from("sessions").select("status, ended_at, ends_at, price").eq("id", sessionId).maybeSingle();
  if (!session) return { error: "Sesi tidak ditemukan." };
  return {
    finished: isSessionFinished({ status: session.status as string, endedAt: session.ended_at as string | null, endsAt: session.ends_at as string }),
    price: Number(session.price ?? 0),
  };
}

type Participants = { regNos: Set<string>; memberRegNo: Map<string, string>; usernames: Map<string, string>; people: ImportPerson[] };

/** Peserta yang sudah tercatat di sesi (per nomor registrasi, member → nomornya, username Kuyy, identitas); null bila gagal dibaca. */
async function existingParticipants(supabase: Supabase, sessionId: string): Promise<Participants | null> {
  const { data, error } = await supabase.from("session_participants").select("kuy_reg_no, member_id, ghost_id, kuy_username, full_name, phone, email").eq("session_id", sessionId);
  if (error) return null;
  const rows = (data ?? []) as { kuy_reg_no: string; member_id: string | null; ghost_id: string | null; kuy_username: string | null; full_name: string; phone: string | null; email: string | null }[];
  return {
    regNos: new Set(rows.map((r) => r.kuy_reg_no)),
    memberRegNo: new Map(rows.flatMap((r) => (r.member_id ? [[r.member_id, r.kuy_reg_no] as const] : []))),
    usernames: new Map(rows.flatMap((r) => (r.kuy_username ? [[r.kuy_reg_no, r.kuy_username] as const] : []))),
    people: rows.map((r) => ({ regNo: r.kuy_reg_no, names: [r.full_name], memberId: r.member_id, ghostId: r.ghost_id, phone: r.phone, email: r.email })),
  };
}

/** Member yang booking langsung (website / tambahan admin) di sesi ini; null bila gagal dibaca. */
async function websiteBookers(supabase: Supabase, sessionId: string): Promise<ImportPerson[] | null> {
  const { data, error } = await supabase.from("bookings").select("member_id, profiles(full_name, email, phone)").eq("session_id", sessionId).neq("source", "kuy").neq("status", "cancelled");
  if (error) return null;
  type Row = { member_id: string; profiles: { full_name: string; email: string | null; phone: string | null } | null };
  return ((data ?? []) as unknown as Row[]).map((b) => ({ regNo: "", names: [b.profiles?.full_name ?? "Member"], memberId: b.member_id, phone: b.profiles?.phone, email: b.profiles?.email }));
}

type KuyColumns = { id: unknown; member_id: unknown; source: unknown; kuy_username: unknown; kuy_reg_no: unknown };

/** Id baris peserta yang termasuk impor Kuyy (isKuyImport); null bila booking-nya gagal dibaca. */
async function kuyImportIds(supabase: Supabase, sessionId: string, rows: KuyColumns[]): Promise<Set<string> | null> {
  const members = rows.flatMap((r) => (r.member_id ? [r.member_id as string] : []));
  const { data, error } = members.length
    ? await supabase.from("bookings").select("member_id, source").eq("session_id", sessionId).in("member_id", members)
    : { data: [], error: null };
  if (error) return null;
  const sourceOf = new Map((data ?? []).map((b) => [b.member_id as string, b.source as string]));
  const kuy = rows.filter((r) =>
    isKuyImport({ source: r.source as string, kuyUsername: r.kuy_username as string | null, regNo: r.kuy_reg_no as string | null, bookingSource: sourceOf.get(r.member_id as string) ?? null }),
  );
  return new Set(kuy.map((r) => r.id as string));
}

/** Member ini sudah ada di sesi dengan nomor registrasi lain → baris ini akan jadi duplikat. */
const alreadyInAs = (existing: Participants, memberId: string | undefined, regNo: string) => {
  const current = memberId && existing.memberRegNo.get(memberId);
  return Boolean(current && current !== regNo);
};

/**
 * Satu member dua kali di file yang sama (dua nomor registrasi, cocok lewat kontak/Kuy ID miliknya
 * sendiri — tiket tamu berkontak pembeli tidak ikut cocok, lihat ownContacts) → satu baris saja
 * dipakai: baris yang nomornya sudah tercatat di sesi (supaya impor ulang tetap memperbaruinya),
 * selain itu baris pertama. Sisanya dilewati dengan alasan, sama di preview & impor.
 */
function skipRepeatMembers(rows: KuyRow[], members: Map<string, KuyImportPreviewRow["member"]>, existing: Participants): KuyRow[] {
  const keep = new Map<string, KuyRow>();
  for (const r of rows) {
    const id = members.get(r.regNo)?.id;
    if (r.skipReason || !id) continue;
    if (!keep.has(id) || existing.memberRegNo.get(id) === r.regNo) keep.set(id, r);
  }
  return rows.map((r) => {
    const kept = !r.skipReason && keep.get(members.get(r.regNo)?.id ?? "");
    return kept && kept !== r ? { ...r, skipReason: `Member yang sama sudah ada di baris lain file ini (${kept.name})` } : r;
  });
}

/**
 * Kolom check-in untuk peserta yang ditambahkan setelah sesi selesai. Trigger database meneruskannya
 * ke booking (hadir + poin), termasuk booking yang dulu dibatalkan (migrasi checkin_revives_cancelled).
 */
const lateCheckIn = (by: string) => ({ checked_in_at: new Date().toISOString(), checked_in_by: by });

/** `selected` dari form preview: daftar nomor registrasi (JSON), tidak dikirim → null (semua baris). */
function parseSelected(raw: FormDataEntryValue | null): Set<string> | null | "invalid" {
  if (typeof raw !== "string") return null;
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) && list.every((x) => typeof x === "string") ? new Set(list) : "invalid";
  } catch {
    return "invalid";
  }
}

/** Cek isian admin (ID Soslay / Kuy ID / Reclub ID / nomor HP) → member Soslay atau belum terdaftar. */
export async function lookupParticipant(sessionId: string, query: string): Promise<{ ok: true; result: ParticipantLookup } | { ok: false; error: string }> {
  const auth = await requireEditor("activities");
  if ("error" in auth) return { ok: false, error: auth.error };
  if (!query.trim()) return { ok: false, error: "Isi ID Soslay, Kuy ID, atau nomor HP." };
  const member = await findMemberByIdentifier(query);
  if (!member) return { ok: true, result: { found: "none" } };
  const supabase = await createSupabaseServerClient();
  const { count } = await supabase.from("session_participants").select("id", { count: "exact", head: true }).eq("session_id", sessionId).eq("member_id", member.id);
  return { ok: true, result: { found: "member", member, alreadyIn: (count ?? 0) > 0 } };
}

export type ManualParticipantInput = { memberId: string } | { fullName: string; email: string; phone: string };

/**
 * Tambahkan peserta: member Soslay (datanya dari database) atau belum member → dicatat sebagai
 * ghost member (dipakai ulang kalau email/telepon sudah pernah tercatat).
 */
export async function addParticipantManual(sessionId: string, input: ManualParticipantInput): Promise<ActionResult> {
  const auth = await requireEditor("activities");
  if ("error" in auth) return { ok: false, error: auth.error };
  const supabase = await createSupabaseServerClient();
  const [state, byId] = await Promise.all([sessionState(supabase, sessionId), "memberId" in input ? findMemberById(input.memberId) : null]);
  if ("error" in state) return { ok: false, error: state.error };
  const regNo = `ADM-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
  // Sesi sudah selesai → peserta yang ditambahkan sesudahnya memang ikut main: langsung tercatat
  // hadir (booking member ikut "attended" + poin kehadiran lewat trigger), tidak menggantung "terdaftar".
  const checkIn = state.finished ? lateCheckIn(auth.userId) : null;
  const lateNote = state.finished ? " · sesi sudah selesai, otomatis tercatat hadir" : "";
  // Kolom yang sama untuk tambahan member & tamu: dibayar langsung (Manual, bukan Kuyy), nominal = harga
  // activity, "menunggu" — default kolom "paid" akan langsung masuk Keuangan saat activity selesai.
  // DP / harga lain / tandai lunas → ⋮ Ubah pembayaran.
  const manualRow = { session_id: sessionId, kuy_reg_no: regNo, source: "admin", payment_channel: "manual", payment_status: "pending", amount: state.price, ...checkIn } as const;
  const pendingNote = `${formatRupiahPlain(state.price)} menunggu bayar`;

  const addMember = async (member: MemberIdentity): Promise<ActionResult> => {
    const [{ count }, { data: booking }] = await Promise.all([
      supabase.from("session_participants").select("id", { count: "exact", head: true }).eq("session_id", sessionId).eq("member_id", member.id),
      supabase.from("bookings").select("source, payment_status").eq("session_id", sessionId).eq("member_id", member.id).neq("status", "cancelled").maybeSingle(),
    ]);
    if (count) return { ok: false, error: `${member.fullName} sudah terdaftar di sesi ini.` };
    // Sudah booking sendiri (website / paket trip) & sudah lunas → bayarnya tercatat lewat booking itu; baris
    // ini Rp0 lunas supaya Keuangan tidak mencatat dua kali. Booking belum dibayar (bayar di lapangan) → harga activity.
    const paidByBooking = Boolean(booking && booking.source !== "admin" && booking.source !== "kuy" && booking.payment_status === "paid");
    const { error } = await supabase.from("session_participants").insert({
      ...manualRow,
      ...(paidByBooking ? { payment_status: "paid", amount: 0 } : {}),
      member_id: member.id,
      full_name: member.fullName,
      email: member.email || null,
      phone: member.phone || null,
      tennis_level: member.level,
      kuy_username: member.kuyId || null,
    });
    if (error) return { ok: false, error: `Gagal menambah peserta: ${error.message}` };
    await audit(auth.userId, `menambah peserta ${member.fullName} (manual)`, "session", sessionId);
    refreshRoster(sessionId, "/admin/activities");
    return { ok: true, message: `${member.fullName} (${member.memberCode}) ditambahkan ke peserta · ${paidByBooking ? "sudah bayar lewat booking" : pendingNote}${lateNote}.` };
  };

  if ("memberId" in input) return byId ? addMember(byId) : { ok: false, error: "Member tidak ditemukan." };

  const fullName = input.fullName.trim();
  const email = input.email.trim().toLowerCase();
  const phone = localPhone(input.phone);
  if (!fullName) return { ok: false, error: "Isi nama lengkap peserta." };
  if (!phone) return { ok: false, error: "Isi nomor HP (WhatsApp) — dipakai untuk mengenali & mengundang peserta." };
  const phoneError = phoneFormatError(input.phone);
  if (phoneError) return { ok: false, error: phoneError };
  if (email && !isEmail(email)) return { ok: false, error: "Email tidak valid." };
  // Ternyata sudah member (nomor HP terdaftar) → pakai data member.
  const existing = await findMemberByPhone(phone);
  if (existing) return addMember(existing);

  const row: KuyRow = { regNo, name: fullName, email, phone, instagram: "", level: null, levelRaw: "", username: "", status: "going", amount: 0, paymentMethod: "", ticket: "", ticketPrice: 0, paidAt: null, skipReason: null };
  const known = (await findGhosts(supabase, [row])).get(regNo);
  let ghostId = known?.id;
  if (ghostId) {
    const { count } = await supabase.from("session_participants").select("id", { count: "exact", head: true }).eq("session_id", sessionId).eq("ghost_id", ghostId);
    if (count) return { ok: false, error: `${known!.full_name} sudah terdaftar di sesi ini.` };
    await supabase.from("ghost_members").update({ last_seen_at: new Date().toISOString(), email: known!.email ?? (email || null), phone: known!.phone ?? (phone || null) }).eq("id", ghostId);
  } else {
    const { data, error } = await supabase.from("ghost_members").insert({ full_name: fullName, email: email || null, phone: phone || null }).select("id").single();
    if (error || !data) return { ok: false, error: `Gagal mencatat peserta: ${error?.message ?? "coba lagi"}` };
    ghostId = data.id as string;
  }
  const { error } = await supabase.from("session_participants").insert({
    ...manualRow,
    ghost_id: ghostId,
    full_name: known?.full_name ?? fullName,
    email: email || null,
    phone: phone || null,
  });
  if (error) return { ok: false, error: `Gagal menambah peserta: ${error.message}` };
  await audit(auth.userId, `menambah peserta ${fullName} (manual, ghost)`, "session", sessionId);
  refreshRoster(sessionId, "/admin/activities");
  return { ok: true, message: `${fullName} ditambahkan sebagai ghost member · ${pendingNote}${known ? " (sudah pernah ikut aktivitas sebelumnya)" : ""}${lateNote}.` };
}
