/* One light or dark choice for the whole site.

   Two parts of the site grew two ways of going dark. Draft Lab and Pools have a Dark button: it keeps the choice in
   this browser ("fk-lab:theme") and sets data-theme="dark" on the page. The hubs, the home page and the player cards
   follow the device instead, with @media (prefers-color-scheme: dark) rules. So someone could pick Dark in Draft Lab
   and get light hubs, or have a dark phone and get a light Draft Lab.

   This file makes them agree. The choice, if one was made, wins everywhere; with no choice, every page follows the
   device. It does that without a second copy of anyone's dark styles:
     - data-theme="dark" is set whenever the page should be dark (a choice, or the device), for the pages styled by it;
     - every prefers-color-scheme rule in the page's own stylesheets is pointed at the choice instead of the device
       (its media text is rewritten to something always true or always false), for the pages styled by those.
   Load it in <head> after the stylesheets, as a plain script (not deferred), so the page first paints in the right
   theme. window.DSTheme: get() "dark" or "light", choice() "dark", "light" or "" (follow the device), set(t), toggle(). */
(function () {
  "use strict";
  if (window.DSTheme) return;
  var KEY = "fk-lab:theme", root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  function choice() { try { var t = localStorage.getItem(KEY); t = t && t.replace(/"/g, ""); return t === "dark" || t === "light" ? t : ""; } catch (e) { return ""; } }
  function get() { return choice() || (mq && mq.matches ? "dark" : "light"); }

  var DARK = /\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi, LIGHT = /\(\s*prefers-color-scheme\s*:\s*light\s*\)/gi;
  var YES = "(min-width:0px)", NO = "(max-width:0px)";
  var orig = typeof WeakMap === "function" ? new WeakMap() : null;
  function point(rules, c) {
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      if (r.media && r.cssRules) {
        var was = orig && orig.get(r);
        if (was == null) { was = r.media.mediaText; if (!/prefers-color-scheme/i.test(was)) was = ""; if (orig) orig.set(r, was); }
        if (was) { var next = c ? was.replace(DARK, c === "dark" ? YES : NO).replace(LIGHT, c === "light" ? YES : NO) : was; if (r.media.mediaText !== next) r.media.mediaText = next; }
      }
      if (r.cssRules && r.cssRules.length) point(r.cssRules, c);
    }
  }
  function sync() {
    var c = choice();
    if (get() === "dark") root.dataset.theme = "dark"; else delete root.dataset.theme;
    for (var i = 0; i < document.styleSheets.length; i++) {
      var rules = null;
      try { rules = document.styleSheets[i].cssRules; } catch (e) { /* another site's stylesheet (fonts): not ours to read */ }
      if (rules) point(rules, c);
    }
  }
  function set(t) {
    try { if (t === "dark" || t === "light") localStorage.setItem(KEY, JSON.stringify(t)); else localStorage.removeItem(KEY); } catch (e) { /* private mode: it holds for this page */ }
    sync();
    try { window.dispatchEvent(new CustomEvent("dsolar:theme", { detail: get() })); } catch (e) { /* old browser */ }
  }
  window.DSTheme = { get: get, choice: choice, set: set, sync: sync, toggle: function () { set(get() === "dark" ? "light" : "dark"); return get(); } };

  sync();
  // stylesheets that arrive later (a page that adds its own) get the same treatment
  document.addEventListener("DOMContentLoaded", sync);
  window.addEventListener("load", sync);
  if (window.MutationObserver && document.head) new MutationObserver(function (list) {
    list.forEach(function (m) { Array.prototype.forEach.call(m.addedNodes, function (n) { if (n.tagName === "STYLE") sync(); else if (n.tagName === "LINK") n.addEventListener("load", sync); }); });
  }).observe(document.head, { childList: true });
  // the device changes (sunset), or the choice changes in another tab
  if (mq) { var on = function () { sync(); }; if (mq.addEventListener) mq.addEventListener("change", on); else if (mq.addListener) mq.addListener(on); }
  window.addEventListener("storage", function (e) { if (e.key === KEY) sync(); });
})();
