/* Season awards: one model for the NBA Hub's award odds and Dynasty Mode's award voting.
   Every award is a weighted score of a few parts, each a z-score against the league's rotation players:
     value   impact above replacement (offense + defense per 100, +2.5) times minutes, scaled to 36
     box     the stat line voters read: points + .45 rebounds + .8 assists + 1.3 (steals + blocks)
     def     defensive impact above replacement times minutes
     stocks  steals + 1.25 blocks + .12 rebounds
     win     the team's winning percentage (projected to the end of the season while it's being played)
   Value, box and def are discounted for games missed (by the square root of the share played).
     MVP          .42 value  .33 box  .25 win          65 games, 20+ minutes
     All-NBA      .45 value  .42 box  .13 win          65 games, 20+ minutes; top 15, positionless
     DPOY         .55 def    .35 stocks  .10 win       65 games, 20+ minutes; All-Defense is the top 10
     ROY          .55 box    .30 value  .15 minutes    rookies; All-Rookie is the top 10
     Sixth Man    .55 box    .45 value                 more games off the bench than started
     MIP          .75 gain in box  .25 gain in value   65 games; 20+ games, 10+ minutes and under 22 points a game last season, 22+ minutes now, 29 or younger
   Voters disagree a little: each ballot adds noise of 0.12 (in z units). While the season is being played, each score
   can also drift by 0.6 times the square root of the share of the season left, and games played are simulated, so
   the 65-game rule can knock a player out. */
