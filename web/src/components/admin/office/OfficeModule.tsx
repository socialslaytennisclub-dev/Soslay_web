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
  DoorOpen,
  ExternalLink,
  Hourglass,
  LandPlot,
  MapPin,
  Moon,
  Package,
  Presentation,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import dynamic from "next/dynamic";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cx } from "@/lib/cx";
import { STATUS_LABEL, type AgentStatus, type OfficeAgent, type OfficeAgentStatus, type OfficeData, type OfficeSession, type RoomId } from "@/lib/office/types";
import type { Pose } from "./Chibi";
import { DESKS, ROOMS, ROOM_ORDER, TOWNHALL_STAGE, rectCenter, type Place } from "./layout";
import { daylight, presentAgents, receptionistPresent, wibClock, wibMinutes, WORK_END } from "./schedule";
import { createStore } from "./store";
import type { SceneProps } from "./OfficeScene";
import styles from "./Office.module.css";

const OfficeScene = dynamic(() => import("./OfficeScene"), {
  ssr: false,
  loading: () => <div className={styles.sceneLoading}>Menyiapkan kantor…</div>,
});
const Scene = memo(function Scene(props: SceneProps) {
  return <OfficeScene {...props} />;
});

const ROOM_ICON: Record<RoomId | "kantor", LucideIcon> = {
  kantor: Building2,
  lobi: DoorOpen,
  owner: Crown,
  meeting: Users,
  townhall: Presentation,
  operasional: Briefcase,
  produk: Package,
  development: Code,
  lapangan: LandPlot,
};

const POSE_OF: Record<AgentStatus, Pose> = { working: "type", idle: "coffee", waiting: "wave", review: "still", blocked: "still" };
const STATUS_ICON: Record<AgentStatus, LucideIcon> = { waiting: CircleAlert, review: Check, working: Briefcase, blocked: Hourglass, idle: Coffee };
const MEETING_MS = 25_000;
const STALE_MS = 4 * 3600_000;

const fmtTime = (iso: string) => new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }).format(new Date(iso)).replace(":", ".");
const fmtDay = (iso: string) => new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso));
const fmtWhen = (iso: string) => `${fmtDay(iso)} · ${fmtTime(iso)} WIB`;

type Sim = { start: number | null; speed: number };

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

