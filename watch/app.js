/* What to Watch: the page. Data from watch/data/ (tools/watch_pull.py), ratings from the shared box in Supabase
   (tools/watch_supabase.sql), scoring in score.js. */
(function () {
  "use strict";
  var S = window.WatchScore;
  var NAMES = { david: "David", natalie: "Natalie", kids: "Kids" };
  var IMG = "https://image.tmdb.org/t/p/w342", IMG_BIG = "https://image.tmdb.org/t/p/w500";
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var read = function (k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  var write = function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } };

  var prefs = Object.assign({ rater: "david", who: "both", tab: "top", kind: "", svc: null, fresh: false, genre: "", maxMin: 0, all: false, day: 0 }, read("wtw-prefs2", {}));
  var cat = null, live = null, taste = null, byKey = {}, liveByKey = {};
  var ratings = Object.assign({ david: {}, natalie: {}, kids: {}, rewatch: {} }, read("wtw-cache", {}));
  var status = "loading";          // loading | out (signed out) | denied | ok | offline
  var profiles = null, scored = {}, shown = 30;
  var view = document.getElementById("view");

  function savePrefs() { write("wtw-prefs2", prefs); }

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
      if (s.fixed) { liveByKey[s.k] = { k: s.k, t: s.show, g: s.g || [], kw: [], cr: [], ca: [], r: [], fixed: s.fixed, fwhy: s.why, sport: s.sport }; return; }
      var twin = tvByName[norm(s.show)];
      liveByKey[s.k] = twin ? Object.assign({}, twin, { k: s.k, twin: twin.k })
        : { k: s.k, t: s.show, g: s.g, kw: [], cr: [], ca: [], va: s.va, vc: s.va ? 150 : 0, r: [] };
      byKey[s.k] = liveByKey[s.k];
    }); });
  }

  // the starting tastes (watch/taste.json), under whatever's been rated on the page
  function eff(p) { return Object.assign({}, taste && taste[p] ? taste[p].ratings : {}, ratings[p] || {}); }
  function rescore() {
    profiles = { david: S.profile(eff("david"), byKey, taste && taste.david), natalie: S.profile(eff("natalie"), byKey, taste && taste.natalie),
      kids: S.profile(eff("kids"), byKey, taste && taste.kids) };
    scored = {};
  }
  function score(it) {
    if (scored[it.k]) return scored[it.k];
    if (it.fixed) {   // big events and David's games: set scores, not the taste model
      var fb = S.together(it.fixed.d, it.fixed.n);
      return (scored[it.k] = { d: it.fixed.d, n: it.fixed.n, both: it.sport ? Math.max(fb, it.fixed.d - 25) : fb, why: it.fwhy || "", kids: 40, kwhy: "", fam: it.sport ? 30 : 70,
        lean: S.lean(it.fixed.d, it.fixed.n, ["David", "Natalie"]) });
    }
    var d = S.match(it, profiles.david, byKey), n = S.match(it, profiles.natalie, byKey);
    // a show you already watch only gets the bump when there's something new to watch: a new season, or tonight's airing
    var own = it.twin || (it.k.charAt(0) === "t" && newSeason(it) ? it.k : null);
    [["david", d], ["natalie", n]].forEach(function (x) {
      var m = own ? mark(x[0], own) : "";
      if (m === "love") { x[1].pct = Math.max(x[1].pct, 92); x[1].why = "a show you watch"; }
      else if (m === "like") { x[1].pct = Math.max(x[1].pct, 80); x[1].why = "a show you watch"; }
      else if (m === "no") { x[1].pct = Math.min(x[1].pct, 25); }
    });
    var both = S.together(d.pct, n.pct);
    var why = prefs.who === "natalie" ? n.why : prefs.who === "david" ? d.why : (d.pct >= n.pct ? d.why : n.why);
    var kd = S.match(it, profiles.kids, byKey);
    // for ordering: the unsquashed scores (the percentages bunch up near the top) plus a nudge for how well reviewed it is
    var age = (Date.now() - Date.parse((it.sa || it.rd || "1900-01-01") + "T12:00:00")) / 864e5;
    var q = 1.2 * S.quality(it) + (age < 400 ? 0.8 : age < 800 ? 0.4 : 0), dr = (own ? d.pct / 10 : d.raw) + q, nr = (own ? n.pct / 10 : n.raw) + q;
    return (scored[it.k] = { d: d.pct, n: n.pct, both: both, why: why, lean: S.lean(d.pct, n.pct, ["David", "Natalie"]),
      kids: kd.pct, kwhy: kd.why, fam: Math.round(0.6 * kd.pct + 0.4 * both),
      rk: { d: dr, n: nr, b: (dr + nr) / 2 - 0.3 * Math.abs(dr - nr) } });
  }
  function rank(it) { var sc = score(it); if (!sc.rk || FAM()) return pick(sc); return sc.rk[prefs.who === "both" ? "b" : prefs.who.charAt(0)]; }
  function pick(sc) { return prefs.who === "both" ? sc.both : prefs.who === "family" ? sc.fam : sc[prefs.who.charAt(0)]; }
  var FAM = function () { return prefs.who === "family"; };

  function mark(person, k) { return (ratings[person] || {})[k] || (taste && taste[person] && taste[person].ratings[k]) || ""; }
  // out of the lists: anything either person in view has seen (or passed on). New seasons and live airings of shows
  // you've seen still count, but only in their own rows (opt.again).
  function hidden(it, opt) {
    var people = prefs.who === "both" ? ["david", "natalie"] : FAM() ? ["kids"] : [prefs.who];
    var keys = [it.k].concat(it.twin ? [it.twin] : []);
    // on family night only the kids' pass hides a title: a parent's pass just lowers the "you two" part of the score
    var nope = people.some(function (p) { return keys.some(function (k) { return mark(p, k) === "down"; }); });
    if (nope) return true;
    if (it.twin || (opt && opt.again)) return false;
    return people.some(function (p) { return S.SEEN[mark(p, it.k)]; });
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
        ratings = { david: (r.ratings && r.ratings.david) || {}, natalie: (r.ratings && r.ratings.natalie) || {}, kids: (r.ratings && r.ratings.kids) || {}, rewatch: (r.ratings && r.ratings.rewatch) || {} };
        write("wtw-cache", ratings); status = "ok";
      }).catch(function (e) { status = /just for/i.test(e.message) ? "denied" : "offline"; });
    });
  }
  function rate(k, r, who) {
    var p = who || prefs.rater, cur = (ratings[p] || {})[k] || "", next = cur === r ? "" : r;
    ratings[p] = ratings[p] || {};
    if (next) ratings[p][k] = next; else delete ratings[p][k];
    write("wtw-cache", ratings); rescore(); draw(); if (sheetKey) openSheet(sheetKey);
    if (status !== "ok") { window.DSAccount && window.DSAccount.toast(status === "out" ? "Sign in to save ratings." : "Saved on this device only for now."); return; }
    window.DSAccount.cloud().then(function (c) { return c.rpc("watch_rate", { p_person: p, p_key: k, p_r: next }); }).then(function (r) {
      if (r && r.ratings) { ratings = { david: r.ratings.david || {}, natalie: r.ratings.natalie || {}, kids: r.ratings.kids || {}, rewatch: r.ratings.rewatch || {} }; write("wtw-cache", ratings); }
    }).catch(function () { window.DSAccount.toast("That rating didn't save. Try again."); });
  }

  /* ---------------- pieces ---------------- */
  var sheetKey = null;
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
  // family night: rated for an 8-year-old (PG-13 and TV-14 only when asked), or a family/animated title with no rating
  var KID = { "G": 1, "PG": 1, "TV-Y": 1, "TV-Y7": 1, "TV-Y7-FV": 1, "TV-G": 1, "TV-PG": 1 }, TEEN = { "PG-13": 1, "TV-14": 1 };
  function familyOk(it) {
    if (!it || it.k.charAt(0) === "v") return false;
    if ((it.kw || []).indexOf("anime") >= 0 || (it.lang === "ja" && (it.g || []).indexOf("Animation") >= 0)) return false;
    var km = mark("kids", it.k), kidish = (it.g || []).some(function (g) { return g === "Family" || g === "Kids" || g === "Animation"; }) || km === "love" || km === "like";
    // TV-PG covers grown-up sitcoms too (Seinfeld, Friends): only family/animated shows, or ones the kids already like
    if ((it.cert === "TV-PG" || it.cert === "TV-14") && !kidish) return false;
    if (it.cert) return !!(KID[it.cert] || (prefs.pg13 && TEEN[it.cert]));
    return (it.g || []).some(function (g) { return g === "Family" || g === "Kids"; }) && (it.kw || []).indexOf("anime") < 0;
  }
  // kids' stuff: only ever shown on family night
  var KIDS_ANIM = { "G": 1, "PG": 1, "TV-Y": 1, "TV-Y7": 1, "TV-Y7-FV": 1, "TV-G": 1 };
  function kidsOnly(it) {
    var g = it.g || [];
    if (g.indexOf("Documentary") >= 0 && g.indexOf("Animation") < 0) return false;   // nature docs are for everyone
    if (g.indexOf("Family") >= 0 || g.indexOf("Kids") >= 0) return true;
    if (g.indexOf("Animation") >= 0 && (!!KIDS_ANIM[it.cert] || (!it.cert && it.k.charAt(0) === "m"))) return true;
    // a title the kids love, or another film in one of their franchises (Harry Potter isn't tagged Family)
    if (it.cert !== "R" && it.cert !== "TV-MA" && it.cert !== "NC-17") {
      var m = mark("kids", it.k);
      if (m === "love" || m === "like" || (it.col && kidCols()[it.col])) return true;
    }
    return false;
  }
  var kidColsCache = null, kidColsKey = "";
  function kidCols() {
    var r = (ratings.kids || {}), key = Object.keys(r).length + ":" + Object.keys(eff("kids")).length;
    if (kidColsCache && kidColsKey === key) return kidColsCache;
    kidColsCache = {}; kidColsKey = key;
    Object.keys(eff("kids")).forEach(function (k) { var m = mark("kids", k), it = byKey[k]; if (it && it.col && (m === "love" || m === "like")) kidColsCache[it.col] = 1; });
    return kidColsCache;
  }
  var cap = function (t) { return t ? t.charAt(0).toUpperCase() + t.slice(1) : ""; };
  var tier = function (v) { return v >= 80 ? "hi" : v >= 65 ? "ok" : v >= 50 ? "mid" : "lo"; };
  var WORDS = { love: "Loved it", like: "Liked it", meh: "Meh", no: "Disliked it", hate: "Hated it", seen: "Seen it", up: "Wants to watch", down: "Passed", skip: "Hasn't seen" };
  var SEEN_SET = [["love", "❤ Love"], ["like", "👍 Like"], ["meh", "😐 Meh"], ["no", "👎 Dislike"], ["hate", "💀 Hate"]];
  var UNSEEN_SET = [["up", "+ Want to watch"], ["down", "✕ Not for me"]];

  // the outside scores: IMDb, Rotten Tomatoes (critics), Metacritic, and TMDB when there's nothing else
  function scoresLine(it, long) {
    var out = [];
    if (it.im) out.push('<span class="sc-imdb">IMDb ' + it.im.toFixed(1) + (long && it.iv ? " <small>(" + (it.iv >= 1000 ? Math.round(it.iv / 1000) + "k" : it.iv) + ")</small>" : "") + "</span>");
    if (it.rt != null) out.push('<span class="sc-rt' + (it.rt >= 60 ? "" : " rot") + '">' + (it.rt >= 60 ? "🍅" : "🤢") + " " + it.rt + "%</span>");
    if (it.mc != null && (long || it.rt == null)) out.push('<span class="sc-mc' + (it.mc >= 61 ? " mc-good" : it.mc >= 40 ? " mc-mid" : " mc-bad") + '">' + (long ? "Metacritic " : "MC ") + it.mc + "</span>");
    if ((!out.length || long) && it.va) out.push('<span class="sc-tmdb">TMDB ' + it.va + "</span>");
    return out.length ? '<p class="w-scores">' + out.join("") + "</p>" : "";
  }
  function svcLogo(c) { var x = cat && cat.services.filter(function (v) { return v.code === c; })[0]; return x && x.logo; }
  function svcBadges(it, max) {
    var on = owned(), list = (it.s || []).slice().sort(function (a, b) { return (on.indexOf(b) >= 0) - (on.indexOf(a) >= 0); });
    var extra = list.length > max ? '<span class="w-svc">+' + (list.length - max) + "</span>" : "";
    return list.slice(0, max).map(function (c) {
      var lg = svcLogo(c);
      return lg ? '<img class="w-logo" src="https://image.tmdb.org/t/p/w92' + lg + '" alt="' + esc(svcName(c)) + '" title="' + esc(svcName(c)) + '" loading="lazy" width="22" height="22">'
        : '<span class="w-svc s-' + c + '">' + esc(svcName(c)) + "</span>";
    }).join("") + extra;
  }
  function bars(sc) {
    return '<p class="w-bars"><span class="b-d">David ' + sc.d + '</span><span class="b-n">Natalie ' + sc.n + "</span></p>";
  }
  function badge(it) {
    if (it.next) { var dd = Math.round((Date.parse(it.next + "T12:00:00") - Date.now()) / 864e5); if (dd >= 0 && dd <= 7) return '<span class="w-flag ep">' + (dd <= 0 ? "New ep today" : dd === 1 ? "New ep tomorrow" : "New ep " + new Date(it.next + "T12:00:00").toLocaleDateString("en-US", { weekday: "short" })) + "</span>"; }
    if (newSeason(it)) return '<span class="w-flag">New season</span>';
    if (isNew(it)) return '<span class="w-flag">New</span>';
    return "";
  }
  function marks(it) {
    var out = ["david", "natalie"].map(function (p) { var m = mark(p, it.k); return m && WORDS[m] ? NAMES[p].charAt(0) + ": " + WORDS[m] : ""; }).filter(Boolean);
    return out.length ? '<p class="w-marks">' + esc(out.join(" · ")) + "</p>" : "";
  }

  // the poster card: tap anywhere to open the detail sheet
  function card(it, opts) {
    opts = opts || {};
    if (FAM() && opts.fam == null) opts.fam = true;
    var sc = score(it), v = opts.fam ? sc.fam : opts.who === "d" ? sc.d : opts.who === "n" ? sc.n : opts.who === "both" ? sc.both : pick(sc);
    var lean = opts.fam ? "" : sc.lean ? '<span class="w-lean ' + (sc.d > sc.n ? "ld" : "ln") + '">' + esc(sc.lean) + "</span>" : "";
    // the card opens on a tap anywhere (the click handler's data-open); for a keyboard or screen reader the title is the
    // button, so the card isn't a button holding the +/- buttons
    return '<article class="w-card' + (opts.big ? " big" : "") + '" data-open="' + it.k + '">' +
      '<div class="w-art">' + (it.p ? '<img loading="lazy" alt="" src="' + IMG + esc(it.p) + '">' : '<span class="w-noimg">' + esc(it.t) + "</span>") +
        (opts.starter ? "" : '<span class="w-pct ' + tier(v) + '">' + v + "</span>") + badge(it) +
        (opts.starter || opts.rent || opts.coming || !(it.s || []).length ? "" : '<span class="w-onart">' + svcBadges(it, opts.big ? 3 : 2) + "</span>") + (opts.rank ? '<span class="w-rank">' + opts.rank + "</span>" : "") +
        (opts.starter ? "" : '<span class="w-qa"><button type="button" data-qk="' + it.k + '" data-qa="up" title="Want to watch" aria-label="Add ' + esc(it.t) + ' to the watchlist">+</button><button type="button" data-qk="' + it.k + '" data-qa="down" title="Not for us" aria-label="Pass on ' + esc(it.t) + '">✕</button></span>') + "</div>" +
      '<div class="w-info"><h3><button type="button" class="w-open" data-open="' + it.k + '">' + esc(it.t) + "</button></h3>" +
        '<p class="w-sub">' + esc([it.y, it.k.charAt(0) === "m" ? it.len : it.len || "TV", it.cert].filter(Boolean).join(" · ")) + "</p>" + (opts.starter ? "" : scoresLine(it)) +
        (opts.starter ? "" : opts.fam ? '<p class="w-bars"><span class="b-k">Kids ' + sc.kids + '</span><span class="b-y">You two ' + sc.both + "</span></p>" + (sc.kwhy ? '<p class="w-why"><span>' + esc(cap(sc.kwhy)) + "</span></p>" : "")
          : bars(sc) + (lean || sc.why ? '<p class="w-why">' + lean + (sc.why ? "<span>" + esc(cap(sc.why)) + "</span>" : "") + "</p>" : "")) +
        (opts.big && it.o ? '<p class="w-blurb">' + esc(it.o) + "</p>" : "") +
        (opts.starter ? starterButtons(it) : opts.coming ? '<p class="w-rentline">In theaters' + (it.rd ? " since " + new Date(it.rd + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "") + "</p>"
          : opts.rent ? '<p class="w-rentline">' + (it.dig ? "On demand " + new Date(it.dig + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) + " · " : "") + esc(it.rent.slice(0, 3).join(", ")) + "</p>"
          : marks(it)) +
      "</div></article>";
  }
  function starterButtons(it) {
    var m = (ratings[prefs.rater] || {})[it.k] || mark(prefs.rater, it.k);
    return '<div class="w-rate">' + [["love", "Love"], ["like", "Liked"], ["meh", "Meh"], ["no", "No"], ["skip", "Not seen"]].map(function (b) {
      return '<button type="button" data-k="' + it.k + '" data-r="' + b[0] + '" aria-pressed="' + (m === b[0]) + '">' + b[1] + "</button>";
    }).join("") + "</div>";
  }
  function head(title, sub, go) {
    return '<header class="w-head"><div><h2>' + title + "</h2>" + (sub ? "<p>" + sub + "</p>" : "") + "</div>" +
      (go ? '<button type="button" class="w-see" data-tab="' + go + '">See all →</button>' : "") + "</header>";
  }
  var ROW_GO = { "Your watchlist": "list", "New episodes this week": "live", "Critics' darlings": "movie" };
  function row(title, sub, items, opts) {
    if (!items.length) return "";
    return '<section class="w-row">' + head(title, sub, (opts && opts.go) || ROW_GO[title]) + '<div class="w-scroll">' +
      items.map(function (it) { return card(it, opts); }).join("") + "</div></section>";
  }
  function grid(items, opts) { return '<div class="w-grid">' + items.map(function (it) { return card(it, opts ? Object.assign({}, opts) : null); }).join("") + "</div>"; }

  /* ---------------- lists ---------------- */
  // neither of them likes anime: never suggest it
  // no cartoon superheroes either (X-Men '97 and Invincible were the exceptions, and they're already rated)
  function isToonHero(it) {
    if ((it.g || []).indexOf("Animation") < 0) return false;
    return (it.kw || []).some(function (k) { return /superhero|based on comic|dc comics|marvel|dc animated/i.test(k); });
  }
  var ANIME = /^(anime|anime inspired|based on anime|based on manga|shounen|shonen|seinen|isekai|mecha)$/;
  function isAnime(it) {
    var a = (it.g || []).indexOf("Animation") >= 0;
    return (it.kw || []).some(function (k) { return ANIME.test(k) && (a || k === "anime"); }) || (it.lang === "ja" && a);
  }
  function pool(kind, opt) {
    opt = opt || {};
    var on = chosen();
    return cat.items.filter(function (it) {
      var k = it.k.charAt(0);
      if ((kind && k !== kind) || hidden(it, opt) || isAnime(it) || (!FAM() && isToonHero(it))) return false;
      if (FAM() ? !familyOk(it) : kidsOnly(it)) return false;
      if (!(it.s || []).some(function (c) { return on.indexOf(c) >= 0; })) return false;
      if (prefs.tab === "top" && prefs.mood && !moodOk(it)) return false;
      if (!opt.loose) {
        if (prefs.fresh && !isNew(it) && !newSeason(it)) return false;
        if (prefs.genre && (it.g || []).indexOf(prefs.genre) < 0) return false;
        if (prefs.maxMin && k === "m" && (!it.min || it.min > prefs.maxMin)) return false;
        if (prefs.tab === "movie" || prefs.tab === "tv") {
          if (prefs.minRT && (it.rt == null || it.rt < prefs.minRT)) return false;
          if (prefs.minIM && (!it.im || it.im < prefs.minIM)) return false;
        }
      }
      return true;
    });
  }
  // remakes and same-name versions: keep the better match (the list is sorted best first)
  function dedupe(list) {
    var seen = {};
    // one per franchise too (TMDB collections, or a shared "Harry Potter and the" style title start as a fallback)
    return list.filter(function (it) {
      var n = norm(it.t) + it.k.charAt(0), c = it.col ? "c" + it.col : "";
      if (!c && it.k.charAt(0) === "m") { var m = /^(.{6,}?)(?::| and the | part | chapter |\s\d+$)/i.exec(it.t); if (m) c = "p" + norm(m[1]); }
      if (seen[n] || (c && seen[c])) return false;
      seen[n] = 1; if (c) seen[c] = 1; return true;
    });
  }
  var MOODS = [["", "Anything"], ["funny", "Funny"], ["gripping", "Gripping"], ["scary", "Scary"], ["epic", "Epic"], ["moving", "Moving"], ["short", "Short"]];
  function moodOk(it) {
    var g = it.g || [], has = function (x) { return g.indexOf(x) >= 0; };
    switch (prefs.mood) {
      case "funny": return has("Comedy") && !has("Horror");
      case "gripping": return has("Thriller") || has("Crime") || has("Mystery");
      case "scary": return has("Horror");
      case "epic": return has("Science Fiction") || has("Fantasy") || has("Adventure") || has("War") || has("History") || has("Western");
      case "moving": return (has("Drama") || has("Romance")) && !has("Comedy") && !has("Horror");
      case "short": var m = it.min || 0; return m > 0 && (it.k.charAt(0) === "m" ? m <= 100 : m <= 32);
      default: return true;
    }
  }
  var by = function (f) { return function (a, b) { return f(b) - f(a) || b.vc - a.vc; }; };

  function filters(kind) {
    var o = owned(), on = chosen(), genres = {};
    cat.items.forEach(function (it) { if (!kind || it.k.charAt(0) === kind) (it.g || []).forEach(function (g) { genres[g] = 1; }); });
    return '<div class="w-ctl"><div class="w-chips">' + o.map(function (c) { return '<button type="button" data-svc="' + c + '" aria-pressed="' + (on.indexOf(c) >= 0) + '">' + esc(svcName(c)) + "</button>"; }).join("") + "</div>" +
      '<div class="w-filt"><label><input type="checkbox" data-f="fresh"' + (prefs.fresh ? " checked" : "") + "> New only</label>" +
      '<select data-f="genre" aria-label="Genre"><option value="">Any genre</option>' + Object.keys(genres).sort().map(function (g) { return "<option" + (prefs.genre === g ? " selected" : "") + ">" + esc(g) + "</option>"; }).join("") + "</select>" +
      (kind !== "t" ? '<select data-f="maxMin" aria-label="Length"><option value="0">Any length</option><option value="120"' + (prefs.maxMin == 120 ? " selected" : "") + '>Movies under 2 hrs</option><option value="100"' + (prefs.maxMin == 100 ? " selected" : "") + ">Movies under 1:40</option></select>" : "") +
      '<select data-f="minRT" aria-label="Rotten Tomatoes"><option value="0">Any 🍅</option>' + [75, 85, 90, 95].map(function (v) { return '<option value="' + v + '"' + (prefs.minRT == v ? " selected" : "") + ">🍅 " + v + "%+</option>"; }).join("") + "</select>" +
      '<select data-f="minIM" aria-label="IMDb"><option value="0">Any IMDb</option>' + [7, 7.5, 8, 8.5].map(function (v) { return '<option value="' + v + '"' + (prefs.minIM == v ? " selected" : "") + ">IMDb " + v + "+</option>"; }).join("") + "</select>" +
      "</div></div>";
  }

  var IMG_WIDE = "https://image.tmdb.org/t/p/w1280";
  // the #1 pick, as a wide banner with the title's backdrop art
  function banner(it) {
    var sc = score(it), v = pick(sc), fam = FAM();
    var who = fam ? "Tonight's family pick" : prefs.who === "both" ? "Tonight's pick for the two of you" : "Tonight's pick for " + NAMES[prefs.who];
    var art = it.bd ? IMG_WIDE + it.bd : it.p ? IMG_BIG + it.p : "";
    var why = fam ? sc.kwhy : sc.why;
    return '<article class="w-banner" data-open="' + it.k + '">' +
      (art ? '<img class="w-banner-art' + (it.bd ? "" : " blur") + '" alt="" src="' + esc(art) + '">' : "") +
      '<div class="w-banner-in"><p class="w-banner-k">' + who + '</p><h2><button type="button" class="w-open" data-open="' + it.k + '">' + esc(it.t) + "</button></h2>" +
      '<p class="w-banner-sub">' + esc([it.y, it.len, it.cert].filter(Boolean).join(" · ")) + "</p>" + scoresLine(it) +
      '<div class="w-banner-score"><span class="w-pct ' + tier(v) + '">' + v + "</span>" +
        (fam ? '<p class="w-bars"><span class="b-k">Kids ' + sc.kids + '</span><span class="b-y">You two ' + sc.both + "</span></p>" : bars(sc)) + "</div>" +
      (why ? '<p class="w-banner-why">' + esc(cap(why)) + "</p>" : "") +
      (it.o ? '<p class="w-banner-o">' + esc(it.o) + "</p>" : "") +
      '<div class="w-svcs">' + svcBadges(it, 4) + "</div></div></article>";
  }

  // a strip of what's on tonight: the best live airing and David's next game, linking to Live TV
  function glance() {
    var tv = !FAM() && (prefs.who === "both" || prefs.who === "david") ? tonightItems() : [], rent = rentList().filter(rentIsNew).slice(0, 3);
    if (!tv.length && !rent.length) return "";
    var tvCard = tv.length ? '<section class="w-gl"><header><span class="w-gl-k"><i class="w-live"></i>Tonight on TV</span><button type="button" class="w-see" data-tab="live">Live TV →</button></header>' +
      tv.map(function (x) {
        return '<button type="button" class="w-gl-row" data-tab="live"><span class="w-gl-time">' + x.time + '</span><span class="w-gl-main"><b>' + esc(x.title) + "</b><small>" + esc(x.net || "") + "</small></span>" +
          (x.tag ? '<em class="' + (x.sport ? "g" : "") + '">' + esc(x.tag) + "</em>" : "") + "</button>";
      }).join("") + "</section>" : "";
    var rentCard = rent.length ? '<section class="w-gl"><header><span class="w-gl-k">New to rent</span><button type="button" class="w-see" data-tab="rent">Rent &amp; buy →</button></header>' +
      rent.map(function (it) {
        return '<div class="w-gl-row" data-open="' + it.k + '" role="button" tabindex="0">' + (it.p ? '<img class="w-gl-thumb" alt="" loading="lazy" src="' + IMG + esc(it.p) + '">' : "") +
          '<span class="w-gl-main"><b>' + esc(it.t) + "</b><small>" + (it.rt != null ? "🍅 " + it.rt + "% · " : "") + esc((it.rent || []).slice(0, 2).join(", ")) + "</small></span>" +
          '<span class="w-pct ' + tier(pick(score(it))) + '">' + pick(score(it)) + "</span></div>";
      }).join("") + "</section>" : "";
    return '<div class="w-glance' + (tvCard && rentCard ? "" : " one") + '">' + tvCard + rentCard + "</div>";
  }
  function tonightItems() {
    if (!live || !live.nights.length) return [];
    var night = live.nights[0], out = [];
    var t = function (s) { return new Date(s.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); };
    var shows = night.shows.map(function (s) { return { s: s, it: liveByKey[s.k] }; }).filter(function (x) { return x.it && !x.s.sport && !hidden(x.it); });
    shows.forEach(function (x) { x.v = pick(score(x.it)); });
    shows.sort(function (a, b) { return b.v - a.v; });
    var best = shows.filter(function (x) { return x.s.event || x.v >= 68; })[0];
    if (best) out.push({ time: t(best.s), title: best.s.show, net: best.s.net, tag: best.s.event ? "Big night" : "", at: best.s.at });
    night.shows.filter(function (s) { return s.sport && new Date(s.at) > new Date(Date.now() - 3 * 36e5); }).sort(function (a, b) { return a.at.localeCompare(b.at); })
      .slice(0, best ? 2 : 3).forEach(function (g) { out.push({ time: t(g), title: g.show, net: g.net, tag: g.why, sport: true, at: g.at }); });
    return out.sort(function (a, b) { return a.at.localeCompare(b.at); });
  }
  function tonightStrip() {
    if (!live || !live.nights.length) return "";
    var night = live.nights[0], bits = [];
    var shows = night.shows.map(function (s) { return { s: s, it: liveByKey[s.k] }; }).filter(function (x) { return x.it && !x.s.sport && !hidden(x.it); });
    shows.forEach(function (x) { x.v = pick(score(x.it)); });
    shows.sort(function (a, b) { return b.v - a.v; });
    var t = function (s) { return new Date(s.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); };
    var best = shows.filter(function (x) { return x.s.event || x.v >= 68; })[0];
    if (best) bits.push('<span class="w-tn-i"><b>' + esc(best.s.show) + "</b> " + t(best.s) + " · " + esc(best.s.net) + (best.s.event ? ' <em>Big night</em>' : "") + "</span>");
    var games = night.shows.filter(function (s) { return s.sport && new Date(s.at) > new Date(Date.now() - 3 * 36e5); }).sort(function (a, b) { return a.at.localeCompare(b.at); });
    games.slice(0, 2).forEach(function (g) { bits.push('<span class="w-tn-i"><b>' + esc(g.show) + "</b> " + t(g) + (g.net ? " · " + esc(g.net) : "") + ' <em class="g">' + esc(g.why) + "</em></span>"); });
    if (!bits.length) return "";
    return '<button type="button" class="w-tonight" data-tab="live"><span class="w-tn-k">Tonight on TV</span>' + bits.join("") + '<span class="w-tn-go">Live TV →</span></button>';
  }

  // the rows under the top picks
  function modules(kind, used) {
    var people = prefs.who === "both" ? ["david", "natalie"] : [prefs.who], on = chosen(), h = "";
    var take = function (items, n) { var out = dedupe(items.filter(function (it) { return !used[it.k]; })).slice(0, n || 12); out.forEach(function (it) { used[it.k] = 1; }); return out; };
    var loose = pool(kind, { loose: true }).sort(by(function (it) { return pick(score(it)); }));
    // your watchlist
    var wl = Object.keys(byKey).map(function (k) { return byKey[k]; }).filter(function (it) {
      return it.k.charAt(0) !== "v" && !kidsOnly(it) && people.some(function (p) { return mark(p, it.k) === "up"; }) && (it.s || []).some(function (c) { return on.indexOf(c) >= 0; });
    }).sort(by(function (it) { return pick(score(it)); }));
    h += row("Your watchlist", "Things you marked to watch", take(wl));
    // new movies: out in the last year and a half and streaming now
    var since = new Date(Date.now() - 540 * 864e5).toISOString().slice(0, 10);
    var newMov = loose.filter(function (it) { return it.k.charAt(0) === "m" && (it.rd || "") >= since && pick(score(it)) >= 65; });
    h += row("New movies", "Out in the last year and a half, streaming now", take(newMov, 14), { go: "movie" });
    // all-time greats: the canon, widely seen and top rated, that nobody here has watched yet
    if (!FAM()) {
      var canon = loose.filter(function (it) {
        var tv = it.k.charAt(0) === "t";
        return !/^(hi|ta|te|ml|kn|bn|mr|pa|ur|gu|tr)$/.test(it.lang || "") && (it.iv || 0) >= (tv ? 120000 : 400000) && (it.im || 0) >= (tv ? 8.5 : 8.1) && pick(score(it)) >= 66;
      }).sort(by(function (it) { return (it.im || 0) * 10 + pick(score(it)) / 4; }));
      h += row("All-time greats you haven't seen", "Top rated on IMDb by hundreds of thousands of people", take(canon));
    }
    // because you loved ... (two loved titles, rotating daily)
    var loved = Object.keys(byKey).filter(function (k) {
      var it = byKey[k]; return it && it.k.charAt(0) !== "v" && (!kind || k.charAt(0) === kind) && people.every(function (p) { return mark(p, k) === "love"; });
    });
    var day = Math.floor(Date.now() / 864e5), picked = 0;
    for (var i = 0; i < loved.length && picked < 2; i++) {
      var src = byKey[loved[(day * 7 + i * 13) % loved.length]];
      if (!src) continue;
      var near = loose.filter(function (it) { return pick(score(it)) >= 62 && ((src.r || []).indexOf(it.k) >= 0 || (it.r || []).indexOf(src.k) >= 0); });
      var items = take(near, 12);
      if (items.length >= 4) { h += row("Because " + (prefs.who === "both" ? "you both" : "you") + " loved " + esc(src.t), "", items); picked++; }
      else items.forEach(function (it) { delete used[it.k]; });
    }
    // short on time
    var quick = loose.filter(function (it) { var m = it.min || 0; return pick(score(it)) >= 68 && m > 0 && (it.k.charAt(0) === "m" ? m <= 100 : m <= 32); });
    h += row("Short on time", "Movies under 1:40 and half-hour shows", take(quick));
    // hidden gems: great match, critics like it, not many people have seen it
    var gems = loose.filter(function (it) { return pick(score(it)) >= 72 && (it.iv ? it.iv < 60000 : (it.vc || 0) < 700) && ((it.rt || 0) >= 85 || (it.im || it.va || 0) >= 7.3); });
    h += row("Hidden gems", "Well reviewed and under the radar", take(gems));
    // critics' darlings
    var crit = loose.filter(function (it) { return pick(score(it)) >= 65 && ((it.rt || 0) >= 93 || (it.mc || 0) >= 85); });
    h += row("Critics' darlings", "93%+ on Rotten Tomatoes or 85+ on Metacritic", take(crit));
    if (prefs.who === "both") {
      var dav = loose.filter(function (it) { var s = score(it); return s.d - s.n >= 12 && s.d >= 75; }).sort(by(function (it) { return score(it).d; }));
      var nat = loose.filter(function (it) { var s = score(it); return s.n - s.d >= 12 && s.n >= 75; }).sort(by(function (it) { return score(it).n; }));
      h += row("Leans David", "For a night on your own", take(dav)) + row("Leans Natalie", "For a night on her own", take(nat));
    }
    return h;
  }

  var moreRows = false;
  // December: a row of holiday movies, through New Year's
  function holidayRow(kind) {
    var d = new Date(), m = d.getMonth(), day = d.getDate();
    if (!(m === 11 || (m === 0 && day <= 1))) return "";
    var xmas = pool(kind, { loose: true }).filter(function (it) {
      return (it.kw || []).some(function (k) { return /^(christmas|holiday|christmas eve|christmas party|christmas spirit|santa claus|holiday season)$/.test(k); }) && pick(score(it)) >= (FAM() ? 45 : 55);
    }).sort(by(function (it) { return pick(score(it)); }));
    return row("Holiday picks", FAM() ? "Christmas movies for the whole family" : "Christmas movies, through New Year's", dedupe(xmas).slice(0, 14));
  }
  function drawTop() {
    var kind = prefs.kind, fam = FAM();
    var list = dedupe(pool(kind).sort(by(rank)));
    var used = {};
    var h = '<div class="w-ctl"><div class="w-kind w-chips w-filters"><span class="w-flabel">Show</span>' + [["", "Movies & TV"], ["m", "Movies"], ["t", "TV"]].map(function (x) {
      return '<button type="button" data-kind="' + x[0] + '" aria-pressed="' + (kind === x[0]) + '">' + x[1] + "</button>"; }).join("") + "</div>" +
      (fam ? '<div class="w-filt"><label><input type="checkbox" data-f="pg13"' + (prefs.pg13 ? " checked" : "") + "> Include PG-13</label></div>" : "") + "</div>" +
      '<div class="w-moods w-chips w-filters" role="group" aria-label="Mood"><span class="w-flabel">Mood</span>' + MOODS.map(function (m) { return '<button type="button" data-mood="' + m[0] + '" aria-pressed="' + ((prefs.mood || "") === m[0]) + '">' + m[1] + "</button>"; }).join("") + "</div>";
    if (fam) {
      var n = Object.keys(eff("kids")).length;
      if (n < 8) h += '<div class="w-note">The kids\' profile only has ' + n + " rating" + (n === 1 ? "" : "s") + ". Open anything they've seen and use the Kids row, and these picks get much better.</div>";
    }
    if (!list.length) return h + '<p class="w-empty">Nothing left on your services at the moment. Rate more, or loosen the filters.</p>';
    h += banner(list[0]); used[list[0].k] = 1;
    h += glance();
    var page = list.slice(1, Math.max(13, shown - 17));
    page.forEach(function (it) { used[it.k] = 1; });
    h += head(fam ? "Family night" : "More top picks",
      fam ? "Rated G, PG, TV-Y7, TV-G or TV-PG" + (prefs.pg13 ? ", plus PG-13" : "") + ". 60% the kids, 40% you two." : "The best matches on your services right now");
    h += grid(page);
    if (list.length > page.length + 1) h += '<button type="button" class="w-more" data-more>More picks</button>';
    var rest = "";
    if (!fam) rest += modules(kind, used);
    if (fam) {
      var on = chosen();
      var again = cat.items.filter(function (it) { var m = mark("kids", it.k); return (m === "love" || m === "like") && familyOk(it) && (it.s || []).some(function (c) { return on.indexOf(c) >= 0; }); })
        .sort(by(function (it) { return score(it).fam; }));
      h += holidayRow(kind);
      h += row("The kids' favorites", "For a rewatch", again.slice(0, 12));
      return h;
    }
    // worth a rewatch: marked yes, or loved by whoever's watching and not ruled out
    var people = prefs.who === "both" ? ["david", "natalie"] : [prefs.who], on = chosen();
    var re = cat.items.filter(function (it) {
      var r = (ratings.rewatch || {})[it.k];
      if (r === "no" || kidsOnly(it) || !(it.s || []).some(function (c) { return on.indexOf(c) >= 0; }) || (kind && it.k.charAt(0) !== kind)) return false;
      if (r === "yes") return true;
      return people.some(function (p) { return mark(p, it.k) === "love"; }) && people.every(function (p) { return S.SEEN[mark(p, it.k)]; });
    });
    var loves = function (it) { return ((ratings.rewatch || {})[it.k] === "yes" ? 3 : 0) + people.filter(function (p) { return mark(p, it.k) === "love"; }).length + (it.im || 0) / 10; };
    re.sort(function (a, b) { return loves(b) - loves(a); });
    rest += holidayRow(kind);
    rest += row("Worth a rewatch", "Favorites of yours that are streaming now", dedupe(re).slice(0, 12));
    var soon = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10), today = new Date().toISOString().slice(0, 10);
    var eps = pool("t", { loose: true, again: true }).filter(function (it) {
      return it.next && it.next >= today && it.next <= soon && !used[it.k] && people.some(function (p) { var m = mark(p, it.k); return m === "love" || m === "like" || m === "seen" || m === "up"; });
    }).sort(function (a, b) { return a.next.localeCompare(b.next); });
    eps.forEach(function (it) { used[it.k] = 1; });
    rest += row("New episodes this week", "From shows you watch", eps.slice(0, 12), { epDate: true });
    var seasons = pool("t", { loose: true, again: true }).filter(function (it) {
      return newSeason(it) && !used[it.k] && ["david", "natalie"].some(function (p) { var m = mark(p, it.k); return m === "love" || m === "like" || m === "up" || m === "seen"; });
    });
    rest += row("New seasons of your shows", "Back with new episodes", seasons.slice(0, 12));
    var fresh = pool(kind, { loose: true }).filter(function (it) { return isNew(it) && !used[it.k] && pick(score(it)) >= 55; }).sort(by(function (it) { return pick(score(it)); }));
    rest += row("New on your services", "Added this week, the ones worth a look", fresh.slice(0, 12));
    return h + arrange(rest);
  }
  // the rows, most useful first: the first five show, the rest wait behind a button
  var ROW_ORDER = ["Your watchlist", "New movies", "Holiday picks", "New episodes", "New seasons", "Because", "All-time greats", "Critics", "Leans David", "Leans Natalie", "Hidden gems", "Short on time", "Worth a rewatch", "New on your services"];
  function arrange(html) {
    var parts = html.split('<section class="w-row">').filter(Boolean).map(function (p) { return '<section class="w-row">' + p; });
    var rank = function (p) { var t = (p.match(/<h2>([^<]*)/) || [])[1] || ""; for (var i = 0; i < ROW_ORDER.length; i++) if (t.indexOf(ROW_ORDER[i]) === 0) return i; return 99; };
    parts = parts.map(function (p, i) { return { p: p, r: rank(p), i: i }; }).sort(function (a, b) { return a.r - b.r || a.i - b.i; }).map(function (x) { return x.p; });
    var keep = 5, out = parts.slice(0, keep).join("");
    if (parts.length > keep) out += '<div class="w-morerows"' + (moreRows ? "" : " hidden") + ">" + parts.slice(keep).join("") + "</div>" +
      (moreRows ? "" : '<button type="button" class="w-more w-more-rows" data-morerows>' + (parts.length - keep) + " more rows</button>");
    return out;
  }

  function sortKey() {
    if (prefs.sort === "imdb") return function (it) { return (it.im || 0) * 10 + (it.rt || 0) / 20; };
    if (prefs.sort === "rt") return function (it) { return (it.rt == null ? -1 : it.rt) * 10 + pick(score(it)) / 10; };
    if (prefs.sort === "new") return function (it) { return Date.parse(it.rd || "1900-01-01") / 864e5; };
    return rank;
  }
  // a numbered Top 10 shelf, like the streaming apps
  function topTen(items) {
    return '<section class="w-row"><h2 class="w-sec">Top 10 for ' + (prefs.who === "both" ? "the two of you" : FAM() ? "family night" : NAMES[prefs.who]) + '</h2><div class="w-scroll w-ten">' +
      items.map(function (it, i) { return card(it, { rank: i + 1 }); }).join("") + "</div></section>";
  }
  function drawBrowse(kind) {
    var list = dedupe(pool(kind).filter(function (it) { return prefs.sort !== "imdb" && prefs.sort !== "rt" || pick(score(it)) >= 55; }).sort(by(sortKey())));
    var noun = kind === "m" ? "movies" : "shows";
    var sorter = '<select data-f="sort" aria-label="Sort"><option value="match"' + (!prefs.sort || prefs.sort === "match" ? " selected" : "") + '>Best match</option><option value="imdb"' + (prefs.sort === "imdb" ? " selected" : "") +
      '>IMDb rating</option><option value="rt"' + (prefs.sort === "rt" ? " selected" : "") + '>Rotten Tomatoes</option><option value="new"' + (prefs.sort === "new" ? " selected" : "") + ">Newest</option></select>";
    var h = filters(kind).replace('<div class="w-filt">', '<div class="w-filt">' + sorter);
    if (!list.length) return h + '<p class="w-empty">Nothing matches those filters.' + (prefs.minRT && kind === "t" ? " Rotten Tomatoes scores are mostly movies, so try IMDb for shows." : "") + "</p>";
    var shelves = !prefs.genre && !prefs.fresh && !prefs.maxMin && !prefs.minRT && !prefs.minIM && (!prefs.sort || prefs.sort === "match");
    if (!shelves) {
      return h + '<h2 class="w-sec">' + list.length + " " + noun + "</h2>" + grid(list.slice(0, shown)) +
        (list.length > shown ? '<button type="button" class="w-more" data-more>Show more</button>' : "");
    }
    var used = {};
    var ten = list.slice(0, 10); ten.forEach(function (it) { used[it.k] = 1; });
    h += topTen(ten);
    // shelves for the genres that score best for whoever's watching
    var weight = {};
    list.slice(0, 200).forEach(function (it) { var v = pick(score(it)); (it.g || []).forEach(function (g) { weight[g] = (weight[g] || 0) + Math.max(0, v - 55); }); });
    Object.keys(weight).sort(function (a, b) { return weight[b] - weight[a]; }).slice(0, 5).forEach(function (g) {
      var items = list.filter(function (it) { return !used[it.k] && (it.g || []).indexOf(g) >= 0; }).slice(0, 12);
      items.forEach(function (it) { used[it.k] = 1; });
      if (items.length >= 4) h += row(g, "", items);
    });
    var acclaimed = list.filter(function (it) { return !used[it.k] && (it.rt >= 90 || it.im >= 8); }).slice(0, 12);
    acclaimed.forEach(function (it) { used[it.k] = 1; });
    h += row("Critics' darlings", "IMDb 8+ or Rotten Tomatoes 90%+", acclaimed);
    var rest = list.filter(function (it) { return !used[it.k]; });
    h += '<h2 class="w-sec">All ' + noun + " <small>" + list.length + " on your services, best match first</small></h2>" + grid(rest.slice(0, shown)) +
      (rest.length > shown ? '<button type="button" class="w-more" data-more>Show more</button>' : "");
    return h;
  }

  /* ---------------- rent & buy: new digital releases worth paying for ---------------- */
  var dayISO = function (d) { return new Date(Date.now() + d * 864e5).toISOString().slice(0, 10); };
  function rentList() {
    if (!cat) return [];
    var on = chosen(), since = dayISO(-200);
    return dedupe(cat.items.filter(function (it) {
      if (it.k.charAt(0) !== "m" || !it.rent || !it.rent.length) return false;
      if ((it.s || []).some(function (c) { return on.indexOf(c) >= 0; })) return false;       // already on your services
      var when = it.dig || it.rd || ""; if (!when || when < since || when > dayISO(0)) return false;
      if (hidden(it) || isAnime(it) || (!FAM() && isToonHero(it))) return false;
      if (FAM() ? !familyOk(it) : kidsOnly(it)) return false;
      var good = (it.rt || 0) >= 80 || (it.mc || 0) >= 70 || (it.im || 0) >= 7.0;
      var sc = score(it);
      return good && (pick(sc) >= 62 || (!FAM() && Math.max(sc.d, sc.n) >= 85));
    }).sort(by(function (it) { return pick(score(it)); })));
  }
  function comingList() {
    if (!cat) return [];
    return dedupe(cat.items.filter(function (it) {
      if (!it.th || hidden(it) || isAnime(it)) return false;
      if (FAM() ? !familyOk(it) : kidsOnly(it)) return false;
      var sc = score(it), good = (it.rt || 0) >= 80 || (it.mc || 0) >= 70 || (it.im || 0) >= 7.0 || (!it.rt && !it.im && (it.va || 0) >= 7);
      return good && (pick(sc) >= 66 || (!FAM() && Math.max(sc.d, sc.n) >= 85));
    }).sort(by(function (it) { return pick(score(it)); }))).slice(0, 12);
  }
  function rentIsNew(it) { return (it.dig || it.rd || "") >= dayISO(-21); }
  function rentBadge() {
    var seen = read("wtw-rent-seen", []), n = rentList().filter(function (it) { return rentIsNew(it) && pick(score(it)) >= 72 && seen.indexOf(it.k) < 0; }).length;
    var tab = document.querySelector('.w-tabs [data-tab="rent"]');
    if (tab) tab.innerHTML = "Rent &amp; buy" + (n ? ' <span class="w-badge">' + n + "</span>" : "");
  }
  function drawRent() {
    var list = rentList(), fresh = list.filter(rentIsNew), rest = list.filter(function (it) { return !rentIsNew(it); });
    write("wtw-rent-seen", list.map(function (it) { return it.k; }));
    var h = '<div class="w-wl-head"><h2 class="w-sec">Rent &amp; buy <small>new on demand, not on your services yet</small></h2>' +
      '<p class="w-help">Recent movies you can rent or buy on Apple TV, Amazon, Fandango at Home or YouTube, only the well-reviewed ones that fit ' +
      (prefs.who === "both" ? "both of you" : FAM() ? "family night" : NAMES[prefs.who]) + '. Open one for links to rent it.</p></div>';
    var coming = comingList();
    var soon = coming.length ? '<h3 class="w-wl-h">Coming to rent <small>in theaters now, checked every morning</small></h3><div class="w-grid">' +
      coming.map(function (it) { return card(it, { coming: true }); }).join("") + "</div>" : "";
    if (!list.length) return h + '<div class="w-quiet"><b>Nothing new worth renting yet.</b><span>The movies below show up here the morning they hit on demand.</span></div>' + soon;
    var stamp = function (it) { return it.dig ? "On demand " + new Date(it.dig + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : ""; };
    var cards = function (items) { return '<div class="w-grid">' + items.map(function (it) { return card(it, { rent: true }); }).join("") + "</div>"; };
    if (fresh.length) h += '<h3 class="w-wl-h">Just arrived <small>' + fresh.length + " in the last three weeks</small></h3>" + cards(fresh);
    h += soon;
    if (rest.length) h += '<h3 class="w-wl-h">Still worth it <small>' + rest.length + " from the last few months</small></h3>" + cards(rest.slice(0, 30));
    return h;
  }
  function rentStrip() {
    var fresh = rentList().filter(rentIsNew).slice(0, 4);
    if (!fresh.length) return "";
    return '<button type="button" class="w-tonight w-rentstrip" data-tab="rent"><span class="w-tn-k">New to rent</span>' +
      fresh.map(function (it) { return '<span class="w-tn-i"><b>' + esc(it.t) + "</b> " + pick(score(it)) + "%" + (it.rt != null ? " · 🍅 " + it.rt + "%" : "") + "</span>"; }).join("") +
      '<span class="w-tn-go">Rent &amp; buy →</span></button>';
  }

  function drawWatchlist() {
    var on = chosen(), all = Object.keys(byKey).map(function (k) { return byKey[k]; }).filter(function (it) {
      return it.k.charAt(0) !== "v" && ["david", "natalie", "kids"].some(function (p) { return mark(p, it.k) === "up"; });
    });
    var wants = function (it, p) { return mark(p, it.k) === "up"; };
    var avail = function (it) { return (it.s || []).some(function (c) { return on.indexOf(c) >= 0; }); };
    var sortBoth = by(function (it) { return (avail(it) ? 100 : 0) + score(it).both; });
    var groups = [
      ["Both of you", "you both want to watch these", all.filter(function (it) { return wants(it, "david") && wants(it, "natalie"); }), "both"],
      ["David", "on your list", all.filter(function (it) { return wants(it, "david") && !wants(it, "natalie"); }), "d"],
      ["Natalie", "on her list", all.filter(function (it) { return wants(it, "natalie") && !wants(it, "david"); }), "n"],
      ["Family night", "for the kids", all.filter(function (it) { return wants(it, "kids"); }), "fam"]
    ];
    var total = all.length;
    var h = '<div class="w-wl-head"><h2 class="w-sec">Watchlist <small>' + total + " title" + (total === 1 ? "" : "s") + '</small></h2><p class="w-help">Add anything with <b>+</b> on a card or "Want to watch" in its details. What you can stream right now comes first; tap + again to take it off.</p></div>';
    if (!total) return h + '<div class="w-quiet"><b>Nothing on the list yet.</b><span>Hover any poster and tap + to save it for later.</span><button type="button" data-tab="top">Browse top picks</button></div>';
    groups.forEach(function (g) {
      if (!g[2].length) return;
      var items = g[2].sort(g[3] === "d" ? by(function (it) { return (avail(it) ? 100 : 0) + score(it).d; }) : g[3] === "n" ? by(function (it) { return (avail(it) ? 100 : 0) + score(it).n; }) : sortBoth);
      h += '<section class="w-wl"><h3 class="w-wl-h"><i class="a-' + (g[3] === "both" ? "b" : g[3] === "fam" ? "f" : g[3]) + '"></i>' + g[0] + " <small>" + g[2].length + " · " + g[1] + "</small></h3>" +
        grid(items, g[3] === "fam" ? { fam: true } : { who: g[3] }) + "</section>";
    });
    return h;
  }


  function drawWorth() {
    var o = owned();
    return cat.services.filter(function (s) { return !s.own; }).map(function (s) {
      var list = cat.items.filter(function (it) {
        return (it.s || []).indexOf(s.code) >= 0 && !(it.s || []).some(function (c) { return o.indexOf(c) >= 0; }) && !hidden(it) && (FAM() ? familyOk(it) : !kidsOnly(it));
      }).sort(by(function (it) { return pick(score(it)); }));
      var great = list.filter(function (it) { return pick(score(it)) >= 80; });
      var verdict = great.length >= 5 ? "Probably worth a month: " + great.length + " titles you'd score 80 or better."
        : great.length ? "Not yet: " + great.length + " strong pick" + (great.length > 1 ? "s" : "") + ". Wait for a few more." : "Not yet: nothing here scores 80 or better for you.";
      return '<h2 class="w-sec">Worth adding ' + esc(s.name) + '?</h2><p class="w-verdict">' + esc(verdict) + "</p>" + grid(list.slice(0, 12));
    }).join("");
  }

  // quick rate: one title at a time, both of you on the same screen
  var qSkip = {}, qDone = 0;
  function queue() {
    var rated = function (p, k) { return !!mark(p, k); };
    var list = cat.items.filter(function (it) {
      if (qSkip[it.k] || (prefs.qkind && it.k.charAt(0) !== prefs.qkind)) return false;
      if ((it.kw || []).indexOf("anime") >= 0 || kidsOnly(it)) return false;
      return !rated("david", it.k) || !rated("natalie", it.k);
    });
    // the starter titles first, then the best-known titles
    return list.sort(function (a, b) { return ((b.seed ? 1e7 : 0) + (b.iv || b.vc * 20)) - ((a.seed ? 1e7 : 0) + (a.iv || a.vc * 20)); });
  }
  var QUICK = [["love", "Love", "❤"], ["like", "Like", "👍"], ["meh", "Meh", "😐"], ["no", "Dislike", "👎"], ["hate", "Hate", "💀"], ["skip", "Haven't seen", "–"]];
  function drawStarter() {
    var q = queue(), it = q[0];
    var h = '<div class="w-ctl"><div class="w-chips">' + [["", "Movies & TV"], ["m", "Movies"], ["t", "TV"]].map(function (x) {
      return '<button type="button" data-qkind="' + x[0] + '" aria-pressed="' + ((prefs.qkind || "") === x[0]) + '">' + x[1] + "</button>"; }).join("") + "</div>" +
      '<p class="w-help" style="margin:0">' + (qDone ? qDone + " rated this session · " : "") + q.length.toLocaleString() + " to go</p></div>";
    if (!it) return h + '<div class="w-quiet"><b>You\'ve rated everything here.</b><span>Nice work. The picks are as sharp as they get.</span></div>';
    var row = function (p) {
      var m = (ratings[p] || {})[it.k] || mark(p, it.k);
      return '<div class="w-qrow"><b class="w-qname q-' + p + '">' + NAMES[p] + '</b><div class="w-qbtns">' + QUICK.map(function (b) {
        return '<button type="button" class="qb-' + b[0] + '" data-k="' + it.k + '" data-r="' + b[0] + '" data-who="' + p + '" aria-pressed="' + (m === b[0]) + '"><i>' + b[2] + "</i>" + b[1] + "</button>";
      }).join("") + "</div></div>";
    };
    var people = (it.cr || []).length ? (it.k.charAt(0) === "m" ? "Directed by " : "Created by ") + it.cr.join(", ") : "";
    return h + '<article class="w-quick">' +
      (it.p ? '<img class="w-qposter" alt="" src="' + IMG_BIG + esc(it.p) + '">' : '<div class="w-qposter w-noimg">' + esc(it.t) + "</div>") +
      '<div class="w-qbody"><p class="kicker">' + (it.k.charAt(0) === "m" ? "Movie" : "TV") + (it.g && it.g.length ? " · " + esc(it.g.slice(0, 3).join(", ")) : "") + "</p>" +
        "<h2>" + esc(it.t) + '</h2><p class="w-sub">' + esc([it.y, it.len, it.cert].filter(Boolean).join(" · ")) + "</p>" + scoresLine(it) +
        (people ? '<p class="w-credits">' + esc(people) + "</p>" : "") +
        (it.o ? '<p class="w-blurb">' + esc(it.o) + "</p>" : "") +
        row("david") + row("natalie") +
        '<div class="w-qnav"><button type="button" class="w-link" data-qskip="' + it.k + '">Skip for now</button><span>It moves on once you both answer.</span></div>' +
      "</div></article>";
  }

  function drawLive() {
    if (!live) return '<p class="w-empty">Live TV listings haven\'t been pulled yet.</p>';
    var days = live.nights;
    var di = Math.min(prefs.day, days.length - 1), night = days[di];
    var tile = function (d, i) {
      var dt = new Date(d.date + "T12:00:00");
      var top = i === 0 ? "Tonight" : i === 1 ? "Tomorrow" : dt.toLocaleDateString("en-US", { weekday: "short" });
      return '<button type="button" class="w-day" data-day="' + i + '" aria-pressed="' + (i === di) + '"><b>' + top + "</b><span>" + dt.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + "</span></button>";
    };
    var all = night.shows.map(function (s) { return { s: s, it: liveByKey[s.k] }; }).filter(function (x) { return x.it && !hidden(x.it); });
    var games = all.filter(function (x) { return x.s.sport; });
    var rows = all.filter(function (x) { return !x.s.sport; });
    rows.forEach(function (x) { x.v = pick(score(x.it)); });
    var good = function (x) { return x.s.event || x.v >= 65 || (x.s.premiere && x.v >= 50) || x.s.special && x.v >= 58; };
    var sportsHtml = (prefs.who === "david" || prefs.who === "both") && games.length ? '<section class="w-games"><h2 class="w-sec">Games for David <small>Boston, BC and Penn State, Thursday nights, playoffs</small></h2><div class="w-live">' +
      games.sort(function (a, b) { return a.s.at.localeCompare(b.s.at); }).map(function (x) {
        var s = x.s, t = new Date(s.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
        return '<div class="w-lrow w-game"><div class="w-ltime"><b>' + t + "</b><span>" + esc(s.net || "") + '</span></div><div class="w-lmain"><h3>' + esc(s.show) +
          ' <span class="w-flag inline g-' + (s.why === "Boston" ? "bos" : "gen") + '">' + esc(s.why) + '</span></h3><p class="w-sub">' + esc(s.ep) + "</p></div></div>";
      }).join("") + "</div></section>" : "";
    var keep = prefs.all ? rows : rows.filter(good);
    // the week at a glance: big nights, premieres worth it, and Boston games, across all seven days
    var hl = [];
    days.forEach(function (d, i) { d.shows.forEach(function (s) {
      var it = liveByKey[s.k]; if (!it || hidden(it)) return;
      var v = pick(score(it));
      if (s.event || (s.premiere && v >= 62) || (s.sport && s.why === "Boston" && (prefs.who === "both" || prefs.who === "david"))) hl.push({ s: s, i: i, v: v });
    }); });
    var seenHl = {};
    hl = hl.filter(function (x) { var k = x.s.show + x.i; if (seenHl[k]) return false; seenHl[k] = 1; return true; }).slice(0, 10);
    var dayName = function (i) { return i === 0 ? "Tonight" : i === 1 ? "Tomorrow" : new Date(days[i].date + "T12:00:00").toLocaleDateString("en-US", { weekday: "short" }); };
    var hlHtml = hl.length ? '<div class="w-week"><span class="w-tn-k">This week</span>' + hl.map(function (x) {
      var tag = x.s.event ? "Big night" : x.s.sport ? "Boston" : x.s.premiere === "series" ? "Series premiere" : "Season premiere";
      return '<button type="button" class="w-wk" data-day="' + x.i + '"><b>' + esc(x.s.show) + "</b><span>" + dayName(x.i) + " · " + tag + "</span></button>";
    }).join("") + "</div>" : "";
    var h = hlHtml + '<div class="w-days">' + days.map(tile).join("") + "</div>" +
      '<p class="w-help">Broadcast and cable on YouTube TV. ' + (prefs.all ? "Everything in prime time." : "Just the shows worth your night.") +
      ' <button type="button" class="w-link" data-all>' + (prefs.all ? "Only good matches" : "Show everything") + '</button> · Games are on <a href="/tonight/">Tonight</a>.</p>';
    if (!keep.length) return h + sportsHtml + '<div class="w-quiet"><b>Nothing ' + (sportsHtml ? "else " : "") + 'on ' + (di === 0 ? "tonight" : "that night") + " looks like your thing.</b><span>Good night for the streaming list.</span>" +
      '<button type="button" data-tab="top">See top picks</button></div>';
    var when = function (s) { return new Date(s.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); };
    var tagOf = function (s) { return s.event ? "Big night" : s.premiere === "series" ? "Series premiere" : s.premiere === "season" ? "Season premiere" : s.special ? "Special" : ""; };
    var thumb = function (x) { var src = x.it.p ? IMG + x.it.p : x.s.img; return src ? '<img alt="" loading="lazy" src="' + esc(src) + '">' : "<span></span>"; };
    var best = keep.slice().sort(function (a, b) { return b.v - a.v; })[0];
    if (best && best.v >= 72) {
      var bs = score(best.it), bt = tagOf(best.s);
      h += '<article class="w-lbest"' + (best.it.fixed ? "" : ' data-open="' + best.it.k + '" role="button" tabindex="0"') + '><div class="w-lthumb">' + thumb(best) + "</div><div>" +
        '<p class="w-banner-k">Best bet ' + (di === 0 ? "tonight" : "that night") + "</p><h3>" + esc(best.s.show) + (bt ? ' <span class="w-flag inline">' + bt + "</span>" : "") + "</h3>" +
        '<p class="w-sub">' + esc([when(best.s), best.s.net, best.s.se].filter(Boolean).join(" · ")) + "</p>" + bars(bs) +
        (best.s.o || best.it.o ? '<p class="w-blurb">' + esc(best.s.o || best.it.o) + "</p>" : "") + '</div><span class="w-pct ' + tier(best.v) + '">' + best.v + "</span></article>";
    }
    h += sportsHtml;
    // the rest, by time slot
    var slots = {}, order = [];
    keep.slice().sort(function (a, b) { return a.s.at.localeCompare(b.s.at); }).forEach(function (x) {
      var d = new Date(x.s.at), key = d.toLocaleTimeString("en-US", { hour: "numeric" });
      if (!slots[key]) { slots[key] = []; order.push(key); }
      slots[key].push(x);
    });
    h += order.map(function (key) {
      return '<section class="w-slot"><h3 class="w-slot-h">' + key + '</h3><div class="w-live">' + slots[key].sort(function (a, b) { return b.v - a.v; }).map(function (x) {
        var s = x.s, t = tagOf(s);
        return '<div class="w-lrow"' + (x.it.fixed ? "" : ' data-open="' + x.it.k + '" role="button" tabindex="0"') + '><div class="w-lthumb sm">' + thumb(x) + "</div>" +
          '<div class="w-lmain"><h3>' + esc(s.show) + (t ? ' <span class="w-flag inline">' + t + "</span>" : "") + "</h3>" +
          '<p class="w-sub"><b class="w-net">' + esc(s.net) + "</b> " + esc([when(s), s.se, s.ep].filter(Boolean).join(" · ")) + "</p>" + bars(score(x.it)) + "</div>" +
          '<span class="w-pct solo ' + tier(x.v) + '">' + x.v + "</span></div>";
      }).join("") + "</div></section>";
    }).join("");
    return h;
  }

  /* ---------------- the detail sheet ---------------- */
  var sheet = document.getElementById("w-sheet");
  function openSheet(k) {
    var it = byKey[k]; if (!it) return;
    sheetKey = k;
    var sc = score(it), liveRow = k.charAt(0) === "v";
    var facts = [it.y, it.len, it.cert].filter(Boolean).join(" · ");
    var people = (it.cr || []).length ? (it.k.charAt(0) === "m" ? "Directed by " : "Created by ") + it.cr.join(", ") : "";
    var personRow = function (p) {
      var m = (ratings[p] || {})[k] || mark(p, k);
      var btn = function (b) { return '<button type="button" data-k="' + k + '" data-r="' + b[0] + '" data-who="' + p + '" aria-pressed="' + (m === b[0]) + '">' + b[1] + "</button>"; };
      return '<div class="w-prow"><div class="w-pname"><b>' + NAMES[p] + "</b><span>" + (p === "david" ? sc.d : p === "natalie" ? sc.n : sc.kids) + '% match</span></div>' +
        '<div class="w-pbtns"><div><span class="w-plabel">Seen it</span>' + SEEN_SET.map(btn).join("") + '</div><div><span class="w-plabel">Haven\'t seen</span>' + UNSEEN_SET.map(btn).join("") + "</div></div></div>";
    };
    var q = encodeURIComponent(it.t);
    var WHERE = { netflix: "https://www.netflix.com/search?q=" + q, max: "https://play.hbomax.com/search?q=" + q, disney: "https://www.disneyplus.com/search?q=" + q,
      hulu: "https://www.hulu.com/search?q=" + q, prime: "https://www.amazon.com/s?i=instant-video&k=" + q, peacock: "https://www.peacocktv.com/search?q=" + q,
      apple: "https://tv.apple.com/search?term=" + q, paramount: "https://www.paramountplus.com/search/?q=" + q };
    var STORE = { "Apple TV": "https://tv.apple.com/search?term=" + q, "Amazon": "https://www.amazon.com/s?i=instant-video&k=" + q, "Fandango At Home": "https://athome.fandango.com/content/browse/search?searchString=" + q,
      "YouTube": "https://www.youtube.com/results?search_query=" + q + "+full+movie", "Google Play": "https://play.google.com/store/search?c=movies&q=" + q };
    var owns = (it.s || []).some(function (c) { return owned().indexOf(c) >= 0; });
    var rentLinks = !owns && it.rent ? it.rent.filter(function (n) { return STORE[n]; }).map(function (n) { return '<a class="w-store" target="_blank" rel="noopener" href="' + STORE[n] + '">Rent or buy on ' + esc(n) + " ↗</a>"; }).join("") : "";
    var links = liveRow ? "" : '<div class="w-links">' + (it.s || []).map(function (c) { return WHERE[c] ? '<a class="w-svc s-' + c + '" target="_blank" rel="noopener" href="' + WHERE[c] + '">Watch on ' + esc(svcName(c)) + " ↗</a>" : ""; }).join("") + rentLinks +
      '<a class="w-trailer" target="_blank" rel="noopener" href="https://www.youtube.com/results?search_query=' + encodeURIComponent(it.t + " " + (it.y || "") + " trailer") + '">▶ Trailer</a></div>';
    sheet.innerHTML = '<div class="w-sheet-in">' + (it.bd ? '<div class="w-sheet-bd" style="background-image:url(' + IMG_WIDE + it.bd + ')"></div>' : "") + '<button type="button" class="w-x" data-close aria-label="Close">✕</button>' +
      '<div class="w-sheet-top">' + (it.p ? '<img alt="" src="' + IMG_BIG + esc(it.p) + '">' : "") +
      '<div><p class="kicker">' + (k.charAt(0) === "m" ? "Movie" : "TV") + (it.g && it.g.length ? " · " + esc(it.g.slice(0, 3).join(", ")) : "") + "</p>" +
        "<h2>" + esc(it.t) + '</h2><p class="w-sub">' + esc(facts) + "</p>" + scoresLine(it, true) +
        '<div class="w-big"><span class="w-pct ' + tier(sc.both) + '">' + sc.both + '</span><div><b>Together</b>' + (sc.lean ? ' <span class="w-lean ' + (sc.d > sc.n ? "ld" : "ln") + '">' + esc(sc.lean) + "</span>" : "") +
        (sc.why ? '<p class="w-why"><span>' + esc(cap(sc.why)) + "</span></p>" : "") + "</div></div>" +
        links + "</div></div>" +
      (it.o ? '<p class="w-o">' + esc(it.o) + "</p>" : "") +
      (people || (it.ca || []).length ? '<p class="w-credits">' + esc([people, (it.ca || []).length ? "With " + it.ca.slice(0, 5).join(", ") : ""].filter(Boolean).join(". ")) + "</p>" : "") +
      personRow("david") + personRow("natalie") + (familyOk(it) || mark("kids", k) ? personRow("kids") : "") + rewatchRow(k) + "</div>";
    if (!sheet.open) { sheet.showModal(); }
  }
  // for anything someone has seen: is it worth watching again?
  function rewatchRow(k) {
    var seen = ["david", "natalie", "kids"].some(function (p) { var m = mark(p, k); return m === "love" || m === "like"; });
    if (!seen || k.charAt(0) === "v") return "";
    var m = (ratings.rewatch || {})[k] || "";
    var btn = function (v, label) { return '<button type="button" data-k="' + k + '" data-r="' + v + '" data-who="rewatch" aria-pressed="' + (m === v) + '">' + label + "</button>"; };
    return '<div class="w-prow"><div class="w-pname"><b>Rewatch?</b><span>' + (m === "yes" ? "on the list" : m === "no" ? "once was enough" : "loves count as yes") + '</span></div>' +
      '<div class="w-pbtns"><div>' + btn("yes", "🔁 Worth a rewatch") + btn("no", "Once was enough") + "</div></div></div>";
  }
  sheet.addEventListener("close", function () { sheetKey = null; });
  sheet.addEventListener("click", function (e) { if (e.target === sheet) sheet.close(); });

  /* ---------------- frame ---------------- */
  function notice() {
    if (status === "out") return '<div class="w-note">Sign in to save ratings to both of your profiles. <button type="button" data-signin>Sign in</button></div>';
    if (status === "denied") return '<div class="w-note">This page is just for David and Natalie. If that\'s you, ask David to add your sign-in email.</div>';
    if (status === "offline") return '<div class="w-note">Couldn\'t reach your ratings just now; showing the last ones this device saw.</div>';
    return "";
  }

  /* ---------------- search: everything in the catalog, seen or not, plus people ---------------- */
  var query = "";
  var fold = function (x) { return String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim(); };
  function drawSearch() {
    var q = fold(query), words = q.split(" ");
    var hits = cat.items.map(function (it) {
      var t = fold(it.t), ppl = fold((it.cr || []).concat(it.ca || [], it.wr || []).join(" | ")), sc = 0;
      if (t === q) sc = 100; else if (t.indexOf(q) === 0) sc = 80; else if (t.indexOf(q) >= 0) sc = 60;
      else if (words.every(function (w) { return t.indexOf(w) >= 0; })) sc = 50;
      else if (q.length > 3 && ppl.indexOf(q) >= 0) sc = 40;
      return sc ? { it: it, sc: sc + Math.min(9, (it.vc || 0) / 2000) } : null;
    }).filter(Boolean).sort(function (a, b) { return b.sc - a.sc; }).slice(0, 48).map(function (x) { return x.it; });
    var on = owned();
    var h = head("Results for “" + esc(query) + "”", hits.length ? hits.length + (hits.length === 48 ? "+" : "") + " found, including things you've seen" : "");
    if (!hits.length) return h + '<div class="w-quiet"><b>Not in the catalog.</b><span>It may not be on your services. <a target="_blank" rel="noopener" href="https://www.justwatch.com/us/search?q=' + encodeURIComponent(query) + '">Check JustWatch ↗</a></span></div>';
    return h + '<div class="w-grid">' + hits.map(function (it) {
      var streams = (it.s || []).some(function (c) { return on.indexOf(c) >= 0; });
      return card(it, !streams && it.rent ? { rent: true } : null);
    }).join("") + "</div>";
  }

  function draw() {
    document.querySelectorAll(".w-bar [data-who]").forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.who === prefs.who); });
    document.querySelectorAll(".w-tabs [data-tab]").forEach(function (b) { b.setAttribute("aria-current", b.dataset.tab === prefs.tab ? "page" : "false"); });
    if (!cat) { view.innerHTML = '<p class="w-empty">The streaming catalog hasn\'t been pulled yet.</p>' + (live ? drawLive() : ""); return; }
    var body = query ? drawSearch() : prefs.tab === "top" ? drawTop() : prefs.tab === "movie" ? drawBrowse("m") : prefs.tab === "tv" ? drawBrowse("t") : prefs.tab === "live" ? drawLive()
      : prefs.tab === "rent" ? drawRent() : prefs.tab === "list" ? drawWatchlist() : prefs.tab === "worth" ? drawWorth() : drawStarter();
    view.innerHTML = notice() + body;
    rentBadge();
    var u = document.getElementById("w-updated");
    if (u) u.textContent = "Streaming catalog updated " + new Date(cat.updated + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) + ". " + cat.items.length + " titles.";
  }

  /* ---------------- events ---------------- */
  document.addEventListener("click", function (e) {
    var b = e.target.closest("button");
    if (!b || b.classList.contains("w-open")) { var o = e.target.closest("[data-open]"); if (o) openSheet(o.dataset.open); return; }
    var d = b.dataset;
    if (d.r && d.k) {
      e.stopPropagation();
      var wasOpen = prefs.tab === "starter" && !(mark("david", d.k) && mark("natalie", d.k));
      rate(d.k, d.r, d.who);
      if (wasOpen && mark("david", d.k) && mark("natalie", d.k)) { qDone++; draw(); }
      return;
    }
    if (d.qskip) { qSkip[d.qskip] = 1; draw(); return; }
    if (d.qa && d.qk) {   // the card's quick + / ✕, for whoever is watching
      e.stopPropagation();
      var who = prefs.who === "both" ? ["david", "natalie"] : prefs.who === "family" ? ["kids"] : [prefs.who];
      var on = who.every(function (p) { return (ratings[p] || {})[d.qk] === d.qa; });
      who.forEach(function (p) { if (on || (ratings[p] || {})[d.qk] !== d.qa) rate(d.qk, d.qa, p); });
      window.DSAccount && window.DSAccount.toast(on ? "Undone." : d.qa === "up" ? "Added to the watchlist." : "Passed. It won't come up again.");
      return;
    }
    if (b.hasAttribute("data-close")) { sheet.close(); return; }
    if (d.rater) { prefs.rater = d.rater; }
    else if (d.who) { prefs.who = d.who; scored = {}; }
    else if (d.tab) { prefs.tab = d.tab === "family" ? "top" : d.tab; shown = 30; window.scrollTo(0, 0); }
    else if (d.kind != null) { prefs.kind = d.kind; shown = 30; }
    else if (d.qkind != null) { prefs.qkind = d.qkind; }
    else if (d.mood != null) { prefs.mood = d.mood; shown = 30; }
    else if (d.svc) { var on = chosen(), i = on.indexOf(d.svc); if (i >= 0) on.splice(i, 1); else on.push(d.svc); prefs.svc = on.length ? on : null; shown = 30; }
    else if (d.day != null) { prefs.day = +d.day; }
    else if (b.hasAttribute("data-all")) { prefs.all = !prefs.all; }
    else if (b.hasAttribute("data-more")) { shown += 30; }
    else if (b.hasAttribute("data-morerows")) { moreRows = true; }
    else if (b.hasAttribute("data-signin")) { window.DSAccount && window.DSAccount.openSignIn(); return; }
    else return;
    if (d.tab && query) { query = ""; if (qBox) qBox.value = ""; }
    savePrefs(); draw();
  });
  document.addEventListener("keydown", function (e) {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches && e.target.matches("[data-open]")) { e.preventDefault(); openSheet(e.target.dataset.open); }
  });
  var qTimer = 0, qBox = document.getElementById("w-q");
  if (qBox) {
    qBox.addEventListener("input", function () {
      clearTimeout(qTimer);
      qTimer = setTimeout(function () { query = qBox.value.trim().length >= 2 ? qBox.value.trim() : ""; draw(); }, 180);
    });
    qBox.addEventListener("keydown", function (e) { if (e.key === "Escape") { qBox.value = ""; query = ""; draw(); } });
  }
  document.addEventListener("change", function (e) {
    var f = e.target.dataset && e.target.dataset.f; if (!f) return;
    prefs[f] = e.target.type === "checkbox" ? e.target.checked : (f === "maxMin" || f === "minRT" || f === "minIM") ? +e.target.value : e.target.value;
    shown = 30; savePrefs(); draw();
  });
  window.addEventListener("dsolar:auth", function () { loadRatings().then(function () { rescore(); draw(); }); });

  // the site's navigation bar is sticky too: park ours just under it
  function placeSticky() {
    var nav = document.querySelector("[data-ds-navigation]"), bar = document.querySelector(".w-sticky");
    if (!nav || !bar) return;
    var cs = getComputedStyle(nav), stuck = cs.position === "sticky" || cs.position === "fixed";
    bar.style.top = (stuck ? nav.getBoundingClientRect().height : 0) + "px";
  }
  window.addEventListener("resize", placeSticky);
  setTimeout(placeSticky, 300); setTimeout(placeSticky, 1500);

  /* ---------------- start ---------------- */
  // each title's overview and backdrop come second (data/catalog-text.json, a third of the catalog's weight): the picks
  // draw from the scores alone, then the featured cards and sheets fill in their words and art
  function addText(tx) {
    if (!tx || !cat) return;
    cat.items.forEach(function (it) { var x = tx[it.k]; if (x) { if (x[0] && !it.o) it.o = x[0]; if (x[1] && !it.bd) it.bd = x[1]; } });
    Object.keys(liveByKey).forEach(function (k) { var l = liveByKey[k], tw = l.twin && byKey[l.twin]; if (tw) { if (tw.o && !l.o) l.o = tw.o; if (tw.bd && !l.bd) l.bd = tw.bd; } });
  }
  Promise.all([getJSON("data/catalog.json"), getJSON("data/live.json"), getJSON("data/taste.json")]).then(function (r) {
    cat = r[0]; live = r[1]; taste = r[2];
    index(); rescore(); draw();
    var text = getJSON("data/catalog-text.json");
    return Promise.all([loadRatings(), text]).then(function (x) { addText(x[1]); rescore(); draw(); });
  });
})();
