-- Pegawai baru di Kantor: Andy (Produk), Steve, Arif, Putri (Development). Nadia (PM) mulai aktif.
-- Tanpa baris di sini karakter tidak tampil di production dan update_office_status menolak id-nya.
insert into office_agents (id, name, role, role_short, room, channels, active, is_owner, sort) values
  ('andy', 'Andy', 'Product designer', 'Product designer', 'produk', '{}', true, false, 10),
  ('steve', 'Steve', 'Tech Lead', 'Tech Lead', 'development', '{steve-tech-lead}', true, false, 11),
  ('arif', 'Arif', 'Developer', 'Developer', 'development', '{arif-developer}', true, false, 12),
  ('putri', 'Putri', 'QA Engineer', 'QA Engineer', 'development', '{}', true, false, 13)
on conflict (id) do nothing;

update office_agents set active = true, role = 'Product Manager' where id = 'nadia';
