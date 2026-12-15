-- ===== Bracketology (mm_pools kind 'bracketology'), Dec. 2026 =====
-- Call the whole NCAA tournament field and each team's seed line before the selection show. A ballot is one mm_picks row
-- per team: slot 's:<ESPN team id>', team = the seed (1-16). Scoring is the site's (pools-core.js bracketology): 3 for
-- the exact seed, 2 for one line off, 1 for a team in the field, against the real bracket once mm_games has it (before
-- then, the college hub's projected bracket, as a preview). Ballots lock when the selection show starts and stay
-- private until then.
--
-- The live functions this touches (mm_pool_create, mm_board_core, mm_as) have been redefined many times; this patches
-- whatever is live rather than restating them, and fails loudly if the text it patches has moved.

alter table public.mm_pools drop constraint if exists mm_pools_kind_check;
alter table public.mm_pools add constraint mm_pools_kind_check check (kind in ('survivor', 'five', 'nfl', 'bowls', 'nflpo', 'nflff', 'squares', 'bracket', 'props', 'oscars', 'mmff', 'cfpo', 'calcutta', 'bracketology'));

-- the selection show: Selection Sunday, 6 p.m. Eastern
create or replace function public.mm_bkt_lock(p_season int) returns timestamptz language sql immutable as $$
  select case p_season when 2027 then timestamptz '2027-03-14 22:00:00+00' when 2028 then timestamptz '2028-03-12 22:00:00+00' end;
$$;

create or replace function public.mm_save_bkt(p_pool text, p_picks jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare uid uuid := auth.uid(); p mm_pools; lk timestamptz; k text; v text; n int := 0; line int[] := array_fill(0, array[16]);
begin
  if uid is null then return jsonb_build_object('error', 'Sign in to make picks.'); end if;
  select * into p from mm_pools where id = upper(trim(coalesce(p_pool, '')));
  if not found or p.kind <> 'bracketology' then return jsonb_build_object('error', 'That isn''t a bracketology pool.'); end if;
  if not exists (select 1 from mm_members where pool = p.id and user_id = uid) then return jsonb_build_object('error', 'Join this pool to pick.'); end if;
  lk := mm_bkt_lock(p.season);
  if lk is not null and now() >= lk then return jsonb_build_object('error', 'Ballots locked when the selection show started.'); end if;
  if jsonb_typeof(coalesce(p_picks, '{}'::jsonb)) <> 'object' then return jsonb_build_object('error', 'That ballot doesn''t look right.'); end if;
  if (select count(*) from jsonb_object_keys(coalesce(p_picks, '{}'::jsonb))) > 80 then return jsonb_build_object('error', 'That''s more teams than the field holds.'); end if;
  for k, v in select key, value from jsonb_each_text(coalesce(p_picks, '{}'::jsonb)) loop
    if k !~ '^[0-9]{1,8}$' or v !~ '^([1-9]|1[0-6])$' then return jsonb_build_object('error', 'That ballot doesn''t look right.'); end if;
    line[v::int] := line[v::int] + 1;
    if line[v::int] > 8 then return jsonb_build_object('error', format('That''s too many teams on the %s line.', v)); end if;
  end loop;
  delete from mm_picks where pool = p.id and user_id = uid and slot like 's:%';
  for k, v in select key, value from jsonb_each_text(coalesce(p_picks, '{}'::jsonb)) loop
    insert into mm_picks (pool, user_id, slot, team) values (p.id, uid, 's:' || k, v);
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'saved', n);
end $$;
revoke all on function public.mm_save_bkt(text, jsonb) from public, anon;
grant execute on function public.mm_save_bkt(text, jsonb) to authenticated;
grant execute on function public.mm_bkt_lock(int) to anon, authenticated;

do $patch$
declare d text; n text;
begin
  -- making a pool
  d := pg_get_functiondef('public.mm_pool_create(text, text, text)'::regprocedure);
  if position('''bracketology''' in d) = 0 then
    n := replace(d, '''cfpo'', ''calcutta'') then return', '''cfpo'', ''calcutta'', ''bracketology'') then return');
    if n = d then raise exception 'mm_pool_create: kind list moved'; end if;
    execute n;
  end if;
  -- the board: the lock, and ballots shown once it passes
  d := pg_get_functiondef('public.mm_board_core(text)'::regprocedure);
  if position('bktLock' in d) = 0 then
    n := replace(d, '''fiveLock'', lk,', '''fiveLock'', lk, ''bktLock'', mm_bkt_lock(p.season),');
    n := replace(n, 'when p.kind in (''five'', ''bracket'') and lk is not null and now() >= lk then k.team',
      'when p.kind in (''five'', ''bracket'') and lk is not null and now() >= lk then k.team
          when p.kind = ''bracketology'' and now() >= mm_bkt_lock(p.season) then k.team');
    if n = d or position('bktLock' in n) = 0 or position('p.kind = ''bracketology''' in n) = 0 then raise exception 'mm_board_core: text moved'; end if;
    execute n;
  end if;
  -- the owner filling out a ballot for someone
  d := pg_get_functiondef('public.mm_as(text, uuid, text, jsonb)'::regprocedure);
  if position('mm_save_bkt' in d) = 0 then
    n := replace(d, 'when ''mm_save_mmff'' then mm_save_mmff(p.id, (a ->> ''p_round'')::int, a -> ''p_lineup'')',
      'when ''mm_save_mmff'' then mm_save_mmff(p.id, (a ->> ''p_round'')::int, a -> ''p_lineup'')
      when ''mm_save_bkt'' then mm_save_bkt(p.id, a -> ''p_picks'')');
    n := replace(n, 'when ''mm_save_bracket'' then ''filled out the bracket of''', 'when ''mm_save_bracket'' then ''filled out the bracket of'' when ''mm_save_bkt'' then ''filled out the bracketology ballot of''');
    if position('mm_save_bkt(p.id' in n) = 0 or position('bracketology ballot of' in n) = 0 then raise exception 'mm_as: text moved'; end if;
    execute n;
  end if;
end $patch$;
