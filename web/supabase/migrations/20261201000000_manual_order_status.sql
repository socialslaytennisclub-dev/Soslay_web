-- Admin Orders · "Input order lama" mengikuti tab yang sedang dibuka: order lama bisa dicatat sebagai
-- Menunggu bayar, Perlu verifikasi, Perlu dikirim, Dikirim, Selesai (bawaan, perilaku lama) atau Dibatalkan.
--
-- p->>'status' (opsional, bawaan 'completed') = tahap order (OrderStage di aplikasi):
--   awaiting_payment       → status pending,    pembayaran pending  (tanpa batas bayar: tidak batal otomatis)
--   awaiting_verification  → status pending,    pembayaran pending  + 1 bukti transfer 'pending' tanpa file
--                            (data transfer diisi admin) → diverifikasi lewat review_payment_proof seperti biasa
--   processing             → status processing, lunas
--   shipped                → status shipped,    lunas (+ nomor resi opsional)
--   completed              → status completed,  lunas
--   cancelled              → status cancelled,  pembayaran failed (wajib alasan)
-- p->>'payment_status' (opsional) harus cocok dengan tahap di atas — Selesai/Dikirim/Perlu dikirim wajib lunas,
-- Menunggu bayar/Verifikasi tidak boleh lunas, Dibatalkan = gagal bayar.
-- Tanggal (p->>'paid_on'): tanggal bayar untuk order lunas, tanggal transfer untuk verifikasi, tanggal order lainnya.
-- Keuangan tetap lewat trigger orders_finance (hanya order lunas, aturan go-live). Stok & Slay Point tidak berubah
-- saat dicatat; order Verifikasi yang lalu disetujui mendapat Slay Point seperti verifikasi biasa.

