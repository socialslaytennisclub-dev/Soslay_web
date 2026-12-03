"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { genderOptions, handOptions, playingFormatOptions, playingFrequencyOptions, type MemberProfile } from "@/content/member";
import { levelFromLabel } from "@/lib/levels";
import { normalizeKuyId } from "@/lib/auth";
import { validateProfile } from "@/lib/profile";
import type { KudosTop, PersonCard } from "@/lib/kudos";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { demoKudosTopByPerson, demoPersonCard } from "../kudos-demo";
import { loadKudosTop } from "./kudos";
import { localPhone } from "@/lib/wa-invite";
import { removePublicImage, uploadPublicImage } from "../storage";
import { FORMAT, FREQUENCY, GENDER, HAND, toEnum } from "./profile";
import type { MemberAddress } from "../shop/types";
import { notifyAdminOrder } from "../shop/notify";
import { provinceOf } from "@/content/wilayah";
import { DEMO_HOST_SLUG, demoClearScore, demoEndActivity, demoSaveScore, demoStartRound } from "./demo-host";

const AVATAR_BUCKET = "avatars";

export type SaveProfileResult = { ok: true } | { ok: false; error: string; field?: keyof MemberProfile };

/**
 * Simpan profil member sendiri (sesi member). Nama lengkap & data lain bebas diganti kapan saja;
 * ID Soslay, tier & status dikunci trigger database. Email ganti lewat alur akun (tidak di sini).
 */
export async function saveMyProfile(profile: MemberProfile): Promise<SaveProfileResult> {
  const supabase = await createSupabaseServerClient("member");
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sesi kamu berakhir — masuk lagi untuk menyimpan." };

  const { data: stored } = await supabase.from("profiles").select("phone, kuy_id, avatar_path").eq("id", user.id).maybeSingle();
  const errors = validateProfile(profile, { phone: stored?.phone as string | null | undefined, kuyId: stored?.kuy_id as string | null | undefined });
  const first = Object.keys(errors)[0] as keyof MemberProfile | undefined;
  if (first) return { ok: false, error: errors[first] ?? "Periksa kembali isian kamu.", field: first };

  const gender = toEnum(GENDER, genderOptions, profile.gender);
  const { error } = await supabase
    .from("profiles")
    .update({
      full_name: profile.fullName.trim(),
      display_name: profile.displayName.trim() || null,
      birth_date: /^\d{4}-\d{2}-\d{2}$/.test(profile.birthDate) ? profile.birthDate : null,
      // Pilihan kini hanya Laki-laki / Perempuan: kosong (mis. "undisclosed" lama) → nilai tersimpan tidak ditimpa null.
      ...(gender ? { gender } : {}),
      phone: localPhone(profile.phone) || null,
      city: profile.city.trim() || null,
      kuy_id: normalizeKuyId(profile.kuyId) || null,
      reclub_id: profile.reclubId.trim().replace(/^@/, "") || null,
      instagram: profile.instagram.trim().replace(/^@/, "") || null,
      // Lewat label (juga nama lama dari form yang terbuka sebelum level diganti nama) — bukan urutan pilihan.
      tennis_level: levelFromLabel(profile.tennisLevel),
      play_frequency: toEnum(FREQUENCY, playingFrequencyOptions, profile.playingFrequency),
      play_format: toEnum(FORMAT, playingFormatOptions, profile.playingFormat),
      dominant_hand: toEnum(HAND, handOptions, profile.hand),
      playing_since: profile.playingDuration || null,
      looking_for: profile.lookingFor,
      event_types: profile.eventTypes,
      // Foto baru disimpan lewat uploadMyAvatar; di sini hanya "Hapus foto".
      ...(profile.photo === null ? { avatar_path: null } : {}),
    })
    .eq("id", user.id);

  if (error) {
    if (error.code === "23505" && /kuy/i.test(error.message)) return { ok: false, error: "Kuy ID ini sudah dipakai member lain.", field: "kuyId" };
    if (error.code === "23505" && /reclub/i.test(error.message)) return { ok: false, error: "Reclub ID ini sudah dipakai member lain.", field: "reclubId" };
    return { ok: false, error: "Gagal menyimpan profil. Coba lagi sebentar lagi." };
  }
  // Nama di navbar halaman publik dibaca dari sesi (cookie) → samakan metadata auth; "Hapus foto" → file
  // lamanya ikut dihapus dari Storage. Keduanya pelengkap: profil sudah tersimpan, jadi gagal = hanya dicatat.
  const [meta] = await Promise.all([
    supabase.auth.updateUser({ data: { full_name: profile.fullName.trim(), display_name: profile.displayName.trim() } }),
    profile.photo === null ? removePublicImage(AVATAR_BUCKET, stored?.avatar_path as string | null | undefined) : null,
  ]);
  if (meta.error) console.warn(`[saveMyProfile] metadata nama tidak tersinkron: ${meta.error.message}`);
  revalidatePath("/akun", "layout");
  return { ok: true };
}

