/**
 * Rilis satu PR ke database LIVE dari laptop owner: ambil kode branch PR, backup database live,
 * minta konfirmasi, lalu jalankan migrasi (`npm run db:migrate`).
 *
 *   npm run rilis:live -- <nama-branch>
 *
 * Alamat database = DATABASE_URL di web/.env.local (mengalahkan nilai di terminal, supaya backup
 * dan migrasi pasti ke database yang sama). Alamat, user & password tidak pernah dicetak: password
 * dikirim lewat PGPASSWORD dan semua keluaran perintah lain disaring.
 * Butuh pg_dump & pg_restore (PostgreSQL client) dengan versi ≥ versi server Supabase.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import * as util from "node:util";

const webDir = path.resolve(import.meta.dirname, "..");
let backToMain = ""; // diisi setelah pindah branch
const ok = (message) => console.log(`✓ ${message}`);
const stop = (message) => {
  console.error(`\n✗ ${message}\n  Tidak ada yang diubah di database.${backToMain}`);
  process.exit(1);
};
if (!util.parseEnv) stop("Node.js di laptop ini terlalu lama. Pasang Node 22 dari https://nodejs.org lalu ulangi.");

// Semua yang bisa membocorkan alamat database (termasuk IP) diganti *** sebelum dicetak.
let secrets = [];
const redact = (text = "") =>
  secrets.reduce((out, s) => out.replaceAll(s, "***"), text).replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "***");

const run = (cmd, args, options = {}) => {
  const result = spawnSync(cmd, args, { cwd: webDir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
  return { ...result, out: redact(`${result.stdout ?? ""}${result.stderr ?? ""}`).trim() };
};
const git = (...args) => run("git", args, { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });

const installHelp = (version = "17") => `
  Pasang PostgreSQL client versi ${version} (sekali saja), lalu jalankan ulang perintah ini:
  • Mac:     brew install postgresql@${version}
             lalu: echo 'export PATH="$(brew --prefix postgresql@${version})/bin:$PATH"' >> ~/.zshrc
             tutup & buka lagi Terminal.
  • Windows: unduh installer PostgreSQL ${version} di https://www.postgresql.org/download/windows/
             (cukup centang "Command Line Tools"), lalu buka terminal baru.
  Cek: pg_dump --version  (harus ${version} atau lebih baru).`;

// ── 1. Nama branch ──────────────────────────────────────────────────────────
const branch = process.argv[2]?.trim();
if (!branch) stop("Nama branch belum diisi. Contoh: npm run rilis:live -- improvement-18-des-contoh");
if (branch === "main" || git("check-ref-format", "--branch", branch).status !== 0)
  stop(`"${branch}" bukan nama branch PR yang valid (main tidak boleh).`);

// ── 2. Ambil kode branch PR ────────────────────────────────────────────────
if (git("status", "--porcelain", "--untracked-files=no").out)
  stop("Ada perubahan file yang belum disimpan (commit) di laptop ini. Simpan atau buang dulu, lalu ulangi.");

const fetched = git("fetch", "origin", "+refs/heads/main:refs/remotes/origin/main", `+refs/heads/${branch}:refs/remotes/origin/${branch}`);
if (fetched.status !== 0) {
  if (/couldn't find remote ref/i.test(fetched.out)) stop(`Branch "${branch}" tidak ada di GitHub. Cek lagi namanya di halaman PR.`);
  if (/auth|could not read username|permission denied|repository not found|403/i.test(fetched.out))
    stop("Tidak bisa masuk ke GitHub. Login dulu (mis. GitHub Desktop atau `gh auth login`) dan pastikan akunmu punya akses ke repo ini.");
  stop(`Gagal mengambil kode dari GitHub:\n${fetched.out}`);
}
const switched = git("switch", branch);
if (switched.status !== 0) stop(`Gagal pindah ke branch "${branch}":\n${switched.out}`);
const pulled = git("merge", "--ff-only", `origin/${branch}`);
if (pulled.status !== 0) stop(`Kode branch di laptop berbeda dengan GitHub, tidak bisa disamakan otomatis:\n${pulled.out}`);
backToMain = `\n  Laptop sekarang di branch ${branch}. Kembali ke main: git switch main`;
ok(`Kode branch ${branch} sudah terbaru.`);

// File migrasi lama yang diubah/dihapus/diganti nama tidak akan dijalankan ulang oleh db:migrate.
const edited = git("diff", "--name-only", "--diff-filter=MDR", "origin/main...HEAD", "--", "supabase/migrations").out;
if (edited) stop(`PR ini mengubah file migrasi lama — jangan merge, kabari developer:\n${edited}`);
// db:migrate menjalankan SEMUA file .sql di folder, termasuk yang belum ada di Git.
const untracked = git("ls-files", "--others", "--exclude-standard", "supabase/migrations").out;
if (untracked) stop(`Ada file migrasi di laptop yang tidak ada di GitHub — pindahkan/hapus dulu:\n${untracked}`);

// ── 3. Alamat database live (tidak pernah dicetak) ──────────────────────────
const envFile = path.join(webDir, ".env.local");
const databaseUrl = existsSync(envFile) ? util.parseEnv(readFileSync(envFile, "utf8")).DATABASE_URL?.trim() : undefined;
if (!databaseUrl) stop("DATABASE_URL belum diisi di web/.env.local (alamat database live, lihat .env.example).");
let url;
try {
  url = new URL(databaseUrl);
} catch {}
if (!url || !/^postgres(ql)?:$/.test(url.protocol)) stop("DATABASE_URL di web/.env.local bukan alamat Postgres yang valid.");
const decode = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    stop("Password/user di DATABASE_URL berisi tanda % yang tidak valid. Salin ulang Connection string dari Supabase.");
  }
};
// Koneksi pg_dump lewat variabel PG* (bukan argumen), supaya alamat tidak terlihat di daftar proses.
const pgEnv = {
  ...process.env,
  PGHOST: url.hostname,
  PGPORT: url.port || "5432",
  PGUSER: decode(url.username),
  PGPASSWORD: decode(url.password),
  PGDATABASE: decode(url.pathname.slice(1)) || "postgres",
  PGSSLMODE: url.searchParams.get("sslmode") ?? "prefer",
  PGCONNECT_TIMEOUT: "20",
};
secrets = [...new Set([databaseUrl, url.hostname, url.username, url.password, pgEnv.PGUSER, pgEnv.PGPASSWORD])]
  .filter((s) => s.length >= 3)
  .sort((a, b) => b.length - a.length); // yang panjang dulu

// ── 4. Backup ──────────────────────────────────────────────────────────────
for (const bin of ["pg_dump", "pg_restore"])
  if (run(bin, ["--version"]).status !== 0) stop(`${bin} belum terpasang di laptop ini.${installHelp()}`);

const stamp = new Date().toLocaleString("sv-SE").replace(" ", "_").replaceAll(":", "-"); // 2026-12-18_21-05-00
const backupName = `backups/live-${stamp}.dump`; // relatif ke web/
const backupFile = path.join(webDir, backupName);
mkdirSync(path.dirname(backupFile), { recursive: true });
console.log("… Membuat backup database live (bisa beberapa menit)…");
const dumped = run("pg_dump", ["--format=custom", "--schema=public", "--no-password", `--file=${backupFile}.partial`], { env: pgEnv });
if (dumped.status !== 0) {
  rmSync(`${backupFile}.partial`, { force: true });
  const server = /server version:\s*(\d+)/i.exec(dumped.out)?.[1];
  if (server) stop(`Versi pg_dump di laptop lebih lama dari database (versi ${server}).${installHelp(server)}`);
  stop(`Backup gagal, migrasi tidak dijalankan:\n${dumped.out}`);
}
renameSync(`${backupFile}.partial`, backupFile);

const listed = run("pg_restore", ["--list", backupFile]);
const tables = listed.stdout.split("\n").filter((line) => line.includes(" TABLE DATA ")).length;
if (listed.status !== 0 || !tables)
  stop(`File backup kosong atau tidak terbaca, migrasi tidak dijalankan.\n  File: web/${backupName}`);
const sizeMb = (statSync(backupFile).size / 1024 / 1024).toFixed(1);
ok(`Backup tersimpan: web/${backupName} (${sizeMb} MB, ${tables} tabel)`);

// ── 5. Ringkasan & konfirmasi ──────────────────────────────────────────────
// Migrasi baru = file di branch yang belum tercatat di schema_migrations live (dibaca dari backup,
// tanpa koneksi tambahan). Tabel catatan belum ada → tidak bisa dihitung; db:migrate yang menentukan.
let pending;
if (/ TABLE DATA public schema_migrations /.test(listed.stdout)) {
  const lines = run("pg_restore", ["--data-only", "--table=schema_migrations", backupFile]).stdout.split("\n");
  const start = lines.findIndex((line) => line.startsWith("COPY public.schema_migrations "));
  if (start >= 0) {
    const applied = new Set(lines.slice(start + 1, lines.indexOf("\\.", start)).map((line) => line.split("\t")[0]));
    pending = readdirSync(path.join(webDir, "supabase/migrations")).filter((f) => f.endsWith(".sql") && !applied.has(f)).sort();
  }
}
if (pending?.length === 0) {
  console.log(`\n✓ Tidak ada migrasi baru untuk database live — database tidak perlu diubah.\n  Sekarang langsung merge PR di GitHub, lalu: git switch main && git pull`);
  process.exit(0);
}
console.log(`
──────────── Ringkasan ────────────
Branch      : ${branch}
Migrasi baru: ${pending ? `${pending.length}\n${pending.map((f) => `  • ${f}`).join("\n")}` : "belum bisa dihitung (catatan migrasi belum ada di database) — db:migrate yang menentukan"}
Backup      : web/${backupName}
Database    : LIVE (DATABASE_URL di web/.env.local)
───────────────────────────────────`);
const rl = createInterface({ input: process.stdin, output: process.stdout });
rl.on("SIGINT", () => rl.close()); // Ctrl+C / input habis = batal
const answer = await Promise.race([
  rl.question("Ketik YA lalu Enter untuk menjalankan migrasi ke database LIVE (selain itu = batal): "),
  new Promise((resolve) => rl.once("close", () => resolve(""))),
]);
rl.close();
if (answer.trim().toUpperCase() !== "YA") stop("Dibatalkan.");

// ── 6. Migrasi (script db:migrate yang sudah ada) ─────────────────────────
console.log("… Menjalankan migrasi…");
const migrated = run(process.execPath, ["scripts/db-migrate.mjs"], { env: { ...process.env, DATABASE_URL: databaseUrl } }); // = npm run db:migrate
if (migrated.out) console.log(migrated.out);
if (migrated.status !== 0) {
  console.error(`\n✗ Migrasi GAGAL. JANGAN merge PR dulu — kabari developer.
  Tiap migrasi berjalan dalam transaksi: yang gagal dibatalkan, yang sebelumnya (bila ada) sudah terpasang.
  Backup sebelum migrasi: web/${backupName} (cara restore ada di README).`);
  process.exit(1);
}
console.log(`\n✓ Migrasi selesai. Sekarang merge PR di GitHub, lalu: git switch main && git pull`);