create or replace function admin_record_manual_order(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_member   uuid;
  v_name     text := left(trim(coalesce(p->>'name', '')), 80);
  v_phone    text := left(trim(coalesce(p->>'phone', '')), 20);
  v_stage    text := coalesce(nullif(trim(p->>'status'), ''), 'completed');
  v_pay      payment_status;
  v_status   order_status;
  v_method   text := nullif(left(trim(coalesce(p->>'payment_method', '')), 40), '');
  v_reason   text := nullif(left(trim(coalesce(p->>'cancel_reason', '')), 200), '');
  v_date     date;
  v_at       timestamptz;
  v_ship     integer;
  v_subtotal bigint;
  v_order    orders;
  it         jsonb;
begin
  if not has_permission('orders', 'edit') then raise exception 'Tidak punya izin mengubah Orders.' using errcode = '42501'; end if;
  -- Tahap → status order & status pembayaran yang wajib.
  case v_stage
    when 'awaiting_payment'      then v_status := 'pending';    v_pay := 'pending';
    when 'awaiting_verification' then v_status := 'pending';    v_pay := 'pending';
    when 'processing'            then v_status := 'processing'; v_pay := 'paid';
    when 'shipped'               then v_status := 'shipped';    v_pay := 'paid';
    when 'completed'             then v_status := 'completed';  v_pay := 'paid';
    when 'cancelled'             then v_status := 'cancelled';  v_pay := 'failed';
    else raise exception 'Status order tidak valid.' using errcode = '22023';
  end case;
  if coalesce(p->>'payment_status', v_pay::text) <> v_pay::text then
    raise exception '%', case v_pay
      when 'paid' then 'Order Perlu dikirim, Dikirim & Selesai harus sudah lunas.'
      when 'pending' then 'Order Menunggu bayar & Verifikasi belum boleh lunas.'
      else 'Order Dibatalkan dicatat sebagai belum/gagal bayar.' end using errcode = '22023';
  end if;
  if v_stage = 'cancelled' and v_reason is null then raise exception 'Tulis alasan pembatalan.' using errcode = '22023'; end if;

  -- Format dicek dulu sebelum di-cast, supaya isian salah dapat pesan yang jelas (bukan error cast Postgres).
  if coalesce(p->>'paid_on', '') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception '%', case when v_pay = 'paid' then 'Isi tanggal bayar.' when v_stage = 'awaiting_verification' then 'Isi tanggal transfer.' else 'Isi tanggal order.' end using errcode = '22023';
  end if;
  if coalesce(p->>'member_id', '') !~ '^([0-9a-f-]{36})?$' then raise exception 'Member tidak valid.' using errcode = '22023'; end if;
  if coalesce(p->>'shipping_fee', '0') !~ '^\d{1,9}$' then raise exception 'Ongkir harus angka.' using errcode = '22023'; end if;
  v_date := (p->>'paid_on')::date;
  v_member := nullif(p->>'member_id', '')::uuid;
  v_ship := coalesce((p->>'shipping_fee')::int, 0);
  if v_date is null or v_date > (now() at time zone 'Asia/Jakarta')::date then
    raise exception 'Isi tanggal (tidak boleh di masa depan).' using errcode = '22023';
  end if;
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then
    raise exception 'Tambahkan minimal satu produk.' using errcode = '22023';
  end if;
  if v_member is not null then
    select coalesce(nullif(v_name, ''), full_name), coalesce(nullif(v_phone, ''), phone, '') into v_name, v_phone from profiles where id = v_member;
    if not found then raise exception 'Member tidak ditemukan.' using errcode = 'P0002'; end if;
  elsif v_name = '' then
    raise exception 'Pilih member atau isi nama pembeli.' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p->'items') i
    -- CASE (bukan OR): Postgres tidak menjamin urutan evaluasi OR, cast baru aman setelah formatnya lolos.
    where case
      when coalesce(trim(i->>'product_name'), '') = '' then true
      when coalesce(i->>'quantity', '') !~ '^\d{1,5}$' or coalesce(i->>'unit_price', '') !~ '^\d{1,9}$' then true
      else (i->>'quantity')::int <= 0
    end
  ) then
    raise exception 'Lengkapi nama produk, jumlah & harga tiap baris.' using errcode = '22023';
  end if;
  select sum((i->>'unit_price')::bigint * (i->>'quantity')::int) into v_subtotal from jsonb_array_elements(p->'items') i;
  -- Kolom orders berupa integer: salah ketik nol berlebih → pesan jelas, bukan "integer out of range".
  if v_subtotal + v_ship > 2147483647 then
    raise exception 'Total order terlalu besar — cek lagi jumlah & harga.' using errcode = '22023';
  end if;
  if v_stage = 'awaiting_verification' and v_subtotal + v_ship <= 0 then
    raise exception 'Order yang perlu diverifikasi harus punya total lebih dari Rp0.' using errcode = '22023';
  end if;

  -- Jam 12.00 WIB: tanggal WIB tetap sama di semua tampilan & di Keuangan.
  v_at := (v_date + time '12:00') at time zone 'Asia/Jakarta';
  insert into orders (member_id, status, payment_status, payment_method, channel, subtotal, shipping_fee, total,
    recipient_name, recipient_phone, shipping_address, courier, tracking_number, placed_at, paid_at, shipped_at, completed_at,
    cancelled_at, cancel_reason)
  values (v_member, v_status, v_pay, v_method, 'manual',
    v_subtotal, v_ship, v_subtotal + v_ship, v_name, v_phone, left(trim(coalesce(p->>'address', '')), 300),
    nullif(left(trim(coalesce(p->>'courier', '')), 40), ''),
    case when v_stage in ('shipped', 'completed') then nullif(upper(left(trim(coalesce(p->>'tracking_number', '')), 40)), '') end,
    v_at,
    case when v_pay = 'paid' then v_at end,
    case when v_stage in ('shipped', 'completed') then v_at end,
    case when v_stage = 'completed' then v_at end,
    case when v_stage = 'cancelled' then v_at end,
    case when v_stage = 'cancelled' then v_reason end)
  returning * into v_order;

  for it in select * from jsonb_array_elements(p->'items') loop
    insert into order_items (order_id, product_name, options, unit_price, quantity)
    values (v_order.id, left(trim(it->>'product_name'), 120),
      case when coalesce(trim(it->>'variant'), '') = '' then '{}'::jsonb else jsonb_build_object('label', left(trim(it->>'variant'), 60)) end,
      (it->>'unit_price')::int, (it->>'quantity')::int);
  end loop;

  -- Verifikasi: bukti transfer dicatat admin (tanpa file) → tab Verifikasi, disetujui/ditolak lewat review_payment_proof.
  if v_stage = 'awaiting_verification' then
    insert into order_payment_proofs (order_id, file_path, file_name, sender_name, sender_bank, amount, transfer_date, note, uploaded_at)
    values (v_order.id, '', '', v_name, coalesce(v_method, 'Lainnya'), v_order.total, v_date, 'Dicatat admin (Input order lama)', now());
  end if;

  -- finance: true bila trigger orders_finance mencatat pemasukannya (aturan go-live & otomatis Shop di
  -- Pengaturan Keuangan) — aplikasi tidak perlu menebak ulang aturannya.
  return jsonb_build_object('id', v_order.id, 'code', v_order.code, 'status', v_stage,
    'finance', exists (select 1 from finance_transactions where source = 'shop_order_verified' and source_ref = 'ord:' || v_order.id and deleted_at is null));
