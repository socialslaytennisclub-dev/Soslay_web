-- ═══ Paket sewa lapangan (bayar di muka untuk N sesi) ════════════════════════
-- Admin membayar venue SEKALI di depan untuk N sesi (4, 10, 12, …) di satu venue. Laba per activity
-- tetap terlacak:
--   · Bayar paket   → transfer akun sumber → "Sewa dibayar di muka" (aset), tanggal bayar. Kas keluar di
--                     tanggal bayar, Laba Rugi belum kena.
--   · Tiap activity → pengeluaran "Sewa lapangan" dari akun "Sewa dibayar di muka" sebesar total ÷ N
--                     (sisa pembulatan di slot terakhir), tanggal = tanggal activity, terkait activity-nya
--                     (muncul di Per event & Laba Rugi bulan activity).
--   · Tutup paket   → sisa nilai yang belum terpakai dibebankan di tanggal tutup (tanpa activity).
-- Activity dikaitkan OTOMATIS: activity di venue yang sama (published / completed, bukan draft / batal),
-- urut waktu mulai tanggal "mulai berlaku", sampai kuota habis. Beberapa paket aktif di satu venue →
-- paket tertua (mulai berlaku, lalu dibuat) diisi dulu; satu activity hanya di satu paket.
-- Semua baris dibuat ulang secara deterministik oleh finance_sync_court_venue (idempoten) — dipanggil
-- trigger saat paket dibuat / diubah / ditutup / dihapus dan saat activity dibuat / diubah / dihapus.
-- source = 'court_package'; source_ref = 'cp:<paket>:pay' | 'cp:<paket>:use' | 'cp:<paket>:close'.

-- ── Akun aset "Sewa dibayar di muka" ─────────────────────────────────────────
alter table finance_accounts drop constraint if exists finance_accounts_type_check;
alter table finance_accounts add constraint finance_accounts_type_check
  check (type in ('bank', 'payment_gateway', 'cash', 'platform', 'prepaid'));

insert into finance_accounts (name, type, system_key, note, is_system, sort_order)
values ('Sewa dibayar di muka', 'prepaid', 'prepaid_rent', 'Paket sewa lapangan yang sudah dibayar tapi belum dipakai', true, 9)
on conflict (system_key) do nothing;

-- ── Kategori "Sewa lapangan" diberi system_key supaya bisa dicari sistem ─────
update finance_categories set system_key = 'court_rent'
where name = 'Sewa lapangan' and kind = 'expense' and system_key is null
  and not exists (select 1 from finance_categories where system_key = 'court_rent');

insert into finance_categories (name, kind, report_group, journal_account, system_key, note, sort_order)
select 'Sewa lapangan', 'expense', 'opex', 'Biaya Produksi', 'court_rent', 'Dicatat di tanggal bayar', 10
where not exists (select 1 from finance_categories where system_key = 'court_rent')
on conflict (name, kind) do nothing;

-- ── Sumber transaksi baru ────────────────────────────────────────────────────
alter table finance_transactions drop constraint finance_transactions_source_check;
alter table finance_transactions add constraint finance_transactions_source_check check (source in (
  'manual', 'import', 'ticket', 'ticket_manual_paid', 'kuyy_import', 'shop_order_verified',
  'refund', 'pg_payout', 'transfer_fee', 'adjustment', 'trip_payment', 'court_package'));

