"use client";

import styles from "@/components/admin/office/Office.module.css";

/** Pengaman halaman Kantor: tampilkan pesan error (untuk dilaporkan) + tombol coba lagi, bukan layar kosong. */
export default function KantorError({ error, retry }: { error: unknown; retry: () => void }) {
  const message = error instanceof Error ? error.message : String(error);
  const digest = (error as { digest?: string } | null)?.digest;
  return (
    <div className={styles.pageError} role="alert">
      <div className={styles.sceneError}>
        <strong>Halaman Kantor gagal dimuat.</strong>
        <span>Kirim pesan di bawah ini ke developer kalau terulang.</span>
        <code>
          {message || "Error tanpa pesan"}
          {digest ? ` (digest ${digest})` : ""}
        </code>
        <button type="button" onClick={() => retry()}>
          Coba lagi
        </button>
      </div>
    </div>
  );
}
