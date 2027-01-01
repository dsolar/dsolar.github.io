-- Opening Weekend pools (kind 'seedline', /pools/seed-line-draft/): the Seed Line Draft, morning player drafts and
-- Chaos Bingo for a small group on a March Madness trip. The rules are fantasy-kit/seedline-core.js.
--
-- Everything lives in mm_pools.extra -> 'sl' (members see it through mm_board):
--   state  'setup' | 'live' | 'done'       end  'title' | 'weekend'      dir  'up' (16 seeds first) | 'down'
--   size   players each in a morning draft (3 to 8, 5 by default)       field 'proj' | 'real': what the draft ran on
--   order  [member ids], the Seed Line Draft's order (a snake)          picks [{ k: lot key, u, at }]
--   am     { 'YYYY-MM-DD': { order, picks: [{ p, t, n, u, at }], cap: { member: player } } }   a morning draft a day
--   bingo  { 'YYYY-MM-DD': { member: [square ids tapped] } }      bfirst { 'YYYY-MM-DD': { member: when that card first had a line } }
--   am.lines { player: { pts, reb, ast, stl, blk, tov } }: a drafted player's final box score, kept once his game is over
--   props  { 'YYYY-MM-DD': { member: { prop id: option index } } }: that day's prop sheet (fantasy-kit/seedline-more-core.js
--          propsFor), answered until the day's first tip
--   house  [{ id 'h1', t, at, gone }]: the owner's own bingo squares; a reworded or dropped one stays, marked gone, so a
--          day's cards never change once it starts
--   wheel  [penalties]: the last-place wheel          spin { i, n, at, by, loser, what }  spins [the last 20]
--   linked [pool ids]: the group's other March Madness pools that count in the trip table
--   alerts [member ids]: who wants a push for close games (mm_sl_alerts; the mm-close edge function sends them, see the end)
--   seq    bumps on every change, which sends a realtime nudge on topic mm:<pool> ("sl", { seq })
-- Lots are the Calcutta's (mm_cal_lots): 64 first-round slots, an Opening Round pair being one, four on every seed line.
-- A practice draft can run on the college hub's projected field; it clears itself when the real field comes out.

alter table mm_pools drop constraint if exists mm_pools_kind_check;
alter table mm_pools add constraint mm_pools_kind_check check (kind in ('survivor', 'five', 'nfl', 'bowls', 'nflpo', 'nflff', 'squares', 'bracket', 'props', 'oscars', 'mmff', 'cfpo', 'calcutta', 'bracketology', 'seedline'));

create or replace function mm_sl_default() returns jsonb language sql immutable as $$
  select '{"state": "setup", "end": "title", "dir": "up", "size": 5, "seq": 0}'::jsonb
$$;

-- who picks n-th (0-based) in a snake through order
create or replace function mm_sl_picker(p_order jsonb, n int) returns text language sql immutable as $$
  select case when jsonb_array_length(coalesce(p_order, '[]'::jsonb)) = 0 then null
    else p_order ->> (case when (n / jsonb_array_length(p_order)) % 2 = 1 then jsonb_array_length(p_order) - 1 - n % jsonb_array_length(p_order) else n % jsonb_array_length(p_order) end) end
$$;

-- the seed line pick n comes from
create or replace function mm_sl_line(p_dir text, n int) returns int language sql immutable as $$
  select case when n / 4 >= 16 then null when p_dir = 'down' then n / 4 + 1 else 16 - n / 4 end
$$;

-- a practice draft (on the projected field) clears once the real field is out; the settings stay
create or replace function mm_sl_fresh(s jsonb, p_season int) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  s := mm_sl_default() || coalesce(s, '{}'::jsonb);
  if s ->> 'field' = 'proj' and mm_cal_real(p_season) then
    s := (s - 'order' - 'picks' - 'am' - 'bingo' - 'bfirst' - 'field' - 'props' - 'spin' - 'spins') || jsonb_build_object('state', 'setup', 'cleared', true);
  end if;
  return s;
end $$;

create or replace function mm_sl_save(p_id text, s jsonb) returns jsonb language plpgsql volatile security definer set search_path to 'public' as $$
begin
  s := s || jsonb_build_object('seq', coalesce((s ->> 'seq')::int, 0) + 1);
  update mm_pools set extra = jsonb_set(coalesce(extra, '{}'::jsonb), '{sl}', s) where id = p_id;
  perform fk_nudge('mm:' || p_id, 'sl', jsonb_build_object('seq', s -> 'seq'));
  return s;
end $$;

/* Everything a member or the owner does. p_do:
   state                               the room's state, nothing changes
   settings { end, dir, size, house, wheel, linked }  owner: dir only before the draft; size only before the first morning
                                        draft; house [{ id, t }] up to 12; wheel [text] up to 16; linked [pool ids] up to 6
   start                                owner: shuffle the order and open the draft (2 or 4 members)
   pick { lot, for }                    whoever is up; the owner can pick for whoever is up
   undo | reset                         owner: take back the last pick | clear the whole draft
   mstart { day, order }                owner: open a morning draft for a tournament day, in this order
   mpick { day, player, team, name, for }  whoever is up in that morning draft (or the owner for them)
   mundo { day } | mreset { day }       owner
   cap { day, player, for }             name your captain, until his game (or your current captain's) tips
   mark { day, sq, on }                 tap a bingo square on your own card
   mlines { day, lines: { player: line } }  keep drafted players' final box scores (any member; the owner can correct one)
   bingo { day, u }                     a card that has a line: keeps the first time it was seen (any member, for anyone)
   prop { day, q, a, for }              your answer to one of the day's props, until its first tip
   spin { loser }                       spin the last-place wheel: the server picks the spot
   (close-game alerts have their own function, mm_sl_alerts, at the end of this file) */
