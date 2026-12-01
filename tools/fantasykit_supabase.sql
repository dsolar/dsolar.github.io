-- Shared leagues for the Fantasy Kit (davidsolar.dev/fantasy-kit/play.html).
-- Lives in the Supabase project "dsolar's Project" (baxrczyufqbzrogftmyn) as migration fantasykit_leagues.
--
-- How it works, like Hard Cap: a league is one draft document and, once the draft is done, one league document,
-- with a version number. The page runs the rules (fantasy-kit/draft.js and league.js) and saves the new documents
-- with the version it started from; if someone saved in between, the save is refused and the page takes the newer
-- documents. The server's jobs are the ones the page can't be trusted with: who is signed in (Supabase Auth, an
-- emailed sign-in link), who owns which team, the invite code, the save order, and the email outbox.
--
-- The page calls these with the project's publishable key and the signed-in user's access token:
--   fk_create(p_name, p_sport, p_manager, p_draft)        -> {id, invite, version}   the creator is commissioner and team 0
--   fk_view(p_id, p_since)                                 -> {version, now, me, commish, seats, invite?, draft?, league?}
--                                                             documents only when newer than p_since; anyone with the id can view
--   fk_join(p_id, p_invite, p_team, p_manager)             -> {ok, version} or {error}   claims an open team
--   fk_save(p_id, p_version, p_draft, p_league, p_events)  -> {ok, version} or {error, version, draft, league}
--                                                             p_events: [{team, kind, subject, body}] queue emails
--   fk_mine()                                              -> [{id, name, sport, team, commish, phase, updated}]
--   fk_notify(p_id, p_on)                                  -> {ok}       email alerts on or off for your seat
--   fk_leave(p_id, p_team)                                 -> {ok}       give up your team (or the commissioner frees one)
-- The server clock (supabase/functions/fk-clock, called by pg_cron every five minutes) keeps leagues moving with no
-- page open and sends the email outbox. It passes a token whose sha256 is in fk_config:
--   fk_clock_list(p_token), fk_clock_save(p_token, p_id, p_version, p_draft, p_league, p_events)
--   fk_outbox_take(p_token, p_limit), fk_outbox_done(p_token, p_ids, p_errors)
--
-- Every table is closed to the public (row level security with no policies); only these functions touch them.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.fk_leagues (
  id text primary key,
  name text not null,
  sport text not null check (sport in ('nba', 'nfl', 'mlb', 'nhl')),
  commish uuid not null,
  invite text not null,
  draft jsonb not null,
  league jsonb,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.fk_seats (
  league text not null references public.fk_leagues(id) on delete cascade,
  team int not null,
  user_id uuid not null,
  email text,
  manager text not null,
  notify boolean not null default true,
  joined_at timestamptz not null default now(),
  primary key (league, team),
  unique (league, user_id)
);
create table if not exists public.fk_outbox (
  id bigserial primary key,
  league text not null references public.fk_leagues(id) on delete cascade,
  team int not null,
  kind text not null,
  subject text not null,
  body text not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  tries int not null default 0,
  error text
);
create index if not exists fk_outbox_unsent on public.fk_outbox (created_at) where sent_at is null;
create table if not exists public.fk_config (name text primary key, value text not null);

alter table public.fk_leagues enable row level security;
alter table public.fk_seats enable row level security;
alter table public.fk_outbox enable row level security;
alter table public.fk_config enable row level security;
revoke all on public.fk_leagues, public.fk_seats, public.fk_outbox, public.fk_config from anon, authenticated;

-- Plain text only, trimmed and capped.
create or replace function public.fk_clean(s text, n int) returns text
language sql immutable set search_path = public as $$
  select left(btrim(regexp_replace(regexp_replace(coalesce(s, ''), '[[:cntrl:]<>]', '', 'g'), '\s+', ' ', 'g')), n);
$$;

create or replace function public.fk_rand(n int) returns text
language sql volatile set search_path = public, extensions as $$
  select lower(substr(translate(encode(gen_random_bytes(16), 'base64'), '+/=lIO0o1', ''), 1, n));
$$;

-- Owners in the stored documents always come from the seats table, never from what a page sends.
create or replace function public.fk_stamp(p_id text, p_doc jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i int; n int; out jsonb := p_doc; m text;
begin
  if p_doc is null then return null; end if;
  n := coalesce(jsonb_array_length(p_doc->'teams'), 0);
  for i in 0 .. n - 1 loop
    select manager into m from fk_seats where league = p_id and team = i;
    out := jsonb_set(out, array['teams', i::text, 'owner'], coalesce(to_jsonb(m), 'null'::jsonb), true);
  end loop;
  return out;
end $$;

create or replace function public.fk_seat_map(p_id text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(team::text, manager), '{}'::jsonb) from fk_seats where league = p_id;
$$;

create or replace function public.fk_create(p_name text, p_sport text, p_manager text, p_draft jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid := auth.uid(); new_id text; nm text := fk_clean(p_name, 40); mg text := fk_clean(p_manager, 24); inv text := fk_rand(6);
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  if nm = '' then return jsonb_build_object('error', 'Give the league a name.'); end if;
  if mg = '' then mg := 'Commissioner'; end if;
  if p_sport not in ('nba', 'nfl', 'mlb', 'nhl') then return jsonb_build_object('error', 'Pick a sport.'); end if;
  if jsonb_typeof(p_draft->'teams') is distinct from 'array' or jsonb_array_length(p_draft->'teams') < 2 then return jsonb_build_object('error', 'A league needs at least two teams.'); end if;
  if octet_length(p_draft::text) > 1500000 then return jsonb_build_object('error', 'That league is too big to save.'); end if;
  if (select count(*) from fk_leagues where commish = uid and created_at > now() - interval '1 day') >= 10 then
    return jsonb_build_object('error', 'You''ve made 10 leagues today. Try again tomorrow.');
  end if;
  loop
    new_id := fk_rand(8);
    exit when not exists (select 1 from fk_leagues where id = new_id);
  end loop;
  insert into fk_leagues (id, name, sport, commish, invite, draft) values (new_id, nm, p_sport, uid, inv, p_draft);
  insert into fk_seats (league, team, user_id, email, manager) values (new_id, 0, uid, auth.jwt()->>'email', mg);
  update fk_leagues set draft = fk_stamp(new_id, draft) where id = new_id;
  return jsonb_build_object('id', new_id, 'invite', inv, 'version', 1);
end $$;

create or replace function public.fk_view(p_id text, p_since int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l fk_leagues; uid uuid := auth.uid(); mine int; out jsonb;
begin
  select * into l from fk_leagues where id = p_id;
  if not found then return jsonb_build_object('error', 'No league with that link.'); end if;
  select team into mine from fk_seats where league = p_id and user_id = uid;
  out := jsonb_build_object('version', l.version, 'now', (extract(epoch from now()) * 1000)::bigint, 'name', l.name, 'sport', l.sport,
    'me', mine, 'commish', uid is not null and uid = l.commish, 'seats', fk_seat_map(p_id),
    'notify', (select notify from fk_seats where league = p_id and user_id = uid));
  if uid is not null and uid = l.commish then out := out || jsonb_build_object('invite', l.invite); end if;
  if p_since is null or l.version > p_since then out := out || jsonb_build_object('draft', l.draft, 'league', l.league); end if;
  return out;
end $$;

create or replace function public.fk_join(p_id text, p_invite text, p_team int, p_manager text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); l fk_leagues; mg text := fk_clean(p_manager, 24); n int;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into l from fk_leagues where id = p_id for update;
  if not found then return jsonb_build_object('error', 'No league with that link.'); end if;
  if l.invite <> coalesce(p_invite, '') then return jsonb_build_object('error', 'That invite code doesn''t match. Ask the commissioner for a new link.'); end if;
  if exists (select 1 from fk_seats where league = p_id and user_id = uid) then return jsonb_build_object('error', 'You already have a team in this league.'); end if;
  n := jsonb_array_length(l.draft->'teams');
  if p_team is null or p_team < 0 or p_team >= n then return jsonb_build_object('error', 'Pick a team.'); end if;
  if exists (select 1 from fk_seats where league = p_id and team = p_team) then return jsonb_build_object('error', 'Someone already took that team.'); end if;
  if mg = '' then return jsonb_build_object('error', 'Add your name.'); end if;
  insert into fk_seats (league, team, user_id, email, manager) values (p_id, p_team, uid, auth.jwt()->>'email', mg);
  update fk_leagues set draft = fk_stamp(p_id, draft), league = fk_stamp(p_id, league), version = version + 1, updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'version', l.version + 1);
end $$;

create or replace function public.fk_save(p_id text, p_version int, p_draft jsonb, p_league jsonb, p_events jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); l fk_leagues; e jsonb; k int := 0;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into l from fk_leagues where id = p_id for update;
  if not found then return jsonb_build_object('error', 'No league with that link.'); end if;
  if not exists (select 1 from fk_seats where league = p_id and user_id = uid) and uid <> l.commish then
    return jsonb_build_object('error', 'Only managers in this league can make moves.');
  end if;
  if l.version <> p_version then
    return jsonb_build_object('error', 'stale', 'version', l.version, 'draft', l.draft, 'league', l.league);
  end if;
  if octet_length(coalesce(p_draft::text, '')) + octet_length(coalesce(p_league::text, '')) > 3000000 then
    return jsonb_build_object('error', 'That league is too big to save.');
  end if;
  update fk_leagues set draft = fk_stamp(p_id, coalesce(p_draft, draft)), league = fk_stamp(p_id, coalesce(p_league, league)),
    version = version + 1, updated_at = now() where id = p_id;
  if jsonb_typeof(p_events) = 'array' then
    for e in select * from jsonb_array_elements(p_events) loop
      exit when k >= 40;
      if (e->>'team') ~ '^\d+$' and exists (select 1 from fk_seats where league = p_id and team = (e->>'team')::int and notify) then
        insert into fk_outbox (league, team, kind, subject, body)
          values (p_id, (e->>'team')::int, fk_clean(e->>'kind', 20), fk_clean(e->>'subject', 120), left(coalesce(e->>'body', ''), 2000));
        k := k + 1;
      end if;
    end loop;
  end if;
  return jsonb_build_object('ok', true, 'version', l.version + 1);
end $$;

create or replace function public.fk_mine() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'sport', l.sport, 'team', s.team, 'commish', l.commish = auth.uid(),
    'phase', case when l.league is not null then 'season' else coalesce(l.draft->>'phase', 'setup') end, 'updated', l.updated_at) order by l.updated_at desc), '[]'::jsonb)
  from fk_leagues l left join fk_seats s on s.league = l.id and s.user_id = auth.uid()
  where auth.uid() is not null and (s.user_id is not null or l.commish = auth.uid());
