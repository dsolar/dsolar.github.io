/* Start or Sit (davidsolar.dev/fantasy/start-or-sit/): five head-to-head calls from tonight's games, NBA, NHL or men's
   college basketball (?s=nba|nhl|cbb). Pick the player who scores more DraftKings points; each call locks at the
   first start of its two games, and settles from the games' box scores (fk-live ?sport=<sport>&games=). The day's five
   are picked once each morning for everyone by tools/start_or_sit.mjs (fantasy-kit/data/sos-<sport>.json).
   Saved on this device: sos-YYYY-MM-DD (NBA) or sos-nhl-YYYY-MM-DD, sos-cbb-YYYY-MM-DD = { picks: { i: "a" | "b" },
   score, of, posted }; sos-sport = the last tab. The board: Supabase sos_post / sos_board with p_sport
   (tools/start_or_sit_supabase.sql), one post per device per sport per game day. */
(function () {
  "use strict";
  var app = document.getElementById("app");
  var SUPA = "https://baxrczyufqbzrogftmyn.supabase.co", KEY = "sb_publishable_brDXGevzcoI7mBaPO7Plow_yaUy4gk4", TZ = "America/New_York";
  var BB = ["gp", "eg", "min", "fgm", "fga", "ftm", "fta", "tpm", "pts", "reb", "ast", "stl", "blk", "tov", "oreb", "dreb", "pf", "tpa", "pm", "dd", "td"];
  var BB_DK = { pts: 1, tpm: 0.5, reb: 1.25, ast: 1.5, stl: 2, blk: 2, tov: -0.5, dd: 1.5, td: 3 };
  var SK = ["gp", "g", "a", "pts", "pm", "pim", "ppp", "ppg", "shp", "sog", "hits", "blk", "min", "tka", "gva", "fow", "fol", "sat"];
  var ix = function (cols, k) { return cols.indexOf(k); };
  var sum = function (row, cols, w) { var t = 0; Object.keys(w).forEach(function (k) { t += w[k] * (+row[ix(cols, k)] || 0); }); return t; };
  // each sport: its box-score line for a player and its DraftKings points, its words, its headshots
  var SPORTS = {
    nba: { key: "nba", tab: "NBA", league: "NBA", start: "tips", show: { BRK: "BKN", CHO: "CHA", PHO: "PHX" },
      pts: function (L) { return L ? sum(L, BB, BB_DK) : null; },
      img: function (p) { return p.espn ? "https://a.espncdn.com/i/headshots/nba/players/full/" + p.espn + ".png" : null; },
      how: "In each, start the player who scores more DraftKings points." },
    nhl: { key: "nhl", tab: "NHL", league: "NHL", start: "drops the puck", show: {},
      // DraftKings hockey for skaters: 8.5 a goal, 5 an assist, 1.5 a shot, 1.3 a block, 2 a shorthanded point, and 3 more
      // each for a hat trick, 5 shots, 3 blocks or 3 points
      pts: function (L) {
        var r = L && L.sk; if (!r) return null;
        var v = function (k) { return +r[ix(SK, k)] || 0; };
        return sum(r, SK, { g: 8.5, a: 5, sog: 1.5, blk: 1.3, shp: 2 }) + 3 * ((v("g") >= 3) + (v("sog") >= 5) + (v("blk") >= 3) + (v("pts") >= 3));
      },
      img: function (p) { return p.head || null; },
      how: "Skaters only. In each, start the player who scores more DraftKings points: 8.5 a goal, 5 an assist, 1.5 a shot, 1.3 a block, plus bonuses." },
    cbb: { key: "cbb", tab: "College", league: "college basketball", start: "tips", show: {},
      pts: function (L) { return L ? sum(L, BB, BB_DK) : null; },
      img: function (p) { return p.espn ? "https://a.espncdn.com/i/headshots/mens-college-basketball/players/full/" + p.espn + ".png" : null; },
      how: "From the big conferences when they play. In each, start the player who scores more DraftKings points." },
  };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var one = function (x) { return (Math.round(x * 10) / 10).toFixed(1); };
  var store = {
    get: function (k) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  };
  var qs = new URLSearchParams(location.search).get("s");
  var SP = SPORTS[qs] || SPORTS[store.get("sos-sport")] || SPORTS.nba;
  store.set("sos-sport", SP.key);
  var KEYP = SP.key === "nba" ? "sos-" : "sos-" + SP.key + "-";
  var nyDay = function (t) { return new Date(t || Date.now()).toLocaleDateString("en-CA", { timeZone: TZ }); };
  var today = nyDay();
  var team = function (t) { return SP.show[t] || t; };
  var tip = function (iso) { return new Date(iso).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }); };
  var dayName = function (d, o) { return new Date(d + "T12:00:00Z").toLocaleDateString("en-US", Object.assign({ timeZone: "UTC", weekday: "long", month: "short", day: "numeric" }, o)); };
  var face = function (p, size) {
    var ini = p.n.split(" ").map(function (w) { return w[0]; }).slice(0, 2).join("");
    var src = SP.img(p);
    return '<span class="sos-av" style="width:' + size + "px;height:" + size + 'px">' + (src ? '<img src="' + esc(src) + '" alt="" loading="lazy" onerror="this.remove()">' : "") + "<i>" + esc(ini) + "</i></span>";
  };
  var dk = function (L) { var t = L ? SP.pts(L) : null; return t == null ? null : Math.round(t * 100) / 100; };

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

  var F = null, live = {}, timer = null;
  var save = function (day) { return store.get(KEYP + day) || { picks: {} }; };

  // where a day stands: each pair's points so far (null before tip), whether both games are final, and who's right
  function settle(day) {
    var D = F.days[day], s = save(day), right = 0, of = 0, done = true;
    var res = D.pairs.map(function (p, i) {
      var ga = live[p.a.game], gb = live[p.b.game];
      var fin = ga && gb && ga.state === "post" && gb.state === "post";
      if (!fin) done = false;
      var pa = ga && ga.lines ? dk(ga.lines[p.a.id]) : null, pb = gb && gb.lines ? dk(gb.lines[p.b.id]) : null;
      // a player who never got in once his game was final: the call doesn't count
      var voided = fin && (pa == null || pb == null);
      var win = fin && !voided ? (pa > pb ? "a" : pb > pa ? "b" : "tie") : null;
      var mine = s.picks[i];
      if (fin && !voided && mine) { of++; if (win === mine || win === "tie") right++; }
      return { pa: pa, pb: pb, fin: fin, voided: voided, win: win, started: (ga && ga.state !== "pre") || (gb && gb.state !== "pre") };
    });
    return { res: res, right: right, of: of, done: done && D.pairs.length > 0 };
  }

  function card(day, label) {
    var D = F.days[day]; if (!D) return "";
    var s = save(day), st = settle(day), now = Date.now(), any = Object.keys(s.picks).length;
    var head = '<div class="sos-h"><div><p class="sos-k">' + esc(label) + "</p><h2>" + esc(dayName(day)) + "</h2></div>" +
      (st.done && any ? '<b class="sos-score">' + st.right + "<small>/" + st.of + "</small></b>" : any ? '<span class="sos-n">' + any + " of " + D.pairs.length + " picked</span>" : "") + "</div>";
    if (!D.pairs.length) return '<section class="card sos-day">' + head + '<p class="sos-note">No ' + esc(SP.league) + ' games that day.</p></section>';
    var rows = D.pairs.map(function (p, i) {
      var r = st.res[i], locked = now >= Date.parse(p.lock), mine = s.picks[i];
      var side = function (k) {
        var x = p[k], pts = k === "a" ? r.pa : r.pb, g = (F.days[day].games || []).find(function (q) { return q.id === x.game; }) || {};
        var opp = g.home === x.t ? "vs " + team(g.away) : "at " + team(g.home);
        var cls = "sos-p" + (mine === k ? " on" : "") + (r.win === k ? " won" : "") + (r.fin && !r.voided && mine === k && r.win !== k && r.win !== "tie" ? " lost" : "");
        return '<button type="button" class="' + cls + '" data-pick="' + i + '" data-side="' + k + '" data-day="' + day + '"' + (locked ? " disabled" : "") + ' aria-pressed="' + (mine === k) + '">' + face(x, 52) +
          '<span class="sos-nm"><b>' + esc(x.n) + "</b><small>" + esc(team(x.t) + " " + opp + (g.at ? ", " + tip(g.at) : "")) + "</small><small>" + one(x.avg) + " a game</small></span>" +
          (pts != null || r.started ? '<em class="sos-pts">' + (pts == null ? "DNP" : one(pts)) + "</em>" : "") + "</button>";
      };
      var tag = r.voided ? "Didn't count: a player sat" : r.fin ? (mine ? (r.win === mine || r.win === "tie" ? "You got it" : "Missed") : "Final") : r.started ? "Live" : locked ? (checked ? "Locked" : "Checking the scores") : "Locks " + tip(p.lock);
      return '<li class="sos-pair' + (r.fin ? " fin" : "") + '"><div class="sos-vs">' + side("a") + '<span class="sos-or">or</span>' + side("b") + '</div><p class="sos-tag' + (r.fin && mine && !r.voided ? (r.win === mine || r.win === "tie" ? " ok" : " no") : "") + '">' + esc(tag) + "</p></li>";
    }).join("");
    var board = st.done && any ? '<div class="sos-board" data-board="' + day + '">' + (s.posted ? '<p class="sos-note">Posted as <b>' + esc(s.posted) + "</b>.</p>" : '<form class="sos-post" data-post="' + day + '"><label class="sr" for="sos-name-' + day + '">Your name</label><input id="sos-name-' + day + '" maxlength="24" placeholder="Your name" value="' + esc(store.get("gtp-name") || "") + '" required><button class="btn go sm">Post ' + st.right + "/" + st.of + "</button></form>") + '<ol class="sos-bl" data-blist></ol></div>' : "";
    return '<section class="card sos-day">' + head + '<ol class="sos-list">' + rows + "</ol>" + board + "</section>";
  }

  // a small slate has fewer than five calls (a four-game night has four)
  function calls(n) { var w = ["No calls", "One call", "Two calls", "Three calls", "Four calls", "Five calls"]; return n >= 1 && n < 5 ? w[n] : "Five calls"; }
  function draw() {
    var days = Object.keys(F.days).sort(), prior = days.filter(function (d) { return d < today; }).pop();
    var t = F.days[today];
    // an off day: tomorrow's five are already out (tools/start_or_sit.mjs makes them early), so they're what to play
    var next = (!t || !t.pairs.length) ? days.filter(function (d) { return d > today && F.days[d].pairs.length; })[0] : null;
    var tabs = Object.keys(SPORTS).map(function (k) { return '<a href="?s=' + k + '"' + (k === SP.key ? ' aria-current="page"' : "") + ">" + esc(SPORTS[k].tab) + "</a>"; }).join("");
    app.innerHTML = '<section class="sos-hero"><div class="wrap sos-hero-in"><p class="sos-kick"><a href="/fantasy/">Draft Lab</a> / Start or Sit</p>' +
      '<h1 class="disp">Start or Sit</h1><p class="sos-lead">' + calls((next ? F.days[next] : t || { pairs: [] }).pairs.length) + ' from tonight\'s ' + esc(SP.league) + " games. " + esc(SP.how) + " A call locks when the first of its two games " + esc(SP.start) + ', and settles from the box scores.</p><nav class="sos-tabs" aria-label="Sport">' + tabs + "</nav></div></section>" +
      '<div class="wrap sos-main">' + (next ? card(next, "Next up, no games tonight") : t ? card(today, "Tonight") : '<section class="card sos-day"><p class="sos-note">Tonight\'s five come out each morning. Check back soon.</p></section>') +
      (prior ? card(prior, "Last time") : "") + "</div>";
    loadBoards();
  }

  /* ---------- box scores ---------- */
  function refresh() {
    // yesterday, today and tomorrow (an off day's early five)
    var all = Object.keys(F.days).sort(), at = all.filter(function (d) { return d < today; }).length, days = all.slice(Math.max(0, at - 1), at + 2), ids = {};
    days.forEach(function (d) { F.days[d].pairs.forEach(function (p) { if (Date.now() >= Date.parse(p.lock) - 5 * 60e3) { ids[p.a.game] = 1; ids[p.b.game] = 1; } }); });
    var list = Object.keys(ids).filter(function (id) { return !(live[id] && live[id].state === "post"); });
    if (!list.length) return Promise.resolve(false);
    return fetch(SUPA + "/functions/v1/fk-live?sport=" + SP.key + "&games=" + list.map(encodeURIComponent).join(",")).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.games) return false;
      Object.keys(j.games).forEach(function (id) { live[id] = j.games[id]; });
      // a finished day remembers its score on this device (the home page's slate reads it)
      days.forEach(function (d) { var st = settle(d), s = save(d); if (st.done && Object.keys(s.picks).length) { s.score = st.right; s.of = st.of; store.set(KEYP + d, s); } });
      return true;
    }).catch(function () { return false; });
  }
  var checked = false; // until the first box-score check comes back, a locked call can't say it's still waiting
  function tick() {
    refresh().then(function (changed) { var first = !checked; checked = true; if (changed || first) draw(); });
    var going = Object.keys(live).some(function (id) { return live[id].state === "in"; });
    clearTimeout(timer); timer = setTimeout(tick, going ? 60e3 : 5 * 60e3);
  }

  /* ---------- the board ---------- */
  function rpc(fn, body) {
    var h = { apikey: KEY, "Content-Type": "application/json" };
    var call = function (x) { return fetch(SUPA + "/rest/v1/rpc/" + fn, { method: "POST", headers: x, body: JSON.stringify(body) }); };
    return call(h).then(function (r) { return r.status === 401 ? call(Object.assign({ Authorization: "Bearer " + KEY }, h)) : r; })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.status === 204 ? null : r.json(); });
  }
  // the NBA's calls leave the sport out (the board's default), so they also work with the board from before it had sports
  function withSport(body) { if (SP.key !== "nba") body.p_sport = SP.key; return body; }
  function device() {
    var id = store.get("gtp-device");
    if (!id) { id = window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now(); store.set("gtp-device", id); }
    return id;
  }
  function loadBoards() {
    app.querySelectorAll("[data-board]").forEach(function (el) {
      var day = el.dataset.board;
      rpc("sos_board", withSport({ p_day: day, p_device: device() })).then(function (rows) {
        el.querySelector("[data-blist]").innerHTML = (rows || []).map(function (r, i) { return '<li class="' + (r.me ? "me" : "") + '"><span>' + (i + 1) + "</span><b>" + esc(r.player) + "</b><em>" + r.score + "/" + r.of + "</em></li>"; }).join("") || '<li class="sos-note">Nobody has posted yet.</li>';
      }, function () { el.querySelector("[data-blist]").innerHTML = '<li class="sos-note">The board isn\'t loading right now.</li>'; });
    });
  }

  /* ---------- wiring ---------- */
  app.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-pick]"); if (!b || b.disabled) return;
    var day = b.dataset.day, s = save(day), i = b.dataset.pick;
    if (Date.now() >= Date.parse(F.days[day].pairs[+i].lock)) return draw();
    s.picks[i] = b.dataset.side; store.set(KEYP + day, s); draw();
  });
  app.addEventListener("submit", function (e) {
    var f = e.target.closest("[data-post]"); if (!f) return;
    e.preventDefault();
    var day = f.dataset.post, name = f.querySelector("input").value.trim().slice(0, 24), st = settle(day), s = save(day);
    if (!name || !st.done) return;
    var picks = F.days[day].pairs.map(function (p, i) { return s.picks[i] || "-"; }).join("");
    rpc("sos_post", withSport({ p_day: day, p_device: device(), p_player: name, p_picks: picks, p_score: st.right, p_of: st.of })).then(function () {
      store.set("gtp-name", name); s.posted = name; store.set(KEYP + day, s); draw();
    }, function () { f.querySelector("button").textContent = "Try again"; });
  });

  fetch("/fantasy-kit/data/sos-" + SP.key + ".json", { cache: "no-cache" }).then(function (r) { return r.json(); }).then(function (j) {
    F = j && j.days ? j : { days: {} };
    draw(); tick();
  }).catch(function () { app.innerHTML = '<div class="wrap sos-note" style="padding:40px 16px">Tonight\'s calls didn\'t load. Refresh to try again.</div>'; });
})();
