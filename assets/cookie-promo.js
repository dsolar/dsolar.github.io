/* Charlotte's Girl Scout Cookie pop-up (home page). Shows once, then stays
   quiet for 7 days after it's closed. Turns itself off after the season. */
(function () {
  var STORE = "https://digitalcookie.girlscouts.org/scout/charlotte620249";
  var KEY = "dsolar-cookie-promo-dismissed";
  var SNOOZE_DAYS = 7;
  var SEASON_END = new Date("2027-03-16T00:00:00-04:00");

  if (new Date() >= SEASON_END) return;
  try {
    var last = Number(localStorage.getItem(KEY) || 0);
    if (last && Date.now() - last < SNOOZE_DAYS * 864e5) return;
  } catch (e) {}

  var css =
    ".cp-backdrop{position:fixed;inset:0;background:rgba(0,20,40,.55);display:flex;align-items:center;justify-content:center;padding:16px;z-index:9999;opacity:0;transition:opacity .2s}" +
    ".cp-backdrop.cp-in{opacity:1}" +
    ".cp-card{position:relative;max-width:26rem;width:100%;background:var(--paper,#F5F4F0);color:var(--ink,#002244);border-top:6px solid #00B451;border-radius:10px;padding:28px 24px 22px;box-shadow:0 12px 40px rgba(0,0,0,.3);font-family:var(--f-body,Arial,sans-serif);text-align:center;transform:translateY(8px);transition:transform .2s}" +
    ".cp-in .cp-card{transform:none}" +
    ".cp-kicker{font-size:.75rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#00843D;margin:0 0 6px}" +
    ".cp-title{font-family:var(--f-display,Georgia,serif);font-size:1.6rem;font-weight:800;line-height:1.15;margin:0 0 10px}" +
    ".cp-body{font-size:.98rem;line-height:1.5;color:var(--muted,#4A586C);margin:0 0 18px}" +
    ".cp-go{display:inline-block;background:#00843D;color:#fff;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:999px}" +
    ".cp-go:hover,.cp-go:focus-visible{background:#006B31}" +
    ".cp-later{display:block;margin:12px auto 0;background:none;border:0;color:var(--muted,#4A586C);font:inherit;font-size:.85rem;text-decoration:underline;cursor:pointer}" +
    ".cp-x{position:absolute;top:8px;right:10px;background:none;border:0;font-size:1.5rem;line-height:1;color:var(--muted,#4A586C);cursor:pointer;padding:4px 8px}" +
    "@media (prefers-reduced-motion:reduce){.cp-backdrop,.cp-card{transition:none}}";

  function show() {
    var style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);

    var wrap = document.createElement("div");
    wrap.className = "cp-backdrop";
    wrap.innerHTML =
      '<div class="cp-card" role="dialog" aria-modal="true" aria-labelledby="cp-title">' +
      '<button class="cp-x" type="button" aria-label="Close">&times;</button>' +
      '<p class="cp-kicker">Cookie season</p>' +
      '<h2 class="cp-title" id="cp-title">Buy Girl Scout Cookies from Charlotte</h2>' +
      '<p class="cp-body">My daughter Charlotte is a Brownie selling cookies for the first time, and her goal is 25 boxes. Order from her store and get them shipped to your door, or donate a box.</p>' +
      '<a class="cp-go" href="' + STORE + '" target="_blank" rel="noopener">Visit Charlotte\'s store</a>' +
      '<button class="cp-later" type="button">Maybe later</button>' +
      "</div>";
    document.body.appendChild(wrap);

    var prevFocus = document.activeElement;
    function close() {
      try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {}
      document.removeEventListener("keydown", onKey);
      wrap.remove();
      style.remove();
      if (prevFocus && prevFocus.focus) prevFocus.focus();
    }
    function onKey(e) { if (e.key === "Escape") close(); }

    wrap.querySelector(".cp-x").onclick = close;
    wrap.querySelector(".cp-later").onclick = close;
    wrap.querySelector(".cp-go").addEventListener("click", close);
    wrap.addEventListener("click", function (e) { if (e.target === wrap) close(); });
    document.addEventListener("keydown", onKey);

    requestAnimationFrame(function () { wrap.classList.add("cp-in"); });
    wrap.querySelector(".cp-go").focus({ preventScroll: true });
  }

  function start() { setTimeout(show, 1500); }
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start);
})();
