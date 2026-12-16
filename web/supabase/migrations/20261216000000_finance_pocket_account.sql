-- ═══ Dua sumber dana Social Slay: Rekening BCA & Pocket ═══════════════════════
-- Uang Social Slay ada di dua tempat:
--   · Rekening BCA Social Slay  — akun utama (system_key bank_main): penarikan saldo Kuyy masuk ke sini.
--   · Pocket Social Slay        — kantong terpisah untuk belanja operasional; reimburse ke rekening
--                                 pribadi owner (barang yang dibayar owner dulu) keluar dari sini.
-- Aman dijalankan ulang: nama akun utama hanya diganti bila masih nama bawaan "Bank BCA", dan Pocket
-- hanya dibuat bila belum ada akun bernama "...pocket...".

update finance_accounts
set name = 'Rekening BCA Social Slay', note = coalesce(nullif(note, 'Akun utama'), 'Akun utama · penarikan saldo Kuyy masuk ke sini')
where system_key = 'bank_main' and name = 'Bank BCA';

insert into finance_accounts (name, type, system_key, note, is_system, sort_order)
select 'Pocket Social Slay', 'bank', 'pocket', 'Kantong belanja operasional · reimburse ke rekening pribadi owner keluar dari sini', false, 2
where not exists (select 1 from finance_accounts where system_key = 'pocket' or name ilike '%pocket%');

-- Kata kunci saran kategori di import jurnal: penarikan Kuyy = tiket (sudah ada "withdraw"), tambah "penarikan".
insert into finance_category_keywords (category_id, keyword, kind)
select id, 'penarikan saldo', kind from finance_categories where system_key = 'ticket'
on conflict (category_id, keyword) do nothing;

-- Kategori pengeluaran "RPD Modal": modal (biaya) event RPD — tiket kereta / pesawat, sewa Hiace, hotel Agoda, dll.
-- Masuk baris HPP di Laba Rugi; di export jurnal tetap "Biaya Produksi" seperti sheet akuntansi.
insert into finance_categories (name, kind, report_group, journal_account, note, sort_order)
values ('RPD Modal', 'expense', 'cogs', 'Biaya Produksi', 'Modal event RPD: transport, hotel (Agoda), dll.', 18)
on conflict (name, kind) do nothing;

insert into finance_category_keywords (category_id, keyword, kind)
select c.id, k.keyword, c.kind
from finance_categories c
cross join (values ('rpd'), ('agoda'), ('hiace')) as k(keyword)
where c.name = 'RPD Modal' and c.kind = 'expense'
on conflict (category_id, keyword) do nothing;