/**
 * Ganti foto profil member sendiri: upload ke Storage (bucket publik "avatars/<id member>/…"),
 * simpan URL-nya di profiles.avatar_path, lalu hapus foto lama.
 */
export async function uploadMyAvatar(formData: FormData): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const supabase = await createSupabaseServerClient("member");
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sesi kamu berakhir — masuk lagi untuk mengganti foto." };

  const [upload, { data: before }] = await Promise.all([
    uploadPublicImage({
    bucket: AVATAR_BUCKET,
    file: formData.get("file"),
    folder: user.id,
    maxBytes: 2 * 1024 * 1024,
      types: { "image/jpeg": "jpg", "image/png": "png" },
    }),
    supabase.from("profiles").select("avatar_path").eq("id", user.id).maybeSingle(),
  ]);
  // Pesan teknis (env server) untuk tim saja — member cukup tahu upload sedang tidak tersedia.
  if (!upload.ok) return { ok: false, error: upload.reason === "no_service_key" ? "Upload foto sedang tidak tersedia. Coba lagi nanti atau hubungi panitia Soslay." : upload.error };
  const { error } = await supabase.from("profiles").update({ avatar_path: upload.url }).eq("id", user.id);
  if (error) {
    await removePublicImage(AVATAR_BUCKET, upload.url);
    return { ok: false, error: "Foto gagal disimpan. Coba lagi sebentar lagi." };
  }
  await removePublicImage(AVATAR_BUCKET, before?.avatar_path as string | null);
  revalidatePath("/akun", "layout");
  return { ok: true, url: upload.url };
}

export type HostScoreResult = { ok: true } | { ok: false; error: string };

/** Mode demo (tanpa Supabase): Panel Host di /akun/aktivitas/demo-host-live memakai state di memori. */
function demoResult(error: string | null): HostScoreResult {
  if (error) return { ok: false, error };
  revalidatePath(`/akun/aktivitas/${DEMO_HOST_SLUG}`, "layout");
  return { ok: true };
}

/**
 * Host sesi menginput skor court dari member web. Hak host & total poin = target divalidasi
 * di database (RPC `save_match_score`: hanya admin / host aktif sesi itu).
 */
export async function submitHostScore(matchId: string, scoreA: number, scoreB: number): Promise<HostScoreResult> {
  if (!isSupabaseConfigured) return demoResult(demoSaveScore(matchId, scoreA, scoreB));
  const supabase = await createSupabaseServerClient("member");
  const { error } = await supabase.rpc("save_match_score", { p_match: matchId, p_score_a: scoreA, p_score_b: scoreB });
  if (error) {
    if (/Hanya admin atau host/.test(error.message)) return { ok: false, error: "Hanya host sesi ini yang bisa input skor." };
    if (error.hint === "score_total") return { ok: false, error: error.message.replace("Total poin harus", "Total skor kedua tim harus") + " poin." };
    if (error.hint === "score_zero") return { ok: false, error: "Skor masih 0–0 — isi skor kedua tim." };
    if (error.hint === "round_unstarted") return { ok: false, error: `${error.message} — skor bisa diisi setelah ronde ini live.` };
    if (/terkunci/.test(error.message)) return { ok: false, error: "Sesi sudah diakhiri — skor terkunci." };
    return { ok: false, error: "Skor gagal disimpan. Coba lagi." };
  }
  return { ok: true };
}

