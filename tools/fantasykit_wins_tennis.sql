-- Tennis wins pools (sport 'tennis', fantasy-kit/wins-core.js): the wins pool at a Grand Slam. Friends snake-draft
-- players from the men's and women's singles draws, and the most combined main-draw match wins from draft day forward
-- takes it. Everything else is the wins pool as it is (tools/fantasykit_wins.sql): the same tables and functions.
--
--   A player's code is ESPN's athlete id with m (men's singles) or w (women's) in front, like m3623.
--   The draft's players are the Slam's draws as tennis/data/slam.json has them (tools/tennis_slam.py): 128 to 320,
--   or the top 128 of each ranking before the draw is out. draft.season keeps the Slam's key (ao-2027).
--   Most wins only: no over/under.
-- Patches wn_create and wn_start in place (the rest of each stays as it is). Safe to run again.

alter table wn_pools drop constraint if exists wn_pools_sport_check;
alter table wn_pools add constraint wn_pools_sport_check check (sport in ('nba', 'nfl', 'tennis'));

do $m$
declare d text; n int;
begin
  d := pg_get_functiondef('public.wn_create(text, text, integer, text, text)'::regprocedure);
  if position('tennis' in d) = 0 then
    d := replace(d, $r$  if p_sport not in ('nba', 'nfl') then return jsonb_build_object('error', 'Pick the NBA or the NFL.'); end if;$r$,
      $r$  if p_sport not in ('nba', 'nfl', 'tennis') then return jsonb_build_object('error', 'Pick the NBA, the NFL or tennis.'); end if;
  if p_sport = 'tennis' and coalesce(p_mode, 'wins') <> 'wins' then return jsonb_build_object('error', 'A tennis pool is most wins only.'); end if;$r$);
    if position('tennis' in d) = 0 then raise exception 'wn_create: the line to change was not found'; end if;
    execute d;
  end if;

  d := pg_get_functiondef('public.wn_start(text, text[], jsonb, text, jsonb)'::regprocedure);
  if position('tennis' in d) = 0 then
    n := length(d);
    d := replace(d, $r$  want := case p.sport when 'nba' then 30 else 32 end;
  if p_teams is null or cardinality(p_teams) <> want or (select count(distinct x) from unnest(p_teams) x) <> want then$r$,
      $r$  -- a tennis pool's players are the Slam's draws, 128 to 320 of them (tools/fantasykit_wins_tennis.sql)
  want := case p.sport when 'nba' then 30 when 'nfl' then 32 else coalesce(cardinality(p_teams), 0) end;
  if p_teams is null or cardinality(p_teams) <> want or (select count(distinct x) from unnest(p_teams) x) <> want
     or (p.sport = 'tennis' and want not between 128 and 320) then$r$);
    d := replace(d, $r$    if t !~ '^[A-Z]{2,4}$' then$r$,
      $r$    if (p.sport <> 'tennis' and t !~ '^[A-Z]{2,4}$') or (p.sport = 'tennis' and t !~ '^[mw][0-9]{1,9}$') then$r$);
    if position($r$want not between 128 and 320$r$ in d) = 0 or position($r$'^[mw][0-9]{1,9}$'$r$ in d) = 0 then raise exception 'wn_start: only part of the change applied'; end if;
    execute d;
  end if;
end $m$;
