import {
  ALL_FORMATS,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  canEncodeAudio,
  canEncodeVideo,
  Input,
  MediaStreamAudioTrackSource,
  MediaStreamVideoTrackSource,
  Mp4OutputFormat,
  NullTarget,
  Output,
  VideoSampleSink,
  VideoSampleSource,
  type AudioEncodingConfig,
  type AudioSample,
  type VideoEncodingConfig,
  type VideoSample,
} from "mediabunny";
import { ClipWriter, mergeClips, PacketBuffer, type PacketMeta } from "./clips";
import { HitDetector } from "./hit-detector";
import type { PoseClient } from "./pose";
import type { PlayerBox } from "./pose.worker";
import { RallyMachine, type RecAction, type RecState } from "./rally-machine";
import { putSession, type RecSession } from "./sessions";
import type { RecSettings } from "./settings";
import { freeSpace, readFile, removeFiles } from "./storage";

const MAX_SIDE = 1920;
/** Sisa ruang minimum, di luar ruang untuk video gabungan (sebesar semua klipnya). */
const MIN_FREE = 200e6;
/** Analisis gambar macet lebih lama dari ini → lanjut dari suara saja, jangan sampai rally hilang. */
const STUCK_MS = 3000;
const UNREADABLE = "Browser ini tidak bisa membaca video itu. Coba MP4 (H.264).";

export type LogEntry = { t: number; event: string; detail: string };
export type RecStatus = {
  state: RecState;
  t: number;
  fps: number;
  detectFps: number;
  clipBytes: number;
  bufferBytes: number;
  rallies: number;
  savedSec: number;
  lastStart: string;
  lastStop: string;
  players: PlayerBox[];
  width: number;
  height: number;
};

type Options = {
  settings: RecSettings;
  pose: PoseClient;
  onStatus: (status: RecStatus) => void;
  /** Gambar yang sedang dianalisis (dipakai sebagai pratinjau di mode uji). */
  onFrame?: (canvas: OffscreenCanvas) => void;
  /** Rekaman tidak bisa dilanjutkan; klip yang sudah ada tetap aman. */
  onError: (error: Error) => void;
};

/** Safari 17–18 belum punya AudioEncoder → pakai encoder AAC tambahan (WASM). */
async function ensureAac() {
  if (await canEncodeAudio("aac")) return;
  const { registerAacEncoder } = await import("@mediabunny/aac-encoder");
  registerAacEncoder();
}

const even = (n: number) => Math.round(n / 2) * 2;

/**
 * Mesin rekam. Kamera (atau file uji) terus di-encode ke memori; aturan rally memutuskan bagian
 * mana yang ditulis ke penyimpanan. Kamera dan mode uji memakai jalur yang sama persis.
 */
export class Recorder {
  readonly log: LogEntry[] = [];
  readonly session: RecSession;
  private machine: RallyMachine;
  private hits: HitDetector;
  private buffer = new PacketBuffer();
  private meta: PacketMeta = {};
  /** Klip yang sedang ditulis. Bisa dua sebentar: yang lama menunggu gambar terakhirnya keluar dari encoder. */
  private writing: { clip: ClipWriter; reason: string }[] = [];
  private savedBytes = 0;
  private clipCount = 0;
  private closing: Promise<void>[] = [];
  private full: ClipWriter | null = null;
  private output: Output | null = null;
  private canvas: OffscreenCanvas | null = null;
  private detecting: Promise<void> | null = null;
  private detectStarted = 0;
  private lastDetect = -Infinity;
  /** Naik setiap analisis dianggap macet: hasil yang datang terlambat diabaikan. */
  private round = 0;
  private now = 0;
  private analysed = 0;
  private lastStatus = 0;
  private frames: number[] = [];
  private detections: number[] = [];
  private failed = false;
  private stopping: Promise<RecSession> | null = null;
  private status: RecStatus = {
    state: "siaga", t: 0, fps: 0, detectFps: 0, clipBytes: 0, bufferBytes: 0, rallies: 0, savedSec: 0,
    lastStart: "–", lastStop: "–", players: [], width: 0, height: 0,
  };

  constructor(private options: Options) {
    this.machine = new RallyMachine(options.settings);
    this.hits = new HitDetector(options.settings);
    this.session = { id: `rec-${Date.now()}`, createdAt: Date.now(), status: "rekam", clips: [], rallies: [], matchSec: 0 };
  }

