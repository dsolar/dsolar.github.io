-- All-sport leagues (fantasy-kit/leagues.js): one group of managers with a league in each sport the commissioner
-- picked, and one overall table. Each sport stays an ordinary Draft Lab league (its own draft, settings, trades and
-- season); a "club" row links them. Run once in the Supabase SQL editor (safe to run again); applied to the project
-- as the migration fk_all_sport_leagues.
--
-- The overall table is finish points: in an N-team league, first place earns N, second N - 1, and so on. A sport's
-- finish is its playoff placement once that's decided, and its place in the standings until then (fk_card's `place`
-- and `rank`, the same numbers My leagues shows).

create table if not exists public.fk_clubs (
  id text primary key,
  name text not null,
  commish uuid not null,
  invite text not null,
  created_at timestamptz not null default now()
);
alter table public.fk_clubs enable row level security;       -- no policies: only the functions below touch it
alter table public.fk_leagues add column if not exists club text references public.fk_clubs(id) on delete set null;
create index if not exists fk_leagues_club on public.fk_leagues (club) where club is not null;

-- link leagues the caller runs into one all-sport league: two or more, one per sport, the same number of teams
create or replace function public.fk_club_make(p_name text, p_leagues text[]) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid := auth.uid(); nm text := fk_clean(p_name, 40); new_id text; inv text := fk_rand(6); n int;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  if nm = '' then return jsonb_build_object('error', 'Give the league a name.'); end if;
  n := coalesce(array_length(p_leagues, 1), 0);
  if n < 2 or n > 6 then return jsonb_build_object('error', 'An all-sport league needs two to six sports.'); end if;
  if (select count(*) from fk_leagues where id = any(p_leagues) and commish = uid and club is null) <> n then
    return jsonb_build_object('error', 'Those have to be leagues you run that aren''t in an all-sport league already.');
  end if;
  if (select count(distinct sport) from fk_leagues where id = any(p_leagues)) <> n then return jsonb_build_object('error', 'One league per sport.'); end if;
  if (select count(distinct jsonb_array_length(draft->'teams')) from fk_leagues where id = any(p_leagues)) <> 1 then
    return jsonb_build_object('error', 'Every sport needs the same number of teams.');
  end if;
  loop
    new_id := fk_rand(8);
    exit when not exists (select 1 from fk_clubs where id = new_id);
  end loop;
  insert into fk_clubs (id, name, commish, invite) values (new_id, nm, uid, inv);
  update fk_leagues set club = new_id where id = any(p_leagues);
  return jsonb_build_object('ok', true, 'id', new_id, 'invite', inv);
end $$;

-- the all-sport league's page. Anyone with the link sees its name, sports and open teams (what an invite needs);
-- its managers also get every league's standings, one row per seat. `key` is the same for one person across the
-- sports and says nothing else about them.
create or replace function public.fk_club(p_id text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c fk_clubs; uid uuid := auth.uid(); member boolean; n int; open_n int; out jsonb;
begin
  select * into c from fk_clubs where id = p_id;
  if not found then return jsonb_build_object('error', 'No all-sport league with that link.'); end if;
  member := uid is not null and (uid = c.commish or exists (select 1 from fk_seats s join fk_leagues l on l.id = s.league where l.club = c.id and s.user_id = uid));
  select min(jsonb_array_length(draft->'teams')) into n from fk_leagues where club = c.id;
  -- a team number is open when nobody holds it in any of the sports
  select count(*) into open_n from generate_series(0, coalesce(n, 0) - 1) t
    where not exists (select 1 from fk_seats s join fk_leagues l on l.id = s.league where l.club = c.id and s.team = t and not s.co);
  out := jsonb_build_object('ok', true, 'id', c.id, 'name', c.name, 'teams', n, 'open', open_n, 'member', member, 'commish', uid is not null and uid = c.commish,
    'sports', coalesce((select jsonb_agg(sport order by sport) from fk_leagues where club = c.id), '[]'::jsonb),
    'in', coalesce((select jsonb_agg(l.sport) from fk_leagues l join fk_seats s on s.league = l.id and s.user_id = uid and not s.co where l.club = c.id), '[]'::jsonb));
  if not member then return out; end if;
  if uid = c.commish then out := out || jsonb_build_object('invite', c.invite); end if;
  return out || jsonb_build_object(
    'me', md5(uid::text || c.id),
    'leagues', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'sport', l.sport,
        'phase', case when l.league is not null then 'season' else coalesce(l.draft->>'phase', 'setup') end,
        'card', fk_card(l, null::int),
        'seats', coalesce((select jsonb_agg(jsonb_build_object('team', s.team, 'key', md5(s.user_id::text || c.id), 'manager', s.manager, 'card', fk_card(l, s.team)) order by s.team)
          from fk_seats s where s.league = l.id and not s.co), '[]'::jsonb)) order by l.sport)
      from fk_leagues l where l.club = c.id), '[]'::jsonb));
end $$;