/** "Lanjut ke Ronde N" dari Panel Host: hanya ronde tepat setelah ronde live (berurutan); hak host dicek di database. */
export async function startHostRound(sessionId: string, round: number): Promise<HostScoreResult> {
  if (!isSupabaseConfigured) return demoResult(demoStartRound(round));
  const supabase = await createSupabaseServerClient("member");
  const { error } = await supabase.rpc("start_session_round", { p_session: sessionId, p_round: round });
  if (error) {
    if (/tidak ditemukan/.test(error.message)) return { ok: false, error: "Sesi tidak ditemukan." };
    if (/Hanya admin atau host/.test(error.message)) return { ok: false, error: "Hanya host sesi ini yang bisa memulai ronde." };
    if (/diakhiri/.test(error.message)) return { ok: false, error: "Sesi sudah diakhiri." };
    if (/belum dimulai/.test(error.message)) return { ok: false, error: "Sesi belum dimulai — ronde bisa dimulai saat sesi berjalan." };
    if (error.hint === "round_sequence") return { ok: false, error: `${error.message.replace("—", "·")}. Muat ulang halaman.` };
    if (/line-up/.test(error.message)) return { ok: false, error: `Ronde ${round} belum ada di line-up.` };
    return { ok: false, error: "Ronde gagal dimulai. Coba lagi." };
  }
  return { ok: true };
}

/** Pesan error RPC host → teks untuk host; urutan = prioritas, selain itu `fallback`. */
const HOST_ERRORS: [RegExp, (message: string) => string][] = [
  [/Hanya admin atau host/, () => "Hanya host sesi ini yang bisa melakukan ini."],
  [/diakhiri|terkunci/, () => "Sesi sudah diakhiri."],
  [/belum dimulai|30 menit/, (m) => m.replace("Sesi belum dimulai", "Sesi belum dimulai.")],
  [/dua kali|bukan peserta|di luar format/, (m) => `${m}.`],
];

const hostError = (message: string, fallback: string) => {
  const hit = HOST_ERRORS.find(([re]) => re.test(message));
  return hit ? hit[1](message) : fallback;
};

/** "Mulai Activity" (Figma S1-H): sesi live sekarang, ronde pertama langsung jalan. */
export async function startHostActivity(sessionId: string): Promise<HostScoreResult> {
  const supabase = await createSupabaseServerClient("member");
  const { error } = await supabase.rpc("start_session_activity", { p_session: sessionId });
  return error ? { ok: false, error: hostError(error.message, "Activity gagal dimulai. Coba lagi.") } : { ok: true };
}

export type HostLineupMatch = { round_no: number; court_no: number; a1: string; a2: string; b1: string; b2: string };

/** "Atur line-up" / "Acak ulang" dari Panel Host: ganti match tanpa skor mulai `fromRound`. */
export async function saveHostLineup(sessionId: string, fromRound: number, matches: HostLineupMatch[]): Promise<HostScoreResult> {
  const supabase = await createSupabaseServerClient("member");
  const { error } = await supabase.rpc("host_save_lineup", { p_session: sessionId, p_from_round: fromRound, p_matches: matches });
  return error ? { ok: false, error: hostError(error.message, "Line-up gagal disimpan. Coba lagi.") } : { ok: true };
}

/** "Akhiri Activity" (HL-5a): skor terkunci, bonus juara dibagikan (database). */
export async function endHostActivity(sessionId: string): Promise<HostScoreResult> {
  if (!isSupabaseConfigured) return demoResult(demoEndActivity());
  const supabase = await createSupabaseServerClient("member");
  const { error } = await supabase.rpc("end_session_activity", { p_session: sessionId });
  return error ? { ok: false, error: hostError(error.message, "Activity gagal diakhiri. Coba lagi.") } : { ok: true };
}