-- ── Tabel paket ──────────────────────────────────────────────────────────────
create table finance_court_packages (
  id              uuid primary key default gen_random_uuid(),
  venue_id        uuid not null references venues(id),
  title           text not null check (char_length(title) between 1 and 120),
  sessions_total  integer not null check (sessions_total between 1 and 500),
  total_amount    bigint not null check (total_amount > 0),
  paid_on         date not null,                       -- tanggal uang keluar (transfer ke "Sewa dibayar di muka")
  start_date      date not null,                       -- activity sejak tanggal ini (WIB) dikaitkan
  account_id      uuid not null references finance_accounts(id),   -- akun sumber pembayaran
  note            text,
  closed_on       date,                                -- ditutup: sisa nilai dibebankan di tanggal ini
  created_by      uuid references auth.users(id) on delete set null,
  updated_by      uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  check (closed_on is null or closed_on >= start_date),
  check (total_amount >= sessions_total)                -- biaya per sesi minimal Rp1
);
create index finance_court_packages_venue_idx on finance_court_packages (venue_id, start_date) where deleted_at is null;
create trigger finance_court_packages_updated_at before update on finance_court_packages for each row execute function set_updated_at();

alter table finance_court_packages enable row level security;
create policy "finance read court packages"  on finance_court_packages for select using (finance_member());
create policy "finance write court packages" on finance_court_packages for all using (finance_full()) with check (finance_full());

