# MCP Slay Club — import activity lewat Claude

Admin cukup chat ke Claude: kirim link event Kuyy + file export peserta (.xlsx). Claude membaca keduanya,
menunjukkan preview, lalu membuat activity + peserta di Slay Club. Aturannya sama persis dengan
**Activities → Import dari Kuyy** di admin.

Endpoint: `https://www.slayclub.id/api/mcp` (MCP Streamable HTTP, tanpa sesi).
Kode: `web/src/app/api/mcp/route.ts`, `web/src/server/mcp/*`.

## Alat (tools)

| Alat | Fungsi |
|---|---|
| `list_venues` | Daftar venue & tipe activity |
| `preview_activity_import` | Cek tanpa menyimpan: venue yang dipakai, member yang cocok, yang belum daftar (ghost), yang dilewati |
| `import_activity` | Buat activity + masukkan peserta (setelah admin setuju dengan preview). Opsional `cover_url` = gambar event Kuyy (static.kuyy.app): server mengunduh & meng-upload ke bucket `session-covers`, lalu jadi foto cover. Foto gagal diunduh → activity tetap dibuat tanpa cover |
| `set_activity_cover` | Pasang / ganti foto cover activity yang sudah ada dengan gambar event Kuyy |
| `list_participants` | Daftar peserta: nomor registrasi, sumber, status bayar, tanggal bayar, check-in, bisa dihapus atau alasannya |
| `import_participants` | Impor peserta Kuyy ke activity yang sudah ada. `dry_run: true` menampilkan kecocokan member + peringatan (username Kuyy kosong, mungkin sudah ada dengan nomor registrasi lain) |
| `update_participant_payment` | Ubah nominal / status / jalur bayar impor Kuyy & tambahan admin. Impor lama yang username-nya kosong wajib menyertakan `kuy_username`; `paid_on` = tanggal bayar (catatan, Keuangan memakai tanggal activity) |
| `remove_participant` | Hapus peserta yang belum check-in & tidak ada di line-up / skor; setelah activity selesai hanya impor Kuyy & tambahan admin. Tanpa `confirm: true` hanya pratinjau, termasuk koreksi minus di Keuangan |
| `generate_lineup` | Line-up acak mabar per ronde (Americano / Rotating Partner) — aturan sama dengan tombol "Generate otomatis / Acak ulang" admin. Default pratinjau + kode acakan; simpan dengan `dry_run: false` + `code` yang sama (tersimpan persis sama dengan pratinjau) |
| `get_lineup` | Line-up tersimpan per ronde (Tim A vs Tim B, skor, yang istirahat) + ringkasan: jumlah main, partner berulang, istirahat dua ronde berturut-turut, selisih level tim, level & sumbernya, id pemain |
| `update_lineup` | Tukar pemain per ronde (main ↔ main, atau yang istirahat masuk menggantikan). Default pratinjau sebelum → sesudah + kode; simpan dengan `dry_run: false` + `code` yang sama |
| `finance_overview` | Keuangan: akun + saldo hari ini, kategori pemasukan / pengeluaran |
| `list_transactions` | Cari transaksi (tanggal, akun, jenis, kata kunci, nominal) — cek sudah dicatat atau belum |
| `record_transaction` | Catat pemasukan / pengeluaran / transfer (sama dengan Keuangan → Catat transaksi) |
| `record_kuyy_withdrawal` | Catat penarikan saldo Kuyy ke Pocket Social Slay (lihat bawah) |
| `record_reimbursement` | Catat reimburse dari Pocket Social Slay ke rekening pribadi owner sebagai pengeluaran sesuai barangnya |
| `update_transaction` | Ubah transaksi yang sudah ada (kode TRX-…): tanggal, nominal, akun, akun tujuan, biaya transfer, kategori, keterangan, pihak, catatan |
| `delete_transaction` | Hapus transaksi salah catat / dobel (biaya transfernya ikut terhapus; bisa dipulihkan di admin). Tanpa `confirm: true` hanya pratinjau |

Semua alat keuangan default `dry_run: true` (pratinjau); simpan dengan `dry_run: false` setelah admin setuju.
Transaksi dengan tanggal, nominal & akun yang sama ditahan (`allow_duplicate: true` bila memang transaksi baru).
Akun `MCP_ACTOR_EMAIL` butuh izin **Keuangan** di role-nya (lihat = Pencatat keuangan cukup untuk mencatat). Mengubah / menghapus transaksi yang dicatat orang lain butuh izin Keuangan penuh (edit); Pencatat hanya bisa mengoreksi catatannya sendiri.

Alat line-up menyimpan lewat aksi admin `saveLineup` (izin edit Activities, sama dengan `update_activity`).
Ronde yang sudah berskor tidak pernah diubah; lewat MCP ronde yang sudah dimulai (`current_round` /
`started_rounds` dari Panel Host, atau ronde live otomatis di jam jadwal) juga dikunci. Kode acakan =
`<seed>-<sidik jari>`; kode `update_lineup` = sidik jari + hasil tukarnya (swaps lain saat simpan → ditolak). Sidik jari berubah bila peserta aktif, level,
format court/ronde, ronde yang dimulai atau line-up tersimpan berubah sejak pratinjau → simpan ditolak, buat
pratinjau baru. Helper bersama admin & MCP: `web/src/lib/lineup-plan.ts`.

> Acak line-up mabar Sabtu ini. · Tukar Andi dengan Budi di ronde 3.