/** Check-in peserta oleh host dari tab Peserta (id roster: baris peserta, atau member_id booking website). */
export async function setHostCheckIn(sessionId: string, personId: string, checkedIn: boolean): Promise<HostScoreResult> {
  const supabase = await createSupabaseServerClient("member");
  const { error } = await supabase.rpc("host_set_check_in", { p_session: sessionId, p_id: personId, p_checked_in: checkedIn });
  if (!error) return { ok: true };
  if (/bukan peserta|Peserta tidak ditemukan/.test(error.message)) return { ok: false, error: "Peserta ini sudah tidak terdaftar di sesi ini. Muat ulang halaman." };
  return { ok: false, error: hostError(error.message, "Check-in gagal disimpan. Coba lagi.") };
}

/** Check-in mandiri peserta (/akun/absensi): hanya diri sendiri, selama jendela check-in. */
export async function selfCheckIn(sessionId: string): Promise<HostScoreResult> {
  const supabase = await createSupabaseServerClient("member");
  const { error } = await supabase.rpc("member_self_check_in", { p_session: sessionId });
  if (!error) return { ok: true };
  // PGRST202 = RPC belum ada di database (migrasi belum dipasang).
  if (error.code === "PGRST202") return { ok: false, error: "Check-in mandiri belum aktif. Minta host meng-check-in kamu." };
  if (/bukan peserta/.test(error.message)) return { ok: false, error: "Kamu belum terdaftar di sesi ini. Minta host meng-check-in kamu." };
  if (/Masuk dulu|30 menit|sudah selesai|tidak ditemukan|sudah dibatalkan|belum diverifikasi/.test(error.message)) return { ok: false, error: `${error.message}.` };
  return { ok: false, error: "Check-in gagal. Coba lagi." };
}

export type ReviewInput ={ rating: number; highlights: string[]; host: number | null; venue: number | null; format: number | null; comment: string; testimonial: boolean };

/** Review sesi oleh peserta (S3-P): Slay Point sekali (Aturan poin → Review sesi), bisa diubah 7 hari setelah sesi. */
export async function submitSessionReview(sessionId: string, input: ReviewInput): Promise<HostScoreResult> {
  if (input.rating < 1 || input.rating > 5) return { ok: false, error: "Pilih bintang dulu." };
  if (input.comment.length > 500) return { ok: false, error: "Ulasan maksimal 500 karakter." };
  const supabase = await createSupabaseServerClient("member");
  const { error } = await supabase.rpc("submit_session_review", {
    p_session: sessionId,
    p_rating: input.rating,
    p_highlights: input.highlights,
    p_host: input.host,
    p_venue: input.venue,
    p_format: input.format,
    p_comment: input.comment,
    p_testimonial: input.testimonial,
  });
  if (error) return { ok: false, error: /terkunci|dibuka|Hanya peserta/.test(error.message) ? `${error.message}.` : "Review gagal dikirim. Coba lagi." };
  return { ok: true };
}

/** "Urungkan" dari Panel Host: kosongkan skor match (hak host dicek di database). */
export async function clearHostScore(matchId: string): Promise<HostScoreResult> {
  if (!isSupabaseConfigured) return demoResult(demoClearScore(matchId));
  const supabase = await createSupabaseServerClient("member");
  const { error } = await supabase.rpc("clear_match_score", { p_match: matchId });
  if (error) return { ok: false, error: /Hanya admin atau host/.test(error.message) ? "Hanya host sesi ini yang bisa mengubah skor." : /terkunci/.test(error.message) ? "Sesi sudah diakhiri — skor terkunci." : "Gagal mengurungkan skor. Coba lagi." };
  return { ok: true };
}

/** Pesan kudos dari kode error RPC (PT403 / PT404 / PT409 / PT422 = status HTTP lewat PostgREST). */
const kudosError = (error: { code?: string; message: string }) =>
  ["PT403", "PT404", "PT409", "PT422"].includes(error.code ?? "") || /Masa kasih kudos|Kudos dibuka|Kategori|diri sendiri|Host yang tidak|bukan peserta|Hanya peserta/.test(error.message)
    ? `${error.message}.`
    : "Kudos gagal disimpan. Coba lagi.";

