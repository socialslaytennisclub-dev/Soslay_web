-- Booking activity langsung di website (activity dengan toggle "Booking via Kuyy" mati, sessions.book_via_kuy = false).
-- Butuh migrasi 20261203010000_session_book_via_kuy.sql.
--
-- Alur (sama dengan bayar transfer Shop):
--   halaman /activity/sesi/<slug> → "Join" (wajib login, 1 orang 1 slot) → book_session_web: booking
--   status 'registered' + payment 'pending', kode unik 1–999 & batas bayar (24 jam, paling lambat jam mulai)
--   → member transfer & upload bukti (submit_booking_proof) → admin Setujui (lunas lewat mark_booking_paid →
--   Keuangan "Bayar manual") atau Tolak (upload ulang, batas +24 jam; tolak ke-3 → booking batal).
--   Lewat batas tanpa bukti → booking batal & slot kembali (expire_web_bookings, dipanggil saat halaman dibuka).
-- Booking yang belum lunas tetap menempati slot (seperti pesanan Shop mengunci stok) sampai batal.

alter table bookings
  add column unique_code      smallint not null default 0 check (unique_code between 0 and 999),
  add column pay_deadline     timestamptz,
  add column proof_rejections smallint not null default 0;

-- Satu baris per bukti (log: diganti / ditolak / disetujui), paling banyak satu 'pending' per booking.
-- File di bucket privat payment-proofs (folder <member>/), sama dengan bukti Shop.
create table booking_payment_proofs (
  id               uuid primary key default gen_random_uuid(),
  booking_id       uuid not null references bookings(id) on delete cascade,
  file_path        text not null,
  file_name        text not null,
  mime             text not null default '',
  file_size        integer not null default 0,
  sender_name      text not null,
  sender_bank      text not null,
  amount           integer not null check (amount > 0),
  transfer_date    date not null,
  note             text,
  status           proof_status not null default 'pending',
  reject_reason    text,
  reject_message   text,
  uploaded_at      timestamptz not null default now(),
  reviewed_at      timestamptz,
  reviewed_by      uuid references staff_members(user_id) on delete set null
);
create index booking_payment_proofs_booking_idx on booking_payment_proofs (booking_id, uploaded_at desc);
create unique index booking_payment_proofs_one_pending on booking_payment_proofs (booking_id) where status = 'pending';
alter table booking_payment_proofs enable row level security;
create policy "read booking proofs" on booking_payment_proofs for select using (
  exists (select 1 from bookings b where b.id = booking_id and (b.member_id = (select auth.uid()) or (select has_permission('activities'))))
);

-- Booking web yang lewat batas bayar tanpa bukti menunggu verifikasi → batal (slot kembali). Idempoten.
create function expire_web_bookings()
returns integer language plpgsql security definer set search_path = public as $$
declare
  n integer;
begin
  update bookings b set status = 'cancelled'
  where b.source = 'website' and b.status = 'registered' and b.payment_status = 'pending'
    and b.pay_deadline is not null and b.pay_deadline < now()
    and not exists (select 1 from booking_payment_proofs p where p.booking_id = b.id and p.status = 'pending');
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function expire_web_bookings() from public, anon;
grant execute on function expire_web_bookings() to authenticated;

