/* Click any column header in a hub table to sort by it (click again to flip). Works on every table
   the hubs draw, including ones drawn later: numbers, records ("10-2" sorts by win rate), percentages, money and
   signed values ("−1.5") sort as numbers, everything else as text; blanks ("—") always sort last. Tables that already
   sort themselves (headers with data-sort, data-asort or class "sort"), tables with rows that span the whole width,
   and tables marked "no-sort" are left alone. */
(function () {
  "use strict";
  var MINUS = /[−–]/g;
  function keyOf(td) {
    if (!td) return null;
    var raw = (td.getAttribute("data-v") || td.textContent || "").trim();
    if (!raw || /^[—–-]$/.test(raw) || raw === "N/A") return null;
    var t = raw.replace(MINUS, "-");
    var rec = t.match(/^(\d+)-(\d+)(?:-(\d+))?(?:\s|$)/);                 // a record: win rate, ties as half
    if (rec && !/[.,]/.test(t.slice(0, rec[0].length))) { var w = +rec[1], l = +rec[2], ti = +(rec[3] || 0), g = w + l + ti; return { n: g ? (w + ti / 2) / g + g * 1e-6 : 0 }; }
    var num = t.replace(/[$,%+]/g, "").replace(/^(No\.|#)\s*/, "").match(/^-?\d*\.?\d+(?:e-?\d+)?\s*([MKB]|pts|u)?\b/i);
    if (num) { var v = parseFloat(num[0]); var u = (num[1] || "").toUpperCase(); if (u === "B") v *= 1e9; else if (u === "M") v *= 1e6; else if (u === "K") v *= 1e3; return { n: v }; }
    var ord = t.match(/^(\d+)(st|nd|rd|th)\b/);
    if (ord) return { n: +ord[1] };
    return { s: raw.toLowerCase() };
  }
  function sortable(table) {
    if (!table.tHead || !table.tBodies.length || table.classList.contains("no-sort") || table.closest(".no-sort,dialog .pc-tape,.tape")) return false;
    if (table.tHead.querySelector("[data-sort],[data-asort],[data-s],th.sort,th.srt") || table.classList.contains("choose")) return false;
    var rows = table.tBodies[0].rows;
    if (rows.length < 3) return false;
    for (var i = 0; i < rows.length; i++) if (rows[i].querySelector("td[colspan]")) return false;
    return true;
  }
  function headerRow(table) { var r = table.tHead.rows; return r[r.length - 1]; }
  function prep(table) {
    if (table.dataset.tsort) return;
    table.dataset.tsort = "1";
    if (!sortable(table)) return;
    var ths = headerRow(table).cells;
    for (var i = 0; i < ths.length; i++) { if (!ths[i].textContent.trim()) continue; ths[i].classList.add("ts"); ths[i].setAttribute("role", "button"); ths[i].tabIndex = 0; ths[i].title = ths[i].title || "Sort"; }
  }
  function sortBy(th) {
    var table = th.closest("table"), row = headerRow(table), col = 0, cells = row.cells;
    for (var i = 0; i < cells.length; i++) { if (cells[i] === th) break; col += cells[i].colSpan || 1; }
    // total rows (class "tot") stay at the bottom
    var body = table.tBodies[0], all = Array.prototype.slice.call(body.rows), rows = all.filter(function (r) { return !r.classList.contains("tot"); }), tail = all.filter(function (r) { return r.classList.contains("tot"); });
    var dir = th.getAttribute("aria-sort") === "descending" ? 1 : th.getAttribute("aria-sort") === "ascending" ? -1 : 0;
    var keys = rows.map(function (r) { var c = 0, td = null; for (var j = 0; j < r.cells.length; j++) { if (c === col) { td = r.cells[j]; break; } c += r.cells[j].colSpan || 1; } return keyOf(td); });
    // first click: numbers high to low, text A to Z; a column whose numbers are ranks (#) starts low to high
    if (!dir) { var isNum = keys.some(function (k) { return k && k.n != null; }), rank = /^(#|rk|rank|pick|seed|no\.?)$/i.test(th.textContent.trim()); dir = isNum && !rank ? -1 : 1; }
    var idx = rows.map(function (r, i) { return i; });
    idx.sort(function (a, b) {
      var x = keys[a], y = keys[b];
      if (!x && !y) return a - b; if (!x) return 1; if (!y) return -1;
      if (x.n != null && y.n != null) return (x.n - y.n) * dir || a - b;
      if (x.n != null) return -1; if (y.n != null) return 1;
      return x.s.localeCompare(y.s) * dir || a - b;
    });
    idx.forEach(function (i) { body.appendChild(rows[i]); });
    tail.forEach(function (r) { body.appendChild(r); });
    for (var k = 0; k < cells.length; k++) cells[k].removeAttribute("aria-sort");
    th.setAttribute("aria-sort", dir === 1 ? "ascending" : "descending");
  }
  // a table wider than its box fades out on the side that has more columns, so a sideways scroll is visible
  function edge(el) { var l = el.scrollLeft > 2, r = el.scrollLeft + el.clientWidth < el.scrollWidth - 2; el.classList.toggle("more-l", l); el.classList.toggle("more-r", r); }
  function edges() { document.querySelectorAll(".scroll, nav.tabs").forEach(function (el) { if (!el._edge) { el._edge = 1; el.addEventListener("scroll", function () { edge(el); }, { passive: true }); } edge(el); }); }
  window.addEventListener("resize", edges);
  function scan(root) { (root.querySelectorAll ? root : document).querySelectorAll("table").forEach(prep); edges(); }
  var last = { th: null, t: 0 };
  // one sort per tap (a header with a tooltip can see the same tap twice)
  document.addEventListener("click", function (e) { var th = e.target.closest && e.target.closest("th.ts"); if (!th || e.target.closest("a,button,input,select")) return; var now = Date.now(); if (last.th === th && now - last.t < 150) return; last = { th: th, t: now }; sortBy(th); });
  document.addEventListener("keydown", function (e) { if ((e.key === "Enter" || e.key === " ") && e.target.matches && e.target.matches("th.ts")) { e.preventDefault(); sortBy(e.target); } });
  var pending = false;
  new MutationObserver(function () { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; scan(document); }); }).observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState !== "loading") scan(document); else document.addEventListener("DOMContentLoaded", function () { scan(document); });
  window.TSort = { scan: scan, key: keyOf };
})();