$$;

create or replace function public.fk_notify(p_id text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  update fk_seats set notify = coalesce(p_on, true) where league = p_id and user_id = auth.uid();
  if not found then return jsonb_build_object('error', 'You don''t have a team in this league.'); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.fk_leave(p_id text, p_team int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l fk_leagues; s fk_seats;
begin
  select * into l from fk_leagues where id = p_id for update;
  if not found then return jsonb_build_object('error', 'No league with that link.'); end if;
  select * into s from fk_seats where league = p_id and team = p_team;
  if not found then return jsonb_build_object('error', 'Nobody has that team.'); end if;
  if s.user_id <> auth.uid() and l.commish <> auth.uid() then return jsonb_build_object('error', 'Only that manager or the commissioner can do that.'); end if;
  if s.user_id = l.commish then return jsonb_build_object('error', 'The commissioner keeps a team.'); end if;
  delete from fk_seats where league = p_id and team = p_team;
  update fk_leagues set draft = fk_stamp(p_id, draft), league = fk_stamp(p_id, league), version = version + 1, updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'version', l.version + 1);
end $$;

-- The mailer: unsent emails with where they go, a few at a time, then marks them sent or failed.
create or replace function public.fk_token_ok(p_token text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from fk_config where name = 'mailer_token_sha256' and value = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex'));
$$;
create or replace function public.fk_outbox_take(p_token text, p_limit int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  with picked as (
    select o.id from fk_outbox o where o.sent_at is null and o.tries < 4 order by o.created_at limit least(coalesce(p_limit, 20), 50) for update skip locked
  ), bumped as (
    update fk_outbox o set tries = o.tries + 1 from picked where o.id = picked.id returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'league', b.league, 'league_name', l.name, 'team', b.team, 'kind', b.kind,
    'subject', b.subject, 'body', b.body, 'email', s.email, 'manager', s.manager)), '[]'::jsonb) into out
  from bumped b join fk_leagues l on l.id = b.league left join fk_seats s on s.league = b.league and s.team = b.team;
  return jsonb_build_object('emails', out);
end $$;
create or replace function public.fk_outbox_done(p_token text, p_ids bigint[], p_errors jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  update fk_outbox set sent_at = now(), error = null where id = any(p_ids) and not (coalesce(p_errors, '{}'::jsonb) ? id::text);
  update fk_outbox set error = left(p_errors->>(id::text), 300) where id = any(p_ids) and coalesce(p_errors, '{}'::jsonb) ? id::text;
  delete from fk_outbox where sent_at < now() - interval '30 days';
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.fk_stamp(text, jsonb), public.fk_seat_map(text), public.fk_token_ok(text), public.fk_rand(int) from public, anon, authenticated;
grant execute on function public.fk_create(text, text, text, jsonb), public.fk_view(text, int), public.fk_join(text, text, int, text),
  public.fk_save(text, int, jsonb, jsonb, jsonb), public.fk_mine(), public.fk_notify(text, boolean), public.fk_leave(text, int) to anon, authenticated;
grant execute on function public.fk_outbox_take(text, int), public.fk_outbox_done(text, bigint[], jsonb) to anon;

-- Migration fantasykit_clock: the server clock's two functions.
create or replace function public.fk_clock_list(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'version', l.version, 'name', l.name, 'sport', l.sport,
    'updated', (extract(epoch from l.updated_at) * 1000)::bigint, 'seats', fk_seat_map(l.id),
    'draft', case when l.league is null then l.draft else null end, 'league', l.league)), '[]'::jsonb) into out
  from fk_leagues l
  where l.updated_at > now() - interval '150 days'
    and ((l.league is null and l.draft->>'phase' = 'live') or l.league is not null);
  return jsonb_build_object('leagues', out, 'now', (extract(epoch from now()) * 1000)::bigint);
end $$;

