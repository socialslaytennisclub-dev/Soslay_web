import type { Corners } from "./court";
import type { PlayerBox, PoseReply, PoseRequest } from "./pose.worker";

/** Penghubung ke worker pose. Kalau model gagal dimuat, `detect` mengembalikan null dan rekaman jalan dari suara saja. */
export class PoseClient {
  readonly ready: Promise<string>;
  delegate: string | null = null;
  error: string | null = null;
  private worker = new Worker(new URL("./pose.worker.ts", import.meta.url), { type: "module" });
  private nextId = 0;
  private waiting = new Map<number, (players: PlayerBox[] | null) => void>();

  constructor() {
    this.ready = new Promise((resolve, reject) => {
      this.worker.onmessage = ({ data }: MessageEvent<PoseReply>) => {
        if (data.type === "ready") {
          this.delegate = data.delegate;
          resolve(data.delegate);
        } else if (data.type === "failed") {
          this.fail(data.error);
          reject(new Error(data.error));
        } else {
          if (data.error) this.error = data.error;
          this.waiting.get(data.id)?.(data.error ? null : data.players);
          this.waiting.delete(data.id);
        }
      };
      this.worker.onerror = (event) => {
        const message = event.message || "Worker pose gagal dimuat";
        this.fail(message);
        reject(new Error(message));
      };
    });
    this.ready.catch(() => {});
    this.post({ type: "init" });
  }

  setCorners(corners: Corners) {
    this.post({ type: "corners", corners });
  }

  detect(bitmap: ImageBitmap): Promise<PlayerBox[] | null> {
    if (!this.delegate) {
      bitmap.close();
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const id = this.nextId++;
      this.waiting.set(id, resolve);
      this.post({ type: "frame", id, bitmap }, [bitmap]);
    });
  }

  close() {
    this.fail("ditutup");
    this.worker.terminate();
  }

  private fail(error: string) {
    this.error = error;
    this.delegate = null;
    for (const resolve of this.waiting.values()) resolve(null);
    this.waiting.clear();
  }

  private post(message: PoseRequest, transfer: Transferable[] = []) {
    this.worker.postMessage(message, transfer);
  }
}
