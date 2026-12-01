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
    var own = function () { var slot = document.getElementById("ds-account"); if (slot && !slot.firstElementChild) window.dispatchEvent(new Event("dsolar:nav-render")); };
    var queued = false;
    new MutationObserver(function () { if (queued) return; queued = true; requestAnimationFrame(function () { queued = false; if (window.document) own(); }); }).observe(document.body, { childList: true, subtree: true });
    if (!window.DSAccount && !document.querySelector('script[src*="assets/account.js"]')) {
      var a0 = document.createElement("script"); a0.src = new URL("../", script.src).pathname + "assets/account.js?v=20261129sy"; a0.defer = true;
      a0.onload = own; document.head.appendChild(a0);
    } else own();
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
  var section = folder === "fantasy" || folder === "fantasy-kit" || folder === "hardcap" ? "fantasy"
    : folder === "games" ? "games" : folder === "simulations" ? "simulations"
    : folder === "kids" || (project && project.section === "kids") ? "kids"
    : project && project.type === "Fantasy Leagues" ? "fantasy"
    : project && project.type === "Games" ? "games"
    : project && project.type === "Simulations" ? "simulations" : "";
  var sections = [
    { id: "simulations", label: "Hubs & Tools", url: "simulations/" },
    { id: "fantasy", label: "Fantasy", url: "fantasy/" },
    { id: "games", label: "Games", url: "games/" },
    { id: "kids", label: "Kids", url: "kids/" },
    { id: "writing", label: "Writing", url: "#writing" }
  ];
  var parent = sections.find(function (s) { return s.id === section; });
  var isHub = !path || folder === "kids" || folder === "fantasy" || folder === "games" || folder === "simulations" || path === "404.html";
  // (My teams and Tonight sit above the hubs' sport bar, so they carry the hubs' switch too)
  var sportHub = (project && project.hub) || folder === "draft" || folder === "my-teams" || folder === "tonight";
  // the NFL pick'em is part of Pools: its bar carries the switch with Pools on
  var poolsPage = folder === "pickem";
  var desktop = matchMedia("(min-width: 1000px)");
  var chevron = '<svg viewBox="0 0 12 8" width="10" height="7" aria-hidden="true"><path d="m1 1 5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>';
  document.body.classList.add("ds-page-" + (folder.replace(/[^a-z0-9-]/gi, "") || "home"));
  bar.classList.add("ds-navigation");
  bar.dataset.layout = isHub ? "hub" : "app";
  bar.dataset.enhanced = "true";

  function unlocked() {
    try { return sessionStorage.getItem("dsolar-hidden-apps") === "shown"; } catch (e) { return false; }
  }
  function link(p) {
    var current = at(p.url) === location.pathname || at(p.url) === location.pathname.replace(/index\.html$/, "");
    return '<a class="ds-menu-link" href="' + esc(at(p.url)) + '"' + (current ? ' aria-current="page"' : "") + '><span>' + esc(p.title) + '</span>' + (p.line ? '<small>' + esc(p.line) + '</small>' : '') + '</a>';
  }
  function group(title, projects) {
    if (!projects.length) return "";
    return '<div class="ds-menu-group"><p class="ds-menu-label">' + esc(title) + '</p>' + projects.map(link).join("") + '</div>';
  }
  function menu(id, visible) {
    if (id === "fantasy") {
      return group("Draft & manage", [
        { title: "Draft Lab", line: "Every sport, league and tool", url: "fantasy/" },
        { title: "My leagues", url: "fantasy/leagues/" },
        { title: "Mock draft", line: "Draft against bots in any format", url: "fantasy/mock/" },
        { title: "Rankings", line: "Values for your scoring", url: "fantasy/rankings/" }
      ]) + group("League pages", visible.filter(function (p) { return p.type === "Fantasy Leagues" && p.url !== "fantasy/"; }));
    }
    if (id === "games") {
      var games = visible.filter(function (p) { return p.type === "Games" && !p.section; });
      return group("Daily challenges", games.filter(function (p) { return p.daily; }))
        + group("Strategy & more", games.filter(function (p) { return !p.daily; }));
    }
    if (id === "simulations") {
      var sims = visible.filter(function (p) { return p.type === "Simulations"; });
      return group("Hubs", sims.filter(function (p) { return p.hub; })) + group("Front office", sims.filter(function (p) { return !p.hub; }));
    }
    return "";
  }
  function closeDropdowns(except) {
    bar.querySelectorAll(".ds-disclosure").forEach(function (button) {
      if (button === except) return;
      button.setAttribute("aria-expanded", "false");
      var menu = document.getElementById(button.getAttribute("aria-controls")); if (menu) menu.hidden = true;
    });
  }
  function closeNavigation() {
    closeDropdowns();
    var toggle = bar.querySelector(".ds-menu-toggle");
    if (!toggle) return; // Pools pages have no menu
    if (!desktop.matches) bar.querySelector(".ds-primary").hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  }
  if (poolsPage) bar.setAttribute("data-prod", "pools");
  function render() {
    var visible = all.filter(function (p) { return !p.members && (!p.hidden || unlocked()) && (p.status !== "building" || (p.hidden && unlocked())); });
    bar.innerHTML = '<div class="ds-nav-inner"><a class="ds-brand" href="' + esc(root) + '" aria-label="David Solar, home"' + (!path ? ' aria-current="page"' : '') + '><img src="' + esc(at("assets/nav-mark.svg")) + '" alt="" width="42" height="42"><span>David Solar</span></a>'
      // the hubs carry the same switch as Draft Lab's bar: Hubs / Draft Lab
      + (sportHub || poolsPage ? '<nav class="ds-prod" aria-label="Hubs, Draft Lab or Pools"><a href="' + esc(at("simulations/")) + '"' + (sportHub ? ' aria-current="page"' : '') + '>Hubs</a><a href="' + esc(at("fantasy/")) + '">Draft Lab</a><a href="' + esc(at("pools/")) + '"' + (poolsPage ? ' aria-current="page"' : '') + '>Pools</a></nav>'
        : !isHub && parent ? '<a class="ds-parent" href="' + esc(at(parent.url)) + '"><span aria-hidden="true">←</span> ' + esc(parent.label) + '</a>' : '')
      // Pools pages carry Pools' own sections (as the pool pages' masthead does), not the site menu
      + (poolsPage ? '<nav class="ds-poolnav" aria-label="Sections"><a href="' + esc(at("pools/")) + '">All pools</a><a href="' + esc(at("pickem/")) + '"' + (folder === "pickem" ? ' aria-current="page"' : '') + '>NFL pick\'em</a><a href="' + esc(at("pools/wins/")) + '">Wins pools</a></nav><div class="ds-account" id="ds-account"></div></div>' : '')
      + (poolsPage ? '' : '<button class="ds-menu-toggle" type="button" aria-expanded="false" aria-controls="ds-primary"><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M2 5h16M2 10h16M2 15h16" stroke="currentColor" stroke-width="1.6"/></svg><span>Menu</span></button>'
      + '<div class="ds-primary" id="ds-primary"' + (!desktop.matches ? ' hidden' : '') + '>' + sections.map(function (s) {
        var contents = menu(s.id, visible);
        var active = section === s.id;
        return '<div class="ds-nav-item' + (active ? ' ds-current' : '') + '"><div class="ds-nav-label"><a class="ds-section-link" href="' + esc(at(s.url)) + '"' + (active ? ' aria-current="' + (folder === s.id ? 'page' : 'location') + '"' : '') + '>' + esc(s.label) + '</a>'
          + (contents ? '<button class="ds-disclosure" type="button" id="ds-toggle-' + s.id + '" aria-label="' + esc(s.label) + ' submenu" aria-expanded="false" aria-controls="ds-menu-' + s.id + '">' + chevron + '</button>' : '') + '</div>'
          + (contents ? '<div class="ds-dropdown ds-dropdown-' + s.id + '" id="ds-menu-' + s.id + '" aria-labelledby="ds-toggle-' + s.id + '" hidden>' + contents + '<a class="ds-view-all" href="' + esc(at(s.url)) + '">Explore ' + esc(s.label) + ' <span aria-hidden="true">→</span></a></div>' : '') + '</div>';
      }).join("") + '<a class="ds-all-projects" href="' + esc(at("#projects")) + '">Explore all projects <span aria-hidden="true">→</span></a>'
      // light or dark, one choice for the whole site (assets/theme.js), on the pages that load it
      + (window.DSTheme ? '<button class="ds-theme" type="button" data-ds-theme title="Switch between light and dark">' + (window.DSTheme.get() === "dark" ? "Light" : "Dark") + '</button>' : '') + '</div>'
      // Sign in, or your account (assets/account.js fills it)
      + '<div class="ds-account" id="ds-account"></div></div>');
    // The same category destinations in every full-size footer.
    document.querySelectorAll(".foot-nav").forEach(function (footer) {
      var email = footer.querySelector("[data-user]");
      footer.innerHTML = sections.map(function (s) { return '<a href="' + esc(at(s.url)) + '">' + esc(s.label) + '</a>'; }).join("") + '<a href="' + esc(at("#about")) + '">About</a><a href="' + esc(at("status/")) + '">Status</a><a href="' + esc(at("privacy/")) + '">Privacy</a><a href="' + esc(at("terms/")) + '">Terms</a>';
      if (email) footer.appendChild(email);
    });
  }
  render();
  window.dispatchEvent(new Event("dsolar:nav-render"));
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
    if (button && button.hasAttribute("data-ds-theme") && window.DSTheme) { button.textContent = window.DSTheme.toggle() === "dark" ? "Light" : "Dark"; return; }
    if (button && button.classList.contains("ds-menu-toggle")) {
      var open = button.getAttribute("aria-expanded") !== "true";
      closeDropdowns();
      button.setAttribute("aria-expanded", String(open));
      bar.querySelector(".ds-primary").hidden = !open;
    } else if (button && button.classList.contains("ds-disclosure")) {
      var expanded = button.getAttribute("aria-expanded") !== "true";
      closeDropdowns(button);
      button.setAttribute("aria-expanded", String(expanded));
      var menu = document.getElementById(button.getAttribute("aria-controls")); if (menu) menu.hidden = !expanded;
    } else if (event.target.closest("a")) closeNavigation();
  });
  document.addEventListener("click", function (event) { if (!bar.contains(event.target)) closeNavigation(); });
  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape" || !bar.contains(document.activeElement)) return;
    var open = bar.querySelector('.ds-disclosure[aria-expanded="true"]');
    if (open) { closeDropdowns(); open.focus(); event.preventDefault(); event.stopPropagation(); }
    else if (!desktop.matches && bar.querySelector(".ds-menu-toggle") && bar.querySelector(".ds-menu-toggle").getAttribute("aria-expanded") === "true") {
      closeNavigation(); bar.querySelector(".ds-menu-toggle").focus(); event.preventDefault(); event.stopPropagation();
    }
  });
  bar.addEventListener("focusout", function (event) {
    if (!event.relatedTarget || !bar.contains(event.relatedTarget)) closeNavigation();
    else if (desktop.matches) {
      var item = event.target.closest(".ds-nav-item");
      if (item && !item.contains(event.relatedTarget)) closeDropdowns();
    }
  });
  desktop.addEventListener("change", function () { closeDropdowns(); if (!bar.querySelector(".ds-primary")) return; bar.querySelector(".ds-primary").hidden = !desktop.matches; bar.querySelector(".ds-menu-toggle").setAttribute("aria-expanded", "false"); });
  window.addEventListener("dsolar:projects-change", function () { render(); window.dispatchEvent(new Event("dsolar:nav-render")); });
  if (window.ResizeObserver) new ResizeObserver(function () {
    document.documentElement.style.setProperty("--ds-navigation-height", bar.getBoundingClientRect().height + "px");
  }).observe(bar);
})();