  updateSettings(settings: RecSettings) {
    this.options.settings = settings;
    this.machine.update(settings);
    this.hits.update(settings);
  }

  /**
   * Rekam dari kamera. Ukurannya dari elemen <video>, bukan `getSettings()`: di HP yang tegak browser bisa
   * tetap melaporkan ukuran mendatar. Harus dipanggil dari ketukan tombol (AudioContext di Safari).
   */
  async startCamera(stream: MediaStream, { width, height }: { width: number; height: number }) {
    const [videoTrack] = stream.getVideoTracks();
    const [audioTrack] = stream.getAudioTracks();
    if (audioTrack) await ensureAac();
    const video = new MediaStreamVideoTrackSource(videoTrack as MediaStreamVideoTrack, await this.videoConfig(width, height));
    const audio = audioTrack ? new MediaStreamAudioTrackSource(audioTrack as MediaStreamAudioTrack, this.audioConfig()) : null;
    video.errorPromise.catch((e) => this.fail(e));
    audio?.errorPromise.catch((e) => this.fail(e));
    await this.open(video, audio);
    this.note("mulai", `kamera ${width}×${height}${audio ? "" : ", tanpa mikrofon"}`);
  }

  /** Mode uji: file video lewat jalur yang sama, secepat laptop sanggup. Selesai saat file habis / dihentikan. */
  async runFile(file: File, onProgress: (ratio: number) => void) {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    try {
      const videoTrack = await input.getPrimaryVideoTrack();
      if (!videoTrack || !(await videoTrack.canDecode())) throw new Error(UNREADABLE);
      const audioTrack = await input.getPrimaryAudioTrack();
      const hasAudio = audioTrack !== null && (await audioTrack.canDecode());
      if (hasAudio) await ensureAac();
      const width = await videoTrack.getDisplayWidth();
      const height = await videoTrack.getDisplayHeight();
      const duration = await input.computeDuration();
      const video = new VideoSampleSource(await this.videoConfig(width, height));
      const audio = hasAudio ? new AudioSampleSource(this.audioConfig()) : null;
      await this.open(video, audio);
      this.note("mulai", `file ${file.name}, ${width}×${height}, ${duration.toFixed(1)} dtk${hasAudio ? "" : ", tanpa suara"}`);

      const sounds = hasAudio ? new AudioSampleSink(audioTrack).samples() : null;
      let sound = await sounds?.next();
      const active = () => !this.stopping && !this.failed;
      const feedAudio = async (until: number) => {
        while (audio && sounds && sound && !sound.done && sound.value.timestamp <= until && active()) {
          await audio.add(sound.value);
          sound.value.close();
          sound = await sounds.next();
        }
      };
      for await (const sample of new VideoSampleSink(videoTrack).samples()) {
        if (!active()) {
          sample.close();
          break;
        }
        const t = sample.timestamp;
        await feedAudio(t + 0.3);
        if (active()) await video.add(sample);
        sample.close();
        // Tunggu analisisnya, supaya hasil uji sama di laptop cepat maupun lambat.
        await this.detecting;
        onProgress(duration > 0 ? t / duration : 0);
      }
      if (sound && !sound.done) sound.value.close();
      await sounds?.return();
    } finally {
      input.dispose();
    }
  }

  stop(): Promise<RecSession> {
    this.stopping ??= this.finish();
    return this.stopping;
  }

  private async videoConfig(width: number, height: number): Promise<VideoEncodingConfig> {
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    const size = { width: even(width * scale), height: even(height * scale) };
    const bitrate = this.options.settings.bitrateMbps * 1e6;
    if (!(await canEncodeVideo("avc", { ...size, bitrate }))) throw new Error("Browser ini tidak bisa merekam H.264. Perbarui Safari / Chrome.");
    Object.assign(this.status, size);
    return {
      codec: "avc",
      bitrate,
      latencyMode: "realtime",
      // Klip hanya bisa dipotong di key frame, jadi jaraknya 1 detik.
      keyFrameInterval: 1,
      sizeChangeBehavior: "contain",
      transform: { ...size, force: true },
      onEncodedSample: (sample) => this.onVideo(sample),
      onEncodedPacket: (packet, meta) => {
        if (meta?.decoderConfig) this.meta.video ??= meta;
        this.buffer.add("video", packet);
        this.frames.push(performance.now());
      },
    };
  }