### Keuangan: dua sumber dana

- **Rekening BCA Social Slay** (akun utama).
- **Pocket Social Slay** — reimburse ke rekening pribadi owner keluar dari sini.

Migrasi `20261216000000_finance_pocket_account.sql` mengganti nama "Bank BCA" → "Rekening BCA Social Slay"
dan membuat akun Pocket bila belum ada.

**Penarikan saldo Kuyy** (`record_kuyy_withdrawal`, mode `auto`): tiket Kuyy sejak go-live sudah dicatat
otomatis sebagai pemasukan di akun *Saldo Kuyy*. Bagian penarikan yang ada di Saldo Kuyy dicatat sebagai
**transfer Saldo Kuyy → BCA** (bukan pemasukan lagi, supaya omzet tidak dobel); sisanya — tiket sebelum
go-live yang belum pernah tercatat — dicatat sebagai **pemasukan Tiket activity** di BCA. Potongan Kuyy →
pengeluaran *Biaya platform Kuyy*.

**Sejak 1 Des 2026** penarikan selalu dicatat sebagai **transfer penuh** Saldo Kuyy → **Pocket Social Slay** (tujuan bawaan; akun lain lewat `to_account`). Tiket bisa ditarik
sebelum activity-nya berjalan, sedangkan pemasukan tiket baru masuk Saldo Kuyy saat activity selesai — jadi
Saldo Kuyy boleh **minus sementara** dan tertutup sendiri saat activity-nya selesai (pemasukan tidak dobel).

> Catat penarikan Kuyy dari email ini: 2 Des Rp8.672.500 dan 11 Des Rp4.817.500.

**Reimburse** (`record_reimbursement`): pengeluaran dari Pocket, kategori sesuai barangnya, keterangan
"<barang> · dibayar <owner>", catatan "Reimburse dari Pocket Social Slay ke rekening pribadi <owner>".

Agoda / hotel / transport event RPD → kategori **RPD Modal** (HPP, jurnal "Biaya Produksi"; dibuat oleh migrasi yang sama).

> Catat reimburse Agoda Rp1.850.000 tanggal 10 Des, dibayar owner, kategori RPD Modal.

## Setup (sekali)

### 1. Buat kunci rahasia

Di Terminal:

```bash
openssl rand -hex 32
```

Simpan hasilnya — ini `MCP_TOKEN`. Siapa pun yang tahu kunci ini bisa membuat activity, jadi jangan dibagikan.

### 2. Isi Environment Variables di Vercel

Vercel → Project → Settings → Environment Variables (Production), lalu Redeploy:

| Nama | Isi | Type |
|---|---|---|
| `MCP_TOKEN` | hasil langkah 1 | Secret |
| `MCP_ACTOR_EMAIL` | email akun tim yang dipakai Claude, mis. email Super Admin | Plain |

`SUPABASE_SERVICE_ROLE_KEY` juga harus sudah terpasang (sudah dipakai fitur lain).

Semua tulisan lewat MCP tercatat atas nama akun `MCP_ACTOR_EMAIL` (Settings → Log aktivitas) dan memakai
izin role akun itu — akun itu wajib punya izin **edit Activities**. Kosongkan `MCP_TOKEN` untuk mematikan MCP.

### 3. Pasang connector di Claude

claude.ai (atau aplikasi Claude desktop) → **Settings → Connectors → Add custom connector**:

- Name: `Slay Club`
- URL: `https://www.slayclub.id/api/mcp?key=<MCP_TOKEN>`

Connector yang dipasang di claude.ai ikut muncul di aplikasi desktop dengan akun yang sama.

## Cara pakai

Di chat Claude (connector Slay Club aktif):

> Import event ini ke Slay Club: https://kuyy.app/a4bf7e06-… — file pesertanya terlampir.

Claude akan:
1. Membaca halaman event (judul, tanggal, jam, venue, harga, kuota, deskripsi) dan file peserta.
2. Memanggil `preview_activity_import` lalu menunjukkan ringkasan.
3. Setelah kamu bilang oke, memanggil `import_activity` dan memberi link activity di admin.

Catatan: Kuyy memblokir akses otomatis dari server. Kalau Claude tidak bisa membuka link Kuyy (mis. di
claude.ai web), pakai aplikasi Claude desktop / Claude in Chrome yang membuka halaman lewat browser, atau
tempel teks halaman event ke chat.

## Keamanan

- Kunci salah → ditolak (401). Kunci dibandingkan waktu-konstan; minimal 24 karakter.
- Ganti kunci: buat baru (langkah 1), ganti di Vercel + di URL connector, Redeploy.
- Kunci ada di URL connector (custom connector Claude tidak bisa mengirim header sendiri) → kunci ikut
  tercatat di log request Vercel. Batasi siapa yang bisa melihat log Vercel, jangan screenshot / bagikan URL
  itu, dan ganti kunci bila ada yang tidak berhak melihatnya. Klien yang bisa mengirim header (mis. Claude Code)
  sebaiknya memakai `Authorization: Bearer <MCP_TOKEN>` dengan URL tanpa `?key=`.
- Sebaiknya `MCP_ACTOR_EMAIL` = akun tim khusus untuk Claude (role dengan izin edit Activities saja), bukan
  akun pribadi Super Admin — sesi login & Log aktivitasnya jadi terpisah, dan kunci yang bocor hanya bisa
  menyentuh Activities.
