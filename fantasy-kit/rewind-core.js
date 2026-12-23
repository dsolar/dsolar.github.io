/* Rewind: draft a lineup from an NFL week that has already been played, priced on what each player had done BEFORE
   that week, then score it on what he really did. The rules, with no page in them (fantasy-kit/rewind.js draws it):

   FK.rewind.weekOf(day, finals)   the day's week (Boston date YYYY-MM-DD): the same for everyone, from the final weeks
   FK.rewind.pool(W, P, week)      that week's players: {id, n, t, pos, opp, avg, gp, sal, pts, line, played}
   FK.rewind.valid(pool, ids)      a lineup's slots and salary: {ok, slots, sal, left, why}
   FK.rewind.score(pool, ids)      its points from the week's real box scores
   FK.rewind.best(pool)            the best lineup the cap allowed, in hindsight: {ids, pts, sal}
   FK.rewind.field(pool, n, seed)  n lineups a casual player might have set, scored: the field you're ranked against
   FK.rewind.grade(pts, best, field) {pct of perfect, beat share of the field, letter}

   Data: fantasy-kit/data/weeks-nfl.json (each week's real lines, "pts_half_ppr" among the cols, a schedule by team)
   and fantasy-kit/data/nfl.json (names, teams, positions). Half PPR, the site's default. */
