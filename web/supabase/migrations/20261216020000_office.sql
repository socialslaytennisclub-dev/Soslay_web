-- Modul Kantor (admin /admin/kantor): pegawai AI Slay Club sebagai karakter di kantor 3D.
-- Status diisi routine Claude Duet tiap 3 jam lewat tool MCP update_office_status.
-- Semua tabel dikunci RLS tanpa policy: hanya dibaca/ditulis server (service role) setelah cek admin.

create table if not exists office_agents (
  id text primary key check (id ~ '^[a-z0-9-]{2,32}$'),
  name text not null check (char_length(name) between 1 and 40),
  role text not null check (char_length(role) between 1 and 60),
  role_short text not null check (char_length(role_short) between 1 and 24),
  room text not null check (room in ('lobi', 'owner', 'meeting', 'townhall', 'operasional', 'produk', 'development', 'lapangan')),
  channels text[] not null default '{}',
  channel_url text check (channel_url is null or channel_url ~ '^https://'),
  active boolean not null default false,
  is_owner boolean not null default false,
  sort int not null default 0
);

create table if not exists office_status (
  agent_id text primary key references office_agents (id) on delete cascade,
  status text not null check (status in ('waiting', 'review', 'working', 'blocked', 'idle')),
  bubble text not null check (char_length(bubble) <= 80),
  counts jsonb not null default '{}'::jsonb,
  summary text[] not null default '{}' check (cardinality(summary) <= 3),
  overtime boolean not null default false,
  overtime_since timestamptz,
  meeting jsonb,
  -- Terakhir dilaporkan "lagi ngobrol sama owner" (null = tidak); kadaluarsa 15 menit di tampilan.
  owner_chat_at timestamptz,
  updated_at timestamptz not null default now(),
  source text not null default 'duet' check (source in ('duet', 'claude-code'))
);

create table if not exists office_status_log (
  id bigint generated always as identity primary key,
  agent_id text not null references office_agents (id) on delete cascade,
  at timestamptz not null default now(),
  status text not null,
  bubble text not null check (char_length(bubble) <= 80)
);
create index if not exists office_status_log_agent_at on office_status_log (agent_id, at desc);

-- Satu baris pengaturan (link channel utama Claude Duet untuk brief town hall).
create table if not exists office_settings (
  id boolean primary key default true check (id),
  main_channel_url text check (main_channel_url is null or main_channel_url ~ '^https://'),
  -- Meeting owner dengan beberapa karakter: {participants: [...], topic, updated_at}; null = tidak ada.
  -- Kadaluarsa 30 menit di tampilan bila tidak diperbarui.
  owner_meeting jsonb
);
insert into office_settings (id) values (true) on conflict (id) do nothing;

alter table office_agents enable row level security;
alter table office_status enable row level security;
alter table office_status_log enable row level security;
alter table office_settings enable row level security;
revoke all on office_agents, office_status, office_status_log, office_settings from anon, authenticated;

insert into office_agents (id, name, role, role_short, room, channels, active, is_owner, sort) values
  ('angga', 'Angga', 'Owner', 'Owner', 'owner', '{}', true, true, 0),
  ('sarah', 'Sarah', 'PA pribadi owner', 'PA pribadi', 'owner', '{arya-personal-asistant}', true, false, 1),
  ('ara', 'Ara', 'PA Social Slay', 'PA Slay', 'operasional', '{social-slay}', true, false, 2),
  ('kira', 'Kira', 'Konten spesialis', 'Konten', 'operasional', '{slay-marketing-konten}', true, false, 3),
  ('dinan', 'Dinan', 'PA NVG', 'PA NVG', 'operasional', '{nvg}', true, false, 4),
  ('cindy', 'Cindy', 'Konten kreator Arya', 'Konten kreator', 'operasional', '{arya-content-specialist}', true, false, 5),
  ('dito', 'Dito', 'Graphic designer', 'Desainer', 'operasional', '{}', false, false, 6),
  ('raka', 'Raka', 'Video editor', 'Video editor', 'operasional', '{}', false, false, 7),
  ('nadia', 'Nadia', 'Product manager', 'PM', 'produk', '{}', false, false, 8),
  ('bima', 'Bima', 'UX designer', 'UX', 'produk', '{}', false, false, 9)
on conflict (id) do nothing;

-- Link "Buka channel" yang sudah ada: Ara (social-slay) dan Sarah (arya-personal-asistant). Lainnya menyusul.
update office_agents set channel_url = 'https://claude.ai/messages/chan_012wh4DnJWyeo7irpVVNgzT2' where id = 'ara';
update office_agents set channel_url = 'https://claude.ai/messages/chan_014QM5AS4q2APVTqZrbzeQ97' where id = 'sarah';
