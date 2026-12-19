import "server-only";
import { randomInt } from "node:crypto";
import { z } from "zod";
import { lineupStats, playableCourts, seededRandom, usesLineup, type LevelWeights } from "@/lib/americano";
import { firstOpenRound, lineupFingerprint, lineupLevels, lineupPlayers, planLineup, shortNames, swapInRound } from "@/lib/lineup-plan";
import { DEFAULT_LINEUP_NTRP, SELF_LEVEL_NTRP } from "@/lib/player-level";
import { isSessionEnded } from "@/lib/session-lock";
import { saveLineup } from "@/server/admin/actions/play";
import { getSession } from "@/server/admin/sessions-repo";
import type { SessionDetail, SessionMatch, SessionParticipant } from "@/server/admin/types";
import { ACTIVITY_REF, adminLink, resolveActivityId } from "@/server/mcp/activities";
import { pickParticipants } from "@/server/mcp/participants";

/**
 * Alat MCP line-up mabar per ronde (Americano / Rotating Partner): generate_lineup, get_lineup, update_lineup.
 * Aturan acak sama dengan tombol "Generate otomatis / Acak ulang" admin (lib/lineup-plan planLineup) dan
 * simpan lewat aksi admin saveLineup (validasi, Log aktivitas & refresh sama). Tambahan untuk MCP: ronde yang
 * sudah dimulai host (Panel Host) ikut dikunci, bukan hanya ronde berskor.
 *
 * Kode acakan "<seed>-<sidik jari>": seed membuat acakan bisa diulang persis; sidik jari = peserta aktif (urut),
 * level, format court/ronde & ronde yang dipertahankan. Simpan menghitung ulang dengan seed yang sama — bila sidik
 * jarinya beda (peserta / format berubah sejak pratinjau) ditolak.
 */

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
const text = (t: string, isError = false): ToolResult => ({ content: [{ type: "text", text: t }], ...(isError && { isError }) });

type Ctx = {
  s: SessionDetail;
  players: SessionParticipant[];
  ids: string[];
  names: Map<string, string>;
  levels: LevelWeights;
  courts: number;
  rounds: number;
  /** Ronde terjauh yang sudah dimulai host — ronde ini & sebelumnya tidak diubah lewat MCP. */
  started: number;
  head: string;
};

/** Activity + pemain line-up, atau penolakan (bukan format line-up, sudah diakhiri, kurang dari 4 pemain). */
async function lineupContext(ref: string): Promise<Ctx | ToolResult> {
  const id = await resolveActivityId(ref);
  const s = id ? await getSession(id) : null;
  if (!s) return text(`Activity "${ref}" tidak ditemukan — cari dulu dengan list_activities.`, true);
  if (!usesLineup(s.play.matchFormat)) return text(`${s.title} memakai format "${s.play.matchFormat}" — line-up per ronde hanya untuk Americano / Rotating Partner. Ubah dulu formatnya dengan update_activity (match_format) setelah owner setuju.`, true);
  if (isSessionEnded({ status: s.status, endedAt: s.play.endedAt })) return text(`${s.title} sudah diakhiri — line-up & skor terkunci. Perubahan lewat "Koreksi hasil" di admin.`, true);
  const players = lineupPlayers(s.participants);
  if (players.length < 4) return text(`${s.title}: baru ${players.length} pemain (tanpa waitlist) — butuh minimal 4 untuk line-up. Tambah peserta dulu (add_participant / import_participants).`, true);
  return {
    s,
    players,
    ids: players.map((p) => p.id),
    names: shortNames(players),
    levels: lineupLevels(players),
    courts: s.play.courtCount,
    rounds: s.play.roundCount,
    started: s.play.startedThrough,
    head: `Activity: ${s.title} · ${s.play.matchFormat === "americano" ? "Americano" : "Rotating Partner"} · ${s.play.roundCount} ronde · ${s.play.courtCount} court\n${adminLink(s.id)}`,
  };
}

