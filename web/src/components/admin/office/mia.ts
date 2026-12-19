"use client";

import { useEffect, useRef, useState } from "react";
import { MIA } from "@/lib/office/roster";
import type { OfficeAgent } from "@/lib/office/types";
import type { Pose } from "./Chibi";
import { DESKS, placeSeat, type Desk, type Place, type ReceptionSpot } from "./layout";
import type { createStore } from "./store";

type Store = ReturnType<typeof createStore>;
type Act = "out" | ReceptionSpot | "visit" | "roam" | "owner" | "mingle" | "party" | "partyExit" | "mainChat";
export type MiaState = { place: Place; pose: Pose };

const OUT: Place = { kind: "out" };
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pickOne = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
/** Kegiatan di luar meja resepsionis: sesudahnya Mia kembali ke resepsionis. */
const AWAY_ACTS: ReadonlySet<Act> = new Set<Act>(["visit", "roam", "owner", "mingle", "mainChat"]);
/** Lama tinggal (detik) setelah sampai di tempatnya. */
const DWELL: Record<Exclude<Act, "out" | "party" | "partyExit" | "mainChat">, [number, number]> = {
  inside: [40, 90],
  seat: [50, 100],
  mingle: [25, 45],
  visit: [15, 15],
  roam: [12, 20],
  owner: [30, 45],
};
/**
 * Dance party: datang → catwalk dari belakang town hall ke tengah depan (langkah 0), lalu di sana bergantian
 * bubble dance & dance pop (langkah 1–2, diulang). Selesai pesta → catwalk kembali ke belakang, baru pulang ke lobi.
 */
const CHOREO: ({ runway: number } | { pose: Pose; sec: number })[] = [
  { runway: 1 },
  { pose: "dance_bubble", sec: 8 },
  { pose: "dance_pop", sec: 6 },
];
const CHOREO_LOOP = 1;

/** Meja owner bila owner sedang duduk di mejanya (bukan meeting / mampir ke meja lain), selain itu null. */
function ownerDesk(places: Map<string, Place>, agents: OfficeAgent[]): Desk | null {
  const owner = agents.find((a) => a.owner && a.active);
  const p = owner ? places.get(owner.id) : undefined;
  return p?.kind === "desk" ? p.desk : null;
}

/** Undian berbobot: [nilai, bobot][]. */
function weighted<T>(opts: [T, number][]): T {
  const total = opts.reduce((n, [, w]) => n + w, 0);
  let r = Math.random() * total;
  for (const [v, w] of opts) if ((r -= w) <= 0) return v;
  return opts[0][0];
}

/**
 * Gerak-gerik Mia: kebanyakan di meja resepsionis (berdiri di dalam atau duduk di kursinya), sesekali menghampiri
 * meja pegawai yang sedang kerja (bingung ±15 dtk), keliling ruangan kosong, atau ngobrol dengan owner.
 * Jam istirahat: sering menghampiri pegawai yang berdiri ngobrol di lobi (berdiri di sebelahnya, idle).
 * Saat dance party: catwalk masuk ke tengah depan town hall, joget bubble dance & dance pop di sana, lalu catwalk keluar.
 * Saat owner ngobrol di channel Everything (mainChat) dan owner di mejanya: berdiri di samping meja owner (bukan di
 * kursi tamu) sampai obrolan selesai, lalu kembali ke resepsionis. Dance party tetap didahulukan.
 */
