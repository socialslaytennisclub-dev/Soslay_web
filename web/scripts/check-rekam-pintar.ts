/**
 * Uji aturan Rekam Pintar: kapan klip dimulai, disimpan, dan dibuang; pencari suara pukulan; geometri lapangan.
 *
 *   npm run rekam:check
 */
import { COURT_LENGTH, COURT_WIDTH, courtMap, cornersValid, DEFAULT_CORNERS, serveEnd } from "../src/lib/rekam-pintar/court";
import { HitDetector } from "../src/lib/rekam-pintar/hit-detector";
import { RallyMachine, type Player, type RecAction } from "../src/lib/rekam-pintar/rally-machine";
import { DEFAULT_SETTINGS } from "../src/lib/rekam-pintar/settings";
import { check, done } from "./_check";

type Scene = { until: number; step?: number; players: (t: number) => Player[] | null; hits?: number[]; weak?: number[]; lost?: [from: number, to: number] };
const STEP = 0.125;

function run({ until, step = STEP, players, hits = [], weak = [], lost }: Scene) {
  const machine = new RallyMachine(DEFAULT_SETTINGS);
  const actions: RecAction[] = [];
  const sounds = [...hits.map((t) => ({ t, strong: true })), ...weak.map((t) => ({ t, strong: false }))].sort((a, b) => a.t - b.t);
  let told = false;
  for (let t = 0; t <= until; t += step) {
    if (lost && t > lost[0] && t < lost[1]) continue;
    const lostAt = lost && !told && t >= lost[1] ? lost[0] : null;
    if (lostAt !== null) told = true;
    while (sounds.length && sounds[0].t <= t) machine.hit(sounds.shift()!);
    actions.push(...machine.step(t, players(t), lostAt));
  }
  return { machine, actions, of: (type: RecAction["type"]) => actions.filter((a) => a.type === type) };
}
const near = (a: number, b: number, tolerance = 0.3) => Math.abs(a - b) <= tolerance;
const at = (x: number, y: number, armsUp = false, id = 1): Player => ({ id, x, y, armsUp });
/** Di tengah lapangan, berjalan pelan: tidak pernah dianggap posisi servis. */
const strolling = (t: number) => at(5 + Math.sin(t * 0.3), 6);

// Servis dari baseline dekat: berjalan → diam di detik 5 → servis di detik 9 → rally sampai 15.
const rally = [9, 10.2, 11.5, 12.8, 14, 15];
for (const [name, y] of [["dekat", -0.6], ["jauh", COURT_LENGTH + 1]] as const) {
  const { of } = run({ until: 19, players: (t) => [t < 5 ? strolling(t) : t < 9.5 ? at(7, y, t > 8.4) : strolling(t)], hits: rally });
  check(of("start").length >= 1 && near(of("start")[0].t, 6), `${name}: mulai ±1 dtk setelah diam (dapat ${of("start")[0]?.t})`);
  check(of("commit").length === 1 && of("commit")[0].type === "commit" && !(of("commit")[0] as { unsure: boolean }).unsure, `${name}: servis dikenali`);
  const end = of("end")[0] as Extract<RecAction, { type: "end" }>;
  check(of("end").length === 1 && near(end.at, 17), `${name}: selesai 2 dtk setelah pukulan terakhir (dapat ${end?.at})`);
}

// Pantulan bola lama: diam di detik 1, servis baru di detik 16 → hanya 10 dtk sebelumnya yang disimpan.
{
  const { of } = run({ until: 21, players: (t) => [t < 18 ? at(7, -0.6, t > 15.2 && t < 16.2) : strolling(t)], hits: [16, 17.5], weak: [12, 12.8, 13.6] });
  const commit = of("commit")[0] as Extract<RecAction, { type: "commit" }>;
  check(of("commit").length === 1 && near(commit.from, 6), `pantulan dipotong 10 dtk sebelum servis (dapat ${commit?.from})`);
}

// Berdiri saja 20 detik tanpa bunyi → dibuang, tidak ada yang tersimpan.
{
  const { of } = run({ until: 24, players: () => [at(3, COURT_LENGTH + 0.8)] });
  check(of("discard").length === 1 && of("commit").length === 0 && near((of("discard")[0]).t, 20), "tanpa servis 20 dtk → dibuang");
}

// Ragu: ada bunyi lemah, gerakan servis tidak terlihat → tetap disimpan.
{
  const { of } = run({ until: 24, players: () => [at(3, -0.5)], weak: [8] });
  const commit = of("commit")[0] as Extract<RecAction, { type: "commit" }>;
  check(of("discard").length === 0 && commit?.unsure === true, "ragu → disimpan");
  check(of("end").length === 1 && near((of("end")[0] as { at: number }).at, 10), "ragu: tidak ikut menyimpan sisa diamnya");
}

// Posisi servis tidak terlihat, tapi rally terdengar dan pemain lari → tetap rekam.
{
  const { of } = run({ until: 14, players: (t) => [at(5.5 + 3 * Math.sin(t * 1.5), 5)], hits: [5, 6.3, 7.5, 8.6] });
  const commit = of("commit")[0] as Extract<RecAction, { type: "commit" }>;
  check(commit?.unsure === true && commit.from <= 5, "rally tanpa posisi servis → disimpan");
}

