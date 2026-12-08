/* Line maker on phones: the two team cards become tabs (one card at a time instead of a long scroll), and your line
   stays pinned at the bottom while you work through the cards. Works on every sport's Line maker, which all share the
   .sm-cards / .sm-card / .sm-res markup. The page re-renders on every change, so this re-applies after each render. */
(function () {
  var mq = window.matchMedia("(max-width: 640px)"), side = 0, io = null, queued = false;
  function apply() {
    queued = false;
    var cards = document.querySelector(".sm-cards"), bar = document.querySelector(".sm-lmbar");
    if (!cards || !mq.matches) { if (bar) bar.remove(); document.querySelectorAll(".sm-ctabs").forEach(function (t) { t.remove(); }); if (cards) cards.classList.remove("sm-tabbed"); return; }
    var list = cards.querySelectorAll(":scope > .sm-card");
    if (list.length === 2 && !cards.previousElementSibling?.classList.contains("sm-ctabs")) {
      var tabs = document.createElement("div"); tabs.className = "sm-ctabs"; tabs.setAttribute("role", "tablist");
      list.forEach(function (c, i) {
        var hero = document.querySelectorAll(".sm-team .sm-tn b")[i], name = hero || c.querySelector("header b"), sum = c.querySelector("header .sm-sum"), btn = document.createElement("button");
        btn.type = "button"; btn.setAttribute("role", "tab"); btn.dataset.side = i; btn.style.setProperty("--tc", c.style.getPropertyValue("--tc"));
        btn.innerHTML = "<span>" + (name ? name.textContent : i ? "Home" : "Away") + "</span>" + (sum ? "<b>" + sum.textContent + "</b>" : "");
        tabs.appendChild(btn);
      });
      tabs.addEventListener("click", function (e) { var b = e.target.closest("[data-side]"); if (!b) return; side = +b.dataset.side; mark(); });
      cards.parentNode.insertBefore(tabs, cards); cards.classList.add("sm-tabbed");
    }
    mark();
    var res = document.querySelector(".sm-res b");
    if (!res) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement("button"); bar.type = "button"; bar.className = "sm-lmbar";
      bar.addEventListener("click", function () { var h = document.querySelector(".sm-hero"); if (h) h.scrollIntoView({ behavior: "smooth", block: "start" }); });
      document.body.appendChild(bar);
    }
    var mk = document.querySelector(".sm-mk");
    bar.innerHTML = "<small>Your line</small><b>" + res.textContent + "</b>" + (mk ? "<span>" + mk.textContent.replace(/\s+/g, " ").trim() + "</span>" : "");
    if (io) io.disconnect();
    io = new IntersectionObserver(function (es) { bar.classList.toggle("on", !es[0].isIntersecting); }, { rootMargin: "-80px 0px 0px 0px" }); // the site header covers the top 60px or so
    io.observe(document.querySelector(".sm-res"));
  }
  function mark() {
    var cards = document.querySelector(".sm-cards.sm-tabbed"); if (!cards) return;
    cards.querySelectorAll(":scope > .sm-card").forEach(function (c, i) { c.classList.toggle("sm-hide", i !== side); });
    document.querySelectorAll(".sm-ctabs [data-side]").forEach(function (b) { b.setAttribute("aria-selected", +b.dataset.side === side ? "true" : "false"); });
  }
  function queue() { if (!queued) { queued = true; requestAnimationFrame(apply); } }
  new MutationObserver(function (ms) {
    for (var i = 0; i < ms.length; i++) { var t = ms[i].target; if (!(t.closest && t.closest(".sm-lmbar, .sm-ctabs"))) { queue(); return; } }
  }).observe(document.documentElement, { childList: true, subtree: true });
  if (mq.addEventListener) mq.addEventListener("change", queue);
  window.addEventListener("hashchange", function () { side = 0; });
  queue();
})();

/* Share your line: a "Share" button on every Line maker copies a link that carries the matchup (and total) from the
   address plus your settings for just these two teams (ratings, who plays, adjustments, home edge). Opening the link
   loads those settings for the two teams, replacing whatever you had for them, then tidies the address. */