-- ── Sinkron semua paket satu venue ───────────────────────────────────────────
create function finance_sync_court_venue(p_venue uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_prepaid uuid;
  v_cat     uuid;
  v_venue   text;
  v_pkg     finance_court_packages%rowtype;
  v_taken   uuid[] := '{}';
  v_keep    uuid[];
  v_link    record;
  v_tx      finance_transactions%rowtype;
  v_ref     text;
  v_share   bigint;
  v_amount  bigint;
  v_used    bigint;
  v_desc    text;
  v_reason  constant text := 'Paket lapangan disinkron ulang';
begin
  if p_venue is null then return; end if;
  -- Satu sinkron per venue dalam satu waktu (dua activity disimpan bersamaan tidak saling menimpa).
  perform pg_advisory_xact_lock(hashtext('finance_court_venue:' || p_venue::text));
  select id into v_prepaid from finance_accounts where system_key = 'prepaid_rent';
  select id into v_cat from finance_categories where system_key = 'court_rent';
  if v_prepaid is null or v_cat is null then
    raise exception 'Akun "Sewa dibayar di muka" atau kategori Sewa lapangan belum ada';
  end if;
  select name into v_venue from venues where id = p_venue;

  for v_pkg in
    select * from finance_court_packages
    where venue_id = p_venue and deleted_at is null
    order by start_date, created_at, id
  loop
    -- 1 · Pembayaran paket: transfer akun sumber → Sewa dibayar di muka.
    v_ref := 'cp:' || v_pkg.id || ':pay';
    v_desc := left('Bayar paket lapangan · ' || v_pkg.title, 200);
    select * into v_tx from finance_transactions
    where source = 'court_package' and source_ref = v_ref and deleted_at is null
    order by created_at limit 1;
    if v_tx.id is null then
      insert into finance_transactions (type, date, recognized_on, amount, account_id, to_account_id, description, counterparty, note, source, source_ref, created_by)
      values ('transfer', v_pkg.paid_on, v_pkg.paid_on, v_pkg.total_amount, v_pkg.account_id, v_prepaid, v_desc, null, v_pkg.note, 'court_package', v_ref, v_pkg.created_by)
      returning * into v_tx;
    elsif (v_tx.date, v_tx.amount, v_tx.account_id, v_tx.to_account_id, v_tx.description, v_tx.note)
          is distinct from (v_pkg.paid_on, v_pkg.total_amount, v_pkg.account_id, v_prepaid, v_desc, v_pkg.note) then
      update finance_transactions
      set date = v_pkg.paid_on, recognized_on = v_pkg.paid_on, amount = v_pkg.total_amount, account_id = v_pkg.account_id,
          to_account_id = v_prepaid, description = v_desc, note = v_pkg.note
      where id = v_tx.id;
    end if;
    update finance_transactions set deleted_at = now(), deleted_reason = v_reason
    where source = 'court_package' and source_ref = v_ref and deleted_at is null
      and id <> v_tx.id;

    -- 2 · Pemakaian per activity: total ÷ N, sisa pembulatan di slot ke-N.
    v_ref := 'cp:' || v_pkg.id || ':use';
    v_share := v_pkg.total_amount / v_pkg.sessions_total;
    v_keep := '{}';
    v_used := 0;
    v_desc := left('Sewa lapangan (paket) · ' || v_pkg.title, 200);
    for v_link in
      select x.id, x.d, row_number() over (order by x.starts_at, x.id) as n
      from (
        select s.id, s.starts_at, (s.starts_at at time zone 'Asia/Jakarta')::date as d
        from sessions s
        where s.venue_id = p_venue and s.status in ('published', 'completed') and not (s.id = any (v_taken))
      ) x
      where x.d >= v_pkg.start_date and (v_pkg.closed_on is null or x.d <= v_pkg.closed_on)
      order by x.starts_at, x.id
      limit v_pkg.sessions_total
    loop
      v_amount := case when v_link.n = v_pkg.sessions_total then v_pkg.total_amount - v_share * (v_pkg.sessions_total - 1) else v_share end;
      v_tx := null;
      select * into v_tx from finance_transactions
      where source = 'court_package' and source_ref = v_ref and activity_session_id = v_link.id and deleted_at is null
      order by created_at limit 1;
      if v_tx.id is null then
        insert into finance_transactions (type, date, recognized_on, amount, category_id, account_id, description, counterparty, activity_session_id, source, source_ref, created_by)
        values ('expense', v_link.d, v_link.d, v_amount, v_cat, v_prepaid, v_desc, v_venue, v_link.id, 'court_package', v_ref, v_pkg.created_by)
        returning * into v_tx;
      elsif (v_tx.date, v_tx.recognized_on, v_tx.amount, v_tx.category_id, v_tx.account_id, v_tx.description, v_tx.counterparty)
            is distinct from (v_link.d, v_link.d, v_amount, v_cat, v_prepaid, v_desc, v_venue) then
        update finance_transactions
        set date = v_link.d, recognized_on = v_link.d, amount = v_amount, category_id = v_cat, account_id = v_prepaid,
            description = v_desc, counterparty = v_venue
        where id = v_tx.id;
      end if;
      v_keep := v_keep || v_tx.id;
      v_taken := v_taken || v_link.id;
      v_used := v_used + v_amount;
    end loop;
    -- Activity yang tidak lagi masuk paket ini (dibatalkan, pindah venue / tanggal, dihapus, kuota dikurangi).
    update finance_transactions set deleted_at = now(), deleted_reason = v_reason
    where source = 'court_package' and source_ref = v_ref and deleted_at is null and not (id = any (v_keep));

    -- 3 · Tutup paket: sisa nilai dibebankan di tanggal tutup.
    v_ref := 'cp:' || v_pkg.id || ':close';
    v_amount := v_pkg.total_amount - v_used;
    v_tx := null;
    if v_pkg.closed_on is not null and v_amount > 0 then
      v_desc := left('Sisa paket lapangan tidak terpakai · ' || v_pkg.title || ' · ' || (v_pkg.sessions_total - cardinality(v_keep)) || ' sesi', 200);
      select * into v_tx from finance_transactions
      where source = 'court_package' and source_ref = v_ref and deleted_at is null
      order by created_at limit 1;
      if v_tx.id is null then
        insert into finance_transactions (type, date, recognized_on, amount, category_id, account_id, description, counterparty, source, source_ref, created_by)
        values ('expense', v_pkg.closed_on, v_pkg.closed_on, v_amount, v_cat, v_prepaid, v_desc, v_venue, 'court_package', v_ref, v_pkg.created_by)
        returning * into v_tx;
      elsif (v_tx.date, v_tx.amount, v_tx.category_id, v_tx.account_id, v_tx.description, v_tx.counterparty, v_tx.activity_session_id)
            is distinct from (v_pkg.closed_on, v_amount, v_cat, v_prepaid, v_desc, v_venue, null::uuid) then
        update finance_transactions
        set date = v_pkg.closed_on, recognized_on = v_pkg.closed_on, amount = v_amount, category_id = v_cat, account_id = v_prepaid,
            description = v_desc, counterparty = v_venue, activity_session_id = null
        where id = v_tx.id;
      end if;
    end if;
    update finance_transactions set deleted_at = now(), deleted_reason = v_reason
    where source = 'court_package' and source_ref = v_ref and deleted_at is null and id is distinct from v_tx.id;
  end loop;
end $$;
revoke all on function finance_sync_court_venue(uuid) from public, anon, authenticated;

-- Paket dibuat / diubah / ditutup / dihapus (soft delete) → sinkron venue-nya (dan venue lama bila pindah).
create function finance_on_court_package() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.deleted_at is not null then
    update finance_transactions set deleted_at = now(), deleted_reason = 'Paket lapangan dihapus'
    where source = 'court_package' and source_ref like 'cp:' || new.id || ':%' and deleted_at is null;
  end if;
  if tg_op = 'UPDATE' and old.venue_id is distinct from new.venue_id then
    perform finance_sync_court_venue(old.venue_id);
  end if;
  perform finance_sync_court_venue(new.venue_id);
  return null;
end $$;
create trigger finance_court_packages_sync after insert or update on finance_court_packages
  for each row execute function finance_on_court_package();

-- Activity dibuat / pindah venue / ganti jadwal / ganti status / dihapus → sinkron paket di venue terkait.
create function finance_on_session_court() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_old uuid;
  v_new uuid;
begin
  if tg_op <> 'INSERT' then v_old := old.venue_id; end if;
  if tg_op <> 'DELETE' then v_new := new.venue_id; end if;
  -- Gagal sinkron paket TIDAK boleh menggagalkan simpan activity (form admin, import Kuyy, MCP): cukup
  -- peringatan; paketnya bisa disinkron ulang dari Keuangan → Paket lapangan.
  begin
    if v_old is not null and exists (select 1 from finance_court_packages where venue_id = v_old and deleted_at is null) then
      perform finance_sync_court_venue(v_old);
    end if;
    if v_new is not null and v_new is distinct from v_old
       and exists (select 1 from finance_court_packages where venue_id = v_new and deleted_at is null) then
      perform finance_sync_court_venue(v_new);
    end if;
  exception when others then
    raise warning 'Sinkron paket lapangan gagal (venue %, %): %', coalesce(v_new, v_old), sqlstate, sqlerrm;
  end;
  return null;
end $$;
-- Draft / batal tidak pernah dikaitkan → insert & hapus activity seperti itu tidak perlu sinkron.
create trigger sessions_court_package_insert after insert on sessions
  for each row when (new.status in ('published', 'completed')) execute function finance_on_session_court();
create trigger sessions_court_package_update after update of venue_id, starts_at, status on sessions
  for each row when ((old.venue_id, old.starts_at, old.status) is distinct from (new.venue_id, new.starts_at, new.status))
  execute function finance_on_session_court();
create trigger sessions_court_package_delete after delete on sessions
  for each row when (old.status in ('published', 'completed')) execute function finance_on_session_court();

-- Tombol "Sinkron ulang" di Keuangan → Paket lapangan (Super Admin Keuangan).
create function finance_court_package_sync(p_package uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_venue uuid;
begin
  if not finance_full() then raise exception 'Hanya Super Admin Keuangan yang bisa sinkron'; end if;
  select venue_id into v_venue from finance_court_packages where id = p_package and deleted_at is null;
  if v_venue is null then raise exception 'Paket lapangan tidak ditemukan'; end if;
  perform finance_sync_court_venue(v_venue);
end $$;
revoke execute on function finance_court_package_sync(uuid) from public, anon;
grant execute on function finance_court_package_sync(uuid) to authenticated;
