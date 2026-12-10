/* Shared player card for the hubs (and later Draft Lab): one frame, tabs per kind of data.
   window.PCard.html(o) returns the card's markup for a hub's <dialog id="card"> body:
     o.face     markup for the headshot (the hub's own face())
     o.name     player name (plain text)
     o.color    team color, for the ring around the face
     o.team     markup for the team (logo + name, maybe a link)
     o.meta     [strings]  position, age, class, size...
     o.chips    [[text, kind]]  kind: "inj" (amber), "tag" (blue), "" (plain); text is plain
     o.badge    markup shown first in the chips row (where he's rostered, in a fantasy league)
     o.head     [{v, l, tone}]  up to four headline numbers; tone "up" / "dn" colors the number
     o.tabs     [{id, label, html}]  in the shared order: Overview, Stats, Skills, Shooting, Tracking, Contract, Draft
     o.tab      the tab to open (falls back to the first; the last tab picked is remembered across cards)
     o.foot     markup under the tabs (buttons, notes)
     o.follow   {sport: "nba-p", id, name, info} the Follow button for this player (assets/follow.js)
     o.fantasy  {sport: "nba" | "nfl" | "mlb" | "nhl" | "cbb" | "cfb", id} or, where the hub's ids aren't Draft Lab's
                (the NFL), {sport, name, pos}: a line under the tabs with his fantasy numbers and a link to his card
                in Draft Lab. It shows only for players Draft Lab has (see "the fantasy line" below)
   Pieces for the panes: PCard.sec, PCard.bars, PCard.line, PCard.facts, PCard.spec, PCard.table.
   Tabs use [data-ctab] buttons and [data-pane] panes (the NBA Hub's existing contract); clicks are handled here. */
