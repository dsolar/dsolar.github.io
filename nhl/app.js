/* NHL Hub: screens. Everything comes from data/hub.json, built every morning by tools/nhl_hub_build.py from NHL's API
   and MoneyPuck.com's season files. Routes live in the address bar so any view can be shared:
     #/standings?v=wc   #/teams   #/team/BOS   #/players?g=D&t=BOS&s=war   #/method */
(function () {
  "use strict";
  // the Line maker was the Spread maker: old links still land on it
  if (/^#\/spreads\b/.test(location.hash)) history.replaceState(null, "", location.hash.replace("#/spreads", "#/lines"));
  window.addEventListener("hashchange", function () { if (/^#\/spreads\b/.test(location.hash)) history.replaceState(null, "", location.hash.replace("#/spreads", "#/lines")); });
  var H = null, TEAMS = {}, PLAYERS = {}, ROSTER = {};
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var view = $("#view"), card = $("#card"), cardBody = $("#cardBody");
  var state = { route: "standings", arg: null, q: {} };

  // ---------- helpers ----------
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function f1(x) { return x == null || isNaN(x) ? "—" : (Math.round(x * 10) / 10).toFixed(1); }
  function f2(x) { return x == null || isNaN(x) ? "—" : x.toFixed(2); }
  // money: $11.25M, $975K
  function m(x, d) {
    if (x == null || isNaN(x)) return "—";
    var a = Math.abs(x), s = x < 0 ? "−$" : "$";
    if (a >= 1e6) return s + (a / 1e6).toFixed(d == null ? (a >= 1e7 ? 1 : 2) : d) + "M";
    if (a < 500) return "$0";
    return s + Math.round(a / 1e3) + "K";
  }
  function msgn(x) { return x == null ? "—" : (x > 0 ? "+" : "") + m(x, 1); }
  function slab(y) { return y + "-" + String(y + 1).slice(2); }
  function sgn(x, d) { if (x == null || isNaN(x)) return "—"; var s = x.toFixed(d == null ? 1 : d); return x > 0 ? "+" + s : s.replace("-", "−"); }
  function pct(x) {
    if (x == null) return "—";
    if (x >= 0.9995) return ">99.9%";
    if (x > 0 && x < 0.001) return "<0.1%";
    return (x * 100).toFixed(x < 0.1 && x > 0 ? 1 : 0) + "%";
  }
  function oddbar(x) { return '<span class="oddbar">' + pct(x) + '<i><b style="width:' + Math.round(Math.min(1, x || 0) * 100) + '%"></b></i></span>'; }
  function toi(min) { if (!min) return "—"; var m = Math.floor(min), s = Math.round((min - m) * 60); if (s === 60) { m++; s = 0; } return m + ":" + (s < 10 ? "0" : "") + s; }
  function ord(n) { var v = n % 100; return n + (v >= 11 && v <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"); }
  // primary colors, for the rings on team and game pages (the NHL's feed doesn't carry them)
  var NHL_COLOR = { ANA: "#F47A38", BOS: "#FFB81C", BUF: "#003087", CGY: "#C8102E", CAR: "#CE1126", CHI: "#CF0A2C", COL: "#6F263D", CBJ: "#002654", DAL: "#006847", DET: "#CE1126", EDM: "#FF4C00", FLA: "#C8102E", LAK: "#111111", MIN: "#154734", MTL: "#AF1E2D", NSH: "#FFB81C", NJD: "#CE1126", NYI: "#00539B", NYR: "#0038A8", OTT: "#C52032", PHI: "#F74902", PIT: "#FCB514", SJS: "#006D75", SEA: "#001628", STL: "#002F87", TBL: "#002868", TOR: "#00205B", UTA: "#69B3E7", VAN: "#00205B", VGK: "#B4975A", WSH: "#C8102E", WPG: "#041E42" };
  function logo(t, size) { return t ? '<img class="logo" src="' + esc(t.logo) + '" alt="" loading="lazy"' + (size ? ' style="width:' + size + "px;height:" + size + 'px"' : "") + ">" : ""; }
  function hs(p, size) { return '<img class="hs" src="' + esc(p.head || "") + '" alt="" loading="lazy" style="--s:' + (size || 28) + 'px" onerror="this.style.visibility=\'hidden\'">'; }
  function pname(p, size) {
    return '<span class="pl" data-p="' + p.id + '">' + (size === 0 ? "" : hs(p, size || 24)) + '<span class="nm">' + esc(p.name) + "</span></span>";
  }
  function last(p) { var n = p.name.split(" "); return n.slice(1).join(" ") || p.name; }
  function rec(t) { var r = t.rec; return r.wins + "-" + r.losses + "-" + r.otLosses; }
  function gd(t) { return t.rec.goalFor - t.rec.goalAgainst; }
  function posLabel(p) { return { C: "C", L: "LW", R: "RW", D: "D", G: "G" }[p.pos] || p.pos; }

  // How good a player is next to the league's regulars at his position, from his rank
  var TIERS = {
    F: [[32, "Star"], [96, "First line"], [192, "Top six"], [288, "Middle six"], [384, "Bottom six"], [1e9, "Depth"]],
    D: [[20, "No. 1 D"], [64, "Top pair"], [128, "Top four"], [192, "Third pair"], [1e9, "Depth"]],
    G: [[8, "Elite"], [20, "Good starter"], [32, "Starter"], [64, "Backup"], [1e9, "Depth"]]
  };
  function tier(p) {
    var list = TIERS[p.grp], i;
    for (i = 0; i < list.length; i++) if (p.rank <= list[i][0]) return { label: list[i][1], i: Math.min(4, Math.round(i * 4 / (list.length - 1))) };
    return { label: "Depth", i: 4 };
  }
  function tierDot(p) { var t = tier(p); return '<i class="tierdot t' + t.i + '" title="' + esc(t.label) + '"></i>'; }

  // the shared switcher (PCard.teamPicker): the division's other teams, then every team by division
  function teamSwitch(t, to) {
    var byName = function (a, b) { return (a.common || a.name).localeCompare(b.common || b.name); }, divs = [];
    H.teams.forEach(function (x) { if (x.div && divs.indexOf(x.div) < 0) divs.push(x.div); });
    return window.PCard.teamPicker({ label: t.div, rivals: H.teams.filter(function (x) { return x.div === t.div && x !== t; }).sort(byName).map(function (x) { return { logo: logo(x, 18), name: x.common || x.abbr, href: to(x) }; }),
      groups: divs.sort().map(function (d) { return { label: d, teams: H.teams.filter(function (x) { return x.div === d; }).sort(byName).map(function (x) { return { name: x.name, href: to(x), on: x === t }; }) }; }) });
  }

  // ---------- one game ----------
  function pois(l, k) { var f = 1; for (var i = 2; i <= k; i++) f *= i; return Math.exp(-l) * Math.pow(l, k) / f; }
  // home margin in goals -> chance the home team wins (in regulation, or in overtime and the shootout)
  function homeWin(margin) { return window.NHLLines.homeWin(H.params, margin); }
  function winVs(team, opp, home) { var m = team.rating - opp.rating + (home ? 1 : -1) * H.params.homeEdge; return homeWin(m); }

  // ---------- routing ----------
  function parse() {
    var h = location.hash.replace(/^#\/?/, ""), parts = h.split("?"), path = parts[0].split("/"), q = {};
    (parts[1] || "").split("&").forEach(function (kv) { if (!kv) return; var a = kv.split("="); q[decodeURIComponent(a[0])] = decodeURIComponent(a[1] || ""); });
    state.route = path[0] || "tonight";
    state.arg = path[1] || null;
    state.q = q;
  }
  function go(route, arg, q) {
    var s = "#/" + route + (arg ? "/" + arg : ""), k = Object.keys(q || {}).filter(function (x) { return q[x] !== "" && q[x] != null; });
    if (k.length) s += "?" + k.map(function (x) { return encodeURIComponent(x) + "=" + encodeURIComponent(q[x]); }).join("&");
    if (location.hash !== s) location.hash = s; else render();
  }
  function setQ(patch) { var q = Object.assign({}, state.q, patch); go(state.route, state.arg, q); }

  // the teams you follow (assets/follow.js), above the main pages; redrawn when you follow or unfollow
  function yoursSlot() {
    var el = document.getElementById("ds-yours-slot");
    if (!el) { el = document.createElement("div"); el.id = "ds-yours-slot"; view.parentNode.insertBefore(el, view); }
    var show = window.Follow && H && ["tonight","standings","teams",""].indexOf((state.route || "")) >= 0;
    el.innerHTML = show ? Follow.strip("nhl", H.teams.map(function (t) { return { id: t.abbr, href: "#/team/" + t.abbr, logo: logo(t, 28), name: t.common || t.name, sub: rec(t) }; })) : "";
  }
  window.addEventListener("ds-follow", function (e) { if (e.detail && e.detail.sport === "nhl") yoursSlot(); });
  function render() {
    parse();
    // Three sections, as in the NBA Hub; grouped pages get a sub-tab row, and a section tab returns to the page last used in it
    var r = state.route, GROUP = { tonight: "tonight", game: "tonight", lines: "lines", standings: "standings", teams: "teams", team: "teams", deadline: "teams", contracts: "teams", fa: "teams", draft: "teams", players: "players", stats: "players", edge: "players" };
    var SUBS = { teams: [["teams", "Teams"], ["deadline", "Deadline"], ["contracts", "Contracts"], ["fa", "Free agents"], ["draft", "Draft lottery"]], players: [["players", "Player ratings"], ["stats", "Stats"], ["edge", "Edge tracking"], ["", "Fantasy NHL ↗", "../fantasy/nhl/"]] };
    var group = GROUP[r] || "standings", cur = r === "team" ? "teams" : r, subs = SUBS[group];
    if (subs && subs.some(function (x) { return x[0] === cur; })) { try { localStorage.setItem("nhl.sub." + group, cur); } catch (e) { /* private mode */ } }
    document.querySelectorAll(".tabs a").forEach(function (a) {
      if (a.dataset.tab === group) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
      var last = null; try { last = localStorage.getItem("nhl.sub." + a.dataset.tab); } catch (e) { /* private mode */ }
      if (last && SUBS[a.dataset.tab] && SUBS[a.dataset.tab].some(function (x) { return x[0] === last; })) a.setAttribute("href", "#/" + last);
    });
    var stb = document.getElementById("subtabs");
    stb.hidden = !subs;
    if (subs) stb.innerHTML = subs.map(function (x) { return x[2] ? '<a href="' + x[2] + '">' + x[1] + "</a>" : '<a href="#/' + x[0] + '"' + (x[0] === cur ? ' aria-current="page"' : "") + ">" + x[1] + "</a>"; }).join("");
    if (r === "tonight" || r === "game") view.innerHTML = tonightView();
    else if (r === "lines") view.innerHTML = linesView();
    else if (r === "teams") view.innerHTML = teamsView();
    else if (r === "team" && TEAMS[state.arg]) view.innerHTML = teamView(TEAMS[state.arg]);
    else if (r === "players") view.innerHTML = playersView();
    else if (r === "stats") view.innerHTML = statsView();
    else if (r === "edge") view.innerHTML = edgeView();
    else if (r === "contracts") view.innerHTML = contractsView();
    else if (r === "deadline") view.innerHTML = deadlineView();
    else if (r === "fa") view.innerHTML = faView();
    else if (r === "draft") view.innerHTML = draftView();
    else if (r === "method") view.innerHTML = methodView();
    else view.innerHTML = standingsView();
    var k = { tonight: "Tonight", game: "Game preview", lines: "Line maker", standings: "Standings", teams: "Teams", deadline: "Trade deadline", team: TEAMS[state.arg] ? TEAMS[state.arg].name : "Teams", players: "Player Ratings", stats: "Stats", edge: "Edge tracking", contracts: "Contracts", fa: "Free agents", draft: "Draft lottery", method: "How it works" }[r] || "Standings";
    document.title = k + " · NHL Hub | David Solar";
    yoursSlot();
  }


  // ---------- line maker: your own line for any game ----------
  // Hockey bets on the moneyline, so the line here is a price: each team's strength (goals a game better than an
  // average team, the standings' rating), the goalie who starts, home ice and rest, through the same goal model the
  // standings use (each side's goals as a Poisson count, overtime leaning a little to the better team).
  var SM_KEY = "nhl.spreads.v1", smPick = null, B2B = 0.12;
  function smState() { var s = null; try { s = JSON.parse(localStorage.getItem(SM_KEY) || "null"); } catch (e) { s = null; } s = s || {}; s.r = s.r || {}; s.g = s.g || {}; s.adj = s.adj || {}; s.hh = s.hh || {}; s.sit = s.sit || {}; s.k = s.k || {}; return s; }
  function smSave(s) { try { localStorage.setItem(SM_KEY, JSON.stringify(s)); } catch (e) { /* private mode */ } }
  function smG(x) { var r = Math.round(x * 100) / 100; return (r > 0 ? "+" : r < 0 ? "−" : "") + Math.abs(r).toFixed(2); }
  function smOdds(p) { p = Math.min(0.995, Math.max(0.005, p)); var o = p >= 0.5 ? -100 * p / (1 - p) : 100 * (1 - p) / p; o = Math.round(o / 5) * 5; return (o > 0 ? "+" : "") + o; }
  function smImp(o) { return o < 0 ? -o / (-o + 100) : 100 / (o + 100); }
  function smInjOut(t) { var raw = window.Tonight && Tonight.raw ? Tonight.raw() : null; return window.NHLLines.injOut(raw && raw.data, t.name); }
  // a team's goalies, best first; the goalie mix behind its rating (share of starts); who starts by default
  function smGoalies(t) { return window.NHLLines.goalies(H, t, smInjOut(t)); }
  // key skaters: what each is worth a game in goals, from his goals above replacement over the team's games so far, at a
  // bit under half (the fill-in is better than replacement level, and lines spread the minutes). McDavid comes out near
  // a third of a goal, about the 30 to 40 cents books move when a superstar sits; a solid top-six player 0.1 to 0.15.
  var SK_K = 0.45, SK_NOTE = 0.12;
  function smSkaters(t) { return window.NHLLines.skaters(H, t); }
  function smSkOut(code, G, p, st) { var o = st.k[code]; return o && p.id in o ? !!o[p.id] : !!G.inj[p.name.toLowerCase()]; }
  function smLine(code, st) {
    var t = TEAMS[code], G = smGoalies(t), gid = st.g[code] && G.list.some(function (p) { return String(p.id) === String(st.g[code]); }) ? st.g[code] : G.dflt && G.dflt.id;
    var sel = G.list.filter(function (p) { return String(p.id) === String(gid); })[0], bv = G.best ? G.best.gaa60 || 0 : 0;
    var model = t.rating - G.mix + bv, rating = st.r[code] != null ? st.r[code] : model, gk = window.NHLLines.goalieCost(G, sel), adj = st.adj[code] || 0;
    var sk = smSkaters(t), skOut = sk.filter(function (x) { return smSkOut(code, G, x.p, st); }), oth = -skOut.reduce(function (s2, x) { return s2 + x.v; }, 0);
    return { code: code, t: t, G: G, gid: gid, sel: sel, bv: bv, model: model, rating: rating, mine: st.r[code] != null, gk: gk, sk: sk, skOut: skOut, oth: oth, adj: adj, total: rating + gk + oth + adj };
  }
  // ---- track record: the hub's price before each game (tools/nhl_lines_log.js, the same math as this page with the
  // injury report as it stood), graded against the market's moneyline (hold taken out) and the result; plus your own
  // prices, saved in this browser when you open a game
  var LMT = null, lmtWait = null, LM_MYLOG = "nhl.lines.log";
  function lmLoadTrack() { if (!lmtWait) lmtWait = fetch("data/lines_log.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }).then(function (j) { LMT = j || {}; }); return lmtWait; }
  function lmMyLog() { var v = null; try { v = JSON.parse(localStorage.getItem(LM_MYLOG) || "null"); } catch (e) { v = null; } return v || {}; }
  function lmLogMine(g, ph) { if (!g || g.st !== "pre") return; var L = lmMyLog(), cur = L[g.id]; if (cur && Math.abs(cur.ph - ph) < 0.002) return; L[g.id] = { ph: Math.round(ph * 1000) / 1000, at: Date.now() }; try { localStorage.setItem(LM_MYLOG, JSON.stringify(L)); } catch (e) { /* private mode */ } }
  // grade win chances: average gap to the market, Brier score (lower is better) against the market's, the record and
  // profit (in units at the market's price) when the price differed from the market by `edge` or more, winners picked
  function lmGrade(rows, key, edge) {
    var n = rows.length, gap = 0, br = 0, mbr = 0, w = 0, l = 0, u = 0, su = 0;
    rows.forEach(function (x) {
      var p = x[key], y = x.win ? 1 : 0, d = p - x.mp; gap += Math.abs(d); br += (p - y) * (p - y); mbr += (x.mp - y) * (x.mp - y);
      if ((p >= 0.5) === (y === 1)) su++;
      if (Math.abs(d) >= edge) { var home = d > 0, o = home ? x.ml[0] : x.ml[1], won = home ? y === 1 : y === 0; if (won) { w++; u += o > 0 ? o / 100 : 100 / -o; } else { l++; u -= 1; } }
    });
    return { n: n, gap: n ? gap / n : 0, br: n ? br / n : 0, mbr: n ? mbr / n : 0, w: w, l: l, u: u, su: su };
  }
  function lmTrackPanel() {
    if (!LMT) { lmLoadTrack().then(function () { if (state.route === "lines") render(); }); return ""; }
    var imp = function (o) { return o < 0 ? -o / (-o + 100) : 100 / (o + 100); }, mine = lmMyLog(), hub = [], my = [];
    Object.keys(LMT).forEach(function (id) {
      var e = LMT[id]; if (e.hs == null || !e.ml) return;
      var ih = imp(e.ml[0]), ia = imp(e.ml[1]), row = { d: e.d, hub: e.ph, mp: ih / (ih + ia), ml: e.ml, win: e.hs > e.as };
      hub.push(row); if (mine[id]) my.push(Object.assign({ mine: mine[id].ph }, row));
    });
    var tile = function (v, l, good) { return '<div class="tr-t' + (good === true ? " good" : good === false ? " bad" : "") + '"><b>' + v + "</b><small>" + l + "</small></div>"; };
    var un = function (u) { return (u >= 0 ? "+" : "−") + Math.abs(u).toFixed(1) + "u"; };
    var h = '<details class="panel sm-track"><summary><h3 style="display:inline">Track record <small>' + hub.length + " games graded</small></h3></summary>";
    if (!hub.length) h += '<p class="note">The hub started logging its price before every game on Dec. 7, 2026, so the first grades land after tonight\'s games finish.</p>';
    else {
      var A = lmGrade(hub, "hub", 0), E = lmGrade(hub, "hub", 0.05);
      h += '<p class="tr-h">The hub\'s price, before puck drop</p><div class="tr-tiles">' + tile((A.gap * 100).toFixed(1), "points of win chance from the market, on average") +
        tile(A.br.toFixed(3) + " <i>vs " + A.mbr.toFixed(3) + "</i>", "Brier score, hub vs. the market (lower is better)", A.br <= A.mbr) +
        tile(E.w + "-" + E.l + " · " + un(E.u), "betting the hub\'s side when it was 5+ points off the market, at the market\'s price", E.w + E.l ? E.u >= 0 : null) +
        tile(Math.round(A.su / A.n * 100) + "%", "picked the winner") + "</div>";
      var days = {}; hub.forEach(function (x) { (days[x.d] = days[x.d] || []).push(x); });
      h += '<div class="scroll"><table class="t sm-bt"><thead><tr><th class="l">Day</th><th class="r">Games</th><th class="r">From market</th><th class="r">Hub Brier</th><th class="r">Market Brier</th><th class="r">Picked</th></tr></thead><tbody>' + Object.keys(days).sort().reverse().slice(0, 14).map(function (d) { var G = lmGrade(days[d], "hub", 0); return '<tr><td class="l">' + new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" }) + '</td><td class="r">' + G.n + '</td><td class="r">' + (G.gap * 100).toFixed(1) + '</td><td class="r' + (G.br < G.mbr ? " pos" : "") + '">' + G.br.toFixed(3) + '</td><td class="r">' + G.mbr.toFixed(3) + '</td><td class="r">' + G.su + "/" + G.n + "</td></tr>"; }).join("") + "</tbody></table></div>";
    }
    if (my.length) { var M = lmGrade(my, "mine", 0.05); h += '<p class="tr-h">Your prices</p><div class="tr-tiles">' + tile(M.n, "games you priced") + tile((M.gap * 100).toFixed(1), "points from the market") + tile(M.br.toFixed(3) + " <i>vs " + M.mbr.toFixed(3) + "</i>", "Brier score, you vs. the market", M.br <= M.mbr) + tile(M.w + "-" + M.l + " · " + un(M.u), "betting your side when 5+ points off the market", M.w + M.l ? M.u >= 0 : null) + "</div>"; }
    else h += '<p class="note">Your prices: open any upcoming game here and the line you make is saved in this browser and graded once it\'s played.</p>';
    h += '<p class="note">The market\'s chance is its moneyline with the hold taken out. A Brier score is the average squared miss on the win chance; matching the market\'s is hard, beating it is rare.</p></details>';
    return h;
  }
  function smHome(c, st) { return st.hh[c] != null ? st.hh[c] : H.params.homeEdge; }
  function smGames() {
    var raw = window.Tonight && Tonight.raw ? Tonight.raw() : null, cfg = tonightCfg(), out = [];
    if (!raw || !raw.data) return out;
    raw.data.games.forEach(function (g) {
      var a = cfg.team(g.a.ab, g.a.n).code, h = cfg.team(g.h.ab, g.h.n).code, b = raw.bets.games[g.id], ml = b && b.an && b.an.ml;
      if (!TEAMS[a] || !TEAMS[h]) return;
      out.push({ id: g.id, a: a, h: h, day: g.day, at: g.at, st: g.st, neutral: !!g.neutral, mlH: ml && ml[0] != null ? ml[0] : null, mlA: ml && ml[1] != null ? ml[1] : null });
    });
    return out;
  }
  function smDayBefore(d) { var t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); }
  function smB2B(c, g, all) { var y = smDayBefore(g.day); return all.some(function (x) { return x.day === y && (x.a === c || x.h === c); }) || H.schedule.some(function (x) { return x[0] === y && (x[1] === c || x[2] === c); }); }
  function smEdge(a, h, neutral, st, g, all) {
    var parts = [], on = function (k) { return st.sit[k] !== false; };
    if (!neutral) parts.push({ key: "home", label: "Home ice, " + h, v: smHome(h, st), on: true });
    if (g && smB2B(h, g, all)) parts.push({ key: "b2b", label: h + " on a back-to-back", v: -B2B, on: on("b2b") });
    if (g && smB2B(a, g, all)) parts.push({ key: "b2b", label: a + " on a back-to-back", v: B2B, on: on("b2b") });
    return { parts: parts, total: parts.reduce(function (t, x) { return t + (x.on ? x.v : 0); }, 0) };
  }
  // the home team's chance to win by two or more in regulation (what the puck line asks of a favorite, empty nets aside)
  function smBy2(m) { var P = H.params, lh = Math.max(0.4, P.regGoals + m / 2), la = Math.max(0.4, P.regGoals - m / 2), w = 0; for (var i = 0; i < 15; i++) for (var j = 0; j <= i - 2; j++) w += pois(lh, i) * pois(la, j); return w; }
  function smKick(g) { var d = new Date(g.at); return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + " · " + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); }
  function smPrice(a, h, m) {
    var ph = homeWin(m), fav = ph >= 0.5 ? h : a, pf = Math.max(ph, 1 - ph), hold = 0.0225;
    var pl = ph >= 0.5 ? smBy2(m) : smBy2(-m);
    return { ph: ph, fav: fav, fairF: smOdds(pf), fairD: smOdds(1 - pf), bookF: smOdds(pf + hold), bookD: smOdds(1 - pf + hold), pl: pl, plOdds: smOdds(pl + hold) };
  }
  function linesView() {
    if (!window.Tonight || !Tonight.ready()) { if (window.Tonight) Tonight.load().then(function () { if (state.route === "lines") render(); }); return '<p class="loading">Loading the line maker…</p>'; }
    var st = smState(), codes = H.teams.map(function (t) { return t.abbr; }).sort(function (x, y) { return TEAMS[x].name.localeCompare(TEAMS[y].name); });
    var all = smGames(), upcoming = all.filter(function (g) { return g.st === "pre"; }).sort(function (x, y) { return x.at < y.at ? -1 : 1; });
    var days = []; upcoming.forEach(function (g) { if (days.indexOf(g.day) < 0) days.push(g.day); });
    var slate = upcoming.filter(function (g) { return days.slice(0, 2).indexOf(g.day) >= 0; }), first = slate[0], q = state.q;
    var a = TEAMS[q.a] ? q.a : first ? first.a : "BOS", h = TEAMS[q.h] ? q.h : first ? first.h : "TOR";
    var g0 = upcoming.find(function (g) { return g.a === a && g.h === h; }) || null, neutral = q.n != null ? q.n === "1" : !!(g0 && g0.neutral);
    var A = smLine(a, st), Hh = smLine(h, st), HE = smEdge(a, h, neutral, st, g0, all), m = Hh.total - A.total + HE.total, pr = smPrice(a, h, m);
    if (g0) lmLogMine(g0, pr.ph);
    var html = '<h2 class="sec">Line maker</h2><p class="lede">Your own line for any game. Tap a team to change it.</p>';
    var tside = function (code, k, L) {
      var t = TEAMS[code];
      return '<button type="button" class="sm-team' + (smPick === k ? " picking" : "") + '" data-smpick="' + k + '" data-code="' + code + '" style="--tc:' + esc(NHL_COLOR[code] || "#33415c") + '">' + logo(t, 96) + '<span class="sm-wm" aria-hidden="true">' + logo(t, 240) + "</span>" +
        '<span class="sm-tn"><small>' + (k === "a" ? "Away" : neutral ? "Neutral" : "Home") + " · " + esc(rec(t)) + "</small><b>" + esc(t.common) + "</b><i>" + (L.sel ? "G " + esc(L.sel.name) : "") + (function () { var n = L.skOut.filter(function (x) { return x.v >= SK_NOTE; }); return n.length ? '<span class="sm-outs">' + n.slice(0, 3).map(function (x) { return '<span class="sm-out">' + esc(x.p.name.split(" ").slice(1).join(" ")) + " <b>−" + x.v.toFixed(2) + "</b></span>"; }).join("") + "</span>" : ""; })() + '</i></span><span class="sm-chg">Change ▾</span></button>';
    };
    var mk = g0 && g0.mlH != null ? (function () { var ih = smImp(g0.mlH), ia = smImp(g0.mlA); return { ph: ih / (ih + ia), txt: h + " " + (g0.mlH > 0 ? "+" : "") + g0.mlH + " / " + a + " " + (g0.mlA > 0 ? "+" : "") + g0.mlA }; })() : null;
    html += '<div class="sm-hero">' + tside(a, "a", A) +
      '<div class="sm-res"><small>Your line</small><b>' + esc(pr.fav) + " " + pr.fairF + '</b><span class="sm-book" title="With a typical hold, the way a book would hang it">Book ' + esc(pr.fav) + " " + pr.bookF + " / " + esc(pr.fav === h ? a : h) + " " + pr.bookD + "</span>" +
      '<div class="sm-wp"><span style="width:' + ((1 - pr.ph) * 100).toFixed(1) + "%;background:" + esc(NHL_COLOR[a] || "#555") + '"></span><span style="width:' + (pr.ph * 100).toFixed(1) + "%;background:" + esc(NHL_COLOR[h] || "#999") + '"></span></div>' +
      '<div class="sm-wpl"><span>' + esc(a) + " " + pct(1 - pr.ph) + "</span><span>" + esc(h) + " " + pct(pr.ph) + "</span></div>" +
      '<div class="sm-mk">Puck line <b>' + esc(pr.fav) + " −1.5 " + pr.plOdds + "</b></div>" +
      (mk ? '<div class="sm-mk">Market <b>' + esc(mk.txt) + "</b>" + (Math.abs(pr.ph - mk.ph) >= 0.01 ? ' <span class="sm-gap' + (Math.abs(pr.ph - mk.ph) >= 0.05 ? " hot" : "") + '">' + Math.round(Math.abs(pr.ph - mk.ph) * 100) + " pts of win chance more on " + esc(pr.ph > mk.ph ? h : a) + "</span>" : ' <span class="sm-gap">same</span>') + "</div>" : '<div class="sm-mk">' + (g0 ? "No market line yet" : "Not on the schedule") + "</div>") +
      (HE.parts.length ? '<div class="sm-he">' + HE.parts.map(function (x) { return x.key === "home" ? '<span class="sm-hc base">' + esc(x.label) + " " + smG(x.v) + "</span>" : '<button type="button" class="sm-hc' + (x.on ? "" : " off") + '" data-smsit="' + x.key + '" title="Second night of a back-to-back: about an eighth of a goal. Tap to turn this off everywhere">' + esc(x.label) + " " + smG(x.v) + "</button>"; }).join("") + "</div>" : "") +
      '<div class="sm-ctl"><span class="sm-site"><a href="#/lines?a=' + a + "&h=" + h + '"' + (!neutral ? ' aria-current="page"' : "") + '>Home ice</a><a href="#/lines?a=' + a + "&h=" + h + '&n=1"' + (neutral ? ' aria-current="page"' : "") + '>Neutral</a></span><button type="button" class="sm-swap" data-smswap>⇄ Swap</button></div>' +
      "</div>" + tside(h, "h", Hh) + "</div>";
    if (smPick) html += '<div class="sm-picker"><p>Pick the ' + (smPick === "a" ? "away" : "home") + ' team</p><div class="sm-pgrid">' + codes.map(function (c) {
      var other = smPick === "a" ? h : a, cur = smPick === "a" ? a : h;
      return '<button type="button" class="sm-pt' + (c === cur ? " on" : "") + '"' + (c === other ? " disabled" : "") + ' data-smset="' + smPick + ":" + c + '" title="' + esc(TEAMS[c].name) + '">' + logo(TEAMS[c], 30) + "<span>" + esc(c) + "</span></button>";
    }).join("") + "</div></div>";
    html += '<p class="sm-math">' + esc(h) + " " + smG(Hh.total) + " vs " + esc(a) + " " + smG(A.total) + (neutral ? ", neutral ice" : "") + (HE.total ? ", home ice and rest " + smG(HE.total) : "") + ' = <b class="nw">' + esc(m >= 0 ? h : a) + " by " + Math.abs(m).toFixed(2) + " goals</b></p>";
    var stepper = function (kind, code, val) { var at = { r: "smstep", a: "smastep", h: "smhstep" }[kind], inp = { r: "smr", a: "smadj", h: "smhh" }[kind]; return '<span class="sm-step"><button type="button" data-' + at + '="' + code + '|-0.05" aria-label="Lower">−</button><input type="number" step="0.05" value="' + (Math.round(val * 100) / 100).toFixed(2) + '" data-' + inp + '="' + code + '"><button type="button" data-' + at + '="' + code + '|0.05" aria-label="Raise">+</button></span>'; };
    var card = function (code, L) {
      var gl = L.G.list.slice(0, 4).map(function (p) {
        var d = L.G.best && String(p.id) === String(L.G.best.id) ? 0 : Math.min(0, (p.gaa60 || 0) - L.bv), out = !!L.G.inj[p.name.toLowerCase()], sh = L.G.share[p.id] || 0;
        return '<label class="sm-qb sm-pr' + (String(p.id) === String(L.gid) ? " on" : "") + '"><input type="radio" name="g-' + code + '" data-smg="' + code + "|" + p.id + '"' + (String(p.id) === String(L.gid) ? " checked" : "") + '>' + hs(p, 30) + '<span class="grow"><b class="pl" data-p="' + p.id + '">' + esc(p.name) + "</b>" + (out ? ' <span class="pill warn">Out</span>' : "") + "<small>" + Math.round(sh * 100) + "% of starts · " + (p.gaa60 >= 0 ? "+" : "") + (p.gaa60 || 0).toFixed(2) + ' GSAx/60</small></span><span class="sm-qv ' + (d <= -0.02 ? "neg" : "") + '">' + smG(d) + "</span></label>";
      }).join("");
      return '<section class="sm-card" style="--tc:' + esc(NHL_COLOR[code] || "#33415c") + '"><header>' + logo(L.t, 34) + "<b>" + esc(L.t.name) + '</b><span class="sm-sum">' + smG(L.total) + "</span></header>" +
        '<div class="sm-chips"><span>Full strength ' + smG(L.rating) + '</span><span class="' + (L.gk <= -0.02 ? "neg" : "") + '">Goalie ' + smG(L.gk) + '</span><span class="' + (L.oth <= -0.05 ? "neg" : "") + '">Skaters ' + smG(L.oth) + "</span><span>Yours " + smG(L.adj) + "</span></div>" +
        '<div class="sm-body"><label class="sm-in"><span>Rating<small>hub ' + smG(L.model) + (L.mine ? ' · <button type="button" class="linkbtn" data-smreset="' + code + '">reset</button>' : "") + "</small></span>" + stepper("r", code, L.rating) + "</label>" +
        '<div class="sm-lbl">Goalie</div>' + (gl || '<p class="note">No goalie numbers.</p>') +
        (L.sk.length ? '<div class="sm-lbl">Key skaters</div>' + L.sk.map(function (x) { var out = smSkOut(code, L.G, x.p, st); return '<label class="sm-qb sm-pr' + (out ? "" : " on") + '"><input type="checkbox" data-smk="' + code + "|" + x.p.id + '"' + (out ? "" : " checked") + ">" + hs(x.p, 30) + '<span class="grow"><b class="pl" data-p="' + x.p.id + '">' + esc(x.p.name) + "</b>" + (L.G.inj[x.p.name.toLowerCase()] ? ' <span class="pill warn">Out</span>' : "") + "<small>" + esc(x.p.pos) + " · " + x.p.gar.toFixed(1) + ' GAR</small></span><span class="sm-vbar"><i style="width:' + Math.min(100, x.v / 0.4 * 100).toFixed(0) + '%"></i></span><span class="sm-qv">' + x.v.toFixed(2) + "</span></label>"; }).join("") : "") +
        '<label class="sm-in"><span>Home ice' + (st.hh[code] != null ? '<small><button type="button" class="linkbtn" data-smhreset="' + code + '">reset</button></small>' : "") + "</span>" + stepper("h", code, smHome(code, st)) + "</label>" +
        '<label class="sm-in"><span>Your adjustment</span>' + stepper("a", code, L.adj || 0) + "</label></div></section>";
    };
    html += '<div class="sm-cards">' + card(a, A) + card(h, Hh) + "</div>";
    if (slate.length) {
      html += '<h3 class="sm-h3">Upcoming games</h3><div class="sm-games">' + slate.map(function (g) {
        var LA = smLine(g.a, st), LH = smLine(g.h, st), mm = LH.total - LA.total + smEdge(g.a, g.h, g.neutral, st, g, all).total, p2 = smPrice(g.a, g.h, mm), on = g.a === a && g.h === h;
        var mph = null; if (g.mlH != null) { var ih = smImp(g.mlH), ia = smImp(g.mlA); mph = ih / (ih + ia); }
        var d = mph == null ? null : Math.round((p2.ph - mph) * 100);
        var gn = [LA, LH].map(function (L) { var c = []; if (L.gk <= -0.05 && L.sel) c.push('<span class="sm-out">' + logo(L.t, 14) + "G " + esc(L.sel.name.split(" ").slice(1).join(" ")) + " <b>" + smG(L.gk) + "</b></span>"); L.skOut.filter(function (x) { return x.v >= SK_NOTE; }).slice(0, 2).forEach(function (x) { c.push('<span class="sm-out">' + logo(L.t, 14) + esc(x.p.name.split(" ").slice(1).join(" ")) + " <b>−" + x.v.toFixed(2) + "</b></span>"); }); return c.join(""); }).join("");
        return '<button type="button" class="sm-g' + (on ? " on" : "") + (d != null && Math.abs(d) >= 5 ? " hot" : "") + '" data-smgo="' + g.a + "|" + g.h + '"><span class="sm-gk">' + esc(smKick(g)) + '</span><span class="sm-gt">' + logo(TEAMS[g.a], 22) + "<b>" + esc(g.a) + "</b><i>at</i>" + logo(TEAMS[g.h], 22) + "<b>" + esc(g.h) + '</b></span><span class="sm-gl"><span><small>Market</small>' + (g.mlH != null ? esc(g.h) + " " + (g.mlH > 0 ? "+" : "") + g.mlH : "—") + "</span><span><small>Yours</small><b>" + esc(g.h) + " " + smOdds(p2.ph) + '</b></span><span class="sm-gd"><small>Diff</small>' + (d == null ? "—" : d === 0 ? "0" : (d > 0 ? g.h : g.a) + " +" + Math.abs(d) + "%") + "</span></span>" + (gn ? '<span class="sm-gq sm-outs">' + gn + "</span>" : "") + "</button>";
      }).join("") + '</div>';
    }
    html += lmTrackPanel();
    var board = codes.map(function (c) { return smLine(c, st); }).sort(function (x, y) { return y.model - x.model; });
    var bmax = Math.max.apply(null, board.map(function (L) { return Math.abs(L.model); })) || 1;
    html += '<details class="panel sm-board"><summary><h3 style="display:inline">Your board <small>all 32 teams by hub rating, goals a game</small></h3></summary><div class="scroll"><table class="t sm-bt"><thead><tr><th class="r">#</th><th class="l">Team</th><th class="l">Hub rating</th><th class="l">Goalie tonight</th><th class="l">Notable out</th><th class="r">Tonight</th></tr></thead><tbody>' + board.map(function (L, i) {
      var w = Math.abs(L.model) / bmax * 50, n = L.skOut.filter(function (x) { return x.v >= SK_NOTE; });
      return '<tr><td class="r rk">' + (i + 1) + '</td><td class="l"><span class="sm-bteam">' + logo(L.t, 22) + "<b>" + esc(L.t.common) + "</b></span></td>" +
        '<td class="l"><span class="sm-bbar"><span class="sm-bb"><i class="' + (L.model >= 0 ? "up" : "dn") + '" style="width:' + w.toFixed(1) + '%"></i></span><b>' + smG(L.model) + "</b>" + (L.mine ? ' <small class="note">yours ' + smG(L.rating) + "</small>" : "") + "</span></td>" +
        '<td class="l">' + (L.sel ? esc(L.sel.name.split(" ").slice(1).join(" ")) : "—") + (L.gk <= -0.02 ? ' <span class="neg">' + smG(L.gk) + "</span>" : "") + "</td>" +
        '<td class="l">' + (n.length ? '<span class="sm-outs">' + n.slice(0, 3).map(function (x) { return '<span class="sm-out">' + esc(x.p.name.split(" ").slice(1).join(" ")) + " <b>−" + x.v.toFixed(2) + "</b></span>"; }).join("") + "</span>" : '<span class="note">—</span>') + "</td>" +
        '<td class="r"><b>' + smG(L.total) + "</b></td></tr>";
    }).join("") + '</tbody></table></div><p class="tbtns"><button type="button" class="btn" data-smclear>Reset everything to the hub</button></p></details>';
    html += '<details class="panel"><summary><h3 style="display:inline">How it works</h3></summary><p class="note">The hub rating is each team\'s strength in goals a game against an average team on neutral ice, the same one the standings use: this season\'s expected goal and goal differentials blended with what its roster projects to. Both already carry the goalies who\'ve played, in their share of starts, so the full-strength rating swaps that mix for the team\'s No. 1 (most of the starts, hurt or not), who counts 0; any other goalie costs or adds the gap in goals saved above average a game, from MoneyPuck\'s expected goals. The listed starter is whoever has the most starts and isn\'t out; change him once the confirmed starters are in. Key skaters are each team\'s six most valuable by goals above replacement, worth a little under half that rate a game, since the fill-in is better than replacement level and lines spread the minutes: about a third of a goal for McDavid, 0.1 to 0.15 for a solid top-six forward. Anyone on the injury report as out starts unchecked. Home ice is ' + H.params.homeEdge.toFixed(2) + ' goals, the hub\'s league number; a team on the second night of a back-to-back gives up about an eighth of a goal. The price comes from the same goal model the standings use: each side\'s goals as a Poisson count around about ' + H.params.regGoals.toFixed(2) + " a team, overtime leaning a little to the better team. The book price adds a typical hold; the puck line is the favorite's chance to win by two or more in regulation, so it runs a little long (empty-net goals push real margins out).</p></details>";
    return html;
  }
  function smCurPair() { var t = view.querySelectorAll(".sm-team"); return { a: state.q.a || (t[0] && t[0].dataset.code), h: state.q.h || (t[1] && t[1].dataset.code) }; }
  function smHash(q) { var k = Object.keys(q).filter(function (x) { return q[x] != null && q[x] !== ""; }); return "#/lines" + (k.length ? "?" + k.map(function (x) { return x + "=" + encodeURIComponent(q[x]); }).join("&") : ""); }
  view.addEventListener("click", function (e) {
    if (state.route !== "lines") return;
    var pl = e.target.closest(".sm-qb [data-p]");
    if (!pl) return;
    e.preventDefault(); e.stopPropagation(); openCard(+pl.dataset.p);
  }, true);
  view.addEventListener("change", function (e) {
    if (state.route !== "lines") return;
    var t = e.target, st = smState();
    if (t.dataset.smr) { var v = parseFloat(t.value); if (isNaN(v)) delete st.r[t.dataset.smr]; else st.r[t.dataset.smr] = v; }
    else if (t.dataset.smadj) { var a2 = parseFloat(t.value); if (isNaN(a2) || !a2) delete st.adj[t.dataset.smadj]; else st.adj[t.dataset.smadj] = a2; }
    else if (t.dataset.smhh) { var hv = parseFloat(t.value); if (isNaN(hv)) delete st.hh[t.dataset.smhh]; else st.hh[t.dataset.smhh] = hv; }
    else if (t.dataset.smg) { var sp = t.dataset.smg.split("|"); st.g[sp[0]] = sp[1]; }
    else if (t.dataset.smk) { var sk = t.dataset.smk.split("|"), T0 = TEAMS[sk[0]], G0 = smGoalies(T0), P0 = H.players.filter(function (x) { return String(x.id) === sk[1]; })[0]; st.k[sk[0]] = st.k[sk[0]] || {}; var o0 = !t.checked; if (P0 && o0 === !!G0.inj[P0.name.toLowerCase()]) delete st.k[sk[0]][sk[1]]; else st.k[sk[0]][sk[1]] = o0; }
    else return;
    smSave(st); render();
  });
  view.addEventListener("click", function (e) {
    if (state.route !== "lines") return;
    var go = e.target.closest("[data-smgo]"), rs = e.target.closest("[data-smreset]"), sw = e.target.closest("[data-smswap]"), clr = e.target.closest("[data-smclear]"),
      pk = e.target.closest("[data-smpick]"), set = e.target.closest("[data-smset]"), stp = e.target.closest("[data-smstep],[data-smastep],[data-smhstep]"),
      hrs = e.target.closest("[data-smhreset]"), sit = e.target.closest("[data-smsit]");
    if (!go && !rs && !sw && !clr && !pk && !set && !stp && !hrs && !sit) return;
    e.preventDefault(); e.stopPropagation();
    if (go) { var g = go.dataset.smgo.split("|"); location.hash = smHash({ a: g[0], h: g[1] }); window.scrollTo(0, 0); return; }
    if (pk) { smPick = smPick === pk.dataset.smpick ? null : pk.dataset.smpick; render(); return; }
    if (set) { var sp2 = set.dataset.smset.split(":"), o2 = Object.assign({}, smCurPair(), state.q); o2[sp2[0]] = sp2[1]; delete o2.n; smPick = null; location.hash = smHash(o2); return; }
    if (sw) { var cp = smCurPair(); location.hash = smHash(Object.assign({}, state.q, { a: cp.h, h: cp.a })); return; }
    var st = smState();
    if (clr) st = { r: {}, g: {}, adj: {}, hh: {}, sit: {} };
    if (rs) delete st.r[rs.dataset.smreset];
    if (hrs) delete st.hh[hrs.dataset.smhreset];
    if (sit) { var sk = sit.dataset.smsit; if (st.sit[sk] === false) delete st.sit[sk]; else st.sit[sk] = false; }
    if (stp) {
      var kind = stp.hasAttribute("data-smastep") ? "a" : stp.hasAttribute("data-smhstep") ? "h" : "r", raw = stp.dataset.smastep || stp.dataset.smhstep || stp.dataset.smstep, sp3 = raw.split("|"), c3 = sp3[0], dl = +sp3[1], r2 = function (x) { return Math.round(x * 100) / 100; };
      if (kind === "a") { var nv = r2((st.adj[c3] || 0) + dl); if (nv) st.adj[c3] = nv; else delete st.adj[c3]; }
      else if (kind === "h") st.hh[c3] = r2(smHome(c3, st) + dl);
      else st.r[c3] = r2((st.r[c3] != null ? st.r[c3] : smLine(c3, st).model) + dl);
    }
    smSave(st); render();
  }, true);
  // ---------- tonight: game cards and previews (assets/tonight.js, data/tonight.json) ----------
  var ESPN_NHL = { NJ: "NJD", LA: "LAK", TB: "TBL", SJ: "SJS", UTAH: "UTA", MON: "MTL", WAS: "WSH" };
  function tonightCfg() {
    var norm = function (s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); };
    var f2 = function (v) { return v == null ? "—" : v.toFixed(2); }, f1 = function (v) { return v == null ? "—" : v.toFixed(1); };
    var pc = function (v) { return v == null ? "—" : (v < 1 ? v * 100 : v).toFixed(1) + "%"; };
    var byName = function (name) { var n = norm(name); return Object.keys(TEAMS).filter(function (c) { return norm(TEAMS[c].name) === n; })[0]; };
    return {
      base: "tonight", preview: "game", word: "attacking", sides: ["attack", "defense"],
      // the league's top eight by the hub's strength rating: a game between two of them gets the slate's "Top matchup" tag
      close: 0.02,
      top: function (c) { var t = TEAMS[c]; return !!t && isFinite(t.rating) && H.teams.filter(function (x) { return x.rating > t.rating; }).length < 8; },
      // a team's strength for the slate's watchability: its rating's percentile in the league (0 worst, 1 best)
      quality: function (c) { var t = TEAMS[c]; if (!t || !isFinite(t.rating)) return null; return H.teams.filter(function (x) { return x.rating < t.rating; }).length / Math.max(1, H.teams.length - 1); },
      follow: "nhl",
      // the preview's Key players tab: each side's top four skaters by wins above replacement, then its busiest goalie
      keyPlayers: function (c) {
        var ps = ROSTER[c] || []; if (!ps.length) return "";
        var sk = ps.filter(function (p) { return p.grp !== "G" && p.now && p.now.gp >= 5; }).sort(function (a, b) { return (b.war || 0) - (a.war || 0) || (b.now.pts || 0) - (a.now.pts || 0); }).slice(0, 4);
        var g = ps.filter(function (p) { return p.grp === "G" && p.now && p.now.gp; }).sort(function (a, b) { return b.now.gp - a.now.gp; })[0];
        var li = function (p, sub, big, lab) { return '<li><span><a href="#" data-p="' + p.id + '">' + esc(p.name) + "</a><small>" + sub + '</small></span><span class="rt"><b>' + big + "</b><small>" + lab + "</small></span></li>"; };
        var rows = sk.map(function (p) { var n = p.now; return li(p, esc(p.pos) + " · " + n.g + " G, " + n.a + " A in " + n.gp + " games" + (p.use && p.use.all ? " · " + p.use.all.toFixed(1) + " min" : ""), p.war != null ? p.war.toFixed(1) : String(n.pts), p.war != null ? "WAR" : "pts"); });
        if (g) rows.push(li(g, "G · " + g.now.w + "-" + g.now.l + (g.now.otl ? "-" + g.now.otl : "") + " in " + g.now.gp + " starts" + (g.now.gaa != null ? " · " + g.now.gaa.toFixed(2) + " GAA" : ""), g.now.sv != null ? g.now.sv.toFixed(3).replace(/^0/, "") : "—", "save %"));
        return '<div class="panel tn-kp"><h3>' + esc((TEAMS[c] && TEAMS[c].common) || c) + " <small>top skaters by WAR, and the goalie</small></h3><ul>" + rows.join("") + "</ul></div>";
      },
      // the hub's chance for a game, the same one a team page's next ten games show
      prob: function (g, hm, aw) { var h = TEAMS[hm.code], a = TEAMS[aw.code]; return h && a && isFinite(h.rating) && isFinite(a.rating) ? (g.neutral ? homeWin(h.rating - a.rating) : winVs(h, a, true)) : null; },
      href: function (route, q) { var k = Object.keys(q || {}).filter(function (x) { return q[x]; }); return "#/" + route + (k.length ? "?" + k.map(function (x) { return x + "=" + encodeURIComponent(q[x]); }).join("&") : ""); },
      team: function (ab, name) { var c = TEAMS[ab] ? ab : TEAMS[ESPN_NHL[ab]] ? ESPN_NHL[ab] : byName(name) || ab, t = TEAMS[c]; return t ? { code: c, short: t.common, name: t.name, logo: logo(t, 24), link: "#/team/" + c, color: NHL_COLOR[c] } : { code: ab, short: name, name: name, logo: "", link: "#/teams" }; },
      rows: [["Goals a game", "avgGoals", "avgGoalsAgainst", 1, f2], ["Shots a game", function (t) { return t.o.games ? t.o.shotsTotal / t.o.games : null; }, function (t) { return t.o.games ? t.o.shotsAgainst / t.o.games : null; }, 1, f1],
        ["Shooting vs saves", "shootingPct", "savePct", 1, pc, -1], ["Power play vs penalty kill", "powerPlayPct", "penaltyKillPct", 1, pc, -1]],
      note: "Season numbers from ESPN, ranked against all 32 teams: each team's attack next to the other team's defense (goals and shots allowed, save percentage, penalty kill). Red is good, blue is bad, and the bigger number wins the row."
    };
  }
  function tonightView() {
    if (!window.Tonight || !Tonight.ready()) { if (window.Tonight) Tonight.load().then(function () { if (state.route === "tonight" || state.route === "game") render(); }); return '<p class="loading">Loading tonight\'s games…</p>'; }
    // scores and clocks from ESPN while a game is on (assets/tonight.js); the slate or preview on screen redraws
    Tonight.watch("hockey/nhl", function () { if (state.route === "tonight" || state.route === "game") render(); });
    return state.route === "game" ? Tonight.preview(tonightCfg(), state.arg) : Tonight.list(tonightCfg(), state.q || {});
  }
  // ---------- standings ----------
  function standRow(t, i, cut, wide) {
    return '<tr class="go' + (cut ? " cut" : "") + '" data-team="' + t.abbr + '">' +
      '<td class="tm"><span class="rk">' + (i + 1) + "</span>" + logo(t) + '<span class="nm">' + esc(t.common) + "</span></td>" +
      "<td class=\"hide-m\">" + t.rec.gamesPlayed + "</td><td class=\"hide-m\">" + rec(t) + "</td><td><b>" + t.rec.points + '</b></td><td class="hide-m ' + (gd(t) > 0 ? "pos" : gd(t) < 0 ? "neg" : "") + '">' + sgn(gd(t), 0) + "</td>" +
      '<td class="hide-m ' + (t.rating > 0 ? "pos" : "neg") + '">' + sgn(t.rating, 2) + "</td>" +
      "<td>" + Math.round(t.projPts) + '</td><td class="odds">' + oddbar(t.odds.po) + "</td>" + (wide ? '<td class="hide-m">' + pct(t.odds.div) + "</td>" : "") + "<td>" + pct(t.odds.cup) + "</td></tr>";
  }
  function standHead(wide) { return STAND_HEAD.replace(wide ? "" : '<th class="hide-m">Division</th>', ""); }
  var STAND_HEAD = "<thead><tr><th>Team</th><th class=\"hide-m\">GP</th><th class=\"hide-m\">W-L-OT</th><th>PTS</th><th class=\"hide-m\" title=\"Goal differential\">GD</th>" +
    '<th class="hide-m" title="Goals a game better than an average team, on neutral ice">Strength</th>' +
    '<th title="Projected points at the end of the regular season">Proj</th><th>Playoffs</th><th class="hide-m">Division</th><th>Cup</th></tr></thead>';
  function byPoints(a, b) { return b.rec.points - a.rec.points || a.rec.gamesPlayed - b.rec.gamesPlayed || b.rec.regulationWins - a.rec.regulationWins || b.projPts - a.projPts; }

  function standingsView() {
    var v = state.q.v || "div";
    var teams = H.teams.slice();
    var fav = teams.slice().sort(function (a, b) { return b.odds.cup - a.odds.cup; }).slice(0, 8);
    var h = '<h2 class="sec">Stanley Cup odds</h2><p class="lede">The rest of the regular season, ' + H.gamesLeft.toLocaleString() + " games, played out " +
      H.sims.toLocaleString() + " times from each team's strength, then the playoffs to the Cup. Updated daily, through " + fmtDate(H.asOf) + ".</p>" +
      '<div class="cupstrip">' + fav.map(function (t) { return '<a href="#/team/' + t.abbr + '">' + logo(t, 30) + "<div><b>" + pct(t.odds.cup) + "</b><span>" + esc(t.common) + "</span></div></a>"; }).join("") + "</div>";
    h += moversPanel();
    h += '<div class="toolbar"><h2 class="sec" style="margin:0">Standings</h2><div class="seg" role="group" aria-label="Standings view">' +
      [["div", "Division"], ["wc", "Wild card"], ["league", "League"]].map(function (x) { return '<button type="button" data-v="' + x[0] + '" aria-pressed="' + (v === x[0]) + '">' + x[1] + "</button>"; }).join("") + "</div></div>";
    if (v === "league") {
      teams.sort(byPoints);
      h += '<div class="div"><table class="t">' + standHead(true) + "<tbody>" + teams.map(function (t, i) { return standRow(t, i, i === 15, true); }).join("") + "</tbody></table></div>";
    } else {
      h += '<div class="leagues">' + ["E", "W"].map(function (c) {
        var ct = teams.filter(function (t) { return t.conf === c; }), divs = {};
        ct.forEach(function (t) { (divs[t.div] = divs[t.div] || []).push(t); });
        var names = Object.keys(divs).sort();
        var out = '<div class="conf"><h3 class="ch">' + (c === "E" ? "Eastern" : "Western") + " Conference</h3>";
        if (v === "div") {
          out += names.map(function (d) {
            var rows = divs[d].sort(byPoints);
            return '<div class="div"><h3>' + esc(d) + '</h3><table class="t">' + standHead(false) + "<tbody>" + rows.map(function (t, i) { return standRow(t, i, i === 2); }).join("") + "</tbody></table></div>";
          }).join("");
        } else {
          var top = [], rest = [];
          names.forEach(function (d) { var rows = divs[d].sort(byPoints); top.push([d, rows.slice(0, 3)]); rest = rest.concat(rows.slice(3)); });
          rest.sort(byPoints);
          out += top.map(function (x) { return '<div class="div"><h3>' + esc(x[0]) + ' · top three</h3><table class="t">' + standHead(false) + "<tbody>" + x[1].map(function (t, i) { return standRow(t, i, false); }).join("") + "</tbody></table></div>"; }).join("");
          out += '<div class="div"><h3>Wild card</h3><table class="t">' + standHead(false) + "<tbody>" + rest.map(function (t, i) { return standRow(t, i, i === 1); }).join("") + "</tbody></table></div>";
        }
        return out + "</div>";
      }).join("") + "</div>";
    }
    h += '<p class="note">Strength is goals a game better than an average team on neutral ice. Home ice is worth another ' + H.params.homeEdge.toFixed(2) +
      " goals a game. The dashed line marks the playoff cut. Ties in the table go to fewer games played, then regulation wins.</p>";
    h += luckPanel(teams);
    return h;
  }
  /* Luck: each team's real goal differential a game against what its shots were worth (expected goals, all situations,
     from MoneyPuck). The gap is mostly finishing and goaltending running hot or cold (the idea behind PDO), and it
     tends to fade, so the teams far above the line are the ones most likely to slide. */
  function luckPanel(teams) {
    var rows = teams.filter(function (t) { return t.xgd != null && t.rec && t.rec.gamesPlayed; }).map(function (t) {
      var gd = (t.rec.goalFor - t.rec.goalAgainst) / t.rec.gamesPlayed;
      return { t: t, gd: gd, xgd: t.xgd, luck: gd - t.xgd, pts: t.rec.gamesPlayed * (gd - t.xgd) / 6 };   // about six goals make a win
    }).sort(function (a, b) { return b.luck - a.luck; });
    if (rows.length < 10) return "";
    var sg = function (v, d) { return (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(d == null ? 2 : d); };
    var row = function (r) { return '<tr class="go" data-team="' + r.t.abbr + '"><td class="tm">' + logo(r.t) + '<span class="nm">' + esc(r.t.common) + "</span></td><td>" + sg(r.gd) + "</td><td>" + sg(r.xgd) + '</td><td class="' + (r.luck >= 0 ? "pos" : "neg") + '"><b>' + sg(r.luck) + "</b></td><td>" + sg(r.pts, 1) + "</td></tr>"; };
    var head = '<thead><tr><th>Team</th><th title="Real goal differential a game">Goals</th><th title="Expected goal differential a game, from shot quality">Expected</th><th title="Real minus expected">Luck</th><th title="Wins it has gained or lost to the gap so far, at about six goals a win">Wins</th></tr></thead>';
    return '<h2 class="sec">Luck</h2><p class="lede">Real goal differential a game against what the shots were worth (expected goals). The gap is mostly shooting and goaltending running hot or cold, and it tends not to last: the teams at the top are the likeliest to slide, the ones at the bottom to climb.</p>' +
      '<div class="two"><div class="div"><h3>Running hot</h3><table class="t">' + head + "<tbody>" + rows.slice(0, 6).map(row).join("") + '</tbody></table></div><div class="div"><h3>Running cold</h3><table class="t">' + head + "<tbody>" + rows.slice(-6).reverse().map(row).join("") + "</tbody></table></div></div>" +
      '<p class="note">Expected goals: MoneyPuck\'s, adjusted for score and venue, all situations. Wins: the gap times games played, at about six goals a win.</p>';
  }
  function fmtDate(s) {
    if (!s) return "";
    var d = new Date(s + "T12:00:00");
    return d.toLocaleDateString("en-US", { month: "long", day: "numeric" });
  }

  // ---------- teams ----------
  function teamsView() {
    var h = '<h2 class="sec">Teams</h2><p class="lede">Every team\'s lines and pairings, goalies, roster ratings and what\'s left of its schedule.</p>';
    ["E", "W"].forEach(function (c) {
      var ct = H.teams.filter(function (t) { return t.conf === c; }), divs = {};
      ct.forEach(function (t) { (divs[t.div] = divs[t.div] || []).push(t); });
      Object.keys(divs).sort().forEach(function (d) {
        h += '<h3 class="card-sec">' + esc(d) + '</h3><div class="teamgrid">' + divs[d].sort(byPoints).map(function (t) {
          return '<a href="#/team/' + t.abbr + '">' + logo(t, 34) + "<div><b>" + esc(t.name) + "</b><span title=\"" + t.rec.points + " points\">" + rec(t) + " · " + pct(t.odds.po) + " playoffs</span></div></a>";
        }).join("") + "</div>";
      });
    });
    return h;
  }

  function man(id, extra) {
    var p = PLAYERS[id];
    if (!p) return '<div class="man"><div class="who"><b>—</b></div></div>';
    return '<div class="man" data-p="' + p.id + '">' + hs(p, 30) + '<div class="who"><b>' + tierDot(p) + esc(last(p)) + "</b><span>" + posLabel(p) + " · " + sgn(p.war, 1) + " WAR" + (extra ? " · " + extra : "") + "</span></div></div>";
  }
  // forwards in a line as left wing, center, right wing where their listed positions allow
  function orderLine(ids) {
    var ps = ids.map(function (i) { return PLAYERS[i]; }).filter(Boolean);
    if (ps.length !== 3) return ids;
    var slots = { L: null, C: null, R: null }, left = [];
    ps.forEach(function (p) { if (slots[p.pos] === null) slots[p.pos] = p; else left.push(p); });
    ["L", "C", "R"].forEach(function (k) { if (!slots[k]) slots[k] = left.shift(); });
    return [slots.L, slots.C, slots.R].map(function (p) { return p.id; });
  }
  function unitRow(label, sub, ids, res, n) {
    return '<div class="unit"><div class="lab">' + label + (sub ? "<small>" + sub + "</small>" : "") + '</div><div class="men" style="--n:' + (n || ids.length) + '">' +
      ids.map(function (i) { return man(i); }).join("") + '</div><div class="res">' + (res || "") + "</div></div>";
  }
  function lineRes(l) {
    return "<b>" + (l.xgp == null ? "—" : (l.xgp * 100).toFixed(0) + "%") + "</b>xG share · " + l.gf + "-" + l.ga + " goals<br>" + Math.round(l.min) + " min together";
  }

  // history (data/hist.json, tools/nhl_hist.py): each day's [rating, playoff odds, Cup odds, points] per team, from
  // Nov 13 on, for the team page's trend and the week's movers. Loaded the first time either page needs it.
  var HIST = null;
  function ensureHist() {
    if (HIST !== null) return HIST;
    HIST = false;
    fetch("data/hist.json?d=" + new Date().toISOString().slice(0, 10)).then(function (r) { return r.ok ? r.json() : null; }).then(function (v) {
      if (!v) return;
      HIST = { days: Object.keys(v).sort(), v: v };
      if (state.route === "team" || state.route === "standings") render();
    }).catch(function () {});
    return HIST;
  }
  function hDay(d) { return new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }); }
  // the saved day nearest a week before the latest; null unless it's 6 to 8 days back, so "this week" stays true
  function weekAgo(Hs) {
    var last = Date.parse(Hs.days[Hs.days.length - 1] + "T12:00:00Z"), best = null, gap = 99;
    Hs.days.slice(0, -1).forEach(function (d) { var g = (last - Date.parse(d + "T12:00:00Z")) / 864e5; if (Math.abs(g - 7) < Math.abs(gap - 7)) { best = d; gap = g; } });
    return best && gap >= 6 && gap <= 8 ? best : null;
  }
  // a team's line color, unless it's too light or too dark to read on the card: then ink
  function lineInk(c) { var m = /^#?([0-9a-f]{6})$/i.exec(c || ""); if (!m) return "var(--ink)"; var n = parseInt(m[1], 16), l = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255; return l > 0.72 || l < 0.12 ? "var(--ink)" : "#" + m[1]; }
  function tinySpark(vals, up) {
    if (vals.length < 2) return "";
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), W = 70, Hh = 20;
    var d = vals.map(function (v, i) { return (i ? "L" : "M") + (i / (vals.length - 1) * W).toFixed(1) + " " + (hi === lo ? Hh / 2 : Hh - 2 - (v - lo) / (hi - lo) * (Hh - 4)).toFixed(1); }).join(" ");
    return '<svg class="nh-spark ' + (up ? "up" : "dn") + '" viewBox="0 0 ' + W + " " + Hh + '" width="' + W + '" height="' + Hh + '" aria-hidden="true"><path d="' + d + '"/></svg>';
  }
  // the team page: playoff odds by day as a line, and the story of the season so far
  function trendPanel(t) {
    var Hs = ensureHist(); if (!Hs) return "";
    var h = Hs.days.map(function (d) { var x = Hs.v[d][t.abbr]; return x ? { d: d, r: x[0], po: x[1], cup: x[2], pts: x[3] } : null; }).filter(Boolean);
    if (h.length < 3) return "";
    var a = h[0], z = h[h.length - 1], wd = weekAgo(Hs), wk = wd && h.filter(function (x) { return x.d === wd; })[0];
    var W = Math.round(Math.max(300, Math.min(1000, (window.innerWidth || 900) - 70))), Hh = W < 600 ? 170 : 200, L = 40, R = 12, T = 14, B = 26;
    var sx = function (i) { return L + (i / (h.length - 1)) * (W - L - R); }, sy = function (p) { return T + (1 - p) * (Hh - T - B); };
    var ink = lineInk(NHL_COLOR[t.abbr]), step = (W - L - R) / (h.length - 1);
    var svg = '<svg class="nh-trend" viewBox="0 0 ' + W + " " + Hh + '" role="img" aria-label="' + esc(t.common) + "' playoff odds by day, from " + pct(a.po) + " on " + hDay(a.d) + " to " + pct(z.po) + " on " + hDay(z.d) + '">';
    svg += [0, 0.5, 1].map(function (v) { return '<line class="gr" x1="' + L + '" x2="' + (W - R) + '" y1="' + sy(v).toFixed(1) + '" y2="' + sy(v).toFixed(1) + '"/><text class="yl" x="' + (L - 6) + '" y="' + (sy(v) + 4).toFixed(1) + '" text-anchor="end">' + Math.round(v * 100) + "%</text>"; }).join("");
    svg += '<text class="xl" x="' + L + '" y="' + (Hh - 6) + '">' + hDay(a.d) + '</text><text class="xl" x="' + (W - R) + '" y="' + (Hh - 6) + '" text-anchor="end">' + hDay(z.d) + "</text>";
    svg += '<path class="ln" style="stroke:' + ink + '" d="' + h.map(function (x, i) { return (i ? "L" : "M") + sx(i).toFixed(1) + " " + sy(x.po).toFixed(1); }).join(" ") + '"/>';
    svg += '<circle cx="' + sx(h.length - 1).toFixed(1) + '" cy="' + sy(z.po).toFixed(1) + '" r="4.5" style="fill:' + ink + '"/>';
    svg += h.map(function (x, i) { return '<g class="hv"><rect x="' + (sx(i) - step / 2).toFixed(1) + '" y="' + T + '" width="' + step.toFixed(1) + '" height="' + (Hh - T - B) + '"/><line x1="' + sx(i).toFixed(1) + '" x2="' + sx(i).toFixed(1) + '" y1="' + T + '" y2="' + (Hh - B) + '"/><title>' + hDay(x.d) + ": playoffs " + pct(x.po) + ", Cup " + pct(x.cup) + ", strength " + sgn(x.r, 2) + "</title></g>"; }).join("");
    svg += "</svg>";
    var story = "Playoff odds " + pct(z.po) + ", from " + pct(a.po) + " on " + hDay(a.d) + (wk && wk !== a ? " and " + pct(wk.po) + " a week ago" : "") +
      ". Strength " + sgn(z.r, 2) + " goals a game against an average team, " + (z.r - a.r >= 0.005 ? "up from " : z.r - a.r <= -0.005 ? "down from " : "same as ") + sgn(a.r, 2) + ".";
    return '<div class="panel nh-trend-p"><h3>Playoff odds by day <small>the hub\'s simulation at the end of each day</small></h3><div class="body"><p class="tldr">' + story + "</p>" + svg + "</div></div>";
  }
  // standings: the teams whose playoff odds moved most over the last week
  function moversPanel() {
    var Hs = ensureHist(); if (!Hs || Hs.days.length < 2) return "";
    var wd = weekAgo(Hs); if (!wd) return "";
    var zd = Hs.days[Hs.days.length - 1], recent = Hs.days.filter(function (d) { return d >= wd; });
    var rows = H.teams.map(function (t) {
      var z = Hs.v[zd][t.abbr], w = Hs.v[wd][t.abbr]; if (!z || !w) return null;
      return { t: t, d: z[1] - w[1], now: z[1], was: w[1], hist: recent.map(function (d) { var x = Hs.v[d][t.abbr]; return x ? x[1] : null; }).filter(function (v) { return v != null; }) };
    }).filter(function (r) { return r && Math.abs(r.d) >= 0.005; });
    if (!rows.length) return "";
    var up = rows.filter(function (r) { return r.d > 0; }).sort(function (a, b) { return b.d - a.d; }).slice(0, 5);
    var dn = rows.filter(function (r) { return r.d < 0; }).sort(function (a, b) { return a.d - b.d; }).slice(0, 5);
    var li = function (r) { return '<tr class="go" data-team="' + r.t.abbr + '"><td class="tm">' + logo(r.t) + '<span class="nm">' + esc(r.t.common) + '</span></td><td class="hide-m">' + pct(r.was) + "</td><td>" + pct(r.now) + "</td><td>" + tinySpark(r.hist, r.d > 0) + '</td><td class="' + (r.d > 0 ? "pos" : "neg") + '"><b>' + (r.d > 0 ? "+" : "−") + Math.round(Math.abs(r.d) * 100) + "</b></td></tr>"; };
    var tbl = function (title, list) { return '<div class="panel"><h3>' + title + "</h3>" + (list.length ? '<table class="t"><thead><tr><th class="l">Team</th><th class="hide-m">' + hDay(wd) + "</th><th>Now</th><th></th><th title='Change in percentage points'>Change</th></tr></thead><tbody>" + list.map(li).join("") + "</tbody></table>" : '<p class="note">Nobody this week.</p>') + "</div>"; };
    return '<h2 class="sec">This week\'s movers</h2><p class="lede">Playoff odds, ' + hDay(wd) + " to " + hDay(zd) + ", in percentage points.</p>" +
      '<div class="two">' + tbl("Rising", up) + tbl("Sliding", dn) + "</div>";
  }

  function teamView(t) {
    var r = t.rec, ps = ROSTER[t.abbr] || [];
    var rank = H.teams.slice().sort(function (a, b) { return b.rating - a.rating; }).indexOf(t) + 1;
    // the shared team header (assets/pcard.js), then the team picker
    var h = window.PCard.teamHead({ logo: logo(t, 44), name: t.name, follow: { sport: "nhl", id: t.abbr }, color: NHL_COLOR[t.abbr] || "var(--ink)",
      meta: [esc(t.div) + " Division", rec(t) + ", " + r.points + " points in " + r.gamesPlayed + " games", r.homeWins != null ? "Home " + r.homeWins + "-" + r.homeLosses + "-" + r.homeOtLosses + ", road " + r.roadWins + "-" + r.roadLosses + "-" + r.roadOtLosses : ""],
      chips: [["Last 10: " + r.l10Wins + "-" + r.l10Losses + "-" + r.l10OtLosses, ""], r.streakCode ? [r.streakCode + r.streakCount + " streak", r.streakCode === "W" ? "tag" : ""] : null, ["Strength " + sgn(t.rating, 2) + ", " + ord(rank), t.rating >= 0 ? "tag" : ""], t.cap ? [m(t.cap.space, 1) + " cap space", t.cap.space >= 0 ? "" : "inj"] : null],
      head: [{ v: Math.round(t.projPts), l: "Projected points" }, { v: pct(t.odds.po), l: "Playoffs" }, { v: pct(t.odds.div), l: "Division" }, { v: pct(t.odds.cup), l: "Stanley Cup" }],
      tabs: [{ label: "Lines and odds", href: "#/team/" + t.abbr, on: true }, { label: "Players", href: "#/players?t=" + t.abbr }, t.cap ? { label: "Contracts", href: "#/contracts?t=" + t.abbr } : null].filter(Boolean) });
    h += teamSwitch(t, function (x) { return "#/team/" + x.abbr; });
    // the road through the playoffs, round by round, and the Presidents' Trophy
    var o = t.odds, path = [["Playoffs", o.po], ["Win a round", o.r2], ["Conference final", o.cf], ["Cup final", o.final], ["Stanley Cup", o.cup]].filter(function (x) { return x[1] != null; });
    h += '<p class="note">Round by round: ' + path.map(function (x) { return x[0] + " " + pct(x[1]); }).join(", ") + (o.pres != null ? ". Presidents' Trophy (best record): " + pct(o.pres) : "") + ".</p>";
    h += trendPanel(t);

    // lines and pairings
    var lines = '<div class="rink"><h3>Forward lines <small>Most-used 5-on-5 trios this season, among players still here</small></h3>';
    lines += t.lines.length ? t.lines.map(function (l, i) { return unitRow("Line " + (i + 1), "", orderLine(l.ids), lineRes(l), 3); }).join("") : '<p class="note">No line data yet.</p>';
    lines += '</div><div class="rink"><h3>Defense pairs <small>Most-used 5-on-5 pairs</small></h3>';
    lines += t.pairs.length ? t.pairs.map(function (l, i) { return unitRow("Pair " + (i + 1), "", l.ids, lineRes(l), 2); }).join("") : '<p class="note">No pairing data yet.</p>';
    lines += '</div><div class="rink"><h3>Goalies <small>Expected share of the starts left</small></h3>' +
      t.goalies.map(function (g, i) { var p = PLAYERS[g[0]]; return unitRow(i === 0 ? "Starter" : "Backup", "", [g[0]], "<b>" + Math.round(g[1] * 100) + "%</b>of starts" + (p && p.now ? "<br>" + (p.now.sv != null ? p.now.sv.toFixed(3).replace(/^0/, "") + " sv%" : "") : ""), 1); }).join("") + "</div>";
    var special = '<div class="rink"><h3>Special teams <small>By ice time a game</small></h3>' +
      (t.pp.length ? unitRow("PP1", toi(avgUse(t.pp.slice(0, 5), "pp")) + " a game", t.pp.slice(0, 5), "", 5) : "") +
      (t.pp.length > 5 ? unitRow("PP2", toi(avgUse(t.pp.slice(5, 10), "pp")) + " a game", t.pp.slice(5, 10), "", 5) : "") +
      (t.pk.length ? unitRow("PK", "most used", t.pk.slice(0, 4), "", 4) : "") + "</div>";
    h += lines + special;

    // strength breakdown
    var C = t.comp, parts = [["evo", "Even-strength offense"], ["evd", "Even-strength defense"], ["ppo", "Power play"], ["pkd", "Penalty kill"], ["gk", "Goaltending"], ["fin", "Finishing"], ["pen", "Penalties"], ["fo", "Faceoffs"]];
    var mx = Math.max.apply(null, parts.map(function (x) { return Math.abs(C[x[0]] || 0); }).concat([0.15]));
    var brk = '<div class="panel"><h3>Where the strength comes from <small>Goals a game vs average, from the lineup</small></h3><div class="body">' +
      parts.map(function (x) { return compbar(x[1], C[x[0]] || 0, mx, 2); }).join("") +
      '<p class="note" style="margin:8px 0 0">The lineup\'s ratings say ' + sgn(t.prior, 2) + " goals a game; its results so far (expected goals, and some of its real goal differential) say " + sgn(t.obs, 2) +
      ". After " + r.gamesPlayed + " games the strength above leans " + Math.round(r.gamesPlayed / (r.gamesPlayed + H.params.teamK) * 100) + "% on the results.</p></div></div>";
    // the next stretch of the schedule
    var games = H.schedule.filter(function (g) { return g[3] == null && (g[1] === t.abbr || g[2] === t.abbr); }).slice(0, 10);
    var done = H.schedule.filter(function (g) { return g[3] != null && (g[1] === t.abbr || g[2] === t.abbr); }).slice(-5).reverse();
    var sch = '<div class="panel"><h3>Next ten games <small>Chance to win</small></h3><ul class="games">' + games.map(function (g) {
      var home = g[2] === t.abbr, opp = TEAMS[home ? g[1] : g[2]], p = winVs(t, opp, home);
      return '<li><span class="d">' + shortDate(g[0]) + "</span>" + logo(opp, 22) + "<span>" + (home ? "vs " : "at ") + esc(opp.common) + "</span><b>" + Math.round(p * 100) + "%</b></li>";
    }).join("") + '</ul></div><div class="panel"><h3>Last five</h3><ul class="games">' + done.map(function (g) {
      var home = g[2] === t.abbr, opp = TEAMS[home ? g[1] : g[2]], us = home ? g[4] : g[3], them = home ? g[3] : g[4];
      var res = us > them ? "W" : g[5] && g[5] !== "REG" ? "OTL" : "L";
      return '<li><span class="d">' + shortDate(g[0]) + "</span>" + logo(opp, 22) + "<span>" + (home ? "vs " : "at ") + esc(opp.common) + "</span><b>" + res + " " + us + "-" + them + (g[5] && g[5] !== "REG" ? " " + g[5] : "") + "</b></li>";
    }).join("") + "</ul></div>";
    h += '<div class="two"><div>' + brk + "</div><div>" + sch + "</div></div>";

    // roster
    var sk = ps.filter(function (p) { return p.grp !== "G"; }).sort(function (a, b) { return b.war - a.war; });
    var gs = ps.filter(function (p) { return p.grp === "G"; }).sort(function (a, b) { return b.war - a.war; });
    h += '<h3 class="card-sec">Roster</h3><div class="div"><table class="t"><thead><tr><th>Skater</th><th>Pos</th><th class="hide-m">Age</th><th>GP</th><th>G</th><th>A</th><th>P</th><th class="hide-m">TOI</th>' +
      '<th title="Wins above replacement over 82 games at his ice time">WAR/82</th><th class="hide-m" title="Goals above replacement this season so far">This season</th><th title="2026-27 cap hit">Cap hit</th><th class="hide-m">Thru</th></tr></thead><tbody>' +
      sk.map(function (p) {
        var n = p.now || {};
        return '<tr><td>' + pname(p) + "</td><td>" + posLabel(p) + '</td><td class="hide-m">' + (p.age || "—") + "</td><td>" + (n.gp || 0) + "</td><td>" + (n.g || 0) + "</td><td>" + (n.a || 0) + "</td><td>" + (n.pts || 0) +
          '</td><td class="hide-m">' + (n.toi ? toi(n.toi / 60) : "—") + "</td><td><b>" + tierDot(p) + f1(p.war) + '</b></td><td class="hide-m">' + (p.gar_now == null ? "—" : sgn(p.gar_now) + " GAR") + "</td>" + capCells(p) + "</tr>";
      }).join("") + "</tbody></table></div>";
    h += '<div class="div"><table class="t"><thead><tr><th>Goalie</th><th class="hide-m">Age</th><th>GP</th><th>W-L-OT</th><th>Sv%</th><th class="hide-m">GAA</th><th title="Wins above replacement over 58 starts">WAR/58</th><th class="hide-m">This season</th><th>Cap hit</th><th class="hide-m">Thru</th></tr></thead><tbody>' +
      gs.map(function (p) {
        var n = p.now || {};
        return "<tr><td>" + pname(p) + '</td><td class="hide-m">' + (p.age || "—") + "</td><td>" + (n.gp || 0) + "</td><td>" + (n.gp ? n.w + "-" + n.l + "-" + n.otl : "—") + "</td><td>" + (n.sv != null && n.gp ? n.sv.toFixed(3).replace(/^0/, "") : "—") +
          '</td><td class="hide-m">' + (n.gaa != null && n.gp ? n.gaa.toFixed(2) : "—") + "</td><td><b>" + tierDot(p) + f1(p.war) + '</b></td><td class="hide-m">' + (p.gar_now == null ? "—" : sgn(p.gar_now) + " GAR") + "</td>" + capCells(p) + "</tr>";
      }).join("") + "</tbody></table></div>";
    h += teamEdge(t);
    return h;
  }
  function capCells(p) {
    var k = p.k || {};
    var cap = k.cap == null ? '<span title="No public figure in the open contract data">—</span>' : m(k.cap) + (k.est ? '<sup title="Entry-level deal with no public figure: estimated">est</sup>' : "");
    return "<td>" + cap + '</td><td class="hide-m">' + (k.end && !k.est ? slab(k.end) : "—") + "</td>";
  }

  // ---------- stats ----------
  var ST_SK = [["gp", "GP"], ["g", "G"], ["a", "A"], ["pts", "P"], ["pm", "+/-"], ["ppg", "PPG"], ["sog", "SOG"], ["shp", "Sh%"], ["toi", "TOI"], ["fo", "FO%"], ["ixg", "ixG"], ["xgp", "xG%"]];
  var ST_G = [["gp", "GP"], ["gs", "GS"], ["w", "W"], ["l", "L"], ["otl", "OTL"], ["sv", "Sv%"], ["gaa", "GAA"], ["so", "SO"], ["gsax", "GSAx"]];
  function statVal(p, k) {
    var n = p.now || {}, s = (p.seasons || []).filter(function (x) { return x.yr === 2026; })[0] || {};
    if (k === "shp") return n.sog ? n.g / n.sog : null;
    if (k === "toi") return n.toi || null;
    if (k === "ixg") return s.ixg;
    if (k === "xgp") return s.xgp;
    if (k === "gsax") return s.gsax;
    return n[k];
  }
  function statFmt(k, v) {
    if (v == null) return "—";
    if (k === "shp") return (v * 100).toFixed(1);
    if (k === "toi") return toi(v / 60);
    if (k === "fo") return v ? (v * 100).toFixed(1) : "—";
    if (k === "xgp") return (v * 100).toFixed(1);
    if (k === "sv") return v.toFixed(3).replace(/^0/, "");
    if (k === "gaa") return v.toFixed(2);
    if (k === "ixg" || k === "gsax") return f1(v);
    if (k === "pm") return v > 0 ? "+" + v : String(v);
    return String(v);
  }
  function statsView() {
    var q = state.q, g = q.g || "F", team = q.t || "", find = (q.q || "").toLowerCase(), page = +(q.p || 0), per = 50;
    var cols = g === "G" ? ST_G : ST_SK, s = q.s || (g === "G" ? "w" : "pts");
    var asc = s === "gaa";
    var list = H.players.filter(function (p) {
      return p.grp === g && (!team || p.team === team) && (!find || p.name.toLowerCase().indexOf(find) >= 0) && p.now && p.now.gp;
    });
    if (s === "sv" || s === "gaa") list = list.filter(function (p) { return (p.now.gp || 0) >= 5; });
    if (s === "shp" || s === "fo") list = list.filter(function (p) { return s === "fo" ? p.now.fo && p.pos === "C" : (p.now.sog || 0) >= 20; });
    list.sort(function (a, b) {
      var x = statVal(a, s), y = statVal(b, s);
      if (x == null) return 1; if (y == null) return -1;
      return asc ? x - y : y - x;
    });
    var pages = Math.max(1, Math.ceil(list.length / per)); page = Math.min(page, pages - 1);
    var shown = list.slice(page * per, page * per + per);
    var h = '<h2 class="sec">Stats</h2><p class="lede">This season\'s numbers from the NHL, plus expected goals from MoneyPuck: ixG is the expected goals of a player\'s own shots, xG% is his team\'s share of expected goals at 5-on-5 with him on the ice' +
      (g === "G" ? ", and GSAx is goals saved above expected" : "") + ". Click a column to sort.</p>";
    h += '<div class="controls"><label>Position<span class="seg" role="group">' + [["F", "Forwards"], ["D", "Defense"], ["G", "Goalies"]].map(function (x) {
      return '<button type="button" data-g="' + x[0] + '" aria-pressed="' + (g === x[0]) + '">' + x[1] + "</button>";
    }).join("") + '</span></label><label>Team<select id="pteam"><option value="">All teams</option>' +
      H.teams.slice().sort(function (a, b) { return a.name < b.name ? -1 : 1; }).map(function (t) { return '<option value="' + t.abbr + '"' + (t.abbr === team ? " selected" : "") + ">" + esc(t.name) + "</option>"; }).join("") +
      '</select></label><label>Find<input type="search" id="pfind" placeholder="Player name" value="' + esc(q.q || "") + '"></label></div>';
    var keep = g === "G" ? { gp: 1, w: 1, sv: 1 } : { gp: 1, g: 1, a: 1, pts: 1 };
    h += '<div class="div"><table class="t ptab"><thead><tr><th>#</th><th>Player</th><th class="hide-m">Team</th>' +
      cols.map(function (c) { return '<th class="sort' + (s === c[0] ? " on" : "") + (keep[c[0]] ? "" : " hide-m") + '" data-s="' + c[0] + '">' + c[1] + (s === c[0] ? (asc ? " ▴" : " ▾") : "") + "</th>"; }).join("") + "</tr></thead><tbody>" +
      shown.map(function (p, i) {
        return "<tr><td>" + (page * per + i + 1) + "</td><td>" + pname(p) + '</td><td class="hide-m"><a href="#/team/' + p.team + '" style="display:inline-flex;gap:5px;align-items:center;color:inherit;text-decoration:none">' + logo(TEAMS[p.team], 18) + p.team + "</a></td>" +
          cols.map(function (c) { return "<td" + (keep[c[0]] ? "" : ' class="hide-m"') + ">" + (s === c[0] ? "<b>" : "") + statFmt(c[0], statVal(p, c[0])) + (s === c[0] ? "</b>" : "") + "</td>"; }).join("") + "</tr>";
      }).join("") + "</tbody></table></div>";
    if (pages > 1) h += '<div class="pager">' + (page * per + 1) + "–" + Math.min(list.length, page * per + per) + " of " + list.length +
      ' <button class="btn" data-pg="' + (page - 1) + '"' + (page ? "" : " disabled") + '>Previous</button><button class="btn" data-pg="' + (page + 1) + '"' + (page < pages - 1 ? "" : " disabled") + ">Next</button></div>";
    h += '<p class="note">Players are listed with their current team. Save percentage and GAA need 5 games, shooting percentage 20 shots, and faceoffs are for centers.</p>';
    return h;
  }


  // ---------- Trade deadline: Monday, March 1, 2027, 3 p.m. ET ----------
  // Deadline season on one page: the clock; every team as a buyer, in the middle or a seller by its playoff odds, with
  // its cap space and how much cap hit that space covers at the deadline (space builds up over the season: a team that
  // stays this far under the ceiling can add about space x season days / days left); sellers' best rentals (deals that
  // run out this season); and every trade or waiver claim since the hub started keeping rosters (data/moves.json,
  // tools/nhl_moves.py, from each morning's rosters).
  var NHL_DEADLINE = Date.UTC(2027, 2, 1, 20, 0), MOVES = null, movesWait = null, dlTick = null;
  function nhlClock() {
    var left = NHL_DEADLINE - Date.now();
    if (left <= 0) return "<b>Done</b><span>The deadline passed Monday, March 1, at 3 p.m. ET.</span>";
    var d = Math.floor(left / 864e5), h = Math.floor(left % 864e5 / 36e5), mi = Math.floor(left % 36e5 / 6e4);
    return "<b>" + (d >= 2 ? d : (d * 24 + h) + ":" + String(mi).padStart(2, "0")) + "</b><span>" + (d >= 2 ? "days" : "hours and minutes") + " to the trade deadline, Monday, March 1, at 3 p.m. ET</span>";
  }
  function deadlineView() {
    if (!MOVES && !movesWait) movesWait = fetch("data/moves.json?d=" + new Date().toISOString().slice(0, 10)).then(function (r) { return r.ok ? r.json() : { moves: [] }; }).catch(function () { return { moves: [] }; }).then(function (v) { MOVES = v; if (state.route === "deadline") render(); });
    var yr = +String(H.season).slice(0, 4), days = H.schedule.map(function (g) { return g[0]; }).sort();
    var first = Date.parse(days[0] + "T12:00:00Z"), lastD = Date.parse(days[days.length - 1] + "T12:00:00Z"), N = (lastD - first) / 864e5 + 1, rem = Math.max(1, (lastD - Date.parse("2027-03-01T12:00:00Z")) / 864e5 + 1);
    // each team's weakest area, when it's in the league's bottom third
    var AREAS = [["evo", "even-strength offense"], ["evd", "even-strength defense"], ["ppo", "the power play"], ["pkd", "the penalty kill"], ["gk", "goaltending"]];
    var rankOf = {}; AREAS.forEach(function (a) { H.teams.slice().sort(function (x, y) { return y.comp[a[0]] - x.comp[a[0]]; }).forEach(function (t, i) { (rankOf[t.abbr] = rankOf[t.abbr] || {})[a[0]] = i + 1; }); });
    var need = function (t) { var w = AREAS.map(function (a) { return [a, rankOf[t.abbr][a[0]]]; }).sort(function (x, y) { return y[1] - x[1]; })[0]; return w && w[1] >= 22 ? w[0][1] + " (" + ord(w[1]) + ")" : ""; };
    // rentals: deals that run out after this season for players who'll be unrestricted (a restricted player's rights stay with his team)
    var rentals = function (t) { return (ROSTER[t.abbr] || []).filter(function (p) { return p.k && p.k.end === yr && p.war != null && faStatus(p, yr).s === "UFA"; }).sort(function (a, b) { return b.war - a.war; }); };
    var w1 = function (x) { var r = Math.round(x * 10) / 10; return sgn(r === 0 ? 0 : r); };
    var row = function (t) {
      var c = t.cap, po = t.odds.po, tier = po >= 0.65 ? "buy" : po <= 0.3 ? "sell" : "mid", rs = rentals(t), top = rs[0];
      var room = c.space > 0 ? "could take on about " + m(c.space * N / rem, 1) + " in cap hits at the deadline" : "no room under the ceiling";
      var side = tier === "buy" ? (need(t) ? '<span class="ddl-k">Weakest</span>' + esc(need(t)) : "") : top ? '<span class="ddl-k">Top rental</span>' + pname(top, 18) + " <small>" + w1(top.war) + " WAR, " + m(top.k.cap, 1) + (top.k.years && top.k.years[0] && top.k.years[0][4] ? ", " + esc(top.k.years[0][4]) : "") + "</small>" : "";
      return '<li style="--tc:' + (NHL_COLOR[t.abbr] || "#33415c") + '"><a class="ddl-t" href="#/team/' + t.abbr + '">' + logo(t, 22) + "<b>" + esc(t.common) + "</b><small>" + rec(t) + "</small></a>" +
        '<span class="ddl-po"><b>' + pct(po) + "</b><small>playoffs</small></span>" +
        '<span class="ddl-m">' + (c.space >= 0 ? m(c.space, 1) + " in cap space" : m(-c.space, 1) + " over the ceiling (LTIR)") + "<small>" + room + (rs.length ? ", " + rs.length + (rs.length > 1 ? " rentals" : " rental") : "") + "</small></span>" +
        '<span class="ddl-s">' + side + "</span></li>";
    };
    var by = { buy: [], mid: [], sell: [] };
    H.teams.forEach(function (t) { by[t.odds.po >= 0.65 ? "buy" : t.odds.po <= 0.3 ? "sell" : "mid"].push(t); });
    by.buy.sort(function (a, b) { return b.odds.po - a.odds.po; }); by.mid.sort(function (a, b) { return b.odds.po - a.odds.po; }); by.sell.sort(function (a, b) { return a.odds.po - b.odds.po; });
    var col = function (k, cls, h, sub) { return by[k].length ? '<section class="ddl-col ddl-' + cls + '"><h3>' + h + " <small>" + by[k].length + "</small></h3><p>" + sub + "</p><ul>" + by[k].map(row).join("") + "</ul></section>" : ""; };
    // the rental market: the best expiring deals on teams out of the race or in the middle
    var market = H.teams.filter(function (t) { return t.odds.po < 0.65; }).reduce(function (a, t) { return a.concat(rentals(t).slice(0, 4)); }, []).sort(function (a, b) { return b.war - a.war; }).slice(0, 12);
    var h = '<div class="ddl"><h2 class="sec">Trade deadline</h2><div class="ddl-clock" id="ddl-clock">' + nhlClock() + "</div>" +
      '<p class="lede">Where all 32 teams stand going into the deadline, what their cap space buys, the best rentals on teams out of the race, and every player who has changed teams this season.</p>';
    h += '<div class="ddl-cols">' + col("buy", "contend", "Buying", "65% or better to make the playoffs") + col("mid", "middle", "In the middle", "Between 30% and 65%") + col("sell", "rebuild", "Selling", "30% or worse") + "</div>";
    if (market.length) h += '<section class="panel ddl-deals"><h3>The rental market <small>the best players headed for unrestricted free agency, on teams under 65% to make the playoffs</small></h3><div class="div"><table class="t"><thead><tr><th>Player</th><th>Team</th><th class="hide-m">Age</th><th>WAR</th><th>Cap hit</th><th class="hide-m">Clause</th></tr></thead><tbody>' +
      market.map(function (p) { var t = TEAMS[p.team], cl = p.k.years && p.k.years[0] ? p.k.years[0][4] : null;
        return "<tr><td>" + pname(p, 22) + " <small>" + posLabel(p) + '</small></td><td class="tm">' + logo(t, 18) + "<span class=\"nm\">" + esc(p.team) + '</span></td><td class="hide-m">' + p.age + "</td><td>" + w1(p.war) + "</td><td>" + m(p.k.cap, 2) + '</td><td class="hide-m">' + (cl ? esc(cl) : "—") + "</td></tr>"; }).join("") + "</tbody></table></div></section>";
    // moves, grouped into deals: the same day and the same two teams
    var mv = (MOVES && MOVES.moves) || [], deals = [];
    mv.forEach(function (x) { var k = x.date + "|" + [x.from, x.to].sort().join("-"), d = deals.filter(function (y) { return y.k === k; })[0]; if (!d) deals.push(d = { k: k, date: x.date, teams: [x.from, x.to].sort(), ps: [] }); d.ps.push(x); });
    deals.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    var side = function (d, tm) { var got = d.ps.filter(function (x) { return x.to === tm; }); return got.length ? '<div class="nmv-s">' + logo(TEAMS[tm], 18) + "<b>" + esc(tm) + "</b> get " + got.map(function (x) { var p = PLAYERS[x.id]; return '<span class="nmv-p">' + (p ? pname(p, 18) + " <small>" + w1(p.war) + " WAR" + (p.k ? ", " + m(p.k.cap, 1) : "") + "</small>" : esc(x.n)) + "</span>"; }).join("") + "</div>" : ""; };
    h += '<section class="panel ddl-deals"><h3>Trades and waiver claims <small>' + (MOVES ? deals.length + " since " + fmtD(MOVES.since) : "loading") + "</small></h3><div class=\"body\">" +
      (deals.length ? '<ul class="nmv">' + deals.map(function (d) { return '<li><span class="ddl-d">' + fmtD(d.date) + "</span><div>" + side(d, d.teams[0]) + side(d, d.teams[1]) + "</div></li>"; }).join("") + "</ul>" : '<p class="note">' + (MOVES ? "None yet." : "Loading…") + "</p>") + "</div></section>";
    h += '<p class="note">Playoff odds from the hub\'s ' + H.sims.toLocaleString() + " season simulations. Cap space is today's, before any long-term injured reserve relief; the deadline figure assumes the roster stays as it is until then. Weakest: the team's lowest-ranked area among even-strength offense and defense, the power play, the penalty kill and goaltending, when it's 22nd or worse. Rentals are players whose deals run out after this season and who will be unrestricted free agents (the contract data's status where it has one, by age where it doesn't). Moves come from each morning's rosters: a player on one NHL roster who turns up on another, so picks and prospects in a trade aren't listed.</p></div>";
    clearInterval(dlTick);
    dlTick = setInterval(function () { var el = document.getElementById("ddl-clock"); if (!el || state.route !== "deadline") { clearInterval(dlTick); return; } el.innerHTML = nhlClock(); }, 30000);
    return h;
  }
  function fmtD(d) { var x = /^(\d{4})-(\d\d)-(\d\d)/.exec(d || ""); return x ? ["Jan.", "Feb.", "March", "April", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."][+x[2] - 1] + " " + (+x[3]) : ""; }
  // ---------- free agents: every contract that runs out after this season (the contract years in data/hub.json) ----------
  // The open contract data lists who is unrestricted or restricted for about a third of them. For the rest the status is
  // worked out the way the league does for most players: 27 or older on June 30 is unrestricted, an entry-level deal or a
  // younger player is restricted. Those are marked "by age" (it doesn't know the seven-seasons rule).
  function faStatus(p, yr) {
    var k = p.k;
    if (k.exp === "UFA" || k.exp === "RFA") return { s: k.exp, est: false };
    var b = p.born ? new Date(p.born + "T12:00:00Z") : null, cut = Date.UTC(yr + 1, 5, 30, 12);
    var age = b ? (cut - b) / (365.2425 * 864e5) : p.age + 0.5;
    return { s: k.type !== "ELC" && age >= 27 ? "UFA" : "RFA", est: true };
  }
  function faList() {
    var yr = +String(H.season).slice(0, 4);
    return H.players.filter(function (p) { return p.k && p.k.end === yr; }).map(function (p) { return { p: p, st: faStatus(p, yr), yr: yr }; });
  }
  function faView() {
    if (!H.money) return '<p class="loading">Contract data didn\'t load today.</p>';
    var q = state.q, g = q.g || "", f = q.f || "", team = q.t || "", s = q.s || "war", page = +(q.p || 0), per = 50;
    var all = faList(), yr = all.length ? all[0].yr : +String(H.season).slice(0, 4);
    var list = all.filter(function (x) { return (!g || x.p.grp === g) && (!f || x.st.s === f) && (!team || x.p.team === team); });
    var val = { war: function (x) { return x.p.war; }, cap: function (x) { return x.p.k.cap; }, worth: function (x) { return x.p.k.val; }, age: function (x) { return x.p.age; } }[s] || function (x) { return x.p.war; };
    var asc = s === "age";
    list.sort(function (a, b) { var x = val(a), y = val(b); if (x == null) return 1; if (y == null) return -1; return asc ? x - y : y - x; });
    var pages = Math.max(1, Math.ceil(list.length / per)); page = Math.min(page, pages - 1);
    var shown = list.slice(page * per, page * per + per);
    var n = function (st) { return all.filter(function (x) { return x.st.s === st; }).length; };
    var h = '<h2 class="sec">' + (yr + 1) + " free agents</h2><p class=\"lede\">Every player whose contract runs out after this season: " + all.length + " of them, " + n("UFA") + " unrestricted and " + n("RFA") +
      " restricted. WAR is this season's rating, and Worth is what that play costs on the open market (" + m(H.money.dpw, 2) + " a win for skaters, " + m(H.money.dpwG, 2) + " for goalies). Click a column to sort.</p>";
    var seg = function (attr, cur, opts) { return '<span class="seg" role="group">' + opts.map(function (x) { return '<button type="button" data-' + attr + '="' + x[0] + '" aria-pressed="' + (cur === x[0]) + '">' + x[1] + "</button>"; }).join("") + "</span>"; };
    h += '<div class="controls"><label>Position' + seg("fg", g, [["", "All"], ["F", "Forwards"], ["D", "Defense"], ["G", "Goalies"]]) + "</label><label>Status" + seg("fs", f, [["", "All"], ["UFA", "UFA"], ["RFA", "RFA"]]) +
      '</label><label>Team<select id="pteam"><option value="">All teams</option>' +
      H.teams.slice().sort(function (a, b) { return a.name < b.name ? -1 : 1; }).map(function (t) { return '<option value="' + t.abbr + '"' + (t.abbr === team ? " selected" : "") + ">" + esc(t.name) + "</option>"; }).join("") + "</select></label></div>";
    var th = function (k, label, cls, tip) { return '<th class="sort' + (s === k ? " on" : "") + (cls ? " " + cls : "") + '" data-s="' + k + '"' + (tip ? ' title="' + tip + '"' : "") + ">" + label + (s === k ? (asc ? " ▴" : " ▾") : "") + "</th>"; };
    if (!shown.length) return h + '<p class="note">No one fits those filters.</p>';
    h += '<div class="div"><table class="t ptab"><thead><tr><th>#</th><th>Player</th><th class="hide-m">Team</th><th>Pos</th>' + th("age", "Age") + "<th>Status</th>" +
      th("cap", "Cap hit", "", "This season's cap hit") + th("war", "WAR") + th("worth", "Worth", "hide-m", "What this season's play costs on the open market") + '<th class="hide-m">Clause</th></tr></thead><tbody>' +
      shown.map(function (x, i) {
        var p = x.p, k = p.k, b = function (key, v) { return s === key ? "<b>" + v + "</b>" : v; };
        return "<tr><td>" + (page * per + i + 1) + "</td><td>" + pname(p) + '</td><td class="hide-m"><a href="#/contracts?t=' + p.team + '" style="display:inline-flex;gap:5px;align-items:center;color:inherit;text-decoration:none">' + logo(TEAMS[p.team], 18) + p.team + "</a></td><td>" +
          posLabel(p) + "</td><td>" + b("age", p.age) + '</td><td title="' + (x.st.est ? "Worked out from his age and contract type" : "From the contract data") + '">' + x.st.s + (x.st.est ? '<span style="color:var(--muted)">*</span>' : "") + "</td><td>" + b("cap", m(k.cap)) + "</td><td>" + b("war", f1(p.war)) +
          '</td><td class="hide-m">' + b("worth", m(k.val)) + '</td><td class="hide-m">' + esc(k.clause || "—") + "</td></tr>";
      }).join("") + "</tbody></table></div>";
    if (pages > 1) h += '<div class="pager">' + (page * per + 1) + "–" + Math.min(list.length, page * per + per) + " of " + list.length +
      ' <button class="btn" data-pg="' + (page - 1) + '"' + (page ? "" : " disabled") + '>Previous</button><button class="btn" data-pg="' + (page + 1) + '"' + (page < pages - 1 ? "" : " disabled") + ">Next</button></div>";
    h += '<p class="note">* Status worked out from age and contract type where the open data doesn\'t list it: 27 or older on June 30 is unrestricted, entry-level deals and younger players are restricted. It can\'t see the seven-seasons rule, so a few veterans under 27 may be unrestricted. Contracts from the open <a href="https://github.com/ehlersio/nhl-contracts" rel="noopener">nhl-contracts</a> dataset.</p>';
    return h;
  }

  // ---------- draft lottery: where the 16 teams most likely to miss the playoffs would pick, and their odds ----------
  // The league's odds for the first draw, fewest points to most. A winner moves up at most 10 spots, so seeds 12 to 16 can't
  // pick first: when one of them wins the draw the first pick stays with seed 1 (18.5% becomes 25.5%).
  var LOTTERY = [18.5, 13.5, 11.5, 9.5, 8.5, 7.5, 6.5, 6.0, 5.0, 3.5, 3.0, 2.5, 2.0, 1.5, 0.5, 0.5];
  function lotteryOrder() {
    var out = H.teams.slice().sort(function (a, b) { return a.odds.po - b.odds.po || a.projPts - b.projPts; }).slice(0, 16);
    out.sort(function (a, b) { return a.projPts - b.projPts || a.rec.pointPctg - b.rec.pointPctg; });
    var spill = LOTTERY.slice(11).reduce(function (x, y) { return x + y; }, 0);
    return out.map(function (t, i) { return { t: t, seed: i + 1, draw: LOTTERY[i], first: i === 0 ? LOTTERY[0] + spill : i < 11 ? LOTTERY[i] : 0 }; });
  }
  function draftView() {
    var rows = lotteryOrder(), yr = +String(H.season).slice(0, 4) + 1, one = function (x) { return x ? x.toFixed(1) + "%" : "—"; };
    var h = '<h2 class="sec">' + yr + ' draft lottery</h2><p class="lede">The 16 teams the model has most likely to miss the playoffs, in the order they would pick if the season ends on its projection, with the league\'s lottery odds for each spot. Through ' + fmtDate(H.asOf) + ".</p>";
    h += '<div class="div"><table class="t"><thead><tr><th>Seed</th><th style="text-align:left">Team</th><th class="hide-m">Record</th><th title="Projected points at the end of the season">Proj pts</th><th title="How often the team misses the playoffs in the simulations">Miss playoffs</th>' +
      '<th class="hide-m" title="How often the team finishes with the fewest points in the league">Finish last</th><th class="hide-m" title="Chance to win the first lottery draw">Win the draw</th><th title="Chance to pick first">No. 1 pick</th></tr></thead><tbody>' +
      rows.map(function (x) {
        var t = x.t;
        return '<tr class="go" data-team="' + t.abbr + '"><td>' + x.seed + '</td><td class="tm">' + logo(t) + '<span class="nm">' + esc(t.common) + '</span></td><td class="hide-m">' + rec(t) + "</td><td>" + f1(t.projPts) + "</td><td>" + pct(1 - t.odds.po) +
          '</td><td class="hide-m">' + (t.odds.last ? pct(t.odds.last) : "—") + '</td><td class="hide-m">' + one(x.draw) + "</td><td><b>" + one(x.first) + "</b></td></tr>";
      }).join("") + "</tbody></table></div>";
    h += '<p class="note">Two draws set the first two picks. A winner moves up 10 spots at most, so only seeds 1 to 11 can pick first, and when a team seeded 12 to 16 wins the first draw the top pick stays with seed 1 (which is why its chance is ' + one(rows[0].first) +
      ", not " + one(rows[0].draw) + "). The odds go with the pick: traded first-round picks aren't tracked here, so a pick may belong to another team. The other 16 picks go by playoff results.</p>";
    return h;
  }

  // ---------- contracts ----------
  function contractsView() {
    if (!H.money) return '<p class="loading">Contract data didn\'t load today.</p>';
    var q = state.q, v = q.v || "cap", M = H.money;
    var h = '<h2 class="sec">Contracts</h2><p class="lede">Every cap hit from the open <a href="https://github.com/ehlersio/nhl-contracts" rel="noopener">nhl-contracts</a> dataset, each team\'s cap sheet, and what every deal is worth: projected WAR each season, aging included, at what teams pay for a win (' +
      m(M.dpw, 2) + " for skaters, " + m(M.dpwG, 2) + " for goalies), against the cap hit.</p>";
    h += '<div class="toolbar"><div class="seg" role="group" aria-label="Contracts view">' + [["cap", "Cap sheets"], ["best", "Best contracts"], ["worst", "Worst contracts"]].map(function (x) {
      return '<button type="button" data-cv="' + x[0] + '" aria-pressed="' + (v === x[0]) + '">' + x[1] + "</button>";
    }).join("") + "</div></div>";
    if (v === "best" || v === "worst") return h + valueBoard(v);
    if (q.t && TEAMS[q.t]) return h + capSheet(TEAMS[q.t]);
    var y1 = H.teams[0].cap.years[1][0];
    h += '<div class="div"><table class="t"><thead><tr><th>Team</th><th>Cap hit</th><th class="hide-m">Dead cap</th><th>Space</th><th class="hide-m">LTIR</th><th title="Committed to players under contract next season">' + slab(y1) + "</th><th class=\"hide-m\">Not public</th></tr></thead><tbody>" +
      H.teams.slice().sort(function (a, b) { return a.cap.space - b.cap.space; }).map(function (t) {
        var c = t.cap;
        return '<tr class="go" data-capteam="' + t.abbr + '"><td class="tm">' + logo(t) + '<span class="nm">' + esc(t.common) + "</span></td><td>" + m(c.hit, 1) + '</td><td class="hide-m">' + (c.dead ? m(c.dead, 1) : "—") +
          '</td><td class="' + (c.space < 0 ? "neg" : "") + '"><b>' + m(c.space, 1) + '</b></td><td class="hide-m">' + (c.ltir.length || "—") + "</td><td>" + m(c.years[1][1] + c.years[1][2], 1) + '</td><td class="hide-m">' + (c.unknown.length || "—") + "</td></tr>";
      }).join("") + "</tbody></table></div>";
    h += '<p class="note">Cap hit is every player on the current roster, injured ones included, plus dead cap (retained salary and buyouts), against the ' + m(H.teams[0].cap.ceiling, 1) + " ceiling. " +
      "Teams over it are usually using long-term injured reserve, which the open data lists but doesn't price, so space here is before any LTIR relief. Entry-level deals with no public figure count at " + m(M.elcEst) + ". Click a team for its sheet.</p>";
    return h;
  }
  function capSheet(t) {
    var c = t.cap, ps = (ROSTER[t.abbr] || []).slice();
    var h = '<div class="thead">' + logo(t, 46) + "<div><h2>" + esc(t.name) + ' cap sheet</h2><div class="meta">2026-27 · ' + ps.length + ' players on the roster</div></div><a class="back" href="#/contracts">All teams</a></div>';
    h += teamSwitch(t, function (x) { return "#/contracts?t=" + x.abbr; });
    h += '<div class="stats"><div class="stat"><b>' + m(c.hit, 1) + '</b><span>Roster cap hit</span></div><div class="stat"><b>' + (c.dead ? m(c.dead, 1) : "$0") + '</b><span>Dead cap</span></div>' +
      '<div class="stat"><b class="' + (c.space < 0 ? "neg" : "") + '">' + m(c.space, 1) + "</b><span>Space under " + m(c.ceiling, 0) + "</span></div>" +
      c.years.slice(1, 4).map(function (y) { return '<div class="stat"><b>' + m(y[1] + y[2], 1) + "</b><span>" + slab(y[0]) + " committed · " + y[4] + " players</span></div>"; }).join("") + "</div>";
    var groups = [["F", "Forwards"], ["D", "Defense"], ["G", "Goalies"]];
    groups.forEach(function (gr) {
      var list = ps.filter(function (p) { return p.grp === gr[0]; }).sort(function (a, b) { return ((b.k || {}).cap || 0) - ((a.k || {}).cap || 0); });
      h += '<h3 class="card-sec">' + gr[1] + '</h3><div class="div"><table class="t"><thead><tr><th>Player</th><th class="hide-m">Age</th><th>Cap hit</th><th>Thru</th><th class="hide-m">Expiry</th><th class="hide-m">Clause</th><th>' + (gr[0] === "G" ? "WAR/58" : "WAR/82") +
        '</th><th class="hide-m" title="What his projected WAR is worth this season">Value</th><th title="Value minus cap hit over the rest of the deal, in real dollars">Surplus</th></tr></thead><tbody>' +
        list.map(function (p) {
          var k = p.k || {};
          return "<tr><td>" + pname(p) + (k.ltir ? ' <span class="tag" title="On long-term injured reserve">LTIR</span>' : "") + '</td><td class="hide-m">' + (p.age || "—") + "</td>" + capCells(p).replace('<td class="hide-m">', "<td>") +
            '<td class="hide-m">' + esc(k.exp || "—") + '</td><td class="hide-m">' + esc(k.clause || "—") + "</td><td>" + tierDot(p) + f1(p.war) + '</td><td class="hide-m">' + m(k.val) + '</td><td class="' + (k.sur > 0 ? "pos" : k.sur < 0 ? "neg" : "") + '"><b>' + msgn(k.sur) + "</b></td></tr>";
        }).join("") + "</tbody></table></div>";
    });
    if (c.deadList.length) h += '<div class="panel"><h3>Dead cap <small>2026-27</small></h3><ul class="games">' + c.deadList.map(function (d) {
      return '<li><span class="d">' + (d[1] === "buyout" ? "Buyout" : "Retained") + "</span><span></span><span>" + esc(d[0]) + (d[3] ? " (with " + esc(d[3]) + ")" : "") + "</span><b>" + m(d[2]) + "</b></li>";
    }).join("") + "</ul></div>";
    var notes = [];
    if (c.ltir.length) notes.push("On long-term injured reserve: " + c.ltir.map(function (x) { var p = PLAYERS[x[0]]; return esc(p ? p.name : "") + (x[1] ? " (" + m(x[1]) + " relief stated)" : ""); }).join(", ") + ". The relief a team really gets depends on its space when he was placed, so it isn't taken off above.");
    if (c.unknown.length) notes.push("No public figure for " + c.unknown.map(function (i) { return esc(PLAYERS[i].name); }).join(", ") + ", so they're left out of the totals.");
    if (c.est.length) notes.push("Entry-level deals with no public figure, counted at " + m(H.money.elcEst) + ": " + c.est.map(function (i) { return esc(PLAYERS[i].name); }).join(", ") + ".");
    if (notes.length) h += '<p class="note">' + notes.join(" ") + "</p>";
    return h;
  }
  function valueBoard(v) {
    var g = state.q.g || "", page = +(state.q.p || 0), per = 50;
    var list = H.players.filter(function (p) { return p.k && p.k.sur != null && (!g || p.grp === g); });
    list.sort(function (a, b) { return v === "best" ? b.k.sur - a.k.sur : a.k.sur - b.k.sur; });
    var pages = Math.max(1, Math.ceil(list.length / per)); page = Math.min(page, pages - 1);
    var h = '<div class="controls"><label>Position<span class="seg" role="group">' + [["", "All"], ["F", "Forwards"], ["D", "Defense"], ["G", "Goalies"]].map(function (x) {
      return '<button type="button" data-kg="' + x[0] + '" aria-pressed="' + (g === x[0]) + '">' + x[1] + "</button>";
    }).join("") + "</span></label></div>";
    h += '<div class="div"><table class="t ptab"><thead><tr><th>#</th><th>Player</th><th class="hide-m">Team</th><th class="hide-m">Age</th><th>Cap hit</th><th class="hide-m">Thru</th><th>WAR</th><th class="hide-m">Value now</th><th>Surplus</th></tr></thead><tbody>' +
      list.slice(page * per, page * per + per).map(function (p, i) {
        var k = p.k;
        return "<tr><td>" + (page * per + i + 1) + "</td><td>" + pname(p) + '</td><td class="hide-m">' + logo(TEAMS[p.team], 18) + " " + p.team + '</td><td class="hide-m">' + (p.age || "—") + "</td><td>" + m(k.cap) + '</td><td class="hide-m">' + slab(k.end) +
          "</td><td>" + tierDot(p) + f1(p.war) + '</td><td class="hide-m">' + m(k.val) + '</td><td class="' + (k.sur >= 0 ? "pos" : "neg") + '"><b>' + msgn(k.sur) + "</b></td></tr>";
      }).join("") + "</tbody></table></div>";
    if (pages > 1) h += '<div class="pager">' + (page * per + 1) + "–" + Math.min(list.length, page * per + per) + " of " + list.length +
      ' <button class="btn" data-pg="' + (page - 1) + '"' + (page ? "" : " disabled") + '>Previous</button><button class="btn" data-pg="' + (page + 1) + '"' + (page < pages - 1 ? "" : " disabled") + ">Next</button></div>";
    h += '<p class="note">Surplus adds up value minus cap hit for every season left on the deal (up to six), in real dollars with no discounting. Value is the league minimum plus projected WAR at the price of a win, which rises with the cap. Click a player for the year by year.</p>';
    return h;
  }
  function avgUse(ids, k) { var s = 0, n = 0; ids.forEach(function (i) { var p = PLAYERS[i]; if (p && p.use) { s += p.use[k]; n++; } }); return n ? s / n : 0; }
  function shortDate(s) { var d = new Date(s + "T12:00:00"); return d.toLocaleDateString("en-US", { month: "short", day: "numeric" }); }
  function compbar(label, v, mx, d) {
    var w = Math.min(50, Math.abs(v) / mx * 50);
    return '<div class="compbar"><span>' + label + '</span><span class="track"><i></i><b style="' + (v >= 0 ? "left:50%" : "right:50%") + ";width:" + w.toFixed(1) + "%;background:" + (v >= 0 ? "var(--up)" : "var(--down)") + '"></b></span><span class="v">' + sgn(v, d == null ? 1 : d) + "</span></div>";
  }

  // ---------- players ----------
  var SK_COLS = [
    ["war", "WAR/82", "Wins above replacement over 82 games at his ice time"], ["gar_now", "This season", "Goals above replacement so far this season, before any regression"],
    ["evo", "EV off", "Even-strength offense, goals above average over 82"], ["evd", "EV def", "Even-strength defense"], ["ppo", "PP", "Power play"], ["pkd", "PK", "Penalty kill"],
    ["fin", "Finish", "Finishing: goals over his own expected goals, mostly regressed away"], ["pen", "Pen", "Penalties drawn minus taken"]
  ];
  function playersView() {
    var q = state.q, g = q.g || "F", team = q.t || "", s = q.s || "war", find = (q.q || "").toLowerCase(), page = +(q.p || 0), per = 50;
    var list = H.players.filter(function (p) { return p.grp === g && (!team || p.team === team) && (!find || p.name.toLowerCase().indexOf(find) >= 0); });
    function val(p) {
      if (s === "war") return p.war; if (s === "gar_now") return p.gar_now == null ? -99 : p.gar_now;
      if (s === "age") return -(p.age || 0); if (s === "gsax60") return p.gsax60;
      if (s.indexOf("e:") === 0) { var ex = EDGE && (g === "G" ? EDGE.g : EDGE.sk)[p.id], em = ex && ex[s.slice(2)]; return em ? em[0] : -1e9; }
      return p.comp ? p.comp[s] : 0;
    }
    list.sort(function (a, b) { return val(b) - val(a); });
    var pages = Math.max(1, Math.ceil(list.length / per)); page = Math.min(page, pages - 1);
    var shown = list.slice(page * per, page * per + per);
    var h = '<h2 class="sec">Player ratings</h2><p class="lede">Wins above replacement for every skater and goalie on an NHL roster, from three seasons of MoneyPuck\'s expected goals, weighted toward this one. ' +
      "A replacement player is the kind of skater or goalie a team can call up or claim for nothing. Click anyone for the breakdown.</p>";
    h += '<div class="controls"><label>Position<span class="seg" role="group">' + [["F", "Forwards"], ["D", "Defense"], ["G", "Goalies"]].map(function (x) {
      return '<button type="button" data-g="' + x[0] + '" aria-pressed="' + (g === x[0]) + '">' + x[1] + "</button>";
    }).join("") + '</span></label><label>Team<select id="pteam"><option value="">All teams</option>' +
      H.teams.slice().sort(function (a, b) { return a.name < b.name ? -1 : 1; }).map(function (t) { return '<option value="' + t.abbr + '"' + (t.abbr === team ? " selected" : "") + ">" + esc(t.name) + "</option>"; }).join("") +
      '</select></label><label>Find<input type="search" id="pfind" placeholder="Player name" value="' + esc(q.q || "") + '"></label></div>';
    var cols = g === "G" ? [["war", "WAR/58", "Wins above replacement over 58 starts"], ["gsax60", "GSAx/60", "Goals saved above expected a 60 minutes, regressed: the talent estimate"], ["gar_now", "This season", "Goals above replacement so far this season"]] : SK_COLS;
    // NHL Edge beside the rating, shaded by the league's percentile (loads after the page)
    var ecols = g === "G" ? [["e:high.savePctg", "HD Sv%", "NHL Edge: save % on shots from the slot and crease this season", "v"]] : [["e:speedMax", "Top speed", "NHL Edge: fastest skating speed this season, mph", "s"], ["e:sog.high.shots", "HD shots", "NHL Edge: shots on goal from the slot and crease this season", "n"]];
    if (!EDGE) loadEdge();
    cols = cols.concat(ecols);
    h += '<div class="div"><table class="t ptab"><thead><tr><th>#</th><th>Player</th><th class="hide-m">Team</th><th>Pos</th><th class="hide-m">Age</th><th class="hide-m">Tier</th>' +
      cols.map(function (c, i) { return '<th class="sort' + (s === c[0] ? " on" : "") + (i > 0 ? " hide-m" : "") + '" data-s="' + c[0] + '" title="' + esc(c[2]) + '">' + c[1] + (s === c[0] ? " ▾" : "") + "</th>"; }).join("") + "</tr></thead><tbody>" +
      shown.map(function (p, i) {
        var t = TEAMS[p.team];
        var cells = g === "G" ? ["<b>" + f1(p.war) + "</b>", sgn(p.gsax60, 2), p.gar_now == null ? "—" : sgn(p.gar_now)]
          : ["<b>" + f1(p.war) + "</b>", p.gar_now == null ? "—" : sgn(p.gar_now), sgn(p.comp.evo), sgn(p.comp.evd), sgn(p.comp.ppo), sgn(p.comp.pkd), sgn(p.comp.fin), sgn(p.comp.pen)];
        var ex = EDGE && (g === "G" ? EDGE.g : EDGE.sk)[p.id];
        ecols.forEach(function (c) { var m = ex && ex[c[0].slice(2)]; cells.push(m ? { ec: m[1], v: edgeFmt(m[0], c[3]) } : EDGE ? "—" : "…"); });
        return "<tr><td>" + (page * per + i + 1) + "</td><td>" + pname(p) + '</td><td class="hide-m"><a href="#/team/' + p.team + '" style="display:inline-flex;gap:5px;align-items:center;color:inherit;text-decoration:none">' + logo(t, 18) + p.team + "</a></td><td>" + posLabel(p) +
          '</td><td class="hide-m">' + (p.age || "—") + '</td><td class="hide-m">' + tierDot(p) + esc(tier(p).label) + "</td>" + cells.map(function (c, j) { return c && c.ec != null ? '<td class="ec hide-m" style="background:' + edgeBg(c.ec) + ";color:" + edgeInk(c.ec) + '" title="' + ord(c.ec) + ' percentile">' + c.v + "</td>" : "<td" + (j > 0 ? ' class="hide-m"' : "") + ">" + c + "</td>"; }).join("") + "</tr>";
      }).join("") + "</tbody></table></div>";
    if (pages > 1) h += '<div class="pager">' + (page * per + 1) + "–" + Math.min(list.length, page * per + per) + " of " + list.length +
      ' <button class="btn" data-pg="' + (page - 1) + '"' + (page ? "" : " disabled") + '>Previous</button><button class="btn" data-pg="' + (page + 1) + '"' + (page < pages - 1 ? "" : " disabled") + ">Next</button></div>";
    h += '<p class="note">Component columns are goals above an average player over 82 games at his ice time; WAR counts from replacement level, so it also credits playing a lot. About ' + H.params.goalsPerWin + " goals make a win.</p>";
    return h;
  }

  // ---------- player card ----------
  // the player card, on the shared frame (assets/pcard.js): Overview (the rating), Stats, Tracking (NHL EDGE), Contract
  function openCard(id) {
    var p = PLAYERS[id];
    if (!p) return;
    var PC = window.PCard, t = TEAMS[p.team], tr = tier(p), G = p.grp === "G";
    var ht = p.ht ? Math.floor(p.ht / 12) + "'" + (p.ht % 12) + '"' : "";
    var ov = (G ? goalieRating(p) : skaterRating(p));
    var ng = null;
    if (window.Tonight) {
      if (Tonight.ready()) { var cfg = tonightCfg(); ng = Tonight.next(cfg, function (ab, n) { return cfg.team(ab, n).code; }, p.team); }
      else Tonight.load().then(function () { if (card.open && card.dataset.pid === String(id) && Tonight.ready()) openCard(id); });
    }
    if (ng) ov += PC.sec(ng.today ? "Tonight" : "Next game") + PC.line(ng);
    if (window.GameLog) ov += GameLog.slot({ league: "nhl", name: p.name }); // found by name: the hub keeps NHL ids, not ESPN's
    var head = [{ v: f1(p.war), l: G ? "WAR / 58 starts" : "WAR / 82" }, { v: ord(p.rank), l: "Among " + (G ? "goalies" : p.grp === "D" ? "defensemen" : "forwards") }, { v: p.gar_now == null ? null : sgn(p.gar_now), l: "GAR this season" }, p.k && p.k.cap ? { v: m(p.k.cap), l: "Cap hit" } : null];
    card.dataset.pid = String(id);
    cardBody.innerHTML = PC.html({ face: hs(p, 60), name: p.name, color: "var(--ink)", team: t ? '<a href="#/team/' + esc(p.team) + '">' + logo(t, 18) + " " + esc(t.common || t.name) + "</a>" : esc(p.team),
      meta: [posLabel(p), p.num ? "#" + p.num : "", p.age ? "Age " + p.age : "", p.shoots ? (G ? "Catches " : "Shoots ") + p.shoots : "", ht ? ht + (p.wt ? ", " + p.wt + " lb" : "") : "", p.country || ""],
      chips: [[tr.label, "tag"]], head: head,
      tabs: [{ id: "ov", label: "Overview", html: ov }, { id: "st", label: "Stats", html: G ? goalieStats(p) : skaterStats(p) }, { id: "tr", label: "Tracking", html: edgePane(p) }, p.k ? { id: "ct", label: "Contract", html: dealTab(p) } : null],
      foot: t ? '<div class="pc-acts"><a href="#/team/' + esc(p.team) + '">' + esc(t.common || t.name) + " page</a></div>" : "",
      fantasy: { sport: "nhl", id: p.id }, follow: { sport: "nhl-p", id: p.id, name: p.name, info: { t: t ? t.common || t.name : p.team, href: "/nhl/?card=" + encodeURIComponent(p.id) } } });
    if (!card.open) card.showModal();
    if (!EDGE) loadEdge().then(function () { var pn = card.querySelector('[data-pane="tr"]'); if (pn && PLAYERS[id] === p) pn.innerHTML = edgePane(p); });
  }
  function dealTab(p) {
    var k = p.k;
    if (k.est === "unknown") return '<p class="note">The open contract data has no public figure for his deal yet.</p>';
    var head = '<div class="kv"><div><b>' + m(k.cap) + (k.est ? " est." : "") + "</b><span>2026-27 cap hit</span></div><div><b>" + (k.end ? slab(k.end) : "—") + "</b><span>Signed through" + (k.exp ? " · then " + esc(k.exp) : "") + "</span></div>" +
      '<div><b class="' + (k.sur > 0 ? "pos" : k.sur < 0 ? "neg" : "") + '">' + msgn(k.sur) + "</b><span>Surplus, rest of deal</span></div></div>";
    if (k.est) return head + '<p class="note">An entry-level deal with no public figure, so this uses a typical ' + m(H.money.elcEst) + " cap hit and doesn't add up a surplus.</p>";
    var rows = k.years.map(function (r) {
      var sur = r[1] == null ? null : r[6] - r[1];
      return "<tr><td>" + slab(r[0]) + '</td><td class="hide-m">' + (p.age ? p.age + (r[0] - 2026) : "—") + "</td><td>" + f1(r[5]) + "</td><td>" + m(r[6]) + "</td><td>" + m(r[1]) + (r[7] ? '<sup title="After salary retained by another team">ret</sup>' : "") +
        '</td><td class="' + (sur > 0 ? "pos" : sur < 0 ? "neg" : "") + '"><b>' + msgn(sur) + '</b></td><td class="hide-m">' + esc(r[4] || "") + "</td></tr>";
    }).join("");
    return head + '<table class="t"><thead><tr><th>Season</th><th class="hide-m">Age</th><th>Proj. WAR</th><th>Value</th><th>Cap hit</th><th>Surplus</th><th class="hide-m">Clause</th></tr></thead><tbody>' + rows + "</tbody></table>" +
      '<p class="note">' + (k.type ? esc(k.type === "ELC" ? "Entry-level" : k.type === "extension" ? "Extension" : "Contract") + (k.signed ? " signed " + esc(k.signed) : "") + (k.term ? ", " + k.term + " years" : "") + (k.total ? ", " + m(k.total, 1) + " total" : "") + ". " : "") +
      "WAR fades or grows with age each season; value is the league minimum plus WAR at " + m(G_or_S(p), 2) + " a win, rising with the cap.</p>";
  }
  function G_or_S(p) { return p.grp === "G" ? H.money.dpwG : H.money.dpw; }
  function skaterRating(p) {
    var C = p.comp, parts = [["evo", "EV offense"], ["evd", "EV defense"], ["ppo", "Power play"], ["pkd", "Penalty kill"], ["fin", "Finishing"], ["pen", "Penalties"], ["fo", "Faceoffs"]];
    var mx = Math.max.apply(null, parts.map(function (x) { return Math.abs(C[x[0]]); }).concat([3]));
    var avg = parts.reduce(function (s, x) { return s + C[x[0]]; }, 0);
    var u = p.use;
    return '<p class="tldr">Goals above an average ' + (p.grp === "D" ? "defenseman" : "forward") + " over 82 games at his ice time (" + toi(u.all) + " a game: " + toi(u.ev) + " at 5-on-5, " +
      toi(u.pp) + " on the power play, " + toi(u.pk) + " killing penalties).</p>" +
      parts.map(function (x) { return compbar(x[1], C[x[0]], mx); }).join("") +
      '<p class="note" style="margin-top:10px">Total ' + sgn(avg) + " goals above average. A replacement " + (p.grp === "D" ? "defenseman" : "forward") + " at the same minutes would be " +
      sgn(H.repl[p.grp] * u.all / 60 * 82) + ", so he's " + sgn(p.gar) + " goals above replacement, or " + f1(p.war) + " wins.</p>";
  }
  function goalieRating(p) {
    var s = p.seasons || [], tot = s.reduce(function (a, x) { return a + x.gsax; }, 0);
    return '<p class="tldr">Goals saved above expected: the expected goals on every shot he faced, from MoneyPuck\'s shot model, minus the goals he let in. It swings a lot from year to year, so the rating pulls hard toward a below-average goalie until he has a big sample.</p>' +
      '<div class="kv"><div><b>' + sgn(p.gsax60, 2) + "</b><span>GSAx a 60, rated</span></div><div><b>" + sgn(tot) + "</b><span>GSAx, last 3 seasons</span></div><div><b>" + sgn(H.repl.G, 2) + "</b><span>Replacement a 60</span></div></div>" +
      '<p class="note">Rated ' + sgn(p.gsax60, 2) + " against average and " + sgn(p.gar60, 2) + " against replacement every 60 minutes: over 58 starts that's " + f1(p.war) + " wins.</p>";
  }
  function yr(y) { return y + "-" + String(y + 1).slice(2); }
  function skaterStats(p) {
    var s = p.seasons || [];
    var n = p.now;
    var h = '<table class="t"><thead><tr><th>Season</th><th>Team</th><th>GP</th><th>G</th><th>A</th><th>P</th><th class="hide-m">TOI</th><th class="hide-m">ixG</th><th class="hide-m">SOG</th><th title="Share of 5-on-5 expected goals with him on the ice">xG%</th><th class="hide-m">Hits</th><th class="hide-m">Blk</th></tr></thead><tbody>' +
      s.map(function (x) { return "<tr><td>" + yr(x.yr) + "</td><td>" + x.team + "</td><td>" + x.gp + "</td><td>" + x.g + "</td><td>" + x.a + "</td><td><b>" + x.pts + '</b></td><td class="hide-m">' + toi(x.toi) + '</td><td class="hide-m">' + f1(x.ixg) + '</td><td class="hide-m">' + x.sog + "</td><td>" + (x.xgp == null ? "—" : (x.xgp * 100).toFixed(1) + "%") + '</td><td class="hide-m">' + x.hits + '</td><td class="hide-m">' + x.blk + "</td></tr>"; }).join("") +
      "</tbody></table>";
    if (n && n.gp) h += '<p class="note">This season from the NHL: ' + n.gp + " GP, " + n.g + " G, " + n.a + " A, " + (n.pm > 0 ? "+" : "") + n.pm + ", " + n.ppg + " power-play goals, " + n.sog + " shots" + (n.fo ? ", " + (n.fo * 100).toFixed(1) + "% on faceoffs" : "") + ".</p>";
    if (!s.length) h = '<p class="note">No NHL games in the last three seasons.</p>';
    return h;
  }
  function goalieStats(p) {
    var s = p.seasons || [];
    if (!s.length) return '<p class="note">No NHL games in the last three seasons.</p>';
    return '<table class="t"><thead><tr><th>Season</th><th>Team</th><th>GP</th><th>Shots</th><th>GA</th><th>Sv%</th><th class="hide-m">xGA</th><th>GSAx</th></tr></thead><tbody>' +
      s.map(function (x) { return "<tr><td>" + yr(x.yr) + "</td><td>" + x.team + "</td><td>" + x.gp + "</td><td>" + x.sa + "</td><td>" + x.ga + "</td><td>" + (x.sv == null ? "—" : x.sv.toFixed(3).replace(/^0/, "")) + '</td><td class="hide-m">' + f1(x.xga) + "</td><td><b>" + sgn(x.gsax) + "</b></td></tr>"; }).join("") + "</tbody></table>";
  }

  // ---------- how it works ----------
  function methodView() {
    var P = H.params;
    return '<div class="method"><h2 class="sec">How it works</h2>' +
      "<h3>Where the numbers come from</h3><p>Standings, rosters, this season's box-score stats and the schedule come from the NHL's own stats API. Everything built on expected goals comes from " +
      '<a href="https://moneypuck.com" rel="noopener">MoneyPuck.com</a>\'s public season files: on-ice and individual expected goals for every skater, every goalie\'s shots faced, team totals and line combinations, for this season and the two before it. ' +
      "MoneyPuck's expected goals give every shot a chance of going in from where and how it was taken. The hub updates daily.</p>" +
      "<h3>Player ratings</h3><p>Each skater is rated in goals a 60 minutes against an average player, in parts:</p><ul>" +
      "<li><b>Even-strength offense.</b> Mostly what he creates himself at 5-on-5: the expected goals of his own shots plus half a goal for every primary assist and a little for secondary ones, against the average at his position. On top of that, a small share of the expected goals for while he's on the ice, measured against the league and against his own team when he's on the bench.</li>" +
      "<li><b>Even-strength defense.</b> Expected goals against while he's on the ice, the same two ways (against the league, and against his team without him). He gets " + Math.round(P.credit.league * 100) + "% and " + Math.round(P.credit.rel * 100) + "% of those differences, since four teammates share the ice with him.</li>" +
      "<li><b>How the weights were set.</b> Rate every player on 2024-25 alone, price 2025-26's lineups at those ratings, and compare with what the teams actually did. These weights predicted goal differential best (a correlation of 0.58), and the predicted differentials matched the real ones one for one in size.</li>" +
      "<li><b>Power play and penalty kill.</b> On-ice expected goals for at 5-on-4 and against at 4-on-5, against the league.</li>" +
      "<li><b>Finishing.</b> Goals over his own expected goals. Most of this is luck from year to year, so it's pulled hard toward zero.</li>" +
      "<li><b>Penalties and faceoffs.</b> Penalties drawn minus taken at " + P.penValue + " goals each (what a power play is worth), and faceoffs won minus lost at " + P.foValue + " goals each.</li></ul>" +
      "<p>The three seasons are blended by minutes, with this season counting fully, last season " + Math.round(P.seasonW["1"] * 100) + "% and the one before " + Math.round(P.seasonW["2"] * 100) + "%. " +
      "Every part is then pulled toward a slightly below-average player, as if he'd also played " + P.prior.ev + " average minutes at even strength (fewer for special teams). A player with a short track record stays close to that until he earns his way off it.</p>" +
      "<p><b>Goalies</b> are rated on goals saved above expected (the expected goals of every shot faced, minus goals allowed) for each unblocked shot, measured against the league's own rate, and pulled toward below average as if he'd faced another " + P.prior.g.toLocaleString() + " shots, because save results swing so much.</p>" +
      "<p><b>Wins above replacement.</b> A replacement player is the kind a team can call up or claim off waivers: the average of the skaters just outside the league's regulars (past the 416th forward and 224th defenseman by ice time), and the goalies just past the top 64. " +
      "Today that's " + sgn(H.repl.F, 2) + " goals a 60 for forwards, " + sgn(H.repl.D, 2) + " for defensemen and " + sgn(H.repl.G, 2) + " for goalies. Goals over that, at his ice time over 82 games (58 starts for goalies), divided by " + P.goalsPerWin + " goals a win, is his WAR. " +
      "\"This season\" is the same arithmetic on this season's games only, with nothing pulled toward average.</p>" +
      "<h3>Team strength</h3><p>Two reads on each team, in goals a game against an average team. The roster: the ratings of its top twelve forwards and six defensemen by ice time, plus its goalies weighted by their expected share of the starts. " +
      "The results: this season's expected-goal differential a game (adjusted for score and home ice), plus 30% of the real goal differential's difference from it, since some finishing and goaltending is real. " +
      "Early on the roster read carries most of the weight; it counts like " + P.teamK + " games, so after " + P.teamK + " games the two count equally.</p>" +
      "<h3>The season, " + H.sims.toLocaleString() + " times</h3><p>Every game left is played out with each team's goals drawn from a Poisson distribution around " + P.regGoals + " in regulation, shifted by the gap in strength and " + P.homeEdge + " goals for home ice. " +
      "Ties go to overtime and the shootout, which lean slightly toward the better team, and the loser gets a point. Standings break ties on points, then regulation wins, then regulation and overtime wins, then wins. " +
      "The top three in each division and two wild cards per conference make the playoffs, in the NHL's bracket (the better division winner draws the second wild card), and every series is played game by game, 2-2-1-1-1, with home ice to the team that finished higher.</p>" +
      "<h3>Lines and pairings</h3><p>Each team's most-used 5-on-5 forward trios and defense pairs this season from MoneyPuck's line data, keeping only players still on the roster and never using a player twice. They show who has played together, not tonight's lineup, so a new trade or an injury won't show up until the new combination has logged minutes.</p>" +
      (H.money ? "<h3>Contracts and value</h3><p>Cap hits, year-by-year structure, clauses, retained salary, buyouts and long-term injured reserve come from the open <a href=\"https://github.com/ehlersio/nhl-contracts\" rel=\"noopener\">nhl-contracts</a> dataset (public domain, CC0). It traces every figure to the public document it came from: club releases and NHL.com stories, ESPN's transaction wire, PuckPedia's public posts and archived CapFriendly pages. A few deals have no public figure; entry-level ones count at " + m(H.money.elcEst) + " and the rest are left out and named. " +
        "A deal's value each season is the league minimum (" + m(H.money.minSalary) + ") plus his projected WAR at the price of a win. That price comes from the market itself: what teams pay veterans 25 and older above the minimum, divided by the WAR they're projected for. Skaters and goalies are priced apart (" + m(H.money.dpw, 2) + " and " + m(H.money.dpwG, 2) + " a win this season), since teams pay less for a goalie's win. " +
        "WAR grows a little each year into the mid-20s and fades from the late 20s, and the price of a win rises with the cap (" + m(H.money.caps["2027-28"], 1) + " next season, then about " + Math.round(H.money.capGrowth * 100) + "% a year). Surplus is value minus cap hit added up over the rest of the deal, up to six seasons, in real dollars.</p>" : "") +
      "<h3>What it doesn't know</h3><ul><li>Injuries: an injured player still counts if he's on the roster, and a call-up counts at his own (usually small) sample.</li><li>Cap space after long-term injured reserve relief, which depends on when each player was placed.</li><li>Quality of competition and teammates beyond the on-ice/off-ice comparison, so a fourth-liner sheltered from top lines can look a little better than he is.</li></ul>" +
      '<p class="note">Expected goals and line data from <a href="https://moneypuck.com" rel="noopener">MoneyPuck.com</a>; contracts from <a href="https://github.com/ehlersio/nhl-contracts" rel="noopener">nhl-contracts</a>; standings, rosters and stats from the NHL. Built ' + esc(H.built.slice(0, 10)) + ".</p></div>";
  }

  // ---------- NHL Edge ----------
  // nhl/data/edge.json from tools/nhl_edge.py: each player's Edge numbers as {metric: [value, percentile]}, sk for
  // skaters and g for goalies, with league averages in avg. The NHL's percentiles already run good-is-high (less time
  // in the defensive zone ranks higher), so they shade as they come
  var EDGE = null, edgeWait = null;
  function loadEdge() {
    if (!edgeWait) edgeWait = fetch("data/edge.json?d=" + new Date().toISOString().slice(0, 10)).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
      .then(function (j) { EDGE = j || { sk: {}, g: {}, avg: { sk: {}, g: {} }, none: true }; if (state.route === "edge" || state.route === "players" || state.route === "team") render(); return EDGE; });
    return edgeWait;
  }
  // [key, column, format, tooltip]; format: s speed (mph), n count, d distance (miles), p share, v save %
  var EDGE_SK = [["speedMax", "Top speed", "s", "Fastest skating speed this season, mph"], ["burstsOver20", "20+ mph bursts", "n", "Times he topped 20 mph"], ["topShotSpeed", "Hardest shot", "s", "Hardest shot this season, mph"],
    ["totalDistanceSkated", "Distance", "d", "Miles skated this season"], ["distanceMaxGame", "Most in a game", "d", "Most miles skated in one game"], ["offensiveZonePctg", "O-zone time", "p", "Share of his ice time in the offensive zone"],
    ["defensiveZonePctg", "D-zone time", "p", "Share of his ice time in the defensive zone (less ranks higher)"], ["sog.high.shots", "High-danger shots", "n", "Shots on goal from the slot and crease"], ["sog.high.shootingPctg", "High-danger Sh%", "p"], ["sog.all.shootingPctg", "Sh%", "p", "Shooting percentage, all shots"]];
  var EDGE_G = [["all.savePctg", "Sv%", "v"], ["high.savePctg", "High-danger Sv%", "v", "Save % on shots from the slot and crease"], ["mid.savePctg", "Mid-range Sv%", "v"], ["long.savePctg", "Long-range Sv%", "v"],
    ["goalsAgainstAvg", "GAA", "g", "Goals against a game (lower ranks higher)"], ["gamesAbove900", ".900+ games", "p", "Share of his games with a .900 save % or better"], ["goalDifferentialPer60", "Goal diff / 60", "g", "Team goal differential a 60 minutes with him in net"], ["goalSupportAvg", "Goal support", "g", "Goals his team scores for him a game"], ["pointPctg", "Points %", "p", "Share of available standings points in his starts"]];
  // a percentile cell: the scale's color tinted 35% toward white, under ink text, which keeps every cell over 4.5:1
  // (full-strength mid reds and blues failed with white and with ink)
  function edgeBg(v) {
    var m = /rgb\((\d+),(\d+),(\d+)\)/.exec(edgeColor(v)); if (!m) return "transparent";
    return "rgb(" + [m[1], m[2], m[3]].map(function (x) { return Math.round(+x + (255 - x) * 0.35); }).join(",") + ")";
  }
  function edgeInk() { return "#002244"; }
  function edgeColor(v) {
    if (v == null) return "transparent";
    var t = Math.max(0, Math.min(100, v)) / 100, mx = function (a, b, k) { return Math.round(a + (b - a) * k); };
    var c = t < 0.5 ? [mx(54, 222, t * 2), mx(97, 222, t * 2), mx(173, 222, t * 2)] : [mx(222, 210, (t - 0.5) * 2), mx(222, 45, (t - 0.5) * 2), mx(222, 73, (t - 0.5) * 2)];
    return "rgb(" + c.join(",") + ")";
  }
  function edgeFmt(v, f) {
    if (v == null) return "—";
    if (f === "s") return v.toFixed(1);
    if (f === "d") return v.toFixed(1);
    if (f === "p") return (v * 100).toFixed(1) + "%";
    if (f === "v") return v.toFixed(3).replace(/^0/, "");
    if (f === "g") return v.toFixed(2);
    return String(Math.round(v));
  }
  function edgeView() {
    if (!EDGE) { loadEdge(); return '<p class="loading">Loading NHL Edge…</p>'; }
    var q = state.q, g = /^(F|D|G)$/.test(q.g) ? q.g : "F", team = q.t || "", find = (q.q || "").toLowerCase(), G = g === "G", cols = G ? EDGE_G : EDGE_SK, src = G ? EDGE.g : EDGE.sk;
    var s = cols.some(function (c) { return c[0] === q.s; }) ? q.s : G ? "high.savePctg" : "speedMax";
    var minGp = G ? 5 : 5;
    var list = H.players.filter(function (p) { return p.grp === g && src[p.id] && (!team || p.team === team) && (!find || p.name.toLowerCase().indexOf(find) >= 0) && (find || (p.now && p.now.gp >= minGp)); });
    var val = function (p) { var e = src[p.id][s]; return e ? e[1] : -1; };  // sort on the percentile, so lower-is-better stats sort right
    list.sort(function (a, b) { return val(b) - val(a) || ((src[b.id][s] || [0])[0] - (src[a.id][s] || [0])[0]); });
    var h = '<h2 class="sec">Edge tracking</h2><p class="lede">The NHL\'s own tracking: sensors in the puck and in every player\'s sweater record skating speed, shot speed, distance and where the puck is. Shaded cells are the league\'s percentiles' + (G ? " among goalies" : " among skaters") + ": red is good, blue is bad. Click a column to sort, a player for his card.</p>";
    h += '<div class="controls"><label>Position<span class="seg" role="group">' + [["F", "Forwards"], ["D", "Defense"], ["G", "Goalies"]].map(function (x) {
      return '<button type="button" data-g="' + x[0] + '" aria-pressed="' + (g === x[0]) + '">' + x[1] + "</button>";
    }).join("") + '</span></label><label>Team<select id="pteam"><option value="">All teams</option>' +
      H.teams.slice().sort(function (a, b) { return a.name < b.name ? -1 : 1; }).map(function (t) { return '<option value="' + t.abbr + '"' + (t.abbr === team ? " selected" : "") + ">" + esc(t.name) + "</option>"; }).join("") +
      '</select></label><label>Find<input type="search" id="pfind" placeholder="Player name" value="' + esc(q.q || "") + '"></label></div>';
    h += '<div class="div"><div class="scroll-x"><table class="t ptab edge trkt"><thead><tr><th class="hm">#</th><th class="stk">Player</th><th class="hide-m">Team</th>' +
      cols.map(function (c) { return '<th class="sort' + (s === c[0] ? " on" : "") + '" data-s="' + c[0] + '"' + (c[3] ? ' title="' + esc(c[3]) + '"' : "") + ">" + c[1] + (s === c[0] ? " ▾" : "") + "</th>"; }).join("") + "</tr></thead><tbody>" +
      list.slice(0, 150).map(function (p, i) {
        var e = src[p.id];
        return '<tr><td class="hm">' + (i + 1) + '</td><td class="stk">' + pname(p) + '</td><td class="hide-m">' + logo(TEAMS[p.team], 18) + " " + p.team + "</td>" +
          cols.map(function (c) { var x = e[c[0]]; return x ? '<td class="ec" style="background:' + edgeBg(x[1]) + ";color:" + edgeInk(x[1]) + '" title="' + ord(x[1]) + ' percentile">' + edgeFmt(x[0], c[2]) + "</td>" : "<td>—</td>"; }).join("") + "</tr>";
      }).join("") + "</tbody></table></div></div>";
    h += '<p class="note">' + list.length + (G ? " goalies" : " skaters") + (find ? "" : " with " + minGp + "+ games") + ", top 150 shown. From <a href=\"https://edge.nhl.com/\" rel=\"noopener\">NHL Edge</a>, pulled " + esc((EDGE.pulled || "").slice(0, 10)) + ". Speeds in mph, distance in miles.</p>";
    return h;
  }
  // the team's skaters and goalies in NHL Edge, shaded by the league's percentiles
  function teamEdge(t) {
    if (!EDGE) { loadEdge(); return '<h3 class="sec2">NHL Edge</h3><p class="loading">Loading tracking…</p>'; }
    var ros = (ROSTER[t.abbr] || []).slice();
    var row = function (p, cols, src) {
      var e = src[p.id];
      return "<tr><td>" + pname(p) + "</td>" + cols.map(function (c) { var x = e && e[c[0]]; return x ? '<td class="ec" style="background:' + edgeBg(x[1]) + ";color:" + edgeInk(x[1]) + '" title="' + ord(x[1]) + ' percentile">' + edgeFmt(x[0], c[2]) + "</td>" : "<td>—</td>"; }).join("") + "</tr>";
    };
    var sk = ros.filter(function (p) { return p.grp !== "G" && EDGE.sk[p.id]; }).sort(function (a, b) { return b.war - a.war; });
    var gs = ros.filter(function (p) { return p.grp === "G" && EDGE.g[p.id]; }).sort(function (a, b) { return b.war - a.war; });
    if (!sk.length && !gs.length) return "";
    var h = '<h3 class="sec2">NHL Edge tracking</h3><p class="note">This season\'s puck and player tracking, shaded by the league\'s percentiles: red is good, blue is bad. <a href="#/edge">League leaderboards</a>.</p>';
    if (sk.length) h += '<div class="div"><div class="scroll-x"><table class="t edge trkt"><thead><tr><th>Skater</th>' + EDGE_SK.map(function (c) { return "<th" + (c[3] ? ' title="' + esc(c[3]) + '"' : "") + ">" + c[1] + "</th>"; }).join("") + "</tr></thead><tbody>" + sk.map(function (p) { return row(p, EDGE_SK, EDGE.sk); }).join("") + "</tbody></table></div></div>";
    if (gs.length) h += '<div class="div"><div class="scroll-x"><table class="t edge trkt"><thead><tr><th>Goalie</th>' + EDGE_G.map(function (c) { return "<th" + (c[3] ? ' title="' + esc(c[3]) + '"' : "") + ">" + c[1] + "</th>"; }).join("") + "</tr></thead><tbody>" + gs.map(function (p) { return row(p, EDGE_G, EDGE.g); }).join("") + "</tbody></table></div></div>";
    return h;
  }
  function edgePane(p) {
    if (!EDGE) return '<p class="note">Loading NHL Edge…</p>';
    var G = p.grp === "G", e = (G ? EDGE.g : EDGE.sk)[p.id], avg = (G ? EDGE.avg.g : EDGE.avg.sk) || {};
    if (!e) return '<p class="note">No Edge numbers for him this season yet.</p>';
    var cols = (G ? EDGE_G : EDGE_SK).filter(function (c) { return e[c[0]]; });
    return window.PCard.sec("NHL EDGE", "percentile among " + (G ? "goalies" : "skaters")) + window.PCard.bars(cols.map(function (c) {
      var x = e[c[0]];
      return { label: c[1], sub: edgeFmt(x[0], c[2]) + (avg[c[0]] != null ? ", avg " + edgeFmt(avg[c[0]], c[2]) : ""), pct: x[1] };
    })) + '<p class="note">Skating speed, shot speed and zone time from NHL EDGE puck and player tracking.</p>';
  }

  // ---------- events ----------
  view.addEventListener("click", function (e) {
    var el;
    if ((el = e.target.closest("[data-p]"))) { openCard(+el.dataset.p); return; }
    if ((el = e.target.closest("tr[data-team]"))) { go("team", el.dataset.team); return; }
    if ((el = e.target.closest("[data-v]"))) { setQ({ v: el.dataset.v }); return; }
    if ((el = e.target.closest("[data-g]"))) { setQ({ g: el.dataset.g, s: state.route === "stats" || state.route === "edge" ? "" : "war", p: "" }); return; }
    if ((el = e.target.closest("th[data-s]"))) { setQ({ s: el.dataset.s, p: "" }); return; }
    if ((el = e.target.closest("[data-pg]"))) { setQ({ p: el.dataset.pg }); window.scrollTo({ top: view.offsetTop - 10 }); return; }
    if ((el = e.target.closest("[data-cv]"))) { go("contracts", null, { v: el.dataset.cv }); return; }
    if ((el = e.target.closest("[data-kg]"))) { setQ({ g: el.dataset.kg, p: "" }); return; }
    if ((el = e.target.closest("[data-fs]"))) { setQ({ f: el.dataset.fs, p: "" }); return; }
    if ((el = e.target.closest("[data-fg]"))) { setQ({ g: el.dataset.fg, p: "" }); return; }
    if ((el = e.target.closest("tr[data-capteam]"))) { go("contracts", null, { t: el.dataset.capteam }); }
  });
  view.addEventListener("change", function (e) { if (e.target.id === "pteam") setQ({ t: e.target.value, p: "" }); });
  var typing;
  view.addEventListener("input", function (e) {
    if (e.target.id !== "pfind") return;
    clearTimeout(typing);
    var v = e.target.value;
    typing = setTimeout(function () {
      history.replaceState(null, "", location.pathname + "#/" + state.route + "?" + ["g=" + (state.q.g || "F"), state.q.t ? "t=" + state.q.t : "", state.q.s ? "s=" + state.q.s : "", v ? "q=" + encodeURIComponent(v) : ""].filter(Boolean).join("&"));
      parse();
      view.innerHTML = state.route === "stats" ? statsView() : state.route === "edge" ? edgeView() : playersView();
      var box = $("#pfind"); box.focus(); box.setSelectionRange(v.length, v.length);
    }, 180);
  });
  card.addEventListener("click", function (e) {
    var el;
    if (e.target === card || e.target.closest("[data-close]")) { card.close(); return; }
    if ((el = e.target.closest("[data-ct]"))) {
      card.querySelectorAll("[data-ct]").forEach(function (b) { b.setAttribute("aria-selected", b === el ? "true" : "false"); });
      card.querySelectorAll("[data-pane]").forEach(function (p) { p.hidden = p.dataset.pane !== el.dataset.ct; });
    }
  });
  window.addEventListener("hashchange", render);

  fetch("data/hub.json?d=" + new Date().toISOString().slice(0, 10)).then(function (r) { return r.json(); }).then(function (d) {
    H = d;
    H.teams.forEach(function (t) { TEAMS[t.abbr] = t; });
    H.players.forEach(function (p) { PLAYERS[p.id] = p; (ROSTER[p.team] = ROSTER[p.team] || []).push(p); });
    $("#foot").innerHTML = 'Expected goals and lines from <a href="https://moneypuck.com" rel="noopener">MoneyPuck.com</a>. Contracts from the open <a href="https://github.com/ehlersio/nhl-contracts" rel="noopener">nhl-contracts</a> dataset (CC0). Standings, rosters and stats from the NHL. Updated ' + fmtDate(H.asOf) + '. <a href="#/method">How it works</a>.';
    render();
    // a link straight to a player's card (My teams uses it): /nhl/?card=<id>
    var dl = new URLSearchParams(location.search).get("card"); if (dl && PLAYERS[dl]) openCard(+dl); else if (dl && window.Search) Search.miss(dl);
  }).catch(function () { view.innerHTML = '<p class="loading">The hub didn\'t load. Try again in a minute.</p>'; });
  // find any player or team (assets/search.js)
  if (window.Search) Search.mount({ sport: "nhl", placeholder: "Search NHL players and teams", hint: "Type a player or a team, like Pastrnak or Bruins.",
    index: function () {
      if (!H) return [];
      var out = H.teams.map(function (t) { return { id: t.abbr, kind: "t", name: t.name, sub: t.div + " Division", also: t.abbr + " " + (t.common || "") + " " + (t.place || ""), w: 5 }; });
      Object.keys(PLAYERS).forEach(function (id) { var p = PLAYERS[id], t = TEAMS[p.team]; if (!p || !p.name) return; out.push({ id: id, kind: "p", name: p.name, sub: (t ? t.common : "Free agent") + (p.pos ? ", " + p.pos : ""), also: (t ? t.name : "") + " " + (p.team || ""), w: Math.max(0, Math.min(5, p.war || 0)) }); });
      return out;
    },
    pic: function (x, s) { return x.kind === "t" ? logo(TEAMS[x.id], s) : hs(PLAYERS[x.id], s); },
    open: function (x) { if (x.kind === "t") location.hash = "#/team/" + x.id; else openCard(+x.id); } });
})();
