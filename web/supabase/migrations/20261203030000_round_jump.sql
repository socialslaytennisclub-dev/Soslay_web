-- Host boleh melompat ke ronde mana pun yang belum dimainkan ("Mulai Ronde N" di chip R4, R5, …), bukan
-- hanya ronde tepat setelah ronde live. Ronde yang terlewat tetap "Dilewati" (chip oranye) dan bisa
-- dimulai nanti lewat chip-nya. Butuh migrasi 20261123010000_round_auto_advance.sql.

-- Ronde berikutnya setelah p_round yang belum pernah dimainkan (belum dimulai & belum ada skor).
-- Dipakai auto-advance di save_match_score: selesai R3 (yang dulu dilompati) tidak kembali ke R5 yang
-- sudah dimainkan, tapi ke ronde kosong berikutnya.
create or replace function session_next_round(p_session uuid, p_round smallint)
returns smallint language sql stable security definer set search_path = public as $$
  select min(m.round_no) from session_matches m
  join sessions s on s.id = m.session_id
  where m.session_id = p_session and m.round_no > coalesce(p_round, 0)
    and not (m.round_no = any (coalesce(s.started_rounds, '{}')))
    and not exists (select 1 from session_matches x where x.session_id = p_session and x.round_no = m.round_no and x.score_a is not null);
$$;
revoke execute on function session_next_round(uuid, smallint) from public, anon, authenticated;

-- "Mulai Ronde N" / "Lanjut ke Ronde N" / "Lanjutkan Ronde N": ronde live itu sendiri (idempoten) atau ronde
-- mana pun yang masih punya court tanpa skor — maju (melompati ronde di antaranya), mundur (ronde yang dulu
-- dilewati), atau ronde yang ditinggal setengah jalan. Ronde yang semua court-nya sudah berskor ditolak.
create or replace function start_session_round(p_session uuid, p_round smallint)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_s sessions%rowtype;
  v_cur smallint;
begin
  select * into v_s from sessions where id = p_session for update;
  if not found then raise exception 'Sesi tidak ditemukan'; end if;
  if not can_run_session(p_session) then raise exception 'Hanya admin atau host sesi ini'; end if;
  if v_s.ended_at is not null or v_s.status = 'completed' then raise exception 'Sesi sudah diakhiri'; end if;
  if not has_permission('activities', 'edit') then
    if session_closes_at(v_s.ends_at) < now() then raise exception 'Sesi sudah diakhiri'; end if;
    if v_s.live_started_at is null and v_s.starts_at > now() then raise exception 'Sesi belum dimulai'; end if;
  end if;
  if not exists (select 1 from session_matches where session_id = p_session and round_no = p_round) then
    raise exception 'Ronde % belum ada di line-up', p_round;
  end if;

  v_cur := session_live_round(p_session);
  if p_round is distinct from v_cur
     and not exists (select 1 from session_matches where session_id = p_session and round_no = p_round and score_a is null) then
    raise exception 'Ronde % sudah selesai — pilih ronde yang belum dimainkan', p_round using hint = 'round_sequence';
  end if;

  update sessions
  set current_round = p_round,
      started_rounds = (select array_agg(distinct r order by r) from unnest(started_rounds || v_cur || p_round) r where r is not null),
      live_started_at = coalesce(live_started_at, now())
  where id = p_session;
end $$;