export function useMia({ present, party, mainChat, places, agents, store }: { present: boolean; party: boolean; mainChat: boolean; places: Map<string, Place>; agents: OfficeAgent[]; store: Store }): MiaState {
  const [state, setState] = useState<MiaState>({ place: OUT, pose: "still" });
  const inputs = useRef({ present, party, mainChat, places, agents });
  useEffect(() => {
    inputs.current = { present, party, mainChat, places, agents };
  }, [present, party, mainChat, places, agents]);
  const run = useRef<{ act: Act; place: Place; arrivedAt: number | null; dwell: number; step: number; stepAt: number }>({
    act: "out",
    place: OUT,
    arrivedAt: null,
    dwell: 0,
    step: -1,
    stepAt: 0,
  });

  useEffect(() => {
    const go = (act: Act, place: Place, pose: Pose) => {
      const r = run.current;
      r.act = act;
      r.place = place;
      r.arrivedAt = null;
      r.dwell = act in DWELL ? rand(...DWELL[act as keyof typeof DWELL]) * 1000 : 0;
      setState({ place, pose });
    };
    const arrived = () => {
      const me = store.agents.get(MIA.id);
      const [x, z] = placeSeat(run.current.place);
      return Boolean(me) && Math.hypot(me!.x - x, me!.z - z) < 0.15;
    };
    const lobby = (wasAway: boolean) => {
      // Di dalam meja resepsionis (berdiri: idle / tangan di pinggang) atau duduk di kursi resepsionis.
      const spot = weighted<ReceptionSpot>([["inside", wasAway ? 3 : 4], ["seat", 4]]);
      go(spot, { kind: "reception", spot }, spot === "inside" && Math.random() < 0.4 ? "hip" : "still");
    };
    const next = () => {
      const { places, agents } = inputs.current;
      const r = run.current;
      const wasAway = AWAY_ACTS.has(r.act);
      // Jam istirahat: pegawai yang berdiri ngobrol di lobi (titik lobi yang terisi).
      const chatting = [...places.values()].flatMap((p) => (p.kind === "lobby" ? [p.spot] : []));
      if (r.act !== "mingle" && chatting.length && Math.random() < 0.55) return go("mingle", { kind: "mingle", spot: pickOne(chatting) }, "still");
      if (wasAway || r.act === "out" || r.act === "party" || r.act === "partyExit") return lobby(true);
      // Meja pegawai yang sedang ada di mejanya (selain ruang owner) dan meja kosong untuk dikelilingi.
      const working: Desk[] = [];
      const taken = new Set<string>();
      for (const [, p] of places) {
        if (p.kind !== "desk") continue;
        taken.add(p.desk.id);
        if (p.desk.room !== "owner") working.push(p.desk);
      }
      const empty = DESKS.filter((d) => d.room !== "owner" && !taken.has(d.id));
      const ownerAtDesk = Boolean(ownerDesk(places, agents));
      const guestFree = ![...places.values()].some((p) => p.kind === "ownerchat" && p.seat >= 2);
      const act = weighted<"lobby" | "visit" | "roam" | "owner">([
        ["lobby", 62],
        ["visit", working.length ? 18 : 0],
        ["roam", empty.length ? 10 : 0],
        ["owner", ownerAtDesk && guestFree ? 10 : 0],
      ]);
      if (act === "visit") return go("visit", { kind: "visit", desk: pickOne(working) }, "confused");
      if (act === "roam") return go("roam", { kind: "visit", desk: pickOne(empty) }, Math.random() < 0.5 ? "hip" : "still");
      if (act === "owner") return go("owner", { kind: "ownerchat", seat: 2 }, "still");
      return lobby(false);
    };

    const id = setInterval(() => {
      const { present, party, mainChat, places, agents } = inputs.current;
      const r = run.current;
      const now = Date.now();
      if (!present) {
        if (r.act !== "out") go("out", OUT, "still");
        return;
      }
      if (party) {
        if (r.act !== "party") {
          go("party", { kind: "runway", spot: 0 }, "still");
          r.step = -1;
          return;
        }
        const cur = CHOREO[r.step];
        // Jalan (ke titik awal atau catwalk): lanjut begitu sampai. Dance: lanjut setelah durasinya.
        const done = !cur || "runway" in cur ? arrived() : now - r.stepAt > cur.sec * 1000;
        if (!done) return;
        r.step = r.step + 1 >= CHOREO.length ? CHOREO_LOOP : r.step + 1;
        r.stepAt = now;
        const s = CHOREO[r.step];
        if ("runway" in s) {
          r.place = { kind: "runway", spot: s.runway };
          setState({ place: r.place, pose: "catwalk" });
        } else setState({ place: r.place, pose: s.pose });
        return;
      }
      // Pesta selesai: catwalk mundur ke belakang town hall dulu (bila sudah sempat masuk lorong).
      if (r.act === "party") {
        if (r.step < 0) return next();
        r.act = "partyExit";
        r.place = { kind: "runway", spot: 0 };
        setState({ place: r.place, pose: "catwalk" });
        return;
      }
      if (r.act === "partyExit") return arrived() ? next() : undefined;
      // Owner ngobrol di Everything: ke samping meja owner selama obrolan; selesai / owner pergi → kembali.
      const desk = mainChat ? ownerDesk(places, agents) : null;
      if (desk) {
        if (r.act !== "mainChat") go("mainChat", { kind: "visit", desk, owner: true }, "still");
        return;
      }
      if (r.act === "mainChat") return next();
      if (r.act === "out") return next();
      // Pegawai yang dihampiri sudah pindah dari mejanya → kembali.
      if (r.act === "visit" && r.place.kind === "visit") {
        const deskId = r.place.desk.id;
        if (![...places.values()].some((p) => p.kind === "desk" && p.desk.id === deskId)) return next();
      }
      // Teman ngobrol di lobi sudah selesai istirahat → kembali.
      if (r.act === "mingle" && r.place.kind === "mingle") {
        const spot = r.place.spot;
        if (![...places.values()].some((p) => p.kind === "lobby" && p.spot === spot)) return next();
      }
      if (r.arrivedAt === null) {
        if (arrived()) r.arrivedAt = now;
        return;
      }
      if (now - r.arrivedAt > r.dwell) next();
    }, 500);
    return () => clearInterval(id);
  }, [store]);

  return state;
}
