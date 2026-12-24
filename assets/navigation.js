/* One navigation for the whole site. Project links come from assets/projects.js. */
/* Site health: a page's uncaught errors go to the site's database (tools/site_health.sql site_error), so a broken page
   shows up in the morning digest instead of waiting for someone to mention it. The page's path only (no query string:
   invite codes live there), the message, the file and line, and the browser. Five a page at most; none from localhost. */
(function () {
  "use strict";
  var URL_ = "https://baxrczyufqbzrogftmyn.supabase.co", KEY = "sb_publishable_brDXGevzcoI7mBaPO7Plow_yaUy4gk4", sent = 0;
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || !window.fetch) return;
  function send(o) {
    if (sent >= 5) return;
    sent++;
    var p = { page: location.pathname + (location.hash ? location.hash.split("/")[0].slice(0, 40) : ""), msg: String(o.msg || "").slice(0, 400), src: o.src ? String(o.src).split("?")[0] : null, line: o.line || null, stack: o.stack ? String(o.stack).slice(0, 2000) : null, ua: navigator.userAgent };
    try { fetch(URL_ + "/rest/v1/rpc/site_error", { method: "POST", keepalive: true, headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify({ p: p }) }).catch(function () {}); } catch (e) { /* never break the page over this */ }
  }
  window.addEventListener("error", function (e) {
    // a missing image or script has no message; another site's script hides its details ("Script error.")
    if (!e.message || /^Script error\.?$/.test(e.message)) return;
    send({ msg: e.message, src: e.filename, line: e.lineno, stack: e.error && e.error.stack });
  });
  window.addEventListener("unhandledrejection", function (e) {
    var r = e.reason, m = r && (r.message || String(r));
    // a dropped connection isn't a bug
    if (!m || /Failed to fetch|NetworkError|Load failed|aborted|network connection was lost/i.test(m)) return;
    send({ msg: "Unhandled: " + m, stack: r && r.stack });
  });
})();
/* The site's one header, shared by every page: David Solar, the Hubs / Draft Lab / Pools switch, and one More menu
   for everything else (games, kids, league pages, writing). Draft Lab and Pools draw their own masthead with the same
   switch; the More menu is added to it here, so it's the same menu on every page. */
