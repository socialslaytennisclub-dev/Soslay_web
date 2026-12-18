"use client";

import {
  Briefcase,
  Building2,
  Check,
  CircleAlert,
  Clock,
  Code,
  Coffee,
  Copy,
  Crown,
  CupSoda,
  DoorOpen,
  ExternalLink,
  Eye,
  EyeOff,
  Gamepad2,
  Hourglass,
  LandPlot,
  LogOut,
  MapPin,
  Maximize2,
  MessageCircle,
  Minimize2,
  Moon,
  Music,
  Package,
  Presentation,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import dynamic from "next/dynamic";
import { Component, memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { cx } from "@/lib/cx";
import { OFF_EXPIRED_BUBBLE, STATUS_LABEL, SMALL_MEETING_MAX, mainChatActive, offExpired, ownerChatActive, ownerMeetingActive, wibDay, type AgentStatus, type OfficeAgent, type OfficeAgentStatus, type OfficeData, type OfficeSession, type RoomId } from "@/lib/office/types";
import type { Pose } from "./Chibi";
import { CAFE_SEATS, DANCE_SPOTS, DANCE_STAGE_SPOTS, DESKS, FUN_SEATS, LOBBY_SPOTS, funActivity, MEETING_CENTER, PADEL, ROOMS, ROOM_ORDER, TOWNHALL_STAGE, rectCenter, type Place } from "./layout";
import { daylight, hash, lunchBreak, overtimeReasons, type BreakSpot, presentAgents, scheduledArrival, waitsForOwner, wibClock, wibMinutes, type OvertimeReason } from "./schedule";
import { createStore } from "./store";
import { useMia, type MiaState } from "./mia";
import { MIA } from "@/lib/office/roster";
import type { SceneProps } from "./OfficeScene";
import styles from "./Office.module.css";

const OfficeScene = dynamic(() => import("./OfficeScene"), {
  ssr: false,
  loading: () => <div className={styles.sceneLoading}>Menyiapkan kantor…</div>,
});
const Scene = memo(function Scene(props: SceneProps) {
  return <OfficeScene {...props} />;
});

/** Kotak pesan di area 3D (dipakai saat scene gagal / WebGL tidak ada). */
function SceneMessage({ title, detail, error, onRetry }: { title: string; detail: string; error?: string; onRetry?: () => void }) {
  return (
    <div className={styles.sceneLoading} role="alert">
      <div className={styles.sceneError}>
        <strong>{title}</strong>
        <span>{detail}</span>
        {error && <code>{error}</code>}
        {onRetry && (
          <button type="button" onClick={onRetry}>
            Muat ulang
          </button>
        )}
      </div>
    </div>
  );
}

/** Pengaman tampilan 3D: error di scene (mis. konteks WebGL gagal dibuat) tidak menjatuhkan seluruh halaman Kantor. */
class SceneBoundary extends Component<{ children: ReactNode }, { message: string | null }> {
  state = { message: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    // Simpan teksnya (bukan nilai yang dilempar): null/undefined pun tetap dianggap gagal.
    const message = error instanceof Error ? error.message : String(error);
    return { message: message || "Error tanpa pesan" };
  }
  componentDidCatch(error: unknown) {
    console.error("[Kantor] tampilan 3D gagal:", error);
  }
  render() {
    if (this.state.message === null) return this.props.children;
    // Muat ulang halaman penuh: import scene yang gagal (mis. chunk) tidak akan dicoba ulang dengan reset state saja.
    return <SceneMessage title="Tampilan 3D kantor gagal dimuat." detail="Status tim di panel kanan tetap bisa dibaca." error={this.state.message} onRetry={() => window.location.reload()} />;
  }
}

/** WebGL 2 tersedia? (three.js r163+ tidak mendukung WebGL 1). Dicek sekali, konteks uji langsung dilepas. */
let webglCache: boolean | null = null;
function webglAvailable() {
  if (webglCache === null) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      webglCache = Boolean(gl);
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      webglCache = false;
    }
  }
  return webglCache;
}
/** Jeda ambil status terbaru (ms). */
const POLL_MS = 10_000;
const noSubscribe = () => () => {};

const ROOM_ICON: Record<RoomId | "kantor", LucideIcon> = {
  kantor: Building2,
  lobi: DoorOpen,
  kafe: CupSoda,
  hiburan: Gamepad2,
  owner: Crown,
  meeting: Users,
  townhall: Presentation,
  operasional: Briefcase,
  produk: Package,
  development: Code,
  lapangan: LandPlot,
  padel: LandPlot,
};

/** Urutan tampil status di daftar & ringkasan ruangan (terhambat sebelum kerja, pulang paling bawah). */
const STATUS_ORDER: AgentStatus[] = ["waiting", "review", "blocked", "working", "idle", "off"];
const POSE_OF: Record<AgentStatus, Pose> = { working: "type", idle: "coffee", waiting: "wave", review: "still", blocked: "still", off: "still" };
const STATUS_ICON: Record<AgentStatus, LucideIcon> = { waiting: CircleAlert, review: Check, working: Briefcase, blocked: Hourglass, idle: Coffee, off: LogOut };
const MEETING_MS = 25_000;
/** Owner keliling memantau: slot (menit), peluang keliling per slot (%), lama mampir per pegawai (menit). */
const ROAM_SLOT = 6;
const ROAM_CHANCE = 25;
const ROAM_VISIT = 1;
const STALE_MS = 4 * 3600_000;

