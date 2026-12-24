-- Keeper Court (davidsolar.dev/fantasy/keeper-court/): anyone picks the keepers they think each manager in a league
-- should take, and everyone sees the league's verdict. The browser can only call the two functions below.
--   league  'yoenis' or 'rohan'
--   team    the team's index in fantasy-kit/data/mock-<league>.json
--   device  a random id each phone or laptop keeps (gtp-device, shared with the other games)
--   picks   the players' ids, at most the league's keeper count (5 for Yoenis, 3 for Rohan)
-- A device's ballot for a team is replaced each time it votes again.
-- Applied Dec 24, 2026 through the Supabase connector. Safe to run again.

create table if not exists public.kc_votes (
  league text not null check (league in ('yoenis', 'rohan')),
  team int not null check (team between 0 and 31),
  device text not null check (char_length(device) between 8 and 64),
  picks text[] not null check (cardinality(picks) between 1 and 5),
  updated_at timestamptz not null default now(),
  primary key (league, team, device)
);
alter table public.kc_votes enable row level security;
revoke all on public.kc_votes from anon, authenticated;

create or replace function public.kc_vote(p_league text, p_team int, p_device text, p_picks text[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_picks is null or cardinality(p_picks) = 0 then
    delete from public.kc_votes where league = p_league and team = p_team and device = p_device;
    return;
  end if;
  if exists (select 1 from unnest(p_picks) x where x !~ '^[0-9A-Za-z_-]{1,24}$') then raise exception 'bad pick'; end if;
  insert into public.kc_votes (league, team, device, picks)
  values (p_league, p_team, p_device, (select array_agg(distinct x) from unnest(p_picks) x))
  on conflict (league, team, device) do update set picks = excluded.picks, updated_at = now();
end;
$$;

-- every team's tally: how many ballots name each player, and how many ballots the team has
create or replace function public.kc_tally(p_league text)
returns table (team int, pid text, votes int, ballots int)
language sql
stable
security definer
set search_path = public
as $$
  with b as (select team, count(*)::int n from public.kc_votes where league = p_league group by team)
  select v.team, x.pid, count(*)::int, b.n
  from public.kc_votes v cross join lateral unnest(v.picks) as x(pid) join b on b.team = v.team
  where v.league = p_league
  group by v.team, x.pid, b.n;
$$;

-- one device's own ballots, so the page can show what it picked
create or replace function public.kc_mine(p_league text, p_device text)
returns table (team int, picks text[])
language sql
stable
security definer
set search_path = public
as $$
  select team, picks from public.kc_votes where league = p_league and device = p_device;
$$;

revoke all on function public.kc_vote(text, int, text, text[]) from public;
revoke all on function public.kc_tally(text) from public;
revoke all on function public.kc_mine(text, text) from public;
grant execute on function public.kc_vote(text, int, text, text[]) to anon, authenticated;
grant execute on function public.kc_tally(text) to anon, authenticated;
grant execute on function public.kc_mine(text, text) to anon, authenticated;