  private audioConfig(): AudioEncodingConfig {
    return {
      codec: "aac",
      bitrate: 128_000,
      onEncodedSample: (sample) => this.onAudio(sample),
      onEncodedPacket: (packet, meta) => {
        if (meta?.decoderConfig) this.meta.audio ??= meta;
        this.buffer.add("audio", packet);
      },
    };
  }

  private hasAudio = false;

  private async open(video: MediaStreamVideoTrackSource | VideoSampleSource, audio: MediaStreamAudioTrackSource | AudioSampleSource | null) {
    this.hasAudio = audio !== null;
    this.output = new Output({ format: new Mp4OutputFormat({ fastStart: "fragmented" }), target: new NullTarget() });
    this.output.addVideoTrack(video);
    if (audio) this.output.addAudioTrack(audio);
    putSession(this.session);
    await this.output.start();
  }

  private onAudio(sample: AudioSample) {
    const samples = new Float32Array(sample.numberOfFrames);
    sample.copyTo(samples, { planeIndex: 0, format: "f32-planar" });
    for (const hit of this.hits.process(samples, sample.sampleRate, sample.timestamp)) {
      this.machine.hit(hit);
      this.note(hit.strong ? "bunyi" : "bunyi-lemah", `${hit.t.toFixed(2)} dtk`, hit.t);
    }
  }

  private onVideo(sample: VideoSample) {
    const t = sample.timestamp;
    this.now = t;
    if (this.detecting && performance.now() - this.detectStarted > STUCK_MS) {
      this.round++;
      this.detecting = null;
      this.note("peringatan", "analisis gambar macet, lanjut dari suara");
      this.onAnalysed(t, null);
    }
    if (this.detecting || t - this.lastDetect < 1 / this.options.settings.detectFps - 0.005) return;
    this.lastDetect = t;
    this.detectStarted = performance.now();
    this.canvas ??= new OffscreenCanvas(sample.displayWidth, sample.displayHeight);
    sample.draw(this.canvas.getContext("2d")!, 0, 0, this.canvas.width, this.canvas.height);
    this.options.onFrame?.(this.canvas);
    const round = this.round;
    this.detecting = this.options.pose.detect(this.canvas.transferToImageBitmap()).then((players) => {
      if (round !== this.round) return;
      this.detecting = null;
      this.detections.push(performance.now());
      this.onAnalysed(t, players);
    });
  }

  private onAnalysed(t: number, players: PlayerBox[] | null) {
    if (this.failed) return;
    this.analysed = t;
    try {
      this.apply(this.machine.step(t, players));
      this.pump(t);
    } catch (error) {
      this.fail(error);
    }
    this.buffer.prune(Math.min(this.machine.keepFrom, ...this.writing.map(({ clip }) => clip.keepFrom), this.full?.keepFrom ?? Infinity));
    this.emit(players ?? []);
  }

  private apply(actions: RecAction[]) {
    for (const action of actions) {
      this.note(action.type, action.reason, action.t);
      if (action.type === "start") this.status.lastStart = action.reason;
      else if (action.type === "discard") this.status.lastStop = `dibuang: ${action.reason}`;
      else if (action.type === "commit") {
        this.status.lastStart = action.reason;
        const name = `${this.session.id}-${String(++this.clipCount).padStart(3, "0")}.mp4`;
        this.writing.push({ clip: this.writer(name, action.from), reason: action.reason });
      } else {
        this.status.lastStop = action.reason;
        const last = this.writing.at(-1);
        if (last) last.clip.endAt = action.at;
        this.pump(action.t);
      }
    }
  }

  private writer(name: string, from: number) {
    if (!this.meta.video) throw new Error("Encoder belum menghasilkan gambar");
    return new ClipWriter(name, from, { video: this.meta.video, audio: this.hasAudio ? this.meta.audio : undefined });
  }

  private pump(until: number) {
    if (this.options.settings.saveFull && !this.full && this.meta.video && (!this.hasAudio || this.meta.audio)) {
      this.session.fullFile = `${this.session.id}-penuh.mp4`;
      putSession(this.session);
      this.full = this.writer(this.session.fullFile, this.buffer.video[0]?.packet.timestamp ?? 0);
    }
    this.full?.pump(this.buffer, until);
    // Encoder bisa sedikit tertinggal: klip baru ditutup setelah gambar terakhirnya benar-benar datang.
    for (const item of [...this.writing]) if (item.clip.pump(this.buffer, until)) this.closeClip(item);
  }

