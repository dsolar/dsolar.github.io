/* What to Watch: the page. Data from watch/data/ (tools/watch_pull.py), ratings from the shared box in Supabase
   (tools/watch_supabase.sql), scoring in score.js. */
(function () {
  "use strict";
  var S = window.WatchScore;
  var NAMES = { david: "David", natalie: "Natalie" };
  var IMG = "https://image.tmdb.org/t/p/w185";
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var read = function (k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  var write = function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } };

  var prefs = Object.assign({ rater: "david", who: "both", tab: "movie", svc: null, fresh: false, genre: "", maxMin: 0, all: false, day: 0 }, read("wtw-prefs", {}));
  var cat = null, live = null, taste = null, byKey = {}, liveByKey = {};
  var ratings = read("wtw-cache", { david: {}, natalie: {} });
  var status = "loading";          // loading | out (signed out) | denied | ok | offline
  var profiles = null, scored = {}, shown = 30;
  var view = document.getElementById("view");

  function savePrefs() { write("wtw-prefs", prefs); }

  /* ---------------- data ---------------- */
  function getJSON(u) { return fetch(u + "?v=" + Date.now().toString(36).slice(0, -3)).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
  var norm = function (s) { return String(s || "").toLowerCase().replace(/^the /, "").replace(/[^a-z0-9]/g, ""); };

  function index() {
    byKey = {};
    S.setCatalog(cat ? cat.items : []);
    (cat ? cat.items : []).forEach(function (it) { byKey[it.k] = it; });
    // live shows: borrow the streaming catalog's features when it's the same show, else genres only
    var tvByName = {};
    (cat ? cat.items : []).forEach(function (it) { if (it.k.charAt(0) === "t") tvByName[norm(it.t)] = it; });
    liveByKey = {};
    (live ? live.nights : []).forEach(function (n) { n.shows.forEach(function (s) {
      if (liveByKey[s.k]) return;
      var twin = tvByName[norm(s.show)];
      liveByKey[s.k] = twin ? Object.assign({}, twin, { k: s.k, twin: twin.k })
        : { k: s.k, t: s.show, g: s.g, kw: [], cr: [], ca: [], va: s.va, vc: s.va ? 150 : 0, r: [] };
      byKey[s.k] = liveByKey[s.k];
    }); });
  }

  // the starting tastes (watch/taste.json), under whatever's been rated on the page
  function eff(p) { return Object.assign({}, taste && taste[p] ? taste[p].ratings : {}, ratings[p] || {}); }
  function rescore() {
    profiles = { david: S.profile(eff("david"), byKey, taste && taste.david), natalie: S.profile(eff("natalie"), byKey, taste && taste.natalie) };
    scored = {};
  }
  function score(it) {
    if (scored[it.k]) return scored[it.k];
    var d = S.match(it, profiles.david, byKey), n = S.match(it, profiles.natalie, byKey);
    var own = it.twin || (it.k.charAt(0) === "t" ? it.k : null);
    [["david", d], ["natalie", n]].forEach(function (x) {
      var m = own ? mark(x[0], own) : "";
      if (m === "love") { x[1].pct = Math.max(x[1].pct, 92); x[1].why = "a show you watch"; }
      else if (m === "like") { x[1].pct = Math.max(x[1].pct, 80); x[1].why = "a show you watch"; }
      else if (m === "no") { x[1].pct = Math.min(x[1].pct, 25); }
    });
    var both = S.together(d.pct, n.pct);
    var why = prefs.who === "natalie" ? n.why : prefs.who === "david" ? d.why : (d.pct >= n.pct ? d.why : n.why);
    return (scored[it.k] = { d: d.pct, n: n.pct, both: both, why: why, lean: S.lean(d.pct, n.pct, ["David", "Natalie"]) });
  }
  function pick(sc) { return prefs.who === "both" ? sc.both : sc[prefs.who.charAt(0)]; }

  function mark(person, k) { return (ratings[person] || {})[k] || (taste && taste[person] && taste[person].ratings[k]) || ""; }
  function hidden(it) {
    var people = prefs.who === "both" ? ["david", "natalie"] : [prefs.who];
    var keys = [it.k].concat(it.twin ? [it.twin] : []);
    var seenAll = !it.twin && !newSeason(it) && people.every(function (p) { return S.SEEN[mark(p, it.k)]; });
    var nope = people.some(function (p) { return keys.some(function (k) { return mark(p, k) === "down"; }); });
    return seenAll || nope;
  }

  /* ---------------- ratings (the shared box) ---------------- */
  function account() {
    return new Promise(function (ok) {
      var t0 = Date.now();
      (function wait() { if (window.DSAccount) ok(window.DSAccount); else if (Date.now() - t0 > 6000) ok(null); else setTimeout(wait, 80); })();
    });
  }
  function loadRatings() {
    return account().then(function (A) {
      if (!A || !A.me()) { status = "out"; return; }
      return A.cloud().then(function (c) { return c.rpc("watch_get", {}); }).then(function (r) {
        ratings = { david: (r.ratings && r.ratings.david) || {}, natalie: (r.ratings && r.ratings.natalie) || {} };
        write("wtw-cache", ratings); status = "ok";
      }).catch(function (e) { status = /just for/i.test(e.message) ? "denied" : "offline"; });
    });
  }
  function rate(k, r) {
    var p = prefs.rater, cur = mark(p, k), next = cur === r ? "" : r;
    if (next) ratings[p][k] = next; else delete ratings[p][k];
    write("wtw-cache", ratings); rescore(); draw();
    if (status !== "ok") { window.DSAccount && window.DSAccount.toast(status === "out" ? "Sign in to save ratings." : "Saved on this device only for now."); return; }
    window.DSAccount.cloud().then(function (c) { return c.rpc("watch_rate", { p_person: p, p_key: k, p_r: next }); }).then(function (r) {
      if (r && r.ratings) { ratings = { david: r.ratings.david || {}, natalie: r.ratings.natalie || {} }; write("wtw-cache", ratings); }
    }).catch(function () { window.DSAccount.toast("That rating didn't save. Try again."); });
  }

  /* ---------------- pieces ---------------- */
  var svcName = function (c) { var s = (cat ? cat.services : []).find(function (x) { return x.code === c; }); return s ? s.name : c; };
  var owned = function () { return (cat ? cat.services : []).filter(function (s) { return s.own; }).map(function (s) { return s.code; }); };
  function chosen() { var o = owned(); return (prefs.svc || o).filter(function (c) { return o.indexOf(c) >= 0; }); }
  // a show with a season that just started or starts within two weeks
  function newSeason(it) {
    if (it.k.charAt(0) !== "t") return false;
    var now = Date.now(), iso = function (d) { return new Date(now + d * 864e5).toISOString().slice(0, 10); };
    return (it.next && it.next <= iso(14) && it.next >= iso(0)) || (it.sa && it.sa >= iso(-30) && it.sa <= iso(0));
  }
  function isNew(it) {
    if (!cat) return false;
    var cut = new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10);
    var fresh = Object.keys(it.fs || {}).some(function (s) { return it.fs[s] > cat.baseline && it.fs[s] >= cut; });
    var released = it.rd && it.rd >= new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10) && it.rd <= cat.updated;
    return fresh || released;
  }

  function meter(v) {
    var cls = v >= 80 ? "hi" : v >= 65 ? "ok" : v >= 50 ? "mid" : "lo";
    return '<span class="w-pct ' + cls + '">' + v + "<small>%</small></span>";
  }
  function otherMark(it) {
    var o = prefs.rater === "david" ? "natalie" : "david", m = mark(o, it.k);
    var words = { love: "loved it", like: "liked it", meh: "thought it was meh", no: "didn't like it", up: "wants to watch", down: "passed", skip: "" };
    return m && words[m] ? '<span class="w-other">' + NAMES[o] + " " + words[m] + "</span>" : "";
  }
  function buttons(it, starter) {
    var m = mark(prefs.rater, it.k);
    var set = starter
      ? [["love", "Love"], ["like", "Liked"], ["meh", "Meh"], ["no", "No"], ["skip", "Haven't seen"]]
      : [["love", "❤ Loved"], ["like", "👍 Liked"], ["meh", "😐 Meh"], ["no", "👎 Nope"], ["up", "+ Want"], ["down", "✕ Pass"]];
    return '<div class="w-rate" role="group" aria-label="' + NAMES[prefs.rater] + "'s rating\">" + set.map(function (b) {
      return '<button type="button" data-k="' + it.k + '" data-r="' + b[0] + '" aria-pressed="' + (m === b[0]) + '">' + b[1] + "</button>";
    }).join("") + "</div>";
  }
  function card(it, opts) {
    opts = opts || {};
    var sc = score(it), v = pick(sc);
    var svc = (it.s || []).map(function (c) { return '<span class="w-svc s-' + c + '">' + esc(svcName(c)) + "</span>"; }).join("");
    var sub = [it.y, it.len, it.va ? "★ " + it.va : ""].filter(Boolean).join(" · ");
    return '<article class="w-card">' +
      (it.p ? '<img class="w-poster" loading="lazy" alt="" src="' + IMG + esc(it.p) + '">' : '<div class="w-poster w-noimg">' + esc(it.t) + "</div>") +
      '<div class="w-body">' +
        '<div class="w-top"><div><h3>' + esc(it.t) + (opts.starter ? "" : newSeason(it) ? ' <span class="w-new">New season</span>' : isNew(it) ? ' <span class="w-new">New</span>' : "") + "</h3>" +
          '<p class="w-sub">' + esc(sub) + "</p></div>" + (opts.starter ? "" : meter(v)) + "</div>" +
        (opts.starter ? "" : '<p class="w-who">David ' + sc.d + " · Natalie " + sc.n + (sc.lean ? ' <span class="w-lean ' + (sc.d > sc.n ? "ld" : "ln") + '">' + esc(sc.lean) + "</span>" : "") + "</p>") +
        (svc ? '<div class="w-svcs">' + svc + "</div>" : "") +
        (sc.why && !opts.starter ? '<p class="w-why">Why: ' + esc(sc.why) + "</p>" : "") +
        '<p class="w-o">' + esc(it.o) + "</p>" +
        buttons(it, opts.starter) + otherMark(it) +
      "</div></article>";
  }

  /* ---------------- views ---------------- */
  function controls() {
    var o = owned(), on = chosen();
    var genres = {};
    (cat ? cat.items : []).forEach(function (it) { if (it.k.charAt(0) === prefs.tab.charAt(0)) (it.g || []).forEach(function (g) { genres[g] = 1; }); });
    return '<div class="w-ctl">' +
      '<div class="w-chips">' + o.map(function (c) { return '<button type="button" data-svc="' + c + '" aria-pressed="' + (on.indexOf(c) >= 0) + '">' + esc(svcName(c)) + "</button>"; }).join("") + "</div>" +
      '<div class="w-filt">' +
        '<label><input type="checkbox" data-f="fresh"' + (prefs.fresh ? " checked" : "") + "> New this week</label>" +
        '<select data-f="genre" aria-label="Genre"><option value="">Any genre</option>' + Object.keys(genres).sort().map(function (g) { return "<option" + (prefs.genre === g ? " selected" : "") + ">" + esc(g) + "</option>"; }).join("") + "</select>" +
        (prefs.tab === "movie" ? '<select data-f="maxMin" aria-label="Length"><option value="0">Any length</option><option value="120"' + (prefs.maxMin == 120 ? " selected" : "") + '>Under 2 hours</option><option value="100"' + (prefs.maxMin == 100 ? " selected" : "") + ">Under 1:40</option></select>" : "") +
      "</div></div>";
  }

  function listFor(kind) {
    var on = chosen();
    return cat.items.filter(function (it) {
      if (it.k.charAt(0) !== kind || hidden(it)) return false;
      if (!(it.s || []).some(function (c) { return on.indexOf(c) >= 0; })) return false;
      if (prefs.fresh && !isNew(it)) return false;
      if (prefs.genre && (it.g || []).indexOf(prefs.genre) < 0) return false;
      if (prefs.maxMin && kind === "m" && (!it.min || it.min > prefs.maxMin)) return false;
      return true;
    }).sort(function (a, b) { return pick(score(b)) - pick(score(a)) || b.vc - a.vc; });
  }

  function drawBrowse(kind) {
    var list = listFor(kind);
    var mine = kind === "t" && !prefs.fresh ? list.filter(function (it) {
      return newSeason(it) && ["david", "natalie"].some(function (p) { var m = mark(p, it.k); return m === "love" || m === "like" || m === "up"; });
    }).slice(0, 10) : [];
    var used = {}; mine.forEach(function (it) { used[it.k] = 1; });
    var fresh = prefs.fresh ? [] : list.filter(function (it) { return isNew(it) && !used[it.k]; }).slice(0, 10);
    fresh.forEach(function (it) { used[it.k] = 1; });
    list = list.filter(function (it) { return !used[it.k]; });
    var h = controls();
    if (mine.length) h += '<h2 class="w-sec">New seasons of your shows</h2><div class="w-strip">' + mine.map(function (it) { return card(it); }).join("") + "</div>";
    if (fresh.length) h += '<h2 class="w-sec">New this week <small>on your services</small></h2><div class="w-strip">' + fresh.map(function (it) { return card(it); }).join("") + "</div>";
    h += '<h2 class="w-sec">Best bets <small>' + list.length + " " + (kind === "m" ? "movies" : "shows") + "</small></h2>";
    h += list.length ? '<div class="w-grid">' + list.slice(0, shown).map(function (it) { return card(it); }).join("") + "</div>" : '<p class="w-empty">Nothing matches those filters.</p>';
    if (list.length > shown) h += '<button type="button" class="w-more" data-more>Show more</button>';
    return h;
  }

  function drawWatchlist() {
    var list = Object.keys(byKey).map(function (k) { return byKey[k]; }).filter(function (it) {
      return (mark("david", it.k) === "up" || mark("natalie", it.k) === "up") && it.k.charAt(0) !== "v";
    }).sort(function (a, b) { return pick(score(b)) - pick(score(a)); });
    return '<h2 class="w-sec">Watchlist <small>anything either of you marked + Want</small></h2>' +
      (list.length ? '<div class="w-grid">' + list.map(function (it) { return card(it); }).join("") + "</div>" : '<p class="w-empty">Tap + Want on anything you\'d like to get to, and it lands here.</p>');
  }

  function drawWorth() {
    var o = owned();
    var extra = cat.services.filter(function (s) { return !s.own; });
    return extra.map(function (s) {
      var list = cat.items.filter(function (it) {
        return (it.s || []).indexOf(s.code) >= 0 && !(it.s || []).some(function (c) { return o.indexOf(c) >= 0; }) && !hidden(it);
      }).sort(function (a, b) { return pick(score(b)) - pick(score(a)); });
      var great = list.filter(function (it) { return pick(score(it)) >= 80; });
      var verdict = great.length >= 5 ? "Probably worth a month: " + great.length + " titles you'd both rate 80 or better."
        : great.length ? "Not yet: " + great.length + " strong pick" + (great.length > 1 ? "s" : "") + ". Wait for a few more." : "Not yet: nothing here scores 80 or better for you.";
      return '<h2 class="w-sec">Worth adding ' + esc(s.name) + "?</h2><p class=\"w-verdict\">" + esc(verdict) + "</p>" +
        '<div class="w-grid">' + list.slice(0, 12).map(function (it) { return card(it); }).join("") + "</div>";
    }).join("");
  }

  function drawStarter() {
    var list = cat.items.filter(function (it) { return it.seed; }).sort(function (a, b) { return a.k.charAt(0) === b.k.charAt(0) ? b.vc - a.vc : a.k < b.k ? -1 : 1; });
    var done = list.filter(function (it) { return mark(prefs.rater, it.k); }).length;
    return '<h2 class="w-sec">Starter list <small>' + NAMES[prefs.rater] + ": " + done + " of " + list.length + " rated</small></h2>" +
      '<p class="w-help">Rate what you\'ve seen; "Haven\'t seen" is fine and doesn\'t count against anything. Switch "Rating as" at the top and hand it over when you\'re done.</p>' +
      '<div class="w-grid">' + list.map(function (it) { return card(it, { starter: true }); }).join("") + "</div>";
  }

  function drawLive() {
    if (!live) return '<p class="w-empty">Live TV listings haven\'t been pulled yet.</p>';
    var days = live.nights;
    var label = function (d, i) { return i === 0 ? "Tonight" : i === 1 ? "Tomorrow" : new Date(d + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }); };
    var di = Math.min(prefs.day, days.length - 1), night = days[di];
    var rows = night.shows.map(function (s) { return { s: s, it: liveByKey[s.k] }; }).filter(function (x) { return x.it && !hidden(x.it); });
    rows.forEach(function (x) { x.v = pick(score(x.it)); });
    var keep = prefs.all ? rows : rows.filter(function (x) { return x.v >= 65 || (x.s.premiere && x.v >= 50) || x.s.special && x.v >= 58; });
    keep.sort(function (a, b) { return prefs.all ? a.s.at.localeCompare(b.s.at) : b.v - a.v; });
    var h = '<div class="w-chips">' + days.map(function (d, i) { return '<button type="button" data-day="' + i + '" aria-pressed="' + (i === di) + '">' + label(d.date, i) + "</button>"; }).join("") + "</div>" +
      '<p class="w-help">Broadcast and cable on YouTube TV. ' + (prefs.all ? "Everything in prime time, by time." : "Just the ones worth your night, best first.") +
      ' <button type="button" class="w-link" data-all>' + (prefs.all ? "Show only good matches" : "Show everything") + "</button> · Games are on <a href=\"/tonight/\">Tonight</a>.</p>";
    if (!keep.length) return h + '<p class="w-empty">Nothing on ' + (di === 0 ? "tonight" : "that night") + " looks like your thing. Good night for the streaming list.</p>";
    return h + '<div class="w-live">' + keep.map(function (x) {
      var s = x.s, sc = score(x.it), t = new Date(s.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
      var tag = s.premiere === "series" ? "Series premiere" : s.premiere === "season" ? "Season premiere" : s.special ? "Special" : "";
      return '<div class="w-lrow"><div class="w-ltime"><b>' + t + "</b><span>" + esc(s.net) + "</span></div>" +
        '<div class="w-lmain"><h3>' + esc(s.show) + (tag ? ' <span class="w-new">' + tag + "</span>" : "") + "</h3>" +
        '<p class="w-sub">' + esc([s.se, s.ep].filter(Boolean).join(": ")) + "</p>" +
        '<p class="w-who">David ' + sc.d + " · Natalie " + sc.n + (sc.lean ? ' <span class="w-lean ' + (sc.d > sc.n ? "ld" : "ln") + '">' + esc(sc.lean) + "</span>" : "") + "</p>" +
        buttons(x.it) + "</div>" + meter(x.v) + "</div>";
    }).join("") + "</div>";
  }

  function notice() {
    if (status === "out") return '<div class="w-note">Sign in to save your ratings to both of your profiles. <button type="button" data-signin>Sign in</button></div>';
    if (status === "denied") return '<div class="w-note">This page is just for David and Natalie. If that\'s you, ask David to add your sign-in email.</div>';
    if (status === "offline") return '<div class="w-note">Couldn\'t reach your ratings just now; showing the last ones this device saw.</div>';
    var mine = eff(prefs.rater), n = Object.keys(mine).filter(function (k) { return mine[k] !== "skip"; }).length;
    if (n < 12 && prefs.tab !== "starter") return '<div class="w-note">' + NAMES[prefs.rater] + " has rated " + n + ". Picks get good around 20. <button type=\"button\" data-tab=\"starter\">Rate the starter list</button></div>";
    return "";
  }

  function draw() {
    if (!cat) {
      view.innerHTML = '<p class="w-empty">The first catalog pull hasn\'t run yet. It runs as soon as the TMDB key is added to the site\'s GitHub secrets.</p>' + (live ? drawLive() : "");
      return;
    }
    document.querySelectorAll("[data-rater]").forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.rater === prefs.rater); });
    document.querySelectorAll("[data-who]").forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.who === prefs.who); });
    document.querySelectorAll("[data-tab]").forEach(function (b) { if (b.closest(".w-tabs")) b.setAttribute("aria-current", b.dataset.tab === prefs.tab ? "page" : "false"); });
    var body = prefs.tab === "movie" ? drawBrowse("m") : prefs.tab === "tv" ? drawBrowse("t") : prefs.tab === "live" ? drawLive()
      : prefs.tab === "list" ? drawWatchlist() : prefs.tab === "worth" ? drawWorth() : drawStarter();
    view.innerHTML = notice() + body;
    var u = document.getElementById("w-updated");
    if (u) u.textContent = "Streaming catalog updated " + new Date(cat.updated + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) + ". " + cat.items.length + " titles.";
  }

  /* ---------------- events ---------------- */
  document.addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    var d = b.dataset;
    if (d.r && d.k) { rate(d.k, d.r); return; }
    if (d.rater) { prefs.rater = d.rater; }
    else if (d.who) { prefs.who = d.who; scored = {}; }
    else if (d.tab) { prefs.tab = d.tab; shown = 30; window.scrollTo(0, 0); }
    else if (d.svc) { var on = chosen(), i = on.indexOf(d.svc); if (i >= 0) on.splice(i, 1); else on.push(d.svc); prefs.svc = on.length ? on : null; shown = 30; }
    else if (d.day != null) { prefs.day = +d.day; }
    else if (b.hasAttribute("data-all")) { prefs.all = !prefs.all; }
    else if (b.hasAttribute("data-more")) { shown += 30; }
    else if (b.hasAttribute("data-signin")) { window.DSAccount && window.DSAccount.openSignIn(); return; }
    else return;
    savePrefs(); draw();
  });
  document.addEventListener("change", function (e) {
    var f = e.target.dataset && e.target.dataset.f; if (!f) return;
    prefs[f] = e.target.type === "checkbox" ? e.target.checked : f === "maxMin" ? +e.target.value : e.target.value;
    shown = 30; savePrefs(); draw();
  });
  window.addEventListener("dsolar:auth", function () { loadRatings().then(function () { rescore(); draw(); }); });

  /* ---------------- start ---------------- */
  Promise.all([getJSON("data/catalog.json"), getJSON("data/live.json"), getJSON("data/taste.json")]).then(function (r) {
    cat = r[0]; live = r[1]; taste = r[2];
    index(); rescore(); draw();
    return loadRatings().then(function () { rescore(); draw(); });
  });
})();