// Model pose gagal (players null): suara saja masih menyimpan rally.
check(run({ until: 14, players: () => null, hits: [5, 6.3, 7.5] }).of("commit").length === 1, "tanpa pose: pukulan beruntun → disimpan");

check(run({ until: 14, players: () => [], hits: [5, 6.3, 7.5] }).of("commit").length === 1, "pemain tidak terlihat sama sekali: pukulan beruntun → disimpan");
check(run({ until: 14, players: () => [at(5, 6)], hits: [5, 6.3, 7.5] }).of("commit").length === 0, "pemain terlihat tapi diam (bunyi court sebelah) → tidak disimpan");

// HP lambat (1 analisis tiap 1,6 dtk): rally tetap tersimpan utuh.
{
  const { of } = run({ until: 20, step: 1.6, players: (t) => [t < 9 ? at(7, -0.6, t > 7.5) : at(5.5 + 4 * Math.sin(Math.min(t, 15) * 1.1), 3)], hits: rally });
  check(of("commit").length === 1 && of("end").length === 1, `HP lambat: satu klip utuh (dapat ${of("commit").length})`);
}

// Kamera terputus di tengah rally → klip ditutup di situ.
{
  const { of } = run({ until: 20, players: (t) => [at(7, -0.6, t > 8.4 && t < 9.2)], hits: [9, 10], lost: [10.5, 15] });
  check((of("end")[0] as { at: number })?.at <= 10.6, "gambar terputus → klip ditutup di situ");
}

// Dua rally berurutan tidak tumpang tindih.
{
  const { actions } = run({
    until: 26,
    players: (t) => [(t < 6 || (t > 9 && t < 15)) ? at(7, -0.6, (t > 4 && t < 5.2) || (t > 13 && t < 14.2)) : strolling(t)],
    hits: [5, 6.2, 7.2, 14, 15.2, 16.4],
  });
  const spans = actions.filter((a) => a.type === "commit" || a.type === "end").map((a) => (a.type === "commit" ? a.from : (a as { at: number }).at));
  check(spans.length === 4 && spans.every((v, i) => i === 0 || v >= spans[i - 1]), `klip tidak tumpang tindih (dapat ${spans.map((s) => s.toFixed(1))})`);
}

// Stop di tengah rally → rally terakhir tetap disimpan.
{
  const { machine } = run({ until: 10, players: (t) => [at(7, -0.6, t > 8.5)], hits: [9, 9.8] });
  check(machine.finish(10).some((a) => a.type === "end"), "stop di tengah rally → klip ditutup");
}

// Suara: 3 pukulan di atas desis; suara yang naik pelan tidak dihitung.
{
  const rate = 48_000;
  const audio = new Float32Array(rate * 6);
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < audio.length; i++) audio[i] = noise() * 0.004;
  for (const t of [1.5, 2.7, 3.9]) for (let i = 0; i < 0.03 * rate; i++) audio[Math.round(t * rate) + i] += noise() * 0.5 * Math.exp(-i / (0.006 * rate));
  for (let i = 0; i < 1.5 * rate; i++) audio[Math.round(4.4 * rate) + i] += Math.sin(i * 0.05) * 0.2 * Math.min(1, i / rate);
  const detector = new HitDetector(DEFAULT_SETTINGS);
  const hits = [];
  // Potongan 1024 sampel seperti dari kamera.
  for (let i = 0; i < audio.length; i += 1024) hits.push(...detector.process(audio.subarray(i, i + 1024), rate, i / rate));
  const strong = hits.filter((h) => h.strong);
  check(strong.length === 3 && [1.5, 2.7, 3.9].every((t, i) => near(strong[i].t, t, 0.02)), `3 pukulan terdengar (dapat ${hits.map((h) => h.t.toFixed(2))})`);
}

// Geometri: sudut kembali ke meter yang benar.
{
  const map = courtMap(DEFAULT_CORNERS, 1920, 1080)!;
  const far = map.toCourt({ x: DEFAULT_CORNERS[2].x * 1920, y: DEFAULT_CORNERS[2].y * 1080 });
  check(near(far.x, COURT_WIDTH, 0.01) && near(far.y, COURT_LENGTH, 0.01), "sudut jauh kanan → meter");
  const back = map.toCourt(map.toImage({ x: 4, y: 11 }));
  check(near(back.x, 4, 0.01) && near(back.y, 11, 0.01), "bolak-balik gambar ↔ lapangan");
  check(cornersValid(DEFAULT_CORNERS) && !cornersValid([DEFAULT_CORNERS[1], DEFAULT_CORNERS[0], DEFAULT_CORNERS[2], DEFAULT_CORNERS[3]]), "sudut bersilangan ditolak");
  check(serveEnd({ x: 5, y: -1 }) === "near" && serveEnd({ x: 5, y: COURT_LENGTH + 1 }) === "far" && serveEnd({ x: 5, y: 12 }) === null, "posisi servis");
}

done("Rekam Pintar");