(function (root) {
  "use strict";
  var SEASON = 82, NEED = 65;
  var W = {
    mvp: { value: .42, box: .33, win: .25 },
    allnba: { value: .45, box: .42, win: .13 },
    dpoy: { def: .55, stocks: .35, win: .10 },
    roy: { box: .55, value: .30, mpg: .15 },
    smoy: { box: .55, value: .45 },
    mip: { dbox: .75, dvalue: .25 }
  };
  var NAMES = { mvp: "Most Valuable Player", roy: "Rookie of the Year", dpoy: "Defensive Player of the Year", smoy: "Sixth Man of the Year", mip: "Most Improved Player", allnba: "All-NBA", alldef: "All-Defense", allrookie: "All-Rookie" };
  var SHORT = { mvp: "MVP", roy: "ROY", dpoy: "DPOY", smoy: "Sixth Man", mip: "MIP", allnba: "All-NBA", alldef: "All-Defense", allrookie: "All-Rookie" };

  function box(x) { return (x.ppg || 0) + .45 * (x.rpg || 0) + .8 * (x.apg || 0) + 1.3 * ((x.spg || 0) + (x.bpg || 0)); }
  function value(x) { return ((x.o || 0) + (x.d || 0) + 2.5) * (x.mpg || 0) / 36; }
  function defv(x) { return ((x.d || 0) + 1.2) * (x.mpg || 0) / 36; }
  function stocks(x) { return (x.spg || 0) + 1.25 * (x.bpg || 0) + .12 * (x.rpg || 0); }

  // the raw parts for one player; tg is his team's games so far (82 once the season is over)
  function parts(p) {
    var tg = Math.max(1, p.tg || SEASON), share = Math.sqrt(Math.min(1, (p.gp || 0) / tg));
    var out = { value: value(p) * share, box: box(p) * share, def: defv(p) * share, stocks: stocks(p), win: p.win == null ? .5 : p.win, mpg: p.mpg || 0 };
    if (p.prev && (p.prev.gp || 0) >= 20 && (p.prev.mpg || 0) >= 10) { out.dbox = box(p) - box(p.prev); out.dvalue = value(p) - value(p.prev); }
    return out;
  }
  function stats(list, k) {
    var v = list.map(function (x) { return x[k]; }).filter(function (x) { return x != null && isFinite(x); });
    if (!v.length) return [0, 1];
    var m = v.reduce(function (a, b) { return a + b; }, 0) / v.length;
    var sd = Math.sqrt(v.reduce(function (a, b) { return a + (b - m) * (b - m); }, 0) / v.length) || 1;
    return [m, sd];
  }
  // each player's parts as z-scores against the league's rotation players
  function zparts(players) {
    var P = players.map(function (p) { return { p: p, x: parts(p) }; });
    var pool = P.filter(function (r) { return r.p.mpg >= 18 && r.p.gp >= Math.max(5, .4 * (r.p.tg || SEASON)); }).map(function (r) { return r.x; });
    var mip = P.filter(function (r) { return r.x.dbox != null && r.p.mpg >= 22; }).map(function (r) { return r.x; });
    var Z = {};
    ["value", "box", "def", "stocks", "win", "mpg"].forEach(function (k) { Z[k] = stats(pool, k); });
    ["dbox", "dvalue"].forEach(function (k) { Z[k] = stats(mip, k); });
    return P.map(function (r) { var z = {}; Object.keys(Z).forEach(function (k) { if (r.x[k] != null) z[k] = (r.x[k] - Z[k][0]) / Z[k][1]; }); return { p: r.p, z: z }; });
  }
  // scores for every award, as of now. Players: {id, gp, tg, mpg, ppg, rpg, apg, spg, bpg, o, d, win, rookie, gs, prev, age}
  function score(players) {
    return zparts(players).map(function (r) {
      var z = r.z, s = {};
      Object.keys(W).forEach(function (a) { var t = 0, ok = true; Object.keys(W[a]).forEach(function (k) { if (z[k] == null) ok = false; else t += W[a][k] * z[k]; }); s[a] = ok ? t : null; });
      return { p: r.p, s: s };
    });
  }
  // Weights fitted to the betting market (nba/data/award_weights.json): each award's weights must use the same parts,
  // be zero or more and add up to 1, or that award keeps its defaults
  function setWeights(w) {
    var used = [];
    Object.keys(w || {}).forEach(function (a) {
      var x = w[a]; if (!W[a] || !x) return;
      var keys = Object.keys(W[a]), ok = Object.keys(x).length === keys.length && keys.every(function (k) { return typeof x[k] === "number" && x[k] >= 0; });
      var tot = keys.reduce(function (t, k) { return t + (x[k] || 0); }, 0);
      if (!ok || Math.abs(tot - 1) > .02) return;
      keys.forEach(function (k) { W[a][k] = x[k] / tot; }); used.push(a);
    });
    return used;
  }
  // who can win what, given games played for the season
  function eligible(p, a, gp) {
    var big = a === "mvp" || a === "allnba" || a === "dpoy";
    if (big) return gp >= NEED && (p.mpg || 0) >= 20;
    if (a === "roy") return !!p.rookie;
    if (a === "smoy") return p.gs != null ? p.gs * 2 < p.gp && (p.mpg || 0) >= 15 : !p.starter && (p.mpg || 0) >= 15;
    if (a === "mip") return gp >= NEED && p.prev && (p.prev.gp || 0) >= 20 && (p.prev.mpg || 0) >= 10 && (p.prev.ppg || 0) < 22 && (p.mpg || 0) >= 22 && (p.age == null || p.age <= 29);
    return true;
  }
  function gauss(rng) { var u = 0, v = 0; while (!u) u = rng(); while (!v) v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  function top(list, n) { return list.sort(function (a, b) { return b[1] - a[1]; }).slice(0, n).map(function (x) { return x[0]; }); }
  // One vote. sc: from score(). gpOf(i): games played for the season. drift(i, a): change in score. rng: random in [0, 1).
  function ballot(sc, gpOf, drift, rng) {
    var res = {}, lists = { mvp: [], allnba: [], dpoy: [], roy: [], smoy: [], mip: [] };
    sc.forEach(function (r, i) {
      var gp = gpOf(i);
      Object.keys(lists).forEach(function (a) {
        if (r.s[a] == null || !eligible(r.p, a, gp)) return;
        lists[a].push([i, r.s[a] + drift(i, a) + .12 * gauss(rng)]);
      });
    });
    res.mvp = top(lists.mvp.slice(), 1)[0]; res.dpoy = top(lists.dpoy.slice(), 1)[0]; res.roy = top(lists.roy.slice(), 1)[0];
    res.smoy = top(lists.smoy.slice(), 1)[0]; res.mip = top(lists.mip.slice(), 1)[0];
    var an = top(lists.allnba.slice(), 15), ad = top(lists.dpoy.slice(), 10), ar = top(lists.roy.slice(), 10);
    res.allnba = [an.slice(0, 5), an.slice(5, 10), an.slice(10, 15)]; res.alldef = [ad.slice(0, 5), ad.slice(5, 10)]; res.allrookie = [ar.slice(0, 5), ar.slice(5, 10)];
    return res;
  }
  // The season is over: one vote, with ids in place of indexes
  function vote(players, rng) {
    var sc = score(players), b = ballot(sc, function (i) { return players[i].gp; }, function () { return 0; }, rng || Math.random), id = function (i) { return i == null ? null : players[i].id; };
    var out = {};
    Object.keys(b).forEach(function (k) { out[k] = Array.isArray(b[k]) ? b[k].map(function (t) { return t.map(id); }) : id(b[k]); });
    return out;
  }
  // While the season is on: the odds of each outcome. Each player can carry pPlay, his chance of playing each game left.
  function odds(players, opt) {
    opt = opt || {}; var sims = opt.sims || 2000, rng = opt.rng || Math.random, sc = score(players), n = players.length;
    var c = {}; ["mvp", "dpoy", "roy", "smoy", "mip", "allnba", "nba1", "alldef", "allrookie"].forEach(function (k) { c[k] = new Float64Array(n); });
    var left = players.map(function (p) { return Math.max(0, SEASON - (p.tg || 0)); });
    var sd = players.map(function (p, i) { return .6 * Math.sqrt(left[i] / SEASON); });
    var eligibleNow = players.map(function (p) { return (p.tg || 0) - (p.gp || 0) <= SEASON - NEED; });
    for (var k = 0; k < sims; k++) {
      var gp = new Float64Array(n), dr = {};
      for (var i = 0; i < n; i++) {
        var p = players[i], g = p.gp || 0, pp = p.pPlay == null ? Math.min(.98, Math.max(.2, g / Math.max(1, p.tg || 1))) : p.pPlay;
        for (var j = 0; j < left[i]; j++) if (rng() < pp) g++;
        gp[i] = eligibleNow[i] ? g : Math.min(g, NEED - 1);
        dr[i] = sd[i] ? gauss(rng) * sd[i] : 0;
      }
      var b = ballot(sc, function (i) { return gp[i]; }, function (i) { return dr[i]; }, rng);
      ["mvp", "dpoy", "roy", "smoy", "mip"].forEach(function (a) { if (b[a] != null) c[a][b[a]]++; });
      b.allnba.forEach(function (t, ti) { t.forEach(function (i) { c.allnba[i]++; if (ti === 0) c.nba1[i]++; }); });
      b.alldef.forEach(function (t) { t.forEach(function (i) { c.alldef[i]++; }); });
      b.allrookie.forEach(function (t) { t.forEach(function (i) { c.allrookie[i]++; }); });
    }
    return players.map(function (p, i) {
      var o = { id: p.id, score: sc[i].s };
      Object.keys(c).forEach(function (a) { o[a] = c[a][i] / sims; });
      o.canMiss = eligibleNow[i] ? SEASON - NEED - ((p.tg || 0) - (p.gp || 0)) : -1;
      return o;
    });
  }
  var api = { zparts: zparts, setWeights: setWeights, score: score, vote: vote, odds: odds, eligible: eligible, box: box, value: value, NAMES: NAMES, SHORT: SHORT, W: W, NEED: NEED };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Awards = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
