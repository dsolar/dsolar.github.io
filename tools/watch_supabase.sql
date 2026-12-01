-- What to Watch (watch/): David and Natalie's shared ratings box, so a rating made on any device signed in to a
-- household account lands in one place and both taste profiles follow you everywhere.
-- Applied to the Supabase project as the migration watch_ratings_box.
--
-- Members are listed by sign-in email in watch_members (add Natalie's once she has a site account:
--   insert into watch_members (email) values ('her@email');
-- ). Any member can rate for either person: the page's "Rating as" switch picks whose rating it is.
--
--   rpc watch_get()                                   -> {"ok": true, "ratings": {"david": {"m603": "love", ...}, "natalie": {...}}}
--   rpc watch_rate(p_person, p_key, p_r)              -> same as watch_get
--       p_person 'david' | 'natalie' | 'kids' (the twins, for family night) | 'rewatch' (household: p_r 'yes' | 'no'); p_key 'm<tmdb id>' | 't<tmdb id>' | 'v<tvmaze id>';
--       p_r 'love' | 'like' | 'meh' | 'no' | 'hate' | 'seen' (seen it; 'seen' = no opinion) | 'up' | 'down' (haven't seen: want it / not for me) | 'skip' (starter list:
--       haven't seen) | '' (clear)

create table if not exists public.watch_members (
  email text primary key
);
alter table public.watch_members enable row level security;     -- no policies: only the functions read it
insert into public.watch_members (email) values ('davidbsolar@gmail.com') on conflict do nothing;

create table if not exists public.watch_box (
  person text primary key check (person in ('david', 'natalie', 'kids', 'rewatch')),
  v jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
alter table public.watch_box enable row level security;
insert into public.watch_box (person) values ('david'), ('natalie'), ('kids') on conflict do nothing;

create or replace function public.watch_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from watch_members where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')))
$$;

create or replace function public.watch_get() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not watch_member() then raise exception 'This page is just for David and Natalie.'; end if;
  return jsonb_build_object('ok', true, 'ratings', (select jsonb_object_agg(person, v) from watch_box));
end $$;

create or replace function public.watch_rate(p_person text, p_key text, p_r text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not watch_member() then raise exception 'This page is just for David and Natalie.'; end if;
  if p_person not in ('david', 'natalie', 'kids') then raise exception 'Unknown person'; end if;
  if p_key !~ '^[mtv][0-9]{1,9}$' then raise exception 'Unknown title'; end if;
  if coalesce(p_r, '') not in ('', 'love', 'like', 'meh', 'no', 'up', 'down', 'skip') then raise exception 'Unknown rating'; end if;
  update watch_box set
    v = case when coalesce(p_r, '') = '' then v - p_key else v || jsonb_build_object(p_key, p_r) end,
    at = now()
  where person = p_person;
  return watch_get();
end $$;

revoke all on function public.watch_member() from public, anon;
revoke all on function public.watch_get() from public, anon;
revoke all on function public.watch_rate(text, text, text) from public, anon;
grant execute on function public.watch_get() to authenticated;
grant execute on function public.watch_rate(text, text, text) to authenticated;
grant execute on function public.watch_member() to authenticated;
