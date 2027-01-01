/* Opening Weekend, the extra games (/pools/seed-line-draft/): the rules behind live win odds, close-game alerts, the Big
   TV picker, session props, day squares, house bingo squares and the trip recap, with no page attached
   (node --test tests/fantasyseedline-more.test.mjs). seedline.js draws them; the server (mm_sl in
   tools/fantasykit_pools_seedline.sql) keeps the answers, the house squares, the wheel and the linked pools.

   A game here is mm_games' row: { id, round, day, tip, a, as, b, bs, ap, bp, w, final, status }. live is ESPN's
   scoreboard for it (seedline.js loadSb): { st: "pre" | "in" | "post", per, clk (seconds left in the period), sc: [a, b],
   ot, half: [a, b] }.

   FK.slMore.liveProb(spread, margin, secs)   a's chance to win from the pregame spread (a's rating minus b's), the margin and
                                              the seconds left: the rest of the game is a normal with the spread's share of
                                              the margin and 11 points of spread for a full game, both shrinking with time
   FK.slMore.gameProb(g, x, spread)           the same for a game: a's chance, live if it's on, pregame if not
   FK.slMore.close(x)                         close and late: the last 4 minutes within 5, or overtime
   FK.slMore.upset(g, x)                      a seed 4+ lines worse leading in the second half
   FK.slMore.tvPicks(games, live, o)          the live games ranked by what the room has riding on each, with reasons
   FK.slMore.propsFor(day, games)             a day's prop sheet: 6 to 8 props that settle themselves from the scores
   FK.slMore.propAnswer(q, games, live)       { a: the right option or null, done }
   FK.slMore.propsScore(sheet, games, live, answers, ids)  { rows: [{ id, right, settled, place }], done }
   FK.slMore.sqDeal(pool, day, order)         a day's 10 by 10 board: column and row digits and each square's owner
   FK.slMore.sqHits(deal, games, live)        which square each final game paid, and the square each live game is on
   FK.slMore.houseOn(house, first)            the house squares in play on a day (added before its first tip)
   FK.slMore.awards(o)                        the trip recap's awards
   FK.slMore.callResult(c, games)             a live call or side bet settled from the final (or by hand, for a custom one)
   FK.slMore.callProb(c, g, x, spread)        the chance a call hits, live as the game goes
   FK.slMore.callsScore / ledger              the point calls' standings; the money bets' who-owes-who
   FK.slMore.costs / squareUp                 the trip's shared costs split to the cent; everything owed, bets and costs together
   FK.slMore.sweet16 / w2Draft / w2Score      the second-weekend draft: the 16 teams left, the draft, its standings
   FK.slMore.arrivals(flights, ids)           the trip planner's flights in arrival order, and who can share a ride */