const nameOf = (c: Ctx, id: string) => c.names.get(id) ?? `${c.s.participants.find((p) => p.id === id)?.name ?? "pemain tidak dikenal"} (tidak terdaftar di line-up)`;
const team = (c: Ctx, t: [string, string]) => t.map((p) => nameOf(c, p)).join(" + ");
const roundsOf = (matches: SessionMatch[]) => [...new Set(matches.map((m) => m.round))].sort((x, y) => x - y);
const restingIn = (c: Ctx, matches: SessionMatch[], round: number) => {
  const playing = new Set(matches.filter((m) => m.round === round).flatMap((m) => [...m.a, ...m.b]));
  return c.ids.filter((p) => !playing.has(p));
};
const courtLine = (c: Ctx, m: SessionMatch) => `C${m.court}: ${team(c, m.a)} vs ${team(c, m.b)}${m.scoreA !== null ? ` · skor ${m.scoreA}–${m.scoreB} (terkunci)` : ""}`;

/** Line-up per ronde: tiap court & yang istirahat. */
function roundLines(c: Ctx, matches: SessionMatch[], only?: (round: number) => boolean): string[] {
  return roundsOf(matches)
    .filter((r) => !only || only(r))
    .flatMap((r) => {
      const list = matches.filter((m) => m.round === r).sort((x, y) => x.court - y.court);
      const tag = list.every((m) => m.scoreA !== null) ? " — selesai (terkunci)" : r <= c.started ? " — sudah dimulai host (terkunci)" : "";
      const rest = restingIn(c, matches, r);
      return [`Ronde ${r}${tag}`, ...list.map((m) => `  ${courtLine(c, m)}`), `  Istirahat: ${rest.length ? rest.map((p) => nameOf(c, p)).join(", ") : "-"}`];
    });
}

/** Partner berulang (nama), istirahat dua ronde berturut-turut & selisih level tim terbesar. */
function balance(c: Ctx, matches: SessionMatch[]) {
  const pairs = new Map<string, { names: string; n: number }>();
  for (const m of matches) {
    for (const t of [m.a, m.b]) {
      const key = [...t].sort().join("|");
      pairs.set(key, { names: `${nameOf(c, t[0])} & ${nameOf(c, t[1])}`, n: (pairs.get(key)?.n ?? 0) + 1 });
    }
  }
  const rounds = roundsOf(matches);
  const restTwice = rounds.flatMap((r) => {
    if (!rounds.includes(r + 1)) return [];
    const next = new Set(restingIn(c, matches, r + 1));
    return restingIn(c, matches, r).filter((p) => next.has(p)).map((p) => `${nameOf(c, p)} (R${r}–R${r + 1})`);
  });
  const strength = (t: [string, string]) => (c.levels[t[0]] ?? DEFAULT_LINEUP_NTRP) + (c.levels[t[1]] ?? DEFAULT_LINEUP_NTRP);
  const widest = matches.map((m) => ({ m, gap: Math.abs(strength(m.a) - strength(m.b)) })).sort((x, y) => y.gap - x.gap)[0];
  return {
    repeated: [...pairs.values()].filter((p) => p.n > 1).map((p) => `${p.names} (${p.n}x)`),
    restTwice,
    widest: widest && { gap: widest.gap, at: `R${widest.m.round} · C${widest.m.court}` },
  };
}

const ntrp = (n: number) => {
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r * 10) ? r.toFixed(1) : String(r);
};
/** Level pemain + sumbernya (urutan sama dengan lineupNtrp). */
function levelText(p: SessionParticipant) {
  if (p.ratedNtrp != null) return `${ntrp(p.ratedNtrp)} (nilai host)`;
  if (p.level) return `${ntrp(SELF_LEVEL_NTRP[p.level])} (${p.source === "kuy" ? "kolom level Kuyy" : "level profil"})`;
  return `belum ada (dianggap ${DEFAULT_LINEUP_NTRP.toFixed(1)})`;
}

