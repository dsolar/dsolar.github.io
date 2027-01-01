/* Opening Weekend (kind "seedline", /pools/seed-line-draft/): three games for a small group on a March Madness trip,
   with no page attached (node --test tests/fantasyseedline.test.mjs). The server (tools/fantasykit_pools_seedline.sql)
   keeps the state in mm_pools.extra.sl and checks every pick; everything here works from the board mm_board returns.

   1. The Seed Line Draft. The 64 first-round slots (an Opening Round pair is one slot, as in the Calcutta) are drafted
      one seed line at a time, 16 seeds first by default. Every line has four slots, so with four people each takes one
      team on every line (with two, two each). The order snakes the whole way. Every first- or second-round win scores
      the team's seed; from the Sweet 16 on a win scores its seed times (round - 1). A pool can end after the second
      round instead (end: "weekend").
   2. Morning drafts. On any tournament day the owner starts a snake draft of players whose teams play that day, worst
      in the Seed Line standings picking first. Each person takes `size` players (5) and names a captain, who scores
      double; with no captain named, your first pick is. Points from the box score (FK.pools.MMFF_PTS).
   3. Chaos Bingo. A 5 by 5 card for every tournament day, different for everyone. Most squares mark themselves from the
      scores (and ESPN's scoreboard for halftime and overtime); "hand" squares are tapped by their owner.

   sl = { state: "setup" | "live" | "done", end: "title" | "weekend", dir: "up" | "down", size, seq, field: "proj" | "real",
          order: [member ids], picks: [{ k: lot key, u, at }],
          am: { "YYYY-MM-DD": { order: [ids], picks: [{ p: player id, t: team id, n: name, u, at }], cap: { u: player id } } },
          bingo: { "YYYY-MM-DD": { u: [square ids] } }, bfirst: { "YYYY-MM-DD": { u: when that card first had a line } } }
   A morning draft's am.lines keeps each drafted player's final box score line ({ pts, reb, ast, stl, blk, tov }) once
   his game is over, so the points stay put whatever ESPN's feed does later.

   4. The trip table. Every game is an event scored on where you finish, so winning counts for more than a steady middle
      finish: the Seed Line Draft 10-6-3-0, each morning draft 4-2-1-0, each day's bingo 2 to the winner (most lines,
      then first to a line). A tie shares the places' points. Unfinished events count on today's order, marked live. */
