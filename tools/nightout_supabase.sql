-- Night Out's vote box (calendar/): who marked what, the plans friends add, and their restaurant ratings, so everyone
-- with the link sees the same calendar. It replaces a Cloudflare Worker (tools/calendar-votes.js, now removed) that
-- was never deployed: its address answered "There is nothing here yet", so marks only ever saved on each person's phone.
-- Applied to the Supabase project as the migration nightout_vote_box.
--
-- One address, the same contract the page already spoke:
--   GET  /rest/v1/rpc/nightout_box?apikey=<publishable key>
--        -> {"votes": {"<id>": {"<name>": "going" | "interested" | "want" | "loved"}}, "plans": {"<plan id>": {...}},
--            "ratings": {"<restaurant id>": {"<name>": 1-5}}}
--   POST the same address, with one of:
--        {"id": "<id>", "name": "David", "status": "going" | "interested" | "want" | "loved" | ""}   ("" clears)
--        {"plan": {"date": "2026-10-23", "time": "19:00", "title": "Dinner at Kaia", "place": "Kaia",
--                  "kind": "food" | "other", "by": "David", "food": "<restaurant id, optional>"}}
--        {"unplan": "<plan id>", "name": "David"}       (only the person who added it can take it down)
--        {"rate": "<restaurant id>", "name": "David", "stars": 4}   (0 clears)
-- Every POST answers with the whole {votes, plans, ratings} (a new plan adds its "id"). A request the box turns down
-- answers 400 with a message, which the page treats as final (it drops it from its retry queue).
-- Friends aren't signed in (they type a first name once), so both functions are open to the site's public key, as the
-- Worker was open to anyone with its address. The guards are the Worker's: text is cleaned and capped, 300 plans at
-- most, plans a month past are dropped, and the whole box can't pass 250,000 bytes.

create table if not exists public.nightout_box (
  k text primary key check (k in ('votes', 'plans', 'ratings')),
  v jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
alter table public.nightout_box enable row level security;      -- no policies: only the two functions below touch it
insert into public.nightout_box (k) values ('votes'), ('plans'), ('ratings') on conflict (k) do nothing;

-- plain printable text only, trimmed and length-capped
create or replace function public.nightout_clean(s text, max int) returns text language sql immutable set search_path = public as $$
  select left(btrim(regexp_replace(regexp_replace(coalesce(s, ''), '[[:cntrl:]<>]', '', 'g'), '\s+', ' ', 'g')), max)
$$;

create or replace function public.nightout_box() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'votes', coalesce((select v from nightout_box where k = 'votes'), '{}'::jsonb),
    'plans', coalesce((select v from nightout_box where k = 'plans'), '{}'::jsonb),
    'ratings', coalesce((select v from nightout_box where k = 'ratings'), '{}'::jsonb))
$$;

