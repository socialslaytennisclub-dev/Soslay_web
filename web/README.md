# Soslay Web

Website Soslay (Next.js 16 · App Router · TypeScript · CSS Modules). Desain: Figma "Soslay - Development".

```bash
npm install
npm run dev        # http://localhost:3000
```

- `/` — Homepage
- `/design-system` — styleguide: semua token & komponen UI dirender dari kode produksi
- `/admin` · `/admin/members` · `/admin/members/[id]` — Admin CMS & CRM tahap 1 (Overview, Members, Member Detail). Data demo sampai Supabase tersambung — lihat `docs/04-DATABASE.md`
- `/masuk` · `/daftar` — login & registrasi member (validasi di client; belum ada backend)
- `/akun` · `/akun/profil` · `/akun/aktivitas` · `/akun/order` — member area (Dashboard, Profile, My Activities, Order/keranjang). `/keranjang` → redirect ke `/akun/order`.

## Struktur

```
src/
├─ app/                     # route — hanya menyusun komponen, tanpa style/logic sendiri
│  ├─ page.tsx              # homepage
│  └─ design-system/        # styleguide
├─ styles/
│  ├─ tokens.css            # DESIGN TOKENS (1:1 dengan variable Figma) — satu-satunya sumber warna/spacing/radius
│  └─ base.css              # reset & style elemen dasar
├─ components/
│  ├─ ui/                   # design system primitives (Button, Text, Icon, MediaCard, StatCard, ProductCard, …)
│  ├─ layout/               # Navbar, Footer
│  ├─ sections/             # section yang dipakai di banyak halaman (InstagramFeed)
│  ├─ home/                 # section khusus homepage
│  └─ member/               # member area: header, tab, kartu dashboard, form profil, keranjang
├─ hooks/                   # logic/behaviour (useScrolled, useDisclosure, useAutoRotate, useDragScroll, useCountUp, …)
├─ lib/                     # helper murni (format Rupiah, cx, array, text)
├─ content/                 # copy, gambar & link (nanti diganti data CMS)
└─ fonts/                   # Chillax Bold (wordmark)
```

Setiap komponen = `Nama.tsx` (markup) + `Nama.module.css` (styling). Behaviour interaktif ada di `hooks/`, bukan di komponen.

## Animasi (GSAP)

Semua animasi ada di `src/animations/` dan dijalankan oleh `<MotionProvider>` (`src/components/motion/`). Komponen **tidak** berisi logic animasi — cukup beri atribut:

| Atribut | Efek |
|---|---|
| `data-anim="split"` | Judul: baris naik dari balik mask (SplitText) — otomatis di `<SectionIntro>` |
| `data-anim="fade-up"` | Naik + fade saat masuk layar — otomatis untuk deskripsi `<SectionIntro>` |
| `data-anim="reveal"` | Kartu foto: clip-path terbuka dari bawah + foto zoom-out (`data-anim-delay="0.1"` opsional) |
| `data-anim="stagger"` | Anak-anaknya muncul berurutan (`data-anim-from="right"` untuk geser horizontal) |
| `data-parallax="-8"` | Parallax `yPercent` saat scroll (desktop) |
| `data-cursor="Lihat"` | Kursor custom membesar + label saat hover — otomatis di `ProductCard` & `SocialPostCard` |
| `data-magnetic` | Tombol tertarik ke kursor — otomatis di `<Button>` varian arrow/primary/social |
| `data-marquee` / `data-marquee-track` | Marquee yang bereaksi pada kecepatan & arah scroll |

- **ScrollSmoother** (smooth scroll) + kursor custom + magnetic hanya aktif di pointer halus (mouse). HP/tablet memakai scroll native.
- `prefers-reduced-motion: reduce` → tidak ada animasi sama sekali, konten tampil statis.
- Elemen `[data-anim]` disembunyikan via CSS sebelum JS jalan (anti-flash), dengan fallback tampil setelah 4 detik bila JS gagal.
- Navbar (fixed) harus berada **di luar** `<MotionProvider>`.
- Debug (dev): `window.gsap`, `window.ScrollTrigger` tersedia di DevTools.
- **Member area**: layout `/akun` tetap ter-mount saat pindah tab, jadi isi tab memakai animasi CSS (`TabPanel`), bukan `data-anim`. `position: sticky` tidak jalan di dalam ScrollSmoother — pakai `pinWithin()` (`src/animations/pin.ts`); scroll ke elemen pakai `scrollToElement()`.

