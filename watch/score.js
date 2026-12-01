/* What to Watch: the taste model. Plain functions, no page code, so it can be tested in Node (tests/watch.test.js).

   Each person's ratings ({key: "love" | "like" | "meh" | "no" | "up" | "down" | "skip"}) become a profile: a weight for every
   genre, keyword, director/creator, cast member and language in what they rated. A title's match for that person is
   how well its features line up with that profile, plus a boost when TMDB lists it as "recommended" next to something
   they loved, plus a little for being well rated by everyone. 0-100, where 50 is "no idea".
   Together = the average, docked for disagreement, so a pick you'd both like beats one only one of you would love. */
(function (root) {
  "use strict";
  var VAL = { love: 2, like: 1, meh: -0.5, no: -1.6, hate: -2.4, seen: 0, up: 0.8, down: -1.1, skip: 0 };
  var SEEN = { love: 1, like: 1, meh: 1, no: 1, hate: 1, seen: 1 };
  var SPREAD = 3.2;

  // how rare each feature is across the catalog: "Comedy" says little, a director or a niche keyword says a lot
  var DF = null, NN = 1;
  function setCatalog(items) {
    DF = {}; NN = items.length || 1;
    items.forEach(function (it) { rawFeats(it).forEach(function (p) { DF[p[0]] = (DF[p[0]] || 0) + 1; }); });
  }
  function rarity(f) {
    if (!DF) return 1;
    return Math.min(2.4, Math.max(0.35, Math.log(NN / ((DF[f] || 0) + 1)) / 2));
  }
  function feats(it) {
    return rawFeats(it).map(function (p) { return [p[0], p[1] * rarity(p[0])]; });
  }
  function rawFeats(it) {
    var f = [];
    (it.g || []).forEach(function (x) { f.push(["g:" + x, 1]); });
    (it.kw || []).forEach(function (x) { f.push(["kw:" + x, 0.55]); });
    (it.cr || []).forEach(function (x) { f.push(["cr:" + x, 1.6]); });
    (it.wr || []).forEach(function (x) { if ((it.cr || []).indexOf(x) < 0) f.push(["wr:" + x, 0.9]); });
    (it.ca || []).forEach(function (x, i) { f.push(["ca:" + x, i < 3 ? 0.7 : 0.4]); });
    if (it.lang && it.lang !== "en") f.push(["lang:" + it.lang, 0.6]);
    f.push(["type:" + String(it.k || "m").charAt(0), 0.35]);
    return f;
  }

  // a profile: {w: {feature: weight}, loved: {key: value}, n: how many real ratings}
  // extra (optional, from watch/data/taste.json): {creators: {name: w}, keywords: {name: w}, quality: 1}
  function profile(ratings, byKey, extra) {
    var S = {}, N = {}, rated = {}, n = 0;
    Object.keys(ratings || {}).forEach(function (k) {
      var v = VAL[ratings[k]]; if (!v) return;
      var it = byKey[k]; if (!it) return;
      n++; rated[k] = v;
      feats(it).forEach(function (p) { S[p[0]] = (S[p[0]] || 0) + v * p[1]; N[p[0]] = (N[p[0]] || 0) + p[1]; });
    });
    var w = {};
    Object.keys(S).forEach(function (f) { w[f] = S[f] / (N[f] + 1.5); });   // shrunk toward 0 until it's seen a few times
    extra = extra || {};
    Object.keys(extra.creators || {}).forEach(function (c) { w["cr:" + c] = (w["cr:" + c] || 0) + extra.creators[c]; });
    Object.keys(extra.keywords || {}).forEach(function (k) { w["kw:" + k] = (w["kw:" + k] || 0) + extra.keywords[k] / 0.55; });
    Object.keys(extra.writers || {}).forEach(function (c) { w["wr:" + c] = (w["wr:" + c] || 0) + extra.writers[c]; });
    Object.keys(extra.cast || {}).forEach(function (c) { w["ca:" + c] = (w["ca:" + c] || 0) + extra.cast[c]; });
    Object.keys(extra.genres || {}).forEach(function (g) { w["g:" + g] = (w["g:" + g] || 0) + extra.genres[g]; });
    return { w: w, rated: rated, n: n, q: extra.quality || 1, bb: extra.blockbuster || 0, fl: extra.femaleLead || 0, fd: extra.femaleDirector || 0, lift: extra.lift || 0, proc: extra.procedural || 0, netcom: extra.networkComedy || 0, brit: extra.britishComedy || 0, anim: extra.adultAnimation || 0, long: extra.longRunner || 0 };
  }

  // a big, much-watched movie with decent reviews (0 to 1): for someone who wants to see the noteworthy blockbusters
  function blockbuster(it) {
    if (String(it.k || "").charAt(0) !== "m") return 0;
    var pop = it.iv ? Math.min(1, it.iv / 350000) : Math.min(1, (it.vc || 0) / 12000);
    var r = it.im || it.va || 0, good = (r >= 7 || (it.rt || 0) >= 75) ? 1 : r >= 6.5 ? 0.4 : 0;
    return pop * good;
  }
  // how well rated it is, from what's known: TMDB users, IMDb users, and critics (Rotten Tomatoes, Metacritic) counted extra
  // IMDb ratings for Indian, Pakistani and Turkish titles run very high from home-country voting, so don't trust them
  var INFLATED = /^(hi|ta|te|ml|kn|bn|mr|pa|ur|gu|tr)$/;
  function imdbOk(it) { return !INFLATED.test(it.lang || ""); }
  function quality(it) {
    var parts = [], w = [];
    var tm = Math.min(1, (it.vc || 0) / 1500);
    if (tm && imdbOk(it)) { parts.push(((it.va || 6.5) - 6.6) / 1.2 * tm); w.push(0.6); }
    if (it.im && imdbOk(it)) { var iv = Math.min(1, (it.iv || 0) / 25000); parts.push((it.im - 6.6) / 1.1 * iv); w.push(1); }
    if (it.rt != null) { parts.push((it.rt - 72) / 22); w.push(1.3); }
    if (it.mc != null) { parts.push((it.mc - 62) / 15); w.push(0.9); }
    if (!parts.length) return 0;
    var s = 0, ws = 0;
    parts.forEach(function (p, i) { s += p * w[i]; ws += w[i]; });
    return Math.max(-2.5, Math.min(2.5, s / ws));
  }

  // critics' consensus and the canon, on top of the blend: a clear Rotten Tomatoes verdict either way, and the
  // all-time greats (top rated by hundreds of thousands on IMDb) get pulled up
  function consensus(it) {
    var x = imdbOk(it) ? 0 : -1.5, rt = it.rt;   // regional titles: their scores are least reliable
    if (rt != null) x += rt >= 95 ? 0.9 : rt >= 90 ? 0.6 : rt >= 85 ? 0.3 : rt < 40 ? -1.6 : rt < 60 ? -0.9 : rt < 70 ? -0.3 : 0;
    if (it.mc != null) x += it.mc >= 85 ? 0.4 : it.mc < 45 ? -0.5 : 0;
    var iv = imdbOk(it) ? it.iv || 0 : 0, im = it.im || 0;
    if (iv >= 150000 && im >= 8.5) x += 0.9; else if (iv >= 100000 && im >= 8.2) x += 0.5;
    if (iv >= 20000 && im && im < 6) x -= 0.6;
    return x;
  }

  // a network procedural: a broadcast-network show built on the case of the week (cops, doctors, lawyers)
  var BROADCAST = /^(CBS|NBC|ABC|FOX|The CW|UPN|The WB|USA Network|TNT|A&E)$/;
  var CASEY = /procedural|police|detective|medical drama|hospital|doctor|fbi|lawyer|legal drama|courtroom|crime investigation|forensic|navy|homicide/i;
  function procedural(it) {
    if (String(it.k || "").charAt(0) !== "t" || !BROADCAST.test(it.net || "")) return false;
    if ((it.g || []).indexOf("Comedy") >= 0) return false;
    var g = it.g || [], seasons = parseInt(it.len, 10) || 0;
    return g.indexOf("Crime") >= 0 || g.indexOf("Mystery") >= 0 || (it.kw || []).some(function (k) { return CASEY.test(k); }) ||
      (g.indexOf("Drama") >= 0 && seasons >= 5);
  }
  // a British comedy series (by the channel it airs on)
  function britCom(it) {
    return String(it.k || "").charAt(0) === "t" && /^(BBC|Channel 4|E4|ITV|Sky|Dave|Channel 5|UKTV)/.test(it.net || "") && (it.g || []).indexOf("Comedy") >= 0;
  }
  // a long-running series (soapier, more filler): how many seasons past six
  function longRun(it) { if (String(it.k || "").charAt(0) !== "t") return 0; var n = parseInt(it.len, 10) || 0; return n >= 9 ? 1 : n >= 7 ? 0.5 : 0; }
  // animation made for grown-ups (not tagged Family or Kids)
  function adultAnim(it) { var g = it.g || []; return g.indexOf("Animation") >= 0 && g.indexOf("Family") < 0 && g.indexOf("Kids") < 0; }
  // a broadcast-network sitcom: fine, but "too network" for them
  function netComedy(it) {
    return String(it.k || "").charAt(0) === "t" && /^(CBS|NBC|ABC|FOX|The CW)$/.test(it.net || "") && (it.g || []).indexOf("Comedy") >= 0 && (it.g || []).indexOf("Animation") < 0;
  }

  // {pct, why}  why: the strongest reason, for the card
  function match(it, prof, byKey) {
    var fs = feats(it), sum = 0, wsum = 0, best = null;
    fs.forEach(function (p) {
      var w = prof.w[p[0]]; wsum += p[1];
      if (w == null) return;
      var c = w * p[1]; sum += c;
      if (c > 0 && (!best || c > best.c) && p[0].indexOf("type:") !== 0) best = { c: c, f: p[0] };
    });
    var content = wsum ? sum / Math.sqrt(wsum) : 0;
    // TMDB's recommendation links, either way round, to things they rated
    var link = 0, linkBest = null;
    (it.r || []).forEach(function (k) { var v = prof.rated[k]; if (v) { link += v; if (v > 0 && (!linkBest || v > linkBest.v)) linkBest = { v: v, k: k }; } });
    Object.keys(prof.rated).forEach(function (k) {
      var o = byKey[k]; if (!o || !o.r || o.r.indexOf(it.k) < 0) return;
      var v = prof.rated[k]; link += v * 0.8; if (v > 0 && (!linkBest || v > linkBest.v)) linkBest = { v: v, k: k };
    });
    var confidence = Math.min(1, prof.n / 25);
    var raw = content * 1.15 + Math.max(-2.5, Math.min(3, link * 0.45)) + quality(it) * 0.9 * (prof.q || 1) + consensus(it) +
      (prof.bb ? prof.bb * blockbuster(it) : 0) + (it.fl ? prof.fl : 0) + (it.fd ? prof.fd : 0) + prof.lift + (prof.proc && procedural(it) ? prof.proc : 0) + (prof.netcom && netComedy(it) ? prof.netcom : 0) + (prof.brit && britCom(it) ? prof.brit : 0) + (prof.anim && adultAnim(it) ? prof.anim : 0) + (prof.long ? prof.long * longRun(it) : 0);
    var pct = Math.round(50 + 47 * Math.tanh((raw - 1.2) / SPREAD));
    var why = "";
    if (linkBest && byKey[linkBest.k]) why = (linkBest.v >= 2 ? "because you loved " : "because you liked ") + byKey[linkBest.k].t;
    else if (best && /^(kw|g|lang):/.test(best.f)) {
      // a lone theme or genre reads oddly ("Hotel"), so lean on the reviews instead
      why = (it.rt || 0) >= 90 ? "critics love it" : (it.im || 0) >= 8.3 && (it.iv || 0) >= 50000 ? "one of IMDb's highest rated" : "";
    }
    else if (best) why = best.f.replace(/^(cr|wr|ca):/, function (m, t) { return { cr: "from ", wr: "written by ", ca: "with " }[t]; });
    return { pct: pct, why: why, raw: raw };
  }

  function together(d, n) {
    return Math.round((d + n) / 2 - 0.3 * Math.abs(d - n));
  }

  // "Leans David", "David's pick", or ""
  function lean(d, n, names) {
    var gap = d - n, who = gap > 0 ? names[0] : names[1], a = Math.abs(gap);
    if (a >= 25) return who + "'s pick";
    if (a >= 12) return "Leans " + who;
    return "";
  }

  var api = { setCatalog: setCatalog, spread: function (x) { SPREAD = x; }, VAL: VAL, SEEN: SEEN, feats: feats, profile: profile, match: match, together: together, lean: lean, quality: quality };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.WatchScore = api;
})(this);
