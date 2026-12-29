import {
  BlobSource,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  Mp4OutputFormat,
  MP4,
  Output,
  StreamTarget,
  type EncodedPacket,
} from "mediabunny";
import { fileStream, readFile } from "./storage";

/** Setelan decoder dari encoder — disalin ke setiap klip supaya bisa digabung tanpa encode ulang. */
export type PacketMeta = { video?: EncodedVideoChunkMetadata; audio?: EncodedAudioChunkMetadata };
type Buffered = { seq: number; packet: EncodedPacket };

/** Video & suara yang sudah di-encode, disimpan sebentar di memori: awal klip bisa dimundurkan. */
export class PacketBuffer {
  video: Buffered[] = [];
  audio: Buffered[] = [];
  private seq = 0;

  add(kind: "video" | "audio", packet: EncodedPacket) {
    this[kind].push({ seq: this.seq++, packet });
  }

  /** Buang sebelum `t`, tapi sisakan key frame terakhir sebelumnya (awal klip harus key frame). */
  prune(t: number) {
    const key = this.video.findLastIndex(({ packet }) => packet.type === "key" && packet.timestamp <= t);
    if (key > 0) this.video.splice(0, key);
    const first = this.video[0]?.packet.timestamp ?? t;
    const audio = this.audio.findIndex(({ packet }) => packet.timestamp >= Math.min(first, t));
    if (audio > 0) this.audio.splice(0, audio);
  }

  get bytes() {
    return [...this.video, ...this.audio].reduce((sum, { packet }) => sum + packet.byteLength, 0);
  }
}

/** Satu file MP4 yang ditulis dari PacketBuffer, langsung ke penyimpanan browser. */
export class ClipWriter {
  bytes = 0;
  duration = 0;
  endAt = Infinity;
  private start: number | null = null;
  private videoSeq = -1;
  private audioSeq = -1;
  private videoDone = false;
  private output: Output;
  private video = new EncodedVideoPacketSource("avc");
  private audio: EncodedAudioPacketSource | null;
  private pending: Promise<unknown>;
  private error: unknown = null;

  constructor(
    readonly name: string,
    readonly from: number,
    private meta: PacketMeta,
  ) {
    // Fragmented: kalau tab mati di tengah rally, bagian yang sudah tertulis tetap bisa dibaca.
    this.output = new Output({ format: new Mp4OutputFormat({ fastStart: "fragmented" }), target: new StreamTarget(fileStream(name)) });
    this.output.addVideoTrack(this.video);
    this.audio = meta.audio ? new EncodedAudioPacketSource("aac") : null;
    if (this.audio) this.output.addAudioTrack(this.audio);
    this.pending = this.output.start().catch((error) => (this.error = error));
  }

  /** Paket yang belum ditulis tidak boleh dibuang dari memori. */
  get keepFrom() {
    return this.start === null ? this.from : this.start + this.duration - 2;
  }

  /** Tulis semua paket sampai `until`. true = klip sudah lengkap sampai `endAt`. */
  pump(buffer: PacketBuffer, until: number): boolean {
    if (this.error) throw this.error;
    const limit = Math.min(until, this.endAt);
    for (const { seq, packet } of buffer.video) {
      if (seq <= this.videoSeq || this.videoDone) continue;
      if (packet.timestamp >= this.endAt) this.videoDone = true;
      if (packet.timestamp >= limit) break;
      if (this.start === null) {
        if (packet.type !== "key" || packet.timestamp < this.from - 0.05) continue;
        this.start = packet.timestamp;
      }
      this.videoSeq = seq;
      this.write(this.video, packet, this.meta.video);
    }
    if (this.start !== null && this.audio) {
      for (const { seq, packet } of buffer.audio) {
        if (seq <= this.audioSeq || packet.timestamp < this.start) continue;
        if (packet.timestamp >= limit) break;
        this.audioSeq = seq;
        this.write(this.audio, packet, this.meta.audio);
      }
    }
    return this.videoDone;
  }

  private write(source: EncodedVideoPacketSource | EncodedAudioPacketSource, packet: EncodedPacket, meta: PacketMeta[keyof PacketMeta]) {
    const moved = packet.clone({ timestamp: packet.timestamp - this.start! });
    this.bytes += moved.byteLength;
    if (source === this.video) this.duration = Math.max(this.duration, moved.timestamp + moved.duration);
    this.pending = Promise.all([this.pending, (source as EncodedVideoPacketSource).add(moved, meta as EncodedVideoChunkMetadata)]).then(
      () => {},
      (error) => void (this.error ??= error),
    );
  }

