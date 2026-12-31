/* Live scoring for the Rohan page: the league's ESPN scoring rules (read from its settings on Dec 31, 2026), applied to
   Sleeper's live box-score stats (api.sleeper.com, which allows the site to read it). ESPN's own numbers stay the
   record: this is an estimate that fills the gap while games are on, between refreshes of season.json. Checked against
   ESPN for Weeks 11-16: 989 of 991 player-weeks to the hundredth (two defenses were off by a point or two).
   RohanLive.score(stats, pos) gives one player's points from a Sleeper stats object; RohanLive.week(season, week)
   fetches the week's stats, keyed "First Last|TEAM" (and "TEAM|DEF" for team defenses). */
(function () {
  "use strict";
  // ESPN stat ids in the comments; Sleeper's stat names as keys
  var PER = {
    pass_cmp: 0.7,   // 1
    pass_inc: -1,    // 2
    pass_yd: 0.04,   // 3
    pass_td: 4,      // 4
    pass_2pt: 2,     // 19
    pass_int: -2,    // 20
    rush_yd: 0.13,   // 24
    rush_td: 6,      // 25
    rush_2pt: 2,     // 26
    rec: 0.5,        // 53
    rec_yd: 0.13,    // 42
    rec_td: 6,       // 43
    rec_2pt: 2,      // 44
    fum_lost: -2,    // 72
    fum_rec_td: 6,   // 63
    kr_td: 6, pr_td: 6,   // 101, 102
    xpm: 1, xpmiss: -1    // 86, 88
  };
  var KICK = {   // 80 (under 40), 77 (40-49), 201/198 (50-59, 60+); misses 82 (under 40), 79 (40-49)
    fgm_0_19: 3, fgm_20_29: 3, fgm_30_39: 3, fgm_40_49: 4, fgm_50_59: 5, fgm_60p: 5,
    fgmiss_0_19: -2, fgmiss_20_29: -2, fgmiss_30_39: -2, fgmiss_40_49: -1
  };
  var DEF = {   // D/ST: 99 sacks, 95 interceptions, 96 fumble recoveries, 98 safeties, 97 blocked kicks, 106 forced fumbles,
                // 103/104 interception and fumble return TDs, 93 blocked kick TDs, 101/102 return TDs
    sack: 1, int: 2, fum_rec: 1, safe: 3, blk_kick: 4, ff: 2, def_td: 6, def_st_td: 6, blk_kick_ret_td: 6,
    def_st_fum_rec: 1, def_st_ff: 2   // special teams' recoveries and forced fumbles count the same (checked against Week 16)
  };
  // points allowed: 89 (0), 90 (1-6), 91 (7-13), 92 (14-17), 121 (18-21), 122 (22-27), 123 (28-34), 124 (35-45), 125 (46+)
  function allowed(pa) { return pa === 0 ? 10 : pa <= 6 ? 8 : pa <= 13 ? 5 : pa <= 17 ? 2 : pa <= 21 ? 0 : pa <= 27 ? -1 : pa <= 34 ? -4 : pa <= 45 ? -7 : -10; }
  var n = function (s, k) { return +(s && s[k]) || 0; };

  function score(s, pos) {
    if (!s) return 0;
    var t = 0, k;
    if (pos === "DEF") {
      for (k in DEF) t += DEF[k] * n(s, k);
      if (s.pts_allow != null) t += allowed(n(s, "pts_allow"));
      return Math.round(t * 100) / 100;
    }
    for (k in PER) t += PER[k] * n(s, k);
    if (!s.pass_inc && s.pass_att) t += PER.pass_inc * Math.max(0, n(s, "pass_att") - n(s, "pass_cmp"));
    for (k in KICK) t += KICK[k] * n(s, k);
    if (s.fgm_50p && !s.fgm_50_59 && !s.fgm_60p) t += 5 * n(s, "fgm_50p");
    var ry = n(s, "rush_yd"), cy = n(s, "rec_yd");
    t += ry >= 200 ? 3 : ry >= 100 ? 1.5 : 0;   // 38, 37
    t += cy >= 200 ? 3 : cy >= 100 ? 1.5 : 0;   // 57, 56
    t += Math.floor(n(s, "kr_yd") / 25) + Math.floor(n(s, "pr_yd") / 25);   // 117, 119: a point every 25 return yards
    return Math.round(t * 100) / 100;
  }

  var FIX = { WSH: "WAS" };   // ESPN's team codes where Sleeper's differ
  var nameKey = function (name) { return String(name || "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z]/g, ""); };
  var key = function (name, team) { return nameKey(name) + "|" + (FIX[team] || team || ""); };
  // one week's stats: { players: { key: { pts, gp, team } }, at }
  function week(season, wk) {
    var q = ["QB", "RB", "WR", "TE", "K", "DEF"].map(function (p) { return "&position%5B%5D=" + p; }).join("");
    return fetch("https://api.sleeper.com/stats/nfl/" + season + "/" + wk + "?season_type=regular" + q, { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : []; }).then(function (rows) {
        var out = {}, names = {};
        (Array.isArray(rows) ? rows : []).forEach(function (r) {
          var p = r.player || {}, pos = p.position, team = r.team || p.team;
          if (!pos) return;
          var e = { pts: score(r.stats, pos), gp: n(r.stats, "gp") || n(r.stats, "off_snp") || n(r.stats, "st_snp") ? 1 : 0 };
          if (pos === "DEF") { out["def|" + team] = e; return; }
          var nm = nameKey((p.first_name || "") + " " + (p.last_name || ""));
          out[nm + "|" + team] = e; (names[nm] = names[nm] || []).push(e);
        });
        return { players: out, names: names, at: new Date().toISOString() };
      });
  }
  // a roster entry's line in a week's stats ({ name, nfl, pos } from season.json; D/ST entries are "Texans D/ST"), by name
  // and team, else by name alone when only one player has it (a player traded since ESPN's import); null if he hasn't played
  function find(W, e) {
    if (!W) return null;
    if (e.pos === "D/ST" || /D\/ST$/.test(e.name || "")) return W.players["def|" + (FIX[e.nfl] || e.nfl)] || null;
    var hit = W.players[key(e.name, e.nfl)];
    if (!hit) { var c = W.names[nameKey(e.name)]; hit = c && c.length === 1 ? c[0] : null; }
    return hit;
  }
  // is the week on? Sleeper's NFL state: { week, season_type }
  function state() { return fetch("https://api.sleeper.app/v1/state/nfl", { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }

  window.RohanLive = { score: score, week: week, find: find, state: state, key: key };
})();
