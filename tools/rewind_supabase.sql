-- Daily board for Rewind (davidsolar.dev/fantasy/rewind/), the same lockdown as the other dailies
-- (tools/scouting_report_supabase.sql): the browser can post one score per device per day and read a day's board.
--   week   the NFL week replayed that day (every device gets the same one)
--   picks  the eight Sleeper player ids, comma-separated
--   score  half-PPR points, to one decimal (scored on the device from the week's real box scores)
--   device a random id each phone or laptop keeps (shared with the other games as gtp-device)
-- Applied Dec 23, 2026 through the Supabase connector. Safe to run again.

create table if not exists public.rw_daily (
  id bigint generated always as identity primary key,
  day date not null,
  device text not null check (char_length(device) between 8 and 64),
  player text not null check (char_length(player) between 1 and 24),
  week smallint not null check (week between 1 and 22),
  picks text not null check (picks ~ '^[0-9A-Za-z]{1,12}(,[0-9A-Za-z]{1,12}){7}$'),
  score numeric(5,1) not null check (score between -20 and 400),
  created_at timestamptz not null default now(),
  unique (day, device)
);
create index if not exists rw_daily_day on public.rw_daily (day);
alter table public.rw_daily enable row level security;
revoke all on public.rw_daily from anon, authenticated;

create or replace function public.rw_post(p_day date, p_device text, p_player text, p_week smallint, p_picks text, p_score numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_day < (now() at time zone 'America/New_York')::date - 1 or p_day > (now() at time zone 'America/New_York')::date + 1 then
    raise exception 'not today''s daily';
  end if;
  insert into public.rw_daily (day, device, player, week, picks, score)
  values (p_day, p_device, left(btrim(p_player), 24), p_week, p_picks, round(p_score, 1))
  on conflict (day, device) do update set player = excluded.player;
end;
$$;

-- One day's board, best score first. "me" marks the asking device's own row.
create or replace function public.rw_board(p_day date, p_device text default null)
returns table (player text, week smallint, score numeric, me boolean, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select d.player, d.week, d.score, d.device = p_device, d.created_at
  from public.rw_daily d
  where d.day = p_day
  order by d.score desc, d.created_at
  limit 100;
$$;

revoke all on function public.rw_post(date, text, text, smallint, text, numeric) from public;
revoke all on function public.rw_board(date, text) from public;
grant execute on function public.rw_post(date, text, text, smallint, text, numeric) to anon, authenticated;
grant execute on function public.rw_board(date, text) to anon, authenticated;
