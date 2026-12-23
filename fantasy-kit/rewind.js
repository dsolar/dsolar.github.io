/* Rewind (davidsolar.dev/fantasy/rewind/): the page. The rules are in rewind-core.js (FK.rewind).
   The day's week is the same for everyone (Boston date); ?week=N plays any other final week for practice; ?s=nba plays
   basketball weeks (NFL is the default).
   Saved on this device: rw-daily-YYYY-MM-DD and rw-practice-N for the NFL, rw-nba-daily-YYYY-MM-DD and rw-nba-practice-N
   for the NBA ({week, ids, locked, score, posted}).
   The day's board: Supabase rw_post / rw_board (tools/rewind_supabase.sql), the same lockdown as the other dailies. */
(function () {
  "use strict";
  var R = window.FK.rewind, app = document.getElementById("app");
  var KIT = "/fantasy-kit/", TZ = "America/New_York";
  var SUPA = "https://baxrczyufqbzrogftmyn.supabase.co", KEY = "sb_publishable_brDXGevzcoI7mBaPO7Plow_yaUy4gk4";
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var money = function (n) { return "$" + Math.abs(n).toLocaleString("en-US"); };
  var one = function (x) { return (Math.round(x * 10) / 10).toFixed(1); };
  var store = {
    get: function (k) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  };
  var today = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
  var params = new URLSearchParams(location.search);
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  // the masthead's Dark/Light button, as on Draft Lab's other pages
  var dark = function () { return document.documentElement.dataset.theme === "dark"; };
  function themeBtn() { var b = document.querySelector("button[data-theme]"); if (b) b.textContent = dark() ? "Light" : "Dark"; }
  document.addEventListener("click", function (e) {
    if (!e.target.closest("button[data-theme]")) return;
    var on = !dark();
    if (on) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme;
    store.set("fk-lab:theme", on ? "dark" : "light");
    if (window.DSTheme && window.DSTheme.sync) window.DSTheme.sync();
    themeBtn();
  });
  themeBtn();

  var sport = params.get("s") === "nba" ? "nba" : "nfl", C = R.SPORTS[sport], NBA = sport === "nba", LG = sport.toUpperCase();
  var st = { W: null, P: null, week: null, daily: true, pool: [], ids: [], pos: "ALL", q: "", sort: "sal", sheet: false, save: null };
  var pre = NBA ? "rw-nba-" : "rw-";
  var keyOf = function () { return st.daily ? pre + "daily-" + today : pre + "practice-" + st.week; };
  var here = function (q) { var u = new URLSearchParams(q || {}); if (NBA) u.set("s", "nba"); var t = u.toString(); return "/fantasy/rewind/" + (t ? "?" + t : ""); };
  var fieldOf = function () { return R.field(st.pool, 400, R.hash("field-" + (NBA ? "nba-" : "") + st.week)); };
  // what a player was expected to score in the week: his average, times his games in the NBA
  var exp = function (p) { return NBA ? p.avg * p.games : p.avg; };
  var dates = function (wk) {
    var w = st.W.weeks[wk], f = function (d, o) { return new Date(d + "T12:00:00Z").toLocaleDateString("en-US", Object.assign({ timeZone: "UTC" }, o)); };
    var a = f(w.start, { month: "short", day: "numeric" }), b = f(w.end, w.start.slice(5, 7) === w.end.slice(5, 7) ? { day: "numeric" } : { month: "short", day: "numeric" });
    return a + "\u2013" + b;
  };
  var vs = function (p) { return NBA ? p.games + (p.games === 1 ? " game" : " games") : p.opp ? (p.opp[0] === "@" ? "at " + p.opp.slice(1) : "vs " + p.opp) : ""; };
  var face = function (p, size) {
    var ini = p.n.split(" ").map(function (w) { return w[0]; }).slice(0, 2).join("");
    return '<span class="rw-av" style="width:' + size + "px;height:" + size + 'px">' + (p.espn ? '<img src="https://a.espncdn.com/i/headshots/nfl/players/full/' + esc(p.espn) + '.png" alt="" loading="lazy" onerror="this.remove()">' : "") + "<i>" + esc(ini) + "</i></span>";
  };
  var byId = function () { var m = {}; st.pool.forEach(function (p) { m[p.id] = p; }); return m; };

  /* ---------- the counter at the top: the week being replayed ---------- */
  function hero(sub) {
    var F = R.finals(st.W);
    var opts = F.map(function (k) { return '<option value="' + k + '"' + (!st.daily && k === st.week ? " selected" : "") + ">Week " + k + " (" + dates(k) + ")</option>"; }).join("");
    var sw = '<div class="rw-sp" role="group" aria-label="League">' + ["nfl", "nba"].map(function (x) { return '<a href="/fantasy/rewind/' + (x === "nba" ? "?s=nba" : "") + '"' + (x === sport ? ' aria-current="page"' : "") + ">" + x.toUpperCase() + "</a>"; }).join("") + "</div>";
    return '<section class="rw-hero"><div class="wrap rw-hero-in">' +
      '<div class="rw-tape" aria-hidden="true"><span class="rw-tape-k">' + (st.daily ? "Today" : "Practice") + '</span><b class="rw-tape-n"><em>WK</em>' + st.week + '</b><span class="rw-tape-d">' + esc(dates(st.week)) + "</span></div>" +
      '<div class="rw-hero-copy"><div class="rw-kick-row"><p class="rw-kick"><a href="/fantasy/">Draft Lab</a> / Rewind</p>' + sw + '</div><h1 class="disp">' + (NBA ? "NBA week " : "Week ") + st.week + ", played again.</h1>" +
      '<p class="rw-lead">' + sub + "</p>" +
      '<div class="rw-weeks">' + (st.daily ? "" : '<a class="btn sm" href="' + here() + '">Back to today\'s week</a>') +
      '<label class="rw-pick-week"><span>' + (st.daily ? "Practice another week" : "Another week") + '</span><select data-week><option value="">Pick a week</option>' + opts + "</select></label></div></div>" +
      "</div></section>";
  }

  /* ---------- building a lineup ---------- */
  function lineupHtml() {
    var v = R.valid(st.pool, st.ids), filled = st.ids.length, left = v.left;
    var per = 8 - filled ? Math.floor(left / (8 - filled) / 100) * 100 : 0;  // the average left for each open slot
    var rows = C.slots.map(function (slot, i) {
      var p = v.slots[i];
      return '<li class="rw-slot' + (p ? " on" : "") + '"><span class="rw-sl">' + slot + "</span>" + (p ? face(p, 30) + '<span class="rw-sn"><b>' + esc(p.n) + "</b><small>" + esc((p.posLabel || p.pos) + " " + p.t + " " + vs(p)) + '</small></span><span class="rw-ss">' + money(p.sal) + '</span><button type="button" class="rw-x" data-drop="' + esc(p.id) + '" aria-label="Remove ' + esc(p.n) + '">&times;</button>' : '<span class="rw-empty">' + (slot === "FLEX" ? "RB, WR or TE" : slot === "UTIL" ? "Any position" : slot === "G" ? "PG or SG" : slot === "F" ? "SF or PF" : "Open") + "</span>") + "</li>";
    }).join("");
    var pct = Math.max(0, Math.min(100, 100 * (R.CAP - left) / R.CAP));
    return '<div class="rw-lu-h"><h2>Your lineup</h2><span>' + filled + " of 8</span></div>" +
      '<ol class="rw-slots">' + rows + "</ol>" +
      '<div class="rw-cap' + (left < 0 ? " over" : "") + '"><div class="rw-cap-bar"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
      '<div class="rw-cap-t"><b>' + (left < 0 ? "Over by " + money(left) : money(left) + " left") + "</b><span>" + (filled < 8 && left >= 0 ? money(per) + " a slot for the rest" : "Cap " + money(R.CAP)) + "</span></div></div>" +
      (v.why ? '<p class="rw-why">' + esc(v.why) + "</p>" : "") +
      '<div class="rw-lu-go"><button type="button" class="btn go" data-lock' + (v.ok ? "" : " disabled") + ">Lock it and see the scores</button>" +
      (filled ? '<button type="button" class="btn ghost sm" data-clear>Clear</button>' : "") + "</div>";
  }
  function poolRows() {
    var v = R.valid(st.pool, st.ids), taken = {}, left = v.left, q = st.q.trim().toLowerCase();
    st.ids.forEach(function (id) { taken[id] = 1; });
    var m = byId(), have = st.ids.map(function (id) { return m[id]; }).filter(Boolean);
    var open = function (p) { return have.length < 8 && !R.place(have.concat(p)).bad.length; };
    var list = st.pool.filter(function (p) { return (st.pos === "ALL" || p.pos === st.pos) && (!q || p.n.toLowerCase().indexOf(q) >= 0 || p.t.toLowerCase() === q); });
    // the third column: NFL points per $1,000 of salary; NBA the week's projection (average times games), since a flat
    // price per point makes points per dollar the same for everyone
    var val = function (p) { return NBA ? p.avg * p.games : p.avg / (p.sal / 1000); };
    list.sort(st.sort === "avg" ? function (a, b) { return b.avg - a.avg; } : st.sort === "val" ? function (a, b) { return val(b) - val(a); } : function (a, b) { return b.sal - a.sal || b.avg - a.avg; });
    if (!list.length) return '<tr><td colspan="5" class="rw-none">Nobody by that name this week.</td></tr>';
    return list.map(function (p) {
      // he has to leave the cheapest price for every slot still open after him, or the lineup can't be finished
      var mine = taken[p.id], fits = mine || open(p), afford = mine || p.sal <= left - st.min * Math.max(0, 7 - st.ids.length);
      return '<tr class="' + (mine ? "mine" : "") + '"><td class="rw-pp">' + face(p, 34) + '<span><b>' + esc(p.n) + '</b><small><em class="rw-pos ' + p.pos + '">' + esc(p.posLabel || p.pos) + "</em>" + esc(p.t + " " + vs(p)) + "</small></span></td>" +
        '<td class="r num">' + one(p.avg) + '<small class="rw-gp">' + p.gp + " gm</small></td>" +
        '<td class="r num rw-val">' + (NBA ? Math.round(val(p)) : val(p).toFixed(1)) + "</td>" +
        '<td class="r num"><b>' + money(p.sal) + "</b></td>" +
        '<td class="r">' + (mine ? '<button type="button" class="rw-add on" data-drop="' + esc(p.id) + '" aria-label="Remove ' + esc(p.n) + '">&minus;</button>'
          : '<button type="button" class="rw-add" data-add="' + esc(p.id) + '"' + (fits && afford ? "" : " disabled") + ' aria-label="Add ' + esc(p.n) + '" title="' + (fits ? (afford ? "Add" : "Too expensive: leave " + money(st.min) + " for each open slot") : "No open slot for a " + p.pos) + '">+</button>') + "</td></tr>";
    }).join("");
  }
  function build() {
    var v = R.valid(st.pool, st.ids);
    var sub = NBA ? "Eight players and " + money(R.CAP) + " for the whole week. Prices come from each player's DraftKings points per game before week " + st.week + ", and some had four games that week while others had two. Lock it and the week's real box scores come in."
      : "Eight players and " + money(R.CAP) + ". Each price comes from what the player had averaged before Week " + st.week + ", half PPR. Lock your lineup and his real Week " + st.week + " points come in.";
    app.innerHTML = hero(sub) +
      '<div class="wrap rw-main' + (st.sheet ? " sheet" : "") + '">' +
      '<section class="rw-pool card" aria-label="Players"><div class="rw-tools">' +
      '<div class="rw-posf" role="group" aria-label="Position">' + ["ALL"].concat(C.classes).map(function (x) { return '<button type="button" data-pos="' + x + '" aria-pressed="' + (st.pos === x) + '">' + (x === "ALL" ? "All" : x) + "</button>"; }).join("") + "</div>" +
      '<input class="rw-q" type="search" placeholder="Find a player or team" value="' + esc(st.q) + '" data-q aria-label="Find a player or team">' +
      '<label class="rw-sort"><span class="sr">Sort</span><select data-sort><option value="sal"' + (st.sort === "sal" ? " selected" : "") + '>Salary</option><option value="avg"' + (st.sort === "avg" ? " selected" : "") + '>Average</option><option value="val"' + (st.sort === "val" ? " selected" : "") + ">" + (NBA ? "Week projection" : "Points per $1K") + "</option></select></label></div>" +
      '<div class="rw-tw"><table class="rw-t"><thead><tr><th>Player</th><th class="r" title="' + (NBA ? "DraftKings" : "Half-PPR") + ' points a game before this week">Avg</th><th class="r" title="' + (NBA ? "Average times games that week" : "Average points per $1,000 of salary") + '">' + (NBA ? "Week proj" : "Per $1K") + '</th><th class="r">Salary</th><th class="r"><span class="sr">Add</span></th></tr></thead><tbody data-rows>' + poolRows() + "</tbody></table></div></section>" +
      '<aside class="rw-lu card" aria-label="Your lineup" data-lu>' + lineupHtml() + "</aside>" +
      '<button type="button" class="rw-bar" data-sheet aria-expanded="' + st.sheet + '"><span><b>' + st.ids.length + " of 8</b> " + (v.left < 0 ? "over by " + money(v.left) : money(v.left) + " left") + "</span><em>" + (st.sheet ? "Back to players" : "Your lineup") + "</em></button>" +
      "</div>";
  }
  function refresh() {
    var rows = app.querySelector("[data-rows]"), lu = app.querySelector("[data-lu]"), bar = app.querySelector("[data-sheet]");
    if (!rows) return build();
    rows.innerHTML = poolRows(); lu.innerHTML = lineupHtml();
    var v = R.valid(st.pool, st.ids);
    bar.innerHTML = "<span><b>" + st.ids.length + " of 8</b> " + (v.left < 0 ? "over by " + money(v.left) : money(v.left) + " left") + "</span><em>" + (st.sheet ? "Back to players" : "Your lineup") + "</em>";
    bar.setAttribute("aria-expanded", String(st.sheet));
    app.querySelector(".rw-main").classList.toggle("sheet", st.sheet);
    keep();
  }
  function keep() { if (!st.save || !st.save.locked) store.set(keyOf(), { week: st.week, ids: st.ids, locked: false }); }

  /* ---------- the reveal ---------- */
  function histogram(field, mine, top) {
    var W = window.innerWidth < 600 ? 460 : 1000, H = window.innerWidth < 600 ? 130 : 150, lo = 0, hi = Math.max(top, mine, field[field.length - 1] || 0) * 1.02, n = 28, bins = new Array(n).fill(0);
    field.forEach(function (x) { bins[Math.min(n - 1, Math.floor((x - lo) / (hi - lo) * n))]++; });
    var mx = Math.max.apply(null, bins) || 1, bw = W / n, x = function (v) { return (v - lo) / (hi - lo) * W; };
    var bars = bins.map(function (c, i) { var h = (H - 26) * c / mx; return '<rect x="' + (i * bw + 1).toFixed(1) + '" y="' + (H - 18 - h).toFixed(1) + '" width="' + (bw - 2).toFixed(1) + '" height="' + h.toFixed(1) + '" rx="1.5"/>'; }).join("");
    var mark = function (v, cls, label, anchor) { return '<g class="' + cls + '"><line x1="' + x(v).toFixed(1) + '" x2="' + x(v).toFixed(1) + '" y1="4" y2="' + (H - 18) + '"/><text x="' + (x(v) + (anchor === "end" ? -5 : 5)).toFixed(1) + '" y="14" text-anchor="' + (anchor || "start") + '">' + esc(label) + "</text></g>"; };
    return '<svg class="rw-hist" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + field.length + " bot lineups by score, with yours at " + one(mine) + " and the perfect lineup at " + one(top) + '"><g class="bars">' + bars + "</g>" +
      '<line class="axis" x1="0" x2="' + W + '" y1="' + (H - 18) + '" y2="' + (H - 18) + '"/>' +
      (NBA ? [0, 300, 600, 900, 1200, 1500] : [0, 50, 100, 150, 200, 250]).filter(function (t) { return t < hi; }).map(function (t) { return '<text class="tick" text-anchor="' + (t ? "middle" : "start") + '" x="' + x(t).toFixed(1) + '" y="' + (H - 4) + '">' + t + "</text>"; }).join("") +
      mark(mine, "you", "You " + one(mine), x(mine) > W * 0.7 ? "end" : "start") + mark(top, "top", "Perfect " + one(top), "end") + "</svg>";
  }
  function result(animate) {
    var m = byId(), mine = st.ids.map(function (id) { return m[id]; }).filter(Boolean);
    var pts = R.score(st.pool, st.ids), top = R.best(st.pool), F = fieldOf(), g = R.grade(pts, top.pts, F);
    var med = F.length ? F[F.length >> 1] : 0, v = R.valid(st.pool, st.ids);
    // the pick that paid off most for its price, and the one that cost the most for what it gave
    var steal = mine.slice().sort(function (a, b) { return b.pts / b.sal - a.pts / a.sal; })[0];
    var bust = mine.slice().sort(function (a, b) { return (a.pts - exp(a)) - (b.pts - exp(b)); })[0];
    var topSet = {}; top.ids.forEach(function (id) { topSet[id] = 1; });
    var slotRows = function (slots, cls) {
      return slots.map(function (p, i) {
        if (!p) return "";
        var tag = cls === "mine" && p === steal ? '<em class="rw-tag steal">Steal</em>' : cls === "mine" && p === bust && p.pts < exp(p) ? '<em class="rw-tag bust">Bust</em>' : cls === "mine" && topSet[p.id] ? '<em class="rw-tag perfect">In the perfect lineup</em>' : "";
        return '<li class="rw-r"><span class="rw-sl">' + C.slots[i] + "</span>" + face(p, 34) + '<span class="rw-sn"><b>' + esc(p.n) + "</b>" + tag + "<small>" + esc(p.t + " " + vs(p) + ", " + money(p.sal) + ", averaging " + one(p.avg)) + "</small><small class=\"rw-line\">" + esc(p.line) + '</small></span><b class="rw-pts' + (p.pts >= exp(p) ? " up" : " dn") + '" data-pts="' + p.pts + '">' + (animate && cls === "mine" ? "0.0" : one(p.pts)) + "</b></li>";
      }).join("");
    };
    var tv = R.place(top.ids.map(function (id) { return m[id]; }));
    var posted = st.save && st.save.posted;
    var board = st.daily ? '<section class="card rw-board"><div class="rw-lu-h"><h2>Today\'s ' + LG + ' board</h2><span>Week ' + st.week + "</span></div>" +
      (posted ? '<p class="rw-note">Posted as <b>' + esc(posted) + "</b>.</p>" : '<form class="rw-post" data-post><label for="rw-name" class="sr">Your name</label><input id="rw-name" maxlength="24" placeholder="Your name" value="' + esc(store.get("gtp-name") || "") + '" required><button class="btn go sm">Post my score</button></form>') +
      '<p class="rw-note" data-bnote>Loading the board…</p><ol class="rw-bl" data-blist></ol></section>' : "";
    app.innerHTML = hero(st.daily ? "Today's lineup is locked. A new week comes up at midnight Eastern." : "A practice week: this score isn't posted anywhere.") +
      '<div class="wrap rw-res">' +
      '<section class="card rw-score"><div class="rw-total"><span class="rw-k">Your score</span><b class="rw-big" data-total>' + (animate ? "0.0" : one(pts)) + '</b><span class="rw-unit">' + (NBA ? "DraftKings points for the week" : "points, half PPR") + '</span></div>' +
      '<div class="rw-grade"><b class="rw-letter g-' + g.letter[0] + '">' + g.letter + "</b><ul>" +
      "<li><b>" + g.pct + "%</b> of the perfect lineup (" + one(top.pts) + ")</li>" +
      "<li>Beat <b>" + g.beat + "%</b> of " + F.length + " bot lineups (median " + one(med) + ")</li>" +
      "<li>Spent <b>" + money(v.sal) + "</b> of " + money(R.CAP) + "</li></ul></div>" +
      histogram(F, pts, top.pts) +
      '<div class="rw-share"><button type="button" class="btn sm" data-copy>Copy my result</button><span class="rw-note" data-copied></span></div></section>' +
      '<section class="card rw-mine"><div class="rw-lu-h"><h2>Your lineup</h2><span>' + one(pts) + " pts</span></div><ol class=\"rw-rs\">" + slotRows(v.slots, "mine") + "</ol></section>" +
      '<section class="card rw-perfect"><div class="rw-lu-h"><h2>The perfect lineup</h2><span>' + one(top.pts) + " pts, " + money(top.sal) + "</span></div><p class=\"rw-note\">The most points " + money(R.CAP) + " could have bought in Week " + st.week + ", in hindsight.</p><ol class=\"rw-rs\">" + slotRows(tv.slots, "top") + "</ol></section>" +
      board +
      '<section class="rw-more"><a class="btn" href="/fantasy/rewind/' + (NBA ? "" : "?s=nba") + '">Rewind the ' + (NBA ? "NFL" : "NBA") + ' week too</a><a class="btn ghost" href="/fantasy/quick/">Play a live quick game</a></section>' +
      "</div>";
    if (animate) tick(pts);
    if (st.daily) loadBoard();
  }
  // the one moment of motion: each slot's points come in from the top, then the total
  function tick(total) {
    var cells = [].slice.call(app.querySelectorAll(".rw-mine [data-pts]")), big = app.querySelector("[data-total]");
    if (reduce) { cells.forEach(function (c) { c.textContent = one(+c.dataset.pts); }); big.textContent = one(total); return; }
    var run = 0;
    cells.forEach(function (c, i) {
      setTimeout(function () {
        var to = +c.dataset.pts, t0 = performance.now(), from = run;
        run += to;
        c.classList.add("in");
        (function step(t) {
          var k = Math.min(1, (t - t0) / 420), e = 1 - Math.pow(1 - k, 3);
          c.textContent = one(to * e); big.textContent = one(from + to * e);
          if (k < 1) requestAnimationFrame(step);
        })(t0);
      }, 220 + i * 260);
    });
    setTimeout(function () { big.textContent = one(total); }, 220 + cells.length * 260 + 500);
  }

  /* ---------- the day's board ---------- */
  function rpc(fn, body) {
    var h = { apikey: KEY, "Content-Type": "application/json" };
    var call = function (x) { return fetch(SUPA + "/rest/v1/rpc/" + fn, { method: "POST", headers: x, body: JSON.stringify(body) }); };
    return call(h).then(function (r) { return r.status === 401 ? call(Object.assign({ Authorization: "Bearer " + KEY }, h)) : r; })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.status === 204 ? null : r.json(); });
  }
  function device() {
    var id = store.get("gtp-device");
    if (!id) { id = window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now(); store.set("gtp-device", id); }
    return id;
  }
  function loadBoard() {
    var note = app.querySelector("[data-bnote]"), list = app.querySelector("[data-blist]");
    rpc("rw_board", { p_day: today, p_device: device(), p_sport: sport }).then(function (rows) {
      rows = rows || []; note.textContent = rows.length ? "" : "No scores posted yet today.";
      list.innerHTML = rows.map(function (r, i) { return '<li class="' + (r.me ? "me" : "") + '"><span>' + (i + 1) + "</span><b>" + esc(r.player) + "</b><em>" + one(+r.score) + "</em></li>"; }).join("");
    }, function () { note.textContent = "The board isn't loading right now."; });
  }

  /* ---------- wiring ---------- */
  app.addEventListener("click", function (e) {
    var t = e.target.closest("button"); if (!t) return;
    if (t.dataset.add) { if (st.ids.indexOf(t.dataset.add) < 0 && st.ids.length < 8) st.ids.push(t.dataset.add); return refresh(); }
    if (t.dataset.drop) { st.ids = st.ids.filter(function (x) { return x !== t.dataset.drop; }); return refresh(); }
    if (t.dataset.pos) { st.pos = t.dataset.pos; app.querySelectorAll("[data-pos]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.pos === st.pos)); }); return refresh(); }
    if ("clear" in t.dataset) { st.ids = []; return refresh(); }
    if ("sheet" in t.dataset) { st.sheet = !st.sheet; refresh(); return window.scrollTo({ top: app.querySelector(".rw-main").offsetTop - 60 }); }
    if ("lock" in t.dataset) {
      if (!R.valid(st.pool, st.ids).ok) return;
      st.save = { week: st.week, ids: st.ids.slice(), locked: true, score: R.score(st.pool, st.ids) };
      store.set(keyOf(), st.save); st.sheet = false;
      window.scrollTo({ top: 0 });
      return result(true);
    }
    if ("copy" in t.dataset) {
      var top = R.best(st.pool), pts = R.score(st.pool, st.ids), g = R.grade(pts, top.pts, fieldOf());
      var text = "Rewind " + LG + ", Week " + st.week + (st.daily ? " (" + today + ")" : " practice") + ": " + one(pts) + " pts, " + g.letter + ". " + g.pct + "% of the perfect lineup, beat " + g.beat + "% of the field.\nhttps://davidsolar.dev/fantasy/rewind/";
      var done = function () { app.querySelector("[data-copied]").textContent = "Copied."; };
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, function () { app.querySelector("[data-copied]").textContent = text; }); else app.querySelector("[data-copied]").textContent = text;
    }
  });
  app.addEventListener("input", function (e) {
    if (e.target.matches("[data-q]")) { st.q = e.target.value; app.querySelector("[data-rows]").innerHTML = poolRows(); }
  });
  app.addEventListener("change", function (e) {
    if (e.target.matches("[data-sort]")) { st.sort = e.target.value; app.querySelector("[data-rows]").innerHTML = poolRows(); }
    if (e.target.matches("[data-week]") && e.target.value) location.href = here({ week: e.target.value });
  });
  app.addEventListener("submit", function (e) {
    if (!e.target.matches("[data-post]")) return;
    e.preventDefault();
    var name = e.target.querySelector("input").value.trim().slice(0, 24); if (!name) return;
    var note = app.querySelector("[data-bnote]"); note.textContent = "Posting…";
    rpc("rw_post", { p_day: today, p_device: device(), p_player: name, p_week: st.week, p_picks: st.ids.join(","), p_score: R.score(st.pool, st.ids), p_sport: sport }).then(function () {
      store.set("gtp-name", name); st.save.posted = name; store.set(keyOf(), st.save);
      e.target.outerHTML = '<p class="rw-note">Posted as <b>' + esc(name) + "</b>.</p>"; loadBoard();
    }, function () { note.textContent = "Couldn't post right now. Try again in a minute."; });
  });

  /* ---------- start ---------- */
  Promise.all([fetch(KIT + "data/weeks-" + sport + ".json").then(function (r) { return r.json(); }), fetch(KIT + "data/" + sport + ".json").then(function (r) { return r.json(); })]).then(function (d) {
    st.W = d[0]; st.P = d[1];
    var F = R.finals(st.W), asked = +params.get("week");
    if (!F.length) { app.innerHTML = '<div class="wrap rw-load">No finished ' + LG + ' weeks to replay yet.</div>'; return; }
    st.daily = !(asked && F.indexOf(asked) >= 0);
    st.week = st.daily ? R.weekOf(today, F, sport) : asked;
    st.pool = R.pool(st.W, st.P, st.week, sport); st.min = R.cheapest(st.pool);
    var saved = store.get(keyOf());
    // a saved daily from another week (the week list changed) starts over
    if (saved && saved.week === st.week) { st.save = saved; st.ids = (saved.ids || []).filter(function (id) { return st.pool.some(function (p) { return p.id === id; }); }); }
    if (st.save && st.save.locked) result(false); else build();
  }).catch(function () { app.innerHTML = '<div class="wrap rw-load">The week didn\'t load. Refresh to try again.</div>'; });
})();
