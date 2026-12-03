-- Kartu "Participants" di halaman activity publik (/activity/sesi/<slug>): nama depan peserta saja
-- (tanpa nama lengkap / id), urut waktu daftar. Aturan hitung sama dengan session_fill_base: booking
-- batal / waitlist / lewat batas bayar tanpa bukti tidak ikut. Hanya untuk sesi publik yang sudah tayang,
-- dibooking di website (book_via_kuy = false) dan belum selesai — peserta sesi Kuyy & sesi lampau tidak dibuka.
-- Butuh migrasi 20261203010000_session_book_via_kuy.sql & 20261203020000_web_session_booking.sql.
-- Pakai slug (bukan id) → halaman bisa memanggilnya paralel dengan query sesi lain. Sesi dicek dulu:
-- sesi Kuyy / lampau / privat langsung kosong tanpa membangun daftar peserta.
create or replace function public_session_people(p_slug text)
returns table (first_name text)
language sql stable security definer set search_path = public as $$
  with s as (
    select id from sessions
    where slug = p_slug and status in ('published', 'completed') and visibility = 'public'
      and (publish_at is null or publish_at <= now()) and book_via_kuy = false and ends_at > now()
  )
  select split_part(btrim(x.name), ' ', 1)
  from (
    select coalesce(pr.full_name, p.full_name) as name, p.imported_at as at
    from s join session_participants p on p.session_id = s.id
    left join profiles pr on pr.id = p.member_id
    union all
    select pr.full_name, b.created_at
    from s join bookings b on b.session_id = s.id
    join profiles pr on pr.id = b.member_id
    where b.status not in ('cancelled', 'waitlisted')
      and not exists (select 1 from session_participants p where p.session_id = b.session_id and p.member_id = b.member_id)
      and not (b.source = 'website' and b.status = 'registered' and b.payment_status = 'pending'
               and b.pay_deadline is not null and b.pay_deadline < now()
               and not exists (select 1 from booking_payment_proofs q where q.booking_id = b.id and q.status = 'pending'))
  ) x
  where coalesce(btrim(x.name), '') <> ''
  order by x.at;
$$;
revoke execute on function public_session_people(text) from public;
grant execute on function public_session_people(text) to anon, authenticated;
