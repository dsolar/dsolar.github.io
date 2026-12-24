-- Daily board for Mock of the day (davidsolar.dev/fantasy/mock/), the same lockdown as the other dailies
-- (tools/start_or_sit_supabase.sql): the browser can post one result per device per day and read a day's board.
--   day    the New York day the mock was dealt (everyone gets the same seeded draft that day)
--   sport  the day's sport (nfl, nba, nhl, mlb, cbb, cfb)
--   grade  the results tab's letter (A+ to F)
--   score  projected points, or value for a category league, at the end of the draft: the board's order
--   device a random id each phone or laptop keeps (shared with the other games as gtp-device)
-- The first post a device makes for a day stands; posting again only changes the name.
-- Applied Dec 24, 2026 through the Supabase connector. Safe to run again.

create table if not exists public.md_daily (
  id bigint generated always as identity primary key,
  day date not null,
  device text not null check (char_length(device) between 8 and 64),
  player text not null check (char_length(player) between 1 and 24),
  sport text not null check (sport in ('nfl', 'nba', 'nhl', 'mlb', 'cbb', 'cfb')),
  grade text not null check (grade ~ '^[A-F][+-]?$'),
  score numeric(8,1) not null check (score between 0 and 100000),
  created_at timestamptz not null default now()
);
create unique index if not exists md_daily_day_device on public.md_daily (day, device);
create index if not exists md_daily_day on public.md_daily (day);
alter table public.md_daily enable row level security;
revoke all on public.md_daily from anon, authenticated;

create or replace function public.md_post(p_day date, p_device text, p_player text, p_sport text, p_grade text, p_score numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_day < (now() at time zone 'America/New_York')::date - 1 or p_day > (now() at time zone 'America/New_York')::date then
    raise exception 'not today''s mock';
  end if;
  insert into public.md_daily (day, device, player, sport, grade, score)
  values (p_day, p_device, left(btrim(p_player), 24), p_sport, p_grade, round(p_score, 1))
  on conflict (day, device) do update set player = excluded.player;
end;
$$;

-- One day's board, best first. "me" marks the asking device's own row.
create or replace function public.md_board(p_day date, p_device text default null)
returns table (player text, grade text, score numeric, me boolean, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select d.player, d.grade, d.score, d.device = p_device, d.created_at
  from public.md_daily d
  where d.day = p_day
  order by d.score desc, d.created_at
  limit 100;
$$;

revoke all on function public.md_post(date, text, text, text, text, numeric) from public;
revoke all on function public.md_board(date, text) from public;
grant execute on function public.md_post(date, text, text, text, text, numeric) to anon, authenticated;
grant execute on function public.md_board(date, text) to anon, authenticated;
