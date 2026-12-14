-- March Madness Calcutta pools (kind 'calcutta', /pools/calcutta/). Friends auction off the tournament's teams; the
-- winning bids make the pot, and every win a team gets pays its owner a share of that pot, more each round.
--
-- Everything lives in mm_pools.extra -> 'cal' (members see it through mm_board; nobody else can read it):
--   pay     [6 numbers]  % of the pot each win pays, by round (first round to the title game). 32 first-round wins,
--                        16 second-round and so on, so 32*pay[0] + 16*pay[1] + 8*pay[2] + 4*pay[3] + 2*pay[4] + pay[5] = 100.
--   open    seconds a lot is up before its first bid       reset  seconds the clock goes back to after a bid
--   cap     most a member can spend in all (null: no cap)   order  'random' | 'seed' | 'region': the order lots come up
--   state   'setup' | 'live' | 'paused' | 'done'          field  'proj' | 'real': the field the auction started on
--   queue   [lot keys] still to come                       live   { lot, bid, by, ends, at, left (paused, ms) }
--   sold    { lot: { u: member id | null, n: a name for someone without an account | null, p: price, at, how: 'bid' | 'set' } }
--   passed  { lot: times it went unbid } (twice and it's left unsold; the owner can still enter it)
--   seq     bumps on every change, and every change sends a realtime nudge on topic mm:<pool> ("cal", { seq })
-- A lot is one team, or a First Four pair sold together ("123+456", the lower ESPN id first). Lots come from mm_games:
-- every Opening Round game is a pair, every other first-round team a single. A practice auction can run on the
-- college hub's projected field; it clears itself when the real field comes out.
-- Nothing is on a timer in the database: a lot closes when someone asks after its clock ran out (every page in the
-- room asks the moment its own clock hits zero), and the next lot opens then.

alter table mm_pools drop constraint if exists mm_pools_kind_check;
alter table mm_pools add constraint mm_pools_kind_check check (kind in ('survivor', 'five', 'nfl', 'bowls', 'nflpo', 'nflff', 'squares', 'bracket', 'props', 'oscars', 'mmff', 'cfpo', 'calcutta'));

create or replace function mm_cal_default() returns jsonb language sql immutable as $$
  select '{"pay": [0.5, 1, 2, 4, 8, 20], "open": 30, "reset": 12, "order": "random", "state": "setup", "seq": 0}'::jsonb
$$;

-- the season's lots: [{ k, t: [team ids], s: seed, r: region }], by region then seed; real: the committee's field
create or replace function mm_cal_lots(p_season int) returns jsonb language sql stable security definer set search_path to 'public' as $$
  with ff as (select least(a, b) || '+' || greatest(a, b) as k, jsonb_build_array(least(a, b), greatest(a, b)) as t, coalesce(a_seed, b_seed) as s, region as r
                from mm_games where season = p_season and round = 0 and a is not null and b is not null),
       inff as (select a as team from mm_games where season = p_season and round = 0 union select b from mm_games where season = p_season and round = 0),
       one as (select x.team as k, jsonb_build_array(x.team) as t, x.seed as s, x.region as r
                 from (select a as team, a_seed as seed, region from mm_games where season = p_season and round = 1
                       union all select b, b_seed, region from mm_games where season = p_season and round = 1) x
                 where x.team is not null and x.team <> '' and x.team not in (select team from inff where team is not null)),
       al as (select * from ff union all select * from one)
  select coalesce(jsonb_agg(jsonb_build_object('k', k, 't', t, 's', s, 'r', r) order by r, s, k), '[]'::jsonb) from (select distinct on (k) * from al) d
$$;

create or replace function mm_cal_real(p_season int) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from mm_games where season = p_season and round = 1 and not projected)
$$;

-- a practice auction (on the projected field) clears once the real field is out; the settings stay
create or replace function mm_cal_fresh(c jsonb, p_season int) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  c := mm_cal_default() || coalesce(c, '{}'::jsonb);
  if c ->> 'field' = 'proj' and mm_cal_real(p_season) then
    c := (c - 'queue' - 'live' - 'sold' - 'passed' - 'field') || jsonb_build_object('state', 'setup', 'cleared', true);
  end if;
  return c;
end $$;

-- the next lot up, or done when none are left
create or replace function mm_cal_next(c jsonb) returns jsonb language plpgsql volatile as $$
declare q jsonb := coalesce(c -> 'queue', '[]'::jsonb);
begin
  if jsonb_array_length(q) = 0 then return (c - 'live') || jsonb_build_object('state', 'done'); end if;
  return c || jsonb_build_object('queue', q - 0, 'live', jsonb_build_object('lot', q ->> 0, 'bid', 0, 'by', null,
    'ends', now() + make_interval(secs => coalesce((c ->> 'open')::int, 30)), 'at', now()));