-- the single unnamed jsonb parameter takes the request's whole JSON body
create or replace function public.nightout_box(jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  body jsonb := $1;
  votes jsonb; plans jsonb; ratings jsonb;
  p jsonb; plan jsonb; pid text; who text; status text; food text; stars numeric; one jsonb; cutoff text; rec record; n int;
  extra jsonb := '{}'::jsonb;
begin
  if body is null or jsonb_typeof(body) <> 'object' then raise exception 'Send JSON'; end if;
  perform 1 from nightout_box order by k for update;            -- one writer at a time
  select coalesce((select v from nightout_box where k = 'votes'), '{}'::jsonb),
         coalesce((select v from nightout_box where k = 'plans'), '{}'::jsonb),
         coalesce((select v from nightout_box where k = 'ratings'), '{}'::jsonb) into votes, plans, ratings;

  if jsonb_typeof(body -> 'plan') = 'object' then
    p := body -> 'plan';
    plan := jsonb_build_object('date', coalesce(p ->> 'date', ''), 'time', coalesce(p ->> 'time', ''),
      'title', nightout_clean(p ->> 'title', 80), 'place', nightout_clean(p ->> 'place', 80),
      'kind', case when p ->> 'kind' = 'food' then 'food' else 'other' end, 'by', nightout_clean(p ->> 'by', 24));
    food := nightout_clean(p ->> 'food', 100);
    if food <> '' then plan := plan || jsonb_build_object('food', food); end if;
    if plan ->> 'date' !~ '^\d{4}-\d{2}-\d{2}$' or (plan ->> 'time' <> '' and plan ->> 'time' !~ '^\d{2}:\d{2}$') or plan ->> 'title' = '' or plan ->> 'by' = '' then
      raise exception 'A plan needs a date (YYYY-MM-DD), a title and who''s adding it; time is HH:MM or empty';
    end if;
    -- drop plans more than a month past, then the oldest if there are still too many
    cutoff := to_char((now() at time zone 'utc') - interval '31 days', 'YYYY-MM-DD');
    for rec in select key, value from jsonb_each(plans) loop
      if rec.value ->> 'date' < cutoff then plans := plans - rec.key; votes := votes - rec.key; end if;
    end loop;
    loop
      select count(*) into n from jsonb_object_keys(plans);
      exit when n < 300;
      select key into pid from jsonb_each(plans) order by value ->> 'date', key limit 1;
      plans := plans - pid; votes := votes - pid;
    end loop;
    pid := 'plan-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
    plans := plans || jsonb_build_object(pid, plan);
    votes := votes || jsonb_build_object(pid, jsonb_build_object(plan ->> 'by', 'going'));   -- whoever adds a plan is going
    extra := jsonb_build_object('id', pid);

  elsif coalesce(body ->> 'unplan', '') <> '' then
    pid := nightout_clean(body ->> 'unplan', 40); who := nightout_clean(body ->> 'name', 24);
    if plans ? pid then
      if lower(plans -> pid ->> 'by') <> lower(who) then raise exception 'Only % can take this plan down', plans -> pid ->> 'by'; end if;
      plans := plans - pid; votes := votes - pid;
    end if;

  elsif coalesce(body ->> 'rate', '') <> '' then
    pid := nightout_clean(body ->> 'rate', 100); who := nightout_clean(body ->> 'name', 24);
    begin stars := (body ->> 'stars')::numeric; exception when others then stars := null; end;
    if pid = '' or who = '' or stars is null or stars <> trunc(stars) or stars < 0 or stars > 5 then
      raise exception 'Need rate (the place id), name and stars (0 to 5)';
    end if;
    one := coalesce(ratings -> pid, '{}'::jsonb);
    if stars > 0 then one := one || jsonb_build_object(who, stars::int); else one := one - who; end if;
    if one = '{}'::jsonb then ratings := ratings - pid; else ratings := ratings || jsonb_build_object(pid, one); end if;

  else
    pid := nightout_clean(body ->> 'id', 100); who := nightout_clean(body ->> 'name', 24); status := coalesce(body ->> 'status', '');
    if pid = '' or who = '' or status not in ('going', 'interested', 'want', 'loved', '') then
      raise exception 'Need id, name and status (going, interested, want, loved or empty)';
    end if;
    one := coalesce(votes -> pid, '{}'::jsonb);
    if status <> '' then one := one || jsonb_build_object(who, status); else one := one - who; end if;
    if one = '{}'::jsonb then votes := votes - pid; else votes := votes || jsonb_build_object(pid, one); end if;
  end if;

  if octet_length(votes::text) + octet_length(plans::text) + octet_length(ratings::text) > 250000 then raise exception 'The vote box is full'; end if;
  update nightout_box set v = votes, at = now() where k = 'votes' and v is distinct from votes;
  update nightout_box set v = plans, at = now() where k = 'plans' and v is distinct from plans;
  update nightout_box set v = ratings, at = now() where k = 'ratings' and v is distinct from ratings;
  return jsonb_build_object('votes', votes, 'plans', plans, 'ratings', ratings) || extra;
end $$;

revoke all on function public.nightout_box() from public;
revoke all on function public.nightout_box(jsonb) from public;
grant execute on function public.nightout_box() to anon, authenticated;
grant execute on function public.nightout_box(jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