/** Ringkasan keseimbangan line-up. `players` = daftar pemain lengkap (get_lineup). */
function summaryLines(c: Ctx, matches: SessionMatch[], players = false): string[] {
  const stats = lineupStats(matches, c.ids, c.levels);
  const b = balance(c, matches);
  const fewest = c.ids.filter((p) => (stats.games.get(p) ?? 0) === stats.minGames);
  const noLevel = c.players.filter((p) => p.ratedNtrp == null && !p.level).map((p) => c.names.get(p.id));
  const playable = playableCourts(c.players.length, c.courts);
  return [
    "Ringkasan:",
    `- ${c.players.length} pemain · ${playable} court terpakai dari ${c.courts}`,
    `- Jumlah main per pemain: ${stats.minGames === stats.maxGames ? stats.maxGames : `${stats.minGames}–${stats.maxGames}${stats.maxGames - stats.minGames > 1 ? " (belum rata)" : ""} · paling sedikit: ${fewest.map((p) => nameOf(c, p)).join(", ")}`}`,
    `- Partner berulang: ${b.repeated.length ? b.repeated.join(", ") : "tidak ada"}`,
    `- Istirahat dua ronde berturut-turut: ${b.restTwice.length ? b.restTwice.join(", ") : "tidak ada"}`,
    ...(b.widest ? [`- Selisih level tim terbesar: ${ntrp(b.widest.gap)} (${b.widest.at})`] : []),
    ...(noLevel.length ? [`- Level belum ada (dianggap ${DEFAULT_LINEUP_NTRP.toFixed(1)}, keseimbangan level untuk mereka hanya perkiraan): ${noLevel.join(", ")}`] : []),
    ...(players ? ["Pemain:", ...c.players.map((p) => `- ${c.names.get(p.id)} · id ${p.id} · main ${stats.games.get(p.id) ?? 0}x · level ${levelText(p)}`)] : []),
  ];
}

/** Peserta yang membawa tamu (+N di booking) — tamunya bukan baris peserta, jadi tidak masuk line-up. */
function guestNote(c: Ctx): string[] {
  const withGuests = c.players.filter((p) => p.guests > 0);
  return withGuests.length
    ? [`Catatan: ${withGuests.map((p) => `${c.names.get(p.id)} +${p.guests} tamu`).join(", ")} — tamu itu tidak masuk line-up; kalau ikut main, tambahkan dulu dengan add_participant lalu buat ulang line-up.`]
    : [];
}

const forSave = (matches: SessionMatch[]) => matches.map(({ round, court, a, b }) => ({ round, court, a, b }));

// ── generate_lineup ─────────────────────────────────────────────────────────

/** Sidik jari pratinjau (lib/lineup-plan); `after` = line-up hasil tukar (update_lineup). */
const fingerprint = (c: Ctx, after?: SessionMatch[]) => lineupFingerprint({ players: c.ids, levels: c.levels, courts: c.courts, rounds: c.rounds, started: c.started, matches: c.s.matches }, after);
const CHANGED = "Peserta / format / line-up / isi tukar berubah sejak pratinjau — buat pratinjau baru (dry_run true) dan tunjukkan lagi ke owner.";

const generateInput = z.object({
  activity: z.string().min(1).describe(ACTIVITY_REF),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}-[0-9a-f]{8}$/i, 'Format kode acakan "123456-abcd1234" (dari pratinjau generate_lineup)')
    .optional()
    .describe("Kode acakan dari pratinjau — wajib saat dry_run false supaya yang tersimpan persis sama dengan yang ditunjukkan ke owner"),
  dry_run: z.boolean().default(true).describe("true (default) = tampilkan acakan TANPA menyimpan; false = simpan acakan dari kode acakan"),
});