CREATE OR REPLACE FUNCTION public.mm_sl(p_pool text, p_do text, p_args jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare uid uuid := auth.uid(); p mm_pools; s jsonb; ar jsonb := coalesce(p_args, '{}'::jsonb); lots jsonb; k text; n int; m int; up text; who text;
  ln int; d text; am jsonb; sz int; tp timestamptz; ordr jsonb; v jsonb; boss boolean; hs jsonb; tx text;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  if p_do = 'state' then
    select * into p from mm_pools where id = upper(trim(coalesce(p_pool, '')));
  else
    select * into p from mm_pools where id = upper(trim(coalesce(p_pool, ''))) for update;
  end if;
  if not found or p.kind <> 'seedline' then return jsonb_build_object('error', 'That isn''t an Opening Weekend pool.'); end if;
  if not exists (select 1 from mm_members where pool = p.id and user_id = uid) then return jsonb_build_object('error', 'Join this pool first.'); end if;
  boss := p.owner = uid;
  s := mm_sl_fresh(p.extra -> 'sl', p.season);
  if p_do = 'state' then
    if s is distinct from (p.extra -> 'sl') then
      select * into p from mm_pools where id = p.id for update;
      s := mm_sl_save(p.id, mm_sl_fresh(p.extra -> 'sl', p.season));
    end if;
    return jsonb_build_object('ok', true, 'now', now(), 'sl', s);
  end if;
  lots := mm_cal_lots(p.season);
  n := jsonb_array_length(coalesce(s -> 'picks', '[]'::jsonb));
  m := jsonb_array_length(coalesce(s -> 'order', '[]'::jsonb));
  who := coalesce(nullif(ar ->> 'for', ''), uid::text);
  if who <> uid::text and not boss then return jsonb_build_object('error', 'Only the pool''s owner can pick for someone else.'); end if;

  if p_do = 'settings' then
    if not boss then return jsonb_build_object('error', 'Only the pool''s owner can change the settings.'); end if;
    if ar ? 'end' then
      if ar ->> 'end' not in ('title', 'weekend') then return jsonb_build_object('error', 'Pick when it ends.'); end if;
      s := s || jsonb_build_object('end', ar ->> 'end');
    end if;
    if ar ? 'dir' then
      if ar ->> 'dir' not in ('up', 'down') then return jsonb_build_object('error', 'Pick a direction.'); end if;
      if s ->> 'state' <> 'setup' then return jsonb_build_object('error', 'The draft already started, so the direction is set.'); end if;
      s := s || jsonb_build_object('dir', ar ->> 'dir');
    end if;
    if ar ? 'size' then
      sz := (ar ->> 'size')::int;
      if sz is null or sz not between 3 and 8 then return jsonb_build_object('error', 'Morning drafts are 3 to 8 players each.'); end if;
      if exists (select 1 from jsonb_object_keys(coalesce(s -> 'am', '{}'::jsonb))) then return jsonb_build_object('error', 'A morning draft already ran, so the size is set.'); end if;
      s := s || jsonb_build_object('size', sz);
    end if;
    if ar ? 'house' then
      if jsonb_typeof(ar -> 'house') <> 'array' or jsonb_array_length(ar -> 'house') > 12 then return jsonb_build_object('error', 'Up to 12 house squares.'); end if;
      v := '[]'::jsonb;
      for hs in select x from jsonb_array_elements(ar -> 'house') x loop
        k := hs ->> 'id'; tx := left(trim(regexp_replace(coalesce(hs ->> 't', ''), '\s+', ' ', 'g')), 60);
        if coalesce(k, '') !~ '^h[0-9]{1,3}$' then return jsonb_build_object('error', 'A house square needs an id like h1.'); end if;
        if length(tx) < 2 then continue; end if;
        if exists (select 1 from jsonb_array_elements(v) y where y ->> 'id' = k) then return jsonb_build_object('error', 'Two house squares share an id.'); end if;
        if exists (select 1 from jsonb_array_elements(coalesce(s -> 'house', '[]'::jsonb)) y where y ->> 'id' = k and y ->> 't' <> tx) then
          return jsonb_build_object('error', 'A reworded house square needs a new id.');
        end if;
        v := v || jsonb_build_array(jsonb_build_object('id', k, 't', tx, 'at', coalesce((select y -> 'at' from jsonb_array_elements(coalesce(s -> 'house', '[]'::jsonb)) y where y ->> 'id' = k and not y ? 'gone'), to_jsonb(now()))));
      end loop;
      -- a square dropped from the list stays, marked gone, so the cards of a day it was on don't change
      for hs in select x from jsonb_array_elements(coalesce(s -> 'house', '[]'::jsonb)) x loop
        if exists (select 1 from jsonb_array_elements(v) y where y ->> 'id' = hs ->> 'id') then continue; end if;
        v := v || jsonb_build_array(case when hs ? 'gone' then hs else hs || jsonb_build_object('gone', now()) end);
      end loop;
      if jsonb_array_length(v) > 40 then return jsonb_build_object('error', 'That''s a lot of house squares. Reuse some.'); end if;
      s := s || jsonb_build_object('house', v);
    end if;
    if ar ? 'wheel' then
      if jsonb_typeof(ar -> 'wheel') <> 'array' or jsonb_array_length(ar -> 'wheel') > 16 then return jsonb_build_object('error', 'Up to 16 spots on the wheel.'); end if;
      select coalesce(jsonb_agg(left(trim(regexp_replace(x, '\s+', ' ', 'g')), 50)) filter (where length(trim(x)) >= 2), '[]'::jsonb) into v from jsonb_array_elements_text(ar -> 'wheel') x;
      s := s || jsonb_build_object('wheel', v);
    end if;
    if ar ? 'linked' then
      if jsonb_typeof(ar -> 'linked') <> 'array' or jsonb_array_length(ar -> 'linked') > 6 then return jsonb_build_object('error', 'Link up to 6 pools.'); end if;
      v := '[]'::jsonb;
      for k in select upper(trim(x)) from jsonb_array_elements_text(ar -> 'linked') x loop
        if k = p.id or v ? k then continue; end if;
        if not exists (select 1 from mm_pools q where q.id = k and q.kind in ('bracket', 'survivor', 'five', 'calcutta', 'bracketology') and q.season = p.season
                         and exists (select 1 from mm_members mm where mm.pool = q.id and mm.user_id = uid)) then
          return jsonb_build_object('error', 'Link March Madness pools from this season that you''re in.');
        end if;
        v := v || to_jsonb(k);
      end loop;
      s := s || jsonb_build_object('linked', v);
    end if;

  elsif p_do = 'start' then
    if not boss then return jsonb_build_object('error', 'Only the pool''s owner starts the draft.'); end if;
    if s ->> 'state' <> 'setup' then return jsonb_build_object('error', 'The draft already started.'); end if;
    if jsonb_array_length(lots) <> 64 then return jsonb_build_object('error', 'The field isn''t set yet.'); end if;
    select count(*) into m from mm_members where pool = p.id;
    if m not in (2, 4) then return jsonb_build_object('error', format('The Seed Line Draft is for 4 people (or 2). This pool has %s.', m)); end if;
    select jsonb_agg(user_id order by random()) into ordr from mm_members where pool = p.id;
    s := (s - 'cleared') || jsonb_build_object('state', 'live', 'order', ordr, 'picks', '[]'::jsonb, 'field', case when mm_cal_real(p.season) then 'real' else 'proj' end);
    insert into mm_log (pool, actor, target, what) values (p.id, uid, null, 'started the Seed Line Draft');

  elsif p_do = 'pick' then
    if s ->> 'state' <> 'live' then return jsonb_build_object('error', 'The draft isn''t running.'); end if;
    up := mm_sl_picker(s -> 'order', n);
    if up is distinct from who then
      return jsonb_build_object('error', case when boss then 'Pick for whoever is up.' else format('%s is up, not you.', mm_name(p.id, up::uuid)) end, 'now', now(), 'sl', s);
    end if;
    k := ar ->> 'lot'; ln := mm_sl_line(s ->> 'dir', n);
    select x into v from jsonb_array_elements(lots) x where x ->> 'k' = k;
    if v is null then return jsonb_build_object('error', 'That team isn''t in the field.'); end if;
    if (v ->> 's')::int is distinct from ln then return jsonb_build_object('error', format('This pick comes from the %s seeds.', ln)); end if;
    if exists (select 1 from jsonb_array_elements(s -> 'picks') x where x ->> 'k' = k) then return jsonb_build_object('error', 'That team is taken.', 'now', now(), 'sl', s); end if;
    s := jsonb_set(s, '{picks}', (s -> 'picks') || jsonb_build_array(jsonb_build_object('k', k, 'u', up, 'at', now())));
    if n + 1 >= jsonb_array_length(lots) then s := s || jsonb_build_object('state', 'done'); end if;
    if who <> uid::text then insert into mm_log (pool, actor, target, what) values (p.id, uid, up::uuid, 'made a Seed Line pick for'); end if;

  elsif p_do = 'undo' then
    if not boss then return jsonb_build_object('error', 'Only the pool''s owner can undo a pick.'); end if;
    if n = 0 then return jsonb_build_object('error', 'Nothing to undo.'); end if;
    if exists (select 1 from jsonb_object_keys(coalesce(s -> 'am', '{}'::jsonb))) then return jsonb_build_object('error', 'A morning draft already ran on these standings.'); end if;
    s := jsonb_set(s, '{picks}', (s -> 'picks') - (n - 1)) || jsonb_build_object('state', 'live');
    insert into mm_log (pool, actor, target, what) values (p.id, uid, null, 'took back the last Seed Line pick');

  elsif p_do = 'reset' then
    if not boss then return jsonb_build_object('error', 'Only the pool''s owner can start over.'); end if;
    s := (s - 'order' - 'picks' - 'am' - 'bingo' - 'bfirst' - 'field' - 'cleared') || jsonb_build_object('state', 'setup');
    insert into mm_log (pool, actor, target, what) values (p.id, uid, null, 'cleared the Seed Line Draft');

  elsif p_do = 'spin' then
    n := jsonb_array_length(coalesce(s -> 'wheel', '[]'::jsonb));
    if n < 2 then return jsonb_build_object('error', 'The wheel needs two spots or more. The owner sets them in Settings.'); end if;
    if (s -> 'spin' ->> 'at') is not null and (s -> 'spin' ->> 'at')::timestamptz > now() - interval '12 seconds' then return jsonb_build_object('error', 'The wheel is still spinning.'); end if;
    k := nullif(ar ->> 'loser', '');
    if k is not null and not coalesce(s -> 'order', '[]'::jsonb) ? k then return jsonb_build_object('error', 'They aren''t in the trip.'); end if;
    m := floor(random() * n)::int;
    v := jsonb_build_object('i', m, 'n', n, 'at', now(), 'by', uid, 'loser', k, 'what', s -> 'wheel' ->> m);
    s := s || jsonb_build_object('spin', v, 'spins', (case when jsonb_array_length(coalesce(s -> 'spins', '[]'::jsonb)) >= 20 then (s -> 'spins') - 0 else coalesce(s -> 'spins', '[]'::jsonb) end) || jsonb_build_array(v));
    insert into mm_log (pool, actor, target, what) values (p.id, uid, k::uuid, 'spun the wheel for');

  elsif p_do in ('mstart', 'mpick', 'mundo', 'mreset', 'cap', 'mark', 'mlines', 'bingo', 'prop') then
    d := ar ->> 'day';
    if d is null or not exists (select 1 from mm_games where season = p.season and round >= 1 and day::text = d) then return jsonb_build_object('error', 'There are no tournament games that day.'); end if;
    am := s -> 'am' -> d;
    sz := coalesce((s ->> 'size')::int, 5);

    if p_do = 'mark' then
      k := left(coalesce(ar ->> 'sq', ''), 12);
      if k !~ '^[a-z0-9]+$' then return jsonb_build_object('error', 'That isn''t a square.'); end if;
      v := coalesce(s -> 'bingo' -> d -> uid::text, '[]'::jsonb) - k;
      if coalesce((ar ->> 'on')::boolean, true) then v := v || to_jsonb(k); end if;
      if jsonb_array_length(v) > 25 then return jsonb_build_object('error', 'That card is full.'); end if;
      s := jsonb_set(s, '{bingo}', coalesce(s -> 'bingo', '{}'::jsonb) || jsonb_build_object(d, coalesce(s -> 'bingo' -> d, '{}'::jsonb) || jsonb_build_object(uid::text, v)));

    elsif p_do = 'prop' then
      k := left(coalesce(ar ->> 'q', ''), 12);
      if k !~ '^[a-z0-9]+$' then return jsonb_build_object('error', 'That isn''t a prop.'); end if;
      if coalesce(ar ->> 'a', '') !~ '^[0-9]$' then return jsonb_build_object('error', 'Pick an answer.'); end if;
      select min(tip) into tp from mm_games where season = p.season and round >= 1 and day::text = d;
      if tp <= now() then return jsonb_build_object('error', 'The props locked at the day''s first tip.'); end if;
      s := jsonb_set(s, '{props}', coalesce(s -> 'props', '{}'::jsonb) || jsonb_build_object(d, coalesce(s -> 'props' -> d, '{}'::jsonb)
        || jsonb_build_object(who, coalesce(s -> 'props' -> d -> who, '{}'::jsonb) || jsonb_build_object(k, (ar ->> 'a')::int))));

    elsif p_do = 'bingo' then
      k := ar ->> 'u';
      if k is null or not coalesce(s -> 'order', '[]'::jsonb) ? k then return jsonb_build_object('error', 'They aren''t in the Seed Line Draft.'); end if;
      if not exists (select 1 from mm_games where season = p.season and round >= 1 and day::text = d and tip <= now()) then return jsonb_build_object('error', 'That day hasn''t started.'); end if;
      if coalesce(s -> 'bfirst' -> d, '{}'::jsonb) ? k then return jsonb_build_object('ok', true, 'now', now(), 'sl', s); end if;
      s := jsonb_set(s, '{bfirst}', coalesce(s -> 'bfirst', '{}'::jsonb) || jsonb_build_object(d, coalesce(s -> 'bfirst' -> d, '{}'::jsonb) || jsonb_build_object(k, now())));

    elsif p_do = 'mlines' then
      if am is null then return jsonb_build_object('error', 'That day''s draft hasn''t started.'); end if;
      if jsonb_typeof(ar -> 'lines') is distinct from 'object' then return jsonb_build_object('error', 'No lines.'); end if;
      v := coalesce(am -> 'lines', '{}'::jsonb);
      for k in select jsonb_object_keys(ar -> 'lines') loop
        if (v ? k) and not boss then continue; end if;
        -- a drafted player, whose game that day is over
        if not exists (select 1 from jsonb_array_elements(am -> 'picks') x, mm_games g where x ->> 'p' = k and g.season = p.season and g.round >= 1 and g.day::text = d
                         and x ->> 't' in (g.a, g.b) and g.final) then continue; end if;
        v := v || jsonb_build_object(k, (select coalesce(jsonb_object_agg(f, round(coalesce((ar -> 'lines' -> k ->> f)::numeric, 0))), '{}'::jsonb)
                                         from unnest(array['pts', 'reb', 'ast', 'stl', 'blk', 'tov']) f));
      end loop;
      if v is not distinct from coalesce(am -> 'lines', '{}'::jsonb) then return jsonb_build_object('ok', true, 'now', now(), 'sl', s); end if;
      am := jsonb_set(am, '{lines}', v);
      s := jsonb_set(s, array['am', d], am);

    elsif p_do = 'mstart' then
      if not boss then return jsonb_build_object('error', 'Only the pool''s owner starts a morning draft.'); end if;
      if s ->> 'state' <> 'done' then return jsonb_build_object('error', 'Finish the Seed Line Draft first.'); end if;
      if am is not null then return jsonb_build_object('error', 'That day''s draft already started.'); end if;
      if exists (select 1 from mm_games where season = p.season and round >= 1 and day::text = d and (a is null or b is null or a = '' or b = '')) then
        return jsonb_build_object('error', 'Not every game that day has both teams yet.');
      end if;
      ordr := ar -> 'order';
      if jsonb_typeof(ordr) <> 'array' or jsonb_array_length(ordr) <> m
         or (select count(distinct x) from jsonb_array_elements_text(ordr) x) <> m
         or exists (select 1 from jsonb_array_elements_text(ordr) x where not (s -> 'order') ? x) then
        return jsonb_build_object('error', 'The order has to be everyone in the Seed Line Draft, once each.');
      end if;
      s := jsonb_set(s, '{am}', coalesce(s -> 'am', '{}'::jsonb) || jsonb_build_object(d, jsonb_build_object('order', ordr, 'picks', '[]'::jsonb, 'cap', '{}'::jsonb)));
      insert into mm_log (pool, actor, target, what) values (p.id, uid, null, format('started the %s morning draft', d));

    elsif p_do = 'mpick' then
      if am is null then return jsonb_build_object('error', 'That day''s draft hasn''t started.'); end if;
      n := jsonb_array_length(am -> 'picks'); m := jsonb_array_length(am -> 'order');
      if n >= m * sz then return jsonb_build_object('error', 'That draft is over.'); end if;
      up := mm_sl_picker(am -> 'order', n);
      if up is distinct from who then
        return jsonb_build_object('error', case when boss then 'Pick for whoever is up.' else format('%s is up, not you.', mm_name(p.id, up::uuid)) end, 'now', now(), 'sl', s);
      end if;
      k := ar ->> 'player';
      if coalesce(k, '') !~ '^[0-9]+$' then return jsonb_build_object('error', 'Pick a player.'); end if;
      select min(tip) into tp from mm_games where season = p.season and round >= 1 and day::text = d and (ar ->> 'team') in (a, b);
      if tp is null then return jsonb_build_object('error', 'His team doesn''t play that day.'); end if;
      if tp <= now() then return jsonb_build_object('error', 'His game already tipped.'); end if;
      if exists (select 1 from jsonb_array_elements(am -> 'picks') x where x ->> 'p' = k) then return jsonb_build_object('error', 'He''s taken.', 'now', now(), 'sl', s); end if;
      am := jsonb_set(am, '{picks}', (am -> 'picks') || jsonb_build_array(jsonb_build_object('p', k, 't', ar ->> 'team', 'n', left(coalesce(ar ->> 'name', ''), 40), 'u', up, 'at', now())));
      s := jsonb_set(s, array['am', d], am);
      if who <> uid::text then insert into mm_log (pool, actor, target, what) values (p.id, uid, up::uuid, 'made a morning pick for'); end if;

    elsif p_do = 'mundo' then
      if not boss then return jsonb_build_object('error', 'Only the pool''s owner can undo a pick.'); end if;
      if am is null or jsonb_array_length(am -> 'picks') = 0 then return jsonb_build_object('error', 'Nothing to undo.'); end if;
      v := am -> 'picks' -> (jsonb_array_length(am -> 'picks') - 1);
      am := jsonb_set(am, '{picks}', (am -> 'picks') - (jsonb_array_length(am -> 'picks') - 1));
      if am -> 'cap' ->> (v ->> 'u') = v ->> 'p' then am := jsonb_set(am, '{cap}', (am -> 'cap') - (v ->> 'u')); end if;
      s := jsonb_set(s, array['am', d], am);

    elsif p_do = 'mreset' then
      if not boss then return jsonb_build_object('error', 'Only the pool''s owner can clear a morning draft.'); end if;
      if am is null then return jsonb_build_object('error', 'That day''s draft hasn''t started.'); end if;
      s := jsonb_set(s, '{am}', (s -> 'am') - d);
      insert into mm_log (pool, actor, target, what) values (p.id, uid, null, format('cleared the %s morning draft', d));

    elsif p_do = 'cap' then
      if am is null then return jsonb_build_object('error', 'That day''s draft hasn''t started.'); end if;
      k := ar ->> 'player';
      if not exists (select 1 from jsonb_array_elements(am -> 'picks') x where x ->> 'p' = k and x ->> 'u' = who) then return jsonb_build_object('error', 'Pick one of your own players.'); end if;
      -- your captain now: the one named, or your first pick
      up := coalesce(am -> 'cap' ->> who, (select x ->> 'p' from jsonb_array_elements(am -> 'picks') with ordinality t(x, i) where x ->> 'u' = who order by i limit 1));
      select min(g.tip) into tp from mm_games g, jsonb_array_elements(am -> 'picks') x
        where g.season = p.season and g.round >= 1 and g.day::text = d and x ->> 'p' in (k, up) and x ->> 'u' = who and x ->> 't' in (g.a, g.b);
      if tp is not null and tp <= now() then return jsonb_build_object('error', 'Your captain is set: his game (or the new one''s) already tipped.'); end if;
      am := jsonb_set(am, '{cap}', coalesce(am -> 'cap', '{}'::jsonb) || jsonb_build_object(who, k));
      s := jsonb_set(s, array['am', d], am);
    end if;

  else
    return jsonb_build_object('error', 'That isn''t something this pool does.');
  end if;
  s := mm_sl_save(p.id, s);
  return jsonb_build_object('ok', true, 'now', now(), 'sl', s);
end $function$;

-- making a pool: the same as any March Madness pool, with the Opening Weekend defaults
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
  if p_kind not in ('survivor', 'five', 'nfl', 'bowls', 'nflpo', 'nflff', 'squares', 'bracket', 'props', 'oscars', 'mmff', 'cfpo', 'calcutta', 'bracketology', 'seedline') then return jsonb_build_object('error', 'Pick a game.'); end if;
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
      when p_kind = 'calcutta' then jsonb_build_object('cal', mm_cal_default()) when p_kind = 'seedline' then jsonb_build_object('sl', mm_sl_default()) else '{}'::jsonb end);
  insert into mm_members (pool, user_id, name) values (code, uid, nullif(left(trim(coalesce(p_entry, '')), 28), ''));
  return jsonb_build_object('ok', true, 'id', code, 'name', nm, 'kind', p_kind);