  /** false = tidak ada gambar yang tertulis (klip kosong). */
  async close(): Promise<boolean> {
    await this.pending;
    if (this.error) {
      await this.output.cancel().catch(() => {});
      throw this.error;
    }
    if (this.start === null) {
      await this.output.cancel();
      return false;
    }
    await this.output.finalize();
    return true;
  }
}

const sameBytes = (a?: AllowSharedBufferSource, b?: AllowSharedBufferSource) => {
  const bytes = (s?: AllowSharedBufferSource) => (!s ? new Uint8Array() : ArrayBuffer.isView(s) ? new Uint8Array(s.buffer, s.byteOffset, s.byteLength) : new Uint8Array(s));
  const [x, y] = [bytes(a), bytes(b)];
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/** Buka satu klip, atau null bila filenya hilang / tidak punya gambar yang terbaca. */
async function openClip(name: string) {
  let input: Input | null = null;
  try {
    input = new Input({ source: new BlobSource(await readFile(name)), formats: [MP4] });
    const videoTrack = await input.getPrimaryVideoTrack();
    const videoConfig = await videoTrack?.getDecoderConfig();
    if (videoTrack && videoConfig && (await new EncodedPacketSink(videoTrack).getFirstPacket()))
      return { input, videoTrack, videoConfig, audioTrack: await input.getPrimaryAudioTrack() };
  } catch {
    // Jatuh ke bawah: klip dilewati.
  }
  input?.dispose();
  return null;
}

/**
 * Gabungkan klip jadi satu MP4 dengan menyalin paketnya (tanpa encode ulang, kualitas tetap).
 * Klip yang rusak dilewati, yang terpotong (tab mati saat merekam) dipakai sampai bagian yang masih terbaca.
 * Mengembalikan posisi tiap klip di video gabungan; `index` = urutan klip asalnya.
 */
export async function mergeClips(names: string[], outName: string, onProgress: (ratio: number) => void) {
  const video = new EncodedVideoPacketSource("avc");
  const audio = new EncodedAudioPacketSource("aac");
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: new StreamTarget(fileStream(outName), { chunked: true, chunkSize: 4 << 20 }) });
  let config: VideoDecoderConfig | null = null;
  let hasAudio = false;
  let offset = 0;
  const parts: { index: number; start: number; duration: number }[] = [];
  try {
    for (const [i, name] of names.entries()) {
      const clip = await openClip(name);
      if (!clip) continue;
      const { input, videoTrack, audioTrack, videoConfig } = clip;
      if (!config) {
        config = videoConfig;
        output.addVideoTrack(video);
        hasAudio = audioTrack !== null;
        if (hasAudio) output.addAudioTrack(audio);
        await output.start();
      } else if (config.codec !== videoConfig.codec || !sameBytes(config.description, videoConfig.description)) {
        throw new Error(`Setelan video klip ${i + 1} berbeda, tidak bisa digabung tanpa encode ulang`);
      }

      const end = { value: 0 };
      const copy = async (kind: "video" | "audio") => {
        const track = kind === "video" ? videoTrack : audioTrack!;
        const decoderConfig = kind === "video" ? videoConfig : ((await audioTrack!.getDecoderConfig()) ?? undefined);
        const packets = new EncodedPacketSink(track).packets();
        while (true) {
          // Gagal baca = ekor file terpotong; gagal tulis tetap dilempar.
          const next = await packets.next().catch(() => null);
          if (!next || next.done) break;
          const packet = next.value;
          const moved = packet.clone({ timestamp: packet.timestamp + offset });
          end.value = Math.max(end.value, packet.timestamp + packet.duration);
          if (kind === "video") await video.add(moved, { decoderConfig: decoderConfig as VideoDecoderConfig });
          else await audio.add(moved, { decoderConfig: decoderConfig as AudioDecoderConfig });
        }
      };
      // Bersamaan: muxer menunggu kedua jalur maju supaya gambar & suara berselang-seling di file.
      await Promise.all([copy("video"), ...(hasAudio && audioTrack ? [copy("audio")] : [])]);
      parts.push({ index: i, start: offset, duration: end.value });
      offset += end.value;
      input.dispose();
      onProgress((i + 1) / names.length);
    }
    if (!parts.length) throw new Error("Tidak ada klip yang bisa dibaca");
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  }
  return parts;
}
