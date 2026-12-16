"use client";

/** Pengaman halaman Kantor: tampilkan pesan error (untuk dilaporkan) + tombol muat ulang, bukan layar kosong. */
export default function KantorError({ error, retry }: { error: unknown; retry: () => void }) {
  const message = error instanceof Error ? error.message : String(error);
  const digest = error instanceof Error && "digest" in error ? String((error as { digest?: unknown }).digest ?? "") : "";
  return (
    <div role="alert" style={{ display: "grid", gap: 8, maxWidth: 520, margin: "48px auto", padding: 20, borderRadius: 12, background: "#fff", color: "#474b60", textAlign: "center" }}>
      <strong style={{ color: "#0d0f3a" }}>Halaman Kantor gagal dimuat.</strong>
      <span>Kirim pesan di bawah ini ke developer kalau terulang.</span>
      <code style={{ fontSize: 12, color: "#b42318", wordBreak: "break-word" }}>
        {message || "Error tanpa pesan"}
        {digest ? ` (digest ${digest})` : ""}
      </code>
      <button type="button" onClick={() => retry()} style={{ justifySelf: "center", padding: "6px 14px", border: 0, borderRadius: 8, background: "#0d0f3a", color: "#fff", cursor: "pointer" }}>
        Muat ulang
      </button>
    </div>
  );
}