end $function$;

grant execute on function mm_sl(text, text, jsonb) to authenticated;
revoke execute on function mm_sl_save(text, jsonb) from public, anon, authenticated;

-- ============================================================================
-- Close-game alerts (2027-01-01). A push to each member who turned them on (sl.alerts), once per game per pool, when a
-- real tournament game is within 5 in its last 4 minutes, or in overtime. pg_cron runs mm_sl_close_tick() every minute;
-- it only wakes the mm-close edge function (supabase/functions/mm-close) while a game is on and some pool wants alerts.
-- The function reads ESPN's college scoreboard, claims each (pool, game) here so it goes out once, and sends it to each
-- member's devices (fk_push) with the site's VAPID keys (fk_clock_vapid). Turning alerts on queues a push saying so
-- (mm_sl_hello), which wakes the function right away.
-- ============================================================================
create table if not exists public.mm_sl_close (
  pool text not null,
  game text not null,
  at timestamptz not null default now(),
  primary key (pool, game)
);
alter table public.mm_sl_close enable row level security;   -- no policies: only the functions below touch it
create table if not exists public.mm_sl_hello (
  pool text not null,
  user_id uuid not null,
  at timestamptz not null default now(),
  primary key (pool, user_id)
);
alter table public.mm_sl_hello enable row level security;