(function (root) {
  "use strict";
  var SD = 11, GAME = 2400;
  var ms = function (t) { return typeof t === "number" ? t : Date.parse(t); };

  function normCdf(z) {
    var t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2);
    var p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z > 0 ? 1 - p : p;
  }
  // seconds left in the game: the first half's clock plus the whole second half, or the clock in the second half or an
  // overtime period (an overtime's five minutes stand in for the rest of the game)
  function secsLeft(x) {
    if (!x || x.st !== "in") return x && x.st === "post" ? 0 : null;
    return x.per <= 1 ? (x.clk || 0) + 1200 : x.clk || 0;
  }
  function liveProb(spread, margin, secs) {
    if (secs == null) return null;
    var f = Math.max(0, secs) / GAME;
    if (f <= 0) return margin > 0 ? 1 : margin < 0 ? 0 : 0.5;
    var p = normCdf((margin + (spread || 0) * f) / (SD * Math.sqrt(f)));
    return Math.min(0.999, Math.max(0.001, p));
  }
  function gameProb(g, x, spread) {
    if (g.final && g.w) return g.w === g.a ? 1 : 0;
    if (x && x.st === "in" && x.sc) return liveProb(spread, x.sc[0] - x.sc[1], secsLeft(x));
    return spread == null ? null : normCdf(spread / SD);
  }
  function close(x) {
    return !!(x && x.st === "in" && x.sc && (x.per > 2 || (x.per === 2 && (x.clk || 0) <= 240 && Math.abs(x.sc[0] - x.sc[1]) <= 5)));
  }
  function upset(g, x) {
    if (!x || x.st !== "in" || !x.sc || x.per < 2 || g.as == null || g.bs == null || Math.abs(g.as - g.bs) < 4) return false;
    var dogA = g.as > g.bs;
    return dogA ? x.sc[0] > x.sc[1] : x.sc[1] > x.sc[0];
  }
  function clock(x) {
    if (!x || x.st !== "in") return "";
    var m = Math.floor((x.clk || 0) / 60), s = Math.floor((x.clk || 0) % 60), t = m + ":" + (s < 10 ? "0" : "") + s;
    return x.per > 2 ? (x.per === 3 ? "OT" : (x.per - 2) + "OT") + " " + t : (x.per === 1 ? "1st " : "2nd ") + t;
  }

  /* The Big TV picker. Every game that's on (or tips within 10 minutes), scored on what the room has riding on it and
     how close and late it is:
       Seed Line   the points that swing for whoever owns each side (a 12 seed's win is 12), a twelfth a point
       mornings    a quarter for each drafted player in it, a captain twice
       bingo       0.3 for each person with an open square this game can still mark
       squares     0.2 when someone's day square pays if it ends like this
       the game    up to 1.5 for a coin flip, more the later it is; 0.6 more when it's close and late, 0.3 for an upset brewing
     o: { owners: { team: uid }, winPts(seed, round), spread(g) (a's rating minus b's, or null), am: { team: [{ u, cap }] },
          reach(g, x, p): [uid] with an open bingo square the game can mark, sq(g, x): uid whose square it's on, name(uid) } */
  function tvPicks(games, live, o) {
    o = o || {};
    var now = o.now == null ? Date.now() : o.now, out = [];
    (games || []).forEach(function (g) {
      if (g.final) return;
      var x = (live || {})[g.id] || null, on = x ? x.st === "in" : ms(g.tip) <= now, soon = !on && ms(g.tip) - now <= 10 * 60e3 && ms(g.tip) > now - 60e3;
      if (!on && !soon) return;
      var sp = o.spread ? o.spread(g) : null, p = gameProb(g, on ? x : null, sp), reasons = [], score = 0;
      var own = o.owners || {}, nm = o.name || function (u) { return u; };
      var ua = own[g.a], ub = own[g.b];
      if (ua || ub) {
        var pa = o.winPts ? o.winPts(g.as, g.round) : g.as, pb = o.winPts ? o.winPts(g.bs, g.round) : g.bs;
        score += ((ua ? pa : 0) + (ub ? pb : 0)) / 12;
        reasons.push({ k: "seed", t: ua && ub && ua !== ub ? nm(ua) + " vs " + nm(ub) + ": " + pa + " or " + pb + " pts" : nm(ua || ub) + "'s " + (ua ? g.as : g.bs) + " seed: " + (ua ? pa : pb) + " pts" });
      }
      var am = o.am || {}, pl = (am[g.a] || []).concat(am[g.b] || []);
      if (pl.length) {
        var caps = pl.filter(function (y) { return y.cap; }).length;
        score += (pl.length + caps) * 0.25;
        reasons.push({ k: "am", t: pl.length + (pl.length === 1 ? " morning player" : " morning players") + (caps ? ", " + caps + (caps === 1 ? " captain" : " captains") : "") });
      }
      if (on && o.reach) {
        var r = o.reach(g, x, p) || [];
        if (r.length) { score += r.length * 0.3; reasons.push({ k: "bingo", t: "Bingo in reach: " + r.map(nm).join(", ") }); }
      }
      if (on && o.sq) {
        var sq = o.sq(g, x);
        if (sq) { score += 0.2; reasons.push({ k: "sq", t: "Square: " + nm(sq) + " if it ends like this" }); }
      }
      var secs = on ? secsLeft(x) : GAME, late = on && secs != null ? 1 - Math.min(1, secs / GAME) : 0;
      if (p != null) score += (1 - Math.abs(2 * p - 1)) * (0.5 + 0.5 * late) * 1.5;
      if (on && close(x)) { score += 0.6; reasons.unshift({ k: "close", t: "Close: " + clock(x) }); }
      else if (on && upset(g, x)) { score += 0.3; reasons.unshift({ k: "upset", t: "Upset watch: the " + (g.as > g.bs ? g.as : g.bs) + " seed leads" }); }
      if (!on) score *= 0.5;
      out.push({ g: g, x: x, p: p, on: on, score: Math.round(score * 100) / 100, reasons: reasons });
    });
    return out.sort(function (a, b) { return b.score - a.score || ms(a.g.tip) - ms(b.g.tip); });
  }

  // ---------- session props ----------
  var fin = function (gs) { return gs.filter(function (g) { return g.final && g.w && g.ap != null && g.bp != null; }); };
  var mar = function (g) { return Math.abs(g.ap - g.bp); };
  var wSeed = function (g) { return g.w === g.a ? g.as : g.bs; };
  var lSeed = function (g) { return g.w === g.a ? g.bs : g.as; };
  var allFinal = function (gs) { return gs.length > 0 && gs.every(function (g) { return g.final && g.w; }); };
  var bin = function (v, cuts) { for (var i = 0; i < cuts.length; i++) if (v <= cuts[i]) return i; return cuts.length; };
  var hasOt = function (g, live) { var x = (live || {})[g.id]; return !!((x && (x.ot || x.per > 2)) || /OT/.test(String(g.status || ""))); };
  var byTip = function (gs) { return gs.slice().sort(function (x, y) { return ms(x.tip) - ms(y.tip) || String(x.id).localeCompare(String(y.id)); }); };
  /* A day's sheet, the first seven of these that apply: the first game, upsets, a double-digit seed, the 12-5 games
     (first round) or the 1 and 2 seeds (second round), the closest game, overtime, the biggest margin, the most points;
     then the night's last game. Six to eight props. A team option is its team id (kind "team"). */
  function propsFor(day, games) {
    var gs = byTip((games || []).filter(function (g) { return g.day === day && g.round >= 1 && g.a && g.b; }));
    if (gs.length < 2) return [];
    var r = Math.min.apply(null, gs.map(function (g) { return g.round; })), big = gs.length >= 12;
    var first = gs[0], last = gs[gs.length - 1], dd = gs.some(function (g) { return g.as >= 10 || g.bs >= 10; });
    var tw = gs.filter(function (g) { return (g.as === 12 && g.bs === 5) || (g.as === 5 && g.bs === 12); });
    var top = gs.some(function (g) { return g.as <= 2 || g.bs <= 2; });
    var all = [
      { id: "first", q: "The day's first game: who wins?", kind: "team", opts: [first.a, first.b], gid: first.id },
      { id: "upsets", q: "How many upsets (a worse seed winning)?", opts: big ? ["0 to 2", "3 or 4", "5 or more"] : ["0 or 1", "2 or 3", "4 or more"], cuts: big ? [2, 4] : [1, 3] },
      dd ? { id: "dd", q: "Does a double-digit seed win?", opts: ["Yes", "No"] } : null,
      r === 1 && tw.length ? { id: "twelve", q: "How many 12 seeds beat 5 seeds?", opts: tw.map(function (g, i) { return String(i); }).concat([String(tw.length)]) } : null,
      r >= 2 && top ? { id: "chalk", q: "Do all the 1 and 2 seeds win?", opts: ["Yes", "No"] } : null,
      { id: "close", q: "The closest final margin", opts: ["1 or 2", "3 to 5", "6 or more"], cuts: [2, 5] },
      { id: "ot", q: "Does any game go to overtime?", opts: ["Yes", "No"] },
      { id: "big", q: "The biggest margin", opts: ["Under 20", "20 to 29", "30 or more"], cuts: [19, 29] },
      { id: "high", q: "The most points by one team", opts: ["Under 90", "90 to 99", "100 or more"], cuts: [89, 99] }
    ].filter(Boolean);
    var sheet = all.slice(0, 7);
    if (last.id !== first.id) sheet.push({ id: "night", q: "The night's last game: who wins?", kind: "team", opts: [last.a, last.b], gid: last.id });
    return sheet;
  }
  // a prop's answer as far as the scores go: { a: option index or null, done }
  function propAnswer(q, games, live) {
    var gs = (games || []).filter(function (g) { return g.round >= 1; }), F = fin(gs), done = allFinal(gs), k = q.id, none = { a: null, done: false };
    var one = function (a) { return { a: a, done: true }; };
    if (k === "first" || k === "night") { var g = gs.filter(function (x) { return x.id === q.gid; })[0]; return g && g.final && g.w ? one(q.opts.indexOf(g.w)) : none; }
    if (k === "upsets") { var n = F.filter(function (g) { return wSeed(g) > lSeed(g); }).length; return n > q.cuts[q.cuts.length - 1] ? one(q.cuts.length) : done ? one(bin(n, q.cuts)) : none; }
    if (k === "dd") { if (F.some(function (g) { return wSeed(g) >= 10; })) return one(0); var dg = gs.filter(function (g) { return g.as >= 10 || g.bs >= 10; }); return allFinal(dg) ? one(1) : none; }
    if (k === "twelve") { var tw = gs.filter(function (g) { return (g.as === 12 && g.bs === 5) || (g.as === 5 && g.bs === 12); }); return allFinal(tw) ? one(fin(tw).filter(function (g) { return wSeed(g) === 12; }).length) : none; }
    if (k === "chalk") { var tp = gs.filter(function (g) { return g.as <= 2 || g.bs <= 2; }); if (fin(tp).some(function (g) { return lSeed(g) <= 2 && wSeed(g) > 2; })) return one(1); return allFinal(tp) ? one(0) : none; }
    if (k === "close") { if (F.some(function (g) { return mar(g) <= q.cuts[0]; })) return one(0); return done ? one(bin(Math.min.apply(null, F.map(mar)), q.cuts)) : none; }
    if (k === "big") { if (F.some(function (g) { return mar(g) > q.cuts[q.cuts.length - 1]; })) return one(q.cuts.length); return done ? one(bin(Math.max.apply(null, F.map(mar)), q.cuts)) : none; }
    if (k === "high") {
      var hi = Math.max.apply(null, gs.map(function (g) { var x = (live || {})[g.id], a = g.ap, b = g.bp; if (x && x.sc) { a = Math.max(a || 0, x.sc[0] || 0); b = Math.max(b || 0, x.sc[1] || 0); } return Math.max(a || 0, b || 0); }).concat([0]));
      if (hi > q.cuts[q.cuts.length - 1]) return one(q.cuts.length);
      return done ? one(bin(hi, q.cuts)) : none;
    }
    if (k === "ot") { if (gs.some(function (g) { return hasOt(g, live); })) return one(0); return done && gs.every(function (g) { return (live || {})[g.id] || g.status; }) ? one(1) : none; }
    return none;
  }
  /* A day's props scored: one point a right answer. rows: [{ id, right, settled, answered, place }], done when every prop
     is settled. answers: { uid: { prop id: option index } }; ids: everyone in the trip. */
  function propsScore(sheet, games, live, answers, ids) {
    var res = {}; (sheet || []).forEach(function (q) { res[q.id] = propAnswer(q, games, live); });
    var rows = (ids || []).map(function (u) {
      var mine = (answers || {})[u] || {}, right = 0, settled = 0, answered = 0;
      (sheet || []).forEach(function (q) { var r = res[q.id]; if (mine[q.id] != null) answered++; if (r.done) { settled++; if (mine[q.id] === r.a) right++; } });
      return { id: u, right: right, settled: settled, answered: answered };
    });
    rows.sort(function (a, b) { return b.right - a.right; });
    var place = 0; rows.forEach(function (r, i) { if (!i || rows[i - 1].right !== r.right) place = i + 1; r.place = place; });
    return { rows: rows, res: res, done: (sheet || []).length > 0 && (sheet || []).every(function (q) { return res[q.id].done; }) };
  }

  // ---------- day squares ----------
  function hash(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { var a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function shuffle(a, r) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(r() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  /* A day's board: cols are the better seed's last digit, rows the worse seed's, both shuffled; the 100 squares dealt in
     turn to everyone in the Seed Line order (25 each for four). The same for everyone: the pool, the day and the order
     pick it. owner[row * 10 + col]. */
  function sqDeal(pool, day, order) {
    order = (order || []).slice();
    if (!order.length) return null;
    var r = rng(hash(pool + "|" + day + "|squares")), ten = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    var cols = shuffle(ten, r), rows = shuffle(ten, r), cells = shuffle(Array.apply(null, { length: 100 }).map(function (_, i) { return i; }), r), owner = new Array(100);
    cells.forEach(function (c, i) { owner[c] = order[i % order.length]; });
    return { cols: cols, rows: rows, owner: owner };
  }
  // the square a score lands on: the better seed's last digit across, the worse seed's down
  function sqCell(deal, g, sa, sb) {
    var favA = g.as != null && g.bs != null ? (g.as < g.bs || (g.as === g.bs && String(g.a) < String(g.b))) : true;
    var f = favA ? sa : sb, d = favA ? sb : sa, c = deal.cols.indexOf(f % 10), r = deal.rows.indexOf(d % 10);
    return r * 10 + c;
  }
  // every final game's square (hits, with byUser counts) and where each live game sits right now (now)
  function sqHits(deal, games, live) {
    var hits = [], now = [], byUser = {};
    if (!deal) return { hits: hits, now: now, byUser: byUser };
    (games || []).forEach(function (g) {
      if (g.final && g.ap != null && g.bp != null) { var i = sqCell(deal, g, g.ap, g.bp); hits.push({ g: g, i: i, u: deal.owner[i] }); byUser[deal.owner[i]] = (byUser[deal.owner[i]] || 0) + 1; return; }
      var x = (live || {})[g.id];
      if (x && x.st === "in" && x.sc) { var j = sqCell(deal, g, x.sc[0], x.sc[1]); now.push({ g: g, i: j, u: deal.owner[j] }); }
    });
    return { hits: hits, now: now, byUser: byUser };
  }

  // ---------- house bingo squares ----------
  // the owner's own squares that are in play on a day: added before its first tip and not dropped until after it, so a
  // card never changes once the day starts (with no day, the ones not dropped)
  function houseOn(house, first) {
    var f = first == null ? null : ms(first);
    return (house || []).filter(function (h) {
      if (!h || !h.id || !h.t) return false;
      if (f == null) return !h.gone;
      return (!h.at || ms(h.at) < f) && (!h.gone || ms(h.gone) > f);
    });
  }

  /* ---------- the trip recap ----------
     o: { ids, name(uid), S (Seed Line standings), T (trip table), games, lots, owners: { team: uid },
          mornings: [{ day, R (morningScore) }], bingo: { day: { u: lines } }, props: { day: { rows } }, squares: { day: { u: hits } } }
     Each award: { k, t (title), u (uid or null), v (the line under it) }; an award nobody earned is left out. */
  function awards(o) {
    var out = [], nm = o.name || function (u) { return u; }, ids = o.ids || [];
    var add = function (k, t, u, v) { if (u != null) out.push({ k: k, t: t, u: u, v: v }); };
    var T = o.T || { rows: [] }, S = o.S || { rows: [] };
    if (T.rows && T.rows.length) add("champ", T.over ? "Trip champion" : "Leading the trip", T.rows[0].id, T.rows[0].pts + " trip points");
    // best pick: the slot with the most Seed Line points
    var best = null;
    (S.rows || []).forEach(function (r) { (r.slots || []).forEach(function (x) { if (x.pts > 0 && (!best || x.pts > best.x.pts || (x.pts === best.x.pts && x.lot.s > best.x.lot.s))) best = { r: r, x: x }; }); });
    if (best) add("best", "Best pick", best.r.id, "a " + best.x.lot.s + " seed, " + best.x.pts + " points");
    // Cinderella: the owned team with the worst seed to win a game (another team than the best pick's); the upset
    // hunter: most double-digit-seed wins
    var own = o.owners || {}, F = fin(o.games || []), cin = null, dd = {}, jinx = {}, beat = null, bestT = (best && best.x.lot.t) || [];
    F.forEach(function (g) {
      var wu = own[g.w], lu = own[g.w === g.a ? g.b : g.a], ws = wSeed(g), ls = lSeed(g);
      if (wu && bestT.indexOf(g.w) < 0 && (!cin || ws > cin.s)) cin = { u: wu, s: ws, t: g.w };
      if (wu && ws >= 10) dd[wu] = (dd[wu] || 0) + 1;
      if (lu && ls < ws) jinx[lu] = (jinx[lu] || 0) + 1;
      if (lu && (!beat || mar(g) < beat.m || (mar(g) === beat.m && ls < beat.s))) beat = { u: lu, m: mar(g), s: ls };
    });
    if (cin && cin.s >= 9) add("cinder", "Cinderella", cin.u, "owned a " + cin.s + " seed that won");
    var top = function (m) { var u = null; Object.keys(m).forEach(function (k) { if (u == null || m[k] > m[u]) u = k; }); return u; };
    var hu = top(dd); if (hu) add("hunter", "Upset hunter", hu, dd[hu] + (dd[hu] === 1 ? " double-digit win" : " double-digit wins"));
    if (beat && beat.m <= 5) add("beat", "Worst beat", beat.u, "lost a " + beat.s + " seed by " + beat.m);
    var ju = top(jinx); if (ju && jinx[ju] >= 2) add("jinx", "The jinx", ju, jinx[ju] + " of their teams lost as the better seed");
    // top captain: the best captain line of any morning draft
    var cap = null;
    (o.mornings || []).forEach(function (m) { (m.R.rows || []).forEach(function (r) { (r.players || []).forEach(function (p) { if (p.cap && p.played && (!cap || p.pts > cap.pts)) cap = { u: r.id, pts: p.pts, n: p.pick.n }; }); }); });
    if (cap) add("captain", "Top captain", cap.u, (cap.n || "Their captain") + ": " + (Math.round(cap.pts * 10) / 10) + " points, doubled");
    var sum = function (by) { var t = {}; Object.keys(by || {}).forEach(function (d) { Object.keys(by[d] || {}).forEach(function (u) { t[u] = (t[u] || 0) + (by[d][u] || 0); }); }); return t; };
    var bg = sum(o.bingo), bu = top(bg); if (bu && bg[bu] > 0) add("bingo", "Bingo king", bu, bg[bu] + (bg[bu] === 1 ? " line" : " lines"));
    var pr = {}; Object.keys(o.props || {}).forEach(function (d) { ((o.props[d] || {}).rows || []).forEach(function (r) { pr[r.id] = (pr[r.id] || 0) + r.right; }); });
    var pu = top(pr); if (pu && pr[pu] > 0) add("props", "Sharpest props", pu, pr[pu] + " right");
    var sq = sum(o.squares), su = top(sq); if (su && sq[su] > 0) add("squares", "Luckiest squares", su, sq[su] + (sq[su] === 1 ? " square paid" : " squares paid"));
    return out.filter(function (a) { return ids.indexOf(a.u) >= 0 || !ids.length; });
  }

  // ---------- calls and side bets ----------
  /* A call: { id, by, at, g (game id, or none for a custom one), kind: "side" | "total" | "custom", t and n for a side
     (t wins by n or more: n 1 is a straight win), ou ("o" | "u") and n (the line) for a total, text for a custom one,
     stake (0 for a trip point, dollars otherwise), to (the one person a money bet is offered to, or none), takers:
     [{ u, at }] (everyone on the other side; a money bet has one), res: { w } once someone settles a custom one }.
     callResult(c, games): { done, w: "by" (the call hit) | "take" (it missed) | "push" } */
  function callResult(c, games) {
    if (!c) return { done: false, w: null };
    if (c.kind === "custom") return c.res && c.res.w ? { done: true, w: c.res.w } : { done: false, w: null };
    var g = (games || []).filter(function (x) { return String(x.id) === String(c.g); })[0];
    if (!g || !g.final || g.ap == null || g.bp == null) return { done: false, w: null };
    if (c.kind === "side") {
      var m = c.t === g.a ? g.ap - g.bp : c.t === g.b ? g.bp - g.ap : null;
      return m == null ? { done: true, w: "push" } : { done: true, w: m >= (c.n || 1) ? "by" : "take" };
    }
    if (c.kind === "total") {
      var tot = g.ap + g.bp;
      return tot === +c.n ? { done: true, w: "push" } : { done: true, w: (c.ou === "o") === tot > +c.n ? "by" : "take" };
    }
    return { done: false, w: null };
  }
  // a call in words, from the caller's side and from the takers': "Duke by 5+" and "Texas A&M, or Duke by 4 or fewer".
  // nm(team) names a team; g is the call's game.
  function callText(c, nm, g) {
    nm = nm || function (t) { return t; };
    if (c.kind === "custom") return { by: c.text || "", take: "It doesn't happen" };
    if (c.kind === "total") { var n = +c.n; return { by: (c.ou === "o" ? "Over " : "Under ") + n, take: (c.ou === "o" ? "Under " : "Over ") + n }; }
    var t = nm(c.t), other = g ? (c.t === g.a ? g.b : g.a) : null, o = other ? nm(other) : "The other side";
    return (c.n || 1) <= 1 ? { by: t + " wins", take: o + " wins" } : { by: t + " by " + c.n + "+", take: o + ", or " + t + " by " + (c.n - 1) + " or fewer" };
  }
  /* The chance a call hits, from the caller's side, as the game goes: a side by the same model as the win odds (the
     pregame spread fading with the clock, plus the margin), needing the call's margin instead of a win; a total by the
     scoring so far, its pace pulled toward 140 a game early on (no chance before the tip: there's no line to start
     from). 1 or 0 once it's settled; null for a custom one, or a push. x is the game's live scoreboard line. */
  var PACE = 140, TSD = 13;
  function callProb(c, g, x, spread) {
    if (!c || !g || c.kind === "custom") return null;
    var r = callResult(Object.assign({}, c, { g: g.id }), [g]);
    if (r.done) return r.w === "by" ? 1 : r.w === "take" ? 0 : null;
    var on = !!(x && x.st === "in" && x.sc), secs = on ? secsLeft(x) : GAME;
    if (secs == null) return null;
    var f = Math.max(0, secs) / GAME, p;
    if (c.kind === "side") {
      var sign = c.t === g.a ? 1 : c.t === g.b ? -1 : 0;
      if (!sign || (!on && spread == null)) return null;
      var mean = (on ? sign * (x.sc[0] - x.sc[1]) : 0) + sign * (spread || 0) * f, need = (c.n || 1) <= 1 ? 0 : c.n - 0.5;
      if (f <= 0) return mean > need ? 1 : mean < need ? 0 : 0.5;
      p = normCdf((mean - need) / (SD * Math.sqrt(f)));
    } else if (c.kind === "total") {
      if (!on) return null;
      var pts = x.sc[0] + x.sc[1], gone = x.per <= 2 ? GAME - secs : GAME + 300 * (x.per - 2) - secs, n = +c.n;
      var tm = pts + ((pts + PACE * 0.25) / (Math.max(0, gone) + GAME * 0.25)) * secs;
      var over = (tm - (n % 1 ? n : n + 0.5)), under = ((n % 1 ? n : n - 0.5) - tm);
      if (f <= 0) { var o = pts > n ? 1 : 0, u = pts < n ? 1 : 0; return c.ou === "o" ? o : u; }
      p = normCdf((c.ou === "o" ? over : under) / (TSD * Math.sqrt(f)));
    } else return null;
    return Math.min(0.999, Math.max(0.001, p));
  }
  /* Point calls (stake 0) scored: each taker is a point against the caller, settled at the final; a call nobody took
     doesn't count. units: { uid: net }, rows: [{ id, units, place }] (everyone in ids), counted, open */
  function callsScore(calls, games, ids) {
    var u = {}, counted = 0, open = 0;
    (ids || []).forEach(function (id) { u[id] = 0; });
    (calls || []).forEach(function (c) {
      if (c.void || (c.stake || 0) > 0 || !(c.takers || []).length) return;
      var r = callResult(c, games);
      if (!r.done) { open++; return; }
      if (r.w === "push") return;
      counted++;
      var s = r.w === "by" ? 1 : -1;
      u[c.by] = (u[c.by] || 0) + s * c.takers.length;
      c.takers.forEach(function (t) { u[t.u] = (u[t.u] || 0) - s; });
    });
    var rows = (ids || []).map(function (id) { return { id: id, units: u[id] || 0 }; }).sort(function (a, b) { return b.units - a.units; });
    var place = 0; rows.forEach(function (r, i) { if (!i || rows[i - 1].units !== r.units) place = i + 1; r.place = place; });
    return { units: u, rows: rows, counted: counted, open: open };
  }
  /* Money bets (stake over 0) settled: net: { uid: dollars up (down below zero) }, settle: the fewest payments that
     square everyone, biggest first: [{ from, to, amt }], settled and open counts */
  function ledger(calls, games) {
    var net = {}, settled = 0, open = 0;
    (calls || []).forEach(function (c) {
      var amt = +c.stake || 0;
      if (c.void || !(amt > 0) || !(c.takers || []).length) return;
      var r = callResult(c, games);
      if (!r.done) { open++; return; }
      if (r.w === "push") return;
      settled++;
      var s = r.w === "by" ? 1 : -1, t = c.takers[0].u;
      net[c.by] = (net[c.by] || 0) + s * amt;
      net[t] = (net[t] || 0) - s * amt;
    });
    return { net: net, settle: settleOf(net).map(function (x) { return { from: x.from, to: x.to, amt: x.v }; }), settled: settled, open: open };
  }
  // who pays whom so everyone's square: the biggest debt to the biggest credit first. net: { uid: up (or down, below
  // zero) }, in whole units (dollars for the bets, cents once the costs are in). [{ from, to, v }]
  function settleOf(net) {
    var cred = [], debt = [];
    Object.keys(net).forEach(function (u) { if (net[u] > 0) cred.push({ u: u, v: net[u] }); else if (net[u] < 0) debt.push({ u: u, v: -net[u] }); });
    var big = function (a, b) { return b.v - a.v || String(a.u).localeCompare(String(b.u)); };
    cred.sort(big); debt.sort(big);
    var out = [], i = 0, j = 0;
    while (i < debt.length && j < cred.length) {
      var x = Math.min(debt[i].v, cred[j].v);
      out.push({ from: debt[i].u, to: cred[j].u, v: x });
      debt[i].v -= x; cred[j].v -= x;
      if (!debt[i].v) i++;
      if (!cred[j].v) j++;
    }
    return out;
  }

  // ---------- the trip's shared costs ----------
  /* costs: [{ what, c (cents), paid (who paid), split: [who it's split between] }]; pays: [{ from, to, c }], money paid
     back since. Each cost's split rounds to the cent: the first few in its split take the odd cents.
     { net: { uid: cents up (or down) }, share: { uid: cents of the costs that were theirs }, paid: { uid: cents they
     fronted }, total: cents } */
  function costs(list, pays) {
    var net = {}, share = {}, paid = {}, total = 0;
    (list || []).forEach(function (x) {
      var c = Math.round(+x.c || 0), who = (x.split || []).slice();
      if (!(c > 0) || !who.length || !x.paid) return;
      total += c;
      net[x.paid] = (net[x.paid] || 0) + c; paid[x.paid] = (paid[x.paid] || 0) + c;
      var base = Math.floor(c / who.length), odd = c - base * who.length;
      who.forEach(function (u, i) { var v = base + (i < odd ? 1 : 0); net[u] = (net[u] || 0) - v; share[u] = (share[u] || 0) + v; });
    });
    (pays || []).forEach(function (p) {
      var c = Math.round(+p.c || 0);
      if (!(c > 0) || !p.from || !p.to) return;
      net[p.from] = (net[p.from] || 0) + c; net[p.to] = (net[p.to] || 0) - c;
    });
    return { net: net, share: share, paid: paid, total: total };
  }
  /* Everything owed on the trip, in cents: the money bets that have settled and the shared costs, netted together and
     less what's been paid back, squared up in the fewest payments. { net, settle: [{ from, to, c }], bets, costs } */
  function squareUp(calls, games, list, pays) {
    var B = ledger(calls, games), X = costs(list, pays), net = {};
    Object.keys(B.net).forEach(function (u) { net[u] = (net[u] || 0) + Math.round(B.net[u] * 100); });
    Object.keys(X.net).forEach(function (u) { net[u] = (net[u] || 0) + X.net[u]; });
    Object.keys(net).forEach(function (u) { if (!net[u]) delete net[u]; });
    return { net: net, settle: settleOf(net).map(function (x) { return { from: x.from, to: x.to, c: x.v }; }), bets: B, costs: X };
  }

  // ---------- the second weekend ----------
  // a snake through the order, as the Seed Line Draft and the morning drafts go
  function snake(order, n) { var M = (order || []).length; if (!M) return null; var r = Math.floor(n / M), pos = n % M; return order[r % 2 ? M - 1 - pos : pos]; }
  function winPts(seed, round) { return round < 1 || !seed ? 0 : round <= 2 ? seed : seed * (round - 1); }
  // the 16 teams left once every second-round game is final: [{ t, s (seed), r (region) }], best seeds first; null before
  function sweet16(games) {
    var r2 = (games || []).filter(function (g) { return g.round === 2; });
    if (r2.length !== 16 || !r2.every(function (g) { return g.final && g.w; })) return null;
    return r2.map(function (g) { return { t: g.w, s: g.w === g.a ? g.as : g.bs, r: g.region || "" }; })
      .sort(function (a, b) { return a.s - b.s || String(a.r).localeCompare(String(b.r)); });
  }
  /* The second-weekend draft as it stands: { n, total, per (teams each), done, up, round, byUser: { uid: [teams] },
     taken: { team: uid }, open: [the teams left] }. w2: { order, picks: [{ t, u }] }; teams: sweet16(). */
  function w2Draft(w2, teams) {
    w2 = w2 || {}; teams = teams || [];
    var order = w2.order || [], M = order.length, per = M ? Math.floor(teams.length / M) : 0, total = per * M, byUser = {}, taken = {};
    order.forEach(function (u) { byUser[u] = []; });
    (w2.picks || []).forEach(function (p) { (byUser[p.u] = byUser[p.u] || []).push(p.t); taken[p.t] = p.u; });
    var n = (w2.picks || []).length, done = total > 0 && n >= total;
    return { n: n, total: total, per: per, done: done, up: done ? null : snake(order, n), round: Math.floor(n / Math.max(1, M)) + 1,
      byUser: byUser, taken: taken, open: teams.filter(function (x) { return !taken[x.t]; }) };
  }
  /* Its standings: every win from the Sweet 16 on scores the winner's seed x (round - 1), as the Seed Line Draft's do.
     rows: [{ id, pts, alive, teams: [{ t, s, pts, out }], place }]; done once the title game is final. */
  function w2Score(w2, teams, games) {
    var seed = {}, pts = {}, out = {};
    (teams || []).forEach(function (x) { seed[x.t] = x.s; });
    var late = (games || []).filter(function (g) { return g.round >= 3; });
    late.forEach(function (g) {
      if (!g.final || !g.w) return;
      pts[g.w] = (pts[g.w] || 0) + winPts(seed[g.w], g.round);
      out[g.w === g.a ? g.b : g.a] = true;
    });
    var D = w2Draft(w2, teams);
    var rows = ((w2 && w2.order) || []).map(function (u) {
      var ts = (D.byUser[u] || []).map(function (t) { return { t: t, s: seed[t], pts: pts[t] || 0, out: !!out[t] }; });
      return { id: u, pts: ts.reduce(function (a, x) { return a + x.pts; }, 0), alive: ts.filter(function (x) { return !x.out; }).length, teams: ts };
    });
    rows.sort(function (a, b) { return b.pts - a.pts || b.alive - a.alive; });
    var place = 0; rows.forEach(function (r, i) { if (!i || rows[i - 1].pts !== r.pts || rows[i - 1].alive !== r.alive) place = i + 1; r.place = place; });
    return { rows: rows, done: late.some(function (g) { return g.round === 6 && g.final; }) };
  }

  // ---------- the trip planner ----------
  /* Everyone's flights in arrival order: [{ u, arr, dep }] (no arrival time last), and the people landing within an
     hour of each other, who can share a ride: [[uid, uid...]]. flights: { uid: { arr: { at: "2027-03-18T10:40", fl },
     dep: { ... } } }; times are the trip's local times. */
  function arrivals(flights, ids) {
    var list = (ids || Object.keys(flights || {})).map(function (u) { var f = (flights || {})[u] || {}; return { u: u, arr: f.arr || null, dep: f.dep || null }; });
    var at = function (x) { return x.arr && x.arr.at ? x.arr.at : "~"; };
    list.sort(function (a, b) { return at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0; });
    var rides = [], cur = null, mins = function (t) { return Date.parse(t + ":00Z") / 60000; };
    list.forEach(function (x) {
      if (!x.arr || !x.arr.at) return;
      if (cur && mins(x.arr.at) - mins(cur.last) <= 60) { cur.who.push(x.u); cur.last = x.arr.at; }
      else { cur = { who: [x.u], last: x.arr.at }; rides.push(cur); }
    });
    return { list: list, rides: rides.filter(function (r) { return r.who.length > 1; }).map(function (r) { return r.who; }) };
  }

  var api = { SD: SD, normCdf: normCdf, secsLeft: secsLeft, liveProb: liveProb, gameProb: gameProb, close: close, upset: upset, clock: clock, tvPicks: tvPicks,
    propsFor: propsFor, propAnswer: propAnswer, propsScore: propsScore, sqDeal: sqDeal, sqCell: sqCell, sqHits: sqHits, houseOn: houseOn, awards: awards,
    callResult: callResult, callText: callText, callProb: callProb, callsScore: callsScore, ledger: ledger, settleOf: settleOf, costs: costs, squareUp: squareUp, sweet16: sweet16, w2Draft: w2Draft, w2Score: w2Score, arrivals: arrivals };
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.FK = root.FK || {}; root.FK.slMore = api; }
})(typeof window !== "undefined" ? window : this);
