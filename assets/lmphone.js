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
