/* Keeper Court (fantasy/keeper-court/): who should each manager keep for 2027? Anyone picks up to the league's keeper
   count for every team, and the bars show what everyone picked. ?l=yoenis (the default) or ?l=rohan.
   The teams and their keeper options: fantasy-kit/data/mock-<league>.json (tools/league_mock.mjs). Positions and
   teams: the league's player pool. Votes: Supabase kc_vote / kc_tally / kc_mine (tools/keeper_court_supabase.sql),
   one ballot per team per device (gtp-device, shared with the other games); voting again replaces it. */
(function () {
  "use strict";
  var SUPA = "https://baxrczyufqbzrogftmyn.supabase.co", KEY = "sb_publishable_brDXGevzcoI7mBaPO7Plow_yaUy4gk4";
  var LEAGUES = { yoenis: { name: "Don't Forget to Wipe Yoenis", short: "Yoenis", pool: "mlb", page: "/yoenis/" }, rohan: { name: "Lige de Rohan", short: "Rohan", pool: "nfl", page: "/rohan/#drafts" } };
  var app = document.getElementById("app");
  var esc = function (v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var q = new URLSearchParams(location.search), L = LEAGUES[q.get("l")] ? q.get("l") : "yoenis", LG = LEAGUES[L];

  function device() {
    var id = null; try { id = JSON.parse(localStorage.getItem("gtp-device")); } catch (e) { /* none yet */ }
    if (!id) { id = window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now(); try { localStorage.setItem("gtp-device", JSON.stringify(id)); } catch (e) { /* private mode */ } }
    return id;
  }
  function rpc(fn, body) {
    var h = { apikey: KEY, "Content-Type": "application/json" };
    var call = function (x) { return fetch(SUPA + "/rest/v1/rpc/" + fn, { method: "POST", headers: x, body: JSON.stringify(body) }); };
    return call(h).then(function (r) { return r.status === 401 ? call(Object.assign({ Authorization: "Bearer " + KEY }, h)) : r; })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.status === 204 ? null : r.json(); });
  }

  var M, info = {}, tally = {}, mine = {}, open = {}, timers = {};
  Promise.all([
    fetch("data/mock-" + L + ".json", { cache: "no-cache" }).then(function (r) { return r.json(); }),
    fetch("data/" + LG.pool + ".json").then(function (r) { return r.json(); }).catch(function () { return null; }),
  ]).then(function (res) {
    M = res[0];
    if (res[1]) res[1].players.forEach(function (p) { info[p.id] = { pos: (p.pos || [])[0] || "", t: p.t || "" }; });
    draw();
    load();
  }).catch(function () { app.innerHTML = '<div class="wrap kc-load">The league didn\'t load. Try again in a minute.</div>'; });

  function load() {
    var dev = device();
    Promise.all([rpc("kc_tally", { p_league: L }), rpc("kc_mine", { p_league: L, p_device: dev })]).then(function (r) {
      tally = {}; (r[0] || []).forEach(function (x) { (tally[x.team] = tally[x.team] || { n: x.ballots, v: {} }).v[x.pid] = x.votes; });
      mine = {}; (r[1] || []).forEach(function (x) { mine[x.team] = x.picks; });
      draw();
    }, function () { var n = document.getElementById("kc-note"); if (n) n.textContent = "The votes aren't loading right now. Your picks still save on this device when it reconnects."; });
  }

  var K = function () { return M.rules.keepers; };
  function cost(o) {
    if (L === "yoenis") return "Round " + o.round + (o.year > 1 ? ", year " + o.year : "");
    return "$" + o.prev + " in 2026" + (o.kept ? ", kept then too" : o.how === "pickup" ? ", a pickup" : "");
  }
  function options(i) {
    var xs = (M.keep[i] || []).slice();
    return L === "yoenis" ? xs.sort(function (a, b) { return a.round - b.round || a.year - b.year; }) : xs.sort(function (a, b) { return b.prev - a.prev; });
  }

  function teamCard(t, i) {
    var T = tally[i] || { n: 0, v: {} }, my = mine[i] || [], k = K();
    var opts = options(i).map(function (o) {
      var on = my.indexOf(o.pid) >= 0, v = T.v[o.pid] || 0, pct = T.n ? Math.round(100 * v / T.n) : 0, p = info[o.pid] || {};
      return '<button type="button" class="kc-o' + (on ? " on" : "") + '" data-team="' + i + '" data-pid="' + esc(o.pid) + '" aria-pressed="' + on + '">' +
        '<span class="kc-n"><b>' + esc(o.n) + "</b><small>" + esc([p.pos, p.t].filter(Boolean).join(", ")) + "</small></span>" +
        '<span class="kc-c">' + esc(cost(o)) + "</span>" +
        '<span class="kc-bar" aria-hidden="true"><i style="width:' + pct + '%"></i></span><span class="kc-p">' + (T.n ? pct + "%" : "") + "</span></button>";
    }).join("");
    var top = Object.keys(T.v).sort(function (a, b) { return T.v[b] - T.v[a]; }).slice(0, k).map(function (pid) { var o = (M.keep[i] || []).filter(function (x) { return x.pid === pid; })[0]; return o ? o.n : ""; }).filter(Boolean);
    return '<details class="kc-team"' + (open[i] ? " open" : "") + ' data-i="' + i + '"><summary><span class="kc-tn"><b title="' + esc(t.name) + '">' + esc(t.name) + "</b><small>" + esc(t.owner || "") + "</small></span>" +
      '<span class="kc-ts">' + (my.length ? "Your picks: " + my.length + " of " + k : "Pick " + k) + "<small>" + (T.n ? T.n + " ballot" + (T.n === 1 ? "" : "s") + (top.length ? ": " + esc(top.join(", ")) : "") : "No ballots yet") + "</small></span></summary>" +
      '<div class="kc-opts">' + opts + '</div><p class="kc-msg" id="kc-msg-' + i + '" role="status"></p></details>';
  }

  function draw() {
    var k = K();
    app.innerHTML = '<div class="wrap kc-in"><p class="kc-crumb"><a href="/fantasy/">Draft Lab</a> / Keeper Court</p>' +
      '<h1 class="disp">Keeper Court</h1><p class="kc-lede">Who should each manager in ' + esc(LG.name) + " keep for 2027? Pick up to " + k + " for any team. Your picks save as you tap; the bars show the share of everyone's ballots that kept him.</p>" +
      '<div class="kc-tabs" role="group" aria-label="League">' + Object.keys(LEAGUES).map(function (key) { return '<a href="?l=' + key + '" aria-current="' + (key === L ? "page" : "false") + '">' + esc(LEAGUES[key].short) + "</a>"; }).join("") + "</div>" +
      '<div class="kc-list">' + M.teams.map(teamCard).join("") + "</div>" +
      '<p class="kc-note" id="kc-note">' + (L === "yoenis" ? "A keeper costs the round shown, from the 2026 draft or pickup, under the league's climbing rule." : "Prices are 2026's. The 2027 price follows the One-Third Compromise once ESPN posts its values in August.") +
      ' Then <a href="/fantasy/league-mock/?l=' + L + '">mock the 2027 draft</a> with the keepers you like, or see the <a href="' + LG.page + '">league page</a>.</p></div>';
  }

  app.addEventListener("toggle", function (e) { var d = e.target.closest && e.target.closest(".kc-team"); if (d) open[d.dataset.i] = d.open; }, true);
  app.addEventListener("click", function (e) {
    var b = e.target.closest(".kc-o"); if (!b) return;
    var i = +b.dataset.team, pid = b.dataset.pid, my = (mine[i] || []).slice(), at = my.indexOf(pid), msg = document.getElementById("kc-msg-" + i);
    if (at >= 0) my.splice(at, 1);
    else if (my.length >= K()) { if (msg) msg.textContent = "That's " + K() + " already. Take one off first."; return; }
    else my.push(pid);
    // the tally moves with you at once; the server's count comes back on the next load
    var T = tally[i] = tally[i] || { n: 0, v: {} }, had = (mine[i] || []).length > 0;
    if (!had && my.length) T.n++; if (had && !my.length) T.n = Math.max(0, T.n - 1);
    T.v[pid] = Math.max(0, (T.v[pid] || 0) + (at >= 0 ? -1 : 1));
    // redraw just this team, and keep the focus on the same player for a keyboard
    mine[i] = my; open[i] = true;
    var card = app.querySelector('.kc-team[data-i="' + i + '"]');
    if (card) { card.outerHTML = teamCard(M.teams[i], i); var nb = app.querySelector('.kc-team[data-i="' + i + '"] .kc-o[data-pid="' + pid + '"]'); if (nb) nb.focus({ preventScroll: true }); } else draw();
    var m = document.getElementById("kc-msg-" + i); if (m) m.textContent = "Saving…";
    clearTimeout(timers[i]);
    timers[i] = setTimeout(function () {
      rpc("kc_vote", { p_league: L, p_team: i, p_device: device(), p_picks: my }).then(function () { var x = document.getElementById("kc-msg-" + i); if (x) x.textContent = my.length ? "Saved." : "Ballot cleared."; },
        function () { var x = document.getElementById("kc-msg-" + i); if (x) x.textContent = "Couldn't save. Tap again to retry."; });
    }, 500);
  });
})();
