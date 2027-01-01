/* NBA Hub: screens. The numbers come from hub.js (built on the shared library in nba/lib); the data from feeds the
   site already refreshes every day. Routes live in the address bar so any view can be shared:
     #/standings?y=2   #/team/BOS?y=1   #/teams   #/value?k=picks   #/trade?ta=BOS&tb=LAL&a=..&b=..   #/fa   #/method */
(function () {
  "use strict";
  // the Line maker was the Spread maker: old links still land on it
  if (/^#\/spreads\b/.test(location.hash)) history.replaceState(null, "", location.hash.replace("#/spreads", "#/lines"));
  window.addEventListener("hashchange", function () { if (/^#\/spreads\b/.test(location.hash)) history.replaceState(null, "", location.hash.replace("#/spreads", "#/lines")); });
  var Hub = window.NBAHub, H = null, CBA = window.CBA, Mo = window.Model;
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var view = $("#view"), years = $("#years"), yearbar = $("#yearbar"), fillBox = $("#fill"), card = $("#card"), cardBody = $("#cardBody");
  var state = { year: 0, route: "standings", arg: null, q: {} };
  var POS_ORDER = { PG: 1, G: 1.5, SG: 2, SF: 3, F: 3.5, PF: 4, C: 5 };

  // ---------- helpers ----------
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function f1(x) { return x == null || isNaN(x) ? "—" : (Math.round(x * 10) / 10).toFixed(1); }
  function f0(x) { return x == null || isNaN(x) ? "—" : String(Math.round(x)); }
  function pct(x, d) { if (x == null || isNaN(x)) return "—"; if (x > 0 && x < 0.005 && !d) return "<1%"; if (x > 0.995 && x < 1 && !d) return ">99%"; return (x * 100).toFixed(d || 0) + "%"; }
  function money(v, d) { // dollars in, "$24.5M" out
    if (v == null || isNaN(v)) return "—";
    var m = v / 1e6, neg = m < 0, a = Math.abs(m);
    return (neg ? "-" : "") + "$" + (a >= 100 ? a.toFixed(0) : a.toFixed(d == null ? 1 : d)) + "M";
  }
  function signed(v) { return v == null ? "—" : (v > 0 ? "+" : "") + money(v); }
  function rt(r) { return (r >= 0 ? "+" : "") + r.toFixed(1); }
  function sname(i) { return CBA.seasonName(i); }
  function team(c) { return (H && H.teams[c]) || { code: c, name: c, short: c, color: "#33415c", espn: String(c || "").toLowerCase() }; }
  function logo(c, size) {
    var t = team(c); size = size || 22;
    return '<img class="logo" src="https://a.espncdn.com/combiner/i?img=/i/teamlogos/nba/500/' + esc(t.espn) + ".png&w=" + size * 2 + "&h=" + size * 2 + '" alt="" width="' + size + '" height="' + size + '" loading="lazy" onerror="this.style.visibility=\'hidden\'">';
  }
  function face(p, size) {
    if (!p) return "";
    if (p.fill) return '<span class="fillface" style="width:' + (size || 24) + "px;height:" + (size || 24) + 'px">FA</span>';
    if (p.rook && p.prospect) return window.DSFaces.html({ sport: "ncaab", name: p.n, color: team(p.t).color, size: size || 24 });
    if (p.rook) return logo(p.from, size || 24);
    return window.DSFaces.html({ sport: "nba", id: p.espn || null, name: p.n, color: team(p.t).color, size: size || 24 });
  }
  // Injury badge: red for out (with the season-long ones marked), amber for day-to-day; the latest news on hover
  // Injury: one letter (P probable, Q questionable, D doubtful, O out), the status, return and latest note on hover
  var INJ_WORD = { P: "Probable", Q: "Questionable", D: "Doubtful", O: "Out" };
  function injTag(p) {
    var j = H.injuryTag && H.injuryTag(p);
    if (!j) return "";
    var c = j.code || (j.dtd ? "Q" : "O");
    var head = j.season ? "Out for the season" : INJ_WORD[c] + (c === "O" && j.back && !j.guess && j.back > H.asOf ? ", back around " + fmtShort(j.back) : "");
    var tip = head + (j.note ? ". " + j.note : "") + (j.date ? " (" + fmtShort(j.date) + ")" : "");
    return ' <span class="injd inj-' + c.toLowerCase() + (j.season ? " sea" : "") + '" data-tip="' + esc(tip) + '" tabindex="0" role="img" aria-label="' + esc(head) + '">' + c + "</span>";
  }

  function shortName(n) { var w = String(n || "").split(" "); if (w.length < 2) return n; var suf = /^(Jr\.?|Sr\.?|II|III|IV)$/.test(w[w.length - 1]) ? w.pop() : ""; return w[0].charAt(0) + ". " + w.slice(1).join(" ") + (suf ? " " + suf : ""); }
  function pname(p, size, extra) {
    extra = (extra || "") + (p.fill || p.rook ? "" : injTag(p));
    if (p.fill || p.rook) return '<span class="pl static">' + face(p, size || 22) + '<span class="nm">' + esc(p.n) + "</span>" + (extra || "") + "</span>";
    return '<span class="pl" data-p="' + esc(p.id) + '">' + face(p, size || 22) + '<span class="nm">' + esc(p.n) + "</span>" + (extra || "") + "</span>";
  }
  function tier(r) { return r < -1.5 ? "Fringe" : r < -0.3 ? "Weak" : r < 1.0 ? "Average" : r < 2.5 ? "Strong" : "Elite"; }
  function rchip(r) { return '<span class="rchip T-' + tier(r) + '" title="Impact per 100 possessions">' + rt(r) + "</span>"; }
  function posOf(p) { return (p.ps && p.ps.length ? p.ps.join("/") : p.pos === "G" ? "G" : p.pos === "B" ? "C" : "F"); }
  function href(route, q) {
    var qs = Object.keys(q || {}).filter(function (k) { return q[k] != null && q[k] !== ""; }).map(function (k) { return k + "=" + encodeURIComponent(q[k]); }).join("&");
    return "#/" + route + (qs ? "?" + qs : "");
  }
  function save(k, v) { try { localStorage.setItem("nbahub." + k, JSON.stringify(v)); } catch (e) { /* storage off */ } }
  function load(k, d) { try { var v = localStorage.getItem("nbahub." + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function stat(v, k) { return '<div class="stat"><b>' + v + "</b><span>" + k + "</span></div>"; }
  // Links into the Big Board (draft/): ?p= opens a prospect, ?at= jumps to that spot on the board
  function howLink() { return '<a href="' + href("method") + '">How it works</a>'; }
  function boardHref(q, key) { return "../draft/#" + (key || "nba") + (q ? "?" + q : ""); }
  function boardAt(slot, year) { var y = year || 2027, x = ((H.prospectsBy || {})[y] || [])[Math.round(slot) - 1]; return x ? '<a href="' + boardHref("at=" + Math.round(slot), y === 2027 ? "nba" : "nba" + y) + '" title="No. ' + Math.round(slot) + " on the " + y + ' Big Board">' + esc(shortName(x.n)) + "</a>" : ""; }
  function kv(v, k) { return "<div><b>" + v + "</b><span>" + k + "</span></div>"; }
  function tablePanel(title, head, body, right, cls) {
    return '<div class="panel"><h3>' + esc(title) + " <small>" + (right || "") + '</small></h3><div class="scroll"><table class="t' + (cls ? " " + cls : "") + '"><thead><tr>' + head + "</tr></thead><tbody>" + (body || '<tr><td class="note">Nobody.</td></tr>') + "</tbody></table></div></div>";
  }
  function listPanel(title, items, fn, sub) {
    return '<div class="panel"><h3>' + esc(title) + " <small>" + esc(sub || "") + '</small></h3><ul class="rlist">' +
      (items.length ? items.map(function (e) { return "<li>" + fn(e) + "</li>"; }).join("") : '<li class="note">Nobody.</li>') + "</ul></div>";
  }
  function ordinal(n) { var s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
  function yq(i) { return i ? i : null; }

  // ---------- routing ----------
  function parse() {
    var h = location.hash.replace(/^#\/?/, ""), qs = "";
    var i = h.indexOf("?");
    if (i >= 0) { qs = h.slice(i + 1); h = h.slice(0, i); }
    var parts = h.split("/").filter(Boolean), q = {};
    qs.split("&").forEach(function (kv) { if (!kv) return; var a = kv.split("="); q[a[0]] = decodeURIComponent(a[1] || ""); });
    state.route = parts[0] || "tonight";
    state.arg = parts[1] || null;
    state.q = q;
    var y = +q.y;
    state.year = y >= 0 && y < Hub.YEARS ? y : 0;
  }
  // Scrolling tables: focusable and named, so a keyboard can scroll them (WCAG 2.1.1)
  function scrollA11y(root) {
    root.querySelectorAll(".scroll:not([tabindex])").forEach(function (el) {
      var h = el.closest(".panel, section, .lusec");
      var name = h && h.querySelector("h3, h2");
      el.setAttribute("tabindex", "0"); el.setAttribute("role", "region");
      el.setAttribute("aria-label", name ? name.childNodes[0].textContent.trim() || "Table" : "Table");
    });
  }
  new MutationObserver(function () { scrollA11y(view); }).observe(view, { childList: true, subtree: true });
  var subtabs = $("#subtabs");
  var GROUP = { tonight: "tonight", game: "tonight", lines: "tonight", record: "tonight", standings: "standings", teams: "teams", team: "teams", style: "teams", contracts: "teams", ratings: "players", rank: "players", track: "players", lineups: "players", awards: "players", deadline: "trades", trade: "trades", targets: "trades", deals: "trades", value: "trades", models: "trades", fa: "trades", draft: "draft", picks: "draft" };
  // Six sections (Dec. 2026: Lines went under Tonight, Free Agents and Contracts under Trades, Rankings became a view
  // of Ratings and Traded picks a view of the lottery page). A page with a twin view shows a switch under its title
  var SUBS = {
    tonight: [["tonight", "Tonight"], ["lines", "Line maker"]],
    players: [["ratings", "Ratings"], ["track", "Tracking"], ["lineups", "Lineups"], ["awards", "Awards"]],
    trades: [["deadline", "Deadline"], ["trade", "Trade Builder", "", "Builder"], ["targets", "Trade Targets", "", "Targets"], ["deals", "Trade Grades", "", "Grades"], ["value", "Contracts"], ["models", "Surplus models", "", "Models"], ["fa", "Free agents", "", "FA"]],
    draft: [["draft", "Lottery & picks", "", "Picks"], ["", "Big Board", "../draft/#nba", "Board"], ["", "Simulator", "../draft/#nba/mock", "Sim"], ["", "Challenge", "../draft/#nba/challenge"], ["", "Markets", "../draft/#nba/markets"]]
  };
  var SUBALIAS = { rank: "ratings", picks: "draft", game: "tonight", record: "lines" };
  var VIEWS = { ratings: [["ratings", "Skill ratings"], ["rank", "Value vs. the Ringer"]], draft: [["draft", "Lottery odds"], ["picks", "Who owns each pick"]] };
  VIEWS.lines = [["lines", "Make a line"], ["record", "Track record"]];
  VIEWS.rank = VIEWS.ratings; VIEWS.picks = VIEWS.draft; VIEWS.record = VIEWS.lines;
  // the switch goes under the page's title each time the page draws (some draw twice, once their data lands)
  new MutationObserver(function () {
    var v = VIEWS[state.route]; if (!v || view.querySelector(".vswitch")) return;
    var h = view.querySelector("h2.sec"); if (!h) return;
    h.insertAdjacentHTML("afterend", '<nav class="seg vswitch" aria-label="View">' + v.map(function (x) { return '<a href="' + href(x[0], {}) + '"' + (x[0] === state.route ? ' aria-current="page"' : "") + ">" + x[1] + "</a>"; }).join("") + "</nav>");
  }).observe(view, { childList: true, subtree: true });

  // the teams you follow (assets/follow.js), above the main pages; redrawn when you follow or unfollow
  function yoursSlot() {
    var el = document.getElementById("ds-yours-slot");
    if (!el) { el = document.createElement("div"); el.id = "ds-yours-slot"; view.parentNode.insertBefore(el, view); }
    var show = window.Follow && H && ["tonight","standings","teams"].indexOf(state.route) >= 0;
    el.innerHTML = show ? Follow.strip("nba", Object.keys(H.teams).map(function (c) { var t = team(c); return { id: c, href: href("team/" + c, {}), logo: logo(c, 28), name: t.short, sub: t.w != null ? t.w + "-" + t.l : "" }; })) : "";
  }
  window.addEventListener("ds-follow", function (e) { if (e.detail && e.detail.sport === "nba") yoursSlot(); });
  function render() {
    parse();
    // Six sections; grouped ones get a sub-tab row
    var group = GROUP[state.route] || "";
    document.querySelectorAll(".tabs a").forEach(function (a) {
      if (a.dataset.tab === group) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
      // a section tab returns to the page last used in it
      var last = load("sub." + a.dataset.tab, null);
      if (last && SUBS[a.dataset.tab] && SUBS[a.dataset.tab].some(function (x) { return x[0] === last; })) a.setAttribute("href", href(last, {}));
    });
    var subs = SUBS[group];
    subtabs.hidden = !subs;
    if (subs) {
      var cur = SUBALIAS[state.route] || state.route;
      if (subs.some(function (x) { return x[0] === cur; })) save("sub." + group, cur);
      subtabs.innerHTML = subs.map(function (x) { var l = x[3] ? '<span class="fl">' + x[1] + '</span><span class="sl">' + x[3] + "</span>" : x[1]; return x[2] ? '<a href="' + x[2] + '">' + l + "</a>" : '<a href="' + href(x[0], {}) + '"' + (x[0] === cur ? ' aria-current="page"' : "") + ">" + l + "</a>"; }).join("");
    }
    var withYears = state.route === "standings" || state.route === "team" || state.route === "contracts";
    yearbar.hidden = !withYears;
    if (withYears) drawYears();
    if ((state.route === "team" || state.route === "style") && state.arg) save("team", state.arg.toUpperCase());
    // the big masthead on Tonight, the landing page; a compact one everywhere else, so the page starts higher
    document.body.classList.toggle("nba-inner", state.route !== "tonight");
    var fn = { tonight: tonightPage, game: gamePage, lines: linesPage, draft: draftPage, standings: standings, team: teamPage, teams: teamsPage, contracts: contractsPage, picks: picksPage, value: valuePage, models: modelsPage, trade: tradePage, targets: targetsPage, deals: dealsPage, deadline: deadlinePage, fa: faPage, ratings: ratingsPage, rank: rankPage, track: trackPage, record: recordPage, lineups: lineupsPage, awards: awardsPage, style: stylePage, method: methodPage }[state.route] || standings;
    fn();
    yoursSlot();
  }

  // ---------- real trades, graded ----------
  // Every trade this season, graded by the same engine as the Trade Builder on the day it happened (data/deals.json,
  // written by tools/nba_deals.mjs: a grade is frozen when it's made, since the rosters move once a deal goes through).
  // Each team: its letter, what it got, a short read of why it made the deal, then the pieces behind the grade.
  var DEALS = null;
  // ---------- trade targets: who's worth more somewhere else ----------
  // Veterans on rebuilding teams, expiring contracts on teams out of the race, and salary whose removal gets a team
  // under a tax or apron line; each with what he's worth to his own team and to the contender he fits best
  // title odds before and after (a contender), or playoff odds (a team near the line), for the trade card's win-now chip
  function oddsTxt(g) {
    var pc = function (x) { return x >= 0.995 ? ">99%" : x < 0.005 ? "<1%" : Math.round(x * 100) + "%"; }, pc1 = function (x) { return x < 0.0005 ? "0%" : x < 0.1 ? (x * 100).toFixed(1) + "%" : Math.round(x * 100) + "%"; };
    if (g.titleBefore == null) return "";
    if (g.titleBefore >= 0.01 || g.titleAfter >= 0.01) return ", title odds " + pc1(g.titleBefore) + " → " + pc1(g.titleAfter);
    if (g.poBefore > 0.03 && g.poBefore < 0.97 || Math.abs((g.poAfter || 0) - (g.poBefore || 0)) >= 0.02) return ", playoff odds " + pc(g.poBefore) + " → " + pc(g.poAfter);
    return "";
  }
  function targetsPage() {
    var q = state.q, buy = H.teams[q.buy] ? q.buy : "", sell = !buy && H.teams[q.sell] ? q.sell : "", all = buy ? H.buyerTargets(buy) : H.tradeTargets(), f = q.f || "", per = q.per === "deal" ? "deal" : "now", rev = q.o === "r";
    if (sell) all = all.filter(function (x) { return x.t === sell; });
    var WHY = { vet: ["Veterans on rebuilding teams", "Veteran"], expiring: ["Expiring contracts", "Expiring"], dump: ["Salary relief", "Relief"] };
    // the buyer's view filters on what the player does for that team instead
    var BUYF = { need: ["Fills a need", function (x) { return x.fills.length > 0; }], under: ["Fits the budget", function (x) { return x.fitsLine; }], young: ["25 and under", function (x) { return x.age <= 25; }] };
    var inF = function (x, k) { return buy ? BUYF[k] && BUYF[k][1](x) : x.why.indexOf(k) >= 0; };
    if (buy && !BUYF[f]) f = ""; if (!buy && !WHY[f]) f = "";
    var bn = buy ? esc(team(buy).short || buy) : "";
    // Value, salary and surplus for this season (all of it: his full salary, and his value over a full season, the
    // games he'll miss taken out) or every season of his deal, counted plainly: surplus is value minus salary, every
    // dollar. "To his team" and "Best fit" are trade values (each team's timeline and needs, salary at the trade
    // weight), so they don't add up from the first three.
    var money3 = function (p) {
      var rows = H.surplus(p, "prod").rows, pick = per === "now" ? rows.filter(function (r) { return r.j === 0; }) : rows;
      var v = 0, s = 0; pick.forEach(function (r) { var k = r.part > 0 ? r.part : 1; v += r.value / k; s += r.sal / k; });
      return { v: v, s: s, sur: v - s };
    };
    var list = all.filter(function (x) { return !f || inF(x, f); }).map(function (x) { var p = H.W.P[x.id]; return Object.assign({ p: p, m: money3(p) }, x); });
    // every column sorts biggest first (A to Z for names), and a second click turns it around
    var SORTS = {
      value: ["Value", function (x) { return x.m.v; }],
      salary: ["Salary", function (x) { return x.m.s; }],
      surplus: ["Surplus", function (x) { return x.m.sur; }],
      own: ["Worth to his team", function (x) { return x.own; }],
      fit: [buy ? "Worth to the " + (team(buy).short || buy) : "Worth to the best fit", function (x) { return x.bestV; }],
      gain: ["Value a move creates", function (x) { return x.gain; }],
      age: ["Age", function (x) { return x.age; }],
      years: ["Years left", function (x) { return x.thru; }],
      name: ["Name", function (x) { var n = x.p ? x.p.n : ""; return n.split(" ").slice(1).join(" ") + " " + n; }, 1],
      team: ["Team", function (x) { return team(x.t).name; }, 1]
    };
    var DEF = buy ? "fit" : "value", srt = SORTS[q.s] ? q.s : DEF, kf = SORTS[srt][1], az = !!SORTS[srt][2], asc = az !== rev;
    list.sort(function (a, b) {
      var A = kf(a), B = kf(b), c = typeof A === "string" ? A.localeCompare(B) : A - B;
      return (asc ? c : -c) || (b.m.v - a.m.v);
    });
    var qs = function (o) { return Object.assign({}, buy ? { buy: buy } : {}, sell ? { sell: sell } : {}, f ? { f: f } : {}, per === "deal" ? { per: "deal" } : {}, srt !== DEF ? { s: srt } : {}, rev ? { o: "r" } : {}, o); };
    var th = function (k, label, cls, tip) {
      var on = k === srt, o = { s: k === DEF ? undefined : k, o: on && !rev ? "r" : undefined };
      return "<th" + (cls ? ' class="' + cls + '"' : "") + (on ? ' aria-sort="' + (asc ? "ascending" : "descending") + '"' : "") + (tip ? ' title="' + tip + '"' : "") + '><a class="tt-th' + (on ? " on" : "") + '" href="' + href("targets", clean(qs(o))) + '">' + label + "</a></th>";
    };
    function clean(o) { Object.keys(o).forEach(function (k) { if (o[k] === undefined) delete o[k]; }); return o; }
    var M$ = function (x) { return (x < 0 ? "−$" : "$") + (Math.abs(x) / 1e6).toFixed(1).replace(/\.0$/, "") + "M"; };
    var vb = function (x) { var r = Math.round(x / 1e5) / 10; return '<span class="vb ' + (r > 0 ? "pos" : r < 0 ? "neg" : "") + '">' + (r > 0 ? "+" : r < 0 ? "−" : "") + Math.abs(r).toFixed(1) + "</span>"; };
    var day = function (iso) { return new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }); };
    var html = '<h2 class="sec">Trade Targets</h2><p class="lede">' + (buy ? "Players around the league worth more to the " + esc(team(buy).name) + " than to their own teams, best first by what they\'d be worth to them: what the rotation lacks, the team\'s timeline and its room under the tax." : "Players worth more somewhere else: veterans on rebuilding teams, expiring contracts on teams out of the race, and salary that would get a team under a tax or apron line.") + " Value is what he adds on the court; surplus is that minus his salary. The last columns are trade values.</p>";
    html += '<div class="tt-buy"><label>Buying <select data-ttbuy><option value="">Any contender (best fit)</option>' + H.codes.slice().sort(function (a, b) { return team(a).name.localeCompare(team(b).name); }).map(function (c) { return '<option value="' + c + '"' + (c === buy ? " selected" : "") + ">" + esc(team(c).name) + "</option>"; }).join("") + "</select></label>";
    if (buy) {
      var bi = H.buyerInfo(buy), TIERS = { contend: "Contending", middle: "In the middle", rebuild: "Rebuilding" };
      var room = function (k, nm) { var d = bi.lines[k] - bi.pay; return d >= 0 ? M$(d) + " under the " + nm : M$(-d) + " over the " + nm; };
      html += '<div class="tt-bi">' + tcell(buy) + "<span><b>" + TIERS[bi.tier] + "</b> (" + Math.round(bi.po * 100) + "% to make the playoffs)</span><span>Needs: " + (bi.needs.length ? bi.needs.map(function (k) { return H.FIT_NAME[k]; }).join(", ") : "nothing glaring") + "</span><span>Payroll " + M$(bi.pay) + ", " + (bi.next === "tax" ? room("tax", "tax") : bi.next === "1st apron" ? room("a1", "1st apron") : bi.next === "2nd apron" ? room("a2", "2nd apron") : room("a2", "2nd apron")) + "</span></div>";
      var nFit = all.filter(BUYF.under[1]).length;
      html += '<p class="note tt-bnote">' + (bi.next && nFit ? "Fits the budget: his salary fits under the " + bi.next + " without sending money back. Otherwise the deal needs matching salary, which the Trade Builder works out." : "Every player here needs matching salary going back" + (bi.next ? " to stay under the " + bi.next : "") + "; the Trade Builder works it out.") + "</p>";
    }
    html += "</div>";
    // likely sellers (H.sellers): the teams to watch at the deadline, each with what it has to sell
    if (!buy) {
      var SL = H.sellers(), why = function (x) {
        var bits = [Math.round(x.po * 100) + "% to make the playoffs"];
        if (x.kind === "shed") bits = ["Contending, but over a line"];
        else if (x.tier === "rebuild") bits.push("rebuilding");
        bits.push(x.over > 0 ? M$(x.over) + " over the tax" : M$(-x.over) + " under the tax");
        return bits.join(", ");
      };
      if (sell) {
        var sx = SL.filter(function (x) { return x.t === sell; })[0];
        html += '<div class="tt-sellnote">' + tcell(sell) + "<span>" + (sx ? why(sx) + "." : "") + " Their players on the list below.</span>" + '<a class="btn sm" href="' + href("targets", clean(Object.assign(qs({}), { sell: undefined }))) + '">Every team</a></div>';
      } else if (SL.length) {
        html += '<section class="tt-sellers" aria-label="Likely sellers"><div class="tt-sh"><h3>Likely sellers</h3><span>Out of the race, rebuilding or paying tax for a team that isn\'t winning, with players other teams want</span></div><div class="tt-sgrid">' +
          SL.slice(0, 8).map(function (x) {
            var T = H.tradeTargets(), chip = function (id) { var y = T.filter(function (z) { return z.id === id; })[0], p = H.W.P[id]; return p ? '<li>' + pname(p, 20) + (y ? '<small title="What he\'s worth in a trade to the contender he fits best"><b>' + M$(y.bestV) + "</b>to " + esc(team(y.best).short || y.best) + "</small>" : "") + "</li>" : ""; };
            var n = all.filter(function (y) { return y.t === x.t; }).length;
            return '<div class="tt-sc" style="--tc:' + esc(team(x.t).color || "#888") + '"><div class="tt-st">' + tcell(x.t) + (x.kind === "shed" ? '<span class="pill">Shedding salary</span>' : "") + '</div><p>' + esc(why(x)) + '</p><ul>' + x.chips.slice(0, 2).map(chip).join("") + (!x.chips.length ? x.dumps.slice(0, 2).map(chip).join("") : "") + '</ul><a href="' + href("targets", clean(Object.assign(qs({}), { sell: x.t, f: undefined }))) + '">' + (n === 1 ? "Their 1 player on the list" : "All " + n + " of their players") + "</a></div>";
          }).join("") + "</div></section>";
      }
    }
    // the standouts: the move that creates the most value, the best bargain, the biggest salary relief, the best rental
    var top = function (arr, kf) { return arr.slice().sort(function (a, b) { return kf(b) - kf(a); })[0]; }, every = all.map(function (x) { var p = H.W.P[x.id]; return Object.assign({ p: p, m: money3(p) }, x); }).filter(function (x) { return x.p; });
    var tcard = function (x, k, big, cls) { if (!x) return null; var fit = x.best && team(x.best); return { k: k, img: face(x.p, 44), name: x.p.n, sub: esc(team(x.t).short || x.t) + (fit && x.best !== x.t ? " → " + esc(fit.short || x.best) : "") + " · " + x.age, big: big, cls: cls, color: team(x.t).color, p: x.p.id }; };
    var gx = top(every, function (x) { return x.gain; }), bx = top(every, function (x) { return x.m.sur; }), rx = top(every.filter(function (x) { return x.why.indexOf("dump") >= 0; }), function (x) { return x.m.s; }), ex = top(every.filter(function (x) { return x.why.indexOf("expiring") >= 0 && x.id !== (bx && bx.id); }), function (x) { return x.bestV; });
    html += spot([tcard(gx, buy ? "Best fit for the " + bn : "Move that creates the most", vb(gx && gx.gain).replace(/<[^>]+>/g, "") + "<small>value</small>", "up"), tcard(bx, "Best bargain", M$(bx ? bx.m.sur : 0) + "<small>surplus</small>", "up"), buy ? null : tcard(rx, "Biggest salary relief", M$(rx ? rx.m.s : 0) + "<small>salary</small>"), buy ? null : tcard(ex, "Best rental", vb(ex && ex.bestV).replace(/<[^>]+>/g, "") + "<small>to " + esc(ex && ex.best ? team(ex.best).short || ex.best : "") + "</small>", "up")]);
    var FL = buy ? Object.keys(BUYF).map(function (k) { return [k, BUYF[k][0], all.filter(BUYF[k][1]).length]; }).filter(function (o) { return o[2] > 0 || o[0] === f; }) : Object.keys(WHY).map(function (k) { return [k, WHY[k][0], all.filter(function (x) { return x.why.indexOf(k) >= 0; }).length]; });
    html += '<div class="tt-bar"><nav class="seg" aria-label="Show">' + [["", "All", all.length]].concat(FL).map(function (o) {
      return '<a href="' + href("targets", clean(Object.assign(qs({}), { f: o[0] || undefined }))) + '"' + (f === o[0] ? ' aria-current="page"' : "") + ">" + o[1] + " <small>" + o[2] + "</small></a>";
    }).join("") + '</nav><nav class="seg" aria-label="Count">' + [["now", "This season"], ["deal", "Whole contract"]].map(function (o) {
      return '<a href="' + href("targets", clean(Object.assign(qs({}), { per: o[0] === "deal" ? "deal" : undefined }))) + '"' + (per === o[0] ? ' aria-current="page"' : "") + ">" + o[1] + "</a>";
    }).join("") + '</nav><label class="tt-sort">Sort <select data-ttsort>' + Object.keys(SORTS).map(function (k) { return '<option value="' + k + '"' + (k === srt ? " selected" : "") + ">" + SORTS[k][0] + "</option>"; }).join("") + "</select></label></div>";
    var span = per === "now" ? "this season" : "every season of his deal";
    html += tablePanel(list.length + " players", th("name", "Player") + th("team", "Team", "hide-m") + th("value", "Value", "", "What he adds on the court, " + span + ", in dollars") + th("salary", "Salary", "", "What he\'s paid, " + span) + th("surplus", "Surplus", "", "Value minus salary, " + span) +
      th("own", "To his team", "hide-m", "What he\'s worth in a trade to his own team, in $M (its timeline, salary at the trade weight, and what he does for its season if it\'s trying to win)") + th("fit", buy ? "To the " + bn : "Best fit", "", buy ? "What he\'s worth to the " + bn + " in a trade, in $M (and how much more that is than to his own team)" : "The contender he fits best and what he\'s worth to them in a trade, in $M (and how much more that is than to his own team)") + "<th></th>", list.map(function (x) {
      var p = x.p, tags = [];
      x.why.forEach(function (k) {
        if (k === "dump") tags.push('<span class="pill" title="Moving his ' + M$(x.sal) + " gets " + esc(team(x.t).name) + " under the " + x.line + " (with " + M$(x.under) + ' to spare)">Clears the ' + esc(x.line) + "</span>");
        else if (!(k === f)) tags.push('<span class="pill">' + WHY[k][1] + "</span>");
      });
      if (x.tradeOk) tags.push('<span class="pill warn">Tradable ' + day(x.tradeOk) + "</span>");
      else if (x.aggOk) tags.push('<span class="pill" title="Acquired by trade: he can be traded alone now, but not combined with other salaries until then">Alone until ' + day(x.aggOk) + "</span>");
      return '<tr><td class="l">' + pname(p, 24) + '<small class="tt-sub">' + esc(posOf(p)) + " · " + x.age + " · " + (x.thru <= 0 ? "expiring" : "through " + sname(x.thru)) + '<span class="only-m"> · ' + esc(team(x.t).short || x.t) + "</span></small>" + (tags.length ? '<div class="tt-why">' + tags.join(" ") + "</div>" : "") + "</td><td class=\"hide-m\">" + tcell(x.t) + "</td><td>" + M$(x.m.v) + "</td><td>" + M$(x.m.s) + '</td><td class="tt-sur ' + (x.m.sur >= 0 ? "pos" : "neg") + '">' + M$(x.m.sur) + '</td><td class="hide-m">' + vb(x.own) + "</td><td>" + (buy ? "" : tcell(x.best) + " ") + vb(x.bestV) + '<small class="tt-fill">' + (x.now && Math.abs(x.now.wn) >= 1e6 ? "this season " + (x.now.wn >= 0 ? "+" : "−") + Math.abs(Math.round(x.now.wn / 1e5) / 10).toFixed(1) + (x.now.dT >= 0.005 ? " (title odds +" + Math.round(x.now.dT * 100) + " pts)" : "") + "; " : "") + (x.bestV < 0 ? "needs about " + M$(-x.bestV) + " attached" : (x.gain >= 0 ? "+" : "−") + Math.abs(Math.round(x.gain / 1e5) / 10).toFixed(1) + " over his team") + (x.fills.length ? "; adds " + x.fills.map(function (k) { return H.FIT_NAME[k]; }).join(", ") : "") + "</small>" + (!buy && x.next ? '<small class="tt-fill">next: ' + esc(team(x.next).short || x.next) + " " + (x.nextV < 0 ? "−" : "+") + Math.abs(Math.round(x.nextV / 1e5) / 10).toFixed(1) + "</small>" : "") + '</small></td><td><a class="btn sm" href="' + href("trade", { ta: x.t, tb: x.best, a: "p:" + x.id }) + '" title="Open this deal in the Trade Builder">Trade</a></td></tr>';
    }).join(""), per === "now" ? "Value, salary and surplus for this season" : "Value, salary and surplus over every season of his deal, not discounted");
    html += '<p class="note">Value prices the wins he should add at what a win costs in salary around the league, after the games he\'ll miss. Surplus counts every dollar of salary. Trade values (the last three columns) count salary at 65%, the way real trades price it, and lean on each team\'s timeline and needs, so they don\'t add up from the first three. Best fit is the contender he\'s worth the most to (the middle of the league too for players 25 and under): his contract to it (its timeline, what its rotation lacks, its room under the tax) plus what he does for its season, by the title and playoff odds he adds, priced as the trade grades price them. That season number assumes the team sends back at least 80% of his salary from outside its top three, the players who add least per dollar first. When even that is negative, no contender comes out ahead taking him, and the number is about what would have to come with him.</p>';
    view.innerHTML = html;
    var bs = view.querySelector("[data-ttbuy]");
    if (bs) bs.addEventListener("change", function () { location.hash = href("targets", clean(Object.assign(qs({}), { buy: bs.value || undefined, f: undefined, s: undefined, o: undefined }))); });
    var sel = view.querySelector("[data-ttsort]");
    if (sel) sel.addEventListener("change", function () { location.hash = href("targets", clean(Object.assign(qs({}), { s: sel.value === DEF ? undefined : sel.value, o: undefined }))); });
  }
  // ---------- trade grades by model (tools/nba_deals.mjs, addModels) ----------
  // The grade is the Now model; each other model is stored as the change it makes to the grade's total and gross.
  var DMODELS = [["now", "Now"], ["track", "Track record"], ["marginal", "Marginal"], ["market", "Market"], ["noh", "Noh"]];
  var LADDER = ["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D", "D-", "F"];
  function dealModels(t) {
    if (!t.models) return null;
    return DMODELS.filter(function (m) { return m[0] === "now" || t.models[m[0]]; }).map(function (m) {
      var x = t.models[m[0]], tot = x ? t.total + x.d : t.total;
      return { k: m[0], name: m[1], total: tot, letter: x ? H.gradeLetter(tot * 1e6, (t.gross + x.dg) * 1e6) : t.letter };
    });
  }
  function modelLine(t) {
    var ms = dealModels(t);
    if (!ms || ms.length < 2) return "";
    var rk = function (l) { var i = LADDER.indexOf(l); return i < 0 ? 6 : i; }, r0 = rk(t.letter);
    var hi = ms.filter(function (m) { return rk(m.letter) <= r0 - 2; }), lo = ms.filter(function (m) { return rk(m.letter) >= r0 + 2; });
    var names = function (a) { return a.map(function (m) { return m.name; }).join(" and "); };
    var note = (hi.length ? names(hi) + (hi.length > 1 ? " like" : " likes") + " it more" : "") + (hi.length && lo.length ? "; " : "") + (lo.length ? names(lo) + (lo.length > 1 ? " like" : " likes") + " it less" : "");
    return '<div class="dl-models" title="The grade under each surplus model (Trades, Surplus models). Models the hub didn\'t have on the trade date are left out">' + ms.map(function (m) {
      return '<span class="' + (m.k === "now" ? "on" : rk(m.letter) < r0 ? "up" : rk(m.letter) > r0 ? "dn" : "") + '">' + esc(m.name) + " <b>" + esc(m.letter) + "</b></span>"; }).join("") +
      (note ? '<small>' + esc(note) + "</small>" : "") + "</div>";
  }
  // a deal's window on Trade Grades: its own when it has one, deadline week (Feb. 4-11, 2027) apart from the rest of the season
  function dealWin(x) { return x.window || (x.date >= "2027-02-04" && x.date <= "2027-02-11" ? "2027 deadline" : "2026-27 season"); }
  // ---------- Trade deadline: Thursday, Feb. 11, 2027, 3 p.m. ET ----------
  // Deadline season on one page: the clock, where every team stands (buying, in the middle or selling, by the hub's
  // playoff odds, the same tiers the Trade Builder weighs deals by), its payroll against the tax lines, the firsts it
  // could trade in one deal, and this season's trades as they land, graded (data/deals.json: found and graded twice a
  // day, every two hours in deadline week, every hour on deadline day).
  var DEADLINE = Date.UTC(2027, 1, 11, 20, 0), dlTimer = null;
  function dlClock() {
    var left = DEADLINE - Date.now();
    if (left <= 0) return '<b>Done</b><span>The deadline passed Thursday, Feb. 11, at 3 p.m. ET. Teams can still sign free agents and waived players.</span>';
    var d = Math.floor(left / 864e5), h = Math.floor(left % 864e5 / 36e5), m = Math.floor(left % 36e5 / 6e4);
    var big = d >= 2 ? d : d >= 1 || h >= 1 ? (d * 24 + h) + ":" + String(m).padStart(2, "0") : m + "m";
    var unit = d >= 2 ? "days to the trade deadline" : d >= 1 || h >= 1 ? "hours and minutes to the trade deadline" : "to the trade deadline";
    return "<b>" + big + "</b><span>" + unit + ", Thursday, Feb. 11, at 3 p.m. ET</span>";
  }
  function deadlinePage() {
    if (!DEALS) {
      view.innerHTML = '<h2 class="sec">Trade deadline</h2><p class="lede">Loading the trades…</p>';
      get("data/deals.json").then(function (d) { DEALS = d; if (state.route === "deadline") deadlinePage(); }).catch(function () { DEALS = { deals: [] }; if (state.route === "deadline") deadlinePage(); });
      return;
    }
    var M$ = function (x) { return "$" + (Math.abs(x) / 1e6).toFixed(1).replace(/\.0$/, "") + "M"; };
    var st = {}; H.standings(0).forEach(function (r) { st[r.code] = r; });
    var SL = {}; H.sellers().forEach(function (x) { SL[x.t] = x; });
    var line = function (c) {
      var bi = H.buyerInfo(c), L = bi.lines, pay = bi.pay;
      if (Math.abs(pay - L.tax) < 5e4) return "Right at the tax line";
      return pay > L.a2 ? M$(pay - L.a2) + " over the 2nd apron" : pay > L.a1 ? M$(pay - L.a1) + " over the 1st apron" : pay > L.tax ? M$(pay - L.tax) + " over the tax" : M$(L.tax - pay) + " under the tax";
    };
    var chipOf = function (c) { var x = SL[c], id = x && (x.chips[0] || x.dumps[0]), p = id && H.W.P[id]; return p ? pname(p, 18) : ""; };
    var row = function (c) {
      var r = st[c] || {}, t = team(c), ctx = H.teamCtx(c), f1 = H.firstsAtOnce(c).length, needs = H.teamNeeds(c).top.slice(0, 2).map(function (k) { return H.FIT_NAME[k]; });
      var side = ctx.tier === "rebuild" || (SL[c] && SL[c].kind === "sell") ? (chipOf(c) ? '<span class="ddl-k">Top chip</span>' + chipOf(c) : "") : needs.length ? '<span class="ddl-k">Needs</span>' + esc(needs.join(", ")) : "";
      return '<li style="--tc:' + esc(t.color || "#33415c") + '"><a class="ddl-t" href="' + href("targets", ctx.tier === "contend" ? { buy: c } : { sell: c }) + '" title="' + esc(t.name) + ' on Trade Targets">' + logo(c, 22) + "<b>" + esc(t.short || c) + "</b><small>" + t.w + "-" + t.l + "</small></a>" +
        '<span class="ddl-po"><b>' + Math.round((r.playoffs || 0) * 100) + "%</b><small>playoffs</small></span>" +
        '<span class="ddl-m">' + esc(line(c)) + (SL[c] && SL[c].kind === "shed" ? ' <span class="pill">Shedding salary</span>' : "") + "<small>" + (f1 ? f1 + (f1 > 1 ? " firsts" : " first") + " it can trade in one deal" : "No first it can trade") + "</small></span>" +
        '<span class="ddl-s">' + side + "</span></li>";
    };
    var by = { contend: [], middle: [], rebuild: [] };
    H.codes.forEach(function (c) { by[H.teamCtx(c).tier].push(c); });
    var po = function (c) { return (st[c] || {}).playoffs || 0; };
    by.contend.sort(function (a, b) { return po(b) - po(a); }); by.middle.sort(function (a, b) { return po(b) - po(a); }); by.rebuild.sort(function (a, b) { return po(a) - po(b); });
    var col = function (k, h, sub) { return by[k].length ? '<section class="ddl-col ddl-' + k + '"><h3>' + h + " <small>" + by[k].length + "</small></h3><p>" + sub + "</p><ul>" + by[k].map(row).join("") + "</ul></section>" : ""; };
    // this season's deals, newest first
    var deals = (DEALS.deals || []).filter(function (x) { return x.graded && (dealWin(x) === "2026-27 season" || dealWin(x) === "2027 deadline"); }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    var nP = 0, n1 = 0; deals.forEach(function (x) { x.moves.forEach(function (m) { if (m.kind === "p") nP++; if (m.kind === "k" && /^\d{4}-1-/.test(m.id)) n1++; }); });
    var wk = deals.filter(function (x) { return dealWin(x) === "2027 deadline"; }).length;
    var dealRow = function (x) {
      return '<li><a href="' + href("deals", { d: x.id }) + '"><span class="ddl-d">' + fmtShort(x.date) + "</span><span class=\"ddl-n\">" + esc(x.title) + '</span><span class="ddl-g">' + x.teams.map(function (c) {
        var g = x.graded.teams[c]; return '<span title="' + esc(team(c).name) + '">' + logo(c, 18) + "<b>" + esc(g ? g.letter : "") + "</b></span>"; }).join("") + "</span></a></li>";
    };
    var html = '<div class="ddl"><h2 class="sec">Trade deadline</h2><div class="ddl-clock" id="ddl-clock">' + dlClock() + "</div>" +
      '<p class="lede">Where all 30 teams stand going into the deadline, and every trade this season as it lands, graded the day it happens.</p>';
    html += '<div class="ddl-cols">' + col("contend", "Buying", "65% or better to make the playoffs") + col("middle", "In the middle", "Between 30% and 65%") + col("rebuild", "Selling", "30% or worse") + "</div>";
    html += '<section class="panel ddl-deals"><h3>This season\'s trades <small>' + (deals.length ? deals.length + " so far, moving " + nP + (nP === 1 ? " player" : " players") + " and " + n1 + (n1 === 1 ? " first" : " firsts") + (wk ? ", " + wk + " in deadline week" : "") + '. <a href="' + href("deals") + '">Trade Grades</a>' : "") + '</small></h3><div class="body">' + (deals.length ? "<ul>" + deals.map(dealRow).join("") + "</ul>" : '<p class="note">None yet.</p>') + "</div></section>";
    html += '<p class="note">Playoff odds from the hub\'s season simulations; a team\'s column is the tier the Trade Builder weighs deals by. Payroll is this season\'s against the tax and apron lines. Firsts: how many first-round picks it could send in one trade under the Stepien rule (never without a first in back-to-back future drafts), with frozen picks out. Top chip: the player worth most to the contender he fits best. New trades are picked up from the league\'s transaction log twice a day, every two hours from Feb. 4 and every hour on deadline day. ' + howLink() + "</p></div>";
    view.innerHTML = html;
    clearInterval(dlTimer);
    dlTimer = setInterval(function () { var el = document.getElementById("ddl-clock"); if (!el || state.route !== "deadline") { clearInterval(dlTimer); return; } el.innerHTML = dlClock(); }, 30000);
  }
  function dealsPage() {
    if (!DEALS) {
      view.innerHTML = '<div class="dl"><h2 class="sec">Trade Grades</h2><p class="lede">Loading the trades…</p></div>';
      get("data/deals.json").then(function (d) { DEALS = d; if (state.route === "deals") dealsPage(); }).catch(function () { DEALS = { deals: [] }; if (state.route === "deals") dealsPage(); });
      return;
    }
    var all = (DEALS.deals || []).filter(function (d) { return d.graded; }).sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    // windows of the calendar, newest first: this season, then earlier ones graded against the league as it stood then
    var WIN = ["2027 deadline", "2026-27 season", "2026 offseason", "2026 draft", "2026 deadline"];
    var winOf = dealWin;
    var have = WIN.filter(function (w) { return all.some(function (x) { return winOf(x) === w; }); });
    var pick = state.q.d || "", hit = all.filter(function (x) { return x.id === pick; })[0];
    var win = hit ? winOf(hit) : have.indexOf(state.q.w) >= 0 ? state.q.w : have[0];
    // past: graded against the league of its day (the picks as they projected then); that: the season it's about is over
    var deals = all.filter(function (x) { return winOf(x) === win; }), past = ["2026 offseason", "2026 draft", "2026 deadline"].indexOf(win) >= 0, that = win === "2026 deadline";
    // one trade at a time, picked from a strip of trade icons (the teams' logos and the date); newest first
    var d = hit || deals[0];
    var gl = function (L) { return "g" + L.charAt(0); };
    var day = function (iso) { var t = new Date(iso + "T12:00:00Z"); return t.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }); };
    var M$ = function (x) { return x == null ? "" : !Math.round(x / 1e5) ? "$0" : "$" + (Math.abs(x) / 1e6).toFixed(1).replace(/\.0$/, "") + "M"; };
    var dM = function (x) { return x > 0 ? "+" + M$(x) : x < 0 ? "−" + M$(x) : "$0"; };
    // value (the grade's currency) in colored chips, kept apart from money on the books, which stays plain
    var vb = function (x) { var r = Math.round(x * 10) / 10; return '<span class="vb ' + (r > 0 ? "pos" : r < 0 ? "neg" : "") + '">' + (r > 0 ? "+" : r < 0 ? "−" : "") + Math.abs(r).toFixed(1) + "</span>"; };
    var who = function (id, nm) { return id && H.W.P[id] ? '<span class="pl" data-p="' + esc(id) + '"><span class="nm">' + esc(nm) + "</span></span>" : esc(nm); };
    var LN = { room: "Under the cap", cap: "Over the cap", tax: "Taxpayer", a1: "1st apron", a2: "2nd apron" };
    var RANK = { room: 0, cap: 1, tax: 2, a1: 3, a2: 4 };
    // how far from the line that matters next: the one above it, or how deep into the top tier
    var gap = function (y) {
      var p = y.payAfter, L = y.lines || {}, k = y.lineAfter;
      if (!L.cap) return "";
      if (k === "a2") return M$(p - L.a2) + " over the 2nd apron";
      var up = { room: ["cap", "room under the cap"], cap: ["tax", "under the tax"], tax: ["a1", "under the 1st apron"], a1: ["a2", "under the 2nd apron"] }[k];
      return M$(L[up[0]] - p) + " " + up[1];
    };
    var LEDE = { "2026 draft": "Draft-night trades in June 2026, graded the night of the draft: each pick by what its slot is worth (the player taken stands for it), players by the season just finished, payrolls as they stood before free agency.",
      "2026 offseason": "Trades from the end of June 2026 to camp, each graded as the league stood that day: rosters before the signings and trades that came after, players by the season just finished, no games yet. A sign-and-trade counts no savings for the team sending the player, which could only have let him walk.",
      "2026 deadline": "The 2026 trade deadline (Jan. 7 to Feb. 5, 2026), graded as the league stood the day of each deal: players by their play to that point, picks by where teams then projected to finish, 2025-26 payrolls and tax lines. What happened after doesn't count, so a pick that got lucky in the lottery doesn't make the trade look smarter than it was." };
    var html = '<div class="dl"><h2 class="sec">Trade Grades</h2>' + (have.length > 1 ? '<nav class="dl-win" aria-label="When">' + have.map(function (w) { return '<a href="' + href("deals", { w: w }) + '"' + (w === win ? ' aria-current="true"' : "") + ">" + esc(w) + "</a>"; }).join("") + "</nav>" : "") +
      '<p class="lede">' + (LEDE[win] || "Every trade this season, graded by the Trade Builder\'s engine the day it happened. Grades don\'t change after the fact.") + "</p>";
    html += '<nav class="dl-pick" aria-label="Trades">' + deals.map(function (x) {
      return '<a href="' + href("deals", { d: x.id }) + '"' + (x === d ? ' aria-current="true"' : "") + ' title="' + esc(x.title) + '"><span class="dl-lg">' + x.teams.map(function (c) { return logo(c, 26); }).join("") + "</span><small>" + esc(day(x.date)) + "</small></a>";
    }).join("") + "</nav>";
    if (!d) { view.innerHTML = html + '<p class="note">No graded trades yet.</p></div>'; return; }
    // One trade, laid out as sections that compare the teams side by side: the scorecard, the deal (each piece once,
    // under the team that gets it), the money by season, how each grade adds up, the rotations, and the read
    var T = d.teams.filter(function (c) { return d.graded.teams[c]; }), G = d.graded.teams;
    var nick = function (c) { return team(c).short || c; };
    var cols = function (fn) { return '<div class="tgx-cols n' + T.length + '">' + T.map(function (c) { return '<div class="tgx-col" style="--tc:' + esc(team(c).color) + '"><div class="tgx-who">' + logo(c, 18) + "<b>" + esc(nick(c)) + "</b></div>" + fn(c, G[c]) + "</div>"; }).join("") + "</div>"; };
    var sec = function (title, body, sub) { return '<section class="tgx-sec"><h4 class="tgx-h">' + title + (sub ? " <small>" + sub + "</small>" : "") + "</h4>" + body + "</section>"; };
    html += '<article class="tgd"><header class="tgx-head"><div><time datetime="' + esc(d.date) + '">' + esc(day(d.date)) + "</time><h3>" + esc(d.title) + "</h3>" + (d.auto ? '<span class="pill" title="' + esc(d.note || "Found by the hub on its own from the roster feed and the pick ledger") + '">Found automatically</span>' : "") + "</div>" + (d.src ? '<a class="dl-src" href="' + esc(d.src) + '" target="_blank" rel="noopener">Source</a>' : "") + "</header>";
    // the scorecard
    html += '<div class="tgx-score n' + T.length + '">' + T.map(function (c) {
      var t = G[c], wins = (t.dw > 0 ? "+" : t.dw < 0 ? "−" : "±") + Math.abs(t.dw).toFixed(1) + " wins", odds = t.odds ? oddsTxt({ titleBefore: t.odds.title[0], titleAfter: t.odds.title[1], poBefore: t.odds.po[0], poAfter: t.odds.po[1] }).replace(/^, /, "; ") : "";
      return '<div class="tgx-card" style="--tc:' + esc(team(c).color) + '"><span class="grade ' + gl(t.letter) + '">' + esc(t.letter) + '</span><div class="tgx-cn"><a class="dl-tn" href="' + href("team/" + c, {}) + '">' + logo(c, 30) + "<b>" + esc(team(c).name) + '</b></a><span class="dl-w' + (t.dw > 0 ? " up" : t.dw < 0 ? " dn" : "") + '">' + wins + (that ? " that season" : " this season") + odds + "</span>" +
        (t.keys && t.keys.length ? '<div class="dl-keys">' + t.keys.map(function (k) { return "<span>" + esc(k) + "</span>"; }).join("") + "</div>" : "") + modelLine(t) + "</div></div>";
    }).join("") + "</div>";
    // the deal: every piece once, under the team that gets it, with what it's worth to them (and to the team that sent it)
    var mv = {}; T.forEach(function (c) { var mine = d.moves.filter(function (m) { return m.to === c || m.from === c; }); mine.forEach(function (m, k) { var x = G[c].pieces[k]; if (!x) return; var key = m.kind + ":" + m.id; mv[key] = mv[key] || { m: m }; mv[key][m.to === c ? "rx" : "tx"] = x; }); });
    html += sec("The deal", cols(function (c) {
      var rows = Object.keys(mv).map(function (k) { return mv[k]; }).filter(function (o) { return o.m.to === c && o.rx; });
      var tot = rows.reduce(function (a, o) { return a + o.rx.surplus; }, 0);
      return '<table class="dl-tab tgx-deal"><thead><tr><th>Gets</th><th class="n" title="What he adds on the court the rest of the season, in dollars (wins at the price of a win)">On court<small>' + (that ? "that season" : "this season") + '</small></th><th class="n" title="What he\'s paid the rest of the season">Salary<small>' + (that ? "that season" : "this season") + '</small></th><th class="n" title="What it\'s worth to ' + esc(team(c).name) + ' over what it costs, every season of the deal, in $M">Surplus<small>whole deal</small></th></tr></thead><tbody>' + rows.map(function (o) {
        var x = o.rx, gpk = o.m.kind === "k" && !past ? H.pickById(o.m.id) : null, rg = gpk && H.pickRange ? H.pickRange(gpk) : null, pj = x.proj;
        // an earlier season's pick: where it projected the day of the trade (and where it landed, from the deal's notes)
        var rgs = past ? (pj && pj.mid ? "projected No. " + pj.mid + " (" + pj.lo + "–" + pj.hi + ")" + (pj.conveys < 0.995 ? ", " + Math.round(pj.conveys * 100) + "% to convey" : "") + (d.landed && d.landed[o.m.id] ? "; " + esc(d.landed[o.m.id]) : "") + " · " : "") :
          rg ? "now projects No. " + rg.mid + " (" + rg.lo + "–" + rg.hi + "), worth " + M$(rg.vLo) + "–" + M$(rg.vHi) + (rg.conveys < 0.995 ? ", conveys " + Math.round(rg.conveys * 100) + "%" : "") + " · " : gpk && gpk.group ? '<span title="' + esc(gpk.note || "") + '">one of a group of picks, settled by its terms</span> · ' : "";
        return '<tr><td class="nm">' + who(x.id, x.name) + "<small>" + rgs + (x.thru ? esc(x.thru) + " · " : "") + "from " + esc(nick(o.m.from)) + (o.tx ? ", worth " + (o.tx.surplus < 0 ? "−" : "") + Math.abs(o.tx.surplus).toFixed(1) + " to them" : "") + '</small></td><td class="n">' + (x.court0 != null ? M$(x.court0) : '<span class="faint">' + (x.kind === "k" ? "pick" : "") + "</span>") + '</td><td class="n">' + (x.sal0 != null ? M$(x.sal0) : x.sal != null && x.kind !== "k" ? M$(x.sal) : "") + '</td><td class="n">' + vb(x.surplus) + "</td></tr>";
      }).join("") + '<tr class="tot"><td>Value in</td><td></td><td></td><td class="n">' + vb(tot) + "</td></tr></tbody></table>";
    }), "value in $M, to the team getting it");
    // the money, season by season
    html += sec("On the books", cols(function (c, t) {
      if (!t.years || !t.years.length) return "";
      return '<table class="dl-tab dl-yrs"><thead><tr><th></th><th class="n">Payroll</th><th>Cap line</th><th class="n">Tax bill</th></tr></thead><tbody>' + t.years.map(function (y) {
        var moved = y.lineBefore && y.lineAfter && y.lineBefore !== y.lineAfter, up = moved && RANK[y.lineAfter] > RANK[y.lineBefore];
        var line = y.lineAfter ? '<b class="' + (moved ? (up ? "neg" : "pos") : "") + '">' + (moved ? esc(LN[y.lineBefore]) + " → " : "") + esc(LN[y.lineAfter]) + "</b><small>" + esc(gap(y)) + "</small>" : "";
        var tx = y.taxBefore === y.taxAfter ? (y.taxBefore ? M$(y.taxBefore) : '<span class="faint">none</span>') : M$(y.taxBefore) + " → " + M$(y.taxAfter);
        // (from two seasons out the payroll is partly projected: re-signings, rookies and fills; what's signed is shown under it)
        return "<tr><td>" + esc(y.season) + '</td><td class="n"><b>' + M$(y.payAfter) + '</b><small class="' + (y.clears > 0 ? "pos" : y.clears < 0 ? "neg" : "") + '">' + (y.clears ? dM(-y.clears) : "no change") + "</small>" +
          (y.signedAfter != null && y.signedAfter < y.payAfter - 5e5 ? '<small class="dl-signed" title="Salary already signed. The rest is the hub\'s projection: players it expects to re-sign, draft picks and fills to 13">' + M$(y.signedAfter) + " signed</small>" : "") + '</td><td class="ln">' + line + '</td><td class="n">' + tx + "</td></tr>";
      }).join("") + "</tbody></table>";
    }), "payroll after the trade, the line it sits at, the tax bill");
    // how each grade adds up
    html += sec("How the grade adds up", cols(function (c, t) {
      var parts = [["Players and picks", t.value], ["Wins", t.wins], ["Tax", t.tax], ["Cap lines", t.line]].filter(function (x) { return Math.abs(x[1] || 0) >= 0.05; });
      return '<div class="dl-eq">' + parts.map(function (x) { return "<span>" + vb(x[1]) + "<small>" + x[0] + "</small></span>"; }).join("<i>+</i>") + '<i>=</i><span class="tot">' + vb(t.total) + "<small>Grade " + esc(t.letter) + "</small></span></div>";
    }), "in value, $M");
    // the rotations (not kept for an earlier season's trades)
    if (T.some(function (c) { return G[c].rotation && G[c].rotation.after.length; })) html += sec("Rotation after the trade", cols(function (c, t) {
      if (!t.rotation || !t.rotation.after.length) return "";
      var was = {}; t.rotation.before.forEach(function (r) { was[r.id] = r.min; });
      var inn = {}, outN = {}; t.pieces.forEach(function (x) { if (x.id) (x.dir === "in" ? inn : outN)[x.id] = 1; });
      var gone = t.rotation.before.filter(function (r) { return outN[r.id]; });
      var bar = function (r, cls, delta) {
        return '<li class="' + cls + '"><span class="rn">' + who(r.id, r.n) + (H.W.P[r.id] ? '<small class="rp">' + esc(posOf(H.W.P[r.id])) + "</small>" : "") + (cls === "new" ? "<em>New</em>" : cls === "gone" ? '<em class="out">Out</em>' : "") + '</span><span class="rb"><i style="width:' + Math.min(100, r.min / 40 * 100).toFixed(0) + '%"></i></span><b>' + r.min + "</b><small" + (delta ? ' class="' + (delta > 0 ? "pos" : "neg") + '">' + (delta > 0 ? "+" : "−") + Math.abs(delta) : ">") + "</small></li>";
      };
      return '<ol class="dl-rot">' + t.rotation.after.map(function (r) { var nw = !!inn[r.id]; return bar(r, nw ? "new" : "", nw || was[r.id] == null ? 0 : r.min - was[r.id]); }).join("") + gone.map(function (r) { return bar(r, "gone", 0); }).join("") + "</ol>";
    }), "minutes a game");
    if (d.read && T.some(function (c) { return d.read[c]; })) html += sec("The read", cols(function (c) { return d.read[c] ? '<p class="tgx-read">' + esc(d.read[c]) + "</p>" : ""; }));
    // since then: what happened after an earlier season's trade, beside the grade and not in it
    if (d.since) html += sec("Since then", '<p class="tgx-read">' + esc(d.since) + "</p>", "not part of the grade");
    html += (d.note ? '<p class="dl-note">' + esc(d.note) + "</p>" : "") + "</article>";
    html += '<p class="note">How a grade works: the same reading as the Trade Builder, counted in value: what a player or pick is worth to the team over what it costs (a contender weighs this season more, a rebuilding team the future); add this season\'s wins in dollars for a team in the race, the luxury tax a deal adds or saves and the cap lines it crosses. Payroll and lines are each season\'s, with options called the way the hub projects them; from two seasons out the payroll includes the players the hub expects to re-sign (at most 15, and a team over the second apron lets its lesser free agents go) and the tax is figured on what\'s already signed. Rotation minutes come from the hub\'s depth chart. Each trade is graded with the rosters and pick ownership rewound to the day it happened.</p></div>';
    view.innerHTML = html;
  }

  // ---------- line maker: your own line for any game ----------
  // Each team's net rating from the hub's player model at full strength (everyone not out for the season), scaled to
  // the market (the model's gaps ran about 25% wide of real spreads), then tonight's absences: take a player out and
  // the rotation is rebuilt around who's left, so his cost counts who takes his minutes. Home court and back-to-backs
  // on top. Your ratings, who sits and your adjustments stay in this browser.
  var SM_KEY = "spreads.v1", SM_SCALE = 0.8, SM_SD = 12, smPick = null;
  var HCA_DEF = 2.0, HCA_TEAM = { DEN: 3.0, UTA: 2.5 };
  var SM_SIT = { b2b: { why: "Second night of a back-to-back: worth a bit over a point in today's market" }, three: { why: "Third game in four nights, on top of any back-to-back" } };
  // what a player is worth to a line, half from impact and half from production. Impact: his rating (points per 100
  // possessions against an average player) over a replacement-level fill-in at -2, times his share of 48 minutes.
  // Production: points, assists and rebounds a game over a role player's baseline. Books lean on stars' scoring more than
  // impact models do, so the blend lands closer to how lines move (it missed a hand-made market list by 0.57 points a
  // player, against 0.73 for impact alone): Jokic and Doncic near 7, Tatum 5, Brunson and Curry near 4, a starting
  // center who doesn't score 1.5 to 2.
  var SM_REPL = -2, SM_NOTE = 1;
  function smState() { var s = load(SM_KEY, null) || {}; s.r = s.r || {}; s.out = s.out || {}; s.adj = s.adj || {}; s.hh = s.hh || {}; s.sit = s.sit || {}; return s; }
  function smSave(s) { save(SM_KEY, s); }
  function smPts(x) { var r = Math.round(x * 10) / 10; return (r > 0 ? "+" : r < 0 ? "−" : "") + Math.abs(r).toFixed(1); }
  function smHalf(x) { return Math.round(x * 2) / 2; }
  function lastN(n) { var w = String(n || "").split(" ").filter(function (x) { return !/^(Jr\.?|Sr\.?|II|III|IV)$/.test(x); }); return w.length > 1 ? w.slice(1).join(" ") : n; }
  // the book line: the nearest half point, priced so the side laying it costs a little more when the fair line sits
  // past it (win chances from a normal curve; -110 both ways at an even split, the usual 4.5% hold)
  function bookLine(a, h, m, sd) {
    var fav = m >= 0 ? h : a, fm = Math.abs(m), half = Math.round(fm * 2) / 2;
    if (half === 0) return { txt: "Pick'em", odds: "-110" };
    var z = (fm - half) / sd, p = 0.5 * (1 + (z >= 0 ? 1 : -1) * Math.sqrt(1 - Math.exp(-2 * z * z / Math.PI)));
    var imp = Math.min(0.9, Math.max(0.1, p + 0.0238)), odds = imp >= 0.5 ? -100 * imp / (1 - imp) : 100 * (1 - imp) / imp;
    odds = Math.round(odds / 5) * 5;
    return { txt: fav + " −" + half.toFixed(1).replace(/\.0$/, ""), odds: (odds > 0 ? "+" : "") + odds };
  }
  function exactTxt(a, h, m) { var r = Math.round(m * 10) / 10; return r === 0 ? "Pick'em" : (r > 0 ? h : a) + " −" + Math.abs(r).toFixed(1); }

  function smLineTxt(a, h, m) { var r = smHalf(m); return r === 0 ? "Pick'em" : (r > 0 ? h : a) + " −" + Math.abs(r).toFixed(1).replace(/\.0$/, ""); }
  // hasn't played this season (no games in his current line): out until he does
  function smNoGames(p) { return H.lmNoGames(p); }
  function smDefaultOut(p) { return H.lmDefaultOut(p); }
  function smRotation(code) { return H.lmRotation(code); }
  function smIsOut(code, p, st) { var o = st.out[code]; return o && p.id in o ? !!o[p.id] : smDefaultOut(p); }
  function smOuts(code, st) { return smRotation(code).filter(function (x) { return smIsOut(code, x.p, st); }).map(function (x) { return x.p.id; }); }
  function smVal(code, id) { var r = smRotation(code).filter(function (x) { return String(x.p.id) === String(id); })[0]; return r ? r.v : 0; }
  function smLine(code, st) {
    var full = H.lmFull(code), rot = smRotation(code), I = H.lmInjuries(code, function (p) { return smIsOut(code, p, st); }, function (p) { var o = st.out[code]; return !!(o && p.id in o); }), outs = I.outs, inj = I.inj;
    var rating = st.r[code] != null ? st.r[code] : full, adj = st.adj[code] || 0;
    var notable = rot.filter(function (x) { return H.lmOutCost(x) >= SM_NOTE && smIsOut(code, x.p, st); });
    return { code: code, model: full, rating: rating, mine: st.r[code] != null, inj: inj, q: I.q, qs: I.qs, outs: outs, notable: notable, adj: adj, total: rating + inj + adj };
  }
  // ---- track record: the hub's line before each game (tools/nba_lines_log.mjs, the same math as this page with the
  // injury report as it stood), graded against the closing line (data/lines_hist.json) and the final; plus your own
  // lines, saved in this browser when you open a game
  var LMT = null, lmtWait = null;
  function lmLoadTrack() {
    var get = function (u) { return fetch(u, { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); };
    if (!lmtWait) lmtWait = Promise.all([get("data/lines_log.json"), get("data/lines_hist.json")]).then(function (r) { LMT = { log: r[0] || {}, hist: r[1] || {} }; });
    return lmtWait;
  }
  var LM_MYLOG = "lines.log";
  function lmMyLog() { return load(LM_MYLOG, {}) || {}; }
  function lmLogMine(g, m) { if (!g || g.st !== "pre") return; var L = lmMyLog(), cur = L[g.id]; if (cur && Math.abs(cur.m - m) < 0.05) return; L[g.id] = { m: Math.round(m * 10) / 10, at: Date.now() }; save(LM_MYLOG, L); }
  function lmGrade(rows, key, edge) {
    var n = rows.length, gap = 0, miss = 0, mk = 0, w = 0, l = 0, p = 0, su = 0, suN = 0;
    rows.forEach(function (x) { var v = x[key], d = v - x.mk, cov = x.res - x.mk; gap += Math.abs(d); miss += Math.abs(v - x.res); mk += Math.abs(x.mk - x.res);
      if (Math.abs(d) >= edge && d !== 0) { if (cov === 0) p++; else if ((cov > 0) === (d > 0)) w++; else l++; }
      if (x.res && v) { suN++; if ((v > 0) === (x.res > 0)) su++; } });
    return { n: n, gap: n ? gap / n : 0, miss: n ? miss / n : 0, mkMiss: n ? mk / n : 0, w: w, l: l, p: p, su: su, suN: suN };
  }
  function lmTrackPanel() {
    if (!LMT) { lmLoadTrack().then(function () { if (state.route === "lines" || state.route === "record") render(); }); return ""; }
    var mine = lmMyLog(), hubRows = [], myRows = [], offRows = [];
    Object.keys(LMT.log).forEach(function (id) {
      var e = LMT.log[id], c = LMT.hist[id] && LMT.hist[id].c; if (e.hs == null) return;
      // a game that never had a market line (off the board: a star's status unknown, say) still grades straight up
      // and on the margin, kept apart so the against-the-close numbers stay like for like
      if (!c || c[0] == null) { offRows.push({ hub: e.hub, res: e.hs - e.as }); return; }
      var row = { d: e.d, hub: e.hub, mk: -c[0], res: e.hs - e.as }; hubRows.push(row);
      if (mine[id]) myRows.push({ d: e.d, mine: mine[id].m, mk: row.mk, res: row.res });
    });
    var pc = function (w, l) { return w + l ? Math.round(w / (w + l) * 100) + "%" : "—"; };
    var tile = function (v, l, good) { return '<div class="tr-t' + (good === true ? " good" : good === false ? " bad" : "") + '"><b>' + v + "</b><small>" + l + "</small></div>"; };
    var h = '<details class="panel sm-track" open><summary><h3 style="display:inline">Results <small>' + hubRows.length + " games graded</small></h3></summary>";
    if (!hubRows.length) h += '<p class="note">The hub started logging its line before every game on Dec. 7, 2026, so the first grades land after tonight\'s games finish and their closing lines come in.</p>';
    else {
      var A = lmGrade(hubRows, "hub", 0), E = lmGrade(hubRows, "hub", 3);
      h += '<p class="tr-h">The hub\'s line, before tip-off</p><div class="tr-tiles">' + tile(A.gap.toFixed(1), "points from the closing line, on average") +
        tile(A.miss.toFixed(1) + " <i>vs " + A.mkMiss.toFixed(1) + "</i>", "average miss on the final margin: hub vs. the close", (Math.abs(A.miss - A.mkMiss) < 0.05 ? null : A.miss < A.mkMiss)) +
        tile(E.w + "-" + E.l + (E.p ? "-" + E.p : ""), "against the spread when the hub was 3+ points off the close (" + pc(E.w, E.l) + ")", E.w + E.l ? E.w / (E.w + E.l) >= 0.524 : null) +
        tile(pc(A.su, A.suN - A.su), "picked the winner straight up") + "</div>";
      var days = {}; hubRows.forEach(function (x) { (days[x.d] = days[x.d] || []).push(x); });
      h += '<div class="scroll"><table class="t sm-bt"><thead><tr><th class="l">Day</th><th class="r">Games</th><th class="r">From close</th><th class="r">Hub miss</th><th class="r">Close miss</th><th class="r">ATS</th></tr></thead><tbody>' + Object.keys(days).sort().reverse().slice(0, 14).map(function (d) { var G = lmGrade(days[d], "hub", 0); return '<tr><td class="l">' + new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" }) + '</td><td class="r">' + G.n + '</td><td class="r tr-gap"><span style="width:' + (Math.min(4, G.gap) / 4 * 52).toFixed(0) + 'px"></span>' + G.gap.toFixed(1) + '</td><td class="r' + (G.miss < G.mkMiss ? " pos" : "") + '">' + G.miss.toFixed(1) + '</td><td class="r">' + G.mkMiss.toFixed(1) + '</td><td class="r">' + G.w + "-" + G.l + (G.p ? "-" + G.p : "") + "</td></tr>"; }).join("") + "</tbody></table></div>";
    }
    if (offRows.length) {
      var oSu = offRows.filter(function (x) { return x.res && (x.hub > 0) === (x.res > 0); }).length, oMiss = offRows.reduce(function (t, x) { return t + Math.abs(x.hub - x.res); }, 0) / offRows.length;
      h += '<p class="note">Off the board (no market line, so no spread to grade against): ' + offRows.length + " game" + (offRows.length > 1 ? "s" : "") + ", the hub picked " + oSu + "-" + (offRows.length - oSu) + " straight up and missed the margin by " + oMiss.toFixed(1) + " points on average.</p>";
    }
    if (myRows.length) { var M = lmGrade(myRows, "mine", 1.5); h += '<p class="tr-h">Your lines</p><div class="tr-tiles">' + tile(M.n, "games you made a line for") + tile(M.gap.toFixed(1), "points from the closing line") + tile(M.miss.toFixed(1) + " <i>vs " + M.mkMiss.toFixed(1) + "</i>", "average miss on the final: you vs. the close", (Math.abs(M.miss - M.mkMiss) < 0.05 ? null : M.miss < M.mkMiss)) + tile(M.w + "-" + M.l + (M.p ? "-" + M.p : ""), "against the spread when you were 1.5+ off (" + pc(M.w, M.l) + ")", M.w + M.l ? M.w / (M.w + M.l) >= 0.524 : null) + "</div>"; }
    else h += '<p class="note">Your lines: open any upcoming game here and the line you make is saved in this browser and graded once it\'s played.</p>';
    h += '<p class="note">The hub\'s line is set the way this page sets it, with the injury report as it stood a few hours before tip-off. The closing line is the sharpest number there is; beating 52.4% against the spread is what it takes to profit at -110.</p></details>';
    return h;
  }
  function smHca(c, st) { return st.hh[c] != null ? st.hh[c] : HCA_TEAM[c] != null ? HCA_TEAM[c] : HCA_DEF; }
  // the schedule from tonight.json: upcoming games, and who played the day before (back-to-backs)
  function smGames() {
    var raw = window.Tonight && Tonight.raw ? Tonight.raw() : null, cfg = tonightCfg(), out = [];
    if (!raw || !raw.data) return out;
    raw.data.games.forEach(function (g) {
      var a = cfg.team(g.a.ab).code, h = cfg.team(g.h.ab).code, b = raw.bets.games[g.id], sp = b && b.an && b.an.sp && b.an.sp[0], tt = b && b.an && (b.an.tot && b.an.tot[0] != null ? b.an.tot[0] : b.an.op && b.an.op[1]);
      out.push({ id: g.id, a: a, h: h, day: g.day, at: g.at, st: g.st, neutral: !!g.neutral, mkt: sp == null ? null : -sp, tot: tt == null ? null : +tt });
    });
    return out;
  }
  function smDayBefore(d, n) { var t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() - (n || 1)); return t.toISOString().slice(0, 10); }
  // every game day we know of: tonight's feed (yesterday on) plus the rest of the schedule
  var SMDAYS = null;
  function smPlayed(c, day) {
    if (!SMDAYS) { SMDAYS = {}; var add = function (d, x, y) { (SMDAYS[d] = SMDAYS[d] || {})[x] = 1; SMDAYS[d][y] = 1; }; smGames().forEach(function (g) { add(g.day, g.a, g.h); }); (H.W.sched || []).forEach(function (g) { add(g.d, g.a, g.h); }); }
    return !!(SMDAYS[day] && SMDAYS[day][c]);
  }
  function smB2B(c, g) { return smPlayed(c, smDayBefore(g.day, 1)); }
  function smThree(c, g) { return [1, 2, 3].filter(function (n) { return smPlayed(c, smDayBefore(g.day, n)); }).length >= 2; }
  function smEdge(a, h, neutral, st, g, all) {
    var parts = [], on = function (k) { return st.sit[k] !== false; };
    if (!neutral) parts.push({ key: "home", label: "Home court, " + h, v: smHca(h, st), on: true });
    if (g && smB2B(h, g)) parts.push({ key: "b2b", label: h + " on a back-to-back", v: -1.2, on: on("b2b") });
    if (g && smB2B(a, g)) parts.push({ key: "b2b", label: a + " on a back-to-back", v: 1.2, on: on("b2b") });
    if (g && smThree(h, g)) parts.push({ key: "three", label: h + " 3rd in 4 nights", v: -0.5, on: on("three") });
    if (g && smThree(a, g)) parts.push({ key: "three", label: a + " 3rd in 4 nights", v: 0.5, on: on("three") });
    return { parts: parts, total: parts.reduce(function (t, x) { return t + (x.on ? x.v : 0); }, 0) };
  }
  function smMargin(a, h, neutral, st, g, all) { return smLine(h, st).total - smLine(a, st).total + smEdge(a, h, neutral, st, g, all).total; }
  function smKick(g) { var d = new Date(g.at); return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + " · " + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); }
  function smCurPair() { var t = view.querySelectorAll(".sm-team"); return { a: state.q.a || (t[0] && t[0].dataset.code), h: state.q.h || (t[1] && t[1].dataset.code) }; }
  // the line maker's track record, as its own view: every game the hub priced, graded against the close and the result
  function recordPage() {
    var body = lmTrackPanel();
    view.innerHTML = '<h2 class="sec">Line maker</h2><p class="lede">How the hub\'s line, and the lines you made, have done: against the closing market line and against what happened.</p>' + (body || '<p class="loading">Loading the track record…</p>');
  }
  function linesPage() {
    if (!window.Tonight || !Tonight.ready()) { view.innerHTML = '<p class="loading">Loading the line maker…</p>'; if (window.Tonight) Tonight.load().then(function () { if (state.route === "lines") render(); }); return; }
    if (!BPI) { view.innerHTML = '<p class="loading">Loading the line maker…</p>'; loadBpi().then(function (b) { H.lmSetBpi(b.teams); if (state.route === "lines") render(); }); return; }
    H.lmSetBpi(BPI.teams);
    var st = smState(), codes = H.codes.slice().sort(function (x, y) { return team(x).name.localeCompare(team(y).name); });
    var all = smGames(), upcoming = all.filter(function (g) { return g.st === "pre"; }).sort(function (x, y) { return x.at < y.at ? -1 : 1; });
    var days = []; upcoming.forEach(function (g) { if (days.indexOf(g.day) < 0) days.push(g.day); });
    var slate = upcoming.filter(function (g) { return days.slice(0, 2).indexOf(g.day) >= 0; }), first = slate[0], q = state.q;
    var a = H.teams[q.a] ? q.a : first ? first.a : "BOS", h = H.teams[q.h] ? q.h : first ? first.h : "NYK";
    var g0 = upcoming.find(function (g) { return g.a === a && g.h === h; }) || null, neutral = q.n != null ? q.n === "1" : !!(g0 && g0.neutral);
    // the total sets how wide results run: 12 points either side at a typical 228, growing with its square root
    var tot = Math.min(270, Math.max(190, +q.t || (g0 && g0.tot) || 228)), sd = SM_SD * Math.sqrt(tot / 228);
    var A = smLine(a, st), Hh = smLine(h, st), HE = smEdge(a, h, neutral, st, g0, all), m = Hh.total - A.total + HE.total, wp = Mo.phi(m / sd), mkt = g0 ? g0.mkt : null;
    if (g0) lmLogMine(g0, m);
    var html = '<h2 class="sec">Line maker</h2><p class="lede">Your own line for any game. Tap a team to change it.</p>';
    var tside = function (code, k) {
      var T = H.teams[code] || {}, rec = (T.w != null ? T.w + "-" + T.l : (H.W.T[code] ? H.W.T[code].w + "-" + H.W.T[code].l : "")), L = k === "a" ? A : Hh;
      return '<button type="button" class="sm-team' + (smPick === k ? " picking" : "") + '" data-smpick="' + k + '" data-code="' + code + '" style="--tc:' + esc(team(code).color) + '">' + logo(code, 96) + '<span class="sm-wm" aria-hidden="true">' + logo(code, 240) + "</span>" +
        '<span class="sm-tn"><small>' + (k === "a" ? "Away" : neutral ? "Neutral" : "Home") + " · " + esc(rec) + "</small><b>" + esc(team(code).short) + "</b><i>" + (L.notable.length ? '<span class="sm-outs">' + L.notable.slice(0, 3).map(function (x) { return '<span class="sm-out">' + esc(lastN(x.p.n)) + " <b>−" + H.lmOutCost(x).toFixed(1) + "</b></span>"; }).join("") + "</span>" : L.outs.length ? "No notable absences" : "Full strength") + '</i></span><span class="sm-chg">Change ▾</span></button>';
    };
    html += '<div class="sm-hero">' + tside(a, "a") +
      '<div class="sm-res"><small>Your line</small><b>' + esc(exactTxt(a, h, m)) + "</b>" + (function () { var bl = bookLine(a, h, m, sd); return '<span class="sm-book" title="The nearest half point and the price a book would put on it, given your exact line">Book line ' + esc(bl.txt) + " (" + bl.odds + ")</span>"; })() +
      '<div class="sm-wp"><span style="width:' + ((1 - wp) * 100).toFixed(1) + "%;background:" + esc(team(a).color) + '"></span><span style="width:' + (wp * 100).toFixed(1) + "%;background:" + esc(team(h).color) + '"></span></div>' +
      '<div class="sm-wpl"><span>' + esc(a) + " " + pct(1 - wp) + "</span><span>" + esc(h) + " " + pct(wp) + "</span></div>" +
      (mkt != null ? '<div class="sm-mk">Market <b>' + esc(smLineTxt(a, h, mkt)) + "</b>" + (Math.abs(m - mkt) >= 0.1 ? ' <span class="sm-gap' + (Math.abs(m - mkt) >= 3 ? " hot" : "") + '">' + Math.abs(m - mkt).toFixed(1) + " pts more on " + esc(m > mkt ? h : a) + "</span>" : ' <span class="sm-gap">same</span>') + "</div>" : '<div class="sm-mk">' + (g0 ? "No market line yet" : "Not on the schedule") + "</div>") +
      (HE.parts.length ? '<div class="sm-he">' + HE.parts.map(function (x) { return x.key === "home" ? '<span class="sm-hc base">' + esc(x.label) + " " + smPts(x.v) + "</span>" : '<button type="button" class="sm-hc' + (x.on ? "" : " off") + '" data-smsit="' + x.key + '" title="' + esc(SM_SIT[x.key].why + ". Tap to turn this off everywhere") + '">' + esc(x.label) + " " + smPts(x.v) + "</button>"; }).join("") + "</div>" : "") +
      '<div class="sm-tot"><span>Total</span><a class="sm-tb" href="' + href("lines", Object.assign({}, q, { t: Math.max(190, tot - 1) })) + '" aria-label="Lower the total">−</a><b>' + tot.toFixed(1) + '</b><a class="sm-tb" href="' + href("lines", Object.assign({}, q, { t: Math.min(270, tot + 1) })) + '" aria-label="Raise the total">+</a><small>' + (q.t ? 'yours · <a href="' + href("lines", Object.assign({}, q, { t: null })) + '">reset</a>' : g0 && g0.tot ? "market" : "league average") + " · results run ±" + sd.toFixed(1) + "</small></div>" +
      '<div class="sm-ctl"><span class="sm-site"><a href="' + href("lines", { a: a, h: h }) + '"' + (!neutral ? ' aria-current="page"' : "") + '>Home court</a><a href="' + href("lines", { a: a, h: h, n: 1 }) + '"' + (neutral ? ' aria-current="page"' : "") + '>Neutral</a></span><button type="button" class="sm-swap" data-smswap>⇄ Swap</button></div>' +
      "</div>" + tside(h, "h") + "</div>";
    if (smPick) html += '<div class="sm-picker"><p>Pick the ' + (smPick === "a" ? "away" : "home") + ' team</p><div class="sm-pgrid">' + codes.map(function (c) {
      var other = smPick === "a" ? h : a, cur = smPick === "a" ? a : h;
      return '<button type="button" class="sm-pt' + (c === cur ? " on" : "") + '"' + (c === other ? " disabled" : "") + ' data-smset="' + smPick + ":" + c + '" title="' + esc(team(c).name) + '">' + logo(c, 30) + "<span>" + esc(c) + "</span></button>";
    }).join("") + "</div></div>";
    html += '<p class="sm-math">' + esc(h) + " " + smPts(Hh.total) + " vs " + esc(a) + " " + smPts(A.total) + (neutral ? ", neutral floor" : "") + (HE.total ? ", home court and rest " + smPts(HE.total) : "") + ' = <b class="nw">' + esc(exactTxt(a, h, m)) + "</b></p>";
    var stepper = function (attr, code, val, label) { return '<span class="sm-step"><button type="button" data-' + attr + '="' + code + '|-0.5" aria-label="Lower ' + label + '">−</button><input type="number" step="0.5" value="' + Number(val).toFixed(1) + '" data-' + (attr === "smstep" ? "smr" : attr === "smastep" ? "smadj" : "smhh") + '="' + code + '"><button type="button" data-' + attr + '="' + code + '|0.5" aria-label="Raise ' + label + '">+</button></span>'; };
    var card = function (code, L) {
      var rows0 = smRotation(code).slice(0, 10), vmax = Math.max.apply(null, rows0.map(function (x) { return x.v; }).concat([1]));
      var rot = rows0.map(function (x) {
        var p = x.p, out = smIsOut(code, p, st), v = x.v, ng = smNoGames(p);
        return '<label class="sm-qb sm-pr' + (out ? "" : " on") + '"><input type="checkbox" data-smout="' + code + "|" + p.id + '"' + (out ? "" : " checked") + '>' + face(p, 30) + '<span class="grow"><b class="pl" data-p="' + p.id + '" title="Open his card">' + esc(p.n) + "</b>" + (ng ? ' <span class="pill warn">No games</span>' : injTag(p)) + "<small>" + esc(posOf(p)) + " · " + Math.round(x.min) + ' min</small></span><span class="sm-vbar"><i style="width:' + (v / vmax * 100).toFixed(0) + '%"></i></span><span class="sm-qv' + (v >= 3 ? " big" : "") + '">' + v.toFixed(1) + "</span></label>";
      }).join("");
      return '<section class="sm-card" style="--tc:' + esc(team(code).color) + '"><header>' + logo(code, 34) + "<b>" + esc(team(code).name) + '</b><span class="sm-sum">' + smPts(L.total) + "</span></header>" +
        '<div class="sm-chips"><span>Full strength ' + smPts(L.rating) + '</span><span class="' + (L.inj <= -0.5 ? "neg" : "") + '">Injuries ' + smPts(L.inj - L.q) + "</span>" + (L.q <= -0.05 ? '<span class="neg" title="' + esc(L.qs.map(function (z) { return lastN(z.p.n) + " −" + z.v.toFixed(1); }).join(", ")) + ' (a 25% chance each sits)">Questionable ' + smPts(L.q) + "</span>" : "") + "<span>Yours " + smPts(L.adj) + "</span></div>" +
        '<div class="sm-body"><label class="sm-in"><span>Rating<small>hub ' + smPts(L.model) + (L.mine ? ' · <button type="button" class="linkbtn" data-smreset="' + code + '">reset</button>' : "") + "</small></span>" + stepper("smstep", code, smHalf(L.rating), "rating") + "</label>" +
        '<div class="sm-lbl">Who plays</div>' + rot +
        '<label class="sm-in"><span>Home court' + (st.hh[code] != null ? '<small><button type="button" class="linkbtn" data-smhreset="' + code + '">reset</button></small>' : "") + "</span>" + stepper("smhstep", code, smHca(code, st), "home court") + "</label>" +
        '<label class="sm-in"><span>Your adjustment</span>' + stepper("smastep", code, L.adj || 0, "adjustment") + "</label></div></section>";
    };
    html += '<div class="sm-cards">' + card(a, A) + card(h, Hh) + "</div>";
    if (slate.length) {
      html += '<h3 class="sm-h3">Upcoming games</h3><div class="sm-games">' + slate.map(function (g) {
        var mm = smMargin(g.a, g.h, g.neutral, st, g, all), d = g.mkt != null ? Math.round((mm - g.mkt) * 10) / 10 : null, on = g.a === a && g.h === h;
        var outs = [g.a, g.h].map(function (c) { var L = smLine(c, st); return L.notable.slice(0, 3).map(function (x) { return '<span class="sm-out">' + logo(c, 14) + esc(lastN(x.p.n)) + " <b>−" + H.lmOutCost(x).toFixed(1) + "</b></span>"; }).join(""); }).join("");
        return '<button type="button" class="sm-g' + (on ? " on" : "") + (d != null && Math.abs(d) >= 3 ? " hot" : "") + '" data-smgo="' + g.a + "|" + g.h + '"><span class="sm-gk">' + esc(smKick(g)) + '</span><span class="sm-gt">' + logo(g.a, 22) + "<b>" + esc(g.a) + "</b><i>" + (g.neutral ? "vs" : "at") + "</i>" + logo(g.h, 22) + "<b>" + esc(g.h) + '</b></span><span class="sm-gl"><span><small>Market</small>' + (g.mkt != null ? esc(smLineTxt(g.a, g.h, g.mkt)) : "—") + "</span><span><small>Yours</small><b>" + esc(exactTxt(g.a, g.h, mm)) + '</b></span><span class="sm-gd"><small>Diff</small>' + (d == null ? "—" : d === 0 ? "0" : (d > 0 ? g.h : g.a) + " +" + Math.abs(d).toFixed(1)) + "</span></span>" + (outs ? '<span class="sm-gq sm-outs">' + outs + "</span>" : "") + "</button>";
      }).join("") + '</div>';
    }
    html += '<p class="note"><a href="' + href("record", {}) + '">Track record</a>: how the hub\'s lines, and yours, have done against the closing line and the results.</p>';
    var board = codes.map(function (c) { return smLine(c, st); }).sort(function (x, y) { return y.model - x.model; });
    var bmax = Math.max.apply(null, board.map(function (L) { return Math.abs(L.model); })) || 1;
    html += '<details class="panel sm-board"><summary><h3 style="display:inline">Your board <small>all 30 teams by hub rating; change a team\'s numbers on its card</small></h3></summary><div class="scroll"><table class="t sm-bt"><thead><tr><th class="r">#</th><th class="l">Team</th><th class="l">Hub rating</th><th class="l">Notable out</th><th class="r">Injuries</th><th class="r" title="Rating with tonight\'s absences and your adjustment">Tonight</th></tr></thead><tbody>' + board.map(function (L, i) {
      var w = Math.abs(L.model) / bmax * 50;
      return '<tr><td class="r rk">' + (i + 1) + '</td><td class="l"><span class="sm-bteam">' + logo(L.code, 22) + "<b>" + esc(team(L.code).short) + "</b>" + (smHca(L.code, st) !== H.LM.HCA ? '<small class="sm-hca" title="Home court">home ' + smPts(smHca(L.code, st)) + "</small>" : "") + "</span></td>" +
        '<td class="l"><span class="sm-bbar"><span class="sm-bb"><i class="' + (L.model >= 0 ? "up" : "dn") + '" style="width:' + w.toFixed(1) + '%"></i></span><b>' + smPts(L.model) + "</b>" + (L.mine ? ' <small class="note">yours ' + smPts(L.rating) + "</small>" : "") + "</span></td>" +
        '<td class="l">' + (L.notable.length ? '<span class="sm-outs">' + L.notable.slice(0, 3).map(function (x) { return '<span class="sm-out">' + esc(lastN(x.p.n)) + " <b>−" + H.lmOutCost(x).toFixed(1) + "</b></span>"; }).join("") + "</span>" : '<span class="note">—</span>') + "</td>" +
        '<td class="r' + (L.inj <= -0.5 ? " neg" : "") + '">' + (L.inj ? smPts(L.inj) : "—") + '</td><td class="r"><b>' + smPts(L.total) + "</b></td></tr>";
    }).join("") + '</tbody></table></div><p class="tbtns"><button type="button" class="btn" data-smclear>Reset everything to the hub</button></p></details>';
    html += '<details class="panel"><summary><h3 style="display:inline">How it works</h3></summary><p class="note">The hub rating is each team\'s net rating from its players (the same ratings and depth charts the standings use) with everyone healthy except players out for the season, scaled down 20%: on the games with a market line so far, the model\'s gaps ran about a quarter wider than the spreads. Tonight\'s absences come from the injury report: out or doubtful players start unchecked, and so does anyone who hasn\'t played yet this season. A player\'s number is what he\'s worth to the line, half impact (his rating over a replacement-level fill-in, times his share of 48 minutes) and half production (points, assists and rebounds over a role player\'s baseline), since books lean on stars\' scoring more than impact models do. That puts Jokic and Doncic near 7, Tatum near 5 and a starting center who doesn\'t score at 1.5 to 2. Two players out count in full; each one past that counts 85%, since the fill-ins get better minutes. Only absences worth a point or more are called out on the matchup and the games list. A questionable player counts at a 25% chance of sitting (about what the market prices in) until you check or uncheck him. Home court starts at 2 points for every team, about the going rate in today\'s market, with Denver at 3 and Utah at 2.5 for altitude (a study of betting lines across the major leagues found Denver-based teams have the biggest home edge in the NBA, and the Jazz the next biggest). A team on the second night of a back-to-back gives up 1.2 points, and a third game in four nights another half point; tap either to turn it off everywhere. Win chances assume results land about 12 points either side of the line at a typical 228 total, wider for higher totals (it grows with the square root of the total).</p></details>';
    view.innerHTML = html;
  }
  view.addEventListener("click", function (e) {
    if (state.route !== "lines") return;
    var pl = e.target.closest(".sm-qb [data-p]");
    if (!pl) return;
    e.preventDefault(); e.stopPropagation(); openCard(pl.dataset.p);
  }, true);
  view.addEventListener("change", function (e) {
    if (state.route !== "lines") return;
    var t = e.target, st = smState();
    if (t.dataset.smr) { var v = parseFloat(t.value); if (isNaN(v)) delete st.r[t.dataset.smr]; else st.r[t.dataset.smr] = v; }
    else if (t.dataset.smadj) { var a2 = parseFloat(t.value); if (isNaN(a2) || !a2) delete st.adj[t.dataset.smadj]; else st.adj[t.dataset.smadj] = a2; }
    else if (t.dataset.smhh) { var hv = parseFloat(t.value); if (isNaN(hv)) delete st.hh[t.dataset.smhh]; else st.hh[t.dataset.smhh] = Math.max(-2, Math.min(6, hv)); }
    else if (t.dataset.smout) { var sp = t.dataset.smout.split("|"), c = sp[0], id = sp[1], p = H.W.P[id]; st.out[c] = st.out[c] || {}; var outNow = !t.checked; if (p && outNow === smDefaultOut(p)) delete st.out[c][id]; else st.out[c][id] = outNow; }
    else return;
    smSave(st); render();
  });
  view.addEventListener("click", function (e) {
    if (state.route !== "lines") return;
    var go = e.target.closest("[data-smgo]"), rs = e.target.closest("[data-smreset]"), sw = e.target.closest("[data-smswap]"), clr = e.target.closest("[data-smclear]"),
      pk = e.target.closest("[data-smpick]"), set = e.target.closest("[data-smset]"), stp = e.target.closest("[data-smstep],[data-smastep],[data-smhstep]"),
      hrs = e.target.closest("[data-smhreset]"), sit = e.target.closest("[data-smsit]");
    if (!go && !rs && !sw && !clr && !pk && !set && !stp && !hrs && !sit) return;
    e.preventDefault();
    if (go) { var g = go.dataset.smgo.split("|"); location.hash = href("lines", { a: g[0], h: g[1] }); window.scrollTo(0, 0); return; }
    if (pk) { smPick = smPick === pk.dataset.smpick ? null : pk.dataset.smpick; render(); return; }
    if (set) { var sp2 = set.dataset.smset.split(":"), o2 = {}; o2[sp2[0]] = sp2[1]; smPick = null; location.hash = href("lines", Object.assign({}, smCurPair(), state.q, o2, { n: null })); return; }
    if (sw) { var cp = smCurPair(); location.hash = href("lines", Object.assign({}, state.q, { a: cp.h, h: cp.a })); return; }
    var st = smState();
    if (clr) st = {};
    if (rs) delete st.r[rs.dataset.smreset];
    if (hrs) delete st.hh[hrs.dataset.smhreset];
    if (sit) { var sk = sit.dataset.smsit; if (st.sit[sk] === false) delete st.sit[sk]; else st.sit[sk] = false; }
    if (stp) {
      var kind = stp.hasAttribute("data-smastep") ? "a" : stp.hasAttribute("data-smhstep") ? "h" : "r", raw = stp.dataset.smastep || stp.dataset.smhstep || stp.dataset.smstep, sp3 = raw.split("|"), c3 = sp3[0], dl = +sp3[1];
      if (kind === "a") { var nv = smHalf((st.adj[c3] || 0) + dl); if (nv) st.adj[c3] = nv; else delete st.adj[c3]; }
      else if (kind === "h") st.hh[c3] = smHalf(smHca(c3, st) + dl);
      else st.r[c3] = smHalf((st.r[c3] != null ? st.r[c3] : smHalf(SM_SCALE * H.spreadNet(c3, []).net)) + dl);
    }
    smSave(st); render();
  });
  // ---------- tonight: game cards and previews (assets/tonight.js, data/tonight.json) ----------
  var ESPN2CODE = null;
  // before the league model is built (Tonight draws from tonight.json alone): ESPN's abbreviations and logos
  var ESPN_LITE = { GS: "GSW", NO: "NOP", NY: "NYK", SA: "SAS", UTAH: "UTA", WSH: "WAS", BKN: "BRK", CHA: "CHO", PHX: "PHO" };
  function tonightCfg() {
    if (!ESPN2CODE && H) { ESPN2CODE = {}; Object.keys(H.teams).forEach(function (c) { ESPN2CODE[String(H.teams[c].espn || c).toUpperCase()] = c; }); }
    var f1 = function (v) { return v == null ? "—" : v.toFixed(1); }, p1 = function (v) { return v == null ? "—" : v.toFixed(1) + "%"; };
    // the hub's chance for a game: each team's net rating as the standings have it today, through the model's own
    // game formula (home edge and all; a neutral floor splits the edge)
    var nets = null, netOf = function (c) { if (!nets) { nets = {}; H.standings(0).forEach(function (r) { nets[r.code] = r.net; }); } return nets[c]; };
    return {
      base: "tonight", preview: "game", word: "on offense", sides: ["offense", "defense"],
      href: href,
      probNote: "Season-long injuries are counted; tonight's injury report is not",
      // the league's top eight by net rating: a game between two of them gets the slate's "Top matchup" tag
      top: function (c) { if (!H) return false; var v = netOf(c); if (v == null || !isFinite(v)) return false; return Object.keys(nets).filter(function (k) { return nets[k] > v; }).length < 8; },
      // a team's strength for the slate's watchability: its net rating's percentile in the league (0 worst, 1 best)
      quality: function (c) { if (!H) return null; var v = netOf(c); if (v == null || !isFinite(v)) return null; var ks = Object.keys(nets); return ks.filter(function (k) { return nets[k] < v; }).length / Math.max(1, ks.length - 1); },
      follow: "nba",
      // the preview's Key players tab: each side's top five scorers this season (3+ games with the team), injuries tagged
      keyPlayers: function (c) {
        if (!H) return "";
        var ps = H.players().filter(function (p) { return p.t === c && p.line && p.line.gp >= 3; }).sort(function (a, b) { return b.line.pts - a.line.pts; }).slice(0, 5);
        if (!ps.length) return "";
        return '<div class="panel tn-kp"><h3>' + esc(team(c).short || c) + " <small>top scorers this season</small></h3><ul>" + ps.map(function (p) {
          var L = p.line;
          return "<li><span>" + pname(p, 26) + "<small>" + f1(L.min) + " min · " + f1(L.reb) + " reb · " + f1(L.ast) + " ast</small></span><span class=\"rt\"><b>" + f1(L.pts) + "</b><small>pts</small></span></li>";
        }).join("") + "</ul></div>";
      },
      prob: function (g, hm, aw) {
        if (!H || !Mo || !Mo.winPct) return null;
        var n = netOf(hm.code), m = netOf(aw.code); if (n == null || m == null || !isFinite(n) || !isFinite(m)) return null;
        return g.neutral ? (Mo.winPct(n, m, true) + Mo.winPct(n, m, false)) / 2 : Mo.winPct(n, m, true);
      },
      team: function (ab, name) {
        if (!H) { var c0 = ESPN_LITE[ab] || ab; return { code: c0, short: String(name || ab).split(" ").pop(), name: name || ab, logo: '<img class="logo" src="https://a.espncdn.com/combiner/i?img=/i/teamlogos/nba/500/' + esc(String(ab).toLowerCase()) + '.png&w=48&h=48" alt="" width="24" height="24" loading="lazy" onerror="this.style.visibility=\'hidden\'">', link: href("team/" + c0, {}) }; }
        var c = ESPN2CODE[ab] || ab, t = team(c); return { code: c, short: t.short || c, name: t.name || name, logo: logo(c, 24), link: href("team/" + c, {}), color: t.color };
      },
      rows: [["Points a game", "avgPoints", "d:avgPoints", 1, f1], ["Field goal %", "fieldGoalPct", "d:fieldGoalPct", 1, p1], ["3-point %", "threePointFieldGoalPct", "d:threePointFieldGoalPct", 1, p1],
        ["Threes made", "avgThreePointFieldGoalsMade", "d:avgThreePointFieldGoalsMade", 1, f1], ["Free throw attempts", "avgFreeThrowsAttempted", "d:avgFreeThrowsAttempted", 1, f1],
        ["Offensive rebounds", "avgOffensiveRebounds", "d:avgOffensiveRebounds", 1, f1], ["Assists", "avgAssists", "d:avgAssists", 1, f1], ["Turnovers", "avgTurnovers", "d:avgTurnovers", -1, f1]],
      note: "Season averages from ESPN, ranked against all 30 teams: each team's offense next to what the other team's opponents have done against it. Red is good, blue is bad, and the bigger number wins the row."
    };
  }
  function tonightPage() {
    if (!window.Tonight || !Tonight.ready()) { view.innerHTML = '<p class="loading">Loading tonight\'s games…</p>'; if (window.Tonight) Tonight.load().then(function () { if (state.route === "tonight") render(); }); return; }
    view.innerHTML = Tonight.list(tonightCfg(), state.q || {});
    liveScores();
  }
  // scores and clocks from ESPN while a game is on (assets/tonight.js); only the slate or the preview on screen redraws
  function liveScores() { Tonight.watch("basketball/nba", function () { if (state.route === "tonight") tonightPage(); else if (state.route === "game") gamePage(); }); }
  function gamePage() {
    if (!window.Tonight || !Tonight.ready()) { view.innerHTML = '<p class="loading">Loading the preview…</p>'; if (window.Tonight) Tonight.load().then(function () { if (state.route === "game") render(); }); return; }
    view.innerHTML = Tonight.preview(tonightCfg(), state.arg);
    liveScores();
  }
  function drawYears() {
    var b = "";
    for (var i = 0; i < Hub.YEARS; i++) b += '<button type="button" data-y="' + i + '" aria-pressed="' + (i === state.year) + '">' + sname(i) + "</button>";
    years.innerHTML = b;
  }
  years.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-y]");
    if (!b) return;
    var q = Object.assign({}, state.q, { y: yq(+b.dataset.y) });
    location.hash = href(state.route + (state.arg ? "/" + state.arg : ""), q);
  });
  fillBox.addEventListener("change", function () { H.set("fill", fillBox.checked); save("fill", fillBox.checked); render(); });
  window.addEventListener("hashchange", function () { closeCard(); render(); window.scrollTo({ top: Math.min(window.scrollY, 200) }); });

  // ESPN's BPI beside the hub's projections (data/bpi.json, tools/nba_bpi.py)
  var BPI = null, bpiWait = null;
  function loadBpi() { if (!bpiWait) bpiWait = fetch("data/bpi.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }).then(function (j) { BPI = j && j.teams ? j : { teams: {} }; return BPI; }); return bpiWait; }
  // ---------- standings ----------
  // history (data/hist.json, tools/nba_hist.py): each day's projected wins per team from the hub's season simulations,
  // from Nov 19 on, for the team page's trend and the standings' movers. Loaded the first time either page needs it.
  var HIST = null;
  function ensureHist() {
    if (HIST !== null) return HIST;
    HIST = false;
    fetch("data/hist.json?d=" + new Date().toISOString().slice(0, 10)).then(function (r) { return r.ok ? r.json() : null; }).then(function (v) {
      if (!v) return;
      HIST = { days: Object.keys(v).sort(), v: v };
      if ((state.route === "team" || state.route === "standings") && state.year === 0) render();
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
  function lineInk(c) { var m = /^#?([0-9a-f]{6})$/i.exec(c || ""); if (!m) return "var(--ink)"; var n = parseInt(m[1], 16), l = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255; return l > 0.72 || l < 0.12 ? "var(--ink)" : "#" + m[1]; }
  function tinySpark(vals, up) {
    if (vals.length < 2) return "";
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), W = 70, Hh = 20;
    var d = vals.map(function (v, i) { return (i ? "L" : "M") + (i / (vals.length - 1) * W).toFixed(1) + " " + (hi === lo ? Hh / 2 : Hh - 2 - (v - lo) / (hi - lo) * (Hh - 4)).toFixed(1); }).join(" ");
    return '<svg class="nh-spark ' + (up ? "up" : "dn") + '" viewBox="0 0 ' + W + " " + Hh + '" width="' + W + '" height="' + Hh + '" aria-hidden="true"><path d="' + d + '"/></svg>';
  }
  // the team page: projected wins by day as a line, and how the projection has moved
  function trendPanel(code) {
    var Hs = ensureHist(); if (!Hs) return "";
    var h = Hs.days.map(function (d) { var w = Hs.v[d][code]; return w != null ? { d: d, w: w } : null; }).filter(Boolean);
    if (h.length < 3) return "";
    var a = h[0], z = h[h.length - 1], wd = weekAgo(Hs), wk = wd && h.filter(function (x) { return x.d === wd; })[0];
    var lo = Math.floor(Math.min.apply(null, h.map(function (x) { return x.w; })) / 5) * 5, hi = Math.ceil(Math.max.apply(null, h.map(function (x) { return x.w; })) / 5) * 5;
    if (hi - lo < 10) { var mid = (hi + lo) / 2; lo = Math.max(0, Math.floor((mid - 5) / 5) * 5); hi = Math.min(82, lo + 10); }
    var W = Math.round(Math.max(300, Math.min(1000, (window.innerWidth || 900) - 70))), Hh = W < 600 ? 170 : 200, L = 34, R = 12, T = 14, B = 26;
    var sx = function (i) { return L + (i / (h.length - 1)) * (W - L - R); }, sy = function (v) { return T + (1 - (v - lo) / (hi - lo)) * (Hh - T - B); };
    var ink = lineInk(team(code).color), step = (W - L - R) / (h.length - 1);
    var ticks = [lo, (lo + hi) / 2, hi];
    var svg = '<svg class="nh-trend" viewBox="0 0 ' + W + " " + Hh + '" role="img" aria-label="' + esc(team(code).short || code) + " projected wins by day, from " + a.w.toFixed(1) + " on " + hDay(a.d) + " to " + z.w.toFixed(1) + " on " + hDay(z.d) + '">';
    svg += ticks.map(function (v) { return '<line class="gr" x1="' + L + '" x2="' + (W - R) + '" y1="' + sy(v).toFixed(1) + '" y2="' + sy(v).toFixed(1) + '"/><text class="yl" x="' + (L - 6) + '" y="' + (sy(v) + 4).toFixed(1) + '" text-anchor="end">' + Math.round(v) + "</text>"; }).join("");
    svg += '<text class="xl" x="' + L + '" y="' + (Hh - 6) + '">' + hDay(a.d) + '</text><text class="xl" x="' + (W - R) + '" y="' + (Hh - 6) + '" text-anchor="end">' + hDay(z.d) + "</text>";
    svg += '<path class="ln" style="stroke:' + ink + '" d="' + h.map(function (x, i) { return (i ? "L" : "M") + sx(i).toFixed(1) + " " + sy(x.w).toFixed(1); }).join(" ") + '"/>';
    svg += '<circle cx="' + sx(h.length - 1).toFixed(1) + '" cy="' + sy(z.w).toFixed(1) + '" r="4.5" style="fill:' + ink + '"/>';
    svg += h.map(function (x, i) { return '<g class="hv"><rect x="' + (sx(i) - step / 2).toFixed(1) + '" y="' + T + '" width="' + step.toFixed(1) + '" height="' + (Hh - T - B) + '"/><line x1="' + sx(i).toFixed(1) + '" x2="' + sx(i).toFixed(1) + '" y1="' + T + '" y2="' + (Hh - B) + '"/><title>' + hDay(x.d) + ": " + x.w.toFixed(1) + " projected wins</title></g>"; }).join("");
    svg += "</svg>";
    var story = "Projected for " + z.w.toFixed(1) + " wins, from " + a.w.toFixed(1) + " on " + hDay(a.d) + (wk && wk !== a ? " and " + wk.w.toFixed(1) + " a week ago" : "") + ".";
    return '<div class="panel nh-trend-p"><h3>Projected wins by day <small>the hub\'s season simulations each day</small></h3><div class="body"><p class="tldr">' + story + "</p>" + svg + "</div></div>";
  }
  // standings: the teams whose projected wins moved most over the last week
  function moversPanel() {
    var Hs = ensureHist(); if (!Hs || Hs.days.length < 2) return "";
    var wd = weekAgo(Hs); if (!wd) return "";
    var zd = Hs.days[Hs.days.length - 1], recent = Hs.days.filter(function (d) { return d >= wd; });
    var rows = Object.keys(Hs.v[zd]).map(function (c) {
      var z = Hs.v[zd][c], w = Hs.v[wd][c]; if (z == null || w == null || !H.teams[c]) return null;
      return { c: c, d: z - w, now: z, was: w, hist: recent.map(function (d) { return Hs.v[d][c]; }).filter(function (v) { return v != null; }) };
    }).filter(function (r) { return r && Math.abs(r.d) >= 0.3; });
    if (!rows.length) return "";
    var up = rows.filter(function (r) { return r.d > 0; }).sort(function (a, b) { return b.d - a.d; }).slice(0, 5);
    var dn = rows.filter(function (r) { return r.d < 0; }).sort(function (a, b) { return a.d - b.d; }).slice(0, 5);
    var li = function (r) { return '<tr class="go" data-team="' + r.c + '"><td class="tm">' + logo(r.c, 22) + '<span class="nm">' + esc(team(r.c).short || r.c) + '</span></td><td class="hide-m">' + r.was.toFixed(1) + "</td><td>" + r.now.toFixed(1) + "</td><td>" + tinySpark(r.hist, r.d > 0) + '</td><td class="' + (r.d > 0 ? "pos" : "neg") + '"><b>' + (r.d > 0 ? "+" : "−") + Math.abs(r.d).toFixed(1) + "</b></td></tr>"; };
    var tbl = function (title, list) { return tablePanel(title, '<th>Team</th><th class="hide-m">' + hDay(wd) + "</th><th>Now</th><th></th><th>Change</th>", list.length ? list.map(li).join("") : '<tr><td colspan="5">Nobody this week.</td></tr>'); };
    return '<h3 class="subsec">This week\'s movers</h3><p class="lede">Projected wins from the hub\'s season simulations, ' + hDay(wd) + " to " + hDay(zd) + ".</p>" +
      '<div class="two">' + tbl("Rising", up) + tbl("Sliding", dn) + "</div>";
  }

  function standings() {
    var i = state.year, rows = H.standings(i), first = i === 0;
    if (!BPI) loadBpi().then(function () { if (state.route === "standings" && BPI && Object.keys(BPI.teams).length) render(); });
    var bp = first && BPI && Object.keys(BPI.teams).length ? BPI.teams : null;
    var html = '<h2 class="sec">' + sname(i) + (first ? " Projected Standings" : " Projection") + "</h2>" +
      '<p class="lede">' + (first
        ? "Real records, then the rest of the season simulated " + H.cfg.sims.toLocaleString() + " times from today's rosters."
        : 'Built from contracts, so it gets rougher every year out. ' + howLink() + ' has the rules.') + "</p>";
    html += '<div class="leagues stack">';
    ["E", "W"].forEach(function (conf) {
      var d = rows.filter(function (r) { return r.conf === conf; });
      html += '<div class="div"><h3>' + (conf === "E" ? "Eastern" : "Western") + ' Conference</h3><div class="scroll"><table class="t tstand' + (first ? " now" : "") + '"><thead><tr><th>Team</th>' + (first ? "<th>Now</th>" : "") + '<th>Proj</th><th class="xs">Net</th>' + (bp ? '<th class="xs" title="ESPN Basketball Power Index: points per game better than an average team, and ESPN\'s projected record">ESPN BPI</th>' : "") + '<th>Playoffs</th><th class="xs">Play-in</th><th class="xs">Conf</th><th>Title</th>' + (first ? '<th class="xs">Avg pick</th>' : "") + "</tr></thead><tbody>";
      d.forEach(function (r, k) {
        var w = Math.round(r.projW);
        html += '<tr class="go' + (k === 6 || k === 10 ? " cut" : "") + '" data-team="' + r.code + '" style="--tc:' + esc(team(r.code).color) + '"><td class="tm"><span class="srk">' + (k + 1) + ".</span>" + logo(r.code) + '<span class="nm"><span class="nmf">' + esc(r.name) + '</span><span class="nms">' + esc(team(r.code).short) + "</span></span></td>" +
          // class xs: the columns a phone leaves out (it keeps Now, Proj, Playoffs and Title)
          (first ? "<td>" + r.w + "-" + r.l + "</td>" : "") + "<td><b>" + w + "-" + (82 - w) + '</b></td><td class="xs ' + (r.net >= 0 ? "pos" : "neg") + '">' + rt(r.net) + "</td>" +
          (bp ? (bp[r.code] ? '<td class="xs" title="BPI rank ' + bp[r.code].rank + "; ESPN title odds " + (bp[r.code].title != null ? bp[r.code].title.toFixed(1) + "%" : "—") + '">' + (bp[r.code].bpi >= 0 ? "+" : "") + bp[r.code].bpi.toFixed(1) + ' <small class="bpw">' + Math.round(bp[r.code].projW) + "-" + Math.round(bp[r.code].projL) + "</small></td>" : '<td class="xs">—</td>') : "") +
          '<td><span class="bar">' + pct(r.playoffs) + '<i><b style="width:' + (r.playoffs * 100).toFixed(0) + '%"></b></i></span></td>' +
          '<td class="xs">' + pct(r.playin) + '</td><td class="xs">' + pct(r.confW) + "</td><td><b>" + pct(r.title) + "</b></td>" +
          (first ? '<td class="xs" title="Chance of a top-4 pick: ' + pct(r.top4) + '">' + (r.avgPick <= 16 ? f1(r.avgPick) : "—") + "</td>" : "") + "</tr>";
      });
      html += "</tbody></table></div></div>";
    });
    html += "</div>";
    if (first) html += moversPanel();
    if (first) html += '<p class="note">Lottery odds for every team are under <a href="' + href("draft", {}) + '">Draft</a>.</p>';
    html += '<p class="note">Seeds 1-6 make the playoffs; 7-10 go to the play-in (lines mark the cuts). Net is projected points per 100 possessions better than an average team.' + (bp ? " ESPN BPI is ESPN\'s own Basketball Power Index (points per game better than average) and its projected record, for comparison" + (BPI.updated ? " (updated " + esc(String(BPI.updated).slice(0, 10)) + ")" : "") + "." : "") + "</p>";
    view.innerHTML = html;
  }
  function draftPage() {
    var rows = H.standings(0);
    view.innerHTML = '<h2 class="sec">2027 Draft</h2><p class="lede">Lottery odds from the season simulations, and who\'s ranked at each pick on the <a href="' + boardHref() + '">Big Board</a>.</p>' + classNote() +
      lotteryPanel(rows) + lotteryGrid(rows) + restPanel(rows);
  }
  // The teams expected to make the playoffs: no lottery odds, but a pick all the same. Where each one should land, from
  // the same simulated seasons (best record picks 30th), how wide that runs, and what it's worth
  function restPanel(rows) {
    var rest = rows.slice().sort(function (a, b) { return a.avgPick - b.avgPick; }).slice(16);
    if (!rest.length) return "";
    return tablePanel("The rest of the first round", '<th>Team</th><th>Proj</th><th title="Average pick over the simulated seasons">Avg</th><th title="Middle 80% of where it lands">Likely</th><th title="What the pick is worth, in $M on the trade scale">Worth</th>',
      rest.map(function (r, k) {
        var pk = H.W.picks.find(function (x) { return x.y === 2027 && x.r === 1 && x.from === r.code; }), rg = pk && H.pickRange ? H.pickRange(pk) : null, bits = [];
        if (pk && pk.owner !== r.code && pk.owner !== "OUT") bits.push('<span title="' + esc(pk.note || "") + '">to ' + esc(team(pk.owner).short) + "</span>");
        else if (pk && pk.owner === "OUT") bits.push("forfeited");
        var bd = boardAt(Math.round(r.avgPick)); if (bd) bits.push('<span class="nw">Board: ' + bd + "</span>");
        var w = Math.round(r.projW);
        return '<tr class="go" data-team="' + r.code + '"><td class="tm lotm">' + logo(r.code) + '<span class="nm"><span class="nmf">' + esc(r.name) + '</span><span class="nms">' + esc(team(r.code).short) + '</span><small class="lsub">' + bits.join(" · ") + "</small></span></td><td>" + w + "-" + (82 - w) + "</td><td><b>" + f1(r.avgPick) + "</b></td><td>" + (rg ? rg.lo + "–" + rg.hi : '<span class="note" title="' + esc((pk && pk.note) || "This pick moves with a swap or a group of picks, so where it lands depends on other teams' records") + '">by its terms</span>') + "</td><td>" + (pk && pk.owner !== "OUT" ? money(H.pickValue(pk)) : "") + "</td></tr>";
      }).join(""), "The best record picks 30th; picks 15 and 16 go to the lottery's last two spots");
  }
  // how this class and the next one rate against an average draft, as the pick values count them
  function classNote() {
    var C = H.CLASS || {}, pc = function (x) { return Math.round(x * 100) + "%"; };
    var one = function (y, txt) { var c = C[y]; return c ? "<b>" + y + "</b>: " + txt + " Against an average class: " + ((c.n || 1) > 1 ? "the top " + c.n : "the No. 1") + " " + pc(c.top) + ", the rest of the lottery " + pc(c.lot) + ", picks 15 on " + pc(c.rest) + "." : ""; };
    var bits = [one(2027, "a down class, weak at the top and thin after it, by scouts' consensus."), one(2028, "a bit stronger at the top so far, two years out.")].filter(Boolean);
    return bits.length ? '<p class="note cls-note">Class strength. ' + bits.join(" ") + " Later drafts count as average.</p>" : "";
  }
  function lotteryPanel(rows) {
    var lot = rows.slice().sort(function (a, b) { return a.avgPick - b.avgPick; }).slice(0, 16);
    var bans = H.lottoBans || {};
    var short = function (t) { t = String(t || ""); return t.length > 34 ? t.slice(0, 32).replace(/[\s,;:]+\S*$/, "") + "…" : t; };
    // one compact row per team: the numbers in columns, who gets the pick and who's ranked there in a line under the name
    return tablePanel("The 2027 lottery", "<th>Team</th><th>Proj</th><th>No. 1</th><th>Top 4</th><th>Avg</th>",
      lot.map(function (r, k) {
        var pk = H.W.picks.find(function (x) { return x.y === 2027 && x.r === 1 && x.from === r.code; });
        var bits = [];
        if ((bans.no1 || []).indexOf(r.code) >= 0) bits.push('<span class="pill warn" title="Won No. 1 last year, so it can\'t win it again">No No. 1</span>');
        if ((bans.noTop5 || []).indexOf(r.code) >= 0) bits.push('<span class="pill warn" title="Top-five picks two years running, so it can\'t land top five again">No top 5</span>');
        if (pk && pk.owner !== r.code && pk.owner !== "OUT") bits.push('<span title="' + esc(pk.note || "") + '">to ' + esc(team(pk.owner).short) + (pk.prot ? " (" + esc(short(pk.note || "protected")) + ")" : "") + "</span>");
        else if (pk && pk.locked && pk.note) bits.push('<span title="' + esc(pk.note) + '">' + esc(short(pk.note)) + "</span>");
        var bd = boardAt(k + 1); if (bd) bits.push('<span class="nw">Board: ' + bd + "</span>");
        var w = Math.round(r.projW);
        return '<tr class="go" data-team="' + r.code + '"><td class="tm lotm">' + logo(r.code) + '<span class="nm"><span class="nmf">' + esc(r.name) + '</span><span class="nms">' + esc(team(r.code).short) + '</span><small class="lsub">' + bits.join(" · ") + "</small></span></td><td>" + w + "-" + (82 - w) + "</td><td>" + pct(r.no1, 1) + "</td><td>" + pct(r.top4) + "</td><td><b>" + f1(r.avgPick) + "</b></td></tr>";
      }).join(""), "The worst three records get two balls, not three, and can't fall below 12th");
  }
  // Every lottery team's odds at each pick, from the season simulations (which play out the season, the play-in and the
  // 3-2-1 draw); shaded by likelihood
  function oddsCell(p) {
    if (!(p > 0.0005)) return '<td class="lo0"></td>';
    var a = Math.min(1, Math.sqrt(p / 0.35)), al = 0.08 + 0.82 * a, dark = al >= 0.6;
    // no shade sits in the middle band where neither dark nor white text has enough contrast
    if (dark) al = Math.max(al, 0.76);
    return '<td class="lo" style="background:rgba(29,66,138,' + al.toFixed(2) + ");color:" + (dark ? "#fff" : "inherit") + '" title="' + (p * 100).toFixed(1) + '%">' + (p < 0.01 ? "&lt;1" : Math.round(p * 100)) + "</td>";
  }
  // One table for the 3-2-1 lottery: each team's odds at every pick, where it projects to finish and how many balls that
  // means (hover a team for the rule behind it), and what the pick is expected to be at the end: its average slot and
  // what it's worth
  function lotteryGrid(rows) {
    var lot = rows.slice().sort(function (a, b) { return a.avgPick - b.avgPick; }).slice(0, 18);
    var worst = rows.slice().sort(function (a, b) { return a.projW - b.projW; }).slice(0, 3).map(function (r) { return r.code; });
    var T = H.lottoTable ? H.lottoTable() : null;
    var finish = function (r) {
      var sd = Math.round(r.seed || 15);
      if (worst.indexOf(r.code) >= 0) return { b: 2, why: "Projects to a bottom-three record: draft relegated, so two balls, not three, and can't fall below 12th", k: worst.indexOf(r.code) + 1 };
      if (sd <= 6) return { b: 0, why: "Projects to a top-six seed: picks 17-30 by record" };
      if (sd <= 8) return { b: 1, why: "Projects to the 7-8 play-in game: one ball if it loses that game (even if it then wins the 8 seed); can fall to 16th" };
      if (sd <= 10) return { b: 2, why: "Projects to a 9 or 10 seed: two balls; can fall to 16th" };
      return { b: 3, why: "Projects to miss the play-in without a bottom-three record: three balls, the most; can fall to 16th" };
    };
    var odds = function (b) { var t = b === 2 ? T && T[1] : b === 3 ? T && T[4] : b === 1 ? T && T[15] : null; return t ? " Alone, that's " + pct(b / 37, 1) + " for No. 1 and " + pct(t[1] + t[2] + t[3] + t[4]) + " for the top four." : ""; };
    var head = "<th>Team</th><th title=\"Lottery balls at the team's projected finish (of 37)\">Balls</th>" + [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].map(function (k) { return "<th>" + k + "</th>"; }).join("") + "<th>17+</th><th title=\"Average slot across the simulations\">Avg</th><th title=\"What a pick with these odds is worth: each slot's value in the hub's model, weighted by the odds, before protections or who holds it\">Worth</th>";
    return '<div class="panel lotgrid"><h3>Odds at every pick <small>percent, from ' + H.cfg.sims.toLocaleString() + " simulated seasons and lotteries</small></h3><div class=\"scroll\"><table class=\"t lgt\"><thead><tr>" + head + "</tr></thead><tbody>" +
      lot.map(function (r) {
        var sl = r.slots || [], rest = 0; for (var k = 17; k < sl.length; k++) rest += sl[k] || 0;
        var cells = ""; for (k = 1; k <= 16; k++) cells += oddsCell(sl[k] || 0);
        var f = finish(r), pk = H.W.picks.find(function (x) { return x.y === 2027 && x.r === 1 && x.from === r.code; });
        var bans = H.lottoBans || {}, ban = (bans.no1 || []).indexOf(r.code) >= 0 ? " Its pick was No. 1 last year, so it can't be No. 1 again." : (bans.noTop5 || []).indexOf(r.code) >= 0 ? " Its pick was top five the last two years, so it can't land top five." : "";
        var tip = team(r.code).name + ": " + f.why + "." + odds(f.b) + ban + (pk && pk.owner !== r.code && pk.owner !== "OUT" ? " The pick belongs to " + team(pk.owner).name + "." : "");
        var worth = H.slotWorth ? H.slotWorth(sl) : null;
        return '<tr class="go" data-team="' + r.code + '"><td class="tm" title="' + esc(tip) + '">' + logo(r.code) + '<span class="nm">' + esc(team(r.code).short) + '</span></td><td class="lb" title="' + esc(tip) + '">' + (f.b ? '<span class="balls">' + new Array(f.b + 1).join("●") + "</span>" : "–") + "</td>" + cells + oddsCell(rest) + "<td><b>" + f1(r.avgPick) + "</b></td><td>" + (worth != null ? "$" + (worth / 1e6).toFixed(1) + "M" : "") + "</td></tr>";
      }).join("") + '</tbody></table></div><p class="note">The 3-2-1 lottery draws all 16 lottery picks. Three balls each for teams that miss the play-in, except the three worst records, which are "draft relegated" to two and can\'t fall below 12th; two each for the 9 and 10 seeds; one each for the teams that lose the 7-8 play-in game. So the fourth- to tenth-worst teams have the best odds (8.1% for No. 1), not the worst. Hover a team for its case. Worth is each slot\'s value in the hub\'s pick model, weighted by these odds, before any protection or who holds the pick.</p></div>';
  }
  view.addEventListener("click", function (e) {
    var tr = e.target.closest("[data-team]");
    if (tr && !e.target.closest("[data-p]") && !e.target.closest("button")) {
      location.hash = href("team/" + tr.dataset.team, { y: yq(state.year) });
      return;
    }
    // a button inside a player row (follow, add) is its own action; a button that is the player (the court's five) opens his card
    var p = e.target.closest("[data-p]"), btn = e.target.closest("button");
    if (p && !e.target.closest(".results") && (!btn || btn === p)) openCard(p.dataset.p);
  });

  // ---------- teams ----------
  function teamsPage() {
    var rows = H.standings(0), by = {};
    rows.forEach(function (r) { by[r.code] = r; });
    var html = '<h2 class="sec">Teams</h2><p class="lede">Every team: rotation, cap sheet through ' + sname(Hub.YEARS - 1) + ", draft picks, and the year slider.</p>";
    ["E", "W"].forEach(function (conf) {
      html += '<h3 class="subsec">' + (conf === "E" ? "East" : "West") + '</h3><div class="teamgrid">';
      H.codes.filter(function (c) { return team(c).conf === conf; }).sort(function (a, b) { return team(a).name.localeCompare(team(b).name); }).forEach(function (c) {
        var r = by[c], w = Math.round(r.projW);
        html += '<a class="tgc" href="#/team/' + c + '" style="--tc:' + esc(team(c).color) + '">' + logo(c, 40) + '<div class="tgc-b"><b>' + esc(team(c).name) + "</b><span>" + r.w + "-" + r.l + " now · on pace for <strong>" + w + "-" + (82 - w) + '</strong></span><i class="tgc-bar" title="Projected wins: ' + w + '"><em style="width:' + (w / 70 * 100).toFixed(0) + '%"></em></i><span class="tgc-odds">Playoffs ' + pct(r.playoffs) + (r.title >= 0.005 ? " · title " + pct(r.title) : "") + "</span></div></a>";
      });
      html += "</div>";
    });
    view.innerHTML = html;
  }

  // ---------- team page ----------
  function teamPage() {
    var code = (state.arg || "BOS").toUpperCase(), i = state.year;
    if (!H.teams[code]) { teamsPage(); return; }
    var t = team(code), st = H.standings(i).filter(function (r) { return r.code === code; })[0];
    var conf = H.standings(i).filter(function (r) { return r.conf === t.conf; });
    var seed = conf.findIndex(function (r) { return r.code === code; }) + 1;
    var pay = H.payroll(code, i), status = CBA.status(pay, i);
    var w = Math.round(st.projW);
    var html = teamHead(code, i, "team") + teamPicker(code, i, "team");
    if (i === 0) html += '<div class="tsched" data-team="' + esc(code) + '"><p class="note">Loading the schedule…</p></div>';
    if (i === 0) html += trendPanel(code);
    var lu = H.lineup(code, i), roster = H.rosterAt(code, i);
    html += '<div class="legend">' + ["Fringe", "Weak", "Average", "Strong", "Elite"].map(function (k) { return '<span class="T-' + k + '">' + k + "</span>"; }).join("") + '<span class="note">impact per 100 possessions</span></div>';
    html += court(lu.starters, lu.slots);
    html += '<p class="note center">' + (i === 0 ? "The usual starting five: most games started this season, with the last game breaking ties. Minutes are what each player is averaging." : "Projected: the best player at each position by rating, the bench by rating.") + "</p>";
    html += depthChart(lu, i);
    if (i > 0) html += changes(code, i);
    var inj = roster.filter(function (e) { return e.p.inj; });
    html += tablePanel("Roster", "<th>Player</th><th>Pos</th><th>Age</th><th>Impact</th><th>Min</th><th>" + (i === 0 ? "Pts / Reb / Ast" : "Salary") + "</th><th>Years</th><th>Contract</th>",
      lu.starters.concat(lu.bench).map(function (x, k) {
        var p = x.p, mins = lu.mins[p.id] || 0;
        var line = i === 0 ? (p.line ? f1(p.line.pts) + " / " + f1(p.line.reb) + " / " + f1(p.line.ast) : "—") : money(x.sal);
        return "<tr" + (k === 5 || k === 10 ? ' class="cut"' : "") + "><td>" + pname(p, 24) + "</td><td>" + esc(posOf(p)) + "</td><td>" + (p.fill || p.age == null ? "—" : p.rook ? p.age + i - p.arrive : p.age + i) + "</td><td>" + rchip(x.r) + "</td><td>" + (mins ? f0(mins) : "—") + "</td><td>" + line + "</td><td>" + yearsCell(x, i) + "</td><td>" + moneyCell(x, i) + "</td></tr>";
      }).join(""), (i === 0 ? "This season's numbers" : "") + (inj.length && i === 0 ? " · " + inj.length + " on the injury report" : ""));
    if (i === 0) html += teamLineups(code) + teamTracking(code);
    html += '<p class="note">Cap sheet, exceptions and draft picks are on the <a href="' + href("contracts/" + code, { y: yq(i) }) + '">Contracts tab</a>.</p>';
    view.innerHTML = html;
    if (i === 0) fillSched(code);
  }
  /* ---------- a team's schedule: the next ten games with the hub's chance in each, and the last five ----------
     The hub's own schedule (H.W.sched) is a stand-in laid out for the season sim, so the real dates and results come
     from ESPN's team schedule, fetched in the browser once a visit. Chances use the same model as Tonight's cards
     (Mo.winPct on the two net ratings, home court included). */
  var SCHED = {};
  function teamSched(code) {
    if (SCHED[code]) return SCHED[code];
    var mine = Object.keys(ESPN_LITE).filter(function (k) { return ESPN_LITE[k] === code; })[0] || code;
    var hub = function (ab) { return ESPN_LITE[ab] || ab; };
    var score = function (x) { var v = x.score; if (v && typeof v === "object") v = v.value != null ? v.value : v.displayValue; return v == null || v === "" ? null : +v; };
    return (SCHED[code] = fetch("https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/" + mine.toLowerCase() + "/schedule", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (!j || !j.events) return null;
        return j.events.map(function (e) {
          var c = e.competitions && e.competitions[0], st = (c && c.status && c.status.type) || {}; if (!c) return null;
          var me = null, op = null; (c.competitors || []).forEach(function (x) { if (hub(x.team.abbreviation) === code) me = x; else op = x; });
          if (!me || !op) return null;
          return { id: String(e.id), at: e.date, st: st.state, home: me.homeAway === "home", neutral: !!c.neutralSite, opp: hub(op.team.abbreviation), us: score(me), them: score(op), ot: ((st.shortDetail || "").match(/\d?OT/) || [""])[0] };
        }).filter(Boolean).sort(function (a, b) { return a.at.localeCompare(b.at); });
      }).catch(function () { return null; }));
  }
  function fillSched(code) {
    teamSched(code).then(function (gs) {
      var el = view.querySelector('.tsched[data-team="' + code + '"]'); if (!el) return;
      if (!gs || !gs.length) { el.innerHTML = '<p class="note">The schedule isn\'t loading right now (it comes from ESPN).</p>'; return; }
      var nets = {}; H.standings(0).forEach(function (r) { nets[r.code] = r.net; });
      var chance = function (g) { var a = nets[code], b = nets[g.opp]; if (a == null || b == null || !Mo || !Mo.winPct) return null; return g.neutral ? (Mo.winPct(a, b, true) + Mo.winPct(a, b, false)) / 2 : Mo.winPct(a, b, g.home); };
      var et = function (iso, o) { return new Date(iso).toLocaleDateString("en-US", Object.assign({ timeZone: "America/New_York" }, o)); };
      var day = function (iso) { return et(iso, { year: "numeric", month: "2-digit", day: "2-digit" }); };
      var prevDay = function (iso) { var t = new Date(iso); t.setUTCDate(t.getUTCDate() - 1); return day(t.toISOString()); };
      var dayset = {}; gs.forEach(function (g) { dayset[day(g.at)] = 1; });
      var oppCell = function (g) { var t = team(g.opp); return '<span class="ts-opp">' + logo(g.opp, 22) + '<span>' + (g.neutral ? "vs " : g.home ? "vs " : "at ") + '<a href="' + href("team/" + g.opp, {}) + '">' + esc(t ? t.short : g.opp) + "</a></span></span>"; };
      var next = gs.filter(function (g) { return g.st !== "post"; }).slice(0, 10), last = gs.filter(function (g) { return g.st === "post" && g.us != null; }).slice(-5).reverse();
      var exp = 0, n = 0;
      var nx = next.map(function (g) {
        var p = g.st === "pre" ? chance(g) : null, b2b = dayset[prevDay(g.at)];
        if (p != null) { exp += p; n++; }
        return '<li><span class="d">' + esc(et(g.at, { weekday: "short", month: "short", day: "numeric" })) + "</span>" + oppCell(g) +
          (b2b ? '<span class="pill" title="The second night of a back-to-back">B2B</span>' : "<span></span>") +
          (g.st === "in" ? '<b class="live">Live</b>' : p == null ? "<b>—</b>" : '<b class="' + (p >= 0.6 ? "pos" : p <= 0.4 ? "neg" : "") + '">' + Math.round(100 * p) + "%</b>") + "</li>";
      }).join("");
      var lw = 0;
      var ls = last.map(function (g) {
        var won = g.us > g.them; if (won) lw++;
        return '<li><span class="d">' + esc(et(g.at, { month: "short", day: "numeric" })) + "</span>" + oppCell(g) + "<span></span>" +
          '<b class="' + (won ? "pos" : "neg") + '">' + (won ? "W " : "L ") + g.us + "-" + g.them + (g.ot ? " " + g.ot : "") + "</b></li>";
      }).join("");
      el.innerHTML = '<div class="two">' +
        '<div class="panel"><h3>Next ten games <small>' + (n ? "Chance to win · about " + exp.toFixed(1) + " wins expected" : "Chance to win") + '</small></h3><ul class="ts-games">' + (nx || '<li class="note">No games left on the schedule.</li>') + "</ul></div>" +
        '<div class="panel"><h3>Last five <small>' + lw + "-" + (last.length - lw) + '</small></h3><ul class="ts-games">' + (ls || '<li class="note">No games yet.</li>') + "</ul></div></div>";
    });
  }
  // the shared team header (assets/pcard.js): record and outlook up top, Rotation / Contracts / Style as tabs
  function teamHead(code, i, route) {
    var t = team(code), all = H.standings(i), st = all.filter(function (r) { return r.code === code; })[0], w = Math.round(st.projW);
    var conf = all.filter(function (r) { return r.conf === t.conf; }), seed = conf.findIndex(function (r) { return r.code === code; }) + 1;
    var pay = H.payroll(code, i), status = CBA.status(pay, i);
    return window.PCard.teamHead({ logo: logo(code, 44), name: t.name, follow: { sport: "nba", id: code }, color: t.color,
      meta: [(t.conf === "E" ? "Eastern" : "Western") + " Conference", sname(i) + (i === 0 ? ", " + t.w + "-" + t.l + " now" : "")],
      chips: [[CBA.STATUS_NAME[status] + ", " + money(pay, 0) + " payroll", status === "a2" || status === "a1" ? "inj" : ""], st.net != null ? [rt(st.net) + " net rating", st.net >= 0 ? "tag" : ""] : null],
      head: [{ v: w + "-" + (82 - w), l: "Projected" }, { v: ordinal(seed), l: (t.conf === "E" ? "East" : "West") + " seed" }, { v: pct(st.playoffs), l: "Playoffs" }, { v: pct(st.title), l: "Title" }],
      tabs: [{ label: "Rotation", href: href("team/" + code, { y: yq(i) }), on: route === "team" }, { label: "Contracts", href: href("contracts/" + code, { y: yq(i) }), on: route === "contracts" }, { label: "Style", href: href("style/" + code), on: route === "style" }] });
  }
  // The NBA's six divisions (the data carries conferences only)
  var NBA_DIV = { Atlantic: ["BOS", "BRK", "NYK", "PHI", "TOR"], Central: ["CHI", "CLE", "DET", "IND", "MIL"], Southeast: ["ATL", "CHO", "MIA", "ORL", "WAS"],
    Northwest: ["DEN", "MIN", "OKC", "POR", "UTA"], Pacific: ["GSW", "LAC", "LAL", "PHO", "SAC"], Southwest: ["DAL", "HOU", "MEM", "NOP", "SAS"] };
  // the shared switcher (PCard.teamPicker): his division's other teams, then every team by division
  function teamPicker(code, i, route) {
    var to = function (c) { return href(route + "/" + c, { y: yq(i) }); }, have = function (c) { return H.codes.indexOf(c) >= 0; };
    var mine = Object.keys(NBA_DIV).filter(function (d) { return NBA_DIV[d].indexOf(code) >= 0; })[0];
    var byName = function (a, b) { return team(a).name.localeCompare(team(b).name); };
    var groups = Object.keys(NBA_DIV).map(function (d) { return { label: d, teams: NBA_DIV[d].filter(have).sort(byName).map(function (c) { return { name: team(c).name, href: to(c), on: c === code }; }) }; });
    // a team the list above doesn't know (an expansion code): fall back to one flat menu
    if (!mine) groups = [{ teams: H.codes.slice().sort(byName).map(function (c) { return { name: team(c).name, href: to(c), on: c === code }; }) }];
    return window.PCard.teamPicker({ label: mine, rivals: mine ? NBA_DIV[mine].filter(function (c) { return c !== code && have(c); }).sort(byName).map(function (c) { return { logo: logo(c, 18), name: team(c).short, href: to(c) }; }) : [], groups: groups });
  }
  view.addEventListener("change", function (e) {
    var s = e.target.closest("select[data-goteam]");
    if (s && s.value) location.hash = href(s.dataset.goteam + "/" + s.value, { y: yq(state.year) });
  });
  function statusPill(x, i) {
    var p = x.p;
    if (x.how === "fill") return '<span class="pill fill">' + (x.p.n.indexOf("Replacement") === 0 ? "Open spot" : "Signing") + "</span>";
    if (x.how === "rookie") return '<span class="pill new">' + p.year + " No. " + p.slot + "</span>";
    if (x.how === "re-signed") return '<span class="pill up">Re-signed</span>';
    var last = H.lastYear(p), opt = p.c.opt && p.c.opt[i];
    if (opt) return '<span class="pill">' + esc(CBA.OPT_NAME[opt]) + "</span>";
    return '<span class="pill">Thru ' + sname(last) + "</span>";
  }
  // A contract as it's written: each season left, the money, and any option, then how it ends
  function contractYears(p, i) {
    var c = p.c || {}, out = [];
    for (var j = i; j < (c.sal || []).length; j++) if (c.sal[j] > 0) out.push({ j: j, sal: c.sal[j], opt: c.opt && c.opt[j] });
    return out;
  }
  // The roster's two contract columns: years left (with any options and what he is after), and the money
  function yearsCell(x, i) {
    var p = x.p;
    if (x.how !== "contract") return statusPill(x, i);
    var ys = contractYears(p, i);
    if (!ys.length) return statusPill(x, i);
    var opts = ys.filter(function (y) { return y.opt; });
    return '<span class="cyrs"><b>' + ys.length + " yr" + (ys.length > 1 ? "s" : "") + "</b>" +
      opts.map(function (y) { return '<span class="otag o-' + y.opt + '" title="' + esc(CBA.OPT_NAME[y.opt]) + " for " + sname(y.j) + '">' + CBA.OPT_SHORT[y.opt] + " " + sname(y.j).slice(2) + "</span>"; }).join("") +
      '<small>then ' + esc(H.faKind(p)) + "</small></span>";
  }
  function moneyCell(x, i) {
    if (x.how !== "contract") return "";
    var ys = contractYears(x.p, i);
    if (!ys.length) return "";
    var tot = ys.reduce(function (a, y) { return a + y.sal; }, 0);
    return '<span class="cyrs"><b>' + money(tot, 0) + "</b><small>" + money(tot / ys.length, 1) + " a year</small></span>";
  }
  function contractStrip(p, i) {
    var ys = contractYears(p, i);
    if (!ys.length) return "";
    return '<div class="cstrip">' + ys.map(function (y) {
      return '<div class="cy' + (y.opt ? " o-" + y.opt : "") + '"><span>' + sname(y.j) + "</span><b>" + money(y.sal) + "</b><small>" + (y.opt ? esc(CBA.OPT_NAME[y.opt]) : "Guaranteed") + "</small></div>";
    }).join("") + '<div class="cy end"><span>After ' + sname(ys[ys.length - 1].j) + "</span><b>" + esc(H.faKind(p)) + "</b><small>" + (H.faKind(p) === "RFA" ? "team can match" : "free to sign anywhere") + "</small></div></div>";
  }
  // Starting five on a half court
  function court(five, slots) {
    var spots = [[50, 18], [82, 34], [18, 34], [70, 70], [34, 74]], lbl = slots || ["PG", "SG", "SF", "PF", "C"];
    var html = '<div class="courtwrap"><div class="court">' + courtSvg();
    five.forEach(function (x, k) {
      var s = spots[k], open = !(x.p.fill || x.p.rook);
      html += '<div class="cspot" style="left:' + s[0] + "%;top:" + s[1] + '%">' + (open ? '<button type="button" class="cbtn" data-p="' + esc(x.p.id) + '">' : '<div class="cbtn">') +
        face(x.p, 52) + '<span class="cn"><span class="cnf">' + esc(x.p.n) + '</span><span class="cns">' + esc(shortName(x.p.n)) + '</span></span><span class="cr T-' + tier(x.r) + '">' + lbl[k] + " · " + rt(x.r) + "</span>" + (x.starts && x.starts[1] ? '<span class="cg">' + x.starts[0] + " of " + x.starts[1] + '<span class="cgw"> starts</span></span>' : "") + (open ? "</button>" : "</div>") + "</div>";
    });
    return html + "</div></div>";
  }
  function courtSvg() {
    return '<svg viewBox="0 0 500 360" aria-hidden="true" preserveAspectRatio="none"><rect x="0" y="0" width="500" height="360" class="wood"/>' +
      '<g class="lines"><rect x="2" y="2" width="496" height="356"/><rect x="170" y="190" width="160" height="168"/><circle cx="250" cy="190" r="60"/>' +
      '<path d="M30 358 V300 A220 220 0 0 1 470 300 V358"/><path d="M190 2 A60 60 0 0 0 310 2"/><circle cx="250" cy="330" r="9"/><line x1="220" y1="342" x2="280" y2="342"/></g></svg>';
  }
  // Depth chart: one row per position, the starter first and then the backups who play there, with minutes
  function depthChart(lu, i) {
    var SL = ["PG", "SG", "SF", "PF", "C"], cols = { PG: [], SG: [], SF: [], PF: [], C: [] };
    lu.starters.forEach(function (x, k) { cols[(lu.slots || SL)[k]].push({ x: x, start: true }); });
    lu.bench.forEach(function (x) {
      var ps = x.p.ps && x.p.ps.length ? x.p.ps : x.p.pos === "G" ? ["PG", "SG"] : x.p.pos === "B" ? ["C", "PF"] : ["SF", "PF"];
      var slot = ps.find(function (s) { return cols[s]; }) || "SF";
      cols[slot].push({ x: x });
    });
    var html = '<div class="panel"><h3>Depth chart <small>' + (i === 0 ? "minutes per game this season" : "projected minutes per game") + '</small></h3><div class="dchart">' +
      '<div class="dhead"><span>Pos</span><span>Starter</span><span>Bench</span></div>';
    SL.forEach(function (s) {
      // No minutes total per position: each player sits under one listed position with all of his minutes, so a row's
      // sum isn't minutes played at that spot (it ran past 48 for every team)
      var list = cols[s];
      var cell = function (d) {
        var m = lu.mins[d.x.p.id] || 0, p = d.x.p;
        return '<span class="dp' + (d.start ? " st" : "") + (m < 1 ? " dnp" : "") + ' T-' + tier(d.x.r) + 'b"' + (p.fill || p.rook ? "" : ' data-p="' + esc(p.id) + '"') + ">" + face(p, d.start ? 30 : 24) +
          '<span class="dn"><b>' + esc(d.start ? p.n : shortName(p.n)) + "</b><small>" + (m >= 1 ? f0(m) + " min" : "DNP") + " · " + rt(d.x.r) + "</small></span></span>";
      };
      var st = list.filter(function (d) { return d.start; }), bn = list.filter(function (d) { return !d.start; });
      html += '<div class="drow2"><span class="dpos"><b>' + s + "</b></span>" +
        '<span class="dst">' + (st.length ? st.map(cell).join("") : '<span class="dp empty">—</span>') + '</span><span class="dbn">' + (bn.length ? bn.map(cell).join("") : '<span class="dp empty">No backup</span>') + "</span></div>";
    });
    return html + '</div><p class="note">Bench players are listed at the first position they play. The colored edge is the impact tier.</p></div>';
  }
  function shortName(n) { var parts = String(n).split(" "); return parts.length > 1 ? parts[0][0] + ". " + parts.slice(1).join(" ") : n; }
  // Who left and who arrived going into this season
  function changes(code, i) {
    var gone = [], come = [];
    Object.values(H.W.P).forEach(function (p) {
      if (p.t !== code || p.two) return;
      if (H.salaryAt(p, i - 1) > 0 && !H.salaryAt(p, i)) gone.push(p);
    });
    H.rosterAt(code, i).forEach(function (x) { if (x.how === "rookie" && x.p.arrive === i) come.push(x); if (x.how === "fill") come.push(x); });
    return '<div class="two">' + listPanel("Gone from last season", gone, function (p) {
      var on = H.kept(p), kind = H.faKind(p);
      return pname(p, 26) + '<span class="grow"></span><span class="sub">' + kind + " · " + rt(H.rating(p, i)) + '</span><button class="btn' + (on ? " on" : "") + '" data-resign="' + esc(p.id) + '">' + (on ? "Re-signed" : "Re-sign") + "</button>";
    }, "Contracts that ran out") + listPanel("Arriving", come, function (x) {
      return pname(x.p, 26) + '<span class="grow"></span><span class="sub">' + (x.how === "rookie" ? (x.p.school ? esc(x.p.school) + " · " : "") : "") + money(x.sal) + " · " + rt(x.r) + "</span>";
    }, "Draft picks and free agent signings") + "</div>" +
      '<p class="note">Re-signing keeps a player at his market price for as long as the market would go. By default a team keeps anyone worth at least 85% of that price who\'s 33 or younger, since his Bird rights let it go over the cap to do it; restricted free agents are matched at a lower bar. Tap to change a call.</p>';
  }
  view.addEventListener("click", function (e) {
    var b = e.target.closest("[data-resign]");
    if (!b) return;
    e.stopPropagation();
    var p = H.W.P[b.dataset.resign];
    H.keep[p.id] = !H.kept(p);
    save("keep", H.keep);
    H.reset();
    render();
  }, true);

  // ---------- contracts ----------
  function contractsPage() {
    var code = (state.arg || load("team", "BOS")).toUpperCase(), i = state.year;
    if (!H.teams[code]) code = "BOS";
    save("team", code);
    var T = H.tools(code, 0), lbl = { room: "Under the cap", over: "Over the cap", tax: "In the tax", a1: "Over the first apron", a2: "Over the second apron" };
    var html = teamHead(code, i, "contracts") + teamPicker(code, i, "contracts");
    html += '<div class="stats">' + stat(money(T.pay, 1), sname(0) + " payroll") + stat(esc(lbl[T.status]), "Cap position") +
      stat(T.toTax >= 0 ? money(T.toTax) + " under" : money(-T.toTax) + " over", "Tax line") + stat(T.toA1 >= 0 ? money(T.toA1) + " under" : money(-T.toA1) + " over", "First apron") +
      stat(T.taxBill ? money(T.taxBill) : "None", "Tax bill" + (T.rep ? " (repeater)" : "")) + stat(T.roster + " + " + T.two, "Standard + two-way") + "</div>";
    var flags = [];
    if (T.hard) flags.push('<span class="pill fill">Hard-capped at the ' + esc(CBA.LEVEL_NAME[T.hard]) + "</span> " + esc(T.hardWhy));
    flags.push(T.rep ? '<span class="pill warn">Repeater</span> Paid tax in at least three of the last four seasons, so any bill this season is at repeater rates.' : '<span class="pill">Not a repeater</span> Tax this season would be at standard rates.');
    html += '<div class="panel"><h3>What ' + esc(team(code).short) + " can do now <small>" + sname(0) + '</small></h3><p class="flags">' + flags.join("<br>") + '</p><div class="scroll"><table class="t ttools"><thead><tr><th>Tool</th><th>Amount</th><th>Usable</th><th class="tnc">Notes</th></tr></thead><tbody>' +
      T.tools.map(function (x) { return '<tr><td class="tname">' + esc(x.name) + '<small class="tnote">' + esc(x.why) + "</small></td><td>" + (x.amt ? money(x.amt) : "—") + "</td><td>" + (x.ok ? '<span class="pill up">Yes</span>' : '<span class="pill">No</span>') + '</td><td class="note tnc" style="text-align:left;white-space:normal">' + esc(x.why) + "</td></tr>"; }).join("") +
      '</tbody></table></div><p class="note">Trade exceptions as of Nov 2026; mid-level use as of mid-July (Hoops Rumors). A signing since then may have used more.</p></div>';
    html += repeaterPanel(code);
    html += capSheet(code, i);
    var ext = H.extensions(code);
    html += tablePanel("Extension eligible now", "<th>Player</th><th>Kind</th><th>Max first year</th><th>Max years</th><th>Starts</th><th>Worth then</th><th>Market then</th>", ext.map(function (e) {
      return "<tr><td>" + pname(e.p, 22) + "</td><td>" + esc(e.kind === "rookie" ? "Rookie scale" : "Veteran") + "</td><td>" + money(e.first) + "</td><td>" + (e.years || "—") + "</td><td>" + sname(e.start) + "</td><td>" + money(e.prod) + "</td><td>" + money(e.market) + "</td></tr>";
    }).join(""), "Worth then: his projected production that season. Market: what he'd get as a free agent");
    html += picksPanel(code);
    view.innerHTML = html;
  }
  // The repeater clock: five seasons of real tax history, then each projected season (tap one to say the team pays
  // or ducks that year), whether a bill is at repeater rates, what the repeater costs, and the standard-rate runway
  var repAssume = {};
  function repeaterPanel(code) {
    var A = repAssume[code] || {}, R = H.repeaterClock(code, A), tm = team(code).short;
    var chips = R.rows.map(function (r) {
      var cls = "rc" + (r.paid ? " paid" : "") + (r.rep && r.paid ? " rep" : "") + (r.hist ? " hist" : " fut") + (r.forced ? " forced" : "") + (r.j === 0 ? " now" : "");
      var sub = r.hist ? (r.paid ? "Paid tax" : "Under") : (r.paid ? (r.rep ? "Repeater tax" : "Standard tax") : "Under") + (r.forced ? " (your call)" : "");
      var detail = r.hist ? "" : (r.over >= 0 ? money(r.over) + " over" : money(-r.over) + " under") + (r.paid && r.bill ? " · bill " + money(r.bill) : "");
      return (r.hist ? "<div" : '<button type="button" data-rep="' + code + ":" + r.j + '"') + ' class="' + cls + '"><span>' + sname(r.j) + "</span><b>" + sub + "</b>" +
        (r.n != null ? "<small>" + r.n + " of prior 4 taxed" + (r.rep ? ": repeater" : "") + "</small>" : "<small>&nbsp;</small>") + (detail ? "<em>" + detail + "</em>" : "") + (r.hist ? "</div>" : "</button>");
    }).join("");
    var now = R.rows.filter(function (r) { return r.j === 0; })[0];
    var lines = [];
    lines.push(now.rep ? "<b>" + esc(tm) + " are repeaters this season.</b> They paid tax in " + now.n + " of the last four seasons, so any " + sname(0) + " bill is at repeater rates ($2.50 to $4.25 per dollar instead of $1.50 to $3.25)."
      : "<b>" + esc(tm) + " are not repeaters this season.</b> " + now.n + " of the last four seasons in the tax, so a " + sname(0) + " bill would be at standard rates.");
    if (now.rep && !now.paid) lines.push("They're projected under the line this season, which resets the clock.");
    if (R.start != null) {
      var fromS = sname(R.start), lastS = R.run ? sname(R.start + R.run - 1) : null;
      lines.push(R.run >= 6 ? "From " + fromS + " they could pay the tax every season and never hit repeater rates."
        : R.run ? "<b>Standard-rate runway: " + R.run + " season" + (R.run > 1 ? "s" : "") + ".</b> Paying tax every season from " + fromS + " stays at standard rates through " + lastS + "; " + sname(R.start + R.run) + " would be at repeater rates."
        : "");
    }
    var cost = R.rows.filter(function (r) { return !r.hist && r.paid && r.rep; }).reduce(function (a, r) { return a + (r.bill - r.billStd); }, 0);
    if (cost > 0) lines.push("On these projections the repeater adds <b>" + money(cost) + "</b> to their tax bills over what standard rates would cost.");
    return '<div class="panel"><h3>Repeater clock <small>a bill is at repeater rates after tax in 3 of the prior 4 seasons</small></h3><div class="repclock">' + chips + "</div>" +
      '<p class="flags">' + lines.filter(Boolean).join("<br>") + '</p><p class="note">Past seasons are who actually finished over the line (Hoops Rumors). Later seasons follow the projected payroll at the tax line; tap one to make the team pay or duck the tax that year and watch the clock move.' +
      (Object.keys(A).length ? ' <button type="button" class="linkbtn" data-represet="' + code + '">Back to the projection</button>' : "") + "</p></div>";
  }
  view.addEventListener("click", function (e) {
    var b = e.target.closest("[data-rep]"), rs = e.target.closest("[data-represet]");
    if (rs) { delete repAssume[rs.dataset.represet]; render(); return; }
    if (!b) return;
    var parts = b.dataset.rep.split(":"), code = parts[0], j = +parts[1], A = repAssume[code] || (repAssume[code] = {});
    var proj = H.payroll(code, j) > CBA.tax(j);
    if (A[j] == null) A[j] = !proj; else delete A[j];   // tap: the other way from the projection; tap again: back
    render();
  });
  // Every traded pick in the league: who owns it, its protection, where it projects
  // A row of spotlight cards above a long table: who or what stands out, in big numbers
  // items: { img (face or logo html), k (kicker), name, big, sub, color, href|p (player id to open his card) }
  function spot(items) {
    items = items.filter(Boolean); if (!items.length) return "";
    return '<div class="spl">' + items.map(function (x) {
      var open = x.p ? ' data-p="' + esc(x.p) + '"' : "", tag = x.href ? 'a href="' + x.href + '"' : x.p ? 'button type="button"' : "div";
      return "<" + tag + ' class="spl-c' + (x.p ? " pl" : "") + '"' + open + ' style="--tc:' + esc(x.color || "#33415c") + '"><span class="spl-k">' + esc(x.k) + '</span><span class="spl-m">' + (x.img || "") + '<span class="spl-n"><b>' + esc(x.name) + "</b>" + (x.sub ? "<small>" + x.sub + "</small>" : "") + '</span></span><span class="spl-big' + (x.cls ? " " + x.cls : "") + '">' + x.big + "</span></" + tag.split(" ")[0] + ">";
    }).join("") + "</div>";
  }
  // a small bar beside a number: right of center when positive, left when negative (max sets the scale)
  function dbar(v, max) { var w = Math.min(50, Math.abs(v) / (max || 1) * 50); return '<i class="dbar"><b class="' + (v >= 0 ? "up" : "dn") + '" style="' + (v >= 0 ? "left:50%" : "right:50%") + ";width:" + w.toFixed(0) + '%"></b></i>'; }
  function tcell(c) { return '<span class="tcell">' + logo(c, 18) + "<span>" + esc(team(c).short) + "</span></span>"; }
  function picksPage() {
    var q = state.q, yr = q.y2 || "", tm = q.t || "", dir = tm ? (q.dir || "") : "";
    // with a team picked: incoming (other teams' picks it owns) or outgoing (its own picks someone else owns)
    var all = H.allPicks().filter(function (pk) {
      if (yr && String(pk.y) !== yr) return false;
      if (!tm) return true;
      if (dir === "in") return pk.owner === tm && pk.from !== tm;
      if (dir === "out") return pk.from === tm && pk.owner !== tm;
      return pk.from === tm || pk.owner === tm;
    });
    var years = []; H.allPicks().forEach(function (pk) { if (years.indexOf(pk.y) < 0) years.push(pk.y); });
    var html = '<h2 class="sec">Traded picks</h2><p class="lede">Every traded pick, its protection and where it projects to land. Projected 2027 and 2028 firsts link to the <a href="' + boardHref() + '">Big Board</a>.</p>';
    html += controls('<label>Year<select data-q="y2"><option value="">All</option>' + years.map(function (y) { return '<option value="' + y + '"' + (String(y) === yr ? " selected" : "") + ">" + y + "</option>"; }).join("") + "</select></label>" + teamSelect(tm) +
      (tm ? '<label>Direction<select data-q="dir"><option value="">Both</option><option value="in"' + (dir === "in" ? " selected" : "") + '>Incoming</option><option value="out"' + (dir === "out" ? " selected" : "") + ">Outgoing</option></select></label>" : ""));
    var protText = function (pk) {
      var bits = [];
      if (pk.prot) bits.push(pk.r === 2 ? "Protected " + (pk.prot.lo + (pk.prot.hi <= 30 ? 30 : 0)) + "-" + (pk.prot.hi + (pk.prot.hi <= 30 ? 30 : 0)) : pk.prot.lo === 1 ? "Top-" + pk.prot.hi + " protected" : "Protected " + pk.prot.lo + "-" + pk.prot.hi);
      if (pk.group) bits.push("Better-of group");
      return bits.length ? bits.join(" · ") : "Unprotected";
    };
    // the spotlight: who holds the most other teams' firsts, and the most valuable picks on the move
    if (!tm) {
      var fx = H.allPicks().filter(function (pk) { return pk.r === 1 && pk.owner !== "OUT"; }), net = {};
      fx.forEach(function (pk) { net[pk.owner] = net[pk.owner] || { n: 0, v: 0 }; net[pk.owner].n++; net[pk.owner].v += H.pickValue(pk, H.cfg.mode); });
      var hoard = Object.keys(net).sort(function (a, b) { return net[b].n - net[a].n || net[b].v - net[a].v; }).slice(0, 2);
      var best = fx.slice().sort(function (a, b) { return H.pickValue(b, H.cfg.mode) - H.pickValue(a, H.cfg.mode); }).slice(0, 2);
      html += spot(hoard.map(function (c, i) { return { k: i ? "Also stocked" : "Most extra firsts", img: logo(c, 40), name: team(c).name, sub: money(net[c].v) + " in value", big: net[c].n + " firsts", color: team(c).color, href: href("picks", { t: c, dir: "in" }) }; })
        .concat(best.map(function (pk, i) { var info = H.pickInfo(pk); return { k: i ? "Next most valuable" : "Most valuable traded pick", img: logo(pk.from, 40), name: pk.y + " " + team(pk.from).short + " 1st", sub: "owned by " + esc(team(pk.owner).short) + (info.avg ? " · projects No. " + f1(info.avg) : ""), big: money(H.pickValue(pk, H.cfg.mode)), color: team(pk.owner).color }; })));
    }
    var lastY = null;
    html += tablePanel(all.length + " picks", "<th>Pick</th><th>From</th><th>Owner</th><th>Protection</th><th>Proj. slot</th><th>Conveys</th><th>Value</th>", all.map(function (pk) {
      var info = H.pickInfo(pk), brk = !yr && pk.y !== lastY ? '<tr class="yrbrk"><td colspan="7">' + pk.y + " draft</td></tr>" : ""; lastY = pk.y;
      return brk + "<tr><td><b>" + pk.y + " " + (pk.r === 1 ? "1st" : "2nd") + "</b>" + (pk.note ? '<small class="pnote">' + esc(pk.note) + "</small>" : "") + "</td><td>" + tcell(pk.from) + "</td><td>" + (pk.owner === "OUT" ? "Forfeited" : tcell(pk.owner)) + "</td><td>" +
        (pk.prot || pk.group ? '<span class="ppill' + (pk.prot ? " prot tip" : " grp") + '" title="' + esc(pk.prot ? H.pickFallbackText(pk) : pk.note || "") + '">' + esc(protText(pk)) + "</span>" : '<span class="ppill free">Unprotected</span>') + "</td><td>" + ((pk.y === 2027 || pk.y === 2028) && pk.r === 1 && info.avg ? '<a href="' + boardHref("at=" + Math.round(info.avg), pk.y === 2027 ? "nba" : "nba2028") + '" title="Who\'s ranked there on the Big Board">' + f1(info.avg) + "</a>" : f1(info.avg)) + rangeNote(pk) + "</td><td>" + convCell(pk) + "</td><td><b>" + money(H.pickValue(pk, H.cfg.mode)) + "</b>" + rangeVal(pk) + "</td></tr>";
    }).join(""), "Conveys: share of simulations where the protection doesn't hold. A pick that stays home still counts for what it turns into: a later year's pick, a second-rounder or a swap", "tpicks");
    var sw = (H.W.swaps || []).filter(function (s) { return (!yr || String(s.y) === yr) && (!tm || s.from === tm || s.holder === tm); });
    if (sw.length) html += tablePanel("Swap rights", "<th>Pick</th><th>Holder</th><th>Swaps with</th><th>Value</th><th>Notes</th>", sw.map(function (s) {
      return "<tr><td>" + s.y + " " + (s.r === 1 ? "1st" : "2nd") + "</td><td>" + tcell(s.holder) + "</td><td>" + tcell(s.from) + "</td><td>" + money(H.swapValue(s, H.cfg.mode)) + '</td><td class="note" style="text-align:left;white-space:normal">' + esc(s.note || "Takes the better of the two picks") + "</td></tr>";
    }).join(""), "");
    view.innerHTML = html;
  }
  // Every player's salary each season, the options, and the lines that matter
  function capSheet(code, i0) {
    var cols = [0, 1, 2, 3, 4];
    var list = Object.values(H.W.P).filter(function (p) { return p.t === code && !p.two && cols.some(function (j) { return H.salaryAt(p, j) > 0; }); })
      .sort(function (a, b) { return H.salaryAt(b, 0) - H.salaryAt(a, 0) || H.salaryAt(b, 1) - H.salaryAt(a, 1); });
    var rooks = [];
    for (var j = 1; j < Hub.YEARS; j++) H.rookies(j).forEach(function (r) { if (r.t === code) rooks.push(r); });
    var cell = function (p, j) {
      var s = p.rook ? (p.c.sal[j] || 0) : H.salaryAt(p, j);
      if (!s) return "<td></td>";
      var opt = !p.rook && p.c.opt && p.c.opt[j], re = !p.rook && !H.salary(p, j);
      var cls = opt === "PO" ? "o-po" : opt === "TO" ? "o-to" : opt === "NG" ? "o-ng" : opt === "MO" ? "o-po" : re ? "o-re" : p.rook ? "o-rk" : "";
      return '<td class="' + cls + (j === i0 ? " on" : "") + '"' + (opt ? ' title="' + esc(CBA.OPT_NAME[opt]) + '"' : re ? ' title="Projected re-signing at market price"' : "") + ">" + money(s) + "</td>";
    };
    var two = Object.values(H.W.P).filter(function (p) { return p.t === code && p.two; });
    var body = list.map(function (p) { return "<tr><td>" + pname(p, 20) + '</td><td class="note">' + esc(posOf(p)) + "</td>" + cols.map(function (j) { return cell(p, j); }).join("") + "</tr>"; }).join("") +
      rooks.map(function (p) {
        var nm = p.year + " No. " + p.slot + " pick" + (p.from !== p.t ? " (via " + p.from + ")" : "") + (p.prospect ? ' <span class="note">proj. <a href="' + boardHref("p=" + encodeURIComponent(p.prospect), p.board) + '">' + esc(p.n) + "</a></span>" : "");
        return '<tr><td><span class="pl static">' + logo(p.from, 18) + '<span class="nm">' + nm + '</span></span></td><td class="note">Draft</td>' + cols.map(function (j) { return cell(p, j); }).join("") + "</tr>";
      }).join("");
    H.W.T[code].dead.forEach(function (d) {
      body += '<tr><td><span class="pl static"><span class="fillface" style="width:20px;height:20px">$</span><span class="nm">' + esc(d.n) + '</span></span></td><td class="note">Dead</td>' + cols.map(function (j) { return d.sal[j] ? '<td class="o-ng">' + money(d.sal[j]) + "</td>" : "<td></td>"; }).join("") + "</tr>";
    });
    var tot = cols.map(function (j) { return H.payroll(code, j); });
    body += '<tr class="tot"><td colspan="2">Payroll (with open spots filled)</td>' + tot.map(function (x, j) { return "<td" + (j === i0 ? ' class="on"' : "") + "><b>" + money(x) + "</b></td>"; }).join("") + "</tr>";
    body += '<tr class="lines"><td colspan="2">Salary cap</td>' + cols.map(function (j) { return "<td>" + money(CBA.cap(j)) + "</td>"; }).join("") + "</tr>";
    body += '<tr class="lines"><td colspan="2">Tax line</td>' + cols.map(function (j) { return "<td>" + money(CBA.tax(j)) + "</td>"; }).join("") + "</tr>";
    body += '<tr class="lines"><td colspan="2">First / second apron</td>' + cols.map(function (j) { return "<td>" + money(CBA.a1(j), 0) + " / " + money(CBA.a2(j), 0) + "</td>"; }).join("") + "</tr>";
    body += '<tr class="lines"><td colspan="2">Position</td>' + cols.map(function (j) { var s = CBA.status(tot[j], j); return '<td><span class="pill ' + (s === "a2" || s === "a1" ? "fill" : s === "tax" ? "warn" : s === "room" ? "up" : "") + '">' + esc({ room: "Room", over: "Over cap", tax: "Tax", a1: "1st apron", a2: "2nd apron" }[s]) + "</span></td>"; }).join("") + "</tr>";
    var html = tablePanel("Cap sheet", "<th>Player</th><th></th>" + cols.map(function (j) { return "<th>" + sname(j) + "</th>"; }).join(""), body,
      '<span class="o-po key">Player option</span> <span class="o-to key">Team option</span> <span class="o-ng key">Non-guaranteed</span> <span class="o-re key">Projected re-signing</span> <span class="o-rk key">Draft pick</span>');
    html += '<p class="note">Dead money: this season from Spotrac\'s team totals; later seasons only where Spotrac lists them. Draft picks show up starting the season after their draft (a 2027 pick is paid from 2027-28), at the slot each pick is projected to land, with the rookie scale for that slot. 2027 picks name the Big Board\'s player at that slot.' + (two.length ? " Two-way and 10-day deals (not on the cap sheet): " + two.map(function (p) { return esc(p.n); }).join(", ") + "." : "") + "</p>";
    return html;
  }
  function picksPanel(code) {
    var own = H.picksOf(code), owed = H.picksOwed(code), swaps = H.swapsOf(code);
    var row = function (pk, mine) {
      var info = H.pickInfo(pk);
      return "<tr><td>" + logo(pk.from, 16) + " " + esc(H.pickName(pk)) + "</td><td>" + (mine ? "" : logo(pk.owner === "OUT" ? pk.from : pk.owner, 16) + " " + esc(pk.owner === "OUT" ? "Forfeited" : team(pk.owner).short)) + "</td><td>" + f1(info.avg) + rangeNote(pk) + "</td><td>" + convCell(pk) +
        "</td><td>" + money(H.pickValue(pk, "prod")) + "</td><td>" + money(H.pickValue(pk, "market")) + '</td><td class="note" style="text-align:left;white-space:normal">' + esc(pk.note || "") + "</td></tr>";
    };
    // a more/less favorable group is one pick for this team, whichever pick it turns out to be: one row, with this
    // team's share of the group's value (groups where it only gets the leftover pick count too)
    var groups = H.W.pickGroups.filter(function (g) {
      return g.picks.some(function (id) { var pk = H.pickById(id); return pk.owner === code; }) || (g.to || []).indexOf(code) >= 0 || Object.keys(g.alt || {}).some(function (id) { return g.alt[id] === code; });
    });
    var inGroup = {}; groups.forEach(function (g) { g.picks.forEach(function (id) { inGroup[id] = g; }); });
    var grow = groups.map(function (g) {
      var pks = g.picks.map(function (id) { return H.pickById(id); }), y = pks[0].y, r = pks[0].r;
      var best = (g.to || [])[0] === code, froms = pks.map(function (pk) { return team(pk.from).short; });
      var label = y + " " + (r === 1 ? "1st" : "2nd") + (pks.length < 2 ? "" : best ? ", best of " + froms.join(", ") : pks.length === 2 ? ", worse of " + froms.join(", ") : ", from " + froms.join(", "));
      var avg = pks.reduce(function (a, pk) { return a + H.pickInfo(pk).avg; }, 0) / pks.length;
      return { y: y, r: r, html: "<tr><td>" + pks.map(function (pk) { return logo(pk.from, 16); }).join("") + " " + esc(label) + "</td><td></td><td>" + f1(avg) + "</td><td></td><td>" + money((H.groupValues(g, "prod")[code]) || 0) + "</td><td>" + money((H.groupValues(g, "market")[code]) || 0) + '</td><td class="note" style="text-align:left;white-space:normal">' + esc(g.note || "") + "</td></tr>" };
    });
    var head = "<th>Pick</th><th>To</th><th>Proj. slot</th><th>Conveys</th><th>Value</th><th>Market</th><th>Notes</th>";
    var sw = swaps.map(function (s) { return { y: s.y, r: s.r, html: "<tr><td>" + logo(s.from, 16) + " " + s.y + " " + (s.r === 1 ? "1st" : "2nd") + " swap with " + esc(team(s.from).short) + "</td><td></td><td></td><td></td><td>" + money(H.swapValue(s, "prod")) + "</td><td>" + money(H.swapValue(s, "market")) + '</td><td class="note" style="text-align:left;white-space:normal">' + esc(s.note || "Can swap its own pick for theirs if theirs lands higher") + "</td></tr>" }; });
    var mine = own.filter(function (pk) { return !inGroup[pk.id]; }).map(function (pk) { return { y: pk.y, r: pk.r, html: row(pk, true) }; }).concat(grow, sw)
      .sort(function (a, b) { return a.y - b.y || a.r - b.r; }).map(function (x) { return x.html; }).join("");
    return '<div>' + tablePanel("Draft picks owned", head, mine, "Value: what that slot has produced. Market: what teams pay for it") +
      tablePanel("Own picks owed away", head, owed.filter(function (pk) { return !inGroup[pk.id]; }).map(function (pk) { return row(pk, false); }).join(""), "") + '<p class="note"><a href="#/picks">Every traded pick in the league, with protections</a></p></div>';
  }

  // ---------- player card ----------
  // his team's next game from the Tonight data (loads it the first time; the card fills it in when it lands)
  function nextGameFor(code, id0) {
    if (!window.Tonight) return null;
    if (!Tonight.ready()) { Tonight.load().then(function () { if (card.open && card.dataset.pid === id0 && Tonight.ready()) openCard(id0); }); return null; }
    var cfg = tonightCfg();
    return Tonight.next(cfg, function (ab) { return ESPN2CODE[ab] || ab; }, code);
  }
  var cardTab = "ov";
  function openCard(id) {
    var p = H.W.P[id];
    if (!p) return;
    var s = H.surplus(p), sm = H.surplus(p, H.cfg.mode === "market" ? "prod" : "market"), t = team(p.t), r = H.adv ? p.adv : null;
    var P = window.PCard, panes = {};
    var tabs = [["ov", "Overview"]].concat(hasBox(p) ? [["st", "Stats"]] : [], r ? [["sk", "Skills"]] : [], r && r.zones && r.zones.rim ? [["sh", "Shooting"]] : [], p.rook || p.fill ? [] : [["tr", "Tracking"]], [["ct", "Contract"]]);
    if (!tabs.some(function (x) { return x[0] === cardTab; })) cardTab = "ov";
    // overview
    var ov = "";
    if (r) {
      var cats = Object.keys(H.adv.cats).filter(function (c) { return CAT_IMP.indexOf(c) < 0 && r.r[c] != null; }).sort(function (a, b) { return r.r[b] - r.r[a]; });
      if (cats.length > 6) cats = cats.slice(0, 4).concat(cats.slice(-2));
      ov += P.sec("Best and worst at", "percentile, then rank among " + GROUP1[r.g]) + P.bars(cats.map(function (c) { return { label: H.adv.cats[c], sub: r.rp[c] == null ? "" : ord(r.rp[c]) + " of " + GROUP1[r.g], pct: r.r[c] }; }));
    }
    var ng = nextGameFor(p.t, id);
    if (ng) ov += P.sec(ng.today ? "Tonight" : "Next game") + P.line(ng);
    if (window.GameLog) ov += GameLog.slot({ league: "nba", espn: p.espn, name: p.n });
    var oof = null;
    if (p.oo && p.oo[2] != null && p.oo[4] != null) { var non = p.oo[2] - p.oo[3], noff = p.oo[4] - p.oo[5]; oof = [(non - noff > 0 ? "+" : "") + f1(non - noff), "On/off per 100 (" + p.oo[1] + " poss)"]; }
    else if (r && r.s.onoff != null) oof = [(r.s.onoff > 0 ? "+" : "") + f1(r.s.onoff), "On/off per 100"];
    var vo = !p.rook && H.valRanks()[p.id];
    ov += P.sec("Ratings") + P.facts([[rt(H.rating(p, 0)), "Impact now"], [rt(H.rating(p, 2)), "In " + sname(2)], (H.warOn() && H.vmIn(p) ? [f0(H.warAt(p, 1).games), "Games next season (projected)"] : [pct(p.h || 0.85), "Games played (health)"]), (H.warOn() && H.vmIn(p) ? [f1(H.warAt(p, 0).war), "Wins added (season pace)"] : null), p.darko != null ? [rt(p.darko), "DARKO today"] : null, p.bpm != null ? [rt(p.bpm), "BPM this season"] : null, oof,
      vo && (vo.gs != null || vo.cR) ? [rt(vo.val), '<a href="' + href("rank", {}) + '">Value rating</a> (No. ' + vo.vR + ")", true] : null, p.ringer ? ["No. " + p.ringer, "Ringer Top 100"] : null, p.two ? ["Two-way", "Contract"] : [signed(H.tradeValue(p)), "Trade value"]]);
    // value over the season: filled in once the history file is in
    if (!p.two && !p.rook) ov += '<div class="vh-sec">' + P.sec("Value this season") + '</div><div class="vh" data-vh="' + esc(p.id) + '"></div>';
    // the contract lives on its own tab
    panes.ov = ov;
    // stats
    if (hasBox(p)) panes.st = statsPane(p);
    // skills
    if (r) {
      var st = r.s, pc = function (x) { return x == null ? "—" : (x * 100).toFixed(1) + "%"; };
      panes.sk = skillBars(r) +
        '<p class="note">Percentiles among players with real minutes (99 is best), then his rank among ' + GROUP1[r.g] + "." + (r.mp ? " Last season counts at half weight while this one is young." : "") + "</p>" +
        '<div class="kv">' + kv(f1(st.pts100), "Points per 100") + kv(pc(st.ts), "True shooting") + kv(f1(st.usg) + "%", "Usage") + kv(f1(st.unast100), "Unassisted pts / 100") + kv(f1(st.ast) + "%", "Assist rate") + kv(f1(st.tov) + "%", "Turnover rate") +
        kv(f1(st.orb) + " / " + f1(st.drb), "Off / def reb %") + kv(f1(st.stl) + " / " + f1(st.blk), "Steal / block %") + (st.ortg ? kv(f0(st.ortg) + " / " + f0(st.drtg), "Off / def rating") : "") + "</div>";
    }
    // shooting
    if (r && r.zones && r.zones.rim) {
      var st2 = r.s;
      panes.sh = shotChart(r.zones) + zoneTable(r.zones) + shotDiet(r.zy) +
        '<div class="kv">' + kv(pct(st2.p3, 1), "3P% (regressed)") + kv(f1(st2.fg3a100), "3PA per 100") + kv(pct(st2.pft, 1), "FT% (regressed)") + kv(pct(st2.prim, 1), "Rim FG% (regressed)") + kv(f1(st2.rim100), "Rim attempts / 100") + kv(pct(st2.ast_share), "Of his buckets assisted") + "</div>" +
        '<p class="note">Regressed percentages are pulled toward the league average by how many shots back them up.</p>';
    }
    // tracking (loads the first time a card opens)
    if (!p.rook && !p.fill) {
      panes.tr = trackPane(p);
      if (!TRK) loadTrack().then(function () { var pn = card.querySelector('[data-pane="tr"]'); if (pn) pn.innerHTML = trackPane(p); });
    }
    // contract
    var ct = "";
    if (p.two) ct += twoWayNote(p);
    else if (contractYears(p, 0).length) ct += contractStrip(p, 0);
    var dsc = function (x) { return Math.pow(1 + H.cfg.disc, -x.j); };
    if (!p.two) {
    var vt = s.rows.reduce(function (a, x) { return a + x.value * dsc(x); }, 0), cf = s.rows.reduce(function (a, x) { return a + x.sal * dsc(x); }, 0), net = vt - cf;
    // Surplus is the plain difference, value minus every dollar of salary. Trade value is what the market makes of it:
    // real deals take on salary at about the salary weight (see the method page), so an overpaid player can still
    // bring something back
    ct += '<div class="vcs"><div><span>Value</span><b>' + money(vt) + "</b><small>" + (H.cfg.mode === "market" ? "what teams would pay him" : H.warOn() ? "what he's worth on the court" : "what he should produce") + '</small></div><i>−</i><div><span>Salary</span><b>' + money(cf) +
      "</b><small>what he'll be paid</small></div><i>=</i><div class=\"" + (net >= 0 ? "up" : "dn") + '"><span>Surplus</span><b>' + signed(net) + "</b><small>this contract, " + (net >= 0 ? "underpaid" : "overpaid") + ", " + s.rows.length + " season" + (s.rows.length === 1 ? "" : "s") + (H.cfg.disc > 0 ? ", discounted" : "") + "</small></div></div>";
    var tp = H.tradeParts(p), tv = tp.total, salW = H.cfg.tradeSalW ?? H.cfg.salW ?? 1;
    // Trade value, built up the same way: this contract at the trade-market weight (production and market views
    // averaged), restricted free agency after a rookie deal, Bird rights for a typical team over the cap, and for a
    // young rookie, the value of his draft slot blended in. The trade card's grades start from the same pieces.
    var box = function (lbl, v, note, cls) { return '<div' + (cls ? ' class="' + cls + '"' : "") + "><span>" + lbl + "</span><b>" + signed(v) + "</b><small>" + note + "</small></div>"; };
    var parts = [box("Contract", tp.contract, Math.round(salW * 100) + "% of salary" + (H.warOn() && H.cfg.tradeMix === "court" ? "" : ", two views") + (H.roleG(p) < 0.995 ? ", surplus at " + Math.round(H.roleG(p) * 100) + "%" : ""))];
    if (Math.abs(tp.rfa) >= 0.5e6) parts.push(box("RFA years", tp.rfa, "control after the rookie deal"));
    if (tp.bird >= 0.5e6) parts.push(box("Bird rights", tp.bird, "re-signing him over the cap"));
    if (Math.abs(tp.models || 0) >= 0.5e6) parts.push(box("Five models", tp.models, "the models' median against the hub's own read"));
    var tvh = parts.join("<i>+</i>");
    if (tp.slot) tvh = box("His projection", tp.slot.w * (tp.contract + tp.rfa), Math.round(tp.slot.w * 100) + "% weight") + "<i>+</i>" + box("No. " + tp.slot.pick + " pick", (1 - tp.slot.w) * tp.slot.value, Math.round((1 - tp.slot.w) * 100) + "% weight, slot value " + money(tp.slot.value));
    ct += '<div class="vcs flex">' + tvh + "<i>=</i>" + box("Trade value", tv, "what a team gives for him", tv >= 0 ? "up" : "dn") + "</div>";
    // the five value models (H.models): each one's read, the median marked, and a line when one would make a different call
    var vm = H.models(p);
    if (vm) {
      var NM = { now: ["Hub", "this season's rating, in wins"], track: ["Track record", "blended with last season's"], marginal: ["Marginal", "The Marginal Player's ratings"], market: ["Market", "what teams pay for his production"], noh: ["Noh", "Stephen Noh's salary model"] };
      var ks = ["now", "track", "marginal", "market", "noh"].filter(function (k) { return vm[k] != null; });
      var nmList = function (l) { var n = l.map(function (k) { return NM[k][0]; }); return n.length > 1 ? n.slice(0, -1).join(", ") + " and " + n[n.length - 1] : n[0]; };
      var span = function (l) { var v = l.map(function (k) { return vm[k]; }).sort(function (a, b) { return a - b; }); return v.length > 1 ? signed(v[0] * 1e6) + " to " + signed(v[v.length - 1] * 1e6) : signed(v[0] * 1e6); };
      var oddTxt = "";
      if (ks.length >= 4 && vm.odd.length >= ks.length - 1) {
        // no model near the middle: two camps, and the median lands between them
        var up = ks.filter(function (k) { return vm[k] > vm.med; }), dn = ks.filter(function (k) { return vm[k] < vm.med; });
        oddTxt = "The models split: " + nmList(up) + " read him at " + span(up) + ", " + nmList(dn) + " at " + span(dn) + ". His trade value lands between the two camps.";
      } else if (vm.odd.length === 1) {
        var k1 = vm.odd[0];
        oddTxt = NM[k1][0] + " is the outlier at " + signed(vm[k1] * 1e6) + ((vm[k1] >= 0) !== (vm.med >= 0) ? " (it would call him " + (vm[k1] >= 0 ? "an asset" : "a negative") + ")" : "") + ". The median keeps one model from moving him.";
      } else if (vm.odd.length) {
        // a wide spread: from the lowest to the highest, and the one in the middle that trade value takes
        var srt = ks.slice().sort(function (a, b) { return vm[a] - vm[b]; }), lo = srt.filter(function (k) { return vm[k] === vm[srt[0]]; }), hi = srt.filter(function (k) { return vm[k] === vm[srt[srt.length - 1]]; });
        var mid = ks.filter(function (k) { return Math.abs(vm[k] - vm.med) < 0.05; });
        oddTxt = "The models range widely, from " + signed(vm[srt[0]] * 1e6) + " (" + nmList(lo) + ") to " + signed(vm[srt[srt.length - 1]] * 1e6) + " (" + nmList(hi) + ")." + (mid.length ? " Trade value takes the middle one, " + nmList(mid) + "'s." : "");
      }
      ct += '<div class="vmods"><div class="vr-h"><b>Five models</b><span>trade value is the middle one</span></div><ul>' + ks.map(function (k) {
        var med = Math.abs(vm[k] - vm.med) < 0.05;
        return '<li class="' + (vm.odd.indexOf(k) >= 0 ? "odd" : "") + (med ? " med" : "") + '"><span>' + NM[k][0] + "<small>" + NM[k][1] + '</small></span><b class="' + (vm[k] >= 0 ? "pos" : "neg") + '">' + signed(vm[k] * 1e6) + "</b></li>";
      }).join("") + "</ul>" + (oddTxt ? '<p class="note">' + esc(oddTxt) + "</p>" : "") + "</div>";
    }
    // The same player through each of the other 29 teams' eyes: the trade value above is a typical team's
    var vr = H.valueRange(p), span = Math.max(1, vr.hi.v - vr.lo.v), at = function (v) { return Math.max(0, Math.min(100, (v - vr.lo.v) / span * 100)).toFixed(1); };
    var tierCell = function (lbl, v) { return v == null ? "" : "<div><span>" + lbl + '</span><b class="' + (v >= 0 ? "pos" : "neg") + '">' + signed(v) + "</b></div>"; };
    ct += '<div class="vrange"><div class="vr-h"><b>Depends on the buyer</b><span>' + signed(vr.lo.v) + " to " + signed(vr.hi.v) + " across the other 29 teams</span></div>" +
      '<div class="vr-bar" aria-hidden="true"><i class="z" style="left:' + at(0) + '%"' + (vr.lo.v < 0 && vr.hi.v > 0 ? "" : " hidden") + "></i>" + vr.rows.map(function (r) { return '<i class="d ' + r.tier + '" style="left:' + at(r.v) + '%" title="' + esc(team(r.c).short) + " " + signed(r.v) + '"></i>'; }).join("") + "</div>" +
      '<div class="vr-ends"><span>' + logo(vr.lo.c, 14) + " " + esc(team(vr.lo.c).short) + " " + signed(vr.lo.v) + "</span><span>" + vr.top.map(function (r) { return logo(r.c, 14) + " " + esc(team(r.c).short) + " " + signed(r.v); }).join(" · ") + "</span></div>" +
      '<div class="vr-tiers">' + tierCell("Typical contender", vr.contend) + tierCell("In the middle", vr.middle) + tierCell("Rebuilding", vr.rebuild) + "</div></div>";
    ct += '<p class="note">Contract surplus is this deal only, every dollar of salary. Trade value is what he\'s worth in a deal: teams count ' + (salW >= 1 ? "every dollar of his salary" : "about " + Math.round(salW * 100) + "% of his salary this season and next (more for later years)") + ", and he brings his " + (tp.slot ? "draft slot's value with him" : tp.rfa >= 0.5e6 ? "restricted free agency" + (tp.bird >= 0.5e6 ? " and Bird rights" : "") : tp.bird >= 0.5e6 ? "Bird rights" : "contract and nothing more") + ". " + (H.roleG(p) < 0.995 ? (H.roleG(p) < 0.45 ? "He's a role player" : "He's short of a star") + ", so his surplus counts at " + Math.round(H.roleG(p) * 100) + "% of full price: teams can sign that kind of production with an exception, and don't pay full price for it in picks. " : "") + "Trade grades and the deal finder start from the same number, adjusted for each team's situation.</p>";
    var story = [p.note ? esc(p.note) : "", p.form && Math.abs(p.form) >= 0.05 ? "This season's play has moved his rating " + (p.form > 0 ? "up " : "down ") + f1(Math.abs(p.form)) + "." : ""].filter(Boolean).join(" ");
    if (story) ct += '<p class="note">' + story + "</p>";

    // this season, step by step: how his value is built (a full season, before the games he'll miss to injury)
    var vs = H.warOn() && H.vmIn(p) && H.valueSteps ? H.valueSteps(p, 0) : null;
    if (vs) {
      var stp = function (lbl, v, note) { return '<div class="vstep"><span>' + lbl + "</span><b>" + v + "</b>" + (note ? "<small>" + note + "</small>" : "") + "</div>"; };
      ct += '<h4 class="card-sec">This season, step by step</h4><div class="vsteps">' +
        stp("Impact", (vs.r >= 0 ? "+" : "−") + Math.abs(vs.r).toFixed(1), "per 100 possessions; replacement level is " + (H.REPL < 0 ? "−" : "") + Math.abs(H.REPL).toFixed(0)) +
        stp("Minutes", f1(vs.mpg), "a game; about " + Math.round(vs.pmpg) + " in the playoffs") +
        stp("Games", Math.round(vs.games), "of 82; there for about " + Math.round(vs.pav * 100) + "% of the playoffs") +
        stp("Wins added", f1(vs.wins), "× " + money(vs.perWin) + " a win = " + money(vs.reg)) +
        stp("Playoffs", signed(vs.playoff), Math.round(vs.share * 100) + "% of a season, at playoff minutes and availability") +
        stp("Replacement's pay", money(vs.base), "where on-court value starts") +
        stp("Value", money(vs.total), "a full season" + (vs.still < 0.995 ? ", at " + Math.round(vs.still * 100) + "% odds he's playing" : "")) + "</div>";
    }
    var wcols = s.rows.some(function (x) { return x.games != null; });
    ct += '<div class="scroll"><table class="t"><thead><tr><th>Season</th><th>Age</th><th' + (wcols ? ' title="The impact his value is built on: today\'s DARKO (nudged toward LEBRON and BPM), then its projection"' : "") + '>Impact</th>' + (wcols ? '<th title="Games he\'s projected to play">Games</th><th title="Wins over a replacement player">Wins</th><th title="Chance he\'s still playing real minutes">Playing</th>' : "") + '<th>Value</th><th>Salary</th><th title="This contract: value minus every dollar of salary">Surplus</th><th title="This contract at the trade-market weight (before RFA, Bird rights and draft slot)">Trade wt.</th></tr></thead><tbody>';
    s.rows.forEach(function (x) {
      var sp = x.value - x.sal;
      ct += "<tr><td>" + x.season + (x.opt ? ' <span class="pill">' + esc(x.opt) + "</span>" : "") + (x.part < 1 ? ' <span class="note">(rest of season)</span>' : "") + "</td><td>" + (p.age + x.j) + "</td><td>" + rchip(x.r) + "</td>" + (wcols ? "<td>" + (x.games != null ? f0(x.games * (x.part || 1)) : "—") + "</td><td>" + (x.wins != null ? f1(x.wins * (x.part || 1)) : "—") + "</td><td>" + (x.still != null ? pct(x.still) : "—") + "</td>" : "") + "<td>" + money(x.value) + "</td><td>" + money(x.sal) + '</td><td class="' + (sp >= 0 ? "pos" : "neg") + '">' + signed(sp) + '</td><td class="' + (x.surplus >= 0 ? "pos" : "neg") + '">' + signed(x.surplus) + "</td></tr>";
    });
    ct += '<tr class="tot"><td colspan="' + (wcols ? 8 : 5) + '">Total, ' + (H.cfg.mode === "market" ? "what teams pay players like him" : H.warOn() ? "what he's worth on the court" : "what he should produce") + ", discounted " + pct(H.cfg.disc) + " a year" + (s.prior ? ", with the draft-slot blend" : "") + '</td><td class="' + (net >= 0 ? "pos" : "neg") + '"><b>' + signed(net) + '</b></td><td class="' + (s.pv >= 0 ? "pos" : "neg") + '"><b>' + signed(s.pv) + "</b></td></tr></tbody></table></div>";
    if (Math.abs(s.pv - tv) >= 0.05) ct += '<p class="note">' + (H.warOn() ? (H.cfg.tradeMix === "court" ? "The trade value above is built on his on-court value and adds what comes after the contract (restricted free agency, Bird rights, his draft slot)." : "The table shows " + (H.cfg.mode === "market" ? "the market view (a salary forecast)" : "his on-court value") + "; trade value averages on-court value with what the market pays (teams trade on scoring and reputation too) and adds what comes after the contract.") : 'The table shows one view (' + (H.cfg.mode === "market" ? "market" : "production") + ') of this contract; the trade value above averages both views and adds what comes after the contract.') + "</p>";
    }
    var ee = CBA.extEligible(p, 0);
    if (ee.ok) { var el = CBA.extLimit(p, 0); ct += '<p class="note">Extension eligible now (' + esc(ee.kind) + "): up to " + money(el.first) + " in " + sname(el.start) + (el.maxYears ? ", " + el.maxYears + " years" : "") + ".</p>"; }
    var e = H.lastYear(p);
    if (!p.two && e >= 0 && e < Hub.YEARS - 1) ct += '<p class="note">Becomes a' + (H.faKind(p) === "RFA" ? " restricted" : "n unrestricted") + " free agent after " + sname(e) + (p.age != null ? ", at " + (p.age + e + 1) : "") + ". Market estimate then: " + money(Mo.market(p, e + 1, H.W)) + " a year.</p>";
    panes.ct = ct;
    var foot = "";
    if (!p.rook && !p.fill) {
      var mine = H.adj[p.id] || 0, steps = [-2, -1.5, -1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1, 1.5, 2];
      foot += '<p class="myadj"><label>Your read <select data-adj="' + esc(p.id) + '">' + steps.map(function (v) { return '<option value="' + v + '"' + (v === mine ? " selected" : "") + ">" + (v === 0 ? "Model\'s rating" : (v > 0 ? "+" : "") + v + " per 100") + "</option>"; }).join("") + '</select></label> <span class="note">Moves his value rating, contract value and trade value for you only. Win projections stay on the model.</span></p>';
    }
    foot = '<div class="pc-acts"><a href="' + href("team/" + p.t) + '">' + esc(t.short || t.name) + " page</a>" + (p.prospect ? '<a href="' + boardHref("p=" + encodeURIComponent(p.prospect), p.board) + '">On the Big Board</a>' : "") + '<button type="button" class="pri" data-add="a" data-id="' + esc(p.id) + '">Add to trade</button></div>' + foot;
    // chips: injury, archetype, contract type
    var j = H.injuryTag && H.injuryTag(p), chips = [];
    if (j) { var jc = j.code || (j.dtd ? "Q" : "O"); chips.push([(j.season ? "Out for the season" : INJ_WORD[jc] + (jc === "O" && j.back && !j.guess && j.back > H.asOf ? ", back around " + fmtShort(j.back) : "")) + (j.note && /\(([^)]{2,24})\)/.test(j.note) ? " (" + j.note.match(/\(([^)]{2,24})\)/)[1] + ")" : ""), jc === "O" || j.season ? "out" : "inj"]); }
    if (r && r.arch) chips.push([r.arch, "tag"]);
    if (p.two) chips.push(["Two-way contract", ""]);
    var big = r ? r.g === "B" : /C/.test(posOf(p)), vo2 = !p.rook && H.valRanks()[p.id];
    var head = [{ v: rt(H.rating(p, 0)), l: "Impact per 100", tone: H.rating(p, 0) >= 0 ? "up" : "dn" }];
    if (p.line) head.push({ v: f1(p.line.pts), l: "Points" }, { v: f1(p.line.reb), l: "Rebounds" }, { v: f1(p.line.ast), l: "Assists" });
    if (vo2 && (vo2.gs != null || vo2.cR)) head.push({ v: "No. " + vo2.wR, l: "Our ranking" });
    else if (!p.two && contractYears(p, 0).length) head.push({ v: money(H.salary(p, 0)), l: "Salary" });
    var age = r && r.age != null ? Math.floor(r.age) : p.age;
    card.dataset.pid = id;
    cardBody.innerHTML = P.html({ face: face(p, 60), name: p.n, color: t.color, team: '<a href="' + href("team/" + p.t) + '">' + logo(p.t, 18) + " " + esc(t.short || t.name) + "</a>",
      meta: [posOf(p), age != null ? "Age " + age : "", p.yos != null && !p.two ? (p.yos === 0 ? "Rookie" : ord(p.yos + 1) + " season") : ""], chips: chips, head: head,
      tabs: tabs.map(function (x) { return { id: x[0], label: x[1], html: panes[x[0]] || "" }; }), tab: cardTab, foot: foot,
      fantasy: { sport: "nba", id: p.id }, follow: { sport: "nba-p", id: p.id, name: p.n, info: { t: t.short || t.name, espn: p.espn || "", href: "/nba/?card=" + encodeURIComponent(p.id) } } });
    if (VH) fillVH(); else loadVH();
    if (!card.open) card.showModal();
  }
  // ---------- the card's Stats tab: box-score lines from hardcap/stats.json (per game), this season and last, then by month
  // cols: gp min fgm fga ftm fta tpm pts reb oreb ast stl blk tov pf tpa pm dd td
  function boxOf(p, yr) { var a = H.box && H.box.avg && H.box.avg[String(yr)]; return a && a[p.id]; }
  function hasBox(p) { return !p.fill && !p.rook && !!(boxOf(p, 2027) || boxOf(p, 2026)); }
  function statsPane(p) {
    var pc = function (m, a) { return a > 0 ? (100 * m / a).toFixed(1) : "—"; };
    var line = function (label, a, note) {
      return "<tr><td>" + label + (note ? ' <span class="note">' + note + "</span>" : "") + "</td><td>" + a[0] + "</td><td>" + f1(a[1]) + "</td><td><b>" + f1(a[7]) + "</b></td><td>" + f1(a[8]) + "</td><td>" + f1(a[10]) + "</td><td>" + f1(a[11]) + "</td><td>" + f1(a[12]) + "</td><td>" + f1(a[13]) +
        "</td><td>" + pc(a[2], a[3]) + "</td><td>" + f1(a[6]) + "-" + f1(a[15]) + "</td><td>" + pc(a[6], a[15]) + "</td><td>" + pc(a[4], a[5]) + "</td></tr>";
    };
    var head = "<th>Season</th><th>GP</th><th>MIN</th><th>PTS</th><th>REB</th><th>AST</th><th>STL</th><th>BLK</th><th>TOV</th><th>FG%</th><th>3PM-A</th><th>3P%</th><th>FT%</th>";
    var now = boxOf(p, 2027), prev = boxOf(p, 2026);
    var html = '<h4 class="card-sec">Per game</h4><div class="scroll"><table class="t"><thead><tr>' + head + "</tr></thead><tbody>" + (now ? line("2026-27", now) : "") + (prev ? line("2025-26", prev) : "") + "</tbody></table></div>";
    // month by month this season: the weekly totals added up (a week counts in the month most of it falls in), per game
    var wk = (H.box && H.box.wk) || {}, weeks = Object.keys(wk).map(Number).filter(function (w) { return wk[w][p.id]; });
    if (weeks.length) {
      var open = H.box.opener ? new Date(H.box.opener + "T12:00:00Z") : null, mon = {}, order = [];
      weeks.forEach(function (w) {
        var mid = open ? new Date(open.getTime() + ((w - 1) * 7 + 3) * 864e5) : null, k = mid ? mid.toISOString().slice(0, 7) : "all";
        if (!mon[k]) { mon[k] = wk[w][p.id].map(function () { return 0; }); order.push(k); }
        wk[w][p.id].forEach(function (x, i) { mon[k][i] += +x || 0; });
      });
      order.sort().reverse();
      var mLabel = function (k) { return k === "all" ? "This season" : new Date(k + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "long", timeZone: "UTC" }); };
      html += '<h4 class="card-sec">By month</h4><div class="scroll"><table class="t"><thead><tr><th>Month</th><th>G</th><th>MIN</th><th>PTS</th><th>REB</th><th>AST</th><th>STL</th><th>BLK</th><th>TOV</th><th>FG%</th><th>3PM-A</th><th>3P%</th><th>FT%</th></tr></thead><tbody>' +
        order.map(function (k) {
          var t = mon[k], g = t[0] || 1, pg = function (i) { return f1(t[i] / g); };
          return "<tr><td>" + mLabel(k) + "</td><td>" + t[0] + "</td><td>" + pg(1) + "</td><td><b>" + pg(7) + "</b></td><td>" + pg(8) + "</td><td>" + pg(10) + "</td><td>" + pg(11) + "</td><td>" + pg(12) + "</td><td>" + pg(13) +
            "</td><td>" + pc(t[2], t[3]) + "</td><td>" + pg(6) + "-" + pg(15) + "</td><td>" + pc(t[6], t[15]) + "</td><td>" + pc(t[4], t[5]) + "</td></tr>";
        }).join("") + "</tbody></table></div><p class=\"note\">Per game. Each week counts in the month most of it falls in.</p>";
    }
    var r = H.adv ? p.adv : null;
    if (r && r.s) html += '<div class="kv">' + kv(r.s.ts != null ? (r.s.ts * 100).toFixed(1) + "%" : "—", "True shooting") + kv(r.s.usg != null ? f1(r.s.usg) + "%" : "—", "Usage") + kv(f1(r.s.pts100), "Points per 100") + (r.s.ortg ? kv(f0(r.s.ortg) + " / " + f0(r.s.drtg), "Off / def rating") : "") + "</div>";
    return html + '<p class="note">From ESPN box scores, updated daily. Skills has the advanced numbers and how they rank.</p>';
  }
  // Two-way and 10-day deals don't count against the cap, so the hub carries them at no salary; the card says what they are
  function twoWayNote(p) {
    var fx = (H.fixes && H.fixes.nonCap && H.fixes.nonCap[p.id]) || {}, ten = fx.kind === "10-day";
    var minS = (H.minScale && H.minScale[0]) || 1357762;
    return '<div class="kv">' + kv(ten ? "10-day" : "Two-way", "Contract") + kv(money(ten ? minS * 10 / 174 : minS / 2), ten ? "For the 10 days" : "Salary this season") + kv("No", "Counts against the cap") + "</div>" +
      '<p class="tldr">' + (ten ? "A 10-day contract: ten days at his minimum, then the team keeps him on another or lets him go." :
        "A two-way contract: he can play up to 50 regular-season games for the " + esc(team(p.t).short) + " and spends the rest with its G League team. It pays half the rookie minimum and doesn't count against the cap or the tax, so it has no trade value until he's converted to a standard deal, which needs an open roster spot.") +
      (fx.note ? " " + esc(fx.note) + "." : "") + "</p>";
  }
  function closeCard() { if (card.open) card.close(); }
  function saveAdj() { save("adj", H.adj); }
  card.addEventListener("change", function (e) {
    var a = e.target.closest("[data-adj]");
    if (!a) return;
    H.setAdj(a.dataset.adj, +a.value); saveAdj();
    var keep = cardTab; openCard(a.dataset.adj); cardTab = keep; render();
  });
  card.addEventListener("click", function (e) {
    if (e.target === card || e.target.closest("[data-close]")) { closeCard(); return; }
    var tb = e.target.closest("[data-ctab]");
    if (tb) {
      cardTab = tb.dataset.ctab;
      card.querySelectorAll("[data-ctab]").forEach(function (b) { b.setAttribute("aria-selected", b === tb); });
      card.querySelectorAll("[data-pane]").forEach(function (x) { x.hidden = x.dataset.pane !== cardTab; });
      return;
    }
    var add = e.target.closest("[data-add]");
    if (add) {
      var tr = tradeState(), p = H.W.P[add.dataset.id];
      var side = tr.sides.indexOf(p.t);
      if (side < 0) {
        side = tr.sides.findIndex(function (c) { return !c; });
        if (side < 0) side = tr.sides.length < 5 ? tr.sides.length : 0;
        tr.assets = tr.assets.filter(function (a) { return a.from !== side; });
        tr.sides[side] = p.t;
      }
      if (!tr.assets.some(function (a) { return a.id === p.id; })) tr.assets.push({ kind: "p", id: p.id, from: side, to: -1 });
      closeCard();
      location.hash = tradeHash(tr);
    }
  });


  // ---------- lineups ----------
  // Five-man units, trios and duos and on/off, all from pbpstats' possessions this season (tools/nba_lineups.py).
  // Ratings are points per 100 possessions; net color runs red to green from -20 to +20.
  function netColor(v) { return v == null ? "transparent" : xl(Math.max(0, Math.min(99, 50 + v * 2.5))); }
  function netCell(v, cls) { return '<td class="hc' + (cls ? " " + cls : "") + '" style="background:' + netColor(v) + '">' + (v == null ? "—" : (v > 0 ? "+" : "") + f1(v)) + "</td>"; }
  function luP(nid) { return H.luIds && H.W.P[H.luIds[nid]]; }
  function luLast(nid) { var p = luP(nid), n = p ? p.n : (H.lu.names[nid] || "?"); return n.split(" ").slice(1).join(" ") || n; }
  function luFaces(ids, size) {
    return '<span class="lu">' + ids.map(function (nid) {
      var p = luP(nid), f = p ? face(p, size || 24) : window.DSFaces.html({ sport: "nba", name: H.lu.names[nid] || "?", size: size || 24 });
      return '<span class="lup"' + (p ? ' data-p="' + esc(p.id) + '"' : "") + ' title="' + esc(p ? p.n : H.lu.names[nid] || "") + '">' + f + '<span class="lun">' + esc(luLast(nid)) + "</span></span>";
    }).join("") + '<span class="lunames">' + ids.map(function (nid) { return esc(luLast(nid)); }).join(", ") + "</span></span>";
  }
  function rate(pts, poss) { return poss ? 100 * pts / poss : null; }
  function luRows(kind, code) {
    var out = [];
    Object.keys(H.luTeams).forEach(function (c) {
      if (code && c !== code) return;
      var t = H.luTeams[c];
      if (kind === "5") t.l5.forEach(function (u) { out.push({ c: c, ids: u[0], min: u[1], op: u[2], dp: u[3], o: rate(u[4], u[2]), d: rate(u[5], u[3]), f3: u[6], rim: u[7] }); });
      else (kind === "3" ? t.l3 : t.l2).forEach(function (u) { out.push({ c: c, ids: u[0], min: u[1], op: u[2], dp: u[3], o: rate(u[4], u[2]), d: rate(u[5], u[3]) }); });
    });
    out.forEach(function (x) { x.poss = x.op + x.dp; x.net = x.o != null && x.d != null ? x.o - x.d : null; });
    return out;
  }
  function ooRows(code) {
    var out = [];
    Object.keys(H.luTeams).forEach(function (c) {
      if (code && c !== code) return;
      var t = H.luTeams[c];
      Object.keys(t.onoff).forEach(function (nid) {
        var v = t.onoff[nid], on = v[2] != null && v[3] != null ? v[2] - v[3] : null, off = v[4] != null && v[5] != null ? v[4] - v[5] : null;
        out.push({ c: c, nid: nid, min: v[0], poss: v[1], oOn: v[2], dOn: v[3], oOff: v[4], dOff: v[5], on: on, off: off, diff: on != null && off != null ? on - off : null, possOff: v[6] });
      });
    });
    return out;
  }
  // ----- lineup modules -----
  function luFace(nid, size) {
    var p = luP(nid);
    return p ? face(p, size) : window.DSFaces.html({ sport: "nba", name: H.lu.names[nid] || "?", size: size });
  }
  function signedNet(v) { return v == null ? "—" : (v > 0 ? "+" : "") + f1(v); }
  function netCls(v) { return v == null ? "" : v >= 0 ? "pos" : "neg"; }
  // a five-man unit as a card: team color, five faces with names, net rating up top
  function unitCard(x) {
    var t = team(x.c);
    return '<article class="ucard" style="--tc:' + esc(t.color) + '"><header>' + logo(x.c, 34) + "<span>" + esc(t.short) + '</span><b class="unet ' + netCls(x.net) + '">' + signedNet(x.net) + "</b></header>" +
      '<div class="ufive">' + x.ids.map(function (nid) {
        var p = luP(nid);
        return '<span class="uman"' + (p ? ' data-p="' + esc(p.id) + '"' : "") + ">" + luFace(nid, 46) + "<small>" + esc(luLast(nid)) + "</small></span>";
      }).join("") + "</div>" +
      '<footer><span><b>' + f1(x.o) + "</b> off</span><span><b>" + f1(x.d) + "</b> def</span><span><b>" + f0(x.min) + "</b> min</span><span><b>" + x.poss + "</b> poss</span></footer></article>";
  }
  function duoCard(x) {
    var t = team(x.c);
    return '<article class="dcard" style="--tc:' + esc(t.color) + '"><span class="dfaces">' + x.ids.map(function (nid) { var p = luP(nid); return "<span" + (p ? ' data-p="' + esc(p.id) + '"' : "") + ">" + luFace(nid, 40) + "</span>"; }).join("") + '</span><span class="dwho"><b>' + x.ids.map(function (nid) { return esc(luLast(nid)); }).join(" + ") + "</b><small>" + logo(x.c, 14) + " " + f0(x.min) + " min together</small></span><b class=\"unet " + netCls(x.net) + '">' + signedNet(x.net) + "</b></article>";
  }
  // a ranked row: faces, names, and a net bar out from zero
  var NET_SPAN = 40;
  function netBar(v) {
    var w = v == null ? 0 : Math.min(1, Math.abs(v) / NET_SPAN) * 50;
    return '<span class="nbar"><i class="z"></i><i class="b ' + netCls(v) + '" style="' + (v >= 0 ? "left:50%" : "right:50%") + ";width:" + w.toFixed(1) + '%"></i></span><b class="nval ' + netCls(v) + '">' + signedNet(v) + "</b>";
  }
  function lineRow(x, rank, showTeam) {
    return '<li class="lrow' + (rank ? "" : " nork") + '">' + (rank ? '<span class="lrk">' + rank + "</span>" : "") + '<span class="lwho">' + (showTeam ? logo(x.c, 18) : "") + '<span class="fstack">' + x.ids.map(function (nid) { var p = luP(nid); return "<span" + (p ? ' data-p="' + esc(p.id) + '"' : "") + ' title="' + esc(p ? p.n : H.lu.names[nid] || "") + '">' + luFace(nid, 30) + "</span>"; }).join("") + '</span><span class="lnames">' + x.ids.map(function (nid) { return esc(luLast(nid)); }).join(", ") + "</span></span>" +
      '<span class="lbar">' + netBar(x.net) + '</span><span class="lmeta">' + f1(x.o) + " / " + f1(x.d) + "<small>" + f0(x.min) + " min, " + x.poss + " poss</small></span></li>";
  }
  // on/off as a dumbbell: hollow dot with him off, filled dot with him on
  var DB = 30;
  function dbX(v) { return (Math.max(-DB, Math.min(DB, v)) + DB) / (2 * DB) * 100; }
  function dumbbell(list, showTeam) {
    var html = '<div class="dbell"><div class="dbaxis"><span></span><span class="dbscale"><i style="left:' + dbX(-20) + '%">-20</i><i style="left:' + dbX(-10) + '%">-10</i><i style="left:50%">0</i><i style="left:' + dbX(10) + '%">+10</i><i style="left:' + dbX(20) + '%">+20</i></span><span>On/off</span></div>';
    list.forEach(function (x) {
      var p = luP(x.nid), a = dbX(x.off), b = dbX(x.on), lo = Math.min(a, b), hi = Math.max(a, b);
      html += '<div class="dbrow"><span class="dbwho"' + (p ? ' data-p="' + esc(p.id) + '"' : "") + ">" + (showTeam ? logo(x.c, 16) : "") + luFace(x.nid, 26) + '<span class="nm"><span class="full">' + esc(p ? p.n : H.lu.names[x.nid]) + '</span><span class="short">' + esc(shortName(p ? p.n : H.lu.names[x.nid])) + '</span></span></span><span class="dbplot"><i class="z"></i><i class="ln ' + netCls(x.diff) + '" style="left:' + lo.toFixed(1) + "%;width:" + (hi - lo).toFixed(1) + '%"></i><i class="off" style="left:' + a.toFixed(1) + '%" title="Off: ' + signedNet(x.off) + '"></i><i class="on ' + netCls(x.diff) + '" style="left:' + b.toFixed(1) + '%" title="On: ' + signedNet(x.on) + '"></i></span><b class="dbd ' + netCls(x.diff) + '">' + signedNet(x.diff) + "</b></div>";
    });
    return html + '<p class="dbkey"><span class="k off"></span>Team net rating with him off <span class="k on"></span>with him on (per 100 possessions)</p></div>';
  }
  // two-man chemistry: every pair of a team's top players, net rating together
  function duoGrid(code, minP) {
    var t = H.luTeams[code], oo = ooRows(code).sort(function (a, b) { return b.min - a.min; }).slice(0, 9), ids = oo.map(function (x) { return x.nid; }), pair = {};
    t.l2.forEach(function (u) { pair[u[0].slice().sort().join("|")] = u; });
    var head = "<th></th>" + ids.map(function (nid) { var p = luP(nid); return '<th class="dgf"' + (p ? ' data-p="' + esc(p.id) + '"' : "") + ' title="' + esc(p ? p.n : "") + '">' + luFace(nid, 28) + "</th>"; }).join("");
    var body = ids.map(function (r, i) {
      var p = luP(r);
      return '<tr><th class="dgn"' + (p ? ' data-p="' + esc(p.id) + '"' : "") + ">" + luFace(r, 26) + '<span class="dgl">' + esc(luLast(r)) + "</span></th>" + ids.map(function (c, j) {
        if (i === j) { var me = oo[i]; return '<td class="dgself" title="' + esc(luLast(r)) + ' on the floor">' + signedNet(me.on) + "</td>"; }
        var u = pair[[r, c].sort().join("|")];
        if (!u || u[2] + u[3] < minP) return '<td class="dgnone"></td>';
        var net = rate(u[4], u[2]) - rate(u[5], u[3]);
        return '<td style="background:' + netColor(net) + '" title="' + esc(luLast(r) + " + " + luLast(c)) + ": " + signedNet(net) + " in " + u[1] + ' min">' + Math.round(net) + "</td>";
      }).join("") + "</tr>";
    }).join("");
    return '<div class="dgrid scroll"><table><thead><tr>' + head + "</tr></thead><tbody>" + body + "</tbody></table></div><p class=\"note\">Net rating per 100 possessions with both on the floor; the diagonal is each player on his own. Blank: under " + minP + " possessions together.</p>";
  }
  function luSection(title, sub, body, more) {
    return '<section class="lusec"><div class="lusec-h"><h3>' + esc(title) + "</h3>" + (sub ? "<small>" + sub + "</small>" : "") + (more || "") + "</div>" + body + "</section>";
  }

  // ---------- award races: odds from nba/data/awards.json (tools/nba_awards.mjs, model in lib/awards.js) ----------
  var AW = null, AWBY = null;
  function awKey(n) { return String(n || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").replace(/[^a-z]/g, ""); }
  function awPct(x) { return x >= 0.995 ? ">99%" : x < 0.005 ? "<1%" : Math.round(x * 100) + "%"; }
  function awWho(x) {
    if (!AWBY) { AWBY = {}; Object.keys(H.W.P).forEach(function (id) { var p = H.W.P[id]; if (p && p.n && !p.fill) AWBY[awKey(p.n)] = p; }); }
    var p = AWBY[awKey(x.n)];
    return p ? pname(p, 28) : '<span class="pl static"><span class="nm">' + esc(x.n) + "</span></span>";
  }
  function awLine(x, kind) {
    var b = kind === "dpoy" || kind === "alldef" ? [x.bpg.toFixed(1) + " blk", x.spg.toFixed(1) + " stl", x.rpg.toFixed(1) + " reb"] : [x.ppg.toFixed(1) + " pts", x.rpg.toFixed(1) + " reb", x.apg.toFixed(1) + " ast"];
    return b.join(" · ") + " · " + x.gp + " of " + x.tg + " games";
  }
  function awGames(x, big) {
    if (!big) return "";
    if (x.canMiss < 0) return '<span class="pill warn">Out of the 65-game race</span>';
    return x.canMiss <= 4 ? '<span class="pill warn">Can miss ' + x.canMiss + " more</span>" : "";
  }
  function awRows(list, kind, big, n, extra) {
    var max = Math.max.apply(null, list.slice(0, n).map(function (x) { return x.p; }).concat([0.01]));
    return '<ol class="aw-list">' + list.slice(0, n).map(function (x) {
      return '<li><span class="aw-who">' + awWho(x) + "<small>" + esc(team(x.t) ? team(x.t).short || x.t : x.t) + " · " + esc(awLine(x, kind)) + (extra ? extra(x) : "") + "</small>" + awGames(x, big) + '</span><span class="aw-bar"><i style="width:' + Math.max(2, x.p / max * 100).toFixed(0) + '%;background:' + esc(team(x.t) ? team(x.t).color || "" : "") + '"></i>' + (x.mk != null ? '<u title="Kalshi\'s price" style="left:' + Math.min(100, x.mk / max * 100).toFixed(0) + '%"></u>' : "") + '</span><b class="aw-p">' + awPct(x.p) + (x.mk !== undefined ? '<small title="Kalshi\'s price">Kalshi ' + (x.mk == null ? "—" : awPct(x.mk)) + "</small>" : "") + "</b></li>";
    }).join("") + "</ol>";
  }
  function awTeam(list, n) {
    return '<ol class="aw-list aw-team">' + list.slice(0, n).map(function (x) { return '<li><span class="aw-who">' + awWho(x) + "<small>" + esc(team(x.t) ? team(x.t).short || x.t : x.t) + (x.first != null ? " · first team " + awPct(x.first) : "") + "</small>" + awGames(x, x.first != null) + '</span><b class="aw-p">' + awPct(x.p) + "</b></li>"; }).join("") + "</ol>";
  }
  function awSub(k, text) {
    var u = AW.market && AW.market.urls && AW.market.urls[k];
    return (text ? text + (u ? ". " : "") : "") + (u ? 'The model\'s odds; <a href="' + esc(u) + '" target="_blank" rel="noopener">Kalshi\'s price</a> is below each number and the tick on the bar' : "");
  }
  function awWeights() {
    var W = AW.weights || {}, F = AW.fits || {}, nm = { value: "value", box: "box", win: "team", def: "defense", stocks: "stocks", mpg: "minutes", dbox: "gain in box score", dvalue: "gain in value" };
    var one = function (k, label, extra) { var w = W[k]; if (!w) return ""; return "<b>" + label + "</b>: " + Object.keys(w).map(function (f) { return Math.round(w[f] * 100) + "% " + nm[f]; }).join(", ") + (F[k] && F[k].weights ? " (fitted to Kalshi)" : "") + (extra || "") + ". "; };
    return one("mvp", "MVP") + one("allnba", "All-NBA", ", top 15") + one("dpoy", "Defensive Player", "; All-Defense is the top 10") + one("roy", "Rookie of the Year", "; All-Rookie is the top 10") + one("smoy", "Sixth Man", ", among players with more games off the bench than started") + one("mip", "Most Improved", ", among players 29 or younger who played 20+ games and 10+ minutes (and under 22 points) last season") +
      (Object.keys(F).some(function (k) { return F[k].weights; }) ? "Where Kalshi has a race with real money on it, the weights are refit to its prices each day: the combination that best matches the market counts 70%, the original weights 30%. Dynasty Mode votes with these same weights." : "");
  }
  // ---------- All-Star (AW.allstar: tools/nba_awards.mjs from data/allstar.json's fan returns and, once they're named, the
  // real rosters). Before the picks: the projected five starters and seven reserves in each conference, with each one's
  // chance, the next three on the bubble, and the hub's own picks that the vote looks set to pass over. After: the real
  // rosters, marked against the hub's twelve, and the hub's snubs.
  function asSection() {
    var A = AW.allstar; if (!A || !A.east || !A.west) return "";
    var D = A.dates || {}, S = A.selected || null, today = H.asOf || new Date().toISOString().slice(0, 10);
    var votes = function (v) { return v >= 1e6 ? (v / 1e6).toFixed(2) + "M" : Math.round(v / 1e3) + "K"; };
    var sub = function (x) {
      var bits = [esc(team(x.t) ? team(x.t).short || x.t : x.t || "")];
      if (x.ppg !== undefined && x.ppg !== "") bits.push(x.ppg + " pts, " + x.rpg + " reb, " + x.apg + " ast");
      if (x.fan) bits.push("No. " + x.fan[0] + " in fan votes (" + votes(x.fan[1]) + ")");
      if (x.gp != null && x.tg - x.gp >= 6) bits.push(x.gp + " of " + x.tg + " games");
      return bits.filter(Boolean).join(" · ");
    };
    // the exceptions only: a projected (or named) All-Star the hub wouldn't pick, and a hub pick left on the bubble
    var mark = function (x, inList) { return inList && !x.hub ? '<span class="as-hub no" title="Not in the hub\'s own twelve for this conference (the best All-NBA scores, no fan vote)">Not a hub pick</span>'
      : !inList && x.hub ? '<span class="as-hub" title="In the hub\'s own twelve for this conference (the best All-NBA scores, no fan vote)">Hub pick</span>' : "<span></span>"; };
    var row = function (x, big, inList) { return "<li><span class=\"aw-who\">" + awWho(x) + "<small>" + sub(x) + "</small></span>" + mark(x, inList) + '<span class="aw-p">' + big + "</span></li>"; };
    var list = function (h, xs, big, out) { return xs.length ? '<h4 class="as-h">' + h + '</h4><ol class="aw-list as-list">' + xs.map(function (x) { return row(x, big(x), !out); }).join("") + "</ol>" : ""; };
    var named = function (conf, part) { return S && S[part] && S[part][conf] && S[part][conf].length ? S[part][conf] : null; };
    var col = function (conf, label) {
      var rows = A[conf] || [], by = {}; rows.forEach(function (x) { by[awKey(x.n)] = x; });
      var find = function (n) { return by[awKey(n)] || { n: n, t: "" }; };
      var st = named(conf, "starters"), rs = named(conf, "reserves"), html = "", snubs;
      if (st) {
        var picked = st.concat(rs || [], (S.replacements && S.replacements[conf]) || []).map(awKey);
        html += list("Starters", st.map(find), function () { return "Start"; });
        var left = rows.filter(function (x) { return picked.indexOf(awKey(x.n)) < 0; }).sort(function (a, b) { return b.as - a.as; });
        html += rs ? list("Reserves", rs.map(find), function () { return "In"; }) : list("Projected reserves", left.slice(0, 7), function (x) { return awPct(x.as) + "<small>to make it</small>"; });
        if (!rs) snubs = rows.filter(function (x) { return x.hub && picked.indexOf(awKey(x.n)) < 0 && left.slice(0, 7).indexOf(x) < 0; });
        if (rs) snubs = rows.filter(function (x) { return x.hub && picked.indexOf(awKey(x.n)) < 0; });
      } else {
        var five = rows.slice().sort(function (a, b) { return b.start - a.start; }).slice(0, 5);
        var rest = rows.filter(function (x) { return five.indexOf(x) < 0; }).sort(function (a, b) { return b.as - a.as; });
        html += list("Projected starters", five, function (x) { return awPct(x.start) + "<small>to start</small>"; });
        html += list("Projected reserves", rest.slice(0, 7), function (x) { return awPct(x.as) + "<small>to make it</small>"; });
        html += list("On the bubble", rest.slice(7, 10), function (x) { return awPct(x.as) + "<small>to make it</small>"; }, true);
        var twelve = five.concat(rest.slice(0, 7));
        snubs = rows.filter(function (x) { return x.hub && twelve.indexOf(x) < 0; });
      }
      var sn = snubs.length ? '<p class="as-snub"><b>' + (st && rs ? "The hub's snubs" : "Hub picks the vote may pass over") + "</b>: " + snubs.map(function (x) { return esc(x.n) + (st && rs ? "" : " (" + awPct(x.as) + ")"); }).join(", ") + "</p>" : "";
      return '<div class="as-col"><h3 class="as-conf">' + label + "</h3>" + html + sn + "</div>";
    };
    var status = S && named("east", "reserves") ? "The rosters are set: starters named " + fmtShort(D.starters) + ", reserves " + fmtShort(D.reserves) + "."
      : S && named("east", "starters") ? "Starters named " + fmtShort(D.starters) + ". The coaches' seven reserves a conference come " + fmtShort(D.reserves) + "."
      : "Fan returns from " + fmtShort(A.returns) + (D.nextReturns && D.nextReturns >= today ? " (the next update is " + fmtShort(D.nextReturns) + ")" : "") + ". Fans vote through " + fmtShort(D.votingEnds) + "; starters are named " + fmtShort(D.starters) + " and reserves " + fmtShort(D.reserves) + ".";
    var how = '<p class="note">Five starters a conference: each player is ranked in the fan vote (half the weight), the players\' vote and the media\'s (a quarter each), and the best average rank starts. Fans are the latest returns; players and media are read from the hub\'s All-NBA score (impact, the stat line and winning). The coaches\' seven reserves are the best All-NBA scores left. ' + (3000).toLocaleString() + " simulated votes give each chance. Hub picks are the top twelve All-NBA scores in each conference, with no fan vote.</p>";
    return luSection("All-Star, " + esc(A.city || "Phoenix") + ", " + fmtShort(A.game || "2027-02-21"), status, '<div class="aw-two as-two">' + col("east", "East") + col("west", "West") + "</div>" + how);
  }
  function awardsPage() {
    var head = '<h2 class="sec">Award races</h2>';
    if (!AW) { view.innerHTML = head + '<p class="loading">Loading the award races…</p>'; get("data/awards.json", true).then(function (d) { AW = d || { none: 1 }; if (state.route === "awards") render(); }); return; }
    if (AW.none || !AW.mvp) { view.innerHTML = head + '<p class="lede">The award odds haven\'t loaded. They rebuild with the ratings twice a day; try again in a bit.</p>'; return; }
    var html = head + '<p class="lede">Each award\'s odds, from ' + AW.sims.toLocaleString() + " simulated finishes to the season, " + AW.games + " games in. Stats are this season's per game; the model weighs impact, the box score and team success the way voters do, and the 65-game rule for MVP, Defensive Player, Most Improved, All-NBA and All-Defense (Rookie of the Year, Sixth Man and All-Rookie have none). Dynasty Mode votes with the same model." + (AW.market ? " Where Kalshi has a market, its price (what traders put each player's chance at) sits under the model's number." : "") + "</p>";
    // the favorite in each race, up top
    var fav = function (k, label) { var x = (AW[k] || [])[0]; if (!x) return null; var p = (awWho(x), AWBY[awKey(x.n)]), tm = team(x.t) || {};
      return { k: label, img: p ? face(p, 44) : "", name: x.n, sub: esc(tm.short || x.t) + (x.mk != null ? " · Kalshi " + awPct(x.mk) : ""), big: awPct(x.p), color: tm.color, p: p ? p.id : null }; };
    html += spot([fav("mvp", "MVP favorite"), fav("roy", "Rookie of the Year"), fav("dpoy", "Defensive Player"), fav("smoy", "Sixth Man"), fav("mip", "Most Improved")]);
    // All-Star up top until the game is played, at the bottom after
    var asOn = AW.allstar && (H.asOf || "") <= (AW.allstar.game || "");
    if (asOn) html += asSection();
    html += luSection("Most Valuable Player", awSub("mvp", ""), awRows(AW.mvp, "mvp", true, 8, function (x) { return " · team on pace for " + x.win + " wins"; }));
    html += luSection("Rookie of the Year", awSub("roy", ""), awRows(AW.roy, "roy", false, 6));
    html += luSection("Defensive Player of the Year", awSub("dpoy", ""), awRows(AW.dpoy, "dpoy", true, 6));
    html += luSection("Sixth Man of the Year", awSub("smoy", "More games off the bench than started"), awRows(AW.smoy, "smoy", false, 6, function (x) { return x.gs != null ? " · " + x.gs + " starts" : ""; }));
    html += luSection("Most Improved Player", awSub("mip", ""), awRows(AW.mip, "mip", true, 6, function (x) { return x.was != null ? " · " + x.was.toFixed(1) + " pts last season" : ""; }));
    html += luSection("All-NBA", "Chance to make any of the three teams (15 players, no positions)", awTeam(AW.allnba, 20));
    html += '<div class="aw-two">' + luSection("All-Defense", "Two teams of five", awTeam(AW.alldef, 12)) + luSection("All-Rookie", "Two teams of five", awTeam(AW.allrookie, 12)) + "</div>";
    if (!asOn) html += asSection();
    html += '<details class="panel"><summary><h3 style="display:inline">How the odds work</h3></summary><p class="note">Every award is a weighted score of a few parts, each measured against the league\'s rotation players: <b>value</b> (offensive plus defensive impact per 100 possessions above replacement, times minutes), <b>box</b> (points + .45 rebounds + .8 assists + 1.3 steals and blocks), <b>defense</b> (defensive impact times minutes), <b>stocks</b> (steals, blocks and a little rebounding) and <b>team</b> (projected winning percentage). Value, box and defense are discounted for missed games.</p><p class="note">' + awWeights() + '</p><p class="note">Each simulated finish plays out every player\'s remaining games (at his rate of playing so far, a little lower if he\'s out now), lets each score drift with the share of the season left and adds a little voter disagreement. Under the 65-game rule, a player who has already missed 18 games is out of the MVP, Defensive Player, Most Improved, All-NBA and All-Defense races. Impact comes from the hub\'s ratings; per-game stats, starts and injuries from ESPN box scores; rookies from Draft Lab\'s pool. Updated ' + esc(AW.updated.replace("T", " ").replace("Z", " UTC")) + ".</p>" + (AW.market ? '<p class="note">Market prices are Kalshi\'s public prediction markets: the midpoint of the bid and ask (the last trade when no one is selling), in cents, which reads as a percent chance. A player the market lists but the model doesn\'t rank shows up when his price is 3% or better; a dash means the market has no contract on him. Pulled ' + esc(AW.market.updated.replace("T", " ").replace("Z", " UTC")) + ".</p>" : "") + "</details>";
    view.innerHTML = html;
  }
  function lineupsPage() {
    if (!H.lu) { view.innerHTML = '<h2 class="sec">Lineups</h2><p class="lede">Lineups haven\'t loaded. They rebuild daily; try again in a bit.</p>'; return; }
    var q = state.q, tm = H.luTeams[q.t] ? q.t : "", list = { "5": 1, "3": 1, "2": 1, oo: 1 }[q.list] ? q.list : "", minP = +q.min || 150;
    var link = function (extra) { return href("lineups", Object.assign({}, q, { pg: null }, extra)); };
    var html = '<h2 class="sec">Lineups</h2><p class="lede">Which units work, which pairs click and who swings his team most, per 100 possessions this season.</p>';
    html += '<div class="luctl"><label>Team<select data-q="t"><option value="">The whole league</option>' + H.codes.slice().sort(function (a, b) { return team(a).name.localeCompare(team(b).name); }).map(function (c) { return '<option value="' + c + '"' + (c === tm ? " selected" : "") + ">" + esc(team(c).name) + "</option>"; }).join("") + "</select></label>" +
      '<div class="chips" role="group" aria-label="Possession floor"><span>At least</span>' + [100, 150, 250, 400].map(function (v) { return '<a href="' + link({ min: v === 150 ? null : v }) + '"' + (v === minP ? ' aria-current="true"' : "") + ">" + v + "</a>"; }).join("") + "<span>possessions</span></div></div>";
    // One short tab row on every lineups view, so it fits a phone on one line
    var tabs = [["", "Overview"], ["5", "Five-man"], ["3", "Trios"], ["2", "Duos"], ["oo", "On/off"]];
    html += '<div class="seg luseg">' + tabs.map(function (x) { return '<a href="' + link({ list: x[0] || null, sort: null }) + '"' + ((list || "") === x[0] ? ' aria-current="page"' : "") + ">" + x[1] + "</a>"; }).join("") + "</div>";
    if (list) { html += fullList(list, tm, minP, q, link); view.innerHTML = html; return; }
    if (tm) { html += teamLab(tm, minP, link); view.innerHTML = html; return; }
    var units = luRows("5", "").filter(function (x) { return x.poss >= minP; });
    var best = units.slice().sort(function (a, b) { return b.net - a.net; }), duos = luRows("2", "").filter(function (x) { return x.poss >= minP * 3; }).sort(function (a, b) { return b.net - a.net; });
    var oo = ooRows("").filter(function (x) { return x.poss >= minP * 2 && x.possOff >= 100 && x.diff != null; }).sort(function (a, b) { return b.diff - a.diff; });
    var see = function (k, n) { return '<a class="more" href="' + link({ list: k }) + '">All ' + n + "</a>"; };
    html += luSection("The best five-man units", units.length + " units with " + minP + "+ possessions", '<div class="ucards">' + best.slice(0, 6).map(unitCard).join("") + "</div>", see("5", units.length));
    html += luSection("Biggest on/off swings", "Players with " + minP * 2 + "+ possessions on the floor", dumbbell(oo.slice(0, 12), true), see("oo", oo.length));
    html += luSection("Best duos", minP * 3 + "+ possessions together", '<div class="dcards">' + duos.slice(0, 8).map(duoCard).join("") + "</div>", see("2", duos.length));
    html += luSection("The worst five-man units", "", '<div class="ucards">' + best.slice(-3).reverse().map(unitCard).join("") + "</div>");
    html += '<p class="note">Updated ' + esc(H.lu.updated.replace("T", " ").replace("Z", " UTC")) + ". Off is every lineup a player isn't in, so on/off flatters starters on deep teams. How it works has the details.</p>";
    view.innerHTML = html;
  }
  function fullList(kind, tm, minP, q, link) {
    var names = { "5": "Five-man units", "3": "Trios", "2": "Duos", oo: "On/off" };
    var html = "";
    var worst = q.sort === "worst", floor = kind === "5" ? minP : kind === "oo" ? minP * 2 : kind === "3" ? minP * 2 : minP * 3;
    var rows, pages, pg, start, body;
    if (kind === "oo") {
      rows = ooRows(tm).filter(function (x) { return x.poss >= floor && x.possOff >= 50 && x.diff != null; }).sort(function (a, b) { return worst ? a.diff - b.diff : b.diff - a.diff; });
    } else {
      rows = luRows(kind, tm).filter(function (x) { return x.poss >= floor; }).sort(function (a, b) { return worst ? a.net - b.net : b.net - a.net; });
    }
    pages = Math.max(1, Math.ceil(rows.length / PER)); pg = Math.min(pages, Math.max(1, +q.pg || 1)); start = (pg - 1) * PER;
    var page = rows.slice(start, start + PER);
    body = kind === "oo" ? dumbbell(page, !tm) : '<ol class="lrows">' + page.map(function (x, k) { return lineRow(x, start + k + 1, !tm); }).join("") + "</ol>";
    html += luSection((worst ? "Worst " : "Best ") + names[kind].toLowerCase(), rows.length + " with " + floor + "+ possessions" + (tm ? ", " + esc(team(tm).short) : ""),
      rows.length ? body : '<p class="note">Nothing that size yet. Lower the possession floor.</p>', '<a class="more" href="' + link({ sort: worst ? null : "worst" }) + '">' + (worst ? "Show best" : "Show worst") + "</a>");
    if (pages > 1) html += '<nav class="pager">' + (pg > 1 ? '<a class="btn" href="' + link({ pg: pg - 1 }) + '">Previous</a>' : '<span class="btn off">Previous</span>') + "<span>" + (start + 1) + "-" + Math.min(rows.length, start + PER) + " of " + rows.length + "</span>" + (pg < pages ? '<a class="btn" href="' + link({ pg: pg + 1 }) + '">Next</a>' : '<span class="btn off">Next</span>') + "</nav>";
    return html;
  }
  function teamLab(code, minP, link) {
    var t = H.luTeams[code], tt = team(code), tot = t.tot, net = rate(tot[3], tot[1]) - rate(tot[4], tot[2]);
    var units = luRows("5", code), used = units.slice().sort(function (a, b) { return b.min - a.min; }), top = used[0];
    var good = units.filter(function (x) { return x.poss >= minP; }).sort(function (a, b) { return b.net - a.net; })[0];
    var oo = ooRows(code).filter(function (x) { return x.min >= 40 && x.diff != null; }).sort(function (a, b) { return b.diff - a.diff; });
    var html = '<div class="lab" style="--tc:' + esc(tt.color) + '"><div class="lab-h">' + '<span class="tlogo">' + logo(code, 43) + '</span><div><small>Lineup lab</small><b>' + esc(tt.name) + '</b></div><div class="lab-k"><span><b class="' + netCls(net) + '">' + signedNet(net) + "</b>Team net</span>" +
      (top ? "<span><b class=\"" + netCls(top.net) + '">' + signedNet(top.net) + "</b>Most-used five (" + f0(top.min) + " min)</span>" : "") + (good ? "<span><b class=\"" + netCls(good.net) + '">' + signedNet(good.net) + "</b>Best five, " + minP + "+ poss</span>" : "") + "</div></div></div>";
    html += luSection("Most-used lineups", "Five-man units by minutes", '<ol class="lrows">' + used.slice(0, 10).map(function (x) { return lineRow(x, 0, false); }).join("") + "</ol>", '<a class="more" href="' + link({ list: "5" }) + '">All ' + units.length + "</a>");
    html += luSection("Two-man chemistry", "", duoGrid(code, Math.round(minP / 2)));
    html += luSection("On/off", "Everyone with 40+ minutes", dumbbell(oo, false));
    return html;
  }
  function teamLineups(code) {
    if (!H.lu || !H.luTeams[code]) return "";
    var used = luRows("5", code).sort(function (a, b) { return b.min - a.min; }).slice(0, 5);
    var oo = ooRows(code).filter(function (x) { return x.min >= 60 && x.diff != null; }).sort(function (a, b) { return b.diff - a.diff; });
    return '<div class="lupanels">' + luSection("Most-used lineups", "This season", '<ol class="lrows">' + used.map(function (x) { return lineRow(x, 0, false); }).join("") + "</ol>", '<a class="more" href="' + href("lineups", { t: code }) + '">Lineup lab</a>') +
      luSection("On/off", "Everyone with 60+ minutes", dumbbell(oo, false)) + "</div>";
  }

  // ---------- team style ----------
  // What a team does and what it allows, from every lineup it has played (tools/nba_lineups.py), ranked across the league
  var ORD = function (n) { return n == null ? "—" : ordinal(n); };
  // each number: label, how to show it, and which way is good (1: more is better, -1: less is better, 0: neither)
  var SM = {
    rtg: ["Rating", function (v) { return f1(v); }, 1], efg: ["Effective FG%", function (v) { return pct(v, 1); }, 1], tov: ["Turnovers per 100", function (v) { return f1(v); }, -1],
    orb: ["Offensive rebound %", function (v) { return pct(v, 1); }, 1], ftr: ["Free-throw points per shot", function (v) { return v == null ? "—" : v.toFixed(2); }, 1],
    pace: ["Pace (possessions per 48)", function (v) { return f1(v); }, 0], rate3: ["Share of shots from three", function (v) { return pct(v); }, 0],
    ast: ["Buckets assisted", function (v) { return pct(v); }, 0], unast100: ["Unassisted points per 100", function (v) { return f1(v); }, 0],
    sc100: ["Second-chance points per 100", function (v) { return f1(v); }, 1], pb100: ["Putback points per 100", function (v) { return f1(v); }, 1]
  };
  // league rank where 1 is best for this side (defense flips the direction)
  function bestRank(st, side, k) {
    var r = st[side].rk[k], dir = SM[k][2] * (side === "d" ? -1 : 1);
    return r == null ? null : dir >= 0 ? r : 31 - r;
  }
  function rankPill(r, neutral) {
    if (r == null) return "";
    return '<span class="rpill"' + (neutral ? "" : ' style="background:' + xl((30 - r) / 29 * 99) + '"') + ">" + ORD(r) + "</span>";
  }
  function styleTags(st) {
    var o = st.o, d = st.d, tags = [];
    var or = function (k) { return bestRank(st, "o", k); }, dr = function (k) { return bestRank(st, "d", k); };
    if (or("rtg") <= 5) tags.push(["Elite offense", "g"]); else if (or("rtg") >= 26) tags.push(["Struggling offense", "r"]);
    if (dr("rtg") <= 5) tags.push(["Elite defense", "g"]); else if (dr("rtg") >= 26) tags.push(["Leaky defense", "r"]);
    if (o.rk.pace <= 5) tags.push(["Plays fast", ""]); else if (o.rk.pace >= 26) tags.push(["Slows it down", ""]);
    if (o.rk.rate3 <= 5) tags.push(["Lives behind the arc", ""]); else if (o.rk.rate3 >= 26) tags.push(["Rarely shoots threes", ""]);
    if (o.zrk && o.zrk.rim <= 5) tags.push(["Attacks the rim", ""]);
    if (o.zrk && (o.zrk.lmid <= 4 || o.zrk.smid <= 4)) tags.push(["Mid-range heavy", ""]);
    if (o.rk.ast <= 5) tags.push(["Moves the ball", ""]); else if (o.rk.ast >= 26) tags.push(["Lots of isolation", ""]);
    if (or("orb") <= 5) tags.push(["Crashes the glass", ""]);
    if (dr("tov") <= 5) tags.push(["Forces turnovers", "g"]);
    if (d.zrk && d.zrk.rim >= 26) tags.push(["Walls off the rim", "g"]);
    if (d.rk.rate3 >= 26) tags.push(["Runs shooters off the line", "g"]);
    if (or("tov") >= 27) tags.push(["Careless with the ball", "r"]);
    return tags.slice(0, 6);
  }
  function styleZones(side, st) {
    var zs = {}, lg = H.lu.lgZones || {};
    ["rim", "smid", "lmid", "c3", "a3"].forEach(function (z) { var v = st[side].zones[z]; zs[z] = [v[0], v[1], lg[z] ? lg[z][1] : null]; });
    return zs;
  }
  function styleZoneTable(side, st) {
    var nm = { rim: "At the rim", smid: "Short mid-range", lmid: "Long mid-range", c3: "Corner 3", a3: "Above-the-break 3" }, lg = H.lu.lgZones || {};
    return '<div class="scroll"><table class="t sz"><thead><tr><th>Zone</th><th>Share</th><th title="League rank by share of shots">Rank</th><th>FG%</th><th>NBA</th></tr></thead><tbody>' + ["rim", "smid", "lmid", "c3", "a3"].map(function (z) {
      var v = st[side].zones[z], l = lg[z] || [], dlt = v[1] != null && l[1] != null ? (v[1] - l[1]) * (side === "d" ? -1 : 1) : null;
      return "<tr><td>" + nm[z] + "</td><td>" + pct(v[0]) + '</td><td class="note">' + ORD(st[side].zrk ? st[side].zrk[z] : null) + '</td><td class="' + (dlt == null ? "" : dlt >= 0 ? "pos" : "neg") + '"><b>' + pct(v[1], 1) + "</b></td><td>" + pct(l[1], 1) + "</td></tr>";
    }).join("") + "</tbody></table></div>";
  }
  function stylePage() {
    var code = (state.arg || load("team", "BOS")).toUpperCase();
    if (!H.teams[code]) code = "BOS";
    var t = team(code), lt = H.luTeams && H.luTeams[code], st = lt && lt.style;
    var html = teamHead(code, 0, "style") + teamPicker(code, 0, "style");
    if (!st) { view.innerHTML = html + '<p class="lede">Team style numbers haven\'t loaded. They rebuild daily with the lineups.</p>'; return; }
    var tags = styleTags(st), net = st.o.rtg - st.d.rtg;
    // net rating rank across the league (1st is best)
    var netRk = 1 + Object.keys(H.luTeams).filter(function (c) { var x = H.luTeams[c].style; return x && x.o.rtg - x.d.rtg > net + 1e-9; }).length;
    html += '<div class="sty-hero" style="--tc:' + esc(t.color) + '"><div class="sty-k">' +
      '<div><b>' + f1(st.o.rtg) + "</b><span>Offense</span>" + rankPill(bestRank(st, "o", "rtg")) + "</div>" +
      '<div><b>' + f1(st.d.rtg) + "</b><span>Defense</span>" + rankPill(bestRank(st, "d", "rtg")) + "</div>" +
      '<div><b class="' + (net >= 0 ? "pos" : "neg") + '">' + (net >= 0 ? "+" : "") + f1(net) + "</b><span>Net rating</span>" + rankPill(netRk) + "</div>" +
      '<div><b>' + f1(st.o.pace) + "</b><span>Pace</span>" + rankPill(st.o.rk.pace, true) + "</div></div>" +
      (tags.length ? '<div class="sty-tags">' + tags.map(function (x) { return '<span class="stag ' + x[1] + '">' + esc(x[0]) + "</span>"; }).join("") + "</div>" : "") + "</div>";
    // four factors
    var ff = ["efg", "tov", "orb", "ftr"];
    html += luSection("The four factors", "What wins possessions, on both ends. Ranks: 1st is best.",
      '<div class="ffgrid"><div class="ffh"></div><div class="ffh">Offense</div><div class="ffh">Defense</div>' + ff.map(function (k) {
        var dl = k === "orb" ? "Opponent offensive rebound %" : k === "tov" ? "Turnovers forced per 100" : "Opponent " + SM[k][0].charAt(0).toLowerCase() + SM[k][0].slice(1);
        return '<div class="ffl">' + SM[k][0] + '</div><div class="ffc"><b>' + SM[k][1](st.o[k]) + "</b>" + rankPill(bestRank(st, "o", k)) + '</div><div class="ffc" title="' + esc(dl) + '"><b>' + SM[k][1](st.d[k]) + "</b>" + rankPill(bestRank(st, "d", k)) + "</div>";
      }).join("") + "</div>");
    // ratings vs. results
    var tc = H.teamCheck && H.teamCheck(code);
    if (tc) {
      var all = H.codes.map(function (c) { return { c: c, x: H.teamCheck(c) }; }).filter(function (o) { return o.x; }).sort(function (a, b) { return b.x.gap - a.x.gap; });
      var gRk = 1 + all.findIndex(function (o) { return o.c === code; }), sg = function (v) { return (v >= 0 ? "+" : "") + f1(v); };
      var read = Math.abs(tc.gap) < 2 ? "Right about where its players' ratings say it should be." : tc.gap > 0 ? "Better than its players' ratings add up to: the system, the fit, shooting luck or ratings that are too low." : "Worse than its players' ratings add up to: bad fit, bad luck or ratings that are too high.";
      html += luSection("Ratings vs. results", "Each player's impact rating times his share of the minutes, against the team's actual net rating. " + tc.games + " games, so expect noise until midseason.",
        '<div class="kv"><div><b>' + sg(tc.implied) + "</b><span>Ratings add up to</span></div><div><b>" + sg(tc.actual) + "</b><span>Actual net rating</span></div><div><b class=\"" + (tc.gap >= 0 ? "pos" : "neg") + '">' + sg(tc.gap) + "</b><span>Beating the ratings by (" + ORD(gRk) + " of " + all.length + ")</span></div></div>" +
        '<p class="tldr">' + read + "</p>" +
        '<div class="two">' + tablePanel("Where it comes from", "<th>Player</th><th>Min share</th><th>Impact</th><th>Adds</th>", tc.rows.slice(0, 9).map(function (x) { return "<tr><td>" + pname(x.p, 20) + "</td><td>" + Math.round(x.share * 100) + "%</td><td>" + rchip(x.r) + "</td><td>" + sg(x.add) + "</td></tr>"; }).join(""), "Share of a full game's minutes", "ttc") +
        tablePanel("Across the league", "<th>Team</th><th>Ratings</th><th>Actual</th><th>Gap</th>", all.map(function (o) { return "<tr" + (o.c === code ? ' class="me"' : "") + '><td><a href="' + href("style/" + o.c, {}) + '">' + logo(o.c, 16) + " " + esc(team(o.c).short) + "</a></td><td>" + sg(o.x.implied) + "</td><td>" + sg(o.x.actual) + '</td><td class="' + (o.x.gap >= 0 ? "pos" : "neg") + '">' + sg(o.x.gap) + "</td></tr>"; }).join(""), "Best gap first", "ttc") + "</div>");
    }
    // shot diets
    zoneInv = false; var offChart = shotChart(styleZones("o", st));
    zoneInv = true; var defChart = shotChart(styleZones("d", st)); zoneInv = false;
    html += luSection("Shot diet", "Where they shoot, and what they allow. Colors compare accuracy with the league: green is good for them.",
      '<div class="sty-two"><div><h4 class="card-sec">Their shots</h4>' + offChart + styleZoneTable("o", st) + '</div><div><h4 class="card-sec">Opponents\' shots</h4>' + defChart + styleZoneTable("d", st) + "</div></div>");
    // how they play
    var hp = ["pace", "rate3", "ast", "unast100", "sc100", "pb100"];
    html += luSection("How they play", "League ranks: 1st is the most", '<div class="sty-nums">' + hp.map(function (k) {
      return "<div><b>" + SM[k][1](st.o[k]) + "</b><span>" + SM[k][0] + "</span><small>" + ORD(st.o.rk[k]) + "</small></div>";
    }).join("") + "</div>");
    // the roster's skills
    if (H.adv) {
      var ps = H.adv.players.filter(function (r) { return r.t === code && r.mc >= 30; }).sort(function (a, b) { return b.mc - a.mc; });
      var cols = ["shoot", "finish", "create", "pass", "secure", "rimd", "reb", "off", "def"];
      html += luSection("The rotation's skills", "Percentiles league-wide; 99 is best", '<div class="panel"><div class="scroll"><table class="t rt"><thead><tr><th class="pn">Player</th><th class="hm">Min</th><th class="hm">Type</th>' + cols.map(function (c) { return '<th class="hc">' + CAT_SHORT[c] + "</th>"; }).join("") + "</tr></thead><tbody>" +
        ps.map(function (r) { return '<tr><td class="pn">' + advName(r, 22) + '</td><td class="hm mn">' + r.mc + '</td><td class="hm">' + archBadge(r.arch) + "</td>" + cols.map(function (c) { return hcell(r.r[c], H.adv.cats[c] + ": " + ORD(r.r[c])); }).join("") + "</tr>"; }).join("") + "</tbody></table></div></div>", '<a class="more" href="' + href("ratings", { t: code }) + '">Ratings</a>');
    }
    html += '<p class="note">From every lineup the team has played this season (pbpstats), updated daily. Free-throw points per shot stands in for free-throw rate. <a href="' + href("lineups", { t: code }) + '">Lineup lab</a></p>';
    view.innerHTML = html;
  }

  // ---------- ratings ----------
  // Skill ratings come from tools/nba_ratings.py: every category is a percentile among players with real minutes,
  // league-wide or against his position group (guards, wings, bigs).
  var CAT_OFF = ["shoot", "finish", "score", "create", "pass", "secure"], CAT_DEF = ["rimd", "reb", "steal"], CAT_IMP = ["overall", "off", "def"];
  var CAT_SHORT = { overall: "Overall", off: "Off", def: "Def", shoot: "Shoot", finish: "Finish", score: "Score", create: "Create", pass: "Pass", secure: "Secure", reb: "Reb", rimd: "Rim D", steal: "Steals" };
  var GROUP1 = { G: "guards", W: "wings", B: "bigs" };
  var ARCH = { // short badge and family for each archetype; the full name shows on hover and in the card
    "Two-way superstar": ["SUP", "star"], "Primary creator": ["CRE", "cre"], "Shot creator": ["SC", "cre"], "Three-level scorer": ["SCR", "cre"], "Floor general": ["FG", "cre"],
    "Shooter": ["SH", "sht"], "3-and-D wing": ["3&D", "sht"], "3-and-D guard": ["3&D", "sht"], "Defensive stopper": ["DEF", "def"], "Slasher": ["SL", "sht"], "Connector": ["CON", "role"], "Role player": ["ROL", "role"],
    "Playmaking big": ["PB", "big"], "Scoring big": ["SB", "big"], "Stretch rim protector": ["SRP", "big"], "Rim protector": ["RP", "big"], "Stretch big": ["STR", "big"], "Rim runner": ["RR", "big"], "Rotation big": ["BIG", "big"]
  };
  // an icon for each archetype, drawn on a 16-unit grid in the badge's color: what the player does, at a glance
  var ARCH_ICON = (function () {
    var st = function (d, w) { return '<path d="' + d + '" fill="none" stroke="currentColor" stroke-width="' + (w || 1.6) + '" stroke-linecap="round" stroke-linejoin="round"/>'; };
    var fl = function (d) { return '<path d="' + d + '" fill="currentColor"/>'; };
    var shield = "M8 1.6 13.4 3.6V8c0 3.4-5.4 6.4-5.4 6.4S2.6 11.4 2.6 8V3.6Z";
    return {
      "Two-way superstar": fl("M8 1.4l1.95 4.3 4.6.45-3.5 3.05 1.05 4.55L8 11.4l-4.1 2.35 1.05-4.55-3.5-3.05 4.6-.45Z"),
      "Primary creator": fl("M9.2 1.4 3.4 9h4.1l-1 5.6 6.1-8H8.4Z"),
      "Shot creator": st("M8 3a5 5 0 1 0 0 10A5 5 0 1 0 8 3M8 1v3.4M8 11.6V15M1 8h3.4M11.6 8H15") + fl("M8 6.6a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 1 0 0-2.8"),
      "Three-level scorer": fl("M1.8 10h3.4v4.4H1.8ZM6.3 6.4h3.4v8H6.3ZM10.8 2.6h3.4v11.8h-3.4Z"),
      "Floor general": st("M1.4 8C3.6 4.2 12.4 4.2 14.6 8 12.4 11.8 3.6 11.8 1.4 8Z") + fl("M8 5.9a2.1 2.1 0 1 0 0 4.2 2.1 2.1 0 1 0 0-4.2"),
      "Shooter": st("M3 13.2C3.6 6.8 8 3.4 12.6 5.6M11 7.4h3.6") + fl("M3 11.4a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 1 0 0-3.6"),
      "3-and-D wing": st(shield) + st("M5.2 9.6C6 6.4 10 6.4 10.8 9.6", 1.4),
      "3-and-D guard": st(shield) + st("M5.2 9.6C6 6.4 10 6.4 10.8 9.6", 1.4),
      "Defensive stopper": fl(shield),
      "Slasher": st("M1.8 12.6 6 8.2l3 2.2 5.2-6.4M10.6 4h3.6v3.6"),
      "Connector": st("M6.8 5.2H4.4a2.8 2.8 0 0 0 0 5.6h2.4M9.2 5.2h2.4a2.8 2.8 0 0 1 0 5.6H9.2M5.6 8h4.8"),
      "Role player": st("M2.6 2.8h3.6a1.8 1.8 0 1 1 3.6 0h3.6v3.6a1.8 1.8 0 1 1 0 3.6v3.6H2.6Z", 1.4),
      "Playmaking big": st("M3.4 11.8 8 3.8l4.6 8M3.4 11.8h9.2", 1.3) + fl("M8 1.8a2 2 0 1 0 0 4 2 2 0 1 0 0-4M3.4 9.8a2 2 0 1 0 0 4 2 2 0 1 0 0-4M12.6 9.8a2 2 0 1 0 0 4 2 2 0 1 0 0-4"),
      "Scoring big": fl("M8 1.2c1.6 3.2 5.2 4.6 5.2 8.8a5.2 5.2 0 0 1-10.4 0c0-2.6 1.5-3.6 2.6-5.2.3 2 1.3 3 2.6 3-1-2.6-.6-4.6 0-6.6Z"),
      "Stretch rim protector": st(shield) + st("M5 8.4h6M6.6 6.8 5 8.4l1.6 1.6M9.4 6.8 11 8.4 9.4 10", 1.3),
      "Rim protector": st("M2.4 2.4h11.2", 2.4) + st("M3.4 6.6h9.2M4.4 6.6 5.8 13h4.4l1.4-6.4M6.4 6.6l.7 6.4M9.6 6.6l-.7 6.4", 1.3),
      "Stretch big": st("M1.8 8h12.4M4.8 5 1.8 8l3 3M11.2 5l3 3-3 3"),
      "Rim runner": st("M3.6 2.4h8.8", 2.2) + st("M8 14.4V5.4M4.8 8.4 8 5.2l3.2 3.2"),
      "Rotation big": st("M2 3.6h12v4.4H2ZM2 8h12v4.4H2ZM8 3.6V8M5 8v4.4M11 8v4.4", 1.3)
    };
  })();
  function archIcon(a, px) {
    var ic = ARCH_ICON[a];
    return ic ? '<svg viewBox="0 0 16 16" width="' + (px || 16) + '" height="' + (px || 16) + '" aria-hidden="true" focusable="false">' + ic + "</svg>" : "";
  }
  function archBadge(a) {
    var x = ARCH[a] || ["?", "role"], ic = archIcon(a);
    return '<span class="ab ab-' + x[1] + (ic ? " ab-ico" : "") + '" data-tip="' + esc(a) + '" tabindex="0" role="img" aria-label="' + esc(a) + '">' + (ic || esc(x[0])) + "</span>";
  }
  // the key under the ratings table: every archetype by family
  function archKey() {
    var fam = [["star", "Stars"], ["cre", "Creators"], ["sht", "Shooters and wings"], ["def", "Defenders"], ["big", "Bigs"], ["role", "Role players"]];
    return '<div class="archkey">' + fam.map(function (f) {
      var names = Object.keys(ARCH).filter(function (a) { return ARCH[a][1] === f[0] && a !== "3-and-D guard"; });
      return names.length ? "<div><b>" + f[1] + "</b>" + names.map(function (a) { return '<span class="ak">' + archBadge(a) + esc(a === "3-and-D wing" ? "3-and-D" : a) + "</span>"; }).join("") + "</div>" : "";
    }).join("") + "</div>";
  }
  // Excel's three-color scale: red at 0, yellow at 50, green at 99
  function mix(c1, c2, t) { return "rgb(" + [0, 1, 2].map(function (i) { return Math.round(c1[i] + (c2[i] - c1[i]) * t); }).join(",") + ")"; }
  var XR = [248, 105, 107], XY = [255, 235, 132], XG = [99, 190, 123];
  function xl(v) { return v == null ? "transparent" : v < 50 ? mix(XR, XY, v / 50) : mix(XY, XG, Math.min(1, (v - 50) / 49)); }
  function hcell(v, title) { return '<td class="hc"' + (v == null ? "" : ' style="background:' + xl(v) + '"') + (title ? ' title="' + esc(title) + '"' : "") + ">" + (v == null ? "—" : v) + "</td>"; }
  function advPos(r) { var p = r.id && H.W.P[r.id]; return p ? posOf(p) : (r.pos || "").replace(/-/g, "/"); }
  function advName(r, size) {
    var p = r.id && H.W.P[r.id];
    if (p) return pname(p, size || 22);
    return '<span class="pl static">' + window.DSFaces.html({ sport: "nba", name: r.n, color: team(r.t).color, size: size || 22 }) + '<span class="nm">' + esc(r.n) + "</span></span>";
  }
  function ord(n) { return n == null ? "—" : ordinal(n); }
  var PER = 50;

  // ---------- player tracking (nba/data/tracking.json) ----------
  // The NBA's tracking cameras, pulled weekly through a browser (stats.nba.com refuses cloud servers) and published by
  // tools/nba_tracking.py: per-game numbers by NBA id, percentiles among players with 10+ minutes in 5+ games
  // ---------- a player's value over the season (nba/data/value_history.json, logged daily by tools/nba_value_log.mjs) ----------
  var VH = null, vhWait = null;
  function loadVH() {
    if (!vhWait) vhWait = fetch("data/value_history.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
      .then(function (j) { VH = j && j.dates ? j : { dates: [], p: {} }; fillVH(); return VH; });
    return vhWait;
  }
  // the line: trade value by day, today's number at the end, with this season's on-court value beside it
  function vhHtml(id) {
    var row = VH && VH.p[id]; if (!row) return "";
    var pts = []; row.forEach(function (x, i) { if (x) pts.push({ d: VH.dates[i], v: x[0] / 10, tv: x[1] / 10 }); });
    if (pts.length < 3) return "";
    var a = pts[0], z = pts[pts.length - 1], W = 300, Hh = 64, pad = 6;
    // scaled to his own range (at least $4M tall, so a quiet month reads quiet), with a zero line only if he crosses it
    var lo = Math.min.apply(null, pts.map(function (x) { return x.tv; })), hi = Math.max.apply(null, pts.map(function (x) { return x.tv; }));
    if (hi - lo < 4) { var mid = (hi + lo) / 2; hi = mid + 2; lo = mid - 2; }
    var X = function (i) { return pad + (W - 2 * pad) * i / (pts.length - 1); }, Y = function (v) { return pad + (Hh - 2 * pad) * (hi - v) / (hi - lo); };
    var line = pts.map(function (x, i) { return X(i).toFixed(1) + "," + Y(x.tv).toFixed(1); }).join(" "), ch = z.tv - a.tv, cls = ch > 0.05 ? "pos" : ch < -0.05 ? "neg" : "";
    var dm = function (v) { return (v < 0 ? "−$" : "$") + Math.abs(v).toFixed(1).replace(/\.0$/, "") + "M"; }, sg = function (v) { return (v > 0 ? "+" : v < 0 ? "−" : "") + "$" + Math.abs(v).toFixed(1).replace(/\.0$/, "") + "M"; };
    var day = function (d) { var t = new Date(d + "T12:00:00"); return t.toLocaleDateString("en-US", { month: "short", day: "numeric" }); };
    var hi0 = pts.reduce(function (m, x) { return x.tv > m.tv ? x : m; }, a), lo0 = pts.reduce(function (m, x) { return x.tv < m.tv ? x : m; }, a);
    return '<div class="vh-wrap"><div class="vh-top"><b class="' + cls + '">' + sg(ch) + "</b><span> trade value since " + esc(day(a.d)) + ", now " + dm(z.tv) + "</span></div>" +
      '<svg class="vh-svg ' + cls + '" viewBox="0 0 ' + W + " " + Hh + '" preserveAspectRatio="none" role="img" aria-label="Trade value by day, ' + esc(dm(a.tv)) + " to " + esc(dm(z.tv)) + '">' +
      (lo < 0 && hi > 0 ? '<line class="vh-zero" x1="0" x2="' + W + '" y1="' + Y(0).toFixed(1) + '" y2="' + Y(0).toFixed(1) + '"/>' : "") +
      '<polyline points="' + line + '"/>' +
      pts.map(function (x, i) { return '<rect x="' + (X(i) - (W - 2 * pad) / (pts.length - 1) / 2).toFixed(1) + '" y="0" width="' + ((W - 2 * pad) / (pts.length - 1)).toFixed(1) + '" height="' + Hh + '"><title>' + esc(day(x.d)) + ": trade value " + esc(dm(x.tv)) + ", on court " + esc(dm(x.v)) + " a season</title></rect>"; }).join("") + "</svg>" +
      '<div class="vh-foot"><span>' + esc(day(a.d)) + "</span><span>High " + dm(hi0.tv) + " (" + esc(day(hi0.d)) + "), low " + dm(lo0.tv) + " (" + esc(day(lo0.d)) + ")</span><span>" + esc(day(z.d)) + "</span></div>" +
      '<p class="vh-note">On-court value for a full season: ' + dm(a.v) + " then, " + dm(z.v) + " now. Logged daily; the line moves with his ratings, health, the Ringer's Top 100 and his team's odds.</p></div>";
  }
  function fillVH() { if (!VH) return; document.querySelectorAll("[data-vh]").forEach(function (el) { el.innerHTML = vhHtml(el.getAttribute("data-vh")); if (!el.innerHTML) el.previousElementSibling && el.previousElementSibling.classList.contains("vh-sec") && el.previousElementSibling.remove(); el.removeAttribute("data-vh"); }); }

  var TRK = null, trkWait = null;
  function loadTrack() {
    if (!trkWait) trkWait = fetch("data/tracking.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
      .then(function (j) {
        TRK = j || { cols: [], p: {}, dl: {}, none: true };
        TRK.ix = {}; TRK.cols.forEach(function (c, i) { TRK.ix[c] = i; });
        var AB = { BKN: "BRK", CHA: "CHO", PHX: "PHO" }; // the NBA's codes to the hub's
        Object.keys(TRK.p).forEach(function (k) { var d = TRK.p[k]; if (AB[d.t]) d.t = AB[d.t]; });
        TRK.hub = {}; // NBA id -> hub player id, through the ratings' ids, then Draft Lab's name match
        if (H.adv) H.adv.players.forEach(function (r) { if (r.nba && r.id) TRK.hub[String(r.nba)] = r.id; });
        Object.keys(TRK.dl || {}).forEach(function (pid) { var n = TRK.dl[pid]; if (!TRK.hub[n] && H.W.P[pid]) TRK.hub[n] = pid; });
        TRK.of = {}; Object.keys(TRK.hub).forEach(function (n) { TRK.of[TRK.hub[n]] = n; });
        if (state.route === "track" || state.route === "team") render();
        return TRK;
      });
    return trkWait;
  }
  // [key, label, format, tooltip]; f: 1 one decimal, 2 two, p a share, i a whole number
  var TRK_VIEWS = {
    move: { name: "Movement", sort: "dist", cols: [["dist", "Miles", 1, "Miles run a game"], ["dist_o", "On offense", 1], ["dist_d", "On defense", 1], ["spd", "Avg speed", 2, "Average speed, mph"], ["spd_o", "Offense mph", 2], ["spd_d", "Defense mph", 2]] },
    create: { name: "Creating", sort: "drv", cols: [["drv", "Drives", 1, "Drives a game"], ["drv_pts", "Drive pts", 1, "His points off drives"], ["drv_fg", "Drive FG%", "p"], ["drv_ast", "Drive ast", 1], ["drv_tov", "Drive TOV", 1], ["tch", "Touches", 1], ["top", "Time of poss.", 1, "Minutes with the ball a game"], ["sec_tch", "Sec/touch", 2], ["drib_tch", "Dribbles/touch", 2], ["passes", "Passes", 1], ["pot_ast", "Potential ast", 1, "Passes that would be assists if the shot went in"], ["ast_pts", "Ast pts created", 1], ["sec_ast", "Hockey ast", 1, "The pass before the assist"]] },
    shoot: { name: "Shooting", sort: "cs3a", cols: [["cs3a", "C&S 3PA", 1, "Catch-and-shoot threes a game"], ["cs3", "C&S 3P%", "p"], ["cs_efg", "C&S eFG%", "p"], ["pu_fga", "Pull-up FGA", 1], ["pu3", "Pull-up 3P%", "p"], ["pu_efg", "Pull-up eFG%", "p"]] },
    defend: { name: "Defense & hustle", sort: "defl", cols: [["rim_fga", "Rim shots faced", 1, "Shots at the rim he defended a game"], ["rim_fg", "Opp. rim FG%", "p", "Opponents' shooting at the rim with him defending (lower ranks higher)"], ["contest", "Contests", 1], ["defl", "Deflections", 1], ["charges", "Charges", 2], ["loose", "Loose balls", 2], ["boxouts", "Box outs", 1], ["reb_ch", "Reb chances", 1, "Times he was near a rebound"], ["reb_con", "Contested reb%", "p"], ["scr_pts", "Screen ast pts", 1, "Points off his screens"]] }
  };
  function trkFmt(v, f) { return v == null ? "—" : f === "p" ? (v * 100).toFixed(1) : f === 2 ? v.toFixed(2) : f === "i" ? String(Math.round(v)) : v.toFixed(1); }
  function trkColor(v) {
    if (v == null) return "transparent";
    var t = Math.max(0, Math.min(100, v)) / 100, mx = function (a, b, k) { return Math.round(a + (b - a) * k); };
    var c = t < 0.5 ? [mx(54, 222, t * 2), mx(97, 222, t * 2), mx(173, 222, t * 2)] : [mx(222, 210, (t - 0.5) * 2), mx(222, 45, (t - 0.5) * 2), mx(222, 73, (t - 0.5) * 2)];
    return "rgb(" + c.join(",") + ")";
  }
  function trkCell(d, c) {
    var v = d.x[TRK.ix[c[0]]], pc = (d.pct || {})[c[0]];
    return pc == null ? "<td>" + trkFmt(v, c[2]) + "</td>" : '<td class="pc" style="background:' + trkColor(pc) + ";color:" + (pc >= 80 || pc <= 20 ? "#fff" : "inherit") + '" title="' + ord(pc) + ' percentile">' + trkFmt(v, c[2]) + "</td>";
  }
  function trkName(id, d) {
    var p = TRK.hub[id] && H.W.P[TRK.hub[id]];
    return p ? pname(p, 22) : '<span class="pl static">' + window.DSFaces.html({ sport: "nba", name: d.n, color: team(d.t).color, size: 22 }) + '<span class="nm">' + esc(d.n) + "</span></span>";
  }
  function trackPage() {
    if (!TRK) { view.innerHTML = '<p class="loading">Loading tracking…</p>'; loadTrack(); return; }
    var q = state.q, v = TRK_VIEWS[q.v] ? q.v : "move", V = TRK_VIEWS[v], all = q.all === "1", tm = q.t || "", find = (q.q || "").toLowerCase();
    var sort = V.cols.some(function (c) { return c[0] === q.s; }) ? q.s : V.sort, asc = sort === "rim_fg" || sort === "drv_tov";
    var opt = function (val, l, cur) { return '<option value="' + val + '"' + (val === cur ? " selected" : "") + ">" + l + "</option>"; };
    var rows = Object.keys(TRK.p).map(function (id) { return { id: id, d: TRK.p[id] }; }).filter(function (r) {
      var d = r.d, qual = (d.gp || 0) >= TRK.qual.gp && (d.min || 0) >= TRK.qual.min;
      return (all || qual || find) && (!tm || d.t === tm) && (!find || String(d.n).toLowerCase().indexOf(find) >= 0);
    });
    // a rate sorts only players with enough attempts behind it (TRK.vol, the same rule as the percentiles)
    var vol = (TRK.vol || {})[sort], enough = function (d) { return !vol || (d.x[TRK.ix[vol[0]]] || 0) * (d.gp || 0) >= vol[1]; };
    var key = function (r) { var x = r.d.x[TRK.ix[sort]]; return x == null || !enough(r.d) ? (asc ? 1e9 : -1e9) : x; };
    rows.sort(function (a, b) { return asc ? key(a) - key(b) : key(b) - key(a); });
    var html = '<h2 class="sec">Player tracking</h2><p class="lede">The NBA\'s tracking cameras follow every player and the ball 25 times a second. These are this season\'s numbers a game: how far and fast he moves, how he creates, how he shoots off the catch and the dribble, and the defense and hustle plays the box score misses. Shaded cells are percentiles among players with ' + TRK.qual.min + "+ minutes in " + TRK.qual.gp + "+ games: red is good, blue is bad. Click a column to sort, a player for his card.</p>";
    html += '<div class="controls"><label>Show<select data-q="v">' + Object.keys(TRK_VIEWS).map(function (k) { return opt(k, TRK_VIEWS[k].name, v); }).join("") + '</select></label><label>Team<select data-q="t">' + opt("", "All teams", tm) +
      Object.keys(H.W.T || {}).sort().map(function (t) { return opt(t, team(t).name, tm); }).join("") + '</select></label><label>Search<input type="search" data-q="q" value="' + esc(q.q || "") + '" placeholder="Player"></label>' +
      '<label>Players<select data-q="all">' + opt("", "Regulars (" + TRK.qual.min + "+ min)", all ? "1" : "") + opt("1", "Everyone", all ? "1" : "") + "</select></label></div>";
    // the leader in the first four columns of this view, among regulars (and on rates, only with enough attempts)
    var pool = Object.keys(TRK.p).map(function (id) { return { id: id, d: TRK.p[id] }; }).filter(function (r) { return (r.d.gp || 0) >= TRK.qual.gp && (r.d.min || 0) >= TRK.qual.min && (!tm || r.d.t === tm); });
    html += spot(V.cols.slice(0, 4).map(function (c) {
      var low = c[0] === "rim_fg" || c[0] === "drv_tov", vl = (TRK.vol || {})[c[0]], ok = function (d) { var v = d.x[TRK.ix[c[0]]]; return v != null && (!vl || (d.x[TRK.ix[vl[0]]] || 0) * (d.gp || 0) >= vl[1]); };
      var r = pool.filter(function (r) { return ok(r.d); }).sort(function (a, b) { var x = a.d.x[TRK.ix[c[0]]], y = b.d.x[TRK.ix[c[0]]]; return low ? x - y : y - x; })[0]; if (!r) return null;
      var p = TRK.hub[r.id] && H.W.P[TRK.hub[r.id]], tt = team(r.d.t) || {};
      var lab = /^dist_/.test(c[0]) ? "Miles " + c[1].toLowerCase() : c[1];
      return { k: (low ? "Lowest: " : "Leader: ") + lab, img: p ? face(p, 44) : window.DSFaces.html({ sport: "nba", name: r.d.n, color: tt.color, size: 44 }), name: r.d.n, sub: esc(tt.short || r.d.t), big: trkFmt(r.d.x[TRK.ix[c[0]]], c[2]) + (c[2] === "p" ? "<small>%</small>" : ""), color: tt.color, p: p ? p.id : null };
    }));
    var th = function (c) { return '<th><a href="' + href("track", Object.assign({}, q, { s: c[0] })) + '"' + (c[0] === sort ? ' class="on"' : "") + (c[3] ? ' title="' + esc(c[3]) + '"' : "") + ">" + c[1] + "</a></th>"; };
    html += tablePanel(V.name, "<th>Player</th><th class=\"hm\">Team</th><th class=\"hm\">GP</th><th class=\"hm\">MIN</th>" + V.cols.map(th).join(""),
      rows.slice(0, 200).map(function (r) { var d = r.d; return "<tr><td>" + trkName(r.id, d) + '</td><td class="tm hm">' + logo(d.t, 18) + '<span class="nm">' + esc(d.t) + '</span></td><td class="hm">' + (d.gp || "—") + '</td><td class="hm">' + f1(d.min) + "</td>" + V.cols.map(function (c) { return trkCell(d, c); }).join("") + "</tr>"; }).join(""),
      rows.length + " players" + (rows.length > 200 ? ", top 200 shown" : ""), "trkt");
    var trkAge = TRK.pulled ? (Date.now() - Date.parse(TRK.pulled)) / 864e5 : null;
    if (trkAge != null && trkAge > 9) html = html.replace('<div class="controls">', '<p class="fresh">These numbers are ' + Math.floor(trkAge) + " days old: the weekly pull (it runs through David's browser, since the NBA blocks cloud servers) has missed. They'll catch up on the next one.</p><div class=\"controls\">");
    html += '<p class="note">From <a href="https://www.nba.com/stats/players/speed-distance" rel="noopener">NBA.com tracking</a>, pulled ' + esc(String(TRK.pulled || "").slice(0, 10)) + " (it refreshes weekly). Percentages are shown as percents, and sort and rank only players with enough attempts this season (25 catch-and-shoot threes, 35 pull-ups, 40 drives, 40 rim shots defended).</p>";
    view.innerHTML = html;
  }
  // the team's players in the tracking data, a column or two from each view
  function teamTracking(code) {
    if (!TRK) { loadTrack(); return ""; }
    var cols = [["dist", "Miles", 1], ["spd", "Speed", 2], ["drv", "Drives", 1], ["tch", "Touches", 1], ["pot_ast", "Pot. ast", 1], ["cs3a", "C&S 3PA", 1], ["cs3", "C&S 3P%", "p"], ["defl", "Deflections", 1], ["contest", "Contests", 1], ["rim_fg", "Opp. rim FG%", "p"]];
    var ids = Object.keys(TRK.p).filter(function (id) { var hp = TRK.hub[id] && H.W.P[TRK.hub[id]]; return (hp ? hp.t : TRK.p[id].t) === code && (TRK.p[id].gp || 0) >= 3; })
      .sort(function (a, b) { return (TRK.p[b].min || 0) - (TRK.p[a].min || 0); });
    if (!ids.length) return "";
    return tablePanel("Player tracking", "<th>Player</th><th class=\"hm\">MIN</th>" + cols.map(function (c) { return "<th>" + c[1] + "</th>"; }).join(""),
      ids.map(function (id) { var d = TRK.p[id]; return "<tr><td>" + trkName(id, d) + "</td><td class=\"hm\">" + f1(d.min) + "</td>" + cols.map(function (c) { return trkCell(d, c); }).join("") + "</tr>"; }).join(""),
      'Per game this season, shaded by percentile among regulars. <a href="' + href("track", { t: code }) + '">More</a>', "trkt");
  }
  function trackPane(p) {
    if (!TRK) return '<p class="note">Loading tracking…</p>';
    var id = (p.adv && p.adv.nba) || TRK.of[p.id] || (TRK.dl || {})[p.id], d = id && TRK.p[String(id)];
    if (!d) return '<p class="note">No tracking numbers for him this season yet.</p>';
    var bars = function (keys) {
      return keys.map(function (k) {
        var c = null; Object.keys(TRK_VIEWS).some(function (vk) { c = TRK_VIEWS[vk].cols.filter(function (x) { return x[0] === k; })[0]; return c; });
        var v = (d.pct || {})[k], val = d.x[TRK.ix[k]];
        if (v == null || !c) return null;
        return { label: c[1], sub: trkFmt(val, c[2]) + (c[2] === "p" ? "%" : ""), pct: v };
        return '<div class="svb"' + (c[3] ? ' title="' + esc(c[3]) + '"' : "") + "><span>" + c[1] + ' <small style="font-weight:600;color:var(--faint)">' + trkFmt(val, c[2]) + (c[2] === "p" ? "%" : "") + '</small></span><i><em style="width:' + Math.max(4, v) + "%;background:" + trkColor(v) + '"></em><b style="left:calc(' + Math.max(4, v) + "% - 13px);background:" + trkColor(v) + ";color:" + (v >= 80 || v <= 20 ? "#fff" : "var(--ink)") + '">' + v + "</b></i></div>";
      }).filter(Boolean);
    };
    var sec = function (title, keys) { var b = bars(keys); return b.length ? window.PCard.sec(title) + window.PCard.bars(b) : ""; };
    return '<p class="note">' + d.gp + " games, " + f1(d.min) + " minutes a game. Percentile among regulars (" + TRK.qual.min + "+ minutes): red is good, blue is bad.</p>" +
      sec("Movement", ["dist", "spd"]) + sec("Creating", ["drv", "drv_pts", "drv_fg", "tch", "pot_ast", "ast_pts"]) + sec("Shooting", ["cs3a", "cs3", "pu_fga", "pu3"]) + sec("Defense & hustle", ["rim_fga", "rim_fg", "contest", "defl", "loose", "boxouts", "reb_con", "scr_pts"]) +
      '<p class="note"><a href="' + href("track", {}) + '">Full tracking leaderboards</a>. From NBA.com, pulled ' + esc(String(TRK.pulled || "").slice(0, 10)) + ".</p>";
  }
  function ratingsPage() {
    var A = H.adv;
    if (!A) { view.innerHTML = '<h2 class="sec">Ratings</h2><p class="lede">The skill ratings haven\'t loaded. They rebuild daily; try again in a bit.</p>'; return; }
    var q = state.q, by = A.cats[q.by] ? q.by : "overall", vs = q.vs === "pos" ? "rp" : "r", pos = q.pos || "", tm = q.t || "", all = q.all === "1";
    var opt = function (v, l, cur) { return '<option value="' + v + '"' + (v === cur ? " selected" : "") + ">" + l + "</option>"; };
    var pool = A.players.filter(function (r) { return all || r.q; });
    var hasPos = function (r) { return !pos || advPos(r).split("/").indexOf(pos) >= 0; };
    var list = pool.filter(function (r) {
      if (!hasPos(r)) return false;
      if (tm && r.t !== tm) return false;
      if (q.s && r.n.toLowerCase().indexOf(q.s.toLowerCase()) < 0) return false;
      if (q.a && r.arch !== q.a) return false;
      return true;
    }).sort(function (a, b) { return ((b[vs][by] == null ? -1 : b[vs][by]) - (a[vs][by] == null ? -1 : a[vs][by])) || ((b.s.imp || -9) - (a.s.imp || -9)); });
    var link = function (extra) { return href("ratings", Object.assign({}, q, { pg: null }, extra)); };
    var html = '<h2 class="sec">Ratings</h2><p class="lede">Every player\'s game in twelve skills, as percentiles among the ' + A.pool + " players with real minutes. 99 is best.</p>";
    // leaders: top three in each category
    html += '<div class="leaders">' + Object.keys(A.cats).map(function (c) {
      var top = pool.filter(hasPos).slice().sort(function (a, b) { return (b[vs][c] || 0) - (a[vs][c] || 0) || (b.s.imp || -9) - (a.s.imp || -9); }).slice(0, 3);
      return '<div class="ldr' + (c === by ? " on" : "") + '"><a class="ldr-h" href="' + link({ by: c === "overall" ? null : c }) + '">' + esc(A.cats[c]) + "</a><ol>" +
        top.map(function (r) { return "<li>" + advName(r, 20) + "</li>"; }).join("") + "</ol></div>";
    }).join("") + "</div>";
    var archs = {};
    pool.forEach(function (r) { archs[r.arch] = (archs[r.arch] || 0) + 1; });
    html += '<div class="controls">' +
      '<label>Rank by<select data-q="by">' + Object.keys(A.cats).map(function (c) { return opt(c === "overall" ? "" : c, A.cats[c], by === "overall" ? "" : by); }).join("") + "</select></label>" +
      '<label>Position<select data-q="pos">' + opt("", "All", pos) + ["PG", "SG", "SF", "PF", "C"].map(function (x) { return opt(x, x, pos); }).join("") + "</select></label>" +
      teamSelect(tm) +
      '<label>Type<select data-q="a">' + opt("", "Any", q.a || "") + Object.keys(archs).sort().map(function (a) { return opt(a, (ARCH[a] ? ARCH[a][0] + ": " : "") + a + " (" + archs[a] + ")", q.a || ""); }).join("") + "</select></label>" +
      '<label>Percentiles vs<select data-q="vs">' + opt("", "League", q.vs || "") + opt("pos", "Position group", q.vs || "") + "</select></label>" +
      '<label>Search<input type="search" data-q="s" value="' + esc(q.s || "") + '" placeholder="Player"></label>' +
      '<label class="chk"><input type="checkbox" data-q="all" value="1"' + (all ? " checked" : "") + "> Low minutes too</label></div>";
    var cols = ["off", "def"].concat(CAT_OFF, CAT_DEF);
    var th = function (c, label, cls) { return '<th class="' + (cls || "hc") + (c === by ? " on" : "") + '"><a href="' + link({ by: c === "overall" ? null : c }) + '" title="' + esc(A.cats[c]) + '">' + (label || CAT_SHORT[c]) + "</a></th>"; };
    var pages = Math.max(1, Math.ceil(list.length / PER)), pg = Math.min(pages, Math.max(1, +q.pg || 1)), start = (pg - 1) * PER;
    html += '<div class="panel"><div class="scroll"><table class="t rt"><thead><tr><th class="pn">Player</th><th class="hm">Pos</th><th class="hm">Age</th><th class="hm" title="Minutes this season">Min</th><th class="hm">Type</th>' + th("overall", "Impact", "imp") + cols.map(function (c) { return th(c); }).join("") + "</tr></thead><tbody>";
    list.slice(start, start + PER).forEach(function (r, k) {
      html += '<tr><td class="pn"><span class="rk">' + (start + k + 1) + "</span>" + (r.t ? '<span class="rtlogo">' + logo(r.t, 16) + "</span>" : "") + advName(r, 22) + '</td><td class="hm ps">' + esc(advPos(r)) + '</td><td class="hm">' + (r.age != null ? Math.floor(r.age) : "—") + '</td><td class="hm mn">' + r.mc + '</td><td class="hm">' + archBadge(r.arch) + '</td><td class="imp">' + (r.s.imp != null ? rchip(r.s.imp) : "—") + "</td>" +
        cols.map(function (c) { return hcell(r[vs][c], A.cats[c] + ": " + ord(r.r[c]) + " in the league, " + ord(r.rp[c]) + " among " + GROUP1[r.g]); }).join("") + "</tr>";
    });
    if (!list.length) html += '<tr><td class="note" colspan="16">Nobody matches.</td></tr>';
    html += "</tbody></table></div></div>";
    if (pages > 1) {
      html += '<nav class="pager" aria-label="Pages">' + (pg > 1 ? '<a class="btn" href="' + link({ pg: pg - 1 }) + '">Previous</a>' : '<span class="btn off">Previous</span>') +
        "<span>" + (start + 1) + "-" + Math.min(list.length, start + PER) + " of " + list.length + "</span>" +
        (pg < pages ? '<a class="btn" href="' + link({ pg: pg + 1 }) + '">Next</a>' : '<span class="btn off">Next</span>') + "</nav>";
    }
    html += '<p class="note">Impact is points per 100 possessions better than average (DARKO, or box plus-minus where DARKO has no number). Hover a cell for league and position-group ranks, or an icon for the player type. Updated ' + esc(A.updated.replace("T", " ").replace("Z", " UTC")) + ". How it works explains every category.</p>";
    html += '<h3 class="keyh">Player types</h3>' + archKey();
    view.innerHTML = html;
  }
  // shot chart and skill bars for the player card
  var zoneInv = false;
  function zoneColor(z) { if (!z || z[1] == null) return "z-n"; var d = (z[1] - z[2]) * (zoneInv ? -1 : 1); return d >= 0.06 ? "z5" : d >= 0.02 ? "z4" : d > -0.02 ? "z3" : d > -0.06 ? "z2" : "z1"; }
  function shotChart(zs) {
    var lab = function (k, x, y) {
      var z = zs[k]; if (!z) return "";
      return '<text x="' + x + '" y="' + y + '" class="zl">' + (z[1] == null ? "—" : Math.round(z[1] * 100) + "%") + '</text><text x="' + x + '" y="' + (y + 17) + '" class="zf">' + Math.round(z[0] * 100) + "% of shots</text>";
    };
    return '<div class="shot"><svg viewBox="0 0 500 330" role="img" aria-label="Shot chart: field goal percentage by zone">' +
      '<rect width="500" height="330" class="zw ' + zoneColor(zs.a3) + '"/>' +
      '<rect x="0" y="0" width="30" height="141.5" class="' + zoneColor(zs.c3) + '"/><rect x="470" y="0" width="30" height="141.5" class="' + zoneColor(zs.c3) + '"/>' +
      '<path d="M30,0 L30,141.5 A237.5,237.5 0 0 0 470,141.5 L470,0 Z" class="' + zoneColor(zs.lmid) + '"/>' +
      '<path d="M120,0 A140,140 0 1 0 380,0 Z" class="' + zoneColor(zs.smid) + '"/>' +
      '<circle cx="250" cy="52" r="58" class="' + zoneColor(zs.rim) + '"/>' +
      '<g class="cl"><path d="M30,0 L30,141.5 A237.5,237.5 0 0 0 470,141.5 L470,0"/><path d="M120,0 A140,140 0 1 0 380,0"/><circle cx="250" cy="52" r="58"/><line x1="220" y1="40" x2="280" y2="40"/><circle cx="250" cy="52" r="9"/></g>' +
      lab("rim", 250, 62) + lab("smid", 250, 150) + lab("lmid", 250, 222) + lab("a3", 250, 288) +
      (zs.c3 ? '<text x="12" y="320" class="zf sm">Corner 3s: ' + (zs.c3[1] == null ? "—" : Math.round(zs.c3[1] * 100) + "%") + ", " + Math.round(zs.c3[0] * 100) + "% of shots</text>" : "") +
      '</svg><div class="zkey"><span class="z1"></span>Well below average<span class="z3"></span>Average<span class="z5"></span>Well above</div></div>';
  }
  function zoneTable(zs) {
    var nm = { rim: "At the rim", smid: "Short mid-range", lmid: "Long mid-range", c3: "Corner 3", a3: "Above-the-break 3" };
    return '<div class="scroll"><table class="t"><thead><tr><th>Zone</th><th>Share</th><th>FG%</th><th>NBA avg</th></tr></thead><tbody>' +
      ["rim", "smid", "lmid", "c3", "a3"].filter(function (k) { return zs[k]; }).map(function (k) {
        var z = zs[k], d = z[1] == null ? null : z[1] - z[2];
        return "<tr><td>" + nm[k] + "</td><td>" + pct(z[0]) + "</td><td class=\"" + (d == null ? "" : d >= 0 ? "pos" : "neg") + "\"><b>" + (z[1] == null ? "—" : pct(z[1], 1)) + "</b></td><td>" + pct(z[2], 1) + "</td></tr>";
      }).join("") + "</tbody></table></div>";
  }
  // his shot diet this season against last: each zone's share of his shots, the two seasons as paired bars, and
  // the biggest change in a sentence (ratings.json zy, from pbpstats; both seasons need enough shots to say)
  function shotDiet(zy) {
    if (!zy || !zy.cur || !zy.prev) return "";
    var A = H.adv || {}, now = A.season || "This season", was = A.prev || "Last season";
    var nm = { rim: "At the rim", smid: "Short mid-range", lmid: "Long mid-range", c3: "Corner 3", a3: "Above-the-break 3" };
    var ks = ["rim", "smid", "lmid", "c3", "a3"].filter(function (k) { return zy.cur[k] && zy.prev[k]; });
    var top = Math.max.apply(null, ks.map(function (k) { return Math.max(zy.cur[k][0], zy.prev[k][0]); }).concat([0.01]));
    var three = function (s) { return (s.c3 ? s.c3[0] : 0) + (s.a3 ? s.a3[0] : 0); }, mid = function (s) { return (s.smid ? s.smid[0] : 0) + (s.lmid ? s.lmid[0] : 0); };
    var moves = [["threes", three(zy.cur), three(zy.prev)], ["shots at the rim", zy.cur.rim ? zy.cur.rim[0] : 0, zy.prev.rim ? zy.prev.rim[0] : 0], ["mid-range shots", mid(zy.cur), mid(zy.prev)]]
      .map(function (m) { return m.concat([m[1] - m[2]]); }).sort(function (a, b) { return Math.abs(b[3]) - Math.abs(a[3]); });
    var big = moves[0], pp = Math.round(Math.abs(big[3]) * 100);
    var line = pp < 3 ? "About the same mix as last season." : (big[3] > 0 ? "More " : "Fewer ") + big[0] + ": " + Math.round(big[1] * 100) + "% of his shots, " + (big[3] > 0 ? "up" : "down") + " from " + Math.round(big[2] * 100) + "%.";
    var bar = function (v, cls) { return '<i class="' + cls + '" style="width:' + Math.max(1.5, (v / top) * 100).toFixed(1) + '%"></i>'; };
    var fg = function (v) { return v == null ? "—" : pct(v, 1); };
    var rows = ks.map(function (k) {
      var c = zy.cur[k], o = zy.prev[k], d = Math.round((c[0] - o[0]) * 100);
      return '<div class="sd-row" title="' + nm[k] + ": " + pct(c[0]) + " of shots, " + fg(c[1]) + " (" + was + ": " + pct(o[0]) + ", " + fg(o[1]) + ')"><span class="sd-z">' + nm[k] + '</span><span class="sd-b">' + bar(c[0], "now") + bar(o[0], "was") + '</span><span class="sd-v"><b>' + pct(c[0]) + '</b><em class="' + (d > 0 ? "up" : d < 0 ? "dn" : "") + '">' + (d > 0 ? "+" + d : d < 0 ? "−" + -d : "±0") + '</em></span><span class="sd-fg">' + fg(c[1]) + "<small>" + fg(o[1]) + "</small></span></div>";
    }).join("");
    return '<h4 class="sd-h">Shot diet vs last season</h4><p class="sd-line">' + line + '</p><div class="sd"><div class="sd-key"><span><i class="now"></i>' + now + '</span><span><i class="was"></i>' + was + '</span><span class="sd-kv">Share of shots, change · FG% (last season below)</span></div>' + rows + "</div>" +
      '<p class="note">Share of his field goal attempts from each zone, each season on its own (' + zy.n[0] + " shots this season, " + zy.n[1] + " last). From pbpstats.</p>";
  }
  function skillBars(r) {
    var A = H.adv, P = window.PCard;
    var rows = function (cs) { return P.bars(cs.map(function (c) { return { label: A.cats[c], sub: r.rp[c] == null ? "" : ord(r.rp[c]) + " of " + GROUP1[r.g], pct: r.r[c] }; })); };
    return P.sec("Impact", "percentile, then rank among " + GROUP1[r.g]) + rows(CAT_IMP) + P.sec("Offense") + rows(CAT_OFF) + P.sec("Defense") + rows(CAT_DEF);
  }



  // ---------- trade value ----------
  // Page filters stay in view; the model's knobs fold into "Model settings" (open state remembered)
  function controls(extra) {
    var war = H.warOn && H.warOn();
    var sum = (H.cfg.mode === "market" ? "Market" : war ? "On-court value" : "Production") + ", " + Math.round(H.cfg.disc * 100) + "% discount, " + (war ? "" : H.cfg.convex + "x stars, " + Math.round(H.cfg.growth * 100) + "% growth, ") + Math.round((H.cfg.salW ?? 1) * 100) + "% salary (" + Math.round((H.cfg.tradeSalW ?? H.cfg.salW ?? 1) * 100) + "% in trades)" + (!war && H.cfg.vblend === "imp" ? ", impact only" : "") + (Object.keys(H.adj || {}).length ? ", " + Object.keys(H.adj).length + " of your reads" : "");
    return '<div class="controls">' + (extra || "") + '<details class="msets"' + (load("msets", false) ? " open" : "") + '><summary>Model settings <span>' + esc(sum) + '</span></summary><div class="msets-b">' +
      (H.warOn ? '<label title="On-court value: the wins he adds over a replacement player at what the league pays for a win, with his projected impact, games and chance he is still playing fit to 22 seasons of careers. Legacy: the model before Dec. 2026 (impact to a power, scaled to payroll)">Model<select data-cfg="value"><option value="war"' + (H.cfg.value !== "legacy" ? " selected" : "") + '>On-court value</option><option value="legacy"' + (H.cfg.value === "legacy" ? " selected" : "") + ">Legacy</option></select></label>" : "") +
      '<label title="' + (war ? "On-court value: what he is worth on the court. Market: what teams would pay him on the open market, max included (a forecast of his next contract)" : "Production: what he should produce, priced off the cap. Market: what teams would pay him (the market model, capped at the max)") + '">Value as<select data-cfg="mode"><option value="prod"' + (H.cfg.mode !== "market" ? " selected" : "") + '>' + (war ? "On-court value" : "Production") + '</option><option value="market"' + (H.cfg.mode === "market" ? " selected" : "") + ">Market price</option></select></label>" +
      '<label title="Each later season counts this much less. 7% matches the cap\'s growth, so values read in today\'s cap dollars">Discount %<input type="number" step="1" min="0" max="20" data-cfg="disc" value="' + (H.cfg.disc * 100).toFixed(0) + '"></label>' +
      (war ? "" : '<label title="How much more a star\'s impact is worth than the same impact spread across role players. 1.0 is linear (minutes times impact); higher favors stars">Star premium<select data-cfg="convex">' + [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5].map(function (v) { return '<option value="' + v + '"' + (H.cfg.convex === v ? " selected" : "") + ">" + v.toFixed(2) + "</option>"; }).join("") + "</select></label>" +
      '<label title="What a player\'s value rating counts. Impact only, or impact mixed with his box score (Game Score per 100) and his spot in the Ringer\'s Top 100. Win projections always use impact">Value counts<select data-cfg="vblend">' + [["imp", "Impact only"], ["bal", "Impact, box, Ringer"], ["box", "More box score"], ["con", "More Ringer"]].map(function (o) { return '<option value="' + o[0] + '"' + (H.cfg.vblend === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></label>" +
      '<label title="Share of a young player\'s projected improvement that counts in his value">Growth counted<select data-cfg="growth">' + [0, 0.25, 0.5, 0.75, 1].map(function (v) { return '<option value="' + v + '"' + (H.cfg.growth === v ? " selected" : "") + ">" + (v * 100) + "%</option>"; }).join("") + "</select></label>") +
      (war ? '<label title="A premium for the 15 best players, largest for No. 1 and tapering to none at No. 16: stars are scarce, and teams pay extra for them">Star premium<select data-cfg="starPrem">' + [0, 0.1, 0.2, 0.3].map(function (v) { return '<option value="' + v + '"' + ((H.cfg.starPrem || 0) === v ? " selected" : "") + ">" + (v ? "Up to +" + Math.round(v * 100) + "%" : "Off") + "</option>"; }).join("") + "</select></label>" : "") +
      '<label title="What a dollar of salary costs a team in value. 100% counts every dollar, as public surplus models do. Lower settings discount salary, on the idea that teams must spend to the floor anyway">Salary weight<select data-cfg="salW">' + [0.25, 0.5, 0.75, 1].map(function (v) { return '<option value="' + v + '"' + ((H.cfg.salW ?? 1) === v ? " selected" : "") + ">" + (v * 100) + "%</option>"; }).join("") + '</select></label><label title="What a dollar of salary costs in a trade: the Trade Builder, Trade Targets, Trade Grades and trade value on player cards. 65% balances real trades best">In trades<select data-cfg="tradeSalW">' + [0.5, 0.65, 0.8, 1].map(function (v) { return '<option value="' + v + '"' + ((H.cfg.tradeSalW ?? 0.65) === v ? " selected" : "") + ">" + Math.round(v * 100) + "%</option>"; }).join("") + "</select></label></div>" + adjList() + "</details></div>";
  }
  function adjList() {
    var ids = Object.keys(H.adj || {});
    if (!ids.length) return "";
    return '<div class="adjs"><b>Your reads:</b> ' + ids.map(function (id) { var p = H.W.P[id]; return p ? '<span class="pl" data-p="' + esc(id) + '"><span class="nm">' + esc(p.n) + "</span></span> " + (H.adj[id] > 0 ? "+" : "") + H.adj[id] : ""; }).join(", ") + ' <button type="button" class="btn sm" data-adjclear>Clear all</button></div>';
  }
  view.addEventListener("click", function (e) {
    if (!e.target.closest("[data-adjclear]")) return;
    Object.keys(H.adj).forEach(function (id) { H.setAdj(id, 0); }); saveAdj(); render();
  });
  view.addEventListener("toggle", function (e) { if (e.target.classList && e.target.classList.contains("msets")) save("msets", e.target.open); }, true);
  view.addEventListener("change", function (e) {
    var c = e.target.closest("[data-cfg]");
    if (!c) return;
    var k = c.dataset.cfg, v = k === "mode" || k === "vblend" || k === "value" ? c.value : k === "convex" || k === "growth" || k === "salW" || k === "tradeSalW" || k === "starPrem" ? +c.value : +c.value / 100;
    if (k !== "mode" && k !== "vblend" && k !== "value" && isNaN(v)) return;
    H.set(k, v); save(k === "convex" ? "convex3" : k === "salW" ? "salW4" : k === "starPrem" ? "starPrem2" : k === "tradeSalW" ? "tradeSalW2" : k, v);
    render();
  });
  view.addEventListener("change", function (e) {
    var c = e.target.closest("[data-q]");
    if (!c) return;
    var q = Object.assign({}, state.q);
    q[c.dataset.q] = c.type === "checkbox" ? (c.checked ? c.value : null) : c.value || null;
    location.hash = href(state.route, q);
  });
  function teamSelect(cur, key) {
    return '<label>Team<select data-q="' + (key || "t") + '"><option value="">All teams</option>' + H.codes.slice().sort(function (a, b) { return team(a).name.localeCompare(team(b).name); }).map(function (c) { return '<option value="' + c + '"' + (c === cur ? " selected" : "") + ">" + esc(team(c).name) + "</option>"; }).join("") + "</select></label>";
  }
  // ---------- rankings: our value rating against the Ringer's Top 100 ----------
  function rankPage() {
    var q = state.q, tm = q.t || "", sort = q.sort || "", only = q.r === "1", V = H.valRanks(), rg = H.ringer;
    var opt = function (v, l, cur) { return '<option value="' + v + '"' + (v === cur ? " selected" : "") + ">" + l + "</option>"; };
    var rows = H.players().filter(function (p) { var o = V[p.id]; return o && (o.gs != null || o.cR) && (o.vR <= 200 || o.cR); }).map(function (p) { return { p: p, o: V[p.id] }; });
    var html = '<h2 class="sec">Rankings</h2><p class="lede">Our ranking next to the Ringer\'s Top 100' + (rg ? " (" + esc(fmtShort(rg.updated)) + ")" : "") + ". Ours ranks the wins a player should add over the rest of this season and next, so games missed and minutes played count. The rating is how good he is per possession when he plays (impact, box score and the Ringer mixed); it\'s what prices every contract. " + howLink() + ".</p>";
    var gap = function (x) { return x.o.cR ? x.o.wR - x.o.cR : null; };
    var big = rows.filter(function (x) { return x.o.cR && x.o.cR <= 50 && x.p.adv && x.p.adv.mp >= 400; });
    var rHigh = big.slice().sort(function (a, b) { return gap(b) - gap(a); }).slice(0, 8);
    var nHigh = rows.filter(function (x) { return x.o.wR <= 50; }).map(function (x) { return { p: x.p, o: x.o, g: (x.o.cR || 130) - x.o.wR }; }).sort(function (a, b) { return b.g - a.g; }).slice(0, 8);
    var line = function (x, txt) { return pname(x.p, 20) + ' <span class="note">' + txt + "</span>"; };
    html += '<div class="two">' + listPanel("The Ringer likes more", rHigh, function (x) { return line(x, "Ringer " + x.o.cR + ", ours " + x.o.wR); }, "Ringer's top 50 vs. our rank") +
      listPanel("The numbers like more", nHigh, function (x) { return line(x, "ours " + x.o.wR + ", " + (x.o.cR ? "Ringer " + x.o.cR : "not in the Top 100")); }, "Our top 50") + "</div>";
    html += controls(teamSelect(tm) + '<label>Sort<select data-q="sort">' + opt("", "Ours (wins)", sort) + opt("val", "Rating", sort) + opt("imp", "Impact", sort) + opt("box", "Box score", sort) + opt("rg", "Ringer", sort) + opt("gap", "Biggest gaps", sort) + "</select></label>" +
      '<label class="chk"><input type="checkbox" data-q="r" value="1"' + (only ? " checked" : "") + "> Top 100 only</label>");
    rows = rows.filter(function (x) { return (!tm || x.p.t === tm) && (!only || x.o.cR); });
    var key = { "": function (o) { return o.wR; }, val: function (o) { return o.vR; }, imp: function (o) { return o.iR; }, box: function (o) { return o.bR || 999; }, rg: function (o) { return o.cR || 999; }, gap: function (o) { return o.cR ? -Math.abs(o.wR - o.cR) : 999; } }[sort] || function (o) { return o.wR; };
    rows.sort(function (a, b) { return key(a.o) - key(b.o); });
    var rk = function (n, cur) { return n ? (cur ? "<b>" + n + "</b>" : String(n)) : '<span class="note">—</span>'; };
    var body = rows.slice(0, 150).map(function (x) {
      var o = x.o, g = gap(x);
      var ln = x.p.line, inj = x.p.injury;
      var tag = o.out ? ' <span class="pill warn" title="' + esc(inj.note || "") + '">' + (inj.away ? "Away" : "Out for season") + "</span>" : "";
      return "<tr><td>" + pname(x.p, 20) + tag + "</td><td>" + logo(x.p.t, 18) + "</td><td>" + x.p.age + '</td><td class="hide-m">' + (ln && ln.gp ? ln.gp : '<span class="note">0</span>') + '</td><td class="hide-m">' + (ln && ln.min != null ? f1(ln.min) : "") + '</td><td title="' + f1(o.w0) + " the rest of this season, " + f1(o.w1) + ' next season">' + f1(o.wins) + "</td><td>" + rk(o.wR, !sort) + "</td><td>" + rchip(o.val) + (o.adj ? ' <span class="note" title="Includes your read (' + (o.adj > 0 ? "+" : "") + o.adj + ')">yours</span>' : "") + "</td><td>" + rk(o.vR, sort === "val") + "</td><td>" + rk(o.iR, sort === "imp") + "</td><td" + (o.gs != null ? ' title="Game Score ' + f1(o.gs) + ' per 100"' : "") + ">" + rk(o.bR, sort === "box") + "</td><td>" + rk(o.cR, sort === "rg") +
        '</td><td title="Our rank minus the Ringer rank">' + (g == null ? "" : (g > 0 ? "+" : "") + g) + "</td></tr>";
    }).join("");
    html += tablePanel("Rankings", '<th>Player</th><th>Team</th><th>Age</th><th class="hide-m" title="Games played this season">GP</th><th class="hide-m" title="Minutes per game this season">MPG</th><th title="Projected wins over replacement: the rest of this season (games he\'ll miss taken out) plus next season">Wins</th><th title="Rank by wins, this season and next">Ours</th><th title="Per possession: impact, box score and Ringer, on the impact scale. What prices contracts">Rating</th><th title="Rank by rating">#</th><th title="Impact (Banner, BPM, DARKO), per possession">Impact</th><th title="Game Score per 100 possessions">Box</th><th>Ringer</th><th title="Our rank minus the Ringer rank. Plus: the Ringer is higher">Gap</th>', body, rows.length > 150 ? "Top 150 shown" : "", "trank");
    view.innerHTML = html;
  }

  function valuePage() {
    var q = state.q, kind = q.k || "players", tm = q.t || "", sk = q.sort || "tv";
    if (sk === "worst") sk = "tv-asc";
    var opt = function (v, l, cur) { return '<option value="' + v + '"' + (v === cur ? " selected" : "") + ">" + l + "</option>"; };
    var html = '<h2 class="sec">Contracts and value</h2><p class="lede">What every player is worth over his contract, against what he\'s paid, and what that makes him worth in a trade. ' + (H.valueModels ? "Trade value is the middle of five models (the hub's own, a track-record blend, The Marginal Player, the market view and Stephen Noh's salary model); each player's card shows all five. " : "") + howLink() + ' explains the settings.</p>';
    html += controls(teamSelect(tm) + '<label>Show<select data-q="k">' + opt("players", "Players", kind) + opt("picks", "Draft picks", kind) + "</select></label>" +
      (kind === "players" ? '<label>Sort<select data-q="sort">' + opt("", "Best trade value", q.sort || "") + opt("tv-asc", "Worst trade value", q.sort || "") + opt("sur", "Most surplus", q.sort || "") + opt("sur-asc", "Worst surplus", q.sort || "") + "</select></label>" +
        '<label>Search<input type="search" data-q="s" value="' + esc(q.s || "") + '" placeholder="Player"></label>' : ""));
    if (kind === "picks") {
      var picks = H.W.picks.filter(function (pk) { return pk.owner !== "OUT" && (!tm || pk.owner === tm) && (tm || pk.r === 1 || pk.y <= 2028); })
        .map(function (pk) { return { pk: pk, v: H.pickValue(pk) }; }).sort(function (a, b) { return b.v - a.v; }).slice(0, 150);
      html += tablePanel("Draft picks", "<th>Pick</th><th>Owner</th><th>Proj. slot</th><th class=\"xs\">Conveys</th><th>Value</th><th class=\"xs\">Notes</th>", picks.map(function (x, k) {
        var info = H.pickInfo(x.pk);
        return "<tr><td>" + (k + 1) + ". " + logo(x.pk.from, 16) + " " + esc(H.pickName(x.pk)) + "</td><td>" + logo(x.pk.owner, 16) + " " + esc(team(x.pk.owner).short) + "</td><td>" + f1(info.avg) + rangeNote(x.pk) + "</td><td class=\"xs\">" + convCell(x.pk) + "</td><td><b>" + money(x.v) + "</b>" + rangeVal(x.pk) + '</td><td class="note xs" style="text-align:left;white-space:normal">' + esc(x.pk.note || "") + "</td></tr>";
      }).join(""), tm ? "" : "Second-rounders after 2028 left off; pick a team to see all of its picks", "tpicks");
      view.innerHTML = html;
      return;
    }
    var list = H.valueBoard().filter(function (x) {
      if (tm && x.p.t !== tm) return false;
      if (q.s && x.p.n.toLowerCase().indexOf(q.s.toLowerCase()) < 0) return false;
      return true;
    });
    // every column sorts: click a header for its best first, again for its worst first
    var disc = function (x, f) { return x.s.rows.reduce(function (a, r) { return a + f(r) * Math.pow(1 + H.cfg.disc, -r.j); }, 0); };
    list.forEach(function (x) { x.v = disc(x, function (r) { return r.value; }); x.c = disc(x, function (r) { return r.sal; }); });
    var keyOf = { tv: function (x) { return x.tv; }, sur: function (x) { return x.v - x.c; }, val: function (x) { return x.v; }, sal: function (x) { return x.c; }, age: function (x) { return -x.p.age; }, rt: function (x) { return H.valRating(x.p, 0); } };
    var base = sk.replace(/-asc$/, ""), asc = /-asc$/.test(sk), kf = keyOf[base] || keyOf.tv;
    list = list.slice().sort(function (a, b) { return asc ? kf(a) - kf(b) : kf(b) - kf(a); }).slice(0, 150);
    var first = H.medianFirst ? H.medianFirst() : 0;
    // the spotlight: best trade value, best bargain, toughest contract to move (of everyone matching the filters). Three
    // different players: when the best trade value also has the most surplus, the bargain card is the runner-up, and says so
    if (!q.s) {
      var allv = H.valueBoard().filter(function (x) { return !tm || x.p.t === tm; }); allv.forEach(function (x) { x.v = disc(x, function (r) { return r.value; }); x.c = disc(x, function (r) { return r.sal; }); });
      var by = function (f) { return allv.slice().sort(function (a, b) { return f(b) - f(a); })[0]; }, tv = by(function (x) { return x.tv; }), bg = allv.filter(function (x) { return x !== tv; }).sort(function (a, b) { return (b.v - b.c) - (a.v - a.c); })[0], bad = by(function (x) { return -x.tv; });
      var card = function (x, k, big, cls) { return x && { k: k, img: face(x.p, 44), name: x.p.n, sub: esc(team(x.p.t).short) + " · " + money(x.c) + " left on his deal", big: big, cls: cls, color: team(x.p.t).color, p: x.p.id }; };
      html += spot([card(tv, "Best trade value", signed(tv && tv.tv), "up"), bg ? card(bg, tv && (tv.v - tv.c) > (bg.v - bg.c) ? "Next-biggest bargain" : "Biggest bargain", signed(bg.v - bg.c) + "<small>surplus</small>", "up") : null, card(bad, "Toughest contract to move", signed(bad && bad.tv), "dn")]);
    }
    var maxTv = Math.max.apply(null, list.map(function (x) { return Math.abs(x.tv); }).concat([1])), maxSur = Math.max.apply(null, list.map(function (x) { return Math.abs(x.v - x.c); }).concat([1]));
    var th = function (k, label, tip) { var on = base === k, nx = on && !asc ? k + "-asc" : k; return '<th class="srt' + (on ? " on" : "") + '"' + (on ? ' aria-sort="' + (asc ? "ascending" : "descending") + '"' : "") + (tip ? ' title="' + esc(tip) + '"' : "") + '><a href="' + href("value", Object.assign({}, q, { sort: nx === "tv" ? null : nx })) + '">' + label + "</a></th>"; };
    html += '<div class="panel"><div class="scroll"><table class="t tval"><thead><tr><th>Player</th><th>Team</th><th>Pos</th>' + th("age", "Age") + th("rt", "Rating", "Value rating: impact, box score and the Ringer. What prices the contract") + "<th>Thru</th>" + th("val", "Value") + th("sal", "Salary") + th("sur", "Contract surplus", "This contract only: value minus every dollar of salary, production view") + th("tv", "Trade value", "What he's worth in a deal: this contract with salary at the trade-market weight, " + (H.warOn() && H.cfg.tradeMix === "court" ? "on-court value" : "the production and market views averaged") + ", plus restricted free agency, Bird rights and, for young rookies, his draft slot. Matches the trade card. A median first-round pick is worth about " + money(first) + " on this scale") + '<th class="vrc" title="The lowest and highest of the other 29 teams, each by its own situation: contenders, teams with cap room and rebuilding teams price the same player differently">Range</th></tr></thead><tbody>';
    list.forEach(function (x, k) {
      var p = x.p, s = x.s, v = x.v, c = x.c;
      var last = s.rows.length ? s.rows[s.rows.length - 1].season : "—";
      html += "<tr><td>" + (k + 1) + ". " + pname(p, 22) + "</td><td>" + logo(p.t, 18) + "</td><td>" + esc(posOf(p)) + "</td><td>" + p.age + "</td><td>" + rchip(H.valRating(p, 0)) + "</td><td>" + esc(last) + "</td><td>" + money(v) + "</td><td>" + money(c) +
        '</td><td class="' + (v - c >= 0 ? "pos" : "neg") + '">' + dbar(v - c, maxSur) + signed(v - c) + '</td><td class="' + (x.tv >= 0 ? "pos" : "neg") + '"' + (first > 0 ? ' title="About ' + Math.abs(x.tv / first).toFixed(1) + " median firsts" + (x.tv < 0 ? " to move" : "") + '"' : "") + ">" + dbar(x.tv, maxTv) + "<b>" + signed(x.tv) + "</b>" + (function () { var sl = H.tradeParts(p).slot; return sl && sl.w < 0.5 ? ' <span class="pill slot" title="Still on his rookie deal: ' + Math.round((1 - sl.w) * 100) + "% of this is what No. " + sl.pick + ' picks are worth, the rest his own projection">slot</span>' : ""; })() + "</td><td class=\"vrc\">" + (function () { var vr = H.valueRange(p); return "<span title=\"Best fit: " + esc(team(vr.hi.c).short) + ". Least: " + esc(team(vr.lo.c).short) + "\">" + signed(vr.lo.v) + " to " + signed(vr.hi.v) + "</span>"; })() + "</td></tr>";
    });
    if (!list.length) html += '<tr><td colspan="12" class="note" style="text-align:left;padding:14px 12px">No players match. Try a shorter search, or another team or position.</td></tr>';
    html += "</tbody></table></div></div>";
    view.innerHTML = html;
  }


  // ---------- surplus models: the five models behind the Protected List, side by side ----------
  // Every player under contract for 2027-28 (or a pending restricted free agent), valued five ways by
  // tools/protect_build.cjs: what losing him would cost his team, contract surplus over the deal from 2027-28 plus
  // production it couldn't buy back, never below a trade's worth. The Protected List grades on their median.
  var MD = null, mdWait = null;
  var MODELS = [["now", "Now", "The hub's own rating as of today, production valued in wins"],
    ["track", "Track record", "The same, with the rating blended toward last season's by minutes: a 25-game breakout or slump counts about half"],
    ["marginal", "Marginal", "The Marginal Player's rating (Marginal Plus-Minus): its preseason projection blended with this season's"],
    ["market", "Market", "Production priced at what teams pay for it, not what it's worth in wins"],
    ["noh", "Noh", "Stephen Noh's salary model on his live tool's DARKO: minutes x (DARKO + 3) x $4.32M a win, his aging curve, no re-signing rights"]];
  var LANES = { contend: "Win now", middle: "Middle", rebuild: "Rebuild" }, LI = { contend: 0, middle: 1, rebuild: 2 };
  function modelsPage() {
    if (!MD) {
      if (!mdWait) mdWait = fetch("../31st-franchise/protect/data.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }).then(function (j) { MD = j || { teams: [] }; if (state.route === "models") render(); });
      view.innerHTML = '<h2 class="sec">Surplus models</h2><p class="note">Loading the models…</p>';
      return;
    }
    var q = state.q, tm = q.t || "", lane = q.l || "", sk = q.sort || "avg", s = (q.s || "").toLowerCase();
    var opt = function (v, l, cur) { return '<option value="' + v + '"' + (v === cur ? " selected" : "") + ">" + l + "</option>"; };
    var code = function (c) { return ({ BKN: "BRK", CHA: "CHO", PHX: "PHO" })[c] || c; };
    var rows = [];
    MD.teams.forEach(function (t) {
      if (tm && code(t.code) !== tm && t.code !== tm) return;
      var ln = lane || t.tier, i = LI[ln];
      t.players.forEach(function (p) {
        if (s && p.n.toLowerCase().indexOf(s) < 0) return;
        var vals = MODELS.map(function (m) { return p.L && p.L[m[0]] ? p.L[m[0]][i] : null; });
        var have = vals.filter(function (v) { return v != null; });
        rows.push({ p: p, t: t, ln: ln, vals: vals, avg: p.v[ln], lo: Math.min.apply(null, have), hi: Math.max.apply(null, have) });
      });
    });
    var keyOf = { avg: function (x) { return x.avg; }, spread: function (x) { return x.hi - x.lo; }, age: function (x) { return -x.p.age; }, sal: function (x) { return x.p.s || 0; }, oc: function (x) { return x.p.oc == null ? -1e9 : x.p.oc; } };
    MODELS.forEach(function (m, k) { keyOf[m[0]] = function (x) { return x.vals[k] == null ? -1e9 : x.vals[k]; }; });
    var base = sk.replace(/-asc$/, ""), asc = /-asc$/.test(sk), kf = keyOf[base] || keyOf.avg;
    rows.sort(function (a, b) { return asc ? kf(a) - kf(b) : kf(b) - kf(a); });
    var all = rows.length; rows = rows.slice(0, tm || s ? 400 : 200);
    var M = function (v) { return v == null ? "—" : money(v * 1e6); }, S = function (v) { return v == null ? "—" : signed(v * 1e6); };
    var html = '<h2 class="sec">Surplus models</h2><p class="lede">Five models of what each player is worth to his team over his contract, and the middle one (the median), which grades <a href="../31st-franchise/protect/">the Protected List</a>. Each counts contract surplus from 2027-28 (production minus salary in full) through his team\'s lane, plus production the team couldn\'t buy back, never below what a trade would bring. They differ in how they rate a player and price what he does. In 2027-28 dollars.</p>';
    html += '<details class="panel mdl-about"><summary><h3>The five models</h3><small>how each one values a player</small></summary><ul class="rlist">' + MODELS.map(function (m) { return "<li><span><b>" + esc(m[1]) + ".</b> " + esc(m[2]) + (m[0] === "noh" ? ' (<a href="https://nbasalarymodel.xyz/" target="_blank" rel="noopener">nbasalarymodel.xyz</a>)' : m[0] === "marginal" ?  ' (<a href="https://themarginalplayer.com/" target="_blank" rel="noopener">themarginalplayer.com</a>)' : "") + "</span></li>"; }).join("") + "</ul></details>";
    html += '<div class="controls">' + (teamSelect(tm) + '<label title="Whose eyes: a contender weighs this season and the playoffs, a rebuilding team the future">Lane<select data-q="l">' + opt("", "Each team\'s own", lane) + opt("contend", "Win now", lane) + opt("middle", "Middle", lane) + opt("rebuild", "Rebuild", lane) + "</select></label>" +
      '<label>Sort<select data-q="sort">' + opt("avg", "Median", base === "avg" && !asc ? sk : "") + opt("avg-asc", "Median, lowest first", sk) + opt("spread", "Biggest disagreement", sk) + MODELS.map(function (m) { return opt(m[0], m[1], sk); }).join("") + "</select></label>" +
      '<label>Search<input type="search" data-q="s" value="' + esc(q.s || "") + '" placeholder="Player"></label>') + "</div>";
    var th = function (k, label, tip) { var on = base === k, nx = on && !asc ? k + "-asc" : k; return '<th class="srt' + (on ? " on" : "") + '"' + (on ? ' aria-sort="' + (asc ? "ascending" : "descending") + '"' : "") + (tip ? ' title="' + esc(tip) + '"' : "") + '><a href="' + href("models", Object.assign({}, q, { sort: nx })) + '">' + label + "</a></th>"; };
    html += '<div class="panel"><h3>' + (tm ? esc(team(tm).name) : "Every player") + " <small>" + all + " players under contract for 2027-28" + (all > rows.length ? ", top " + rows.length + " shown" : "") + (MD.updated ? " · updated " + esc(String(MD.updated).slice(0, 10)) : "") + '</small></h3><div class="scroll"><table class="t tmodels"><thead><tr><th>Player</th><th>Team</th>' + th("age", "Age") + th("sal", "Salary", "His 2027-28 salary") + th("oc", "On court", "A 2027-28 season of his production in dollars (the Now model, at what a win is worth), to set against his salary") +
      th("avg", "Median", "The middle of the five models: what the Protected List grades on. One model far off doesn't move it") + MODELS.map(function (m) { return th(m[0], esc(m[0] === "track" ? "Track" : m[1]), m[2]); }).join("") + th("spread", "Range", "Lowest to highest model, sorted by the gap") + "</tr></thead><tbody>";
    rows.forEach(function (x, k) {
      var hp = H.W.P[x.p.id], who = hp ? pname(hp, 22) : esc(x.p.n);
      html += "<tr><td>" + (k + 1) + ". " + who + "" + "</td><td>" + logo(code(x.t.code), 18) + "</td><td>" + (x.p.age || "") + "</td><td>" + (x.p.s ? "$" + x.p.s + "M" : x.p.rfa ? "RFA" : "—") + "</td><td>" + (x.p.oc != null ? "$" + x.p.oc.toFixed(1) + "M" : "—") + "</td>" +
        '<td class="' + (x.avg >= 0 ? "pos" : "neg") + '"><b>' + S(x.avg) + "</b></td>" + x.vals.map(function (v) { return '<td class="' + (v == null ? "" : v >= 0 ? "pos" : "neg") + '">' + S(v) + "</td>"; }).join("") + "<td>" + M(x.lo) + " to " + M(x.hi) + "</td></tr>";
    });
    if (!rows.length) html += '<tr><td colspan="12" class="note" style="text-align:left;padding:14px 12px">No players match.</td></tr>';
    html += "</tbody></table></div></div>";
    view.innerHTML = html;
  }

  // ---------- trade builder ----------
  // A trade lives in the address bar: ta..te are the teams (up to five); a..e what each sends:
  // "p:jayson-tatum", "k:2028-1-BOS" or "c:2500000" (cash), with "~c" when it goes somewhere other than the next team.
  var L5 = "abcde";
  function tradeHash(tr) {
    var q = {};
    tr.sides.forEach(function (c, k) { if (c) q["t" + L5[k]] = c; });
    tr.sides.forEach(function (c, k) {
      var mine = tr.assets.filter(function (a) { return a.from === k; });
      if (mine.length) q[L5[k]] = mine.map(function (a) { return a.kind + ":" + a.id + (a.to >= 0 && a.to !== a.from ? "~" + L5[a.to] : ""); }).join(",");
    });
    if (tr.sides.length > 2) q.n = tr.sides.length;
    if (state.q.find) q.find = state.q.find;
    save("trade", q);
    return href("trade", q);
  }
  function tradeState() {
    var q = state.route === "trade" ? state.q : {};
    if (!q.ta && !q.tb && !q.a && !q.b) q = load("trade", {}) || {};
    var n = Math.max(2, +q.n || 0), tr = { sides: [], assets: [] };
    for (var k = 0; k < 5; k++) if (q["t" + L5[k]] || q[L5[k]]) n = Math.max(n, k + 1);
    for (k = 0; k < n; k++) tr.sides.push(H.teams[q["t" + L5[k]]] ? q["t" + L5[k]] : null);
    for (k = 0; k < n; k++) (q[L5[k]] || "").split(",").filter(Boolean).forEach(function (s) {
      var m = /^([pkcs]):([^~]+)(?:~([a-e]))?$/.exec(s);
      if (!m) return;
      if (m[1] === "p" && (!H.W.P[m[2]] || (tr.sides[k] && H.W.P[m[2]].t !== tr.sides[k]))) return;          // he's moved on since the link was made
      if (m[1] === "k" && (!H.pickById(m[2]) || (tr.sides[k] && H.pickById(m[2]).owner !== tr.sides[k]))) return;
      if (m[1] === "s" && (!/^\d{4}-[12]-[A-Z]{3}$/.test(m[2]) || (tr.sides[k] && m[2].slice(-3) !== tr.sides[k]))) return;
      tr.assets.push({ kind: m[1], id: m[2], from: k, to: m[3] ? L5.indexOf(m[3]) : -1 });
    });
    return tr;
  }
  function destOf(tr, a) { return a.to >= 0 && a.to !== a.from && a.to < tr.sides.length ? a.to : (a.from + 1) % tr.sides.length; }
  function pickOf(id) { return H.pickById(id); }
  // A pick's odds in a few words ("conveys 81%, else a 2nd"; "9% an extra pick, 91% a swap up to about No. 7")
  function pickSub(pk) { var t = pk.prot ? H.pickTerms(pk) : ""; return "Projected slot " + f1(H.pickInfo(pk).avg) + (t ? " · " + esc(t) : ""); }
  // a pick's likely landing spots and what each end is worth (the average alone hides a No. 1 and a No. 14 alike)
  function rangeNote(pk) { var r = H.pickRange && H.pickRange(pk); return r && r.hi > r.lo ? '<small class="note pr-r" title="The middle 80% of where it lands, where it conveys">' + r.lo + "–" + r.hi + "</small>" : ""; }
  function rangeVal(pk) { var r = H.pickRange && H.pickRange(pk); return r && r.hi > r.lo ? '<small class="note pr-r" title="Worth at each end of that range">' + money(r.vLo) + "–" + money(r.vHi) + "</small>" : ""; }
  function convCell(pk) {
    // no protection: it conveys every time (a group's pick goes to whoever the group's terms hand it, so no one share)
    if (!pk.prot) return pk.group ? '<small class="note" title="Who gets it depends on where every pick in its group lands: see Notes">by group</small>' : pk.owner === "OUT" ? "" : "100%";
    var f = H.fallback(pk), c = '<span class="tip" title="' + esc(H.pickFallbackText(pk)) + '">' + pct(H.pickInfo(pk).conveys) + "</span>";
    if (f.kind === "picks") return c + ' <small class="note">else two 2nds</small>';
    if (pk.newProt || f.kind === "second") return c + ' <small class="note">else a 2nd</small>';
    if (f.kind === "swap") return c + ' <small class="note">pick</small> · ' + pct(f.pSwap) + ' <small class="note">swap</small>';
    if (f.kind === "roll") return c + ' <small class="note">else ' + f.steps[0].y + "</small>";
    return c;
  }
  function poss(n) { return /s$/.test(n) ? n + "'" : n + "'s"; }
  function swapFor(tr, a) { return H.swapOf({ kind: "s", id: a.id, from: tr.sides[a.from], to: tr.sides[destOf(tr, a)] }); }
  function baseId(id) { return String(id).split("@")[0]; }
  // Salary matching at a glance: what comes in against what the rules let this team take back
  function gauge(r) {
    if (!r.inSal && !r.outSal) return "";
    var room = r.P2 <= CBA.cap(0), max = room ? null : r.outSal > 0 ? H.matchMax(r.outSal, r.post) : 0;
    var top = Math.max(r.inSal, max || 0, 1) * 1.08, ok = room || r.inSal <= (max || 0) + 1;
    return '<div class="gauge ' + (ok ? "ok" : "bad") + '"><div class="gbar"><b style="width:' + (r.inSal / top * 100).toFixed(1) + '%"></b>' + (max != null ? '<i style="left:' + (max / top * 100).toFixed(1) + '%" title="Most it can take back"></i>' : "") + "</div><small>" +
      (room ? "Takes back " + money(r.inSal) + " into cap room" : "Takes back <b>" + money(r.inSal) + "</b> of " + money(max) + " allowed" + (ok ? "" : ": " + money(r.inSal - max) + " too much")) + "</small></div>";
  }
  // When a deal fails, look for one or two roster players a team could add that make it legal, including players who
  // only become tradable later (shown with the date)
  function fixes(tr, chk) {
    var out = [], fail = tr.sides.filter(function (c) { return !chk.teams[c].ok; });
    var base = tr.assets.map(function (a) { return { kind: a.kind, id: a.id, amt: a.kind === "c" ? +a.id : 0, from: tr.sides[a.from], to: tr.sides[destOf(tr, a)] }; });
    var used = {}; tr.assets.forEach(function (a) { used[a.kind + ":" + a.id] = 1; });
    var budget = 160, seen = {};
    var tryAdd = function (k, to, players) {
      if (budget-- <= 0) return;
      var key = k + ">" + players.map(function (p) { return p.id; }).sort().join(",");
      if (seen[key]) return; seen[key] = 1;
      var mv = base.concat(players.map(function (p) { return { kind: "p", id: p.id, amt: 0, from: tr.sides[k], to: tr.sides[to] }; }));
      var t = H.checkTrade({ teams: tr.sides, moves: mv });
      if (!t.ok) return;
      var after = tr.sides.map(function (c) { return t.teams[c].after; }).filter(Boolean).sort().pop() || null;
      var waive = tr.sides.reduce(function (a, c) { return a + (t.teams[c].waive || 0); }, 0);
      out.push({ k: k, to: to, players: players, after: after, waive: waive, sal: players.reduce(function (a, p) { return a + H.salary(p, 0); }, 0), cost: players.reduce(function (a, p) { return a + Math.max(0, H.surplus(p).pv); }, 0) });
    };
    tr.sides.forEach(function (c, k) {
      var partner = tr.sides.map(function (x, j) { return j; }).filter(function (j) { return j !== k; })
        .sort(function (a, b) { return (fail.indexOf(tr.sides[b]) >= 0) - (fail.indexOf(tr.sides[a]) >= 0); })[0];
      var pool = Object.values(H.W.P).filter(function (p) { return p.t === c && !p.two && H.salary(p, 0) > 0 && !used["p:" + p.id]; }).sort(function (a, b) { return H.salary(a, 0) - H.salary(b, 0); });
      pool.forEach(function (p) { tryAdd(k, partner, [p]); });
      var mid = pool.filter(function (p) { return H.salary(p, 0) >= 2e6; }).slice(-10);
      for (var x = 0; x < mid.length; x++) for (var y = x + 1; y < mid.length; y++) tryAdd(k, partner, [mid[x], mid[y]]);
    });
    if (!out.length) return "";
    // a pair that includes a player who works alone adds nothing
    var soloOK = {}; out.forEach(function (f) { if (f.players.length === 1) soloOK[f.k + ":" + f.players[0].id] = 1; });
    out = out.filter(function (f) { return f.players.length === 1 || !f.players.some(function (p) { return soloOK[f.k + ":" + p.id]; }); });
    // fewest players, available now, no waivers, least salary
    out.sort(function (a, b) { return (a.players.length - b.players.length) || ((a.after ? 1 : 0) - (b.after ? 1 : 0)) || (a.waive - b.waive) || (a.cost - b.cost) || (a.sal - b.sal); });
    var pick = [], singles = 0, pairs = 0;
    out.forEach(function (f) { if (f.players.length === 1 ? singles < 3 : pairs < 3) { pick.push(f); if (f.players.length === 1) singles++; else pairs++; } });
    return '<div class="fixes"><b>Ways to make it work</b>' + pick.map(function (f) {
      return '<button type="button" class="fixbtn" data-picks="' + esc(f.players.map(function (p) { return "p:" + p.id; }).join(",")) + '" data-side="' + f.k + '" data-to="' + f.to + '">' + logo(tr.sides[f.k], 16) + " " + esc(team(tr.sides[f.k]).short) + " add " + f.players.map(function (p) { return esc(p.n) + " (" + money(H.salary(p, 0)) + ")"; }).join(" + ") +
        (f.after ? ' <span class="pill warn">after ' + esc(fmtShort(f.after)) + "</span>" : "") + (f.waive ? ' <span class="pill">waive ' + f.waive + "</span>" : "") + "</button>";
    }).join("") + "</div>";
  }
  function assetLine(a, tr, k, outgoing) {
    var to = destOf(tr, a), right = "", sub = "", label, protSel = "";
    if (a.kind === "p") {
      var p = H.W.P[a.id], last = H.lastYear(p), left = 0;
      for (var j = 0; j <= last; j++) left += H.salary(p, j);
      label = pname(p, outgoing ? 26 : 30);
      sub = esc(posOf(p)) + " · " + p.age + " · thru " + sname(last) + (p.c.opt && Object.keys(p.c.opt).length ? " (" + Object.keys(p.c.opt).map(function (j) { return p.c.opt[j] + " " + sname(+j).slice(2); }).join(", ") + ")" : "") + " · " + money(left) + " total";
      var kick = outgoing ? 0 : H.kicker(p);
      var ptv = H.tradeValue(p);
      right = '<b class="sal">' + money(H.salary(p, 0) + kick) + '<small class="' + (ptv >= 0 ? "pos" : "neg") + '" title="Trade value">' + signed(ptv) + " value</small></b>";
      sub = esc(posOf(p)) + " · age " + p.age + " · " + rt(H.rating(p, 0)) + " impact · then " + esc(H.faKind(p)) + '<span class="minis">' + contractYears(p, 0).map(function (y) {
        return '<span class="mini' + (y.opt ? " o-" + y.opt : "") + '"><i>' + sname(y.j).slice(2) + (y.opt ? " " + CBA.OPT_SHORT[y.opt] : "") + "</i>" + money(y.sal) + "</span>";
      }).join("") + "</span>";
      if (kick) sub += ' · <span class="pill warn">includes ' + money(kick) + " trade kicker</span>";
    } else if (a.kind === "k") {
      var pk = pickOf(a.id), base = H.W.picks.find(function (x) { return x.id === baseId(a.id); });
      label = '<span class="pl static">' + logo(pk.from, 26) + '<span class="nm">' + esc(H.pickName(pk)) + "</span></span>";
      sub = pickSub(pk) + (pk.note ? " · " + esc(pk.note) : "");
      if (outgoing && base && base.r === 1 && !base.prot) protSel = '<select class="protsel" data-prot="' + esc(baseId(a.id)) + '" aria-label="Protection" title="Protect the pick: if it lands in the range, it stays and turns into a second-rounder. The 3-2-1 lottery bars new top-12 to top-15 protections."><option value="">Unprotected</option>' + H.PROTECT.map(function (n) { return '<option value="' + n + '"' + (pk.newProt === n ? " selected" : "") + ">Top " + n + "</option>"; }).join("") + "</select>";
      right = '<b class="sal pkv" title="Trade value">' + signed((H.pickValue(pk, "prod") + H.pickValue(pk, "market")) / 2) + "<small>value</small></b>";
    } else if (a.kind === "s") {
      var sw = swapFor(tr, a);
      label = '<span class="pl static">' + logo(sw.from, 26) + '<span class="nm">' + esc(sw.y + " " + (sw.r === 1 ? "1st" : "2nd") + "-round swap") + "</span></span>";
      sub = esc(team(sw.holder).short) + " can take " + esc(poss(team(sw.from).short)) + " " + sw.y + " pick in place of its own if it lands higher" + (sw.ok ? "" : ' · <b class="neg">' + esc(sw.why) + "</b>");
      right = '<b class="sal pick">Swap</b>';
    } else {
      label = '<span class="pl static"><span class="cashicon">$</span><span class="nm">Cash</span></span>';
      sub = "Counts against the " + money(CBA.cashLimit(0)) + " a season each team can send and receive";
      right = '<b class="sal">' + money(+a.id) + "</b>";
    }
    var dest = outgoing && tr.sides.length > 2 ? '<span class="dchips" role="group" aria-label="Sends to"><i>to</i>' + tr.sides.map(function (c, j) { return j === k || !c ? "" : '<button type="button" class="dchip' + (j === to ? " on" : "") + '" data-destto="' + esc(a.kind + ":" + a.id) + "|" + j + '" title="To ' + esc(team(c).short) + '" style="--tc:' + esc(team(c).color) + '">' + logo(c, 18) + "</button>"; }).join("") + "</span>" : "";
    var from = !outgoing ? '<span class="fromtag">' + logo(tr.sides[a.from], 14) + " from " + esc(team(tr.sides[a.from]).short) + "</span>" : "";
    if (outgoing && a.kind !== "s") sub = a.kind === "p" ? esc(posOf(H.W.P[a.id])) + ", thru " + sname(H.lastYear(H.W.P[a.id])) : a.kind === "k" ? pickSub(pickOf(a.id)) + protSel : "";
    return '<li class="asset' + (outgoing ? " out" : "") + '"' + (outgoing ? ' draggable="true" data-akey="' + esc(a.kind + ":" + a.id) + '"' : "") + ">" + label + right + '<div class="asub">' + sub + from + "</div>" + (outgoing ? '<div class="aact">' + dest + '<button class="xbtn" data-rm="' + esc(a.kind + ":" + a.id) + '" aria-label="Remove">×</button></div>' : "") + "</li>";
  }
  // The trade card: what each team gets, in its colors, with a verdict, the money and a grade
  function grade(v, gross) { return H.gradeLetter(v, gross); }
  function tile(a, tr, k) {
    var fitTag = "";
    if (a.kind === "p" && tr.sides[k]) { var ft = H.fit(H.W.P[a.id], tr.sides[k]); if (ft.fills.length) fitTag = '<span class="fitpill" title="Strong where ' + esc(team(tr.sides[k]).short) + '\'s rotation is weak">Fills a need: ' + ft.fills.map(function (x) { return H.FIT_NAME[x]; }).join(", ") + "</span>"; }
    var from = tr.sides.length > 2 ? '<span class="tfrom">' + logo(tr.sides[a.from], 14) + " from " + esc(team(tr.sides[a.from]).short) + "</span>" : "";
    var rm = '<button type="button" class="trm" data-rm="' + esc(a.kind + ":" + a.id) + '" aria-label="Take out of the trade" title="Take out of the trade">×</button>';
    // what this piece is worth to the team getting it (the number its grade adds up)
    var dv = tr.sides[k] ? pieceValue(tr, a, tr.sides[k]) : null;
    var worth = dv == null ? "" : '<em class="tval ' + (dv >= 0 ? "pos" : "neg") + '" title="What ' + esc(a.kind === "p" ? "he is" : "it is") + " worth to the " + esc(team(tr.sides[k]).short) + ' in a deal, by their age lean, fit and cap room. The grade adds these up">' + signed(dv) + "<small>value</small></em>";
    if (a.kind === "p") {
      var p = H.W.P[a.id], last = H.lastYear(p), left = 0, kick = H.kicker(p);
      for (var j = 0; j <= last; j++) left += H.salary(p, j);
      var until = [p.tradeOk, p.noTrade].filter(function (d) { return d && H.asOf < d; }).sort().pop();
      var lock = until ? ' <span class="pill warn tlock" title="Can\'t be traded until then">' + esc(fmtShort(until)) + "</span>" : "";
      return '<div class="tile" data-p="' + esc(p.id) + '">' + face(p, 52) + '<div class="tl"><b>' + esc(p.n) + lock + injTag(p) + "</b><span>" + esc(posOf(p)) + ", " + p.age + " " + rchip(H.rating(p, 0)) + "</span><small>" + (last > 0 ? "Thru " + sname(last) + ", " + money(left) + " total" : "Expiring") + (H.faKind(p) === "RFA" ? ", then RFA" : "") + "</small>" + fitTag + from + '</div><div class="tsal">' + money(H.salary(p, 0) + kick) + "<small>" + (kick ? "salary, with kicker" : "salary") + "</small>" + worth + "</div>" + rm + "</div>";
    }
    if (a.kind === "k") {
      var pk = pickOf(a.id), info = H.pickInfo(pk);
      return '<div class="tile pk"><span class="tpk">' + logo(pk.from, 34) + '</span><div class="tl"><b>' + esc(H.pickName(pk)) + "</b><small title=\"" + esc(pk.note || "") + "\">" + pickSub(pk) + (pk.note && !pk.prot ? ", " + esc(pk.note.length > 70 ? pk.note.slice(0, 67) + "…" : pk.note) : "") + "</small>" + from + '</div><div class="tsal">' + (worth || money((H.pickValue(pk, "prod") + H.pickValue(pk, "market")) / 2) + "<small>value</small>") + "</div>" + rm + "</div>";
    }
    if (a.kind === "s") {
      var sw = swapFor(tr, a), mine = H.slotDist(sw.holder, sw.y, sw.r), theirs = H.slotDist(sw.from, sw.y, sw.r);
      var av = function (d) { return d.reduce(function (t, x) { return t + x[0] * x[1]; }, 0) / Math.max(1e-9, d.reduce(function (t, x) { return t + x[1]; }, 0)); };
      return '<div class="tile pk"><span class="tpk">' + logo(sw.from, 34) + '</span><div class="tl"><b>Swap of ' + sw.y + " " + (sw.r === 1 ? "1sts" : "2nds") + " with " + esc(team(sw.from).short) + "</b><small>Takes theirs if it lands higher: theirs projects " + f1(av(theirs)) + ", its own " + f1(av(mine)) + (sw.ok ? "" : ". " + esc(sw.why)) + "</small>" + from + '</div><div class="tsal">' + (worth || "Swap") + "</div>" + rm + "</div>";
    }
    return '<div class="tile pk"><span class="tpk cash">$</span><div class="tl"><b>Cash</b><small>Counts against the ' + money(CBA.cashLimit(0)) + " limit</small>" + from + '</div><div class="tsal">' + money(+a.id) + "</div>" + rm + "</div>";
  }
  // One piece's worth to a team (H.dealValue: the team's own read, what its grade adds up)
  function pieceValue(tr, a, c) { return H.dealValue(c, { kind: a.kind, id: a.id, amt: a.kind === "c" ? +a.id : 0, from: tr.sides[a.from], to: tr.sides[destOf(tr, a)] }); }
  function pieceName(tr, a) {
    if (a.kind === "p") return H.W.P[a.id].n;
    if (a.kind === "k") return H.pickName(pickOf(a.id));
    if (a.kind === "s") { var sw = swapFor(tr, a); return sw.y + " " + (sw.r === 1 ? "1st" : "2nd") + "-round swap"; }
    return money(+a.id) + " cash";
  }
  function fmtShort(d) { var m = /^(\d{4})-(\d\d)-(\d\d)/.exec(d || ""); return m ? ["Jan.", "Feb.", "March", "April", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."][+m[2] - 1] + " " + (+m[3]) : d; }
  // how each team gets it done under the cap rules, and where it lands
  function capDetail(c, r, s) {
    var t = H.W.T[c], rep = H.tools(c, 0).rep, P0 = r.P, P2 = r.P2, tax = CBA.tax(0), a1 = CBA.a1(0), a2 = CBA.a2(0), lines = [], sol = r.sol || {};
    var nameOf = function (id) { return esc((H.W.P[id] || {}).n || id); };
    // salary mechanics
    if (sol.room) lines.push("Absorbs the incoming salary into cap room.");
    (sol.subs || []).forEach(function (sb) {
      if (sb.tpe) { var tp = (t.tpes || []).find(function (x) { return x.id === sb.tpe; }) || {}; lines.push("Takes " + sb.in.map(nameOf).join(" and ") + " (" + money(sb.inSal) + ") into its " + money(sb.tpeAmt) + " trade exception" + (tp.from ? " from " + esc(tp.from) : "") + "."); }
      else if (sb.agg) lines.push("Combines " + sb.out.map(nameOf).join(" + ") + " (" + money(sb.outSal) + ") to take back " + sb.in.map(nameOf).join(" and ") + " (" + money(sb.inSal) + ").");
      else lines.push("Matches " + sb.out.map(nameOf).join("") + " (" + money(sb.outSal) + ") for " + sb.in.map(nameOf).join(" and ") + " (" + money(sb.inSal) + ").");
    });
    (sol.newTpes || []).filter(function (x) { return x.amt >= 250000; }).forEach(function (x) { lines.push("Creates a new " + money(x.amt) + " trade exception from " + nameOf(x.from) + (x.partial ? " (the difference)" : "") + ", good for a year."); });
    if (r.newHard) lines.push("Hard-caps them at the " + esc(CBA.LEVEL_NAME[r.newHard]) + " for the rest of the season.");
    // where they land
    var w = [], was = CBA.status(P0, 0), now = CBA.status(P2, 0), order = { room: 0, over: 1, tax: 2, a1: 3, a2: 4 };
    if (P2 > tax && P0 <= tax) w.push('<b class="neg">Moves into the tax</b>, ' + money(P2 - tax) + " over");
    else if (P2 <= tax && P0 > tax) w.push('<b class="pos">Gets out of the tax</b>, ' + money(tax - P2) + " under");
    else if (P2 > tax) w.push("In the tax, " + money(P2 - tax) + " over (was " + money(P0 - tax) + ")");
    else w.push(money(tax - P2) + " under the tax (was " + money(tax - P0) + ")");
    if (P2 > a2) w.push('<b class="neg">over the second apron</b> by ' + money(P2 - a2));
    else if (P2 > a1) w.push((order[was] < 3 ? '<b class="neg">over the first apron</b>' : "over the first apron") + " by " + money(P2 - a1) + ", " + money(a2 - P2) + " under the second");
    else if (P2 > tax) w.push(money(a1 - P2) + " under the first apron");
    w.push(rep ? "a repeat taxpayer" : "not a repeater");
    var taxLine = s.taxBefore || s.taxAfter ? "Tax bill " + money(s.taxBefore) + " → " + money(s.taxAfter) + (s.taxAfter !== s.taxBefore ? ' (<b class="' + (s.taxAfter < s.taxBefore ? "pos" : "neg") + '">' + (s.taxAfter < s.taxBefore ? "saves " : "adds ") + money(Math.abs(s.taxBefore - s.taxAfter)) + "</b>)" : "") : "";
    var strip = "";
    if (s.dPay && s.dPay.some(function (x) { return Math.abs(x) >= 1e5; })) {
      var later = s.dPay.slice(1).reduce(function (a, x) { return a + x; }, 0);
      strip = '<div class="paystrip" aria-label="Payroll change by season">' + s.dPay.map(function (x, j) {
        return '<span class="' + (Math.abs(x) < 1e5 ? "z" : x > 0 ? "neg" : "pos") + '"><i>' + sname(j).slice(2) + "</i>" + (Math.abs(x) < 1e5 ? "—" : (x > 0 ? "+" : "-") + money(Math.abs(x))) + "</span>";
      }).join("") + "</div>" + (Math.abs(later) >= 1e6 ? '<p class="capw">' + (later > 0 ? '<b class="neg">Takes on ' + money(later) + "</b> in salary after this season" : '<b class="pos">Clears ' + money(-later) + "</b> in salary after this season") + (s.dTax && s.dTax.slice(1).some(function (x) { return Math.abs(x) >= 1e5; }) ? ", with " + (s.dTax.slice(1).reduce(function (a, x) { return a + x; }, 0) >= 0 ? "tax savings of " : "added tax of ") + money(Math.abs(s.dTax.slice(1).reduce(function (a, x) { return a + x; }, 0))) + " on salary already committed" : "") + ".</p>" : "") + (s.taxRows && s.taxRows.some(function (r) { return r.bill > 0 && r.bill - r.counted >= 1e6; }) ? '<p class="capw note">Tax savings count up to what shedding the salary another way would cost (about 40 cents a dollar over the line, 60 this season), since a team over the tax can usually get under in some other deal: ' + money(s.taxRows.reduce(function (a, r) { return a + Math.max(0, r.bill); }, 0)) + " in real bills, " + money(s.taxRows.reduce(function (a, r) { return a + Math.max(0, r.counted); }, 0)) + " counted.</p>" : "");
    }
    return '<div class="capd">' + strip + '<p class="capw">' + w.join("; ") + "." + (taxLine ? " " + taxLine + "." : "") + "</p>" + (lines.length ? '<ul class="caph">' + lines.map(function (x) { return "<li>" + x + "</li>"; }).join("") + "</ul>" : "") + "</div>";
  }
  // Crossing the tax line or an apron this season (H.lineEffect): a label, and why it's worth what it is
  var LINE_LBL = { intotax: "Into the tax", undertax: "Under the tax", overa1: "Over the first apron", undera1: "Under the first apron", overa2: "Over the second apron", undera2: "Under the second apron" };
  function lineTip(n) {
    if (n.k === "intotax" || n.k === "undertax") return (n.k === "intotax" ? "Gives up" : "Gets") + " its share of this season's tax payout (about " + money(n.share) + ", half the league's tax split among the teams under the line)" + (n.repCost ? (n.k === "intotax" ? ", and makes next season a repeater year (" : ", and keeps next season off repeater rates (") + money(n.repCost) + " in tax at next season's weight)" : "") + ". The bill itself is under Tax.";
    return (n.k.indexOf("over") === 0 ? "Loses" : "Gets back") + " flexibility: " + (n.k.slice(-2) === "a1" ? "taking back more salary than it sends, older trade exceptions and the full mid-level" : "aggregating salaries, cash in trades and, in time, a frozen first") + ". A judgment, " + money(Math.abs(n.v)) + ".";
  }
  // one line of the grade's ledger: what it is on the left, the dollars on the right
  function gchip(lbl, v, tip) { return '<span class="' + (v >= 0 ? "pos" : "neg") + '" title="' + esc(tip) + '"><em>' + lbl + "</em><b>" + signed(v) + "</b></span>"; }
  function tradeCard(tr, chk, sum, moves) {
    var n = tr.sides.length, fails = tr.sides.filter(function (c) { return !chk.teams[c].ok; });
    var after = tr.sides.map(function (c) { return chk.teams[c].after; }).filter(Boolean).sort().pop();
    var trm = { teams: tr.sides, moves: moves };
    var cls = !chk.ok ? "bad" : after ? "wait" : "ok";
    var html = '<div class="tcard tb-card" id="tb-card"><div class="tb-cardh"><b>Who gets what</b><span>' + (cls === "bad" ? fails.map(function (c) { return esc(team(c).short); }).join(" and ") + (fails.length === 1 ? " fails" : " fail") + " the cap rules" : cls === "wait" ? "Works starting " + fmtShort(after) : "Every team passes the cap rules") + '</span></div><div class="tcard-cols n' + n + '">';
    tr.sides.forEach(function (c, k) {
      var t = team(c), r = chk.teams[c], s = sum[c], gd = H.tradeGrade(c, trm, sum), g = grade(gd.total, gd.gross), inc = tr.assets.filter(function (a) { return destOf(tr, a) === k && a.from !== k; }), out = tr.assets.filter(function (a) { return a.from === k; });
      var tierName = { contend: "Contender", middle: "In the middle", rebuild: "Rebuilding" }[gd.tier];
      var why = "Value by their own situation " + signed(gd.value) + (gd.wins ? ", wins this season " + signed(gd.wins) : "") + (gd.tax ? ", luxury tax " + signed(gd.tax) : "");
      var billSum = (sum[c].dTax || []).reduce(function (a, x) { return a + x; }, 0);
      if (gd.tax && billSum > 0 && billSum - gd.tax >= 1e6) why += " (the real bills drop " + money(billSum) + ", but savings count only up to what getting under another way would cost)";
      html += '<section class="tside" style="--tc:' + esc(t.color) + '"><header><span class="twater" aria-hidden="true">' + logo(c, 150) + '</span><span class="tlogo">' + logo(c, 52) + '</span><div class="tname"><small>' + esc(t.city || "") + "</small><b>" + esc(t.short) + "</b><em>" + tierName + "</em>" + (H.teamNeeds(c).top.length ? '<span class="tneeds">Needs ' + H.teamNeeds(c).top.map(function (x) { return H.FIT_NAME[x]; }).join(", ") + "</span>" : "") + '</div><span class="grade g' + g.charAt(0) + '" title="' + esc(why) + '">' + g + "</span></header>" +
        '<div class="tb-gchips">' + gchip("Value", gd.value, "What it gets minus what it gives up, each piece at its worth to this team (age lean, fit and cap room)") + (Math.abs(gd.dw) >= 0.05 || Math.abs(gd.dT || 0) >= 0.002 ? '<span class="' + (!gd.wins ? "nil" : gd.wins >= 0 ? "pos" : "neg") + '" title="' + (gd.tier !== "rebuild" ? "This season, by what it does to the title and playoff odds: " + money(H.WINNOW.TITLE_V) + " a title, " + money(H.WINNOW.PO_V) + " a playoff spot and " + money(H.WINNOW.WIN_V) + " a win" : "Rebuilding, so this season doesn't move its grade") + '"><em>' + (gd.dw >= 0 ? "+" : "") + f1(gd.dw) + " wins this season" + oddsTxt(gd) + "</em><b>" + (gd.wins ? signed(gd.wins) : "not counted") + "</b></span>" : "") + (Math.abs(gd.tax) >= 0.5e6 ? gchip(gd.tax >= 0 ? "Tax saved" : "Tax added", gd.tax, "Luxury tax saved or added, every season the contracts run") : "") + (gd.lines || []).map(function (n) { return gchip(LINE_LBL[n.k], n.v, lineTip(n)); }).join("") + '<span class="tb-gt ' + (gd.total >= 0 ? "pos" : "neg") + '"><em>Net for the ' + esc(t.short) + "</em><b>" + signed(gd.total) + "</b></span></div>" +
        '<div class="tget"><h5>Gets</h5>' + (inc.length ? inc.map(function (a) { return tile(a, tr, k); }).join("") : '<p class="tb-none">Nothing coming back yet. Add a piece from another team and point it here.</p>') + "</div>" +
        (out.length ? '<div class="tgive"><h5>Gives up</h5><ul>' + out.map(function (a) { var v = pieceValue(tr, a, c); return "<li><span>" + esc(pieceName(tr, a)) + '</span><b class="' + (v >= 0 ? "" : "pos") + '" title="' + (v >= 0 ? "What it's worth to the " + esc(t.short) + ", so what they lose" : "Under zero to the " + esc(t.short) + ": moving it is a gain") + '">' + (v >= 0 ? money(v) : "sheds " + money(-v)) + "</b></li>"; }).join("") + "</ul></div>" : '<div class="tgive none"></div>') +
        '<footer><p class="tverdict ' + (r.ok ? (r.after ? "wait" : "ok") : "bad") + '">' + (r.ok ? (r.after ? "◷ Works for " + esc(t.short) + " starting " + fmtShort(r.after) : "✓ Works for " + esc(t.short)) : (r.msgs.length ? "✕ " + esc(r.msgs[0]) + (r.msgs.length > 1 ? '<details class="moremsg"><summary>' + (r.msgs.length - 1) + " more reason" + (r.msgs.length > 2 ? "s" : "") + "</summary>" + r.msgs.slice(1).map(function (m) { return "✕ " + esc(m); }).join("<br>") + "</details>" : "") : "✕ Fails the cap rules")) + "</p>" +
        (r.notes && r.notes.length ? '<ul class="tnotes">' + r.notes.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>" : "") +
        '<dl class="tnums"><div><dt>Payroll</dt><dd>' + money(r.P) + " → <b>" + money(r.P2) + '</b></dd></div><div><dt>Wins this season</dt><dd>' + f1(s.winsBefore) + " → <b>" + f1(s.winsAfter) + '</b> <span class="' + (gd.dw >= 0 ? "pos" : "neg") + '">' + (gd.dw >= 0 ? "+" : "") + f1(gd.dw) + "</span></dd></div>" +
        "</dl>" + gauge(r) + '<details class="tb-capx"><summary>How it works under the cap</summary>' + capDetail(c, r, s) + "</details></footer></section>";
    });
    return html + "</div></div>";
  }
  // ---------- the trade snap: the trade card as a picture to share ----------
  // Drawn on a canvas so it saves as one PNG. ESPN's logo and headshot servers allow cross-origin drawing.
  function snapImg(src) {
    return new Promise(function (res) {
      if (!src) { res(null); return; }
      var im = new Image(), done = false;
      im.crossOrigin = "anonymous";
      im.onload = function () { if (!done) { done = true; res(im); } };
      im.onerror = function () { if (!done) { done = true; res(null); } };
      setTimeout(function () { if (!done) { done = true; res(null); } }, 6000);
      im.src = src;
    });
  }
  function logoSrc(c) { return "https://a.espncdn.com/combiner/i?img=/i/teamlogos/nba/500/" + team(c).espn + ".png&w=160&h=160"; }
  function headSrc(p) {
    var id = p.espn || (window.DSFaces.find && window.DSFaces.find("nba", p.n));
    return id ? window.DSFaces.url("nba", id, { size: 80 }) : "";
  }
  function fit(ctx, txt, w) {
    if (ctx.measureText(txt).width <= w) return txt;
    while (txt.length > 1 && ctx.measureText(txt + "…").width > w) txt = txt.slice(0, -1);
    return txt + "…";
  }
  function rrect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function circleImg(ctx, im, x, y, d, bg, ini, cover) {
    ctx.save(); ctx.beginPath(); ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2); ctx.closePath(); ctx.fillStyle = bg; ctx.fill(); ctx.clip();
    if (im) {
      if (cover) { var sw = im.width, sh = im.height, sc = Math.max(d / sw, d / sh) * 1.25; ctx.drawImage(im, x + d / 2 - sw * sc / 2, y + d - sh * sc + d * 0.06, sw * sc, sh * sc); }
      else { var pad = d * 0.14; ctx.drawImage(im, x + pad, y + pad, d - 2 * pad, d - 2 * pad); }
    } else if (ini) { ctx.fillStyle = /^#(fff|ECEBE6)/i.test(bg) ? "#56637A" : "#fff"; ctx.font = "700 " + Math.round(d * 0.36) + "px Barlow, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(ini, x + d / 2, y + d / 2 + 1); }
    ctx.restore();
  }
  function snapTrade(tr, chk, sum) {
    var n = tr.sides.length, colW = 380, gap = 18, pad = 28, W = Math.max(1080, pad * 2 + n * colW + (n - 1) * gap);
    colW = (W - pad * 2 - (n - 1) * gap) / n;
    var incs = tr.sides.map(function (c, k) { return tr.assets.filter(function (a) { return destOf(tr, a) === k && a.from !== k; }); });
    var rows = Math.max(1, Math.max.apply(null, incs.map(function (x) { return x.length; }))), TILE = 92;
    var H0 = 96, HEAD = 104, FOOT = 128, Hh = H0 + 22 + HEAD + 36 + rows * TILE + FOOT + 64;
    var load = [];
    tr.sides.forEach(function (c, k) {
      load.push(snapImg(logoSrc(c)));
      incs[k].forEach(function (a) { load.push(snapImg(a.kind === "p" ? headSrc(H.W.P[a.id]) : a.kind === "k" ? logoSrc(pickOf(a.id).from) : a.kind === "s" ? logoSrc(tr.sides[a.from]) : "")); });
    });
    var fonts = document.fonts && document.fonts.load ? Promise.all(["800 30px Besley", "700 20px Barlow", "700 22px 'Barlow Condensed'"].map(function (f) { return document.fonts.load(f).catch(function () {}); })) : Promise.resolve();
    return Promise.all([fonts, window.DSFaces.load ? window.DSFaces.load("nba") : null]).then(function () { return Promise.all(load); }).then(function (ims) {
      var S = 2, cv = document.createElement("canvas");
      cv.width = W * S; cv.height = Hh * S;
      var ctx = cv.getContext("2d"); ctx.scale(S, S);
      ctx.fillStyle = "#F5F4F0"; ctx.fillRect(0, 0, W, Hh);
      // title bar
      ctx.fillStyle = "#002244"; ctx.fillRect(0, 0, W, H0);
      ctx.fillStyle = "#C60C30"; ctx.fillRect(0, H0 - 5, W, 5);
      ctx.fillStyle = "#fff"; ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
      ctx.font = "800 34px Besley, Georgia, serif"; ctx.fillText(n > 2 ? n + "-team trade" : "The trade", pad, 52);
      ctx.font = "600 15px Barlow, sans-serif"; ctx.fillStyle = "rgba(255,255,255,.75)"; ctx.fillText("NBA Hub, " + H.asOf, pad, 76);
      var vt = chk.ok ? "✓  Trade works" : "✕  Doesn't work";
      ctx.font = "700 18px Barlow, sans-serif"; var vw = ctx.measureText(vt).width + 32;
      rrect(ctx, W - pad - vw, 30, vw, 38, 19); ctx.fillStyle = chk.ok ? "#16804A" : "#C0392B"; ctx.fill();
      ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.fillText(vt, W - pad - vw / 2, 55);
      var ii = 0, y0 = H0 + 22;
      tr.sides.forEach(function (c, k) {
        var t = team(c), r = chk.teams[c], sm = sum[c], gdS = H.tradeGrade(c, { teams: tr.sides, moves: tr.assets.map(function (a) { return { kind: a.kind, id: a.id, amt: a.kind === "c" ? +a.id : 0, from: tr.sides[a.from], to: tr.sides[destOf(tr, a)] }; }) }, sum), bvs = gdS.total, g = grade(bvs, gdS.gross), x = pad + k * (colW + gap), colH = HEAD + 36 + rows * TILE + FOOT;
        ctx.save(); ctx.shadowColor = "rgba(0,34,68,.10)"; ctx.shadowBlur = 16; ctx.shadowOffsetY = 3; rrect(ctx, x, y0, colW, colH, 16); ctx.fillStyle = "#fff"; ctx.fill(); ctx.restore();
        ctx.save(); rrect(ctx, x, y0, colW, colH, 16); ctx.clip();
        ctx.fillStyle = t.color; ctx.fillRect(x, y0, colW, HEAD);
        ctx.fillStyle = "rgba(255,255,255,.28)"; ctx.fillRect(x, y0 + HEAD - 4, colW, 4);
        ctx.restore();
        ctx.save(); ctx.shadowColor = "rgba(0,0,0,.25)"; ctx.shadowBlur = 6; ctx.beginPath(); ctx.arc(x + 20 + 32, y0 + HEAD / 2, 32, 0, Math.PI * 2); ctx.fillStyle = "#fff"; ctx.fill(); ctx.restore();
        circleImg(ctx, ims[ii++], x + 20, y0 + HEAD / 2 - 32, 64, "#fff", c);
        ctx.textAlign = "left"; ctx.fillStyle = "#fff";
        ctx.font = "700 12px Barlow, sans-serif"; ctx.fillText((t.city || "").toUpperCase().split("").join(String.fromCharCode(8202)), x + 100, y0 + 42);
        ctx.font = "800 28px Besley, Georgia, serif"; ctx.fillText(fit(ctx, t.short, colW - 100 - 76), x + 100, y0 + 74);
        // grade
        var gc = { A: ["#D4EFD9", "#17663A"], B: ["#EEF4C9", "#4F6A00"], C: ["#FBE5CC", "#9A5B00"], D: ["#F9D9D9", "#A32020"], F: ["#F9D9D9", "#A32020"] }[g.charAt(0)];
        rrect(ctx, x + colW - 72, y0 + HEAD / 2 - 28, 56, 56, 12); ctx.fillStyle = gc[0]; ctx.fill();
        ctx.fillStyle = gc[1]; ctx.font = "800 26px Besley, Georgia, serif"; ctx.textAlign = "center"; ctx.fillText(g, x + colW - 44, y0 + HEAD / 2 + 9);
        // receives
        ctx.textAlign = "left"; ctx.fillStyle = "#66717F"; ctx.font = "700 12px Barlow, sans-serif"; ctx.fillText("RECEIVES", x + 20, y0 + HEAD + 26);
        var ty = y0 + HEAD + 36;
        if (!incs[k].length) { ctx.fillStyle = "#66717F"; ctx.font = "500 15px Barlow, sans-serif"; ctx.fillText("Nothing", x + 20, ty + 40); }
        incs[k].forEach(function (a, j) {
          var yy = ty + j * TILE, im = ims[ii++];
          if (j) { ctx.fillStyle = "#E8EAED"; ctx.fillRect(x + 16, yy, colW - 32, 1); }
          var title, sub, sub2, right, injLbl = "";
          if (a.kind === "p") {
            var p = H.W.P[a.id], last = H.lastYear(p);
            circleImg(ctx, im, x + 16, yy + 12, 66, team(p.t).color, window.DSFaces.initials(p.n), true);
            title = p.n; sub = posOf(p) + ", age " + p.age + ", " + rt(H.rating(p, 0)) + " impact"; sub2 = last > 0 ? "Thru " + sname(last) : "Expiring"; right = money(H.salary(p, 0) + H.kicker(p));
            var ij = H.injuryTag(p); injLbl = ij ? (ij.season ? "OUT FOR SEASON" : (INJ_WORD[ij.code] || (ij.dtd ? "Questionable" : "Out")).toUpperCase()) : "";
          } else if (a.kind === "k") {
            var pk = pickOf(a.id);
            circleImg(ctx, im, x + 16, yy + 12, 66, "#ECEBE6", pk.from);
            title = H.pickName(pk); sub = "Projected slot " + f1(H.pickInfo(pk).avg); sub2 = ""; right = "Pick";
          } else if (a.kind === "s") {
            var swp = swapFor(tr, a);
            circleImg(ctx, im, x + 16, yy + 12, 66, "#ECEBE6", swp.from);
            title = "Swap of " + swp.y + " " + (swp.r === 1 ? "1sts" : "2nds") + " with " + team(swp.from).short; sub = "Takes theirs if it lands higher"; sub2 = ""; right = "Swap";
          } else {
            circleImg(ctx, null, x + 16, yy + 12, 66, "#16804A", "$");
            title = "Cash"; sub = ""; sub2 = ""; right = money(+a.id);
          }
          if (n > 2) sub2 = (sub2 ? sub2 + ", " : "") + "from " + team(tr.sides[a.from]).short;
          ctx.font = "700 21px 'Barlow Condensed', sans-serif"; var rw = ctx.measureText(right).width;
          ctx.fillStyle = "#002244"; ctx.textAlign = "right"; ctx.fillText(right, x + colW - 18, yy + 52);
          ctx.textAlign = "left"; ctx.font = "700 18px Barlow, sans-serif";
          var tmax = colW - 100 - rw - 30;
          if (injLbl) { ctx.font = "700 11px 'Barlow Condensed', sans-serif"; var iw = ctx.measureText(injLbl).width + 12; ctx.font = "700 18px Barlow, sans-serif"; tmax -= iw + 8; }
          var tt = fit(ctx, title, tmax); ctx.fillText(tt, x + 96, yy + 38);
          if (injLbl) {
            var tx = x + 96 + ctx.measureText(tt).width + 8;
            ctx.fillStyle = injLbl === "DAY-TO-DAY" ? "#FBE5CC" : "#B42525"; rrect(ctx, tx, yy + 24, iw, 18, 5); ctx.fill();
            ctx.fillStyle = injLbl === "DAY-TO-DAY" ? "#8A5300" : "#FFFFFF"; ctx.font = "700 11px 'Barlow Condensed', sans-serif"; ctx.fillText(injLbl, tx + 6, yy + 37);
          }
          ctx.fillStyle = "#56637A"; ctx.font = "500 14px Barlow, sans-serif"; ctx.fillText(fit(ctx, sub, colW - 100 - rw - 30), x + 96, yy + 59);
          if (sub2) { ctx.fillStyle = "#66717F"; ctx.font = "500 13px Barlow, sans-serif"; ctx.fillText(fit(ctx, sub2, colW - 100 - rw - 30), x + 96, yy + 78); }
        });
        // footer
        var fy = y0 + HEAD + 36 + rows * TILE;
        ctx.save(); rrect(ctx, x, y0, colW, colH, 16); ctx.clip(); ctx.fillStyle = "#ECEBE6"; ctx.fillRect(x, fy, colW, FOOT); ctx.restore();
        ctx.fillStyle = r.ok ? "#16804A" : "#C0392B"; ctx.font = "700 14px Barlow, sans-serif"; ctx.textAlign = "left";
        ctx.fillText(fit(ctx, r.ok ? "✓ Works for " + t.short : "✕ " + (r.msgs[0] || "Fails the cap rules"), colW - 36), x + 18, fy + 26);
        var cell = function (lbl, val, cx, cy, col) {
          ctx.fillStyle = "#66717F"; ctx.font = "700 11px Barlow, sans-serif"; ctx.fillText(lbl, cx, cy);
          ctx.fillStyle = col || "#002244"; ctx.font = "600 17px 'Barlow Condensed', sans-serif"; ctx.fillText(fit(ctx, val, colW / 2 - 26), cx, cy + 21);
        };
        var dw = sm.winsAfter - sm.winsBefore;
        cell("PAYROLL", money(H.payroll(c, 0)) + " → " + money(r.P2), x + 18, fy + 54);
        cell("WINS THIS SEASON", f1(sm.winsBefore) + " → " + f1(sm.winsAfter) + " (" + (dw >= 0 ? "+" : "") + f1(dw) + ")", x + colW / 2 + 6, fy + 54);
        cell("VALUE", signed(bvs), x + 18, fy + 98, bvs >= 0 ? "#16804A" : "#C0392B");
        cell("SALARY IN / OUT", money(r.inSal) + " / " + money(r.outSal), x + colW / 2 + 6, fy + 98);
      });
      ctx.fillStyle = "#56637A"; ctx.font = "600 14px Barlow, sans-serif"; ctx.textAlign = "left";
      ctx.fillText("Checked against the 2023 CBA. Grades weigh value by each team's situation, wins and luxury tax.", pad, Hh - 26);
      ctx.textAlign = "right"; ctx.fillStyle = "#002244"; ctx.font = "700 15px Barlow, sans-serif"; ctx.fillText("davidsolar.dev/nba", W - pad, Hh - 26);
      return cv;
    });
  }
  function openSnap() {
    var tr = tradeState();
    if (!tr.sides.every(Boolean) || !tr.assets.length) return;
    var moves = tr.assets.map(function (a) { return { kind: a.kind, id: a.id, amt: a.kind === "c" ? +a.id : 0, from: tr.sides[a.from], to: tr.sides[destOf(tr, a)] }; });
    var chk = H.checkTrade({ teams: tr.sides, moves: moves }), sum = H.tradeSummary({ teams: tr.sides, moves: moves });
    cardBody.innerHTML = '<div class="snapbox"><h3>Share this trade</h3><p class="note">Drawing the picture…</p></div>';
    if (!card.open) card.showModal();
    var name = "trade-" + tr.sides.join("-").toLowerCase() + ".png";
    snapTrade(tr, chk, sum).then(function (cv) {
      cv.toBlob(function (blob) {
        if (!blob) { cardBody.innerHTML = '<div class="snapbox"><h3>Share this trade</h3><p class="note">Couldn\'t draw the picture in this browser. Copy the link instead.</p></div>'; return; }
        var url = URL.createObjectURL(blob), file = null;
        try { file = new File([blob], name, { type: "image/png" }); } catch (e) { /* old browser */ }
        var canShare = file && navigator.canShare && navigator.canShare({ files: [file] });
        cardBody.innerHTML = '<div class="snapbox"><h3>Share this trade</h3><img class="snapimg" src="' + url + '" alt="The trade card as a picture"><p class="snapbtns">' +
          (canShare ? '<button class="btn" data-snapshare>Share</button> ' : "") + '<a class="btn" href="' + url + '" download="' + name + '">Download</a> <button class="btn" data-copy>Copy link</button></p></div>';
        var sh = cardBody.querySelector("[data-snapshare]");
        if (sh) sh.addEventListener("click", function () { navigator.share({ files: [file], title: "NBA trade", url: location.href }).catch(function () {}); });
        var cp = cardBody.querySelector("[data-copy]");
        cp.addEventListener("click", function () { try { navigator.clipboard.writeText(location.href); cp.textContent = "Link copied"; } catch (x) { /* no clipboard */ } });
      }, "image/png");
    });
  }

  var tradePicking = -1;
  function teamGrid(k, taken) {
    return '<div class="tgrid">' + H.codes.slice().sort(function (a, b) { return team(a).name.localeCompare(team(b).name); }).map(function (c) {
      var used = taken.indexOf(c) >= 0;
      return '<button type="button" class="tg' + (used ? " used" : "") + '"' + (used ? " disabled" : "") + ' data-setteam="' + k + ":" + c + '" title="' + esc(team(c).name) + '">' + logo(c, 30) + "<span>" + esc(c) + "</span></button>";
    }).join("") + "</div>";
  }
  var tradeTab = {}, tradeMob = 0;
  // The team picker: a player search (loads his team with him in the deal) over a compact logo grid
  function teamPick(k, taken) {
    return '<div class="tb-pick"><label class="tb-find"><span>Start from a player</span><input list="tbplayers" data-tpfind="' + k + '" placeholder="Type a name"></label><p class="tb-or">or pick a team</p>' +
      '<div class="tb-tgrid">' + H.codes.slice().sort(function (a, b) { return team(a).name.localeCompare(team(b).name); }).map(function (c) {
        var used = taken.indexOf(c) >= 0;
        return '<button type="button" class="tb-tg' + (used ? " used" : "") + '"' + (used ? " disabled" : "") + ' data-setteam="' + k + ":" + c + '" title="' + esc(team(c).name) + '">' + logo(c, 26) + "<span>" + esc(c) + "</span></button>";
      }).join("") + "</div></div>";
  }
  // The verdict bar: stays in view while you build. Each team's grade, whether it works, and its salary matching
  function verdictBar(tr, chk, sum, moves) {
    var after = tr.sides.map(function (c) { return chk.teams[c].after; }).filter(Boolean).sort().pop();
    var cls = !chk.ok ? "bad" : after ? "wait" : "ok", trm = { teams: tr.sides, moves: moves };
    var fails = tr.sides.filter(function (c) { return !chk.teams[c].ok; });
    var head = cls === "bad" ? "Doesn't work" : cls === "wait" ? "Works " + fmtShort(after) : "Trade works";
    var why = cls === "bad" ? fails.map(function (c) { var r = chk.teams[c]; var msg = r.msgs[0] || "fails the cap rules", nm = team(c).name; return msg.indexOf(nm) === 0 ? esc(msg) : esc(team(c).short) + ": " + esc(msg); }).join(" · ") : cls === "wait" ? "Someone in it can't be traded until then" : "Every team passes the cap rules";
    var chips = tr.sides.map(function (c) {
      var r = chk.teams[c], gd = H.tradeGrade(c, trm, sum), g = grade(gd.total, gd.gross);
      var room = r.P2 <= CBA.cap(0), max = room ? null : r.outSal > 0 ? H.matchMax(r.outSal, r.post) : 0;
      var top = Math.max(r.inSal, max || 0, 1), okm = room || r.inSal <= (max || 0) + 1;
      var meter = r.inSal || r.outSal ? '<span class="tb-m ' + (okm ? "ok" : "bad") + '" title="' + esc(room ? "Takes back " + money(r.inSal) + " into cap room" : "Takes back " + money(r.inSal) + " of " + money(max) + " allowed") + '"><b style="width:' + Math.min(100, r.inSal / top * 100).toFixed(0) + '%"></b></span>' : "";
      return '<span class="tb-chip ' + (r.ok ? (r.after ? "wait" : "ok") : "bad") + '" style="--tc:' + esc(team(c).color) + '">' + logo(c, 22) + '<span class="tb-cn"><b>' + esc(c) + "</b><small>" + (r.ok ? (r.after ? "◷ " + fmtShort(r.after) : "✓ works") : "✕ fails") + "</small>" + meter + '</span><span class="grade sm g' + g.charAt(0) + '" title="' + esc(team(c).short + ": " + signed(gd.total) + " by its own situation") + '">' + g + "</span></span>";
    }).join("");
    return '<div class="tb-bar ' + cls + '"><div class="tb-st"><b>' + head + "</b><small>" + why + '</small></div><div class="tb-chips">' + chips + '</div><div class="tb-act"><a class="btn" href="#tb-card" data-tbjump>Details</a><button class="btn" data-copy>Copy link</button><button class="btn" data-snap>Image</button></div></div>';
  }
  function tradePage() {
    var tr = tradeState(), n = tr.sides.length, ready = tr.sides.every(Boolean);
    if (tradeMob >= n) tradeMob = 0;
    var moves = ready ? tr.assets.map(function (a) { return { kind: a.kind, id: a.id, amt: a.kind === "c" ? +a.id : 0, from: tr.sides[a.from], to: tr.sides[destOf(tr, a)] }; }) : [];
    var chk = ready && moves.length ? H.checkTrade({ teams: tr.sides, moves: moves }) : null;
    var sum = chk ? H.tradeSummary({ teams: tr.sides, moves: moves }) : null;
    var html = '<div class="tb"><h2 class="sec">Trade Builder</h2><p class="lede">Up to five teams. Every deal is checked against the CBA\'s trade rules as they stand in ' + sname(0) + ". Add pieces from each team; the bar keeps score as you go.</p>";
    html += finderPanel();
    html += '<datalist id="tbplayers">' + H.players().slice().sort(function (a, b) { return a.n.localeCompare(b.n); }).map(function (p) { return '<option value="' + esc(p.n) + '">' + esc(team(p.t).short) + "</option>"; }).join("") + "</datalist>";
    if (chk) html += verdictBar(tr, chk, sum, moves);
    var warns = ready && moves.length ? H.tradeWarnings({ teams: tr.sides, moves: moves }) : [];
    if (warns.length) html += '<div class="tbanner warnb"><b>Heads up</b><span>' + warns.map(esc).join("<br>") + "</span></div>";
    if (chk && !chk.ok) html += fixes(tr, chk);
    // phones: one team at a time, switched with tabs
    if (n > 1) html += '<div class="tb-mtabs" role="tablist">' + tr.sides.map(function (c, k) {
      var cnt = tr.assets.filter(function (a) { return a.from === k; }).length;
      return '<button type="button" role="tab" aria-selected="' + (k === tradeMob) + '" data-mobside="' + k + '" style="--tc:' + esc(c ? team(c).color : "var(--ink)") + '">' + (c ? logo(c, 20) + "<b>" + esc(c) + "</b>" : "<b>Team " + (k + 1) + "</b>") + (cnt ? "<i>" + cnt + "</i>" : "") + "</button>";
    }).join("") + (n < 5 ? '<button type="button" class="tb-madd" data-addteam aria-label="Add a team">+</button>' : "") + "</div>";
    html += '<div class="tb-cols n' + n + '">';
    tr.sides.forEach(function (code, k) {
      var mine = tr.assets.filter(function (a) { return a.from === k; });
      var inc = tr.assets.filter(function (a) { return destOf(tr, a) === k && a.from !== k; });
      var picking = !code || tradePicking === k;
      var head;
      if (code) {
        var pay0 = H.payroll(code, 0), st0 = CBA.status(pay0, 0), ctx = H.teamCtx(code);
        head = '<header class="tb-h" style="--tc:' + esc(team(code).color) + '"><span class="tlogo sm">' + logo(code, 34) + '</span><div class="tb-hn"><b>' + esc(team(code).name) + "</b><small>" + TIER[ctx.tier] + " · " + money(pay0) + ", " + esc({ room: "under the cap", over: "over the cap", tax: "in the tax", a1: "over the 1st apron", a2: "over the 2nd apron" }[st0]) + '</small></div><button type="button" class="tc-chg" data-chteam="' + k + '">' + (tradePicking === k ? "Cancel" : "Change") + "</button>" + (n > 2 ? '<button class="xbtn light" data-dropteam="' + k + '" aria-label="Remove team">×</button>' : "") + "</header>";
      } else head = '<header class="tb-h empty"><div class="tb-hn"><b>' + (k === 0 ? "Pick the first team" : "Pick team " + (k + 1)) + "</b></div>" + (n > 2 ? '<button class="xbtn" data-dropteam="' + k + '" aria-label="Remove team">×</button>' : "") + "</header>";
      var outSal = mine.reduce(function (a, x) { return a + (x.kind === "p" ? H.salary(H.W.P[x.id], 0) : 0); }, 0);
      var inSal = inc.reduce(function (a, x) { return a + (x.kind === "p" ? H.salary(H.W.P[x.id], 0) + H.kicker(H.W.P[x.id]) : 0); }, 0);
      html += '<section class="tb-col' + (k === tradeMob ? " mobon" : "") + '" data-dropside="' + k + '">' + head + (picking ? teamPick(k, tr.sides) : "");
      if (code && !picking) {
        html += '<div class="tb-send"><div class="tb-sal"><span><small>Sends</small><b>' + money(outSal) + '</b></span><span><small>Gets back</small><b>' + money(inSal) + '</b></span>' + (outSal || inSal ? '<span><small>Net salary</small><b>' + (inSal - outSal >= 0 ? "+" : "\u2212") + money(Math.abs(inSal - outSal)) + "</b></span>" : "") + '</div><ul class="assets">' + (mine.length ? mine.map(function (a) { return assetLine(a, tr, k, true); }).join("") : '<li class="tb-hint">Tap a player or pick below to add it.</li>') + "</ul></div>" + assetPicker(code, k, tr);
      }
      html += "</section>";
    });
    html += "</div>";
    html += '<p class="tbtns">' + (n < 5 ? '<button class="btn" data-addteam>+ Add a ' + (n === 2 ? "third" : n === 3 ? "fourth" : "fifth") + " team</button> " : "") + '<button class="btn" data-clear>Clear the trade</button>' + (n > 2 ? '<span class="note"> Each piece goes where its logo chips point.</span>' : "") + "</p>";
    if (chk) html += tradeCard(tr, chk, sum, moves);
    else if (ready) html += '<div class="tcard empty"><p>Add players, picks or cash from each team. The grades and the cap check fill in as you go.</p></div>';
    if (chk) html += '<details class="panel capdet"><summary><h3 style="display:inline">Cap details <small>salary matching, exceptions and value by team</small></h3></summary>' + matchTable(tr, chk) + valueTable(tr, sum) + "</details>";
    view.innerHTML = html + "</div>";
    fillDeals();
  }
  view.addEventListener("input", function (e) {
    var f = e.target.closest("[data-rfilter]");
    if (!f) return;
    var v = f.value.trim().toLowerCase();
    f.closest(".tb-pane,details").querySelectorAll(".org-row[data-name]").forEach(function (b) { b.hidden = v && b.dataset.name.indexOf(v) < 0; });
  });
  // Trade finder: start from a team (win-win, buyer or seller) or from one player, get legal deals from around the league
  var dealCache = {};
  var TIER = { contend: "Contender", middle: "In the middle", rebuild: "Rebuilding" };
  // the finder's payroll line (this season, after the trade) and where the team stands now
  function capPick(q, c) {
    return '<label title="Payroll this season, after the trade. The tax on each card counts every season the contracts run">This season\'s payroll<select data-q="fcap">' + [["", "Any"], ["tax", "Under the tax"], ["a1", "Under the first apron"], ["a2", "Under the second apron"]].map(function (o) { return '<option value="' + o[0] + '"' + ((q.fcap || "") === o[0] ? " selected" : "") + ">" + o[1] + (o[0] && c ? " (" + money(CBA.levelAmt(o[0], 0)) + ")" : "") + "</option>"; }).join("") + "</select></label>";
  }
  function payNote(c) { return '<p class="note fpay">' + esc(team(c).short) + " payroll now " + money(H.payroll(c, 0)) + ": " + esc(CBA.STATUS_NAME[CBA.status(H.payroll(c, 0), 0)].toLowerCase()) + ". Tax line " + money(CBA.tax(0)) + ", first apron " + money(CBA.a1(0)) + ", second apron " + money(CBA.a2(0)) + ".</p>"; }
  // a team's goals in the finder: the label, what it searches for, and the lead over its deals
  var GOALS = { win: ["Win now", "The players on other teams who'd add the most this season, and every way to get them", "help for this season"], young: ["Get younger", "The best young players on other teams, and every way to get them", "younger players"], picks: ["Veterans for picks", "Its best veterans, shopped to every team for picks and young players", "picks and young players for its veterans"], tax: ["Get under the tax", "The contracts it gives up least for, shopped so the payroll ends under the tax line", "a way under the tax"] };
  function finderPanel() {
    var q = state.q, by = q.fby === "player" ? "player" : q.fby === "get" ? "get" : "team", mode = by === "get" ? "get" : by === "player" ? "give" : "goal", goal = GOALS[q.fgoal] ? q.fgoal : "win";
    var target = q.find && H.W.P[q.find] ? H.W.P[q.find] : null, ft = H.teams[q.fteam] ? q.fteam : "";
    var open = !!(target || ft || q.fby);
    if (by === "get" && target && target.t === ft) target = null;      // (his own team can't trade for him)
    var link = function (extra) { return href("trade", Object.assign({}, q, extra)); };
    var html = '<details class="panel finder"' + (open ? " open" : "") + '><summary><h3 style="display:inline">Trade finder <small>legal deals from around the league, for a team or a player</small></h3></summary><div class="fbody">';
    html += '<div class="fctl"><div class="seg">' + '<a href="' + link({ fby: "team", find: null }) + '"' + (by === "team" ? ' aria-current="page"' : "") + ">Start from a team</a>" + '<a href="' + link({ fby: "player", fteam: null }) + '"' + (by === "player" ? ' aria-current="page"' : "") + ">Sell a player</a>" + '<a href="' + link({ fby: "get", fmode: null }) + '"' + (by === "get" ? ' aria-current="page"' : "") + ">Get a player</a></div>";
    // starting from a team: what it wants
    if (by === "team") html += '<div class="chips fmodes">' + Object.keys(GOALS).map(function (g) { return '<a href="' + link({ fgoal: g === "win" ? null : g, fmode: null }) + '"' + (g === goal ? ' aria-current="true"' : "") + ' title="' + esc(GOALS[g][1]) + '">' + GOALS[g][0] + "</a>"; }).join("") + "</div>";
    html += "</div>";
    if (by === "team") {
      html += '<div class="controls"><label>Team<select data-q="fteam"><option value="">Pick a team</option>' + H.codes.slice().sort(function (a, b) { return team(a).name.localeCompare(team(b).name); }).map(function (c) { return '<option value="' + c + '"' + (c === ft ? " selected" : "") + ">" + esc(team(c).name) + " (" + TIER[H.teamCtx(c).tier].toLowerCase() + ")</option>"; }).join("") + "</select></label>" + (goal !== "tax" ? capPick(q, ft) : "") + (goal === "win" || goal === "young" ? '<label class="chk"><input type="checkbox" data-q="fnf" value="1"' + (q.fnf ? " checked" : "") + '> Keep my firsts</label><label class="chk" title="Players 24 and under, and anyone still on his rookie deal"><input type="checkbox" data-q="fky" value="1"' + (q.fky ? " checked" : "") + "> Keep my young players</label>" : "") + "</div>" + (ft ? payNote(ft) : "");
    } else if (by === "get") {
      // your team, then anyone on another team
        html += '<div class="controls"><label>Your team<select data-q="fteam"><option value="">Pick a team</option>' + H.codes.slice().sort(function (a, b) { return team(a).name.localeCompare(team(b).name); }).map(function (c) { return '<option value="' + c + '"' + (c === ft ? " selected" : "") + ">" + esc(team(c).name) + "</option>"; }).join("") + "</select></label>" +
        '<div class="fpick"><span class="flbl">Player you want</span>' + playerPick("get", target, ft) + "</div>" +
        // the buyer's limits
        capPick(q, ft) +
        '<label class="chk"><input type="checkbox" data-q="fnf" value="1"' + (q.fnf ? " checked" : "") + "> Keep my firsts</label>" +
        '<label class="chk" title="Players 24 and under, and anyone still on his rookie deal"><input type="checkbox" data-q="fky" value="1"' + (q.fky ? " checked" : "") + "> Keep my young players</label></div>" +
        (ft ? payNote(ft) : "");
    } else {
      html += '<div class="controls"><div class="fpick"><span class="flbl">Player to trade</span>' + playerPick("player", target, "") + "</div>" + capPick(q, target ? target.t : "") + "</div>" + (target ? payNote(target.t) : "");
    }
    var team0 = by === "team" ? ft : by === "get" ? (ft && target ? ft : "") : target ? target.t : "";
    if (by === "get" && !team0) html += '<p class="note">' + (ft ? "Now the player you want: the finder builds every way the " + esc(team(ft).short) + " could get him (matching salaries, a trade exception, cap room, picks to close the gap), the cheapest first." : "Pick your team and the player you want.") + "</p>";
    if (team0) {
      var key = team0 + "|" + mode + "|" + (by === "team" ? goal : target ? target.id : "") + "|" + H.cfg.salW + "/" + H.cfg.tradeSalW + "|" + ({ tax: 1, a1: 1, a2: 1 }[q.fcap] && !(by === "team" && goal === "tax") ? q.fcap : "") + "|" + (by !== "player" && q.fnf ? 1 : "") + "|" + (by !== "player" && q.fky ? 1 : "");
      html += '<div class="fres" data-dealkey="' + esc(key) + '">' + (dealCache[key] ? dealList(dealCache[key], team0) : '<p class="note">Searching every team\'s roster and picks…</p>') + "</div>";
      html += '<p class="note">' + "The " + esc(team(team0).short) + " are " + (H.teamCtx(team0).tier === "contend" ? "a " : "") + TIER[H.teamCtx(team0).tier].toLowerCase() + " (" + pct(H.teamCtx(team0).po) + " to make the playoffs). Contenders count wins this season; rebuilding teams count picks and young players for more and veterans for less. Value averages the production and market views, with salary at its weight on the Trade Value tab. Every deal passes the cap rules.</p>";
    }
    return html + "</div></details>";
  }
  function dealSide(d, c) {
    var gets = d.moves.filter(function (m) { return m.to === c; });
    return gets.map(function (m) {
      if (m.kind === "p") { var p = H.W.P[m.id]; return '<span class="dpc" data-p="' + esc(p.id) + '">' + face(p, 26) + "<span><b>" + esc(p.n) + injTag(p) + "</b><small>" + esc(posOf(p)) + ", " + p.age + ", " + money(H.salary(p, 0)) + "</small></span></span>"; }
      if (m.kind === "s") { var sw = H.swapOf(m); return '<span class="dpc pk">' + logo(sw.from, 22) + "<span><b>" + esc(sw.y + " 1st-round swap") + "</b><small>Takes " + esc(poss(team(sw.from).short)) + " pick if it's higher</small></span></span>"; }
      var pk = pickOf(m.id); return '<span class="dpc pk">' + logo(pk.from, 22) + "<span><b>" + esc(H.pickName(pk)) + "</b><small>Slot " + f1(H.pickInfo(pk).avg) + (pk.prot && H.pickTerms(pk) ? " · " + esc(H.pickTerms(pk)) : "") + "</small></span></span>";
    }).join("");
  }
  function dealList(list, A) {
    var want = (list.get || list.give) && H.W.P[list.get || list.give], selling = !!list.give, gl = list.goal && GOALS[list.goal];
    if (gl && !list.length) {
      if (list.goal === "tax" && H.payroll(A, 0) <= CBA.tax(0)) return '<p class="note">The ' + esc(team(A).short) + " are already " + money(CBA.tax(0) - H.payroll(A, 0)) + " under the tax.</p>";
      return '<p class="note">Nothing legal turned up for ' + esc(gl[2]) + " that the other team would come close to taking." + (list.limits ? " Your limits rule out some deals: try loosening them." : "") + "</p>";
    }
    if (!list.length && want) {
      var soon = [want.tradeOk, want.noTrade].filter(function (d) { return d && H.asOf < d; }).sort().pop();
      // why: the cap rules on him alone, else his team wants more than any package that fits
      var alone = H.checkTrade({ teams: [A, want.t], moves: [{ kind: "p", id: want.id, from: want.t, to: A }] }), msg = alone.teams[A].msgs[0];
      if (selling) return '<p class="note">' + (soon ? esc(want.n) + " can't be traded until " + esc(fmtShort(soon)) + "." : "No team turned up that could legally take " + esc(want.n) + " and come close to wanting him.") + (list.limits ? " Your payroll line rules out some deals: try loosening it." : "") + "</p>";
      return '<p class="note">' + (soon ? esc(want.n) + " can't be traded until " + esc(fmtShort(soon)) + "." : "No legal deal turned up that the " + esc(team(want.t).short) + " would take for " + esc(want.n) + "." + (msg ? " The cap rules are the problem: " + esc(msg) : " None of the packages that fit under the cap rules is worth enough to them.")) + (list.limits ? " Your limits rule out some deals: try loosening them." : "") + "</p>";
    }
    if (!list.length) {
      var fs = H.firstsStatus(A), why = "";
      if (!fs.ok.length) why = " " + esc(team(A).short) + " can't trade a first-round pick right now" + (fs.blocked.length ? ": " + fs.blocked.map(function (b) { return b.pk.y + " (" + esc(b.why.charAt(0).toLowerCase() + b.why.slice(1)) + ")"; }).join(", ") : ", since it owns none of its future firsts") + ". The Stepien rule checks every way a protected pick it owes could convey.";
      return '<p class="note">Nothing legal turned up that both teams would take.' + why + " Try another mode, or a lower salary weight on the Trade Value tab.</p>";
    }
    // nobody meets the price (a contender's star): the closest offers, with how far short each one falls
    var star = list.closest && H.W.P[list.player], lead = "";
    // getting a player: the deals grouped by how readily his team says yes, with a filter by kind of construction
    var KIND = { picks: "Picks", players: "Players", swap: "Pick swap", bad: "Takes a bad contract", dump: "Sheds a bad contract", core: "Gives up a young core player" }, TIERS = [["Easy yes", "come out well ahead"], ["Likely yes", "come out ahead"], ["Coin flip", "come out about even"], ["Long shot", "would want a bit more"]];
    var fk = (want || gl) && KIND[state.q.fkind] ? state.q.fkind : "", all0 = list;
    if (want || gl) {
      var cnt = {}; list.forEach(function (d) { cnt[d.kind] = (cnt[d.kind] || 0) + 1; });
      lead = '<p class="note dclose">' + (gl ? list.length + " deals for " + esc(gl[2]) + ", from ones the other team would jump at to long shots, built on the players most worth " + (list.goal === "win" || list.goal === "young" ? "getting" : "moving") + ". In each group, the best for the " + esc(team(A).short) + " first." : selling ? list.length + " ways the " + esc(team(A).short) + " could trade " + esc(want.n) + ", from deals the buying team would jump at to long shots. In each group, the best return for the " + esc(team(A).short) + " first, a different buyer each time."
        : list.length + " ways the " + esc(team(A).short) + " could get " + esc(want.n) + ", from deals the " + esc(team(want.t).short) + " would jump at to long shots. In each group, the cheapest for the " + esc(team(A).short) + " first.") + " Every one is legal. Net is what a deal is worth to the " + esc(team(A).short) + " by their own goals.</p>" +
        '<div class="chips fkinds"><a href="' + href("trade", Object.assign({}, state.q, { fkind: null })) + '"' + (!fk ? ' aria-current="true"' : "") + ">All " + list.length + "</a>" + Object.keys(KIND).filter(function (k) { return cnt[k]; }).map(function (k) { return '<a href="' + href("trade", Object.assign({}, state.q, { fkind: k })) + '"' + (fk === k ? ' aria-current="true"' : "") + ">" + KIND[k] + " " + cnt[k] + "</a>"; }).join("") + "</div>";
      if (fk) list = list.filter(function (d) { return d.kind === fk; });
    }
    if (star) lead = '<p class="note dclose"><b>No team can put together a deal the ' + esc(team(A).short) + " would take for " + esc(star.n) + ".</b> These are the closest: the most each team could send and still come out ahead itself, best for the " + esc(team(A).short) + " first.</p>";
    var lastTier = -1;
    return lead + '<div class="dlist">' + list.map(function (d) {
      var head = "";
      if ((want || gl) && d.tier !== lastTier) { lastTier = d.tier; head = '<h4 class="dtier t' + d.tier + '">' + TIERS[d.tier][0] + " <small>" + (selling || gl ? (gl ? "The other team " : "The buyer ") + TIERS[d.tier][1].replace(/^come /, "comes ") + ", by its own goals" : "The " + esc(team(want.t).short) + " " + TIERS[d.tier][1] + ", by their own goals") + "</small></h4>"; }
      var B = d.team, hq = { ta: A, tb: B, a: d.moves.filter(function (m) { return m.from === A; }).map(function (m) { return m.kind + ":" + m.id; }).join(","), b: d.moves.filter(function (m) { return m.from === B; }).map(function (m) { return m.kind + ":" + m.id; }).join(",") };
      var side = function (c, u) {
        var ctx = H.teamCtx(c), g = grade(u.u, u.gross), bits = [];
        bits.push('<span class="' + (u.value >= 0 ? "pos" : "neg") + '" title="What the players and picks are worth to this team, by its age lean, fit and cap room">' + signed(u.value) + " players and picks</span>");
        if (Math.abs(u.dw) >= 0.05) bits.push('<span class="' + (ctx.tier === "rebuild" ? "nil" : u.dw >= 0 ? "pos" : "neg") + '" title="' + (ctx.tier !== "rebuild" ? "Worth " + money(Math.abs(u.wn || 0)) + " to this team this season, by what it does to its title and playoff odds" : "Rebuilding, so this season's wins don't move its grade either way") + '">' + (u.dw >= 0 ? "+" : "") + f1(u.dw) + " wins</span>");
        (u.lines || []).forEach(function (n) { bits.push('<span class="' + (n.v >= 0 ? "pos" : "neg") + '" title="' + esc(lineTip(n)) + '">' + LINE_LBL[n.k].toLowerCase() + " " + signed(n.v) + "</span>"); });
        if (Math.abs(u.tax) >= 0.5e6) bits.push('<span class="' + (u.tax >= 0 ? "pos" : "neg") + '" title="Luxury tax, every season the contracts run (later seasons count less)">' + (u.tax >= 0 ? "saves " : "adds ") + money(Math.abs(u.tax)) + " tax</span>");
        return '<div class="dside" style="--tc:' + esc(team(c).color) + '"><div class="dh">' + logo(c, 22) + "<b>" + esc(team(c).short) + "</b><small>" + TIER[ctx.tier] + '</small><span class="grade sm g' + g.charAt(0) + '" title="This team\'s grade: ' + esc(signed(u.u)) + ' by its own goals">' + g + '</span></div><div class="dlbl">Gets</div><div class="dgets">' + (dealSide(d, c) || '<span class="note">Nothing</span>') + '</div><div class="dnum">' + bits.join("") + "</div></div>";
      };
      var sends = d.moves.some(function (m) { return m.kind === "p" && m.from === A; });
      var HOW = { tpe: sends ? ["Matching plus an exception", "Part of the incoming salary goes into a trade exception; the rest is matched by the players going out"] : ["Into a trade exception", "The incoming salary goes into a trade exception, so nothing has to match it"], room: ["Into cap room", "Absorbed in cap room"], match: ["Salaries match", "Outgoing salary covers what comes back under the matching rules"] };
      return head + '<article class="dcardf">' + side(A, d.uA) + '<span class="dswap" aria-hidden="true">⇄</span>' + side(B, d.uB) + '<div class="dact">' + ((want || gl) ? '<span class="dkind k-' + d.kind + '">' + KIND[d.kind] + "</span>" : "") + ((want || gl) && HOW[d.how] ? '<span class="dhow" title="' + HOW[d.how][1] + '">' + HOW[d.how][0] + '</span><span class="dnet ' + (d.uA.u >= 0 ? "pos" : "neg") + '" title="What the deal is worth to the ' + esc(team(A).short) + ' by their own goals: players and picks, wins this season and tax">Net ' + signed(d.uA.u) + "</span>" : "") + (d.after ? '<span class="dafter">Works from ' + esc(fmtShort(d.after)) + "</span>" : "") +
        (star ? d.short > 0 ? '<span class="dshort" title="How far the ' + esc(team(A).short) + ' are from coming out ahead, by their own goals">' + money(d.short) + " short</span>"
          : '<span class="dshort" title="The value works, but a contender doesn\'t make itself worse this season">' + "Costs " + f1(Math.abs(d.uA.dw)) + " wins</span>" : "") +
        '<a class="btn" href="' + href("trade", hq) + '">Load</a></div></article>';
    }).join("") + "</div>";
  }
  function fillDeals() {
    var box = view.querySelector(".fres[data-dealkey]");
    if (!box || dealCache[box.dataset.dealkey]) return;
    var k = box.dataset.dealkey, parts = k.split("|");
    if (fillDeals.busy === k) return;
    fillDeals.busy = k;
    var ask = { team: parts[0], mode: parts[1], player: parts[1] === "goal" ? null : parts[2] || null, goal: parts[1] === "goal" ? parts[2] : null, under: parts[4] || null, noFirsts: parts[5] === "1", keepYoung: parts[6] === "1" };
    H.findDeals(ask, true).then(function (list) {
      if (ask.mode === "get" || ask.mode === "give") { list[ask.mode] = ask.player; list.limits = !!(ask.under || ask.noFirsts || ask.keepYoung); return list; }
      if (ask.mode === "goal") { list.goal = ask.goal; list.limits = !!(ask.under || ask.noFirsts || ask.keepYoung); return list; }
      // a star nobody can pay for: show the closest offers instead of an empty list
      if (list.length || !ask.player) return list;
      return H.findDeals(Object.assign({ closest: true }, ask), true).then(function (near) { near.closest = true; near.player = ask.player; return near; });
    }).then(function (list) {
      dealCache[k] = list; fillDeals.busy = null;
      var now = view.querySelector('.fres[data-dealkey="' + k + '"]');
      if (now) now.innerHTML = dealList(dealCache[k], parts[0]);
    });
  }
  // The finder's player picker: a search box with the best few matches (face, team, position, salary), arrow keys
  // and Enter, or a team to browse; a chosen player shows as a chip with a way to change him
  function playerPick(mode, target, notTeam) {
    if (target) return '<div class="ppick on">' + face(target, 30) + '<span class="pptn"><b>' + esc(target.n) + "</b><small>" + esc(team(target.t).short) + ", " + esc(posOf(target)) + ", " + money(H.salary(target, 0)) + '</small></span><button type="button" class="btn sm" data-ppclear>Change</button></div>';
    return '<div class="ppick" data-ppmode="' + mode + '" data-ppnot="' + esc(notTeam || "") + '"><input type="search" data-ppq placeholder="Search a player" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="ppsug" aria-label="Search a player">' +
      '<select data-ppteam aria-label="Or browse a team\'s roster"><option value="">Or browse a team</option>' + H.codes.filter(function (c) { return c !== notTeam; }).sort(function (a, b) { return team(a).name.localeCompare(team(b).name); }).map(function (c) { return '<option value="' + c + '">' + esc(team(c).name) + "</option>"; }).join("") + "</select>" +
      '<div class="ppsug" id="ppsug" role="listbox" hidden></div></div>';
  }
  var ppNorm = function (x) { return String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); };
  function ppShow(box, list, empty) {
    var sug = box.querySelector(".ppsug"), q = box.querySelector("[data-ppq]");
    sug.hidden = false; q.setAttribute("aria-expanded", "true");
    sug.innerHTML = list.length ? list.map(function (p, i) { return '<button type="button" role="option" class="ppopt' + (i ? "" : " act") + '" data-pppick="' + esc(p.id) + '">' + face(p, 26) + '<span class="pptn"><b>' + esc(p.n) + "</b><small>" + esc(team(p.t).short) + ", " + esc(posOf(p)) + ", " + p.age + ", " + money(H.salary(p, 0)) + "</small></span></button>"; }).join("") : '<p class="note">' + empty + "</p>";
  }
  function ppHide(box) { var sug = box.querySelector(".ppsug"); if (sug) { sug.hidden = true; sug.innerHTML = ""; } var q = box.querySelector("[data-ppq]"); if (q) q.setAttribute("aria-expanded", "false"); }
  view.addEventListener("input", function (e) {
    var q = e.target.closest("[data-ppq]");
    if (!q) return;
    var box = q.closest(".ppick"), v = ppNorm(q.value.trim()), not = box.dataset.ppnot;
    if (v.length < 2) return ppHide(box);
    // starts the name first, then starts any word of it, then anywhere; ties by trade value
    var rank = function (p) { var n = ppNorm(p.n); return n.indexOf(v) === 0 ? 0 : n.split(/[\s.'-]+/).some(function (w) { return w.indexOf(v) === 0; }) ? 1 : n.indexOf(v) >= 0 ? 2 : 9; };
    var list = H.players().filter(function (p) { return p.t !== not && H.salary(p, 0) > 0; }).map(function (p) { return { p: p, r: rank(p) }; }).filter(function (x) { return x.r < 9; })
      .sort(function (a, b) { return (a.r - b.r) || (H.tradeValue(b.p) - H.tradeValue(a.p)); }).slice(0, 8).map(function (x) { return x.p; });
    ppShow(box, list, "No player by that name.");
  });
  view.addEventListener("keydown", function (e) {
    var q = e.target.closest("[data-ppq]");
    if (!q) return;
    var box = q.closest(".ppick"), opts = [].slice.call(box.querySelectorAll(".ppopt")), i = opts.findIndex(function (o) { return o.classList.contains("act"); });
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!opts.length) return;
      e.preventDefault();
      if (i >= 0) opts[i].classList.remove("act");
      i = e.key === "ArrowDown" ? Math.min(opts.length - 1, i + 1) : Math.max(0, i - 1);
      opts[i].classList.add("act"); opts[i].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && opts.length) { e.preventDefault(); (opts[i >= 0 ? i : 0]).click(); }
    else if (e.key === "Escape") ppHide(box);
  });
  view.addEventListener("change", function (e) {
    var t = e.target.closest("[data-ppteam]");
    if (!t) return;
    var box = t.closest(".ppick");
    if (!t.value) return ppHide(box);
    ppShow(box, H.players().filter(function (p) { return p.t === t.value && !p.two && H.salary(p, 0) > 0; }).sort(function (a, b) { return H.salary(b, 0) - H.salary(a, 0); }), "No one on the roster.");
  });
  view.addEventListener("click", function (e) {
    var pk = e.target.closest("[data-pppick]"), cl = e.target.closest("[data-ppclear]");
    if (!pk && !cl) return;
    var q = Object.assign({}, state.route === "trade" ? state.q : {});
    if (cl) { q.find = null; location.hash = href("trade", q); return; }
    var box = pk.closest(".ppick");
    q.find = pk.dataset.pppick; q.fby = box.dataset.ppmode;
    location.hash = href("trade", q);
  });
  // The salary math, team by team: what goes out, what comes back, what the rules allow, and how it gets done
  function matchTable(tr, chk) {
    var nm = { room: "Under the cap", over: "Over the cap", tax: "In the tax", a1: "Over the 1st apron", a2: "Over the 2nd apron" };
    var rows = tr.sides.map(function (c) {
      var r = chk.teams[c], sol = r.sol || {}, how = [];
      if (sol.room) how.push("Absorbs it in cap room");
      (sol.subs || []).forEach(function (sb) {
        if (sb.tpe) how.push("Uses its " + money(sb.tpeAmt) + " trade exception for " + sb.in.map(function (id) { return esc(H.W.P[id].n); }).join(", "));
        else if (sb.agg) how.push("Combines " + sb.out.map(function (id) { return esc(H.W.P[id].n); }).join(" + ") + " (" + money(sb.outSal) + ") to take back " + money(sb.inSal));
        else how.push(sb.out.map(function (id) { return esc(H.W.P[id].n); }).join("") + " (" + money(sb.outSal) + ") for " + sb.in.map(function (id) { return esc(H.W.P[id].n); }).join(", ") + " (" + money(sb.inSal) + ")");
      });
      (sol.newTpes || []).filter(function (x) { return x.amt >= 250000; }).forEach(function (x) { how.push("Creates a " + money(x.amt) + " trade exception (" + esc((H.W.P[x.from] || {}).n || x.from) + ")"); });
      if (r.newHard) how.push("Hard-caps them at the " + esc(CBA.LEVEL_NAME[r.newHard]));
      var max = r.outSal > 0 ? H.matchMax(r.outSal, r.post) : null;
      return "<tr><td class=\"tm\">" + logo(c) + '<span class="nm">' + esc(team(c).short) + "</span></td><td>" + money(r.outSal) + "</td><td>" + money(r.inSal) + "</td><td>" + (r.P2 <= CBA.cap(0) ? "Any (room)" : max != null ? money(max) + ' <span class="note">' + esc(H.matchRule(r.outSal, r.post)) + "</span>" : "—") + "</td><td>" + esc(nm[r.post]) + "</td><td>" + (r.ok ? '<span class="pill up">Works</span>' : '<span class="pill fill">Fails</span>') + '</td><td class="how">' + (how.length ? how.join("<br>") : "—") + (r.msgs.length ? '<ul class="msgs">' + r.msgs.map(function (m) { return "<li>" + esc(m) + "</li>"; }).join("") + "</ul>" : "") + "</td></tr>";
    }).join("");
    return tablePanel("Salary matching", "<th>Team</th><th>Out</th><th>In</th><th>Can take back</th><th>After the trade</th><th></th><th>How it's done</th>", rows, "This season's salaries, trade kickers included");
  }
  function valueTable(tr, sum) {
    return tablePanel("What each team gets", "<th>Team</th><th>Surplus (production)</th><th>Surplus (market)</th><th>Wins this season</th>", tr.sides.map(function (c) {
      var s = sum[c];
      return '<tr><td class="tm">' + logo(c) + '<span class="nm">' + esc(team(c).short) + '</span></td><td class="' + (s.prod >= 0 ? "pos" : "neg") + '"><b>' + signed(s.prod) + '</b></td><td class="' + (s.market >= 0 ? "pos" : "neg") + '">' + signed(s.market) + "</td><td>" + f1(s.winsBefore) + " → <b>" + f1(s.winsAfter) + "</b></td></tr>";
    }).join(""), "Positive: takes in more value than it gives up");
  }
  // A team's roster (by salary) with each player's trade value, its tradable picks with their value, swaps and cash,
  // as tabs: one tap adds a piece to the deal
  function assetPicker(code, k, tr) {
    var on = {};
    tr.assets.forEach(function (a) { on[a.kind + ":" + baseId(a.id)] = 1; });
    var ps = Object.values(H.W.P).filter(function (p) { return p.t === code && !p.two && H.salary(p, 0) > 0 && !on["p:" + p.id]; })
      .sort(function (a, b) { return H.salary(b, 0) - H.salary(a, 0); });
    var pks = H.picksOf(code).filter(function (pk) { return !on["k:" + pk.id] && !pk.locked && !pk.frozen && (pk.r === 1 || pk.y <= 2029); });
    var frozen = H.picksOf(code).filter(function (pk) { return pk.frozen; });
    var tpes = H.W.T[code].tpes;
    var dec15 = H.asOf < "2026-12-15";
    var yrs = [];
    for (var y = 2027; y <= 2032; y++) { var own = H.W.picks.find(function (x) { return x.id === y + "-1-" + code; }); if (own && own.owner === code && !own.prot && !own.group && !own.locked && !own.frozen && !on["s:" + y + "-1-" + code] && !H.W.swaps.some(function (x) { return x.y === y && x.r === 1 && (x.from === code || x.holder === code); })) yrs.push(y); }
    var tab = tradeTab[k] || "p";
    var pv = function (pk) { return (H.pickValue(pk, "prod") + H.pickValue(pk, "market")) / 2; };
    var tv = function (v) { return '<b class="tb-v ' + (v >= 0 ? "pos" : "neg") + '">' + signed(v) + "</b>"; };
    var plus = '<span class="tb-add" aria-hidden="true">+</span>';
    var tabs = [["p", "Players", ps.length], ["k", "Picks", pks.length], ["s", "Swaps", yrs.length], ["c", "Cash", ""]].filter(function (t) { return t[0] !== "s" || yrs.length; });
    var html = '<div class="tb-tabs" role="tablist">' + tabs.map(function (t) { return '<button type="button" role="tab" aria-selected="' + (tab === t[0]) + '" data-ptab="' + k + ":" + t[0] + '">' + t[1] + (t[2] !== "" ? " <i>" + t[2] + "</i>" : "") + "</button>"; }).join("") + "</div>";
    var pane = function (id, body) { return '<div class="tb-pane"' + (tab === id ? "" : " hidden") + ' data-pane="' + id + '">' + body + "</div>"; };
    html += pane("p", '<input class="rfilter" type="search" placeholder="Filter by name" data-rfilter="' + k + '"><div class="tb-rh"><span>Player</span><span>' + sname(0) + '</span><span title="What he\'s worth in a deal (Contracts tab)">Value</span><span>Thru</span><span></span></div>' + ps.map(function (p) {
      var locked = dec15 && p.c && p.c.signed === 0 && !(p.c.rk && p.c.rk[1] > 0);
      return '<button type="button" draggable="true" class="org-row tb-row' + (locked ? " locked" : "") + '" data-pick="p:' + esc(p.id) + '" data-side="' + k + '" data-name="' + esc(p.n.toLowerCase()) + '"' + (locked ? ' title="Signed this offseason: can\'t be traded until Dec. 15"' : "") + ">" + face(p, 24) + '<span class="grow"><b class="tb-pn">' + esc(p.n) + "</b>" + injTag(p) + (locked ? ' <span class="pill warn">Dec 15</span>' : "") + '<small>' + esc(posOf(p)) + ", " + p.age + '<span class="tb-thm"> · thru ' + sname(H.lastYear(p)).slice(2) + "</span></small></span>" + '<b class="sal">' + money(H.salary(p, 0)) + "</b>" + tv(H.tradeValue(p)) + '<span class="thru">' + sname(H.lastYear(p)).slice(2) + "</span>" + plus + "</button>";
    }).join(""));
    html += pane("k", '<div class="tb-rh pk"><span>Pick</span><span>Slot</span><span>Value</span><span></span></div>' + (pks.length ? pks.map(function (pk) {
      return '<button type="button" draggable="true" class="org-row tb-row pk" data-pick="k:' + esc(pk.id) + '" data-side="' + k + '">' + logo(pk.from, 22) + '<span class="grow"><b class="tb-pn">' + esc(H.pickName(pk)) + "</b>" + (pk.prot && H.pickTerms(pk) ? '<small class="tb-note" title="' + esc(pk.note || "") + '">' + esc(H.pickTerms(pk)) + "</small>" : pk.note ? '<small class="tb-note" title="' + esc(pk.note) + '">' + esc(pk.note) + "</small>" : "") + '</span><span class="thru">' + f1(H.pickInfo(pk).avg) + "</span>" + tv(pv(pk)) + plus + "</button>";
    }).join("") : '<p class="note">No tradable picks left.</p>') + frozen.map(function (pk) { return '<div class="org-row tb-row pk locked" title="Frozen: the team finished a season over the second apron">' + logo(pk.from, 22) + '<span class="grow">' + esc(H.pickName(pk)) + ' <span class="pill warn">Frozen</span></span></div>'; }).join("") + '<p class="note tb-pnote">A median first is worth about ' + money(H.medianFirst()) + ". Protect a first after adding it.</p>");
    if (yrs.length) html += pane("s", '<p class="note">Give a team the right to take your first instead of its own that year, if yours lands higher. It has to own its own pick that year too.</p>' + yrs.map(function (y) {
      return '<button type="button" draggable="true" class="org-row tb-row pk" data-pick="s:' + y + "-1-" + code + '" data-side="' + k + '">' + logo(code, 22) + '<span class="grow"><b class="tb-pn">' + y + ' 1st-round swap</b></span><span class="thru">slot ' + f1(H.pickInfo(H.W.picks.find(function (x) { return x.id === y + "-1-" + code; })).avg) + "</span>" + plus + "</button>";
    }).join(""));
    html += pane("c", '<div class="cashrow"><input type="number" min="0.1" max="' + (CBA.cashLimit(0) / 1e6).toFixed(1) + '" step="0.5" placeholder="$M" data-cashamt="' + k + '"><button class="btn" data-addcash="' + k + '">Add cash</button></div><p class="note">Up to ' + money(CBA.cashLimit(0)) + " a season, sent and received.</p>" +
      (tpes.length ? '<p class="note">Trade exceptions (used automatically when they help):</p><ul class="tpes">' + tpes.map(function (x) { return "<li>" + money(x.amt) + " · " + esc(x.from) + ' <span class="note">expires ' + esc(x.exp) + "</span></li>"; }).join("") + "</ul>" : '<p class="note">No trade exceptions.</p>'));
    return '<div class="tb-org">' + html + "</div>";
  }
  // builder tabs (players, picks, swaps, cash) and the phone team tabs switch in place, no re-render
  view.addEventListener("click", function (e) {
    var pt = e.target.closest("[data-ptab]"), ms = e.target.closest("[data-mobside]"), jump = e.target.closest("[data-tbjump]");
    if (!pt && !ms && !jump) return;
    e.preventDefault(); e.stopPropagation();
    if (jump) { var card = document.getElementById("tb-card"); if (card) card.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    if (pt) {
      var sp = pt.dataset.ptab.split(":"), k = +sp[0], id = sp[1], org = pt.closest(".tb-org");
      tradeTab[k] = id;
      org.querySelectorAll("[data-ptab]").forEach(function (b) { b.setAttribute("aria-selected", String(b === pt)); });
      org.querySelectorAll(".tb-pane").forEach(function (x) { x.hidden = x.dataset.pane !== id; });
      return;
    }
    tradeMob = +ms.dataset.mobside;
    view.querySelectorAll("[data-mobside]").forEach(function (b) { b.setAttribute("aria-selected", String(b === ms)); });
    view.querySelectorAll(".tb-col").forEach(function (c) { c.classList.toggle("mobon", +c.dataset.dropside === tradeMob); });
  }, true);
  // start from a player: his team fills that slot (or the slot it's already in) and he goes into the deal
  view.addEventListener("change", function (e) {
    var f = e.target.closest("[data-tpfind]");
    if (!f) return;
    var name = f.value.trim().toLowerCase(), p = H.players().find(function (q) { return q.n.toLowerCase() === name; });
    if (!p) return;
    var tr = tradeState(), k = +f.dataset.tpfind, at = tr.sides.indexOf(p.t);
    if (at >= 0) k = at;
    else { if (tr.sides[k] && tr.sides[k] !== p.t) tr.assets = tr.assets.filter(function (a) { return a.from !== k; }); tr.sides[k] = p.t; }
    tradePicking = -1;
    tr.assets = tr.assets.filter(function (a) { return !(a.kind === "p" && a.id === p.id); });
    tr.assets.push({ kind: "p", id: p.id, from: k, to: -1 });
    var empty = tr.sides.indexOf(null);
    tradeMob = empty >= 0 ? empty : k;
    location.hash = tradeHash(tr);
  });
  view.addEventListener("change", function (e) {
    var ps = e.target.closest("select[data-prot]");
    if (!ps) return;
    var tr = tradeState(), b = ps.dataset.prot, a = tr.assets.find(function (x) { return x.kind === "k" && baseId(x.id) === b; });
    if (a) { a.id = ps.value ? b + "@" + ps.value : b; location.hash = tradeHash(tr); }
  });
  view.addEventListener("change", function (e) {
    var sel = e.target.closest("select[data-tside]"), dest = e.target.closest("select[data-dest]");
    if (!sel && !dest) return;
    var tr = tradeState();
    if (sel) {
      var k = +sel.dataset.tside;
      tr.sides[k] = sel.value || null;
      tr.assets = tr.assets.filter(function (a) { return a.from !== k; });
    } else {
      var a = tr.assets.find(function (x) { return x.kind + ":" + x.id === dest.dataset.dest; });
      if (a) a.to = +dest.value;
    }
    location.hash = tradeHash(tr);
  });
  view.addEventListener("click", function (e) {
    var picks = e.target.closest("[data-picks]"), pick = picks ? null : e.target.closest("[data-pick]"), rm = e.target.closest("[data-rm]"), clear = e.target.closest("[data-clear]"), add = e.target.closest("[data-addteam]"),
      drop = e.target.closest("[data-dropteam]"), cash = e.target.closest("[data-addcash]"), copy = e.target.closest("[data-copy]"), snap = e.target.closest("[data-snap]"),
      chg = e.target.closest("[data-chteam]"), setT = e.target.closest("[data-setteam]"), dto = e.target.closest("[data-destto]");
    if (!picks && !pick && !rm && !clear && !add && !drop && !cash && !copy && !snap && !chg && !setT && !dto) return;
    e.stopPropagation();
    if (snap) { openSnap(); return; }
    if (chg) { var ck = +chg.dataset.chteam; tradePicking = tradePicking === ck ? -1 : ck; render(); return; }
    if (copy) { try { navigator.clipboard.writeText(location.href); copy.textContent = "Link copied"; } catch (x) { /* no clipboard */ } return; }
    var tr = tradeState();
    if (clear) tr = { sides: [null, null], assets: [] };
    // adding or dropping a team changes where an unaddressed piece goes by default (each team sends to the next one
    // around), so the pieces already in the deal are pinned to where they're going now: a third team joins the trade
    // you built, it doesn't reroute it
    if ((add && tr.sides.length < 5) || drop) tr.assets.forEach(function (a) { a.to = destOf(tr, a); });
    if (add && tr.sides.length < 5) tr.sides.push(null);
    if (drop) {
      var d = +drop.dataset.dropteam;
      tr.assets = tr.assets.filter(function (a) { return a.from !== d; }).map(function (a) { return Object.assign({}, a, { from: a.from > d ? a.from - 1 : a.from, to: a.to === d ? -1 : a.to > d ? a.to - 1 : a.to }); });
      tr.sides.splice(d, 1);
    }
    if (pick) {
      var m = pick.dataset.pick.split(":"), kind = m[0], id = m.slice(1).join(":");
      tr.assets = tr.assets.filter(function (a) { return !(a.kind === kind && a.id === id); });
      tr.assets.push({ kind: kind, id: id, from: +pick.dataset.side, to: pick.dataset.to != null ? +pick.dataset.to : -1 });
    }
    if (picks) picks.dataset.picks.split(",").forEach(function (pp) {
      var m2 = pp.split(":"), kd = m2[0], id2 = m2.slice(1).join(":");
      tr.assets = tr.assets.filter(function (a) { return !(a.kind === kd && a.id === id2); });
      tr.assets.push({ kind: kd, id: id2, from: +picks.dataset.side, to: picks.dataset.to != null ? +picks.dataset.to : -1 });
    });
    if (cash) {
      var k = +cash.dataset.addcash, inp = view.querySelector('[data-cashamt="' + k + '"]'), v = Math.round((+inp.value || 0) * 1e6);
      if (v > 0) { tr.assets = tr.assets.filter(function (a) { return !(a.kind === "c" && a.from === k); }); tr.assets.push({ kind: "c", id: String(Math.min(v, CBA.cashLimit(0))), from: k, to: -1 }); }
    }
    if (rm) tr.assets = tr.assets.filter(function (a) { return a.kind + ":" + a.id !== rm.dataset.rm; });
    if (setT) {
      var sp = setT.dataset.setteam.split(":"), sk = +sp[0];
      if (tr.sides[sk] !== sp[1]) tr.assets = tr.assets.filter(function (a) { return a.from !== sk; });
      tr.sides[sk] = sp[1]; tradePicking = -1;
      var nx = tr.sides.indexOf(null); tradeMob = nx >= 0 ? nx : sk;
    }
    if (dto) {
      var dp = dto.dataset.destto.split("|"), da = tr.assets.find(function (x) { return x.kind + ":" + x.id === dp[0]; });
      if (da) da.to = +dp[1];
    }
    location.hash = tradeHash(tr);
  }, true);
  // Drag a roster row or an outgoing piece onto another team's column to send it there (desktop)
  var dragging = null;
  view.addEventListener("dragstart", function (e) {
    var row = e.target.closest("[data-pick][draggable]"), as = e.target.closest("[data-akey]");
    if (!row && !as) return;
    dragging = row ? { pick: row.dataset.pick, side: +row.dataset.side } : { akey: as.dataset.akey };
    try { e.dataTransfer.setData("text/plain", "trade"); e.dataTransfer.effectAllowed = "move"; } catch (x) { /* old browser */ }
    view.classList.add("dragging");
  });
  view.addEventListener("dragend", function () { dragging = null; view.classList.remove("dragging"); view.querySelectorAll(".tc.over,.tb-col.over").forEach(function (x) { x.classList.remove("over"); }); });
  view.addEventListener("dragover", function (e) {
    var col = e.target.closest("[data-dropside]");
    if (!dragging || !col) return;
    e.preventDefault();
    view.querySelectorAll(".tc.over,.tb-col.over").forEach(function (x) { if (x !== col) x.classList.remove("over"); });
    col.classList.add("over");
  });
  view.addEventListener("drop", function (e) {
    var col = e.target.closest("[data-dropside]");
    if (!dragging || !col) return;
    e.preventDefault();
    var tr = tradeState(), j = +col.dataset.dropside, d = dragging;
    dragging = null;
    if (!tr.sides[j]) return;
    if (d.pick) {
      var m = d.pick.split(":"), kind = m[0], id = m.slice(1).join(":");
      tr.assets = tr.assets.filter(function (a) { return !(a.kind === kind && a.id === id); });
      tr.assets.push({ kind: kind, id: id, from: d.side, to: j === d.side ? -1 : j });
    } else {
      var a = tr.assets.find(function (x) { return x.kind + ":" + x.id === d.akey; });
      if (a && j !== a.from) a.to = j;
    }
    location.hash = tradeHash(tr);
  });

  // ---------- free agents ----------
  function faPage() {
    var q = state.q, yr = Math.min(Hub.YEARS - 1, Math.max(1, +q.yr || 1)), fa = H.faClass(yr), cap = H.capOutlook(yr), prem = H.premium();
    var yopts = ""; for (var j = 1; j < Hub.YEARS; j++) yopts += '<option value="' + j + '"' + (j === yr ? " selected" : "") + ">Summer " + (2026 + j) + " (" + sname(j) + ")</option>";
    var html = '<h2 class="sec">Free Agents</h2><p class="lede">Everyone whose contract ends before the season you pick, with options called the way the model expects.</p>';
    html += controls('<label>Class<select data-q="yr">' + yopts + "</select></label>" + teamSelect(q.t || ""));
    // the top 50 until you ask for the whole class (a long scroll on a phone)
    var full = fa.filter(function (x) { return !q.t || x.team === q.t; }), list = q.all === "1" || q.t ? full.slice(0, 120) : full.slice(0, 50);
    // Expected to opt in, so not in the class below, but with a real chance of opting out
    var mo = H.maybeOut(yr).filter(function (x) { return !q.t || x.team === q.t; });
    // the spotlight: the best of the class, the biggest bargain, and the team with the most room
    if (full.length) {
      var topFa = full[0], barg = full.slice(1, 60).sort(function (a, b) { return (b.fair - b.market) - (a.fair - a.market); })[0], rich = cap.slice().sort(function (a, b) { return b.room - a.room; })[0];
      html += spot([{ k: "Top of the class", img: face(topFa.p, 44), name: topFa.p.n, sub: esc(team(topFa.team).short) + " · " + topFa.age + " · " + topFa.kind, big: money(topFa.market) + "<small>market</small>", color: team(topFa.team).color, p: topFa.p.id },
        barg && barg.fair > barg.market ? { k: "Best bargain", img: face(barg.p, 44), name: barg.p.n, sub: "worth " + money(barg.fair) + ", should get " + money(barg.market), big: signed(barg.fair - barg.market), cls: "up", color: team(barg.team).color, p: barg.p.id } : null,
        !q.t && rich && rich.room > 0 ? { k: "Most cap room", img: logo(rich.code, 40), name: team(rich.code).name, sub: "renouncing all its holds", big: money(rich.room), color: team(rich.code).color, href: href("team/" + rich.code, {}) } : null]);
    }
    var maxGap = Math.max.apply(null, list.map(function (x) { return Math.abs(x.fair - x.market); }).concat([1]));
    if (mo.length) html += tablePanel("Could opt out", "<th>Player</th><th>Team</th><th>Option</th><th>Market</th><th>Chance</th>", mo.map(function (x) {
      return "<tr><td>" + pname(x.p, 22) + "</td><td>" + logo(x.team, 18) + "</td><td>" + money(x.sal) + "</td><td>" + money(x.market) + "</td><td><b>" + pct(x.pOut) + "</b></td></tr>";
    }).join(""), "Expected to opt in, with a 20% or better chance of opting out instead", "tmo");
    html += tablePanel("The " + (2026 + yr) + " class", "<th>Player</th><th>Team</th><th>Age</th><th>Type</th><th>Impact</th><th>Years</th><th>Fair value</th><th>Market</th><th>Gap</th>", list.map(function (x, k) {
      var gap = x.fair - x.market;
      return "<tr><td>" + (k + 1) + ". " + pname(x.p, 22, x.opt ? ' <span class="pill" title="Projected to decline his ' + esc(CBA.OPT_NAME[x.opt].toLowerCase()) + '">' + esc(x.opt) + " out</span>" : "") + "</td><td>" + logo(x.team, 18) + "</td><td>" + x.age + "</td><td>" + (x.kind === "RFA" ? '<span class="pill up">RFA</span>' : '<span class="pill">UFA</span>') + "</td><td>" + rchip(x.r) + "</td><td>" + x.yrs + "</td><td>" + money(x.fair) + "</td><td><b>" + money(x.market) + '</b></td><td class="' + (gap >= 0 ? "pos" : "neg") + '">' + dbar(gap, maxGap) + signed(gap) + "</td></tr>";
    }).join(""), "Gap: positive means a bargain at the market price", "tfa");
    if (list.length < Math.min(full.length, 120)) html += '<p><a class="btn" href="' + href("fa", Object.assign({}, q, { all: "1" })) + '">Show the next ' + (Math.min(full.length, 120) - list.length) + " free agents</a></p>";

    html += tablePanel("Who can spend in " + sname(yr), "<th>Team</th><th>Committed</th><th>Room (renounce all)</th><th>Cap holds</th><th>Room with holds</th><th>Players</th><th>Best tool</th>", cap.map(function (c) {
      var hl = c.holdList.slice().sort(function (a, b) { return b.amt - a.amt; }).slice(0, 4).map(function (h) { return esc(h.n) + " " + money(h.amt); }).join(", ");
      return '<tr class="go" data-team="' + c.code + '"><td class="tm">' + logo(c.code) + '<span class="nm">' + esc(team(c.code).name) + "</span></td><td>" + money(c.committed) + '</td><td class="' + (c.room > 0 ? "pos" : "neg") + '">' + (c.room > 0 ? money(c.room) : "—") + '</td><td title="' + hl + '">' + (c.holds ? money(c.holds) : "—") + '</td><td class="' + (c.roomHolds > 0 ? "pos" : "neg") + '">' + (c.roomHolds > 0 ? money(c.roomHolds) : "—") + "</td><td>" + c.n + "</td><td>" + esc(c.tool) + "</td></tr>";
    }).join(""), "Against a " + money(CBA.cap(yr)) + " cap. Holds: free agents a team keeps rights to (hover for the biggest); renouncing them frees the room", "tspend");
    html += '<div class="panel"><h3>What contracts cost against what they buy <small>Every veteran contract on the books now</small></h3><div class="prem">' +
      prem.groups.filter(function (g) { return g.n >= 5; }).map(function (g) {
        var d = g.ratio - 1;
        return '<div><span>' + esc(g.label) + '</span><b class="' + (d <= 0 ? "pos" : "neg") + '">' + (d >= 0 ? "+" : "") + pct(d) + "</b><small>" + g.n + " deals</small></div>";
      }).join("") + '</div><p class="note">Median salary against production value this season: +30% means teams pay 30% more than the production is worth. Rookie-scale and minimum deals are left out, since the league sets those.</p></div>';
    view.innerHTML = html;
  }

  // ---------- how it works ----------
  // How it works is long: chips at the top jump to each section
  function methodToc() {
    var hs = [].slice.call(view.querySelectorAll(".method h3")); if (hs.length < 4) return;
    var nav = document.createElement("nav"); nav.className = "mtoc"; nav.setAttribute("aria-label", "Sections on this page");
    nav.innerHTML = hs.map(function (h, i) { if (!h.id) h.id = "m-" + i + "-" + h.textContent.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 30); return '<a href="#" data-mjump="' + h.id + '">' + esc(h.textContent.replace(/\s+/g, " ").trim()) + "</a>"; }).join("");
    var m = view.querySelector(".method"); m.parentNode.insertBefore(nav, m);
    nav.addEventListener("click", function (e) { var a = e.target.closest("[data-mjump]"); if (!a) return; e.preventDefault(); var t = document.getElementById(a.dataset.mjump); if (t) t.scrollIntoView({ behavior: "smooth", block: "start" }); });
  }
  function methodPage() {
    var pk = H.curve;
    var html = '<h2 class="sec">How it works</h2><div class="method">' +
      (H.fresh ? '<h3 id="feeds">Data feeds</h3><table class="t tfeed"><thead><tr><th>Feed</th><th>Last updated</th><th>Refreshed by</th></tr></thead><tbody>' + H.fresh.map(function (f) { return "<tr" + (f.stale ? ' class="stale"' : "") + "><td>" + esc(f.label) + "</td><td>" + (f.when ? esc(fmtShort(f.when)) + (f.age != null ? ' <span class="note">(' + (function () { var d = Math.round((Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(String(f.when).slice(0, 10))) / 864e5); return d <= 0 ? "today" : d === 1 ? "yesterday" : d + " days ago"; })() + ")</span>" : "") : "Didn\'t load") + (f.stale ? " <b>behind</b>" : "") + "</td><td>" + (f.how === "nba-ringer" ? "Checked daily; the Ringer reshuffles every few weeks" : f.manual ? "Updated by hand" : "Daily, automatic") + "</td></tr>"; }).join("") + '</tbody></table><p class="note">A check runs every afternoon and flags any automatic feed that\'s gone quiet (game feeds are exempt in the offseason and over the All-Star break).</p>' : "") +
      "<h3>The league today</h3><p>Built fresh every time the page opens, from feeds the site already refreshes every day: contracts from Basketball-Reference and rosters, injuries and season stats from ESPN (the same feed Hard Cap uses), standings, and the draft order, every pick owed and the consensus 2027 board from the Big Board. A waived player catching on somewhere new counts as a two-way there while his old team pays off the rest.</p>" +
      "<h3>Ratings</h3><p>Every player has an impact rating per 100 possessions, offense plus defense, from Banner 19's blend of DARKO (half), RAPM, CraftedNBA and the box score. The DARKO half is live: Kostya Medvedovsky and Andrew Patton's daily plus-minus is pulled from <a href=\"https://www.darko.app/\">darko.app</a> daily" + (H.darkoThrough ? " (ratings through " + esc(H.darkoThrough) + ")" : "") + " and replaces the June numbers the cap sheet was built on; this year's rookies move halfway from their draft-slot guess to DARKO's number. Basketball-Reference's Box Plus/Minus moves the other half, faded in by minutes (about " + H.cfg.blend.toLocaleString() + " minutes to move it halfway). Ratings age on Stephen Noh's curve, and young players grow toward their ceiling.</p>" +
      "<h3>Skill ratings</h3><p>The Ratings tab breaks every player into twelve categories, rebuilt daily from <a href=\"https://www.pbpstats.com/\">pbpstats</a> (possessions, shots by zone, assisted and unassisted points, assists by shot type), Basketball-Reference (advanced, per-100, shooting and play-by-play tables) and DARKO. Each category is a weighted blend of a few stats, scored against everyone with real minutes and shown as a percentile, league-wide or against his position group (guards, wings and bigs, from Basketball-Reference's estimate of the positions he's actually played). <b>Shooting</b>: 3-point percentage and volume, free throws and mid-range accuracy. <b>Finishing</b>: accuracy and volume at the rim, plus free-throw rate. <b>Scoring</b>: points per 100 possessions and true shooting. <b>Creation</b>: unassisted points per 100 and usage. <b>Playmaking</b>: assist rate and points created by assists. <b>Ball security</b>: turnovers against what his usage and passing load predict, so a lead guard isn't graded against a corner shooter. <b>Rim protection</b>: block rate and defensive rebounding. <b>Rebounding</b>: both glass rates. <b>Disruption</b>: steal rate. <b>Offensive, defensive and overall impact</b>: DARKO's plus-minus, or box plus-minus shrunk by minutes where DARKO has no number. Shooting percentages are pulled toward the league average by how many shots back them up (75 threes, 40 free throws, 40 rim attempts), and early in the season last year counts at half weight. The archetype is a label read off the profile (a big with 70th-percentile rim protection among bigs is a rim protector, a guard or wing with top-15% creation and 75th-percentile playmaking is a primary creator).</p>" +
      "<h3>Team style</h3><p>Each team's Style tab adds up every lineup it has played this season on both ends (pbpstats' lineup and opponent-lineup totals): offensive and defensive rating, pace, the four factors (effective field-goal percentage, turnovers per 100 possessions, offensive rebound rate, and free-throw points per shot standing in for free-throw rate), where its shots come from and how often they go in, and the same for its opponents. Every number is ranked across the league. The labels (\"Plays fast\", \"Walls off the rim\") come from top-five and bottom-five ranks.</p>" +
      "<h3>Lineups and on/off</h3><p>Every team's five-man units come from <a href=\"https://www.pbpstats.com/\">pbpstats</a> daily: possessions, points scored and allowed. Trios and duos add up every five-man unit they were part of, and a player's on/off compares every lineup he's in with every one he isn't, so all three come from the same possessions and agree with each other. Ratings are points per 100 possessions. Small samples swing wildly (a +40 lineup over 30 minutes means little), which is why every view has a possession minimum. A starter's off numbers are mostly bench units, so on/off flatters starters on deep teams and punishes them on thin ones.</p>" +
      "<h3>Lineups and minutes</h3><p>This season uses real rotations: each team's starting five from its most recent game and the minutes every player is averaging, scaled to 240 a game among the players available (anyone ruled out for the season sits). Later seasons don't have that, so the best player at each position starts (by the positions he plays, so two centers don't start together) and the bench plays by rating: 34, 33, 32, 30 and 28 minutes for the starters, then 24, 20, 16, 13 and 10.</p>" +
      "<h3>Standings and odds</h3><p>Ratings times minutes give each team a net rating, and every game left on a fresh schedule is played " + H.cfg.sims.toLocaleString() + " times from each team's real record. Then the play-in, the playoffs and the lottery: 16 lottery teams, three balls each, two for the 9 and 10 seeds and the three worst records, one for each 7-8 play-in loser, and the worst three can't fall below 12th.</p>" +
      "<h3>The year slider</h3><p>" + sname(0) + " is today's rosters. Every later season is built from contracts: options are called on value (a team option is picked up when he's worth it, a player option comes back when it's bad for the team), and when a deal ends he's gone, unless he's a restricted free agent worth his price (matched by default) or you re-sign him on his team's page. Each team's first-round picks arrive at their projected slot on rookie-scale deals (2027 from the simulations, using the Big Board's player at that slot; later drafts from the season before). Better-of picks go to whoever gets them where the picks are projected to land. Open spots go to the free agents a team's cap position can buy: a starter with real cap room, a rotation player with the mid-level, minimums after that.</p>" +
      "<h3>Surplus value</h3><p>For each season left on a contract: value minus salary" + (H.cfg.disc > 0 ? ", discounted " + pct(H.cfg.disc) + " a year (about the cap's growth, so values read in today's cap dollars)" : ", in real dollars (set a discount rate, 7% is about the cap's growth, to see today's cap dollars)") + ". This season only counts the part still to play.</p>" +
      (H.warOn() ? "<p><b>On-court value</b> (the default since December 2026) is what a player is worth on the court: the wins he adds over a replacement player, priced at what the league pays for a win, plus the minimum a replacement would cost. A win costs " + money(H.perWin()) + " this season: the league's payroll above what 30 rosters of minimum players would cost, over the 825 wins teams earn above 30 replacement-level teams. Wins are 2.75 per point of net rating, so a player at +4 per 100 for 32 minutes in 62 games adds about 8.3 wins. Replacement is -2.0 per 100, Basketball-Reference's VORP line.</p>" +
      "<p>Every input is fit to 22 seasons of careers (Basketball-Reference, nbarapm.com's DARKO, LEBRON and RAPM histories and 2,341 Spotrac contracts). <b>Impact now</b> is today's DARKO, nudged toward LEBRON and BPM where history says DARKO under-reads them. <b>Impact ahead</b> projects DARKO one to four seasons out from age, archetype and recent availability: good players start giving back value at 26 and creators fade faster after 28, while young players grow and never project below today before 28. <b>Games</b> come from his last three seasons, age, minutes and size: a starter now plays about three games in four, not the 85% the old model assumed. <b>Still playing</b> weights each future season by the chance he's in the league, by age and level. On 912 contracts signed from 2012 to 2021, this projected what players delivered 10% more accurately than the old model, which ran about $14 million too high on big deals. <b>The Ringer's Top 100</b> pulls each player a fifth of the way toward the impact of whoever holds his Ringer rank on our list, at most 0.6 points (about $5 million a season for a starter) and fading a quarter a season out: its panel catches what the stats miss on small samples and new roles. Someone who's played real minutes but isn't on the list is pulled toward No. 115 if we rank him higher, and the injured aren't pulled at all. On any player card, <b>Your read</b> adds your own adjustment to his impact. The legacy model (impact to a power, scaled to payroll) is one setting away under Model settings.</p>" : "<p><b>Production</b> is minutes times value rating (below) above replacement (-2.5, what a free minimum-salary player gives you), with that margin raised to the power of the star premium (" + H.cfg.convex.toFixed(2) + "). The premium is there because minutes and roster spots are scarce: one +4 player is worth far more than two +1 players, and the max means stars are always paid less than they're worth. With a linear price (1.0), cheap role players on long minimum deals outranked stars. Minutes are what he actually plays (with last season counting as 10 games, so a player back from a short injury isn\'t priced at a full starter\'s load), fading over a few seasons toward what his rating would earn. It's priced so the whole league's production adds up to the whole league's payroll: a dollar of production costs what teams actually spend on it, on average. The max holds star pay down, so stars come out well ahead of their contracts, and mid-priced deals, the worst value in free agency, come out somewhat behind. (Pricing off what role players get as free agents instead made the middle look half-wasted.) Only " + pct(H.cfg.growth) + " of a young player's projected improvement counts, since a lot of it never shows up; decline counts in full. A first- or second-year player's rating starts as a guess from his draft slot, so this season's play moves it faster than a veteran's. Both settings are adjustable on the Trade Value tab.</p>" +
      "<p><b>Value rating.</b> Production doesn\'t run on impact alone. Each player\'s value rating mixes three reads, each put on the impact scale by rank (the 20th-best box score gets the impact of our 20th-best player): impact (Banner, BPM, DARKO; 55%), box production (Hollinger\'s Game Score per 100 possessions from this season blended with last; 25%, less on few minutes) and consensus (his spot in the Ringer\'s Top 100; 20%). A player outside the Top 100 splits that share between the other two. Position matters too: the average big rates about 0.8 above the average guard or wing on impact, but teams pay bigs far less for the same rating, because rebounding and rim protection show up loudly in plus-minus and bigs are easier to replace. Half of each position\'s gap to the league comes out of the value rating, and box scores rank within position, since Game Score leans big as well. Impact still leads because it\'s the best single read on winning, but plus-minus metrics are noisy and miss the scarcity of high-usage scorers, which teams pay for and box scores catch, and the Ringer adds the film read and context the numbers can\'t. The gap between a player\'s value rating and his impact today carries into later seasons, so aging still runs off the impact projection. Win projections use impact only. Change the mix under Model settings; the Rankings tab lays all three side by side. On any player card, <b>Your read</b> adds your own adjustment (up to two points per 100 either way) on top: it moves his value, contract value and trade value in your browser only, is listed under Model settings, and never touches win projections.</p>" +
      "<p><b>Availability</b> scales every season's production by the share of games he's expected to play. The cap sheet's number is last season's games played, which made one long injury (a torn Achilles) look permanent, so it's pulled 60% of the way to a typical 85%, then updated with this season's games played out of his team's games, with the history counting for two seasons.</p>") +
      "<p><b>Market</b> is what teams would pay him: Banner 19's market model, fit to 317 veteran contracts, capped at the max. It mostly prices minutes and scoring, barely impact, which is why it disagrees with production. Three things keep it honest. Age reaches stars: from 34 the price fades 15% a year, and a star used to skip that and be priced at the max at any age. That had Kawhi Leonard worth $88 million at 35, months after Toronto got him for Brandon Ingram, Gradey Dick, two firsts, a swap and two seconds, about $45 million at this page's values. He's at $45 million now. A veteran's role holds through age 30: a 28-year-old scoring 19 a night is still priced as a scorer two seasons on, moved only by aging (it used to drift toward what his impact rating implied, which had Desmond Bane at 13 points by 30). And a player's own contract counts as evidence. For players paid $28 million or more the fit alone came in at 75% of their salary at the median, and it priced Jaren Jackson Jr. at $23 million the season after one team gave him $49 million and another traded three firsts for him. So 80% of the gap between his salary and the fit is added back, fading 20% a season, but only for a new deal (four or more seasons left, which means signed in the last two summers or so; the contract data carries no signing dates) and a player still in his prime (in full through 28, nothing from 31). An older contract says what he was worth when he signed it, and it gets no help: Paul George's is priced exactly as before. It only works upward, too: a rookie-scale deal or a minimum says nothing about what he'd get.</p>" +
      "<h3>Players on rookie deals</h3><p>A player in his first four seasons is valued mostly by his draft slot at first: what that slot has produced over a draftee's first eight seasons (or, in the market view, what teams pay for it), for the part of those eight seasons still ahead. That also covers the restricted free agency and Bird rights that come after the rookie deal. His own projection takes over as he plays: about a third of the way through his rookie season, 70% after one full season and 90% after two. His own projection counts restricted free agency too: the seasons through his eighth at what he\'d be paid (his market price, capped at the 25% rookie-scale max), only where he\'s worth more, at 75% for the risk of an offer sheet or a holdout. Young players grow toward their potential but never slower than the typical age curve, so a 19-year-old who has already outplayed his draft-night potential keeps growing. Without that, a No. 1 pick lost most of his value the night he was drafted, because a 19-year-old's first box scores are rough.</p>" +
      "<h3>Draft picks</h3><p>What each slot is worth comes from what picks 1 to 60 in the 2001-2018 drafts actually produced: each of a player's first eight seasons valued with the same production model, minus what his slot pays today (the rookie scale, team options picked up only when he's worth it), then restricted free agency and Bird rights through his eighth season: his team can match any offer, so it keeps 75% of whatever he's worth above what the market would pay him. Busts count. The curve is fit to the averages (any one career capped at $350M, so one LeBron can't bend it), except No. 1, which keeps its own average: the consensus top prospect is his own market, and the smooth curve had him well short of it. No. 1 is worth about " + money(pk[0]) + ", No. 5 " + money(pk[4]) + ", No. 15 " + money(pk[14]) + ", No. 30 " + money(pk[29]) + " and No. 45 " + money(pk[44]) + ". A pick's value averages the value of every slot it could land in, weighted by its odds (not the value of the average slot, which would undersell a pick with a real shot at the top three). For 2027 the simulations play out the season, the play-in and the 3-2-1 lottery: the three worst teams get two balls each, the next seven three each, the 9 and 10 seeds two, the 7-8 play-in losers one, and the worst three can't fall below 12th, so the worst record isn't the likeliest No. 1 anymore. Later drafts spread where a team could finish around its projected record (wider each year out) and run each finish through the same lottery. A protected pick counts the slots where it conveys, plus what it turns into when it doesn't: a pick that rolls to a later year is valued in that year, one that becomes a second-rounder counts as that second, and one that turns into a swap (the Clippers' 2028 first owed to Boston: outright at 17-30, a swap for Boston's own first at 1-16) is worth the step up, played out with where each pick could land. Firsts tied up in a chain of conditions across several teams (Brooklyn's 2028 picks with Philadelphia, Phoenix and New York; Portland getting the best and worst of three in 2029) are played out the same way, each by its own terms, so every team is credited with the picks it actually ends up with. The market view uses what teams pay for picks in trades instead.</p><p><b>Class strength.</b> Those slot values are an average class, and classes aren\'t average: a No. 1 in Wembanyama\'s draft and a No. 1 in a down year are different picks. Each draft gets a multiple, set by hand from where scouts stand and kept modest, since a class\'s reputation a year or two out is only part of how it turns out: it has three parts, since classes differ in shape as well as level: the top pick (or a clear top pair), the rest of the lottery, and picks 15 on. A class can be deep without stars, or one star and a drop-off: Wembanyama\'s No. 1 was worth several average No. 1s, while the picks after him were about what those slots usually are. 2027 is a consensus down class (an evaluator told ESPN there \"might not be a single All-Star in this group\"): " + Math.round(H.CLASS[2027].top * 100) + "% at No. 1, " + Math.round(H.CLASS[2027].lot * 100) + "% for the rest of the lottery, " + Math.round(H.CLASS[2027].rest * 100) + "% after. 2028 looks a bit stronger at the top so far: " + Math.round(H.CLASS[2028].top * 100) + "% at No. 1, average after. Later drafts count as average.</p>" +
      "<h3>Pick swaps and injuries</h3><p><b>Swaps.</b> Under Draft picks in the trade builder, a team can give another the right to swap firsts in a year: the team getting it takes the other's pick in place of its own if it lands higher. Both teams have to own their own first that year with no swap, protection or condition on either, and neither pick can move in the same trade. It's valued by playing out where both picks land thousands of times, and costs the team giving it 30% more than it's worth to the team getting it, since giving one up means losing control of your own pick. The trade finder uses a swap only when picks alone can't close a gap, and never more than one per deal. <b>Injuries.</b> The badge comes from the daily injury feed: red for out (solid for out for the season), amber for day-to-day, the latest news on hover. A torn Achilles or ACL, a note saying he'll miss the season, or a player stepping away counts as out for the season; otherwise the note's timeline (\"four to six weeks\", \"re-evaluated in four months\") sets a return date, and a player still listed out past it gets another week. The games he'll miss come off this season's value and wins, and the standings: a player out for part of what's left counts as the full team for the share he plays and the team without him for the share he misses. <b>Rest and the playoffs.</b> Older players miss more games, and part of that is planned rest rather than injury: none at 30, rising to half of what they miss by 35. Wins shown are regular-season wins, but 30% of a player's value is counted as the playoffs, where the games he sat don't matter, only whether he's there. So a 38-year-old who plays 52 games a season counts as available for about 82% of the playoffs, and his value comes out about 9% higher than his regular-season games alone would say. To a particular team, the playoffs count by its odds of getting there this season: up to about 40% of the season for a sure contender, close to nothing for a lottery team, drifting back to 30% in later seasons. So a veteran who rests is worth a bit more to a contender and less to a rebuilding team. <b>Playoff minutes.</b> Rotations shrink in the playoffs and the best players play more, so in the playoff share a player's minutes rise toward 37 a game by how good he is (in full from +3 per 100), and a below-average player's shrink a little. <b>Retirement.</b> A season counts at the odds he's still playing it (from how long players of his age and level have lasted), and so does its salary: a player who retires walks away from what's left on his deal.</p>" +
      "<h3>Trades and team tools</h3><p>The same rules Banner 19 runs: salary matching by apron tier (200% plus $250K for small salaries, outgoing plus a set amount in the middle, 125% for big ones, 100% over the first apron), trade exceptions (each team's real ones, open as of Nov 2026; teams over the first apron can't use ones made last season), hard caps at the first or second apron when a team takes back more salary, combines salaries or sends cash, the cash limit, the 15-man roster limit and the Stepien rule. Deals with three to five teams check each team on everything it sends and gets. Each team's mid-level use and hard caps come from Hoops Rumors' July tracking; repeater status from the last four tax seasons.</p>" +
      "<h3>Cap holds, dead money and extensions</h3><p>Next summer's room is shown both ways: if a team renounces everyone, and with the cap holds for free agents it keeps rights to. Dead money is this season's team totals from Spotrac (later seasons only where Spotrac lists them). Extension eligibility and maximums follow the 2023 CBA: rookie-scale players the summer before their fourth season, veterans with two or fewer years left, up to 140% of their salary or the max. A player traded after signing a rookie-scale extension but before it starts carries the poison pill: the team getting him counts the average of this season and every extension year for salary matching, while his old team sends out only this season's salary.</p>" +
      "<h3>Five value models</h3><p>No single model gets every player right, so trade value is the middle of five, updated every morning: the hub's own (this season's rating, in wins over replacement at the price of a win, salary in full), a track-record version (the rating pulled toward last season's DARKO, 800 minutes this season counting as much as last season), The Marginal Player's ratings stretched onto the hub's scale, the market view (what teams pay for his production), and Stephen Noh's salary model (games x minutes x DARKO + 3, at $4.32M a win in 2025-26 dollars, grown with the cap, aged on his curve). All five count Bird rights the same way, and a young rookie still leans on his draft slot. With five the middle one is the median, so one model far off on a player doesn't move him; a player a model has no rating for (a rookie in the track-record and Marginal views) is valued on the rest. His card shows all five and says when they split or one is far off. The trade grades, the finder and the Players page all read the median.</p>" +
      "<h3>The trade card</h3><p>Each team's column shows what it receives, whether the deal passes the cap rules for that team, payroll and cap position before and after, its projected wins this season before and after, and a grade. The grade weighs the deal by the team's own situation, the same way the trade finder does: value averages the production and market views (they disagree most about picks and young players), a contender also counts this season, by what the deal does to its title and playoff odds ($200 million a title, $20 million a playoff spot, $1 million a win), a rebuilding team counts picks and young players for more and veterans for less, and an expiring veteran for half (it would lose him for nothing in the summer). Luxury tax saved or added counts too: this season's bill in full and next season's at half. Roster overages are a footnote (the team would waive someone), and a player who can't be traded yet makes the deal work starting that date. Each team's footer spells out how it's done under the cap rules (which trade exception takes whom, what new exception it creates), where it lands against the tax and aprons, and whether it's a repeater. Each grade reads the deal two ways and goes with whichever is further from even. <b>Dollars won:</b> B within $5 million of even, then B+ ($5 million), A- ($40 million), A ($70 million) and A+ ($120 million), and down a little faster on the losing side: B- (-$5 million), C+ (-$35 million), C (-$60 million), D (-$90 million) and F below -$130 million. The winning bands are set so the 2025-26 deadline deals grade close to Kevin Pelton's ESPN grades of them; the losing bands are tighter than his, since he rarely goes below a C and giving away ten firsts of value should. <b>How lopsided it is:</b> the edge as a share of everything changing hands (players, picks, wins and tax, both ways, at least $15 million), from B+ at 15% up to A at 45%, and down the same way to C. That's what makes a first for a second an A for the team getting the first, even though it only moves about $15 million. The grade only measures value; a contender giving up future value for wins now can still be making the right call.</p>" +
      "<h3>Salary weight</h3><p>Two numbers on the Contracts tab. <b>Contract surplus</b> is this contract only, value minus salary, every dollar counted: is he paid more or less than he produces. <b>Trade value</b>, what the list ranks, counts salary at the trade-market weight below, adds restricted free agency for young players and Bird rights (valued for a typical team over the cap, the same piece the trade grades add, and scaled by the odds he's still playing: in full through 35, nothing from 39), and averages two views of his worth: production (what he should produce) and market (what teams pay for his minutes and scoring, fit to 317 veteran contracts; this season's line counts from 10 games in, and a veteran 25 or older who scores or plays less than his rating implies keeps that role in later seasons). Contracts stop at the max, so for a player the market would pay the max, contracts can't say what he's worth above it, and the market view uses his production instead; otherwise every max player's market surplus sits near zero. There is no hard line for who counts: a prime-age player short of star numbers is priced part of the way to the max (rating 1.5 to 2.5 with 14 to 19 points, or impact alone from 2.7 to 3.2), and production comes into his market view as his price climbs from 75% to 95% of the max. Teams trade on both, and on last season\'s deals the average fit real trades better than either view alone. The trade finder and grades use the same average. It runs on a narrower scale than surplus (the worst contract in the league is about -$20 million in a trade, against -$90 million with every dollar counted) because that\'s how trades price money; read it against draft picks, which use the same scale: a median first is worth about " + money(H.medianFirst()) + ".</p><p>Contract surplus counts every dollar of salary. Trade value counts 65% of it by default, with 10 more points for each season after next. Teams have to spend to the salary floor and unused cap room disappears, so a dollar of salary doesn\'t cost a team a full dollar in a trade. The 65% comes from 15 real trades, the 2026 summer\'s biggest and this season\'s, with every player and pick valued: they balance best with salary at 55% to 65% (the typical side is off by about $18 million at 65%, against $29 million with every dollar counted). Counted in full, Trey Murphy III was worth about -$7 million when teams were offering multiple firsts for him. At 65% big contracts that outrun the player still read as costs: Jaylen Brown, Mikal Bridges and Aaron Gordon stay negative. Set both under Model settings. In the Trade Builder and the grades the trade weight also depends on the team: 15 points lower with $20 million or more of room under the tax (that\'s how the Nets could take Julius Randle, or Terance Mann with the 22nd pick attached), 5 lower with some room, and 10 more off this season\'s salary for a rebuilding team, whose season is gone either way. A taxpaying team\'s extra cost is the tax itself, counted separately.</p>" +
      "<h3>Role players</h3><p>A role player's surplus trades at a discount: it counts at 40% of full price. A team can sign that kind of production any summer with an exception, so nobody pays full price for it in picks. Good bench players on small contracts go for a first or two in real trades (Ayo Dosunmu, Keon Ellis, Coby White), not the four or five their surplus adds up to, and at full price the players and picks Miami sent for Giannis Antetokounmpo came to $130 million against $75 million for him and Bobby Portis; with the discount it's $95 million. Who counts as a role player goes by his value as a share of the cap, the two views averaged, this season or next, whichever is higher (so a young player on the rise isn't held to his old role): 11% of the cap or less is a role player, a fifth of the cap or more counts in full, and it's eased in between. Only surplus is marked down. A contract that costs more than the player is worth counts in full, and so does a star: a team can't sign one of those with an exception. A player's card says when the discount applies to him.</p>" +
      "<h3>Timing, protections, fit and long-term money</h3><p><b>Timing rules.</b> Free agents signed in the summer can't be traded until Dec. 15, and a player acquired by trade can't be combined with other salaries for two months (tracked from the daily rosters, so any team change counts); either makes a deal work starting that date rather than failing it, unless the date falls after the Feb. 11 trade deadline, when the deal can't happen this season at all (a veteran extension with a raise over 40% blocks trades for six months, so Payton Pritchard's October extension keeps him off the market until April). A team's first-round pick seven years out is frozen when it finishes a season over the second apron (Boston, Minnesota and Phoenix's 2032 firsts; Cleveland's 2033), and frozen picks can't be traded. The 2027 lottery follows the 3-2-1 rules: Washington's pick can't be first again and Utah's can't be top five a third straight year. A team can't trade for a player it traded away within the past year: from the past year's trades, dated, plus any trade since, caught by the twice-daily roster snapshot (a player straight from one team to another between snapshots; one who drops off every roster and turns up later counts as a signing). <b>Stepien.</b> A team that trades a first can't be left without one in back-to-back future years, checked every way its picks could convey: a protected first it owes that rolls over (Miami's 2027 to Charlotte, unprotected in 2028) could take either year's pick, and another team's protected pick it holds might go back, so neither counts as owned. <b>Protections.</b> Any first-round pick you send can be protected (top 3, 5, 8, 10, 11, 16 or 20; the 3-2-1 lottery bars new top-12 to top-15 protections). In the protected range it stays and turns into a second-rounder, and its value counts the slots where it conveys plus that second. <b>Fit.</b> Each team's needs come from its rotation: the minutes-weighted percentiles of its nine heaviest-minute players in shooting, finishing, shot creation, playmaking, ball security, rim protection, rebounding and perimeter defense. A player strong where his new team is weak counts for up to 25% more to it. <b>Long-term money.</b> Grades count the luxury tax for every season the contracts run, and a first-round pick that moves takes its rookie-scale salary with it from the season after its draft (tax added: this season in full, then 60%, 45%, 35% and 25%; tax saved: up to what shedding the salary another way would cost), all of it scaled by how much the team cares: its owner's appetite for tax (pays, dodges, never pays) and where it stands, so a contender whose owner pays counts a quarter of every tax dollar, one whose owner dodges it 70%, and a team out of the race most or all of it; crossing the tax line or an apron scales the same way. A pure salary dump (taking back under a quarter of the salary it sends) gets the whole tax bill it saves this season, and salary further out costs more: a salary dollar counts at the salary weight this season and next, then 10 points more each season after, since money years out eats flexibility. The card shows each team's payroll change season by season.</p>" +
      "<h3>Trade finder</h3><p>Start from a team or from one player. Every team weighs a deal by where it is: contenders (65% or better to make the playoffs) and teams in the middle also count what it does for this season, by its title and playoff odds before and after (the rest of the season and the playoffs played out on the same dice): $200 million a title, $20 million a playoff spot and $1 million a win, so a win is worth far more to a team near the top than to one at the edge of the playoffs; rebuilding teams (30% or worse) count picks for 30% more (their own star, if he's among the league's top 30, they value the way a team in the middle would) and players by age (24 and under 20% more, 25 10% more, 28 10% less, 30 20% less, 32 and older 30% less), count this season's play at 40% since it's next year on that matters to them, and count expiring veterans at half since they'd walk for nothing; teams in between lean the same way, more gently. A player whose deal ends inside the five-year window also brings his Bird rights: a season he re-signs for is worth what a season under contract is (his value on both views, minus his new salary at the salary weight), over three seasons of the next deal, times the chance he re-signs (60%, or 85% for a restricted free agent). A team with cap room could sign a player like him anyway, so it counts only the part above his price and a third of the rest. So an expiring good player can beat a lesser one with years left. A team trying to win doesn't take on a player who's out for the season, and injured players lose the part of this season they'll miss. Each side's grade adds the luxury tax it saves or adds over every season the contracts run. Tax added counts in full this season and less after; tax saved counts only up to what getting under some other way would cost (about 40 cents per dollar shed over the line, 60 this season), so a team projected $20 million over next season doesn't value a dump at its whole $38 million bill, and rebuilding teams over the line stop attaching lottery picks just to save it. That's what lets a deal work for both sides, since on one value scale every trade is zero-sum. <b>Win-win</b> finds deals both teams come out ahead on, and a contender can't get worse this season in one. A team's young core (its top three by rating or minutes, 27 or under, and young players on 25% of the cap or more) isn't offered up. Going after one player, though, the finder also tries one of the team's own young core for a player worth more in a trade, marked as giving up a core player: teams rarely do it, but they do (New Orleans sent Trey Murphy for Michael Porter Jr.). When no team can meet the price for a player, usually a contender's star, the finder shows the closest offers instead: the most each team could send and still come out ahead itself, with how far short of his team's price each one falls. Players who can't be traded until Dec. 15 count when the date is within six weeks; those deals say when they work. A quick estimate of wins finds the candidates, then the shortlist runs the trade card's full season simulation, so the wins on a deal match what loading it shows. In that simulation a newcomer takes minutes from the end of the bench first, not a slice from everyone, and a power forward can cover center minutes when a team is short of bigs. <b>Buyer</b> adds win-now players for picks, young players and salary, keeping the overpay modest. <b>Seller</b> moves veterans to teams trying to win and asks for picks and young players while the buyer still comes out ahead. Going after one player (or shopping one), the other team can come out up to $3 million behind: real trades land near even, and this season's graded trades all had one side a little behind on this model, so a stricter floor hid deals teams actually made. Every deal is checked against the full cap rules, roster limits and the Stepien rule, which only limits trading first-round picks away (a team already short from older deals can still trade players).</p>" +
      "<h3>Free agents</h3><p>The list is everyone whose contract ends before the season you pick, with options called the way the model expects: a player option is declined when he's more likely to opt out than in, a team option when he's worth less than 80% of his salary. Players the model expects to opt in but who have at least a 20% chance of opting out are listed separately under Could opt out. Fair value is what he should produce per year over the deal the market would give him; the market estimate is what teams would actually pay. Restricted free agents can be matched by their own team. Later summers are rougher, since trades, extensions and re-signings between now and then aren't known.</p>" +
      "<h3>Later seasons</h3><p>A player whose deal ends re-signs if he's worth at least 85% of his market price and is 33 or younger (his team holds his Bird rights, so it can go over the cap to keep him; restricted free agents are matched at a lower bar). Everyone else leaves, everyone ages a year at a time, and each team's draft picks arrive where the 3-2-1 lottery is likeliest to put them. Open spots go to the free agents a team's cap position can buy, unless that box is unchecked.</p>" +
      "<h3>What it doesn't do</h3><p>Aggregation windows and other timing rules aren't enforced (players signed this summer and the deadline get a warning). No second-round rookies on the slider, and the most tangled pick conditions (Oklahoma City's chain of 2027 swaps) stay with whoever holds them today. Mid-level use after mid-July isn't tracked.</p>" +
      '<p class="note">Built on the shared NBA library (nba/lib) that Banner 19 and Hard Cap also run on, so a cap rule or contract fix lands in all three.</p></div>';
    view.innerHTML = html;
    methodToc();
  }

  // ---------- start ----------
  // Tonight (the front page) and game previews only need tonight.json: draw them as soon as it lands, then again
  // with the full league once it's built
  parse();
  if ((state.route === "tonight" || state.route === "game") && window.Tonight) Tonight.load().then(function () {
    if (H || (state.route !== "tonight" && state.route !== "game")) return;
    if (state.route === "game") gamePage(); else tonightPage();
    var tb = document.querySelector('.tabs a[data-tab="tonight"]'); if (tb) tb.setAttribute("aria-current", "page");
  });
  function get(u, opt) { return fetch(u, { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(u + " " + r.status); return r.json(); }).catch(function (e) { if (opt) return null; throw e; }); }
  Promise.all([get("../celtics/data.json"), get("../hardcap/stats.json", true), get("../hardcap/contracts.json", true), get("../celtics/live.json", true), get("../draft/nba.json", true), get("data/picks.json"), get("../tools/draft_teams.json", true), get("data/tpes.json", true), get("data/exceptions.json", true), get("data/dead.json", true), get("data/darko.json", true), get("data/taxhist.json", true), get("data/ratings.json", true), get("data/lineups.json", true), get("data/frozen.json", true), get("data/moves.json", true), get("data/trades.json", true), get("../draft/nba2028.json", true), get("data/ringer100.json", true), get("data/value_model.json", true), get("data/deals.json", true), get("data/value_models.json", true)])
    .then(function (r) {
      H = Hub.build({ data: r[0], stats: r[1] || {}, fixes: r[2], live: r[3], board: r[4] || {}, picks: r[5], teams: r[6], tpes: r[7], exceptions: r[8], dead: r[9], darko: r[10], taxhist: r[11], ratings: r[12], lineups: r[13], frozen: r[14], moves: r[15], trades: r[16], board2028: r[17], ringer: r[18], valueModel: r[19], deals: r[20], valueModels: r[21] }, { value: load("value", "war"), starPrem: load("starPrem2", 0.1), mode: load("mode", "prod"), disc: load("disc", 0.07), fill: load("fill", true), convex: load("convex3", 1.5), growth: load("growth", 0.5), salW: load("salW4", 1), tradeSalW: load("tradeSalW2", 1), vblend: load("vblend", "bal") });
      // Data freshness: a banner when a feed has gone quiet, and the full list under How it works
      if (window.Fresh) {
        H.fresh = Fresh.check({ "hardcap/stats.json": r[1], "celtics/live.json": r[3], "draft/nba.json": r[4], "nba/data/darko.json": r[10], "nba/data/ratings.json": r[12], "nba/data/lineups.json": r[13], "nba/data/ringer100.json": r[18] });
        var stale = H.fresh.filter(function (f) { return f.stale; }), fb = $("#fresh");
        if (stale.length && fb) {
          fb.hidden = false;
          var desc = stale.length > 3 ? stale.length + " feeds haven\'t updated since " + esc(fmtShort(stale.map(function (f) { return f.when || ""; }).sort()[0] || "")) : stale.map(function (f) { return esc(f.label) + (f.when ? " last updated " + esc(fmtShort(f.when)) : " didn't load"); }).join("; ");
          fb.innerHTML = "<b>Some data is behind.</b> " + desc + '. Numbers that lean on it may be off. <a href="' + href("method", {}) + '">See the data feeds</a>';
        }
      }
      H.box = r[1] || {}; H.fixes = r[2] || {}; H.minScale = r[0] && r[0].cba && r[0].cba.min_scale;
      H.keep = load("keep", {}) || {};
      var adj0 = load("adj", {}) || {}; Object.keys(adj0).forEach(function (id) { if (H.W.P[id]) H.adj[id] = +adj0[id]; }); if (Object.keys(H.adj).length) H.reset();
      fillBox.checked = H.cfg.fill;
      $("#foot").innerHTML = "Rosters and contracts as of " + esc(H.asOf) + ". Updated every day from Basketball-Reference, ESPN, DARKO, pbpstats and the Big Board. " + howLink() + ".";
      render();
      // a link straight to a player's card (My teams uses it): /nba/?card=<id>
      var dl = new URLSearchParams(location.search).get("card"); if (dl && H.W.P[dl]) openCard(dl); else if (dl && window.Search) Search.miss(dl);
    })
    .catch(function (e) { view.innerHTML = '<p class="loading">Couldn\'t load the league: ' + esc(e.message) + "</p>"; });
  // find any player or team (assets/search.js)
  if (window.Search) Search.mount({ sport: "nba", placeholder: "Search NBA players and teams", hint: "Type a player or a team, like Tatum or Celtics.",
    index: function () {
      if (!H || !H.W || !H.W.P) return [];
      var out = Object.keys(H.teams).map(function (c) { var t = team(c); return { id: c, kind: "t", name: t.name, sub: (t.conf === "E" ? "East" : "West") + (t.w != null ? ", " + t.w + "-" + t.l : ""), also: c + " " + (t.short || ""), w: 5 }; });
      Object.keys(H.W.P).forEach(function (id) { var p = H.W.P[id]; if (!p || !p.n || p.fill) return; var t = team(p.t); out.push({ id: id, kind: "p", name: p.n, sub: (H.teams[p.t] ? t.short : "Free agent") + (p.pos ? ", " + p.pos : ""), also: (t.name || "") + " " + (p.t || ""), w: Math.min(5, (H.salary(p, 0) || 0) / 1e7) }); });
      return out;
    },
    pic: function (x, s) { return x.kind === "t" ? logo(x.id, s) : face(H.W.P[x.id], s); },
    open: function (x) { if (x.kind === "t") location.hash = href("team/" + x.id, {}); else openCard(x.id); } });
})();
