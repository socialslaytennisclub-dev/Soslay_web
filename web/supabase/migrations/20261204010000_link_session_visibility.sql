-- Visibilitas "Link": sesi tidak tampil di daftar website (Activity, Venue, homepage), tapi halaman detailnya
-- /activity/sesi/<slug> bisa dibuka siapa pun yang punya URL-nya (termasuk Join & bayar untuk booking web).
-- Policy "public read sessions" tetap menyembunyikan sesi Link dari query biasa (tidak bisa didaftar lewat API);
-- yang membuka adalah fungsi per slug di bawah. Butuh 20261203080000_member_session_visibility.sql.

-- Satu sesi Link yang tayang, dicari lewat slug (slug = "kunci" link-nya). Kolom sama dengan kartu sesi website
-- + deskripsi, link peta & sisa slot (null = sesi sudah mulai / selesai) untuk halaman detail.
create or replace function public_link_session(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', s.id, 'slug', s.slug, 'title', s.title, 'type_slug', s.type_slug, 'created_at', s.created_at,
    'starts_at', s.starts_at, 'ends_at', s.ends_at, 'cover_path', s.cover_path, 'kuy_booking_url', s.kuy_booking_url,
    'book_via_kuy', s.book_via_kuy, 'is_featured', s.is_featured, 'show_on_homepage', s.show_on_homepage,
    'visible_until', s.visible_until, 'price', s.price, 'capacity', s.capacity, 'recommended_levels', s.recommended_levels,
    'description', s.description,
    'slots_left', case when s.status = 'published' and s.starts_at > now()
      then greatest(s.capacity - coalesce((select f.filled from session_fill_base(array[s.id]) f), 0), 0) end,
    'venues', jsonb_build_object('name', v.name, 'slug', v.slug, 'is_active', v.is_active, 'city', v.city,
                                 'address', v.address, 'cover_path', v.cover_path, 'maps_url', v.maps_url)
  )
  from sessions s join venues v on v.id = s.venue_id
  where s.slug = p_slug and s.visibility = 'link' and s.status in ('published', 'completed')
    and (s.publish_at is null or s.publish_at <= now());
$$;
grant execute on function public_link_session(text) to anon, authenticated;

-- Nama peserta kini juga untuk sesi Link (dicari per slug, jadi tetap butuh URL-nya).
create or replace function public_session_people(p_slug text)
returns table (first_name text)
language sql stable security definer set search_path = public as $$
  with s as (
    select id from sessions
    where slug = p_slug and status in ('published', 'completed') and (visibility in ('public', 'link') or (visibility = 'members' and auth.uid() is not null))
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

-- Halaman detail tanpa login: slug ini sesi visibilitas "Member" yang tayang? → minta Masuk dulu (bukan 404).
-- Slug lain yang tidak ditemukan tetap 404.
create or replace function public_session_needs_login(p_slug text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from sessions
    where slug = p_slug and visibility = 'members' and status in ('published', 'completed')
      and (publish_at is null or publish_at <= now())
  );
$$;
grant execute on function public_session_needs_login(text) to anon, authenticated;