async function generate(args: z.infer<typeof generateInput>): Promise<ToolResult> {
  const c = await lineupContext(args.activity);
  if ("content" in c) return c;
  if (!args.dry_run && !args.code) return text("Belum ada kode acakan — panggil generate_lineup dengan dry_run true dulu, tunjukkan hasilnya ke owner, lalu simpan dengan kode acakan dari pratinjau itu.", true);
  const [seedText, expected] = args.code ? args.code.toLowerCase().split("-") : [String(randomInt(100_000, 1_000_000)), null];
  const fp = fingerprint(c);
  if (expected && expected !== fp) return text(CHANGED, true);
  if (firstOpenRound(c.s.matches, c.started) > c.rounds) return text(`${c.head}\nSemua ronde (1–${c.rounds}) sudah berskor / sudah dimulai host — tidak ada ronde yang bisa diacak.`, true);
  const next = planLineup({ players: c.ids, matches: c.s.matches, courts: c.courts, rounds: c.rounds, levels: c.levels, rand: seededRandom(Number(seedText)), startedThrough: c.started });
  const { fromRound } = next;
  const code = `${seedText}-${fp}`;

  if (!args.dry_run) {
    const res = await saveLineup(c.s.id, forSave(next.matches));
    if (!res.ok) return text(res.error, true);
    return text([c.head, `Disimpan: line-up Ronde ${fromRound}–${c.rounds} (kode acakan ${code}).`, res.message, "", ...summaryLines(c, next.matches)].join("\n"));
  }
  const replaced = roundsOf(c.s.matches.filter((m) => m.round >= fromRound));
  const kept = fromRound > 1 ? [`Ronde 1–${fromRound - 1} tetap (${c.started === fromRound - 1 ? 'sudah dimulai host — acak ulang "hanya yang hadir" lewat Panel Host' : "sudah berskor"}).`] : [];
  return text(
    [
      c.head,
      `Pratinjau acakan Ronde ${fromRound}–${c.rounds} (BELUM disimpan) · kode acakan: ${code}`,
      ...(replaced.length ? [`Menggantikan line-up Ronde ${replaced[0]}–${replaced[replaced.length - 1]} yang ada.`] : []),
      ...kept,
      "",
      ...roundLines(c, next.matches, (r) => r >= fromRound),
      "",
      ...summaryLines(c, next.matches),
      ...guestNote(c),
      "",
      `Belum disimpan — tunjukkan ke owner; setelah setuju panggil generate_lineup lagi dengan dry_run false dan code "${code}" (hasilnya persis sama dengan pratinjau ini).`,
    ].join("\n"),
  );
}

// ── get_lineup ──────────────────────────────────────────────────────────────

async function read(args: { activity: string }): Promise<ToolResult> {
  const c = await lineupContext(args.activity);
  if ("content" in c) return c;
  if (!c.s.matches.length) return text(`${c.head}\nBelum ada lineup, buat dengan generate_lineup.`);
  const unknown = c.s.matches.some((m) => [...m.a, ...m.b].some((p) => !c.names.has(p)));
  const outOfFormat = c.s.matches.some((m) => m.round > c.rounds || m.court > c.courts);
  const warning =
    unknown || outOfFormat
      ? [`Peringatan: ${unknown ? "Daftar peserta berubah sejak line-up dibuat" : `Jumlah court/ronde berubah (sekarang ${c.rounds} ronde · ${c.courts} court)`} — buat ulang dengan generate_lineup untuk menyesuaikan.`]
      : [];
  return text([c.head, ...warning, ...(c.started ? [`Host sudah memulai sampai Ronde ${c.started} — ronde itu & sebelumnya terkunci.`] : []), "", ...roundLines(c, c.s.matches), "", ...summaryLines(c, c.s.matches, true), ...guestNote(c)].join("\n"));
}

// ── update_lineup ───────────────────────────────────────────────────────────

