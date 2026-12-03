-- Deskripsi activity & trip (Tennis Escape) maksimal 5.000 karakter (sebelumnya 500) — teks event Kuyy panjang (aturan main,
-- inklusi, link) bisa disalin utuh. Batas yang sama: SESSION_DESCRIPTION_MAX di src/lib/session-limits.ts.
alter table sessions drop constraint if exists sessions_description_check;
alter table sessions add constraint sessions_description_check check (char_length(description) <= 5000);

-- Trip: sebelumnya hanya dibatasi form (500); deskripsi trip juga disalin ke activity trip → batas sama.
alter table trips drop constraint if exists trips_description_check;
alter table trips add constraint trips_description_check check (char_length(description) <= 5000);