## Aturan

1. **Jangan pakai hex/px mentah di komponen** — pakai token `var(--color-*)`, `var(--space-*)`, `var(--radius-*)`.
2. **Import komponen UI dari `@/components/ui`** (barrel), jangan bikin varian baru di luar folder `ui/`.
3. **Teks pakai `<Text variant="…">`** — nama variant = nama text style Figma (`heading-42`, `title-28`, `body-16`, …).
4. **Ikon pakai `<Icon name="…">`** — SVG dari Figma di `public/icons`, warnanya ikut `currentColor`.
5. Gambar di `public/images` berformat **WebP**. Gambar baru (JPG/PNG) cukup ditaruh di sana lalu jalankan `npm run images` — otomatis dikonversi ke WebP + dibuatkan blur placeholder (`src/lib/image-placeholders.json`). Di komponen: `<Image src={src} {...blurProps(src)} sizes="…" />`.
6. Responsif mobile-first: breakpoint `768px` (tablet) dan `1200px` (desktop = layout Figma 1440).

## Database preview (link preview Vercel)

Link preview dari tiap PR memakai **database Supabase terpisah** (data contoh), bukan database member asli. Production tidak berubah.

### Cara kerjanya
- **Isi awal**: sekali, `npm run db:setup` ke project Supabase preview → semua migrasi + data contoh (`supabase/seed.sql`).
- **Migrasi baru**: PR yang mengubah `web/supabase/migrations` otomatis menjalankan workflow *Migrasi database preview* (`.github/workflows/preview-db-migrate.yml`): uji di PGlite, lalu `npm run db:migrate` ke database preview. Hasilnya di tab *Checks* PR. Migrasi production tetap terpisah.
- **Pengaman**: hanya di pull request (bukan push ke `main`, bukan fork). `scripts/check-preview-target.mjs` membatalkan migrasi kecuali alamat di secret berisi Reference ID project preview dan tidak berisi Reference ID production; alamat tidak pernah dicetak. Script ikut versi PR, jadi secret repo ini **hanya** boleh berisi database preview.
- **File migrasi yang sudah ter-push di PR dianggap final**: perbaikan dibuat sebagai file migrasi baru (mengubah file yang sudah terpasang membuat workflow gagal).
- Database preview dipakai bersama semua PR, jadi bisa berisi migrasi PR yang belum/tidak jadi di-merge. Kalau kacau, buat ulang dengan langkah 1–5 di bawah. Project gratis bisa *pause* bila lama tidak dipakai → *Restore* di Supabase (batas 2 project gratis per akun).

### Langkah owner (sekali setup — memegang kunci, bukan untuk developer)
1. Buat project Supabase baru untuk preview (gratis, region **Singapore**), terpisah dari production.
2. Isi database preview dari laptop, di folder `web/`: jalankan `npm run db:setup` dengan `DATABASE_URL` = *Connection string* project **preview** (mode **Session pooler**) **hanya untuk perintah itu** — nilai dari terminal mengalahkan `.env.local`, jadi `.env.local` tidak perlu diubah. Script menolak jalan kalau tabel Soslay sudah ada.
3. Vercel → *Settings → Environment Variables*, scope **Preview** saja: `NEXT_PUBLIC_SUPABASE_URL` dan `NEXT_PUBLIC_SUPABASE_ANON_KEY` dari project preview (plus `SUPABASE_SERVICE_ROLE_KEY` preview bila perlu fitur undang anggota). Scope **Production** jangan diubah; kalau variabel lama berlaku untuk semua environment, batasi dulu ke Production lalu tambahkan versi Preview. Kosongkan `GMAIL_USER` / `GMAIL_APP_PASSWORD` di scope Preview supaya preview tidak mengirim email.
4. Supabase preview → *Authentication → URL Configuration*: Site URL dan Redirect URLs untuk domain preview Vercel (mis. `https://*-<tim>.vercel.app/**`).
5. Buat akun admin preview: *Authentication → Users → Add user*, lalu jadikan Super Admin dengan SQL di `docs/04-DATABASE.md` (Setup Supabase langkah 4) — dijalankan di SQL Editor project **preview**.
6. GitHub repo → *Settings → Secrets and variables → Actions*, tambahkan tiga secret:
   - `PREVIEW_DATABASE_URL` = *Connection string* project **preview** (mode Session pooler).
   - `PREVIEW_SUPABASE_REF` = *Reference ID* project **preview** (Supabase → Project Settings → General; 20 huruf/angka, bukan password).
   - `PRODUCTION_SUPABASE_REF` = *Reference ID* project **production** (tempat yang sama di project production).
