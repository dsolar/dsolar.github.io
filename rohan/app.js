(function () {
  "use strict";
  document.documentElement.classList.add("js");
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var fmt = function (n, d) { return n == null || !isFinite(n) ? "-" : n.toLocaleString("en-US", { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d }); };
  var ord = function (n) { var s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
  var store = { get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };

  /* ---------- tabs ---------- */
  var TABS = ["season", "rosters", "moves", "history", "drafts", "rules"];
  var LEGACY = { "connected-board": "season", "league-desk": "season", now: "season", matchups: "season", injuries: "season", byes: "season", "thursday-spotlight": "season", league: "rules", constitution: "rules", winners: "history", teams: "history", "standings-2025": "history", keepers: "drafts" };
  function show(tab, scroll) {
    if (TABS.indexOf(tab) < 0) tab = "season";
    document.querySelectorAll("[data-panel]").forEach(function (p) { p.classList.toggle("on", p.dataset.panel === tab); });
    document.querySelectorAll("[data-tab]").forEach(function (a) { a.setAttribute("aria-selected", a.dataset.tab === tab ? "true" : "false"); });
    if (scroll) window.scrollTo({ top: Math.min(window.scrollY, document.querySelector(".tabs").offsetTop), behavior: "auto" });
  }
  function route() {
    var h = location.hash.slice(1);
    show(TABS.indexOf(h) >= 0 ? h : (LEGACY[h] || "season"), TABS.indexOf(h) >= 0);
  }
  window.addEventListener("hashchange", route);
  route();

  Promise.all([
    fetch("season.json?v=20261215a", { cache: "no-store" }).then(function (r) { if (!r.ok) throw Error(r.status); return r.json(); }),
    fetch("archive.json", { cache: "force-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
  ]).then(function (res) {
    render(res[0]); if (res[1]) drafts(res[1]);
    liveFinal(res[0]);
    var teams = res[0].teams;
    fetch("moves.json?v=20261213a", { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (m) { moves(m, teams); }).catch(function () { $("moves-note").textContent = "Transactions didn't load."; });
    fetch("grades.json", { cache: "no-cache" }).then(function (r) { return r.json(); }).then(report).catch(function () { $("rg-note").textContent = "The report card didn't load."; });
    fetch("history.json?v=20261214a", { cache: "no-store" }).then(function (r) { return r.json(); }).then(history).catch(function () { $("champ-note").textContent = "League history didn't load."; });
  })
    .catch(function () { $("source").textContent = "The league data didn't load. Open ESPN for the official league."; });

  /* ---------- the final week, live ----------
     While the championship's last week is on and season.json still has ESPN's zeros for it, score each team's starters
     from Sleeper's live box scores with the league's rules (live.js) every 90 seconds the page is open, and redraw.
     ESPN's numbers take over at the next import. */
  function liveFinal(d) {
    var fw = (d.chase && d.chase.final && d.chase.final.weeks) || [], wk = d.week, rows = (d.chase && d.chase.live && d.chase.live[wk]) || [];
    if (!window.RohanLive || fw.indexOf(wk) < 0 || !rows.length || rows.some(function (e) { return e.pts > 0; })) return;
    var timer = null, base = JSON.parse(JSON.stringify(d.teams.map(function (t) { return t.roster.map(function (p) { return p.pts; }); })));
    var STARTER = { QB: 1, RB: 1, WR: 1, TE: 1, FLEX: 1, "D/ST": 1, K: 1 };
    function tick() {
      if (document.hidden) return;
      RohanLive.state().then(function (st) {
        if (!st || st.season_type !== "regular" || Number(st.week) !== wk) { stop(); return null; }
        return RohanLive.week(st.season || d.season, wk);
      }).then(function (W) {
        if (!W) return;
        var any = false;
        d.teams.forEach(function (t, ti) {
          var sum = 0;
          t.roster.forEach(function (p, pi) {
            var hit = RohanLive.find(W, p);
            p.pts = hit && hit.gp ? hit.pts : base[ti][pi];
            if (hit && hit.gp) any = any || !!STARTER[p.slot];
            if (STARTER[p.slot]) sum += p.pts || 0;
          });
          rows.forEach(function (e) { if (e.team === t.id) e.pts = Math.round(sum * 100) / 100; });
        });
        if (!any) return;
        return fetch("https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=2&week=" + wk + "&dates=" + (d.season || new Date().getFullYear() - 1), { cache: "no-store" })
          .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }).then(function (sb) {
            var ev = (sb && sb.events) || [];
            d.chase.done = ev.length > 0 && ev.every(function (e) { return e.status && e.status.type && e.status.type.completed; });
            return W;
          });
      }).then(function (W) {
        if (!W) return;
        render(d);
        var at = new Date(W.at).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
        if (d.chase.done) stop();
        $("source").innerHTML = "<b>" + (d.chase.done ? "Final, unofficial" : "Live") + "</b> · Week " + wk + " from box scores, scored with the league's rules, as of " + esc(at) + " ET · " +
          "ESPN's lineups as of the last import · <a href=\"" + esc(d.espn) + "\">Official scores on ESPN ↗</a>";
        $("status-chip").classList.add("live");
      }).catch(function () {});
    }
    function stop() { if (timer) clearInterval(timer); timer = null; }
    tick();
    timer = setInterval(tick, 90000);
    document.addEventListener("visibilitychange", function () { if (!document.hidden && timer) tick(); });
  }

  function render(d) {
    var teams = d.teams, byId = {};
    teams.forEach(function (t) { byId[t.id] = t; });
    var REG = d.schedule.filter(function (m) { return m.week <= 13; });
    var weeks = []; REG.forEach(function (m) { if (weeks.indexOf(m.week) < 0) weeks.push(m.week); });

    /* per-team weekly results */
    var res = {}; teams.forEach(function (t) { res[t.id] = []; });
    REG.forEach(function (m) {
      res[m.away][m.week] = { pts: m.ap, opp: m.home, oppPts: m.hp, win: m.ap > m.hp };
      res[m.home][m.week] = { pts: m.hp, opp: m.away, oppPts: m.ap, win: m.hp > m.ap };
    });
    /* all-play + weekly ranks */
    var rankOf = {};
    teams.forEach(function (t) { t.apW = 0; t.apL = 0; t.weekTops = 0; });
    weeks.forEach(function (w) {
      var list = teams.map(function (t) { return { id: t.id, pts: res[t.id][w].pts }; }).sort(function (a, b) { return b.pts - a.pts; });
      list.forEach(function (e, i) {
        rankOf[e.id + ":" + w] = i + 1;
        byId[e.id].apW += list.length - 1 - i; byId[e.id].apL += i;
        if (i === 0) byId[e.id].weekTops++;
      });
    });
    var pfRank = teams.slice().sort(function (a, b) { return b.pf - a.pf; });
    teams.forEach(function (t) { t.pfRank = pfRank.indexOf(t) + 1; t.luck = t.w - t.apW / (t.apW + t.apL) * weeks.length; });

    /* header + source */
    var when = new Date(d.updated).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    var inChase = d.week >= 14 && d.week <= 17, round = d.week <= 15 ? 1 : 2;
    $("status-text").textContent = inChase ? "The CHASE · " + (round === 1 ? "Round 1" : "Championship") + " · Week " + d.week : "Week " + d.week;
    $("status-chip").classList.toggle("live", Date.now() - Date.parse(d.updated) < 6 * 3600000);
    $("source").innerHTML = "<b>ESPN import</b> · Week " + d.week + " · " + esc(when) + " ET · <a href=\"" + esc(d.espn) + "\">Official scores on ESPN ↗</a>";

    var mine = Number(store.get("rohan:team")) || null;

    /* ---------- CHASE ---------- */
    var live = (d.chase && d.chase.live) || {}, r1 = d.chase.round1;
    var sum = function (id, key) { var s = 0, any = false; r1.weeks.forEach(function (w) { (live[w] || []).forEach(function (e) { if (e.team === id && e[key] != null) { s += e[key]; any = true; } }); }); return any ? s : null; };
    var racers = teams.filter(function (t) { return r1.seeds.indexOf(t.seed) >= 0; }).map(function (t) { return { t: t, pts: sum(t.id, "pts") || 0, proj: sum(t.id, "proj") }; })
      .sort(function (a, b) { return b.pts - a.pts || a.t.seed - b.t.seed; });
    var played = r1.weeks.filter(function (w) { return live[w]; });
    var max = Math.max.apply(null, racers.map(function (r) { return Math.max(r.pts, r.proj || 0); })) || 1;
    var second = racers[1] ? racers[1].pts : 0;
    $("chase-title").textContent = round === 1 ? "Round 1: four teams, two spots" : "The championship";
    var byProj = racers.filter(function (r) { return r.proj != null; }).slice().sort(function (a, b) { return b.proj - a.proj; });
    // the championship: the two byes and round 1's top two, over weeks 16 and 17 (ESPN's projection for the two weeks rides on week 17)
    var fw = (d.chase.final && d.chase.final.weeks) || [16, 17], sumW = function (id, ws, key) { var s = 0, any = false; ws.forEach(function (w) { (live[w] || []).forEach(function (e) { if (e.team === id && e[key] != null) { s += e[key]; any = true; } }); }); return any ? s : null; };
    var finalists = round === 2 ? teams.filter(function (t) { return t.seed <= 2; }).concat(racers.slice(0, 2).map(function (r) { return r.t; }))
      .map(function (t) { return { t: t, pts: sumW(t.id, fw, "pts") || 0, proj: sumW(t.id, fw, "proj") }; }).sort(function (a, b) { return b.pts - a.pts || a.t.seed - b.t.seed; }) : [];
    var finalProj = finalists.filter(function (r) { return r.proj != null; }).slice().sort(function (a, b) { return b.proj - a.proj; });
    $("chase-note").textContent = (d.chase.projNote ? d.chase.projNote + " " : (played.length ? "Week " + played.join(" and ") + " of the two-week round is in progress. " : "")) +
      (round === 2 ? (finalProj.length ? "On those projections, " + finalProj[0].t.name + " takes the CHASE." : "") : byProj.length >= 2 ? "On those projections, " + byProj[0].t.name + " and " + byProj[1].t.name + " advance." : "");
    $("race").innerHTML = racers.map(function (r, i) {
      var done = round === 2;   // round 1 is over: who went through and who didn't
      var behind = i >= 2 ? "<small>" + fmt(second - r.pts, 1) + " behind 2nd" + (done ? ", out" : "") + "</small>" : "<small>" + (done ? (i === 0 ? "Won the round" : "Took the last spot") : i === 0 ? "Leads the round" : "Holding the last spot") + "</small>";
      return "<li class=\"" + (i === 2 ? "cut " : "") + (r.t.id === mine ? "mine" : "") + "\"><span class=\"seed\">" + r.t.seed + "</span>" +
        "<span class=\"nm\">" + esc(r.t.name) + "<span class=\"tag " + (i < 2 ? "in" : "out") + "\">" + (i < 2 ? (done ? "ADVANCED" : "TOP 2") : done ? "OUT" : "CHASING") + "</span>" + behind + "</span>" +
        "<span class=\"num\">" + fmt(r.pts) + (r.proj != null ? "<small>proj " + fmt(r.proj, 1) + "</small>" : "") + "</span>" +
        "<span class=\"bar\"><u style=\"width:" + ((r.proj || 0) / max * 100).toFixed(1) + "%\"></u><i style=\"width:" + (r.pts / max * 100).toFixed(1) + "%\"></i></span></li>";
    }).join("");
    var byes = teams.filter(function (t) { return t.seed <= 2; });
    if (round === 2) {
      var fmax = Math.max.apply(null, finalists.map(function (r) { return Math.max(r.pts, r.proj || 0); })) || 1, PRIZE = ["$700", "$225", "$100", ""];
      $("final-list").innerHTML = finalists.map(function (r, i) {
        return "<li class=\"" + (r.t.id === mine ? "mine" : "") + "\"><span class=\"seed\">" + r.t.seed + "</span><span class=\"nm\">" + esc(r.t.name) + "<small>" + esc(r.t.owner) + (PRIZE[i] ? " · " + (d.chase.done ? (i === 0 ? "wins the CHASE and " + PRIZE[i] : "wins " + PRIZE[i]) : PRIZE[i] + " if it ends this way") : "") + "</small></span>" +
          "<span class=\"num\">" + fmt(r.pts) + (r.proj != null ? "<small>proj " + fmt(r.proj, 1) + "</small>" : "") + "</span>" +
          "<span class=\"bar\"><u style=\"width:" + ((r.proj || 0) / fmax * 100).toFixed(1) + "%\"></u><i style=\"width:" + (r.pts / fmax * 100).toFixed(1) + "%\"></i></span></li>";
      }).join("");
      $("final-list").className = "race";   // the same leaderboard as round 1's
    } else
    $("final-list").innerHTML = byes.map(function (t) { return "<li><span class=\"seed\">" + t.seed + "</span><span>" + esc(t.name) + "<small>" + esc(t.owner) + " · " + t.w + "–" + t.l + " · bye</small></span></li>"; }).join("") +
      "<li class=\"tbd\"><span class=\"seed\">?</span><span>Round 1 leader<small>Currently " + esc(racers[0] ? racers[0].t.name : "TBD") + "</small></span></li>" +
      "<li class=\"tbd\"><span class=\"seed\">?</span><span>Round 1 runner-up<small>Currently " + esc(racers[1] ? racers[1].t.name : "TBD") + "</small></span></li>";
    if (!$("final").querySelector(".trophy-line")) $("final").insertAdjacentHTML("beforeend", "<p class=\"trophy-line\">Highest combined score over weeks 16 and 17 takes the CHASE and $700. Second gets $225, third $100.</p>");
    var consTeams = teams.filter(function (t) { return t.seed >= 7; });
    // the consolation teams' points this round (both weeks of the championship once it's on)
    var lw = round === 2 ? consTeams.map(function (t) { return { team: t.id, pts: sumW(t.id, fw, "pts") || 0 }; }) : live[d.week] || [];
    $("consolation").innerHTML = "<b>Consolation:</b> " + consTeams.map(function (t) {
      var e = lw.filter(function (x) { return x.team === t.id; })[0];
      return esc(t.name) + (e ? " " + fmt(e.pts, 1) : "");
    }).join(" · ") + ". " + esc(teams.filter(function (t) { return t.pfRank === 10; })[0].name) + " finished last in points and owes the extra buy-in.";

    /* ---------- standings ---------- */
    var strip = function (t) { return "<span class=\"strip\" aria-label=\"Weekly results\">" + weeks.map(function (w) { var r = res[t.id][w]; return "<i class=\"" + (r.win ? "w" : "") + "\" title=\"Wk " + w + ": " + (r.win ? "W " : "L ") + fmt(r.pts) + "–" + fmt(r.oppPts) + " vs " + esc(byId[r.opp].name) + "\"></i>"; }).join("") + "</span>"; };
    var pointsLeader = pfRank[0];
    $("standings").innerHTML = "<thead><tr><th class=\"l\">Seed</th><th class=\"l\">Team</th><th>W–L</th><th>PF</th><th class=\"hm\">PA</th><th class=\"hm\">Diff</th><th>All-play</th><th class=\"hm\">Streak</th><th class=\"l hm\">Weeks 1–13</th></tr></thead><tbody>" +
      teams.map(function (t) {
        var diff = t.pf - t.pa;
        var cls = (t.seed <= 2 ? "bye" : t.seed <= 6 ? "chase" : "") + (t.seed === 6 ? " cutline" : "") + (t.id === mine ? " mine" : "");
        return "<tr class=\"" + cls + "\"><td>" + t.seed + "</td><td class=\"l\"><b>" + esc(t.name) + "</b><small>" + esc(t.owner) + (t === pointsLeader ? " · points leader" : "") + "</small></td><td><b>" + t.w + "–" + t.l + "</b></td><td>" + fmt(t.pf) + "<br><small class=\"muted\">" + ord(t.pfRank) + "</small></td><td class=\"hm\">" + fmt(t.pa) + "</td><td class=\"hm " + (diff >= 0 ? "pos" : "neg") + "\">" + (diff >= 0 ? "+" : "") + fmt(diff, 1) + "</td><td>" + t.apW + "–" + t.apL + "</td><td class=\"hm\">" + esc(t.streak) + "</td><td class=\"l hm\">" + strip(t) + "</td></tr>";
      }).join("") + "</tbody>";

    /* ---------- superlatives ---------- */
    var games = REG.map(function (m) { var hiA = m.ap >= m.hp; return { week: m.week, w: hiA ? m.away : m.home, l: hiA ? m.home : m.away, wp: Math.max(m.ap, m.hp), lp: Math.min(m.ap, m.hp) }; });
    var scores = []; REG.forEach(function (m) { scores.push({ id: m.away, pts: m.ap, week: m.week }, { id: m.home, pts: m.hp, week: m.week }); });
    var hi = scores.slice().sort(function (a, b) { return b.pts - a.pts; })[0];
    var lo = scores.slice().sort(function (a, b) { return a.pts - b.pts; })[0];
    var blow = games.slice().sort(function (a, b) { return (b.wp - b.lp) - (a.wp - a.lp); })[0];
    var close = games.slice().sort(function (a, b) { return (a.wp - a.lp) - (b.wp - b.lp); })[0];
    var badLoss = games.slice().sort(function (a, b) { return b.lp - a.lp; })[0];
    var tops = teams.slice().sort(function (a, b) { return b.weekTops - a.weekTops; })[0];
    var avg = scores.reduce(function (s, x) { return s + x.pts; }, 0) / scores.length;
    var n = function (id) { return esc(byId[id].name); };
    var sup = [
      ["High score", fmt(hi.pts), n(hi.id) + ", week " + hi.week],
      ["Low score", fmt(lo.pts), n(lo.id) + ", week " + lo.week],
      ["Biggest blowout", "+" + fmt(blow.wp - blow.lp, 1), n(blow.w) + " over " + n(blow.l) + ", week " + blow.week],
      ["Closest game", fmt(close.wp - close.lp), n(close.w) + " over " + n(close.l) + ", week " + close.week],
      ["Toughest loss", fmt(badLoss.lp), n(badLoss.l) + " lost to " + n(badLoss.w) + ", week " + badLoss.week],
      ["Most weekly highs", tops.weekTops + " weeks", n(tops.id) + " led the league " + tops.weekTops + " times. League average: " + fmt(avg, 1)]
    ];
    $("supers").innerHTML = sup.map(function (s) { return "<div><span>" + s[0] + "</span><strong>" + s[1] + "</strong><p>" + s[2] + "</p></div>"; }).join("");
    var lk = teams.slice().sort(function (a, b) { return b.luck - a.luck; }), lmax = Math.max.apply(null, lk.map(function (t) { return Math.abs(t.luck); })) || 1;
    $("luck").innerHTML = lk.map(function (t) {
      var w = Math.abs(t.luck) / lmax * 50;
      return "<li><span>" + esc(t.name) + "</span><span class=\"b\"><i class=\"" + (t.luck >= 0 ? "p" : "n") + "\" style=\"width:" + w.toFixed(1) + "%\"></i></span><span class=\"" + (t.luck >= 0 ? "pos" : "neg") + "\">" + (t.luck >= 0 ? "+" : "") + t.luck.toFixed(1) + "</span></li>";
    }).join("");

    /* ---------- heat ---------- */
    // the top four dark under white numbers, the rest light under dark ones, with a step between so ranks 4 and 5
    // both clear 4.5:1 (an even ramp left them mid-green, where neither color read)
    var mix = function (r) { var f = r <= 4 ? (r - 1) / 3 * 0.3 : 0.55 + (r - 5) / 5 * 0.45; var a = [33, 72, 58], b = [243, 236, 222]; return "rgb(" + a.map(function (v, i) { return Math.round(v + (b[i] - v) * f); }).join(",") + ")"; };
    $("heat").innerHTML = "<thead><tr><th class=\"l\">Team</th>" + weeks.map(function (w) { return "<th>" + w + "</th>"; }).join("") + "<th>Avg</th></tr></thead><tbody>" +
      teams.map(function (t) {
        return "<tr><td class=\"l\">" + esc(t.name) + "</td>" + weeks.map(function (w) {
          var r = res[t.id][w], rk = rankOf[t.id + ":" + w];
          return "<td><span class=\"" + (r.win ? "w" : "") + "\" style=\"background:" + mix(rk) + ";color:" + (rk <= 4 ? "#fff" : "#172c24") + "\" title=\"Week " + w + ": " + ord(rk) + " of 10 · " + (r.win ? "beat " : "lost to ") + esc(byId[r.opp].name) + "\">" + Math.round(r.pts) + "</span></td>";
        }).join("") + "<td class=\"avg\">" + fmt(t.pf / weeks.length, 1) + "</td></tr>";
      }).join("") + "</tbody>";

    /* ---------- rosters ---------- */
    var current = mine && byId[mine] ? mine : teams.filter(function (t) { return t.name === "Vaginette Butts"; }).map(function (t) { return t.id; })[0] || teams[0].id;
    $("team-pick").innerHTML = teams.map(function (t) { return "<button type=\"button\" role=\"tab\" data-team=\"" + t.id + "\"><span class=\"s\">" + t.seed + "</span>" + esc(t.name) + "</button>"; }).join("");
    $("team-pick").onclick = (function (e) { var b = e.target.closest("button"); if (!b) return; current = Number(b.dataset.team); store.set("rohan:team", current); drawRoster(); });
    var ORDER = { QB: 1, RB: 2, WR: 3, TE: 4, FLEX: 5, "D/ST": 6, K: 7 };
    function drawRoster() {
      var t = byId[current];
      document.querySelectorAll("#team-pick button").forEach(function (b) { var on = Number(b.dataset.team) === current; b.setAttribute("aria-selected", on ? "true" : "false"); if (on && b.parentNode.scrollWidth > b.parentNode.clientWidth) b.parentNode.scrollLeft = b.offsetLeft - 12; });
      var stage = t.seed <= 2 ? "Bye to the championship" : t.seed <= 6 ? "In CHASE Round 1" : "Consolation";
      $("team-card").innerHTML = "<p class=\"kicker\">" + ord(t.seed) + " seed · " + stage + "</p><h2>" + esc(t.name) + "</h2><p class=\"own\">" + esc(t.owner) + "</p>" +
        "<dl><div><dt>Record</dt><dd>" + t.w + "–" + t.l + "</dd></div><div><dt>All-play</dt><dd>" + t.apW + "–" + t.apL + "</dd></div><div><dt>Points for</dt><dd>" + fmt(t.pf, 1) + "</dd></div><div><dt>PF rank</dt><dd>" + ord(t.pfRank) + "</dd></div>" +
        "<div><dt>Adds</dt><dd>" + t.adds + "</dd></div><div><dt>Trades</dt><dd>" + t.trades + "</dd></div><div><dt>FAAB spent</dt><dd>$" + t.faab + "</dd></div><div><dt>Streak</dt><dd>" + esc(t.streak) + "</dd></div></dl>" + strip(t);
      var groups = [["Starters", t.roster.filter(function (p) { return ORDER[p.slot]; }).sort(function (a, b) { return ORDER[a.slot] - ORDER[b.slot]; })], ["Bench", t.roster.filter(function (p) { return p.slot === "Bench"; })], ["Injured reserve", t.roster.filter(function (p) { return p.slot === "IR"; })]];
      var row = function (p, start) {
        var inj = p.inj ? "<span class=\"inj " + esc(p.inj) + "\">" + esc(p.inj) + "</span>" : "";
        return "<tr class=\"" + (start ? "start" : "") + "\"><td class=\"slot\"><span>" + esc(p.slot === "Bench" ? "BN" : p.slot) + "</span></td><td class=\"l nm\"><b>" + esc(p.name) + "</b>" + inj + "<small>" + esc(p.nfl) + " · " + esc(p.pos) + "</small></td><td class=\"pts" + (p.pts == null ? " pending" : "") + "\">" + (p.pts == null ? "-" : fmt(p.pts, 1)) + "</td><td>" + (p.proj == null ? "-" : fmt(p.proj, 1)) + "</td></tr>";
      };
      var st = groups[0][1], tp = st.reduce(function (s, p) { return s + (p.pts || 0); }, 0), tj = st.reduce(function (s, p) { return s + (p.proj || 0); }, 0);
      $("roster").innerHTML = "<thead><tr><th class=\"l\">Slot</th><th class=\"l\">Player</th><th>Wk " + d.week + "</th><th>Proj</th></tr></thead><tbody>" +
        groups.filter(function (g) { return g[1].length; }).map(function (g, gi) {
          return "<tr class=\"grp\"><td colspan=\"4\">" + g[0] + "</td></tr>" + g[1].map(function (p) { return row(p, gi === 0); }).join("") +
            (gi === 0 ? "<tr class=\"total\"><td></td><td class=\"l\">Starters</td><td>" + fmt(tp, 1) + "</td><td>" + fmt(tj, 1) + "</td></tr>" : "");
        }).join("") + "</tbody>";
      $("roster-note").textContent = "Week " + d.week + " as of " + when + " ET. A dash means the player hadn't played yet. Lineups can change on ESPN before kickoff.";
    }
    drawRoster();

    /* ---------- owners ---------- */
    $("owners").innerHTML = teams.slice().sort(function (a, b) { return a.name.replace(/^The /, "").localeCompare(b.name.replace(/^The /, "")); }).map(function (t) { return "<div><b>" + esc(t.name) + "</b><span>" + esc(t.owner) + "</span></div>"; }).join("");
  }

  /* ---------- moves ---------- */
  function moves(m, teams) {
    var byId = {}; teams.forEach(function (t) { byId[t.id] = t; });
    var day = function (iso) { var p = iso.split("-"); return Number(p[1]) + "/" + Number(p[2]); };
    var stats = {}; teams.forEach(function (t) { stats[t.id] = { adds: 0, paid: 0, spent: 0, top: null }; });
    m.moves.forEach(function (x) { var st = stats[x.team]; if (!st) return; st.adds++; st.spent += x.bid; if (x.bid > 0) st.paid++; if (!st.top || x.bid > st.top.bid) st.top = x; });
    var trades = {}; m.trades.forEach(function (tr) { tr.sides.forEach(function (sd) { trades[sd[0]] = (trades[sd[0]] || 0) + 1; }); });
    var order = teams.slice().sort(function (a, b) { return stats[b.id].adds - stats[a.id].adds; });
    var maxA = Math.max.apply(null, order.map(function (t) { return stats[t.id].adds; })) || 1;
    var paid = m.moves.filter(function (x) { return x.bid > 0; }).length;
    $("moves-note").textContent = m.moves.length + " claims and pickups, " + paid + " with a FAAB bid, and " + m.trades.length + " trades. Through " + new Date(m.updated).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }) + ".";
    $("activity").innerHTML = "<thead><tr><th class=\"l\">Team</th><th class=\"l\">Adds</th><th>Paid</th><th>FAAB spent</th><th>Left</th><th>Trades</th><th class=\"l hm\">Biggest bid</th></tr></thead><tbody>" + order.map(function (t) {
      var st = stats[t.id];
      return "<tr><td class=\"l\"><b>" + esc(t.name) + "</b><small>" + esc(t.owner) + "</small></td><td class=\"l\"><span class=\"adds\"><i style=\"width:" + (st.adds / maxA * 100).toFixed(0) + "%\"></i></span>" + st.adds + "</td><td>" + st.paid + "</td><td>$" + st.spent + "</td><td>$" + (100 - st.spent) + "</td><td>" + (trades[t.id] || 0) + "</td><td class=\"l hm\">" + (st.top && st.top.bid ? "$" + st.top.bid + " " + esc(st.top.add) : "-") + "</td></tr>";
    }).join("") + "</tbody>";
    $("trades").innerHTML = m.trades.slice().reverse().map(function (tr) {
      return "<article class=\"trade\"><p class=\"kicker\">" + day(tr.date) + "</p><div class=\"sides\">" + tr.sides.map(function (sd) { return "<div><b>" + esc(byId[sd[0]] ? byId[sd[0]].name : "Team " + sd[0]) + "</b><span>sends " + sd[1].map(esc).join(", ") + "</span></div>"; }).join("") + "</div></article>";
    }).join("") + "<p class=\"small muted\">Three of these were one round trip on Oct 23: Vaginette Butts moved Jordan Love, Woody Marks and Dak Prescott through Bistro and Maye and ended up back on Love.</p>";
    var bids = m.moves.filter(function (x) { return x.bid > 0; }).sort(function (a, b) { return b.bid - a.bid; }).slice(0, 10);
    $("bids").innerHTML = bids.map(function (x) { return "<li><strong>$" + x.bid + "</strong><span><b>" + esc(x.add) + "</b><small>" + esc(byId[x.team].name) + " · " + day(x.date) + (x.drop ? " · dropped " + esc(x.drop) : "") + "</small></span></li>"; }).join("");
    $("move-team").insertAdjacentHTML("beforeend", teams.map(function (t) { return "<option value=\"" + t.id + "\">" + esc(t.name) + "</option>"; }).join(""));
    function feed() {
      var tm = Number($("move-team").value) || 0, q = $("move-q").value.trim().toLowerCase();
      var list = m.moves.filter(function (x) { return (!tm || x.team === tm) && (!q || (x.add || "").toLowerCase().indexOf(q) >= 0 || (x.drop || "").toLowerCase().indexOf(q) >= 0); }).slice().reverse();
      var shown = list.slice(0, 40);
      $("feed").innerHTML = "<thead><tr><th class=\"l\">Date</th><th class=\"l\">Team</th><th class=\"l\">Added</th><th class=\"l\">Dropped</th><th>Bid</th></tr></thead><tbody>" + shown.map(function (x) {
        return "<tr><td class=\"l muted\">" + day(x.date) + "</td><td class=\"l\">" + esc(byId[x.team].abbrev) + "<span class=\"hm\"> · " + esc(byId[x.team].name) + "</span></td><td class=\"l\"><span class=\"plus\">+</span>" + esc(x.add || "-") + "</td><td class=\"l muted\">" + (x.drop ? "<span class=\"minus\">−</span>" + esc(x.drop) : "") + "</td><td>" + (x.bid ? "<b>$" + x.bid + "</b>" : "<span class=\"muted\">$0</span>") + "</td></tr>";
      }).join("") + "</tbody>";
      $("feed-note").textContent = list.length > shown.length ? "Showing the latest 40 of " + list.length + ". Pick a team or search to narrow it." : list.length + " moves.";
    }
    $("move-team").addEventListener("change", feed); $("move-q").addEventListener("input", feed); feed();
  }

  /* ---------- history ---------- */
  function history(h) {
    var who = function (k) { return String(k || "").split("/").join(" & "); };
    var names = function (t) { return t.mgrs.join(" & "); };
    var champs = h.seasons.slice().reverse();
    var tc = h.managers.filter(function (m) { return m.titles; });
    var yearsOf = function (n) { return h.seasons.filter(function (s) { return s.podium[0].split("/").indexOf(n) >= 0; }).map(function (s) { return s.year; }); };
    $("title-count").innerHTML = tc.map(function (m) { return "<div><strong>" + m.titles + "</strong><span>" + esc(m.name) + "</span><small>" + yearsOf(m.name).join(", ") + "</small></div>"; }).join("");
    $("champs").innerHTML = champs.map(function (s) {
      var ct = s.teams.filter(function (t) { return t.finish === 1; }).map(function (t) { return t.name; }).join(" / ");
      return "<li><span class=\"yr\">" + s.year + "</span><span><b>" + esc(who(s.podium[0])) + "</b><small>" + esc(ct) + " · " + esc(s.final) + "</small><small>" + (s.podium[1] ? "2nd " + esc(who(s.podium[1])) + " · " : "") + "3rd " + esc(who(s.podium[2])) + "</small></span></li>";
    }).join("");
    $("champ-note").innerHTML = "Finishes come from Mark's <a href=\"https://docs.google.com/spreadsheets/d/18cjqk3c3mSEhmFT1hphdadllKDQBncMM12GIkmpK1aQ/edit\">Rohan Record Book</a>. The CHASE replaced head-to-head playoffs in 2017. Kristi and Jonah split the 2010 title after a 98.5–98.5 tie, and Tommy shared 2024 with Gideon.";
    var rb = h.records, fmtRec = function (r, gap) { return "<li><strong>" + (gap ? "+" + fmt(r.pts - r.oppPts, 1) : fmt(r.pts)) + "</strong><span><b>" + esc(r.mgrs.join(" & ")) + "</b><small>" + esc(r.team) + (gap ? " " + fmt(r.pts) + "–" + fmt(r.oppPts) + " over " : " vs ") + esc(r.opp) + " · " + r.year + " wk " + r.week + "</small></span></li>"; };
    $("records").innerHTML = "<h3 class=\"mini\">Biggest games</h3><ol class=\"bids\">" + h.club200.slice(0, 6).map(function (r) { return "<li><strong>" + fmt(r.pts) + "</strong><span><b>" + esc(r.who) + "</b><small>" + esc(r.what) + " · " + r.year + "</small></span></li>"; }).join("") + "</ol>" +
      "<h3 class=\"mini\">Best seasons</h3><ol class=\"bids\">" + h.bestSeasons.slice(0, 5).map(function (r) { return "<li><strong>" + fmt(r.pts, 1) + "</strong><span><b>" + esc(r.who) + "</b><small>" + r.year + " regular season</small></span></li>"; }).join("") + "</ol>" +
      "<h3 class=\"mini\">Biggest blowouts</h3><ol class=\"bids\">" + rb.blowouts.slice().sort(function (a, b) { return (b.pts - b.oppPts) - (a.pts - a.oppPts); }).slice(0, 3).map(function (r) { return fmtRec(r, true); }).join("") + "</ol><h3 class=\"mini\">Lowest scores</h3><ol class=\"bids\">" + rb.low.slice(0, 3).map(function (r) { return fmtRec(r); }).join("") + "</ol>";
    var cc = h.club200Count, ccK = Object.keys(cc).sort(function (a, b) { return cc[b] - cc[a]; });
    $("club").innerHTML = "<div class=\"trophy-case\">" + ccK.map(function (n) { return "<div><strong>" + cc[n] + "</strong><span>" + esc(n) + "</span><small>200-point games</small></div>"; }).join("") + "</div>";
    $("poy").innerHTML = h.poy.map(function (p) { return "<li><span class=\"yr\">" + p.year + "</span><span><b>" + esc(p.player) + " · " + fmt(p.pts) + "</b><small>Next at the position: " + esc(p.next) + ", " + fmt(p.nextPts) + "</small></span></li>"; }).join("");
    var active = {}; (h.seasons[h.seasons.length - 1].teams).forEach(function (t) { t.mgrs.forEach(function (n) { active[n] = 1; }); });
    $("alltime").innerHTML = "<thead><tr><th class=\"l\">Manager</th><th>Seasons</th><th>W–L</th><th>Win %</th><th>Titles</th><th class=\"hm\">2nd</th><th class=\"hm\">3rd</th><th class=\"hm\">Playoffs</th><th class=\"hm\">Career PF</th><th class=\"hm\">200+ games</th><th class=\"hm\">Winnings</th></tr></thead><tbody>" + h.managers.map(function (m) {
      var last = m.years[m.years.length - 1], span = m.years[0] === last ? String(last) : m.years[0] + "–" + (last === 2025 ? "now" : last);
      var pct = m.w / (m.w + m.l);
      return "<tr class=\"" + (last === 2025 ? "" : "gone") + "\"><td class=\"l\"><b>" + esc(m.name) + "</b><small>" + span + (m.note ? " · " + esc(m.note) : "") + "</small></td><td>" + m.years.length + "</td><td>" + m.w + "–" + m.l + "</td><td>" + pct.toFixed(3).replace(/^0/, "") + "</td><td>" + (m.titles ? "<b>" + m.titles + "</b>" : "0") + "</td><td class=\"hm\">" + m.second + "</td><td class=\"hm\">" + m.third + "</td><td class=\"hm\">" + (m.playoffs || "-") + "</td><td class=\"hm\">" + (m.pts ? fmt(m.pts, 0) : "-") + "</td><td class=\"hm\">" + (m.club200 || 0) + "</td><td class=\"hm\">" + (m.earn ? "$" + m.earn.toLocaleString() : "-") + "</td></tr>";
    }).join("") + "</tbody>";
    void active;
    var sel = $("year-sel");
    sel.innerHTML = h.seasons.slice().reverse().map(function (s) { return "<option>" + s.year + "</option>"; }).join("");
    function year() {
      var s = h.seasons.filter(function (x) { return String(x.year) === sel.value; })[0];
      var pfTop = s.teams.slice().sort(function (a, b) { return b.pf - a.pf; })[0];
      var lab = { 1: "1st", 2: "2nd", 3: "3rd" };
      $("year-title").textContent = s.year + (s.chase ? " · CHASE era" : "");
      $("year-table").innerHTML = "<thead><tr><th>Finish</th><th class=\"l\">Team</th><th>Reg. season</th><th>W–L</th><th>PF</th><th class=\"hm\">PA</th></tr></thead><tbody>" + s.teams.map(function (t) {
        return "<tr class=\"" + (t.finish === 1 ? "champ-row" : "") + "\"><td>" + (lab[t.finish] || "") + "</td><td class=\"l\"><b>" + esc(t.name) + "</b><small>" + esc(names(t)) + (t === pfTop ? " · points leader" : "") + "</small></td><td>" + ord(t.seed) + "</td><td>" + t.w + "–" + t.l + "</td><td>" + fmt(t.pf) + "</td><td class=\"hm\">" + fmt(t.pa) + "</td></tr>";
      }).join("") + "</tbody>";
      $("year-note").textContent = "Final: " + s.final + ". Points are regular season.";
    }
    sel.addEventListener("change", year); year();
  }

  /* ---------- keepers ---------- */
  function keepers(k) {
    var sel = $("keep-year"), money = function (v) { return v == null ? "-" : "$" + v; };
    sel.innerHTML = k.years.slice().reverse().map(function (y) { return "<option>" + y.year + "</option>"; }).join("");
    function draw() {
      var y = k.years.filter(function (x) { return String(x.year) === sel.value; })[0];
      $("keeper-grid").innerHTML = y.teams.map(function (t) {
        var ks = t.keepers.slice().sort(function (p, q) { return (q.price || 0) - (p.price || 0); });
        var tot = ks.reduce(function (s, p) { return s + (p.price || 0); }, 0);
        return "<article><h3>" + esc(t.team) + "<small>" + esc(t.owners.join(" & ")) + "</small></h3><ul>" + ks.map(function (p) { return "<li><span>" + esc(p.name) + "</span><b>" + money(p.price) + "</b></li>"; }).join("") + "</ul>" + (y.year === 2023 ? "" : "<p class=\"sum\"><span>Kept</span><b>$" + tot + " of $205</b></p>") + "</article>";
      }).join("");
      $("keep-note").textContent = y.year === 2023 ? "ESPN didn't record 2023 keeper prices." : (y.year === 2025 ? "Vaginette Butts and Belichick's UNC Bistro got theirs in the 2025 expansion draft." : "");
    }
    sel.addEventListener("change", draw); draw();
    $("runs").innerHTML = k.streaks.slice(0, 10).map(function (s) {
      return "<li><span class=\"yr\">" + s.years.length + " yrs</span><span><b>" + esc(s.player) + " · " + esc(s.owner) + "</b><small>" + s.years[0] + "–" + s.years[s.years.length - 1] + " · " + s.prices.map(money).join(" → ") + "</small></span></li>";
    }).join("");
    $("most-kept").innerHTML = k.most.slice(0, 9).map(function (m) { return "<div><strong>" + m.times + "</strong><span>" + esc(m.player) + "</span><small>times kept</small></div>"; }).join("");
    var all = []; k.years.forEach(function (y) { y.teams.forEach(function (t) { t.keepers.forEach(function (p) { if (p.price != null) all.push({ y: y.year, who: t.owners.join(" & "), name: p.name, price: p.price }); }); }); });
    $("pricey").innerHTML = all.sort(function (a, b) { return b.price - a.price; }).slice(0, 5).map(function (p) { return "<li><strong>$" + p.price + "</strong><span><b>" + esc(p.name) + "</b><small>" + esc(p.who) + " · " + p.y + "</small></span></li>"; }).join("");
  }

  /* ---------- drafts ---------- */
  /* ---------- the draft report card: grades.json (tools/rohan_grades.mjs) ---------- */
  function report(g) {
    var sign = function (x) { return (x > 0 ? "+" : x < 0 ? "\u2212" : "") + Math.abs(Math.round(x)); };
    var cur = null;
    function year(y) {
      var Y = g.years[y]; if (!Y) return;
      cur = { y: y, Y: Y };
      $("rg-lede").textContent = "Every " + y + " buy, keepers at their keeper price, against what that price usually buys in this league. " +
        (Y.final ? "Full season." : "Through week " + Y.through + ".") + " The number is points over a replacement starter, beyond what the prices predicted.";
      $("rg-list").innerHTML = Y.teams.map(function (t, i) {
        var rows = t.buys.map(function (b) { return "<tr" + (b.keeper ? ' class="k"' : "") + "><td>" + esc(b.n) + (b.keeper ? ' <small>kept</small>' : "") + "</td><td>" + esc(b.pos) + "</td><td>$" + b.price + "</td><td>" + Math.round(b.pts) + "</td><td class=\"" + (b.plus >= 0 ? "up" : "dn") + "\">" + sign(b.plus) + "</td></tr>"; }).join("");
        return '<details class="rg-row"><summary><span class="rg-g g-' + esc(t.grade.charAt(0)) + '">' + esc(t.grade) + '</span><span class="rg-t"><b>' + esc(t.team) + "</b><small>" + esc(t.owner) + " \u00b7 $" + t.spent + " \u00b7 best buy " + esc(t.best) + "</small></span><span class=\"rg-p " + (t.plus >= 0 ? "up" : "dn") + "\">" + sign(t.plus) + "</span></summary>" +
          '<div class="rg-body"><div class="tbl-x"><table class="rg-tbl"><thead><tr><th>Player</th><th>Pos</th><th>Paid</th><th>Pts</th><th>vs price</th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
          (t.unscored && t.unscored.length ? '<p class="small muted">Not counted (no ' + y + " stats on file): " + esc(t.unscored.join(", ")) + ".</p>" : "") +
          '<button type="button" class="btn ghost-dark rg-share" data-team="' + i + '">Share ' + esc(t.grade) + " as a picture</button></div></details>";
      }).join("");
      var li = function (b) { return "<li><strong>" + sign(b.plus) + "</strong><span><b>" + esc(b.n) + ", $" + b.price + "</b><small>" + esc(b.team) + " \u00b7 " + Math.round(b.pts) + " pts" + (b.keeper ? " \u00b7 kept" : "") + "</small></span></li>"; };
      $("rg-steals").innerHTML = Y.steals.map(li).join("");
      $("rg-busts").innerHTML = Y.busts.map(li).join("");
      $("rg-note").textContent = "Points are Rohan scoring. A replacement starter is the 12th-best quarterback, 30th running back, 36th receiver, 12th tight end, and 10th kicker and defense that season. Every buy counts on its own, backups included, since they could be traded. Grades are curved within the league. Updated " + g.made + ".";
      document.querySelectorAll("#grade-year button").forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.year === y ? "true" : "false"); });
    }
    $("grade-year").addEventListener("click", function (e) { var b = e.target.closest("button"); if (b) year(b.dataset.year); });
    $("rg-list").addEventListener("click", function (e) { var b = e.target.closest(".rg-share"); if (b && cur) sharePic(cur.y, cur.Y, +b.dataset.team, b); });
    year(g.years["2026"] ? "2026" : Object.keys(g.years).pop());
  }
  // one team's grade as a square picture for the group chat
  function sharePic(y, Y, i, btn) {
    var t = Y.teams[i], best = t.buys.slice().sort(function (a, b) { return b.plus - a.plus; }), worst = best[best.length - 1];
    var c = document.createElement("canvas"), W = 1080; c.width = c.height = W;
    var x = c.getContext("2d"), serif = "'Libre Caslon Display', Georgia, serif", sans = "'DM Sans', system-ui, sans-serif";
    var draw = function () {
      x.fillStyle = "#122b24"; x.fillRect(0, 0, W, W);
      x.fillStyle = "#d4c08a"; x.fillRect(72, 72, 64, 6);
      x.textBaseline = "alphabetic"; x.fillStyle = "#d4c08a"; x.font = "600 30px " + sans; x.fillText("Lige de Rohan, " + y + " auction", 72, 140);
      x.fillStyle = "#f3f0e6"; x.font = "64px " + serif;
      var name = t.team; while (x.measureText(name).width > W - 144 && name.length > 4) name = name.slice(0, -2);
      x.fillText(name === t.team ? name : name + "\u2026", 72, 230);
      x.fillStyle = "#b9c5b6"; x.font = "500 32px " + sans; x.fillText(t.owner + ", $" + t.spent + " spent, " + (i + 1) + " of " + Y.teams.length, 72, 284);
      x.fillStyle = "#d4c08a"; x.font = "360px " + serif; x.fillText(t.grade, 64, 640);
      x.fillStyle = "#f3f0e6"; x.font = "600 34px " + sans;
      var line = function (label, b, yy) { x.fillStyle = "#b9c5b6"; x.font = "500 28px " + sans; x.fillText(label, 72, yy); x.fillStyle = "#f3f0e6"; x.font = "600 40px " + sans; x.fillText(b.n + ", $" + b.price + " (" + (b.plus >= 0 ? "+" : "\u2212") + Math.abs(Math.round(b.plus)) + ")", 72, yy + 50); };
      line("Best buy", best[0], 740); line("Worst buy", worst, 860);
      x.fillStyle = "#7f927f"; x.font = "500 26px " + sans; x.fillText((Y.final ? "Full season" : "Through week " + Y.through) + ". davidsolar.dev/rohan", 72, 1010);
      c.toBlob(function (blob) {
        var file = new File([blob], "rohan-" + y + "-" + t.grade.replace("+", "plus").replace("-", "minus") + ".png", { type: "image/png" });
        if (navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], title: t.team + ": " + t.grade }).catch(function () {}); return; }
        var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
        btn.textContent = "Picture saved";
      }, "image/png");
    };
    (document.fonts && document.fonts.load ? Promise.all([document.fonts.load("64px 'Libre Caslon Display'"), document.fonts.load("600 40px 'DM Sans'")]) : Promise.resolve()).then(draw, draw);
  }

  function drafts(a) {
    fetch("keepers.json?v=20261214c", { cache: "no-store" }).then(function (r) { return r.json(); }).then(keepers).catch(function () { $("keep-note").textContent = "Keeper history didn't load."; });
    function year(y) {
      var list = a.drafts[y] || [], all = [];
      list.forEach(function (t) { t.players.forEach(function (p, i) { all.push({ team: t.team, name: p.name, price: p.price, keeper: y === "2026" && i < 3 }); }); });
      var top = all.filter(function (p) { return !p.keeper; }).sort(function (x, z) { return z.price - x.price; }).slice(0, 8);
      $("big-buys").innerHTML = top.map(function (p, i) { return "<div><small>" + (i === 0 ? "Top buy" : "#" + (i + 1)) + "</small><strong>$" + p.price + "</strong><span>" + esc(p.name) + "</span><small>" + esc(p.team) + "</small></div>"; }).join("");
      var mx = Math.max.apply(null, all.map(function (p) { return p.price; })) || 1;
      $("draft-grid").innerHTML = list.map(function (t) {
        var spent = t.players.reduce(function (s, p) { return s + p.price; }, 0);
        var ps = t.players.map(function (p, i) { return { name: p.name, price: p.price, keeper: y === "2026" && i < 3 }; }).sort(function (x, z) { return z.price - x.price; });
        return "<div class=\"dteam\"><h3>" + esc(t.team) + "</h3><p class=\"meta\">$" + spent + " spent" + (205 - spent ? " · $" + (205 - spent) + " left on the table" : "") + "</p><ul>" +
          ps.map(function (p) { return "<li class=\"" + (p.keeper ? "k" : "") + "\"><span>" + esc(p.name) + "</span><span class=\"bar\"><i style=\"width:" + (p.price / mx * 100).toFixed(0) + "%\"></i></span><b>$" + p.price + "</b></li>"; }).join("") + "</ul></div>";
      }).join("");
      document.querySelectorAll("#year-pick button").forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.year === y ? "true" : "false"); });
    }
    $("year-pick").addEventListener("click", function (e) { var b = e.target.closest("button"); if (b) year(b.dataset.year); });
    year("2026");
  }
})();