end $$;

-- close the lot on the block if its clock ran out: sold to the high bid, or back to the end of the line (twice unbid: left)
create or replace function mm_cal_settle(c jsonb) returns jsonb language plpgsql volatile as $$
declare l jsonb := c -> 'live'; k text; n int;
begin
  if coalesce(c ->> 'state', '') <> 'live' or l is null or (l ->> 'ends')::timestamptz > now() then return c; end if;
  k := l ->> 'lot';
  if coalesce((l ->> 'bid')::int, 0) > 0 then
    c := jsonb_set(c, '{sold}', coalesce(c -> 'sold', '{}'::jsonb) || jsonb_build_object(k, jsonb_build_object('u', l -> 'by', 'n', null, 'p', (l ->> 'bid')::int, 'at', now(), 'how', 'bid')));
  else
    n := coalesce((c -> 'passed' ->> k)::int, 0) + 1;
    c := jsonb_set(c, '{passed}', coalesce(c -> 'passed', '{}'::jsonb) || jsonb_build_object(k, n));
    if n < 2 then c := jsonb_set(c, '{queue}', coalesce(c -> 'queue', '[]'::jsonb) || to_jsonb(k)); end if;
  end if;
  return mm_cal_next(c - 'live');
end $$;

create or replace function mm_cal_save(p_id text, c jsonb) returns jsonb language plpgsql volatile security definer set search_path to 'public' as $$
begin
  c := c || jsonb_build_object('seq', coalesce((c ->> 'seq')::int, 0) + 1);
  update mm_pools set extra = jsonb_set(coalesce(extra, '{}'::jsonb), '{cal}', c) where id = p_id;
  perform fk_nudge('mm:' || p_id, 'cal', jsonb_build_object('seq', c -> 'seq'));
  return c;
end $$;

-- what a member has spent (sold lots, by member id)
create or replace function mm_cal_spent(c jsonb, p_user uuid) returns int language sql immutable as $$
  select coalesce(sum((v ->> 'p')::int), 0)::int from jsonb_each(coalesce(c -> 'sold', '{}'::jsonb)) s(k, v) where v ->> 'u' = p_user::text
$$;

