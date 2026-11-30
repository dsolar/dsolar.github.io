-- The group's next game, nudged: when a game opens on the Pools calendar (pools-core.js UP_NEXT) that a pool's group
-- hasn't started, its owner gets one email, and an alert on any device with alerts on, saying it's time, with a link to
-- the pool page where "Next game for this group" starts it for everyone (mm_pool_spawn). fk-clock poolNudges picks the
-- game with the calendar's own rules; this file says which pools to ask about and keeps each nudge to once.
--
-- Which pools: an owner with an email, at least one other member, made in the last 300 days, nothing started from it
-- yet (once the group has moved on, the newest pool carries the nudges), and the owner hasn't turned them off
-- (extra.nudge false, the Owner card's checkbox). Once per pool and game, and at most one a week per pool.

create table if not exists mm_nudged (
  pool text not null references mm_pools(id) on delete cascade,
  kind text not null,
  sent_at timestamptz not null default now(),
  primary key (pool, kind)
);
alter table mm_nudged enable row level security;
revoke all on mm_nudged from anon, authenticated;

create or replace function public.mm_nudge_boards(p_token text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare out jsonb;
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('pool', p.id, 'name', p.name, 'kind', p.kind, 'season', p.season, 'email', u.email,
      'owner_name', mm_name(p.id, p.owner), 'members', mc.n,
      'sent', coalesce((select jsonb_agg(n.kind) from mm_nudged n where n.pool = p.id), '[]'::jsonb),
      'last', (select round(extract(epoch from max(n.sent_at)) * 1000) from mm_nudged n where n.pool = p.id),
      'push', (select coalesce(jsonb_agg(fp.sub), '[]'::jsonb) from fk_push fp where fp.user_id = p.owner))), '[]'::jsonb) into out
  from mm_pools p join auth.users u on u.id = p.owner
    cross join lateral (select count(*) as n from mm_members m where m.pool = p.id) mc
  where u.email is not null and mc.n >= 2
    and coalesce((p.extra ->> 'nudge')::boolean, true)
    and jsonb_array_length(coalesce(p.extra -> 'next', '[]'::jsonb)) = 0
    and p.created_at > now() - interval '300 days';
  return jsonb_build_object('boards', out);
end $$;

-- claim before sending: only the ones not already sent come back, so each pool hears about each game once
create or replace function public.mm_nudge_claim(p_token text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare out jsonb;
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  with ins as (
    insert into mm_nudged (pool, kind)
      select r ->> 'pool', r ->> 'kind' from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r
        where exists (select 1 from mm_pools p where p.id = r ->> 'pool')
    on conflict do nothing returning pool, kind)
  select coalesce(jsonb_agg(jsonb_build_object('pool', pool, 'kind', kind)), '[]'::jsonb) into out from ins;
  return jsonb_build_object('claimed', out);
end $$;
revoke all on function public.mm_nudge_boards(text), public.mm_nudge_claim(text, jsonb) from public, authenticated;
grant execute on function public.mm_nudge_boards(text), public.mm_nudge_claim(text, jsonb) to anon;

-- the owner's switch: mm_pool_extra takes nudge (true or false) beside closed
do $m$
declare d text;
begin
  d := pg_get_functiondef('public.mm_pool_extra(text, jsonb)'::regprocedure);
  if position('''nudge''' in d) = 0 then
    d := replace(d, $r$  if p_set ? 'closed' then$r$, $r$  if p_set ? 'nudge' then e := e || jsonb_build_object('nudge', coalesce((p_set ->> 'nudge')::boolean, true)); end if;
  if p_set ? 'closed' then$r$);
    execute d;
  end if;
end $m$;
