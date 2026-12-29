/**
 * Penulis file ke penyimpanan browser (OPFS). Harus di worker: Safari sebelum 26 hanya bisa menulis
 * lewat createSyncAccessHandle, yang tidak tersedia di halaman utama.
 */
type SyncHandle = { write(data: Uint8Array, options: { at: number }): number; truncate(size: number): void; flush(): void; close(): void };
type SyncFile = FileSystemFileHandle & { createSyncAccessHandle(): Promise<SyncHandle> };

export type OpfsRequest =
  | { id: number; op: "open"; dir: string; name: string }
  | { id: number; op: "write"; name: string; data: Uint8Array<ArrayBuffer>; position: number }
  | { id: number; op: "close"; name: string };
export type OpfsReply = { id: number; error?: string };

const open = new Map<string, SyncHandle>();

async function run(request: OpfsRequest) {
  if (request.op === "open") {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(request.dir, { create: true });
    const file = (await dir.getFileHandle(request.name, { create: true })) as SyncFile;
    const handle = await file.createSyncAccessHandle();
    handle.truncate(0);
    open.set(request.name, handle);
    return;
  }
  const handle = open.get(request.name);
  if (!handle) throw new Error(`File ${request.name} belum dibuka`);
  if (request.op === "write") {
    const written = handle.write(request.data, { at: request.position });
    if (written !== request.data.byteLength) throw new Error("Penyimpanan browser penuh");
    return;
  }
  handle.flush();
  handle.close();
  open.delete(request.name);
}

// Berurutan: membuka file bersifat async, tulisan berikutnya harus menunggu.
let queue = Promise.resolve();
self.onmessage = (event: MessageEvent<OpfsRequest>) => {
  const request = event.data;
  queue = queue.then(async () => {
    let error: string | undefined;
    try {
      await run(request);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    self.postMessage({ id: request.id, error } satisfies OpfsReply);
  });
};
