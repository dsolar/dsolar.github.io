-- Daily board for Rewind (davidsolar.dev/fantasy/rewind/), the same lockdown as the other dailies
-- (tools/scouting_report_supabase.sql): the browser can post one score per device per day and read a day's board.
--   week   the NFL week replayed that day (every device gets the same one)
--   picks  the eight Sleeper player ids, comma-separated
--   score  half-PPR points, to one decimal (scored on the device from the week's real box scores)
--   device a random id each phone or laptop keeps (shared with the other games as gtp-device)
--   sport  'nfl' or 'nba': one post per device per day per sport
-- Applied Dec 23, 2026 through the Supabase connector (with the NBA columns added the same day). Safe to run again.

create table if not exists public.rw_daily (
  id bigint generated always as identity primary key,
  day date not null,
  device text not null check (char_length(device) between 8 and 64),
  player text not null check (char_length(player) between 1 and 24),
  week smallint not null check (week between 1 and 22),
  picks text not null check (picks ~ '^[0-9A-Za-z._-]{1,40}(,[0-9A-Za-z._-]{1,40}){7}$'),
  score numeric(6,1) not null check (score between -50 and 3000),
  sport text not null default 'nfl' check (sport in ('nfl', 'nba')),
  created_at timestamptz not null default now()
);
create unique index if not exists rw_daily_day_device_sport on public.rw_daily (day, device, sport);
create index if not exists rw_daily_day on public.rw_daily (day);
alter table public.rw_daily enable row level security;
revoke all on public.rw_daily from anon, authenticated;

create or replace function public.rw_post(p_day date, p_device text, p_player text, p_week smallint, p_picks text, p_score numeric, p_sport text default 'nfl')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_day < (now() at time zone 'America/New_York')::date - 1 or p_day > (now() at time zone 'America/New_York')::date + 1 then
    raise exception 'not today''s daily';
  end if;
  insert into public.rw_daily (day, device, player, week, picks, score, sport)
  values (p_day, p_device, left(btrim(p_player), 24), p_week, p_picks, round(p_score, 1), coalesce(p_sport, 'nfl'))
  on conflict (day, device, sport) do update set player = excluded.player;
end;
$$;

-- One day's board, best score first. "me" marks the asking device's own row.
create or replace function public.rw_board(p_day date, p_device text default null, p_sport text default 'nfl')
returns table (player text, week smallint, score numeric, me boolean, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select d.player, d.week, d.score, d.device = p_device, d.created_at
  from public.rw_daily d
  where d.day = p_day and d.sport = coalesce(p_sport, 'nfl')
  order by d.score desc, d.created_at
  limit 100;
$$;

revoke all on function public.rw_post(date, text, text, smallint, text, numeric, text) from public;
revoke all on function public.rw_board(date, text, text) from public;
grant execute on function public.rw_post(date, text, text, smallint, text, numeric, text) to anon, authenticated;
grant execute on function public.rw_board(date, text, text) to anon, authenticated;
