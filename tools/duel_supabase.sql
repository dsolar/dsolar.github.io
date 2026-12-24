-- Duel (davidsolar.dev/fantasy/duel/): two people, one of tonight's slates, a five-round snake draft from a link, no
-- accounts. Each phone or laptop is a random device id (gtp-device); the browser can only call the functions below.
--   pool    the night's draftable players, from fantasy-kit/data/sos-<sport>.json's "duel" list: [{ id, n, t, avg, game, lock }]
--   picks   player ids in draft order; seat order A B B A A B B A A B (A made the duel)
--   pick_at when the current pick's 60-second clock started; past it, either side can make the best-available pick
-- Applied Dec 24, 2026 through the Supabase connector. Safe to run again.

create table if not exists public.duel (
  code text primary key check (code ~ '^[a-z0-9]{6}$'),
  sport text not null check (sport in ('nba', 'nhl', 'cbb')),
  day date not null,
  pool jsonb not null check (jsonb_typeof(pool) = 'array'),
  a_dev text not null check (char_length(a_dev) between 8 and 64),
  a_name text not null check (char_length(a_name) between 1 and 24),
  b_dev text check (char_length(b_dev) between 8 and 64),
  b_name text check (char_length(b_name) between 1 and 24),
  picks text[] not null default '{}',
  pick_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.duel enable row level security;
revoke all on public.duel from anon, authenticated;

create or replace function public.duel_create(p_sport text, p_day date, p_pool jsonb, p_device text, p_name text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare c text;
begin
  if p_day < (now() at time zone 'America/New_York')::date - 1 or p_day > (now() at time zone 'America/New_York')::date + 1 then raise exception 'not tonight''s games'; end if;
  if jsonb_typeof(p_pool) <> 'array' or jsonb_array_length(p_pool) < 10 or jsonb_array_length(p_pool) > 80 then raise exception 'bad pool'; end if;
  loop
    c := substr(md5(random()::text || clock_timestamp()::text), 1, 6);
    exit when not exists (select 1 from public.duel where code = c);
  end loop;
  insert into public.duel (code, sport, day, pool, a_dev, a_name) values (c, p_sport, p_day, p_pool, p_device, left(btrim(p_name), 24));
  return c;
end;
$$;

create or replace function public.duel_join(p_code text, p_device text, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.duel set b_dev = p_device, b_name = left(btrim(p_name), 24), pick_at = now()
  where code = p_code and b_dev is null and a_dev <> p_device;
  if not found then raise exception 'that duel is full'; end if;
end;
$$;

create or replace function public.duel_pick(p_code text, p_device text, p_pid text, p_auto boolean default false)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare d public.duel; n int; seat text; lk timestamptz;
begin
  select * into d from public.duel where code = p_code for update;
  if not found then raise exception 'no such duel'; end if;
  if d.b_dev is null then raise exception 'waiting for the other side'; end if;
  n := cardinality(d.picks);
  if n >= 10 then raise exception 'the draft is over'; end if;
  seat := (array['a','b','b','a','a','b','b','a','a','b'])[n + 1];
  if p_auto then
    if now() < d.pick_at + interval '60 seconds' then raise exception 'the clock is still running'; end if;
  elsif (seat = 'a' and p_device <> d.a_dev) or (seat = 'b' and p_device <> d.b_dev) then
    raise exception 'not your pick';
  end if;
  if p_pid = any(d.picks) then raise exception 'already taken'; end if;
  select (x ->> 'lock')::timestamptz into lk from jsonb_array_elements(d.pool) x where x ->> 'id' = p_pid limit 1;
  if lk is null then raise exception 'not in the pool'; end if;
  if lk <= now() then raise exception 'his game has started'; end if;
  update public.duel set picks = picks || p_pid, pick_at = now() where code = p_code;
end;
$$;

-- the duel as a device sees it: everything but the device ids, plus which seat is this device's
create or replace function public.duel_get(p_code text, p_device text default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('code', code, 'sport', sport, 'day', day, 'pool', pool, 'a', a_name, 'b', b_name, 'picks', to_jsonb(picks),
    'pick_at', pick_at, 'now', now(), 'me', case when p_device = a_dev then 'a' when p_device = b_dev then 'b' else null end)
  from public.duel where code = p_code;
$$;

revoke all on function public.duel_create(text, date, jsonb, text, text) from public;
revoke all on function public.duel_join(text, text, text) from public;
revoke all on function public.duel_pick(text, text, text, boolean) from public;
revoke all on function public.duel_get(text, text) from public;
grant execute on function public.duel_create(text, date, jsonb, text, text) to anon, authenticated;
grant execute on function public.duel_join(text, text, text) to anon, authenticated;
grant execute on function public.duel_pick(text, text, text, boolean) to anon, authenticated;
grant execute on function public.duel_get(text, text) to anon, authenticated;