const updateInput = z.object({
  activity: z.string().min(1).describe(ACTIVITY_REF),
  swaps: z
    .array(
      z.object({
        round: z.number().int().min(1).describe("Nomor ronde"),
        player: z.string().min(1).describe("Pemain: id (dari get_lineup / list_participants), ID Soslay, atau nama persis"),
        with: z.string().min(1).describe("Pemain penggantinya (format sama). Keduanya main → bertukar posisi; satu istirahat → yang istirahat masuk menggantikan"),
      }),
    )
    .min(1)
    .max(20)
    .describe("Tukar pemain per ronde, dijalankan berurutan"),
  code: z.string().trim().optional().describe("Kode pratinjau dari update_lineup dry_run true — wajib saat dry_run false"),
  dry_run: z.boolean().default(true).describe("true (default) = tampilkan sebelum → sesudah TANPA menyimpan; false = simpan (dengan code dari pratinjau)"),
});

/** Terapkan satu tukar pemain ke salinan line-up (lib/lineup-plan swapInRound, sama dengan dropdown slot admin); pesan error bila tidak bisa. */
function applySwap(c: Ctx, matches: SessionMatch[], swap: z.infer<typeof updateInput>["swaps"][number]): SessionMatch[] | string {
  const r = swap.round;
  if (r <= c.started) return `Ronde ${r} sudah dimulai host — tidak bisa diubah lewat sini (pakai Panel Host).`;
  const inRound = matches.filter((m) => m.round === r);
  if (!inRound.length) return `Ronde ${r} belum ada di line-up${matches.length ? ` (ada Ronde ${roundsOf(matches).join(", ")})` : ""}.`;
  const picked = pickParticipants(c.s, [swap.player, swap.with]);
  if ("error" in picked) return picked.error;
  if (picked.picked.length < 2) return `"${swap.player}" dan "${swap.with}" orang yang sama.`;
  const [p, q] = picked.picked;
  const courtOf = (id: string) => inRound.find((m) => [...m.a, ...m.b].includes(id));
  const [cp, cq] = [courtOf(p.id), courtOf(q.id)];
  if (!cp && !cq) return `${p.name} dan ${q.name} sama-sama istirahat di Ronde ${r} — tidak ada yang berubah.`;
  const incoming = !cp ? p : !cq ? q : null;
  if (incoming && incoming.status === "waitlisted") return `${incoming.name} masih waitlist — tidak bisa masuk line-up.`;
  const scored = [cp, cq].find((m) => m && m.scoreA !== null);
  if (scored) return `Ronde ${r} · Court ${scored.court} sudah ada skornya — tidak bisa diubah.`;
  return swapInRound(matches, r, p.id, q.id);
}

