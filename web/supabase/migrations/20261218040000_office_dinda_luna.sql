-- Kantor disamakan dengan tim Claude Duet (18 Des 2026): Dito diganti Dinda (Partnership), Luna (Photo Editor)
-- masuk, Raka aktif sebagai Marketing lead, Ara & Wanda pindah ke ruang owner, nama channel & link semua pegawai,
-- dan kolom main_chat_at (owner ngobrol di channel Everything → Mia ke meja owner).
-- Jalan setelah 20261218020000 (Andy, Steve, Arif, Putri) & 20261218030000 (hapus Bima); aman dijalankan ulang.

alter table office_settings add column if not exists main_chat_at timestamptz;

-- Dito belum pernah aktif: dihapus (status & riwayatnya ikut terhapus lewat on delete cascade).
delete from office_agents where id = 'dito';

insert into office_agents (id, name, role, role_short, room, channels, active, is_owner, sort) values
  ('dinda', 'Dinda', 'Partnership', 'Partnership', 'operasional', '{dinda-partnership}', true, false, 6),
  ('luna', 'Luna', 'Photo Editor', 'Photo editor', 'operasional', '{luna-photo-editor}', true, false, 8)
on conflict (id) do nothing;

update office_agents set role = 'PA Social Slay & community manager', room = 'owner' where id = 'ara';
update office_agents set room = 'owner' where id = 'dinan';
update office_agents set role = 'Konten kreator & video editor' where id = 'cindy';
update office_agents set role = 'Marketing lead', role_short = 'Marketing lead', active = true where id = 'raka';

-- Nama channel, link "Buka channel" & urutan tampil (ruang owner dulu, lalu Operasional, Produk, Development).
update office_agents a
set channels = v.channels, channel_url = v.url, sort = v.sort
from (
  values
    ('sarah', '{sarah-pa-pribadi}'::text[], 'https://claude.ai/messages/chan_014QM5AS4q2APVTqZrbzeQ97', 1),
    ('ara', '{ara-pa-slay}'::text[], 'https://claude.ai/messages/chan_012wh4DnJWyeo7irpVVNgzT2', 2),
    ('dinan', '{wanda-pa-nvg}'::text[], 'https://claude.ai/messages/chan_01KXXiiYguhM595CwabhFqYz', 3),
    ('kira', '{kira-konten-spesialis}'::text[], 'https://claude.ai/messages/chan_018yHoiWxCHnotwpw7UkVLTM', 4),
    ('cindy', '{cindy-konten-kreator}'::text[], 'https://claude.ai/messages/chan_019AWjrLkGqHPDoLeNW13A2L', 5),
    ('dinda', '{dinda-partnership}'::text[], 'https://claude.ai/messages/chan_01PqDyNej9rfW3oan2BVhDPh', 6),
    ('raka', '{raka-marketing-lead}'::text[], 'https://claude.ai/messages/chan_01HXC9rSQygcUN4xGWrgPPpw', 7),
    ('luna', '{luna-photo-editor}'::text[], 'https://claude.ai/messages/chan_012X5qT41oXxpbSbGEjApyLX', 8),
    ('nadia', '{nadia-product-manager}'::text[], 'https://claude.ai/messages/chan_01WDTmjSoYHrHeAuMLGfhDPD', 9),
    ('andy', '{andy-product-designer}'::text[], 'https://claude.ai/messages/chan_01Vac2N8SgK4mx9U9i3UHNGP', 10),
    ('steve', '{steve-tech-lead}'::text[], 'https://claude.ai/messages/chan_01EcFfXwYupAGTbM1qSWKzTB', 11),
    ('arif', '{arif-developer}'::text[], 'https://claude.ai/messages/chan_018MoagZhnnuVKmMpjcmcTUf', 12),
    ('putri', '{putri-qa-engineer}'::text[], 'https://claude.ai/messages/chan_016nTubxEF8eZ63ewhbwttQC', 13)
) as v (id, channels, url, sort)
where a.id = v.id;