export function OfficeModule({ initial, sim }: { initial: OfficeData; sim: Sim }) {
  const [data, setData] = useState(initial);
  const now = useClock(sim, 2000);
  const ready = now > 0;
  const [focus, setFocus] = useState<RoomId | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [gathered, setGathered] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);
  const [meeting, setMeeting] = useState<{ a: string; b: string; reason: string } | null>(null);
  const [store] = useState(createStore);
  const played = useRef(new Set<string>());

  // Data berkala (status hanya berubah tiap 3 jam; sesi tenis dibaca langsung dari activity).
  useEffect(() => {
    const id = setInterval(async () => {
      const res = await fetch("/api/admin/office", { cache: "no-store" }).catch(() => null);
      if (res?.ok) setData(await res.json());
    }, 60_000);
    return () => clearInterval(id);
  }, []);

  const statuses = useMemo(() => new Map(data.statuses.map((s) => [s.agentId, s])), [data.statuses]);
  const agentById = useMemo(() => new Map(data.agents.map((a) => [a.id, a])), [data.agents]);
  const minutes = ready ? wibMinutes(now) : 12 * 60;
  // Kunci per 15 detik jam halaman → jadwal dihitung ulang tanpa merender scene tiap detik.
  const minuteKey = Math.floor(minutes * 4);
  const present = useMemo(() => (ready ? presentAgents(data.agents, statuses, minuteKey / 4) : new Set<string>()), [ready, data.agents, statuses, minuteKey]);
  const receptionist = ready && receptionistPresent(minuteKey / 4);
  const dl = daylight(minuteKey / 4);
  const night = dl < 0.5;

  // Adegan meeting: diputar sekali per update status yang membawa "kunjungan" ke pegawai lain.
  useEffect(() => {
    if (!ready || meeting) return;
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
  }, [ready, data.statuses, present, meeting]);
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
        return a?.room === "townhall" && a.seated;
      });
      if (all || Date.now() - started > 20_000) {
        setBriefOpen(true);
        clearInterval(id);
      }
    }, 400);
    return () => clearInterval(id);
  }, [gathered, briefOpen, present, store]);

  const places = useMemo(() => {
    const map = new Map<string, Place>();
    let hall = 0;
    for (const a of data.agents.filter((x) => x.active)) {
      const desk = DESKS.find((d) => d.id === a.id);
      if (!present.has(a.id) || !desk) map.set(a.id, { kind: "out" });
      else if (gathered) map.set(a.id, { kind: "townhall", seat: hall++ });
      else if (meeting && (meeting.a === a.id || meeting.b === a.id)) map.set(a.id, { kind: "meeting", seat: meeting.a === a.id ? 0 : 2 });
      else map.set(a.id, { kind: "desk", desk });
    }
    return map;
  }, [data.agents, present, gathered, meeting]);

  const poses = useMemo(() => {
    const map = new Map<string, Pose>();
    for (const a of data.agents) {
      const p = places.get(a.id);
      const s = statuses.get(a.id);
      map.set(a.id, p?.kind === "desk" ? POSE_OF[s?.status ?? "idle"] : "still");
    }
    return map;
  }, [data.agents, places, statuses]);

  const roomOfPlace = (p: Place | undefined): RoomId | null =>
    !p || p.kind === "out" ? null : p.kind === "desk" ? p.desk.room : p.kind === "townhall" ? "townhall" : "meeting";

  const litRooms = useMemo(() => {
    const set = new Set<RoomId>();
    for (const p of places.values()) {
      const r = roomOfPlace(p);
      if (r) set.add(r);
    }
    return set;
  }, [places]);

  const live = useMemo(() => {
    if (!ready) return data.liveSession;
    const t = now;
    const all = [data.liveSession, ...data.sessions].filter(Boolean) as OfficeSession[];
    return all.find((s) => Date.parse(s.startsAt) <= t && Date.parse(s.endsAt) > t) ?? (sim.start ? null : data.liveSession);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.liveSession, data.sessions, minuteKey, ready]);

  const onRoom = useCallback((id: RoomId) => {
    setFocus((f) => (f === id ? f : id));
    setSelected(null);
  }, []);
  const onSelect = useCallback((id: string) => setSelected(id), []);

  const roomCount = (id: RoomId) => {
    let n = 0;
    for (const p of places.values()) if (roomOfPlace(p) === id) n++;
    if (id === "lobi" && receptionist) n++;
    if (id === "lapangan" && live) n += 5;
    return n;
  };
  const waitingIn = (id: RoomId) =>
    data.agents.some((a) => a.active && a.room === id && statuses.get(a.id)?.status === "waiting");
  const overtimeIn = (id: RoomId) => night && [...places.entries()].some(([aid, p]) => roomOfPlace(p) === id && statuses.get(aid)?.overtime);

  const nextSession = data.sessions.find((x) => x.id !== live?.id);
  const presentCount = present.size;
  const overtimeCount = night ? present.size : 0;
  const stale = sim.start === null && sim.speed === 1 && data.updatedAt && now - Date.parse(data.updatedAt) > STALE_MS && minutes >= 9 * 60 && minutes < 23 * 60;
  const focusLabel = focus ? ROOMS[focus].label : "Kantor";

  const sceneProps: SceneProps = { agents: data.agents, places, poses, focus, store, daylight: dl, litRooms, live: Boolean(live), receptionist, onSelect, onRoom };

  return (
    <div className={styles.module}>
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
              <span>· Diperbarui {data.updatedAt ? fmtTime(data.updatedAt) : "–"} WIB</span>
              <span>· {presentCount} karakter</span>
            </>
          )}
          {sim.start !== null || sim.speed !== 1 ? <span className={styles.simChip}>Simulasi {wibClock(now)}</span> : null}
        </div>
        {stale && (
          <p className={styles.stale} role="status">
            <Clock size={14} aria-hidden /> Data belum diperbarui sejak {fmtTime(data.updatedAt!)} WIB
          </p>
        )}
        {data.demo && <p className={styles.demoChip}>Status contoh — routine Claude Duet belum mengirim data</p>}

        <div className={cx(styles.canvasWrap, !focus && styles.overview)}>
          {ready && <Scene {...sceneProps} />}

          <div className={styles.overlay} aria-hidden={false}>
            {ROOM_ORDER.filter((id) => id !== "lapangan").map((id) => {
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

            {data.agents.map((a) => {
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
                    {inMeeting ? (
                      <span className={styles.chip} data-tone="meeting">
                        Lagi meeting
                      </span>
                    ) : atDesk && s ? (
                      full ? (
                        <Bubble agent={a} status={s} />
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

            {focus === "townhall" && !gathered && (
              <div ref={store.register("gather", { kind: "point", x: TOWNHALL_STAGE[0], y: 3.9, z: TOWNHALL_STAGE[1] + 1, room: "townhall" })} className={styles.anchor}>
                <button type="button" className={styles.gatherButton} onClick={() => setGathered(true)} disabled={present.size === 0}>
                  <Presentation size={16} aria-hidden /> {present.size ? "Kumpul di town hall" : "Kantor sedang kosong"}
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
          present={present}
          night={night}
          minutes={minutes}
          onSelect={setSelected}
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

function Bubble({ agent, status }: { agent: OfficeAgent; status: OfficeAgentStatus }) {
  const Icon = STATUS_ICON[status.status];
  return (
    <div className={styles.bubble} data-tone={status.status}>
      <span className={styles.bubbleLabel}>
        <Icon size={11} aria-hidden /> {STATUS_LABEL[status.status]}
      </span>
      {/* Teks dari AI = data: dirender sebagai teks biasa (di-escape React), tidak pernah sebagai HTML. */}
      <span className={styles.bubbleText}>{status.bubble}</span>
      {status.status === "waiting" && <ChannelButton agent={agent} small />}
    </div>
  );
}

function Avatar({ agent, size = 88 }: { agent: OfficeAgent; size?: number }) {
  const { look } = agent;
  return (
    <span className={styles.avatar} style={{ width: size, height: size, ["--skin" as string]: look.skin, ["--hair" as string]: look.hair, ["--shirt" as string]: look.shirt }}>
      <span className={styles.avatarShirt} />
      <span className={styles.avatarFace}>
        <span className={styles.avatarHair} data-style={look.hairStyle} />
        <span className={styles.avatarEyes} />
      </span>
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
  present: Set<string>;
  night: boolean;
  minutes: number;
  onSelect: (id: string) => void;
};

function locationText(agent: OfficeAgent, place: Place | undefined, minutes: number) {
  if (!agent.active) return `${ROOMS[agent.room].label} · meja kosong`;
  if (!place || place.kind === "out") return minutes >= WORK_END || minutes < 9 * 60 ? "Sudah pulang" : "Belum datang";
  if (place.kind === "meeting") return "Pojok meeting kecil";
  if (place.kind === "townhall") return "Town hall";
  return ROOMS[place.desk.room].label;
}

function Inspector({ data, selected, focus, statuses, agentById, places, live, present, night, minutes, onSelect }: InspectorProps) {
  if (selected === "resepsionis") {
    return (
      <div className={styles.card}>
        <h2 className={styles.profileName}>Resepsionis</h2>
        <p className={styles.muted}>Menyambut pegawai yang datang dan pulang lewat lobi. Bukan pegawai AI.</p>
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
        {!agent.active ? (
          <p className={styles.statusPill} data-tone="inactive">
            Belum aktif — belum punya channel
          </p>
        ) : s ? (
          <p className={styles.statusPill} data-tone={s.status}>
            {STATUS_LABEL[s.status]}
            {s.counts.waiting > 0 && `: ${s.counts.waiting}`}
          </p>
        ) : null}
        {night && s?.overtime && present.has(agent.id) && (
          <p className={styles.statusPill} data-tone="overtime">
            <Moon size={14} aria-hidden /> Lembur{s.overtimeSince ? ` sejak ${fmtTime(s.overtimeSince)}` : ""}
          </p>
        )}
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
              {locationText(agent, places.get(agent.id), minutes)}
              {away && s?.status === "waiting" ? " · tugasnya muncul lagi besok pagi" : ""}
            </dd>
          </div>
        </dl>
        {s && s.counts.waiting > 0 && s.summary.length > 0 && (
          <section className={styles.section}>
            <h3>Nunggu kamu</h3>
            {s.summary.slice(0, s.counts.waiting).map((line) => (
              <p key={line} className={styles.task}>
                {line}
              </p>
            ))}
          </section>
        )}
        {log.length > 0 && (
          <section className={styles.section}>
            <h3>Yang sedang dikerjakan</h3>
            <ol className={styles.timeline}>
              {log.map((l) => (
                <li key={`${l.at}${l.bubble}`}>
                  <span className={styles.timelineDot} data-tone={l.status} />
                  <span>
                    <strong>{l.bubble}</strong>
                    <small>
                      {fmtDay(l.at)} · {fmtTime(l.at)}
                    </small>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}
        <ChannelButton agent={agent} />
      </div>
    );
  }

  if (focus === "lapangan") {
    const [next, ...later] = data.sessions.filter((x) => x.id !== live?.id);
    return (
      <div className={styles.card}>
        <h2 className={styles.profileName}>Lapangan</h2>
        {live && (
          <div className={styles.session} data-live="1">
            <span className={styles.sessionTag}>Sedang berlangsung</span>
            <strong>{live.title}</strong>
            <span>
              {fmtTime(live.startsAt)}–{fmtTime(live.endsAt)} WIB · {live.venueName}
            </span>
            <span>{live.booked} partisipan</span>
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
          <p className={styles.muted}>Belum ada sesi terjadwal.</p>
        )}
      </div>
    );
  }

  const roomNow = (a: OfficeAgent) => {
    const p = places.get(a.id);
    return p?.kind === "townhall" ? "townhall" : p?.kind === "meeting" ? "meeting" : null;
  };
  // Ruangan difokus: pemilik meja di ruangan itu + yang sedang berada di sana (town hall / meeting).
  const list = data.agents.filter((a) => (focus ? a.room === focus || roomNow(a) === focus : a.active));
  if (focus) {
    return (
      <div className={styles.card}>
        <h2 className={styles.profileName}>{ROOMS[focus].label}</h2>
        {ROOMS[focus].soon && <p className={styles.muted}>Segera — tim ruangan ini menyusul di tahap berikutnya.</p>}
        {focus === "townhall" && <p className={styles.muted}>Klik “Kumpul di town hall” di atas panggung untuk mengumpulkan semua tim dan menulis brief.</p>}
        {focus === "meeting" && <p className={styles.muted}>Pegawai dari tim berbeda duduk di sini saat berkoordinasi, lalu kembali ke mejanya.</p>}
        {focus === "lobi" && <p className={styles.muted}>Pegawai datang satu per satu sebelum 09.00 WIB dan pulang mulai 18.00 WIB lewat lobi.</p>}
        <AgentList agents={list} statuses={statuses} present={present} minutes={minutes} onSelect={onSelect} />
      </div>
    );
  }

  // Bawaan: kartu owner + siapa yang menunggu kamu.
  const owner = data.agents.find((a) => a.owner);
  const waiting = data.agents.filter((a) => a.active && statuses.get(a.id)?.status === "waiting");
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
          <dd>Ruang owner</dd>
        </div>
      </dl>
      <section className={styles.section}>
        <h3>Tim hari ini</h3>
        <AgentList agents={list.filter((a) => !a.owner)} statuses={statuses} present={present} minutes={minutes} onSelect={onSelect} />
      </section>
    </div>
  );
}

function AgentList({ agents, statuses, present, minutes, onSelect }: { agents: OfficeAgent[]; statuses: Map<string, OfficeAgentStatus>; present: Set<string>; minutes: number; onSelect: (id: string) => void }) {
  if (!agents.length) return <p className={styles.muted}>Belum ada pegawai di ruangan ini.</p>;
  return (
    <ul className={styles.agentList}>
      {agents.map((a) => {
        const s = statuses.get(a.id);
        const tone = !a.active ? "inactive" : !present.has(a.id) ? "away" : (s?.status ?? "idle");
        return (
          <li key={a.id}>
            <button type="button" onClick={() => onSelect(a.id)}>
              <Avatar agent={a} size={32} />
              <span className={styles.agentListText}>
                <strong>
                  {a.name} · {a.roleShort}
                </strong>
                <small>{!a.active ? "Belum aktif" : !present.has(a.id) ? (minutes < 9 * 60 ? "Belum datang" : STATUS_LABEL.away) : (s?.bubble ?? STATUS_LABEL.idle)}</small>
              </span>
              <span className={styles.dot} data-tone={tone === "waiting" ? "red" : tone === "inactive" || tone === "away" ? "grey" : "green"} />
            </button>
          </li>
        );
      })}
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
