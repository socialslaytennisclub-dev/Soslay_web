"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useWakeLock } from "@/hooks/useWakeLock";
import { missingFeature, openCamera, stopStream, storageBlocked } from "@/lib/rekam-pintar/camera";
import { DEFAULT_CORNERS, type Corners } from "@/lib/rekam-pintar/court";
import { PoseClient } from "@/lib/rekam-pintar/pose";
import { firstFrame, mergeSession, Recorder, type LogEntry, type RecStatus } from "@/lib/rekam-pintar/recorder";
import { deleteSession, loadSessions, putSession, type RecSession } from "@/lib/rekam-pintar/sessions";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type RecSettings } from "@/lib/rekam-pintar/settings";
import { readFile } from "@/lib/rekam-pintar/storage";
import { DebugPanel } from "./DebugPanel";
import { PermissionScreen } from "./PermissionScreen";
import { PositionScreen } from "./PositionScreen";
import { RecordScreen } from "./RecordScreen";
import { MergedScreen, MergingScreen, RalliesScreen, SaveScreen, type OpenedVideo } from "./ResultScreens";
import styles from "./RekamPintar.module.css";

type Step = "izin" | "posisi" | "rekam" | "menggabung" | "gabung" | "rally" | "simpan";
type Source = { kind: "camera"; stream: MediaStream; lens?: string } | { kind: "file"; file: File };

const textOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Rekam Pintar tahap 1 (prototipe lab). Semua proses & video di browser, tidak ada yang diunggah. */
export function RekamPintar() {
  const [step, setStep] = useState<Step>("izin");
  const [blocked, setBlocked] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState<"camera" | "file" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [sessions, setSessions] = useState<RecSession[]>([]);
  const [settings, setSettings] = useState<RecSettings>(DEFAULT_SETTINGS);
  const [source, setSource] = useState<Source | null>(null);
  const [aspect, setAspect] = useState(16 / 9);
  const [corners, setCorners] = useState<Corners>(DEFAULT_CORNERS);
  const [confirmed, setConfirmed] = useState(false);
  const [poseInfo, setPoseInfo] = useState<{ ready: boolean | null; text: string }>({ ready: null, text: "belum dimuat" });
  const [status, setStatus] = useState<RecStatus | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [stopping, setStopping] = useState(false);
  const [merging, setMerging] = useState({ clips: 0, ratio: 0 });
  const [video, setVideo] = useState<OpenedVideo | null>(null);
  const [fullFile, setFullFile] = useState<File | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const firstFrameRef = useRef<OffscreenCanvas | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const poseRef = useRef<PoseClient | null>(null);
  const recorderRef = useRef<Recorder | null>(null);
  /** Rekorder terakhir, juga setelah berhenti: sumber log lengkap untuk diunduh. */
  const lastRecorder = useRef<Recorder | null>(null);
  /** Naik tiap kamera diminta / halaman ditinggal: kamera yang terlambat terbuka langsung dimatikan. */
  const request = useRef({ id: 0 });

  useWakeLock(step === "posisi" || step === "rekam" || step === "menggabung");

  const refresh = useCallback(async () => {
    try {
      setSessions(await loadSessions());
    } catch {
      setSessions([]);
    }
  }, []);

  useEffect(() => {
    // Hanya diketahui di browser, setelah halaman tampil.
    queueMicrotask(() => {
      const missing = missingFeature();
      setBlocked(missing);
      if (!missing) void storageBlocked().then(setBlocked);
      setSettings(loadSettings());
      void refresh();
    });
    const { current: latest } = request;
    return () => {
      latest.id++;
      stopStream(streamRef.current);
      poseRef.current?.close();
      poseRef.current = null;
      void recorderRef.current?.stop();
    };
  }, [refresh]);

  const url = video?.url;
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const isFile = source?.kind === "file";
  const mediaRef = isFile ? canvasRef : videoRef;

  // Kamera / gambar pertama video uji → pratinjau.
  useEffect(() => {
    if (source?.kind === "camera" && videoRef.current && videoRef.current.srcObject !== source.stream) {
      videoRef.current.srcObject = source.stream;
      void videoRef.current.play().catch(() => {});
    }
    // Digambar di sini, bukan saat file dibuka: kanvasnya baru ada setelah layar posisi tampil.
    if (source?.kind === "file" && step === "posisi" && canvasRef.current && firstFrameRef.current) paint(canvasRef.current, firstFrameRef.current);
  }, [source, step]);

  const startPose = () => {
    if (poseRef.current && !poseRef.current.error) return;
    poseRef.current?.close();
    const pose = new PoseClient();
    poseRef.current = pose;
    setPoseInfo({ ready: null, text: "memuat model…" });
    // Sinyal lemah di lapangan: jangan tahan rekaman, mulai dari suara dulu sambil model terus dimuat.
    setTimeout(() => poseRef.current === pose && !pose.delegate && setPoseInfo({ ready: false, text: "model lambat dimuat" }), 20_000);
    pose.ready.then(
      (delegate) => setPoseInfo({ ready: true, text: `siap (${delegate})` }),
      (error) => poseRef.current === pose && setPoseInfo({ ready: false, text: `gagal: ${textOf(error)}` }),
    );
  };

  const enterPosition = (next: Source) => {
    setSource(next);
    setConfirmed(false);
    setStatus(null);
    setProgress(null);
    setMessage(null);
    setStep("posisi");
    startPose();
  };

  const allow = async (lens?: string) => {
    const id = ++request.current.id;
    setBusy("camera");
    setDenied(false);
    // Safari hanya mengizinkan satu kamera: yang lama harus mati dulu.
    stopStream(streamRef.current);
    try {
      const stream = await openCamera(lens);
      if (id !== request.current.id) return stopStream(stream);
      streamRef.current = stream;
      const lost = () => {
        if (streamRef.current !== stream) return;
        if (recorderRef.current) void stop("Kamera atau mikrofon terputus. Rally yang sudah ada tetap tersimpan.");
        else leave("Kamera terputus. Buka lagi.");
      };
      stream.getTracks().forEach((track) => track.addEventListener("ended", lost));
      enterPosition({ kind: "camera", stream, lens: lens ?? stream.getVideoTracks()[0].getSettings().deviceId });
    } catch (error) {
      if (id !== request.current.id) return;
      const refused = error instanceof DOMException && error.name === "NotAllowedError";
      setDenied(refused);
      leave(refused ? null : `Kamera tidak bisa dibuka: ${textOf(error)}`);
    } finally {
      if (id === request.current.id) setBusy(null);
    }
  };

  const testFile = async (file: File) => {
    setBusy("file");
    setMessage(null);
    try {
      const frame = await firstFrame(file);
      stopStream(streamRef.current);
      streamRef.current = null;
      setAspect(frame.width / frame.height);
      firstFrameRef.current = frame;
      enterPosition({ kind: "file", file });
    } catch (error) {
      setMessage(textOf(error));
    } finally {
      setBusy(null);
    }
  };

  const leave = (note: string | null) => {
    stopStream(streamRef.current);
    streamRef.current = null;
    setSource(null);
    setMessage(note);
    setStep("izin");
    void refresh();
  };

  const start = async () => {
    const pose = poseRef.current;
    if (!source || !pose) return;
    pose.setCorners(corners);
    const recorder: Recorder = new Recorder({
      settings,
      pose,
      onStatus: (next) => {
        setStatus(next);
        setLog(recorder.log.slice(-40));
      },
      onFrame: source.kind === "file" ? (frame) => canvasRef.current && paint(canvasRef.current, frame) : undefined,
      onError: (error) => void stop(error.message, recorder),
    });
    recorderRef.current = recorder;
    lastRecorder.current = recorder;
    setMessage(null);
    setLog([]);
    setStatus(null);
    setFullFile(null);
    setStopping(false);
    setProgress(source.kind === "file" ? 0 : null);
    setStep("rekam");
    try {
      if (source.kind === "camera") {
        const { videoWidth: width, videoHeight: height } = videoRef.current!;
        await recorder.startCamera(source.stream, { width, height });
      }
      else {
        await recorder.runFile(source.file, setProgress);
        await stop(null, recorder);
      }
    } catch (error) {
      await stop(textOf(error), recorder);
    }
  };

  /** `recorder` = yang meminta berhenti; galat terlambat dari rekaman lama tidak boleh menghentikan yang baru. */
  const stop = async (note: string | null = null, recorder = recorderRef.current) => {
    if (!recorder || recorderRef.current !== recorder) return;
    recorderRef.current = null;
    setStopping(true);
    if (note) setMessage(note);
    const session = await recorder.stop();
    setLog(recorder.log.slice(-40));
    stopStream(streamRef.current);
    streamRef.current = null;
    if (session.clips.length) await merge(session);
    else {
      if (session.fullFile) setFullFile(await readFile(session.fullFile).catch(() => null));
      leave(note ?? "Belum ada rally yang tersimpan. Cek alasannya di panel debug.");
    }
  };

  const merge = async (session: RecSession) => {
    setMerging({ clips: session.clips.length, ratio: 0 });
    setStep("menggabung");
    try {
      const merged = await mergeSession(session, (ratio) => setMerging({ clips: session.clips.length, ratio }));
      const lost = session.clips.length - merged.rallies.length;
      if (lost) setMessage((before) => [before, `${lost} rally tidak bisa dibaca dan dilewati.`].filter(Boolean).join(" "));
      await open(merged);
    } catch (error) {
      leave(`Klip belum bisa digabung: ${textOf(error)}. Klipnya masih aman, buka lagi dari daftar di bawah.`);
    }
  };

  const open = async (session: RecSession) => {
    if (session.status === "rekam") {
      if (session.clips.length) return merge(session);
      setFullFile(await readFile(session.fullFile!));
      return setMessage("Tidak ada rally di rekaman ini. Rekaman penuhnya bisa diunduh dari panel debug.");
    }
    const stored = await readFile(session.file!);
    const file = new File([stored], `soslay-rally-${new Date(session.createdAt).toISOString().slice(0, 10)}.mp4`, { type: "video/mp4" });
    setFullFile(session.fullFile ? await readFile(session.fullFile).catch(() => null) : null);
    setVideo({ session, file, url: URL.createObjectURL(file) });
    setSource(null);
    setStep("gabung");
  };

  const closeVideo = (note: string | null) => {
    setVideo(null);
    setFullFile(null);
    leave(note);
  };

  const markShared = () => {
    if (!video) return;
    const session = { ...video.session, sharedAt: Date.now() };
    putSession(session);
    setVideo({ ...video, session });
  };

  const changeSettings = (next: RecSettings) => {
    setSettings(next);
    saveSettings(next);
    recorderRef.current?.updateSettings(next);
  };

  const media = isFile ? (
    <canvas ref={canvasRef} className={styles.media} />
  ) : (
    <video
      ref={videoRef}
      className={styles.media}
      muted
      playsInline
      autoPlay
      onResize={({ currentTarget: v }) => v.videoWidth && setAspect(v.videoWidth / v.videoHeight)}
      onLoadedMetadata={({ currentTarget: v }) => v.videoWidth && setAspect(v.videoWidth / v.videoHeight)}
    />
  );

  return (
    <div className={styles.root}>
      {step === "izin" && (
        <PermissionScreen
          blocked={blocked}
          denied={denied}
          busy={busy}
          message={message}
          sessions={sessions}
          onAllow={() => void allow()}
          onFile={(file) => void testFile(file)}
          onOpen={(session) => {
            setMessage(null);
            void open(session).catch((error) => setMessage(`Rekaman tidak bisa dibuka: ${textOf(error)}`));
          }}
        />
      )}
      {step === "posisi" && source && (
        <PositionScreen
          live={!isFile}
          aspect={aspect}
          mediaRef={mediaRef}
          media={media}
          corners={corners}
          confirmed={confirmed}
          lens={source.kind === "camera" ? source.lens : undefined}
          poseReady={poseInfo.ready}
          onCorners={(next) => {
            setCorners(next);
            setConfirmed(false);
          }}
          onConfirm={() => setConfirmed(true)}
          onLens={(id) => void allow(id)}
          onStart={() => void start()}
          onClose={() => leave(null)}
        />
      )}
      {step === "rekam" && (
        <RecordScreen status={status} aspect={aspect} media={media} progress={progress} stopping={stopping} onStop={() => void stop()} />
      )}
      {step === "menggabung" && <MergingScreen {...merging} />}
      {step === "gabung" && video && (
        <MergedScreen video={video} message={message} onRallies={() => setStep("rally")} onLater={() => closeVideo(null)} onSave={() => setStep("simpan")} />
      )}
      {step === "rally" && video && <RalliesScreen video={video} onBack={() => setStep("gabung")} onSave={() => setStep("simpan")} />}
      {step === "simpan" && video && (
        <SaveScreen
          video={video}
          onBack={() => setStep("rally")}
          onShared={markShared}
          onDelete={async () => {
            await deleteSession(video.session);
            closeVideo("Video sudah dihapus dari browser.");
          }}
        />
      )}
      <DebugPanel
        settings={settings}
        status={status}
        pose={poseInfo.text}
        log={log}
        recording={step === "rekam"}
        fullFile={fullFile}
        onSettings={changeSettings}
        onTestFile={step === "izin" || step === "posisi" ? (file) => void testFile(file) : undefined}
        getLog={() => ({ dibuat: new Date().toISOString(), browser: navigator.userAgent, settings, corners, status, log: lastRecorder.current?.log })}
      />
    </div>
  );
}

function paint(target: HTMLCanvasElement, frame: OffscreenCanvas | ImageBitmap) {
  if (target.width !== frame.width || target.height !== frame.height) Object.assign(target, { width: frame.width, height: frame.height });
  target.getContext("2d")!.drawImage(frame, 0, 0);
}
