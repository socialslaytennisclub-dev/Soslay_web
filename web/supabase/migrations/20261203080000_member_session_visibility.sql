-- Sesi dengan visibilitas "Member" tampil di website hanya untuk member yang login: sisa slot & kartu
-- "Participants" untuk sesi itu kini ikut terbaca bila pemanggil login (auth.uid() terisi). Pengunjung
-- tanpa login tetap hanya melihat sesi publik. Sama dengan policy "public read sessions".

create or replace function public_session_slots()
returns table (session_id uuid, slots_left integer)
language sql stable security definer set search_path = public as $$
  with upcoming as (
    select s.id, s.capacity from sessions s
     where s.status = 'published'
       and (s.visibility = 'public' or (s.visibility = 'members' and auth.uid() is not null))
       and (s.publish_at is null or s.publish_at <= now())
       and s.starts_at > now()
  )
  select u.id, greatest(u.capacity - coalesce(f.filled, 0), 0)::integer
    from upcoming u
    left join session_fill_base(array(select id from upcoming)) f on f.session_id = u.id;
$$;

create or replace function public_session_people(p_slug text)
returns table (first_name text)
language sql stable security definer set search_path = public as $$
  with s as (
    select id from sessions
    where slug = p_slug and status in ('published', 'completed') and (visibility = 'public' or (visibility = 'members' and auth.uid() is not null))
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