create or replace function public.fk_clock_save(p_token text, p_id text, p_version int, p_draft jsonb, p_league jsonb, p_events jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l fk_leagues; e jsonb; k int := 0;
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  select * into l from fk_leagues where id = p_id for update;
  if not found then return jsonb_build_object('error', 'gone'); end if;
  if l.version <> p_version then return jsonb_build_object('error', 'stale'); end if;
  update fk_leagues set draft = fk_stamp(p_id, coalesce(p_draft, draft)), league = fk_stamp(p_id, coalesce(p_league, league)),
    version = version + 1, updated_at = now() where id = p_id;
  if jsonb_typeof(p_events) = 'array' then
    for e in select * from jsonb_array_elements(p_events) loop
      exit when k >= 60;
      if (e->>'team') ~ '^\d+$' and exists (select 1 from fk_seats where league = p_id and team = (e->>'team')::int and notify) then
        insert into fk_outbox (league, team, kind, subject, body)
          values (p_id, (e->>'team')::int, fk_clean(e->>'kind', 20), fk_clean(e->>'subject', 120), left(coalesce(e->>'body', ''), 2000));
        k := k + 1;
      end if;
    end loop;
  end if;
  return jsonb_build_object('ok', true, 'version', l.version + 1);
end $$;

revoke all on function public.fk_clock_list(text), public.fk_clock_save(text, text, int, jsonb, jsonb, jsonb) from public, authenticated;
grant execute on function public.fk_clock_list(text), public.fk_clock_save(text, text, int, jsonb, jsonb, jsonb) to anon;

-- After deploying fk-clock, give it a token and schedule it (run once, with a long random token):
--   insert into fk_config values ('mailer_token_sha256', encode(extensions.digest('<token>', 'sha256'), 'hex'))
--     on conflict (name) do update set value = excluded.value;
--   insert into fk_config values ('mailer_token', '<token>') on conflict (name) do update set value = excluded.value;
--   select cron.schedule('fk-clock', '*/5 * * * *', $job$ select net.http_post(
--     url := 'https://baxrczyufqbzrogftmyn.supabase.co/functions/v1/fk-clock',
--     headers := jsonb_build_object('Content-Type', 'application/json', 'x-fk-token', (select value from public.fk_config where name = 'mailer_token')),
--     body := '{}'::jsonb, timeout_milliseconds := 60000) $job$);
-- Emails go out once the function's secrets RESEND_API_KEY and FK_MAIL_FROM are set; until then they wait in fk_outbox.

-- ---------- next season: keepers, then a new draft (migration fantasykit_new_season) ----------
alter table fk_leagues add column if not exists seasons jsonb not null default '[]'::jsonb;

create or replace function fk_new_season(p_id text, p_version int, p_draft jsonb, p_summary jsonb, p_events jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); l fk_leagues; e jsonb; k int := 0;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into l from fk_leagues where id = p_id for update;
  if not found then return jsonb_build_object('error', 'No league with that link.'); end if;
  if l.commish <> uid then return jsonb_build_object('error', 'Only the commissioner can start a new season.'); end if;
  if l.league is null then return jsonb_build_object('error', 'This league is already drafting.'); end if;
  if l.version <> p_version then return jsonb_build_object('error', 'stale', 'version', l.version, 'draft', l.draft, 'league', l.league); end if;
  if jsonb_typeof(p_draft->'teams') is distinct from 'array' then return jsonb_build_object('error', 'That draft is missing its teams.'); end if;
  if octet_length(p_draft::text) > 1500000 then return jsonb_build_object('error', 'That league is too big to save.'); end if;
  update fk_leagues set seasons = seasons || jsonb_build_array(coalesce(p_summary, '{}'::jsonb)), draft = fk_stamp(p_id, p_draft), league = null,
    version = version + 1, updated_at = now() where id = p_id;
  if jsonb_typeof(p_events) = 'array' then
    for e in select * from jsonb_array_elements(p_events) loop
      exit when k >= 40;
      if (e->>'team') ~ '^\d+$' and exists (select 1 from fk_seats where league = p_id and team = (e->>'team')::int and notify) then
        insert into fk_outbox (league, team, kind, subject, body)
          values (p_id, (e->>'team')::int, fk_clean(e->>'kind', 20), fk_clean(e->>'subject', 120), left(coalesce(e->>'body', ''), 2000));
        k := k + 1;
      end if;
    end loop;
  end if;
  return jsonb_build_object('ok', true, 'version', l.version + 1);
end $$;

create or replace function fk_history(p_id text) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select seasons from fk_leagues where id = p_id), '[]'::jsonb);
$$;
grant execute on function fk_new_season(text, int, jsonb, jsonb, jsonb), fk_history(text) to anon, authenticated;
-- ---------- league chat (migration fantasykit_chat) ----------
create table if not exists fk_posts (
  id bigserial primary key,
  league text not null references fk_leagues(id) on delete cascade,
  team int not null,
  author text not null,
  body text not null,
  at timestamptz not null default now()
);
create index if not exists fk_posts_league_id on fk_posts (league, id);
alter table fk_posts enable row level security;
revoke all on public.fk_posts from anon, authenticated;

-- A manager posts to his league's chat: up to 500 characters, line breaks kept, eight posts a minute at most.
create or replace function fk_post(p_id text, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); s fk_seats; b text; r fk_posts;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into s from fk_seats where league = p_id and user_id = uid;
  if not found then return jsonb_build_object('error', 'Only managers in this league can post.'); end if;
  b := regexp_replace(coalesce(p_body, ''), '[\x01-\x09\x0b-\x1f\x7f]', '', 'g');
  b := regexp_replace(b, '\n{3,}', E'\n\n', 'g');
  b := left(btrim(b, E' \n'), 500);
  if b = '' then return jsonb_build_object('error', 'Write something first.'); end if;
  if (select count(*) from fk_posts where league = p_id and team = s.team and at > now() - interval '1 minute') >= 8 then
    return jsonb_build_object('error', 'Slow down a little, then try again.');
  end if;
  insert into fk_posts (league, team, author, body) values (p_id, s.team, s.manager, b) returning * into r;
  return jsonb_build_object('ok', true, 'post', jsonb_build_object('id', r.id, 'team', r.team, 'author', r.author, 'body', r.body, 'at', (extract(epoch from r.at) * 1000)::bigint));
end $$;

-- The newest 200 posts after p_after, oldest first. Anyone with the league's link can read, as with fk_view.
create or replace function fk_posts(p_id text, p_after bigint default 0)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'team', team, 'author', author, 'body', body, 'at', (extract(epoch from at) * 1000)::bigint) order by id), '[]'::jsonb)
  from (select * from fk_posts where league = p_id and id > coalesce(p_after, 0) order by id desc limit 200) x;
$$;
revoke all on function fk_post(text, text), fk_posts(text, bigint) from public;
grant execute on function fk_post(text, text), fk_posts(text, bigint) to anon, authenticated;

-- ---------- Your leagues cards (migration fantasykit_league_cards) ----------
-- fk_card(l, team) adds to each fk_mine row: your team's name, team and seat counts, the week, your head-to-head
-- record, whether you're alive in a guillotine league, and the draft's pick count. See the migration for the body.
-- fantasykit_league_cards_median: fk_card's record also counts each week's game against the league median when
-- settings.median is on.

-- ---------- commissioner tools (migration fantasykit_commish_tools) ----------
-- fk_resize(p_id, p_version, p_draft, p_map): before the draft, the commissioner adds or removes teams; p_map moves
--   each claimed seat to its new team number, and a claimed team can't be removed.
-- fk_delete(p_id, p_name): the commissioner deletes the league (seats, chat and queued emails go with it); the name
--   has to match. Rule, roster, trade and team edits save through fk_save like any other move.