-- join every sport at once: the same team number in each (the lowest one nobody holds in any of them)
create or replace function public.fk_club_join(p_id text, p_invite text, p_manager text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c fk_clubs; uid uuid := auth.uid(); mg text := fk_clean(p_manager, 24); n int; t int; tt int; l record; r jsonb; got text[] := '{}'; was text;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into c from fk_clubs where id = p_id for update;
  if not found then return jsonb_build_object('error', 'No all-sport league with that link.'); end if;
  -- someone already in one of the sports needs no code (and keeps their name): that's how a sport added later is joined
  select s.manager into was from fk_seats s join fk_leagues x on x.id = s.league where x.club = c.id and s.user_id = uid and not s.co order by x.sport limit 1;
  if was is null and c.invite <> coalesce(p_invite, '') then return jsonb_build_object('error', 'That invite code doesn''t match. Ask the commissioner for a new link.'); end if;
  if mg = '' then mg := coalesce(was, ''); end if;
  if mg = '' then return jsonb_build_object('error', 'Add your name.'); end if;
  if not exists (select 1 from fk_leagues x where x.club = c.id and not exists (select 1 from fk_seats s where s.league = x.id and s.user_id = uid)) then
    return jsonb_build_object('error', 'You already have a team in every sport.');
  end if;
  -- keep the team number this person already holds in one of the sports, if they hold one
  select min(s.team) into t from fk_seats s join fk_leagues x on x.id = s.league where x.club = c.id and s.user_id = uid and not s.co;
  if t is null then
    select min(jsonb_array_length(draft->'teams')) into n from fk_leagues where club = c.id;
    select min(g) into t from generate_series(0, coalesce(n, 0) - 1) g
      where not exists (select 1 from fk_seats s join fk_leagues x on x.id = s.league where x.club = c.id and s.team = g and not s.co);
  end if;
  if t is null then return jsonb_build_object('error', 'Every team has a manager.'); end if;
  begin
    for l in select x.id, x.invite, jsonb_array_length(x.draft->'teams') as teams from fk_leagues x where x.club = c.id and not exists (select 1 from fk_seats s where s.league = x.id and s.user_id = uid) order by x.sport loop
      -- that number, unless someone joined this one sport on their own and holds it: then the lowest open team here
      tt := t;
      if exists (select 1 from fk_seats s where s.league = l.id and s.team = t and not s.co) then
        select min(g) into tt from generate_series(0, l.teams - 1) g where not exists (select 1 from fk_seats s where s.league = l.id and s.team = g and not s.co);
      end if;
      if tt is null then raise exception 'Every team in one of the sports has a manager.'; end if;
      r := fk_join(l.id, l.invite, tt, mg);
      if r ? 'error' then raise exception '%', r->>'error'; end if;
      got := got || l.id;
    end loop;
  exception when others then
    return jsonb_build_object('error', sqlerrm);        -- all or nothing: a sport that won't take the team undoes the rest
  end;
  return jsonb_build_object('ok', true, 'team', t, 'leagues', to_jsonb(got));
end $$;

-- My leagues: each league now says which all-sport league it belongs to (club, clubName)
create or replace function public.fk_mine() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'sport', l.sport, 'team', s.team, 'co', coalesce(s.co, false), 'commish', l.commish = auth.uid(),
    'phase', case when l.league is not null then 'season' else coalesce(l.draft->>'phase', 'setup') end, 'updated', l.updated_at,
    'oneWeek', coalesce((l.draft->'season'->>'oneWeek')::boolean, false), 'series', l.series, 'seriesN', l.series_n,
    'slate', coalesce(l.draft->'season'->'slate'->>'label', l.draft->'season'->'showdown'->>'label'),
    'brand', l.league->'settings'->'brand',
    'club', l.club, 'clubName', (select c.name from fk_clubs c where c.id = l.club),
    'card', fk_card(l, s.team)) order by l.updated_at desc), '[]'::jsonb)
  from fk_leagues l left join fk_seats s on s.league = l.id and s.user_id = auth.uid()
  where auth.uid() is not null and (s.user_id is not null or l.commish = auth.uid());
$$;
notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------------------------------------------
-- Cross-sport trades (fantasy-kit/xtrade.js): a package deal between two managers of an all-sport league, with
-- players moving in two or more of its sports. Applied as the migration fk_cross_sport_trades.
--
-- The offer lives here; the players move in each sport's league. When the receiving manager accepts, their page runs
-- each half through that league's own trade rules (roster limits, the deadline, locked players, the Hard Cap line)
-- and saves it there, all halves or none. A cross-sport trade goes through on acceptance: no single league could
-- judge half a deal, so it skips the leagues' veto windows, and every league's feed gets a post saying what moved.
--
-- legs: [{league, sport, give: [{id, n, pos}], get: [...], dropsFrom: [...], dropsTo: [...]}] from the offering
-- manager's side: `give` is what they send in that sport, `get` what they receive.
-- A leg can also carry pickGive / pickGet ([{id, n}], draft picks) and faabGive / faabGet (dollars of waiver budget);
-- the change to fk_club_trade_offer that lets a leg be picks or budget alone is the migration fk_cross_sport_picks.
create table if not exists public.fk_club_trades (
  id bigint generated always as identity primary key,
  club text not null references public.fk_clubs(id) on delete cascade,
  from_user uuid not null,
  to_user uuid not null,
  legs jsonb not null,
  note text not null default '',
  status text not null default 'pending' check (status in ('pending', 'accepting', 'done', 'rejected', 'cancelled', 'failed')),
  why text not null default '',
  created_at timestamptz not null default now(),
  done_at timestamptz
);
alter table public.fk_club_trades enable row level security;     -- no policies: only the functions below touch it
create index if not exists fk_club_trades_club on public.fk_club_trades (club, created_at desc);