-- the room's state: { ok, now, cal }. Closes a lot whose clock ran out on the way (so it isn't marked stable).
CREATE OR REPLACE FUNCTION public.mm_cal_state(p_pool text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare uid uuid := auth.uid(); p mm_pools; c jsonb; c2 jsonb;
begin
  select * into p from mm_pools where id = upper(trim(coalesce(p_pool, '')));
  if not found or p.kind <> 'calcutta' then return jsonb_build_object('error', 'That isn''t a Calcutta pool.'); end if;
  if uid is null or not exists (select 1 from mm_members where pool = p.id and user_id = uid) then return jsonb_build_object('error', 'Join this pool first.'); end if;
  c := mm_cal_fresh(p.extra -> 'cal', p.season);
  c2 := mm_cal_settle(c);
  if c2 is distinct from c or (p.extra -> 'cal') is distinct from c then
    select * into p from mm_pools where id = p.id for update;
    c := mm_cal_settle(mm_cal_fresh(p.extra -> 'cal', p.season));
    c := mm_cal_save(p.id, c);
  end if;
  return jsonb_build_object('ok', true, 'now', now(), 'cal', c);
end $function$;

-- a bid on the lot on the block: more than the high bid, in whole dollars, within your cap; the clock goes back up
CREATE OR REPLACE FUNCTION public.mm_cal_bid(p_pool text, p_lot text, p_amount integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare uid uuid := auth.uid(); p mm_pools; c jsonb; l jsonb; cap int; spent int;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into p from mm_pools where id = upper(trim(coalesce(p_pool, ''))) for update;
  if not found or p.kind <> 'calcutta' then return jsonb_build_object('error', 'That isn''t a Calcutta pool.'); end if;
  if not exists (select 1 from mm_members where pool = p.id and user_id = uid) then return jsonb_build_object('error', 'Join this pool first.'); end if;
  c := mm_cal_fresh(p.extra -> 'cal', p.season);
  c := mm_cal_settle(c);
  l := c -> 'live';
  if c ->> 'state' <> 'live' or l is null or l ->> 'lot' is distinct from p_lot then
    c := mm_cal_save(p.id, c);
    return jsonb_build_object('error', case when c ->> 'state' = 'paused' then 'The auction is paused.' else 'Too late: that one''s closed.' end, 'now', now(), 'cal', c);
  end if;
  if p_amount is null or p_amount < 1 or p_amount > 1000000 then return jsonb_build_object('error', 'Bids are whole dollars, $1 and up.'); end if;
  if p_amount <= coalesce((l ->> 'bid')::int, 0) then return jsonb_build_object('error', format('The bid is already $%s.', l ->> 'bid'), 'now', now(), 'cal', c); end if;
  if l ->> 'by' = uid::text then return jsonb_build_object('error', 'You already have the high bid.', 'now', now(), 'cal', c); end if;
  cap := (c ->> 'cap')::int;
  if cap is not null then
    spent := mm_cal_spent(c, uid);
    if spent + p_amount > cap then return jsonb_build_object('error', format('That would put you over the $%s cap. You have $%s left.', cap, greatest(cap - spent, 0)), 'now', now(), 'cal', c); end if;
  end if;
  c := jsonb_set(c, '{live}', l || jsonb_build_object('bid', p_amount, 'by', uid,
    'ends', greatest((l ->> 'ends')::timestamptz, now() + make_interval(secs => coalesce((c ->> 'reset')::int, 12)))));
  c := mm_cal_save(p.id, c);
  return jsonb_build_object('ok', true, 'now', now(), 'cal', c);
end $function$;

/* The owner's controls. p_do:
   settings { open, reset, cap, pay, order }   start            pause            resume
   upnext   { lot }: that lot comes up next     sell { lot, user | name, price }: enter or fix a sale by hand
   unsell   { lot }: clear a sale (the lot goes back in line if the auction isn't over)
   end: stop the auction; what's left stays unsold         reset: clear every sale and start over */
CREATE OR REPLACE FUNCTION public.mm_cal_admin(p_pool text, p_do text, p_args jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare uid uuid := auth.uid(); p mm_pools; c jsonb; a jsonb := coalesce(p_args, '{}'::jsonb); lots jsonb; k text; v jsonb; n numeric; who uuid; nm text; pr int; l jsonb; st text;
begin
  select * into p from mm_pools where id = upper(trim(coalesce(p_pool, ''))) for update;
  if not found or p.kind <> 'calcutta' then return jsonb_build_object('error', 'That isn''t a Calcutta pool.'); end if;
  if p.owner is distinct from uid then return jsonb_build_object('error', 'Only the pool''s owner can run the auction.'); end if;
  c := mm_cal_settle(mm_cal_fresh(p.extra -> 'cal', p.season));
  st := c ->> 'state';
  lots := mm_cal_lots(p.season);

  if p_do = 'settings' then
    if a ? 'open' then
      if (a ->> 'open')::int not between 10 and 300 then return jsonb_build_object('error', 'The opening clock runs 10 to 300 seconds.'); end if;
      c := c || jsonb_build_object('open', (a ->> 'open')::int);
    end if;
    if a ? 'reset' then
      if (a ->> 'reset')::int not between 5 and 120 then return jsonb_build_object('error', 'The clock after a bid runs 5 to 120 seconds.'); end if;
      c := c || jsonb_build_object('reset', (a ->> 'reset')::int);
    end if;
    if a ? 'cap' then
      if jsonb_typeof(a -> 'cap') = 'number' and ((a ->> 'cap')::numeric < 1 or (a ->> 'cap')::numeric > 1000000 or (a ->> 'cap')::numeric <> trunc((a ->> 'cap')::numeric)) then
        return jsonb_build_object('error', 'The cap is whole dollars, $1 and up.');
      end if;
      c := case when jsonb_typeof(a -> 'cap') = 'number' then c || jsonb_build_object('cap', (a ->> 'cap')::int) else c - 'cap' end;
    end if;
    if a ? 'order' then
      if a ->> 'order' not in ('random', 'seed', 'region') then return jsonb_build_object('error', 'Pick an order.'); end if;
      if st <> 'setup' then return jsonb_build_object('error', 'The order is set once the auction starts.'); end if;
      c := c || jsonb_build_object('order', a ->> 'order');
    end if;
    if a ? 'pay' then
      v := a -> 'pay';
      if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) <> 6 or exists (select 1 from jsonb_array_elements(v) x where jsonb_typeof(x) <> 'number' or (x)::text::numeric < 0) then
        return jsonb_build_object('error', 'Give a share for each of the six rounds.');
      end if;
      select sum((x)::text::numeric * (array[32, 16, 8, 4, 2, 1])[i]) into n from jsonb_array_elements(v) with ordinality t(x, i);
      if abs(n - 100) > 0.001 then return jsonb_build_object('error', format('Those shares pay out %s%% of the pot. They have to come to 100%%.', round(n, 2))); end if;
      c := c || jsonb_build_object('pay', v);
    end if;

  elsif p_do = 'start' then
    if st <> 'setup' then return jsonb_build_object('error', 'The auction already started.'); end if;
    if jsonb_array_length(lots) < 2 then return jsonb_build_object('error', 'The field isn''t out yet.'); end if;
    select coalesce(jsonb_agg(x ->> 'k' order by
        case c ->> 'order' when 'seed' then (x ->> 's')::int * 10 + array_position(array['East', 'West', 'South', 'Midwest'], x ->> 'r')
                           when 'region' then array_position(array['East', 'West', 'South', 'Midwest'], x ->> 'r') * 100 + (x ->> 's')::int end nulls last,
        random()), '[]'::jsonb) into v
      from jsonb_array_elements(lots) x where not coalesce(c -> 'sold', '{}'::jsonb) ? (x ->> 'k');
    if jsonb_array_length(v) = 0 then return jsonb_build_object('error', 'Every team is already sold.'); end if;
    c := mm_cal_next((c - 'cleared') || jsonb_build_object('state', 'live', 'queue', v, 'passed', '{}'::jsonb, 'field', case when mm_cal_real(p.season) then 'real' else 'proj' end));
    insert into mm_log (pool, actor, target, what) values (p.id, uid, null, 'started the auction');

  elsif p_do = 'pause' then
    if st <> 'live' then return jsonb_build_object('error', 'The auction isn''t running.'); end if;
    l := c -> 'live';
    c := c || jsonb_build_object('state', 'paused', 'live', l || jsonb_build_object('left', greatest(0, round(extract(epoch from ((l ->> 'ends')::timestamptz - now())) * 1000))));

  elsif p_do = 'resume' then
    if st <> 'paused' then return jsonb_build_object('error', 'The auction isn''t paused.'); end if;
    l := c -> 'live';
    if l is null then
      c := mm_cal_next(c || jsonb_build_object('state', 'live'));
    else
      c := c || jsonb_build_object('state', 'live', 'live', (l - 'left') || jsonb_build_object('ends', now() + make_interval(secs => greatest(coalesce((l ->> 'left')::numeric / 1000, 0), coalesce((c ->> 'reset')::int, 12)))));
    end if;

  elsif p_do = 'upnext' then
    k := a ->> 'lot';
    if not exists (select 1 from jsonb_array_elements(lots) x where x ->> 'k' = k) then return jsonb_build_object('error', 'That team isn''t in the field.'); end if;
    if coalesce(c -> 'sold', '{}'::jsonb) ? k then return jsonb_build_object('error', 'That team is already sold.'); end if;
    if c -> 'live' ->> 'lot' = k then return jsonb_build_object('error', 'That team is up now.'); end if;
    c := jsonb_set(c, '{queue}', to_jsonb(k) || (coalesce(c -> 'queue', '[]'::jsonb) - k));

  elsif p_do = 'sell' then
    k := a ->> 'lot';
    if not exists (select 1 from jsonb_array_elements(lots) x where x ->> 'k' = k) then return jsonb_build_object('error', 'That team isn''t in the field.'); end if;
    pr := (a ->> 'price')::int;
    if pr is null or pr < 0 or pr > 1000000 then return jsonb_build_object('error', 'The price is whole dollars.'); end if;
    nm := nullif(left(trim(coalesce(a ->> 'name', '')), 24), '');
    who := nullif(a ->> 'user', '')::uuid;
    if who is not null and not exists (select 1 from mm_members where pool = p.id and user_id = who) then return jsonb_build_object('error', 'They aren''t in this pool.'); end if;
    if who is null and nm is null then return jsonb_build_object('error', 'Pick who bought it, or type a name.'); end if;
    c := jsonb_set(c, '{sold}', coalesce(c -> 'sold', '{}'::jsonb) || jsonb_build_object(k, jsonb_build_object('u', who, 'n', case when who is null then nm end, 'p', pr, 'at', now(), 'how', 'set')));
    c := jsonb_set(c, '{queue}', coalesce(c -> 'queue', '[]'::jsonb) - k);
    if c -> 'live' ->> 'lot' = k then
      c := case when st = 'live' then mm_cal_next(c - 'live') else c - 'live' end;
    end if;
    insert into mm_log (pool, actor, target, what) values (p.id, uid, who, case when who is null then format('entered a sale to %s', nm) else 'entered a sale to' end);

  elsif p_do = 'unsell' then
    k := a ->> 'lot';
    if not coalesce(c -> 'sold', '{}'::jsonb) ? k then return jsonb_build_object('error', 'That team isn''t sold.'); end if;
    c := jsonb_set(c, '{sold}', (c -> 'sold') - k);
    if st in ('live', 'paused') then c := jsonb_set(c, '{queue}', coalesce(c -> 'queue', '[]'::jsonb) || to_jsonb(k));
    elsif st = 'done' then c := (c - 'live') || jsonb_build_object('state', 'paused', 'queue', to_jsonb(array[k]));
    end if;
    insert into mm_log (pool, actor, target, what) values (p.id, uid, null, 'cleared a sale');

  elsif p_do = 'end' then
    if st not in ('live', 'paused') then return jsonb_build_object('error', 'The auction isn''t running.'); end if;
    c := (c - 'live' - 'queue') || jsonb_build_object('state', 'done');
    insert into mm_log (pool, actor, target, what) values (p.id, uid, null, 'ended the auction');

  elsif p_do = 'reset' then
    c := (c - 'queue' - 'live' - 'sold' - 'passed' - 'field' - 'cleared') || jsonb_build_object('state', 'setup');
    insert into mm_log (pool, actor, target, what) values (p.id, uid, null, 'cleared the auction');

  else
    return jsonb_build_object('error', 'That isn''t something the auction does.');
  end if;
  c := mm_cal_save(p.id, c);
  return jsonb_build_object('ok', true, 'now', now(), 'cal', c);
end $function$;

-- making and joining a Calcutta: the same as any March Madness pool, with the auction's defaults
CREATE OR REPLACE FUNCTION public.mm_pool_create(p_name text, p_kind text, p_entry text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare uid uuid := auth.uid(); code text; nm text := left(trim(coalesce(p_name, '')), 40); yr int; sw int;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in to make a pool.'); end if;
  if nm = '' then return jsonb_build_object('error', 'Name the pool.'); end if;
  if p_kind not in ('survivor', 'five', 'nfl', 'bowls', 'nflpo', 'nflff', 'squares', 'bracket', 'props', 'oscars', 'mmff', 'cfpo', 'calcutta') then return jsonb_build_object('error', 'Pick a game.'); end if;
  if (select count(*) from mm_pools where owner = uid) >= 20 then return jsonb_build_object('error', 'That''s a lot of pools. Leave one first.'); end if;
  if p_kind = 'nfl' then
    yr := mm_nfl_season(); sw := mm_nfl_start(yr);
    if sw is null then return jsonb_build_object('error', 'The next week''s games aren''t set yet. Try again in a day or two.'); end if;
    if sw > 18 then return jsonb_build_object('error', 'The regular season is over. NFL survivor comes back in September.'); end if;
  elsif p_kind in ('bowls', 'nflpo', 'nflff', 'squares', 'props', 'cfpo') then
    yr := po_season();
  else
    yr := mm_season();
  end if;
  loop
    code := upper(substr(translate(encode(gen_random_bytes(9), 'base64'), '+/=0Oo1IiLl', ''), 1, 6));
    exit when length(code) = 6 and not exists (select 1 from mm_pools where id = code) and not exists (select 1 from pk_groups where id = code);
  end loop;
  insert into mm_pools (id, name, kind, season, owner, start_week, extra) values (code, nm, p_kind, yr, uid, sw,
    case when p_kind = 'squares' then '{"cap": 10, "pay": [20, 20, 20, 40]}'::jsonb when p_kind = 'props' then jsonb_build_object('props', mm_props_default())
      when p_kind = 'calcutta' then jsonb_build_object('cal', mm_cal_default()) else '{}'::jsonb end);
  insert into mm_members (pool, user_id, name) values (code, uid, nullif(left(trim(coalesce(p_entry, '')), 28), ''));
  return jsonb_build_object('ok', true, 'id', code, 'name', nm, 'kind', p_kind);
end $function$;

grant execute on function mm_cal_state(text) to authenticated;
grant execute on function mm_cal_bid(text, text, integer) to authenticated;
grant execute on function mm_cal_admin(text, text, jsonb) to authenticated;
revoke execute on function mm_cal_save(text, jsonb) from public, anon, authenticated;
