/* The combined draft of an all-sport league (fantasy-kit/club-draft.js runs its room): one draft with every sport's
   players in one pool. Every team fills each sport's roster exactly, in one snake order the whole way.

   The draft engine (draft.js) runs it as one sport made of several: a player's id and positions carry his sport
   ("nba:nikola-jokic", "nba:C"), the lineup is every sport's lineup, the bench every sport's bench, and draft.js
   fitsRoster keeps each team inside each sport's roster size (D.multi). When it's done, split() hands each sport's
   league the picks made in that sport, in the order they were made.

   FK.multi:
     combine(parts)                 { sport, players }: parts are [{ key, sport, players, lineup, bench }], each
                                    sport attached and its players valued (value.js evaluate) for its own league
     create(parts, opts)            the combined draft: draft.js create on the combined sport, with D.multi
     split(D)                       { key: { order, board } }: each sport's picks, ready for its league's draft
     sportOf(id), idOf(id)          "nba:x" -> "nba", "x" */
(function (root, factory) {
  const FK = root.FK || {};
  const req = typeof require !== "undefined" ? require : null;
  const m = factory(FK.draft || (req ? req("./draft.js") : null), FK.sports || (req ? req("./sports.js") : null));
  if (typeof module !== "undefined" && module.exports) module.exports = m;
  else (root.FK = root.FK || {}).multi = m;
})(typeof self !== "undefined" ? self : this, function (F, S) {
  "use strict";
  const SEP = ":";
  const pre = (key, x) => key + SEP + x;
  const sportOf = (id) => String(id).split(SEP)[0];
  const idOf = (id) => String(id).slice(String(id).indexOf(SEP) + 1);
  const NAMES = { nba: "NBA", nfl: "NFL", nhl: "NHL", mlb: "MLB", cbb: "NCAAB", cfb: "NCAAF" };

  function combine(parts) {
    const slots = {}, positions = [], groups = {}, groupLabels = {}, late = [], lineup = [];
    let bench = 0;
    const players = [];
    for (const part of parts) {
      const k = part.key, sp = part.sport, own = sp.positions.map((x) => pre(k, x));
      positions.push(...own);
      groups[k] = own; groupLabels[k] = NAMES[k] || sp.short || sp.name;
      late.push(...(sp.late || []).map((x) => pre(k, x)));
      for (const sl of part.lineup) {
        const v = sp.slots[sl];
        // a sport's anyone spot (UTIL, FLEX of all kinds) takes anyone in that sport, not anyone at all
        slots[pre(k, sl)] = v === "*" ? own.slice() : (v || []).map((x) => pre(k, x));
        lineup.push(pre(k, sl));
      }
      bench += part.bench;
      // each sport's values are set for its own league, so its dollars add up to the same total as every other
      // sport's: a sport is worth the same in the overall table, so a dollar means the same thing in each
      const maxVor = Math.max(1e-9, ...part.players.map((p) => p.vor || 0));
      for (const p of part.players) {
        players.push(Object.assign({}, p, { id: pre(k, p.id), pos: (p.pos || []).map((x) => pre(k, x)), sp: k, vor: (p.vor || 0) / maxVor, rank0: p.rank }));
      }
    }
    // one board: by value, then by each sport's own rank
    players.sort((a, b) => (b.$ || 0) - (a.$ || 0) || (b.vor || 0) - (a.vor || 0) || (a.rank0 || 9999) - (b.rank0 || 9999));
    players.forEach((p, i) => { p.rank = i + 1; });
    const sport = {
      key: "all", name: "All sports", short: "All", league: "Draft Lab", unit: "player", positions, groups, groupLabels, slots, lineup, bench,
      posMax: {}, late, scorings: { each: { label: "Each sport's own scoring", type: "points" } }, columns: [], cols: null, colors: {},
      data: { season: "", lines: {}, teams: {} }, empty: "No players", hasAge: false, multi: parts.map((p) => p.key),
    };
    return { sport, players };
  }

  // the combined draft: every sport's lineup and bench, one snake order, and each sport's roster size (D.multi)
  function create(parts, opts) {
    const { sport } = combine(parts.map((p) => Object.assign({}, p, { players: [] })));
    const D = F.create(Object.assign({}, opts, { sport, lineup: sport.lineup, bench: sport.bench, type: "snake", rounds: sport.lineup.length + sport.bench }));
    D.sport = "all";
    D.multi = { sports: parts.map((p) => ({ key: p.key, size: p.lineup.length + p.bench, lineup: p.lineup.slice(), bench: p.bench, scoring: p.scoring || null, league: p.league || null })) };
    return D;
  }

  // each sport's picks, in the order they were made: its league's draft order and board
  function split(D) {
    const out = {};
    for (const s of D.multi.sports) out[s.key] = { order: [], board: [] };
    const made = D.board.filter(Boolean).slice().sort((a, b) => a.n - b.n);
    for (const pk of made) {
      const o = out[sportOf(pk.pid)];
      if (!o) continue;
      o.order.push(pk.team);
      o.board.push({ n: o.board.length + 1, team: pk.team, pid: idOf(pk.pid), at: pk.at, auto: !!pk.auto });
    }
    return out;
  }

  /* When a sport in an all-sport league plays (fantasy-kit/leagues.js uses it for each sport's draft, and the combined
     draft for each sport's rosters). A sport whose real season is on with enough left plays now. One that's out of
     season, or has only a few weeks left (football in December), waits for its next season: its first week is the
     first one inside that season, and its regular season fills the whole of it. */
  const DAY = 864e5, WEEK = 6048e5, MIN_WEEKS = 6;
  // the first week of a league that starts at t: the next Monday at 13:00 UTC (Tuesday for football), as season.js does
  const weekAfter = (t, key) => { const d = new Date(t), want = key === "nfl" ? 2 : 1; d.setUTCHours(13, 0, 0, 0); let add = (want - d.getUTCDay() + 7) % 7; if (add === 0 && d.getTime() <= t) add = 7; return d.getTime() + add * DAY; };
  const poWeeks = (s) => (s && s.format !== "roto" && s.format !== "total" && s.format !== "guillotine" && s.playoffTeams ? Math.ceil(Math.log2(Math.max(2, s.playoffTeams))) * (s.playoffLegs === "all2" ? 2 : 1) : 0);
  // { wait, leftNow, draftAt, start, weeks, deadline, po, label }: leftNow is the regular-season weeks a league starting
  // now would get (null out of season); draftAt is two days before the next season's first week, in the evening
  function plan(key, season, now) {
    now = now || Date.now();
    const s = season || {}, po = poWeeks(s), fit = (start) => { const end = S.seasonEnd(key, start); return end ? Math.max(0, Math.floor((end - start + DAY) / WEEK)) : 0; };
    const nowStart = weekAfter(now, key), leftNow = S.seasonOn(key, new Date(nowStart)) ? fit(nowStart) - po : null;
    const nextAt = S.seasonStart ? S.seasonStart(key, now) : null;
    if (!nextAt) return { wait: false, leftNow };
    let start = weekAfter(nextAt - 7 * DAY, key);
    while (!S.seasonOn(key, new Date(start))) start += WEEK;
    const draftAt = new Date(start - 2 * DAY).setUTCHours(0, 0, 0, 0);
    const weeks = Math.max(1, fit(start) - po), year = new Date(start).getUTCFullYear(), label = key === "nba" || key === "nhl" || key === "cbb" ? `${year}-${String(year + 1).slice(2)}` : String(year);
    return { wait: leftNow == null || leftNow < MIN_WEEKS, leftNow, draftAt, start, weeks, deadline: Math.max(1, weeks - 3), po, label };
  }

  /* A finished combined draft, handed to one sport's league: its picks become that league's draft (in the order they
     were made), done. A sport that's waiting for its season holds the rosters until then (D.holdUntil, season.js
     begin), with its weeks sized to that season. Returns the league's new draft, or null if it's already drafted. */
  function handOff(Dm, Ds, key, now) {
    if (!Ds || Ds.phase === "done" || Ds.phase === "live") return null;
    const part = split(Dm)[key];
    if (!part) return null;
    const D = JSON.parse(JSON.stringify(Ds));
    D.order = part.order; D.board = part.board; D.phase = "done"; D.done = now; D.started = D.started || now;
    delete D.viaClub; delete D.startAt; delete D.reminded;
    // teams carry over by number, with the names they had in the combined draft
    D.teams.forEach((t, i) => { const m = Dm.teams[i]; if (m) Object.assign(t, { name: m.name, abbr: m.abbr, owner: m.owner != null ? m.owner : t.owner, color: m.color != null ? m.color : t.color }); t.queue = []; });
    const p = plan(key, D.season, now);
    if (p.wait && p.draftAt) {
      D.season = Object.assign({}, D.season, { weeks: p.weeks, deadline: p.deadline, waitFor: p.label });
      D.holdUntil = p.draftAt;
    }
    return D;
  }

  return { combine, create, split, sportOf, idOf, NAMES, plan, weekAfter, poWeeks, handOff };
});