/** Beri / ganti kudos (BR-23): 1 kategori per penerima per sesi; kudos baru +1 Slay Point (database). */
export async function giveKudos(sessionId: string, receiverId: string, category: string): Promise<HostScoreResult> {
  const supabase = await createSupabaseServerClient("member");
  const { error } = await supabase.rpc("give_kudos", { p_session: sessionId, p_receiver: receiverId, p_category: category });
  return error ? { ok: false, error: kudosError(error) } : { ok: true };
}

/** Host menilai level pemain (NTRP 1.0–6.0, null = Tidak tahu). Hak & kelipatan 0.5 dicek di database. */
export async function ratePlayer(memberId: string, ntrp: number | null): Promise<HostScoreResult> {
  if (!isSupabaseConfigured) return { ok: true };
  const supabase = await createSupabaseServerClient("member");
  const { error } = await supabase.rpc("rate_player", { p_member: memberId, p_ntrp: ntrp });
  if (!error) return { ok: true };
  if (/Hanya pemain|diri sendiri|Level tidak valid|Masuk dulu/.test(error.message)) return { ok: false, error: `${error.message}.` };
  return { ok: false, error: "Penilaian gagal disimpan. Coba lagi." };
}

/**
 * Level gabungan dari host untuk acak line-up (NTRP per id roster), hanya peserta yang sudah dinilai. Diambil saat
 * host menekan acak (tidak ikut di data halaman); RPC tidak pernah mengembalikan level pemanggil sendiri & mengecek
 * hak host / admin. Cadangan (level profil → 3.0) dihitung di klien (lineupWeights).
 */
export async function getHostLineupLevels(sessionId: string): Promise<Record<string, number>> {
  if (!isSupabaseConfigured) return {};
  const supabase = await createSupabaseServerClient("member");
  const { data } = await supabase.rpc("session_player_levels", { p_session: sessionId });
  return Object.fromEntries(((data ?? []) as { id: string; ntrp: number | string }[]).map((r) => [r.id, Number(r.ntrp)]));
}

/** Batalkan kudos saya ke penerima ini (Slay Point −1). */
export async function cancelKudos(sessionId: string, receiverId: string): Promise<HostScoreResult> {
  const supabase = await createSupabaseServerClient("member");
  const { error } = await supabase.rpc("cancel_kudos", { p_session: sessionId, p_receiver: receiverId });
  return error ? { ok: false, error: kudosError(error) } : { ok: true };
}

/**
 * Kartu peserta di tab Peserta: jumlah sesi dihadiri + kudos (total, pemberi, 3 teratas). RPC mengecek pemanggil
 * peserta / host / admin sesi itu. card null = tamu tanpa akun Soslay. Tanpa Supabase → angka contoh.
 */
export async function getPersonCard(sessionId: string, personId: string): Promise<{ ok: true; card: PersonCard | null } | { ok: false; error: string }> {
  if (!isSupabaseConfigured) return { ok: true, card: demoPersonCard(personId) };
  const supabase = await createSupabaseServerClient("member");
  const { data, error } = await supabase.rpc("session_person_card", { p_session: sessionId, p_person: personId });
  if (error) return { ok: false, error: "Info peserta gagal dimuat. Coba lagi." };
  const row = data as { sessions_attended: number; kudos_total: number; kudos_givers: number; kudos_top: { label: string; count: number }[] } | null;
  return { ok: true, card: row && { sessionsAttended: row.sessions_attended, kudosTotal: row.kudos_total, kudosGivers: row.kudos_givers, kudosTop: row.kudos_top } };
}

/**
 * Chip kudos teratas di tab Peserta untuk host (menyusun line-up): per id roster. Dimuat sekali saat tab
 * dibuka — bukan di setiap muat ulang halaman live. Bukan host / admin → kosong (dicek RPC).
 */