7. Redeploy salah satu PR, buka link preview-nya, login admin, buka `/admin/kantor`.

## Rilis ke database live (`npm run rilis:live`)

Untuk PR yang punya migrasi database. Dijalankan **owner** dari laptop, di folder `web/`, **sebelum** merge PR:

```bash
npm run rilis:live -- <nama-branch-PR>
```

Yang terjadi, tiap langkah ditandai ✓ / ✗ (berhenti di langkah yang gagal):
1. Kode branch PR diambil dari GitHub (berhenti kalau ada perubahan file yang belum di-commit, branch tidak ada, belum login GitHub, PR mengubah file migrasi lama, atau PR belum diperbarui dari main).
2. Database live di-backup ke `web/backups/live-<tanggal>_<jam>.dump` (folder ini tidak ikut ke GitHub), lalu dicek tidak kosong. Backup gagal/kosong → migrasi tidak jalan.
3. Ringkasan (branch, migrasi yang belum terpasang di live, file backup) → ketik `YA` untuk lanjut; jawaban lain = batal, database tidak berubah.
4. Migrasi dijalankan dengan script migrasi yang sudah ada (`db:migrate`), lalu: **merge PR di GitHub** (hanya kalau commit terakhir PR masih sama dengan yang tertulis di layar) dan kembali ke main (`git switch main && git pull`).

Tidak ada migrasi yang belum terpasang → tetap di-backup, langsung merge.

- Alamat database diambil dari `DATABASE_URL` di `web/.env.local` (= database live). Alamat & password tidak pernah tampil di layar.
- Butuh **pg_dump / pg_restore** (PostgreSQL client) dengan versi ≥ versi database Supabase (Supabase → Project Settings → Infrastructure). Belum terpasang atau versinya lebih lama → perintah berhenti dan menampilkan cara memasangnya (Mac: `brew install postgresql@17`).
- Backup = semua tabel aplikasi (schema `public`: member, activity, keuangan, dll.). Akun login (Supabase Auth) tidak ikut — migrasi kita tidak mengubah datanya.
- **Backup berisi data member**: jangan dibagikan. Folder `web/backups/` makin besar tiap rilis → hapus file lama secara manual (mis. simpan 5 terakhir).

### Mencoba dulu ke database preview (tanpa menyentuh live)
1. Tambahkan satu baris di `web/.env.local`: `PREVIEW_DATABASE_URL="<alamat database preview>"` (Supabase project preview → Connect → Session pooler). `DATABASE_URL` live tidak perlu diubah.
2. Jalankan `npm run rilis:live -- <branch-PR> --preview`. Layar menulis **PREVIEW**, backup bernama `backups/preview-….dump`.
3. Cek backup & daftar "Migrasi baru", lalu ketik `tidak` (database tidak diubah), dan `git switch main`.

### Restore (hanya owner, manual — tidak pernah otomatis)
Hanya kalau migrasi merusak data, dan sebaiknya didampingi developer.
1. Cek isi backup: `pg_restore --list --file=backups/restore.list backups/live-<tanggal>_<jam>.dump`, lalu buka `backups/restore.list`.
2. Hapus baris yang berisi `SCHEMA - public` dari `backups/restore.list` (baris itu tidak boleh di-drop di Supabase), lalu kembalikan tabel aplikasi (menimpa isi schema `public` dengan isi backup; alamat = *Connection string* Supabase mode Session pooler). Berjalan **semua atau tidak sama sekali**: kalau ada error, database tidak berubah.
   ```bash
   pg_restore --clean --if-exists --no-owner --single-transaction --exit-on-error --use-list=backups/restore.list --dbname="<alamat database>" backups/live-<tanggal>_<jam>.dump
   ```
   Error "cannot drop … because other objects depend on it" berarti ada objek di luar backup (mis. trigger pendaftaran member di Supabase Auth) yang bergantung pada tabel/fungsi itu → kabari developer untuk langkah khusus. Setelah berhasil, buka admin dan cek datanya.
