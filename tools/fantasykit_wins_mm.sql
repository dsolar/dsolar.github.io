-- March Madness team drafts (sport 'mm', fantasy-kit/wins-core.js): the wins pool on the NCAA tournament. Friends
-- snake-draft the field's 64 lots (every team alone, each Opening Round game's two teams as a pair, the same lots as
-- the Calcutta: mm_cal_lots, tools/fantasykit_pools_calcutta.sql), and every win scores by its round: 1, 2, 4, 8, 16, 32.
-- Everything else is the wins pool as it is (tools/fantasykit_wins.sql).
--
--   A lot's code is its ESPN team id, or two ids joined by + for a pair ("123+456", the lower first).
--   The draft starts once the committee's field is out (mm_cal_real), on exactly its lots. Most wins only.
--   draft.base keeps each lot's points too, so a draft started mid-tournament counts from then on.
--   mm_field(): the season's games for anyone (the page scores from it), the same rows mm_board shows members.
-- Patches wn_create and wn_start in place (the rest of each stays as it is). Safe to run again.

alter table wn_pools drop constraint if exists wn_pools_sport_check;
alter table wn_pools add constraint wn_pools_sport_check check (sport in ('nba', 'nfl', 'tennis', 'mm'));

create or replace function public.mm_field(p_season int default null) returns jsonb language sql stable security definer set search_path to 'public' as $$
  with s as (select coalesce(p_season, mm_season()) as season)
  select jsonb_build_object('season', s.season, 'real', mm_cal_real(s.season),
    'games', coalesce((select jsonb_agg(jsonb_build_object('id', g.game_id, 'round', g.round, 'region', g.region, 'day', g.day, 'tip', g.tip,
        'a', g.a, 'b', g.b, 'as', g.a_seed, 'bs', g.b_seed, 'ap', g.a_score, 'bp', g.b_score, 'w', g.winner, 'status', g.status, 'final', g.final)
      order by g.tip, g.game_id) from mm_games g where g.season = s.season), '[]'::jsonb))
  from s
$$;
grant execute on function public.mm_field(int) to anon, authenticated;

do $m$
declare d text;
begin
  d := pg_get_functiondef('public.wn_create(text, text, integer, text, text)'::regprocedure);
  if position($r$'mm'$r$ in d) = 0 then
    d := replace(d, $r$  if p_sport not in ('nba', 'nfl', 'tennis') then return jsonb_build_object('error', 'Pick the NBA, the NFL or tennis.'); end if;$r$,
      $r$  if p_sport not in ('nba', 'nfl', 'tennis', 'mm') then return jsonb_build_object('error', 'Pick the NBA, the NFL, tennis or March Madness.'); end if;
  if p_sport = 'mm' and coalesce(p_mode, 'wins') <> 'wins' then return jsonb_build_object('error', 'A March Madness draft is points for wins only.'); end if;$r$);
    if position($r$'mm'$r$ in d) = 0 then raise exception 'wn_create: the line to change was not found'; end if;
    execute d;
  end if;

  d := pg_get_functiondef('public.wn_start(text, text[], jsonb, text, jsonb)'::regprocedure);
  if position('mm_cal_lots' in d) = 0 then
    d := replace(d, $r$  want := case p.sport when 'nba' then 30 when 'nfl' then 32 else coalesce(cardinality(p_teams), 0) end;$r$,
      $r$  want := case p.sport when 'nba' then 30 when 'nfl' then 32 else coalesce(cardinality(p_teams), 0) end;
  -- March Madness: the committee's field, exactly its lots (tools/fantasykit_wins_mm.sql)
  if p.sport = 'mm' then
    if not mm_cal_real(mm_season()) then return jsonb_build_object('error', 'The field isn''t out yet. The draft can start once it''s set on Selection Sunday.'); end if;
    if p_teams is null or (select array_agg(x order by x) from unnest(p_teams) x) is distinct from (select array_agg(l ->> 'k' order by l ->> 'k') from jsonb_array_elements(mm_cal_lots(mm_season())) l) then
      return jsonb_build_object('error', 'The field changed. Refresh and try again.');
    end if;
  end if;$r$);
    d := replace(d, $r$    if (p.sport <> 'tennis' and t !~ '^[A-Z]{2,4}$') or (p.sport = 'tennis' and t !~ '^[mw][0-9]{1,9}$') then$r$,
      $r$    if (p.sport not in ('tennis', 'mm') and t !~ '^[A-Z]{2,4}$') or (p.sport = 'tennis' and t !~ '^[mw][0-9]{1,9}$') or (p.sport = 'mm' and t !~ '^[0-9]{1,9}(\+[0-9]{1,9})?$') then$r$);
    d := replace(d, $r$      'l', case when rec ->> 'l' ~ '^[0-9]{1,3}$' then least(200, (rec ->> 'l')::int) else 0 end));$r$,
      $r$      'l', case when rec ->> 'l' ~ '^[0-9]{1,3}$' then least(200, (rec ->> 'l')::int) else 0 end)
      || case when p.sport = 'mm' then jsonb_build_object('pts', case when rec ->> 'pts' ~ '^[0-9]{1,3}$' then least(63, (rec ->> 'pts')::int) else 0 end) else '{}'::jsonb end);$r$);
    if position('mm_cal_lots' in d) = 0 or position($r$(p.sport = 'mm' and t !~$r$ in d) = 0 or position($r$'pts', case when$r$ in d) = 0 then raise exception 'wn_start: only part of the change applied'; end if;
    execute d;
  end if;
end $m$;
