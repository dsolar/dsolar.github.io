/* Draws one project card from an entry in assets/projects.js. Used by the home page and the kids page.
   ProjectCards.card(project, { showHidden, base, order }): showHidden opens hidden apps (the home page's app code);
   base prefixes the project's relative links and cover (the kids page passes "/");
   order is its spot in the home page's batting order, shown before its type. */
(function () {
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var slug = function (url) { return String(url || "").replace(/\/+$/, "").split("/").pop().replace(/\.html$/, "") || ""; };
  var list = function (items) {
    if (items.length < 2) return items.join("");
    return items.slice(0, -1).join(", ") + " and " + items[items.length - 1];
  };

  // NFL logos from ESPN's image service: a 64px copy for a 22px spot, and the dark-background version in dark mode
  var nflLogo = function (abbr) {
    var a = (abbr === "WAS" ? "wsh" : String(abbr).toLowerCase());
    var url = function (v) { return "https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/" + v + "/" + a + ".png&w=64&h=64"; };
    return '<picture class="mu-logo"><source media="(prefers-color-scheme: dark)" srcset="' + esc(url("500-dark")) + '">'
      + '<img src="' + esc(url("500")) + '" alt="" width="22" height="22" loading="lazy" data-abbr="' + esc(abbr) + '"></picture>';
  };
  var matchups = function (p) {
    if (!p.matchups || !p.matchups.length) return "";
    return '<div class="matchups"><p class="matchups-label">Famous calls inside</p><ul>' + p.matchups.map(function (m) {
      return '<li><span class="mu-teams">' + nflLogo(m.you) + "<b>" + esc(m.you) + "</b><span>" + (m.home || m.neutral ? "vs" : "at") + "</span>"
        + nflLogo(m.opp) + "<b>" + esc(m.opp) + "</b></span><span class=\"mu-label\">" + esc(m.label) + "</span></li>";
    }).join("") + "</ul></div>";
  };
  function card(p, opts) {
    opts = opts || {};
    var showHidden = !!opts.showHidden;
    // Relative links and covers get the page's base ("/" on pages below the home page); full addresses don't.
    var at = function (u) { return u && opts.base && !/^([a-z]+:|\/|#)/i.test(u) ? opts.base + u : u; };
    var building = p.status === "building";
    var accessible = !building || (showHidden && p.hidden);
    var cover = p.cover || {};
    var style = (cover.bg ? "--cover-bg:" + cover.bg + ";" : "") + (cover.band ? "--cover-band:" + cover.band : "");
    var art = cover.image
      ? '<img src="' + esc(at(cover.image)) + '" alt="" loading="lazy" width="1040" height="780">'
      : '<span class="typeset">' + esc(p.title) + "</span>";
    var facts = (p.facts || []).map(function (f) {
      return "<div><dt>" + esc(f[1]) + "</dt><dd>" + esc(f[0]) + "</dd></div>";
    }).join("");
    var url = at(p.url);
    // Its spot in the batting order ("The lineup"), when the page passes one
    var order = opts.order ? '<span class="order" aria-hidden="true">' + esc(opts.order) + "</span>" : "";
    var title = !accessible ? esc(p.title) : '<a href="' + esc(url) + '">' + esc(p.title) + "</a>";
    var id = p.external ? slug(p.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")) : slug(p.url);
    return '<article class="entry' + (p.spotlight ? ' spotlight' : '') + '" id="' + esc(id) + '" data-type="' + esc(p.type) + '" style="' + esc(style) + '">'
      + '<div class="entry-meta">' + order + '<span class="type">' + esc(p.hub ? "Hub" : p.type) + "</span>" + (p.featured ? '<span class="featured-tag">Featured</span>' : '')
      + (building ? '<span class="state">In progress</span>' : p.tag ? '<span class="tag"' + fattr(p) + ">" + esc(p.tag) + "</span>" : "") + "</div>"
      + (!accessible ? '<div class="entry-cover" aria-hidden="true">' + art + '<span class="band"></span></div>'
                  : '<a class="entry-cover" href="' + esc(url) + '" tabindex="-1" aria-hidden="true">' + art + '<span class="band"></span></a>')
      + '<div class="entry-body"><h3>' + title + "</h3>"
      + (p.question ? '<p class="question">' + esc(p.question) + "</p>" : "")
      + '<p class="summary">' + esc(p.summary) + "</p>"
      + (facts ? '<dl class="facts">' + facts + "</dl>" : "")
      + (!accessible ? "" : '<div class="actions"><a class="btn" href="' + esc(url) + '"><span class="dot" aria-hidden="true"></span>' + esc(p.action || ({"Fantasy Leagues":"View League","Simulations":"Run Simulation","Games":"Play Game","Social Tools":"Open Tool"}[p.type] || "Explore Project")) + (p.external ? " ↗" : "") + "</a></div>")
      + (p.stack && p.stack.length ? '<p class="stack">Built with ' + esc(list(p.stack)) + "</p>" : "")
      + "</div>" + matchups(p) + "</article>";
  }

  // A compact home page tile: cover, type, name and one line. The whole tile is the link.
  // ProjectCards.tile(project, { showHidden, base, order }) takes the same options as card().
  function tile(p, opts) {
    opts = opts || {};
    var at = function (u) { return u && opts.base && !/^([a-z]+:|\/|#)/i.test(u) ? opts.base + u : u; };
    var building = p.status === "building";
    var accessible = !building || (!!opts.showHidden && p.hidden);
    var cover = p.cover || {};
    var style = (cover.bg ? "--cover-bg:" + cover.bg + ";" : "") + (cover.band ? "--cover-band:" + cover.band : "");
    var art = cover.image
      ? '<img src="' + esc(at(cover.image)) + '" alt="" loading="lazy" width="1040" height="780">'
      : '<span class="tile-typeset">' + esc(p.title) + "</span>";
    var badge = building ? "In progress" : p.hidden && !p.members ? "Hidden" : p.daily ? "Daily" : p.tag || "";
    var order = opts.order ? '<span class="tile-order" aria-hidden="true">' + esc(opts.order) + "</span>" : "";
    var id = p.external ? slug(p.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")) : slug(p.url);
    var tag = accessible ? "a" : "div";
    return '<li class="tile-item" id="' + esc(id) + '" data-type="' + esc(p.type) + '">'
      + "<" + tag + ' class="tile' + (accessible ? "" : " is-off") + '"' + (accessible ? ' href="' + esc(at(p.url)) + '"' : "") + ' style="' + esc(style) + '">'
      // the number and the badge sit in the card's own line, not on the cover art, where they hid the cover's title
      + '<span class="tile-cover">' + art + "</span>"
      + '<span class="tile-body"><span class="tile-meta">' + order + '<span class="tile-type">' + esc(p.hub ? "Hub" : p.type) + "</span>" + (badge ? '<span class="tile-badge"' + (badge === p.tag ? fattr(p) : "") + ">" + esc(badge) + "</span>" : "") + '</span><h3 class="tile-title">' + esc(p.title) + (p.external ? " ↗" : "") + "</h3>"
      + (p.line ? '<span class="tile-line">' + esc(p.line) + "</span>" : "") + "</span>"
      + "</" + tag + "></li>";
  }

  // "Updated daily" made real: a project with fresh: [file, message] gets data-fresh on its tag, and fresh() swaps the
  // tag for when that file last changed. One call to GitHub's commit list (the hubs' update commits are in its last
  // hundred), one more per hub missing from it, all kept for 20 minutes so the page doesn't spend GitHub's hourly limit.
  function fattr(p) { return p.fresh ? ' data-fresh="' + esc(p.fresh[0]) + '" data-fresh-msg="' + esc(p.fresh[1]) + '"' : ""; }
  var API = "https://api.github.com/repos/dsolar/dsolar.github.io/commits?per_page=";
  var getJSON = function (u) { return fetch(u).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); };
  function ago(t) {
    var m = Math.max(1, Math.round((Date.now() - t) / 60000));
    if (m < 60) return "Updated " + m + " min ago";
    var h = Math.round(m / 60); if (h < 36) return "Updated " + h + (h === 1 ? " hour ago" : " hours ago");
    var d = Math.round(h / 24); return "Updated " + d + (d === 1 ? " day ago" : " days ago");
  }
  // Dec. 2026: David prefers the plain tags ("Updated daily"); nobody needs to know to the minute when a feed last ran.
  // The live times are off; the tag shows as written. (FRESH_LIVE = true turns them back on.)
  var FRESH_LIVE = false;
  function fresh(root) {
    if (!FRESH_LIVE) return;
    var els = Array.prototype.slice.call((root || document).querySelectorAll("[data-fresh]"));
    if (!els.length || !window.fetch) return;
    var KEY = "ds-fresh-v1", cache = {};
    try { cache = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
    var paint = function (times) {
      els.forEach(function (el) {
        var t = times[el.getAttribute("data-fresh")];
        if (!t) return;
        el.textContent = ago(t);
        el.title = "Data last updated " + new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      });
    };
    if (cache.at && Date.now() - cache.at < 20 * 60e3 && cache.times) return paint(cache.times);
    var want = {};
    els.forEach(function (el) { want[el.getAttribute("data-fresh")] = el.getAttribute("data-fresh-msg"); });
    getJSON(API + "100").then(function (list) {
      if (!list) return;
      var times = {};
      list.forEach(function (c) {
        var msg = (c.commit && c.commit.message) || "", t = Date.parse(c.commit && c.commit.committer && c.commit.committer.date);
        Object.keys(want).forEach(function (f) { if (!times[f] && msg.indexOf(want[f]) === 0) times[f] = t; });
      });
      var missing = Object.keys(want).filter(function (f) { return !times[f]; });
      return Promise.all(missing.map(function (f) {
        return getJSON(API + "1&path=" + encodeURIComponent(f)).then(function (c) { var t = c && c[0] && Date.parse(c[0].commit.committer.date); if (t) times[f] = t; });
      })).then(function () {
        try { localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), times: times })); } catch (e) {}
        paint(times);
      });
    });
  }

  window.ProjectCards = { card: card, tile: tile, esc: esc, fresh: fresh };
})();