-- offer one: to another manager (by their key from fk_club), in two or more of the club's leagues where both have a team
create or replace function public.fk_club_trade_offer(p_club text, p_to text, p_legs jsonb, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c fk_clubs; other uuid; n int; new_id bigint; leg jsonb; s fk_seats; mine text; lg fk_leagues;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into c from fk_clubs where id = p_club;
  if not found then return jsonb_build_object('error', 'No all-sport league with that link.'); end if;
  select distinct s2.user_id into other from fk_seats s2 join fk_leagues l on l.id = s2.league where l.club = c.id and not s2.co and md5(s2.user_id::text || c.id) = p_to limit 1;
  if other is null or other = uid then return jsonb_build_object('error', 'Pick another manager in this league.'); end if;
  if jsonb_typeof(p_legs) <> 'array' then return jsonb_build_object('error', 'A cross-sport trade covers at least two sports.'); end if;
  n := jsonb_array_length(p_legs);
  if n < 2 or n > 6 then return jsonb_build_object('error', 'A cross-sport trade covers at least two sports.'); end if;
  if octet_length(p_legs::text) > 30000 then return jsonb_build_object('error', 'That trade is too big.'); end if;
  if (select count(distinct x->>'league') from jsonb_array_elements(p_legs) x) <> n then return jsonb_build_object('error', 'One half per sport.'); end if;
  for leg in select * from jsonb_array_elements(p_legs) loop
    if not exists (select 1 from fk_leagues l where l.id = leg->>'league' and l.club = c.id and l.league is not null) then return jsonb_build_object('error', 'Every half has to be in one of this league''s sports that has drafted.'); end if;
    if not exists (select 1 from fk_seats x where x.league = leg->>'league' and x.user_id = uid and not x.co) or not exists (select 1 from fk_seats x where x.league = leg->>'league' and x.user_id = other and not x.co) then
      return jsonb_build_object('error', 'You both need a team in every sport in the trade.');
    end if;
    -- something has to move in every sport: a player, a draft pick, or waiver budget (each sport's league decides at
    -- acceptance whether it trades picks and budget at all)
    if (select coalesce(sum(case when jsonb_typeof(leg->k) = 'array' then jsonb_array_length(leg->k) else 0 end), 0) from unnest(array['give', 'get', 'pickGive', 'pickGet']) k)
       + (select count(*) from unnest(array['faabGive', 'faabGet']) k where jsonb_typeof(leg->k) = 'number' and (leg->>k)::numeric > 0) = 0 then
      return jsonb_build_object('error', 'Every sport in the trade needs a player, a draft pick or some waiver budget.');
    end if;
  end loop;
  if (select count(*) from fk_club_trades where from_user = uid and club = c.id and status = 'pending') >= 10 then return jsonb_build_object('error', 'You have 10 open offers. Cancel one first.'); end if;
  insert into fk_club_trades (club, from_user, to_user, legs, note) values (c.id, uid, other, p_legs, fk_clean(p_note, 200)) returning id into new_id;
  -- tell the other manager, by the same email alerts a league trade offer uses (if they have alerts on in that sport)
  select * into lg from fk_leagues where id = p_legs->0->>'league';
  select * into s from fk_seats where league = lg.id and user_id = other and not co limit 1;
  select manager into mine from fk_seats where league = lg.id and user_id = uid and not co limit 1;
  if s.notify then
    insert into fk_outbox (league, team, kind, subject, body, data) values (lg.id, s.team, 'trade', fk_clean(c.name || ': a cross-sport trade offer from ' || coalesce(mine, 'a manager'), 120),
      left(coalesce(mine, 'A manager') || ' offered you a trade across ' || n || ' sports in ' || c.name || '. Open the all-sport league to see it and answer.', 2000),
      jsonb_build_object('url', 'https://davidsolar.dev/fantasy/leagues/?club=' || c.id));
  end if;
  return jsonb_build_object('ok', true, 'id', new_id);
end $$;

-- the club's cross-sport trades, newest first: its managers see all of them (they skip the veto window, so they're public)
create or replace function public.fk_club_trades(p_club text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); c fk_clubs;
begin
  select * into c from fk_clubs where id = p_club;
  if not found then return jsonb_build_object('error', 'No all-sport league with that link.'); end if;
  if uid is null or not (uid = c.commish or exists (select 1 from fk_seats s join fk_leagues l on l.id = s.league where l.club = c.id and s.user_id = uid)) then
    return jsonb_build_object('error', 'Only this league''s managers can see its trades.');
  end if;
  return jsonb_build_object('ok', true, 'trades', coalesce((select jsonb_agg(x order by (x->>'at')::bigint desc) from (
    select jsonb_build_object('id', t.id, 'from', md5(t.from_user::text || c.id), 'to', md5(t.to_user::text || c.id),
      'fromName', (select s.manager from fk_seats s join fk_leagues l on l.id = s.league where l.club = c.id and s.user_id = t.from_user and not s.co order by l.sport limit 1),
      'toName', (select s.manager from fk_seats s join fk_leagues l on l.id = s.league where l.club = c.id and s.user_id = t.to_user and not s.co order by l.sport limit 1),
      'legs', t.legs, 'note', t.note, 'status', t.status, 'why', t.why,
      'at', (extract(epoch from t.created_at) * 1000)::bigint, 'done', (extract(epoch from t.done_at) * 1000)::bigint,
      'mine', case when t.from_user = uid then 'from' when t.to_user = uid then 'to' end) as x
    from fk_club_trades t where t.club = c.id and (t.status in ('pending', 'accepting') or t.created_at > now() - interval '60 days')
    order by t.created_at desc limit 40) q), '[]'::jsonb));
end $$;