-- ---------- live box scores (migration fantasykit_live) ----------
-- supabase/functions/fk-live serves the current week's totals so far for each sport (verify_jwt off: public sports
-- data). fk_live keeps the last result about a minute; fk_live_games keeps each finished game's lines. Only the
-- function's service role touches either table.
create table if not exists fk_live (sport text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists fk_live_games (sport text not null, gid text not null, day date, final boolean not null default false, lines jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now(), primary key (sport, gid));
alter table fk_live enable row level security;
alter table fk_live_games enable row level security;
revoke all on public.fk_live, public.fk_live_games from anon, authenticated;

-- ---------- dues and invites (applied as migrations fk_dues, fk_team_name_member_invite) ----------
-- fk_leagues.dues jsonb: { amount, due, payout, high, note, pay: { venmo, paypal, cashapp, zelle }, paid: { team: ms }, claimed: { team: ms } }
-- fk_view returns invite and dues to the league's own managers (any seat, or the commissioner)
-- fk_dues_set(p_id, p_dues jsonb): commissioner only; top-level keys replace
-- fk_dues_claim(p_id, p_on boolean): a manager marks "I sent it" for their own team
-- fk_team_name(p_id, p_name): a manager names their own team in the draft and league docs (used right after joining)
alter table fk_leagues add column if not exists dues jsonb;

-- ---------- usernames and passwords (migration fk_usernames, edge function supabase/functions/fk-login) ----------
-- fk_usernames (user_id, username unique ignoring case), no policies: only these functions touch it
-- fk_username_free(p_username), fk_username_set(p_username), fk_login_email(p_username) (service role only, for fk-login)
-- trigger fk_username_on_signup on auth.users: a sign-up's user metadata username, if it's free
-- fk_profile_me also returns username

-- ---------- live nudges (Nov 2026) ----------
-- Every save to a shared league (a page's or the clock's) and every chat post nudges the pages that have it open,
-- through Realtime's broadcast API on the public topic fk:<league id>. pg_net sends it, so a save never waits on it.
-- The nudge carries only the new version number; a page then reads the league through fk_view, which still checks
-- who's allowed to see it. The key is the site's publishable key, already public in fantasy-kit/cloud.js.
create or replace function public.fk_nudge(p_topic text, p_event text, p_payload jsonb) returns void
language plpgsql security definer set search_path = public, net as $$
begin
  perform net.http_post(
    url := 'https://baxrczyufqbzrogftmyn.supabase.co/realtime/v1/api/broadcast',
    body := jsonb_build_object('messages', jsonb_build_array(jsonb_build_object('topic', p_topic, 'event', p_event, 'payload', p_payload))),
    headers := '{"Content-Type":"application/json","apikey":"sb_publishable_brDXGevzcoI7mBaPO7Plow_yaUy4gk4"}'::jsonb);
exception when others then null;   -- a nudge that can't go out never blocks the save
end $$;
revoke all on function public.fk_nudge(text, text, jsonb) from public, anon, authenticated;

create or replace function public.fk_nudge_save() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.version is distinct from old.version then perform public.fk_nudge('fk:' || new.id, 'save', jsonb_build_object('v', new.version)); end if;
  return new;
end $$;
create or replace function public.fk_nudge_post() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.fk_nudge('fk:' || new.league, 'post', jsonb_build_object('id', new.id));
  return new;
end $$;
drop trigger if exists fk_nudge_save on public.fk_leagues;
create trigger fk_nudge_save after update of version on public.fk_leagues for each row execute function public.fk_nudge_save();
drop trigger if exists fk_nudge_post on public.fk_posts;
create trigger fk_nudge_post after insert on public.fk_posts for each row execute function public.fk_nudge_post();
revoke all on function public.fk_nudge_save() from public, anon, authenticated;
revoke all on function public.fk_nudge_post() from public, anon, authenticated;

-- ---------- bots on time (Nov 2026) ----------
-- One league for the clock, in fk_clock_list's shape (a live draft woken by its own save).
create or replace function public.fk_clock_one(p_token text, p_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb; nowms bigint := (extract(epoch from now()) * 1000)::bigint;
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'version', l.version, 'name', l.name, 'sport', l.sport,
    'updated', (extract(epoch from l.updated_at) * 1000)::bigint, 'seats', fk_seat_map(l.id),
    'draft', case when l.league is null then l.draft else null end, 'league', l.league)), '[]'::jsonb) into out
  from fk_leagues l where l.id = p_id;
  return jsonb_build_object('leagues', out, 'now', nowms);
end $$;
revoke all on function public.fk_clock_one(text, text) from public, anon, authenticated;
grant execute on function public.fk_clock_one(text, text) to anon;

-- Every save to a live draft wakes the clock for that league (fk-clock ?league=<id>), which makes the next bot pick
-- when it's due; that save wakes the next call. pg_net sends it, so the save never waits.
create or replace function public.fk_wake_clock() returns trigger
language plpgsql security definer set search_path = public, net as $$
begin
  if new.version is distinct from old.version and new.league is null and new.draft->>'phase' = 'live'
     and coalesce((new.draft->>'paused')::boolean, false) = false then
    begin
      perform net.http_post(
        url := 'https://baxrczyufqbzrogftmyn.supabase.co/functions/v1/fk-clock?league=' || new.id,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-fk-token', (select value from public.fk_config where name = 'mailer_token')),
        body := '{}'::jsonb, timeout_milliseconds := 30000);
    exception when others then null;
    end;
  end if;
  return new;
end $$;
revoke all on function public.fk_wake_clock() from public, anon, authenticated;
drop trigger if exists fk_wake_clock on public.fk_leagues;
create trigger fk_wake_clock after update of version on public.fk_leagues for each row execute function public.fk_wake_clock();

-- ============================================================================
-- Phone alerts (2026-11-11). Each device's web push subscription, by signed-in user. Every alert a manager would
-- get by email (fk_outbox) also goes to their devices. VAPID keys are Hard Cap's (hc_config), shared by the site.
-- fk-clock sends them (npm:web-push); ?mail=1 sends the outbox only, and fk_wake_mail calls it on each new alert.
-- ============================================================================
create table if not exists public.fk_push (
  endpoint text primary key,
  user_id uuid not null,
  sub jsonb not null,
  ua text,
  created_at timestamptz not null default now()
);
create index if not exists fk_push_user on public.fk_push (user_id);
alter table public.fk_push enable row level security;   -- no policies: only the functions below touch it

create or replace function public.fk_push_subscribe(p_sub jsonb, p_ua text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); ep text := p_sub->>'endpoint';
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first, so alerts know who you are.'); end if;
  if ep is null or ep !~ '^https://' or p_sub->'keys'->>'p256dh' is null or p_sub->'keys'->>'auth' is null then return jsonb_build_object('error', 'That device subscription is not valid.'); end if;
  insert into fk_push (endpoint, user_id, sub, ua) values (ep, uid, p_sub, left(p_ua, 200))
    on conflict (endpoint) do update set user_id = excluded.user_id, sub = excluded.sub, ua = excluded.ua, created_at = now();
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.fk_push_unsubscribe(p_endpoint text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  delete from fk_push where endpoint = p_endpoint and user_id = auth.uid();
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.fk_push_subscribe(jsonb, text) from public, anon;
revoke all on function public.fk_push_unsubscribe(text) from public, anon;
grant execute on function public.fk_push_subscribe(jsonb, text) to authenticated;
grant execute on function public.fk_push_unsubscribe(text) to authenticated;

-- for the clock: the keys to sign pushes, and dropping a device that's gone
create or replace function public.fk_clock_vapid(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  return (select jsonb_object_agg(name, value) from hc_config where name in ('vapid_public', 'vapid_private', 'vapid_subject'));
end $$;
create or replace function public.fk_clock_push_gone(p_token text, p_endpoint text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  delete from fk_push where endpoint = p_endpoint;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.fk_clock_vapid(text) from public, authenticated;
revoke all on function public.fk_clock_push_gone(text, text) from public, authenticated;
grant execute on function public.fk_clock_vapid(text) to anon;
grant execute on function public.fk_clock_push_gone(text, text) to anon;

-- the outbox now says where each alert's manager has devices
create or replace function public.fk_outbox_take(p_token text, p_limit integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  with picked as (
    select o.id from fk_outbox o where o.sent_at is null and o.tries < 4 order by o.created_at limit least(coalesce(p_limit, 20), 50) for update skip locked
  ), bumped as (
    update fk_outbox o set tries = o.tries + 1 from picked where o.id = picked.id returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'league', b.league, 'league_name', l.name, 'sport', l.sport, 'team', b.team, 'kind', b.kind,
    'subject', b.subject, 'body', b.body, 'data', b.data, 'email', s.email, 'manager', s.manager,
    'push', (select coalesce(jsonb_agg(p.sub), '[]'::jsonb) from fk_push p where p.user_id = s.user_id))), '[]'::jsonb) into out
  from bumped b join fk_leagues l on l.id = b.league left join fk_seats s on s.league = b.league and s.team = b.team;
  return jsonb_build_object('emails', out);
end $$;

-- a new alert goes out now, not at the clock's next five-minute run
create or replace function public.fk_wake_mail() returns trigger
language plpgsql security definer set search_path = public, net as $$
begin
  begin
    perform net.http_post(
      url := 'https://baxrczyufqbzrogftmyn.supabase.co/functions/v1/fk-clock?mail=1',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-fk-token', (select value from public.fk_config where name = 'mailer_token')),
      body := '{}'::jsonb, timeout_milliseconds := 60000);
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function public.fk_wake_mail() from public, anon, authenticated;
drop trigger if exists fk_wake_mail on public.fk_outbox;
create trigger fk_wake_mail after insert on public.fk_outbox for each statement execute function public.fk_wake_mail();
-- Draft Lab: each signed-in manager's own board (the Rankings page's My board), one per sport, so it follows them
-- across devices. { ids: [player ids in order], tiers: [ids that end a tier], at: ms }; the newer copy wins.
create table if not exists public.fk_boards (
  user_id uuid not null,
  sport text not null,
  board jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, sport)
);
alter table public.fk_boards enable row level security;   -- no policies: only the functions below touch it