-- Join activity dari website. Mengembalikan id booking (booking web yang sudah ada → id yang sama).
create function book_session_web(p_session uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  s        sessions;
  b        bookings;
  v_filled integer;
  v_code   integer := 0;
  v_amount integer;
  v_paid   boolean;
  v_exists boolean;
begin
  if v_uid is null then raise exception 'Masuk dulu untuk booking.' using errcode = '42501'; end if;
  if not exists (select 1 from profiles where id = v_uid and status <> 'suspended') then
    raise exception 'Akun kamu belum bisa booking — hubungi admin.' using errcode = '42501';
  end if;
  perform expire_web_bookings();
  -- Kunci baris sesi: dua Join bersamaan untuk slot terakhir tidak sama-sama lolos.
  select * into s from sessions where id = p_session for update;
  if not found or s.status <> 'published' then
    raise exception 'Activity tidak ditemukan.' using errcode = 'P0002';
  end if;
  if s.book_via_kuy then raise exception 'Activity ini dibooking lewat Kuyy.' using errcode = '22023'; end if;
  if s.starts_at <= now() then raise exception 'Activity sudah dimulai — booking ditutup.' using errcode = '22023'; end if;
  if s.publish_at is not null and s.publish_at > now() then raise exception 'Activity belum dibuka untuk booking.' using errcode = '22023'; end if;

  select * into b from bookings where session_id = p_session and member_id = v_uid;
  -- Disimpan: SELECT INTO / PERFORM berikutnya menimpa FOUND.
  v_exists := found;
  if v_exists and b.status <> 'cancelled' then
    if b.source = 'website' then return b.id; end if;
    raise exception 'Kamu sudah terdaftar di activity ini.' using errcode = '23505';
  end if;

  select coalesce((select f.filled from session_fill_base(array[p_session]) f), 0) into v_filled;
  if v_filled >= s.capacity then raise exception 'Slot activity ini sudah penuh.' using errcode = '22023'; end if;

  v_paid := s.price <= 0;
  if not v_paid then
    -- Kode unik dari kumpulan yang sama dengan pesanan Shop (rekening tujuan sama) — tidak bentrok dengan
    -- pesanan / booking lain yang masih menunggu bayar.
    perform pg_advisory_xact_lock(hashtext('shop_unique_code'));
    select c into v_code from generate_series(1, 999) c
    where c not in (select unique_code from orders where status = 'pending' and payment_status = 'pending')
      and c not in (select unique_code from bookings where source = 'website' and status = 'registered' and payment_status = 'pending')
    order by random() limit 1;
    if v_code is null then raise exception 'Terlalu banyak pembayaran menunggu — coba lagi sebentar.' using errcode = '55000'; end if;
  end if;
  v_amount := s.price + v_code;

  if v_exists then
    -- Pernah batal (mis. lewat batas bayar) → dihidupkan lagi sebagai booking web baru. Bukti dari booking
    -- lama yang ditolak diarsipkan ('replaced'), supaya booking baru mulai dari "menunggu transfer".
    update booking_payment_proofs set status = 'replaced' where booking_id = b.id and status in ('pending', 'rejected');
    update bookings set status = 'registered', source = 'website',
      payment_status = (case when v_paid then 'paid' else 'pending' end)::payment_status,
      amount = v_amount, unique_code = v_code, proof_rejections = 0, guests = 0, waitlist_rank = null,
      checked_in_at = null, checked_in_by = null, created_at = now(),
      pay_deadline = case when v_paid then null else least(now() + interval '24 hours', s.starts_at) end
    where id = b.id returning * into b;
  else
    insert into bookings (session_id, member_id, status, payment_status, source, amount, unique_code, pay_deadline)
    values (p_session, v_uid, 'registered', (case when v_paid then 'paid' else 'pending' end)::payment_status, 'website',
      v_amount, v_code, case when v_paid then null else least(now() + interval '24 hours', s.starts_at) end)
    returning * into b;
  end if;
  return b.id;
end $$;
revoke all on function book_session_web(uuid) from public, anon;
grant execute on function book_session_web(uuid) to authenticated;

-- Bukti transfer member. File sudah diunggah server ke "<auth.uid()>/<uuid>.<ext>"; bukti 'pending' sebelumnya → 'replaced'.
create function submit_booking_proof(p_booking uuid, p_proof jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  b bookings;
begin
  perform expire_web_bookings();
  select * into b from bookings where id = p_booking and member_id = auth.uid() for update;
  if not found then raise exception 'Booking tidak ditemukan.' using errcode = 'P0002'; end if;
  if b.source <> 'website' or b.status <> 'registered' or b.payment_status <> 'pending' then
    raise exception 'Booking ini tidak menunggu pembayaran.' using errcode = '22023';
  end if;
  if coalesce(trim(p_proof->>'sender_name'), '') = '' or coalesce(trim(p_proof->>'sender_bank'), '') = ''
     or coalesce((p_proof->>'amount')::int, 0) <= 0 or (p_proof->>'transfer_date') is null then
    raise exception 'Lengkapi nama pengirim, bank, jumlah & tanggal transfer.' using errcode = '22023';
  end if;
  if coalesce(p_proof->>'path', '') !~ ('^' || auth.uid()::text || '/[0-9a-f-]{36}\.(jpg|png|pdf)$') then
    raise exception 'File bukti tidak valid — upload ulang.' using errcode = '22023';
  end if;
  update booking_payment_proofs set status = 'replaced' where booking_id = b.id and status = 'pending';
  insert into booking_payment_proofs (booking_id, file_path, file_name, mime, file_size, sender_name, sender_bank, amount, transfer_date, note)
  values (b.id, p_proof->>'path', left(p_proof->>'name', 120), coalesce(p_proof->>'mime', ''), coalesce((p_proof->>'size')::int, 0),
    left(trim(p_proof->>'sender_name'), 80), left(trim(p_proof->>'sender_bank'), 40), (p_proof->>'amount')::int,
    (p_proof->>'transfer_date')::date, nullif(left(trim(p_proof->>'note'), 300), ''));
end $$;
revoke all on function submit_booking_proof(uuid, jsonb) from public, anon;
grant execute on function submit_booking_proof(uuid, jsonb) to authenticated;

-- Admin: Setujui (booking lunas + Keuangan lewat mark_booking_paid) atau Tolak bukti yang menunggu verifikasi.
create function review_booking_proof(p_proof uuid, p_approve boolean, p_reason text default null, p_message text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  p booking_payment_proofs;
  b bookings;
  s sessions;
begin
  if not has_permission('activities', 'edit') then raise exception 'Tidak punya izin memverifikasi pembayaran.' using errcode = '42501'; end if;
  select * into p from booking_payment_proofs where id = p_proof for update;
  if not found or p.status <> 'pending' then raise exception 'Bukti ini sudah diproses.' using errcode = '22023'; end if;
  select * into b from bookings where id = p.booking_id for update;
  if b.status = 'cancelled' then raise exception 'Booking sudah batal.' using errcode = '22023'; end if;
  if p_approve then
    update booking_payment_proofs set status = 'approved', reviewed_at = now(), reviewed_by = auth.uid() where id = p.id;
    update bookings set pay_deadline = null where id = b.id;
    perform mark_booking_paid(b.id, true);
  else
    if coalesce(trim(p_reason), '') = '' then raise exception 'Pilih alasan penolakan.' using errcode = '22023'; end if;
    update booking_payment_proofs set status = 'rejected', reject_reason = left(trim(p_reason), 120),
      reject_message = nullif(left(trim(p_message), 300), ''), reviewed_at = now(), reviewed_by = auth.uid()
    where id = p.id;
    select * into s from sessions where id = b.session_id;
    update bookings set proof_rejections = proof_rejections + 1,
      status = case when proof_rejections + 1 >= 3 then 'cancelled'::booking_status else status end,
      -- Sesi sudah mulai → tetap beri 24 jam untuk upload ulang (bukan batas yang sudah lewat).
      pay_deadline = case when s.starts_at > now() then least(now() + interval '24 hours', s.starts_at) else now() + interval '24 hours' end
    where id = b.id;
  end if;
end $$;
revoke all on function review_booking_proof(uuid, boolean, text, text) from public, anon;
grant execute on function review_booking_proof(uuid, boolean, text, text) to authenticated;

-- Kuota terisi (Sisa slot di website, "Fully booked", cek kapasitas book_session_web): booking web yang
-- sudah lewat batas bayar tanpa bukti menunggu verifikasi tidak dihitung lagi, walau expire_web_bookings()
-- belum sempat membatalkannya (dipanggil saat halaman bayar / admin dibuka — tidak ada cron).
create or replace function session_fill_base(p_sessions uuid[], p_exclude_member uuid default null)
returns table (session_id uuid, filled integer, trip_filled integer)
language sql stable set search_path = public as $$
  select x.session_id, count(*)::integer, count(*) filter (where x.from_trip)::integer
  from (
    -- from_trip: pembeli paket Tennis Escape (kapasitas "x paket + y satuan").
    select p.session_id, p.member_id, p.source = 'trip' as from_trip from session_participants p
    union all
    select b.session_id, b.member_id, false from bookings b
    where b.status not in ('cancelled', 'waitlisted')
      and not exists (select 1 from session_participants p where p.session_id = b.session_id and p.member_id = b.member_id)
      and not (b.source = 'website' and b.status = 'registered' and b.payment_status = 'pending'
               and b.pay_deadline is not null and b.pay_deadline < now()
               and not exists (select 1 from booking_payment_proofs q where q.booking_id = b.id and q.status = 'pending'))
  ) x
  where x.session_id = any (p_sessions)
    and (p_exclude_member is null or x.member_id is distinct from p_exclude_member)
  group by x.session_id;
$$;
revoke execute on function session_fill_base(uuid[], uuid) from public, anon, authenticated;

-- Check-in mandiri: booking web yang menunggu transfer ditolak (e-ticket/QR baru tampil setelah pembayaran
-- diverifikasi). Panitia / host tetap bisa check-in manual (mis. bayar di lokasi). Booking lama berkolom
-- default (source 'website', payment 'pending', tanpa pay_deadline) tidak terpengaruh.
create or replace function member_self_check_in(p_session uuid)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_s sessions%rowtype;
  v_at timestamptz;
begin
  if v_uid is null then raise exception 'Masuk dulu untuk check-in'; end if;
  select * into v_s from sessions where id = p_session;
  if not found or v_s.status in ('draft', 'cancelled') then raise exception 'Sesi tidak ditemukan'; end if;
  if v_s.ended_at is not null or v_s.status = 'completed' or now() > session_closes_at(v_s.ends_at) then raise exception 'Sesi sudah selesai'; end if;
  -- Dibuka 30 menit sebelum jadwal — atau sejak sesi di-live-kan lebih awal oleh admin.
  if now() < least(v_s.starts_at - interval '30 minutes', coalesce(v_s.live_started_at, 'infinity')) then
    raise exception 'Check-in dibuka 30 menit sebelum sesi';
  end if;
  if exists (select 1 from bookings where session_id = p_session and member_id = v_uid and status = 'cancelled') and not is_session_crew(p_session, v_uid) then
    raise exception 'Booking kamu untuk sesi ini sudah dibatalkan — minta panitia untuk check-in';
  end if;
  if exists (select 1 from bookings where session_id = p_session and member_id = v_uid and source = 'website'
               and status <> 'cancelled' and payment_status <> 'paid' and pay_deadline is not null)
     and not is_session_crew(p_session, v_uid) then
    raise exception 'Pembayaran booking kamu belum diverifikasi — selesaikan pembayaran atau minta panitia untuk check-in';
  end if;

  -- Baris peserta milik member (booking website tanpa baris peserta dibuatkan); bukan peserta → ditolak.
  perform session_participant_for(p_session, v_uid);
  update session_participants
  set checked_in_at = now(), checked_in_by = v_uid
  where session_id = p_session and member_id = v_uid and checked_in_at is null;

  select min(checked_in_at) into v_at from session_participants where session_id = p_session and member_id = v_uid;
  return v_at;
end $$;