(function () {
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var last = null;
  try { last = sessionStorage.getItem("pcard.tab"); } catch (e) {}

  function html(o) {
    var tabs = (o.tabs || []).filter(function (t) { return t && t.html; });
    var want = o.tab || last, cur = tabs.some(function (t) { return t.id === want; }) ? want : tabs.length ? tabs[0].id : null;
    var h = '<div class="pc"><div class="pc-hd" style="--tc:' + esc(o.color || "var(--ink)") + '"><div class="pc-face">' + (o.face || "") + "</div><div><h3>" + esc(o.name) + "</h3>" +
      '<div class="pc-meta">' + (o.team ? '<span class="pc-tm">' + o.team + "</span>" : "") + (o.meta || []).filter(Boolean).map(function (m) { return "<span>" + esc(m) + "</span>"; }).join("") + "</div>" +
      // follow: {sport: "nba-p", id, name, info: {t, espn, href}} adds the shared Follow button (assets/follow.js)
      (o.follow && window.Follow ? '<div class="pc-fol">' + window.Follow.star(o.follow.sport, o.follow.id, o.follow.name || o.name, "", o.follow.info) + "</div>" : "") + "</div></div>";
    var chips = (o.chips || []).filter(function (c) { return c && c[0]; });
    // o.badge: markup for where he stands (a fantasy card's "On <team>" or "Free agent"), first in the chips row
    if (chips.length || o.badge) h += '<div class="pc-chips">' + (o.badge ? '<span class="pc-badge">' + o.badge + "</span>" : "") + chips.map(function (c) { return '<span class="pc-chip' + (c[1] ? " " + c[1] : "") + '">' + esc(c[0]) + "</span>"; }).join("") + "</div>";
    var head = (o.head || []).filter(function (x) { return x && x.v != null && x.v !== ""; }).slice(0, 4);
    if (head.length) h += '<div class="pc-head" style="--n:' + head.length + '">' + head.map(function (x) { return "<div><b" + (x.tone ? ' class="' + x.tone + '"' : "") + ">" + esc(x.v) + "</b><span>" + esc(x.l) + "</span></div>"; }).join("") + "</div>";
    if (tabs.length > 1) h += '<div class="ctabs pc-tabs" role="tablist">' + tabs.map(function (t) { return '<button type="button" role="tab" data-ctab="' + t.id + '" aria-selected="' + (t.id === cur) + '">' + esc(t.label) + "</button>"; }).join("") + "</div>";
    h += tabs.map(function (t) { return '<div class="cpane pc-pane" data-pane="' + t.id + '"' + (t.id === cur ? "" : " hidden") + ">" + t.html + "</div>"; }).join("");
    var f = o.fantasy;
    if (f && f.sport && (f.id != null || f.name)) h += '<div class="pc-fan" hidden data-fs="' + esc(f.sport) + '"' + (f.id != null ? ' data-fid="' + esc(f.id) + '"' : "") + (f.name ? ' data-fname="' + esc(f.name) + '"' : "") + (f.pos ? ' data-fpos="' + esc(f.pos) + '"' : "") + "></div>";
    if (o.foot) h += '<div class="pc-foot">' + o.foot + "</div>";
    return h + "</div>";
  }

  // a section label, with an optional note on the right ("percentile vs guards")
  function sec(title, aside) { return '<p class="pc-sec"><span>' + esc(title) + "</span>" + (aside ? "<em>" + esc(aside) + "</em>" : "") + "</p>"; }

  // percentile color: blue below average, gray around it, red above
  function color(v) {
    var t = Math.max(0, Math.min(100, v)) / 100, mx = function (a, b, k) { return Math.round(a + (b - a) * k); };
    var c = t < 0.5 ? [mx(47, 190, t * 2), mx(107, 196, t * 2), mx(181, 206, t * 2)] : [mx(190, 198, (t - 0.5) * 2), mx(196, 12, (t - 0.5) * 2), mx(206, 48, (t - 0.5) * 2)];
    return "rgb(" + c.join(",") + ")";
  }
  // rows: [{label, sub, pct}] (pct 0-100; null rows are skipped). The shared percentile row.
  function bars(rows) {
    return '<div class="pc-bars">' + rows.filter(function (r) { return r && r.pct != null && isFinite(r.pct); }).map(function (r) {
      var v = Math.round(r.pct);
      return '<div class="pc-pr"><span class="l">' + esc(r.label) + (r.sub != null && r.sub !== "" ? "<small>" + esc(r.sub) + "</small>" : "") + '</span><span class="bar"><i style="width:' + Math.max(3, v) + "%;background:" + color(v) + '"></i></span><span class="n">' + v + "</span></div>";
    }).join("") + "</div>";
  }
  // the next game: {when: [line1, line2], what: markup, sub: text, right: text}
  function line(g) {
    return '<div class="pc-line"><span class="when">' + (g.when || []).map(esc).join("<br>") + '</span><span class="what">' + (g.what || "") + (g.sub ? "<small>" + esc(g.sub) + "</small>" : "") + "</span>" + (g.right ? '<span class="r">' + esc(g.right) + "</span>" : "") + "</div>";
  }
  // small facts, three across: [[value, label], ...]
  function facts(list) {
    return '<div class="pc-facts">' + list.filter(function (x) { return x && x[0] != null && x[0] !== ""; }).map(function (x) { return "<div><b>" + esc(x[0]) + "</b><span>" + (x[2] ? x[1] : esc(x[1])) + "</span></div>"; }).join("") + "</div>";
  }
  // a spec sheet: label on the left, value on the right, one per line: [[label, value], ...] (value may be markup when x[2])
  function spec(list) {
    return '<dl class="pc-spec">' + list.filter(function (x) { return x && x[1] != null && x[1] !== ""; }).map(function (x) { return "<div><dt>" + esc(x[0]) + "</dt><dd>" + (x[2] ? x[1] : esc(x[1])) + "</dd></div>"; }).join("") + "</dl>";
  }
  // a compact table that scrolls sideways: head [labels], rows [[cells]] (cells are text), cur = index of the row to bold
  function table(head, rows, cur) {
    return '<div class="pc-tw"><table><thead><tr>' + head.map(function (x) { return "<th>" + esc(x) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      rows.map(function (r, i) { return "<tr" + (i === cur ? ' class="cur"' : "") + ">" + r.map(function (c) { return "<td>" + esc(c) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table></div>";
  }

  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".pc [data-ctab], .pgw [data-ctab]");
    if (!b) return;
    var root = b.closest(".pc, .pgw"), id = b.getAttribute("data-ctab"), game = root.classList.contains("pgw");
    root.querySelectorAll("[data-ctab]").forEach(function (x) { if (x.closest(".pc, .pgw") === root) x.setAttribute("aria-selected", x === b); });
    root.querySelectorAll("[data-pane]").forEach(function (p) { if (p.closest(".pc, .pgw") === root) p.hidden = p.getAttribute("data-pane") !== id; });
    if (game) { gameLast = id; try { sessionStorage.setItem("pgame.tab", id); } catch (err) {} }
    else { last = id; try { sessionStorage.setItem("pcard.tab", id); } catch (err) {} }
  });

  // The shared game page: a scoreboard header, up to four numbers, the win-probability bar, then tabs in the same order
  // on every hub (Matchup, Players, Injuries, Betting, Details). o:
  //   away, home   {logo, name, rec, href, score, color}   (score shows once the game is live or final)
  //   at           "at" or "vs" (neutral site)
  //   status       markup: tip time and TV, "Final", or the live clock
  //   meta         [markup]  week, conference game, venue...
  //   head         [{v, l, tone, html}]  the hub's line, the book's line, the total, a market price
  //   prob         {away: 0-1, src: "Hub" / "Kalshi"}  the bar under the numbers
  //   verdict      markup: one line on what the numbers say ("BYU by 2.5, projected 76-73")
  //   tabs         [{id, label, html}]  ids: matchup, players, injuries, betting, details (others allowed)
  //   tab          the tab to open (else the last one picked on any game page, else the first)
  //   before       markup above the header (a back link, the matchup pickers)
  var gameLast = null;
  try { gameLast = sessionStorage.getItem("pgame.tab"); } catch (e) {}
  function game(o) {
    var side = function (t, k) {
      var sc = t.score != null && t.score !== "" ? '<b class="pg-sc">' + esc(t.score) + "</b>" : "";
      return '<a class="pg-t pg-' + k + (t.won ? " won" : "") + '" href="' + esc(t.href || "#") + '" style="--tc:' + esc(t.color || "var(--ink)") + '"><span class="pg-logo">' + (t.logo || "") + '</span><span class="pg-nm"><b>' + esc(t.name) + "</b><small>" + esc(t.rec || "") + "</small></span>" + sc + "</a>";
    };
    var head = (o.head || []).filter(function (x) { return x && x.v != null && x.v !== ""; }).slice(0, 4);
    var tabs = (o.tabs || []).filter(function (t) { return t && t.html; });
    // a link can name the tab to open (#/game/<id>?tab=injuries, from the slate's injury counts)
    var named = /(?:^|&)tab=([a-z]+)/.exec(typeof location !== "undefined" ? (location.hash || "").split("?").slice(1).join("&") : "");
    var want = o.tab || (named && named[1]) || gameLast, cur = tabs.some(function (t) { return t.id === want; }) ? want : tabs.length ? tabs[0].id : null;
    var pr = o.prob && o.prob.away != null && isFinite(o.prob.away) ? Math.max(0, Math.min(1, o.prob.away)) : null;
    var pc = function (x) { return x >= 0.995 ? ">99%" : x <= 0.005 ? "<1%" : Math.round(x * 100) + "%"; };
    var h = (o.before || "") + '<div class="pgw"><section class="pg">' +
      '<p class="pg-status">' + (o.status || "") + ((o.meta || []).filter(Boolean).length ? '<span class="pg-meta">' + o.meta.filter(Boolean).join(" · ") + "</span>" : "") + "</p>" +
      '<div class="pg-teams">' + side(o.away, "a") + '<span class="pg-at">' + esc(o.at || "at") + "</span>" + side(o.home, "h") + "</div>" +
      (o.verdict ? '<p class="pg-verdict">' + o.verdict + "</p>" : "") +
      (head.length ? '<div class="pc-head" style="--n:' + head.length + '">' + head.map(function (x) { return "<div><b" + (x.tone ? ' class="' + x.tone + '"' : "") + ">" + (x.html ? x.v : esc(x.v)) + "</b><span>" + esc(x.l) + "</span></div>"; }).join("") + "</div>" : "") +
      (pr != null ? '<div class="pg-prob" title="Chance to win' + (o.prob.src ? ", from " + esc(o.prob.src) : "") + '"><span class="pg-pa">' + pc(pr) + '</span><span class="pg-bar"><i style="width:' + (pr * 100).toFixed(1) + "%;background:" + esc(o.away.color || "var(--ink)") + '"></i><i style="background:' + esc(o.home.color || "var(--muted)") + '"></i></span><span class="pg-ph">' + pc(1 - pr) + "</span>" + (o.prob.src ? '<small class="pg-src">' + esc(o.prob.src) + "</small>" : "") + "</div>" : "") +
      (tabs.length > 1 ? '<div class="pg-tabs" role="tablist">' + tabs.map(function (t) { return '<button type="button" role="tab" data-ctab="' + t.id + '" aria-selected="' + (t.id === cur) + '">' + esc(t.label) + "</button>"; }).join("") + "</div>" : "") +
      "</section>" + tabs.map(function (t) { return '<div class="pg-pane" data-pane="' + t.id + '"' + (t.id === cur ? "" : " hidden") + ">" + t.html + "</div>"; }).join("") + "</div>";
    return h;
  }

  // The shared team page header: logo, name, a line of context, chips, up to four headline numbers, then the page's
  // sections as tabs (links: each is a route in the hub). o: {logo, name, color, meta: [..], chips: [[text, kind]],
  // head: [{v, l, tone}], tabs: [{label, href, on}], after (markup under the tabs, like a team picker)}
  function teamHead(o) {
    var head = (o.head || []).filter(function (x) { return x && x.v != null && x.v !== ""; }).slice(0, 4);
    var chips = (o.chips || []).filter(function (c) { return c && c[0]; });
    return '<section class="pt" style="--tc:' + esc(o.color || "var(--ink)") + '"><div class="pt-hd">' + (o.logo ? '<div class="pt-logo">' + o.logo + "</div>" : "") + "<div><h2>" + esc(o.name) + "</h2>" +
      '<div class="pc-meta">' + (o.meta || []).filter(Boolean).map(function (m) { return "<span>" + m + "</span>"; }).join("") + "</div></div>" +
      // follow: {sport, id} puts the shared Follow star (assets/follow.js) in the corner
      (o.follow && window.Follow ? '<div class="pt-fol">' + window.Follow.star(o.follow.sport, o.follow.id, o.follow.name || o.name) + "</div>" : "") + "</div>" +
      (chips.length ? '<div class="pc-chips">' + chips.map(function (c) { return '<span class="pc-chip' + (c[1] ? " " + c[1] : "") + '">' + esc(c[0]) + "</span>"; }).join("") + "</div>" : "") +
      (head.length ? '<div class="pc-head" style="--n:' + head.length + '">' + head.map(function (x) { return "<div><b" + (x.tone ? ' class="' + x.tone + '"' : "") + ">" + (x.html ? x.v : esc(x.v)) + "</b><span>" + esc(x.l) + "</span></div>"; }).join("") + "</div>" : "") +
      ((o.tabs || []).length > 1 ? '<nav class="pt-tabs" aria-label="Team pages">' + o.tabs.map(function (t) { return '<a href="' + t.href + '"' + (t.on ? ' aria-current="page"' : "") + ">" + esc(t.label) + "</a>"; }).join("") + "</nav>" : "") +
      "</section>" + (o.after || "");
  }

  // ---------- the team switcher under a team page's header ----------
  // One pattern for every hub: the team's division (or conference) rivals as chips, then a menu of every team, grouped
  // the same way. o: {label (the division's name), rivals: [{logo (markup), name, href}], groups: [{label, teams:
  // [{name, href, on}]}], all (the menu's first line, "All teams…")}. Picking from the menu goes to that team's href.
  function teamPicker(o) {
    var rivals = (o.rivals || []).filter(Boolean), groups = (o.groups || []).filter(function (g) { return g && g.teams && g.teams.length; });
    if (!rivals.length && !groups.length) return "";
    var opt = function (t) { return '<option value="' + esc(t.href) + '"' + (t.on ? " selected" : "") + ">" + esc(t.name) + "</option>"; };
    var menu = !groups.length ? "" : '<select class="allteams" data-tpick aria-label="Go to another team"><option value="">' + esc(o.all || "All teams…") + "</option>" +
      (groups.length === 1 && !groups[0].label ? groups[0].teams.map(opt).join("") : groups.map(function (g) { return '<optgroup label="' + esc(g.label || "") + '">' + g.teams.map(opt).join("") + "</optgroup>"; }).join("")) + "</select>";
    return '<div class="teampick teamsw">' + (o.label && rivals.length ? '<span class="teamsw-l">' + esc(o.label) + "</span>" : "") +
      rivals.map(function (r) { return '<a href="' + esc(r.href) + '">' + (r.logo || "") + esc(r.name) + "</a>"; }).join("") + menu + "</div>";
  }
  if (typeof document !== "undefined") document.addEventListener("change", function (e) {
    var s = e.target && e.target.closest && e.target.closest("select[data-tpick]");
    if (s && s.value) location.href = s.value;
  });

  // ---------- the fantasy line on a hub's player card (o.fantasy) ----------
  // Draft Lab's player index (fantasy-kit/data/search.json: [sport, id, name, team, pos]) says whether it has him, so
  // the line never links to nothing: a lineman, a minor leaguer or a walk-on gets no line. He's found by id where the
  // hub and Draft Lab share ids, and by name and position where they don't (the NFL: the league's ids here, Sleeper's
  // there), only when one player in the pool has that name. The numbers are the draft market's, for the sports that
  // have a market file (market-<sport>.json: ESPN's average draft position and roster share, FantasyPros' rank).
  // Both files load the first time a card asks, and are kept for the visit.
  var FAN = { index: null, market: {}, own: {} }, MARKET = { nba: 1, nfl: 1, mlb: 1, nhl: 1 };
  var nkey = function (s) { return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z]/g, ""); };
  var getJson = function (url) { return fetch(url).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); };
  function fanIndex() {
    return FAN.index || (FAN.index = getJson("/fantasy-kit/data/search.json").then(function (d) {
      var by = {}, names = {};
      ((d && d.players) || []).forEach(function (r) {
        by[r[0] + ":" + r[1]] = r;
        var k = r[0] + ":" + nkey(r[2]) + ":" + r[4];
        names[k] = names[k] === undefined ? r : null;      // two players, one name and position: no guessing
      });
      return { by: by, names: names };
    }));
  }
  function fanMarket(s) {
    if (!MARKET[s]) return Promise.resolve(null);
    // (in season the experts' rank is rest of season, and ESPN's ADP is left over from draft season: it stays off)
    return FAN.market[s] || (FAN.market[s] = getJson("/fantasy-kit/data/market-" + s + ".json").then(function (d) { if (d && d.players && d.fp === "rest of season") Object.keys(d.players).forEach(function (k) { delete d.players[k].adp; }); return (d && d.players) || null; }));
  }
  // Yahoo's % rostered (fantasy-kit/data/own-<sport>.json, pulled daily): the share when ESPN has none (baseball before
  // its game opens), and the change over the last week either way
  var OWN = { mlb: 1, nfl: 1, nba: 1, nhl: 1 };
  function fanOwn(s) {
    if (!OWN[s]) return Promise.resolve(null);
    return FAN.own[s] || (FAN.own[s] = getJson("/fantasy-kit/data/own-" + s + ".json").then(function (d) { return (d && d.players) || null; }));
  }
  function fanFill(el) {
    if (el._fan) return el._fan;
    var s = el.getAttribute("data-fs"), id = el.getAttribute("data-fid"), name = el.getAttribute("data-fname"), pos = el.getAttribute("data-fpos");
    return (el._fan = fanIndex().then(function (ix) {
      var r = id != null ? ix.by[s + ":" + id] : ix.names[s + ":" + nkey(name) + ":" + pos];
      if (!r) { el.remove(); return null; }
      return Promise.all([fanMarket(s), fanOwn(s)]).then(function (got) {
        var m = got[0], yo = got[1] && got[1][r[1]], x = m && m[r[1]], bits = [];
        var ycur = yo && yo.length ? yo[yo.length - 1] : null, ywas = yo && yo.length > 7 ? yo[yo.length - 8] : null, ychg = ycur != null && ywas != null ? ycur - ywas : 0;
        if (x) {
          var fp = x.fp && (x.fp.ALL || x.fp.HALF || x.fp.PPR || x.fp.STANDARD);
          if (x.adp != null) bits.push('<span title="Average draft position in ESPN leagues"><b>' + (+x.adp).toFixed(1) + "</b> ADP</span>");
          if (fp) bits.push('<span title="FantasyPros consensus rank"><b>#' + esc(fp) + "</b> FantasyPros</span>");
          if (x.own != null) bits.push('<span title="Share of ESPN leagues with him on a roster"><b>' + (+x.own >= 99.95 ? "100" : (+x.own).toFixed(+x.own >= 10 ? 0 : 1)) + "%</b> rostered</span>");
        }
        if (ycur != null && !(x && x.own != null)) bits.push('<span title="Share of Yahoo leagues with him on a roster"><b>' + ycur + "%</b> rostered on Yahoo</span>");
        if (ychg) bits.push('<span title="Change in Yahoo % rostered over the last week"><b class="' + (ychg > 0 ? "up" : "dn") + '">' + (ychg > 0 ? "+" : "") + ychg + "</b> this week</span>");
        el.innerHTML = '<span class="pc-fan-l">Fantasy</span>' + bits.join("") + '<a href="/fantasy/rankings/?s=' + encodeURIComponent(s) + "&p=" + encodeURIComponent(r[1]) + '">Open in Draft Lab <span aria-hidden="true">→</span></a>';
        el.hidden = false;
        // his Draft Lab id is the one the news files use, so the hub card's headlines hang off this line
        if (!(el.nextElementSibling && el.nextElementSibling.classList.contains("pc-newsl"))) el.insertAdjacentHTML("afterend", newsSlot(s, r[1]));
        return r;
      });
    }));
  }
  // ---------- news: the latest headlines that name a player ----------
  // fantasy-kit/data/news-<sport>.json is refreshed through the day (ESPN, MLB.com) and lists the Draft Lab ids each
  // story names. A card shows the two newest from the last two weeks, or nothing. newsSlot(sport, id) is the slot: the hub
  // cards get one under their Fantasy line, Draft Lab's card writes its own (class "in": inside a tab's padding).
  var NEWS = { nba: 1, nfl: 1, nhl: 1, mlb: 1 }, newsWait = {};
  function newsFile(s) {
    return newsWait[s] || (newsWait[s] = fetch("/fantasy-kit/data/news-" + s + ".json").then(function (r) { return r.ok ? r.json() : null; }).then(function (d) { return (d && d.items) || []; }).catch(function () { return []; }));
  }
  function ago(at) { var h = (Date.now() - Date.parse(at)) / 36e5; return h < 1 ? "just now" : h < 24 ? Math.round(h) + "h ago" : Math.round(h / 24) + "d ago"; }
  function newsSlot(s, id, inPane) { return NEWS[s] && id != null && id !== "" ? '<div class="pc-newsl' + (inPane ? " in" : "") + '" data-nw="' + esc(s) + '" data-nid="' + esc(id) + '" hidden></div>' : ""; }
  function newsFill(el) {
    if (el._news) return el._news;
    var s = el.getAttribute("data-nw"), id = String(el.getAttribute("data-nid"));
    return (el._news = newsFile(s).then(function (items) {
      var now = Date.now(), mine = items.filter(function (x) { return x && x.t && /^https?:\/\//.test(x.u || "") && (x.ids || []).map(String).indexOf(id) >= 0 && now - Date.parse(x.at) < 14 * 864e5; })
        .sort(function (a, b) { return Date.parse(b.at) - Date.parse(a.at); }).slice(0, 2);
      if (!mine.length) { el.remove(); return 0; }
      el.innerHTML = '<span class="pc-fan-l">News</span>' + mine.map(function (x) { return '<p><a href="' + esc(x.u) + '" target="_blank" rel="noopener">' + esc(x.t) + "</a> <small>" + esc(x.src || "") + (x.src ? " · " : "") + ago(x.at) + "</small></p>"; }).join("");
      el.hidden = false;
      return mine.length;
    }));
  }
  function newsHydrate(root) { return Promise.all(Array.prototype.map.call((root || document).querySelectorAll(".pc-newsl[data-nw]"), newsFill)); }

  // cards are written into the page whole (and rewritten as late data lands), so the line fills whenever one appears
  function fanHydrate(root) { return Promise.all(Array.prototype.map.call((root || document).querySelectorAll(".pc-fan[data-fs]"), fanFill)).then(function (r) { return newsHydrate(root).then(function () { return r; }); }); }
  if (typeof MutationObserver !== "undefined" && typeof document !== "undefined" && document.documentElement) {
    var fanQueued = false;
    new MutationObserver(function () { if (fanQueued) return; fanQueued = true; setTimeout(function () { fanQueued = false; fanHydrate(); newsHydrate(); }, 0); }).observe(document.documentElement, { childList: true, subtree: true });
  }

  // ---------- one game card for every hub's slate (Tonight, the NFL week, the college day and week) ----------
  // The frame and the team row are the same everywhere; each hub passes what goes in them. Styles: assets/hub.css.
  //   slateCard({ cls, live, attrs, status, tag, note, sides, foot, after })
  //     cls     "wg" (the pro hubs) or "gm" (the college hubs)       live    true while the game is being played
  //     attrs   extra attributes for the card (the college hubs' watch score)
  //     status  markup, the header's left: start time or "Final", TV      tag   markup, the header's right: one pill
  //     note    markup under the header (a bowl's name)                    sides [away, home], each from slateSide
  //     foot    markup inside the footer (the line, a link to the preview)
  //     after   markup under the footer (the hub's chance, injuries, bets)
  //   slateSide({ cls, won, logo, rank, name, star, sub, right })
  //     cls "wgt" or "gt"; logo, rank, name (a link or a span), star and right (the score, or a chance) are markup; sub is
  //     the record, plain text unless subHtml is set
  function slateCard(o) {
    return '<article class="' + (o.cls || "wg") + (o.live ? " is-live" : "") + '"' + (o.attrs ? " " + o.attrs : "") + "><header><span>" + (o.status || "") + "</span>" + (o.tag || "") + "</header>" +
      (o.note || "") + (o.sides || []).join("") + "<footer>" + (o.foot || "") + "</footer>" + (o.after || "") + "</article>";
  }
  function slateSide(o) {
    return '<div class="' + (o.cls || "wgt") + (o.won ? " won" : "") + '">' + (o.logo || "") + (o.rank || "") + (o.name || "") + (o.star || "") + "<small>" + (o.subHtml ? o.sub : esc(o.sub || "")) + "</small>" + (o.right || "") + "</div>";
  }

  window.PCard = { html: html, sec: sec, bars: bars, line: line, facts: facts, spec: spec, table: table, color: color, esc: esc, teamHead: teamHead, teamPicker: teamPicker, game: game, fantasy: fanHydrate, slateCard: slateCard, slateSide: slateSide, newsSlot: newsSlot, news: newsHydrate };
})();