-- move an offer along. The sender can cancel it while it's pending. The receiver can reject it, take it ('accepting',
-- with p_legs carrying their drops, while their page saves each half), and then say how that ended: 'done', 'failed'
-- (with why), or back to 'pending' if nothing was saved.
create or replace function public.fk_club_trade_set(p_id bigint, p_status text, p_why text default '', p_legs jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); t fk_club_trades;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into t from fk_club_trades where id = p_id for update;
  if not found then return jsonb_build_object('error', 'No trade with that number.'); end if;
  if p_status = 'cancelled' and t.from_user = uid and t.status = 'pending' then null;
  elsif p_status = 'rejected' and t.to_user = uid and t.status = 'pending' then null;
  elsif p_status = 'accepting' and t.to_user = uid and t.status in ('pending', 'accepting') then null;
  elsif p_status in ('done', 'failed', 'pending') and t.to_user = uid and t.status = 'accepting' then null;
  else return jsonb_build_object('error', case when t.status in ('pending', 'accepting') then 'That isn''t yours to change.' else 'That offer is no longer open.' end, 'status', t.status);
  end if;
  update fk_club_trades set status = p_status, why = fk_clean(p_why, 300),
    legs = case when p_status = 'accepting' and jsonb_typeof(p_legs) = 'array' and octet_length(p_legs::text) <= 30000 and jsonb_array_length(p_legs) = jsonb_array_length(legs) then p_legs else legs end,
    done_at = case when p_status in ('done', 'failed', 'rejected', 'cancelled') then now() else null end
  where id = p_id;
  return jsonb_build_object('ok', true, 'status', p_status);
end $$;
notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------------------------------------------
-- Running an all-sport league: the commissioner renames it, adds or takes out a sport, ends it or deletes it, and a
-- setup that failed partway is taken back. Applied as the migration fk_all_sport_manage.