(function () {
  "use strict";
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var chevron = '<svg class="ds-more-chev" viewBox="0 0 12 8" width="10" height="7" aria-hidden="true"><path d="m1 1 5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>';
  var lines = '<svg class="ds-more-ic" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
  function visibleProjects() {
    var shown = false;
    try { shown = sessionStorage.getItem("dsolar-hidden-apps") === "shown"; } catch (e) { /* private mode */ }
    return (window.PROJECTS || []).filter(function (p) { return !p.members && (!p.hidden || shown) && (p.status !== "building" || (p.hidden && shown)); });
  }
  var NS = {
    switcher: function (root, prod) {
      var a = function (id, label, url) { return '<a href="' + esc(root + url) + '"' + (prod === id ? ' aria-current="page"' : '') + '>' + label + '</a>'; };
      return '<nav class="ds-prod" aria-label="Hubs, Draft Lab or Pools">' + a("hubs", "Hubs", "simulations/") + a("lab", "Draft Lab", "fantasy/") + a("pools", "Pools", "pools/") + '</nav>';
    },
    more: function (root, visible, kind, theme) {
      visible = visible || visibleProjects();
      var here = location.pathname.replace(/index\.html$/, "");
      var link = function (p) {
        var href = p.external ? p.url : root + p.url;
        return '<a class="ds-menu-link" href="' + esc(href) + '"' + (href === here ? ' aria-current="page"' : '') + '><span>' + esc(p.title) + '</span>' + (p.line ? '<small>' + esc(p.line) + '</small>' : '') + '</a>';
      };
      var group = function (title, list, cls) {
        return list.length ? '<div class="ds-menu-group' + (cls ? " " + cls : "") + '"><p class="ds-menu-label">' + esc(title) + '</p>' + list.map(link).join("") + '</div>' : "";
      };
      var games = visible.filter(function (p) { return p.type === "Games" && !p.section && p.url !== "pickem/"; });
      var leagues = visible.filter(function (p) { return p.type === "Fantasy Leagues" && p.url !== "fantasy/" && p.section !== "off"; });
      var office = visible.filter(function (p) { return p.type === "Simulations" && !p.hub && p.section !== "off"; });
      var body = group("Daily games", games.filter(function (p) { return p.daily; }))
        + group("More games", games.filter(function (p) { return !p.daily; }))
        + group("League pages", leagues)
        + group("Front office", office)
        + group("Around the site", [
          { title: "Kids", line: "Games made with my daughters", url: "kids/" },
          { title: "Writing", line: "ESPN Chalk columns, 2014-16", url: "#writing" },
          { title: "Status", line: "When each feed last updated", url: "status/" }
        ]);
      return '<div class="ds-more' + (kind ? " ds-more-on" : "") + '"><button class="ds-more-btn" type="button" aria-label="More" aria-expanded="false" aria-controls="ds-menu-more">' + lines + '<span>More</span>' + chevron + '</button>'
        + '<div class="ds-dropdown ds-dropdown-more" id="ds-menu-more" hidden>' + body + '<a class="ds-view-all" href="' + esc(root + "#projects") + '">Every project <span aria-hidden="true">→</span></a>'
        // on narrow phones the bar has no room for the light/dark button, so it moves in here
        + (theme && window.DSTheme ? '<button class="ds-more-theme" type="button" data-ds-theme-row>' + (window.DSTheme.get() === "dark" ? "Light mode" : "Dark mode") + '</button>' : '')
        + '</div></div>';
    }
  };
  window.DSNav = NS;
  function close(except) {
    document.querySelectorAll(".ds-more-btn[aria-expanded=true]").forEach(function (b) {
      if (b === except) return;
      b.setAttribute("aria-expanded", "false");
      var m = b.parentNode.querySelector(".ds-dropdown-more"); if (m) m.hidden = true;
    });
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".ds-more-btn");
    if (b) {
      var open = b.getAttribute("aria-expanded") !== "true";
      close(b);
      b.setAttribute("aria-expanded", String(open));
      var m = b.parentNode.querySelector(".ds-dropdown-more");
      if (m) { m.hidden = !open; m.style.top = open && matchMedia("(max-width: 719px)").matches ? Math.round(b.getBoundingClientRect().bottom + 10) + "px" : ""; }
      return;
    }
    if (!(e.target.closest && e.target.closest(".ds-dropdown-more")) || e.target.closest("a")) close();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    var open = document.querySelector(".ds-more-btn[aria-expanded=true]");
    if (open) { close(); open.focus(); }
  });
  document.addEventListener("focusout", function (e) {
    var wrap = e.target.closest && e.target.closest(".ds-more");
    if (wrap && (!e.relatedTarget || !wrap.contains(e.relatedTarget))) close();
  });
})();
(function () {
  "use strict";
  var script = document.currentScript;
  var root = new URL("../", script.src).pathname;
  var bar = document.querySelector("[data-ds-navigation]");
  if (!bar) return;
  // Draft Lab (fantasy/, fantasy-kit/) has its own header, with a small link home and the account button in it
  // (fantasy-kit/ui.js shell, fantasy/hub.js): no site bar there, just the site's account, drawn into that header's
  // #ds-account slot whenever the header renders an empty one
  if (bar.hasAttribute("data-ds-own")) {
    document.documentElement.style.setProperty("--ds-navigation-height", "0px");
    document.body.classList.add("ds-own-header");
    var ownRoot = new URL("../", script.src).pathname;
    var own = function () {
      var slot = document.getElementById("ds-account");
      // the site's More menu, beside the account (once per masthead: Draft Lab redraws its header)
      var who = slot && slot.parentNode;
      if (who && !who.querySelector(".ds-more")) slot.insertAdjacentHTML("beforebegin", window.DSNav.more(ownRoot));
      if (slot && !slot.firstElementChild) window.dispatchEvent(new Event("dsolar:nav-render"));
    };
    var queued = false;
    new MutationObserver(function () { if (queued) return; queued = true; requestAnimationFrame(function () { queued = false; if (window.document) own(); }); }).observe(document.body, { childList: true, subtree: true });
    if (!window.DSAccount && !document.querySelector('script[src*="assets/account.js"]')) {
      var a0 = document.createElement("script"); a0.src = new URL("../", script.src).pathname + "assets/account.js?v=20261129sy"; a0.defer = true;
      a0.onload = own; document.head.appendChild(a0);
    }
    own();
    return;
  }
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var at = function (path) { return root + path; };
  var path = location.pathname.slice(root.length).replace(/index\.html$/, "").replace(/\/$/, "");
  var folder = path.split("/")[0];
  var all = window.PROJECTS || [];
  var project = all.find(function (p) { return !p.external && p.url.replace(/\/$/, "") === folder; });
  // (My teams and Tonight sit above the hubs' sport bar, so they count as the hubs too)
  var sportHub = (project && project.hub) || folder === "draft" || folder === "my-teams" || folder === "tonight";
  // the NFL pick'em is part of Pools: its bar has Pools on, and Pools' own sections
  var poolsPage = folder === "pickem" || folder === "pools";
  // Which of the three products this page belongs to: the switch shows it filled in
  var prod = poolsPage ? "pools"
    : sportHub || folder === "simulations" || (project && project.type === "Simulations") ? "hubs"
    : folder === "fantasy" || folder === "fantasy-kit" || folder === "hardcap" ? "lab" : "";
  // everything else on the site (games, kids, league pages, writing) sits in one More menu, the same on every page
  var kind = prod ? "" : folder === "games" || (project && project.type === "Games" && !project.section) ? "games"
    : folder === "kids" || (project && project.section === "kids") ? "kids"
    : project && project.type === "Fantasy Leagues" ? "leagues" : "";
  var BACK = { games: ["Games", "games/"], kids: ["Kids", "kids/"] };
  document.body.classList.add("ds-page-" + (folder.replace(/[^a-z0-9-]/gi, "") || "home"));
  bar.classList.add("ds-navigation");
  bar.dataset.layout = !path || folder === "kids" || folder === "games" || folder === "simulations" || path === "404.html" ? "hub" : "app";
  bar.dataset.enhanced = "true";
  if (prod === "pools") bar.setAttribute("data-prod", "pools");

  function unlocked() {
    try { return sessionStorage.getItem("dsolar-hidden-apps") === "shown"; } catch (e) { return false; }
  }
  function render() {
    var visible = all.filter(function (p) { return !p.members && (!p.hidden || unlocked()) && (p.status !== "building" || (p.hidden && unlocked())); });
    var back = kind && BACK[kind];
    bar.innerHTML = '<div class="ds-nav-inner"><a class="ds-brand" href="' + esc(root) + '" aria-label="David Solar, home"' + (!path ? ' aria-current="page"' : '') + '><img src="' + esc(at("assets/nav-mark.svg")) + '" alt="" width="42" height="42"><span>David Solar</span></a>'
      + DSNav.switcher(root, prod)
      // Pools pages carry Pools' own sections (as the pool pages' masthead does)
      + (prod === "pools" ? '<nav class="ds-poolnav" aria-label="Sections"><a href="' + esc(at("pools/")) + '"' + (folder === "pools" && path !== "pools/bowl-season" ? ' aria-current="page"' : '') + '>All pools</a><a href="' + esc(at("pickem/")) + '"' + (folder === "pickem" ? ' aria-current="page"' : '') + '>NFL pick\'em</a><a href="' + esc(at("pools/wins/")) + '">Wins pools</a><a href="' + esc(at("pools/bowl-season/")) + '"' + (path === "pools/bowl-season" ? ' aria-current="page"' : '') + '>Bowl season</a></nav>'
        // a game or league page: a small way back to its shelf
        : back ? '<a class="ds-parent" href="' + esc(at(back[1])) + '"><span aria-hidden="true">←</span> ' + esc(back[0]) + '</a>' : '')
      // Draft Lab's player search, the same box as Draft Lab's own bar (fantasy-kit/nav.js answers it)
      + '<div class="ds-right"><form class="fk-find ds-find" role="search" data-kit="' + esc(at("fantasy-kit/")) + '"><label class="ds-sr" for="ds-find-q">Find a player</label><input id="ds-find-q" type="search" placeholder="Find a player" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-controls="ds-find-r" aria-expanded="false"><ul id="ds-find-r" class="fk-find-r" role="listbox" hidden></ul></form>'
      // light or dark, one choice for the whole site (assets/theme.js), on the pages that load it; then More (the same
      // order as Draft Lab's bar: search, light or dark, menu, account)
      + (window.DSTheme ? '<button class="ds-theme" type="button" data-ds-theme title="Switch between light and dark">' + (window.DSTheme.get() === "dark" ? "Light" : "Dark") + '</button>' : '')
      + DSNav.more(root, visible, kind, true)
      // Sign in, or your account (assets/account.js fills it)
      + '<div class="ds-account" id="ds-account"></div></div></div>';
    // The same destinations in every full-size footer.
    document.querySelectorAll(".foot-nav").forEach(function (footer) {
      var email = footer.querySelector("[data-user]");
      footer.innerHTML = [["Hubs", "simulations/"], ["Draft Lab", "fantasy/"], ["Pools", "pools/"], ["Games", "games/"], ["Kids", "kids/"], ["Writing", "#writing"], ["About", "#about"], ["Status", "status/"], ["Privacy", "privacy/"], ["Terms", "terms/"]].map(function (l) { return '<a href="' + esc(at(l[1])) + '">' + esc(l[0]) + '</a>'; }).join("");
      if (email) footer.appendChild(email);
    });
  }
  render();
  window.dispatchEvent(new Event("dsolar:nav-render"));
  // the player search: Draft Lab's script answers it (it loads only the search index, on the first focus)
  bar.addEventListener("submit", function (e) { if (e.target.closest(".ds-find")) e.preventDefault(); });
  if (!(window.FK && window.FK.nav) && !document.querySelector('script[src*="fantasy-kit/nav.js"]')) {
    var nv = document.createElement("script"); nv.src = at("fantasy-kit/nav.js?v=20261128fl"); nv.defer = true; document.head.appendChild(nv);
  }
  // A "Skip to content" link ahead of the header, so keyboard users don't tab through the whole menu on every page.
  // Pages with their own skip link keep it. It goes to the page's <main>, or else whatever follows the header.
  if (!document.querySelector("a.skip, a.ds-skip")) {
    var target = document.querySelector("main") || bar.nextElementSibling;
    if (target) {
      if (!target.id) target.id = "ds-content";
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      var skip = document.createElement("a");
      skip.className = "ds-skip"; skip.href = "#" + target.id; skip.textContent = "Skip to content";
      bar.parentNode.insertBefore(skip, bar);
    }
  }
  // the site's account: sign in from any page, and the daily games' saves follow you (assets/account.js)
  if (!window.DSAccount && !document.querySelector('script[src*="assets/account.js"]')) {
    var acct = document.createElement("script"); acct.src = at("assets/account.js?v=20261129sy"); acct.defer = true; document.head.appendChild(acct);
  }
  bar.addEventListener("click", function (event) {
    var button = event.target.closest("button");
    if (button && (button.hasAttribute("data-ds-theme") || button.hasAttribute("data-ds-theme-row")) && window.DSTheme) {
      var dark = window.DSTheme.toggle() === "dark";
      bar.querySelectorAll("[data-ds-theme]").forEach(function (b) { b.textContent = dark ? "Light" : "Dark"; });
      bar.querySelectorAll("[data-ds-theme-row]").forEach(function (b) { b.textContent = dark ? "Light mode" : "Dark mode"; });
    }
  });
  window.addEventListener("dsolar:projects-change", function () { render(); window.dispatchEvent(new Event("dsolar:nav-render")); });
  if (window.ResizeObserver) new ResizeObserver(function () {
    document.documentElement.style.setProperty("--ds-navigation-height", bar.getBoundingClientRect().height + "px");
  }).observe(bar);
})();
/* NBA team codes as the NBA writes them. The site's data comes from Basketball-Reference, which uses BRK, CHO and PHO;
   on screen they read BKN, CHA and PHX. Display only: text on the page is rewritten, never data, links, images or
   form values, so everything that keys on the data's codes keeps working. */
(function () {
  "use strict";
  var MAP = { BRK: "BKN", CHO: "CHA", PHO: "PHX" }, RE = /\b(BRK|CHO|PHO)\b/g, TEST = /\b(?:BRK|CHO|PHO)\b/;
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, INPUT: 1, SELECT: 1, OPTION: 1, CODE: 1, PRE: 1, NOSCRIPT: 1 };
  function fixNode(n) {
    if (n.nodeType !== 3 || !TEST.test(n.nodeValue)) return;
    var p = n.parentNode; if (!p || SKIP[p.nodeName] || (p.isContentEditable)) return;
    n.nodeValue = n.nodeValue.replace(RE, function (m) { return MAP[m]; });
  }
  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) return fixNode(root);
    if (root.nodeType !== 1 || SKIP[root.nodeName]) return;
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), n;
    while ((n = w.nextNode())) fixNode(n);
  }
  function start() {
    walk(document.body);
    if (!window.MutationObserver) return;
    new MutationObserver(function (list) {
      for (var i = 0; i < list.length; i++) {
        var r = list[i];
        if (r.type === "characterData") fixNode(r.target);
        else for (var j = 0; j < r.addedNodes.length; j++) walk(r.addedNodes[j]);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
