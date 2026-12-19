/**
 * Uji acak line-up (lib/americano): level pemain hanya penentu seri — aturan utama tetap menang.
 *
 *   npm run lineup:check
 *
 * Untuk beberapa roster level campur (seed tetap): dengan level, partner berulang & kelompok sama tidak lebih
 * banyak dari tanpa level, jumlah main tetap serata tanpa level, dan selisih level tim rata-rata turun.
 */
import { generateLineup, lineupStats, seededRandom, type LineupMatch } from "../src/lib/americano";
import { lineupFingerprint, planLineup, swapInRound } from "../src/lib/lineup-plan";
import { check, done } from "./_check";

const LEVELS = [1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6];
const groupKey = (m: LineupMatch) => [...m.a, ...m.b].sort().join("|");

let gapWith = 0;
let gapWithout = 0;
for (const [n, courts, rounds] of [[8, 2, 7], [10, 2, 6], [12, 3, 6], [16, 4, 5], [9, 2, 6]] as const) {
  for (let seed = 1; seed <= 6; seed++) {
    const rand = seededRandom(seed * 97 + n);
    const players = Array.from({ length: n }, (_, i) => `p${i}`);
    const levels = Object.fromEntries(players.map((p) => [p, LEVELS[Math.floor(rand() * LEVELS.length)]]));
    const cfg = { players, courts, rounds };
    const without = generateLineup(cfg, { rand: seededRandom(seed) });
    const withLv = generateLineup(cfg, { rand: seededRandom(seed), levels });
    const a = lineupStats(without, players, levels);
    const b = lineupStats(withLv, players, levels);
    const repeatGroups = (m: LineupMatch[]) => m.length - new Set(m.map(groupKey)).size;
    const label = `${n} pemain · ${courts} court · ${rounds} ronde · seed ${seed}`;
    check(b.repeatedPartners <= a.repeatedPartners, `${label}: partner berulang ${a.repeatedPartners} → ${b.repeatedPartners} dengan level`);
    check(repeatGroups(withLv) <= repeatGroups(without), `${label}: kelompok sama bertambah dengan level`);
    check(b.maxGames - b.minGames <= a.maxGames - a.minGames, `${label}: jumlah main jadi tidak rata dengan level`);
    const gap = (m: LineupMatch[]) => m.reduce((s, x) => s + Math.abs(levels[x.a[0]] + levels[x.a[1]] - levels[x.b[0]] - levels[x.b[1]]), 0) / m.length;
    gapWith += gap(withLv);
    gapWithout += gap(without);
  }
}
// Kode acakan MCP (generate_lineup): seed + peserta + line-up lama yang sama → hasil persis sama (pratinjau = yang
// tersimpan); ronde berskor & ronde yang sudah dimulai host tidak berubah.
{
  const players = Array.from({ length: 9 }, (_, i) => `p${i}`);
  const levels = Object.fromEntries(players.map((p, i) => [p, LEVELS[i]]));
  const first = generateLineup({ players, courts: 2, rounds: 6 }, { rand: seededRandom(5) }).map((m) => ({ ...m, scoreA: m.round === 1 ? 21 : null, scoreB: m.round === 1 ? 15 : null }));
  const input = { players, matches: first, courts: 2, rounds: 6, levels };
  const a = planLineup({ ...input, rand: seededRandom(482913) });
  const b = planLineup({ ...input, rand: seededRandom(482913) });
  check(JSON.stringify(a) === JSON.stringify(b), "kode acakan sama → line-up berbeda");
  check(JSON.stringify(a) !== JSON.stringify(planLineup({ ...input, rand: seededRandom(482914) })), "kode acakan beda → line-up sama persis");
  check(a.fromRound === 2 && JSON.stringify(a.matches.filter((m) => m.round === 1)) === JSON.stringify(first.filter((m) => m.round === 1)), "ronde berskor ikut berubah");
  const started = planLineup({ ...input, rand: seededRandom(482913), startedThrough: 3 });
  check(started.fromRound === 4 && JSON.stringify(started.matches.filter((m) => m.round <= 3)) === JSON.stringify(first.filter((m) => m.round <= 3)), "ronde yang sudah dimulai host ikut berubah");
  check(new Set(a.matches.map((m) => m.round)).size === 6, "ronde hasil acak tidak lengkap");

  // Kode simpan update_lineup terikat ke isi tukar: tukar yang sama → kode sama; tukar lain / line-up berubah → kode lain.
  const state = { players, levels, courts: 2, rounds: 6, started: 0, matches: a.matches };
  const [r3a, r3b] = a.matches.find((m) => m.round === 3)!.a;
  const [r3c] = a.matches.find((m) => m.round === 3)!.b;
  const preview = lineupFingerprint(state, swapInRound(a.matches, 3, r3a, r3c));
  check(preview === lineupFingerprint(state, swapInRound(a.matches, 3, r3a, r3c)), "tukar sama → kode simpan berbeda");
  check(preview !== lineupFingerprint(state, swapInRound(a.matches, 3, r3b, r3c)), "tukar lain → kode simpan sama (bisa simpan yang tidak dipratinjau)");
  check(preview !== lineupFingerprint(state, swapInRound(a.matches, 4, r3a, r3c)), "tukar ronde lain → kode simpan sama");
  check(preview !== lineupFingerprint({ ...state, matches: b.matches.slice(1) }, swapInRound(a.matches, 3, r3a, r3c)), "line-up tersimpan berubah → kode simpan sama");
  check(lineupFingerprint(state) !== preview, "kode generate sama dengan kode tukar");
}

check(gapWith < gapWithout * 0.85, `selisih level tim rata-rata tidak turun cukup: ${gapWithout.toFixed(1)} → ${gapWith.toFixed(1)}`);
done(`✓ acak line-up: level hanya penentu seri (partner/kelompok/jumlah main tidak memburuk), selisih level tim ${(gapWithout / 30).toFixed(2)} → ${(gapWith / 30).toFixed(2)}`);