  private closeClip(item: { clip: ClipWriter; reason: string }) {
    const { clip, reason } = item;
    this.writing = this.writing.filter((w) => w !== item);
    this.closing.push(
      (async () => {
        if (!(await clip.close())) return this.note("peringatan", "klip kosong, tidak disimpan");
        this.session.clips.push({ file: clip.name, duration: clip.duration, reason });
        this.session.matchSec = this.now;
        this.status.rallies = this.session.clips.length;
        this.status.savedSec += clip.duration;
        this.savedBytes += clip.bytes;
        putSession(this.session);
        this.note("tersimpan", `${clip.name}, ${clip.duration.toFixed(1)} dtk, ${(clip.bytes / 1e6).toFixed(1)} MB`);
        const free = await freeSpace();
        if (free !== null && free < MIN_FREE + this.savedBytes) this.fail(new Error("Ruang penyimpanan hampir habis, rekaman dihentikan."));
      })().catch((error) => this.fail(error)),
    );
  }

  private async finish(): Promise<RecSession> {
    await this.detecting;
    // finalize = sisa gambar di encoder ikut keluar ke memori.
    await this.output?.finalize().catch((error) => this.note("galat", String(error)));
    try {
      this.apply(this.machine.finish(this.now));
      for (const { clip } of this.writing) clip.pump(this.buffer, Infinity);
      this.full?.pump(this.buffer, Infinity);
    } catch (error) {
      this.note("galat", String(error));
    }
    for (const item of [...this.writing]) this.closeClip(item);
    await Promise.all(this.closing);
    await this.full?.close().catch((error) => this.note("galat", `rekaman penuh: ${error}`));
    this.session.clips.sort((a, b) => a.file.localeCompare(b.file));
    this.session.matchSec = this.now;
    putSession(this.session);
    this.note("berhenti", `${this.session.clips.length} rally dari ${this.now.toFixed(1)} dtk`);
    this.emit([], true);
    return this.session;
  }

  private fail(error: unknown) {
    if (this.failed) return;
    this.failed = true;
    const reason = error instanceof Error ? error : new Error(String(error));
    this.note("galat", reason.message);
    this.options.onError(reason);
  }

  private note(event: string, detail: string, t = this.now) {
    this.log.push({ t: Math.round(t * 100) / 100, event, detail });
  }

  private emit(players: PlayerBox[], force = false) {
    const now = performance.now();
    if (!force && now - this.lastStatus < 200) return;
    this.lastStatus = now;
    const rate = (times: number[]) => {
      while (times.length && times[0] < now - 2000) times.shift();
      return times.length / 2;
    };
    Object.assign(this.status, {
      state: this.machine.state,
      t: this.analysed,
      fps: rate(this.frames),
      detectFps: rate(this.detections),
      clipBytes: this.writing.at(-1)?.clip.bytes ?? 0,
      bufferBytes: this.buffer.bytes,
      players,
    } satisfies Partial<RecStatus>);
    this.options.onStatus({ ...this.status });
  }
}

/** Gambar pertama video uji, untuk menandai sudut lapangan. */
export async function firstFrame(file: File): Promise<OffscreenCanvas> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    const sample = track && (await track.canDecode()) ? await new VideoSampleSink(track).getSample(await track.getFirstTimestamp()) : null;
    if (!sample) throw new Error(UNREADABLE);
    const canvas = new OffscreenCanvas(sample.displayWidth, sample.displayHeight);
    sample.draw(canvas.getContext("2d")!, 0, 0);
    sample.close();
    return canvas;
  } finally {
    input.dispose();
  }
}

/** Gabungkan klip satu rekaman, catat posisi tiap rally, lalu hapus klip satuannya. */
export async function mergeSession(session: RecSession, onProgress: (ratio: number) => void): Promise<RecSession> {
  const file = `${session.id}.mp4`;
  const parts = await mergeClips(session.clips.map((c) => c.file), file, onProgress);
  const merged: RecSession = {
    ...session,
    status: "siap",
    file,
    size: (await readFile(file)).size,
    rallies: parts.map((part, i) => ({ ...part, reason: session.clips[i].reason })),
    clips: [],
  };
  putSession(merged);
  await removeFiles(session.clips.map((c) => c.file));
  return merged;
}