-- rename it. The sports' leagues were made as "<league> NBA", "<league> NFL": the ones still named that way follow.
create or replace function public.fk_club_rename(p_id text, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c fk_clubs; nm text := fk_clean(p_name, 34);
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into c from fk_clubs where id = p_id for update;
  if not found then return jsonb_build_object('error', 'No all-sport league with that link.'); end if;
  if c.commish <> uid then return jsonb_build_object('error', 'Only the commissioner can rename the league.'); end if;
  if nm = '' then return jsonb_build_object('error', 'Give the league a name.'); end if;
  update fk_clubs set name = nm where id = c.id;
  update fk_leagues set name = left(nm || substr(name, length(c.name) + 1), 40), updated_at = now()
    where club = c.id and commish = uid and left(name, length(c.name) + 1) = c.name || ' ';
  return jsonb_build_object('ok', true, 'name', nm);
end $$;

-- add a league the commissioner already runs (so one sport can have its own format, draft type or scoring): a sport
-- the all-sport league doesn't have yet, with the same number of teams. Its managers keep their teams; everyone else
-- joins it from the all-sport league's page.
create or replace function public.fk_club_link(p_id text, p_league text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c fk_clubs; l fk_leagues; n int;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into c from fk_clubs where id = p_id for update;
  if not found then return jsonb_build_object('error', 'No all-sport league with that link.'); end if;
  if c.commish <> uid then return jsonb_build_object('error', 'Only the commissioner can add a sport.'); end if;
  select * into l from fk_leagues where id = p_league for update;
  if not found or l.commish <> uid then return jsonb_build_object('error', 'That has to be a league you run.'); end if;
  if l.club is not null then return jsonb_build_object('error', 'That league is already in an all-sport league.'); end if;
  if coalesce((l.draft->'season'->>'oneWeek')::boolean, false) or l.series is not null then return jsonb_build_object('error', 'Quick games can''t be part of an all-sport league.'); end if;
  if exists (select 1 from fk_leagues where club = c.id and sport = l.sport) then return jsonb_build_object('error', 'This all-sport league already has that sport. Take the old one out first.'); end if;
  select min(jsonb_array_length(draft->'teams')) into n from fk_leagues where club = c.id;
  if n is not null and jsonb_array_length(l.draft->'teams') <> n then return jsonb_build_object('error', 'It needs ' || n || ' teams, like the other sports.'); end if;
  update fk_leagues set club = c.id where id = l.id;
  return jsonb_build_object('ok', true, 'sport', l.sport);
end $$;

-- take one sport out (its league carries on by itself), or with no league named end the all-sport league: every
-- sport's league carries on by itself. Open cross-sport offers that can't go through any more are cancelled.
create or replace function public.fk_club_unlink(p_id text, p_league text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c fk_clubs;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into c from fk_clubs where id = p_id for update;
  if not found then return jsonb_build_object('error', 'No all-sport league with that link.'); end if;
  if c.commish <> uid then return jsonb_build_object('error', 'Only the commissioner can do that.'); end if;
  if p_league is null then
    delete from fk_clubs where id = c.id;                 -- the leagues' club goes null, the offers go with it
    return jsonb_build_object('ok', true, 'ended', true);
  end if;
  if not exists (select 1 from fk_leagues where id = p_league and club = c.id) then return jsonb_build_object('error', 'That league isn''t part of this all-sport league.'); end if;
  if (select count(*) from fk_leagues where club = c.id) <= 2 then return jsonb_build_object('error', 'An all-sport league needs two sports. Add another one first, or end the all-sport league.'); end if;
  update fk_club_trades set status = 'cancelled', why = 'One of its sports left the all-sport league.', done_at = now()
    where club = c.id and status = 'pending' and exists (select 1 from jsonb_array_elements(legs) x where x->>'league' = p_league);
  update fk_leagues set club = null where id = p_league;
  return jsonb_build_object('ok', true);
end $$;

-- delete it and every sport's league, for everyone. The name has to be typed, as fk_delete asks for one league.
create or replace function public.fk_club_delete(p_id text, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c fk_clubs; n int;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into c from fk_clubs where id = p_id for update;
  if not found then return jsonb_build_object('error', 'No all-sport league with that link.'); end if;
  if c.commish <> uid then return jsonb_build_object('error', 'Only the commissioner can delete the league.'); end if;
  if btrim(coalesce(p_name, '')) <> c.name then return jsonb_build_object('error', 'Type the league''s name exactly to delete it.'); end if;
  delete from fk_leagues where club = c.id and commish = uid;
  get diagnostics n = row_count;
  delete from fk_clubs where id = c.id;
  return jsonb_build_object('ok', true, 'leagues', n);
end $$;

-- a setup that failed partway: take back the leagues it had just made. Only the caller's own, minutes old, not
-- drafted, not in an all-sport league, with nobody else in them.
create or replace function public.fk_club_undo(p_leagues text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); n int;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  delete from fk_leagues l where l.id = any(coalesce(p_leagues, '{}')) and l.commish = uid and l.club is null and l.league is null
    and coalesce(l.draft->>'phase', 'setup') not in ('live', 'done') and l.created_at > now() - interval '15 minutes'
    and not exists (select 1 from fk_seats s where s.league = l.id and s.user_id <> uid);
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'removed', n);
end $$;

revoke all on function public.fk_club_rename(text, text), public.fk_club_link(text, text), public.fk_club_unlink(text, text), public.fk_club_delete(text, text), public.fk_club_undo(text[]) from public, anon;
grant execute on function public.fk_club_rename(text, text), public.fk_club_link(text, text), public.fk_club_unlink(text, text), public.fk_club_delete(text, text), public.fk_club_undo(text[]) to authenticated;
notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------------------------------------------
-- The all-sport hub and one team identity across sports. Applied as the migration fk_club_hub.
--
-- fk_view also says which all-sport league a league belongs to ('club': { id, name }), so a sport's league page and
-- draft room can link back to it. (This is the live fk_view, with that one key added.)
create or replace function public.fk_view(p_id text, p_since int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l fk_leagues; uid uuid := auth.uid(); mine int; out jsonb;
begin
  select * into l from fk_leagues where id = p_id;
  if not found then return jsonb_build_object('error', 'No league with that link.'); end if;
  select team into mine from fk_seats where league = p_id and user_id = uid;
  out := jsonb_build_object('version', l.version, 'now', (extract(epoch from now()) * 1000)::bigint, 'name', l.name, 'sport', l.sport,
    'me', mine, 'commish', uid is not null and uid = l.commish, 'seats', fk_seat_map(p_id),
    'notify', (select notify from fk_seats where league = p_id and user_id = uid),
    'co', coalesce((select co from fk_seats where league = p_id and user_id = uid), false),
    'club', (select jsonb_build_object('id', c.id, 'name', c.name) from fk_clubs c where c.id = l.club));
  -- any manager in the league can share the invite link, and see the dues
  if uid is not null and (uid = l.commish or mine is not null) then out := out || jsonb_build_object('invite', l.invite, 'dues', l.dues); end if;
  if p_since is null or l.version > p_since then out := out || jsonb_build_object('draft', l.draft, 'league', l.league); end if;
  return out;
end $$;

-- One team look in every sport: name, abbreviation, color, crest shape and icon. p_team null: your own team in each
-- sport. A team number: that team, which has to be yours, or (for the commissioner) one nobody manages, so the bots
-- can carry one name too. Every sport is checked first (an abbreviation another team there already uses stops it),
-- then each league's draft and season documents get the new look, and each league's version moves on.
create or replace function public.fk_club_team(p_club text, p_team int, p_look jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c fk_clubs; uid uuid := auth.uid(); nm text := fk_clean(p_look->>'name', 28); ab text; patch jsonb; l record; t int; doc jsonb; hit text;
  plan jsonb := '[]'::jsonb; x jsonb;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into c from fk_clubs where id = p_club for update;
  if not found then return jsonb_build_object('error', 'No all-sport league with that link.'); end if;
  if nm = '' then return jsonb_build_object('error', 'Give the team a name.'); end if;
  ab := left(upper(regexp_replace(coalesce(p_look->>'abbr', ''), '[^A-Za-z0-9]', '', 'g')), 4);
  patch := jsonb_build_object('name', nm);
  if ab <> '' then patch := patch || jsonb_build_object('abbr', ab); end if;
  if coalesce(p_look->>'color', '') ~ '^[0-9]{1,2}$' and (p_look->>'color')::int between 0 and 11 then patch := patch || jsonb_build_object('color', (p_look->>'color')::int); end if;
  if coalesce(p_look->>'shape', '') ~ '^[a-z]{1,12}$' then patch := patch || jsonb_build_object('shape', p_look->>'shape'); end if;
  if p_look->'glyph' = 'false'::jsonb then patch := patch || jsonb_build_object('glyph', false);
  elsif coalesce(p_look->>'glyph', '') ~ '^[a-z]{1,12}$' then patch := patch || jsonb_build_object('glyph', p_look->>'glyph'); end if;
  -- 1. which team in each sport, and would it go through there?
  for l in select * from fk_leagues where club = c.id order by sport loop
    select s.team into t from fk_seats s where s.league = l.id and s.user_id = uid and not s.co limit 1;
    if p_team is not null and t is distinct from p_team then
      if uid <> c.commish or exists (select 1 from fk_seats s where s.league = l.id and s.team = p_team and not s.co) then continue; end if;
      t := p_team;
    end if;
    if t is null then continue; end if;
    doc := coalesce(l.league, l.draft);
    if t < 0 or t >= jsonb_array_length(doc->'teams') then continue; end if;
    if ab <> '' then
      select e.x->>'name' into hit from jsonb_array_elements(doc->'teams') with ordinality e(x, i) where e.i - 1 <> t and upper(coalesce(e.x->>'abbr', '')) = ab limit 1;
      if hit is not null then return jsonb_build_object('error', format('%s: %s already uses %s. Pick another abbreviation.', upper(l.sport), hit, ab)); end if;
    end if;
    plan := plan || jsonb_build_object('id', l.id, 'team', t);
  end loop;
  if jsonb_array_length(plan) = 0 then return jsonb_build_object('error', 'You don''t manage that team in any of the sports.'); end if;
  -- 2. every sport at once
  for x in select * from jsonb_array_elements(plan) loop
    t := (x->>'team')::int;
    update fk_leagues set
      draft = case when draft is null or draft->'teams'->t is null then draft else jsonb_set(draft, array['teams', t::text], (draft->'teams'->t) || patch) end,
      league = case when league is null or league->'teams'->t is null then league else jsonb_set(league, array['teams', t::text], (league->'teams'->t) || patch) end,
      version = version + 1, updated_at = now()
    where id = x->>'id';
  end loop;
  return jsonb_build_object('ok', true, 'leagues', jsonb_array_length(plan), 'look', patch);
end $$;
revoke all on function public.fk_club_team(text, int, jsonb) from public, anon;
grant execute on function public.fk_club_team(text, int, jsonb) to authenticated;
notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------------------------------------------
-- The combined draft (fantasy-kit/multi.js, fantasy-kit/club-draft.js): an all-sport league can draft every sport
-- in one room. The draft lives with the all-sport league; when it's done, each sport's league gets its picks (the
-- page saves them there with fk_save). Applied as the migration fk_club_combined_draft.
alter table public.fk_clubs add column if not exists draft jsonb;
alter table public.fk_clubs add column if not exists version int not null default 0;

-- the combined draft, for a member: the draft, its version, the caller's team and every team's manager
create or replace function public.fk_club_draft(p_id text, p_since int default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c fk_clubs; uid uuid := auth.uid(); mine int;
begin
  select * into c from fk_clubs where id = p_id;
  if not found then return jsonb_build_object('error', 'No all-sport league with that link.'); end if;
  if uid is null or not (uid = c.commish or exists (select 1 from fk_seats s join fk_leagues l on l.id = s.league where l.club = c.id and s.user_id = uid)) then
    return jsonb_build_object('error', 'You''re not in this all-sport league.');
  end if;
  select min(s.team) into mine from fk_seats s join fk_leagues l on l.id = s.league where l.club = c.id and s.user_id = uid and not s.co;
  return jsonb_build_object('ok', true, 'id', c.id, 'name', c.name, 'version', c.version, 'me', mine, 'commish', uid = c.commish,
    'now', (extract(epoch from now()) * 1000)::bigint,
    'seats', coalesce((select jsonb_object_agg(t, m) from (select s.team t, min(s.manager) m from fk_seats s join fk_leagues l on l.id = s.league where l.club = c.id and not s.co group by s.team) q), '{}'::jsonb),
    'leagues', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'sport', l.sport, 'phase', case when l.league is not null then 'season' else coalesce(l.draft->>'phase', 'setup') end) order by l.sport) from fk_leagues l where l.club = c.id), '[]'::jsonb))
    || case when p_since is null or c.version > p_since then jsonb_build_object('draft', c.draft) else '{}'::jsonb end;
end $$;

-- save it: any member, on the version they read (a stale save gets the current draft back to retry on)
create or replace function public.fk_club_draft_save(p_id text, p_version int, p_draft jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c fk_clubs; uid uuid := auth.uid();
begin
  select * into c from fk_clubs where id = p_id for update;
  if not found then return jsonb_build_object('error', 'No all-sport league with that link.'); end if;
  if uid is null or not (uid = c.commish or exists (select 1 from fk_seats s join fk_leagues l on l.id = s.league where l.club = c.id and s.user_id = uid)) then
    return jsonb_build_object('error', 'You''re not in this all-sport league.');
  end if;
  -- only the commissioner sets one up or takes it away
  if (c.draft is null or p_draft is null) and uid <> c.commish then return jsonb_build_object('error', 'Only the commissioner can set up the combined draft.'); end if;
  if c.version <> p_version then return jsonb_build_object('error', 'stale', 'version', c.version, 'draft', c.draft); end if;
  if octet_length(coalesce(p_draft::text, '')) > 3000000 then return jsonb_build_object('error', 'That draft is too big to save.'); end if;
  update fk_clubs set draft = p_draft, version = version + 1 where id = c.id;
  return jsonb_build_object('ok', true, 'version', c.version + 1);
end $$;
revoke all on function public.fk_club_draft(text, int), public.fk_club_draft_save(text, int, jsonb) from public, anon;
grant execute on function public.fk_club_draft(text, int), public.fk_club_draft_save(text, int, jsonb) to authenticated;
notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------------------------------------------
-- Cross-sport trades with bot teams (a team nobody manages in the sports it trades in). The bot answers at once on
-- the offering manager's page (fantasy-kit/xtrade.js botAnswer: by value, the way a bot answers a trade in one league);
-- if it says yes, that page carries the trade out in each sport's league, then records it here. Applied as the
-- migration fk_club_bot_trades.
alter table public.fk_club_trades alter column to_user drop not null;
alter table public.fk_club_trades add column if not exists to_team int;
alter table public.fk_club_trades add column if not exists to_name text;

-- record a trade with a bot: done (with what moved) or turned down (with the bot's reason)
create or replace function public.fk_club_trade_bot(p_club text, p_team int, p_legs jsonb, p_note text, p_status text, p_why text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c fk_clubs; new_id bigint; nm text;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into c from fk_clubs where id = p_club;
  if not found then return jsonb_build_object('error', 'No all-sport league with that link.'); end if;
  if not exists (select 1 from fk_seats s join fk_leagues l on l.id = s.league where l.club = c.id and s.user_id = uid and not s.co) then return jsonb_build_object('error', 'Only this league''s managers can trade.'); end if;
  if p_status not in ('done', 'rejected', 'failed') then return jsonb_build_object('error', 'That isn''t a way a trade ends.'); end if;
  -- a bot team: nobody manages it in any of the club's sports
  if p_team is null or exists (select 1 from fk_seats s join fk_leagues l on l.id = s.league where l.club = c.id and s.team = p_team and not s.co) then
    return jsonb_build_object('error', 'That team has a manager. Send them an offer instead.');
  end if;
  if jsonb_typeof(p_legs) <> 'array' or jsonb_array_length(p_legs) < 2 or octet_length(p_legs::text) > 30000 then return jsonb_build_object('error', 'A cross-sport trade covers at least two sports.'); end if;
  select l.draft->'teams'->p_team->>'name' into nm from fk_leagues l where l.club = c.id order by l.sport limit 1;
  insert into fk_club_trades (club, from_user, to_user, to_team, to_name, legs, note, status, why, done_at)
    values (c.id, uid, null, p_team, coalesce(nm, 'Bot'), p_legs, fk_clean(p_note, 200), p_status, fk_clean(p_why, 300), now()) returning id into new_id;
  return jsonb_build_object('ok', true, 'id', new_id);
end $$;
revoke all on function public.fk_club_trade_bot(text, int, jsonb, text, text, text) from public, anon;
grant execute on function public.fk_club_trade_bot(text, int, jsonb, text, text, text) to authenticated;

-- the club's trades: a bot's side reads as "bot:<team>" with the team's name
create or replace function public.fk_club_trades(p_club text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); c fk_clubs;
begin
  select * into c from fk_clubs where id = p_club;
  if not found then return jsonb_build_object('error', 'No all-sport league with that link.'); end if;
  if uid is null or not (uid = c.commish or exists (select 1 from fk_seats s join fk_leagues l on l.id = s.league where l.club = c.id and s.user_id = uid)) then
    return jsonb_build_object('error', 'Only this league''s managers can see its trades.');
  end if;
  return jsonb_build_object('ok', true, 'trades', coalesce((select jsonb_agg(x order by (x->>'at')::bigint desc) from (
    select jsonb_build_object('id', t.id, 'from', md5(t.from_user::text || c.id), 'to', case when t.to_user is null then 'bot:' || t.to_team else md5(t.to_user::text || c.id) end,
      'fromName', (select s.manager from fk_seats s join fk_leagues l on l.id = s.league where l.club = c.id and s.user_id = t.from_user and not s.co order by l.sport limit 1),
      'toName', coalesce(t.to_name, (select s.manager from fk_seats s join fk_leagues l on l.id = s.league where l.club = c.id and s.user_id = t.to_user and not s.co order by l.sport limit 1)),
      'bot', t.to_user is null,
      'legs', t.legs, 'note', t.note, 'status', t.status, 'why', t.why,
      'at', (extract(epoch from t.created_at) * 1000)::bigint, 'done', (extract(epoch from t.done_at) * 1000)::bigint,
      'mine', case when t.from_user = uid then 'from' when t.to_user = uid then 'to' end) as x
    from fk_club_trades t where t.club = c.id and (t.status in ('pending', 'accepting') or t.created_at > now() - interval '60 days')
    order by t.created_at desc limit 40) q), '[]'::jsonb));
end $$;
notify pgrst, 'reload schema';

-- ---------- short links (migrations fk_slugs, fk_slugs_in_views) ----------
-- davidsolar.dev/fantasy/<slug>: 404.html calls fk_slug with the path and goes to the league it names. One namespace
-- across all-sport leagues and leagues. A new league or club gets a slug from its name (a trigger); a league joining
-- a club takes the club's slug and its sport (decathlon-nba), so /fantasy/decathlon/nba works. fk_set_slug lets the
-- commissioner pick one. fk_club and fk_view return 'slug' (and fk_club the club's 'settings').
-- See the migration for the full text: fk_slug_reserved, fk_slugify, fk_slug_taken, fk_slug_free, fk_slug_fill (before
-- insert on fk_clubs and fk_leagues), fk_slug_club_join (before update of club on fk_leagues), fk_slug(text[]),
-- fk_set_slug(kind, id, slug). fk_clubs.settings jsonb: { kind: "redraft" | "dynasty" | "keeper" }.
alter table public.fk_clubs add column if not exists slug text;
alter table public.fk_leagues add column if not exists slug text;
alter table public.fk_clubs add column if not exists settings jsonb not null default '{}'::jsonb;
create unique index if not exists fk_clubs_slug on public.fk_clubs (slug) where slug is not null;
create unique index if not exists fk_leagues_slug on public.fk_leagues (slug) where slug is not null;
create or replace function public.fk_slug_reserved(p text) returns boolean language sql immutable as $$
  select p = any (array['cbb','cfb','club-draft','demo','formats','league','leagues','mlb','mock','nba','nfl','nhl','pools','quick','rankings',
    'new','join','draft','admin','api','assets','home','table','teams','trades','dates','commish','standings','schedule','players','team','matchup','bid','index']);
$$;
create or replace function public.fk_slugify(p text) returns text language sql immutable as $$
  select left(trim(both '-' from regexp_replace(regexp_replace(regexp_replace(lower(coalesce(p, '')), '''', '', 'g'), '^the\s+', ''), '[^a-z0-9]+', '-', 'g')), 40);
$$;
create or replace function public.fk_slug_taken(p text, p_club text, p_league text) returns boolean language sql stable security definer set search_path = public as $$
  select fk_slug_reserved(p) or exists (select 1 from fk_clubs where slug = p and id is distinct from p_club) or exists (select 1 from fk_leagues where slug = p and id is distinct from p_league);
$$;
create or replace function public.fk_slug_free(p_name text, p_club text, p_league text) returns text language plpgsql stable security definer set search_path = public as $$
declare base text := fk_slugify(p_name); s text; k int := 1;
begin
  if length(base) < 3 then base := 'league' || case when base = '' then '' else '-' || base end; end if;
  s := base;
  while fk_slug_taken(s, p_club, p_league) loop k := k + 1; s := left(base, 36) || '-' || k; end loop;
  return s;
end $$;
create or replace function public.fk_slug_fill() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.slug is null then new.slug := fk_slug_free(new.name, case when tg_table_name = 'fk_clubs' then new.id end, case when tg_table_name = 'fk_leagues' then new.id end); end if;
  return new;
end $$;
drop trigger if exists fk_clubs_slug_fill on public.fk_clubs;
create trigger fk_clubs_slug_fill before insert on public.fk_clubs for each row execute function fk_slug_fill();
drop trigger if exists fk_leagues_slug_fill on public.fk_leagues;
create trigger fk_leagues_slug_fill before insert on public.fk_leagues for each row execute function fk_slug_fill();
create or replace function public.fk_slug_club_join() returns trigger language plpgsql security definer set search_path = public as $$
declare cs text; want text;
begin
  if new.club is not null and new.club is distinct from old.club then
    select slug into cs from fk_clubs where id = new.club; want := cs || '-' || new.sport;
    if cs is not null and not fk_slug_taken(want, null, new.id) then new.slug := want; end if;
  end if;
  return new;
end $$;
drop trigger if exists fk_leagues_slug_club on public.fk_leagues;
create trigger fk_leagues_slug_club before update of club on public.fk_leagues for each row execute function fk_slug_club_join();
create or replace function public.fk_slug(p_parts text[]) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare n int := coalesce(array_length(p_parts, 1), 0); k int; s text; r record;
begin
  for k in reverse n..1 loop
    s := lower(array_to_string(p_parts[1:k], '-'));
    select 'club' as kind, id, (draft is not null) as drafting into r from fk_clubs where slug = s;
    if found then return jsonb_build_object('kind', 'club', 'id', r.id, 'combined', r.drafting, 'rest', to_jsonb(p_parts[k+1:n])); end if;
    select id into r from fk_leagues where slug = s;
    if found then return jsonb_build_object('kind', 'league', 'id', r.id, 'rest', to_jsonb(p_parts[k+1:n])); end if;
  end loop;
  return jsonb_build_object('error', 'No league with that link.');
end $$;
grant execute on function public.fk_slug(text[]) to anon, authenticated;
-- fk_set_slug(p_kind 'club' | 'league', p_id, p_slug): commissioner only; a club's sports follow (newname-nba)
-- (full text in migration fk_slugs)
-- the commissioner's club-wide rules (migration fk_club_settings): { kind: "redraft" | "keeper" | "dynasty" }
create or replace function public.fk_club_settings(p_id text, p_settings jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); k text := p_settings->>'kind'; out jsonb;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  if not exists (select 1 from fk_clubs where id = p_id and commish = uid) then return jsonb_build_object('error', 'Only the commissioner can change that.'); end if;
  if k is not null and k not in ('redraft', 'keeper', 'dynasty') then return jsonb_build_object('error', 'That league type isn''t available.'); end if;
  update fk_clubs set settings = settings || jsonb_strip_nulls(jsonb_build_object('kind', k)) where id = p_id returning settings into out;
  return jsonb_build_object('ok', true, 'settings', out);
end $$;
grant execute on function public.fk_club_settings(text, jsonb) to authenticated;

-- ---------- bot teams offering cross-sport trades (migration fk_club_bot_offers) ----------
-- The offer is worked out on the receiving manager's page (fantasy-kit/xtrade.js botOffer) and recorded as a pending
-- trade from "bot:<team>". One open bot offer per manager per club, at most one new one every three days; an open one
-- goes stale after four days. fk_club_trades reads a bot's side either way ('from' or 'to' as bot:<team>).
alter table public.fk_club_trades alter column from_user drop not null;
alter table public.fk_club_trades add column if not exists from_team int;
alter table public.fk_club_trades add column if not exists from_name text;
-- fk_club_bot_offer(p_club, p_team, p_legs, p_note) and the updated fk_club_trades: full text in the migration
-- fk_mine also returns 'clubSlug' (migration fk_mine_club_slug), so an all-sport league's card links to its short address
-- fk_mine, fk_clock_list and fk_clock_one return each league's 'slug' (migrations fk_mine_slug, fk_clock_slug), so cards,
-- alerts and emails link to davidsolar.dev/fantasy/<slug>

-- fk_mine also returns 'startAt' (migration fk_mine_start_at_safe, Dec 23, 2026): a league's draft time before its
-- season, when it has one set as a number, so the Draft Lab home (fantasy-kit/home.js) can tell a draft room with a
-- date ahead from one nobody has touched in 10 days.
