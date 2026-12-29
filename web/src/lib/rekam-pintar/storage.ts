import type { StreamTargetChunk } from "mediabunny";
import type { OpfsReply, OpfsRequest } from "./opfs.worker";

/** File video sementara di penyimpanan browser (OPFS). Tidak ada yang keluar dari perangkat. */
type RequestBody = OpfsRequest extends infer R ? (R extends OpfsRequest ? Omit<R, "id"> : never) : never;

const OPFS_DIR = "rekam-pintar";
let worker: Worker | null = null;
let nextId = 0;
const waiting = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();

function send(request: RequestBody, transfer: Transferable[] = []): Promise<void> {
  if (!worker) {
    worker = new Worker(new URL("./opfs.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<OpfsReply>) => {
      const waiter = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.error) waiter?.reject(new Error(data.error));
      else waiter?.resolve();
    };
    worker.onerror = (event) => {
      for (const waiter of waiting.values()) waiter.reject(new Error(event.message || "Penyimpanan browser gagal dimuat"));
      waiting.clear();
      worker = null;
    };
  }
  const target = worker;
  return new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    target.postMessage({ ...request, id }, transfer);
  });
}

/** Tujuan tulis untuk Mediabunny: potongan video → file di browser. */
export function fileStream(name: string): WritableStream<StreamTargetChunk> {
  return new WritableStream<StreamTargetChunk>({
    start: () => send({ op: "open", dir: OPFS_DIR, name }),
    write: async ({ data, position }) => {
      const copy = data.slice();
      try {
        await send({ op: "write", name, data: copy, position }, [copy.buffer]);
      } catch (error) {
        // Stream yang gagal tidak memanggil close/abort, padahal file yang terkunci tidak bisa dihapus.
        await send({ op: "close", name }).catch(() => {});
        throw error;
      }
    },
    close: () => send({ op: "close", name }),
    abort: () => send({ op: "close", name }),
  });
}

const directory = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(OPFS_DIR, { create: true });

export async function readFile(name: string): Promise<File> {
  return (await (await directory()).getFileHandle(name)).getFile();
}

export async function removeFiles(names: string[]) {
  const dir = await directory();
  await Promise.all(names.map((name) => dir.removeEntry(name).catch(() => {})));
}

/** Hapus file yang tidak dimiliki rekaman mana pun (sisa tab yang tertutup mendadak). */
export async function removeOrphans(keep: Set<string>) {
  const dir = (await directory()) as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
  const orphans: string[] = [];
  for await (const name of dir.keys()) if (!keep.has(name)) orphans.push(name);
  await removeFiles(orphans);
}

/** Byte yang masih boleh dipakai situs ini (perkiraan browser). null = tidak diketahui. */
export async function freeSpace(): Promise<number | null> {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    return quota === undefined ? null : quota - (usage ?? 0);
  } catch {
    return null;
  }
}