const fmtTime = (iso: string) => new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }).format(new Date(iso)).replace(":", ".");
const fmtDay = (iso: string) => new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso));
const fmtMinutes = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}.${String(Math.round(m % 60)).padStart(2, "0")}`;
const fmtWhen = (iso: string) => `${fmtDay(iso)} · ${fmtTime(iso)} WIB`;

type Sim = { start: number | null; speed: number };
const REAL_TIME: Sim = { start: null, speed: 1 };

/** Jam halaman: jam asli, atau jam simulasi (?jam=HH:MM&cepat=N) untuk mengetes adegan datang/pulang & malam. */
function useClock(sim: Sim, everyMs: number) {
  const t0 = useRef<number | null>(null);
  const read = useCallback(() => {
    const real = Date.now();
    if (t0.current === null) t0.current = real;
    const base = sim.start ?? t0.current;
    return base + (real - t0.current) * sim.speed;
  }, [sim.start, sim.speed]);
  const [now, setNow] = useState(() => sim.start ?? 0);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setNow(read()));
    const id = setInterval(() => setNow(read()), everyMs);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(id);
    };
  }, [read, everyMs]);
  return now;
}

/** Mode demo: ?ngobrol=ara,sarah dan/atau ?meeting=ara,sarah (&demo_detik=N) — mulai 2 detik setelah halaman siap. */
/** stand = berdiri diam di lobi selama demo (melihat animasi idle). */
const LABELS_KEY = "kantor-labels";
const LABELS_EVENT = "kantor-labels";
const readLabels = () => localStorage.getItem(LABELS_KEY) !== "off";
function subscribeLabels(cb: () => void) {
  window.addEventListener(LABELS_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(LABELS_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}
function setLabelsOn(on: boolean) {
  localStorage.setItem(LABELS_KEY, on ? "on" : "off");
  window.dispatchEvent(new Event(LABELS_EVENT));
}

/** Angka acak berulang dari seed (mulberry32) + acak urutan Fisher–Yates. */
function seeded(seed: number) {
  let t = Math.floor(seed * 2 ** 32) >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle<T>(xs: T[], rnd: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export type DemoScenes = { chat: string[]; meeting: string[]; party?: boolean; mainChat?: boolean; stand?: string[]; cafe?: string[]; fun?: string[]; off?: string[]; play?: string[]; topic: string | null; seconds: number };

/** Meeting dengan owner yang sedang berjalan: peserta (tanpa owner), topik, dan ruangannya. */
type ActiveMeeting = { ids: string[]; topic: string | null; big: boolean; ownerId: string | null };

export function OfficeModule({ initial, sim, demoScenes }: { initial: OfficeData; sim: Sim; demoScenes?: DemoScenes }) {
  const [data, setData] = useState(initial);
  const now = useClock(sim, 2000);
  const ready = now > 0;
  // null di server & saat hidrasi (markup sama), lalu hasil cek di browser.
  const webgl = useSyncExternalStore(noSubscribe, webglAvailable, () => null);
  const [focus, setFocus] = useState<RoomId | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [gathered, setGathered] = useState(false);
  // Dance party di town hall: angka acak per pesta (urutan titik joget diacak tetap selama pesta), null = tidak ada.
  const [party, setParty] = useState<number | null>(null);
  // Nama & tugas pegawai di atas karakter bisa disembunyikan; pilihan disimpan di browser.
  const labels = useSyncExternalStore(subscribeLabels, readLabels, () => true);
  // Layar penuh: modul menutupi seluruh layar (tanpa sidebar & header admin) + Fullscreen API bila didukung.
  const [full, setFull] = useState(false);
  const toggleFull = useCallback(() => {
    setFull((on) => {
      const next = !on;
      if (next) document.documentElement.requestFullscreen?.().catch(() => undefined);
      else if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
      return next;
    });
  }, []);
  useEffect(() => {
    if (!full) return;
    // Keluar dari fullscreen browser (Esc / gesture) → keluar juga dari tampilan penuh.
    const onChange = () => !document.fullscreenElement && setFull(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !document.fullscreenElement && setFull(false);
    document.addEventListener("fullscreenchange", onChange);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      window.removeEventListener("keydown", onKey);
    };
  }, [full]);
  const [briefOpen, setBriefOpen] = useState(false);
  const [meeting, setMeeting] = useState<{ a: string; b: string; reason: string } | null>(null);
  const [store] = useState(createStore);
  const played = useRef(new Set<string>());
  const [demoOn, setDemoOn] = useState(false);

  // Status terbaru tiap POLL_MS selama tab terlihat (karakter pindah tanpa refresh), langsung saat tab dibuka lagi.
  const [sessionExpired, setSessionExpired] = useState(false);
  useEffect(() => {
    let busy = false;
    let stopped = false;
    // Pembanding tanpa generatedAt (selalu baru): data hanya diganti bila isinya berubah.
    const key = (d: OfficeData) => JSON.stringify({ ...d, generatedAt: null });
    let last = key(initial);
    const load = async () => {
      if (busy || stopped || document.hidden) return;
      busy = true;
      try {
        const res = await fetch("/api/admin/office", { cache: "no-store" });
        if (res.status === 401) {
          stopped = true;
          setSessionExpired(true);
          return;
        }
        if (!res.ok) return;
        const next = (await res.json()) as OfficeData;
        if (!stopped && key(next) !== last) {
          last = key(next);
          setData(next);
        }
      } catch {
        // Jaringan putus sebentar: coba lagi di putaran berikutnya.
      } finally {
        busy = false;
      }
    };
    const id = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      stopped = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", load);
    };
  }, [initial]);

  // "Pulang" berlaku sampai pergantian hari WIB (lihat offExpired). Demo ?pulang=…: off selama adegan demo.
  const today = ready ? wibDay(now) : null;
  const ownerId = data.agents.find((a) => a.owner)?.id;
  const statuses = useMemo(() => {
    const effective = (s: OfficeAgentStatus): OfficeAgentStatus => {
      if (demoOn && demoScenes?.off?.includes(s.agentId)) return { ...s, status: "off", bubble: "Pulang lebih awal" };
      // Owner: "pulang" tidak kedaluwarsa — baru datang lagi saat sesinya dibuka.
      if (today !== null && s.agentId !== ownerId && offExpired(s, today)) return { ...s, status: "idle", bubble: OFF_EXPIRED_BUBBLE };
      return s;
    };
    return new Map(data.statuses.map((s) => [s.agentId, effective(s)]));
  }, [data.statuses, today, demoOn, demoScenes, ownerId]);
  const agentById = useMemo(() => new Map(data.agents.map((a) => [a.id, a])), [data.agents]);
  const minutes = ready ? wibMinutes(now) : 12 * 60;

  // Adegan demo (hanya di mode demo): ngobrol / meeting dengan owner selama demoScenes.seconds detik.
  const demoActive = Boolean(data.demo && demoScenes && (demoScenes.chat.length || demoScenes.meeting.length || demoScenes.cafe?.length || demoScenes.fun?.length || demoScenes.off?.length || demoScenes.party || demoScenes.mainChat));
  useEffect(() => {
    if (!ready || !demoActive || !demoScenes) return;
    const on = setTimeout(() => {
      setDemoOn(true);
      if (demoScenes.party) setParty(Math.random());
    }, 2000);
    const off = setTimeout(() => {
      setDemoOn(false);
      if (demoScenes.party) setParty(null);
    }, 2000 + demoScenes.seconds * 1000);
    return () => {
      clearTimeout(on);
      clearTimeout(off);
    };
  }, [ready, demoActive, demoScenes]);

  // Diperiksa per 15 detik dengan jam ASLI (bukan jam simulasi): owner_chat_at / owner_meeting.updated_at
  // adalah waktu nyata, jadi kadaluarsanya tidak ikut ?jam= / ?cepat=.
  const realNow = useClock(REAL_TIME, 15_000);
  const tick = ready && realNow > 0 ? Math.floor(realNow / 15_000) * 15_000 : 0;
  const chatting = useMemo(() => {
    const ids = new Set<string>();
    for (const a of data.agents) {
      if (!a.active || a.owner) continue;
      if ((tick && ownerChatActive(statuses.get(a.id), tick)) || (demoOn && demoScenes?.chat.includes(a.id))) ids.add(a.id);
    }
    return ids;
  }, [data.agents, statuses, tick, demoOn, demoScenes]);
  // Owner ngobrol di channel Everything → Mia menemani di samping meja owner (lihat mia.ts).
  const mainChat = Boolean((tick && mainChatActive(data.ownerMainChatAt, tick)) || (demoOn && demoScenes?.mainChat));
  /** Owner sedang ditemani ngobrol (pegawai atau Mia): harus ada di kantor dan tidak keliling. */
  const ownerBusy = chatting.size > 0 || mainChat;
  const ownerMeet = useMemo<ActiveMeeting | null>(() => {
    const fromData = tick && ownerMeetingActive(data.ownerMeeting, tick) ? data.ownerMeeting : null;
    const raw = demoOn && demoScenes?.meeting.length ? { participants: demoScenes.meeting, topic: demoScenes.topic } : fromData;
    if (!raw) return null;
    const ids = [...new Set(raw.participants)].filter((id) => data.agents.some((a) => a.id === id && a.active && !a.owner));
    if (!ids.length) return null;
    return { ids, topic: raw.topic ?? null, big: ids.length > SMALL_MEETING_MAX, ownerId: data.agents.find((a) => a.owner && a.active)?.id ?? null };
  }, [data.agents, data.ownerMeeting, tick, demoOn, demoScenes]);
  // Yang ngobrol / ikut meeting selalu ada di kantor (datang dulu bila belum).
  const forced = useMemo(() => {
    const s = new Set(chatting);
    // Owner ikut hadir saat ada yang ngobrol dengannya (mis. malam hari), supaya tidak ngobrol di meja kosong.
    const ownerId = data.agents.find((a) => a.owner && a.active)?.id;
    if (ownerBusy && ownerId) s.add(ownerId);
    if (demoOn) [...(demoScenes?.cafe ?? []), ...(demoScenes?.fun ?? [])].forEach((id) => s.add(id));
    if (ownerMeet) {
      ownerMeet.ids.forEach((id) => s.add(id));
      if (ownerMeet.ownerId) s.add(ownerMeet.ownerId);
    }
    return s;
  }, [chatting, ownerBusy, ownerMeet, data.agents, demoOn, demoScenes]);
  // Kunci per 15 detik jam halaman → jadwal dihitung ulang tanpa merender scene tiap detik.
  const minuteKey = Math.floor(minutes * 4);
  const present = useMemo(() => (ready ? presentAgents(data.agents, statuses, minuteKey / 4, forced) : new Set<string>()), [ready, data.agents, statuses, minuteKey, forced]);
  const overtimeWhy = useMemo(() => (ready ? overtimeReasons(data.agents, statuses, minuteKey / 4) : new Map<string, OvertimeReason>()), [ready, data.agents, statuses, minuteKey]);
  // Mia (resepsionis) 06.00–18.00; gerak-geriknya diatur useMia (lihat mia.ts) setelah tempat pegawai diketahui.
  const miaPresent = ready && minutes >= MIA.arrive && minutes < MIA.leave;
  // Istirahat siang (12.00–13.00): diacak tetap per hari (tanggal WIB jam halaman).
  const day = ready ? Math.floor((now + 7 * 3600_000) / 86_400_000) : 0;
  const lunch = useMemo(() => {
    const m = ready ? lunchBreak(data.agents, statuses, minuteKey / 4, day, { cafe: CAFE_SEATS, lobby: LOBBY_SPOTS, fun: FUN_SEATS.length }) : new Map<string, BreakSpot>();
    // Demo ?kafe=…: ngopi di coffee shop selama adegan demo (kursi terakhir dulu, supaya tidak bentrok dengan istirahat).
    if (demoOn) demoScenes?.cafe?.forEach((id, i) => m.set(id, { where: "cafe", slot: CAFE_SEATS - 1 - i }));
    // Demo ?hiburan=…: ke entertainment room (urutan: PS, Netflix, kursi pijat, lalu kursi kedua).
    if (demoOn) demoScenes?.fun?.forEach((id, i) => m.set(id, { where: "fun", slot: i }));
    return m;
  }, [ready, data.agents, statuses, minuteKey, day, demoOn, demoScenes]);
  const dl = daylight(minuteKey / 4);
  const night = dl < 0.5;

  // Adegan meeting: diputar sekali per update status yang membawa "kunjungan" ke pegawai lain.
  useEffect(() => {
    if (!ready || meeting || ownerMeet) return;
    for (const s of data.statuses) {
      const key = `${s.agentId}|${s.updatedAt}`;
      if (!s.meeting || played.current.has(key)) continue;
      if (!present.has(s.agentId) || !present.has(s.meeting.with)) continue;
      const m = { a: s.agentId, b: s.meeting.with, reason: s.meeting.reason };
      // Diputar sebentar setelah status diperbarui (bukan persis di detik kejadiannya).
      const t = setTimeout(() => {
        played.current.add(key);
        setMeeting(m);
      }, 1500);
      return () => clearTimeout(t);
    }
  }, [ready, data.statuses, present, meeting, ownerMeet]);
  useEffect(() => {
    if (!meeting) return;
    const t = setTimeout(() => setMeeting(null), MEETING_MS + 12_000);
    return () => clearTimeout(t);
  }, [meeting]);

  // Kumpul di town hall → kotak brief muncul setelah semua sudah duduk (maks. 20 detik).
  useEffect(() => {
    if (!gathered || briefOpen) return;
    const started = Date.now();
    const id = setInterval(() => {
      const all = [...present].every((aid) => {
        const a = store.agents.get(aid);
        // Owner berdiri di depan panggung (tidak duduk).
        return a?.room === "townhall" && (a.seated || data.agents.some((x) => x.id === aid && x.owner));
      });
      if (all || Date.now() - started > 20_000) {
        setBriefOpen(true);
        clearInterval(id);
      }
    }, 400);
    return () => clearInterval(id);
  }, [gathered, briefOpen, present, store, data.agents]);

  // Ngobrol di Claude Duet: biasanya pegawai yang datang ke ruang owner; kadang (±30%, bila hanya satu
  // yang ngobrol) owner yang mampir ke mejanya. Diacak tetap per obrolan (owner_chat_at).
  const ownerGoes = useMemo(() => {
    if (chatting.size !== 1) return null;
    const [id] = [...chatting];
    return hash(`${id}|${statuses.get(id)?.ownerChatAt ?? "demo"}|mampir`) % 10 < 3 ? id : null;
  }, [chatting, statuses]);

  const places = useMemo(() => {
    const map = new Map<string, Place>();
    let hall = 0;
    let guest = 0;
    // Meeting dengan owner: ruang kecil → owner di kursi 0, peserta di kursi berikutnya; town hall → owner
    // berdiri bicara di depan panggung, peserta mengisi kursi dari baris depan.
    const meetSeat = (id: string) => {
      if (!ownerMeet) return -1;
      if (id === ownerMeet.ownerId) return 0;
      const i = ownerMeet.ids.indexOf(id);
      return i < 0 ? -1 : ownerMeet.big ? i : i + 1;
    };
    // Dance party: semua yang hadir dapat titik joget acak, tetap selama pesta. Paling banyak 2 orang di
    // panggung, sisanya di lantai depan panggung (panggung baru diisi lagi kalau lantai sudah penuh).
    const rng = seeded(party ?? 0);
    const dancers = party === null ? [] : shuffle(data.agents.filter((x) => x.active && present.has(x.id)).map((x) => x.id), rng);
    const stage = shuffle(DANCE_SPOTS.slice(0, DANCE_STAGE_SPOTS).map((_, i) => i), rng);
    const floor = shuffle(DANCE_SPOTS.slice(DANCE_STAGE_SPOTS).map((_, i) => i + DANCE_STAGE_SPOTS), rng);
    const onStage = Math.min(2, Math.floor(dancers.length / 3) + 1);
    const spotOrder = [...floor.slice(0, 1), ...stage.slice(0, onStage), ...floor.slice(1), ...stage.slice(onStage)];
    for (const a of data.agents.filter((x) => x.active)) {
      const desk = DESKS.find((d) => d.id === a.id);
      const ms = meetSeat(a.id);
      const dance = dancers.indexOf(a.id);
      if (!present.has(a.id) || !desk) map.set(a.id, { kind: "out" });
      else if (dance >= 0) map.set(a.id, { kind: "dance", spot: spotOrder[dance % spotOrder.length] });
      else if (gathered) map.set(a.id, a.owner ? { kind: "stage" } : { kind: "townhall", seat: hall++ });
      else if (ownerMeet && ms >= 0)
        map.set(a.id, ownerMeet.big ? (a.id === ownerMeet.ownerId ? { kind: "stage" } : { kind: "townhall", seat: ms }) : { kind: "meeting", seat: ms });
      else if (chatting.has(a.id) && a.id !== ownerGoes) map.set(a.id, { kind: "ownerchat", seat: guest++ });
      else if (!ownerMeet && meeting && !chatting.has(meeting.a) && !chatting.has(meeting.b) && (meeting.a === a.id || meeting.b === a.id)) map.set(a.id, { kind: "meeting", seat: meeting.a === a.id ? 0 : 2 });
      else if (lunch.has(a.id)) {
        const b = lunch.get(a.id)!;
        map.set(a.id, b.where === "lobby" ? { kind: "lobby", spot: b.slot } : { kind: b.where, seat: b.slot });
      } else map.set(a.id, { kind: "desk", desk });
    }
    // Owner yang sedang di mejanya: mampir ke meja pegawai (ngobrol Claude Duet, atau keliling memantau).
    const owner = data.agents.find((x) => x.owner && x.active);
    const deskOf = (id: string) => DESKS.find((d) => d.id === id);
    if (ownerGoes) {
      const there = map.get(ownerGoes);
      const target = deskOf(ownerGoes);
      if (owner && there?.kind === "desk" && target && map.get(owner.id)?.kind === "desk") map.set(owner.id, { kind: "visit", desk: target, owner: true });
      // Pegawai tidak di mejanya (atau owner sibuk) → tetap dia yang datang ke ruang owner.
      else map.set(ownerGoes, { kind: "ownerchat", seat: guest++ });
    } else if (owner && !ownerBusy && map.get(owner.id)?.kind === "desk") {
      // Tidak sedang ditemani ngobrol di ruangannya → sesekali keliling: per slot ROAM_SLOT menit, kadang mampir ke 1–3 pegawai yang lagi di mejanya
      // (masing-masing ±ROAM_VISIT menit), berdiri di sebelahnya dengan gestur ngobrol.
      const m = minuteKey / 4;
      const slot = Math.floor(m / ROAM_SLOT);
      const h = hash(`${day}|${slot}|keliling`);
      const seg = Math.floor((m - slot * ROAM_SLOT) / ROAM_VISIT);
      const atDesk = data.agents
        .filter((x) => x.active && !x.owner && map.get(x.id)?.kind === "desk")
        .map((x) => x.id)
        .sort();
      if (h % 100 < ROAM_CHANCE && seg < 1 + ((h >>> 8) % 3) && atDesk.length) {
        const target = deskOf(atDesk[((h >>> 12) + seg) % atDesk.length]);
        if (target) map.set(owner.id, { kind: "visit", desk: target, owner: true });
      }
    }
    return map;
  }, [data.agents, present, gathered, party, meeting, ownerMeet, chatting, ownerBusy, lunch, ownerGoes, minuteKey, day]);
  const mia = useMia({ present: miaPresent, party: party !== null, mainChat, places, agents: data.agents, store });

  const poses = useMemo(() => {
    const map = new Map<string, Pose>();
    for (const a of data.agents) {
      const p = places.get(a.id);
      const s = statuses.get(a.id);
      map.set(a.id, p?.kind === "desk" ? POSE_OF[s?.status ?? "idle"] : p?.kind === "cafe" ? "coffee" : p?.kind === "dance" ? "dance" : "still");
    }
    return map;
  }, [data.agents, places, statuses]);

  const roomOfPlace = (p: Place | undefined): RoomId | null =>
    !p || p.kind === "out"
      ? null
      : p.kind === "desk"
        ? p.desk.room
        : p.kind === "townhall" || p.kind === "stage" || p.kind === "dance"
          ? "townhall"
          : p.kind === "ownerchat"
            ? "owner"
            : p.kind === "cafe"
              ? "kafe"
              : p.kind === "fun"
                ? "hiburan"
              : p.kind === "lobby"
                ? "lobi"
                : "meeting";

  const litRooms = useMemo(() => {
    const set = new Set<RoomId>();
    for (const p of places.values()) {
      const r = roomOfPlace(p);
      if (r) set.add(r);
    }
    return set;
  }, [places]);

  // Sesi per lapangan: tenis di lapangan tenis, padel di lapangan padel.
  const tennisSessions = useMemo(() => data.sessions.filter((s) => s.sport !== "padel"), [data.sessions]);
  const padelSessions = useMemo(() => data.sessions.filter((s) => s.sport === "padel"), [data.sessions]);
  // Mode demo ?main=tenis,padel: sesi terdekat dianggap sedang berlangsung (melihat pemain di lapangan).
  const demoPlay = data.demo ? (demoScenes?.play ?? []) : [];
  const liveOf = (base: OfficeSession | null, list: OfficeSession[]) => {
    const sport = list[0]?.sport === "padel" ? "padel" : "tenis";
    if (demoPlay.includes(sport) && list[0]) return list[0];
    if (!ready) return base;
    const all = [base, ...list].filter(Boolean) as OfficeSession[];
    return all.find((s) => Date.parse(s.startsAt) <= now && Date.parse(s.endsAt) > now) ?? (sim.start ? null : base);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const live = useMemo(() => liveOf(data.liveSession, tennisSessions), [data.liveSession, tennisSessions, minuteKey, ready]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const padelLive = useMemo(() => liveOf(data.padelLiveSession, padelSessions), [data.padelLiveSession, padelSessions, minuteKey, ready]);

  const onRoom = useCallback((id: RoomId) => {
    setFocus((f) => (f === id ? f : id));
    setSelected(null);
  }, []);
  const onSelect = useCallback((id: string) => setSelected(id), []);

  const roomCount = (id: RoomId) => {
    let n = 0;
    for (const p of places.values()) if (roomOfPlace(p) === id) n++;
    if (id === "lobi" && mia.place.kind === "reception") n++;
    if (id === "lapangan" && live) n += 5;
    if (id === "padel" && padelLive) n += 5;
    return n;
  };
  const waitingIn = (id: RoomId) =>
    data.agents.some((a) => a.active && a.room === id && waitsForOwner(statuses.get(a.id)));
  const overtimeIn = (id: RoomId) => [...places.entries()].some(([aid, p]) => roomOfPlace(p) === id && overtimeWhy.has(aid));

  const nextSession = tennisSessions.find((x) => x.id !== live?.id);
  const nextPadel = padelSessions.find((x) => x.id !== padelLive?.id);
  const presentCount = present.size;
  const overtimeCount = overtimeWhy.size;
  const stale = sim.start === null && sim.speed === 1 && data.updatedAt && now - Date.parse(data.updatedAt) > STALE_MS && minutes >= 9 * 60 && minutes < 23 * 60;
  const focusLabel = focus ? ROOMS[focus].label : "Kantor";

  const standing = data.demo ? demoScenes?.stand : undefined;
  const sceneProps: SceneProps = { agents: data.agents, places, poses, focus, store, daylight: dl, litRooms, live: Boolean(live), padelLive: Boolean(padelLive), mia: ready ? mia : null, party: party !== null, standing, onSelect, onRoom };

  return (
    <div className={cx(styles.module, full && styles.moduleFull)}>
      {/* Panel kiri: daftar ruangan */}
      <nav className={styles.rooms} aria-label="Ruangan kantor">
        <p className={styles.roomsTitle}>
          <Building2 size={22} aria-hidden /> Kantor
        </p>
        <RoomButton icon={ROOM_ICON.kantor} label="Kantor" active={!focus} onClick={() => (setFocus(null), setSelected(null))} />
        {ROOM_ORDER.map((id) => (
          <RoomButton
            key={id}
            icon={ROOM_ICON[id]}
            label={ROOMS[id].label}
            count={roomCount(id)}
            dot={waitingIn(id) ? "red" : overtimeIn(id) ? "yellow" : undefined}
            active={focus === id}
            onClick={() => onRoom(id)}
          />
        ))}
      </nav>

      {/* Panel tengah: lantai kantor */}
      <section className={cx(styles.stage, night && styles.stageNight)} aria-label="Lantai kantor">
        <div className={styles.header}>
          <strong>{focusLabel}</strong>
          {night ? (
            <>
              <span>· Malam</span>
              <span>· {wibClock(now)} WIB</span>
              <span>· {overtimeCount} lembur</span>
            </>
          ) : (
            <>
              <span>{data.updatedAt ? `· Diperbarui ${fmtTime(data.updatedAt)} WIB` : "· Belum ada laporan"}</span>
              {sessionExpired && (
                <span className={styles.expired} role="status">
                  · Sesi admin habis — muat ulang halaman untuk status terbaru
                </span>
              )}
              {/* Jumlah baru dihitung setelah jam browser siap — sebelum itu jangan tampilkan "0 karakter". */}
              {ready && <span>· {presentCount} karakter</span>}
            </>
          )}
          {sim.start !== null || sim.speed !== 1 ? <span className={styles.simChip}>Simulasi {wibClock(now)}</span> : null}
        </div>
        <div className={styles.stageTools}>
          <button type="button" className={styles.fullBtn} onClick={() => setLabelsOn(!labels)} aria-pressed={labels} aria-label={labels ? "Sembunyikan nama & tugas pegawai" : "Tampilkan nama & tugas pegawai"} title={labels ? "Sembunyikan nama & tugas pegawai" : "Tampilkan nama & tugas pegawai"}>
            {labels ? <Eye size={18} aria-hidden /> : <EyeOff size={18} aria-hidden />}
          </button>
          <button type="button" className={styles.fullBtn} onClick={toggleFull} aria-pressed={full} aria-label={full ? "Keluar layar penuh" : "Layar penuh"} title={full ? "Keluar layar penuh (Esc)" : "Layar penuh"}>
            {full ? <Minimize2 size={18} aria-hidden /> : <Maximize2 size={18} aria-hidden />}
          </button>
        </div>
        {stale && (
          <p className={styles.stale} role="status">
            <Clock size={14} aria-hidden /> Data belum diperbarui sejak {fmtTime(data.updatedAt!)} WIB
          </p>
        )}
        {data.demo && <p className={styles.demoChip}>Status contoh — routine Claude Duet belum mengirim data</p>}

        <div className={cx(styles.canvasWrap, !focus && styles.overview)}>
          {ready &&
            webgl !== null &&
            (webgl ? (
              <SceneBoundary>
                <Scene {...sceneProps} />
              </SceneBoundary>
            ) : (
              <SceneMessage
                title="Browser ini tidak mendukung tampilan 3D (WebGL 2)."
                detail="Status tim di panel kanan tetap bisa dibaca. Coba Chrome atau Safari terbaru, atau aktifkan akselerasi grafis."
              />
            ))}

          <div className={styles.overlay} aria-hidden={false}>
            {ROOM_ORDER.filter((id) => id !== "lapangan" && id !== "padel").map((id) => {
              const [x, z] = roomLabelPos(id);
              const Icon = ROOM_ICON[id];
              return (
                <div key={id} ref={store.register(`room-${id}`, { kind: "point", x, y: id === "meeting" ? 1.4 : 2.9, z, room: id })} className={styles.anchor}>
                  <button type="button" className={styles.roomLabel} onClick={() => onRoom(id)}>
                    <Icon size={14} aria-hidden />
                    <span>
                      {ROOMS[id].label}
                      {ROOMS[id].soon && <small>Segera</small>}
                    </span>
                  </button>
                </div>
              );
            })}

            {labels && mia.place.kind !== "out" && (
              <div ref={store.register(`name-${MIA.id}`, { kind: "agent", id: MIA.id, dy: 0.15, foot: true })} className={styles.anchorBelow}>
                <button type="button" className={cx(styles.nameLabel, selected === MIA.id && styles.nameSelected)} onClick={() => setSelected(MIA.id)}>
                  {MIA.name} · {MIA.role}
                </button>
              </div>
            )}
            {labels && data.agents.map((a) => {
              const desk = DESKS.find((d) => d.id === a.id);
              if (!a.active) {
                // Label meja kosong hanya saat ruangannya difokus (tampilan seluruh lantai tetap bersih).
                if (!desk || focus !== desk.room) return null;
                return (
                  <div key={a.id} ref={store.register(`ghost-${a.id}`, { kind: "point", x: desk.x, y: 0.2, z: desk.z + 0.9, room: desk.room })} className={styles.anchorBelow}>
                    <button type="button" className={styles.nameLabel} data-ghost="1" onClick={() => setSelected(a.id)}>
                      {a.name} · Belum aktif
                    </button>
                  </div>
                );
              }
              const s = statuses.get(a.id);
              const place = places.get(a.id);
              const inMeeting = place?.kind === "meeting";
              const atDesk = place?.kind === "desk";
              const full = selected === a.id || (focus !== null && focus === roomOfPlace(place));
              return (
                <div key={a.id}>
                  <div ref={store.register(`name-${a.id}`, { kind: "agent", id: a.id, dy: 0.15, foot: true })} className={styles.anchorBelow}>
                    <button type="button" className={cx(styles.nameLabel, selected === a.id && styles.nameSelected)} onClick={() => setSelected(a.id)}>
                      {a.name} · {a.roleShort}
                    </button>
                  </div>
                  <div ref={store.register(`bubble-${a.id}`, { kind: "agent", id: a.id, dy: 0.35 })} className={styles.anchor}>
                    {/* Meeting dengan owner: cukup satu kartu di ruangannya (label per kepala bertumpuk). */}
                    {ownerMeet && (ownerMeet.ids.includes(a.id) || a.id === ownerMeet.ownerId) && (inMeeting || place?.kind === "townhall" || place?.kind === "stage") ? null : place?.kind === "ownerchat" ? (
                      <span className={styles.chip} data-tone="meeting">
                        <MessageCircle size={11} aria-hidden /> Ngobrol sama owner
                      </span>
                    ) : inMeeting ? (
                      <span className={styles.chip} data-tone="meeting">
                        Lagi meeting
                      </span>
                    ) : place?.kind === "cafe" || place?.kind === "lobby" || place?.kind === "fun" ? (
                      full ? (
                        <span className={styles.chip} data-tone="break">
                          {place.kind === "fun" ? <Gamepad2 size={11} aria-hidden /> : <Coffee size={11} aria-hidden />} {breakLabel(place)}
                        </span>
                      ) : null
                    ) : atDesk && s ? (
                      full ? (
                        <Bubble agent={a} status={s} overtime={overtimeWhy.get(a.id)} />
                      ) : overtimeWhy.get(a.id) === "waiting" ? (
                        <span className={styles.chip} data-tone="waiting">
                          <Moon size={11} aria-hidden /> Lembur · nunggu kamu
                        </span>
                      ) : s.status === "waiting" || s.status === "review" ? (
                        <span className={styles.chip} data-tone={s.status}>
                          {STATUS_LABEL[s.status]}
                        </span>
                      ) : null
                    ) : null}
                  </div>
                </div>
              );
            })}

            <div ref={store.register("court", { kind: "point", x: 23.5, y: 3.2, z: -9, room: "lapangan" })} className={styles.anchor}>
              <button type="button" className={cx(styles.courtCard, live && styles.courtLive)} onClick={() => onRoom("lapangan")}>
                {live ? (
                  <>
                    <span className={styles.liveDot} aria-hidden /> Sedang berlangsung · {live.title} · selesai {fmtTime(live.endsAt)}
                  </>
                ) : nextSession ? (
                  <>Sesi terdekat · {fmtWhen(nextSession.startsAt)}</>
                ) : (
                  <>Lapangan · belum ada sesi</>
                )}
              </button>
            </div>

            <div ref={store.register("padel-court", { kind: "point", x: PADEL.cx, y: 3.4, z: PADEL.z0 - 1, room: "padel" })} className={styles.anchor}>
              <button type="button" className={cx(styles.courtCard, styles.padelCard, padelLive && styles.courtLive)} onClick={() => onRoom("padel")}>
                {padelLive ? (
                  <>
                    <span className={styles.liveDot} aria-hidden /> Padel berlangsung · {padelLive.title} · selesai {fmtTime(padelLive.endsAt)}
                  </>
                ) : nextPadel ? (
                  <>Padel terdekat · {fmtWhen(nextPadel.startsAt)}</>
                ) : (
                  <>Padel · belum ada sesi</>
                )}
              </button>
            </div>

            {ownerMeet && (
              <div
                ref={store.register(
                  "owner-meeting",
                  ownerMeet.big
                    ? { kind: "point", x: TOWNHALL_STAGE[0], y: 3.2, z: TOWNHALL_STAGE[1] + 1, room: "townhall" }
                    : { kind: "point", x: MEETING_CENTER[0], y: 3.4, z: MEETING_CENTER[1], room: "meeting" },
                )}
                className={styles.anchor}
              >
                <button type="button" className={styles.meetingCard} onClick={() => onRoom(ownerMeet.big ? "townhall" : "meeting")}>
                  <Users size={14} aria-hidden /> Meeting dengan owner
                  {ownerMeet.topic && <small>{ownerMeet.topic}</small>}
                </button>
              </div>
            )}

            {focus === "townhall" && !gathered && !ownerMeet && party === null && (
              <div ref={store.register("gather", { kind: "point", x: TOWNHALL_STAGE[0], y: 3.9, z: TOWNHALL_STAGE[1] + 1, room: "townhall" })} className={styles.anchor}>
                <div className={styles.gatherActions}>
                  <button type="button" className={styles.gatherButton} onClick={() => setGathered(true)} disabled={present.size === 0}>
                    <Presentation size={16} aria-hidden /> {present.size ? "Kumpul di town hall" : "Kantor sedang kosong"}
                  </button>
                  {present.size > 0 && (
                    <button type="button" className={cx(styles.gatherButton, styles.partyButton)} onClick={() => setParty(Math.random())}>
                      <Music size={16} aria-hidden /> Dance party
                    </button>
                  )}
                </div>
              </div>
            )}
            {party !== null && (
              <div ref={store.register("party", { kind: "point", x: TOWNHALL_STAGE[0], y: 3.9, z: TOWNHALL_STAGE[1] + 1, room: "townhall" })} className={styles.anchor}>
                <button type="button" className={cx(styles.gatherButton, styles.partyButton)} onClick={() => setParty(null)}>
                  <Music size={16} aria-hidden /> Dance party · selesai
                </button>
              </div>
            )}
          </div>

          {briefOpen && (
            <BriefBox
              mainChannelUrl={data.mainChannelUrl}
              onClose={() => {
                setBriefOpen(false);
                setGathered(false);
              }}
            />
          )}
        </div>
      </section>

      {/* Panel kanan: Inspector */}
      <aside className={cx(styles.inspector, selected && styles.inspectorOpen)} aria-label="Inspector">
        {selected && (
          <button type="button" className={styles.closeInspector} onClick={() => setSelected(null)} aria-label="Tutup">
            <X size={18} />
          </button>
        )}
        <Inspector
          data={data}
          selected={selected}
          focus={focus}
          statuses={statuses}
          agentById={agentById}
          places={places}
          live={live ?? null}
          padelLive={padelLive ?? null}
          present={present}
          night={night}
          overtimeWhy={overtimeWhy}
          minutes={minutes}
          onSelect={setSelected}
          chatting={chatting}
          ownerMeet={ownerMeet}
          mia={mia}
          miaPresent={miaPresent}
        />
      </aside>
    </div>
  );
}

function roomLabelPos(id: RoomId): [number, number] {
  const r = ROOMS[id].rect;
  const [cx] = rectCenter(r);
  if (id === "meeting") return [cx - 0.4, r.z1 - 0.2];
  if (id === "townhall") return [cx, r.z0 + 0.4];
  if (id === "operasional") return [cx, r.z0 + 1.6];
  return [cx, r.z0 + 0.5];
}

function RoomButton({ icon: Icon, label, count, dot, active, onClick }: { icon: LucideIcon; label: string; count?: number; dot?: "red" | "yellow"; active: boolean; onClick: () => void }) {
  return (
    <button type="button" className={cx(styles.roomButton, active && styles.roomActive)} onClick={onClick} aria-current={active ? "true" : undefined}>
      <span className={styles.roomIcon}>
        <Icon size={18} aria-hidden />
      </span>
      <span className={styles.roomName}>{label}</span>
      {count !== undefined && count > 0 && <span className={styles.roomCount}>{count}</span>}
      {dot && <span className={styles.dot} data-tone={dot} aria-label={dot === "red" ? "Ada yang nunggu kamu" : "Ada yang lembur"} />}
    </button>
  );
}

function ChannelButton({ agent, small }: { agent: OfficeAgent; small?: boolean }) {
  if (!agent.channels.length) return null;
  return agent.channelUrl ? (
    <a className={cx(styles.channelButton, small && styles.channelSmall)} href={agent.channelUrl} target="_blank" rel="noopener noreferrer">
      Buka channel <ExternalLink size={13} aria-hidden />
    </a>
  ) : (
    <span className={cx(styles.channelButton, styles.channelDisabled, small && styles.channelSmall)} title="Link channel belum diisi (kolom channel_url di office_agents)">
      Buka channel
    </span>
  );
}

function Bubble({ agent, status, overtime }: { agent: OfficeAgent; status: OfficeAgentStatus; overtime?: OvertimeReason }) {
  const Icon = STATUS_ICON[status.status];
  return (
    <div className={styles.bubble} data-tone={status.status}>
      <span className={styles.bubbleLabel}>
        <Icon size={11} aria-hidden /> {STATUS_LABEL[status.status]}
      </span>
      {/* Teks dari AI = data: dirender sebagai teks biasa (di-escape React), tidak pernah sebagai HTML. */}
      <span className={styles.bubbleText}>{status.bubble}</span>
      {overtime === "waiting" && (
        <span className={styles.bubbleOvertime}>
          <Moon size={11} aria-hidden /> Lembur sampai kamu jawab
        </span>
      )}
      {status.status === "waiting" && <ChannelButton agent={agent} small />}
    </div>
  );
}

function Avatar({ agent, size = 88 }: { agent: Pick<OfficeAgent, "look" | "owner">; size?: number }) {
  const { look } = agent;
  return (
    <span className={styles.avatar} style={{ width: size, height: size, ["--skin" as string]: look.skin, ["--hair" as string]: look.hair, ["--shirt" as string]: look.shirt }}>
      {look.avatar ? (
        // eslint-disable-next-line @next/next/no-img-element -- gambar kecil statis, tidak perlu next/image
        <img className={styles.avatarPhoto} src={look.avatar} alt="" width={size} height={size} />
      ) : (
        <>
          <span className={styles.avatarShirt} />
          <span className={styles.avatarFace}>
            <span className={styles.avatarHair} data-style={look.hairStyle} />
            <span className={styles.avatarEyes} />
          </span>
        </>
      )}
      {agent.owner && (
        <span className={styles.avatarBadge}>
          <Crown size={12} aria-hidden />
        </span>
      )}
    </span>
  );
}

type InspectorProps = {
  data: OfficeData;
  selected: string | null;
  focus: RoomId | null;
  statuses: Map<string, OfficeAgentStatus>;
  agentById: Map<string, OfficeAgent>;
  places: Map<string, Place>;
  live: OfficeSession | null;
  padelLive: OfficeSession | null;
  present: Set<string>;
  night: boolean;
  overtimeWhy: Map<string, OvertimeReason>;
  minutes: number;
  onSelect: (id: string) => void;
  chatting: Set<string>;
  ownerMeet: ActiveMeeting | null;
  mia: MiaState;
  miaPresent: boolean;
};

const FUN_LABEL = { game: "Main PS", tv: "Nonton Netflix", massage: "Kursi pijat" } as const;

function breakLabel(place: Place) {
  if (place.kind === "fun") return FUN_LABEL[funActivity(place.seat)];
  return place.kind === "cafe" ? "Istirahat ngopi" : "Ngobrol santai";
}

/** Keterangan pegawai yang tidak ada di kantor: disuruh pulang, belum datang, atau sudah pulang. */
const awayText = (s: OfficeAgentStatus | undefined, minutes: number) => (s?.status === "off" ? STATUS_LABEL.off : minutes < 12 * 60 ? "Belum datang" : STATUS_LABEL.away);

function locationText(agent: OfficeAgent, place: Place | undefined, minutes: number, s: OfficeAgentStatus | undefined, nameOf: (id: string) => string = (id) => id) {
  if (!agent.active) return `${ROOMS[agent.room].label} · meja kosong`;
  if (!place || place.kind === "out") return awayText(s, minutes);
  if (place.kind === "meeting") return "Pojok meeting kecil";
  if (place.kind === "townhall") return "Town hall";
  if (place.kind === "stage") return "Town hall · bicara di depan panggung";
  if (place.kind === "dance") return "Town hall · dance party";
  if (place.kind === "ownerchat") return "Ruang owner · di meja owner";
  if (place.kind === "cafe") return "Coffee shop · istirahat siang";
  if (place.kind === "lobby") return "Lobi · ngobrol, istirahat siang";
  if (place.kind === "fun") return `Entertainment · ${FUN_LABEL[funActivity(place.seat)].toLowerCase()}`;
  if (place.kind === "desk") return ROOMS[place.desk.room].label;
  if (place.kind === "visit") return `${ROOMS[place.desk.room].label} · mampir ke meja ${nameOf(place.desk.id)}`;
  return ROOMS[agent.room].label; // tempat khusus Mia (tidak dipakai pegawai)
}

type Activity = "chat" | "meeting";
const ACTIVITY_LABEL: Record<Activity, string> = { chat: "Ngobrol sama owner", meeting: "Meeting dengan owner" };

function activityLabels(chatting: Set<string>, ownerMeet: ActiveMeeting | null) {
  const m = new Map<string, Activity>();
  chatting.forEach((id) => m.set(id, "chat"));
  ownerMeet?.ids.forEach((id) => m.set(id, "meeting"));
  if (ownerMeet?.ownerId) m.set(ownerMeet.ownerId, "meeting");
  return m;
}

/** Kotak "Meeting dengan owner": peserta, topik, ruangan. */
function MeetingNote({ meet, agentById }: { meet: ActiveMeeting; agentById: Map<string, OfficeAgent> }) {
  const names = meet.ids.map((id) => agentById.get(id)?.name ?? id);
  return (
    <div className={styles.activityNote}>
      <p>
        <Users size={14} aria-hidden /> <strong>Meeting dengan owner</strong>
      </p>
      {meet.topic && <p>{meet.topic}</p>}
      <p>
        Peserta: owner, {names.join(", ")} · {meet.big ? `town hall (lebih dari ${SMALL_MEETING_MAX} karakter)` : "ruang meeting kecil"}
      </p>
    </div>
  );
}

function Inspector({ data, selected, focus, statuses, agentById, places, live, padelLive, present, night, overtimeWhy, minutes, onSelect, chatting, ownerMeet, mia, miaPresent }: InspectorProps) {
  const activity = activityLabels(chatting, ownerMeet);
  if (selected === MIA.id) {
    const state = !miaPresent ? (minutes < MIA.arrive ? "Belum datang" : "Pulang") : "Di kantor";
    return (
      <div className={styles.card}>
        <div className={styles.profile}>
          <Avatar agent={MIA} />
          <h2 className={styles.profileName}>
            {MIA.name} · {MIA.role}
          </h2>
          <p className={styles.muted}>Resepsionis kantor · bukan pegawai AI</p>
        </div>
        <div className={styles.nowCard} data-tone={miaPresent ? "idle" : "off"}>
          <div className={styles.nowHead}>
            <span className={styles.statusTag} data-tone={miaPresent ? "idle" : "away"}>
              {state}
            </span>
          </div>
          <p className={styles.nowTask}>{miaActivity(mia, miaPresent, minutes)}</p>
        </div>
        <section className={styles.section}>
          <h3>Peran</h3>
          <ul className={styles.duties}>
            <li>Jaga meja resepsionis di lobi</li>
            <li>Sesekali keliling kantor menghampiri meja pegawai</li>
            <li>Istirahat siang ikut ngobrol di lobi</li>
            <li>Menemani owner saat ngobrol di channel Everything</li>
            <li>Catwalk di town hall saat dance party</li>
          </ul>
        </section>
        <dl className={styles.facts}>
          <div>
            <dt>
              <Clock size={14} aria-hidden /> Jam kerja
            </dt>
            <dd>
              {fmtMinutes(MIA.arrive)}–{fmtMinutes(MIA.leave)} WIB
            </dd>
          </div>
          <div>
            <dt>
              <MapPin size={14} aria-hidden /> Lokasi
            </dt>
            <dd>{miaLocation(mia, miaPresent)}</dd>
          </div>
        </dl>
      </div>
    );
  }

  const agent = selected ? agentById.get(selected) : null;
  if (agent) {
    const s = statuses.get(agent.id);
    const log = data.log.filter((l) => l.agentId === agent.id).slice(0, 8);
    const away = agent.active && !present.has(agent.id);
    return (
      <div className={styles.card}>
        <div className={styles.profile}>
          <Avatar agent={agent} />
          <h2 className={styles.profileName}>
            {agent.name} · {agent.roleShort}
          </h2>
          <p className={styles.muted}>{agent.role}</p>
        </div>
        {!agent.active && (
          <p className={styles.statusPill} data-tone="inactive">
            Belum aktif — belum punya channel
          </p>
        )}
        {activity.get(agent.id) === "meeting" && ownerMeet && <MeetingNote meet={ownerMeet} agentById={agentById} />}
        {activity.get(agent.id) === "chat" && (
          <div className={styles.activityNote}>
            <p>
              <MessageCircle size={14} aria-hidden /> <strong>Ngobrol sama owner</strong>
            </p>
            <p>
              Owner sedang mengobrol dengan {agent.name} di channel {agent.channels[0] ? `#${agent.channels[0]}` : "-nya"}
              {s?.ownerChatAt ? ` · diperbarui ${fmtTime(s.ownerChatAt)} WIB` : ""}. Kembali ke meja setelah obrolan selesai.
            </p>
          </div>
        )}
        {overtimeWhy.get(agent.id) === "waiting" && s && (
          <div className={styles.overtimeNote}>
            <p>
              <Moon size={14} aria-hidden /> <strong>Lembur — nunggu kamu</strong>
            </p>
            <p>
              Masih ada tugas yang menunggu jawabanmu{s.summary[0] ? `: ${s.summary[0]}` : ""}. Pulang begitu tugasnya dijawab, paling lambat 03.00 WIB.
            </p>
          </div>
        )}
        {overtimeWhy.get(agent.id) === "activity" && s && (
          <p className={styles.statusPill} data-tone="overtime">
            <Moon size={14} aria-hidden /> Lembur{s.overtimeSince ? ` sejak ${fmtTime(s.overtimeSince)}` : ""}
          </p>
        )}
        {agent.active && <NowCard status={s} away={away} beforeWork={minutes < 12 * 60} arrive={scheduledArrival(agent)} owner={agent.owner} />}
        {s && s.summary.length > 0 && <TaskList status={s} />}
        <Duties agent={agent} />
        {log.length > 0 && <History log={log} today={data.generatedAt} />}
        <dl className={styles.facts}>
          {agent.channels.length > 0 && (
            <div>
              <dt>Channel</dt>
              <dd>{agent.channels.map((c) => `#${c}`).join(", ")}</dd>
            </div>
          )}
          <div>
            <dt>
              <MapPin size={14} aria-hidden /> Lokasi
            </dt>
            <dd>
              {locationText(agent, places.get(agent.id), minutes, s, (id) => agentById.get(id)?.name ?? id)}
              {away && s?.status === "waiting" ? " · tugasnya tetap menunggu jawabanmu" : ""}
            </dd>
          </div>
        </dl>
        <ChannelButton agent={agent} />
      </div>
    );
  }

  if (focus === "lapangan" || focus === "padel") {
    const padel = focus === "padel";
    const cur = padel ? padelLive : live;
    const [next, ...later] = data.sessions.filter((x) => (x.sport === "padel") === padel && x.id !== cur?.id);
    return (
      <div className={styles.card}>
        <h2 className={styles.profileName}>{padel ? "Lapangan padel" : "Lapangan tenis"}</h2>
        {cur && (
          <div className={styles.session} data-live="1">
            <span className={styles.sessionTag}>Sedang berlangsung</span>
            <strong>{cur.title}</strong>
            <span>
              {fmtTime(cur.startsAt)}–{fmtTime(cur.endsAt)} WIB · {cur.venueName}
            </span>
            <span>{cur.booked} partisipan</span>
          </div>
        )}
        {next ? (
          <>
            <h3 className={styles.sectionTitle}>Sesi terdekat</h3>
            <SessionCard s={next} />
            {later.length > 0 && <h3 className={styles.sectionTitle}>Berikutnya</h3>}
            {later.map((s) => (
              <SessionCard key={s.id} s={s} />
            ))}
          </>
        ) : (
          <p className={styles.muted}>{padel ? "Belum ada sesi padel terjadwal." : "Belum ada sesi tenis terjadwal."}</p>
        )}
      </div>
    );
  }

  const roomNow = (a: OfficeAgent) => {
    const p = places.get(a.id);
    if (p?.kind === "cafe") return "kafe";
    if (p?.kind === "fun") return "hiburan";
    if (p?.kind === "lobby") return "lobi";
    return p?.kind === "townhall" || p?.kind === "stage" || p?.kind === "dance" ? "townhall" : p?.kind === "meeting" ? "meeting" : p?.kind === "ownerchat" ? "owner" : null;
  };
  // Ruangan difokus: pemilik meja di ruangan itu + yang sedang berada di sana (town hall / meeting / istirahat).
  const list = data.agents.filter((a) => (focus ? a.room === focus || roomNow(a) === focus : a.active));
  if (focus) {
    return (
      <div className={styles.card}>
        <h2 className={styles.profileName}>{ROOMS[focus].label}</h2>
        {ROOMS[focus].soon && <p className={styles.muted}>Segera — tim ruangan ini menyusul di tahap berikutnya.</p>}
        {focus === "townhall" && <p className={styles.muted}>Klik “Kumpul di town hall” di atas panggung untuk mengumpulkan semua tim dan menulis brief.</p>}
        {ownerMeet && focus === (ownerMeet.big ? "townhall" : "meeting") && <MeetingNote meet={ownerMeet} agentById={agentById} />}
        {focus === "meeting" && <p className={styles.muted}>Pegawai dari tim berbeda duduk di sini saat berkoordinasi, lalu kembali ke mejanya. Muat owner + {SMALL_MEETING_MAX} karakter.</p>}
        {focus === "lobi" && <p className={styles.muted}>Pegawai datang satu per satu sebelum 09.00 WIB dan pulang mulai 18.00 WIB lewat lobi. Saat istirahat siang sebagian ngobrol di sini.</p>}
        {focus === "kafe" && <p className={styles.muted}>Istirahat siang 12.00–13.00 WIB: yang tidak sedang kerja ngopi di sini, santai di entertainment room atau ngobrol di lobi, diacak tiap hari. Yang masih kerja tetap di mejanya.</p>}
        {focus === "hiburan" && <p className={styles.muted}>Main PS, nonton Netflix atau kursi pijat saat istirahat siang 12.00–13.00 WIB. TV menyala hanya kalau ada orang di ruangan.</p>}
        <RoomSummary agents={list} statuses={statuses} present={present} />
        <AgentList agents={list} statuses={statuses} present={present} minutes={minutes} onSelect={onSelect} activity={activity} />
      </div>
    );
  }

  // Bawaan: kartu owner + siapa yang menunggu kamu.
  const owner = data.agents.find((a) => a.owner);
  // Sama dengan aturan lembur: status waiting ATAU masih ada tugas yang menunggu owner.
  const waiting = data.agents.filter((a) => a.active && waitsForOwner(statuses.get(a.id)));
  const totalWaiting = waiting.reduce((n, a) => n + (statuses.get(a.id)?.counts.waiting || 1), 0);
  const ownerStatus = owner ? statuses.get(owner.id) : undefined;
  return (
    <div className={styles.card}>
      {owner && (
        <div className={styles.profile}>
          <Avatar agent={owner} />
          <h2 className={styles.profileName}>
            {owner.name} · {owner.roleShort}
          </h2>
        </div>
      )}
      {night && ownerStatus?.overtime && owner && present.has(owner.id) ? (
        <p className={styles.statusPill} data-tone="overtime">
          Lembur{ownerStatus.overtimeSince ? ` sejak ${fmtTime(ownerStatus.overtimeSince)}` : ""}
        </p>
      ) : (
        <p className={styles.statusPill} data-tone={totalWaiting ? "waiting" : "idle"}>
          Nunggu kamu: {totalWaiting}
        </p>
      )}
      <dl className={styles.facts}>
        <div>
          <dt>Role</dt>
          <dd>Owner</dd>
        </div>
        <div>
          <dt>
            <MapPin size={14} aria-hidden /> Lokasi
          </dt>
          <dd>{owner ? locationText(owner, places.get(owner.id), minutes, statuses.get(owner.id), (id) => agentById.get(id)?.name ?? id) : "Ruang owner"}</dd>
        </div>
      </dl>
      <section className={styles.section}>
        {ownerMeet && <MeetingNote meet={ownerMeet} agentById={agentById} />}
        <h3>Tim hari ini</h3>
        <RoomSummary agents={list.filter((a) => !a.owner)} statuses={statuses} present={present} />
        <AgentList agents={list.filter((a) => !a.owner)} statuses={statuses} present={present} minutes={minutes} onSelect={onSelect} activity={activity} />
        <MiaRow mia={mia} present={miaPresent} minutes={minutes} onSelect={onSelect} />
      </section>
    </div>
  );
}

