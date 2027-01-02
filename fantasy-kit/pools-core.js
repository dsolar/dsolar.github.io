/* Draft Lab's March Madness pools: the rules, with no page attached (node --test tests/fantasypools.test.mjs).
   The server (tools/fantasykit_pools.sql) keeps the games and the picks and enforces the locks; everything here works
   from a board as mm_board returns it: { games: [{ id, round, region, day, tip, a, b, as, bs, ap, bp, w, final }],
   members: [{ id, name, me }], picks: [{ user, slot, team }] } (a pick's team is null while it's hidden from you).

   FK.pools.days(games)              survivor's days: every date with a game from the first round on, in order
   FK.pools.survivor(board, now)     { days, rows, winners, status }: who's alive, each entry's picks and results
   FK.pools.choices(board, day, uid, now)  the teams you can take on a day, and why the others are out
   FK.pools.five(board, now)         { rows, lock, locked }: each entry's five teams, points and points still possible
   FK.pools.fiveCheck(board, teams)  { ok, seeds, why }: five different teams in the field whose seeds reach 25
   FK.pools.xPts(team)               expected points in the 5-team game, from the hub's tournament sim (teams.json r)
   FK.pools.winProb(a, b)            a's chance to beat b on a neutral floor, from the hub's ratings

   NFL survivor, season long (board.games from pk_games: { id, week, kickoff, away, home, ap, hp, final, line }):
   FK.pools.nflWeeks(games)          the pool's weeks, each with its games, first and last kickoff
   FK.pools.nfl(board, now)          { weeks, rows, winners, status }: who's alive, each entry's picks and results
   FK.pools.nflChoices(board, week, uid, now)  that week's teams, why the others are out, and each one's chance to win
   FK.pools.lineProb(line)           the home team's chance to win from its spread (a 3-point favorite wins about 59%)

   Postseason (board.games from po_games: { id, round, label, conf, kickoff, a, b, an, bn, ap, bp, w, final, line }):
   FK.pools.bowls(board, now)        { rows, n, done }: each entry's points, right and wrong picks, points still possible
   FK.pools.bowlGames(games, now)   the bowl games still in play: canceled and replaced placeholders drop out
   FK.pools.bowlsCheck(picks, n)     { ok, why }: each confidence number used once, from 1 to n
   FK.pools.autoRank(games, picks, prob)  the numbers reassigned so the surest picks carry the most
   FK.pools.bracket(field, picks)    the NFL bracket your picks make: each conference's games by round, reseeded
   FK.pools.nflpo(board, now)        { rows, done }: each entry's points, points still possible, champion
   FK.pools.nflff(board, stats)      playoff fantasy: each entry's lineup and points by round, and its total
   FK.pools.ffSlots(slot)            the positions a lineup spot takes (FLEX: RB, WR or TE) */
