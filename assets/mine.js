/* Your Draft Lab leagues and your pools, for someone signed in (the site's one account). My teams and the home page
   both call Mine.mount, so the two can't drift.

   The leagues strip is Draft Lab's own (fantasy-kit/home.js: this week's score, and what's waiting on you); it needs
   the kit's sports and value files, loaded only once there's a session. The pools are every bracket, survivor and
   pick'em pool, the pick'em group and the wins pools, each with where it stands for you, worked out the way the Pools
   page does it (fantasy-kit/pools-core.js and wins-core.js status): the ones waiting on your picks first, soonest due
   first, with when it's due; then the rest as they came.

   Mine.mount({ leagues: el, pools: el, wrap: el, max: 4, cache: "home" })
     leagues, pools   the two boxes to fill (each stays hidden when there's nothing for it)
     wrap             optional: a parent that shows only when either box does
     max              optional: list at most this many pools, with a link to the rest
     cache            optional: remember what was drawn under this name and paint it at once on the next visit, so a
                      block above the fold doesn't push the page down when it loads */
(function () {
  "use strict";
  var HERE = (document.currentScript && document.currentScript.src) || "";
  var KIT = HERE ? HERE.replace(/assets\/mine\.js.*$/, "fantasy-kit/") : "/fantasy-kit/";
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var script = function (src) { return new Promise(function (ok, bad) { var s = document.createElement("script"); s.src = KIT + src; s.onload = ok; s.onerror = function () { bad(new Error(src)); }; document.head.appendChild(s); }); };
  // each pool game's name and address, as fantasy-kit/pools.js has them (KIND, SPORT and SLUG there: keep these in step)
  var GAME = { bowls: ["Bowl pick'em", "bowls"], cfpo: ["College Football Playoff bracket", "cfp-bracket"], nflpo: ["NFL playoff bracket", "nfl-bracket"], nflff: ["NFL playoff fantasy", "nfl-playoff-fantasy"],
    squares: ["Super Bowl squares", "squares"], props: ["Super Bowl prop sheet", "props"], oscars: ["Oscars ballot", "oscars"], bracket: ["March Madness bracket", "march-madness"],
    survivor: ["March Madness survivor", "march-madness-survivor"], five: ["March Madness 5 teams", "five-teams"], calcutta: ["March Madness Calcutta", "calcutta"], bracketology: ["Bracketology", "bracketology"], nfl: ["NFL survivor", "nfl-survivor"], mmff: ["March Madness fantasy", "march-madness-fantasy"], seedline: ["Opening Weekend", "seed-line-draft"] };
  var count = function (n, one, many) { return n == null ? "" : n + " " + (n === 1 ? one : many); };
  // a deadline as the Pools page writes it: the day and time this week, the date after that (Eastern)
  var ET = { timeZone: "America/New_York" };
  var dueText = function (t) {
    var d = new Date(t);
    return t - Date.now() < 6 * 864e5 ? d.toLocaleString("en-US", Object.assign({ weekday: "short", hour: "numeric", minute: "2-digit" }, ET)).replace(":00 ", " ")
      : d.toLocaleDateString("en-US", Object.assign({ month: "short", day: "numeric" }, ET));
  };
  // the little label on a pool: due (in red), won, out; nothing for a pool that's fine as it is. data-ys: left out of
  // what's remembered for the next visit, since it's worked out fresh each time
  var pill = function (x) {
    if (!x) return "";
    if (x.tone === "todo") return '<em class="mt-due" data-ys>' + esc(x.due ? "Due " + dueText(x.due) : "Your pick") + "</em>";
    if (x.tone === "won") return '<em class="mt-due won" data-ys>Won</em>';
    if (x.tone === "out") return '<em class="mt-due out" data-ys>Out</em>';
    return "";
  };
  var winsWhat = function (p) { return p.sport === "tennis" ? "Slam draft" : (p.sport === "nba" ? "NBA" : "NFL") + (p.mode === "ou" ? " over/under pool" : " wins pool"); };

  // where each pool stands for you: a board per pool (the same call the Pools page makes), the pick'em week, a wins
  // pool's draft. Oscars ballots and NFL playoff fantasy need more than the board to say, so they go without.
  function standing(C, mm, pk, wn, boards) {
    var P = window.FK && window.FK.pools, W = window.FK && window.FK.wins, now = Date.now();
    var one = function (p) {
      if (!P || p.kind === "oscars" || p.kind === "nflff") return Promise.resolve(null);
      return C.rpc("mm_board", { p_pool: p.id }).then(function (b) { if (b && b.ok) boards[p.id] = b; return b && b.ok ? P.status(b, now, null) : null; }).catch(function () { return null; });
    };
    var week = !pk.length ? Promise.resolve(null) : C.rpc("pk_board", {}).then(function (b) {
      var gs = (b && b.games) || [], todo = gs.filter(function (g) { return !g.locked && g.spread != null && !g.pick; });
      if (!gs.length) return null;
      var picked = gs.filter(function (g) { return g.pick; }).length, wk = b.week ? "Week " + b.week : "This week";
      return { text: wk + ": " + picked + " of " + gs.length + " picked", tone: todo.length ? "todo" : "ok", due: todo.length ? Math.min.apply(null, todo.map(function (g) { return Date.parse(g.kickoff); })) : null };
    }).catch(function () { return null; });
    return Promise.all([Promise.all(mm.map(one)), week]).then(function (r) { return { mm: r[0], pk: r[1], wn: wn.map(function (p) { return W ? W.status(p) : null; }) }; });
  }

  function session() { try { return JSON.parse(localStorage.getItem("fk-auth:session") || "null"); } catch (e) { return null; /* private mode */ } }
  var uid = function () { var s = session(); return s ? String((s.user && s.user.id) || "me") : ""; };

  // Every pool you're in with its board and where it stands: { mm, pk, wn, st, boards, at }. null when signed out.
  // The home page's scoreboard strip (assets/scoreboard.js, its Pools view) reads the same thing through Mine.feed.
  var fed = null;
  function load() {
    var C = window.FK && window.FK.cloud;
    if (!C || !C.user || !C.user()) return Promise.resolve(null);
    var list = function (name) { return C.rpc(name).then(function (r) { return Array.isArray(r) ? r : []; }).catch(function () { return []; }); };
    return Promise.all([list("mm_pools_mine"), list("pk_groups_mine"), list("wn_mine")]).then(function (r) {
      // pools hidden on the Pools page (this browser's "ds-hidden") stay off this list
      var hid = {}; try { hid = (JSON.parse(localStorage.getItem("ds-hidden") || "null") || {}).pools || {}; } catch (e) { /* private mode */ }
      r = [["mm", r[0]], ["pk", r[1]], ["wn", r[2]]].map(function (x) { return x[1].filter(function (p) { return !hid[x[0] + ":" + p.id]; }); });
      var boards = {};
      return standing(C, r[0], r[1], r[2], boards).then(function (s) { return (fed = { mm: r[0], pk: r[1], wn: r[2], st: s, boards: boards, at: Date.now() }); });
    });
  }
  function pools(el, max) {
    if (!el) return;
    return load().then(function (f) {
      if (!f) return;
      var r = [f.mm, f.pk, f.wn], s = f.st;
      // a row: link, name, what it is, and where it stands (its status text stands in for the entry count when there is one)
      var rows = r[0].map(function (p, i) { var g = GAME[p.kind] || ["Pool", ""], x = s.mm[i]; return [g[1] ? "/pools/" + g[1] + "/?p=" + encodeURIComponent(p.id) : "/pools/", p.name, [g[0], x && x.text ? x.text : count(p.members, "entry", "entries")], x]; })
        .concat(r[1].map(function (g, i) { var x = i === 0 ? s.pk : null; return ["/pickem/", g.name, ["NFL pick'em group", x && x.text ? x.text : count(g.members, "member", "members")], x]; }))
        .concat(r[2].map(function (p, i) { var x = s.wn[i]; return ["/pools/wins/?p=" + encodeURIComponent(p.id), p.name, [winsWhat(p), x && x.text ? x.text : count(p.members, "entry", "entries")], x]; }));
      // waiting on you first, soonest due first; then the rest as they came
      rows = rows.map(function (x, i) { return { r: x, i: i }; }).sort(function (a, b) {
        var ta = a.r[3] && a.r[3].tone === "todo", tb = b.r[3] && b.r[3].tone === "todo";
        return (tb - ta) || (ta && tb ? ((a.r[3].due || Infinity) - (b.r[3].due || Infinity)) : 0) || (a.i - b.i);
      }).map(function (x) { return x.r; });
      var todo = rows.filter(function (x) { return x[3] && x[3].tone === "todo"; });
      if (!rows.length) { el.innerHTML = ""; el.hidden = true; return; }
      var shown = max ? rows.slice(0, max) : rows, more = rows.length - shown.length;
      el.innerHTML = '<div class="sec-h"><div><h2 id="mt-poolh">Your pools</h2><p>' + (todo.length ? '<span data-ys><b class="mt-todo">' + (todo.length === 1 ? "1 needs your picks" : todo.length + " need your picks") + "</b>" + (todo[0][3].due ? ", the first due " + esc(dueText(todo[0][3].due)) : "") + ". </span>" : "") + 'Brackets, survivor, pick\'em and wins pools you\'re in.</p></div><a href="/pools/">' + (more > 0 ? "All " + rows.length + " pools" : "All pools") + ' &rarr;</a></div><div class="mt-plist">' +
        shown.map(function (x) { return '<a class="mt-pool' + (x[3] && x[3].tone === "todo" ? " todo" : "") + '" href="' + esc(x[0]) + '"><span><b>' + esc(x[1] || "Pool") + "</b><small>" + esc(x[2].filter(Boolean).join(" · ")) + "</small></span>" + pill(x[3]) + '<i aria-hidden="true">&rsaquo;</i></a>'; }).join("") + "</div>";
      el.hidden = false;
    });
  }

  // what was drawn last time, kept per account: the scores are left out (they are worked out fresh each visit)
  function keyOf(o) { return o.cache && uid() ? "ds-mine:" + o.cache + ":" + uid() : ""; }
  function paint(o) {
    var k = keyOf(o); if (!k) return;
    var c = null; try { c = JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { /* private mode */ }
    if (!c) return;
    // the hidden marker goes when the box is drawn fresh; if it is still there afterward, the account has nothing for it now
    [["leagues", c.l], ["pools", c.p]].forEach(function (x) { var el = o[x[0]]; if (el && x[1]) { el.innerHTML = x[1] + "<i data-mine-old hidden></i>"; el.hidden = false; } });
    show(o);
  }
  function keep(o) {
    var k = keyOf(o); if (!k) return;
    var html = function (el) {
      if (!el || el.hidden) return "";
      var c = el.cloneNode(true);
      c.querySelectorAll("[data-ys]").forEach(function (x) { x.innerHTML = ""; });
      c.querySelectorAll(".ym-attention").forEach(function (x) { x.remove(); });
      return c.innerHTML;
    };
    try { localStorage.setItem(k, JSON.stringify({ l: html(o.leagues), p: html(o.pools) })); } catch (e) { /* full, or private mode */ }
  }
  function show(o) { if (o.wrap) o.wrap.hidden = !((o.leagues && !o.leagues.hidden) || (o.pools && !o.pools.hidden)); }

  // the hidden leagues and pools arriving from another device (assets/account.js): draw both boxes again
  var last = null;
  window.addEventListener("dsolar:sync", function (e) { if (last && ((e.detail && e.detail.keys) || []).indexOf("ds-hidden") >= 0) mount(last); });
  function mount(o) {
    o = o || {};
    if (!session()) return Promise.resolve(false);
    last = o;
    paint(o);
    return script("sports.js?v=20261130sr").then(function () { return script("value.js?v=20261130pj2"); }).then(function () { return script("home.js?v=20261130sl"); })
      // the pools' rules, for where each pool stands (a missing one only costs the labels)
      .then(function () { return Promise.all([script("pools-core.js?v=20261218bw"), script("wins-core.js?v=20261216ao")]).catch(function () { return null; }); })
      .then(function () { return window.FK && window.FK.home && o.leagues ? window.FK.home.mount(o.leagues) : null; })
      .then(function () { return pools(o.pools, o.max); })
      .then(function () {
        [o.leagues, o.pools].forEach(function (el) { if (el && el.querySelector("[data-mine-old]")) { el.innerHTML = ""; el.hidden = true; } });
        show(o); keep(o); return true;
      })
      .catch(function () { show(o); return false; /* the leagues and pools are extras: the page stands without them */ });
  }
  // what load() has, once the page's mount is through; asked for again when it's older than maxAge (ms)
  var mounted = Promise.resolve(false);
  function feed(maxAge) {
    return mounted.then(function () { return fed && Date.now() - fed.at < (maxAge || 0) ? fed : session() ? load() : null; });
  }
  window.Mine = { mount: function (o) { return (mounted = mount(o)); }, feed: feed, dueText: dueText, GAME: GAME };
})();
