-- Daily board for Start or Sit (davidsolar.dev/fantasy/start-or-sit/), the same lockdown as the other dailies
-- (tools/scouting_report_supabase.sql): the browser can post one score per device per sport per game day and read a
-- day's board.
--   day    the night the games were played (New York), posted once they're final, so up to two days late
--   sport  nba, nhl or cbb (men's college basketball)
--   picks  one letter a call: a, b, or - for none
--   score  calls right, out of "of" (calls that counted: a player who sat voids his call)
--   device a random id each phone or laptop keeps (shared with the other games as gtp-device)
-- Applied Dec 23, 2026 through the Supabase connector (the sport column the same day). Safe to run again.

create table if not exists public.sos_daily (
  id bigint generated always as identity primary key,
  day date not null,
  device text not null check (char_length(device) between 8 and 64),
  player text not null check (char_length(player) between 1 and 24),
  picks text not null check (picks ~ '^[ab-]{1,8}$'),
  score smallint not null check (score between 0 and 8),
  "of" smallint not null check ("of" between 0 and 8),
  created_at timestamptz not null default now(),
  check (score <= "of")
);
alter table public.sos_daily add column if not exists sport text not null default 'nba';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'sos_daily_sport_check') then
    alter table public.sos_daily add constraint sos_daily_sport_check check (sport in ('nba', 'nhl', 'cbb'));
  end if;
end $$;
alter table public.sos_daily drop constraint if exists sos_daily_day_device_key;
create unique index if not exists sos_daily_day_device_sport on public.sos_daily (day, device, sport);
create index if not exists sos_daily_day on public.sos_daily (day);
alter table public.sos_daily enable row level security;
revoke all on public.sos_daily from anon, authenticated;

drop function if exists public.sos_post(date, text, text, text, smallint, smallint);
drop function if exists public.sos_board(date, text);

create or replace function public.sos_post(p_day date, p_device text, p_player text, p_picks text, p_score smallint, p_of smallint, p_sport text default 'nba')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_day < (now() at time zone 'America/New_York')::date - 3 or p_day > (now() at time zone 'America/New_York')::date then
    raise exception 'not a recent night';
  end if;
  insert into public.sos_daily (day, device, player, picks, score, "of", sport)
  values (p_day, p_device, left(btrim(p_player), 24), p_picks, p_score, p_of, p_sport)
  on conflict (day, device, sport) do update set player = excluded.player;
end;
$$;

-- One night's board for a sport, best first. "me" marks the asking device's own row.
create or replace function public.sos_board(p_day date, p_device text default null, p_sport text default 'nba')
returns table (player text, score smallint, "of" smallint, me boolean, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select d.player, d.score, d."of", d.device = p_device, d.created_at
  from public.sos_daily d
  where d.day = p_day and d.sport = p_sport
  order by d.score desc, d."of", d.created_at
  limit 100;
$$;

revoke all on function public.sos_post(date, text, text, text, smallint, smallint, text) from public;
revoke all on function public.sos_board(date, text, text) from public;
grant execute on function public.sos_post(date, text, text, text, smallint, smallint, text) to anon, authenticated;
grant execute on function public.sos_board(date, text, text) to anon, authenticated;