-- close-game alerts for you, on or off; turning them on queues a push saying so and wakes the function for it
create or replace function public.mm_sl_alerts(p_pool text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); p mm_pools; s jsonb; v jsonb; want boolean := coalesce(p_on, true);
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into p from mm_pools where id = upper(trim(coalesce(p_pool, ''))) for update;
  if not found or p.kind <> 'seedline' then return jsonb_build_object('error', 'That isn''t an Opening Weekend pool.'); end if;
  if not exists (select 1 from mm_members where pool = p.id and user_id = uid) then return jsonb_build_object('error', 'Join this pool first.'); end if;
  s := mm_sl_fresh(p.extra -> 'sl', p.season);
  v := coalesce(s -> 'alerts', '[]'::jsonb) - uid::text;
  if want then
    v := v || to_jsonb(uid::text);
    insert into mm_sl_hello (pool, user_id) values (p.id, uid) on conflict (pool, user_id) do update set at = now();
  end if;
  s := mm_sl_save(p.id, s || jsonb_build_object('alerts', v));
  if want then perform mm_sl_close_wake('hello'); end if;
  return jsonb_build_object('ok', true, 'now', now(), 'sl', s);
end $$;

-- wake the function: every minute while games are on, or now for a hello
create or replace function public.mm_sl_close_wake(p_mode text default null) returns void
language plpgsql security definer set search_path = public, net as $$
begin
  perform net.http_post(
    url := 'https://baxrczyufqbzrogftmyn.supabase.co/functions/v1/mm-close' || case when p_mode = 'hello' then '?hello=1' else '' end,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-fk-token', (select value from public.fk_config where name = 'mailer_token')),
    body := '{}'::jsonb, timeout_milliseconds := 30000);
