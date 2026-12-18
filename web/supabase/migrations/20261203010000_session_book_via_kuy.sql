-- Toggle "Booking via Kuyy" per activity (admin › Tiket & kapasitas).
-- true (default, juga untuk semua sesi lama) = tombol Booking website membuka link Kuy / halaman Social Slay di Kuyy.
-- false = activity dibooking langsung dari website Soslay (alur booking web menyusul).
-- Kolom ikut terbaca publik lewat kebijakan RLS sessions yang sudah ada (select per baris, bukan per kolom).
-- Ditambah tanpa default lalu default dipasang terpisah (hasil sama): Postgres versi baru menolak ADD COLUMN
-- ber-default di sessions (lihat 20261106040000_trips.sql).
do $$ begin
  if not exists (select 1 from pg_attribute where attrelid = 'sessions'::regclass and attname = 'book_via_kuy' and not attisdropped) then
    alter table sessions add column book_via_kuy boolean;
    alter table sessions alter column book_via_kuy set default true, disable trigger user;   -- isi baris lama tanpa memicu trigger (updated_at dll.)
    update sessions set book_via_kuy = true;
    alter table sessions enable trigger user, alter column book_via_kuy set not null;
  end if;
end $$;
