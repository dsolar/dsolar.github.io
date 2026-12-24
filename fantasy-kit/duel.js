/* Duel (davidsolar.dev/fantasy/duel/): two people, one of tonight's slates, a five-round snake draft from a link, no
   accounts. The one who makes it picks first (A B B A A B B A A B); each pick has a 60-second clock, after which
   either side's page makes the best-available pick. Then the box scores decide it: DraftKings points, the same as
   Start or Sit (fk-live ?sport=&games=).
   The players: fantasy-kit/data/sos-<sport>.json's "duel" list for the day (tools/start_or_sit.mjs duelPool), the
   night's top 40, each locked at his game's start. The duel itself: Supabase duel_create / duel_join / duel_pick /
   duel_get (tools/duel_supabase.sql). ?c=<code> opens one; ?s=nba|nhl|cbb picks the sport for a new one. This
   device: gtp-device (shared with the other games) and gtp-name; duel-mine = the codes it has played, newest first. */
(function () {
  "use strict";
  var app = document.getElementById("app");
  var SUPA = "https://baxrczyufqbzrogftmyn.supabase.co", KEY = "sb_publishable_brDXGevzcoI7mBaPO7Plow_yaUy4gk4", TZ = "America/New_York";
  var BB = ["gp", "eg", "min", "fgm", "fga", "ftm", "fta", "tpm", "pts", "reb", "ast", "stl", "blk", "tov", "oreb", "dreb", "pf", "tpa", "pm", "dd", "td"];
  var BB_DK = { pts: 1, tpm: 0.5, reb: 1.25, ast: 1.5, stl: 2, blk: 2, tov: -0.5, dd: 1.5, td: 3 };
  var SK = ["gp", "g", "a", "pts", "pm", "pim", "ppp", "ppg", "shp", "sog", "hits", "blk", "min", "tka", "gva", "fow", "fol", "sat"];
  var ix = function (cols, k) { return cols.indexOf(k); };
  var sum = function (row, cols, w) { var t = 0; Object.keys(w).forEach(function (k) { t += w[k] * (+row[ix(cols, k)] || 0); }); return t; };
  var SPORTS = {
    nba: { key: "nba", tab: "NBA", league: "NBA", pts: function (L) { return L ? sum(L, BB, BB_DK) : null; },
      img: function (p) { return p.espn ? "https://a.espncdn.com/i/headshots/nba/players/full/" + p.espn + ".png" : null; } },
    nhl: { key: "nhl", tab: "NHL", league: "NHL", pts: function (L) {
        var r = L && L.sk; if (!r) return null;
        var v = function (k) { return +r[ix(SK, k)] || 0; };
        return sum(r, SK, { g: 8.5, a: 5, sog: 1.5, blk: 1.3, shp: 2 }) + 3 * ((v("g") >= 3) + (v("sog") >= 5) + (v("blk") >= 3) + (v("pts") >= 3));
      }, img: function (p) { return p.head || null; } },
    cbb: { key: "cbb", tab: "College", league: "college basketball", pts: function (L) { return L ? sum(L, BB, BB_DK) : null; },
      img: function (p) { return p.espn ? "https://a.espncdn.com/i/headshots/mens-college-basketball/players/full/" + p.espn + ".png" : null; } },
  };
  var ORDER = ["a", "b", "b", "a", "a", "b", "b", "a", "a", "b"], CLOCK = 60e3;
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var store = {
    get: function (k) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  };
  var nyDay = function (t) { return new Date(t || Date.now()).toLocaleDateString("en-CA", { timeZone: TZ }); };
  var tip = function (iso) { return new Date(iso).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }); };
  var dayName = function (d) { return new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" }); };
  var one = function (x) { return (Math.round(x * 10) / 10).toFixed(1); };
  function device() {
    var id = store.get("gtp-device");
    if (!id) { id = window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now(); store.set("gtp-device", id); }
    return id;
  }
  function rpc(fn, body) {
    var h = { apikey: KEY, "Content-Type": "application/json" };
    var call = function (x) { return fetch(SUPA + "/rest/v1/rpc/" + fn, { method: "POST", headers: x, body: JSON.stringify(body) }); };
    return call(h).then(function (r) { return r.status === 401 ? call(Object.assign({ Authorization: "Bearer " + KEY }, h)) : r; }).then(function (r) {
      if (r.ok) return r.status === 204 ? null : r.json();
      return r.json().catch(function () { return {}; }).then(function (j) { throw new Error(j.message || "Something went wrong (" + r.status + ")"); });
    });
  }
  var face = function (SP, p, size) {
    var ini = p.n.split(" ").map(function (w) { return w[0]; }).slice(0, 2).join(""), src = SP.img(p);
    return '<span class="sos-av" style="width:' + size + "px;height:" + size + 'px">' + (src ? '<img src="' + esc(src) + '" alt="" loading="lazy" onerror="this.remove()">' : "") + "<i>" + esc(ini) + "</i></span>";
  };

  var qs = new URLSearchParams(location.search), CODE = (qs.get("c") || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6);
  var D = null, live = {}, poll = null, liveT = null, busy = false, autoAt = 0, err = "";

  if (CODE) openDuel(); else lobby(qs.get("s"));

  /* ---------- a new duel ---------- */
  function lobby(s) {
    var SP = SPORTS[s] || SPORTS[store.get("duel-sport")] || SPORTS.nba;
    store.set("duel-sport", SP.key);
    hero('A five-round draft against one friend, from tonight\'s ' + esc(SP.league) + " games. Send the link, take turns picking, and the box scores decide it. No accounts.", SP.key) ;
    var main = document.getElementById("duel-main");
    fetch("data/sos-" + SP.key + ".json", { cache: "no-cache" }).then(function (r) { return r.json(); }).then(function (F) {
      var day = slateDay(F);
      if (!day) { main.innerHTML = '<section class="card sos-day"><p class="sos-note">No ' + esc(SP.league) + " games left to draft today or tomorrow. Try another sport.</p></section>" + mineHtml(); return; }
      var pool = F.days[day].duel, games = {};
      pool.forEach(function (p) { games[p.game] = p.lock; });
      var times = Object.keys(games).map(function (g) { return games[g]; }).sort();
      main.innerHTML = '<section class="card sos-day duel-new"><div class="sos-h"><div><p class="sos-k">' + (day === nyDay() ? "Tonight" : "Next up") + "</p><h2>" + esc(dayName(day)) + "</h2></div><span class=\"sos-n\">" + times.length + " game" + (times.length === 1 ? "" : "s") + ", first at " + esc(tip(times[0])) + "</span></div>" +
        '<p class="sos-note">You pick first, then it snakes: five players each from the night\'s top 40. A minute a pick, or the page picks the best one left.</p>' +
        '<form class="duel-form" id="duel-make"><label class="sr" for="duel-name">Your name</label><input id="duel-name" maxlength="24" autocomplete="nickname" placeholder="Your name" required value="' + esc(store.get("gtp-name") || "") + '"><button class="btn go">Start a duel</button></form><p class="duel-err" role="alert" id="duel-err"></p></section>' + mineHtml();
      document.getElementById("duel-make").addEventListener("submit", function (e) {
        e.preventDefault();
        var name = document.getElementById("duel-name").value.trim(), btn = e.target.querySelector("button"); if (!name) return;
        store.set("gtp-name", name); btn.disabled = true; btn.textContent = "Starting…";
        rpc("duel_create", { p_sport: SP.key, p_day: day, p_pool: pool, p_device: device(), p_name: name }).then(function (code) {
          remember(code); location.search = "?c=" + code;
        }, function (x) { btn.disabled = false; btn.textContent = "Start a duel"; document.getElementById("duel-err").textContent = x.message; });
      });
    }).catch(function () { main.innerHTML = '<section class="card sos-day"><p class="sos-note">Tonight\'s players didn\'t load. Try again in a minute.</p></section>'; });
  }
  // today, if at least ten of its players' games haven't started; else tomorrow (an off day's list comes out early)
  function slateDay(F) {
    var soon = Date.now() + 5 * 60e3;
    return Object.keys(F.days || {}).sort().filter(function (d) {
      return d >= nyDay() && (F.days[d].duel || []).filter(function (p) { return Date.parse(p.lock) > soon; }).length >= 10;
    })[0] || null;
  }
  function remember(code) { var m = store.get("duel-mine") || []; m = [code].concat(m.filter(function (c) { return c !== code; })).slice(0, 8); store.set("duel-mine", m); }
  function mineHtml() {
    var m = store.get("duel-mine") || [];
    return m.length ? '<p class="duel-mine">Your duels: ' + m.map(function (c) { return '<a href="?c=' + esc(c) + '">' + esc(c) + "</a>"; }).join(", ") + "</p>" : "";
  }
  function hero(lead, sport) {
    app.innerHTML = '<header class="sos-hero"><div class="wrap sos-hero-in"><p class="sos-kick"><a href="/fantasy/quick/">Draft Lab</a> / Duel</p><h1 class="disp">Duel</h1><p class="sos-lead">' + lead + "</p>" +
      (sport ? '<nav class="sos-tabs" aria-label="Sport">' + Object.keys(SPORTS).map(function (k) { return '<a href="?s=' + k + '"' + (k === sport ? ' aria-current="page"' : "") + ">" + SPORTS[k].tab + "</a>"; }).join("") + "</nav>" : "") +
      '</div></header><div class="wrap sos-main" id="duel-main"></div>';
  }

  /* ---------- a duel ---------- */
  function openDuel() {
    hero("Five players each, snake order, a minute a pick. The box scores decide it.");
    load();
  }
  function load() {
    return rpc("duel_get", { p_code: CODE, p_device: device() }).then(function (d) {
      if (!d) { document.getElementById("duel-main").innerHTML = '<section class="card sos-day"><p class="sos-note">There\'s no duel with that link. <a href="./">Start one</a>.</p></section>'; return; }
      D = d; D.skew = Date.parse(d.now) - Date.now(); if (D.me) remember(CODE);
      draw(); schedule();
    }, function (x) { err = x.message; draw(); schedule(); });
  }
  function schedule() {
    clearTimeout(poll);
    var drafting = D && D.b && D.picks.length < 10, waiting = D && !D.b;
    if (drafting || waiting) poll = setTimeout(load, document.hidden ? 8000 : 2000);
    if (D && D.picks.length === 10) tick();
  }
  document.addEventListener("visibilitychange", function () { if (!document.hidden && D && D.picks.length < 10) load(); });

  var byId = function (id) { return D.pool.filter(function (p) { return p.id === id; })[0]; };
  var seatOf = function (i) { return ORDER[i]; };
  var rosters = function () { var r = { a: [], b: [] }; D.picks.forEach(function (id, i) { r[seatOf(i)].push(byId(id)); }); return r; };
  var nowS = function () { return Date.now() + (D.skew || 0); };
  var avail = function () { var t = nowS(); return D.pool.filter(function (p) { return D.picks.indexOf(p.id) < 0 && Date.parse(p.lock) > t; }); };

  function draw() {
    var main = document.getElementById("duel-main"); if (!main || !D) { if (main && err) main.innerHTML = '<section class="card sos-day"><p class="sos-note">' + esc(err) + "</p></section>"; return; }
    var SP = SPORTS[D.sport], n = D.picks.length, up = n < 10 ? seatOf(n) : null, R = rosters(), link = location.origin + "/fantasy/duel/?c=" + CODE;
    var name = function (s) { return s === "a" ? D.a : D.b || "Your friend"; };
    var head = '<div class="duel-vs"><div class="duel-side' + (D.me === "a" ? " me" : "") + '"><b>' + esc(D.a) + "</b>" + (D.me === "a" ? "<small>You</small>" : "") + '</div><span class="duel-or">vs</span><div class="duel-side' + (D.me === "b" ? " me" : "") + '"><b>' + esc(D.b || "Waiting…") + "</b>" + (D.me === "b" ? "<small>You</small>" : "") + "</div></div>" +
      '<p class="duel-sub">' + esc(SP.league) + ", " + esc(dayName(D.day)) + "</p>";
    var html = "";
    if (!D.b) {
      if (D.me === "a") html = '<section class="card sos-day duel-wait">' + head + '<p class="sos-note">Send this link to the friend you\'re playing. The draft starts when they open it.</p><div class="duel-link"><input readonly value="' + esc(link) + '" aria-label="Duel link" onfocus="this.select()"><button type="button" class="btn go" data-share>Send the link</button></div></section>';
      else html = '<section class="card sos-day">' + head + '<p class="sos-note">' + esc(D.a) + ' wants a duel: five players each from ' + esc(dayName(D.day)) + '\'s games, snake order, a minute a pick.</p><form class="duel-form" id="duel-join"><label class="sr" for="duel-name">Your name</label><input id="duel-name" maxlength="24" autocomplete="nickname" placeholder="Your name" required value="' + esc(store.get("gtp-name") || "") + '"><button class="btn go">Accept the duel</button></form><p class="duel-err" role="alert" id="duel-err">' + esc(err) + "</p></section>";
    } else {
      var left = up ? Math.max(0, Math.ceil((Date.parse(D.pick_at) + CLOCK - nowS()) / 1000)) : 0, mine = up && up === D.me;
      var status = up ? (mine ? "Your pick" : name(up) + " is picking") + ' <span class="duel-clock" id="duel-clock">' + left + "s</span>" : "The draft is done";
      var team = function (s) {
        var tot = 0, any = false;
        var rows = [0, 1, 2, 3, 4].map(function (k) {
          var p = R[s][k]; if (!p) return '<li class="duel-slot empty">Pick ' + (ORDER.map(function (x, i) { return x === s ? i + 1 : 0; }).filter(Boolean)[k]) + "</li>";
          var g = live[p.game], pts = g && g.lines ? SP.pts(g.lines[p.id]) : null;
          if (pts != null) { tot += pts; any = true; }
          return '<li class="duel-slot">' + face(SP, p, 32) + '<span class="sos-nm"><b>' + esc(p.n) + "</b><small>" + esc(p.t) + ", " + esc(g && g.state !== "pre" ? (g.state === "post" ? "final" : "playing") : tip(p.lock)) + "</small></span><em>" + (pts != null ? one(pts) : one(p.avg)) + "</em></li>";
        }).join("");
        return { html: '<div class="duel-team' + (up === s ? " up" : "") + '"><h3>' + esc(name(s)) + (any ? ' <span class="duel-tot">' + one(tot) + "</span>" : "") + "</h3><ol>" + rows + "</ol></div>", tot: tot, any: any };
      };
      var A = team("a"), B = team("b");
      var done = n === 10, final = done && D.picks.every(function (id) { var g = live[byId(id).game]; return g && g.state === "post"; });
      var verdict = !done ? "" : final ? '<p class="duel-final">' + (A.tot === B.tot ? "A tie." : esc(A.tot > B.tot ? D.a : D.b) + " wins, " + one(Math.max(A.tot, B.tot)) + " to " + one(Math.min(A.tot, B.tot)) + ".") + "</p>"
        : '<p class="sos-note">' + (A.any || B.any ? "Live DraftKings points; it's final when the last game ends." : "Before the games, the numbers are each player's average. Points fill in as the games go.") + "</p>";
      html = '<section class="card sos-day">' + head + '<p class="duel-status' + (mine ? " mine" : "") + '" role="status">' + status + "</p>" + verdict + '<div class="duel-teams">' + A.html + B.html + "</div>" +
        (done ? '<div class="duel-again"><a class="btn go" href="./?s=' + esc(D.sport) + '">New duel</a><button type="button" class="btn" data-share>Share it</button></div>' : "") + '<p class="duel-err" role="alert" id="duel-err">' + esc(err) + "</p></section>";
      if (!done) {
        var list = avail().map(function (p) {
          return '<li><button type="button" class="duel-p" data-pick="' + esc(p.id) + '"' + (mine && !busy ? "" : " disabled") + ">" + face(SP, p, 34) + '<span class="sos-nm"><b>' + esc(p.n) + "</b><small>" + esc(p.t) + (p.pos && p.pos.length ? ", " + esc(p.pos.join("/")) : "") + ", " + esc(tip(p.lock)) + '</small></span><em>' + one(p.avg) + "<small>a game</small></em></button></li>";
        }).join("");
        html += '<section class="card sos-day"><div class="sos-h"><div><p class="sos-k">The pool</p><h2>Tonight\'s top players</h2></div><span class="sos-n">DraftKings points a game</span></div><ul class="duel-pool">' + list + "</ul></section>";
      }
    }
    main.innerHTML = html;
    var jf = document.getElementById("duel-join");
    if (jf) jf.addEventListener("submit", function (e) {
      e.preventDefault(); var nm = document.getElementById("duel-name").value.trim(); if (!nm) return;
      store.set("gtp-name", nm); err = "";
      rpc("duel_join", { p_code: CODE, p_device: device(), p_name: nm }).then(load, function (x) { err = x.message; draw(); });
    });
    countdown();
  }
  // the clock, each second; past it, this page makes the best-available pick for whoever's up (the server checks the time)
  var cd = null;
  function countdown() {
    clearInterval(cd);
    if (!D || !D.b || D.picks.length >= 10) return;
    cd = setInterval(function () {
      var el = document.getElementById("duel-clock"), left = Math.ceil((Date.parse(D.pick_at) + CLOCK - nowS()) / 1000);
      if (el) el.textContent = Math.max(0, left) + "s";
      if (left <= -1 && autoAt !== D.picks.length) {
        autoAt = D.picks.length;
        var best = avail().sort(function (x, y) { return y.avg - x.avg; })[0];
        if (best) rpc("duel_pick", { p_code: CODE, p_device: device(), p_pid: best.id, p_auto: true }).then(load, load);
      }
    }, 1000);
  }
  app.addEventListener("click", function (e) {
    var b = e.target.closest("[data-pick]");
    if (b && !busy) {
      busy = true; err = ""; draw();
      rpc("duel_pick", { p_code: CODE, p_device: device(), p_pid: b.dataset.pick, p_auto: false }).then(function () { busy = false; return load(); }, function (x) { busy = false; err = x.message; load(); });
      return;
    }
    if (e.target.closest("[data-share]")) {
      var url = location.origin + "/fantasy/duel/?c=" + CODE, text = D && D.picks.length === 10 ? "Our duel: " + D.a + " vs " + D.b + "." : (D ? D.a : "I") + " challenged you to a duel on tonight's games. Five players each, a minute a pick.";
      if (navigator.share) navigator.share({ title: "Duel", text: text, url: url }).catch(function () {});
      else if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { var bb = e.target.closest("[data-share]"); bb.textContent = "Link copied"; });
    }
  });

  /* ---------- box scores ---------- */
  function tick() {
    clearTimeout(liveT);
    var ids = {}; D.picks.forEach(function (id) { var p = byId(id); if (Date.now() >= Date.parse(p.lock) - 5 * 60e3) ids[p.game] = 1; });
    var list = Object.keys(ids).filter(function (id) { return !(live[id] && live[id].state === "post"); });
    if (!list.length) { if (!Object.keys(ids).length) liveT = setTimeout(tick, 5 * 60e3); return; }
    fetch(SUPA + "/functions/v1/fk-live?sport=" + D.sport + "&games=" + list.map(encodeURIComponent).join(",")).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (j && j.games) { Object.keys(j.games).forEach(function (id) { live[id] = j.games[id]; }); draw(); }
      var going = Object.keys(live).some(function (id) { return live[id].state === "in"; });
      liveT = setTimeout(tick, going ? 60e3 : 5 * 60e3);
    }).catch(function () { liveT = setTimeout(tick, 5 * 60e3); });
  }
})();
