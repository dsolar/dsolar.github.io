/* Tennis Hub: screens. Everything comes from data/hub.json, built every morning (hourly during a Slam) by
   tools/tennis_hub.py: Elo ratings from two years of ESPN results and the next Slam simulated 20,000 times. Player
   cards load data/hub-recent.json the first time one opens. Routes live in the address bar so any view can be shared:
     #/odds?t=w   #/draw?t=m   #/pool?t=all   #/players?t=w&s=clay   #/p/m3623 */
(function () {
  "use strict";
  var H = null, RECENT = null, BY = {}, BOARD = {};
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var view = $("#view"), card = $("#card"), cardBody = $("#cardBody");
  var state = { route: "odds", q: {}, all: false, find: "" };
  var RND = ["R2", "R3", "R16", "QF", "SF", "Final", "Title"];
  var RNAME = ["Round 2", "Round 3", "Round of 16", "Quarterfinal", "Semifinal", "Final", "Champion"];
  var SURF = { hard: "Hard", clay: "Clay", grass: "Grass" };

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function pct(x) {
    if (x == null) return "—";
    if (x >= 0.9995) return ">99.9%";
    if (x <= 0) return "—";
    if (x < 0.001) return "<0.1%";
    return (x * 100).toFixed(x < 0.1 ? 1 : 0) + "%";
  }
  function oddbar(x) { return '<span class="oddbar">' + pct(x) + '<i><b style="width:' + Math.round(Math.min(1, x || 0) * 100) + '%"></b></i></span>'; }
  function f2(x) { return x == null ? "—" : x.toFixed(1); }
  function tour() { return state.q.t === "w" ? "W" : "M"; }
  function tourWord(T) { return T === "W" ? "Women" : "Men"; }
  function day(iso) { return new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }); }
  // a flag from ESPN's country name isn't in the feed for every player, so the country rides along as text
  function who(p, opts) {
    opts = opts || {};
    var sd = p.seed && !opts.noSeed ? '<span class="sd">' + p.seed + "</span>" : "";
    return '<span class="pl tn" data-p="' + esc(p.id) + '">' + sd + '<span class="nm">' + esc(opts.short ? p.s : p.n) + "</span>" + (p.out ? '<span class="outtag">Out</span>' : "") + "</span>";
  }
  function seg(key, opts, cur) {
    return '<div class="seg" role="group">' + opts.map(function (o) { return '<button type="button" data-q="' + key + "=" + o[0] + '" aria-pressed="' + (cur === o[0]) + '">' + o[1] + "</button>"; }).join("") + "</div>";
  }
  function tourSeg() { return seg("t", [["m", "Men"], ["w", "Women"]], state.q.t === "w" ? "w" : "m"); }
  function slamDates() {
    var s = H.slam, a = new Date(s.start + "T12:00:00Z"), b = new Date(s.end + "T12:00:00Z");
    return a.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) + "–" + b.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) + ", " + s.year;
  }
  function daysTo(iso) { return Math.ceil((Date.parse(iso + "T00:00:00Z") - Date.now()) / 864e5); }

  // ---------- Odds ----------
  function odds() {
    var T = tour(), F = H.tours[T].field.slice(), s = H.slam;
    var top = F.slice(0, 8);
    var find = state.find.trim().toLowerCase();
    var rows = F.filter(function (p) { return !find || (p.n || "").toLowerCase().indexOf(find) >= 0 || (p.c || "").toLowerCase().indexOf(find) >= 0; });
    var shown = find || state.all ? rows : rows.slice(0, 48);
    var lead = s.draw ? (s.done ? "The " + s.name + " is over. Final odds, with every result in." : "Live odds: real results so far, the rest simulated " + H.sims.toLocaleString() + " times.")
      : "The draw isn't out yet, so each of the " + H.sims.toLocaleString() + " runs makes its own: seeds where the rules put them, everyone else at random.";
    return '<div class="toolbar">' + tourSeg() + '<span class="ps">' + esc(SURF[s.surface]) + " court" + (T === "M" ? ", best of five" : ", best of three") + "</span></div>" +
      '<h2 class="sec">' + esc(s.name) + " title odds</h2><p class=\"lede\">" + esc(lead) + "</p>" +
      '<div class="cupstrip tn-strip">' + top.map(function (p, i) {
        return '<a href="#/p/' + esc(p.id) + '" data-p="' + esc(p.id) + '"><span class="rkn">' + (i + 1) + '</span><span><b>' + pct(p.r[6]) + "</b><span>" + esc(p.s) + (p.seed ? " (" + p.seed + ")" : "") + "</span></span></a>";
      }).join("") + "</div>" +
      '<div class="toolbar"><label class="sr" for="tn-find">Find a player</label><input id="tn-find" class="find" type="search" placeholder="Find a player or country" value="' + esc(state.find) + '"></div>' +
      '<div class="div"><div class="scroll"><table class="t tn-odds"><thead><tr><th>Player</th><th class="hm">Rank</th><th class="hm">Elo</th><th class="hm">R16</th><th>QF</th><th class="hm">SF</th><th class="hm">Final</th><th>Title</th><th title="Expected match wins: how the Slam pool scores">Exp. W</th></tr></thead><tbody>' +
      shown.map(function (p) {
        return '<tr' + (p.out ? ' class="dim"' : "") + "><td>" + who(p) + "</td><td class=\"hm\">" + (p.rk || "—") + "</td><td class=\"hm\">" + p.elo + "</td><td class=\"hm\">" + pct(p.r[2]) + "</td><td>" + pct(p.r[3]) + "</td><td class=\"hm\">" + pct(p.r[4]) + "</td><td class=\"hm\">" + pct(p.r[5]) + '</td><td class="odds">' + oddbar(p.r[6]) + "</td><td><b>" + f2(p.xw) + "</b></td></tr>";
      }).join("") + "</tbody></table></div></div>" +
      (!find && !state.all && rows.length > 48 ? '<p><button type="button" class="btn" data-all>Show all ' + rows.length + "</button></p>" : "");
  }

  // ---------- Draw ----------
  function draw() {
    var T = tour(), t = H.tours[T], s = H.slam;
    if (!t.draw) {
      // before the draw: how each seed's odds look against where the seeding says he should get to
      var seeds = t.field.filter(function (p) { return p.seed; }).sort(function (a, b) { return a.seed - b.seed; });
      var goal = function (sd) { return sd <= 2 ? 5 : sd <= 4 ? 4 : sd <= 8 ? 3 : sd <= 16 ? 2 : 1; };
      var n = daysTo(s.start);
      return '<div class="toolbar">' + tourSeg() + "</div>" +
        '<div class="note"><b>The draw comes out a few days before play starts on ' + esc(day(s.start)) + (n > 0 ? " (" + n + " days)" : "") + ".</b> It shows up here as soon as ESPN has it, with live odds from then on. Until then, here's each seed's chance to get as far as the seeding says they should.</div>" +
        '<h2 class="sec">' + tourWord(T) + "'s seeds</h2>" +
        '<div class="div"><div class="scroll"><table class="t"><thead><tr><th>Seed</th><th class="l">Player</th><th>Target</th><th>Chance</th><th>Title</th></tr></thead><tbody>' +
        seeds.map(function (p) { var g = goal(p.seed); return "<tr><td>" + p.seed + "</td><td class=\"l\">" + who(p, { noSeed: true }) + "</td><td>" + ["R3", "R3", "R16", "QF", "SF", "Final"][g] + '</td><td class="odds">' + oddbar(p.r[g]) + "</td><td>" + pct(p.r[6]) + "</td></tr>"; }).join("") +
        "</tbody></table></div></div>";
    }
    // the real draw: ESPN lists the first-round matches but not where each sits in the bracket, so they go by seed
    var seedOf = function (m) { return Math.min((BY[m.a] || {}).seed || 99, (BY[m.b] || {}).seed || 99); };
    var ms = t.draw.slice().sort(function (x, y) { return seedOf(x) - seedOf(y); });
    var alive = t.field.filter(function (p) { return !p.out; }).length;
    var line = function (m, id) {
      var p = BY[id];
      if (!p) return '<li class="tbd">To be decided</li>';
      return '<li class="' + (m.w === id ? "won" : m.w ? "lost" : "") + '">' + who(p) + '<span class="ps">' + (p.out ? "" : pct(p.r[3])) + "</span></li>";
    };
    return '<div class="toolbar">' + tourSeg() + '<span class="ps">' + alive + " still in. Bold: won. Odds: to reach the quarterfinals.</span></div>" +
      '<div class="panel quarter"><h3 class="qh">First round <small>Seeded matches first</small></h3><ol class="r1">' +
      ms.map(function (m) { return '<li class="m"><ul>' + line(m, m.a) + line(m, m.b) + "</ul></li>"; }).join("") + "</ol></div>";
  }

  // ---------- Pool cheat sheet ----------
  function pool() {
    var which = state.q.t === "m" ? "M" : state.q.t === "w" ? "W" : "all";
    var all = H.tours.M.field.concat(H.tours.W.field).filter(function (p) { return which === "all" || p.id[0] === which.toLowerCase(); });
    all.sort(function (a, b) { return b.xw - a.xw; });
    var find = state.find.trim().toLowerCase();
    var rows = all.filter(function (p) { return !find || (p.n || "").toLowerCase().indexOf(find) >= 0; });
    var shown = find || state.all ? rows : rows.slice(0, 60);
    // where a player goes on this sheet against where their ranking puts them: a big gap is a sleeper or a trap
    var byRank = all.slice().sort(function (a, b) { return (a.rk || 999) - (b.rk || 999); }), rkPos = {};
    byRank.forEach(function (p, i) { rkPos[p.id] = i + 1; });
    return '<div class="note pool-cta"><div><b>Slam draft pool</b><span>Friends snake-draft men and women. Every match a player wins counts, so this sheet ranks everyone by expected match wins.</span></div><a class="btn go" href="/pools/wins/?make=tennis">Start a Slam draft</a></div>' +
      '<div class="toolbar">' + seg("t", [["all", "Both"], ["m", "Men"], ["w", "Women"]], which === "all" ? "all" : which.toLowerCase()) +
      '<label class="sr" for="tn-find">Find a player</label><input id="tn-find" class="find" type="search" placeholder="Find a player" value="' + esc(state.find) + '"></div>' +
      '<div class="div"><div class="scroll"><table class="t"><thead><tr><th>Player</th><th>#</th><th title="Expected match wins">Exp. W</th>' + (H.slam.draw ? "<th>Won</th>" : "") + '<th title="Chance to win at least one match">1+ W</th><th>QF</th><th title="Spots ahead of or behind where their ranking puts them">vs rank</th></tr></thead><tbody>' +
      shown.map(function (p) {
        var i = all.indexOf(p) + 1, gap = rkPos[p.id] - i;
        return '<tr' + (p.out ? ' class="dim"' : "") + "><td>" + who(p) + ' <span class="tg ' + p.id[0] + '">' + (p.id[0] === "m" ? "M" : "W") + "</span></td><td>" + i + "</td><td><b>" + f2(p.xw) + "</b></td>" + (H.slam.draw ? "<td>" + p.w + "</td>" : "") + "<td>" + pct(p.r[0]) + "</td><td>" + pct(p.r[3]) + '</td><td class="' + (gap >= 8 ? "pos" : gap <= -8 ? "neg" : "") + '">' + (gap > 0 ? "+" + gap : gap < 0 ? "−" + -gap : "0") + "</td></tr>";
      }).join("") + "</tbody></table></div></div>" +
      (!find && !state.all && rows.length > 60 ? '<p><button type="button" class="btn" data-all>Show all ' + rows.length + "</button></p>" : "") +
      '<p class="ps">A first-round win counts the same as a final, so a reliable top-20 player in a soft section can be worth more than a long shot to win it all. "vs rank" is how many spots higher (+) or lower (−) a player sits here than their ranking would put them.</p>';
  }

  // ---------- Players ----------
  function players() {
    var T = tour(), s = state.q.s || "all", list = BOARD[T].slice();
    if (s !== "all") list.sort(function (a, b) { return b[s] - a[s]; });
    var find = state.find.trim().toLowerCase();
    if (find) list = list.filter(function (p) { return (p.n || "").toLowerCase().indexOf(find) >= 0 || (p.c || "").toLowerCase().indexOf(find) >= 0; });
    var col = function (k, lab) { return "<th" + (s === k ? ' class="on"' : "") + ">" + lab + "</th>"; };
    return '<div class="toolbar">' + tourSeg() + seg("s", [["all", "Overall"], ["hard", "Hard"], ["clay", "Clay"], ["grass", "Grass"]], s) + "</div>" +
      '<p class="lede">Elo ratings from every tour-level match since ' + esc(day(H.since)) + ", " + H.since.slice(0, 4) + ". 2000 is a top-five player; 1500 is where everyone starts. Tap a player for their card.</p>" +
      '<div class="toolbar"><label class="sr" for="tn-find">Find a player</label><input id="tn-find" class="find" type="search" placeholder="Find a player or country" value="' + esc(state.find) + '"></div>' +
      '<div class="div"><div class="scroll"><table class="t"><thead><tr><th>Player</th><th>Rank</th>' + col("all", "Elo") + col("hard", "Hard") + col("clay", "Clay") + col("grass", "Grass") + "<th>52 wk</th><th>Titles</th></tr></thead><tbody>" +
      list.map(function (p, i) {
        return "<tr><td><span class=\"rk\">" + (i + 1) + "</span> " + who(p) + "</td><td>" + (p.rk || "—") + "</td><td>" + p.all + "</td><td>" + p.hard + "</td><td>" + p.clay + "</td><td>" + p.grass + "</td><td>" + p.yw + "-" + p.yl + "</td><td>" + (p.ti || "—") + "</td></tr>";
      }).join("") + "</tbody></table></div></div>";
  }

  // ---------- player card ----------
  function cardTab(id, tab) {
    var f = BY[id], b = (BOARD[id[0].toUpperCase()] || []).find(function (x) { return x.id === id; });
    if (tab === "slam") {
      if (!f) return '<p class="ps pad">Not in the ' + esc(H.slam.name) + " field" + (H.slam.draw ? "." : " yet: the field before the draw is the top 128 of the ranking.") + "</p>";
      return '<div class="pad"><p class="ps">' + esc(H.slam.name) + ", " + esc(slamDates()) + (f.seed ? ". Seeded " + f.seed : "") + ". Expected match wins: <b>" + f2(f.xw) + "</b>.</p>" +
        '<div class="ladder">' + f.r.map(function (x, i) { return '<div class="rung"><span>' + RNAME[i] + '</span><i><b style="width:' + Math.round(x * 100) + '%"></b></i><b>' + pct(x) + "</b></div>"; }).join("") + "</div></div>";
    }
    if (tab === "ratings") {
      if (!b) return '<p class="ps pad">Not enough matches in the last two years for a rating on the board.</p>';
      var T = id[0].toUpperCase(), place = function (k) { return BOARD[T].filter(function (x) { return x[k] > b[k]; }).length + 1; };
      return '<div class="pad"><div class="statrow">' + [["all", "Overall"], ["hard", "Hard"], ["clay", "Clay"], ["grass", "Grass"]].map(function (k) {
        return '<div class="stat"><b>' + b[k[0]] + "</b><span>" + k[1] + "</span><small>" + place(k[0]) + (place(k[0]) === 1 ? "st" : place(k[0]) === 2 ? "nd" : place(k[0]) === 3 ? "rd" : "th") + " on tour</small></div>";
      }).join("") + '</div><p class="ps">' + b.n2 + " rated matches in two years. Last 52 weeks: " + b.yw + "-" + b.yl + (b.ti ? ", " + b.ti + " title" + (b.ti === 1 ? "" : "s") : "") + ".</p></div>";
    }
    // recent
    if (!RECENT) return '<p class="ps pad">Loading…</p>';
    var ms = RECENT.recent[id] || [];
    if (!ms.length) return '<p class="ps pad">No matches in the last year.</p>';
    return '<div class="scroll"><table class="t dense tl"><thead><tr><th>Date</th><th>Event</th><th></th><th>Opponent</th><th>Score</th></tr></thead><tbody>' + ms.map(function (m) {
      return "<tr><td>" + esc(day(m.d)) + '</td><td><span class="ev">' + esc(m.ev.replace(/ (presented|powered) by .*/i, "")) + '</span><small class="ps"> ' + esc(m.rd.replace("Round ", "R").replace("Quarterfinal", "QF").replace("Semifinal", "SF")) + '</small></td><td class="' + (m.res === "W" ? "pos" : "neg") + '"><b>' + m.res + "</b></td><td>" + esc(RECENT.names[m.op] || "—") + "</td><td>" + esc(m.sc) + "</td></tr>";
    }).join("") + "</tbody></table></div>";
  }
  function openCard(id, tab) {
    var p = BY[id] || (BOARD[id[0].toUpperCase()] || []).find(function (x) { return x.id === id; });
    if (!p) return;
    tab = tab || (BY[id] ? "slam" : "ratings");
    var b = (BOARD[id[0].toUpperCase()] || []).find(function (x) { return x.id === id; });
    cardBody.innerHTML = '<div class="card-h"><div><h3>' + esc(p.n) + '</h3><div class="meta">' + [p.c, p.rk ? "No. " + p.rk + " " + (id[0] === "m" ? "ATP" : "WTA") : null, b ? "Elo " + b.all : null].filter(Boolean).map(esc).join(" · ") + "</div></div></div>" +
      '<nav class="seg ctabs" role="tablist">' + [["slam", H.slam.name], ["ratings", "Ratings"], ["recent", "Recent"]].map(function (t) { return '<button type="button" role="tab" data-ctab="' + t[0] + '" data-id="' + esc(id) + '" aria-pressed="' + (t[0] === tab) + '">' + esc(t[1]) + "</button>"; }).join("") + "</nav>" +
      '<div id="ctab">' + cardTab(id, tab) + "</div>";
    if (!card.open) card.showModal();
    if (tab === "recent" && !RECENT) loadRecent(function () { if (card.open) $("#ctab").innerHTML = cardTab(id, "recent"); });
  }
  function loadRecent(done) {
    fetch("data/hub-recent.json?v=" + encodeURIComponent(H.updated)).then(function (r) { return r.json(); }).then(function (d) { RECENT = d; done(); }).catch(function () { RECENT = { recent: {}, names: {} }; done(); });
  }

  // ---------- routing ----------
  function parse() {
    var h = location.hash.replace(/^#\/?/, ""), parts = h.split("?"), q = {};
    (parts[1] || "").split("&").forEach(function (kv) { if (kv) { var a = kv.split("="); q[a[0]] = decodeURIComponent(a[1] || ""); } });
    var r = parts[0].split("/");
    return { route: r[0] || "odds", arg: r[1], q: q };
  }
  function go(route, q) {
    var s = Object.keys(q).filter(function (k) { return q[k]; }).map(function (k) { return k + "=" + encodeURIComponent(q[k]); }).join("&");
    location.hash = "#/" + route + (s ? "?" + s : "");
  }
  function render() {
    var r = parse();
    if (r.route === "p" && r.arg) { openCard(r.arg); r.route = state.route || "odds"; }
    if (r.route !== state.route) { state.all = false; state.find = ""; }
    state.route = { odds: 1, draw: 1, pool: 1, players: 1 }[r.route] ? r.route : "odds";
    state.q = r.route === "p" ? state.q : r.q;
    Array.prototype.forEach.call(document.querySelectorAll(".tabs a"), function (a) { if (a.dataset.tab === state.route) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    view.innerHTML = ({ odds: odds, draw: draw, pool: pool, players: players })[state.route]() + method();
    var k = $("#kicker");
    if (k) k.textContent = "Tennis · " + H.slam.name + " " + H.slam.year;
  }
  function method() {
    return '<details class="method"><summary>How the numbers work</summary><p>Ratings are Elo, the way Jeff Sackmann\'s and FiveThirtyEight\'s tennis ratings work, run over ' + H.matches.toLocaleString() + " ATP and WTA singles matches from ESPN since " + esc(day(H.since)) + ", " + H.since.slice(0, 4) + ". A rating moves less the more matches a player has behind it. There's one rating overall and one for each surface; a Slam uses the average of the overall rating and its surface's. ESPN doesn't list surfaces, so clay and grass events are recognized by name and everything else counts as hard.</p>" +
      "<p>Each simulation plays the whole draw match by match. Before the draw is out, every run makes a new one by the Slam rules: 32 seeds by ranking in their lines (1 at the top, 2 at the bottom, 3 and 4 drawn into the other quarters, 5-8, 9-16 and 17-32 into their sections) and everyone else at random. Once it's out, it's the real draw with real results. Men play best of five: a best-of-three chance from the ratings becomes a chance per set, then per best-of-five match. Expected wins add up each round's chance of winning it, which is how the Slam draft pool scores.</p></details>";
  }

  // ---------- events ----------
  document.addEventListener("click", function (e) {
    var t = e.target;
    var qb = t.closest && t.closest("[data-q]");
    if (qb) { var kv = qb.dataset.q.split("="), q = Object.assign({}, state.q); q[kv[0]] = kv[1]; if (kv[0] === "t" && state.route !== "pool" && kv[1] === "m") delete q.t; state.all = false; go(state.route, q); return; }
    if (t.closest && t.closest("[data-all]")) { state.all = true; render(); return; }
    var ct = t.closest && t.closest("[data-ctab]");
    if (ct) {
      Array.prototype.forEach.call(document.querySelectorAll("[data-ctab]"), function (b) { b.setAttribute("aria-pressed", b === ct); });
      $("#ctab").innerHTML = cardTab(ct.dataset.id, ct.dataset.ctab);
      if (ct.dataset.ctab === "recent" && !RECENT) loadRecent(function () { if (card.open) $("#ctab").innerHTML = cardTab(ct.dataset.id, "recent"); });
      return;
    }
    var pl = t.closest && t.closest("[data-p]");
    if (pl && !card.contains(pl)) { e.preventDefault(); openCard(pl.dataset.p); return; }
    if (t === card || (t.closest && t.closest("[data-close]"))) { card.close(); }
  });
  document.addEventListener("input", function (e) {
    if (e.target.id !== "tn-find") return;
    state.find = e.target.value;
    var pos = e.target.selectionStart;
    render();
    var f = $("#tn-find"); if (f) { f.focus(); try { f.setSelectionRange(pos, pos); } catch (err) { /* search inputs */ } }
  });
  card.addEventListener("close", function () { if (/^#\/p\//.test(location.hash)) history.replaceState(null, "", "#/" + state.route); });
  window.addEventListener("hashchange", render);

  fetch("data/hub.json?v=" + Math.floor(Date.now() / 6e5)).then(function (r) { return r.json(); }).then(function (d) {
    H = d;
    ["M", "W"].forEach(function (T) { d.tours[T].field.forEach(function (p) { BY[p.id] = p; }); BOARD[T] = d.tours[T].board; });
    // a board player who's also in the field shows his seed there too
    ["M", "W"].forEach(function (T) { BOARD[T].forEach(function (b) { if (BY[b.id]) b.seed = BY[b.id].seed; }); });
    $("#foot").textContent = "Ratings and odds updated " + new Date(d.updated).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + ". Results from ESPN.";
    render();
  }).catch(function () { view.innerHTML = '<p class="loading">The tennis data didn\'t load. Try again in a minute.</p>'; });
})();
