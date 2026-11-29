/* Your Draft Lab leagues and your pools, for someone signed in (the site's one account). My teams and the home page
   both call Mine.mount, so the two can't drift.

   The leagues strip is Draft Lab's own (fantasy-kit/home.js: this week's score, and what's waiting on you); it needs
   the kit's sports and value files, loaded only once there's a session. The pools are a plain list: every bracket,
   survivor and pick'em pool, the pick'em group and the wins pools.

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
    survivor: ["March Madness survivor", "march-madness-survivor"], five: ["March Madness 5 teams", "five-teams"], nfl: ["NFL survivor", "nfl-survivor"], mmff: ["March Madness fantasy", "march-madness-fantasy"] };
  var count = function (n, one, many) { return n == null ? "" : n + " " + (n === 1 ? one : many); };

  function session() { try { return JSON.parse(localStorage.getItem("fk-auth:session") || "null"); } catch (e) { return null; /* private mode */ } }
  var uid = function () { var s = session(); return s ? String((s.user && s.user.id) || "me") : ""; };

  function pools(el, max) {
    var C = window.FK && window.FK.cloud;
    if (!C || !C.user || !C.user() || !el) return;
    var list = function (name) { return C.rpc(name).then(function (r) { return Array.isArray(r) ? r : []; }).catch(function () { return []; }); };
    return Promise.all([list("mm_pools_mine"), list("pk_groups_mine"), list("wn_mine")]).then(function (r) {
      // pools hidden on the Pools page (this browser's "ds-hidden") stay off this list
      var hid = {}; try { hid = (JSON.parse(localStorage.getItem("ds-hidden") || "null") || {}).pools || {}; } catch (e) { /* private mode */ }
      r = [["mm", r[0]], ["pk", r[1]], ["wn", r[2]]].map(function (x) { return x[1].filter(function (p) { return !hid[x[0] + ":" + p.id]; }); });
      var rows = r[0].map(function (p) { var g = GAME[p.kind] || ["Pool", ""]; return [g[1] ? "/pools/" + g[1] + "/?p=" + encodeURIComponent(p.id) : "/pools/", p.name, [g[0], count(p.members, "entry", "entries")]]; })
        .concat(r[1].map(function (g) { return ["/pickem/", g.name, ["NFL pick'em group", count(g.members, "member", "members")]]; }))
        .concat(r[2].map(function (p) { return ["/pools/wins/?p=" + encodeURIComponent(p.id), p.name, [(p.sport === "nba" ? "NBA" : "NFL") + (p.mode === "ou" ? " over/under pool" : " wins pool"), count(p.members, "entry", "entries")]]; }));
      if (!rows.length) { el.innerHTML = ""; el.hidden = true; return; }
      var shown = max ? rows.slice(0, max) : rows, more = rows.length - shown.length;
      el.innerHTML = '<div class="sec-h"><div><h2 id="mt-poolh">Your pools</h2><p>Brackets, survivor, pick\'em and wins pools you\'re in.</p></div><a href="/pools/">' + (more > 0 ? "All " + rows.length + " pools" : "All pools") + ' &rarr;</a></div><div class="mt-plist">' +
        shown.map(function (x) { return '<a class="mt-pool" href="' + esc(x[0]) + '"><span><b>' + esc(x[1] || "Pool") + "</b><small>" + esc(x[2].filter(Boolean).join(" · ")) + '</small></span><i aria-hidden="true">&rsaquo;</i></a>'; }).join("") + "</div>";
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
    return script("sports.js?v=20261121lg").then(function () { return script("value.js?v=20261124ij"); }).then(function () { return script("home.js?v=20261129sy"); })
      .then(function () { return window.FK && window.FK.home && o.leagues ? window.FK.home.mount(o.leagues) : null; })
      .then(function () { return pools(o.pools, o.max); })
      .then(function () {
        [o.leagues, o.pools].forEach(function (el) { if (el && el.querySelector("[data-mine-old]")) { el.innerHTML = ""; el.hidden = true; } });
        show(o); keep(o); return true;
      })
      .catch(function () { show(o); return false; /* the leagues and pools are extras: the page stands without them */ });
  }
  window.Mine = { mount: mount, GAME: GAME };
})();
