-- Toggle "Booking via Kuyy" per activity (admin › Tiket & kapasitas).
-- true (default, juga untuk semua sesi lama) = tombol Booking website membuka link Kuy / halaman Social Slay di Kuyy.
-- false = activity dibooking langsung dari website Soslay (alur booking web menyusul).
-- Kolom ikut terbaca publik lewat kebijakan RLS sessions yang sudah ada (select per baris, bukan per kolom).
alter table sessions add column if not exists book_via_kuy boolean not null default true;
