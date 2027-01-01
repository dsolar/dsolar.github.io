/* Tonight's games for the NBA and NHL hubs: game cards and previews, shared by both.
   Data: <hub>/data/tonight.json (tools/tonight_pull.py, from ESPN) and <hub>/data/betting.json (tools/betting_pull.py:
   Action Network's share of bets and Kalshi prices, keyed by ESPN game id). Each hub passes a config:
     team(espnAbbr, espnName) -> {code, short, name, logo: html, link: url} for its own team pages
     rows: [[label, ownKey, oppKey, dir, fmt]] -> preview bars: one team's own number against the other's number
           (oppKey "d:<key>" reads what opponents did against that team; dir 1 = higher is better for the offense)
     href(route, query) -> the hub's own link builder; base: the hub's routes for the list and a preview
     prob(game, home, away) -> the hub's own chance that the home team wins (0 to 1), from its team ratings; optional
     probNote -> a caveat for that number's hover text
   Two rows of the card are shared with the NFL hub's own cards too (Tonight.openTxt, Tonight.probRow): where the
   line opened, and the hub's chance for the game. */
(function () {
  "use strict";
  var T = { data: null, bets: null, wait: null };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  function load() {
    var get = function (u) { return fetch(u, { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); };
    if (!T.wait) T.wait = Promise.all([get("data/tonight.json"), get("data/betting.json"), get("data/lines_log.json")]).then(function (r) { T.data = r[0]; T.bets = r[1] && r[1].games && !Array.isArray(r[1].games) ? r[1] : { games: {} }; T.log = r[2] && typeof r[2] === "object" ? r[2] : {}; });
    return T.wait;
  }
  function etDay(d) { return new Date(d.getTime()).toLocaleDateString("en-CA", { timeZone: "America/New_York" }); }
  function tipTxt(g) { return new Date(g.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET"; }
  function dayLabel(day) { return new Date(day + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }); }
  var betOk = function (p) { return p != null && p > 0 && p < 100; };
  var kfmt = function (v) { return v >= 10000 ? Math.round(v / 1000) + "K" : v >= 1000 ? (v / 1000).toFixed(1) + "K" : String(Math.round(v)); };
  var sgn = function (v) { return Math.abs(v) < 0.25 ? "PK" : (v > 0 ? "+" : "−") + String(Math.abs(v)).replace(/\.0$/, ""); };
  function color(pc) {   // blue (bad) to red (good), the hubs' percentile scale
    var t = Math.max(0, Math.min(100, pc)) / 100, mx = function (a, b, k) { return Math.round(a + (b - a) * k); };
    var c = t < 0.5 ? [mx(54, 222, t * 2), mx(97, 222, t * 2), mx(173, 222, t * 2)] : [mx(222, 210, (t - 0.5) * 2), mx(222, 45, (t - 0.5) * 2), mx(222, 73, (t - 0.5) * 2)];
    return "rgb(" + c.join(",") + ")";
  }
  // The number chip on a matchup bar: navy ink on the bar's own color, or white on that color darkened a little, whichever
  // reads better. Fixed colors, not the theme's ink, so the chip stays readable in dark mode too (at least 4.8:1 anywhere
  // on the scale).
  function chip(c) {
    var v = c.match(/\d+/g).map(Number), lum = function (a) { return a.map(function (x) { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }).reduce(function (t, x, i) { return t + x * [0.2126, 0.7152, 0.0722][i]; }, 0); };
    var d = v.map(function (x) { return Math.round(x * 0.82); }), onW = 1.05 / (lum(d) + 0.05), onInk = (lum(v) + 0.05) / (lum([0, 34, 68]) + 0.05);
    return onW >= onInk ? ["rgb(" + d.join(",") + ")", "#fff"] : [c, "#002244"];
  }
  // Where the line opened, when it has moved since: Action Network's consensus opener against its number now.
  // an: a game's betting entry (sp: [home spread, ...], tot: [total, ...], op: [home spread, total] at the open);
  // home and away are the two teams' short codes; sport is the hub's ("nba", "nhl", "nfl"). Nothing when there's no
  // opener or nothing moved. Hockey's puck line is always 1.5, so a side swap there is a near pick'em game tipping over,
  // not news: it's left out. NFL openers are the look-ahead lines posted weeks or months before kickoff, so they're
  // labeled as first posted, not as this week's open.
  function openTxt(an, home, away, sport) {
    if (!an || !an.op) return "";
    var os = an.op[0], ot = an.op[1], bits = [];
    var fav = function (v) { return Math.abs(v) < 0.25 ? "pick'em" : esc(v < 0 ? home : away) + " −" + String(Math.abs(v)).replace(/\.0$/, ""); };
    var puck = sport === "nhl" && os != null && an.sp && Math.abs(os) === 1.5 && Math.abs(an.sp[0]) === 1.5;
    if (os != null && an.sp && an.sp[0] != null && os !== an.sp[0] && !puck) bits.push("<b>" + fav(os) + "</b>");
    if (ot != null && an.tot && an.tot[0] != null && ot !== an.tot[0]) bits.push("O/U <b>" + esc(ot) + "</b>");
    if (!bits.length) return "";
    return sport === "nfl"
      ? '<span title="The first line posted for this game, often weeks or months before kickoff (Action Network). It has moved since.">First posted ' + bits.join(" · ") + "</span>"
      : '<span title="Where the consensus line opened (Action Network). It has moved since.">Opened ' + bits.join(" · ") + "</span>";
  }
  // The hub's own chance for the game: p is the home team's chance (0 to 1). The bar is the favorite's share.
  // note: a hub's own caveat for the hover text (what its ratings do and don't know about)
  function probRow(p, home, away, note) {
    if (p == null || !isFinite(p) || p < 0 || p > 1) return "";
    var hf = p >= 0.5, v = Math.max(50, Math.min(99, Math.round(100 * (hf ? p : 1 - p))));
    return '<div class="wg-prob" title="The hub\'s chance for each team, from the team ratings behind its standings' + (note ? ". " + esc(note) : "") + '"><span>Hub</span><i><em style="width:' + v + '%"></em></i><b>' + esc(hf ? home : away) + " " + v + "%</b></div>";
  }
  if (typeof document !== "undefined" && !document.getElementById("ds-wg-css")) {
    var wgCss = document.createElement("style"); wgCss.id = "ds-wg-css";
    wgCss.textContent = ".wg .wg-prob{display:flex;align-items:center;gap:8px;padding:6px 12px;border-top:1px solid var(--rule-2,#e5e7eb);font-size:12px;color:var(--muted,#6b7280)}" +
      ".wg-prob i{flex:1;max-width:150px;height:6px;border-radius:3px;background:var(--rule-2,#e5e7eb);overflow:hidden}.wg-prob em{display:block;height:100%;border-radius:3px;background:var(--ink,#111)}" +
      ".wg-prob b{color:var(--ink,#111);font-variant-numeric:tabular-nums}";
    document.head.appendChild(wgCss);
  }
  function betLine(g, cfg, big) {
    var b = T.bets && T.bets.games[g.id]; if (!b) return "";
    var x = b.an, k = b.k, bits = [], H = cfg.team(g.h.ab, g.h.n), A = cfg.team(g.a.ab, g.a.n);
    if (x && x.sp && x.sp[0] != null && betOk(x.sp[1])) { var hs = x.sp[1] >= 50; bits.push("<b>" + Math.round(hs ? x.sp[1] : 100 - x.sp[1]) + "%</b> " + esc((hs ? H : A).code) + " " + sgn(hs ? x.sp[0] : -x.sp[0])); }
    else if (x && x.ml && betOk(x.ml[2])) { var hm = x.ml[2] >= 50; bits.push("<b>" + Math.round(hm ? x.ml[2] : 100 - x.ml[2]) + "%</b> " + esc((hm ? H : A).code) + " to win"); }
    if (x && x.tot && x.tot[0] != null && betOk(x.tot[1])) bits.push("<b>" + Math.round(Math.max(x.tot[1], 100 - x.tot[1])) + "%</b> " + (x.tot[1] >= 50 ? "over" : "under") + " " + x.tot[0]);
    var out = openTxt(x, H.code, A.code, cfg.follow) + (bits.length ? '<span title="Share of bets across the books Action Network tracks' + (x.n ? ", " + x.n.toLocaleString() + " bets" : "") + '">Bets ' + bits.join(" · ") + (x.n ? " <small>" + kfmt(x.n) + " bets</small>" : "") + "</span>" : "");
    if (k && k.h != null && k.a != null && (k.v || 0) >= 500) { var hf = k.h >= k.a; out += '<span title="Kalshi price on each team\'s wins market, ' + Math.round(k.v).toLocaleString() + ' contracts traded">Kalshi <b>' + esc((hf ? H : A).code) + " " + Math.round(100 * (hf ? k.h : k.a)) + "¢</b> <small>" + kfmt(k.v) + " traded</small></span>"; }
    return out ? '<div class="' + (big ? "bets big" : "bets") + '">' + out + "</div>" : "";
  }
  function injFor(name) { var t = T.data && T.data.inj && T.data.inj[name]; return t ? t.rows : []; }
  function injSummary(name) {
    var c = {}; injFor(name).forEach(function (r) { var s = (r.st || "").toLowerCase(); var k = /out|injured reserve|^ir/.test(s) ? "out" : /doubt/.test(s) ? "doubtful" : /quest|day-to-day|game-time/.test(s) ? "questionable" : null; if (k) c[k] = (c[k] || 0) + 1; });
    return ["out", "doubtful", "questionable"].filter(function (k) { return c[k]; }).map(function (k) { return c[k] + " " + k; }).join(", ");
  }
  function lineTxt(g) { return g.line ? esc(g.line) + (g.ou ? " · O/U " + esc(g.ou) : "") : "—"; }


  /* ---------- slate tools (the college hubs' slate, for the pro hubs) ----------
     Watchability: a 0-100 score for each game, from both teams' strength (percentiles, qa and qh from 0 to 1, how the
     hub ranks them), how close the hub has it (p: the home team's chance) and national TV. */
  var NATIONAL = /^(ESPN|ESPN2|ABC|TNT|TBS|truTV|NBC|Peacock|Prime Video|CBS|FOX|NFL Network|Netflix)$/i;
  function watchScore(qa, qh, p, tv) {
    var q = qa != null && qh != null ? (qa + qh) / 2 : 0.5;
    var close = p != null && isFinite(p) ? 1 - Math.min(1, Math.abs(p - 0.5) * 2.5) : 0.5;
    var nat = (tv || []).some(function (n) { return NATIONAL.test(String(n).trim()); }) ? 1 : 0;
    return Math.round(55 * q + 35 * close + 10 * nat);
  }
  // the market's chance for the home team: Kalshi's two prices, once 500+ contracts have traded
  function marketP(b) { var k = b && b.k; return k && k.h != null && k.a != null && (k.v || 0) >= 500 ? k.h / (k.h + k.a) : null; }
  // the hub's record picking winners from its pregame number (data/lines_log.json: NBA logs a margin, NHL a chance)
  function pickRecord(log, onDay) {
    var all = { w: 0, l: 0 }, day = { w: 0, l: 0 };
    Object.keys(log || {}).forEach(function (id) {
      var e = log[id]; if (!e || e.hs == null || e.as == null || e.hs === e.as) return;
      var home = e.ph != null ? (e.ph === 0.5 ? null : e.ph > 0.5) : e.hub != null && e.hub !== 0 ? e.hub > 0 : null; if (home == null) return;
      var right = home === e.hs > e.as; all[right ? "w" : "l"]++; if (e.d === onDay) day[right ? "w" : "l"]++;
    });
    return { all: all, day: day };
  }
  // links that change one setting of the slate and keep the rest (day, sort, follow)
  function slateHref(cfg, q, change) { var o = {}; ["d", "sort", "follow"].forEach(function (k) { if (q[k]) o[k] = q[k]; }); Object.keys(change).forEach(function (k) { if (change[k]) o[k] = change[k]; else delete o[k]; }); return cfg.href(cfg.base, o); }
  function slateBar(cfg, q, sort, followOnly, canFollow) {
    var seg = [["time", "Start time"], ["watch", "Watchability"], ["close", "Closest"]].map(function (x) {
      return '<a href="' + slateHref(cfg, q, { sort: x[0] === "time" ? "" : x[0] }) + '"' + (sort === x[0] ? ' aria-current="true"' : "") + ">" + x[1] + "</a>";
    }).join("");
    return '<div class="tn-bar"><span class="tn-lab">Sort</span><span class="tn-seg">' + seg + "</span>" +
      (canFollow ? '<a class="tn-follow" href="' + slateHref(cfg, q, { follow: followOnly ? "" : "1" }) + '" aria-pressed="' + followOnly + '">' + (followOnly ? "★" : "☆") + " Teams I follow</a>" : "") + "</div>";
  }
  function slateTiles(list) { return '<div class="tn-tiles">' + list.filter(Boolean).map(function (t) { return '<div title="' + esc(t[2] || "") + '"><b>' + t[0] + "</b><small>" + esc(t[1]) + "</small></div>"; }).join("") + "</div>"; }
  if (typeof document !== "undefined" && !document.getElementById("ds-tn-css")) {
    var tnCss = document.createElement("style"); tnCss.id = "ds-tn-css";
    tnCss.textContent = ".tn-edges ul,.tn-kp ul{list-style:none;margin:0;padding:4px 14px 10px}.tn-edges li,.tn-kp li{display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--rule-2,#e5e7eb);line-height:1.45}.tn-edges li:first-child,.tn-kp li:first-child{border-top:0}.tn-edges li>img,.tn-edges li>svg,.tn-edges .logo{width:22px;height:22px;flex:none;margin-top:1px}.tn-kp li>span:first-child{flex:1;min-width:0}.tn-kp li>span>small,.tn-kp li .rt small{display:block;color:var(--muted,#6b7280)}.tn-kp li em{font-style:normal;font-weight:700;font-size:11px;padding:1px 6px;border-radius:4px;background:var(--down,#C0392B);color:#fff;margin-left:6px}.tn-kp li .rt{flex:none;text-align:right;font-variant-numeric:tabular-nums}" + ".tn-tiles{display:flex;flex-wrap:wrap;gap:6px 26px;margin:2px 0 14px}.tn-tiles div{display:flex;align-items:baseline;gap:7px}.tn-tiles b{font-size:22px;font-variant-numeric:tabular-nums;color:var(--ink,#111)}.tn-tiles small{font-size:13px;color:var(--muted,#6b7280)}" +
      ".tn-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin:0 0 14px}.tn-lab{font-size:12px;font-weight:700;color:var(--muted,#6b7280)}.tn-seg{display:inline-flex;border:1px solid var(--rule,#d1d5db);border-radius:8px;overflow:hidden}" +
      ".tn-seg a{padding:6px 11px;font-size:13px;font-weight:600;color:var(--ink,#111);text-decoration:none}.tn-seg a+a{border-left:1px solid var(--rule,#d1d5db)}.tn-seg a[aria-current]{background:var(--ink,#111);color:var(--paper,#fff)}" +
      ".tn-follow{padding:6px 11px;border:1px solid var(--rule,#d1d5db);border-radius:8px;font-size:13px;font-weight:600;color:var(--ink,#111);text-decoration:none}.tn-follow[aria-pressed=true]{background:var(--ink,#111);color:var(--paper,#fff)}" +
      ".wg .tn-wi{display:inline-grid;place-items:center;min-width:26px;height:20px;padding:0 4px;margin-left:auto;margin-right:10px;border-radius:5px;background:var(--ink,#111);color:var(--paper,#fff);font-size:12px;font-weight:700;font-variant-numeric:tabular-nums}" +
      ".wg .tn-split{padding:6px 12px;border-top:1px solid var(--rule-2,#e5e7eb);font-size:12px;color:var(--muted,#6b7280)}.wg .tn-split b{color:var(--ink,#111)}" +
      ".tn-splits{margin:0 0 16px}.tn-splits h3{font-size:15px;margin:0 0 6px}.tn-splits ul{list-style:none;margin:0;padding:0;display:grid;gap:4px}.tn-splits li{font-size:14px}.tn-splits li a{font-weight:700}";
    document.head.appendChild(tnCss);
  }

  function list(cfg, q) {
    if (!T.data) return null;
    var games = T.data.games || [], days = Array.from(new Set(games.map(function (g) { return g.day; }))).sort();
    var today = etDay(new Date()), day = q.d && days.indexOf(q.d) >= 0 ? q.d : (days.filter(function (d) { return d >= today; })[0] || days[days.length - 1]);
    var sort = ["watch", "close"].indexOf(q.sort) >= 0 ? q.sort : "time", followOnly = q.follow === "1";
    var canFollow = !!(window.Follow && cfg.follow), favs = canFollow ? Follow.list(cfg.follow) : [];
    var i = days.indexOf(day), all = games.filter(function (g) { return g.day === day; });
    // each game once: its teams, the hub's chance (home), the market's, and how watchable it is
    var rows = all.map(function (g) {
      var H = cfg.team(g.h.ab, g.h.n), A = cfg.team(g.a.ab, g.a.n), p = cfg.prob ? cfg.prob(g, H, A) : null;
      if (p != null && (!isFinite(p) || p < 0 || p > 1)) p = null;
      var qa = cfg.quality ? cfg.quality(A.code) : null, qh = cfg.quality ? cfg.quality(H.code) : null;
      return { g: g, H: H, A: A, p: p, mk: marketP(T.bets && T.bets.games[g.id]), w: watchScore(qa, qh, p, g.tv), fav: favs.indexOf(H.code) >= 0 || favs.indexOf(A.code) >= 0 };
    });
    var dayCount = rows.length;
    if (followOnly) rows = rows.filter(function (r) { return r.fav; });
    rows.sort(sort === "watch" ? function (a, b) { return b.w - a.w || a.g.at.localeCompare(b.g.at); }
      : sort === "close" ? function (a, b) { var x = a.p == null ? 9 : Math.abs(a.p - 0.5), y = b.p == null ? 9 : Math.abs(b.p - 0.5); return x - y || a.g.at.localeCompare(b.g.at); }
      : function (a, b) { return a.g.at.localeCompare(b.g.at); });
    // must watch: the day's two most watchable games still to come, when they score 70 or more
    var must = {}; rows.filter(function (r) { return r.g.st === "pre" && r.w >= 70; }).sort(function (a, b) { return b.w - a.w; }).slice(0, 2).forEach(function (r) { must[r.g.id] = 1; });
    var close = cfg.close || 0.04, tossups = rows.filter(function (r) { return r.g.st === "pre" && r.p != null && Math.abs(r.p - 0.5) <= close; }).length;
    // where the hub and the market split: 8+ points apart before the game
    var split = function (r) { return r.g.st === "pre" && r.p != null && r.mk != null && Math.abs(r.p - r.mk) >= 0.08; };
    var splitTxt = function (r) { var homeUp = r.p > r.mk, t = homeUp ? r.H : r.A, hp = homeUp ? r.p : 1 - r.p, mp = homeUp ? r.mk : 1 - r.mk; return { t: t, txt: "Hub <b>" + esc(t.code) + " " + Math.round(100 * hp) + "%</b> · Kalshi <b>" + Math.round(100 * mp) + "%</b>" }; };
    var nav = '<div class="wknav">' + (i > 0 ? '<a href="' + slateHref(cfg, q, { d: days[i - 1] }) + '">← ' + esc(dayLabel(days[i - 1]).split(",")[0]) + "</a>" : "<span></span>") + "<b>" + esc(dayLabel(day)) + (day === today ? " · tonight" : "") + "</b>" + (i < days.length - 1 ? '<a href="' + slateHref(cfg, q, { d: days[i + 1] }) + '">' + esc(dayLabel(days[i + 1]).split(",")[0]) + " →</a>" : "<span></span>") + "</div>";
    var cards = rows.map(function (r) {
      var g = r.g, H = r.H, A = r.A, done = g.st === "post", live = g.st === "in";
      var side = function (t, x, won) { return window.PCard.slateSide({ won: won, logo: t.logo, name: '<a class="nm" href="' + t.link + '">' + esc(t.short) + "</a>", star: favs.indexOf(t.code) >= 0 ? '<span class="fv" title="Following">★</span>' : "", sub: x.rec || "", right: done || live ? '<b class="sc">' + (x.s == null ? "" : x.s) + "</b>" : "" }); };
      var pH = !done && !live ? r.p : null, pr = pH != null ? probRow(pH, H.code, A.code, cfg.probNote) : "";
      // one tag at most on a game still to be played: must watch, two of the league's best, or a game the hub has close
      // (within 54-46 unless the hub sets cfg.close: hockey games bunch near even, so the NHL Hub asks for 52-48)
      var tag = done || live ? "" : must[g.id] ? '<span class="pill fill" title="One of the day\'s two most watchable games: team quality, how close the hub has it and national TV">Must watch</span>'
        : cfg.top && cfg.top(H.code) && cfg.top(A.code) ? '<span class="pill fill" title="Both teams are in the league\'s top eight by the hub\'s ratings">Top matchup</span>'
        : pH != null && Math.abs(pH - 0.5) <= close ? '<span class="pill new" title="The hub has this one within ' + Math.round((0.5 + close) * 100) + "-" + Math.round((0.5 - close) * 100) + '">Toss-up</span>' : "";
      var inj = done ? "" : [[A, g.a], [H, g.h]].map(function (p) { var s = injSummary(p[1].n); return s ? '<a href="' + cfg.href(cfg.preview + "/" + g.id, { tab: "injuries" }) + '" title="Who is on the injury report">' + esc(p[0].code) + ": " + s + "</a>" : ""; }).filter(Boolean).join("");
      var sp = split(r) ? '<div class="tn-split" title="The hub and the Kalshi market are 8+ points apart on this one">' + splitTxt(r).txt + "</div>" : "";
      // the shared slate card (assets/pcard.js)
      return window.PCard.slateCard({ live: live, tag: tag,
        status: (done ? "<b>Final</b>" : live ? '<b class="live">' + esc(g.detail || "Live") + "</b>" : tipTxt(g)) + (g.tv && g.tv.length ? " · " + esc(g.tv.join(", ")) : ""),
        sides: [side(A, g.a, done && g.a.s > g.h.s), side(H, g.h, done && g.h.s > g.a.s)],
        foot: "<span>Line <b>" + lineTxt(g) + '</b></span><span class="tn-wi" title="Watchability, 0 to 100: both teams\' strength, how close the hub has it and national TV">' + r.w + '</span><a href="' + cfg.href(cfg.preview + "/" + g.id, {}) + '">Preview →</a>',
        after: pr + sp + (inj ? '<div class="injline">' + inj + "</div>" : "") + betLine(g, cfg) });
    }).join("");
    // the hub's record picking winners: the last day it has graded games before this one, and the season
    var prev = days.filter(function (d) { return d < day; }), rec = null, recDay = null;
    for (var k = prev.length - 1; k >= 0 && !recDay; k--) { var rr = pickRecord(T.log, prev[k]); if (rr.day.w + rr.day.l) { rec = rr; recDay = prev[k]; } }
    if (!rec) { var any = pickRecord(T.log, null); if (any.all.w + any.all.l) rec = any; }
    var pc = function (x) { return x.w + x.l ? Math.round(100 * x.w / (x.w + x.l)) + "%" : ""; };
    var tiles = slateTiles([
      [dayCount, dayCount === 1 ? "Game" : "Games"],
      Object.keys(must).length ? [Object.keys(must).length, "Must watch"] : null,
      [tossups, tossups === 1 ? "Toss-up" : "Toss-ups"],
      rec && recDay ? [rec.day.w + "-" + rec.day.l, "Hub picking winners, " + dayLabel(recDay).split(",")[0], "The team the hub favored before each game, against the result"] : null,
      rec ? [rec.all.w + "-" + rec.all.l, "this season (" + pc(rec.all) + ")", "Every game the hub has logged a pregame number for since Dec. 7"] : null
    ]);
    var splits = rows.filter(split).sort(function (a, b) { return Math.abs(b.p - b.mk) - Math.abs(a.p - a.mk); }).slice(0, 3);
    var splitBox = splits.length ? '<div class="tn-splits"><h3>Where the hub and the market split</h3><ul>' + splits.map(function (r) { var x = splitTxt(r); return '<li><a href="' + cfg.href(cfg.preview + "/" + r.g.id, {}) + '">' + esc(r.A.code) + " at " + esc(r.H.code) + "</a>: " + x.txt + "</li>"; }).join("") + "</ul></div>" : "";
    return '<h2 class="sec">Tonight</h2><p class="lede">Every game with the start time, TV, the line, the public betting split and the injury report, and a preview of each one: each team\'s numbers against the other\'s, ranked league-wide.</p>' + nav + tiles +
      slateBar(cfg, q, sort, followOnly, canFollow) + splitBox +
      (cards ? '<div class="wkgames">' + cards + "</div>" : '<p class="note">' + (followOnly && dayCount ? 'None of the teams you follow play this day. Follow teams with ☆ on a team page. <a href="' + slateHref(cfg, q, { follow: "" }) + '">Show every game</a>' : "No games this day.") + "</p>") +
      '<p class="note">Schedule, lines (DraftKings, via ESPN) and injuries from ESPN. Bets: share of bets across the books <a href="https://www.actionnetwork.com" target="_blank" rel="noopener">Action Network</a> tracks. Kalshi: price on each team\'s wins market at <a href="https://kalshi.com" target="_blank" rel="noopener">Kalshi</a>, shown once 500+ contracts have traded. Watchability: 55% the two teams\' strength by the hub\'s ratings, 35% how close the hub has the game, 10% national TV.</p>';
  }

  function val(team, key) { var t = T.data.teams[team]; if (!t) return null; if (typeof key === "function") return key(t); return key.indexOf("d:") === 0 ? t.d[key.slice(2)] : t.o[key]; }
  function pct(key, v, dir) {
    if (v == null) return null;
    var vals = Object.keys(T.data.teams).map(function (c) { return val(c, key); }).filter(function (x) { return x != null && isFinite(x); });
    var lo = vals.filter(function (x) { return x < v; }).length, eq = vals.filter(function (x) { return x === v; }).length;
    var p = Math.round(100 * (lo + Math.max(0, eq - 1) / 2) / Math.max(1, vals.length - 1));
    return dir > 0 ? p : 100 - p;
  }
  function muSide(cfg, off, def, offT, defT, word) {
    var bar = function (pc, s) { var c = color(pc), w = Math.max(4, pc), k = chip(c); return '<i class="' + s + '"><em style="width:' + w + "%;background:" + c + '"></em><b style="' + (s === "l" ? "right" : "left") + ":calc(" + w + "% - 13px);background:" + k[0] + ";color:" + k[1] + '">' + pc + "</b></i>"; };
    var wins = 0, loses = 0, n = 0;
    var rows = cfg.rows.map(function (r) {
      var ov = val(off, r[1]), dv = val(def, r[2]); var op = pct(r[1], ov, r[3]), dp = pct(r[2], dv, -r[3] * (r[5] || 1));
      if (op == null || dp == null) return "";
      n++; if (op > dp) wins++; else if (dp > op) loses++;
      return '<div class="mu-r">' + bar(op, "l") + '<span class="mid">' + r[0] + "<small>" + r[4](ov) + " · " + r[4](dv) + "</small></span>" + bar(dp, "r") + "</div>";
    }).join("");
    if (!n) return "";
    var verdict = wins > loses ? esc(offT.code) + " has the edge in " + wins + " of " + n : loses > wins ? esc(defT.code) + " has the edge in " + loses + " of " + n : "Even";
    return '<div class="panel"><h3>' + esc(offT.short) + " " + word + " <small>" + verdict + '</small></h3><div class="body"><div class="mups"><div class="mu-r mu-h"><span>' + offT.logo + esc(offT.code) + " " + cfg.sides[0] + '</span><span></span><span>' + esc(defT.code) + " " + cfg.sides[1] + " " + defT.logo + "</span></div>" + rows + "</div></div></div>";
  }
  // "What could decide it": the matchup rows where one side's offense is far ahead of the other's defense (75th
  // percentile or better against 30th or worse), or the defense far ahead of the offense, the four widest gaps first
  function ordn(n) { var v = n % 100; return n + (v >= 11 && v <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"); }
  function decidePanel(cfg, g, A, H) {
    if (!cfg.rows) return "";
    var out = [];
    [[g.a.ab, g.h.ab, A, H], [g.h.ab, g.a.ab, H, A]].forEach(function (x) {
      var off = x[0], def = x[1], O = x[2], D = x[3];
      cfg.rows.forEach(function (r) {
        var ov = val(off, r[1]), dv = val(def, r[2]), op = pct(r[1], ov, r[3]), dp = pct(r[2], dv, -r[3] * (r[5] || 1));
        if (op == null || dp == null) return;
        if (op >= 75 && dp <= 30) out.push({ s: op - dp, t: O, h: "<b>" + esc(O.short) + " " + esc(r[0].toLowerCase()) + ".</b> " + esc(O.code) + " is in the " + ordn(op) + " percentile on offense (" + r[4](ov) + "); " + esc(D.code) + "'s defense is in the " + ordn(dp) + " (" + r[4](dv) + " allowed)." });
        else if (op <= 30 && dp >= 75) out.push({ s: dp - op, t: D, h: "<b>" + esc(D.short) + " take away " + esc(r[0].toLowerCase()) + ".</b> " + esc(D.code) + "'s defense is in the " + ordn(dp) + " percentile (" + r[4](dv) + " allowed); " + esc(O.code) + " is in the " + ordn(op) + " on offense (" + r[4](ov) + ")." });
      });
    });
    out.sort(function (a, b) { return b.s - a.s; });
    if (!out.length) return "";
    return '<div class="panel tn-edges"><h3>What could decide it <small>the widest gaps in the matchup below</small></h3><ul>' +
      out.slice(0, 4).map(function (e) { return "<li>" + (e.t.logo || "") + "<span>" + e.h + "</span></li>"; }).join("") + "</ul></div>";
  }
  function injPanel(t, name) {
    var rows = injFor(name).slice(0, 12);
    return '<div class="panel"><h3>' + t.logo + " " + esc(t.short) + " injuries <small>" + (rows.length ? "ESPN's report" : "none listed") + "</small></h3>" +
      (rows.length ? '<ul class="rlist">' + rows.map(function (r) { return "<li><b>" + esc(r.n) + '</b><span class="grow sub">' + esc(r.pos || "") + (r.note ? " · " + esc(r.note) : "") + '</span><span class="num">' + esc(r.st || "") + "</span></li>"; }).join("") + "</ul>" : "") + "</div>";
  }
  function preview(cfg, id) {
    if (!T.data) return null;
    var g = (T.data.games || []).filter(function (x) { return x.id === id; })[0];
    if (!g) return '<p class="note">That game isn\'t in the next week\'s schedule. <a href="' + cfg.href(cfg.base, {}) + '">Tonight\'s games</a></p>';
    var H = cfg.team(g.h.ab, g.h.n), A = cfg.team(g.a.ab, g.a.n), done = g.st === "post", live = g.st === "in";
    var b = T.bets && T.bets.games[g.id], k = b && b.k, x = b && b.an;
    var kOk = k && k.h != null && k.a != null && (k.v || 0) >= 500;
    var big = function (t) { return (t.logo || "").replace(/width="\d+"|height="\d+"|style="[^"]*"/g, ""); };
    var side = function (t, s, won) { return { logo: big(t), name: t.name, rec: s.rec || "", href: t.link, color: t.color, score: done || live ? s.s : null, won: won }; };
    var stats = T.data.teams[g.a.ab] && T.data.teams[g.h.ab];
    // the hub's own chance leads, before the book and the market (cards show it too); only before the game starts
    var pH = !done && !live && cfg.prob ? cfg.prob(g, H, A) : null, hubOk = pH != null && isFinite(pH) && pH >= 0 && pH <= 1;
    var head = [
      hubOk ? { v: (pH >= 0.5 ? H : A).code + " " + Math.round(100 * Math.max(pH, 1 - pH)) + "%", l: "Hub's chance" } : null,
      g.line ? { v: g.line, l: "Line" + (g.ou ? ", O/U " + g.ou : "") } : g.ou ? { v: g.ou, l: "Total" } : null,
      kOk ? { v: (k.h >= k.a ? H : A).code + " " + Math.round(100 * Math.max(k.h, k.a)) + "¢", l: "Kalshi price" } : null,
      x && x.sp && x.sp[0] != null && betOk(x.sp[1]) ? { v: Math.round(Math.max(x.sp[1], 100 - x.sp[1])) + "%", l: "Bets on " + (x.sp[1] >= 50 ? H : A).code + " " + sgn(x.sp[1] >= 50 ? x.sp[0] : -x.sp[0]) } : null
    ];
    var injCount = function (n) { return injFor(n).length; };
    return window.PCard.game({
      before: '<p class="back"><a href="' + cfg.href(cfg.base, { d: g.day }) + '">← ' + esc(dayLabel(g.day)) + "</a></p>",
      away: side(A, g.a, done && g.a.s > g.h.s), home: side(H, g.h, done && g.h.s > g.a.s), at: "at",
      status: done ? "<b>Final</b>" : live ? '<b class="live">● ' + esc(g.detail || "Live") + "</b>" : esc(dayLabel(g.day)) + " · " + tipTxt(g) + (g.tv && g.tv.length ? " · " + esc(g.tv.join(", ")) : ""),
      head: head,
      prob: kOk ? { away: k.a / (k.a + k.h), src: "Kalshi prices" } : null,
      tabs: [
        { id: "matchup", label: "Matchup", html: stats ? decidePanel(cfg, g, A, H) + '<div class="two">' + muSide(cfg, g.a.ab, g.h.ab, A, H, cfg.word) + muSide(cfg, g.h.ab, g.a.ab, H, A, cfg.word) + '</div><p class="note">' + cfg.note + "</p>" : '<p class="note">Team stats aren\'t in yet.</p>' },
        cfg.keyPlayers ? { id: "players", label: "Key players", html: '<div class="two"><div>' + cfg.keyPlayers(A.code, g.a.n) + "</div><div>" + cfg.keyPlayers(H.code, g.h.n) + "</div></div>" } : null,
        { id: "injuries", label: "Injuries" + (injCount(g.a.n) + injCount(g.h.n) ? " (" + (injCount(g.a.n) + injCount(g.h.n)) + ")" : ""), html: '<div class="two">' + injPanel(A, g.a.n) + injPanel(H, g.h.n) + "</div>" },
        { id: "betting", label: "Betting", html: (betLine(g, cfg, true) || '<p class="note">No betting numbers for this game yet.</p>') + '<p class="note">Line and total: DraftKings, via ESPN. Bets: share of bets across the books <a href="https://www.actionnetwork.com" target="_blank" rel="noopener">Action Network</a> tracks. Kalshi: the price of each team\'s win contract at <a href="https://kalshi.com" target="_blank" rel="noopener">Kalshi</a>, shown once 500+ contracts have traded; a 56¢ price is about a 56% chance.</p>' }
      ]
    });
  }
  // a team's next game for the shared player card: {today, when, what, sub, right} or null. code(ab) maps ESPN's abbreviation to the hub's
  function next(cfg, code, me) {
    if (!T.data) return null;
    var now = Date.now() - 3 * 36e5, g = (T.data.games || []).filter(function (x) { return x.st !== "post" && Date.parse(x.at) > now && (code(x.h.ab, x.h.n) === me || code(x.a.ab, x.a.n) === me); }).sort(function (a, b) { return a.at.localeCompare(b.at); })[0];
    if (!g) return null;
    var home = code(g.h.ab, g.h.n) === me, o = home ? g.a : g.h, ot = cfg.team(o.ab, o.n), d = new Date(g.at), b = T.bets && T.bets.games[g.id], k = b && b.k;
    var today = d.toLocaleDateString("en-CA", { timeZone: "America/New_York" }) === new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    var win = k && k.h != null ? (home ? k.h : k.a) : null;
    return { today: today, when: [today ? "Today" : d.toLocaleDateString("en-US", { weekday: "short", timeZone: "America/New_York" }), d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).replace(":00", "")],
      what: (home ? "vs " : "at ") + '<a href="' + cfg.href(cfg.preview + "/" + g.id, {}) + '">' + esc(ot.name || o.n) + "</a>",
      sub: [g.line ? g.line : "", g.ou ? "O/U " + g.ou : "", win != null ? "Kalshi odds" : ""].filter(Boolean).join(", "), right: win != null ? Math.round(win * 100) + "%" : "" };
  }

  /* ---------- live scores ----------
     tonight.json is a snapshot from a few runs a day, so a game in progress (or one that ended overnight) would
     sit at whatever the last run saw. While a game on the page should be on, poll ESPN's public scoreboard from the
     browser (the same feed the college hubs and the site-wide Tonight page use) and fold scores and clocks in. */
  var API = "https://site.api.espn.com/apis/site/v2/sports/";
  // events on ESPN's scoreboard: [{id, st: pre|in|post, detail, a: {ab, s}, h: {ab, s}}], or null when it can't be reached
  function espn(path, query) {
    return fetch(API + path + "/scoreboard?" + query, { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.events) return null;
      return j.events.map(function (ev) {
        var c = ev.competitions && ev.competitions[0], st = (ev.status && ev.status.type) || {}; if (!c) return null;
        var side = function (w) { var t = (c.competitors || []).filter(function (x) { return x.homeAway === w; })[0]; return t ? { ab: t.team && t.team.abbreviation, s: t.score == null || t.score === "" ? null : +t.score } : null; };
        return { id: String(ev.id), st: st.state || "", detail: st.shortDetail || st.detail || "", a: side("away"), h: side("home") };
      }).filter(Boolean);
    }).catch(function () { return null; });
  }
  // fold ESPN's events into tonight.json's games (same ESPN ids); true when anything on the page changed
  function merge(evs) {
    var by = {}, changed = false; (T.data.games || []).forEach(function (g) { by[g.id] = g; });
    evs.forEach(function (e) {
      var g = by[e.id]; if (!g || !/^(pre|in|post)$/.test(e.st) || !e.a || !e.h) return;
      if (g.st === "post" || (e.st === "pre" && g.st !== "in")) return;   // a final stays final; nothing to add before tipoff
      if (g.st !== e.st || g.detail !== e.detail || g.a.s !== e.a.s || g.h.s !== e.h.s) { g.st = e.st; g.detail = e.detail; g.a.s = e.a.s; g.h.s = e.h.s; changed = true; }
    });
    return changed;
  }
  var W = { path: null, cb: null, t: null };
  // days with a game that should have started and isn't final yet (the last day and a half: a late game ends past midnight)
  function dueDays() {
    var now = Date.now(), days = {};
    (T.data.games || []).forEach(function (g) { var t = Date.parse(g.at); if (g.st !== "post" && t <= now + 2 * 60e3 && t > now - 36 * 36e5) days[g.day] = 1; });
    return Object.keys(days);
  }
  function poll() {
    clearTimeout(W.t); W.t = null;
    if (!T.data || !W.path) return;
    var days = dueDays();
    if (!days.length || (typeof document !== "undefined" && document.hidden)) { W.t = setTimeout(poll, 2 * 60e3); return; }
    Promise.all(days.map(function (d) { return espn(W.path, "dates=" + d.replace(/-/g, "")); })).then(function (rs) {
      var changed = false; rs.forEach(function (r) { if (r && merge(r)) changed = true; });
      if (changed && W.cb) W.cb();
      var going = (T.data.games || []).some(function (g) { return g.st === "in"; });
      W.t = setTimeout(poll, going ? 30e3 : 2 * 60e3);
    });
  }
  // a hub starts this once: path is ESPN's sport path (basketball/nba, hockey/nhl); onChange redraws what's on screen
  function watch(path, onChange) {
    if (W.path) { W.cb = onChange; return; }
    W.path = path; W.cb = onChange;
    load().then(poll);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", function () { if (!document.hidden && W.t) poll(); });   // back on the tab: check now (W.t is empty while a check is out)
  }
  window.Tonight = { load: load, list: list, preview: preview, next: next, ready: function () { return !!T.data; }, raw: function () { return { data: T.data, bets: T.bets }; }, openTxt: openTxt, probRow: probRow, espn: espn, watch: watch, watchScore: watchScore, marketP: marketP, slateBar: slateBar, slateTiles: slateTiles };
})();
