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
declare c fk_clubs; uid uuid := auth.uid(); mg text := fk_clean(p_manager, 24); n int; t int; tt int; l record; r jsonb; got text[] := '{}';
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into c from fk_clubs where id = p_id for update;
  if not found then return jsonb_build_object('error', 'No all-sport league with that link.'); end if;
  if c.invite <> coalesce(p_invite, '') then return jsonb_build_object('error', 'That invite code doesn''t match. Ask the commissioner for a new link.'); end if;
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
  if jsonb_typeof(p_legs) <> 'array' then return jsonb_build_object('error', 'Add players in at least two sports.'); end if;
  n := jsonb_array_length(p_legs);
  if n < 2 or n > 6 then return jsonb_build_object('error', 'A cross-sport trade has players in at least two sports.'); end if;
  if octet_length(p_legs::text) > 30000 then return jsonb_build_object('error', 'That trade is too big.'); end if;
  if (select count(distinct x->>'league') from jsonb_array_elements(p_legs) x) <> n then return jsonb_build_object('error', 'One half per sport.'); end if;
  for leg in select * from jsonb_array_elements(p_legs) loop
    if not exists (select 1 from fk_leagues l where l.id = leg->>'league' and l.club = c.id and l.league is not null) then return jsonb_build_object('error', 'Every half has to be in one of this league''s sports that has drafted.'); end if;
    if not exists (select 1 from fk_seats x where x.league = leg->>'league' and x.user_id = uid and not x.co) or not exists (select 1 from fk_seats x where x.league = leg->>'league' and x.user_id = other and not x.co) then
      return jsonb_build_object('error', 'You both need a team in every sport in the trade.');
    end if;
    if coalesce(jsonb_array_length(leg->'give'), 0) + coalesce(jsonb_array_length(leg->'get'), 0) = 0 then return jsonb_build_object('error', 'Every sport in the trade needs at least one player.'); end if;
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