(function (root) {
  "use strict";
  var ms = function (t) { return typeof t === "number" ? t : Date.parse(t); };
  var PER_LINE = 4, LINES = 16, SLOTS = 64;

  // ---------- the Seed Line Draft ----------
  // who picks n-th (0-based): a snake through the whole draft
  function picker(order, n) {
    var M = (order || []).length;
    if (!M) return null;
    var r = Math.floor(n / M), pos = n % M;
    return order[r % 2 ? M - 1 - pos : pos];
  }
  // the seed line pick n comes from
  function lineAt(n, dir) { var i = Math.floor(n / PER_LINE); return i >= LINES ? null : dir === "down" ? i + 1 : LINES - i; }
  // points for a win in a round: the seed through the second round, then seed x (round - 1)
  function winPts(seed, round) { return round < 1 || !seed ? 0 : round <= 2 ? seed : seed * (round - 1); }
  function slOf(board) { return ((board && board.pool && board.pool.extra) || {}).sl || {}; }

  /* The draft as it stands: { n, total, done, up (who's on the clock), line (its seed), taken: { lot: uid },
     byUser: { uid: [lots] }, open: [lots still on the current line] }. lots: FK.pools.calLots(games). */
  function draft(sl, lots) {
    var picks = sl.picks || [], order = sl.order || [], taken = {}, byUser = {};
    order.forEach(function (u) { byUser[u] = []; });
    var lotBy = {}; (lots || []).forEach(function (l) { lotBy[l.k] = l; });
    picks.forEach(function (p) { taken[p.k] = p.u; if (lotBy[p.k]) (byUser[p.u] = byUser[p.u] || []).push(lotBy[p.k]); });
    var n = picks.length, total = Math.min(SLOTS, (lots || []).length || SLOTS), done = sl.state === "done" || n >= total;
    var line = done ? null : lineAt(n, sl.dir);
    var open = done ? [] : (lots || []).filter(function (l) { return l.s === line && !taken[l.k]; });
    return { n: n, total: total, done: done, started: sl.state === "live" || sl.state === "done", up: done || sl.state !== "live" ? null : picker(order, n), line: line, taken: taken, byUser: byUser, open: open, order: order };
  }

  /* The Seed Line standings: every drafter's slots, wins and points. A slot is alive while a team in it can still
     score (it hasn't lost, and the pool hasn't ended). */
  function standings(board, lots) {
    var sl = slOf(board), games = board.games || [], D = draft(sl, lots), weekend = sl.end === "weekend";
    var lost = {}, last = 0;
    games.forEach(function (g) {
      if (!g.final || !g.w) return;
      lost[g.w === g.a ? g.b : g.a] = true;
      if (g.round > last) last = g.round;
    });
    var over = games.some(function (g) { return g.round === 6 && g.final; }) || (weekend && games.filter(function (g) { return g.round === 2; }).length >= 16 && games.filter(function (g) { return g.round === 2; }).every(function (g) { return g.final; }));
    var names = {}; (board.members || []).forEach(function (m) { names[m.id] = m; });
    var rows = (D.order.length ? D.order : (board.members || []).map(function (m) { return m.id; })).map(function (u, i) {
      var m = names[u] || { name: "Former member" }, slots = (D.byUser[u] || []).map(function (l) {
        var wins = [], pts = 0;
        games.forEach(function (g) {
          if (!g.final || !g.w || g.round < 1 || (weekend && g.round > 2) || l.t.indexOf(g.w) < 0) return;
          wins.push(g.round); pts += winPts(l.s, g.round);
        });
        var alive = !over && l.t.some(function (t) { return !lost[t]; }) && !(weekend && wins.indexOf(2) >= 0);
        return { lot: l, wins: wins, pts: pts, alive: alive };
      });
      var pts = slots.reduce(function (a, x) { return a + x.pts; }, 0);
      return { id: u, name: m.name, me: !!m.me, slot: i, slots: slots, pts: pts, wins: slots.reduce(function (a, x) { return a + x.wins.length; }, 0), alive: slots.filter(function (x) { return x.alive; }).length };
    });
    rows.sort(function (a, b) { return (b.pts - a.pts) || (b.alive - a.alive) || (b.wins - a.wins) || (a.slot - b.slot); });
    var place = 0;
    rows.forEach(function (r, i) { if (!i || rows[i - 1].pts !== r.pts) place = i + 1; r.place = place; });
    return { rows: rows, draft: D, over: over, last: last };
  }
  // who owns each team: { teamId: uid }
  function owners(sl, lots) {
    var by = {}, lotBy = {};
    (lots || []).forEach(function (l) { lotBy[l.k] = l; });
    (sl.picks || []).forEach(function (p) { var l = lotBy[p.k]; if (l) l.t.forEach(function (t) { by[t] = p.u; }); });
    return by;
  }

  // ---------- morning drafts ----------
  // the tournament's days from the first round on: { day, round, games, first (ms) }
  function days(games) {
    var by = {};
    (games || []).forEach(function (g) { if (g.round >= 1 && g.day) (by[g.day] = by[g.day] || []).push(g); });
    return Object.keys(by).sort().map(function (d) {
      var gs = by[d].slice().sort(function (x, y) { return ms(x.tip) - ms(y.tip); });
      return { day: d, round: Math.min.apply(null, gs.map(function (g) { return g.round; })), games: gs, first: ms(gs[0].tip), ready: gs.every(function (g) { return g.a && g.b; }) };
    });
  }
  // the morning order: last place in the Seed Line standings picks first; a tie goes to whoever drafted later
  function morningOrder(S) {
    return S.rows.slice().sort(function (a, b) { return (a.pts - b.pts) || (b.slot - a.slot); }).map(function (r) { return r.id; });
  }
  /* One morning's draft: { n, total, done, up, byUser: { uid: [picks] }, taken: { player: uid }, cap: { uid: player } }.
     cap is each person's captain: the one named, or the first pick. */
  function morning(am, size) {
    am = am || {}; size = size || 5;
    var order = am.order || [], picks = am.picks || [], total = order.length * size, byUser = {}, taken = {}, cap = {};
    order.forEach(function (u) { byUser[u] = []; });
    picks.forEach(function (p) { (byUser[p.u] = byUser[p.u] || []).push(p); taken[p.p] = p.u; });
    Object.keys(byUser).forEach(function (u) {
      var named = am.cap && am.cap[u], mine = byUser[u];
      cap[u] = named && mine.some(function (p) { return p.p === named; }) ? named : mine.length ? mine[0].p : null;
    });
    var n = picks.length, done = n >= total && total > 0;
    return { n: n, total: total, done: done, up: done ? null : picker(order, n), round: Math.floor(n / Math.max(1, order.length)) + 1, byUser: byUser, taken: taken, cap: cap, order: order };
  }
  /* A morning's scores: rows of { id, name, me, players: [{ pick, pts, cap, played }], pts }. stats: { player: fantasy
     points } for every box score in hand; a player missing from it hasn't played (yet). */
  function morningScore(board, day, stats) {
    var sl = slOf(board), am = (sl.am || {})[day], X = morning(am, sl.size);
    var names = {}; (board.members || []).forEach(function (m) { names[m.id] = m; });
    stats = Object.assign({}, stats || {});
    var saved = (am && am.lines) || {};
    Object.keys(saved).forEach(function (p) { stats[p] = mmffPts(saved[p]); });
    var rows = X.order.map(function (u) {
      var players = (X.byUser[u] || []).map(function (p) {
        var v = stats[p.p], cap = X.cap[u] === p.p;
        return { pick: p, pts: v == null ? 0 : (cap ? 2 : 1) * v, raw: v, cap: cap, played: v != null };
      });
      var m = names[u] || { name: "Former member" };
      return { id: u, name: m.name, me: !!m.me, players: players, pts: Math.round(players.reduce(function (a, x) { return a + x.pts; }, 0) * 10) / 10 };
    });
    rows.sort(function (a, b) { return b.pts - a.pts; });
    var place = 0;
    rows.forEach(function (r, i) { if (!i || rows[i - 1].pts !== r.pts) place = i + 1; r.place = place; });
    return { rows: rows, draft: X };
  }

  var MMFF = { pts: 1, reb: 1.2, ast: 1.5, stl: 3, blk: 3, tov: -1 };
  function mmffPts(line) { var t = 0; Object.keys(MMFF).forEach(function (k) { t += (+(line || {})[k] || 0) * MMFF[k]; }); return Math.round(t * 10) / 10; }

  // ---------- the trip table ----------
  // (props: each day's sheet 2-1-0-0; squares: 2 a day to whoever's squares paid most; another pool linked in: 6-3-1-0;
  // the weekend's point calls, all together: 4-2-1-0)
  var TRIP = { seed: [10, 6, 3, 0], am: [4, 2, 1, 0], bingo: 2, props: [2, 1, 0, 0], squares: 2, pool: [6, 3, 1, 0], calls: [4, 2, 1, 0] };
  // points for places: a tie shares the points of the places it covers (two tied for 1st split 10 and 6)
  function placePts(rows, scale) {
    var out = {}, i = 0;
    while (i < rows.length) {
      var j = i; while (j + 1 < rows.length && rows[j + 1].place === rows[i].place) j++;
      var sum = 0; for (var k = i; k <= j; k++) sum += scale[k] || 0;
      for (k = i; k <= j; k++) out[rows[k].id] = Math.round((sum / (j - i + 1)) * 10) / 10;
      i = j + 1;
    }
    return out;
  }
  /* The trip table: { events: [{ key, name, live, pts: { u: points } }], rows: [{ id, name, me, pts, by: { key: points }, place }] }.
     am: { day: { player: fantasy points } } (live box scores; saved lines win); bingo: { day: { u: lines } } from each card;
     more: the extra games' events, already scored (props, squares, linked pools: seedline.js builds them with topPts and
     placePts). */
  function trip(board, lots, am, bingo, more) {
    var sl = slOf(board), games = board.games || [], events = [], names = {};
    (board.members || []).forEach(function (m) { names[m.id] = m; });
    if (sl.state !== "live" && sl.state !== "done") return { events: [], rows: [] };
    var S = standings(board, lots), ids = S.rows.map(function (r) { return r.id; });
    events.push({ key: "seed", name: "Seed Line", live: !S.over, pts: placePts(S.rows, TRIP.seed) });
    var D = days(games);
    Object.keys(sl.am || {}).sort().forEach(function (day) {
      var d = D.filter(function (x) { return x.day === day; })[0]; if (!d) return;
      var R = morningScore(board, day, (am || {})[day]);
      if (!R.draft.done) return;
      events.push({ key: "am:" + day, name: day, kind: "am", live: !d.games.every(function (g) { return g.final; }), pts: placePts(R.rows, TRIP.am) });
    });
    Object.keys(bingo || {}).sort().forEach(function (day) {
      var d = D.filter(function (x) { return x.day === day; })[0], b = bingo[day], first = ((sl.bfirst || {})[day]) || {};
      if (!d) return;
      var best = Math.max.apply(null, ids.map(function (u) { return b[u] || 0; }));
      if (!(best > 0)) return;
      var top = ids.filter(function (u) { return (b[u] || 0) === best; });
      if (top.length > 1) {
        var when = top.map(function (u) { return first[u] ? Date.parse(first[u]) : Infinity; }), early = Math.min.apply(null, when);
        if (early < Infinity) top = top.filter(function (u, i) { return when[i] === early; });
      }
      var pts = {}; top.forEach(function (u) { pts[u] = Math.round((TRIP.bingo / top.length) * 10) / 10; });
      events.push({ key: "bingo:" + day, name: day, kind: "bingo", live: !d.games.every(function (g) { return g.final; }), pts: pts });
    });
    (more || []).forEach(function (e) { if (e && e.pts) events.push(e); });
    var rows = ids.map(function (u) {
      var by = {}, tot = 0;
      events.forEach(function (e) { var v = e.pts[u] || 0; by[e.key] = v; tot += v; });
      var m = names[u] || { name: "Former member" };
      return { id: u, name: m.name, me: !!m.me, by: by, pts: Math.round(tot * 10) / 10, seed: (S.rows.filter(function (r) { return r.id === u; })[0] || {}).pts || 0 };
    });
    rows.sort(function (a, b) { return (b.pts - a.pts) || ((b.by.seed || 0) - (a.by.seed || 0)) || (b.seed - a.seed); });
    var place = 0;
    rows.forEach(function (r, i) { if (!i || rows[i - 1].pts !== r.pts) place = i + 1; r.place = place; });
    return { events: events, rows: rows, over: S.over && events.every(function (e) { return !e.live; }) };
  }

  // points to whoever has the most (ties share), as bingo does: { u: points } or {} when nobody has any
  function topPts(counts, ids, total) {
    var best = Math.max.apply(null, (ids || []).map(function (u) { return counts[u] || 0; }).concat([0])), out = {};
    if (!(best > 0)) return out;
    var top = ids.filter(function (u) { return (counts[u] || 0) === best; });
    top.forEach(function (u) { out[u] = Math.round((total / top.length) * 10) / 10; });
    return out;
  }

  // ---------- Chaos Bingo ----------
  var fin = function (c) { return c.games.filter(function (g) { return g.final && g.w && g.ap != null && g.bp != null; }); };
  var mar = function (g) { return Math.abs(g.ap - g.bp); };
  var wSeed = function (g) { return g.w === g.a ? g.as : g.bs; };
  var lSeed = function (g) { return g.w === g.a ? g.bs : g.as; };
  var loser = function (g) { return g.w === g.a ? g.b : g.a; };
  var any = function (arr, f) { return arr.some(f); };
  var xb = function (c, id) { return (c.sb || {})[id] || null; };   // ESPN's scoreboard for a game: { ot, half: [a, b] }
  var mineWon = function (c) { return fin(c).filter(function (g) { return c.mine[g.w]; }); };
  var myLines = function (c) { return (c.lines || []).filter(function (x) { return x.line; }); };
  /* Every square: kind "game" (any game that day), "mine" (your Seed Line teams), "am" (your morning players: only on a
     day with a morning draft), "hand" (tapped by you). A "game" square with `sb` needs ESPN's scoreboard and can be
     tapped too, in case it doesn't load. */
  var SQUARES = [
    { id: "dd", kind: "game", t: "A double-digit seed wins", f: function (c) { return any(fin(c), function (g) { return wSeed(g) >= 10; }); } },
    { id: "one25", kind: "game", t: "A 1 seed wins by 25+", f: function (c) { return any(fin(c), function (g) { return wSeed(g) === 1 && mar(g) >= 25; }); } },
    { id: "close3", kind: "game", t: "A game decided by 3 or fewer", f: function (c) { return any(fin(c), function (g) { return mar(g) <= 3; }); } },
    { id: "one", kind: "game", t: "A one-point game", f: function (c) { return any(fin(c), function (g) { return mar(g) === 1; }); } },
    { id: "s90", kind: "game", t: "A team scores 90", f: function (c) { return any(c.games, function (g) { return g.ap >= 90 || g.bp >= 90; }); } },
    { id: "s100", kind: "game", t: "A team hits 100", f: function (c) { return any(c.games, function (g) { return g.ap >= 100 || g.bp >= 100; }); } },
    { id: "u55", kind: "game", t: "A team finishes under 55", f: function (c) { return any(fin(c), function (g) { return g.ap < 55 || g.bp < 55; }); } },
    { id: "top4", kind: "game", t: "A top-4 seed goes home", f: function (c) { return any(fin(c), function (g) { return lSeed(g) <= 4; }); } },
    { id: "up5", kind: "game", t: "An upset of 5+ seed lines", f: function (c) { return any(fin(c), function (g) { return wSeed(g) - lSeed(g) >= 5; }); } },
    { id: "b30", kind: "game", t: "A 30-point blowout", f: function (c) { return any(fin(c), function (g) { return mar(g) >= 30; }); } },
    { id: "t165", kind: "game", t: "165+ combined in one game", f: function (c) { return any(c.games, function (g) { return g.ap + g.bp >= 165; }); } },
    { id: "rock", kind: "game", t: "Neither team reaches 65", f: function (c) { return any(fin(c), function (g) { return g.ap < 65 && g.bp < 65; }); } },
    { id: "dog10", kind: "game", t: "The lower seed wins by 10+", f: function (c) { return any(fin(c), function (g) { return wSeed(g) > lSeed(g) && mar(g) >= 10; }); } },
    { id: "two5", kind: "game", t: "Two games decided by 5 or fewer", f: function (c) { return fin(c).filter(function (g) { return mar(g) <= 5; }).length >= 2; } },
    { id: "ot", kind: "game", sb: true, t: "Overtime", f: function (c) { return any(c.games, function (g) { var x = xb(c, g.id); return !!(x && x.ot); }); } },
    { id: "ddhalf", kind: "game", sb: true, t: "A double-digit seed leads at the half", f: function (c) { return any(c.games, function (g) { var x = xb(c, g.id); return !!(x && x.half && (g.as >= 10 && x.half[0] > x.half[1] || g.bs >= 10 && x.half[1] > x.half[0])); }); } },
    { id: "blown", kind: "game", sb: true, t: "A 12-point halftime lead blown", f: function (c) { return any(fin(c), function (g) { var x = xb(c, g.id); if (!x || !x.half) return false; var d = x.half[0] - x.half[1]; return (d >= 12 && g.w === g.b) || (d <= -12 && g.w === g.a); }); } },
    { id: "m20", kind: "mine", t: "One of your teams wins by 20+", f: function (c) { return any(mineWon(c), function (g) { return mar(g) >= 20; }); } },
    { id: "mdd", kind: "mine", t: "Your double-digit seed wins", f: function (c) { return any(mineWon(c), function (g) { return wSeed(g) >= 10; }); } },
    { id: "m2", kind: "mine", t: "Two of your teams win", f: function (c) { return mineWon(c).length >= 2; } },
    { id: "mclose", kind: "mine", t: "One of your teams loses by 3 or fewer", f: function (c) { return any(fin(c), function (g) { return c.mine[loser(g)] && mar(g) <= 3; }); } },
    { id: "mdog", kind: "mine", t: "One of your teams wins as the lower seed", f: function (c) { return any(mineWon(c), function (g) { return wSeed(g) > lSeed(g); }); } },
    { id: "m85", kind: "mine", t: "One of your teams scores 85", f: function (c) { return any(c.games, function (g) { return (c.mine[g.a] && g.ap >= 85) || (c.mine[g.b] && g.bp >= 85); }); } },
    { id: "cap25", kind: "am", t: "Your captain scores 25 points", f: function (c) { return myLines(c).some(function (x) { return x.cap && x.line.pts >= 25; }); } },
    { id: "cap9", kind: "am", t: "Your captain is held under 10 points", f: function (c) { return myLines(c).some(function (x) { return x.cap && x.final && x.line.pts < 10; }); } },
    { id: "dbl", kind: "am", t: "One of your players has a double-double", f: function (c) { return myLines(c).some(function (x) { var l = x.line, k = [l.pts, l.reb, l.ast, l.stl, l.blk].filter(function (v) { return v >= 10; }).length; return k >= 2; }); } },
    { id: "reb12", kind: "am", t: "One of your players grabs 12 rebounds", f: function (c) { return myLines(c).some(function (x) { return x.line.reb >= 12; }); } },
    { id: "all8", kind: "am", t: "All your players score 8+", f: function (c) { var ls = c.lines || []; return ls.length > 0 && ls.every(function (x) { return x.line && x.line.pts >= 8; }); } },
    { id: "buzz", kind: "hand", t: "Buzzer-beater to win it" },
    { id: "tech", kind: "hand", t: "A coach gets a technical" },
    { id: "foul", kind: "hand", t: "Someone fouls out" },
    { id: "air", kind: "hand", t: "An airballed free throw" },
    { id: "review", kind: "hand", t: "A replay review drags past 3 minutes" },
    { id: "onions", kind: "hand", t: "Raftery says \"onions\"" },
    { id: "half", kind: "hand", t: "A shot from beyond half court goes in" },
    { id: "drought", kind: "hand", t: "A team goes 5 minutes without a point" },
    { id: "cry", kind: "hand", t: "The broadcast finds a crying fan" },
    { id: "parent", kind: "hand", t: "A player's parent on camera" },
    { id: "stand", kind: "hand", t: "A dunk gets the whole room up" },
  ];
  var SQ = {}; SQUARES.forEach(function (s) { SQ[s.id] = s; });

  function hash(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { var a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function take(list, k, r) { var a = list.slice(), out = []; while (out.length < k && a.length) out.push(a.splice(Math.floor(r() * a.length), 1)[0]); return out; }
  /* Your card for a day: 25 square ids, "free" in the middle. The same for everyone who looks at it (the pool code, your
     id and the day pick it). mine: you have Seed Line teams; am: there's a morning draft that day. house: the owner's own
     squares in play that day ([{ id, t }], FK.slMore.houseOn): up to three of them take honor-system spots. */
  function card(pool, uid, day, mine, am, house) {
    var r = rng(hash(pool + "|" + uid + "|" + day)), of = function (k) { return SQUARES.filter(function (s) { return s.kind === k; }); };
    var nHouse = Math.min(3, (house || []).length), nAm = am ? 3 : 0, nMine = mine ? 5 : 0, nHand = (am ? 7 : 8) - nHouse, nGame = 24 - nAm - nMine - nHand - nHouse;
    var ids = take(of("am"), nAm, r).concat(take(of("mine"), nMine, r), take(of("game"), nGame, r), take(of("hand"), nHand, r), nHouse ? take(house, nHouse, r) : []).map(function (s) { return s.id; });
    // shuffle, then the free square in the middle
    for (var i = ids.length - 1; i > 0; i--) { var j = Math.floor(r() * (i + 1)), t = ids[i]; ids[i] = ids[j]; ids[j] = t; }
    ids.splice(12, 0, "free");
    return ids;
  }
  /* The marks on a card: [{ id, t, kind, on, by: "auto" | "hand" | "free", tap (you can tap it) }]. ctx: { games (that
     day's), sb, mine: { team: true }, lines: [{ cap, final, line }] }; hand: the ids you've tapped; house: the owner's
     squares ([{ id, t }]), tapped like the honor-system ones. */
  function marks(ids, ctx, hand, house) {
    var tapped = {}, hs = {}; (hand || []).forEach(function (id) { tapped[id] = true; });
    (house || []).forEach(function (h) { hs[h.id] = { id: h.id, t: h.t, kind: "house" }; });
    return ids.map(function (id) {
      if (id === "free") return { id: id, t: "Free", kind: "free", on: true, by: "free", tap: false };
      var s = SQ[id] || hs[id] || { id: id, t: id, kind: "hand" }, auto = false;
      if (s.f) { try { auto = !!s.f(ctx); } catch (e) { auto = false; } }
      var canTap = s.kind === "hand" || s.kind === "house" || !!s.sb;
      return { id: id, t: s.t, kind: s.kind, on: auto || (canTap && !!tapped[id]), by: auto ? "auto" : tapped[id] && canTap ? "hand" : null, tap: canTap && !auto };
    });
  }
  // completed lines on a marked card: rows, columns and both diagonals
  function lines(m) {
    var on = function (i) { return !!(m[i] && m[i].on); }, n = 0, out = [];
    for (var r = 0; r < 5; r++) { var row = [0, 1, 2, 3, 4].map(function (c) { return r * 5 + c; }); if (row.every(on)) out.push(row); }
    for (var c = 0; c < 5; c++) { var col = [0, 1, 2, 3, 4].map(function (r2) { return r2 * 5 + c; }); if (col.every(on)) out.push(col); }
    [[0, 6, 12, 18, 24], [4, 8, 12, 16, 20]].forEach(function (d) { if (d.every(on)) out.push(d); });
    n = out.length;
    return { n: n, cells: out };
  }

  // ---------- the pools list's one line ----------
  function status(board, now, pools) {
    now = now == null ? Date.now() : ms(now);
    var sl = slOf(board), P = pools || (root.FK && root.FK.pools), lots = P ? P.calLots(board.games || []) : [];
    if (!lots.length) return { text: "Field set on Selection Sunday", tone: "wait" };
    var me = ((board.members || []).filter(function (m) { return m.me; })[0] || {}).id;
    if (sl.state !== "live" && sl.state !== "done") return { text: board.projected ? "Practice draft on the projected field" : "Seed Line Draft not started", tone: "wait" };
    var D = draft(sl, lots);
    if (!D.done) return D.up === me ? { text: "You're on the clock: a " + D.line + " seed", tone: "todo" } : { text: "Seed Line Draft: pick " + (D.n + 1) + " of " + D.total, tone: "ok" };
    var S = standings(board, lots), row = S.rows.filter(function (r) { return r.me; })[0];
    var open = Object.keys(sl.am || {}).map(function (d) { return morning(sl.am[d], sl.size); }).filter(function (x) { return !x.done; })[0];
    if (open && open.up === me) return { text: "You're up in the morning draft", tone: "todo" };
    if (!row) return { text: "", tone: "ok" };
    var ord = P && P.ord ? P.ord(row.place) : String(row.place);
    return { text: (S.over ? "Finished " : "") + ord + " of " + S.rows.length + ", " + row.pts + " pts", tone: S.over ? (row.place === 1 ? "won" : "done") : "ok" };
  }

  var api = { PER_LINE: PER_LINE, LINES: LINES, SLOTS: SLOTS, picker: picker, lineAt: lineAt, winPts: winPts, slOf: slOf, draft: draft, standings: standings, owners: owners,
    days: days, morningOrder: morningOrder, TRIP: TRIP, placePts: placePts, topPts: topPts, trip: trip, mmffPts: mmffPts, morning: morning, morningScore: morningScore, SQUARES: SQUARES, card: card, marks: marks, lines: lines, status: status };
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.FK = root.FK || {}; root.FK.slCore = api; }
})(typeof window !== "undefined" ? window : this);