export async function getKudosTopForHost(sessionId: string): Promise<Record<string, KudosTop>> {
  if (!isSupabaseConfigured) return demoKudosTopByPerson();
  const supabase = await createSupabaseServerClient("member");
  const [{ data: roster }, top] = await Promise.all([supabase.rpc("session_roster", { p_session: sessionId }), loadKudosTop(supabase, sessionId)]);
  const out: Record<string, KudosTop> = {};
  for (const r of (roster ?? []) as { id: string; member_id: string | null }[]) {
    const t = r.member_id ? top.get(r.member_id) : undefined;
    if (t) out[r.id] = t;
  }
  return out;
}

/** Simpan alamat pengiriman di profil member (dipakai otomatis di checkout Shop). */
export async function saveMyAddress(a: MemberAddress): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createSupabaseServerClient("member");
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sesi kamu berakhir — masuk lagi untuk menyimpan." };

  const name = a.name.trim();
  const phone = a.phone.replace(/[^\d+]/g, "");
  const address = a.address.trim();
  const postal = a.postalCode.trim();
  if (!name) return { ok: false, error: "Isi nama penerima." };
  if (phone.replace(/\D/g, "").length < 9) return { ok: false, error: "Nomor HP penerima belum lengkap." };
  if (address.length < 10) return { ok: false, error: "Tulis alamat lengkap (jalan, nomor, kelurahan, kecamatan)." };
  if (!provinceOf(a.city)) return { ok: false, error: "Pilih provinsi lalu kabupaten / kota." };
  if (!/^\d{5}$/.test(postal)) return { ok: false, error: "Kode pos 5 angka." };
  const pin = a.pin && Math.abs(a.pin.lat) <= 90 && Math.abs(a.pin.lng) <= 180 ? a.pin : null;

  const { error } = await supabase
    .from("profiles")
    .update({
      ship_recipient: name,
      ship_phone: a.phone.trim(),
      ship_address: address,
      ship_city: a.city,
      ship_postal_code: postal,
      ship_lat: pin?.lat ?? null,
      ship_lng: pin?.lng ?? null,
    })
    .eq("id", user.id);
  if (error) return { ok: false, error: "Gagal menyimpan alamat. Coba lagi sebentar lagi." };
  revalidatePath("/akun", "layout");
  return { ok: true };
}

export type RedeemShip = {
  method: "jnt" | "instant" | "pickup";
  name: string;
  phone: string;
  address?: string;
  city?: string;
  postalCode?: string;
  lat?: number;
  lng?: number;
  sessionId?: string;
};

/**
 * Tukar Slay Point (RPC redeem_reward): poin & stok dipotong langsung. Produk / Merch butuh pengiriman —
 * J&T / Instant membuat order ongkir (member lanjut bayar di halaman pesanan), ambil di activity tanpa ongkir.
 */
export async function redeemReward(rewardId: string, ship: RedeemShip | null): Promise<{ ok: true; code: string; orderCode: string | null } | { ok: false; error: string }> {
  if (!isSupabaseConfigured) return { ok: false, error: "Mode demo: sambungkan Supabase untuk menukar poin." };
  const supabase = await createSupabaseServerClient("member");
  const { data, error } = await supabase.rpc("redeem_reward", {
    p_reward: rewardId,
    p_ship: ship && {
      method: ship.method,
      name: ship.name,
      phone: ship.phone,
      address: ship.address ?? null,
      city: ship.city ?? null,
      postal_code: ship.postalCode ?? null,
      lat: ship.method === "instant" ? (ship.lat ?? null) : null,
      lng: ship.method === "instant" ? (ship.lng ?? null) : null,
      session_id: ship.method === "pickup" ? (ship.sessionId ?? null) : null,
    },
  });
  if (error) return { ok: false, error: error.code === "42501" ? "Sesi kamu berakhir — masuk lagi untuk menukar poin." : error.message };
  const result = data as { code: string; order_code: string | null };
  revalidatePath("/akun", "layout");
  // J&T / Instant → order ongkir baru: email ke admin seperti checkout (ambil di activity tidak membuat order).
  const orderCode = result.order_code;
  if (orderCode) after(() => notifyAdminOrder("placed", orderCode));
  return { ok: true, code: result.code, orderCode };
}