(function (root) {
  "use strict";
  // every win scores by its round: 1, 2, 4, 8, 16, 32 (Opening Round wins don't count)
  var PTS = [0, 1, 2, 4, 8, 16, 32];
  var ROUNDS = ["Opening Round", "First round", "Second round", "Sweet 16", "Elite Eight", "Final Four", "Title game"];
  var MIN_SEEDS = 25, SD = 11;
  var ms = function (t) { return typeof t === "number" ? t : Date.parse(t); };

  function seedOf(games, team) {
    for (var i = 0; i < games.length; i++) { var g = games[i]; if (g.a === team && g.as != null) return g.as; if (g.b === team && g.bs != null) return g.bs; }
    return null;
  }
  // the field: everyone in an Opening Round or first-round game (a projected bracket's Opening Round losers included)
  function field(games) {
    var out = {};
    games.forEach(function (g) { if (g.round <= 1) [[g.a, g.as], [g.b, g.bs]].forEach(function (x) { if (x[0] && x[1] != null) out[x[0]] = x[1]; }); });
    return out;
  }
  function days(games) {
    var by = {};
    games.forEach(function (g) { if (g.round >= 1) (by[g.day] = by[g.day] || []).push(g); });
    return Object.keys(by).sort().map(function (d, i) {
      var gs = by[d].slice().sort(function (x, y) { return ms(x.tip) - ms(y.tip); });
      return { n: i + 1, day: d, round: Math.min.apply(null, gs.map(function (g) { return g.round; })), games: gs,
        first: ms(gs[0].tip), lock: Math.max.apply(null, gs.map(function (g) { return ms(g.tip); })), done: gs.every(function (g) { return g.final; }) };
    });
  }
  var gameOn = function (day, team) { return day.games.filter(function (g) { return g.a === team || g.b === team; })[0] || null; };
  var picksBy = function (board) {
    var by = {};
    (board.picks || []).forEach(function (p) { (by[p.user] = by[p.user] || {})[p.slot] = p.team; });
    return by;
  };

  /* Survivor. A pick wins when its team wins; a loss, or no pick by the time the day's last game has tipped, is out.
     The last one standing wins (in a pool of more than one). When everyone still alive goes out on the same day, or
     more than one survives the title game, the tiebreaker is the highest combined seeds of their winning picks; a tie
     there splits it. */
  var topSeeds = function (rs) {
    var hi = Math.max.apply(null, rs.map(function (r) { return r.seeds; }));
    return rs.filter(function (r) { return r.seeds === hi; }).map(function (r) { return r.id; });
  };
  function survivor(board, now) {
    now = now == null ? Date.now() : ms(now);
    var ds = days(board.games || []), by = picksBy(board), winners = null, status = "open";
    var rows = (board.members || []).map(function (m) { return { id: m.id, name: m.name, me: !!m.me, alive: true, out: null, wins: 0, seeds: 0, cells: {} }; });
    for (var k = 0; k < ds.length && !winners; k++) {
      var day = ds[k], alive = rows.filter(function (r) { return r.alive; }), lost = [];
      if (!alive.length) break;
      alive.forEach(function (r) {
        var mine = by[r.id] || {}, has = Object.prototype.hasOwnProperty.call(mine, "d" + day.n), team = mine["d" + day.n];
        if (!has) {
          if (now >= day.lock) { r.cells[day.n] = { miss: true }; lost.push(r); } else r.cells[day.n] = { none: true };
          return;
        }
        if (team == null) { r.cells[day.n] = { hidden: true }; return; }
        var g = gameOn(day, team);
        if (!g) { r.cells[day.n] = { team: team, bad: true }; return; }
        if (g.final && g.w) {
          if (g.w === team) { r.wins++; r.seeds += seedOf(board.games, team) || 0; r.cells[day.n] = { team: team, win: true, game: g.id }; }
          else { r.cells[day.n] = { team: team, loss: true, game: g.id }; lost.push(r); }
        } else r.cells[day.n] = { team: team, live: ms(g.tip) <= now, game: g.id };
      });
      if (lost.length && lost.length === alive.length) { winners = topSeeds(alive); status = "done"; break; }
      lost.forEach(function (r) { r.alive = false; r.out = day.n; });
      var left = rows.filter(function (r) { return r.alive; });
      // the last one standing wins as soon as everyone else is out, even with his own pick still to play
      if (rows.length > 1 && left.length === 1) { winners = [left[0].id]; status = "done"; }
    }
    if (!winners && ds.length && ds[ds.length - 1].round === 6 && ds[ds.length - 1].done) { winners = topSeeds(rows.filter(function (r) { return r.alive; })); status = "done"; }
    rows.forEach(function (r) { r.winner = !!winners && winners.indexOf(r.id) >= 0; });
    rows.sort(function (a, b) { return (b.winner - a.winner) || (b.alive - a.alive) || ((b.out || 99) - (a.out || 99)) || (b.seeds - a.seeds) || (b.wins - a.wins) || String(a.name).localeCompare(String(b.name)); });
    return { days: ds, rows: rows, winners: winners, status: status };
  }

  // the teams you can take on a day: each with its game, and a reason when it's not available
  function choices(board, dayN, uid, now) {
    now = now == null ? Date.now() : ms(now);
    var ds = days(board.games || []), day = ds[dayN - 1];
    if (!day) return [];
    var mine = picksBy(board)[uid] || {}, used = {};
    Object.keys(mine).forEach(function (s) { if (s !== "d" + dayN && mine[s]) used[mine[s]] = +s.slice(1); });
    var out = [];
    day.games.forEach(function (g) {
      [[g.a, g.as, g.b, g.bs], [g.b, g.bs, g.a, g.as]].forEach(function (x) {
        if (!x[0]) return;
        var why = ms(g.tip) <= now || g.final ? "Tipped off" : used[x[0]] ? "Used on day " + used[x[0]] : dayN === 1 && x[1] != null && x[1] <= 2 ? "No 1 or 2 seeds on day 1" : null;
        out.push({ team: x[0], seed: x[1], opp: x[2], oppSeed: x[3], tip: ms(g.tip), game: g, why: why, picked: mine["d" + dayN] === x[0] });
      });
    });
    return out;
  }

  /* The 5-team game: five teams whose seeds add up to 25 or more, locked at the first round's first tip. Ties on points
     go to the higher combined seeds, then the deepest run (best team's wins, then the next best, and so on), then split. */
  var deeper = function (a, b) {
    for (var i = 0; i < Math.max(a.length, b.length); i++) { var d = (b[i] || 0) - (a[i] || 0); if (d) return d; }
    return 0;
  };
  function fiveCheck(board, teams) {
    var f = field(board.games || []), seeds = 0, uniq = {};
    for (var i = 0; i < teams.length; i++) {
      if (uniq[teams[i]]) return { ok: false, seeds: seeds, why: "Pick five different teams." };
      uniq[teams[i]] = 1;
      if (f[teams[i]] == null) return { ok: false, seeds: seeds, why: "One of those teams isn't in the field." };
      if ((board.games || []).some(function (g) { return g.round === 0 && g.final && g.w && g.w !== teams[i] && (g.a === teams[i] || g.b === teams[i]); }))
        return { ok: false, seeds: seeds, why: "One of those teams lost in the Opening Round." };
      seeds += f[teams[i]];
    }
    if (teams.length !== 5) return { ok: false, seeds: seeds, why: teams.length < 5 ? "Pick " + (5 - teams.length) + " more." : "Pick only five." };
    if (seeds < MIN_SEEDS) return { ok: false, seeds: seeds, why: "Your seeds add up to " + seeds + ". They need to reach " + MIN_SEEDS + "." };
    return { ok: true, seeds: seeds, why: "" };
  }
  function five(board, now) {
    now = now == null ? Date.now() : ms(now);
    var games = board.games || [], by = picksBy(board), pts = {}, won = {}, lost = {};
    games.forEach(function (g) {
      if (!g.final || !g.w) return;
      var loser = g.w === g.a ? g.b : g.a;
      if (loser) lost[loser] = true;
      if (g.round >= 1) { pts[g.w] = (pts[g.w] || 0) + PTS[g.round]; won[g.w] = Math.max(won[g.w] || 0, g.round); }
    });
    var r1 = games.filter(function (g) { return g.round === 1; }).map(function (g) { return ms(g.tip); });
    var lock = r1.length ? Math.min.apply(null, r1) : null;
    var rows = (board.members || []).map(function (m) {
      var mine = by[m.id] || {}, slots = Object.keys(mine).filter(function (s) { return s[0] === "f"; }).sort();
      var teams = slots.map(function (s) {
        var t = mine[s];
        if (t == null) return { hidden: true };
        var left = 0;
        if (!lost[t]) for (var r = (won[t] || 0) + 1; r <= 6; r++) left += PTS[r];
        return { team: t, seed: seedOf(games, t), pts: pts[t] || 0, wins: won[t] || 0, alive: !lost[t], left: left };
      });
      var total = teams.reduce(function (a, x) { return a + (x.pts || 0); }, 0);
      return { id: m.id, name: m.name, me: !!m.me, teams: teams, picked: slots.length === 5, points: total,
        seeds: teams.reduce(function (a, x) { return a + (x.seed || 0); }, 0),
        deep: teams.map(function (x) { return x.wins || 0; }).sort(function (a, b) { return b - a; }),
        max: total + teams.reduce(function (a, x) { return a + (x.left || 0); }, 0) };
    });
    var cmp = function (a, b) { return (b.points - a.points) || (b.seeds - a.seeds) || deeper(a.deep, b.deep); };
    rows.sort(function (a, b) { return cmp(a, b) || (b.max - a.max) || String(a.name).localeCompare(String(b.name)); });
    var place = 0;
    rows.forEach(function (r, i) { if (!i || cmp(rows[i - 1], r)) place = i + 1; r.place = place; });
    var titleDone = games.some(function (g) { return g.round === 6 && g.final; });
    return { rows: rows, lock: lock, locked: lock != null && now >= lock, done: titleDone,
      winners: titleDone ? rows.filter(function (r) { return r.place === 1 && r.picked; }).map(function (r) { return r.id; }) : null };
  }

  /* March Madness Calcutta (kind "calcutta"): friends auction off the field, the winning bids make the pot, and every
     win pays the team's owner a share of the pot that grows by round. The auction lives in board.pool.extra.cal (see
     tools/fantasykit_pools_calcutta.sql): { pay: [% a win pays, by round 1-6], open, reset, cap, order, state, queue,
     live: { lot, bid, by, ends }, sold: { lot: { u, n, p } }, passed }. A lot is a team, or a First Four pair ("a+b"). */
  var CAL_WINS = [32, 16, 8, 4, 2, 1];
  var CAL_PAY = [0.5, 1, 2, 4, 8, 20];
  function calPay(cal) { var p = cal && cal.pay; return p && p.length === 6 ? p.map(Number) : CAL_PAY.slice(); }
  // how much of the pot the shares pay in all (100 when they're right)
  function calPayTotal(pay) { var t = 0; for (var i = 0; i < 6; i++) t += (+pay[i] || 0) * CAL_WINS[i]; return Math.round(t * 1000) / 1000; }
  // the field's lots, from the games: every Opening Round game is a pair, every other first-round team a single
  function calLots(games) {
    var ff = {}, out = [], seen = {}, R = { East: 0, West: 1, South: 2, Midwest: 3 };
    (games || []).forEach(function (g) { if (g.round === 0 && g.a && g.b) { ff[g.a] = g; ff[g.b] = g; } });
    (games || []).forEach(function (g) {
      if (g.round === 0 && g.a && g.b) {
        var t = [g.a, g.b].sort(function (x, y) { return x < y ? -1 : x > y ? 1 : 0; }), k = t.join("+");
        if (!seen[k]) { seen[k] = 1; out.push({ k: k, t: t, s: g.as != null ? g.as : g.bs, r: g.region }); }
      }
      if (g.round === 1) [[g.a, g.as], [g.b, g.bs]].forEach(function (x) {
        if (x[0] && !ff[x[0]] && !seen[x[0]]) { seen[x[0]] = 1; out.push({ k: x[0], t: [x[0]], s: x[1], r: g.region }); }
      });
    });
    return out.sort(function (a, b) { return ((R[a.r] != null ? R[a.r] : 9) - (R[b.r] != null ? R[b.r] : 9)) || ((a.s || 99) - (b.s || 99)) || (a.k < b.k ? -1 : 1); });
  }
  // a lot's share of the pot it should earn, from the hub's sim (teams.json r: the chance to reach the field, then to
  // win each round): for a pair, either team's run counts
  function calValue(lot, teams, pay) {
    pay = pay || CAL_PAY;
    var r0 = 0, x = 0, have = false;
    (lot.t || []).forEach(function (id) { var t = teams && teams[id]; if (t && t.r && t.r[0] > 0) { have = true; r0 += t.r[0]; } });
    if (!have || !(r0 > 0)) return null;
    for (var k = 1; k <= 6; k++) {
      var pk = 0;
      (lot.t || []).forEach(function (id) { var t = teams && teams[id]; if (t && t.r && t.r[k] != null) pk += t.r[k]; });
      x += (pk / r0) * (+pay[k - 1] || 0);
    }
    return x;
  }
  /* The standings: { lots, pot, sold, rows, state, live, done }. lots: each with its sale, wins by round, whether it's
     still alive and what it has earned. rows: everyone who bought a team (members, and names the owner entered), with
     what they spent and earned, net, and what they could still earn if all their teams kept winning. */
  function calcutta(board, now) {
    now = now == null ? Date.now() : ms(now);
    var ex = (board.pool && board.pool.extra) || {}, cal = ex.cal || {}, pay = calPay(cal), sold = cal.sold || {}, games = board.games || [];
    var lots = calLots(games), byTeam = {}, pot = 0;
    lots.forEach(function (l) { l.t.forEach(function (id) { byTeam[id] = l; }); l.sale = sold[l.k] || null; l.wins = []; l.out = {}; l.earnedPct = 0; if (l.sale) pot += +l.sale.p || 0; });
    var titleDone = false;
    games.forEach(function (g) {
      if (!g.final || !g.w) return;
      var loser = g.w === g.a ? g.b : g.a, lw = byTeam[g.w], ll = byTeam[loser];
      if (ll) ll.out[loser] = true;
      if (g.round >= 1 && lw) { lw.wins.push(g.round); lw.earnedPct += +pay[g.round - 1] || 0; }
      if (g.round === 6) titleDone = true;
    });
    lots.forEach(function (l) {
      l.alive = !titleDone && l.t.some(function (id) { return !l.out[id]; });
      var best = l.wins.length ? Math.max.apply(null, l.wins) : 0, left = 0;
      if (l.alive) for (var r = best + 1; r <= 6; r++) left += +pay[r - 1] || 0;
      l.leftPct = left;
      l.earned = Math.round(pot * l.earnedPct) / 100;
    });
    var names = {}, rows = {}, mine = {};
    (board.members || []).forEach(function (m) { names[m.id] = m.name; if (m.me) mine[m.id] = true; });
    (board.members || []).forEach(function (m) { rows[m.id] = { id: m.id, name: m.name, me: !!m.me, guest: false, lots: [], spent: 0, earned: 0, leftPct: 0, alive: 0 }; });
    lots.forEach(function (l) {
      if (!l.sale) return;
      var key = l.sale.u || ("n:" + (l.sale.n || "?"));
      var row = rows[key] || (rows[key] = { id: key, name: l.sale.u ? (names[l.sale.u] || "Former member") : (l.sale.n || "?"), me: !!mine[l.sale.u], guest: !l.sale.u, lots: [], spent: 0, earned: 0, leftPct: 0, alive: 0 });
      row.lots.push(l); row.spent += +l.sale.p || 0; row.earned += l.earned; row.leftPct += l.leftPct; if (l.alive) row.alive++;
    });
    var list = Object.keys(rows).map(function (k) { var r = rows[k]; r.earned = Math.round(r.earned * 100) / 100; r.net = Math.round((r.earned - r.spent) * 100) / 100; r.left = Math.round(pot * r.leftPct) / 100; return r; })
      .filter(function (r) { return r.lots.length || !r.guest; });
    list.sort(function (a, b) { return (b.net - a.net) || (b.earned - a.earned) || (b.left - a.left) || (a.name < b.name ? -1 : 1); });
    var place = 0;
    list.forEach(function (r, i) { if (!i || list[i - 1].net !== r.net || list[i - 1].earned !== r.earned) place = i + 1; r.place = place; });
    var nSold = lots.filter(function (l) { return l.sale; }).length;
    return { lots: lots, pot: pot, sold: nSold, pay: pay, rows: list, state: cal.state || "setup", live: cal.live || null, queue: cal.queue || [], cap: cal.cap != null ? +cal.cap : null,
      done: titleDone, started: games.some(function (g) { return g.round >= 1 && ms(g.tip) <= now; }) };
  }

  // expected points from the hub's sim: its chance to win each round (given it makes the field) times the round's points
  function xPts(t) {
    if (!t || !t.r || !(t.r[0] > 0)) return null;
    var x = 0;
    for (var k = 1; k <= 6 && k < t.r.length; k++) x += (t.r[k] / t.r[0]) * PTS[k];
    return x;
  }
  function normCdf(z) {
    var t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2);
    var q = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z > 0 ? 1 - q : q;
  }
  function winProb(a, b) { return a && b && a.bpi != null && b.bpi != null ? normCdf((a.bpi - b.bpi) / SD) : null; }

  /* NFL survivor. One team a week to win outright, from the pool's first week through week 18, never the same team
     twice. A loss or a tie, or no pick by the week's last kickoff, is out. The last one standing wins; when everyone
     still alive goes out the same week, or more than one makes it through week 18, they split it. */
  var NFL_LAST = 18;
  function nflWeeks(games) {
    var by = {};
    (games || []).forEach(function (g) { (by[g.week] = by[g.week] || []).push(g); });
    return Object.keys(by).map(Number).sort(function (a, b) { return a - b; }).map(function (w) {
      var gs = by[w].slice().sort(function (x, y) { return ms(x.kickoff) - ms(y.kickoff); });
      return { week: w, games: gs, first: ms(gs[0].kickoff), lock: Math.max.apply(null, gs.map(function (g) { return ms(g.kickoff); })), done: gs.every(function (g) { return g.final; }) };
    });
  }
  var nflGame = function (wk, team) { return wk.games.filter(function (g) { return g.away === team || g.home === team; })[0] || null; };
  var nflWon = function (g, team) { var mine = team === g.home ? g.hp : g.ap, them = team === g.home ? g.ap : g.hp; return mine > them; };
  function nfl(board, now) {
    now = now == null ? Date.now() : ms(now);
    var ws = nflWeeks(board.games), by = picksBy(board), winners = null, status = "open";
    var rows = (board.members || []).map(function (m) { return { id: m.id, name: m.name, me: !!m.me, alive: true, out: null, wins: 0, margin: 0, cells: {} }; });
    for (var k = 0; k < ws.length && !winners; k++) {
      var wk = ws[k], alive = rows.filter(function (r) { return r.alive; }), lost = [], open = false;
      if (!alive.length) break;
      alive.forEach(function (r) {
        var mine = by[r.id] || {}, slot = "w" + wk.week, has = Object.prototype.hasOwnProperty.call(mine, slot), team = mine[slot];
        if (!has) {
          if (now >= wk.lock) { r.cells[wk.week] = { miss: true }; lost.push(r); } else { r.cells[wk.week] = { none: true }; open = true; }
          return;
        }
        if (team == null) { r.cells[wk.week] = { hidden: true }; open = true; return; }
        var g = nflGame(wk, team);
        if (!g) { r.cells[wk.week] = { team: team, bad: true }; return; }
        if (g.final) {
          var opp = team === g.home ? g.away : g.home;
          if (nflWon(g, team)) { r.wins++; r.margin += Math.abs(g.hp - g.ap); r.cells[wk.week] = { team: team, opp: opp, win: true, game: g.id }; }
          else { r.cells[wk.week] = { team: team, opp: opp, loss: true, tie: g.hp === g.ap, game: g.id }; lost.push(r); }
        } else { r.cells[wk.week] = { team: team, live: ms(g.kickoff) <= now, game: g.id }; open = true; }
      });
      if (lost.length && lost.length === alive.length && !open) { winners = alive.map(function (r) { return r.id; }); status = "done"; break; }
      lost.forEach(function (r) { r.alive = false; r.out = wk.week; });
      var left = rows.filter(function (r) { return r.alive; });
      if (rows.length > 1 && left.length === 1) { winners = [left[0].id]; status = "done"; }
      if (open) break; // later weeks wait on this one
    }
    var last = ws[ws.length - 1];
    if (!winners && last && last.week === NFL_LAST && last.done) { winners = rows.filter(function (r) { return r.alive; }).map(function (r) { return r.id; }); status = "done"; }
    rows.forEach(function (r) { r.winner = !!winners && winners.indexOf(r.id) >= 0; });
    rows.sort(function (a, b) { return (b.winner - a.winner) || (b.alive - a.alive) || ((b.out || 99) - (a.out || 99)) || (b.wins - a.wins) || String(a.name).localeCompare(String(b.name)); });
    return { weeks: ws, rows: rows, winners: winners, status: status };
  }
  // the home team's chance to win from its spread (negative is favored), a normal curve with a 13.5-point spread
  var lineProb = function (line) { return line == null ? null : normCdf(-Number(line) / 13.5); };
  function nflChoices(board, week, uid, now) {
    now = now == null ? Date.now() : ms(now);
    var wk = nflWeeks(board.games).filter(function (w) { return w.week === week; })[0];
    if (!wk) return [];
    var mine = picksBy(board)[uid] || {}, used = {};
    Object.keys(mine).forEach(function (s) { if (s !== "w" + week && mine[s]) used[mine[s]] = +s.slice(1); });
    var out = [];
    wk.games.forEach(function (g) {
      var ph = lineProb(g.line);
      [[g.home, g.away, ph, true], [g.away, g.home, ph == null ? null : 1 - ph, false]].forEach(function (x) {
        var why = ms(g.kickoff) <= now || g.final ? "Kicked off" : used[x[0]] ? "Used in week " + used[x[0]] : null;
        out.push({ team: x[0], opp: x[1], home: x[3], p: x[2], kickoff: ms(g.kickoff), game: g, why: why, picked: mine["w" + week] === x[0] });
      });
    });
    return out;
  }

  /* Bowl pick'em: a right pick scores its confidence number. Ties go to more right picks, then the closest guess at
     the title game's total points (once it's final), then they share the place. */
  var tbOff = function (tb, total) { return tb == null || total == null ? Infinity : Math.abs(tb - total); };
  /* The bowl games a pool actually plays. ESPN lists every bowl as a blank placeholder in November and fills in the
     teams after selection day. A canceled game, a placeholder still blank two days after the matchups come out (ESPN
     replaced it with a new game), or any game that kicks off with no teams drops out, so it can't hold a confidence
     number or keep the pool from finishing. Playoff rounds 2 to 4 stay blank until their teams are known. */
  /* A bowl's badge. No free feed carries the bowls' own logos (ESPN's game data has team logos but none for bowls),
     so each bowl gets a drawn badge: its short name on a color of its own, the playoff games in gold, the title game
     in black and gold. A real logo file can go in BOWL_LOGO, keyed by the badge's short name
     ("Gasparilla": "/assets/bowls/gasparilla.png"), and it's drawn instead. bowlTitle: the name to show, the playoff
     games saying which round first ("Playoff quarterfinal, Vrbo Fiesta Bowl"). */
  var BOWL_LOGO = {};
  var BOWL_TWO = ["Boca Raton", "Myrtle Beach", "Puerto Rico", "New Orleans", "Armed Forces", "New Mexico", "Music City", "Las Vegas", "First Responder", "San Juan", "Idaho Potato", "Duke's Mayo", "68 Ventures", "Pop-Tarts", "Salute to Veterans", "LA Bowl"];
  var BOWL_C = ["#9E1B32", "#13294B", "#0B6E4F", "#C4561C", "#5B2A86", "#0E6C8A", "#7A1F2B", "#2F4F2F", "#8A5A00", "#1F3A93"];
  var bowlClean = function (label) { return String(label || "").replace(/ Presented by .*$/i, "").replace(/ Game$/i, ""); };
  function bowlShort(label) {
    var n = bowlClean(label);
    if (/National Championship/i.test(n)) return { key: "Title", cfp: 4 };
    if (/Playoff First Round/i.test(n)) return { key: "First Round", cfp: 1 };
    var inner = n.match(/(?:Quarterfinal|Semifinal) at the (.*)$/i), base = inner ? inner[1] : n, cfp = inner ? (/Semifinal/i.test(n) ? 3 : 2) : 0;
    if (/Frisco Football Classic/i.test(base)) return { key: "Frisco Classic", cfp: cfp };
    // whole words only: "Gasparilla Bowl" isn't the LA Bowl
    var low = " " + base.toLowerCase() + " ", two = BOWL_TWO.filter(function (w) { return low.indexOf(" " + w.toLowerCase() + " ") >= 0; })[0];
    if (two) return { key: two.replace(/ Bowl$/, ""), cfp: cfp };
    var m = base.match(/([\wʻ'.&-]+)\s+(?:Bowl|Classic)\b/i) || base.match(/([\wʻ'.&-]+)\s*$/);
    return { key: m && !/^(Bowl|Classic)$/i.test(m[1]) ? m[1] : base, cfp: cfp };
  }
  function bowlTitle(label) {
    var n = bowlClean(label);
    return /Playoff First Round/i.test(n) ? "Playoff first round" : /Quarterfinal at the /i.test(n) ? "Playoff quarterfinal, " + n.replace(/.*Quarterfinal at the /i, "")
      : /Semifinal at the /i.test(n) ? "Playoff semifinal, " + n.replace(/.*Semifinal at the /i, "") : /National Championship/i.test(n) ? "National championship" : n;
  }
  function bowlBadge(label, px) {
    px = px || 52;
    var e = function (x) { return String(x).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
    var k = bowlShort(label), h = Math.round(px * 0.9), src = BOWL_LOGO[k.key];
    if (src) return '<span class="bw-badge img" style="width:' + px + "px;height:" + h + 'px"><img src="' + e(src) + '" alt="" loading="lazy"></span>';
    var hsh = 0; for (var i = 0; i < k.key.length; i++) hsh = (hsh * 31 + k.key.charCodeAt(i)) >>> 0;
    // small words drop off ("Salute to Veterans" reads SALUTE VETERANS), two lines at most, and the longest word sets
    // the size so a name never breaks mid-word
    var all = k.key.toUpperCase().split(/\s+/), words = all.length > 2 ? all.filter(function (w) { return !/^(TO|THE|OF|AND|&)$/.test(w); }).slice(0, 2) : all;
    var long = Math.max.apply(null, words.map(function (w) { return w.length; }));
    var fs = Math.min(16, Math.max(8, Math.floor(((px - 8) / (long * 0.6)) * 2) / 2));
    return '<span class="bw-badge' + (k.cfp ? " cfp" : "") + (k.cfp === 4 ? " title" : "") + '" style="width:' + px + "px;height:" + h + "px;--bc:" + BOWL_C[hsh % BOWL_C.length] + '" aria-hidden="true"><i>' + (k.cfp ? "CFP" : "BOWL") + '</i><b style="font-size:' + fs + 'px">' + words.map(e).join("<br>") + "</b></span>";
  }
  function bowlGames(games, now) {
    now = now == null ? Date.now() : ms(now);
    var setAt = ms(CAL.bowlsSet + "T12:00:00Z") + 2 * 864e5;
    return (games || []).filter(function (g) {
      if (/CANCEL/i.test(g.status || "")) return false;
      var blank = !g.a || !g.b;
      if (blank && ms(g.kickoff) <= now) return false;
      if (blank && !(g.round > 0) && now > setAt) return false;
      return true;
    });
  }
  function bowls(board, now) {
    now = now == null ? Date.now() : ms(now);
    var games = bowlGames(board.games, now), by = {}, n = games.length;
    (board.picks || []).forEach(function (p) { (by[p.user] = by[p.user] || {})[p.slot] = p; });
    var title = games.filter(function (g) { return g.round === 4; })[0], total = title && title.final ? (title.ap || 0) + (title.bp || 0) : null;
    // someone else's picks stay hidden until each game kicks off, so for them the games still to come are unknown:
    // their max counts every number they haven't played yet (an upper bound), and nothing says their picks are missing
    var future = games.some(function (g) { return ms(g.kickoff) > now; }), all = n * (n + 1) / 2;
    var rows = (board.members || []).map(function (m) {
      var mine = by[m.id] || {}, pts = 0, right = 0, wrong = 0, left = 0, picked = 0, played = 0;
      games.forEach(function (g) {
        var k = mine["g" + g.id];
        // your own sheet: a playoff game whose teams aren't known yet can hold a number with no pick. Until it kicks
        // off that number is still yours to win, so it counts toward your max (a friend's hidden sheet already does)
        if (!k || !k.team) { if (k && k.pts && m.me && ms(g.kickoff) > now) left += k.pts; return; }
        picked++;
        var v = k.pts || 0;
        if (ms(g.kickoff) <= now) played += v;
        if (g.final && g.w) { if (g.w === k.team) { pts += v; right++; } else wrong++; } else left += v;
      });
      var hidden = !m.me && future, max = hidden ? pts + left + Math.max(0, all - played - left) : pts + left;
      var tb = mine.tb && mine.tb.team != null && mine.tb.team !== "" ? Number(mine.tb.team) : null;
      return { id: m.id, name: m.name, me: !!m.me, points: pts, right: right, wrong: wrong, picked: picked, hidden: hidden, max: max, tb: tb, off: tbOff(tb, total) };
    });
    var cmp = function (a, b) { return (b.points - a.points) || (b.right - a.right) || (a.off - b.off); };
    rows.sort(function (a, b) { return cmp(a, b) || (b.max - a.max) || String(a.name).localeCompare(String(b.name)); });
    var place = 0;
    rows.forEach(function (r, i) { if (!i || cmp(rows[i - 1], r)) place = i + 1; r.place = place; });
    var done = !!games.length && games.every(function (g) { return g.final; });
    return { rows: rows, n: n, total: total, done: done, winners: done ? rows.filter(function (r) { return r.place === 1; }).map(function (r) { return r.id; }) : null };
  }
  function bowlsCheck(picks, n) {
    var seen = {};
    for (var id in picks) {
      var v = picks[id] && picks[id].pts;
      if (v == null || v === "") continue;
      if (v < 1 || v > n) return { ok: false, why: "Numbers run from 1 to " + n + "." };
      if (seen[v]) return { ok: false, why: "You used " + v + " twice. Each number goes on one game." };
      seen[v] = 1;
    }
    return { ok: true, why: "" };
  }
  // give the open games' numbers out again, the surest pick getting the biggest: locked games keep theirs
  // keep: {gameId: true} for games numbered by hand, which keep their numbers too. pickedOnly: number just the games
  // with a pick (a tap as you go), leaving the rest blank
  // The playoff from the quarterfinals on (round 2 and up) holds the biggest free numbers, the title game the biggest of
  // all, picked or not: those teams aren't known when most numbers go out, and numbered last they would be left with the
  // scraps (1 to 7 of 47), so the pool would be settled before the playoff. A number set by hand still wins.
  function autoRank(games, picks, prob, now, keep, pickedOnly) {
    now = now == null ? Date.now() : ms(now);
    keep = keep || {};
    var locked = {}, open = [];
    games.forEach(function (g) {
      var k = picks[g.id];
      if (ms(g.kickoff) <= now || (keep[g.id] && k && k.pts)) { if (k && k.pts) locked[k.pts] = 1; return; }
      var p = k && k.team ? prob(g, k.team) : null;
      open.push({ id: g.id, sure: p == null ? 0.5 : p, picked: !!(k && k.team), kick: ms(g.kickoff), round: g.round || 0 });
    });
    var free = [];
    for (var v = games.length; v >= 1; v--) if (!locked[v]) free.push(v);
    // picked games first by how sure, then games still to pick (the title game and other later rounds)
    open.sort(function (a, b) { return (b.picked - a.picked) || (b.sure - a.sure) || (a.kick - b.kick); });
    var out = {};
    Object.keys(picks).forEach(function (id) { out[id] = Object.assign({}, picks[id]); });
    var late = open.filter(function (o) { return o.round >= 2; }).sort(function (a, b) { return (b.round - a.round) || (b.picked - a.picked) || (b.sure - a.sure) || (a.kick - b.kick); });
    open = open.filter(function (o) { return !(o.round >= 2); });
    if (pickedOnly) open = open.filter(function (o) { if (!o.picked && out[o.id]) out[o.id].pts = null; return o.picked; });
    late.concat(open).forEach(function (o, i) { out[o.id] = Object.assign({}, out[o.id] || {}, { pts: free[i] }); });
    return out;
  }

  /* NFL bracket: seven seeds a conference. The 1 seed sits out the Wild Card round (2-7, 3-6, 4-5); the divisional round
     reseeds, the 1 seed playing the lowest seed left. Slots: A or N, then wc1..wc3, dv1 (the top seed's game), dv2, cf;
     and sb. A team scores for each round it wins that you had it winning: 1, 2, 4, 8. */
  var NFL_PTS = [0, 1, 2, 4, 8];
  function bracket(field, picks) {
    picks = picks || {};
    var out = { confs: {}, sb: null, champ: null };
    ["AFC", "NFC"].forEach(function (cf) {
      var c = cf[0], seed = {}, team = {};
      (field || []).forEach(function (f) { if (f.conf === cf) { seed[f.team] = f.seed; team[f.seed] = f.team; } });
      var pickOf = function (slot, a, b) { var t = picks[c + slot]; return t && (t === a || t === b) ? t : null; };
      var wc = [[2, 7], [3, 6], [4, 5]].map(function (x, i) { var a = team[x[0]], b = team[x[1]]; return { slot: c + "wc" + (i + 1), a: a, b: b, pick: pickOf("wc" + (i + 1), a, b) }; });
      var dv = [{ slot: c + "dv1", a: team[1], b: null, pick: null }, { slot: c + "dv2", a: null, b: null, pick: null }];
      var adv = wc.map(function (g) { return g.pick; });
      if (adv.every(Boolean)) {
        var bySeed = adv.slice().sort(function (x, y) { return seed[x] - seed[y]; });
        dv[0].b = bySeed[2]; dv[1].a = bySeed[0]; dv[1].b = bySeed[1];
      }
      dv.forEach(function (g, i) { g.pick = g.a && g.b ? pickOf("dv" + (i + 1), g.a, g.b) : null; });
      var cg = { slot: c + "cf", a: dv[0].pick, b: dv[1].pick, pick: null };
      if (cg.a && cg.b) { if (seed[cg.b] < seed[cg.a]) { var t = cg.a; cg.a = cg.b; cg.b = t; } cg.pick = pickOf("cf", cg.a, cg.b); }
      out.confs[cf] = { bye: team[1], wc: wc, dv: dv, cf: cg, seed: seed };
    });
    var sa = out.confs.AFC.cf.pick, sn = out.confs.NFC.cf.pick;
    out.sb = { slot: "sb", a: sa, b: sn, pick: sa && sn && (picks.sb === sa || picks.sb === sn) ? picks.sb : null };
    out.champ = out.sb.pick;
    return out;
  }
  // the picks a bracket keeps: only slots whose team still fits after an earlier change
  function bracketPicks(field, picks) {
    var b = bracket(field, picks), out = {};
    ["AFC", "NFC"].forEach(function (cf) { var c = b.confs[cf]; c.wc.concat(c.dv, [c.cf]).forEach(function (g) { if (g.pick) out[g.slot] = g.pick; }); });
    if (b.sb.pick) out.sb = b.sb.pick;
    return out;
  }
  function nflpo(board, now) {
    var games = board.games || [], won = { 1: {}, 2: {}, 3: {}, 4: {} }, out = {}, by = {};
    games.forEach(function (g) {
      if (!g.final || !g.w) return;
      won[g.round][g.w] = true;
      var loser = g.w === g.a ? g.b : g.a; if (loser) out[loser] = true;
    });
    (board.picks || []).forEach(function (p) { (by[p.user] = by[p.user] || {})[p.slot] = p.team; });
    var sb = games.filter(function (g) { return g.round === 4; })[0], total = sb && sb.final ? (sb.ap || 0) + (sb.bp || 0) : null;
    var roundOf = function (slot) { return slot === "sb" ? 4 : /cf$/.test(slot) ? 3 : /dv/.test(slot) ? 2 : 1; };
    // only the picks that still fit the field count, as the page shows them: a bracket filled on the standings before
    // week 18 loses the picks the final seeds broke (and its owner is told to finish it)
    var full = (board.field || []).length >= 14;
    var rows = (board.members || []).map(function (m) {
      var saved = by[m.id] || {}, mine = full ? bracketPicks(board.field, saved) : saved, pts = 0, left = 0, picked = 0;
      Object.keys(mine).forEach(function (slot) {
        if (slot === "tb" || !mine[slot]) return;
        picked++;
        var r = roundOf(slot), t = mine[slot];
        if (won[r][t]) pts += NFL_PTS[r]; else if (!out[t]) left += NFL_PTS[r];
      });
      var tb = saved.tb != null && saved.tb !== "" ? Number(saved.tb) : null;
      return { id: m.id, name: m.name, me: !!m.me, points: pts, max: pts + left, picked: picked, champ: mine.sb || null, tb: tb, off: tbOff(tb, total) };
    });
    var cmp = function (a, b) { return (b.points - a.points) || (a.off - b.off); };
    rows.sort(function (a, b) { return cmp(a, b) || (b.max - a.max) || String(a.name).localeCompare(String(b.name)); });
    var place = 0;
    rows.forEach(function (r, i) { if (!i || cmp(rows[i - 1], r)) place = i + 1; r.place = place; });
    var done = !!(sb && sb.final);
    return { rows: rows, total: total, done: done, winners: done ? rows.filter(function (r) { return r.place === 1; }).map(function (r) { return r.id; }) : null };
  }

  /* College Football Playoff bracket: twelve seeds. Seeds 1 to 4 sit out the first round, played at the higher seed:
     8-9, 5-12, 7-10, 6-11. The quarterfinals are 1 against the 8/9 winner, 4 against 5/12, 2 against 7/10 and 3
     against 6/11; the semifinals 1/8/9/4/5/12 and 2/7/10/3/6/11; then the title game. No reseeding. Slots: r1..r4,
     q1..q4, s1, s2, ch. A team scores for each round it wins that you had it winning: 1, 2, 4, 8.
     field: [{ team (an ESPN id), seed, name }]. */
  var CFP_PTS = [0, 1, 2, 4, 8];
  var CFP_R1 = [[8, 9], [5, 12], [7, 10], [6, 11]], CFP_QF = [1, 4, 2, 3];
  function cfpRound(slot) { return slot === "ch" ? 4 : slot[0] === "s" ? 3 : slot[0] === "q" ? 2 : 1; }
  function cfpBracket(field, picks) {
    picks = picks || {};
    var team = {}, seed = {};
    (field || []).forEach(function (f) { team[f.seed] = String(f.team); seed[f.team] = f.seed; });
    var pickOf = function (slot, a, b) { var t = picks[slot]; return t && (t === a || t === b) ? t : null; };
    var r1 = CFP_R1.map(function (x, i) { var a = team[x[0]], b = team[x[1]]; return { slot: "r" + (i + 1), a: a, b: b, pick: pickOf("r" + (i + 1), a, b) }; });
    var qf = CFP_QF.map(function (sd, i) { var a = team[sd], b = r1[i].pick; return { slot: "q" + (i + 1), a: a, b: b, pick: a && b ? pickOf("q" + (i + 1), a, b) : null }; });
    var sf = [0, 1].map(function (i) { var a = qf[i * 2].pick, b = qf[i * 2 + 1].pick; return { slot: "s" + (i + 1), a: a, b: b, pick: a && b ? pickOf("s" + (i + 1), a, b) : null }; });
    var ch = { slot: "ch", a: sf[0].pick, b: sf[1].pick, pick: null };
    if (ch.a && ch.b) ch.pick = pickOf("ch", ch.a, ch.b);
    return { r1: r1, qf: qf, sf: sf, ch: ch, champ: ch.pick, seed: seed };
  }
  // the picks a bracket keeps: only slots whose team still fits after an earlier change
  function cfpPicks(field, picks) {
    var b = cfpBracket(field, picks), out = {};
    b.r1.concat(b.qf, b.sf, [b.ch]).forEach(function (g) { if (g.pick) out[g.slot] = g.pick; });
    return out;
  }
  // board.games: the pool's college games (bowls too; the playoff's are rounds 1 to 4)
  function cfpo(board, now) {
    var games = (board.games || []).filter(function (g) { return g.round >= 1 && g.round <= 4; }), won = { 1: {}, 2: {}, 3: {}, 4: {} }, out = {}, by = {};
    games.forEach(function (g) {
      if (!g.final || !g.w) return;
      won[g.round][g.w] = true;
      var loser = g.w === g.a ? g.b : g.a; if (loser) out[loser] = true;
    });
    (board.picks || []).forEach(function (p) { (by[p.user] = by[p.user] || {})[p.slot] = p.team; });
    var title = games.filter(function (g) { return g.round === 4; })[0], total = title && title.final ? (title.ap || 0) + (title.bp || 0) : null;
    var rows = (board.members || []).map(function (m) {
      var mine = by[m.id] || {}, pts = 0, left = 0, picked = 0;
      Object.keys(mine).forEach(function (slot) {
        if (slot === "tb" || !mine[slot]) return;
        picked++;
        var r = cfpRound(slot), t = mine[slot];
        if (won[r][t]) pts += CFP_PTS[r]; else if (!out[t]) left += CFP_PTS[r];
      });
      var tb = mine.tb != null && mine.tb !== "" ? Number(mine.tb) : null;
      return { id: m.id, name: m.name, me: !!m.me, points: pts, max: pts + left, picked: picked, champ: mine.ch || null, tb: tb, off: tbOff(tb, total) };
    });
    var cmp = function (a, b) { return (b.points - a.points) || (a.off - b.off); };
    rows.sort(function (a, b) { return cmp(a, b) || (b.max - a.max) || String(a.name).localeCompare(String(b.name)); });
    var place = 0;
    rows.forEach(function (r, i) { if (!i || cmp(rows[i - 1], r)) place = i + 1; r.place = place; });
    var done = !!(title && title.final);
    return { rows: rows, total: total, done: done, winners: done ? rows.filter(function (r) { return r.place === 1; }).map(function (r) { return r.id; }) : null };
  }

  /* NFL playoff fantasy: a nine-man lineup each round, each player once all postseason, half-PPR points. Each player
     locks at his own game's kickoff.
     stats: { round: { players: { id: [std, half, ppr] } } } from fk-live ?sport=nfl&post=N. */
  var FF_SLOTS = ["QB", "RB1", "RB2", "WR1", "WR2", "TE", "FLEX", "K", "DEF"];
  var ffSlots = function (slot) { return slot === "FLEX" ? ["RB", "WR", "TE"] : [slot.replace(/\d$/, "")]; };
  var FF_SCORING = { std: 0, half: 1, ppr: 2 };
  /* The teams playing each playoff round, where that's known for the whole round: every game of the round has both
     teams (6 Wild Card games, 4 divisional, 2 conference title games, the Super Bowl), or, before the Wild Card games
     are set, the projected field's 2 to 7 seeds. A round only partly set (a divisional game waiting on Monday night) is
     left out, so nobody's player is called idle early. */
  var FF_GAMES = [0, 6, 4, 2, 1];
  function ffPlaying(board) {
    var games = board.games || [], out = {};
    for (var r = 1; r <= 4; r++) {
      var rg = games.filter(function (g) { return g.round === r && g.a && g.b; });
      if (rg.length === FF_GAMES[r]) { out[r] = {}; rg.forEach(function (g) { out[r][g.a] = out[r][g.b] = true; }); }
    }
    if (!out[1] && !games.some(function (g) { return g.round === 1 && g.a && g.b; })) {
      var wc = (board.field || []).filter(function (f) { return f.seed >= 2 && f.seed <= 7; });
      if (wc.length === 12) { out[1] = {}; wc.forEach(function (f) { out[1][f.team] = true; }); }
    }
    return out;
  }
  function nflff(board, stats) {
    stats = stats || {};
    // the pool's scoring: each stat line is [standard, half PPR, PPR]
    var si = FF_SCORING[((board.pool && board.pool.extra) || {}).scoring] != null ? FF_SCORING[board.pool.extra.scoring] : 1;
    var by = {}, tm = {};
    // a pick is "playerId@TEAM": the team says when he locks
    (board.picks || []).forEach(function (p) { var m = /^r([1-4]):(\w+)$/.exec(p.slot); if (!m || !p.team) return; var v = String(p.team).split("@"); ((by[p.user] = by[p.user] || {})[m[1]] = by[p.user][m[1]] || {})[m[2]] = v[0]; ((tm[p.user] = tm[p.user] || {})[m[1]] = tm[p.user][m[1]] || {})[m[2]] = v[1] || ""; });
    var play = ffPlaying(board);
    var rows = (board.members || []).map(function (mb) {
      var mine = by[mb.id] || {}, rounds = {}, total = 0, used = [];
      for (var r = 1; r <= 4; r++) {
        var lu = mine[r] || {}, pts = 0, scored = !!(stats[r] && stats[r].players), each = {}, idle = [];
        FF_SLOTS.forEach(function (sl) {
          var id = lu[sl]; if (!id) return;
          // a player whose team has no game this round (the seeds moved after his lineup was saved: a bye, or out of
          // the playoffs) scores nothing, and hasn't played for you, so he's free for a later round
          var t = ((tm[mb.id] || {})[r] || {})[sl];
          if (play[r] && t && !play[r][t]) { idle.push(sl); each[sl] = scored ? 0 : null; return; }
          used.push(id);
          var line = scored ? stats[r].players[id] : null, v = line ? line[si] : 0;
          each[sl] = scored ? v : null; pts += v;
        });
        pts = Math.round(pts * 100) / 100;
        rounds[r] = { lineup: lu, pts: scored ? pts : null, each: each, set: Object.keys(lu).length - idle.length, idle: idle };
        if (scored) total += pts;
      }
      return { id: mb.id, name: mb.name, me: !!mb.me, rounds: rounds, total: Math.round(total * 100) / 100, used: used };
    });
    rows.sort(function (a, b) { return (b.total - a.total) || String(a.name).localeCompare(String(b.name)); });
    var place = 0;
    rows.forEach(function (r, i) { if (!i || rows[i - 1].total !== r.total) place = i + 1; r.place = place; });
    return { rows: rows };
  }

  /* How far each playoff team should go: the bracket played out many times, reseeded the NFL's way, each game from the
     teams' regular-season point differential a game (pd / gp) plus 1.5 for the home side (the better seed; the Super
     Bowl is neutral), on a 13.5-point spread. Games already final count as played. Returns { TEAM: [wc, div, conf, sb,
     champ] }: the chance it plays in each round, then wins it all, and games, its expected number of games. */
  function reach(field, games, n, rnd) {
    n = n || 4000; rnd = rnd || Math.random;
    var seed = {}, conf = {}, str = {}, done = {};
    (field || []).forEach(function (f) { seed[f.team] = f.seed; conf[f.team] = f.conf; str[f.team] = f.gp ? (f.pd || 0) / f.gp : 0; });
    (games || []).forEach(function (g) { if (g.final && g.w && g.a && g.b) done[g.round + ":" + [g.a, g.b].sort().join("-")] = g.w; });
    var out = {}; Object.keys(seed).forEach(function (t) { out[t] = [0, 0, 0, 0, 0]; });
    var play = function (r, a, b, neutral) {
      var k = done[r + ":" + [a, b].sort().join("-")]; if (k) return k;
      var home = neutral ? 0 : seed[a] < seed[b] ? 1.5 : -1.5;
      return rnd() < normCdf((str[a] - str[b] + home) / 13.5) ? a : b;
    };
    for (var i = 0; i < n; i++) {
      var champs = [];
      ["AFC", "NFC"].forEach(function (cf) {
        var bySeed = {}; Object.keys(seed).forEach(function (t) { if (conf[t] === cf) bySeed[seed[t]] = t; });
        if (!bySeed[1]) return;
        var adv = [[2, 7], [3, 6], [4, 5]].map(function (x) { var a = bySeed[x[0]], b = bySeed[x[1]]; out[a][0]++; out[b][0]++; return play(1, a, b); });
        adv.sort(function (x, y) { return seed[x] - seed[y]; });
        var d1 = [bySeed[1], adv[2]], d2 = [adv[0], adv[1]];
        d1.concat(d2).forEach(function (t) { out[t][1]++; });
        var w1 = play(2, d1[0], d1[1]), w2 = play(2, d2[0], d2[1]);
        out[w1][2]++; out[w2][2]++;
        var c = play(3, w1, w2); out[c][3]++; champs.push(c);
      });
      if (champs.length === 2) out[play(4, champs[0], champs[1], true)][4]++;
    }
    var res = {};
    Object.keys(out).forEach(function (t) { var x = out[t].map(function (v) { return v / n; }); res[t] = { p: x, games: x[0] + x[1] + x[2] + x[3] }; });
    return res;
  }

  /* NFL survivor planner. games: the NFL hub's schedule ([type, week, date, away, home, awayScore, homeScore, spread
     with the home side favored positive, neutral, ...]); ratings: each team's points better than average (the hub's
     model). Each game not yet played: the posted spread if there is one, else the rating gap plus 1.6 at home, on a
     13.5-point spread. Then the best path: one team a week, each team once, chosen to give the best chance of getting
     through every week left (an assignment that maximizes the product of the win chances, the Hungarian method).
     Returns { weeks, grid: { TEAM: { week: p } }, path: [{ week, team, p }], odds }. */
  function assign(cost) {
    // rows (weeks) to distinct columns (teams), least total cost; cost is rows x cols with rows <= cols
    var n = cost.length, m = cost[0] ? cost[0].length : 0, INF = 1e18;
    var u = new Array(n + 1).fill(0), v = new Array(m + 1).fill(0), p = new Array(m + 1).fill(0), way = new Array(m + 1).fill(0);
    for (var i = 1; i <= n; i++) {
      p[0] = i; var j0 = 0, minv = new Array(m + 1).fill(INF), used = new Array(m + 1).fill(false);
      do {
        used[j0] = true; var i0 = p[j0], delta = INF, j1 = 0;
        for (var j = 1; j <= m; j++) if (!used[j]) {
          var cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
          if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
          if (minv[j] < delta) { delta = minv[j]; j1 = j; }
        }
        for (j = 0; j <= m; j++) { if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta; }
        j0 = j1;
      } while (p[j0] !== 0);
      do { var jn = way[j0]; p[j0] = p[jn]; j0 = jn; } while (j0);
    }
    var out = new Array(n); for (var c = 1; c <= m; c++) if (p[c]) out[p[c] - 1] = c - 1;
    return out;
  }
  function survPlan(opt) {
    var games = opt.games || [], R = opt.ratings || {}, used = {}, from = opt.from, to = opt.to || 18, hfa = opt.hfa == null ? 1.6 : opt.hfa;
    (opt.used || []).forEach(function (t) { used[t] = true; });
    var grid = {}, weeks = [];
    for (var w = from; w <= to; w++) weeks.push(w);
    games.forEach(function (g) {
      if (g[0] !== "REG" || g[1] < from || g[1] > to) return;
      // a game already played this week can't be picked: -1 marks it (a team with no game that week has its bye)
      if (g[5] != null) { (grid[g[4]] = grid[g[4]] || {})[g[1]] = -1; (grid[g[3]] = grid[g[3]] || {})[g[1]] = -1; return; }
      var a = g[3], h = g[4], sp = g[7] != null ? g[7] : (R[h] || 0) - (R[a] || 0) + (g[8] ? 0 : hfa), ph = normCdf(sp / 13.5);
      (grid[h] = grid[h] || {})[g[1]] = ph; (grid[a] = grid[a] || {})[g[1]] = 1 - ph;
    });
    var teams = Object.keys(grid).filter(function (t) { return !used[t]; }).sort();
    var path = [], odds = 1;
    if (teams.length >= weeks.length && weeks.length) {
      var cost = weeks.map(function (wk) { return teams.map(function (t) { var q = grid[t][wk]; return q > 0 ? -Math.log(q) : 1e6; }); });
      var pick = assign(cost);
      weeks.forEach(function (wk, i) { var t = teams[pick[i]], q = grid[t] && grid[t][wk]; path.push({ week: wk, team: t, p: q || 0 }); odds *= q || 0; });
    }
    return { weeks: weeks, grid: grid, path: path, odds: odds, teams: teams };
  }

  /* Pool odds: each entry's chance to win the pool from here, from a Monte Carlo run of the games still to play.
     A seeded random, so the same board gives the same odds on every redraw. A tie for the win counts as a share. */
  function rng(seed) { var s = (seed >>> 0) || 1; return function () { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }
  var shareWin = function (wins, ids) { ids.forEach(function (i) { wins[i] += 1 / ids.length; }); };

  /* Bowl pick'em. prob(g) is team a's chance in game g (null for a toss-up). Points already scored are banked. For the
     games left, a pick you can see is scored as it stands; a pick still hidden (someone else's before kickoff, or one
     of yours not made yet) is filled in the way most people pick, leaning to the favorite, with the
     numbers not yet played going biggest to the surest games. Playoff games without teams yet are toss-ups.
     Ties go to more right picks, then split (the title game total isn't simulated).
     For the viewer's entry, stakes: each game left with the viewer's chance in the runs where team a wins and where
     team b wins, the games worth rooting for.
     { ready, why: "lock" | "few" | "done", rows: [{ id, name, me, p }], left, runs, stakes: [{ id, a, b, ifA, ifB }] } */
  function bowlsOdds(board, now, prob, runs) {
    now = now == null ? Date.now() : ms(now); runs = runs || 10000;
    var games = bowlGames(board.games, now), n = games.length, members = board.members || [];
    if (!n || !games.some(function (g) { return ms(g.kickoff) <= now; })) return { ready: false, why: "lock" };
    if (members.length < 2) return { ready: false, why: "few" };
    var left = games.filter(function (g) { return !(g.final && g.w); });
    if (!left.length) return { ready: false, why: "done" };
    var pa = left.map(function (g) { var p = g.a && g.b ? prob(g) : null; return p == null || isNaN(p) ? 0.5 : Math.min(0.995, Math.max(0.005, p)); });
    // a pick that isn't showing yet leans to the favorite, as most people's do: a plain coin weighted by the line
    // would make everyone else look weaker than the viewer, whose own picks are known
    var pk = pa.map(function (p) { return p * p / (p * p + (1 - p) * (1 - p)); });
    var by = {};
    (board.picks || []).forEach(function (k) { (by[k.user] = by[k.user] || {})[k.slot] = k; });
    var order = left.map(function (g, j) { return j; }).sort(function (x, y) { return Math.abs(pa[y] - 0.5) - Math.abs(pa[x] - 0.5); });
    var E = members.map(function (m) {
      var mine = by[m.id] || {}, base = 0, right = 0, usedN = {};
      games.forEach(function (g) { var k = mine["g" + g.id]; if (k && k.pts) usedN[k.pts] = true; if (k && k.team && g.final && g.w === k.team) { base += +k.pts || 0; right++; } });
      // per game left: { side: "a" | "b" | null (to fill), pts }
      var slots = left.map(function (g) { var k = mine["g" + g.id] || {}; return { side: k.team ? (k.team === g.a ? "a" : k.team === g.b ? "b" : "x") : null, pts: +k.pts || 0 }; });
      var free = []; for (var v = n; v >= 1; v--) if (!usedN[v]) free.push(v);
      order.forEach(function (j) { if (!slots[j].side && !slots[j].pts && free.length) slots[j].pts = free.shift(); });
      return { id: m.id, name: m.name, me: !!m.me, base: base, right: right, slots: slots };
    });
    var R = rng(9301 + n * 31 + left.length), wins = E.map(function () { return 0; }), win = [], pts = [], rt = [];
    var meI = E.findIndex(function (e) { return e.me; }), nA = left.map(function () { return 0; }), cA = nA.slice(), cB = nA.slice();
    for (var s = 0; s < runs; s++) {
      for (var j = 0; j < left.length; j++) win[j] = R() < pa[j] ? "a" : "b";
      var best = -1, bestR = -1, top = [];
      for (var i = 0; i < E.length; i++) {
        var e = E[i], p = e.base, r = e.right;
        for (j = 0; j < left.length; j++) {
          var sl = e.slots[j], side = sl.side || (R() < pk[j] ? "a" : "b");
          if (side === win[j]) { p += sl.pts; r++; }
        }
        pts[i] = p; rt[i] = r;
        if (p > best || (p === best && r > bestR)) { best = p; bestR = r; top = [i]; } else if (p === best && r === bestR) top.push(i);
      }
      shareWin(wins, top);
      if (meI >= 0) {
        var mine = top.indexOf(meI) >= 0 ? 1 / top.length : 0;
        for (j = 0; j < left.length; j++) if (win[j] === "a") { nA[j]++; cA[j] += mine; } else cB[j] += mine;
      }
    }
    var stakes = meI < 0 ? [] : left.map(function (g, j) { return { id: g.id, a: g.a, b: g.b, ifA: nA[j] ? cA[j] / nA[j] : null, ifB: runs - nA[j] ? cB[j] / (runs - nA[j]) : null }; });
    return { ready: true, runs: runs, left: left.length, stakes: stakes, rows: E.map(function (e, i) { return { id: e.id, name: e.name, me: e.me, p: wins[i] / runs }; }).sort(function (a, b) { return b.p - a.p || String(a.name).localeCompare(String(b.name)); }) };
  }

  /* NFL survivor. Each entry still alive plays out the season on a path of one unused team a week: its pick this week
     when that shows, and from there the best path its unused teams allow (as Plan ahead works it out). Every game
     still to play is drawn once a run from the posted spread, or the NFL hub's team ratings, so two entries on the same
     team win or lose together. The last one standing wins; going out the same week, or making it through week 18,
     splits it. opt: { games (the hub's games.json rows), ratings, entries: [{ id, name, me, path: [{ week, team }] }],
     runs }. { rows: [{ id, name, me, p }], runs } */
  function survOdds(opt) {
    var games = opt.games || [], Rt = opt.ratings || {}, hfa = opt.hfa == null ? 1.6 : opt.hfa, runs = opt.runs || 10000, last = opt.last || NFL_LAST;
    var G = {};
    games.forEach(function (g, gi) {
      if (g[0] !== "REG") return;
      var sp = g[7] != null ? g[7] : (Rt[g[4]] || 0) - (Rt[g[3]] || 0) + (g[8] ? 0 : hfa);
      var x = { i: gi, ph: normCdf(sp / 13.5), done: g[5] != null && g[6] != null, hw: g[6] > g[5] };
      G[g[1] + "|" + g[4]] = { g: x, home: true }; G[g[1] + "|" + g[3]] = { g: x, home: false };
    });
    var E = opt.entries || [], R = rng(7919 + E.length * 13 + games.filter(function (g) { return g[5] != null; }).length), wins = E.map(function () { return 0; }), draw = {};
    for (var s = 0; s < runs; s++) {
      draw = {};
      var best = -1, top = [];
      for (var i = 0; i < E.length; i++) {
        var path = E[i].path || [], out = path.length ? last + 1 : 0;
        for (var k = 0; k < path.length; k++) {
          var c = G[path[k].week + "|" + path[k].team];
          if (!c) { out = path[k].week; break; }
          var gm = c.g, hw = gm.done ? gm.hw : (draw[gm.i] != null ? draw[gm.i] : (draw[gm.i] = R() < gm.ph));
          if (hw !== c.home) { out = path[k].week; break; }
        }
        // a path that runs out before week 18 (no unused team left with a game) goes out the week after
        if (out === last + 1 && path.length && path[path.length - 1].week < last) out = path[path.length - 1].week + 1;
        if (out > best) { best = out; top = [i]; } else if (out === best) top.push(i);
      }
      shareWin(wins, top);
    }
    return { runs: runs, rows: E.map(function (e, i) { return { id: e.id, name: e.name, me: !!e.me, p: wins[i] / runs }; }).sort(function (a, b) { return b.p - a.p || String(a.name).localeCompare(String(b.name)); }) };
  }

  /* Pick'em against the spread, a season-long race. Each pick is a coin flip against the number (a push, about 1 in
     40, is half a point). Each person keeps picking the share of games they've picked so far.
     rows: [{ id, name, me, pts, picks }], left: games still to grade, played: games graded so far.
     { rows: [{ id, name, me, p }], runs } */
  function atsOdds(rows, left, played, runs) {
    runs = runs || 10000; played = Math.max(1, played);
    var R = rng(4241 + left * 7 + rows.length), wins = rows.map(function () { return 0; });
    var rate = rows.map(function (r) { return Math.min(1, (+r.picks || 0) / played); });
    for (var s = 0; s < runs; s++) {
      var best = -1, top = [];
      for (var i = 0; i < rows.length; i++) {
        var p = +rows[i].pts || 0;
        for (var j = 0; j < left; j++) {
          if (R() >= rate[i]) continue;
          var u = R(); p += u < 0.025 ? 0.5 : u < 0.5125 ? 1 : 0;
        }
        if (p > best + 1e-9) { best = p; top = [i]; } else if (Math.abs(p - best) < 1e-9) top.push(i);
      }
      shareWin(wins, top);
    }
    return { runs: runs, rows: rows.map(function (r, i) { return { id: r.id, name: r.name, me: !!r.me, p: wins[i] / runs }; }).sort(function (a, b) { return b.p - a.p || String(a.name).localeCompare(String(b.name)); }) };
  }

  /* Super Bowl squares. A 10 by 10 board: the AFC champion across the top (columns), the NFC champion down the side
     (rows). A pick { slot: "s37", team: "x" } is a member's square (37 = row 3, column 7); team "n:Name" is a name the
     owner put on it. Once drawn, pool.extra.nums = { r: [10 digits], c: [10 digits] } says which score digit each row
     and column is. After the 1st quarter, the half, the 3rd quarter and the final, the square at the last digit of
     each team's score wins that period's share (pool.extra.pay, percents). game.lines = { a: [...], b: [...] } holds
     each quarter's points for the away (a) and home (b) team. */
  var SQ_PERIODS = ["1st quarter", "Halftime", "3rd quarter", "Final"];
  function squares(board, now) {
    now = now == null ? Date.now() : ms(now);
    var ex = (board.pool && board.pool.extra) || {}, games = board.games || [], field = board.field || [];
    var names = {}, me = null;
    (board.members || []).forEach(function (m) { names[m.id] = m.name; if (m.me) me = m.id; });
    var cells = [], counts = {};
    for (var i = 0; i < 100; i++) cells.push(null);
    (board.picks || []).forEach(function (p) {
      var m = /^s(\d+)$/.exec(p.slot || ""); if (!m || !p.team) return;
      var guest = String(p.team).indexOf("n:") === 0, name = guest ? String(p.team).slice(2) : names[p.user] || "Someone";
      cells[+m[1]] = { user: p.user, name: name, guest: guest, mine: !guest && p.user === me };
      counts[name] = (counts[name] || 0) + 1;
    });
    var confOf = function (t) { var f = field.filter(function (x) { return x.team === t; })[0]; return f ? f.conf : null; };
    var sb = games.filter(function (g) { return g.round === 4; })[0] || null;
    var champ = function (cf) { var g = games.filter(function (x) { return x.round === 3 && (x.conf === cf || String(x.label || "").indexOf(cf) === 0); })[0]; return g && g.final ? g.w : null; };
    var top = null, side = null;
    if (sb && sb.a && sb.b) { if (confOf(sb.a) === "NFC" || confOf(sb.b) === "AFC") { top = sb.b; side = sb.a; } else { top = sb.a; side = sb.b; } }
    else { top = champ("AFC"); side = champ("NFC"); }
    var nums = ex.nums || null, pay = ex.pay || [20, 20, 20, 40], price = ex.price != null ? Number(ex.price) : null;
    var claimed = cells.filter(Boolean).length, pot = price ? price * claimed : null;
    var sqAt = function (topScore, sideScore) {
      if (!nums) return null;
      var c = nums.c.indexOf(topScore % 10), r = nums.r.indexOf(sideScore % 10);
      return r * 10 + c;
    };
    var periods = [], live = null;
    if (sb && top && side) {
      var L = sb.lines || {}, tl = (top === sb.a ? L.a : L.b) || [], sl = (top === sb.a ? L.b : L.a) || [];
      var started = ms(sb.kickoff) <= now;
      for (var k = 0; k < 4; k++) {
        var done = k < 3 ? (tl.length >= k + 2 || !!sb.final) : !!sb.final;
        if (!done) continue;
        var ts = k < 3 ? tl.slice(0, k + 1).reduce(function (a, v) { return a + v; }, 0) : (top === sb.a ? sb.ap : sb.bp);
        var ss = k < 3 ? sl.slice(0, k + 1).reduce(function (a, v) { return a + v; }, 0) : (top === sb.a ? sb.bp : sb.ap);
        var n = sqAt(ts, ss);
        periods.push({ k: k, label: SQ_PERIODS[k], top: ts, side: ss, sq: n, cell: n == null ? null : cells[n], pay: pay[k], amount: pot != null ? Math.round(pot * pay[k]) / 100 : null });
      }
      if (started && !sb.final) {
        var tNow = top === sb.a ? sb.ap : sb.bp, sNow = top === sb.a ? sb.bp : sb.ap;
        if (tNow != null && sNow != null) live = { top: tNow, side: sNow, sq: sqAt(tNow, sNow) };
      }
    }
    // An empty winning square (the board wasn't full at the draw): its share rolls to the next quarter, and an empty
    // final is split among everyone by squares held, so the whole pot always goes out (Dec. 2026; before, an empty
    // square's share went nowhere).
    var carry = 0, splitPct = 0;
    periods.forEach(function (x) {
      x.share = x.pay + carry; x.carried = carry;
      if (x.cell) { carry = 0; }
      else if (x.k < 3) { carry = x.share; x.rolled = SQ_PERIODS[x.k + 1]; x.share = 0; }
      else { splitPct = x.share; x.split = true; x.share = 0; }
      x.amount = pot != null ? Math.round(pot * x.share) / 100 : null;
    });
    var people = Object.keys(counts).map(function (nm) {
      var won = periods.filter(function (x) { return x.cell && x.cell.name === nm; });
      var split = splitPct && claimed ? splitPct * counts[nm] / claimed : 0;
      return { name: nm, squares: counts[nm], wins: won.map(function (x) { return x.label; }).concat(split ? ["Share of the final"] : []),
        pct: won.reduce(function (a, x) { return a + x.share; }, 0) + split,
        amount: pot != null ? Math.round(pot * (won.reduce(function (a, x) { return a + x.share; }, 0) + split)) / 100 : 0,
        mine: cells.some(function (c) { return c && c.mine && c.name === nm; }) };
    }).sort(function (a, b) { return (b.amount - a.amount) || (b.wins.length - a.wins.length) || (b.squares - a.squares) || a.name.localeCompare(b.name); });
    return { cells: cells, nums: nums, top: top, side: side, game: sb, periods: periods, live: live, claimed: claimed, cap: ex.cap || 10, price: price, pot: pot, pay: pay, carry: carry,
      mine: cells.filter(function (c) { return c && c.mine; }).length, people: people, locked: !!nums };
  }

  /* The weekly recap for one member: what happened in the last eight days, the top of the standings, where they stand,
     and what's due next. null when no game in the pool finished in that time. Returns { lines: [...], due }. */
  function recap(board, now, stats) {
    now = now == null ? Date.now() : ms(now);
    var kind = board.pool && board.pool.kind, games = board.games || [], since = now - 8 * 864e5;
    var when = function (g) { return ms(g.kickoff || g.tip); };
    var recent = games.filter(function (g) { return g.final && when(g) >= since && when(g) <= now; });
    if (!recent.length || kind === "squares") return null;
    var names = {}; (board.members || []).forEach(function (m) { names[m.id] = m.name; });
    var lines = [], list = function (a) { return a.length <= 2 ? a.join(" and ") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]; };
    var top = function (rows, val) {
      var t = rows.slice(0, 3).map(function (r) { return r.place + ". " + r.name + " (" + val(r) + ")"; }).join(", ");
      var me = rows.filter(function (r) { return r.me; })[0];
      lines.push("Top of the standings: " + t + ".");
      if (me && me.place > 3) lines.push("You're " + ord(me.place) + " of " + rows.length + " (" + val(me) + ").");
    };
    if (kind === "nfl" || kind === "survivor") {
      var S = kind === "nfl" ? nfl(board, now) : survivor(board, now), unit = kind === "nfl" ? "week" : "day";
      var periods = (S.weeks || S.days).filter(function (w) { return w.done && w.lock >= since; });
      periods.forEach(function (w) {
        var k = w.week || w.n, out = S.rows.filter(function (r) { return r.out === k; }).map(function (r) { return r.name; });
        lines.push((unit === "week" ? "Week " : "Day ") + k + ": " + (out.length ? list(out) + (out.length === 1 ? " went out." : " went out.") : "everyone survived."));
      });
      var alive = S.rows.filter(function (r) { return r.alive; }).length, meR = S.rows.filter(function (r) { return r.me; })[0];
      if (S.winners) lines.push(S.winners.length > 1 ? "The pool is over: " + list(S.winners.map(function (w) { return names[w]; })) + " split it." : "The pool is over: " + names[S.winners[0]] + " won it.");
      else lines.push(alive + " of " + S.rows.length + " still alive." + (meR ? (meR.alive ? " You're one of them." : " You went out in " + unit + " " + meR.out + ".") : ""));
    } else if (kind === "bowls") {
      var B = bowls(board, now);
      lines.push(recent.length + (recent.length === 1 ? " game" : " games") + " finished this week.");
      top(B.rows, function (r) { return r.points + " pts"; });
    } else if (kind === "calcutta") {
      var CR = calcutta(board, now), mon = function (v) { return (v < 0 ? "-$" : "$") + Math.abs(Math.round(v)).toLocaleString("en-US"); };
      if (!CR.sold) return null;
      var alive = CR.lots.filter(function (l) { return l.sale && l.alive; }).length;
      lines.push(recent.length + (recent.length === 1 ? " game" : " games") + " finished this week. " + alive + " of the " + CR.sold + " teams sold are still alive.");
      top(CR.rows.filter(function (r) { return r.lots.length; }), function (r) { return mon(r.net) + " net"; });
    } else if (kind === "five") {
      var F = five(board, now);
      top(F.rows, function (r) { return r.points + " pts"; });
    } else if (kind === "nflpo") {
      var Pq = nflpo(board, now);
      top(Pq.rows, function (r) { return r.points + " pts"; });
    } else if (kind === "cfpo") {
      var Pc = cfpo(board, now);
      top(Pc.rows, function (r) { return r.points + " pts"; });
    } else if (kind === "nflff") {
      var X = nflff(board, stats);
      top(X.rows, function (r) { return r.total + " pts"; });
    }
    var st = status(board, now, stats);
    return { lines: lines, due: st.tone === "todo" ? st.due || null : null, todo: st.tone === "todo" ? st.text : null };
  }

  /* Where you stand in a pool, in one line, for the pools list: { text, tone, due }. tone is "todo" (a pick is missing
     and its deadline is still ahead; due is that deadline, in ms), "ok" (in it, nothing to do), "out", "won", "wait"
     (nothing to pick yet) or "done". The text has no times in it; the page words due itself. */
  var ord = function (n) { var s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
  var nextAfter = function (times, now) { var f = times.filter(function (t) { return t > now; }); return f.length ? Math.min.apply(null, f) : null; };
  var standing = function (rows, unit) {
    var me = rows.filter(function (r) { return r.me; })[0];
    if (!me) return "";
    return rows.length > 1 ? ord(me.place) + " of " + rows.length + (unit != null ? ", " + unit(me) : "") : (unit ? unit(me) : "");
  };
  function status(board, now, stats) {
    now = now == null ? Date.now() : ms(now);
    var kind = board.pool && board.pool.kind, games = board.games || [], uid = ((board.members || []).filter(function (m) { return m.me; })[0] || {}).id;
    var mine = picksBy(board)[uid] || {}, n = (board.members || []).length;
    if (kind === "seedline") return root.FK && root.FK.slCore ? root.FK.slCore.status(board, now) : { text: "", tone: "ok" };
    var surv = function (res, units, startedAt) {
      var me = res.rows.filter(function (r) { return r.me; })[0] || {};
      var left = res.rows.filter(function (r) { return r.alive; }).length;
      if (me.winner) return { text: res.winners.length > 1 ? "You won (shared)" : "You won", tone: "won" };
      if (res.status === "done") return { text: "Over", tone: "done" };
      if (!me.alive) return { text: "Out in " + units + " " + me.out, tone: "out" };
      var open = (res.days || res.weeks).filter(function (d) { return !d.done; })[0];
      if (!open) return { text: "Alive", tone: "ok" };
      var key = open.n || open.week, cell = me.cells && me.cells[key];
      var alive = left + " of " + n + " left";
      if (cell && cell.none) return { text: (n > 1 ? "Alive, " + alive : "Alive") + ". Pick needed", tone: "todo", due: nextAfter(open.games.map(startedAt), now) || open.lock };
      return { text: (n > 1 ? "Alive, " + alive : "Alive"), tone: "ok" };
    };
    if (kind === "nfl") {
      if (!games.length) return { text: "Waiting for the schedule", tone: "wait" };
      return surv(nfl(board, now), "week", function (g) { return ms(g.kickoff); });
    }
    if (kind === "survivor") {
      if (board.projected || !games.some(function (g) { return g.round >= 1; })) return { text: "Field set on Selection Sunday", tone: "wait" };
      return surv(survivor(board, now), "day", function (g) { return ms(g.tip); });
    }
    if (kind === "mmff") {
      // the reminder job has no box scores: the lineup still due, and the standings once there are scores
      var M = mmff(board, stats), meM2 = M.rows.filter(function (r) { return r.me; })[0] || { rounds: {} };
      if (M.done) return meM2.place === 1 ? { text: "You won", tone: "won" } : { text: "Finished " + standing(M.rows), tone: "done" };
      if (board.projected) { var s1m = (meM2.rounds[1] || {}).set || 0; return { text: s1m ? "Practice lineup: " + s1m + " of 5" : "Practice on the projected field", tone: "wait" }; }
      for (var rr = 1; rr <= 6; rr++) {
        var rgm = games.filter(function (g) { return g.round === rr && g.a && g.b; });
        var futm = rgm.map(function (g) { return ms(g.tip); }).filter(function (t) { return t > now; });
        if (!rgm.length || !futm.length) continue;
        var setM = (meM2.rounds[rr] || {}).set || 0;
        if (setM < MMFF_SLOTS.length) return { text: MMFF_ROUND[rr] + ": " + (setM ? MMFF_SLOTS.length - setM + " spots open" : "set your lineup"), tone: "todo", due: Math.min.apply(null, futm) };
        return { text: MMFF_ROUND[rr] + " lineup set", tone: "ok" };
      }
      if (!games.some(function (g) { return g.round >= 1; })) return { text: "Field set on Selection Sunday", tone: "wait" };
      return { text: standing(M.rows, function (r) { return r.total + " pts"; }), tone: "ok" };
    }
    if (kind === "bracketology") {
      var BK = bracketology(board, now), meB = BK.rows.filter(function (r) { return r.me; })[0] || {};
      if (BK.real) return meB.place === 1 && meB.seen ? { text: "You won", tone: "won" } : { text: (meB.seen ? meB.points + " of " + BK.max + " pts, " : "") + "finished " + standing(BK.rows), tone: "done" };
      if (BK.locked) return { text: "Ballots in. The field is being announced", tone: "wait" };
      if (!BK.ready) return { text: "The projected bracket isn't posted yet", tone: "wait" };
      if (meB.picked >= BK.size) return { text: "Ballot in: " + meB.points + " pts on today's projection", tone: "ok" };
      return { text: meB.picked ? meB.picked + " of " + BK.size + " teams placed" : "Fill out your ballot", tone: "todo", due: BK.lock };
    }
    if (kind === "oscars") {
      // the reminder job scores without the ballot file: then it counts the picks it can see
      var lkO = board.lock ? ms(board.lock) : null, O = oscars(board, now), meO = O.rows.filter(function (r) { return r.me; })[0] || {}, nc = O.cats.length;
      if (O.projected) return { text: meO.picked ? "Practice ballot: " + meO.picked + (nc ? " of " + nc : "") + " picked" : "Practice on the predicted nominees", tone: "wait" };
      if (O.done) return meO.place === 1 ? { text: "You won", tone: "won" } : { text: "Finished " + standing(O.rows), tone: "done" };
      if (!lkO || now < lkO) return nc && meO.picked >= nc ? { text: "Ballot in", tone: "ok" } : { text: meO.picked ? meO.picked + (nc ? " of " + nc : "") + " picked" : "Fill out your ballot", tone: "todo", due: lkO };
      return { text: standing(O.rows, function (r) { return r.points + " pts"; }) + (nc && O.graded < nc ? ", " + O.graded + " of " + nc + " announced" : ""), tone: "ok" };
    }
    if (kind === "props") {
      var lkP = board.lock ? ms(board.lock) : null, PR = props(board, now), meP2 = PR.rows.filter(function (r) { return r.me; })[0] || {}, nq = PR.sheet.length;
      if (PR.done) return meP2.place === 1 ? { text: "You won", tone: "won" } : { text: "Finished " + standing(PR.rows), tone: "done" };
      if (!lkP || now < lkP) return meP2.picked >= nq ? { text: "Sheet in", tone: "ok" } : { text: meP2.picked ? meP2.picked + " of " + nq + " answered" : "Fill out your sheet", tone: "todo", due: lkP };
      return { text: standing(PR.rows, function (r) { return r.points + " pts"; }) + (PR.graded < nq ? ", " + PR.graded + " of " + nq + " graded" : ""), tone: "ok" };
    }
    if (kind === "bracket") {
      var lkB = board.fiveLock ? ms(board.fiveLock) : null, MB = mmBracket(board, now), meM = MB.rows.filter(function (r) { return r.me; })[0] || {};
      if (!MB.field.ready) return { text: "Field set on Selection Sunday", tone: "wait" };
      if (board.projected) return { text: meM.picked ? "Practice bracket: " + meM.picked + " of 63 picked" : "Practice on the projected field", tone: "wait" };
      if (MB.done) return meM.place === 1 ? { text: "You won", tone: "won" } : { text: "Finished " + standing(MB.rows), tone: "done" };
      if (!lkB || now < lkB) return meM.picked >= 63 ? { text: "Bracket in", tone: "ok" } : { text: meM.picked ? meM.picked + " of 63 picked" : "Fill out your bracket", tone: "todo", due: lkB };
      return { text: standing(MB.rows, function (r) { return r.points + " pts"; }), tone: "ok" };
    }
    if (kind === "calcutta") {
      var CC = calcutta(board, now), meC = CC.rows.filter(function (r) { return r.me; })[0], money = function (v) { return (v < 0 ? "-$" : "$") + Math.abs(Math.round(v)).toLocaleString("en-US"); };
      if (!CC.lots.length) return { text: "Field set on Selection Sunday", tone: "wait" };
      if (CC.state === "setup") return { text: board.projected ? "Practice auction on the projected field" : "Auction not started", tone: "wait" };
      if (CC.state === "live" || CC.state === "paused") return { text: "Auction " + (CC.state === "live" ? "live" : "paused") + ": " + CC.sold + " of " + CC.lots.length + " sold", tone: "ok" };
      if (CC.done) return meC && meC.place === 1 && meC.lots.length ? { text: "You won", tone: "won" } : { text: meC ? "Finished " + standing(CC.rows) + ", " + money(meC.net) : "Over", tone: "done" };
      return { text: meC && meC.lots.length ? standing(CC.rows, function (r) { return money(r.net) + " net"; }) : "Auction over, " + money(CC.pot) + " pot", tone: "ok" };
    }
    if (kind === "five") {
      var F = five(board, now), me5 = F.rows.filter(function (r) { return r.me; })[0] || {};
      if (board.projected || F.lock == null) return { text: "Field set on Selection Sunday", tone: "wait" };
      if (!F.locked) return me5.picked ? { text: "Teams in", tone: "ok" } : { text: "Pick 5 teams", tone: "todo", due: F.lock };
      if (F.done) return me5.place === 1 && me5.picked ? { text: "You won", tone: "won" } : { text: "Finished " + standing(F.rows), tone: "done" };
      return { text: standing(F.rows, function (r) { return r.points + " pts"; }), tone: "ok" };
    }
    if (kind === "bowls") {
      var set = games.filter(function (g) { return g.a && g.b; });
      if (!set.length) return { text: "Waiting for matchups", tone: "wait" };
      var B = bowls(board, now), meB = B.rows.filter(function (r) { return r.me; })[0] || {};
      if (B.done) return meB.place === 1 ? { text: "You won", tone: "won" } : { text: "Finished " + standing(B.rows), tone: "done" };
      var open = set.filter(function (g) { return ms(g.kickoff) > now && !mine["g" + g.id]; });
      var started = games.some(function (g) { return ms(g.kickoff) <= now; });
      var where = started ? standing(B.rows, function (r) { return r.points + " pts"; }) : "";
      // the due time drives the reminder emails (supabase/functions/fk-clock): someone who hasn't made a single pick
      // gets one before the first bowl and then no more, rather than one before every game
      var any = Object.keys(mine).some(function (k) { return k[0] === "g" && mine[k]; });
      if (open.length) return { text: open.length + (open.length === 1 ? " pick" : " picks") + " to make" + (where ? ". " + where : ""), tone: "todo", due: any || !started ? nextAfter(open.map(function (g) { return ms(g.kickoff); }), now) : null };
      return { text: where || "All picks in", tone: "ok" };
    }
    if (kind === "nflpo") {
      var lk = board.lock ? ms(board.lock) : null, P = nflpo(board, now), meP = P.rows.filter(function (r) { return r.me; })[0] || {};
      if (P.done) return meP.place === 1 ? { text: "You won", tone: "won" } : { text: "Finished " + standing(P.rows), tone: "done" };
      if (!lk || now < lk) {
        if ((board.field || []).length < 14) return { text: "Field set after week 18", tone: "wait" };
        return meP.picked >= 13 ? { text: "Bracket in", tone: "ok" } : { text: "Finish your bracket", tone: "todo", due: lk };
      }
      return { text: standing(P.rows, function (r) { return r.points + " pts"; }), tone: "ok" };
    }
    if (kind === "cfpo") {
      var lkc = board.lock ? ms(board.lock) : null, Pc2 = cfpo(board, now), meC = Pc2.rows.filter(function (r) { return r.me; })[0] || {};
      if (Pc2.done) return meC.place === 1 ? { text: "You won", tone: "won" } : { text: "Finished " + standing(Pc2.rows), tone: "done" };
      if (!lkc || now < lkc) return meC.picked >= 11 ? { text: "Bracket in", tone: "ok" } : { text: "Finish your bracket", tone: "todo", due: lkc };
      return { text: standing(Pc2.rows, function (r) { return r.points + " pts"; }), tone: "ok" };
    }
    if (kind === "nflff") {
      var X = nflff(board, stats), meX = X.rows.filter(function (r) { return r.me; })[0] || { rounds: {} };
      var sb = games.filter(function (g) { return g.round === 4; })[0];
      if (sb && sb.final) return meX.place === 1 ? { text: "You won", tone: "won" } : { text: "Finished " + standing(X.rows), tone: "done" };
      for (var r = 1; r <= 4; r++) {
        var rg = games.filter(function (g) { return g.round === r && g.a && g.b; });
        var fut = rg.map(function (g) { return ms(g.kickoff); }).filter(function (t) { return t > now; });
        if (!rg.length || !fut.length) continue;
        var setN = (meX.rounds[r] || {}).set || 0;
        if (setN < FF_SLOTS.length) return { text: (setN ? FF_SLOTS.length - setN + (FF_SLOTS.length - setN === 1 ? " spot open" : " spots open") : "Set your lineup") + (r > 1 ? ". " + standing(X.rows) : ""), tone: "todo", due: Math.min.apply(null, fut) };
        return { text: r > 1 ? standing(X.rows) : "Lineup set", tone: "ok" };
      }
      if (!games.some(function (g) { return g.a && g.b; })) {
        var proj = (board.field || []).filter(function (f) { return f.seed >= 2 && f.seed <= 7; }).length === 12;
        if (!proj) return { text: "Opens after week 18", tone: "wait" };
        var s1 = (meX.rounds[1] || {}).set || 0;
        return { text: s1 >= FF_SLOTS.length ? "Projected lineup set" : "Projected Wild Card lineup open", tone: "wait" };
      }
      return { text: standing(X.rows), tone: "ok" };
    }
    if (kind === "squares") {
      var S = squares(board, now), mineN = S.mine;
      var won = S.periods.filter(function (x) { return x.cell && x.cell.mine; });
      if (S.game && S.game.final) return won.length ? { text: "Won " + won.map(function (x) { return x.label; }).join(", "), tone: "won" } : { text: "Over", tone: "done" };
      if (won.length) return { text: "Won " + won.map(function (x) { return x.label; }).join(", ") + " so far", tone: "ok" };
      if (!S.locked) return mineN ? { text: mineN + (mineN === 1 ? " square" : " squares") + ". Numbers not drawn yet", tone: "ok" } : { text: "Claim your squares", tone: "todo", due: S.game ? ms(S.game.kickoff) - 30 * 60e3 : null };
      return { text: mineN + (mineN === 1 ? " square" : " squares") + ", numbers drawn", tone: "ok" };
    }
    return { text: "", tone: "ok" };
  }


  /* March Madness bracket ('bracket'). All 63 games from the Round of 64 to the title, picked before the first Round of
     64 tip. A right pick scores 10, 20, 40, 80, 160 and 320 points by round; ties go to the closest guess at the title
     game's total points. Slots: b:<region>:<round>:<k> for rounds 1-4 inside a region (k counts matchups down the
     region from the 1-16 game), b:ff:<0|1> for the semifinals, b:ch for the champion. An Opening Round slot holds both
     teams until it's played: pick either one through. */
  var MM_ORDER = [1, 16, 8, 9, 5, 12, 4, 13, 6, 11, 3, 14, 7, 10, 2, 15];
  var MM_PTS = [0, 10, 20, 40, 80, 160, 320];
  var MM_REGIONS = ["East", "West", "South", "Midwest"];
  // which regions meet in each national semifinal. Set it with the real bracket on Selection Sunday; until then the
  // first region listed plays the fourth and the second the third (the projection's East-Midwest and West-South)
  var MM_FF = { 2026: [["East", "South"], ["West", "Midwest"]], 2027: null };
  var mmK = function (seed) { var i = MM_ORDER.indexOf(+seed); return i < 0 ? null : i >> 1; };
  function mmField(board) {
    var games = board.games || [], regs = [], seedOf = {}, regionOf = {}, mates = {};
    games.forEach(function (g) { if ((g.round === 0 || g.round === 1) && g.region && regs.indexOf(g.region) < 0) regs.push(g.region); });
    regs.sort(function (a, b) { var x = MM_REGIONS.indexOf(a), y = MM_REGIONS.indexOf(b); return (x < 0 ? 9 : x) - (y < 0 ? 9 : y) || (a < b ? -1 : 1); });
    var put = function (t, seed, reg) { if (!t) return; if (seed != null) seedOf[t] = +seed; regionOf[t] = reg; };
    games.forEach(function (g) {
      if (g.round === 0) { put(g.a, g.as, g.region); put(g.b, g.bs, g.region); if (g.a && g.b) { mates[g.a] = g.b; mates[g.b] = g.a; } }
      if (g.round === 1) { put(g.a, g.as, g.region); put(g.b, g.bs, g.region); }
    });
    // each region: the eight Round of 64 matchups, each side one team or an Opening Round pair
    var regions = {};
    regs.forEach(function (r) {
      var m = []; for (var k = 0; k < 8; k++) m.push([[], []]);
      Object.keys(regionOf).forEach(function (t) {
        if (regionOf[t] !== r || seedOf[t] == null) return;
        var i = MM_ORDER.indexOf(seedOf[t]); if (i < 0) return;
        var side = m[i >> 1][i & 1]; if (side.indexOf(t) < 0) side.push(t);
      });
      // an Opening Round winner who's through shows alone; until then the pair shares the slot
      games.forEach(function (g) { if (g.round === 0 && g.region === r && g.final && g.w) { var i = MM_ORDER.indexOf(seedOf[g.w]); if (i >= 0) m[i >> 1][i & 1] = [g.w]; } });
      regions[r] = m;
    });
    var cfg = MM_FF[board.pool && board.pool.season], ff = cfg && cfg.every(function (x) { return regs.indexOf(x[0]) >= 0 && regs.indexOf(x[1]) >= 0; }) ? cfg
      : regs.length === 4 ? [[regs[0], regs[3]], [regs[1], regs[2]]] : [];
    return { regions: regions, names: regs, seedOf: seedOf, regionOf: regionOf, mates: mates, ff: ff, ready: regs.length === 4 };
  }
  // the slot a team fills by winning in a round
  function mmSlot(F, team, round) {
    var reg = F.regionOf[team], k = mmK(F.seedOf[team]);
    if (reg == null || k == null) return null;
    if (round <= 4) return "b:" + reg + ":" + round + ":" + (k >> (round - 1));
    if (round === 5) { for (var x = 0; x < F.ff.length; x++) if (F.ff[x].indexOf(reg) >= 0) return "b:ff:" + x; return null; }
    return "b:ch";
  }
  // the teams that can fill a slot, given a bracket's picks so far: [[side A teams], [side B teams]]
  function mmFeed(F, picks, slot) {
    var p = slot.split(":"), one = function (s) { return picks[s] ? [picks[s]] : []; };
    if (p[1] === "ch") return [one("b:ff:0"), one("b:ff:1")];
    if (p[1] === "ff") { var pr = F.ff[+p[2]] || []; return [one("b:" + pr[0] + ":4:0"), one("b:" + pr[1] + ":4:0")]; }
    var reg = p[1], r = +p[2], k = +p[3];
    if (r === 1) return ((F.regions[reg] || [])[k] || [[], []]).map(function (x) { return x.slice(); });
    return [one("b:" + reg + ":" + (r - 1) + ":" + (2 * k)), one("b:" + reg + ":" + (r - 1) + ":" + (2 * k + 1))];
  }
  // every slot, round by round
  function mmSlots(F) {
    var out = [];
    for (var r = 1; r <= 4; r++) F.names.forEach(function (reg) { for (var k = 0; k < 8 >> (r - 1); k++) out.push({ slot: "b:" + reg + ":" + r + ":" + k, round: r, region: reg, k: k }); });
    out.push({ slot: "b:ff:0", round: 5, k: 0 }, { slot: "b:ff:1", round: 5, k: 1 }, { slot: "b:ch", round: 6, k: 0 });
    return out;
  }
  // set a pick and clear anything later that no longer follows from it
  function mmPick(F, picks, slot, team) {
    var out = Object.assign({}, picks);
    if (team) out[slot] = team; else delete out[slot];
    mmSlots(F).forEach(function (x) {
      if (!out[x.slot]) return;
      var feed = mmFeed(F, out, x.slot), ok = feed[0].concat(feed[1]).indexOf(out[x.slot]) >= 0;
      if (!ok) delete out[x.slot];
    });
    return out;
  }
  // the favorite in every open slot, round by round (prob(a, b) is a's chance)
  function mmFill(F, picks, prob) {
    var out = Object.assign({}, picks);
    mmSlots(F).forEach(function (x) {
      if (out[x.slot]) return;
      var feed = mmFeed(F, out, x.slot), a = feed[0], b = feed[1];
      var best = function (side) { return side.slice().sort(function (u, v) { return (prob(v, u) || 0.5) - (prob(u, v) || 0.5); })[0]; };
      var ta = best(a), tb = best(b);
      if (!ta && !tb) return;
      out[x.slot] = !tb ? ta : !ta ? tb : ((prob(ta, tb) == null ? 0.5 : prob(ta, tb)) >= 0.5 ? ta : tb);
    });
    return out;
  }
  function mmBracket(board, now) {
    now = now == null ? Date.now() : ms(now);
    var F = mmField(board), games = board.games || [], by = {};
    (board.picks || []).forEach(function (p) { if (p.team != null) (by[p.user] = by[p.user] || {})[p.slot] = p.team; });
    var won = {}, out = {}, done = {};
    games.forEach(function (g) {
      if (!g.final || !g.w) return;
      var loser = g.w === g.a ? g.b : g.a; if (loser) out[loser] = true;
      if (g.round >= 1) { var sl = mmSlot(F, g.w, g.round); if (sl) { won[sl] = g.w; done[sl] = true; } }
    });
    var title = games.filter(function (g) { return g.round === 6; })[0], total = title && title.final ? (title.ap || 0) + (title.bp || 0) : null;
    var slots = mmSlots(F);
    var rows = (board.members || []).map(function (m) {
      var mine = by[m.id] || {}, pts = 0, left = 0, right = 0, picked = 0;
      slots.forEach(function (x) {
        var t = mine[x.slot]; if (!t) return;
        picked++;
        if (done[x.slot]) { if (won[x.slot] === t) { pts += MM_PTS[x.round]; right++; } }
        else if (!out[t]) left += MM_PTS[x.round];
      });
      var tb = mine.tb != null && mine.tb !== "" ? Number(mine.tb) : null;
      return { id: m.id, name: m.name, me: !!m.me, points: pts, right: right, picked: picked, max: pts + left, champ: mine["b:ch"] || null, tb: tb, off: tbOff(tb, total), hidden: !m.me && !Object.keys(mine).length };
    });
    var cmp = function (a, b) { return (b.points - a.points) || (a.off - b.off); };
    rows.sort(function (a, b) { return cmp(a, b) || (b.max - a.max) || String(a.name).localeCompare(String(b.name)); });
    var place = 0;
    rows.forEach(function (r, i) { if (!i || cmp(rows[i - 1], r)) place = i + 1; r.place = place; });
    var fin = !!(title && title.final);
    return { rows: rows, field: F, won: won, out: out, total: total, done: fin, n: slots.length, winners: fin ? rows.filter(function (r) { return r.place === 1; }).map(function (r) { return r.id; }) : null };
  }


  /* Bracket grades and win chances (Dec. 2026), for the March Madness and NFL brackets. The rest of the tournament is
     played out many times (seeded, so the numbers hold still between visits), each game won as often as the team
     ratings say, and every bracket scored against each run the way the pool scores it. From that:
     - expected points: what a bracket should score on average, next to the favorites' bracket (every game to the
       better team), which is about as many as a bracket can expect;
     - a grade: the bracket's expected points as a share of the favorites', A to F (bkGrade);
     - win chances: each bracket's share of the runs it wins outright, ties shared (the tiebreaker isn't known yet);
     - each pick's odds of coming in, and the title pick's.
     Games already played count as they went. */
  var BK_GRADES = [[0.97, "A"], [0.94, "A-"], [0.91, "B+"], [0.88, "B"], [0.85, "B-"], [0.81, "C+"], [0.77, "C"], [0.72, "C-"], [0.64, "D"], [0, "F"]];
  function bkGrade(exp, best) { var r = best > 0 ? exp / best : 0; for (var i = 0; i < BK_GRADES.length; i++) if (r >= BK_GRADES[i][0]) return BK_GRADES[i][1]; return "F"; }
  var clampP = function (p) { return p == null || isNaN(p) ? 0.5 : Math.min(0.99, Math.max(0.01, p)); };
  // run(R) -> { slot: winner } for one playout; score(sim, picks) -> points; best: the favorites' bracket
  function bkOdds(o) {
    var runs = o.runs || 5000, R = rng(o.seed || 7), freq = {}, ents = o.entries || [], wins = ents.map(function () { return 0; }), exp = ents.map(function () { return 0; }), bestExp = 0;
    for (var s = 0; s < runs; s++) {
      var sim = o.run(R);
      Object.keys(sim).forEach(function (k) { var f = freq[k] || (freq[k] = {}); f[sim[k]] = (f[sim[k]] || 0) + 1; });
      var top = -1, ids = [];
      for (var i = 0; i < ents.length; i++) {
        var v = o.score(sim, ents[i].picks); exp[i] += v;
        if (v > top) { top = v; ids = [i]; } else if (v === top) ids.push(i);
      }
      if (ents.length > 1) shareWin(wins, ids);
      if (o.best) bestExp += o.score(sim, o.best);
    }
    var pOf = function (slot, team) { return team && freq[slot] ? (freq[slot][team] || 0) / runs : 0; };
    var bE = bestExp / runs;
    return { runs: runs, pOf: pOf, best: bE, rows: ents.map(function (e, i) { var x = exp[i] / runs; return { id: e.id, name: e.name, me: !!e.me, exp: x, grade: bkGrade(x, bE), p: ents.length > 1 ? wins[i] / runs : null }; }) };
  }
  // March Madness: prob(a, b) is a's chance on a neutral floor (the college hub's ratings)
  function mmOdds(board, prob, opt) {
    opt = opt || {};
    var F = mmField(board); if (!F.ready) return { ready: false, why: "field" };
    var slots = mmSlots(F), won = {}, done = {}, games = board.games || [], memo = {};
    games.forEach(function (g) { if (g.final && g.w && g.round >= 1) { var sl = mmSlot(F, g.w, g.round); if (sl) { won[sl] = g.w; done[sl] = true; } } });
    var pp = function (a, b) { var k = a + "|" + b; if (!(k in memo)) memo[k] = clampP(prob(a, b)); return memo[k]; };
    var run = function (R) {
      var sim = {};
      for (var i = 0; i < slots.length; i++) {
        var x = slots[i];
        if (done[x.slot]) { sim[x.slot] = won[x.slot]; continue; }
        var feed = mmFeed(F, sim, x.slot), side = function (t) { return t.length > 1 ? (R() < pp(t[0], t[1]) ? t[0] : t[1]) : t[0]; };
        var a = side(feed[0]), b = side(feed[1]);
        if (a || b) sim[x.slot] = !b ? a : !a ? b : R() < pp(a, b) ? a : b;
      }
      return sim;
    };
    var RP = {}; slots.forEach(function (x) { RP[x.slot] = MM_PTS[x.round]; });
    var score = function (sim, picks) { var t = 0; for (var k in picks) if (RP[k] && sim[k] === picks[k]) t += RP[k]; return t; };
    var by = {}; (board.picks || []).forEach(function (p) { if (p.team != null && String(p.slot).indexOf("b:") === 0) (by[p.user] = by[p.user] || {})[p.slot] = p.team; });
    var ents = (opt.members || board.members || []).map(function (m) { return { id: m.id, name: m.name, me: !!m.me, picks: opt.picks && m.me ? opt.picks : by[m.id] || {} }; });
    var best = mmFill(F, {}, function (a, b) { return pp(a, b); });
    var o = bkOdds({ runs: opt.runs, seed: opt.seed || 4242 + Object.keys(done).length, run: run, score: score, entries: ents, best: best });
    o.ready = true; o.slots = slots; o.max = slots.reduce(function (t, x) { return t + MM_PTS[x.round]; }, 0); o.left = slots.filter(function (x) { return !done[x.slot]; }).length;
    // any bracket's expected points straight from each pick's odds (no new runs), its grade, and its upsets
    o.expOf = function (picks) { var t = 0; for (var k in picks) if (RP[k]) t += RP[k] * o.pOf(k, picks[k]); return t; };
    o.gradeOf = function (picks) { return bkGrade(o.expOf(picks), o.best); };
    o.upsets = function (picks) { var n = 0; for (var k in picks) { if (!RP[k] || done[k]) continue; var f = mmFeed(F, picks, k), a = f[0].length === 1 ? f[0][0] : null, b = f[1].length === 1 ? f[1][0] : null; if (a && b && (picks[k] === a ? pp(a, b) : pp(b, a)) < 0.4995) n++; } return n; };
    return o;
  }
  // NFL: each game from the teams' regular-season point differential a game, 1.5 points to the better seed at home and
  // a neutral Super Bowl (as reach() plays it). Slots score by round: a team that wins round r scores for a pick of it
  // in any round-r slot, as nflpo() does.
  function nflpoOdds(board, opt) {
    opt = opt || {};
    var field = board.field || []; if (field.length < 14) return { ready: false, why: "field" };
    var seed = {}, conf = {}, str = {}, done = {};
    field.forEach(function (f) { seed[f.team] = f.seed; conf[f.team] = f.conf; str[f.team] = f.gp ? (f.pd || 0) / f.gp : 0; });
    (board.games || []).forEach(function (g) { if (g.final && g.w && g.a && g.b) done[g.round + ":" + [g.a, g.b].sort().join("-")] = g.w; });
    var play = function (R, r, a, b, neutral) {
      var k = done[r + ":" + [a, b].sort().join("-")]; if (k) return k;
      var home = neutral ? 0 : seed[a] < seed[b] ? 1.5 : -1.5;
      return R() < normCdf((str[a] - str[b] + home) / 13.5) ? a : b;
    };
    var run = function (R) {
      var sim = {}, champs = {};
      ["AFC", "NFC"].forEach(function (cf) {
        var c = cf[0], bySeed = {}; Object.keys(seed).forEach(function (t) { if (conf[t] === cf) bySeed[seed[t]] = t; });
        var adv = [[2, 7], [3, 6], [4, 5]].map(function (x, i) { var w = play(R, 1, bySeed[x[0]], bySeed[x[1]]); sim[c + "wc" + (i + 1)] = w; return w; });
        adv.sort(function (x, y) { return seed[x] - seed[y]; });
        var w1 = play(R, 2, bySeed[1], adv[2]), w2 = play(R, 2, adv[0], adv[1]);
        sim[c + "dv1"] = w1; sim[c + "dv2"] = w2;
        var a = seed[w1] < seed[w2] ? w1 : w2, b = a === w1 ? w2 : w1;
        champs[cf] = sim[c + "cf"] = play(R, 3, a, b);
      });
      sim.sb = play(R, 4, champs.AFC, champs.NFC, true);
      return sim;
    };
    // a pick scores when its team wins that round in this run (any slot of the round)
    var roundOf = function (slot) { return slot === "sb" ? 4 : /cf$/.test(slot) ? 3 : /dv/.test(slot) ? 2 : 1; };
    var score = function (sim, picks) {
      var w = { 1: {}, 2: {}, 3: {}, 4: {} }; for (var k in sim) w[roundOf(k)][sim[k]] = true;
      var t = 0; for (var s in picks) { if (s === "tb" || !picks[s]) continue; var r = roundOf(s); if (w[r][picks[s]]) t += NFL_PTS[r]; } return t;
    };
    var by = {}; (board.picks || []).forEach(function (p) { if (p.team != null && p.slot !== "tb") (by[p.user] = by[p.user] || {})[p.slot] = p.team; });
    var ents = (opt.members || board.members || []).map(function (m) { return { id: m.id, name: m.name, me: !!m.me, picks: bracketPicks(field, opt.picks && m.me ? opt.picks : by[m.id] || {}) }; });
    // the favorites' bracket: the likelier winner of each game, round by round
    var best = {}, fav = function (r, a, b, neutral) { var k = done[r + ":" + [a, b].sort().join("-")]; if (k) return k; var home = neutral ? 0 : seed[a] < seed[b] ? 1.5 : -1.5; return normCdf((str[a] - str[b] + home) / 13.5) >= 0.5 ? a : b; };
    var ch = {};
    ["AFC", "NFC"].forEach(function (cf) {
      var c = cf[0], bySeed = {}; Object.keys(seed).forEach(function (t) { if (conf[t] === cf) bySeed[seed[t]] = t; });
      var adv = [[2, 7], [3, 6], [4, 5]].map(function (x, i) { return (best[c + "wc" + (i + 1)] = fav(1, bySeed[x[0]], bySeed[x[1]])); });
      adv.sort(function (x, y) { return seed[x] - seed[y]; });
      var w1 = best[c + "dv1"] = fav(2, bySeed[1], adv[2]), w2 = best[c + "dv2"] = fav(2, adv[0], adv[1]);
      var a = seed[w1] < seed[w2] ? w1 : w2; ch[cf] = best[c + "cf"] = fav(3, a, a === w1 ? w2 : w1);
    });
    best.sb = fav(4, ch.AFC, ch.NFC, true);
    var o = bkOdds({ runs: opt.runs, seed: opt.seed || 1717 + Object.keys(done).length, run: run, score: score, entries: ents, best: best });
    o.ready = true; o.max = 6 * 1 + 4 * 2 + 2 * 4 + 8; o.left = 13 - Object.keys(done).length; o.roundOf = roundOf;
    // a team's chance to win round r in any of its slots; a bracket's expected points from that, its grade and upsets
    o.pRound = function (r, team) { var t = 0; Object.keys(best).forEach(function (k) { if (roundOf(k) === r) t += o.pOf(k, team); }); return t; };
    o.expOf = function (picks) { var t = 0; for (var k in picks) { if (k === "tb" || !picks[k] || !(k in best)) continue; var r = roundOf(k); t += NFL_PTS[r] * o.pRound(r, picks[k]); } return t; };
    o.gradeOf = function (picks) { return bkGrade(o.expOf(picks), o.best); };
    o.upsets = function (picks) {
      var b = bracket(field, picks), n = 0, gs = [b.sb];
      ["AFC", "NFC"].forEach(function (c) { var x = b.confs[c]; gs = gs.concat(x.wc, x.dv, [x.cf]); });
      gs.forEach(function (g) { if (!g.a || !g.b || !g.pick || done[(g.slot === "sb" ? 4 : roundOf(g.slot)) + ":" + [g.a, g.b].sort().join("-")]) return; var o2 = g.pick === g.a ? g.b : g.a, home = g.slot === "sb" ? 0 : seed[g.pick] < seed[o2] ? 1.5 : -1.5; if (normCdf((str[g.pick] - str[o2] + home) / 13.5) < 0.4995) n++; });
      return n;
    };
    return o;
  }
  // a bracket's upsets: picks of the less likely team in a game it picked both sides of (pOf from the odds)
  function bkUpsets(picks, feedOf, prob) {
    var n = 0; Object.keys(picks).forEach(function (s) { var f = feedOf(s); if (!f) return; var a = f[0], b = f[1], t = picks[s]; if (!a || !b || (t !== a && t !== b)) return; var o = t === a ? b : a; if (clampP(prob(t, o)) < 0.5) n++; }); return n;
  }

  /* Super Bowl prop sheet ('props'). The sheet is the pool's (board.pool.extra.props): each question has choices, points
     and maybe a line ({line} in its text). {AFC} and {NFC} in a choice are the two teams. A right answer scores its
     points; the owner marks answers (extra.answers), and winner, total and margin grade themselves from the final.
     Ties go to the closest guess at the game's total points. */
  function propsGame(board) { return (board.games || []).filter(function (g) { return g.round === 4; })[0] || null; }
  function propsConf(board) { var c = {}; (board.field || []).forEach(function (f) { c[f.team] = f.conf; }); return c; }
  function propsAuto(q, board) {
    var g = propsGame(board); if (!q.auto || !g || !g.final || g.ap == null || g.bp == null) return null;
    var tot = g.ap + g.bp, mg = Math.abs(g.ap - g.bp);
    if (q.auto === "total" && q.line != null) return tot > q.line ? 0 : 1;
    if (q.auto === "margin") return mg <= 3 ? 0 : mg <= 7 ? 1 : mg <= 14 ? 2 : 3;
    if (q.auto === "winner") { var w = g.ap > g.bp ? g.a : g.b, cf = propsConf(board)[w]; var i = (q.opts || []).indexOf("{" + cf + "}"); return i >= 0 ? i : null; }
    return null;
  }
  function propsAnswer(q, board) {
    var a = ((board.pool && board.pool.extra) || {}).answers || {};
    return a[q.id] != null ? +a[q.id] : propsAuto(q, board);
  }
  function props(board, now) {
    var sheet = ((board.pool && board.pool.extra) || {}).props || [], by = {};
    (board.picks || []).forEach(function (p) { if (p.team != null) (by[p.user] = by[p.user] || {})[p.slot] = p.team; });
    var ans = {}; sheet.forEach(function (q) { ans[q.id] = propsAnswer(q, board); });
    var g = propsGame(board), total = g && g.final && g.ap != null ? g.ap + g.bp : null;
    var rows = (board.members || []).map(function (m) {
      var mine = by[m.id] || {}, pts = 0, right = 0, left = 0, picked = 0;
      sheet.forEach(function (q) {
        var v = mine["p:" + q.id]; if (v == null || v === "") return;
        picked++;
        if (ans[q.id] == null) left += +q.pts || 1;
        else if (+v === ans[q.id]) { pts += +q.pts || 1; right++; }
      });
      var tb = mine.tb != null && mine.tb !== "" ? Number(mine.tb) : null;
      return { id: m.id, name: m.name, me: !!m.me, points: pts, right: right, picked: picked, max: pts + left, tb: tb, off: tbOff(tb, total) };
    });
    var cmp = function (a, b) { return (b.points - a.points) || (a.off - b.off); };
    rows.sort(function (a, b) { return cmp(a, b) || (b.max - a.max) || String(a.name).localeCompare(String(b.name)); });
    var place = 0;
    rows.forEach(function (r, i) { if (!i || cmp(rows[i - 1], r)) place = i + 1; r.place = place; });
    var graded = sheet.filter(function (q) { return ans[q.id] != null; }).length, done = !!sheet.length && graded === sheet.length && total != null;
    return { rows: rows, sheet: sheet, answers: ans, graded: graded, total: total, done: done, winners: done ? rows.filter(function (r) { return r.place === 1; }).map(function (r) { return r.id; }) : null };
  }

  /* Oscars ballot ('oscars'). The ballot is the site's file, one for every pool (board.ballot, from
     fantasy/pools/oscars-<year>.json): each category's points and nominees, and the official winners as they're
     announced. Picks are p:<category> = a nominee's id. The owner can mark winners (extra.answers) and the show's
     length in minutes (extra.tbAnswer) ahead of the file. A pick on someone who isn't on the ballot (a predicted
     nominee who missed) doesn't count. Most points wins; ties go to the closest guess at the show's length. Before the
     nominations (OSC_NOMS) the ballot is the pundits' predicted nominees, for practice. */
  var OSC_NOMS = { 2027: "2027-01-21T13:30:00Z", 2028: "2028-01-20T13:30:00Z" };
  // a right pick: the winner, or either winner of a tie (two ids joined by "|", as the Live Action Short in 2026)
  var oscRight = function (ans, v) { return ans != null && v != null && String(ans).split("|").indexOf(String(v)) >= 0; };
  function oscarsWin(c, board) {
    var a = ((board.pool && board.pool.extra) || {}).answers || {};
    return a[c.id] != null ? String(a[c.id]) : c.win != null ? String(c.win) : null;
  }
  function oscars(board, now) {
    var bal = board.ballot || {}, ex = (board.pool && board.pool.extra) || {}, by = {};
    var cats = (bal.cats || []).filter(function (c) { return c.noms && c.noms.length; });
    (board.picks || []).forEach(function (p) { if (p.team != null) (by[p.user] = by[p.user] || {})[p.slot] = String(p.team); });
    var ans = {}; cats.forEach(function (c) { ans[c.id] = oscarsWin(c, board); });
    var run = ex.tbAnswer != null ? Number(ex.tbAnswer) : bal.runtime != null ? Number(bal.runtime) : null;
    var season = (board.pool && board.pool.season) || bal.season, nomsAt = OSC_NOMS[season] ? ms(OSC_NOMS[season]) : null;
    var projected = bal.cats ? !!bal.projected : nomsAt != null && now < nomsAt;
    var rows = (board.members || []).map(function (m) {
      var mine = by[m.id] || {}, pts = 0, right = 0, left = 0, picked = 0, raw = 0;
      Object.keys(mine).forEach(function (k) { if (k.indexOf("p:") === 0) raw++; });
      cats.forEach(function (c) {
        var v = mine["p:" + c.id], w = +c.pts || 1;
        if (v == null || !c.noms.some(function (n) { return n.id === v; })) return;
        picked++;
        if (ans[c.id] == null) left += w;
        else if (oscRight(ans[c.id], v)) { pts += w; right++; }
      });
      var tb = mine.tb != null && mine.tb !== "" ? Number(mine.tb) : null;
      return { id: m.id, name: m.name, me: !!m.me, points: pts, right: right, picked: bal.cats ? picked : raw, max: pts + left, tb: tb, off: tbOff(tb, run) };
    });
    var cmp = function (a, b) { return (b.points - a.points) || (a.off - b.off); };
    rows.sort(function (a, b) { return cmp(a, b) || (b.max - a.max) || String(a.name).localeCompare(String(b.name)); });
    var place = 0;
    rows.forEach(function (r, i) { if (!i || cmp(rows[i - 1], r)) place = i + 1; r.place = place; });
    var graded = cats.filter(function (c) { return ans[c.id] != null; }).length, done = !!cats.length && !projected && graded === cats.length;
    var total = cats.reduce(function (t, c) { return t + (+c.pts || 1); }, 0);
    return { rows: rows, cats: cats, answers: ans, graded: graded, runtime: run, total: total, projected: projected, done: done,
      winners: done ? rows.filter(function (r) { return r.place === 1; }).map(function (r) { return r.id; }) : null };
  }

  /* Bracketology ('bracketology'): call the whole field and every team's seed line before the selection show. A ballot
     is s:<team> = his seed (1 to 16). It's scored the way the Bracket Matrix scores the pros: 1 point for each team in
     the field, 2 more for his exact seed, 1 more for a seed one line off (3, 2, 1). Before Selection Sunday the board's
     games are the college hub's projected bracket (board.projected), and a ballot is scored against that as a preview,
     "if the field were picked today". The field is whatever the bracket holds (76 teams from 2027, 68 before). Ties go
     to more exact seeds, then more teams in the field. Ballots stay private until the show starts (board.bktLock). */
  var BKT_PTS = { field: 1, exact: 2, near: 1 };
  function bktBallot(board, uid) {
    var o = {};
    (board.picks || []).forEach(function (k) { if (k.user === uid && /^s:/.test(k.slot) && k.team != null && k.team !== "") o[k.slot.slice(2)] = +k.team; });
    return o;
  }
  function bktScore(ballot, seedOf) {
    var s = { points: 0, inField: 0, exact: 0, near: 0, n: 0 };
    Object.keys(ballot).forEach(function (t) {
      s.n++;
      var real = seedOf[t]; if (real == null) return;
      s.inField++; s.points += BKT_PTS.field;
      var d = Math.abs(real - ballot[t]);
      if (d === 0) { s.exact++; s.points += BKT_PTS.exact; } else if (d === 1) { s.near++; s.points += BKT_PTS.near; }
    });
    return s;
  }
  function bracketology(board, now) {
    now = now == null ? Date.now() : ms(now);
    var F = mmField(board), real = !board.projected && F.ready, lock = board.bktLock ? ms(board.bktLock) : null;
    var size = Object.keys(F.seedOf).length, count = {};
    (board.picks || []).forEach(function (k) { if (/^s:/.test(k.slot)) count[k.user] = (count[k.user] || 0) + 1; });
    var rows = (board.members || []).map(function (m) {
      var b = bktBallot(board, m.id), seen = Object.keys(b).length > 0, sc = F.ready && seen ? bktScore(b, F.seedOf) : null;
      return { id: m.id, name: m.name, me: !!m.me, picked: count[m.id] || 0, seen: seen, points: sc ? sc.points : 0, inField: sc ? sc.inField : 0, exact: sc ? sc.exact : 0, near: sc ? sc.near : 0 };
    });
    var cmp = function (a, b) { return (b.points - a.points) || (b.exact - a.exact) || (b.inField - a.inField); };
    rows.sort(function (a, b) { return cmp(a, b) || (b.picked - a.picked) || String(a.name).localeCompare(String(b.name)); });
    var place = 0;
    rows.forEach(function (r, i) { if (!i || cmp(rows[i - 1], r)) place = i + 1; r.place = place; });
    return { rows: rows, real: real, projected: !real, ready: F.ready, size: size, max: size * (BKT_PTS.field + BKT_PTS.exact), lock: lock,
      locked: lock != null && now >= lock, field: F, done: real,
      winners: real ? rows.filter(function (r) { return r.place === 1 && r.seen; }).map(function (r) { return r.id; }) : null };
  }
  // a ballot to start from: the projected bracket's field and seeds (board.projected), or nothing
  function bktStart(board) { var F = mmField(board), o = {}; if (!board.projected) return o; Object.keys(F.seedOf).forEach(function (t) { o[t] = F.seedOf[t]; }); return o; }

  /* March Madness fantasy ('mmff'): a five-man lineup each tournament round (two guards, two forwards, one of anyone),
     each player once all tournament, each locking at his own game's tip. A pick is "playerId@teamId" in slot
     "r<round>:<spot>". Points from the box scores, daily-fantasy style (MMFF_PTS).
     stats: { round: { players: { id: points } } }, and a round counts once any of its games has a box score. */
  var MMFF_SLOTS = ["G1", "G2", "F1", "F2", "UTIL"];
  var mmffSlots = function (slot) { return slot === "UTIL" ? ["G", "F", "C"] : slot.charAt(0) === "G" ? ["G"] : ["F", "C"]; };
  var MMFF_PTS = { pts: 1, reb: 1.2, ast: 1.5, stl: 3, blk: 3, tov: -1 };
  var MMFF_ROUND = ["", "Round of 64", "Round of 32", "Sweet 16", "Elite 8", "Final Four", "Title game"];
  function mmffPoints(line) { var t = 0; Object.keys(MMFF_PTS).forEach(function (k) { t += (+line[k] || 0) * MMFF_PTS[k]; }); return Math.round(t * 10) / 10; }
  function mmff(board, stats) {
    stats = stats || {};
    var by = {};
    (board.picks || []).forEach(function (p) { var m = /^r([1-6]):(\w+)$/.exec(p.slot); if (!m || !p.team) return; ((by[p.user] = by[p.user] || {})[m[1]] = by[p.user][m[1]] || {})[m[2]] = String(p.team); });
    var rows = (board.members || []).map(function (mb) {
      var mine = by[mb.id] || {}, rounds = {}, total = 0, used = {};
      for (var r = 1; r <= 6; r++) {
        var lu = mine[r] || {}, pts = 0, scored = !!(stats[r] && stats[r].players), each = {};
        MMFF_SLOTS.forEach(function (sl) {
          var v = lu[sl]; if (!v) return;
          var id = v.split("@")[0]; used[id] = r;
          var x = scored ? stats[r].players[id] : null;
          each[sl] = scored ? (x == null ? null : x) : null; pts += x || 0;
        });
        pts = Math.round(pts * 10) / 10;
        rounds[r] = { lineup: lu, pts: scored ? pts : null, each: each, set: Object.keys(lu).length };
        if (scored) total += pts;
      }
      return { id: mb.id, name: mb.name, me: !!mb.me, rounds: rounds, total: Math.round(total * 10) / 10, used: used };
    });
    rows.sort(function (a, b) { return (b.total - a.total) || String(a.name).localeCompare(String(b.name)); });
    var place = 0;
    rows.forEach(function (r, i) { if (!i || rows[i - 1].total !== r.total) place = i + 1; r.place = place; });
    var title = (board.games || []).filter(function (g) { return g.round === 6; })[0];
    return { rows: rows, done: !!(title && title.final) };
  }

  /* ---------- the pools calendar ----------
     The season's key dates (CAL) and Up next (UP_NEXT): the one game to set up now, by the calendar. Both the Pools pages
     (fantasy-kit/pools.js) and the reminder job (fk-clock poolNudges, which tells a group's owner it's time for the next
     game) read them from here, so they always agree. Roll forward each summer.
     FK.pools.upNextAt(now)  the Up next windows open at now (a time in ms), in order */
  var CAL = {
    nflWeek1: "2026-09-10", nbaTip: "2026-10-20", nbaEnd: "2027-04-11", bowlsSet: "2026-12-06", bowls: "2026-12-15", cfpR1: "2026-12-18", nflField: "2027-01-10", wildCard: "2027-01-16",
    cfpTitle: "2027-01-25", oscarNoms: "2027-01-21", superBowl: "2027-02-14", selection: "2027-03-14", oscars: "2027-03-14", mmTitle: "2027-04-05",
    // the 76-team tournament: 12 Opening Round games, then the Round of 64 (NCAA.com's 2027 schedule)
    mmOpen: "2027-03-16", mmR64: "2027-03-18",
    // next NFL season: expected, the Thursday after Labor Day. The league sets it in May: check it then.
    nflNext: "2027-09-09",
    // the four Slams' main draws (the ATP's 2027 calendar), for the tennis Slam draft (tools/tennis_slam.py has the same)
    ao: "2027-01-17", aoEnd: "2027-01-31", rg: "2027-05-23", rgEnd: "2027-06-06", wim: "2027-06-28", wimEnd: "2027-07-11", uso: "2027-08-29", usoEnd: "2027-09-12",
  };
  var SLAMS = [["Australian Open", CAL.ao, CAL.aoEnd], ["Roland Garros", CAL.rg, CAL.rgEnd], ["Wimbledon", CAL.wim, CAL.wimEnd], ["US Open", CAL.uso, CAL.usoEnd]];
  function day0(d) { return Date.parse(d + "T05:00:00Z"); }
  function shortDate(d) { return new Date(day0(d) + 12 * 3600e3).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }); }

  /* Up next: the one game to set up now, by the calendar (from the day shown up to, not including, the day it ends).
     Each is a game in GAMES; the text says why now. Roll forward with CAL each summer. */
  var UP_NEXT = [
    { key: "bowls", from: "2026-11-15", until: CAL.bowlsSet, title: "Bowl pick'em", text: "Matchups come out " + shortDate(CAL.bowlsSet) + " and the games start " + shortDate(CAL.bowls) + ". Make your pool now so everyone's in before picks open." },
    { key: "bowls", from: CAL.bowlsSet, until: CAL.bowls, title: "Bowl pick'em", text: "The matchups are out and the first bowl kicks off " + shortDate(CAL.bowls) + ". Get a pool going before it does." },
    { key: "cfpo", from: CAL.bowlsSet, until: CAL.cfpR1, title: "College Football Playoff bracket", text: "The 12-team bracket is set and locks at the first kickoff, " + shortDate(CAL.cfpR1) + ". Get a pool going alongside your bowl pick'em." },
    { key: "nflpo", from: CAL.cfpR1, until: CAL.nflField, title: "NFL playoff bracket", text: "The field is set " + shortDate(CAL.nflField) + " and brackets lock at the first Wild Card kickoff. Practice on the projected field until then." },
    { key: "nflpo", from: CAL.nflField, until: CAL.wildCard, title: "NFL playoff bracket", text: "The field is set. Brackets lock at the first Wild Card kickoff, " + shortDate(CAL.wildCard) + " weekend." },
    { key: "props", from: CAL.wildCard, until: CAL.superBowl, title: "Super Bowl prop sheet", text: "Nineteen questions on the Super Bowl, " + shortDate(CAL.superBowl) + ": the coin toss to the Gatorade. Make a sheet for your party; it locks at kickoff." },
    { key: "bracket", from: "2027-02-15", until: CAL.selection, title: "March Madness bracket", text: "The field comes out " + shortDate(CAL.selection) + ". Start your pool now and practice on the projected bracket; brackets lock at the first Round of 64 tip." },
    // the field is out: the tournament games, until the first Round of 64 tip locks them
    { key: "bracket", from: CAL.selection, until: CAL.mmR64, title: "March Madness bracket", text: "The field is out. The Opening Round starts " + shortDate(CAL.mmOpen) + ", and brackets lock at the first Round of 64 tip, " + shortDate(CAL.mmR64) + "." },
    { key: "survivor", from: CAL.selection, until: CAL.mmR64, title: "March Madness survivor", text: "One team a day from the first round, " + shortDate(CAL.mmR64) + ", to the title game. Get everyone in before the first tip." },
    { key: "five", from: CAL.selection, until: CAL.mmR64, title: "March Madness 5 teams", text: "Five teams whose seeds add up to 25, locked at the first Round of 64 tip, " + shortDate(CAL.mmR64) + "." },
    { key: "mmff", from: CAL.selection, until: CAL.mmR64, title: "March Madness tournament fantasy", text: "A five-man lineup every round, each player once. The first round tips " + shortDate(CAL.mmR64) + "." },
    // the next NFL season: the pools that run all year
    { key: "nfl", from: "2027-08-01", until: CAL.nflNext, title: "NFL survivor", text: "The NFL season starts in early September. Get your survivor pool going before week 1." },
    { key: "pickem", from: "2027-08-01", until: CAL.nflNext, title: "NFL pick'em", text: "Every game against the spread, all season. Start your group's pick'em before week 1 in early September." },
    { key: "wins", from: "2027-08-01", until: CAL.nflNext, title: "NFL wins pool", text: "Draft real teams before week 1 in early September and ride their wins all season." },
    { key: "oscars", from: "2027-02-15", until: "2027-03-15", title: "Oscars ballot", text: "The Oscars are " + shortDate(CAL.oscars) + ". Make a ballot pool for your watch party: every category, and it locks when the show starts." },
  ];
  // each Slam: the two weeks before its main draw, after everything else on the calendar
  SLAMS.forEach(function (x) {
    UP_NEXT.push({ key: "slam", from: new Date(day0(x[1]) - 14 * 864e5 + 12 * 3600e3).toISOString().slice(0, 10), until: x[1], title: x[0] + " Slam draft",
      text: "The " + x[0] + " starts " + shortDate(x[1]) + ". Its draw comes out a few days before: draft the men's and women's draws once it's out." });
  });
  function upNextAt(now) { return UP_NEXT.filter(function (x) { return now >= day0(x.from) && now < day0(x.until); }); }

  var api = { bkGrade: bkGrade, BK_GRADES: BK_GRADES, bkOdds: bkOdds, mmOdds: mmOdds, nflpoOdds: nflpoOdds, bkUpsets: bkUpsets, PTS: PTS, ROUNDS: ROUNDS, MIN_SEEDS: MIN_SEEDS, days: days, field: field, seedOf: seedOf, survivor: survivor, choices: choices, five: five, fiveCheck: fiveCheck, xPts: xPts, winProb: winProb, CAL_PAY: CAL_PAY, CAL_WINS: CAL_WINS, calPay: calPay, calPayTotal: calPayTotal, calLots: calLots, calValue: calValue, calcutta: calcutta, NFL_LAST: NFL_LAST, nflWeeks: nflWeeks, nfl: nfl, nflChoices: nflChoices, lineProb: lineProb, normCdf: normCdf,
    bowls: bowls, bowlGames: bowlGames, bowlShort: bowlShort, bowlTitle: bowlTitle, bowlBadge: bowlBadge, bowlsCheck: bowlsCheck, autoRank: autoRank, NFL_PTS: NFL_PTS, bracket: bracket, bracketPicks: bracketPicks, nflpo: nflpo, CFP_PTS: CFP_PTS, cfpRound: cfpRound, cfpBracket: cfpBracket, cfpPicks: cfpPicks, cfpo: cfpo, FF_SLOTS: FF_SLOTS, ffSlots: ffSlots, nflff: nflff, ffPlaying: ffPlaying, reach: reach, status: status, ord: ord, squares: squares, SQ_PERIODS: SQ_PERIODS, survPlan: survPlan, bowlsOdds: bowlsOdds, survOdds: survOdds, atsOdds: atsOdds, assign: assign, recap: recap,
    MM_PTS: MM_PTS, MM_FF: MM_FF, mmField: mmField, mmSlot: mmSlot, mmFeed: mmFeed, mmSlots: mmSlots, mmPick: mmPick, mmFill: mmFill, mmBracket: mmBracket,
    props: props, propsAnswer: propsAnswer, propsAuto: propsAuto, propsGame: propsGame, propsConf: propsConf,
    OSC_NOMS: OSC_NOMS, oscars: oscars, oscarsWin: oscarsWin,
    BKT_PTS: BKT_PTS, bracketology: bracketology, bktBallot: bktBallot, bktScore: bktScore, bktStart: bktStart,
    MMFF_SLOTS: MMFF_SLOTS, mmffSlots: mmffSlots, MMFF_PTS: MMFF_PTS, MMFF_ROUND: MMFF_ROUND, mmffPoints: mmffPoints, mmff: mmff,
    oscRight: oscRight, CAL: CAL, day0: day0, shortDate: shortDate, UP_NEXT: UP_NEXT, upNextAt: upNextAt, SLAMS: SLAMS };
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.FK = root.FK || {}; root.FK.pools = api; }
})(typeof window !== "undefined" ? window : this);