create or replace function public.fk_board_get(p_sport text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  return coalesce((select jsonb_build_object('board', board) from fk_boards where user_id = uid and sport = p_sport), jsonb_build_object('board', null));
end $$;
create or replace function public.fk_board_save(p_sport text, p_board jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  if p_sport !~ '^[a-z]{2,8}$' then return jsonb_build_object('error', 'Unknown sport.'); end if;
  if p_board is null then delete from fk_boards where user_id = uid and sport = p_sport; return jsonb_build_object('ok', true); end if;
  if jsonb_typeof(p_board->'ids') <> 'array' or jsonb_array_length(p_board->'ids') > 400 or length(p_board::text) > 40000 then return jsonb_build_object('error', 'That board is not valid.'); end if;
  insert into fk_boards (user_id, sport, board, updated_at) values (uid, p_sport, p_board, now())
    on conflict (user_id, sport) do update set board = excluded.board, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.fk_board_get(text) from public, anon;
revoke all on function public.fk_board_save(text, jsonb) from public, anon;
grant execute on function public.fk_board_get(text) to authenticated;
grant execute on function public.fk_board_save(text, jsonb) to authenticated;

-- 2026-11-12: the leagues list carries each league's look (settings.brand); fk_mine adds 'brand', l.league->'settings'->'brand'
-- (see migration fk_mine_brand for the full function).

-- ============================================================================
-- 2026-11-12: keeper leagues between seasons.
-- * fk_boards (above) and fk_mine's brand: see the migrations fk_boards and fk_mine_brand.
-- * yoenis_sheet_rows reads the Draft Lab league ('yoenis') keeper picks once they're open (migration
--   yoenis_sheet_from_draftlab), from league->next->list: [[name, round, year kept, set by the commissioner]].
-- * fk_keeper_error, called by fk_save after fk_gameday_error (migration fk_keeper_lock): after league->next->due only
--   the commissioner can change keepers; only the commissioner sets the deadline, the missed-deadline rule and
--   league->nextOrder.
-- ============================================================================
create or replace function public.fk_keeper_error(p_old jsonb, p_new jsonb, p_commish boolean, p_now bigint)
returns text language plpgsql immutable as $$
declare o jsonb := p_old->'next'; n jsonb := p_new->'next';
begin
  if p_commish or p_new is null or p_old is null then return null; end if;
  if coalesce(o->'due', 'null'::jsonb) <> coalesce(n->'due', 'null'::jsonb) then return 'Only the commissioner sets the keeper deadline.'; end if;
  if coalesce(o->'missed', 'null'::jsonb) <> coalesce(n->'missed', 'null'::jsonb) then return 'Only the commissioner sets the keeper deadline.'; end if;
  if coalesce(p_old->'nextOrder', 'null'::jsonb) <> coalesce(p_new->'nextOrder', 'null'::jsonb) then return 'Only the commissioner sets the draft order.'; end if;
  if jsonb_typeof(o->'due') = 'number' and p_now >= (o->>'due')::numeric
     and coalesce(o->'picks', '{}'::jsonb) <> coalesce(n->'picks', '{}'::jsonb) then return 'Keepers are locked. Ask the commissioner to change them.'; end if;
  return null;
end $$;
-- (fk_save itself: as in migration fk_keeper_lock, with the fk_keeper_error check after fk_gameday_error.)

-- ---------- manager emails and invites (migration fantasykit_contacts_invites) ----------
-- Managers' email addresses the commissioner keeps for each team (before anyone claims it, or a better address than
-- the one an account signed up with), and invites emailed to them. Commissioner only; the page never sees anyone
-- else's address. An outbox row with to_email goes to that address instead of the team's seat.
create table if not exists public.fk_contacts (
  league text not null references public.fk_leagues(id) on delete cascade,
  team int not null,
  email text,
  name text,
  invited_at timestamptz,
  invites int not null default 0,
  primary key (league, team)
);
alter table public.fk_contacts enable row level security;
alter table public.fk_outbox add column if not exists to_email text;
alter table public.fk_outbox add column if not exists to_name text;

create or replace function public.fk_outbox_take(p_token text, p_limit integer) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare out jsonb;
begin
  if not fk_token_ok(p_token) then return jsonb_build_object('error', 'no'); end if;
  with picked as (
    select o.id from fk_outbox o where o.sent_at is null and o.tries < 4 order by o.created_at limit least(coalesce(p_limit, 20), 50) for update skip locked
  ), bumped as (
    update fk_outbox o set tries = o.tries + 1 from picked where o.id = picked.id returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'league', b.league, 'league_name', l.name, 'sport', l.sport, 'team', b.team, 'kind', b.kind,
    'subject', b.subject, 'body', b.body, 'data', b.data, 'email', coalesce(b.to_email, s.email), 'manager', coalesce(b.to_name, s.manager),
    'push', case when b.to_email is not null then '[]'::jsonb else (select coalesce(jsonb_agg(p.sub), '[]'::jsonb) from fk_push p where p.user_id = s.user_id) end)), '[]'::jsonb) into out
  from bumped b join fk_leagues l on l.id = b.league left join fk_seats s on s.league = b.league and s.team = b.team;
  return jsonb_build_object('emails', out);
end $function$;