/** Teks tugas tanpa awalan label status ("Nunggu kamu: x" → "x"). */
function taskText(bubble: string, status: AgentStatus) {
  const prefix = `${STATUS_LABEL[status]}:`;
  const t = bubble.toLowerCase().startsWith(prefix.toLowerCase()) ? bubble.slice(prefix.length).trim() : bubble;
  return t ? t[0].toUpperCase() + t.slice(1) : bubble;
}

const COUNT_LABEL: [keyof OfficeAgentStatus["counts"], string][] = [
  ["waiting", "nunggu kamu"],
  ["review", "siap dicek"],
  ["blocked", "terhambat"],
  ["working", "dikerjakan"],
];

function CountChips({ counts }: { counts: OfficeAgentStatus["counts"] }) {
  const items = COUNT_LABEL.filter(([k]) => counts[k] > 0);
  if (!items.length) return null;
  return (
    <ul className={styles.countChips}>
      {items.map(([k, label]) => (
        <li key={k} data-tone={k}>
          <strong>{counts[k]}</strong> {label}
        </li>
      ))}
    </ul>
  );
}

/** Peran tetap karakter: tugas rutin terjadwal + lingkup tanggung jawab. */
function Duties({ agent }: { agent: OfficeAgent }) {
  if (!agent.routine?.length && !agent.duties?.length) return null;
  return (
    <section className={styles.section}>
      <h3>Peran</h3>
      {agent.routine?.map((r) => (
        <p key={r.at + r.task} className={styles.routine}>
          <Clock size={14} aria-hidden />
          <span>
            <strong>Tiap hari {r.at.replace(":", ".")} WIB</strong> — {r.task}
          </span>
        </p>
      ))}
      {scheduledArrival(agent) !== null && scheduledArrival(agent)! < 9 * 60 && <p className={styles.muted}>Datang ke kantor sekitar {fmtMinutes(scheduledArrival(agent)!)} WIB, sebelum jadwal pertamanya.</p>}
      {agent.duties && agent.duties.length > 0 && (
        <ul className={styles.duties}>
          {agent.duties.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Kartu "Sekarang": status + tugas utama + jumlah tugas + waktu update. */
function NowCard({ status: s, away, beforeWork, arrive, owner }: { status: OfficeAgentStatus | undefined; away: boolean; beforeWork: boolean; arrive: number | null; owner?: boolean }) {
  if (!s) {
    return (
      <div className={styles.nowCard} data-tone="idle">
        <p className={styles.muted}>Belum ada laporan dari channel.</p>
      </div>
    );
  }
  return (
    <div className={styles.nowCard} data-tone={s.status}>
      <div className={styles.nowHead}>
        <span className={styles.statusTag} data-tone={s.status}>
          {STATUS_LABEL[s.status]}
        </span>
        <small>Diperbarui {fmtTime(s.updatedAt)} WIB</small>
      </div>
      <p className={styles.nowTask}>{taskText(s.bubble, s.status)}</p>
      <CountChips counts={s.counts} />
      {s.meeting && (
        <p className={styles.nowNote}>
          <Users size={13} aria-hidden /> Meeting: {s.meeting.reason}
        </p>
      )}
      {away && <p className={styles.nowNote}>{owner ? "Belum di kantor — datang saat Slay Admin dibuka" : s.status === "off" ? "Pulang — datang lagi besok pagi" : beforeWork ? `Belum datang — sampai kantor sekitar ${arrive !== null && arrive < 9 * 60 ? fmtMinutes(arrive) : "08.30"} WIB` : "Sudah pulang — lanjut besok pagi"}</p>}
    </div>
  );
}

/** Daftar tugas: baris ringkasan diberi label sesuai urutan jumlah (nunggu → dicek → terhambat → dikerjakan). */
function TaskList({ status: s }: { status: OfficeAgentStatus }) {
  const tones: (keyof OfficeAgentStatus["counts"])[] = [];
  for (const [k] of COUNT_LABEL) for (let i = 0; i < s.counts[k]; i++) tones.push(k);
  return (
    <section className={styles.section}>
      <h3>Daftar tugas</h3>
      <ul className={styles.taskList}>
        {s.summary.map((line, i) => {
          const tone = tones[i] ?? "working";
          return (
            <li key={line} data-tone={tone}>
              <span className={styles.taskLabel}>{COUNT_LABEL.find(([k]) => k === tone)![1]}</span>
              <span>{line}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function dayLabel(iso: string, today: string) {
  const key = (x: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(x));
  const t = new Date(key(today)).getTime();
  const d = new Date(key(iso)).getTime();
  const diff = Math.round((t - d) / 86_400_000);
  return diff === 0 ? "Hari ini" : diff === 1 ? "Kemarin" : fmtDay(iso);
}

/** Riwayat status, dikelompokkan per hari. */
function History({ log, today }: { log: { at: string; status: AgentStatus; bubble: string }[]; today: string }) {
  const groups: { day: string; items: typeof log }[] = [];
  for (const l of log) {
    const day = dayLabel(l.at, today);
    const g = groups[groups.length - 1];
    if (g && g.day === day) g.items.push(l);
    else groups.push({ day, items: [l] });
  }
  return (
    <section className={styles.section}>
      <h3>Riwayat</h3>
      {groups.map((g) => (
        <div key={g.day} className={styles.historyDay}>
          <span className={styles.historyDayLabel}>{g.day}</span>
          <ol className={styles.timeline}>
            {g.items.map((l) => (
              <li key={`${l.at}${l.bubble}`}>
                <span className={styles.timelineTime}>{fmtTime(l.at)}</span>
                <span className={styles.timelineDot} data-tone={l.status} />
                <span>
                  <strong>{taskText(l.bubble, l.status)}</strong>
                  <small>{STATUS_LABEL[l.status]}</small>
                </span>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}

/** Ringkasan satu baris untuk ruangan / tim: berapa yang kerja, nunggu kamu, dst. */
function RoomSummary({ agents, statuses, present }: { agents: OfficeAgent[]; statuses: Map<string, OfficeAgentStatus>; present: Set<string> }) {
  const here = agents.filter((a) => a.active && present.has(a.id));
  if (!here.length) return null;
  const order = STATUS_ORDER;
  const n = new Map<AgentStatus, number>();
  for (const a of here) {
    const st = statuses.get(a.id)?.status ?? "idle";
    n.set(st, (n.get(st) ?? 0) + 1);
  }
  return (
    <ul className={styles.roomSummary}>
      {order
        .filter((k) => n.get(k))
        .map((k) => (
          <li key={k} data-tone={k}>
            <strong>{n.get(k)}</strong> {STATUS_LABEL[k].toLowerCase()}
          </li>
        ))}
    </ul>
  );
}

function AgentList({
  agents,
  statuses,
  present,
  minutes,
  onSelect,
  activity,
}: {
  agents: OfficeAgent[];
  statuses: Map<string, OfficeAgentStatus>;
  present: Set<string>;
  minutes: number;
  onSelect: (id: string) => void;
  activity?: Map<string, Activity>;
}) {
  if (!agents.length) return <p className={styles.muted}>Belum ada pegawai di ruangan ini.</p>;
  const rank = (a: OfficeAgent) => (!a.active ? 9 : !present.has(a.id) ? 8 : STATUS_ORDER.indexOf(statuses.get(a.id)?.status ?? "idle"));
  const sorted = [...agents].sort((x, y) => rank(x) - rank(y));
  return (
    <ul className={styles.agentList}>
      {sorted.map((a) => {
        const s = statuses.get(a.id);
        const here = a.active && present.has(a.id);
        const tone = !a.active ? "inactive" : !here ? "away" : (s?.status ?? "idle");
        const more = s ? s.summary.length - 1 : 0;
        return (
          <li key={a.id}>
            <button type="button" onClick={() => onSelect(a.id)} data-dim={here ? undefined : "1"}>
              <Avatar agent={a} size={32} />
              <span className={styles.agentListText}>
                <span className={styles.agentListHead}>
                  <strong>
                    {a.name} · {a.roleShort}
                  </strong>
                  <span className={styles.statusTag} data-tone={tone}>
                    {!a.active ? STATUS_LABEL.inactive : !here ? awayText(s, minutes) : STATUS_LABEL[s?.status ?? "idle"]}
                  </span>
                </span>
                {activity?.get(a.id) && (
                  <span className={styles.activityTag}>
                    {activity.get(a.id) === "chat" ? <MessageCircle size={11} aria-hidden /> : <Users size={11} aria-hidden />} {ACTIVITY_LABEL[activity.get(a.id)!]}
                  </span>
                )}
                {a.active && s && <span className={styles.agentTask}>{taskText(s.bubble, s.status)}</span>}
                {a.active && s && (
                  <small>
                    {more > 0 ? `+${more} tugas lain · ` : ""}
                    {fmtTime(s.updatedAt)} WIB
                  </small>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Apa yang sedang dilakukan Mia (resepsionis), untuk daftar tim & profilnya. */
function miaActivity(mia: MiaState, present: boolean, minutes: number) {
  if (!present) return minutes < MIA.arrive ? "Datang jam 06.00" : "Sudah pulang";
  switch (mia.place.kind) {
    case "out":
      return "Baru datang";
    case "reception":
      return mia.place.spot === "seat" ? "Duduk di meja resepsionis" : "Jaga meja resepsionis";
    case "mingle":
      return "Ngobrol di lobi";
    case "visit":
      if (mia.place.owner) return "Menemani owner ngobrol di Everything";
      return mia.pose === "confused" ? "Menghampiri meja pegawai" : "Keliling kantor";
    case "ownerchat":
      return "Ngobrol sama owner";
    case "runway":
      return "Dance party di town hall";
    default:
      return "Keliling kantor";
  }
}

function miaLocation(mia: MiaState, present: boolean) {
  if (!present || mia.place.kind === "out") return "Tidak di kantor";
  switch (mia.place.kind) {
    case "reception":
    case "mingle":
      return "Lobi";
    case "runway":
      return "Town hall";
    case "ownerchat":
      return "Ruang owner";
    case "visit":
      return mia.place.owner ? "Ruang owner" : "Keliling kantor";
    default:
      return "Keliling kantor";
  }
}

/** Mia di daftar tim: bukan pegawai AI, jadi tanpa status kerja & tugas. */
function MiaRow({ mia, present, minutes, onSelect }: { mia: MiaState; present: boolean; minutes: number; onSelect: (id: string) => void }) {
  return (
    <ul className={styles.agentList}>
      <li>
        <button type="button" onClick={() => onSelect(MIA.id)} data-dim={present ? undefined : "1"}>
          <Avatar agent={MIA} size={32} />
          <span className={styles.agentListText}>
            <span className={styles.agentListHead}>
              <strong>
                {MIA.name} · {MIA.role}
              </strong>
              <span className={styles.statusTag} data-tone={present ? "idle" : "away"}>
                {present ? "Di kantor" : minutes < MIA.arrive ? "Belum datang" : "Pulang"}
              </span>
            </span>
            <span className={styles.agentTask}>{miaActivity(mia, present, minutes)}</span>
            <small>Bukan pegawai AI · 06.00–18.00</small>
          </span>
        </button>
      </li>
    </ul>
  );
}

function SessionCard({ s }: { s: OfficeSession }) {
  const left = Math.max(0, s.capacity - s.booked);
  return (
    <div className={styles.session}>
      <strong>{s.title}</strong>
      <span>{fmtWhen(s.startsAt)}</span>
      <span>{s.venueName}</span>
      <span>{left > 0 ? `Sisa kuota ${left} dari ${s.capacity}` : "Kuota penuh"}</span>
    </div>
  );
}

function BriefBox({ mainChannelUrl, onClose }: { mainChannelUrl: string | null; onClose: () => void }) {
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const send = async () => {
    await navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopied(true);
    if (mainChannelUrl) window.open(mainChannelUrl, "_blank", "noopener,noreferrer");
  };
  return (
    <div className={styles.briefBackdrop}>
      <div className={styles.brief} role="dialog" aria-modal="true" aria-labelledby="brief-title">
        <h2 id="brief-title">Brief ke semua tim</h2>
        <p className={styles.muted}>
          Brief disalin, lalu tempel dan kirim di channel utama Claude Duet. Claude di sana meneruskannya ke tiap channel tim. Brief tidak disimpan di
          slayclub.id.
        </p>
        <textarea value={text} onChange={(e) => (setText(e.target.value), setCopied(false))} rows={6} placeholder="Tulis brief untuk semua tim…" autoFocus />
        <div className={styles.briefActions}>
          <button type="button" className={styles.secondary} onClick={onClose}>
            Tutup
          </button>
          <button type="button" className={styles.primary} onClick={send} disabled={!text.trim()}>
            {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
            {copied ? "Tersalin" : mainChannelUrl ? "Salin & buka channel utama" : "Salin brief"}
          </button>
        </div>
        {copied && !mainChannelUrl && <p className={styles.muted}>Link channel utama belum diisi (office_settings.main_channel_url) — buka channel utama secara manual.</p>}
      </div>
    </div>
  );
}