exception when others then null;
end $$;

-- the real tournament games on now (tipped in the last five hours, not final)
create or replace function public.mm_sl_close_games() returns setof mm_games
language sql stable security definer set search_path = public as $$
  select * from mm_games where round >= 1 and not coalesce(projected, false) and not coalesce(final, false)
    and tip <= now() and tip > now() - interval '5 hours'
$$;

create or replace function public.mm_sl_close_tick() returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from mm_sl_close_games())
     and exists (select 1 from mm_pools where kind = 'seedline' and jsonb_array_length(coalesce(extra -> 'sl' -> 'alerts', '[]'::jsonb)) > 0) then
    perform mm_sl_close_wake(null);
  end if;
end $$;

-- for mm-close: the games on, and each pool that wants alerts (its name, whose Seed Line team each team is, the games
-- it's already had, and everyone who turned alerts on with their devices)
create or replace function public.mm_sl_close_list() returns jsonb
language sql stable security definer set search_path = public as $$
  with g as (select * from mm_sl_close_games()),
  p as (
    select q.id, q.name, q.season, q.extra -> 'sl' as sl from mm_pools q
    where q.kind = 'seedline' and jsonb_array_length(coalesce(q.extra -> 'sl' -> 'alerts', '[]'::jsonb)) > 0
      and q.season in (select season from g))
  select jsonb_build_object(
    'games', coalesce((select jsonb_agg(jsonb_build_object('id', g.game_id, 'day', g.day, 'a', g.a, 'b', g.b, 'as', g.a_seed, 'bs', g.b_seed)) from g), '[]'::jsonb),
    'pools', coalesce((select jsonb_agg(jsonb_build_object(
      'pool', p.id, 'name', p.name,
      'owners', (select coalesce(jsonb_object_agg(t, mm_name(p.id, (k ->> 'u')::uuid)), '{}'::jsonb)
                 from jsonb_array_elements(coalesce(p.sl -> 'picks', '[]'::jsonb)) k, jsonb_array_elements(mm_cal_lots(p.season)) l, jsonb_array_elements_text(l -> 't') t
                 where l ->> 'k' = k ->> 'k'),
      'sent', (select coalesce(jsonb_agg(c.game), '[]'::jsonb) from mm_sl_close c where c.pool = p.id),
      'to', (select coalesce(jsonb_agg(jsonb_build_object('user', u, 'push', (select coalesce(jsonb_agg(f.sub), '[]'::jsonb) from fk_push f where f.user_id = u::uuid))), '[]'::jsonb)
             from jsonb_array_elements_text(p.sl -> 'alerts') u where exists (select 1 from mm_members m where m.pool = p.id and m.user_id = u::uuid))
    )) from p), '[]'::jsonb))
$$;
create or replace function public.mm_sl_close_due(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  return mm_sl_close_list();
end $$;

-- each (pool, game) goes out once: the rows this call got to first
create or replace function public.mm_sl_close_claim(p_token text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  with ins as (
    insert into mm_sl_close (pool, game)
    select x ->> 'pool', x ->> 'game' from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x
    where x ->> 'pool' is not null and x ->> 'game' is not null
    on conflict (pool, game) do nothing returning pool, game)
  select coalesce(jsonb_agg(jsonb_build_object('pool', pool, 'game', game)), '[]'::jsonb) into out from ins;
  return jsonb_build_object('claimed', out);
end $$;

-- the members who just turned alerts on, with their devices (a queued hello over ten minutes old is dropped)
create or replace function public.mm_sl_hello_take(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  with d as (delete from mm_sl_hello where at <= now() returning pool, user_id, at)   -- (a delete needs a where here)
  select coalesce(jsonb_agg(jsonb_build_object('pool', d.pool, 'name', q.name, 'user', d.user_id,
    'push', (select coalesce(jsonb_agg(f.sub), '[]'::jsonb) from fk_push f where f.user_id = d.user_id))), '[]'::jsonb) into out
  from d join mm_pools q on q.id = d.pool where d.at > now() - interval '10 minutes';
  return jsonb_build_object('hello', out);
end $$;

revoke all on function public.mm_sl_close_wake(text), public.mm_sl_close_games(), public.mm_sl_close_tick(), public.mm_sl_close_list() from public, anon, authenticated;
revoke all on function public.mm_sl_close_due(text), public.mm_sl_close_claim(text, jsonb), public.mm_sl_hello_take(text) from public, authenticated;
revoke all on function public.mm_sl_alerts(text, boolean) from public, anon;
grant execute on function public.mm_sl_alerts(text, boolean) to authenticated;
grant execute on function public.mm_sl_close_due(text), public.mm_sl_close_claim(text, jsonb), public.mm_sl_hello_take(text) to anon;

select cron.schedule('mm-close', '* * * * *', $job$ select public.mm_sl_close_tick() $job$);

-- ============================================================================
-- More for the trip (2027-01-01): live calls and side bets, the trip planner, and the second-weekend (Sweet 16) draft,
-- each kept in the pool's sl (fantasy-kit/seedline-more-core.js has the rules that score them):
--   calls  [{ id, by, at, kind: side | total | custom, g, day, t, n, ou, text, stake (0: a trip point; dollars
--          otherwise), to (who a money bet is offered to), takers: [{ u, at }], res: { w, u, at } (a custom one, settled by
--          hand) }]
--   trip   { stay: { name, addr, in, out, note }, plan: [{ id, day, time, what, where, note }], bring: [{ id, what, u,
--          done }], flights: { member: { arr: { at, fl, note }, dep: { at, fl, note } } },
--          costs: [{ id, what, c (cents), paid (who paid), split: [who it's split between], by, at }] (the trip's shared
--          costs), pays: [{ id, from, to, c, by, at }] (money paid back since: the bets and the costs, squared up) }
--   w2     { order, picks: [{ t, u, at }], at }: the Sweet 16 drafted in a snake, worst trip finisher first
-- Everything goes through mm_sl_more(pool, do, args); a push someone should get (a bet offered to them, someone taking
-- their call, their turn in the Sweet 16 draft) waits in mm_sl_note for the mm-close function, which sends it at once.
--   call { kind, g, t, n, ou, text, stake, to }   take { id }   cancel { id }   settle { id, w: by | take | push }
--   stay { name, addr, in, out, note }   plan { add: { day, time, what, where, note } } or { rm }
--   bring { add } or { claim, on } or { done, on } or { rm }   flight { arr: { at, fl, note }, dep: { ... }, for }
--   cost { add: { what, amt, paid, split } } or { rm }   pay { from, to, amt } or { rm }
--   w2start { order }   w2pick { team, for }   w2undo   w2reset
-- ============================================================================
create table if not exists public.mm_sl_note (
  id bigserial primary key,
  pool text not null,
  user_id uuid not null,
  title text not null,
  body text not null,
  at timestamptz not null default now()
);
alter table public.mm_sl_note enable row level security;   -- no policies: only the functions below touch it

create or replace function public.mm_sl_notify(p_pool text, p_user uuid, p_title text, p_body text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or not exists (select 1 from fk_push where user_id = p_user) then return; end if;
  insert into mm_sl_note (pool, user_id, title, body) values (p_pool, p_user, left(p_title, 80), left(p_body, 200));
  perform mm_sl_close_wake('hello');
end $$;

create or replace function public.mm_sl_note_take(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  with d as (delete from mm_sl_note where at <= now() returning *)
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'pool', d.pool, 'title', d.title, 'body', d.body,
    'push', (select coalesce(jsonb_agg(f.sub), '[]'::jsonb) from fk_push f where f.user_id = d.user_id))), '[]'::jsonb) into out
  from d where d.at > now() - interval '30 minutes';
  return jsonb_build_object('notes', out);
end $$;

create or replace function public.mm_sl_more(p_pool text, p_do text, p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); p mm_pools; s jsonb; ar jsonb := coalesce(p_args, '{}'::jsonb); boss boolean; who text; me text;
  v jsonb; lst jsonb; k text; n int; m int; i int; up text; tx text; tr jsonb; w2 jsonb; per int; g mm_games; amt int; nm text;
  sp jsonb; cents int;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into p from mm_pools where id = upper(trim(coalesce(p_pool, ''))) for update;
  if not found or p.kind <> 'seedline' then return jsonb_build_object('error', 'That isn''t an Opening Weekend pool.'); end if;
  if not exists (select 1 from mm_members where pool = p.id and user_id = uid) then return jsonb_build_object('error', 'Join this pool first.'); end if;
  boss := p.owner = uid;
  me := uid::text;
  nm := split_part(coalesce(mm_name(p.id, uid), 'Someone'), ' ', 1);
  s := mm_sl_fresh(p.extra -> 'sl', p.season);
  who := coalesce(nullif(ar ->> 'for', ''), me);
  if who <> me and not boss then return jsonb_build_object('error', 'Only the pool''s owner can do that for someone else.'); end if;
  if who <> me and not exists (select 1 from mm_members where pool = p.id and user_id::text = who) then return jsonb_build_object('error', 'They aren''t in this pool.'); end if;
  lst := coalesce(s -> 'calls', '[]'::jsonb);

  -- ---------- calls and side bets ----------
  if p_do = 'call' then
    k := coalesce(ar ->> 'kind', '');
    if k not in ('side', 'total', 'custom') then return jsonb_build_object('error', 'Pick what kind of call it is.'); end if;
    if coalesce(ar ->> 'stake', '0') !~ '^[0-9]{1,4}$' then return jsonb_build_object('error', 'A bet is whole dollars, up to 9999.'); end if;
    amt := (coalesce(ar ->> 'stake', '0'))::int;
    if k = 'custom' and amt = 0 then return jsonb_build_object('error', 'A bet on anything else needs a dollar amount.'); end if;
    v := jsonb_build_object('id', substr(md5(random()::text || clock_timestamp()::text), 1, 8), 'by', me, 'at', now(), 'kind', k, 'stake', amt, 'takers', '[]'::jsonb);
    if nullif(ar ->> 'to', '') is not null then
      if amt = 0 then return jsonb_build_object('error', 'A call for a trip point is open to everyone.'); end if;
      if ar ->> 'to' = me or not exists (select 1 from mm_members where pool = p.id and user_id::text = ar ->> 'to') then return jsonb_build_object('error', 'Offer it to someone else in the pool.'); end if;
      v := v || jsonb_build_object('to', ar ->> 'to');
    end if;
    if k = 'custom' then
      tx := left(trim(regexp_replace(coalesce(ar ->> 'text', ''), '\s+', ' ', 'g')), 90);
      if length(tx) < 3 then return jsonb_build_object('error', 'Say what the bet is.'); end if;
      v := v || jsonb_build_object('text', tx);
    else
      select * into g from mm_games where game_id = ar ->> 'g' and season = p.season and round >= 1 and not coalesce(projected, false);
      if not found then return jsonb_build_object('error', 'That isn''t a tournament game.'); end if;
      if coalesce(g.final, false) then return jsonb_build_object('error', 'That game is over.'); end if;
      if k = 'side' then
        if coalesce(ar ->> 't', '') not in (g.a, g.b) then return jsonb_build_object('error', 'Pick a team in that game.'); end if;
        if coalesce(ar ->> 'n', '') !~ '^[0-9]{1,2}$' or (ar ->> 'n')::int not between 1 and 40 then return jsonb_build_object('error', 'Pick a margin from 1 to 40.'); end if;
        v := v || jsonb_build_object('g', g.game_id, 'day', g.day, 't', ar ->> 't', 'n', (ar ->> 'n')::int);
      else
        if coalesce(ar ->> 'ou', '') not in ('o', 'u') then return jsonb_build_object('error', 'Over or under?'); end if;
        if coalesce(ar ->> 'n', '') !~ '^[0-9]{2,3}(\.5)?$' or (ar ->> 'n')::numeric not between 60 and 260 then return jsonb_build_object('error', 'Pick a total from 60 to 260, like 140.5.'); end if;
        v := v || jsonb_build_object('g', g.game_id, 'day', g.day, 'ou', ar ->> 'ou', 'n', (ar ->> 'n')::numeric);
      end if;
    end if;
    if jsonb_array_length(lst) >= 300 then return jsonb_build_object('error', 'That''s a lot of calls. Call off a few old ones.'); end if;
    s := s || jsonb_build_object('calls', lst || jsonb_build_array(v));
    if v ? 'to' then perform mm_sl_notify(p.id, (v ->> 'to')::uuid, p.name, format('%s offered you a $%s bet. Open the pool to take it.', nm, amt)); end if;

  elsif p_do in ('take', 'cancel', 'settle') then
    select (t.o - 1)::int, t.x into i, v from jsonb_array_elements(lst) with ordinality as t(x, o) where t.x ->> 'id' = ar ->> 'id';
    if v is null then return jsonb_build_object('error', 'That call is gone.', 'now', now(), 'sl', s); end if;
    if v ? 'g' then select * into g from mm_games where game_id = v ->> 'g' and season = p.season; end if;
    if p_do = 'take' then
      if v ->> 'by' = who then return jsonb_build_object('error', 'That''s your own call.'); end if;
      if (v ->> 'stake')::int > 0 and jsonb_array_length(v -> 'takers') > 0 then return jsonb_build_object('error', 'Someone already took that bet.', 'now', now(), 'sl', s); end if;
      if v ? 'to' and v ->> 'to' <> who then return jsonb_build_object('error', 'That bet is for someone else.'); end if;
      if exists (select 1 from jsonb_array_elements(v -> 'takers') y where y ->> 'u' = who) then return jsonb_build_object('error', 'You''re already on it.'); end if;
      if v ? 'g' and coalesce(g.final, false) then return jsonb_build_object('error', 'That game is over.'); end if;
      v := jsonb_set(v, '{takers}', (v -> 'takers') || jsonb_build_array(jsonb_build_object('u', who, 'at', now())));
      s := jsonb_set(s, array['calls', i::text], v);
      perform mm_sl_notify(p.id, (v ->> 'by')::uuid, p.name, format('%s took the other side of your %s.', split_part(coalesce(mm_name(p.id, who::uuid), 'Someone'), ' ', 1),
        case when (v ->> 'stake')::int > 0 then format('$%s bet', v ->> 'stake') else 'call' end));
    elsif p_do = 'cancel' then
      if not boss and not (v ->> 'by' = me and jsonb_array_length(v -> 'takers') = 0) then
        return jsonb_build_object('error', case when v ->> 'by' = me then 'Someone took it, so it stands. The pool''s owner can call it off.' else 'Only whoever made it, or the pool''s owner, can call it off.' end);
      end if;
      s := jsonb_set(s, '{calls}', lst - i);
    else
      if v ->> 'kind' <> 'custom' then return jsonb_build_object('error', 'That one settles itself at the final.'); end if;
      if jsonb_array_length(v -> 'takers') = 0 then return jsonb_build_object('error', 'Nobody took it yet.'); end if;
      if not boss and v ->> 'by' <> me and not exists (select 1 from jsonb_array_elements(v -> 'takers') y where y ->> 'u' = me) then
        return jsonb_build_object('error', 'Only the two of you, or the pool''s owner, can settle it.');
      end if;
      if coalesce(ar ->> 'w', '') not in ('by', 'take', 'push') then return jsonb_build_object('error', 'Who won it?'); end if;
      v := v || jsonb_build_object('res', jsonb_build_object('w', ar ->> 'w', 'u', me, 'at', now()));
      s := jsonb_set(s, array['calls', i::text], v);
    end if;

  -- ---------- the trip planner ----------
  elsif p_do in ('stay', 'plan', 'bring', 'flight', 'cost', 'pay') then
    tr := coalesce(s -> 'trip', '{}'::jsonb);
    if p_do = 'stay' then
      tr := tr || jsonb_build_object('stay', jsonb_strip_nulls(jsonb_build_object(
        'name', nullif(left(trim(coalesce(ar ->> 'name', '')), 80), ''), 'addr', nullif(left(trim(coalesce(ar ->> 'addr', '')), 140), ''),
        'in', case when ar ->> 'in' ~ '^\d{4}-\d{2}-\d{2}$' then ar ->> 'in' end, 'out', case when ar ->> 'out' ~ '^\d{4}-\d{2}-\d{2}$' then ar ->> 'out' end,
        'note', nullif(left(trim(coalesce(ar ->> 'note', '')), 300), ''), 'by', me, 'at', now())));
    elsif p_do = 'plan' then
      lst := coalesce(tr -> 'plan', '[]'::jsonb);
      if ar ? 'rm' then
        select (t.o - 1)::int into i from jsonb_array_elements(lst) with ordinality as t(x, o) where t.x ->> 'id' = ar ->> 'rm';
        if i is null then return jsonb_build_object('error', 'That''s already off the schedule.', 'now', now(), 'sl', s); end if;
        lst := lst - i;
      else
        v := coalesce(ar -> 'add', '{}'::jsonb);
        if coalesce(v ->> 'day', '') !~ '^\d{4}-\d{2}-\d{2}$' then return jsonb_build_object('error', 'Pick a day.'); end if;
        if length(trim(coalesce(v ->> 'what', ''))) < 2 then return jsonb_build_object('error', 'Say what it is.'); end if;
        if jsonb_array_length(lst) >= 40 then return jsonb_build_object('error', 'The schedule is full. Take something off first.'); end if;
        lst := lst || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', substr(md5(random()::text || clock_timestamp()::text), 1, 8), 'day', v ->> 'day',
          'time', case when v ->> 'time' ~ '^\d{2}:\d{2}$' then v ->> 'time' end, 'what', left(trim(v ->> 'what'), 60),
          'where', nullif(left(trim(coalesce(v ->> 'where', '')), 80), ''), 'note', nullif(left(trim(coalesce(v ->> 'note', '')), 200), ''), 'by', me)));
      end if;
      tr := tr || jsonb_build_object('plan', lst);
    elsif p_do = 'bring' then
      lst := coalesce(tr -> 'bring', '[]'::jsonb);
      if ar ? 'add' then
        tx := left(trim(regexp_replace(coalesce(ar ->> 'add', ''), '\s+', ' ', 'g')), 50);
        if length(tx) < 2 then return jsonb_build_object('error', 'Say what to bring.'); end if;
        if jsonb_array_length(lst) >= 40 then return jsonb_build_object('error', 'That list is long enough. Check a few things off.'); end if;
        lst := lst || jsonb_build_array(jsonb_build_object('id', substr(md5(random()::text || clock_timestamp()::text), 1, 8), 'what', tx, 'by', me));
      else
        k := coalesce(ar ->> 'claim', ar ->> 'done', ar ->> 'rm');
        select (t.o - 1)::int, t.x into i, v from jsonb_array_elements(lst) with ordinality as t(x, o) where t.x ->> 'id' = k;
        if v is null then return jsonb_build_object('error', 'That''s off the list.', 'now', now(), 'sl', s); end if;
        if ar ? 'rm' then lst := lst - i;
        elsif ar ? 'claim' then
          v := case when coalesce((ar ->> 'on')::boolean, true) then v || jsonb_build_object('u', who) else v - 'u' end;
          lst := jsonb_set(lst, array[i::text], v);
        else
          v := case when coalesce((ar ->> 'on')::boolean, true) then v || jsonb_build_object('done', true) else v - 'done' end;
          lst := jsonb_set(lst, array[i::text], v);
        end if;
      end if;
      tr := tr || jsonb_build_object('bring', lst);
    elsif p_do = 'cost' then
      lst := coalesce(tr -> 'costs', '[]'::jsonb);
      if ar ? 'rm' then
        select (t.o - 1)::int, t.x into i, v from jsonb_array_elements(lst) with ordinality as t(x, o) where t.x ->> 'id' = ar ->> 'rm';
        if v is null then return jsonb_build_object('error', 'That cost is already gone.', 'now', now(), 'sl', s); end if;
        if not boss and me is distinct from v ->> 'by' and me is distinct from v ->> 'paid' then
          return jsonb_build_object('error', 'Only whoever paid it or put it in, or the pool''s owner, can take it off.');
        end if;
        lst := lst - i;
      else
        v := coalesce(ar -> 'add', '{}'::jsonb);
        tx := left(trim(regexp_replace(coalesce(v ->> 'what', ''), '\s+', ' ', 'g')), 60);
        if length(tx) < 2 then return jsonb_build_object('error', 'Say what it was for.'); end if;
        if coalesce(v ->> 'amt', '') !~ '^[0-9]{1,6}(\.[0-9]{1,2})?$' or (v ->> 'amt')::numeric <= 0 or (v ->> 'amt')::numeric > 100000 then
          return jsonb_build_object('error', 'Put in what it cost, like 842.50.');
        end if;
        k := coalesce(nullif(v ->> 'paid', ''), me);
        if not exists (select 1 from mm_members where pool = p.id and user_id::text = k) then return jsonb_build_object('error', 'Whoever paid has to be in the pool.'); end if;
        -- split between the members named, once each; everyone in the pool when it's left out
        if jsonb_typeof(v -> 'split') = 'array' and jsonb_array_length(v -> 'split') > 0 then
          if exists (select 1 from jsonb_array_elements_text(v -> 'split') x where not exists (select 1 from mm_members where pool = p.id and user_id::text = x)) then
            return jsonb_build_object('error', 'Split it between people in the pool.');
          end if;
          sp := (select jsonb_agg(distinct x) from jsonb_array_elements_text(v -> 'split') x);
        else
          sp := (select jsonb_agg(user_id::text order by user_id::text) from mm_members where pool = p.id);
        end if;
        if jsonb_array_length(lst) >= 150 then return jsonb_build_object('error', 'That''s a lot of costs. Take a few old ones off first.'); end if;
        lst := lst || jsonb_build_array(jsonb_build_object('id', substr(md5(random()::text || clock_timestamp()::text), 1, 8), 'what', tx,
          'c', round((v ->> 'amt')::numeric * 100)::int, 'paid', k, 'split', sp, 'by', me, 'at', now()));
      end if;
      tr := tr || jsonb_build_object('costs', lst);
    elsif p_do = 'pay' then
      lst := coalesce(tr -> 'pays', '[]'::jsonb);
      if ar ? 'rm' then
        select (t.o - 1)::int, t.x into i, v from jsonb_array_elements(lst) with ordinality as t(x, o) where t.x ->> 'id' = ar ->> 'rm';
        if v is null then return jsonb_build_object('error', 'That payment is already gone.', 'now', now(), 'sl', s); end if;
        if not boss and me is distinct from v ->> 'from' and me is distinct from v ->> 'to' and me is distinct from v ->> 'by' then
          return jsonb_build_object('error', 'Only the two of you, or the pool''s owner, can take that back.');
        end if;
        lst := lst - i;
      else
        k := coalesce(ar ->> 'from', ''); tx := coalesce(ar ->> 'to', '');
        if k = tx or not exists (select 1 from mm_members where pool = p.id and user_id::text = k) or not exists (select 1 from mm_members where pool = p.id and user_id::text = tx) then
          return jsonb_build_object('error', 'Say who paid whom.');
        end if;
        if not boss and me <> k and me <> tx then return jsonb_build_object('error', 'Only the two of you, or the pool''s owner, can mark it paid.'); end if;
        if coalesce(ar ->> 'amt', '') !~ '^[0-9]{1,6}(\.[0-9]{1,2})?$' or (ar ->> 'amt')::numeric <= 0 then return jsonb_build_object('error', 'Put in how much was paid.'); end if;
        if jsonb_array_length(lst) >= 300 then return jsonb_build_object('error', 'That''s a lot of payments.'); end if;
        cents := round((ar ->> 'amt')::numeric * 100)::int;
        lst := lst || jsonb_build_array(jsonb_build_object('id', substr(md5(random()::text || clock_timestamp()::text), 1, 8), 'from', k, 'to', tx, 'c', cents, 'by', me, 'at', now()));
        -- whoever's on the other end hears about it
        for up in select x from unnest(array[k, tx]) x where x <> me loop
          perform mm_sl_notify(p.id, up::uuid, p.name, format('%s marked $%s paid: %s to %s.', nm, to_char(cents / 100.0, 'FM999,990.00'),
            split_part(coalesce(mm_name(p.id, k::uuid), 'Someone'), ' ', 1), split_part(coalesce(mm_name(p.id, tx::uuid), 'Someone'), ' ', 1)));
        end loop;
      end if;
      tr := tr || jsonb_build_object('pays', lst);
    else
      v := jsonb_build_object();
      for k in select unnest(array['arr', 'dep']) loop
        if ar ? k then
          v := v || jsonb_build_object(k, jsonb_strip_nulls(jsonb_build_object(
            'at', case when ar -> k ->> 'at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' then ar -> k ->> 'at' end,
            'fl', nullif(left(trim(coalesce(ar -> k ->> 'fl', '')), 24), ''), 'note', nullif(left(trim(coalesce(ar -> k ->> 'note', '')), 80), ''))));
        end if;
      end loop;
      tr := tr || jsonb_build_object('flights', coalesce(tr -> 'flights', '{}'::jsonb) || jsonb_build_object(who, v));
    end if;
    s := s || jsonb_build_object('trip', tr);

  -- ---------- the second weekend ----------
  elsif p_do in ('w2start', 'w2pick', 'w2undo', 'w2reset') then
    w2 := s -> 'w2';
    if p_do = 'w2start' then
      if not boss then return jsonb_build_object('error', 'Only the pool''s owner starts the Sweet 16 draft.'); end if;
      if s ->> 'state' <> 'done' then return jsonb_build_object('error', 'Finish the Seed Line Draft first.'); end if;
      if w2 is not null then return jsonb_build_object('error', 'The Sweet 16 draft already started.', 'now', now(), 'sl', s); end if;
      if (select count(*) from mm_games where season = p.season and round = 2 and final and coalesce(winner, '') <> '') <> 16 then
        return jsonb_build_object('error', 'The Sweet 16 isn''t set yet: every second-round game has to be final.');
      end if;
      m := jsonb_array_length(coalesce(s -> 'order', '[]'::jsonb));
      if jsonb_typeof(ar -> 'order') <> 'array' or jsonb_array_length(ar -> 'order') <> m
         or (select count(distinct x) from jsonb_array_elements_text(ar -> 'order') x) <> m
         or exists (select 1 from jsonb_array_elements_text(ar -> 'order') x where not (s -> 'order') ? x) then
        return jsonb_build_object('error', 'The order has to be everyone in the trip, once each.');
      end if;
      s := s || jsonb_build_object('w2', jsonb_build_object('order', ar -> 'order', 'picks', '[]'::jsonb, 'at', now()));
      insert into mm_log (pool, actor, target, what) values (p.id, uid, null, 'started the Sweet 16 draft');
      perform mm_sl_notify(p.id, (ar -> 'order' ->> 0)::uuid, p.name, 'The Sweet 16 draft is on, and you pick first.');
    elsif w2 is null then
      return jsonb_build_object('error', 'The Sweet 16 draft hasn''t started.', 'now', now(), 'sl', s);
    elsif p_do = 'w2pick' then
      n := jsonb_array_length(w2 -> 'picks'); m := jsonb_array_length(w2 -> 'order'); per := 16 / m;
      if n >= per * m then return jsonb_build_object('error', 'The Sweet 16 draft is over.', 'now', now(), 'sl', s); end if;
      up := mm_sl_picker(w2 -> 'order', n);
      if up is distinct from who then
        return jsonb_build_object('error', case when boss then 'Pick for whoever is up.' else format('%s is up, not you.', mm_name(p.id, up::uuid)) end, 'now', now(), 'sl', s);
      end if;
      k := coalesce(ar ->> 'team', '');
      if not exists (select 1 from mm_games where season = p.season and round = 2 and final and winner = k) then return jsonb_build_object('error', 'That team isn''t in the Sweet 16.'); end if;
      if exists (select 1 from jsonb_array_elements(w2 -> 'picks') x where x ->> 't' = k) then return jsonb_build_object('error', 'That team is taken.', 'now', now(), 'sl', s); end if;
      if exists (select 1 from mm_games where season = p.season and round >= 3 and k in (a, b) and tip <= now()) then return jsonb_build_object('error', 'That team''s game already tipped.'); end if;
      w2 := jsonb_set(w2, '{picks}', (w2 -> 'picks') || jsonb_build_array(jsonb_build_object('t', k, 'u', up, 'at', now())));
      s := s || jsonb_build_object('w2', w2);
      if who <> me then insert into mm_log (pool, actor, target, what) values (p.id, uid, up::uuid, 'made a Sweet 16 pick for'); end if;
      if n + 1 < per * m then
        perform mm_sl_notify(p.id, (mm_sl_picker(w2 -> 'order', n + 1))::uuid, p.name, format('You''re up in the Sweet 16 draft: pick %s of %s.', n + 2, per * m));
      else
        insert into mm_log (pool, actor, target, what) values (p.id, uid, null, 'made the last pick of the Sweet 16 draft');
      end if;
    elsif p_do = 'w2undo' then
      if not boss then return jsonb_build_object('error', 'Only the pool''s owner can undo a pick.'); end if;
      n := jsonb_array_length(w2 -> 'picks');
      if n = 0 then return jsonb_build_object('error', 'Nothing to undo.'); end if;
      s := s || jsonb_build_object('w2', jsonb_set(w2, '{picks}', (w2 -> 'picks') - (n - 1)));
    else
      if not boss then return jsonb_build_object('error', 'Only the pool''s owner can start the Sweet 16 draft over.'); end if;
      s := s - 'w2';
      insert into mm_log (pool, actor, target, what) values (p.id, uid, null, 'cleared the Sweet 16 draft');
    end if;

  else
    return jsonb_build_object('error', 'That isn''t something this pool does.');
  end if;
  s := mm_sl_save(p.id, s);
  return jsonb_build_object('ok', true, 'now', now(), 'sl', s);
end $$;

revoke all on function public.mm_sl_notify(text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.mm_sl_note_take(text) from public, authenticated;
grant execute on function public.mm_sl_note_take(text) to anon;
revoke all on function public.mm_sl_more(text, text, jsonb) from public, anon;
grant execute on function public.mm_sl_more(text, text, jsonb) to authenticated;