create or replace function public.fk_contacts(p_id text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare l fk_leagues;
begin
  select * into l from fk_leagues where id = p_id;
  if l.id is null or l.commish is distinct from auth.uid() then return jsonb_build_object('error', 'Only the commissioner can see managers'' email addresses.'); end if;
  return jsonb_build_object('ok', true, 'teams', coalesce((
    select jsonb_object_agg(t.team, jsonb_build_object('email', c.email, 'name', c.name, 'invited_at', c.invited_at, 'invites', coalesce(c.invites, 0), 'account', s.email, 'manager', s.manager))
    from (select team from fk_contacts where league = p_id union select team from fk_seats where league = p_id) t
    left join fk_contacts c on c.league = p_id and c.team = t.team left join fk_seats s on s.league = p_id and s.team = t.team), '{}'::jsonb));
end $$;

create or replace function public.fk_contact_set(p_id text, p_team int, p_email text, p_name text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare l fk_leagues; e text := nullif(lower(trim(coalesce(p_email, ''))), '');
begin
  select * into l from fk_leagues where id = p_id;
  if l.id is null or l.commish is distinct from auth.uid() then return jsonb_build_object('error', 'Only the commissioner can change that.'); end if;
  if p_team is null or p_team < 0 or p_team >= jsonb_array_length(coalesce(l.league->'teams', l.draft->'teams')) then return jsonb_build_object('error', 'No such team.'); end if;
  if e is not null and e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('error', 'That isn''t an email address.'); end if;
  insert into fk_contacts (league, team, email, name) values (p_id, p_team, e, nullif(trim(coalesce(p_name, '')), ''))
    on conflict (league, team) do update set email = excluded.email, name = coalesce(excluded.name, fk_contacts.name);
  return jsonb_build_object('ok', true);
end $$;

-- email a team's invite: the league's invite link with the team picked, to the address on file; one an hour per team
create or replace function public.fk_invite_send(p_id text, p_team int, p_note text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare l fk_leagues; c fk_contacts; tname text; link text;
begin
  select * into l from fk_leagues where id = p_id;
  if l.id is null or l.commish is distinct from auth.uid() then return jsonb_build_object('error', 'Only the commissioner can send invites.'); end if;
  select * into c from fk_contacts where league = p_id and team = p_team;
  if c.email is null then return jsonb_build_object('error', 'Add an email address for that team first.'); end if;
  if c.invited_at is not null and c.invited_at > now() - interval '1 hour' then return jsonb_build_object('error', 'An invite went to that team in the last hour.'); end if;
  tname := coalesce(l.league->'teams'->p_team->>'name', l.draft->'teams'->p_team->>'name', 'a team');
  link := 'https://davidsolar.dev/fantasy-kit/leagues.html?join=' || p_id || '&code=' || l.invite || '&team=' || p_team;
  insert into fk_outbox (league, team, kind, subject, body, to_email, to_name, data)
  values (p_id, p_team, 'invite', l.name || ': you''re invited',
    'You''re invited to run ' || tname || ' in ' || l.name || ' on Draft Lab, the league''s new home.' ||
    case when nullif(trim(coalesce(p_note, '')), '') is not null then E'\n\n' || left(trim(p_note), 600) else '' end ||
    E'\n\nSign in or make an account, and the team is yours. Keepers, trades, chat and the draft all happen there.' ||
    E'\n\nOpen the league: ' || link,
    c.email, c.name, jsonb_build_object('url', link, 'invite', true));
  update fk_contacts set invited_at = now(), invites = invites + 1 where league = p_id and team = p_team;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.fk_contacts(text), public.fk_contact_set(text, int, text, text), public.fk_invite_send(text, int, text) from public, anon;
grant execute on function public.fk_contacts(text), public.fk_contact_set(text, int, text, text), public.fk_invite_send(text, int, text) to authenticated;

-- fantasykit_league_cards_cats (Nov 2026): fk_card also sends a category league's record in categories (cw-cl-ct),
-- the team's regular-season standing (rank, by win percentage) and its final place from the last playoff week's
-- placement game (place), plus the season label. Applied as migration fk_card_cats_rank_place.
CREATE OR REPLACE FUNCTION public.fk_card(l fk_leagues, t integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with allg as (
    select k::int as wk, g
    from jsonb_each(case when jsonb_typeof(l.league->'results') = 'object' then l.league->'results' else '{}'::jsonb end) r(k, v),
      jsonb_array_elements(case when jsonb_typeof(v) = 'array' then v else '[]'::jsonb end) g
    where k ~ '^\d+$' and jsonb_typeof(g) = 'object' and g ? 'a' and g ? 'b'
  ),
  games as (select wk, g from allg where t is not null and wk <= coalesce((l.league->'settings'->>'weeks')::int, 99)),
  rec as (
    select
      count(*) filter (where ((g->>'a')::int = t and g->>'w' = 'a') or ((g->>'b')::int = t and g->>'w' = 'b')) as w,
      count(*) filter (where ((g->>'a')::int = t and g->>'w' = 'b') or ((g->>'b')::int = t and g->>'w' = 'a')) as lo,
      count(*) filter (where ((g->>'a')::int = t or (g->>'b')::int = t) and g->>'w' = 't') as ti
    from games
  ),
  scores as (
    select wk, (g->>'a')::int as team, (g->>'sa')::numeric as sc from games
    union all select wk, (g->>'b')::int, (g->>'sb')::numeric from games
  ),
  med as (
    select s.wk, s.sc, m.m from scores s
    join (select wk, percentile_cont(0.5) within group (order by sc) as m from scores group by wk) m on m.wk = s.wk
    where s.team = t and coalesce((l.league->'settings'->>'median')::boolean, false)
  ),
  mrec as (select count(*) filter (where sc > m) as w, count(*) filter (where sc < m) as lo, count(*) filter (where sc = m) as ti from med),
  sides as (
    select (g->>'a')::int as team, g ? 'cats' as c,
      case when g ? 'cats' then coalesce((g->>'sa')::numeric, 0) else (g->>'w' = 'a')::int end as w,
      case when g ? 'cats' then coalesce((g->>'sb')::numeric, 0) else (g->>'w' = 'b')::int end as lo,
      case when g ? 'cats' then coalesce((g->>'ties')::numeric, 0) else (g->>'w' = 't')::int end as ti
    from games
    union all
    select (g->>'b')::int, g ? 'cats',
      case when g ? 'cats' then coalesce((g->>'sb')::numeric, 0) else (g->>'w' = 'b')::int end,
      case when g ? 'cats' then coalesce((g->>'sa')::numeric, 0) else (g->>'w' = 'a')::int end,
      case when g ? 'cats' then coalesce((g->>'ties')::numeric, 0) else (g->>'w' = 't')::int end
    from games
  ),
  trec as (select team, bool_or(c) as c, sum(w) as w, sum(lo) as lo, sum(ti) as ti, (sum(w) + 0.5 * sum(ti)) / nullif(sum(w) + sum(lo) + sum(ti), 0) as pct from sides group by team),
  mine as (select * from trec where team = t),
  rk as (select case when (select pct from mine) is null then null else 1 + (select count(*) from trec o where o.pct > (select pct from mine)) end as rank),
  lastg as (
    select g from allg
    where t is not null and wk = (select max(wk) from allg where wk > coalesce((l.league->'settings'->>'weeks')::int, 99))
      and ((g->>'a')::int = t or (g->>'b')::int = t) and g->>'kind' is not null
    limit 1
  ),
  fin as (
    select case
      when g->>'w' not in ('a', 'b') then null
      else (case g->>'kind' when 'title' then 1 when 'third' then 3 else nullif(substring(g->>'kind' from '^p(\d+)$'), '')::int end)
        + (case when ((g->>'a')::int = t and g->>'w' = 'a') or ((g->>'b')::int = t and g->>'w' = 'b') then 0 else 1 end)
    end as place from lastg
  )
  select jsonb_build_object(
    'teamName', case when t is null then null else coalesce(l.league, l.draft)->'teams'->t->>'name' end,
    'teams', jsonb_array_length(coalesce(coalesce(l.league, l.draft)->'teams', '[]'::jsonb)),
    'claimed', (select count(*) from fk_seats where league = l.id),
    'week', (l.league->>'week')::int,
    'weeks', (l.league->'settings'->>'weeks')::int,
    'playoffWeeks', coalesce((l.league->'settings'->>'playoffWeeks')::int, 0),
    'format', l.league->'settings'->>'format',
    'start', (l.league->>'start')::bigint,
    'season', l.league->>'season',
    'alive', case when t is null or jsonb_typeof(l.league->'alive') <> 'array' then null else (l.league->'alive') @> to_jsonb(t) end,
    'picks', (select count(*) from jsonb_array_elements(case when jsonb_typeof(l.draft->'board') = 'array' then l.draft->'board' else '[]'::jsonb end) x where jsonb_typeof(x) = 'object'),
    'total', case when jsonb_typeof(l.draft->'order') = 'array' then jsonb_array_length(l.draft->'order') else null end,
    'w', r.w + m.w, 'l', r.lo + m.lo, 't', r.ti + m.ti,
    'cats', coalesce((select c from mine), false),
    'cw', (select w from mine), 'cl', (select lo from mine), 'ct', (select ti from mine),
    'rank', (select rank from rk),
    'place', (select place from fin))
  from rec r, mrec m;
$function$;

-- ---------- promotion and relegation: two linked leagues (migration fantasykit_pyramid) ----------
create table if not exists public.fk_pyramids (
  id text primary key,
  sport text not null,
  commish uuid not null,
  top text not null references public.fk_leagues(id) on delete cascade,
  bot text not null references public.fk_leagues(id) on delete cascade,
  history jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.fk_pyramids enable row level security;
create index if not exists fk_pyramids_top on public.fk_pyramids (top);
create index if not exists fk_pyramids_bot on public.fk_pyramids (bot);

-- both tiers at once: the creator gets team 0 in the top tier only, and each draft learns the other league's id
create or replace function public.fk_pyramid_create(p_top_name text, p_bot_name text, p_sport text, p_manager text, p_top jsonb, p_bot jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid := auth.uid(); r1 jsonb; r2 jsonb; pid text;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  if jsonb_typeof(p_top->'season'->'pyramid') is distinct from 'object' or jsonb_typeof(p_bot->'season'->'pyramid') is distinct from 'object' then
    return jsonb_build_object('error', 'Both tiers need their pyramid settings.');
  end if;
  r1 := fk_create(p_top_name, p_sport, p_manager, p_top);
  if r1 ? 'error' then return r1; end if;
  r2 := fk_create(p_bot_name, p_sport, p_manager, p_bot);
  if r2 ? 'error' then delete from fk_leagues where id = r1->>'id'; return r2; end if;
  delete from fk_seats where league = r2->>'id' and user_id = uid;
  loop
    pid := fk_rand(8);
    exit when not exists (select 1 from fk_pyramids where id = pid);
  end loop;
  insert into fk_pyramids (id, sport, commish, top, bot) values (pid, p_sport, uid, r1->>'id', r2->>'id');
  update fk_leagues set draft = jsonb_set(jsonb_set(jsonb_set(draft, '{season,pyramid,id}', to_jsonb(pid)), '{season,pyramid,other}', to_jsonb(r2->>'id')), '{season,pyramid,tier}', '1'::jsonb)
    where id = r1->>'id';
  update fk_leagues set draft = fk_stamp(id, jsonb_set(jsonb_set(jsonb_set(draft, '{season,pyramid,id}', to_jsonb(pid)), '{season,pyramid,other}', to_jsonb(r1->>'id')), '{season,pyramid,tier}', '2'::jsonb))
    where id = r2->>'id';
  return jsonb_build_object('pyramid', pid, 'top', r1->>'id', 'bot', r2->>'id', 'topInvite', r1->>'invite', 'botInvite', r2->>'invite');
end $$;

-- one seat per pyramid: a manager in one tier can't take a team in the other
create or replace function public.fk_join(p_id text, p_invite text, p_team integer, p_manager text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); l fk_leagues; mg text := fk_clean(p_manager, 24); n int;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into l from fk_leagues where id = p_id for update;
  if not found then return jsonb_build_object('error', 'No league with that link.'); end if;
  if l.invite <> coalesce(p_invite, '') then return jsonb_build_object('error', 'That invite code doesn''t match. Ask the commissioner for a new link.'); end if;
  if exists (select 1 from fk_seats where league = p_id and user_id = uid) then return jsonb_build_object('error', 'You already have a team in this league.'); end if;
  if exists (select 1 from fk_pyramids p join fk_seats s on s.league in (p.top, p.bot) where (p.top = p_id or p.bot = p_id) and s.user_id = uid) then
    return jsonb_build_object('error', 'You already have a team in the other tier. One team per manager in a promotion and relegation pyramid.');
  end if;
  n := jsonb_array_length(l.draft->'teams');
  if p_team is null or p_team < 0 or p_team >= n then return jsonb_build_object('error', 'Pick a team.'); end if;
  if exists (select 1 from fk_seats where league = p_id and team = p_team) then return jsonb_build_object('error', 'Someone already took that team.'); end if;
  if mg = '' then return jsonb_build_object('error', 'Add your name.'); end if;
  insert into fk_seats (league, team, user_id, email, manager) values (p_id, p_team, uid, auth.jwt()->>'email', mg);
  update fk_leagues set draft = fk_stamp(p_id, draft), league = fk_stamp(p_id, league), version = version + 1, updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'version', l.version + 1);
end $$;

-- a pyramid tier starts its next season together with the other one (fk_pyramid_new_season)
create or replace function public.fk_new_season(p_id text, p_version integer, p_draft jsonb, p_summary jsonb, p_events jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); l fk_leagues; e jsonb; k int := 0;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into l from fk_leagues where id = p_id for update;
  if not found then return jsonb_build_object('error', 'No league with that link.'); end if;
  if l.commish <> uid then return jsonb_build_object('error', 'Only the commissioner can start a new season.'); end if;
  if exists (select 1 from fk_pyramids where top = p_id or bot = p_id) then return jsonb_build_object('error', 'Start the next season from either tier: both start together, with promotion and relegation.'); end if;
  if l.league is null then return jsonb_build_object('error', 'This league is already drafting.'); end if;
  if l.version <> p_version then return jsonb_build_object('error', 'stale', 'version', l.version, 'draft', l.draft, 'league', l.league); end if;
  if jsonb_typeof(p_draft->'teams') is distinct from 'array' then return jsonb_build_object('error', 'That draft is missing its teams.'); end if;
  if octet_length(p_draft::text) > 1500000 then return jsonb_build_object('error', 'That league is too big to save.'); end if;
  update fk_leagues set seasons = seasons || jsonb_build_array(coalesce(p_summary, '{}'::jsonb)), draft = fk_stamp(p_id, p_draft), league = null,
    version = version + 1, updated_at = now() where id = p_id;
  if jsonb_typeof(p_events) = 'array' then
    for e in select * from jsonb_array_elements(p_events) loop
      exit when k >= 40;
      if (e->>'team') ~ '^\d+$' and exists (select 1 from fk_seats where league = p_id and team = (e->>'team')::int and notify) then
        insert into fk_outbox (league, team, kind, subject, body, data)
          values (p_id, (e->>'team')::int, fk_clean(e->>'kind', 20), fk_clean(e->>'subject', 120), left(coalesce(e->>'body', ''), 2000), fk_event_data(e));
        k := k + 1;
      end if;
    end loop;
  end if;
  return jsonb_build_object('ok', true, 'version', l.version + 1);
end $$;

-- the next season for both tiers: managers in p_pairs ([[top team, lower team], ...]) swap seats, then both leagues
-- open their new drafts. p_events: { league: "top" | "bot", team, kind, subject, body }, read after the swap.
create or replace function public.fk_pyramid_new_season(p_pyramid text, p_top_version int, p_top_draft jsonb, p_top_summary jsonb,
  p_bot_version int, p_bot_draft jsonb, p_bot_summary jsonb, p_pairs jsonb, p_events jsonb, p_record jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); p fk_pyramids; lt fk_leagues; lb fk_leagues; pr jsonb; a int; b int; n1 int; n2 int;
  moving jsonb := '[]'::jsonb; s fk_seats; e jsonb; k int := 0; lid text;
begin
  if uid is null then return jsonb_build_object('error', 'Sign in first.'); end if;
  select * into p from fk_pyramids where id = p_pyramid for update;
  if not found then return jsonb_build_object('error', 'No pyramid with that link.'); end if;
  select * into lt from fk_leagues where id = p.top for update;
  select * into lb from fk_leagues where id = p.bot for update;
  if p.commish <> uid or lt.commish <> uid or lb.commish <> uid then return jsonb_build_object('error', 'Only the commissioner can start a new season.'); end if;
  if lt.league is null or lb.league is null then return jsonb_build_object('error', 'Both tiers have to finish their seasons first.'); end if;
  if lt.version <> p_top_version or lb.version <> p_bot_version then return jsonb_build_object('error', 'stale'); end if;
  if jsonb_typeof(p_top_draft->'teams') is distinct from 'array' or jsonb_typeof(p_bot_draft->'teams') is distinct from 'array' then return jsonb_build_object('error', 'A draft is missing its teams.'); end if;
  if octet_length(p_top_draft::text) > 1500000 or octet_length(p_bot_draft::text) > 1500000 then return jsonb_build_object('error', 'That league is too big to save.'); end if;
  if jsonb_typeof(p_pairs) is distinct from 'array' or jsonb_array_length(p_pairs) > 4 then return jsonb_build_object('error', 'Those moves don''t add up.'); end if;
  n1 := jsonb_array_length(lt.draft->'teams'); n2 := jsonb_array_length(lb.draft->'teams');
  -- take every moving seat out first, then put each back in its new league (no manager is ever in both)
  for pr in select * from jsonb_array_elements(p_pairs) loop
    a := (pr->>0)::int; b := (pr->>1)::int;
    if a is null or b is null or a < 0 or a >= n1 or b < 0 or b >= n2 then return jsonb_build_object('error', 'Those moves don''t add up.'); end if;
    select * into s from fk_seats where league = p.top and team = a;
    if found then moving := moving || jsonb_build_array(jsonb_build_object('to', p.bot, 'team', b, 'user_id', s.user_id, 'email', s.email, 'manager', s.manager, 'notify', s.notify)); end if;
    select * into s from fk_seats where league = p.bot and team = b;
    if found then moving := moving || jsonb_build_array(jsonb_build_object('to', p.top, 'team', a, 'user_id', s.user_id, 'email', s.email, 'manager', s.manager, 'notify', s.notify)); end if;
    delete from fk_seats where (league = p.top and team = a) or (league = p.bot and team = b);
  end loop;
  insert into fk_seats (league, team, user_id, email, manager, notify)
    select x->>'to', (x->>'team')::int, (x->>'user_id')::uuid, x->>'email', x->>'manager', coalesce((x->>'notify')::boolean, true) from jsonb_array_elements(moving) x;
  update fk_leagues set seasons = seasons || jsonb_build_array(coalesce(p_top_summary, '{}'::jsonb)), draft = fk_stamp(id, p_top_draft), league = null, version = version + 1, updated_at = now() where id = p.top;
  update fk_leagues set seasons = seasons || jsonb_build_array(coalesce(p_bot_summary, '{}'::jsonb)), draft = fk_stamp(id, p_bot_draft), league = null, version = version + 1, updated_at = now() where id = p.bot;
  update fk_pyramids set history = history || jsonb_build_array(coalesce(p_record, '{}'::jsonb)) where id = p.id;
  if jsonb_typeof(p_events) = 'array' then
    for e in select * from jsonb_array_elements(p_events) loop
      exit when k >= 40;
      lid := case e->>'league' when 'top' then p.top when 'bot' then p.bot else null end;
      if lid is not null and (e->>'team') ~ '^\d+$' and exists (select 1 from fk_seats where league = lid and team = (e->>'team')::int and notify) then
        insert into fk_outbox (league, team, kind, subject, body, data)
          values (lid, (e->>'team')::int, fk_clean(e->>'kind', 20), fk_clean(e->>'subject', 120), left(coalesce(e->>'body', ''), 2000), fk_event_data(e));
        k := k + 1;
      end if;
    end loop;
  end if;
  return jsonb_build_object('ok', true, 'topVersion', lt.version + 1, 'botVersion', lb.version + 1);
end $$;

-- the pyramid's two leagues and its history of moves, for either tier's page
create or replace function public.fk_pyramid(p_id text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', p.id, 'top', p.top, 'bot', p.bot, 'history', p.history,
    'names', jsonb_build_array((select name from fk_leagues where id = p.top), (select name from fk_leagues where id = p.bot)))
  from fk_pyramids p where p.id = p_id;
$$;
grant execute on function public.fk_pyramid_create(text, text, text, text, jsonb, jsonb), public.fk_pyramid_new_season(text, int, jsonb, jsonb, int, jsonb, jsonb, jsonb, jsonb, jsonb), public.fk_pyramid(text) to authenticated;
grant execute on function public.fk_pyramid(text) to anon;

-- ---------- phone pick remotes (Nov 2026) ----------
-- At a draft in one room, each team gets its own QR code: a link with a secret for that team only. Scanning it opens
-- the remote page (fantasy/remote/), where that team's manager picks on their own phone without signing in. A pick
-- from the phone goes into fk_remote_picks; the commissioner's draft room (the page running the draft) takes it,
-- checks it's that team's turn and a legal pick, makes it and marks it done. The secrets are never in the league doc
-- (which anyone with the link can read): only the commissioner can list them, and a new code retires the old one.
create table if not exists public.fk_remotes (
  league text not null references public.fk_leagues(id) on delete cascade,
  team int not null,
  token text not null,
  made_at timestamptz not null default now(),
  primary key (league, team));
create table if not exists public.fk_remote_picks (
  id bigserial primary key,
  league text not null references public.fk_leagues(id) on delete cascade,
  team int not null,
  pid text not null,
  k int,
  status text not null default 'pending',
  why text,
  at timestamptz not null default now(),
  done_at timestamptz);
create index if not exists fk_remote_picks_league on public.fk_remote_picks (league, status);
alter table public.fk_remotes enable row level security;
alter table public.fk_remote_picks enable row level security;

-- the commissioner: every team's code (made for any team that hasn't one), or new codes for the teams named
create or replace function public.fk_remote_codes(p_id text, p_renew int[] default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l fk_leagues; n int; t int;
begin
  select * into l from fk_leagues where id = p_id;
  if not found then return jsonb_build_object('error', 'No league with that link.'); end if;
  if auth.uid() is null or auth.uid() <> l.commish then return jsonb_build_object('error', 'Only the commissioner can hand out pick codes.'); end if;
  n := jsonb_array_length(l.draft->'teams');
  delete from fk_remotes where league = p_id and team >= n;
  if p_renew is not null then delete from fk_remotes where league = p_id and team = any(p_renew); end if;
  for t in 0 .. n - 1 loop
    insert into fk_remotes (league, team, token) values (p_id, t, fk_rand(14)) on conflict (league, team) do nothing;
  end loop;
  return jsonb_build_object('ok', true, 'codes', (select jsonb_object_agg(team::text, token) from fk_remotes where league = p_id));
end $$;

-- the phone: is this code still good, and its latest pick's state
create or replace function public.fk_remote_check(p_id text, p_team int, p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r fk_remote_picks;
begin
  if not exists (select 1 from fk_remotes where league = p_id and team = p_team and token = coalesce(p_token, '')) then
    return jsonb_build_object('error', 'This pick code is no longer good. Ask the commissioner for a new one.');
  end if;
  select * into r from fk_remote_picks where league = p_id and team = p_team order by id desc limit 1;
  return jsonb_build_object('ok', true, 'last', case when r.id is null then null else jsonb_build_object('id', r.id, 'pid', r.pid, 'k', r.k, 'status', r.status, 'why', r.why) end);
end $$;

-- the phone: send a pick (a newer one replaces any still waiting)
create or replace function public.fk_remote_pick(p_id text, p_team int, p_token text, p_pid text, p_k int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare rid bigint;
begin
  if not exists (select 1 from fk_remotes where league = p_id and team = p_team and token = coalesce(p_token, '')) then
    return jsonb_build_object('error', 'This pick code is no longer good. Ask the commissioner for a new one.');
  end if;
  if coalesce(p_pid, '') = '' or length(p_pid) > 40 then return jsonb_build_object('error', 'Pick a player.'); end if;
  if (select count(*) from fk_remote_picks where league = p_id and team = p_team and at > now() - interval '1 minute') >= 20 then
    return jsonb_build_object('error', 'Too many picks sent. Wait a moment.');
  end if;
  update fk_remote_picks set status = 'replaced', done_at = now() where league = p_id and team = p_team and status = 'pending';
  insert into fk_remote_picks (league, team, pid, k) values (p_id, p_team, p_pid, p_k) returning id into rid;
  perform public.fk_nudge('fk:' || p_id, 'remote', jsonb_build_object('team', p_team));
  return jsonb_build_object('ok', true, 'id', rid);
end $$;

-- the commissioner's draft room: picks waiting, and marking them done
create or replace function public.fk_remote_queue(p_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or auth.uid() <> (select commish from fk_leagues where id = p_id) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'team', team, 'pid', pid, 'k', k) order by id) from fk_remote_picks
    where league = p_id and status = 'pending' and at > now() - interval '30 minutes'), '[]'::jsonb);
end $$;
create or replace function public.fk_remote_done(p_id text, p_rid bigint, p_ok boolean, p_why text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare tm int;
begin
  if auth.uid() is null or auth.uid() <> (select commish from fk_leagues where id = p_id) then return jsonb_build_object('error', 'Only the commissioner''s draft room takes phone picks.'); end if;
  update fk_remote_picks set status = case when p_ok then 'done' else 'failed' end, why = fk_clean(p_why, 140), done_at = now()
    where id = p_rid and league = p_id and status = 'pending' returning team into tm;
  if tm is not null then perform public.fk_nudge('fk:' || p_id, 'remote-done', jsonb_build_object('team', tm, 'id', p_rid)); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.fk_remote_codes(text, int[]), public.fk_remote_check(text, int, text), public.fk_remote_pick(text, int, text, text, int),
  public.fk_remote_queue(text), public.fk_remote_done(text, bigint, boolean, text) from public;
grant execute on function public.fk_remote_codes(text, int[]), public.fk_remote_queue(text), public.fk_remote_done(text, bigint, boolean, text) to authenticated;
grant execute on function public.fk_remote_check(text, int, text), public.fk_remote_pick(text, int, text, text, int) to anon, authenticated;
