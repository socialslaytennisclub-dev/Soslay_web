/** "Anitya Ayu Silfia" → "AA", "@vikayusti" → "VI". */
export function initials(name: string): string {
  const words = name.replace(/^@/, "").trim().split(/\s+/);
  // Array.from: per karakter, bukan per UTF-16 (nama diawali emoji tidak terpotong setengah).
  if (words.length > 1) return (Array.from(words[0])[0] + Array.from(words[1])[0]).toUpperCase();
  return Array.from(words[0]).slice(0, 2).join("").toUpperCase();
}

/** "@user" dari isian bebas ("user", "@user", "instagram.com/user"). */
export function normalizeHandle(raw: string): string {
  const h = raw.trim().replace(/^https?:\/\/[^/]+\//, "").replace(/^@+/, "").replace(/\/.*$/, "");
  return h ? `@${h}` : "";
}

/**
 * Username Instagram dari isian bebas ("@Nama", "nama", "instagram.com/nama/?hl=id") → "nama"; null bila bukan
 * username valid (mis. berspasi) — aturan sama dengan SQL instagram_handle().
 */
export function instagramUsername(raw: string | null | undefined): string | null {
  const h = (raw ?? "")
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?(instagram\.com|instagr\.am)\//i, "")
    .replace(/[/?#].*$/, "")
    .replace(/^@+/, "")
    .toLowerCase();
  return /^[a-z0-9._]{1,30}$/.test(h) ? h : null;
}

/** "Faqih Muflihun" → "Faqih". */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** Nama tim ganda dari nama depan: ["Arya Putra", "Ratna Sari"] → "Arya + Ratna". */
export const teamName = (team: string[]) => team.map(firstName).join(" + ");

/** Link booking (Kuyy): "kuyy.id/x" → "https://kuyy.id/x"; kosong → ""; null kalau bukan URL http(s). */
export function normalizeBookingUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return "";
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** "Rally in Paradise · Bali" → "rally-in-paradise-bali" (maks 60 karakter). */
export const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

/** Nama dalam format pembanding: spasi dirapikan (nama impor Kuyy sering berspasi dobel / di ujung). */
export const normName = (value: string | null) => (value ?? "").trim().replace(/\s+/g, " ");

/** Escape karakter wildcard LIKE/ILIKE (\ % _) supaya isian dicari apa adanya. */
export const likeEscape = (value: string) => value.replace(/[\\%_]/g, "\\$&");

/** Teks aman untuk HTML / XML (isi elemen & atribut). */
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
