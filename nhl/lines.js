/* NHL Line maker math, shared by the page (nhl/app.js) and the nightly line log (tools/nhl_lines_log.js) so both set
   the same line. Works in the browser (window.NHLLines) and in node (module.exports). H is data/hub.json; injury rows
   come from data/tonight.json. */
(function (root) {
  "use strict";
  var L = {};
  L.SK_K = 0.45; L.SK_NOTE = 0.12; L.B2B = 0.12;
  // who's out, from tonight's injury report for a team (keyed by lower-case name)
  L.injOut = function (tonight, teamName) {
    var rows = tonight && tonight.inj && tonight.inj[teamName] ? tonight.inj[teamName].rows : [], out = {};
    rows.forEach(function (r) { if (/^out|injured reserve/i.test(r.st)) out[String(r.n).toLowerCase()] = true; });
    return out;
  };
  // a team's goalies, best first; the goalie mix behind its rating (share of starts); full strength is the No. 1 by
  // share (he counts 0, a backup can only cost); who starts by default is the healthy one with the most starts
  L.goalies = function (H, t, inj) {
    var share = {};
    (t.goalies || []).forEach(function (x) { share[x[0]] = x[1]; });
    var list = H.players.filter(function (p) { return p.team === t.abbr && p.grp === "G"; }).sort(function (a, b) { return (b.gaa60 || 0) - (a.gaa60 || 0); });
    var mix = list.reduce(function (m, p) { return m + (share[p.id] || 0) * (p.gaa60 || 0); }, 0);
    var healthy = list.filter(function (p) { return !inj[p.name.toLowerCase()]; });
    var byShare = function (a, b) { return (share[b.id] || 0) - (share[a.id] || 0); };
    var best = list.slice().sort(byShare)[0], starter = healthy.slice().sort(byShare)[0] || best;
    return { list: list, share: share, mix: mix, best: best, dflt: starter, inj: inj };
  };
  // key skaters: what each is worth a game in goals, from his goals above replacement over the team's games so far,
  // at a bit under half (the fill-in is better than replacement level, and lines spread the minutes)
  L.skaters = function (H, t) {
    var tg = Math.max(10, (t.rec && t.rec.gamesPlayed) || 10);
    return H.players.filter(function (p) { return p.team === t.abbr && p.grp !== "G" && p.gar > 0; })
      .map(function (p) { return { p: p, v: L.SK_K * p.gar / tg }; }).filter(function (x) { return x.v >= 0.06; })
      .sort(function (a, b) { return b.v - a.v; }).slice(0, 6);
  };
  // a goalie's cost against the No. 1 (0 for the No. 1 himself; a backup never adds)
  L.goalieCost = function (G, sel) { var bv = G.best ? G.best.gaa60 || 0 : 0; return sel && G.best && String(sel.id) !== String(G.best.id) ? Math.min(0, (sel.gaa60 || 0) - bv) : 0; };
  // the hub's default line for a team: its rating with the goalie mix swapped for the No. 1, the default starter's
  // cost, and key skaters on the injury report out
  L.team = function (H, t, inj) {
    var G = L.goalies(H, t, inj), bv = G.best ? G.best.gaa60 || 0 : 0, model = t.rating - G.mix + bv;
    var oth = -L.skaters(H, t).filter(function (x) { return inj[x.p.name.toLowerCase()]; }).reduce(function (s, x) { return s + x.v; }, 0);
    return model + L.goalieCost(G, G.dflt) + oth;
  };
  function pois(l, k) { var f = 1; for (var i = 2; i <= k; i++) f *= i; return Math.exp(-l) * Math.pow(l, k) / f; }
  // home margin in goals -> the home team's chance to win (regulation, or overtime and the shootout)
  L.homeWin = function (P, margin) {
    var lh = Math.max(0.4, P.regGoals + margin / 2), la = Math.max(0.4, P.regGoals - margin / 2), ph = [], pa = [], i, j, w = 0, t = 0;
    for (i = 0; i < 15; i++) { ph.push(pois(lh, i)); pa.push(pois(la, i)); }
    for (i = 0; i < 15; i++) { t += ph[i] * pa[i]; for (j = 0; j < i; j++) w += ph[i] * pa[j]; }
    return w + t / (1 + Math.exp(-margin * 0.55));
  };
  if (typeof module === "object" && module.exports) module.exports = L; else root.NHLLines = L;
})(typeof window !== "undefined" ? window : this);