(function (root) {
  "use strict";
  var CAP = 50000, FLOOR = 3000;
  // each sport: its eight slots, the classes a player fits (one each), what the last slot takes, the price of a point
  // of average, and the ways the flex can fall (counts by class) for the best-lineup search
  var SPORTS = {
    nfl: { key: "nfl", label: "half PPR", slots: ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX"], flexSlot: "FLEX", classes: ["QB", "RB", "WR", "TE"],
      flex: { RB: 1, WR: 1, TE: 1 }, need: { QB: 1, RB: 2, WR: 3, TE: 1 }, plans: [{ QB: 1, TE: 1, RB: 3, WR: 3 }, { QB: 1, TE: 1, RB: 2, WR: 4 }, { QB: 1, TE: 2, RB: 2, WR: 3 }],
      // dollars per point of average by position: a 20-point QB costs about what a 15-point back does, as in DFS
      per: { QB: 225, RB: 300, WR: 300, TE: 300 }, base: 3000, top: 9900, minGames: 2, minAvg: 2,
      cls: function (pos) { return pos[0]; } },
    // NBA: a week's box scores, priced per game, so a player with four games that week is the bargain to find
    nba: { key: "nba", label: "DraftKings points", slots: ["G", "G", "G", "F", "F", "F", "C", "UTIL"], flexSlot: "UTIL", classes: ["G", "F", "C"],
      flex: { G: 1, F: 1, C: 1 }, need: { G: 3, F: 3, C: 1 }, plans: [{ C: 1, G: 4, F: 3 }, { C: 1, G: 3, F: 4 }, { C: 2, G: 3, F: 3 }],
      // a flat $185 a point (no base, which would make every star the best value per dollar), $3,000 at the bottom
      // and a ceiling ($12,000) above the best average: what's left to find is games that week and who's due
      per: { G: 185, F: 185, C: 185 }, base: 0, top: 12000, minGames: 4, minAvg: 12,
      weights: { pts: 1, tpm: 0.5, reb: 1.25, ast: 1.5, stl: 2, blk: 2, tov: -0.5, dd: 1.5, td: 3 },
      cls: function (pos) { var p = pos[0]; return p === "PG" || p === "SG" || p === "G" ? "G" : p === "C" ? "C" : "F"; } }
  };
  var NFL = SPORTS.nfl, SLOTS = NFL.slots;

  // a seeded random (mulberry32), so a day's week and its field are the same on every device
  function rng(seed) {
    var a = seed >>> 0;
    return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; var t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function hash(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

  // the weeks that can be played: final, and with at least two weeks before them to price players on
  function finals(W) {
    var min = W.sport === "nba" ? 2 : 3;
    return Object.keys(W.weeks || {}).map(Number).filter(function (k) { return W.weeks[k].final && k >= min; }).sort(function (a, b) { return a - b; });
  }
  // the day's week: a shuffle of the final weeks dealt one a day, so a week doesn't come back until every other has
  function weekOf(day, list, sport) {
    if (!list.length) return null;
    var n = Math.floor(Date.parse(day + "T12:00:00Z") / 864e5), round = Math.floor(n / list.length), i = n % list.length;
    var order = list.slice(), r = rng(hash("rewind-" + (sport && sport !== "nfl" ? sport + "-" : "") + round));
    for (var j = order.length - 1; j > 0; j--) { var k = Math.floor(r() * (j + 1)), t = order[j]; order[j] = order[k]; order[k] = t; }
    return order[i];
  }

  var round100 = function (x) { return Math.round(x / 100) * 100; };
  function price(cls, avg, C) { C = C || NFL; return Math.max(FLOOR, Math.min(C.top, round100(C.base + (C.per[cls] || 300) * Math.max(0, avg)))); }

  // a short stat line from the week's real numbers: "24/31, 287 yds, 2 TD" or "6 rec, 81 yds, 1 TD"
  function statLine(pos, L, c, C) {
    if (!L) return "Did not play";
    var v = function (k) { return +(L[c[k]] || 0); }, out = [];
    if (C && C.key === "nba") {
      out.push(v("gp") + (v("gp") === 1 ? " game" : " games"), v("pts") + " pts", v("reb") + " reb", v("ast") + " ast");
      if (v("stl") + v("blk") >= 3) out.push(v("stl") + v("blk") + " stl+blk");
      if (v("tpm")) out.push(v("tpm") + " 3PM");
      return out.join(" \u00b7 ");
    }
    var td = v("pass_td") + v("rush_td") + v("rec_td");
    if (pos === "QB") {
      out.push(v("pass_cmp") + "/" + v("pass_att"), v("pass_yd") + " pass yds");
      if (v("rush_yd") >= 15) out.push(v("rush_yd") + " rush yds");
      if (td) out.push(td + " TD");
      if (v("pass_int")) out.push(v("pass_int") + " INT");
    } else {
      if (v("rush_att")) out.push(v("rush_att") + " car, " + v("rush_yd") + " yds");
      if (v("rec") || v("rec_tgt")) out.push(v("rec") + " rec, " + v("rec_yd") + " yds");
      if (td) out.push(td + " TD");
      if (v("fum_lost")) out.push(v("fum_lost") + " fum");
    }
    return out.join(" \u00b7 ") || "No stats";
  }

  // the week's player pool: averages from the weeks before it only, so prices are what was knowable that Sunday morning.
  // Players count with two or more games before it and a game that week: someone inactive was known to be out by
  // kickoff and would be off a real slate, while a player hurt during the game still counts with what he scored.
  // a line's fantasy points: the sport's own column (NFL, half PPR) or its weights over the box score (NBA)
  function ptsOf(L, c, C) {
    if (!L) return 0;
    if (!C.weights) return +L[c.pts_half_ppr] || 0;
    var t = 0; Object.keys(C.weights).forEach(function (k) { t += C.weights[k] * (+L[c[k]] || 0); }); return t;
  }
  function pool(W, P, week, sport) {
    var C = SPORTS[sport || W.sport || "nfl"] || NFL;
    var c = {}; (W.cols || []).forEach(function (k, i) { c[k] = i; });
    var G = c.g != null ? c.g : c.gp, sched = W.sched || {};
    var people = {}; (P.players || []).forEach(function (p) { if ((p.pos || []).length && (C.key !== "nfl" || C.classes.indexOf(p.pos[0]) >= 0)) people[p.id] = p; });
    var sum = {}, gp = {};
    for (var k = 1; k < week; k++) {
      var wk = W.weeks[k]; if (!wk) continue;
      Object.keys(wk.lines || {}).forEach(function (id) {
        var L = wk.lines[id]; if (!people[id] || !(L[G] > 0)) return;
        sum[id] = (sum[id] || 0) + ptsOf(L, c, C); gp[id] = (gp[id] || 0) + (+L[G] || 0);
      });
    }
    var cur = (W.weeks[week] || {}).lines || {};
    var out = [];
    Object.keys(people).forEach(function (id) {
      if (!(gp[id] >= C.minGames)) return;
      var L = cur[id], played = !!(L && L[G] > 0);
      if (!played) return;
      var p = people[id], cls = C.cls(p.pos), avg = sum[id] / gp[id];
      if (avg < C.minAvg) return;   // a deep backup: off the board, as he'd be off a DFS slate
      var opp = C.key === "nfl" ? (sched[p.t] || [])[week - 1] : "";
      if (opp === null) return;   // his team's bye week: nobody to play
      var games = C.key === "nba" ? Math.max(+L[c.eg] || 0, +L[G] || 0) : 1;
      out.push({ id: id, n: p.n, t: p.t, pos: cls, posLabel: (p.pos || []).join("/"), opp: opp || "", games: games, avg: Math.round(avg * 10) / 10, gp: gp[id], sal: price(cls, avg, C),
        pts: Math.round(ptsOf(L, c, C) * 10) / 10, played: played, line: statLine(cls, L, c, C), espn: p.espn || null, sport: C.key });
    });
    out.sort(function (a, b) { return b.sal - a.sal || b.avg - a.avg || (a.n < b.n ? -1 : 1); });
    return out;
  }

  // fit picked players into the slots: QB, RB x2, WR x3, TE, then the flex from what's left
  var sportOf = function (players) { return SPORTS[(players[0] && players[0].sport) || "nfl"] || NFL; };
  function place(players, C) {
    C = C || sportOf(players);
    var S = C.slots, last = S.length - 1, slots = S.map(function () { return null; }), extra = [];
    players.forEach(function (p) {
      var i = -1;
      for (var s = 0; s < last; s++) if (!slots[s] && S[s] === p.pos) { i = s; break; }
      if (i >= 0) slots[i] = p; else extra.push(p);
    });
    var bad = [];
    extra.forEach(function (p) { if (C.flex[p.pos] && !slots[last]) slots[last] = p; else bad.push(p); });
    return { slots: slots, bad: bad, need: C.need };
  }
  function byId(pl) { var m = {}; pl.forEach(function (p) { m[p.id] = p; }); return m; }
  function valid(pl, ids) {
    var m = byId(pl), ps = ids.map(function (id) { return m[id]; }).filter(Boolean);
    var sal = ps.reduce(function (a, p) { return a + p.sal; }, 0), fit = place(ps);
    var why = fit.bad.length ? "No open slot for " + fit.bad[0].n + " (" + fit.bad[0].pos + ")." : sal > CAP ? "Over the cap by $" + (sal - CAP).toLocaleString("en-US") + "." : "";
    return { ok: !fit.bad.length && sal <= CAP && ps.length === 8 && fit.slots.every(Boolean), slots: fit.slots, sal: sal, left: CAP - sal, why: why };
  }
  function score(pl, ids) {
    var m = byId(pl);
    return Math.round(ids.reduce(function (a, id) { return a + (m[id] ? m[id].pts : 0); }, 0) * 10) / 10;
  }

  // the best lineup in hindsight: for each position, the most points from exactly k players at each salary
  // (in $100 steps), then the four positions put together with the flex going to an RB, WR or TE
  function best(pl) {
    var U = CAP / 100;
    function table(list, kmax) {
      // f[k][s] = best points from k players costing s exactly-or-less hundreds; keep the picks to rebuild it
      var f = [], pick = [];
      for (var k = 0; k <= kmax; k++) { f.push(new Float64Array(U + 1).fill(k ? -1 : 0)); pick.push(new Array(U + 1).fill(null)); }
      list.forEach(function (p) {
        var w = p.sal / 100;
        for (var k = kmax; k >= 1; k--) for (var s = U; s >= w; s--) {
          var prev = f[k - 1][s - w]; if (prev < 0) continue;
          var v = prev + p.pts; if (v > f[k][s]) { f[k][s] = v; pick[k][s] = { p: p, from: pick[k - 1][s - w] }; }
        }
      });
      // make f monotone in s (spending less is allowed)
      for (var k2 = 0; k2 <= kmax; k2++) for (var s2 = 1; s2 <= U; s2++) if (f[k2][s2 - 1] > f[k2][s2]) { f[k2][s2] = f[k2][s2 - 1]; pick[k2][s2] = pick[k2][s2 - 1]; }
      return { f: f, pick: pick };
    }
    var C = sportOf(pl), by = {}, T = {};
    C.classes.forEach(function (x) {
      by[x] = pl.filter(function (p) { return p.pos === x; });
      T[x] = table(by[x], Math.max.apply(null, C.plans.map(function (pn) { return pn[x] || 0; })));
    });
    var top = { pts: -1 };
    C.plans.forEach(function (plan) {
      // put the classes together one at a time over the budget
      var steps = Object.keys(plan).map(function (x) { return [T[x], plan[x]]; });
      var acc = new Float64Array(U + 1).fill(0), how = [];
      steps.forEach(function (st, si) {
        var t = st[0].f[st[1]], next = new Float64Array(U + 1).fill(-1), arg = new Int32Array(U + 1).fill(-1);
        for (var s = 0; s <= U; s++) for (var a = 0; a <= s; a++) {
          if (acc[a] < 0 || t[s - a] < 0) continue;
          var v = acc[a] + t[s - a]; if (v > next[s]) { next[s] = v; arg[s] = a; }
        }
        how.push(arg); acc = next;
      });
      if (acc[U] > top.pts) top = { pts: acc[U], how: how, steps: steps };
    });
    if (top.pts < 0) return { ids: [], pts: 0, sal: 0 };
    // rebuild the picks
    var ids = [], s = U;
    for (var i = top.steps.length - 1; i >= 0; i--) {
      var a = top.how[i][s], st = top.steps[i], node = st[0].pick[st[1]][s - a];
      for (; node; node = node.from) ids.push(node.p.id);
      s = a;
    }
    var m = byId(pl);
    return { ids: ids, pts: Math.round(top.pts * 10) / 10, sal: ids.reduce(function (x, id) { return x + m[id].sal; }, 0) };
  }

  // the field: lineups a casual player sets, leaning on the names with big averages and spending most of the cap
  function field(pl, n, seed) {
    var C = sportOf(pl), r = rng(seed || 1), by = {}; C.classes.forEach(function (x) { by[x] = pl.filter(function (p) { return p.pos === x; }); });
    var pickW = function (list, taken, maxSal) {
      var ok = list.filter(function (p) { return !taken[p.id] && p.sal <= maxSal; });
      if (!ok.length) return null;
      var tot = ok.reduce(function (a, p) { return a + Math.pow(p.avg + 1, 2); }, 0), x = r() * tot;
      for (var i = 0; i < ok.length; i++) { x -= Math.pow(ok[i].avg + 1, 2); if (x <= 0) return ok[i]; }
      return ok[ok.length - 1];
    };
    var out = [];
    for (var t = 0; t < n * 4 && out.length < n; t++) {
      var taken = {}, left = CAP, ids = [], order = C.slots.slice(), fail = false;
      // a seeded Fisher-Yates shuffle: the same order on every device (a random sort comparator isn't)
      for (var j = order.length - 1; j > 0; j--) { var k = Math.floor(r() * (j + 1)), tmp = order[j]; order[j] = order[k]; order[k] = tmp; }
      for (var i = 0; i < order.length; i++) {
        var slot = order[i], list = slot === C.flexSlot ? Object.keys(C.flex).reduce(function (a, x) { return a.concat(by[x] || []); }, []) : by[slot];
        var still = order.length - i - 1, p = pickW(list, taken, left - still * FLOOR);
        if (!p) { fail = true; break; }
        taken[p.id] = 1; ids.push(p.id); left -= p.sal;
      }
      if (!fail && left <= 3000) out.push(score(pl, ids));
    }
    return out.sort(function (a, b) { return a - b; });
  }

  function grade(pts, top, fieldScores) {
    var pct = top > 0 ? pts / top : 0, beat = fieldScores.length ? fieldScores.filter(function (x) { return x < pts; }).length / fieldScores.length : 0;
    var letter = beat >= 0.97 ? "A+" : beat >= 0.9 ? "A" : beat >= 0.8 ? "A-" : beat >= 0.7 ? "B+" : beat >= 0.6 ? "B" : beat >= 0.5 ? "B-" : beat >= 0.4 ? "C+" : beat >= 0.3 ? "C" : beat >= 0.2 ? "C-" : beat >= 0.1 ? "D" : "F";
    return { pct: Math.round(pct * 1000) / 10, beat: Math.round(beat * 1000) / 10, letter: letter };
  }

  // the least a slot can cost in this pool: what has to be kept back for each slot still open
  function cheapest(pl) { return pl.reduce(function (m, p) { return Math.min(m, p.sal); }, CAP); }

  var api = { cheapest: cheapest, SPORTS: SPORTS, SLOTS: SLOTS, CAP: CAP, FLOOR: FLOOR, finals: finals, weekOf: weekOf, pool: pool, price: price, place: place, valid: valid, score: score, best: best, field: field, grade: grade, rng: rng, hash: hash };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FK = root.FK || {}; root.FK.rewind = api;
})(typeof window !== "undefined" ? window : globalThis);