(function () {
  var KEYS = { nfl: "nflhub.spreads.v1", nba: "nbahub.spreads.v1", nhl: "nhl.spreads.v1", mlb: "mlbhub.spreads.v1", cfb: "cfb.spreads.v1", cbb: "cbb.spreads.v1" };
  var sport = (location.pathname.match(/\/(nfl|nba|nhl|mlb|cfb|cbb)\//) || [])[1], KEY = KEYS[sport];
  if (!KEY) return;
  var GLOBAL = { sit: 1 };   // situation toggles aren't per team: they travel whole
  var b64 = function (s) { return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
  var unb64 = function (s) { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return decodeURIComponent(escape(atob(s))); };
  function readState() { try { return JSON.parse(localStorage.getItem(KEY) || "null") || {}; } catch (e) { return {}; } }
  function pair() { return Array.prototype.map.call(document.querySelectorAll(".sm-team"), function (t) { return t.dataset.code; }).filter(Boolean).slice(0, 2); }
  function pack() {
    var s = readState(), p = pair(), out = {};
    Object.keys(s).forEach(function (f) {
      var v = s[f]; if (!v || typeof v !== "object") return;
      if (GLOBAL[f]) { if (Object.keys(v).length) out[f] = v; return; }
      p.forEach(function (c) { if (c in v) { (out[f] = out[f] || {})[c] = v[c]; } });
    });
    return out;
  }
  function link() {
    var h = location.hash.replace(/([?&])my=[^&]*&?/, "$1").replace(/[?&]$/, ""), q = pack(), p = pair();
    if (!/[?&]a=/.test(h) && p.length === 2) h += (h.indexOf("?") >= 0 ? "&" : "?") + "a=" + encodeURIComponent(p[0]) + "&h=" + encodeURIComponent(p[1]);
    if (Object.keys(q).length) h += (h.indexOf("?") >= 0 ? "&" : "?") + "my=" + b64(JSON.stringify(q));
    return location.origin + location.pathname + h;
  }
  function toast(msg) {
    var t = document.createElement("div"); t.className = "sm-toast"; t.textContent = msg; document.body.appendChild(t);
    setTimeout(function () { t.classList.add("on"); }, 10); setTimeout(function () { t.classList.remove("on"); setTimeout(function () { t.remove(); }, 300); }, 2800);
  }
  // opening a shared link
  function take() {
    var m = location.hash.match(/[?&]my=([^&]+)/); if (!m) return;
    var got; try { got = JSON.parse(unb64(m[1])); } catch (e) { got = null; }
    var am = location.hash.match(/[?&]a=([^&]+)/), hm = location.hash.match(/[?&]h=([^&]+)/);
    if (got && am && hm) {
      var p = [decodeURIComponent(am[1]), decodeURIComponent(hm[1])], s = readState();
      Object.keys(s).forEach(function (f) { var v = s[f]; if (v && typeof v === "object" && !GLOBAL[f]) p.forEach(function (c) { delete v[c]; }); });
      Object.keys(got).forEach(function (f) { var v = got[f]; if (!v || typeof v !== "object") return; s[f] = s[f] || {}; Object.keys(v).forEach(function (k) { s[f][k] = v[k]; }); });
      try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* private mode */ }
      setTimeout(function () { toast("Showing a shared line"); }, 400);
    }
    location.replace(location.pathname + location.hash.replace(/([?&])my=[^&]*&?/, "$1").replace(/[?&]$/, ""));
  }
  take(); window.addEventListener("hashchange", take);
  // the button, put back after every render
  function addBtn() {
    var mid = document.querySelector(".sm-ctl"); if (!mid || mid.querySelector(".sm-share")) return;
    var b = document.createElement("button"); b.type = "button"; b.className = "sm-share"; b.textContent = "Share";
    b.addEventListener("click", function () {
      var u = link(), title = (document.querySelector(".sm-res b") || {}).textContent || "My line";
      if (navigator.share && window.matchMedia("(max-width: 640px)").matches) { navigator.share({ title: title, url: u }).catch(function () {}); return; }
      (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(function () { toast("Link copied: " + title); }, function () { window.prompt("Copy this link", u); });
    });
    mid.appendChild(b);
  }
  var q = false;
  new MutationObserver(function () { if (!q) { q = true; requestAnimationFrame(function () { q = false; addBtn(); }); } }).observe(document.documentElement, { childList: true, subtree: true });
})();