async function update(args: z.infer<typeof updateInput>): Promise<ToolResult> {
  const c = await lineupContext(args.activity);
  if ("content" in c) return c;
  if (!c.s.matches.length) return text(`${c.head}\nBelum ada lineup, buat dengan generate_lineup.`, true);
  if (!args.dry_run && !args.code) return text("Belum ada kode pratinjau — panggil update_lineup dengan dry_run true dulu, tunjukkan ke owner, lalu simpan dengan code dari pratinjau itu.", true);
  let next = c.s.matches;
  for (const swap of args.swaps) {
    const res = applySwap(c, next, swap);
    if (typeof res === "string") return text(`Tidak ada yang diubah — ${res}`, true);
    next = res;
  }
  const key = (m: SessionMatch) => `${m.round}:${m.court}`;
  const four = (m: SessionMatch) => [...m.a, ...m.b].join();
  const before = new Map(c.s.matches.map((m) => [key(m), m]));
  const changed = next.filter((m) => four(m) !== four(before.get(key(m))!));
  if (!changed.length) return text(`${c.head}\nTidak ada perubahan — line-up sudah sama.`);
  // Kode terikat ke keadaan saat pratinjau DAN hasil tukarnya: swaps lain / line-up berubah → kode lain → ditolak.
  const code = fingerprint(c, next);
  if (!args.dry_run && args.code?.toLowerCase() !== code) return text(CHANGED, true);
  const diff = changed.flatMap((m) => [`Ronde ${m.round} · ${courtLine(c, before.get(key(m))!)}`, `  → ${courtLine(c, m)}`]);
  const restDiff = roundsOf(changed).flatMap((r) => {
    const [was, now] = [restingIn(c, c.s.matches, r), restingIn(c, next, r)];
    return was.join() === now.join() ? [] : [`Ronde ${r} · istirahat: ${was.map((p) => nameOf(c, p)).join(", ") || "-"} → ${now.map((p) => nameOf(c, p)).join(", ") || "-"}`];
  });
  if (!args.dry_run) {
    const res = await saveLineup(c.s.id, forSave(next));
    if (!res.ok) return text(res.error, true);
    return text([c.head, "Disimpan:", ...diff, ...restDiff, res.message, "", ...summaryLines(c, next)].join("\n"));
  }
  const [was, now] = [balance(c, c.s.matches), balance(c, next)];
  const spread = (m: SessionMatch[]) => {
    const st = lineupStats(m, c.ids, c.levels);
    return st.maxGames - st.minGames;
  };
  const worse = [
    spread(next) > spread(c.s.matches) && "Tukar ini membuat jumlah main tidak rata (lihat ringkasan)",
    ...(
      [
        ["partner berulang", now.repeated, was.repeated],
        ["ada yang istirahat dua ronde berturut-turut", now.restTwice, was.restTwice],
      ] as const
    ).map(([what, after, before]) => {
      const added = after.filter((x) => !before.includes(x));
      return added.length > 0 && `Tukar ini membuat ${what}: ${added.join(", ")}`;
    }),
  ].filter((l): l is string => Boolean(l));
  return text(
    [c.head, "Perubahan (BELUM disimpan):", ...diff, ...restDiff, ...worse.map((w) => `Perhatian: ${w}`), "", ...summaryLines(c, next), "", `Belum disimpan — tunjukkan ke owner; setelah setuju panggil update_lineup lagi dengan swaps yang sama, dry_run false dan code "${code}".`].join("\n"),
  );
}

export const LINEUP_TOOLS = [
  {
    name: "generate_lineup",
    description:
      'Buat line-up acak mabar per ronde (Americano / Rotating Partner) — aturan sama persis dengan tombol "Generate otomatis / Acak ulang" di admin: jumlah main serata mungkin, partner tidak berulang, kelompok 4 orang tidak berulang, tidak istirahat dua ronde berturut-turut bila bisa, level pemain sebagai penentu seri. Pemain = peserta yang tidak waitlist. Ronde yang sudah berskor atau sudah dimulai host tidak berubah; ronde sesudahnya diacak ulang (menimpa line-up yang ada). Panggil dengan dry_run true (default) dan tunjukkan pratinjau + kode acakan ke owner; setelah setuju panggil lagi dengan dry_run false dan code yang sama — yang tersimpan persis sama dengan pratinjau.',
    schema: generateInput,
    run: generate,
  },
  {
    name: "get_lineup",
    description:
      "Lihat line-up tersimpan per ronde: tiap court Tim A vs Tim B (skor & tanda terkunci bila sudah berskor), yang istirahat tiap ronde, dan ringkasan keseimbangan (jumlah main per pemain, partner berulang, istirahat dua ronde berturut-turut, selisih level tim terbesar, level tiap pemain + sumbernya, id pemain untuk update_lineup).",
    schema: z.object({ activity: z.string().min(1).describe(ACTIVITY_REF) }),
    run: read,
  },
  {
    name: "update_lineup",
    description:
      "Tukar pemain di line-up tersimpan, per ronde (beberapa sekaligus boleh): keduanya main → bertukar posisi; satu main & satu istirahat → yang istirahat masuk menggantikan. Court yang sudah berskor dan ronde yang sudah dimulai host tidak bisa diubah. Pemain dicari dengan id (get_lineup), ID Soslay, atau nama persis. Panggil dengan dry_run true (default) dan tunjukkan sebelum → sesudah ke owner (termasuk peringatan partner berulang / istirahat dua kali), lalu simpan dengan dry_run false + code dari pratinjau setelah owner setuju (line-up berubah sejak pratinjau → ditolak, buat pratinjau baru).",
    schema: updateInput,
    run: update,
  },
] as const;