end $$;
revoke all on function admin_record_manual_order(jsonb) from public, anon;
grant execute on function admin_record_manual_order(jsonb) to authenticated;

-- Verifikasi order lama (channel 'manual') memakai review_payment_proof yang sama dengan checkout website, dengan
-- dua beda: (1) tanpa Slay Point — sama dengan order lama yang dicatat lunas / ditandai lunas (form menjanjikan poin
-- tidak berubah); (2) ditolak → kembali Menunggu bayar TANPA batas bayar, jadi tidak dibatalkan otomatis oleh
-- expire_shop_orders (pembeli tidak upload ulang lewat website; admin menandai lunas / membatalkan dari panel).
create or replace function review_payment_proof(p_code text, p_approve boolean, p_funds_confirmed boolean default false,
  p_reason text default null, p_message text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  o      orders;
  p      order_payment_proofs;
  v_pts  integer;
begin
  if not has_permission('orders', 'edit') then raise exception 'Tidak punya izin memverifikasi.' using errcode = '42501'; end if;
  select * into o from orders where code = p_code for update;
  if not found then raise exception 'Order tidak ditemukan.' using errcode = 'P0002'; end if;
  select * into p from order_payment_proofs where order_id = o.id and status = 'pending';
  if not found or o.status <> 'pending' then raise exception 'Tidak ada bukti yang menunggu verifikasi.' using errcode = '22023'; end if;

  if p_approve then
    if not p_funds_confirmed then raise exception 'Centang dulu: dana sudah masuk di mutasi rekening.' using errcode = '22023'; end if;
    v_pts := case when o.channel = 'manual' then 0 else floor(o.subtotal / 10000) end;
    update order_payment_proofs set status = 'approved', funds_confirmed = true, reviewed_at = now(), reviewed_by = auth.uid() where id = p.id;
    update orders set payment_status = 'paid', status = 'processing', paid_at = now(), verified_by = auth.uid(), points_awarded = v_pts where id = o.id;
    if v_pts > 0 and o.member_id is not null then
      insert into points_ledger (member_id, delta, reason, order_id, note, created_by)
      values (o.member_id, v_pts, 'purchase', o.id, 'Belanja #' || o.code, auth.uid());
    end if;
    return jsonb_build_object('result', 'approved', 'points', v_pts);
  end if;

  if coalesce(trim(p_reason), '') = '' then raise exception 'Pilih alasan penolakan.' using errcode = '22023'; end if;
  if trim(p_reason) = 'Lainnya' and coalesce(trim(p_message), '') = '' then raise exception 'Tulis pesan untuk member.' using errcode = '22023'; end if;
  update order_payment_proofs set status = 'rejected', reject_reason = trim(p_reason), reject_message = nullif(trim(p_message), ''),
    reviewed_at = now(), reviewed_by = auth.uid() where id = p.id;
  if o.channel = 'manual' then
    update orders set proof_rejections = proof_rejections + 1, pay_deadline = null where id = o.id;
    return jsonb_build_object('result', 'rejected', 'count', o.proof_rejections + 1, 'manual', true);
  end if;
  if o.proof_rejections + 1 >= 3 then
    update orders set proof_rejections = proof_rejections + 1, status = 'cancelled', payment_status = 'failed',
      cancelled_at = now(), cancel_reason = 'Bukti transfer ditolak 3×' where id = o.id;
    return jsonb_build_object('result', 'cancelled');
  end if;
  update orders set proof_rejections = proof_rejections + 1, pay_deadline = now() + interval '24 hours' where id = o.id;
  return jsonb_build_object('result', 'rejected', 'count', o.proof_rejections + 1);
end $$;
revoke all on function review_payment_proof(text, boolean, boolean, text, text) from public, anon;
grant execute on function review_payment_proof(text, boolean, boolean, text, text) to authenticated;
