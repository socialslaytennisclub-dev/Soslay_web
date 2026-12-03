-- Kartu "Participants" di halaman activity publik (/activity/sesi/<slug>): nama depan peserta saja
-- (tanpa nama lengkap / id), urut waktu daftar. Aturan hitung sama dengan session_fill_base: booking
-- batal / waitlist / lewat batas bayar tanpa bukti tidak ikut. Hanya untuk sesi publik yang sudah tayang,
-- dibooking di website (book_via_kuy = false) dan belum selesai — peserta sesi Kuyy & sesi lampau tidak dibuka.
-- Butuh migrasi 20261203010000_session_book_via_kuy.sql & 20261203020000_web_session_booking.sql.
create or replace function public_session_people(p_session uuid)
returns table (first_name text)
language sql stable security definer set search_path = public as $$
  select split_part(btrim(x.name), ' ', 1)
  from (
    select coalesce(pr.full_name, p.full_name) as name, p.imported_at as at
    from session_participants p
    left join profiles pr on pr.id = p.member_id
    where p.session_id = p_session
    union all
    select pr.full_name, b.created_at
    from bookings b
    join profiles pr on pr.id = b.member_id
    where b.session_id = p_session
      and b.status not in ('cancelled', 'waitlisted')
      and not exists (select 1 from session_participants p where p.session_id = b.session_id and p.member_id = b.member_id)
      and not (b.source = 'website' and b.status = 'registered' and b.payment_status = 'pending'
               and b.pay_deadline is not null and b.pay_deadline < now()
               and not exists (select 1 from booking_payment_proofs q where q.booking_id = b.id and q.status = 'pending'))
  ) x
  where coalesce(btrim(x.name), '') <> ''
    and exists (select 1 from sessions s where s.id = p_session and s.status in ('published', 'completed')
                  and s.visibility = 'public' and (s.publish_at is null or s.publish_at <= now())
                  and s.book_via_kuy = false and s.ends_at > now())
  order by x.at;
$$;
revoke execute on function public_session_people(uuid) from public;
grant execute on function public_session_people(uuid) to anon, authenticated;
