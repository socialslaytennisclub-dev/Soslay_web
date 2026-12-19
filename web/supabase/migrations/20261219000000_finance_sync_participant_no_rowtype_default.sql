-- Penyebab asli migrasi lama trips gagal di database kosong (PR #75): finance_sync_participant punya
-- nilai bawaan bertipe baris tabel (p_session sessions default null, p_settings finance_settings default null).
-- Postgres versi baru lalu menolak ALTER TABLE ... ADD COLUMN ber-default pada sessions & finance_settings
-- ("function ... uses its row type"). Nilai bawaan itu hanya dipakai finance_on_participant, jadi dibuang:
-- pemanggil itu sekarang mengirim null, null sendiri. Isi fungsi sama persis dengan 20261107020000;
-- tidak ada data yang diubah. Nilai bawaan tidak bisa dihapus lewat create or replace → drop + create.
-- Sesudah ini, migrasi baru boleh ADD COLUMN ber-default biasa di sessions & finance_settings
-- (cara dua langkah di 20261106040000_trips.sql tidak perlu lagi). db:check menjaga agar tidak terulang.

drop function finance_sync_participant(session_participants, boolean, sessions, finance_settings);

create function finance_sync_participant(p session_participants, p_count boolean, p_session sessions, p_settings finance_settings)
returns void language plpgsql security definer set search_path = public as $$
declare
  s        sessions := p_session;
  st       finance_settings := p_settings;
  ref      text := 'sp:' || p.id;
  due      bigint;
  recorded boolean;
  ch       record;
begin
  if s.id is null then select * into s from sessions where id = p.session_id; end if;
  due := case when p_count and participant_payment_editable(p) and p.payment_status = 'paid' and session_is_finished(s) then p.amount else 0 end;
  recorded := exists (select 1 from finance_transactions where source in ('kuyy_import', 'ticket_manual_paid') and source_ref = ref and deleted_at is null);
  if due = 0 and not recorded then return; end if;
  if st is null then select * into st from finance_settings; end if;
  for ch in
    select * from (values
      ('kuyy_import', 'kuy', st.auto_kuyy, (select id from finance_accounts where system_key = 'kuyy'), 'Tiket Kuyy · '),
      ('ticket_manual_paid', 'manual', st.auto_manual_paid, st.manual_paid_account_id, 'Bayar manual · ')
    ) v(src, channel, enabled, account, label)
  loop
    perform finance_sync_auto(ch.src, ref, case when p.payment_channel = ch.channel then due else 0 end,
      'ticket', ch.account, ch.label || p.full_name, p.session_id, case when recorded then now() else coalesce(s.starts_at, now()) end,
      p_enabled => ch.enabled);
  end loop;
end $$;
revoke all on function finance_sync_participant(session_participants, boolean, sessions, finance_settings) from public, anon, authenticated;

create or replace function finance_on_participant() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then perform finance_sync_participant(old, false, null, null);
  else perform finance_sync_participant(new, true, null, null);
  end if;
  return null;
end $$;
