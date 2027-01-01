/* Fantasy Kit: the browser side. Load after sports.js, value.js and draft.js, with kit.css on the page.

   FK.ui gives a league page:
     helpers     esc, $, $$, store(ns), toast, dialog, confirm, theme, fmtLeft, money, ord, ago
     identity    teamAv, SHAPES, GLYPHS, logoSvg, glyphOf, shapeOf, playerAv, pname, teamName, posChip(s)
     shell       masthead, section tabs, page tabs, league switcher
     tables      sortable tables from column definitions, player columns per sport, position chips
     modules     scoreboard, versus (matchup hero), vsTable (side-by-side lineups), standingsTable, feed, txLine,
                 tradeCard, tradeWindow, playerCard. They take plain view models, so any league engine can use them.
     room        the full draft room on top of FK.draft (FK.ui.room)
   Nothing here saves anything: the page decides where a league lives. */
(function (root) {
  "use strict";
  const FK = root.FK, S = FK.sports, F = FK.draft;

  /* ---------- helpers ---------- */
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  function store(ns) {
    return {
      get(k, d) { try { const v = localStorage.getItem(ns + ":" + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
      set(k, v) { try { if (v == null) localStorage.removeItem(ns + ":" + k); else localStorage.setItem(ns + ":" + k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
    };
  }
  let toastT = null, toastP = null;
  function toast(msg, bad) {
    let el = $("#fk-toast");
    if (!el) { el = document.createElement("div"); el.id = "fk-toast"; el.setAttribute("role", "status"); el.setAttribute("aria-live", "polite"); document.body.appendChild(el); }
    el.textContent = msg; el.className = "toast" + (bad ? " bad" : ""); el.hidden = false;
    // on a phone it sits on the pick ticker, the same height, one line, so it never spills onto a trade offer or the
    // tabs; and it follows the ticker while it shows (the header shrinks when your pick comes up and moves it)
    const place = () => {
      const tk = document.body.classList.contains("fk-room") && window.innerWidth <= 860 ? $(".droom .ticker") : null, tr = tk && tk.getBoundingClientRect();
      const on = !!(tr && tr.height);
      el.classList.toggle("on-tk", on);
      el.style.top = on ? Math.max(8, Math.round(tr.top)) + "px" : ""; el.style.bottom = on ? "auto" : ""; el.style.height = el.style.lineHeight = on ? Math.round(tr.height) + "px" : "";
    };
    place();
    clearInterval(toastP); toastP = setInterval(place, 150);
    // in the top layer, so a toast shows over an open dialog too ("Pick who to drop first")
    const pop = typeof el.showPopover === "function";
    if (pop) { if (!el.popover) el.popover = "manual"; try { if (el.matches(":popover-open")) el.hidePopover(); el.showPopover(); } catch (e) { /* not supported */ } }
    clearTimeout(toastT); toastT = setTimeout(() => { clearInterval(toastP); el.hidden = true; if (pop) try { el.hidePopover(); } catch (e) { /* already closed */ } }, 3400);
  }
  // A modal with a close button. onSubmit(formData, form) runs for a <form>; return false to keep it open.
  function dialog(html, onSubmit, opts = {}) {
    let D = $("#fk-dlg");
    if (!D) { D = document.createElement("dialog"); D.id = "fk-dlg"; document.body.appendChild(D); D.addEventListener("close", () => { const f = D.onclosed; D.onclosed = null; if (f) f(); }); }
    // the draft room is dark whatever the site's theme, and so is anything opened over it
    const dark = opts.dark || document.body.classList.contains("fk-room");
    D.className = "fk-dlg" + (opts.wide ? " wide" : "") + (opts.full ? " full" : "") + (dark ? " fk-dark" : "") + (opts.full ? "" : " sheet");
    D.oninput = D.onchange = D.onclick = null;
    D.innerHTML = `<button type="button" class="dlg-x" data-close aria-label="Close">&times;</button>` + html;
    D.onclosed = opts.onClose || null;
    $$("[data-close]", D).forEach((b) => b.addEventListener("click", () => D.close()));
    const f = $("form", D);
    if (f && onSubmit) f.addEventListener("submit", (e) => {
      e.preventDefault();
      const keep = onSubmit(new FormData(f), f, e.submitter);
      if (keep !== false) D.close();
    });
    if (!D.open) D.showModal();
    fillTrack(D); fillGameLog(D); fillNext(D); fillContract(D); fillYahooOwn(D); fillProjCmp(D); fillWeekActual(D);
    return D;
  }
  /* ---------- manager profiles: one name and photo for every league ---------- */
  // A manager's face: his photo, or his initials on a soft circle. face is { name, photo } or null.
  function faceAv(face, name, size = "") {
    const n = (face && face.name) || name || "";
    const ini = n.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
    return face && face.photo ? `<span class="mav ${size}"><img src="${esc(face.photo)}" alt="" loading="lazy"></span>` : `<span class="mav ini ${size}" aria-hidden="true">${esc(ini)}</span>`;
  }
  // A photo from a file: cropped to its middle square and shrunk, as a small JPEG data URL.
  function squarePhoto(file, px = 192) {
    return new Promise((ok, no) => {
      if (!file || !/^image\//.test(file.type)) return no(new Error("That isn't an image"));
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const side = Math.min(img.width, img.height), c = document.createElement("canvas");
        c.width = c.height = px;
        c.getContext("2d").drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, px, px);
        URL.revokeObjectURL(url);
        let q = 0.85, out = c.toDataURL("image/jpeg", q);
        while (out.length > 60000 && q > 0.4) { q -= 0.1; out = c.toDataURL("image/jpeg", q); }
        ok(out);
      };
      img.onerror = () => { URL.revokeObjectURL(url); no(new Error("That image didn't open")); };
      img.src = url;
    });
  }
  // Edit your profile: save({ name, photo }) returns a promise of { ok } or { error }.
  function profileDialog(cur, save) {
    const st = { photo: (cur && cur.photo) || null };
    const D = dialog(`<h3>Your profile</h3><form class="stack pf">
        <div class="pf-top"><span id="pf-prev"></span><div class="stack" style="gap:6px"><label class="btn sm" for="pf-file">Upload a photo</label><input type="file" id="pf-file" accept="image/*" class="sr">
          <button type="button" class="btn sm link" data-pf-clear${st.photo ? "" : " hidden"}>Remove the photo</button></div></div>
        <div class="field"><label for="pf-name">Your name</label><input type="text" id="pf-name" name="name" maxlength="24" required value="${esc((cur && cur.name) || "")}" autocomplete="name"></div>
        <p class="ps" style="margin:0">Your name and photo are the same in every league you're in. Other managers see them on the Managers page and next to your team.</p>
        <p class="ps loss" id="pf-why" role="alert"></p>
        <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save profile</button></div></form>`, (fd, f, sub) => {
      const name = String(fd.get("name") || "").trim();
      if (!name) { $("#pf-why", D).textContent = "Add your name."; return false; }
      if (sub) sub.disabled = true;
      Promise.resolve(save({ name, photo: st.photo })).then((r) => {
        if (r && r.ok) { D.close(); toast("Profile saved."); }
        else { $("#pf-why", D).textContent = (r && r.error) || "That didn't save. Try again."; if (sub) sub.disabled = false; }
      }, (e) => { $("#pf-why", D).textContent = e.message; if (sub) sub.disabled = false; });
      return false;
    });
    const draw = () => { $("#pf-prev", D).innerHTML = faceAv({ name: $("#pf-name", D).value, photo: st.photo }, "", "xl"); const c = $("[data-pf-clear]", D); if (c) c.hidden = !st.photo; };
    draw();
    D.addEventListener("input", (e) => { if (e.target.id === "pf-name") draw(); });
    $("#pf-file", D).addEventListener("change", (e) => {
      squarePhoto(e.target.files[0]).then((u) => { st.photo = u; draw(); }, (err) => { $("#pf-why", D).textContent = err.message; });
    });
    $("[data-pf-clear]", D).addEventListener("click", () => { st.photo = null; draw(); });
    return D;
  }
  const POOL_ROWS = 40;
  const dialogOpen = () => { const D = $("#fk-dlg"); return !!(D && D.open); };
  // Keyboard focus across a redraw: remember what had it (an id, or its tag and data attributes) and find it again,
  // or the nearest thing like it (the next Draft button after you draft), so focus doesn't fall back to the page.
  function focusKey(root) {
    const a = document.activeElement;
    if (!a || a === document.body || !root.contains(a)) return null;
    const attrs = [...a.attributes].filter((x) => /^(data-|aria-label$|href$|name$|value$)/.test(x.name) && !/^data-(kb)$/.test(x.name));
    const q = (list) => a.tagName.toLowerCase() + list.map((x) => `[${x.name}="${String(x.value).replace(/["\\]/g, "\\$&")}"]`).join("");
    return { id: a.id || null, q: q(attrs), loose: attrs.find((x) => x.name.startsWith("data-")) ? q([attrs.find((x) => x.name.startsWith("data-"))]).replace(/="[^"]*"\]$/, "]") : null,
      text: (a.textContent || "").trim(), sel: a.selectionStart != null ? [a.selectionStart, a.selectionEnd] : null };
  }
  function refocus(root, k) {
    if (!k || (document.activeElement && document.activeElement !== document.body && document.activeElement.isConnected)) return;
    let el = k.id ? document.getElementById(k.id) : null;
    try {
      if (!el && k.q) { const c = [...root.querySelectorAll(k.q)]; el = c.find((x) => (x.textContent || "").trim() === k.text) || c[0]; }
      if (!el && k.loose) el = root.querySelector(k.loose);
    } catch (e) { el = null; }
    if (!el) return;
    el.focus({ preventScroll: true });
    if (k.sel) try { el.setSelectionRange(k.sel[0], k.sel[1]); } catch (e) { /* not a text field */ }
  }
  // Player names open the player card: make each one reachable by Tab and Enter where a row or chip carries
  // data-player but isn't a control itself.
  function keyboardPlayers(root) {
    for (const host of root.querySelectorAll("[data-player]")) {
      if (/^(BUTTON|A|INPUT|SELECT)$/.test(host.tagName) || host.hasAttribute("tabindex")) continue;
      const pn = host.querySelector(".pn") || (host.tagName === "TR" ? null : host);
      if (!pn || pn.hasAttribute("tabindex")) continue;
      pn.setAttribute("tabindex", "0"); pn.setAttribute("role", "button"); pn.dataset.kb = "1";
      if (pn !== host) pn.setAttribute("aria-label", `${(pn.dataset.n || pn.textContent).trim()}: player card`);
    }
  }
  // An open league switcher stays on screen, and Escape or a click elsewhere closes it.
  if (typeof document !== "undefined") {
    document.addEventListener("toggle", (e) => {
      const d = e.target;
      if (!d.matches || !d.matches("details.switch") || !d.open) return;
      const m = d.querySelector(".menu");
      if (!m) return;
      m.style.left = "0px";
      const r = m.getBoundingClientRect(), over = r.right - (document.documentElement.clientWidth - 12);
      if (over > 0) m.style.left = `${-Math.min(over, r.left - 12)}px`;
    }, true);
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const d = document.querySelector("details.switch[open]");
      if (d) { d.open = false; const s0 = d.querySelector("summary"); if (s0) s0.focus(); }
    });
    document.addEventListener("click", (e) => { for (const d of document.querySelectorAll("details.switch[open]")) if (!d.contains(e.target)) d.open = false; });
  }
  // Enter and Space work on everything that acts like a button without being one: sortable headers, board cells,
  // player names.
  if (typeof document !== "undefined") document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const t = e.target;
    if (!t || !t.matches || /^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(t.tagName)) return;
    if (t.matches("th[data-sort], [role=button][tabindex], [data-kb]")) { e.preventDefault(); t.click(); }
  });
  function confirm(title, body, yes, onYes) {
    dialog(`<h3>${esc(title)}</h3><p class="muted" style="margin:0">${body}</p><form><div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">${esc(yes)}</button></div></form>`, () => { onYes(); });
  }
  function theme(ns) {
    const st = store(ns);
    // dark when it was chosen, or when nothing was chosen and the device is dark; the site's theme script (assets/theme.js)
    // then points the device-styled parts of the page (player cards) the same way
    const apply = (t) => {
      const dark = t === "dark" || (t !== "light" && typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches);
      if (dark) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme;
      if (typeof window !== "undefined" && window.DSTheme) window.DSTheme.sync();
    };
    apply(st.get("theme", ""));
    return { dark: () => document.documentElement.dataset.theme === "dark", toggle() { const t = this.dark() ? "light" : "dark"; st.set("theme", t); apply(t); return t; } };
  }
  // how long until a draft set for a time: "2:14:05", "14:05", "0:42"
  const startIn = (at) => { const ms = Math.max(0, at - Date.now()), h = Math.floor(ms / 36e5), m = Math.floor((ms % 36e5) / 6e4), sec = Math.floor((ms % 6e4) / 1e3); return h >= 24 ? `${Math.round(h / 24)}d` : h ? `${h}h ${m}m` : `${m}:${String(sec).padStart(2, "0")}`; };
  const drawStart = () => { const el = document.getElementById("fk-startin"); if (el) el.textContent = startIn(+el.dataset.at || 0); };
  const fmtLeft = (ms) => {
    if (!Number.isFinite(ms)) return "";
    const left = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), x = left % 60;
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`;
  };
  const money = (n) => "$" + Math.round(n || 0);
  const ord = (n) => n + (["th", "st", "nd", "rd"][(n % 100 > 10 && n % 100 < 14) || n % 10 > 3 ? 0 : n % 10] || "th");
  const last = (n) => { const parts = String(n).split(" "); const s = parts.pop(); return /^(jr\.?|sr\.?|ii|iii|iv)$/i.test(s) && parts.length ? parts.pop() + " " + s : s; };
  const initials = (n) => { const w = String(n).replace(/[^A-Za-z0-9 .'-]/g, "").split(/\s+/).filter((x) => x && !/^(jr\.?|sr\.?|ii|iii|iv)$/i.test(x)); return ((w[0] || "?")[0] + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase(); };
  const ago = (t, now = Date.now()) => {
    const d = now - t;
    if (d < 6e4) return "Just now";
    if (d < 36e5) return Math.floor(d / 6e4) + "m ago";
    if (d < 864e5) return Math.floor(d / 36e5) + "h ago";
    return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };

  /* ---------- identity ---------- */
  /* ---------- team logos ---------- */
  // Every team gets a crest: a shape in its color with an icon, picked from its name unless the team chose its own
  // (team.shape, team.glyph) or uploaded an image (team.img, a small data URL). glyph: false keeps the abbreviation.
  const SHAPES = {
    shield: "M20 2l16 5v12c0 10-7 16-16 19C11 35 4 29 4 19V7z",
    circle: "M20 1a19 19 0 1 0 0 38a19 19 0 1 0 0-38z",
    hex: "M20 1l17 9.5v19L20 39 3 29.5v-19z",
    square: "M9 1h22a8 8 0 0 1 8 8v22a8 8 0 0 1-8 8H9a8 8 0 0 1-8-8V9a8 8 0 0 1 8-8z",
  };
  const GLYPHS = {
    moon: "M15 3a9 9 0 1 0 6 15A7.5 7.5 0 0 1 15 3z",
    bolt: "M13 2L4 14h6l-1 8 9-12h-6l1-8z",
    flame: "M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-3 2-4 2-7 1 1 2 2 2 4 1-2 1-5 1-8z",
    target: "M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20zm0 4a6 6 0 1 1 0 12a6 6 0 1 1 0-12zm0 3a3 3 0 1 0 0 6a3 3 0 1 0 0-6z",
    clock: "M10 1h4v2h-4zM12 4a9 9 0 1 0 0 18a9 9 0 1 0 0-18zm0 2.5a6.5 6.5 0 1 1 0 13a6.5 6.5 0 1 1 0-13zM11 8h2v5h-2z",
    crown: "M3 18h18v3H3zM3 7l5 4 4-7 4 7 5-4-2 10H5z",
    star: "M12 2l3 7h7l-5.5 4.5 2 7.5-6.5-4.5-6.5 4.5 2-7.5L2 9h7z",
    rain: "M7 15a5 5 0 1 1 1-9.9A6 6 0 0 1 19 8a3.5 3.5 0 0 1 0 7zM8 17l-1.5 4h2L10 17zm5 0l-1.5 4h2L15 17z",
    hourglass: "M6 2h12v2l-5 8 5 8v2H6v-2l5-8-5-8z",
    house: "M12 3l9 8h-3v9h-5v-6h-2v6H6v-9H3z",
    peak: "M2 20l7-12 4 6 3-4 6 10z",
    chevrons: "M3 5h5l6 7-6 7H3l6-7zM11 5h5l6 7-6 7h-5l6-7z",
    can: "M5 7h14l-1.5 14h-11zM9 2h6v2H9zM3 4h18v2H3z",
    grid: "M3 3h8v8H3zm10 0h8v8h-8zM3 13h8v8H3zm10 0h8v8h-8z",
    diamond: "M12 2l10 10-10 10L2 12zm0 5l-5 5 5 5 5-5z",
    zzz: "M4 4h7v2l-4.5 5H11v2H4v-2l4.5-5H4zm9 6h7v2l-4.5 5H20v2h-7v-2l4.5-5H13z",
    claws: "M5 3h3L5 21H2zm7 0h3l-3 18H9zm7 0h3l-3 18h-3z",
    wave: "M2 14c3-4 5-4 8 0s5 4 8 0 3-3 4-2v4c-1-1-1-1-4 2s-5 4-8 0-5-4-8 0z",
    bench: "M3 8h18v3H3zM3 13h18v2H3zM5 15h2v6H5zm12 0h2v6h-2z",
    ball: "M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20zm-1 2.1V11H4.1A8 8 0 0 1 11 4.1zm2 0A8 8 0 0 1 19.9 11H13zM4.1 13H11v6.9A8 8 0 0 1 4.1 13zM13 13h6.9A8 8 0 0 1 13 19.9z",
  };
  const NAME_GLYPH = { "night shift": "moon", "bench mob": "bench", "waiver wire": "bolt", "late scratch": "claws", "deep sleepers": "zzz", "box score": "grid",
    "hot corner": "flame", "full count": "diamond", "red zone": "target", "fast break": "chevrons", "two minute": "clock", "garbage time": "can",
    "pick six": "star", "rain delay": "rain", "shot clock": "clock", "trade deadline": "hourglass", "home stand": "house", "overtime": "clock",
    "sixth man": "star", "bye week": "wave", "your team": "crown" };
  const hashOf = (str) => { let h = 2166136261; for (const c of String(str)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  const glyphOf = (t) => (t.glyph && GLYPHS[t.glyph] ? t.glyph : NAME_GLYPH[String(t.name || "").toLowerCase()] || Object.keys(GLYPHS)[hashOf(t.name) % Object.keys(GLYPHS).length]);
  const shapeOf = (t) => (t.shape && SHAPES[t.shape] ? t.shape : Object.keys(SHAPES)[hashOf(t.name + "|s") % 4]);
  const logoSvg = (t) => { const sh = shapeOf(t); return `<svg viewBox="0 0 40 40" focusable="false"><path d="${SHAPES[sh]}" fill="var(--c)"/><path d="${SHAPES[sh]}" fill="none" stroke="rgba(0,0,0,.22)" stroke-width="2"/><g transform="translate(9 ${sh === "shield" ? 7 : 8}) scale(.92)"><path d="${GLYPHS[glyphOf(t)]}" fill="#fff" fill-rule="evenodd"/></g></svg>`; };
  const teamAv = (t, size = "") => {
    const c = `av c${((t && t.color) || 0) % 12}${size ? " " + size : ""}`;
    if (t && t.img) return `<span class="${c} logo img" aria-hidden="true"><img src="${esc(t.img)}" alt=""></span>`;
    if (t && t.name && t.glyph !== false) return `<span class="${c} logo" aria-hidden="true">${logoSvg(t)}</span>`;
    return `<span class="${c}" aria-hidden="true">${esc(String((t && t.abbr) || "?").slice(0, 3))}</span>`;
  };
  /* ---------- the league's own look: a banner crest in the league color, and the masthead on its front page ---------- */
  // A league's brand: { color: 0-11, letters: up to 3 } from settings.brand, or picked from its name. A league can
  // also set its own colors: hex (the crest and accent) and bg (the masthead), each a #rrggbb.
  const HEX = /^#[0-9a-f]{6}$/i;
  const leagueBrand = (name, b) => {
    const words = String(name || "League").replace(/['\u2019]/g, "").replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
    const auto = (words.length > 1 ? words.slice(0, 2).map((w) => w[0]) : [String(words[0] || "L").slice(0, 2)]).join("").toUpperCase();
    const letters = String((b && b.letters) || auto).replace(/[^A-Za-z0-9&]/g, "").slice(0, 3).toUpperCase() || "L";
    return { color: b && b.color != null && b.color >= 0 ? b.color % 12 : hashOf(String(name || "") + "|lg") % 12, letters,
      hex: b && HEX.test(b.hex || "") ? b.hex : null, bg: b && HEX.test(b.bg || "") ? b.bg : null };
  };
  const brandC = (br) => br.hex || `var(--t${br.color})`;
  // the crest: a banner like the ones hung in the rafters, the league's letters on it. size: "sm" (a menu), "" or "lg"
  const leagueCrest = (br, size = "") => {
    const fs = br.letters.length > 2 ? 15 : br.letters.length > 1 ? 19 : 23;
    return `<span class="lgcr${size ? " " + size : ""}" style="--c:${brandC(br)}" aria-hidden="true"><svg viewBox="0 0 48 60" focusable="false"><path d="M2 0h44v52L24 43 2 52z" fill="var(--c)"/><path d="M2 0h44v52L24 43 2 52z" fill="none" stroke="rgba(0,0,0,.25)" stroke-width="2"/><path d="M7 5h34" stroke="rgba(255,255,255,.55)" stroke-width="1.5"/><text x="24" y="${br.letters.length > 2 ? 30 : 31}" text-anchor="middle" dominant-baseline="middle" font-size="${fs}" class="lgcr-t">${esc(br.letters)}</text></svg></span>`;
  };
  // A past champion's pennant: the season and the team, in the team's color.
  const pennant = (x) => `<li class="pnt" style="--c:var(--t${(x.color || 0) % 12})" title="${esc(x.season)}: ${esc(x.name)}"><b>${esc(x.season)}</b><span>${esc(x.abbr)}</span></li>`;
  // The masthead: crest, name (the league switcher), a line about the league, the season as a strip of weeks, and
  // past champions as pennants. vm: { brand, sub, note, weeks: [{ n, k: "done" | "now" | "next", po }], weekLine, champs }
  function leagueMast(vm) {
    const wk = vm.weeks && vm.weeks.length ? `<div class="lgm-wk"><span class="lgm-ticks" aria-hidden="true">${vm.weeks.map((x) => `<i class="${x.k}${x.po ? " po" : ""}${x.gap ? " gap" : ""}" title="${esc(x.label || `${x.po ? "Playoffs, w" : "W"}eek ${x.n}`)}"></i>`).join("")}</span><span class="lgm-wl">${esc(vm.weekLine)}</span></div>` : "";
    const champs = vm.champs && vm.champs.length ? `<ul class="lgm-pn" aria-label="Past champions">${vm.champs.map(pennant).join("")}</ul>` : "";
    return { crest: leagueCrest(vm.brand, "lg"), body: `${vm.sub ? `<p class="lgm-sub">${vm.sub}</p>` : ""}${wk}${vm.note ? `<p class="lgm-note">${vm.note}</p>` : ""}`, champs, wk };
  }
  const posChip = (sport, pos) => `<span class="pp c${(sport.colors && sport.colors[pos]) || 6}">${esc(pos)}</span>`;
  const posChips = (sport, p) => S.positions(p).map((x) => posChip(sport, x)).join("");
  const colorOf = (sport, p) => (sport.colors && sport.colors[FK.value.mainPos(sport, p)]) || 6;
  // A player's photo, linked from his league (MLB, cropped on the face) or ESPN (NBA, NFL), when the pool carries
  // his id. Without one, assets/faces.js finds him by name in the faces registry (if the page loads it).
  const facePhoto = (sport, p) => {
    const k = sport && sport.key;
    if (k === "nhl" && p.head && /^https:\/\/assets\.nhle\.com\//.test(p.head)) return { src: p.head };
    if (k === "mlb" && /^\d{5,7}$/.test(String(p.id))) return { src: `https://img.mlbstatic.com/mlb-photos/image/upload/c_thumb,g_face,z_1.0,w_120,h_120,q_auto:best/v1/people/${p.id}/headshot/67/current` };
    if (k === "cbb" && p.espn) return { src: `https://a.espncdn.com/combiner/i?img=/i/headshots/mens-college-basketball/players/full/${p.espn}.png&w=180&h=131`, espn: true };
    if (k === "cfb" && p.espn) return { src: `https://a.espncdn.com/combiner/i?img=/i/headshots/college-football/players/full/${p.espn}.png&w=180&h=131`, espn: true };
    if ((k === "nba" || k === "nfl") && p.espn) return { src: `https://a.espncdn.com/combiner/i?img=/i/headshots/${k}/players/full/${p.espn}.png&w=180&h=131`, espn: true };
    return null;
  };
  // A player's avatar: his face in a ring of his position's color; else his team's logo; else his initials (a free
  // agent, or the images won't load).
  const playerAv = (sport, p, size = "") => {
    const logo = sport && p && p.t && p.t !== "FA" && S.teamLogo ? S.teamLogo(sport.key, p.t, 96) : null;
    const face = p ? facePhoto(sport, p) : null;
    const src = face ? face.src : logo;
    // a headshot that won't load falls back to the team logo, then to his initials; the headshot sits in its own
    // circle (.pav-c) so the team's logo can ride on its corner (.pav-b)
    const fall = face && logo ? `var a=this.closest('.pav'),b=a.querySelector('.pav-b');if(b)b.remove();if(!this.dataset.l){this.dataset.l=1;a.classList.remove('face','espn');a.classList.add('lgo');this.src='${esc(logo)}'}else{a.classList.remove('lgo');this.remove()}`
      : `var a=this.closest('.pav'),b=a.querySelector('.pav-b');if(b)b.remove();a.classList.remove('lgo','face','espn');this.remove()`;
    const ask = !face && p && p.n && sport && /^(nba|nfl|mlb)$/.test(sport.key) ? ` data-face-sport="${sport.key}" data-face-name="${esc(p.n)}"` : "";
    const img = src ? `<img src="${esc(src)}" alt="" loading="lazy" onerror="${fall}">` : "";
    return `<span class="pav c${colorOf(sport, p)}${size ? " " + size : ""}${face ? " face" + (face.espn ? " espn" : "") : src ? " lgo" : ""}" aria-hidden="true"${ask}>${face ? `<span class="pav-c">${img}</span>${logo ? `<img class="pav-b" src="${esc(S.teamLogo(sport.key, p.t, 48))}" alt="" loading="lazy" onerror="this.remove()">` : ""}` : img}${esc(initials(p.n))}</span>`;
  };
  // An injury as one letter: P probable, Q questionable (day-to-day and game-time decisions too), D doubtful, O out;
  // IR, SUS, PUP and NFI stay as they are. The feed's full status shows on hover.
  const INJ_CODE = [[/^(probable|p)$/i, "P", "Probable"], [/^(questionable|q|day[- ]?to[- ]?day|dtd|gtd|game[- ]time)/i, "Q", "Questionable"], [/^(doubtful|d)$/i, "D", "Doubtful"], [/^(out|o|dtd-out)$/i, "O", "Out"], [/^(ir|il|injured reserve|injured list|il\d+)/i, "IR", "Injured reserve"], [/^(sus|suspended|suspension)/i, "SUS", "Suspended"], [/^pup/i, "PUP", "Physically unable to perform"], [/^nfi/i, "NFI", "Non-football injury"]];
  // when an injured player is expected back: "season", a Date still ahead, or null (none given, or it has passed)
  const injBack = (p) => {
    if (!p || !p.back || !p.inj) return null;
    if (p.back === "season") return "season";
    const d = new Date(p.back + "T12:00:00");
    return isFinite(d) && d > new Date() ? d : null;
  };
  const injTag = (p) => {
    if (!p || !p.inj) return "";
    const raw = String(p.inj).trim(), hit = INJ_CODE.find(([re]) => re.test(raw)), code = hit ? hit[1] : raw.slice(0, 3).toUpperCase(), word = hit ? hit[2] : raw;
    // the ones that keep a player off the field read as words; probable and questionable stay a letter
    const label = { O: "Out", D: "Doubtful" }[code] || code;
    // how long: ESPN's return date, or the timeline in the injury note ("re-evaluated in two weeks"), as p.back
    const bk = /^(O|D|IR|IL|SUS|PUP|NFI)/.test(code) ? injBack(p) : null, when = bk === "season" ? "for the season" : bk ? "to " + bk.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
    const tip = word + (when ? (bk === "season" ? " for the season" : ", back about " + bk.toLocaleDateString("en-US", { month: "short", day: "numeric" })) : "") + (p.injNote ? ". " + p.injNote : "") + (hit && word.toLowerCase() !== raw.toLowerCase() && !/^(p|q|d|o)$/i.test(raw) ? " (" + raw + ")" : "");
    const body = code === "D" ? `<span class="inj-w">Doubtful</span><span class="inj-a">D</span>` : when && (code === "O" || /^(IR|IL)/.test(code)) ? `<span class="inj-w">${esc(label)} ${esc(when)}</span><span class="inj-a">${esc(label)}</span>` : esc(label);
    return ` <span class="tag inj inj-${code.toLowerCase()}" data-tip="${esc(tip)}" tabindex="0" role="img" aria-label="${esc(word + (when ? " " + when : ""))}">${body}</span>`;
  };
  // Avatar, name and a small line (positions and team) for any player.
  // A draft pick as a tradeable item: { id, n: "Pick 2.5", pick: true, sub, price }.
  const pickItem = (p, extra = "") => `<span class="pname"><span class="pav pk" aria-hidden="true">#</span><span><span class="pn">${esc(p.n)}</span><span class="sub">${esc(p.sub || "Draft pick")}${extra ? ", " + extra : ""}</span></span></span>`;
  // a player's pro team: its abbreviation in the team's color (the logo is in his avatar)
  const proTeam = (sport, t) => { if (!t || t === "FA") return "Unsigned"; const c = S.teamColor && sport && S.teamColor(sport.key, t); return c ? `<span class="ptm" style="--c:${c.bg};--ci:${c.ink}">${esc(t)}</span>` : esc(t); };
  // a player's name; in a phone-width table the first name shortens to its initial (P. Pritchard) so the name fits
  // on a phone a first name drops to its initial ("J. Gibbs"); a team defense drops its city instead ("Steelers", not
  // "P. Steelers")
  const pnName = (n, team) => { n = String(n || ""); if (team) { const j = n.lastIndexOf(" "); return j > 0 ? `<span class="pn" data-n="${esc(n)}"><span class="fn">${esc(n.slice(0, j))} </span>${esc(n.slice(j + 1))}</span>` : `<span class="pn" data-n="${esc(n)}">${esc(n)}</span>`; } const i = n.indexOf(" "); return i > 0 && !/^[A-Z]\.?$/.test(n.slice(0, i)) ? `<span class="pn" data-n="${esc(n)}"><span class="fn">${esc(n.slice(0, i))}</span><span class="fi" aria-hidden="true">${esc(n[0])}.</span> ${esc(n.slice(i + 1))}</span>` : `<span class="pn" data-n="${esc(n)}">${esc(n)}</span>`; };
  /* A long list's names on one line each (the draft room's players, a phone's free agents): a name that doesn't fit its
     cell shrinks to fit, the way a TV graphic fits one, instead of being cut off or split over two lines. One pass reads
     how far each overflows and the next sets its size, so a list of a hundred names costs two layouts, not one per try
     (fitNames below, for single names anywhere on the site, steps down a little at a time). Down to 78%; a name still
     too long wraps at its hyphen or a space instead (class pn-wrap), a little smaller. The list's CSS keeps its names
     on one line (white-space: nowrap) in a cell of a set width. */
  function fitLines(root, sel) {
    if (!root || !root.querySelectorAll) return;
    const els = [...root.querySelectorAll(sel || "table.t .pname .pn")].filter((e) => e.getClientRects().length);
    if (!els.length) return;
    els.forEach((e) => { if (e.style.fontSize) e.style.fontSize = ""; e.classList.remove("pn-wrap"); });
    const m = els.map((e) => [e.scrollWidth, e.clientWidth, parseFloat(getComputedStyle(e).fontSize) || 14]);
    // too long even at 78%: it wraps at its hyphen or a space instead (class pn-wrap), a little smaller
    els.forEach((e, i) => { const [sw, cw, fs] = m[i]; if (!(cw > 0 && sw > cw + 1)) return; const r = (cw - 1) / sw; if (r >= 0.78) e.style.fontSize = (fs * r).toFixed(2) + "px"; else { e.classList.add("pn-wrap"); e.style.fontSize = (fs * 0.92).toFixed(2) + "px"; } });
    // wrapped, one word can still be too wide (a long last name beside an injury tag): it shrinks until it fits, to 60%
    const wr = els.filter((e) => e.classList.contains("pn-wrap")), w2 = wr.map((e) => [e.scrollWidth, e.clientWidth, parseFloat(e.style.fontSize) || 13]);
    wr.forEach((e, i) => { const [sw, cw, fs] = w2[i]; if (cw > 0 && sw > cw + 1) e.style.fontSize = (fs * Math.max(0.65, (cw - 1) / sw)).toFixed(2) + "px"; });
  }
  const pname = (sport, p, extra = "", opts = {}) => p && p.pick ? pickItem(p, extra) : p ? `<span class="pname${opts.b ? " b" : ""}">${opts.noAv ? "" : playerAv(sport, p, opts.size || "")}<span>${p.inj ? `<span class="pnl">${pnName(p.n, S.positions(p).includes("DEF"))}${injTag(p)}</span>` : pnName(p.n, S.positions(p).includes("DEF"))}<span class="sub">${p.rk ? `<span class="rkt" title="Rookie">R</span> ` : ""}${S.positions(p).join(", ")} ${proTeam(sport, p.t)}${confTag(sport, p)}${extra ? ", " + extra : ""}${opts.tail || ""}</span></span></span>` : `<span class="ps">Empty</span>`;
  // a league with a conference limit shows each player's college conference
  const confTag = (sport, p) => { const c = sport && sport.conf && S.confOf ? S.confOf(p) : null; return c ? ` <span class="cft" title="${esc(p.col)}, ${esc(c)}">${esc(S.confShort(c))}</span>` : ""; };
  const teamName = (t, opts = {}) => `<span class="row" style="gap:9px">${teamAv(t, opts.size || "sm")}<span class="ell"><b>${esc(t.name)}</b>${opts.you ? ` <span class="tag you">You</span>` : ""}${opts.owner !== false && t.owner && !(opts.you && /^you$/i.test(t.owner)) ? ` <span class="ps">${esc(t.owner)}</span>` : ""}${opts.owner !== false && t.style ? ` <span class="ps bot-style">${esc(t.style)}</span>` : ""}${opts.badge || ""}</span></span>`;

  /* ---------- shell ---------- */
  // opts: { brand: { name, href, mark }, title (html beside the brand), tabs: [[key, label, badge]], tab, inline (the
  //         tabs on the masthead's own line, Draft Lab's site pages),
  //         subs: [[key, label, badge]], sub, hrefOf(tab, sub), right (html) }
  const CHAT_ICON = `<svg class="nav-ic" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M4 4h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H9l-4 3v-3H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  // Draft Lab's header is the only one on its pages: a small David Solar mark back to the main site, and the site's
  // account button (assets/account.js draws it into #ds-account)
  const SITE = `<a class="fk-site" href="/" title="davidsolar.dev" aria-label="David Solar, home"><img src="/assets/nav-mark.svg" alt="" width="26" height="26"></a>`;
  const ACCOUNT = `<div class="ds-account" id="ds-account"></div>`;
  // Draft Lab's site pages carry the same bar as the hubs: David Solar, then the Hubs / Draft Lab / Pools switch
  const SITE_BAR = `<a class="fk-site ds-name" href="/" aria-label="David Solar, home"><img src="/assets/nav-mark.svg" alt="" width="26" height="26"><b>David Solar</b></a><nav class="ds-prod" aria-label="Hubs, Draft Lab or Pools"><a href="/simulations/">Hubs</a><a href="/fantasy/" aria-current="page">Draft Lab</a><a href="/pools/">Pools</a></nav>`;
  // a league's pages: the same site bar as the rest of Draft Lab, slim, above the league's own header
  function siteStrip() {
    const N = root.FK && root.FK.nav;
    const links = N ? N.TABS.map(([k, n]) => `<a href="${esc(N.href(k))}"${k === "leagues" ? ' class="on"' : ""}>${esc(n)}</a>`).join("") : "";
    return `<div class="fk-sitebar"><div class="wrap">${SITE_BAR}${links ? `<nav class="sb-nav" aria-label="Draft Lab">${links}</nav>` : ""}</div></div>`;
  }
  function shell(opts) {
    const href = opts.hrefOf || ((t, s) => "#" + t + (s ? "/" + s : ""));
    const badge = (n) => (n ? `<span class="badge">${n}</span>` : "");
    const m = opts.mast ? leagueMast(opts.mast) : null;
    // opts.slim: the masthead in the league's colors, one line tall, with the week tracker beside the league's name
    // on a wide screen. A league's pages all use it (the front page too: the tall one took nearly half a laptop screen).
    return `${m ? `<div class="fk-mast fk-band lgm${opts.slim ? " slim" : ""} c${opts.mast.brand.color}" style="--lc:${brandC(opts.mast.brand)}${opts.mast.brand.bg ? `;--band:${opts.mast.brand.bg}` : ""}">${siteStrip()}<div class="wrap lgm-in">
        ${m.crest}<div class="lgm-id"><div class="lgm-top"><span class="lgm-brand">${SITE}<a class="fk-brand" href="${esc(opts.brand.href || "./")}">${opts.brand.mark || ""}<b class="disp">${esc(opts.brand.name)}</b></a></span>${opts.title || ""}${opts.slim ? m.wk : ""}</div>${opts.slim ? "" : m.body}</div>
        <div class="lgm-side"><div class="fk-who">${opts.right || ""}${ACCOUNT}</div>${opts.slim ? "" : m.champs}</div></div></div>`
      : opts.inline && opts.tabs && opts.tabs.length ? `<div class="fk-mast fk-band inline"><div class="wrap">
        ${SITE_BAR}
        <nav class="mast-nav" aria-label="Sections">${opts.tabs.map(([k, n, b]) => `<a href="${href(k)}"${k === opts.tab ? ' aria-current="page"' : ""}>${esc(n)}${badge(b)}</a>`).join("")}</nav>
        ${opts.find || ""}<div class="fk-who">${opts.right || ""}${ACCOUNT}</div></div></div>`
      : `<div class="fk-mast fk-band"><div class="wrap">
        ${SITE}<a class="fk-brand" href="${esc(opts.brand.href || "./")}">${opts.brand.mark || ""}<b class="disp">${esc(opts.brand.name)}</b></a>
        ${opts.title || ""}<span class="grow"></span><div class="fk-who">${opts.right || ""}${ACCOUNT}</div></div></div>`}
      ${opts.tabs && opts.tabs.length && !(opts.inline && !m) ? `<div class="fk-nav${opts.tabbar ? " has-bar" : ""}"><div class="wrap"><nav aria-label="Sections">${opts.tabs.map(([k, n, b]) => `<a href="${href(k)}"${k === opts.tab ? ' aria-current="page"' : ""}>${esc(n)}${badge(b)}</a>`).join("")}${opts.navEnd ? `<a class="nav-end" href="${esc(opts.navEnd[0])}"${opts.navEnd[3] ? ' aria-current="page"' : ""}>${CHAT_ICON}${esc(opts.navEnd[1])}${badge(opts.navEnd[2])}</a>` : ""}</nav></div></div>` : ""}
      ${opts.subs && opts.subs.length ? (() => {
        // on a phone a long row keeps its first three pages (and the one you're on) and puts the rest under More
        const many = opts.subs.length > 4, extra = many ? opts.subs.filter(([k], i) => i >= 3 && k !== opts.sub) : [];
        const more = extra.length ? `<label class="sr" for="fk-more">More pages</label><select id="fk-more" class="fk-more" onchange="if(this.value)location.hash=this.value"><option value="">More</option>${extra.map(([k, n, b]) => `<option value="${esc(href(opts.tab, k))}">${esc(n)}${b ? ` (${b})` : ""}</option>`).join("")}</select>` : "";
        return `<nav class="fk-subs" aria-label="Pages"><div class="wrap">${opts.subs.map(([k, n, b], i) => `<a href="${href(opts.tab, k)}"${k === opts.sub ? ' aria-current="page"' : ""}${many && i >= 3 && k !== opts.sub ? ' class="x"' : ""}>${esc(n)}${badge(b)}</a>`).join("")}${more}</div></nav>`;
      })() : ""}
      ${opts.tabbar && opts.tabs && opts.tabs.length ? `<nav class="fk-tabbar" aria-label="Sections, phone" style="--n:${opts.tabs.length}">${opts.tabs.map(([k, n, b]) => `<a href="${href(k)}"${k === opts.tab ? ' aria-current="page"' : ""}>${TAB_ICON[k] || TAB_ICON.league}<span>${esc(SHORT_TAB[k] || n)}</span>${b ? `<i class="tb-n">${b}</i>` : ""}</a>`).join("")}</nav>` : ""}`;
  }
  // phone tab bar icons, drawn on a 24 grid with a 1.8 stroke
  const ico = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const TAB_ICON = {
    league: ico('<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4"/><path d="M12 13v4M8.5 20h7M10 17h4"/>'),
    team: ico('<path d="M9 3.5 5 5.5 2.8 9.5l3 1.6L7 9.8V20.5h10V9.8l1.2 1.3 3-1.6L19 5.5l-4-2a3 3 0 0 1-6 0z"/>'),
    matchup: ico('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M12 5v14"/><path d="M6.5 10.5h2M15.5 10.5h2M6.5 13.5h2M15.5 13.5h2"/>'),
    players: ico('<circle cx="10" cy="8" r="3.5"/><path d="M3.5 20a6.5 6.5 0 0 1 13 0"/><path d="M19 8v6M16 11h6"/>'),
    draft: ico('<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>'),
    commish: ico('<path d="M4 15.5a5 5 0 0 0 9.6 1.9L20.5 9a1.5 1.5 0 0 0-1-2.5H12a5 5 0 0 0-8 9z"/><circle cx="9" cy="14.5" r="1.6"/><path d="M14 6.5V4"/>'),
  };
  const SHORT_TAB = { team: "Team", commish: "Commish" };
  // A league switcher: current league with its avatar, a menu of leagues and extra menu items.
  const switcher = (cur, items, extra = "") => `<details class="switch"><summary>${cur.crest || teamAv(cur, "sm")}<span class="ell">${esc(cur.name)}</span><span class="chev" aria-hidden="true"></span></summary>
    <div class="menu">${items.map((x) => `<a href="${esc(x.href)}">${x.crest || (x.av ? teamAv(x.av, "sm") : "")}<span>${esc(x.name)}${x.sub ? `<small>${esc(x.sub)}</small>` : ""}</span></a>`).join("")}${extra ? `${items.length ? "<hr>" : ""}${extra}` : ""}</div></details>`;
  const route = (def) => { const h = location.hash.replace(/^#/, "").split("/").map(decodeURIComponent); return { tab: h[0] || def, sub: h[1] || "", arg: h[2] || "" }; };

  /* ---------- tables ---------- */
  // cols: [{ k, label, title, cls ("r"), hide ("s" hides on phones), td, sort (row => value), asc, html (row => cell) }]
  function sortRows(rows, cols, sort) {
    const c = cols.find((x) => x.k === sort.k && x.sort);
    if (!c) return rows;
    return rows.slice().sort((a, b) => {
      const x = c.sort(a), y = c.sort(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (typeof x === "string" ? x.localeCompare(y) : x - y) * sort.dir;
    });
  }
  function table(opts) {
    const { cols, sort = {} } = opts;
    const th = (c) => {
      const cls = [c.cls || "", c.hide && !(c.sort && sort.k === c.k) ? "hide-" + c.hide : "", c.sort ? "sortable" : "", c.sort && sort.k === c.k ? "on" : ""].join(" ").trim();
      const aria = c.sort ? ` aria-sort="${sort.k === c.k ? (sort.dir > 0 ? "ascending" : "descending") : "none"}" data-sort="${esc(c.k)}" tabindex="0"` : "";
      return `<th class="${cls}"${aria}${c.title ? ` title="${esc(c.title)}"` : ""}>${c.raw ? c.label : esc(c.label)}</th>`;
    };
    const lim = opts.limit || 400, rows = opts.rows.slice(0, lim);
    const more = opts.rows.length > lim ? `<tr><td colspan="${cols.length}" class="more"><button type="button" class="btn sm" data-more="${esc(opts.id || "")}">Show ${Math.min(opts.step || 250, opts.rows.length - lim)} more</button> <span class="ps">Showing ${lim} of ${opts.rows.length}</span></td></tr>` : "";
    return `<div class="table-wrap"${opts.id ? ` id="${esc(opts.id)}"` : ""}${opts.style ? ` style="${opts.style}"` : ""}><table class="t${opts.dense ? " dense" : ""}${opts.cls ? " " + opts.cls : ""}"><thead><tr>${cols.map(th).join("")}</tr></thead><tbody>
      ${rows.map((r) => (r && r.__html) || `<tr${opts.rowAttr ? " " + opts.rowAttr(r) : ""}>${cols.map((c) => `<td class="${[c.cls || "", c.hide && !(c.sort && sort.k === c.k) ? "hide-" + c.hide : "", c.td || "", c.sort && sort.k === c.k ? "srt" : ""].join(" ").trim()}">${c.html(r)}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${cols.length}" class="empty">${esc(opts.empty || "Nothing here.")}</td></tr>`}${more}
      </tbody></table></div>`;
  }
  function nextSort(sort, k, cols) {
    if (sort.k === k) return { k, dir: -sort.dir };
    const c = cols.find((x) => x.k === k);
    return { k, dir: c && c.asc ? 1 : -1 };
  }

  /* ---------- players ---------- */
  // Stats or projections: a sport with projection lines (baseball's pbat and ppit, basketball's ppg) can show either
  // in its tables. sport.statView = "proj" reads the projection, and a player without one shows a dash.
  /* Names never break inside a word ("William / s"): a name may wrap between its words, and where one word is too wide
     for its space the type shrinks a little until it fits (to 60% at most). Anything matching FIT_SEL, or marked
     data-fit, is fitted whenever it's drawn and when the window changes size. */
  const FIT_SEL = "[data-fit],.rm-sh b,.dg-tra b,.dg-klist b,.dg-haul b,.dg-x b,table.vs .pname .pn,.pkd-n,.versus .nm,.cell.f b,.dg-team b,.dg-name b,.dg-name small,.dg-last b,.dg-prior b,.tvc-otc b,.tv-who b";
  function fitNames(root) {
    if (!root || !root.querySelectorAll) return;
    const els = [...(root.matches && root.matches(FIT_SEL) ? [root] : []), ...root.querySelectorAll(FIT_SEL)];
    for (const el of els) {
      if (el.dataset.fitPx) { el.style.fontSize = ""; delete el.dataset.fitPx; }
      if (!el.clientWidth || el.scrollWidth <= el.clientWidth + 1) continue;
      let fs = parseFloat(getComputedStyle(el).fontSize) || 16; const min = fs * 0.6;
      for (let i = 0; i < 24 && fs > min && el.scrollWidth > el.clientWidth + 1; i++) { fs *= 0.95; el.style.fontSize = fs.toFixed(1) + "px"; el.dataset.fitPx = 1; }
    }
  }
  if (typeof document !== "undefined" && typeof MutationObserver !== "undefined" && !root.__fkFit) {
    root.__fkFit = true;
    let queued = new Set(), raf = 0;
    const flush = () => { raf = 0; if (!root.document) return; const q = [...queued]; queued = new Set(); q.forEach((n) => { if (n.isConnected) fitNames(n); }); };
    const ask = (n) => { queued.add(n); if (!raf) raf = (root.requestAnimationFrame || setTimeout)(flush); };
    const start = () => {
      new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) ask(n); }).observe(document.body, { childList: true, subtree: true });
      ask(document.body);
      let rt = 0; root.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => ask(document.body), 150); });
      // the display font arriving changes every width
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => ask(document.body));
    };
    if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
  }
  const PROJ_OF = { bat: "pbat", pit: "ppit", pg: "ppg", sk: "psk", goalie: "pgoalie", tot: "ptot" };
  const hasProj = (sport) => !!(sport && sport.data && sport.data.lines && Object.values(PROJ_OF).some((k) => sport.data.lines[k]));
  const projLabel = (sport) => { const L = sport.data.lines, l = ((L.pbat || L.ppg || L.psk || L.ptot || {}).label || "Projections").replace(/, (batting|per game|skaters)$/, ""); return sport.key === "mlb" && l === "Steamer" ? `${+sport.data.season + 1} Steamer projections` : l.replace(/rest-of-season projection/, "projections, rest of season").replace(/season projection/, "projections"); };
  const statsLabel = (sport) => `${sport.data.season} stats`;
  // a one-week game (sport.weekOf): that week's projected stat line (football's wk14), as its own view
  const weekLine = (sport) => (sport && sport.weekOf != null && sport.data && sport.data.lines && sport.data.lines[`wk${sport.weekOf}`] ? `wk${sport.weekOf}` : null);
  const hasWeek = (sport) => !!weekLine(sport);
  const lineOf = (sport, p, line) => { if (sport.statView === "week" && line === "tot" && hasWeek(sport)) return weekLine(sport); const pl = PROJ_OF[line]; return sport.statView === "proj" && pl && sport.data.lines[pl] ? pl : line; };
  // last season's line (p.l0, data.prev): what Yahoo shows as the season before this one
  const hasPrev = (sport) => !!(sport && sport.data && sport.data.prev);
  const prevLabel = (sport) => `${sport.data.prev} stats`;
  function prevStat(sport, p, c) {
    const P = { l: (p && p.l0) || {} }, line = c.line;
    if (!line || !P.l[line]) return null;
    if (c.ratio) { const n = S.stat(sport, P, line, c.ratio[0]), d = S.stat(sport, P, line, c.ratio[1]); return d ? S.ratioVal(c, n, d) : null; }
    return S.stat(sport, P, line, c.col);
  }
  function statCell(sport, p, c) {
    // projected fantasy points come from the projected stat line where a sport has one (football's ptot, value.js fptsP)
    if ((c.fpts || c.fpg) && sport.statView === "week" && hasWeek(sport)) return p.v == null ? null : p.v / 17;
    if (c.fpts) return sport.statView === "prev" ? (p.fpts0 != null ? p.fpts0 : null) : sport.statView === "proj" && p.fptsP !== undefined ? p.fptsP : p.fpts;
    if (c.fpg) return sport.statView === "prev" ? (p.fpg0 != null ? p.fpg0 : null) : sport.statView === "proj" && p.fpgP !== undefined ? p.fpgP : p.fpg;
    if (sport.statView === "prev" && c.line && !c.fpts) return prevStat(sport, p, c);
    const line = c.line ? lineOf(sport, p, c.line) : c.line;
    if (line !== c.line && !(p.l && p.l[line])) return null;
    if (c.ratio) { const n = S.stat(sport, p, line, c.ratio[0]), d = S.stat(sport, p, line, c.ratio[1]); return d ? S.ratioVal(c, n, d) : null; }
    return S.stat(sport, p, line, c.col);
  }
  // A rate stat's volume (its denominator) for a player, and the least volume that counts: a quarter of the pool's
  // most, so a backup's 46 dropbacks don't top EPA/dropback. Below it the rate still shows, grayed, and sorts last.
  // A per-game line (basketball's pg, its projection's ppg) counts volume over the season: per game times games.
  const PER_GAME = /^p?pg$/;
  function rateVol(sport, p, c) {
    const P = sport.statView === "prev" ? { l: (p && p.l0) || {} } : p;
    const line = sport.statView === "prev" ? c.line : c.line ? lineOf(sport, p, c.line) : c.line;
    if (!P.l || !P.l[line]) return null;
    const v = S.stat(sport, P, line, c.ratio[1]);
    if (v == null || !PER_GAME.test(line)) return v;
    const g = S.stat(sport, P, line, "gp");
    return g == null ? v : v * g;
  }
  function rateFloor(sport, c, pool) {
    // kept per player pool, so a smaller pool (one night's slate) works out its own
    const store = (rateFloor.pools ||= new WeakMap());
    if (!store.has(pool)) store.set(pool, {});
    const key = `${sport.statView || ""}|${c.line}|${JSON.stringify(c.ratio[1])}`, cache = store.get(pool);
    if (cache[key] == null) { let hi = 0; for (const p of pool) { const v = rateVol(sport, p, c); if (v > hi) hi = v; } cache[key] = hi * 0.25; }
    return cache[key];
  }
  // a per-game line's games floor: a player with under a quarter of the most games anyone has played doesn't lead a
  // per-game sort (one 11-rebound game isn't the nation's best rebounder)
  function emptyCol(sport, c, pool) {
    const store = (emptyCol.pools ||= new WeakMap());
    if (!store.has(pool)) store.set(pool, {});
    const key = `${sport.statView || ""}|${c.line}|${c.label}`, cache = store.get(pool);
    if (cache[key] == null) {
      let seen = 0, any = false;
      for (const p of pool) { if (seen > 300) break; const v = statCell(sport, p, c); if (v == null) continue; seen++; if (v !== 0) { any = true; break; } }
      cache[key] = seen > 20 && !any;
    }
    return cache[key];
  }
  function gamesOf(sport, p, line) {
    const P = sport.statView === "prev" ? { l: (p && p.l0) || {} } : p, ln = sport.statView === "prev" ? line : lineOf(sport, p, line);
    // a projection isn't a sample (college basketball's next-game projection carries gp 0): no games count to be short of
    const L = sport.data && sport.data.lines && sport.data.lines[ln];
    if (L && L.proj) return null;
    return P.l && P.l[ln] ? S.stat(sport, P, ln, "gp") : null;
  }
  // a line with no games count at all (a per-game projection) isn't a small sample: there's nothing to be short of
  const fewGames = (g, floor) => g != null && g < floor;
  function gamesFloor(sport, line, pool) {
    const store = (gamesFloor.pools ||= new WeakMap());
    if (!store.has(pool)) store.set(pool, {});
    const key = `${sport.statView || ""}|${line}`, cache = store.get(pool);
    if (cache[key] == null) { let hi = 0; for (const p of pool) { const g = gamesOf(sport, p, line); if (g > hi) hi = g; } cache[key] = Math.max(2, hi * 0.25); }
    return cache[key];
  }
  // the switch itself, a small select; the choice sticks per sport in this browser
  const viewKey = (sport) => `fk-statview:${sport.key}`;
  function initView(sport) {
    if (hasWeek(sport)) { sport.statView = "week"; return; }     // a one-week game opens on the week's projections
    if (!hasProj(sport) && !hasPrev(sport)) { sport.statView = "stats"; return; }
    let v = null; try { v = localStorage.getItem(viewKey(sport)); } catch (e) { /* no storage */ }
    sport.statView = v === "stats" || (v === "proj" && hasProj(sport)) || (v === "prev" && hasPrev(sport)) ? v : sport.key === "mlb" && hasProj(sport) ? "proj" : "stats";
  }
  function viewSelect(sport, id, withAdv) {
    if (withAdv && hasAdv(sport)) {
      if (!sport.statView) initView(sport);
      if (statSet(sport) === "adv" && sport.statView !== "stats") sport.statSet = "std";   // advanced columns go with this season's stats only
      const adv = statSet(sport) === "adv" && sport.statView === "stats";
      const opts = (hasWeek(sport) ? [["week", `Week ${sport.weekOf} projections`]] : []).concat(hasProj(sport) ? [["proj", projLabel(sport)]] : [], [["stats", statsLabel(sport)]], [["adv", `${sport.data.season} advanced stats`]], hasPrev(sport) ? [["prev", prevLabel(sport)]] : []);
      const cur = adv ? "adv" : sport.statView;
      return `<label class="sr" for="${id}">Stats or projections</label><select id="${id}" class="pill-sel">${opts.map(([v, l]) => `<option value="${v}"${cur === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
    }
    if (!hasProj(sport) && !hasPrev(sport) && !hasWeek(sport)) return "";
    if (!sport.statView) initView(sport);
    return `<label class="sr" for="${id}">Stats or projections</label><select id="${id}" class="pill-sel">${(hasWeek(sport) ? [["week", `Week ${sport.weekOf} projections`]] : []).concat(hasProj(sport) ? [["proj", projLabel(sport)]] : []).concat([["stats", statsLabel(sport)]]).concat(hasPrev(sport) ? [["prev", prevLabel(sport)]] : []).map(([v, l]) => `<option value="${v}"${sport.statView === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  }
  // the seasons as a switch: next season's projection, this season, the season before
  function statSwitch(sport) {
    if (!hasProj(sport) && !hasPrev(sport)) return "";
    if (!sport.statView) initView(sport);
    const yr = +(sport.data && sport.data.season) || null;
    return `<div class="seg stsw" role="group" aria-label="Numbers">${(hasProj(sport) ? [["proj", sport.key === "mlb" && yr ? `${yr + 1} proj` : "Projected"]] : []).concat([["stats", yr ? `${yr}` : sport.data.season ? String(sport.data.season) : "Stats"]]).concat(hasPrev(sport) ? [["prev", String(sport.data.prev)]] : []).map(([v, l]) => `<button type="button" data-statview="${v}" aria-pressed="${sport.statView === v}">${esc(l)}</button>`).join("")}</div>`;
  }
  function setView(sport, v) { if (v === "week" && hasWeek(sport)) { sport.statView = "week"; return; } sport.statView = v === "proj" ? "proj" : v === "prev" && hasPrev(sport) ? "prev" : "stats"; try { localStorage.setItem(viewKey(sport), sport.statView); } catch (e) { /* no storage */ } }
  const isPoints = (sport, scoring) => (sport.scorings[scoring] || Object.values(sport.scorings)[0]).type === "points";
  // Columns for a player table. opts: { group (one baseball side), money (false to hide $), scoring, owner (p => html),
  // actions (p => html), lead (columns first), stats (false to skip), extra (columns before the stats), age }
  // Baseball's stat columns follow the league's categories, so an 8x8 league sees H, TB, OPS, L, HLD and QS; a
  // category the data can't show (none today) is skipped. The usual five by five show on a phone, the rest from tablets up.
  const MLB_CORE = new Set(["r", "hr", "rbi", "sb", "avg", "w", "sv", "k", "era"]);
  // Standard or advanced stat columns: the advanced ones are the sport's advanced categories (TS%, wOBA, EPA/play,
  // FO%), so anyone can sort the pool by them before picking a league's categories. The choice sticks per sport.
  const setKey = (sport) => `fk-statset:${sport.key}`;
  const hasAdv = (sport) => !!(sport && sport.cols && S.catCatalog(sport).some((c) => c.adv));
  function statSet(sport) {
    if (!sport.statSet) { let v = null; try { v = localStorage.getItem(setKey(sport)); } catch (e) { /* no storage */ } sport.statSet = v === "adv" ? "adv" : "std"; }
    return hasAdv(sport) ? sport.statSet : "std";
  }
  function setStatSet(sport, v) { sport.statSet = v === "adv" ? "adv" : "std"; try { localStorage.setItem(setKey(sport), sport.statSet); } catch (e) { /* no storage */ } }
  function setSwitch(sport) {
    if (!hasAdv(sport)) return "";
    const v = statSet(sport);
    return `<div class="seg stsw" role="group" aria-label="Stat columns">${[["std", "Standard"], ["adv", "Advanced"]].map(([k, l]) => `<button type="button" data-statset="${k}" aria-pressed="${v === k}">${l}</button>`).join("")}</div>`;
  }
  // football's advanced stats by the positions they describe; with no position picked, only the ones that fit everyone
  const NFL_ADV_POS = {
    QB: ["cmp_pct", "ypa", "aya", "anya", "td_pct", "int_pct", "epa_pass", "epa_db", "cpoe", "sack_pct", "epa_rush", "epa_car"],
    RB: ["ypc", "epa_rush", "epa_car", "ypto", "catch", "ypt", "epa_rec", "epa_tgt", "tgt_share", "yac_r", "yac"],
    WR: ["catch", "ypt", "ypr", "ypto", "epa_rec", "epa_tgt", "tgt_share", "air_share", "adot", "yac_r", "racr", "air_yd", "yac"],
    TE: ["catch", "ypt", "ypr", "ypto", "epa_rec", "epa_tgt", "tgt_share", "air_share", "adot", "yac_r", "racr", "air_yd", "yac"],
    K: ["fg_pct"],
  };
  const fmtInt = (x) => (x == null ? "" : Math.round(x).toString());
  function advColumns(sport) {
    let shown = 0;
    return S.catCatalog(sport).filter((c) => c.adv).map((c) => {
      const line = c.line || "pg";
      const pos = S.football(sport) ? Object.keys(NFL_ADV_POS).filter((x) => NFL_ADV_POS[x].includes(c.k)) : [];
      // phones keep the first few that show with no position picked
      const hide = pos.length || shown++ >= 4 ? "s" : undefined;
      return Object.assign({ k: c.k, line, label: c.label, title: c.title || "", low: !!c.low, fmt: c.fmt || fmtInt, hide },
        sport.groups ? { group: line } : {}, pos.length ? { pos, posOnly: true } : {},
        c.num ? { ratio: [c.num, c.den], mult: c.mult, add: c.add } : { col: c.col || c.rate });
    });
  }
  function statColumns(sport, scoring) {
    if (statSet(sport) === "adv") return advColumns(sport);
    const sc = sport.scorings && sport.scorings[scoring];
    if (sport.key !== "mlb" || !sc || sc.type !== "cats" || !sport.cols) return sport.columns;
    const col = (c) => c.col || c.rate;
    // a formula category (wOBA, K/9) shows as a ratio of its parts; a sum (SV+HLD) as the sum
    const ok = (c) => c.line && sport.cols[c.line] && S.catOk(sport, c);
    const mk = (c) => Object.assign({ line: c.line, label: c.label, group: c.line, fmt: c.fmt || ((x) => (x == null ? "" : Math.round(x).toString())), hide: MLB_CORE.has(c.k) ? undefined : "s" },
      c.num ? { ratio: [c.num, c.den], mult: c.mult, add: c.add, k: c.k } : { col: col(c) }, c.title ? { title: c.title } : {});
    const bat = sc.cats.filter((c) => c.line === "bat" && ok(c)).map(mk), pit = sc.cats.filter((c) => c.line === "pit" && ok(c)).map(mk);
    const ip = sport.columns.find((c) => c.col === "ip");
    return bat.concat(ip ? [ip] : [], pit);
  }
  // what each stat column's short label means, for its header's tooltip
  const STAT_TITLE = { G: "Games played", GP: "Games played", FPTS: "Fantasy points this season", "FP/G": "Fantasy points per game",
    PaYd: "Passing yards", PaTD: "Passing touchdowns", Int: "Interceptions thrown", RuYd: "Rushing yards", RuTD: "Rushing touchdowns", Rec: "Receptions", ReYd: "Receiving yards", ReTD: "Receiving touchdowns",
    MIN: "Minutes per game", PTS: "Points per game", REB: "Rebounds per game", AST: "Assists per game", STL: "Steals per game", BLK: "Blocks per game", "3PM": "Threes made per game", "FG%": "Field goal percentage", "FT%": "Free throw percentage", TO: "Turnovers per game",
    R: "Runs", HR: "Home runs", RBI: "Runs batted in", SB: "Stolen bases", AVG: "Batting average", OBP: "On-base percentage", OPS: "On-base plus slugging", H: "Hits", TB: "Total bases", BB: "Walks",
    IP: "Innings pitched", W: "Wins", L: "Losses", SV: "Saves", HLD: "Holds", K: "Strikeouts", ERA: "Earned run average", WHIP: "Walks and hits per inning pitched", QS: "Quality starts" };
  // Football's All view in the draft room can't give every position its own columns, so each player gets one line of
  // the stats that matter at his position: a quarterback's passing, a back's rushing and catches, a kicker's field goals.
  const FB_LINE = (() => {
    const pass = ["Pass", [["pass_yd", "yds"], ["pass_td", "TD"], ["pass_int", "INT"]]], rush = ["Rush", [["rush_yd", "yds"], ["rush_td", "TD"]]];
    const rec = ["Rec", [["rec", ""], ["rec_yd", "yds"], ["rec_td", "TD"]]];
    return { QB: [pass, rush], RB: [rush, rec], WR: [rec, rush], TE: [rec, rush],
      K: [["FG", [["fgm", "/fga"], ["fgm_50p", "50+"]]], ["XP", [["xpm", ""]]]], DEF: [["Def", [["def_sack", "sacks"], ["def_int", "INT"], ["def_td", "TD"]]]] };
  })();
  function fbLine(sport, p) {
    const segs = FB_LINE[(p.pos || [])[0]];
    if (!segs) return "";
    const v = (col) => statCell(sport, p, { line: "tot", col });
    const wk = sport.statView === "week" && hasWeek(sport);
    const n = (x) => (wk && Math.abs(x) < 10 && Math.round(x) !== x ? (Math.round(x * 10) / 10).toFixed(1) : Math.round(x).toLocaleString("en-US"));
    const out = segs.map(([lab, parts], i) => {
      const first = v(parts[0][0]);
      // the second line only when it's real: a quarterback's 30 rushing yards don't earn a spot
      if (first == null || (i && (lab === "Rush" || lab === "Rec") && first < (lab === "Rec" ? 10 : 50)) || (!i && !first && lab !== "Def")) return "";
      const txt = parts.map(([c, u], j) => {
        if (u === "/fga") { const a = v("fga"); return `${n(first)}/${n(a || 0)}`; }
        const x = j ? v(c) : first;
        if (x == null || (j && !x)) return "";
        return `${n(x)}${u ? " " + u : ""}`;
      }).filter(Boolean).join(" · ");
      return `<span class="fbl"><b>${lab}</b> ${txt}</span>`;
    }).filter(Boolean);
    // a space between the groups: the cell spaces them with word-spacing, which (unlike a margin) costs no width when
    // a group ends the line
    return out.length ? out.join(" ") : `<span class="ps">-</span>`;
  }
  function poolColumns(sport, opts = {}) {
    // the stats-or-projections choice is read before any column is: a table sorted ahead of its view switch (Rankings
    // sorts, then draws the switch) would otherwise sort on this season while it shows last season or the projection
    if (!sport.statView && (hasProj(sport) || hasPrev(sport) || hasWeek(sport))) initView(sport);
    const pts = isPoints(sport, opts.scoring);
    const cols = [
      // a prospect with no big-league value shows his place on the prospect board (P12) and sorts after everyone
      { k: "rank", label: "Rk", cls: "r num", title: "Overall rank by value over replacement (P: prospect rank)", sort: (p) => (p.pro && p.prk && !(p.v > 0) ? 1e5 + p.prk : p.rank), asc: true, html: (p) => (p.pro && p.prk && !(p.v > 0) ? `<span class="ps" title="Prospect rank">P${p.prk}</span>` : `<span class="ps">${p.rank}</span>`) },
      // opts.nameTail: a tag after his team (a league's Free agents on a phone marks waiver players there)
      { k: "name", label: "Player", td: "nm", sort: (p) => p.n, asc: true, html: (p) => pname(sport, p, "", opts.nameTail ? { tail: opts.nameTail(p) } : {}) + sampleTag(sport, p) },
      opts.compact ? null : { k: "prank", label: "Pos rk", cls: "r ps", hide: "s", title: "Rank at his position", sort: (p) => parseInt(String(p.prank).replace(/\D+/g, ""), 10), asc: true, html: (p) => esc(p.prank) },
    ];
    cols.splice(0, cols.length, ...cols.filter(Boolean));
    // compact (the draft room): with no position picked, only what compares across positions; a position's own stats
    // show once you pick it
    const compact = !!opts.compact && !opts.group;
    // opts.allLine (Rankings, a league's Players): football with no position picked shows the season as one line per
    // player, not every position's columns side by side (passing yards for running backs, mostly zeros)
    const lineAll = !!opts.allLine && !opts.group && (sport.key === "nfl" || sport.key === "cfb") && (sport.statView !== "proj" || hasProj(sport)) && statSet(sport) === "std";
    if (opts.age !== false && sport.hasAge && !(opts.compact && !opts.dynasty)) cols.push({ k: "age", label: "Age", cls: "r num", hide: "s", sort: (p) => p.age, asc: true, html: (p) => (p.age ? Number(p.age).toFixed(1) : `<span class="ps">-</span>`) });
    if (opts.owner) cols.push({ k: "owner", label: "Status", cls: "st own", hide: opts.ownerHide ? "s" : undefined, sort: opts.ownerSort, html: opts.owner });
    // the market, when the page loaded it (value.js market): ESPN's rank and what players go for in real ESPN auctions
    // in season the experts' consensus and the trade market; before a season, ESPN's draft market
    const mk = sport.market;
    if (mk && opts.market !== false && mk.fp) {
      const ros = mk.fp === "rest of season";
      cols.push({ k: "fp", label: "ECR", cls: "r num", hide: "s", title: `FantasyPros expert consensus, ${ros ? "rest of season" : "draft rankings"}${mk.fpType === "ALL" ? "" : `, ${mk.fpType === "HALF" ? "half PPR" : mk.fpType === "PPR" ? "PPR" : "standard"}`}`, sort: (p) => (p.mk && p.mk.fp) || 1e4, asc: true, html: (p) => (p.mk && p.mk.fp ? String(p.mk.fp) : `<span class="ps">-</span>`) });
      if (mk.trade && !opts.compact) cols.push({ k: "tr", label: "Trade", cls: "r num", hide: "s", title: "Rank by FantasyCalc's values from real redraft trades this season", sort: (p) => (p.mk && p.mk.tr) || 1e4, asc: true, html: (p) => (p.mk && p.mk.tr ? String(p.mk.tr) : `<span class="ps">-</span>`) });
    }
    if (mk && opts.market !== false && mk.espn && !(mk.fp === "rest of season")) {
      cols.push({ k: "espn", label: "ESPN", cls: "r num", hide: "s", title: `ESPN's ${sport.market.type === "ROTO" ? "roto" : sport.market.type === "STANDARD" ? "standard" : sport.market.type === "SUPERFLEX" ? "superflex" : "PPR"} rank${sport.market.type === "STANDARD" || sport.market.type === "ROTO" ? "" : ""}, from ${sport.market.source}`, sort: (p) => (p.mk && p.mk.r) || 1e4, asc: true, html: (p) => (p.mk && p.mk.r ? String(p.mk.r) : `<span class="ps">-</span>`) });
      cols.push({ k: "aav", label: "ESPN $", cls: "r num", hide: "s", title: "What he goes for in real ESPN auctions (average price), or ESPN's own auction value before there are any", sort: (p) => (p.mk && (p.mk.aav || p.mk.a)) || 0, html: (p) => { const v = p.mk && (p.mk.aav || p.mk.a); return v ? `<span class="ps">${money(Math.round(v))}</span>` : `<span class="ps">-</span>`; } });
    }
    // on a phone the draft room keeps one value column: projected points or value, unless it's an auction
    if (opts.money !== false) cols.push({ k: "$", label: "$", cls: "r num", hide: opts.compact && !opts.auction ? "s" : undefined, title: "Auction value in this league", sort: (p) => p.$, html: (p) => (p.$ ? `<span class="dollar">${money(p.$)}</span>` : `<span class="ps">-</span>`) });
    // Hard Cap: each player's real salary this season (the minimum, starred, while held rights wait on a new deal)
    if (opts.salary) cols.push({ k: "sal", label: "Salary", cls: "r num", title: "Real salary this season: it counts against the league's line", sort: (p) => (p.sal == null ? -1 : p.sal),
      html: (p) => (p.sal == null ? `<span class="ps">—</span>` : `${S.money(p.sal)}${p.pending ? `<sup title="Held rights: the minimum until his new deal">*</sup>` : p.salNote ? `<small class="ps sal-y" title="${esc(p.salNote)}"> est</small>` : p.sals && p.sals.length > 1 ? `<small class="ps sal-y"> ${p.sals.length}y</small>` : `<small class="ps sal-y"> exp</small>`}`) });
    if (sport.key === "nhl" && !opts.salary) cols.push({ k: "nhlcap", label: "Cap hit", cls: "r num", hide: "s", title: "Real NHL cap hit this season; open the player for contract years and salary details", sort: (p) => p.contract && p.contract.capHit,
      html: (p) => p.contract && p.contract.capHit != null ? `${capMoney(p.contract.capHit)}${p.contract.estimated ? `<sup title="Estimated cap hit">est</sup>` : ""}` : `<span class="ps">—</span>` });
    // a one-week game or a showdown (sport.weekOf): the week's projected points
    const wkOf = pts ? sport.weekOf : null;
    if (wkOf != null) cols.push({ k: "v", label: `Wk ${wkOf}`, cls: "r num vc", title: `Projected points in week ${wkOf}: Sleeper's projection for the week, scored for this league`, sort: (p) => p.v, html: (p) => `<b>${p.v == null ? "-" : (p.v / 17).toFixed(1)}</b>` });
    else if (opts.value !== false) cols.push({ k: "v", label: pts ? "Proj" : "Value", cls: "r num vc", title: pts ? "Season pace: this season's scoring per game blended with the projection, over a full season" : "Summed category z-scores", sort: (p) => p.v, html: (p) => `<b>${p.v == null ? "-" : p.v.toFixed(pts ? 0 : 1)}</b>` });
    if (pts && wkOf == null && sport.data && sport.data.lines && sport.data.lines.proj && sport.data.lines.proj.ros) cols.push({ k: "ros", label: "ROS", cls: "r num", hide: "s", title: `Projected points for the rest of the season, ${sport.data.lines.proj.weeks} weeks`, sort: (p) => p.ros, html: (p) => (p.ros == null ? `<span class="ps">-</span>` : p.ros.toFixed(0)) });
    for (const c of opts.extra || []) cols.push(c);
    if (opts.stats !== false) for (const [i, c] of statColumns(sport, opts.scoring).entries()) {
      if ((compact || lineAll) && (c.pos || c.group)) continue;
      // the week's projections: the Wk column already is the points, and a week is one game
      if (sport.statView === "week" && hasWeek(sport) && (c.fpts || c.fpg || c.col === "g" || c.col === "gp")) continue;
      if (opts.group && c.group && c.group !== opts.group) continue;
      if (opts.group && c.pos && !c.pos.includes(opts.group)) continue;
      if (!opts.group && c.posOnly) continue;
      // a column the feed doesn't fill (college basketball has no offensive rebounds) is all zeros: it goes
      if (opts.players && emptyCol(sport, c, opts.players)) continue;
      // opts.players: the table's pool, for the least volume a rate stat needs to rank (a table without it ranks every rate)
      const small = (p) => !!opts.players && (c.ratio ? (rateVol(sport, p, c) || 0) < rateFloor(sport, c, opts.players)
        : PER_GAME.test(c.line || "") && c.col !== "gp" && !c.fpts && !c.fpg ? fewGames(gamesOf(sport, p, c.line), gamesFloor(sport, c.line, opts.players)) : false);
      // the draft room on a phone, and a league's player lists (opts.gpHide): games played gives way to the numbers
      // that score
      const gpCol = c.col === "gp" || (c.col === "g" && !c.title);
      cols.push({ k: "s" + i, gp: gpCol, fpg: !!c.fpg, label: c.label, title: c.title || STAT_TITLE[c.label] || "", cls: gpCol ? "r num st gpc" : "r num st", hide: (opts.compact || opts.gpHide) && gpCol ? "s" : c.hide, asc: !!c.low, sort: (p) => (small(p) ? null : statCell(sport, p, c)),
        html: (p) => { const v = statCell(sport, p, c); return v == null ? `<span class="ps">-</span>` : small(p) ? `<span class="ps" title="Small sample: too little volume to rank">${c.fmt(v)}</span>` : v === 0 && !c.fpts && !c.fpg ? `<span class="zero">${c.fmt(v)}</span>` : c.fmt(v); } });
    }
    // the draft room's All view in football: the season's key stats as one line, instead of a wide empty name column
    if ((compact || lineAll) && opts.stats !== false && (sport.statView !== "proj" || hasProj(sport)) && statSet(sport) === "std" && (sport.key === "nfl" || sport.key === "cfb"))
      cols.push({ k: "fbl", label: sport.statView === "week" && hasWeek(sport) ? `Week ${sport.weekOf}` : sport.statView === "prev" ? `${sport.data.prev}` : sport.statView === "proj" ? "Projected" : "Season", td: "fbl-c", hide: "s", title: "His key stats at his position", html: (p) => fbLine(sport, p) });
    if (opts.actions) cols.push({ k: "act", label: '<span class="sr">Actions</span>', raw: true, cls: "r act", html: opts.actions });
    return (opts.lead || []).concat(cols);
  }
  // Position chips across the top of a player list; groups (Hitters, Pitchers) when the sport has them.
  // the lineup's spots that take more than one position (FLEX, SFLEX), as chips of their own; not one that takes anyone,
// and not one named for a position (the expansion draft's PG spot also takes an SG), which already has its chip
  const flexChips = (sport, lineup) => [...new Set(lineup || [])].filter((sl) => { const v = sport.slots[sl]; return !sport.positions.includes(sl) && Array.isArray(v) && v.length > 1 && sport.positions.some((x) => !v.includes(x) && x !== "UT"); }).map((sl) => ["s:" + sl, sl]);
  // `need`: chip value -> starting spots still open there; those chips get a count, so a phone shows what you need
  function posFilter(sport, cur, extra = [], lineup, need) {
    extra = flexChips(sport, lineup).concat(extra);
    const groups = sport.groups ? Object.keys(sport.groups).map((k) => ["g:" + k, (sport.groupLabels || {})[k] || ({ bat: "Hitters", pit: "Pitchers" })[k] || k]) : [];
    // rookies get their own chip when the pool flags them (a dynasty's rookie draft starts on it)
    const rk = sport.data && (sport.data.players || []).some((p) => p.rk) ? [["rk", "Rookies"]] : [];
    // a position no starting spot takes (K in a league without kickers) gets no chip: those players can't be drafted
    const starts = (x) => !Array.isArray(lineup) || !lineup.length || lineup.some((sl) => { const ok = sport.slots[sl]; return sl !== "BN" && (ok === "*" || (Array.isArray(ok) && ok.includes(x))); });
    const all = [["", "All"]].concat(groups, sport.positions.filter((x) => x !== "UT" && starts(x)).map((x) => [x, x]), rk, extra);
    const nd = (v) => (need && v && need[v] ? need[v] : 0);
    return `<div class="chips" role="group" aria-label="Positions">${all.map(([v, l]) => `<button type="button" data-fpos="${esc(v)}" aria-pressed="${v === (cur || "")}"${nd(v) ? ` class="needed"` : ""}>${esc(l)}${nd(v) ? `<i class="pf-need" aria-hidden="true">${nd(v)}</i><span class="sr">, you need ${nd(v)}</span>` : ""}</button>`).join("")}</div>`;
  }
  const search = (st, ph = "Search players") => `<label class="sr" for="fk-q">${esc(ph)}</label><input type="search" id="fk-q" placeholder="${esc(ph)}" value="${esc(st.q || "")}" autocomplete="off">`;
  function passes(sport, p, st) {
    if (st.q) { const q = st.q.trim().toLowerCase(); if (q && !p.n.toLowerCase().includes(q) && String(p.t).toLowerCase() !== q) return false; }
    if (st.pos === "rk") { if (!p.rk) return false; }
    else if (st.pos) {
      if (st.pos.startsWith("g:")) { const g = sport.groups[st.pos.slice(2)]; if (!S.positions(p).some((x) => g.includes(x))) return false; }
      else if (st.pos.startsWith("s:")) { if (!S.fits(sport, p, st.pos.slice(2))) return false; }
      else if (!S.positions(p).includes(st.pos)) return false;
    }
    if (st.team && p.t !== st.team) return false;
    // college: a conference, or several as "ACC|Big Ten" (the pool file's teams carry each school's)
    if (st.conf) { const ts = sport.data && sport.data.teams, t = ts && !Array.isArray(ts) ? ts[p.t] : null; if (!t || !String(st.conf).split("|").includes(t.conf)) return false; }
    return true;
  }
  // football has no stat groups: the position itself picks the columns (a TE filter drops passing and rushing)
  // The stat group a filter shows: hitters or pitchers for a group chip or one position, and for a lineup spot's chip
  // (UTIL, P) the group every position it takes belongs to, so UTIL shows hitting stats and P pitching
  const groupOf = (sport, st) => {
    if (!st.pos) return null;
    if (!sport.groups) return S.football(sport) ? st.pos : null;
    if (st.pos.startsWith("g:")) return st.pos.slice(2);
    const ps = st.pos.startsWith("s:") ? sport.slots[st.pos.slice(2)] : [st.pos];
    if (!Array.isArray(ps)) return null;
    const gs = new Set(ps.map((x) => Object.keys(sport.groups).find((g) => sport.groups[g].includes(x))));
    return gs.size === 1 ? [...gs][0] || null : null;
  };
  const groupLabel = (sport, key) => (sport.groupLabels || {})[key] || ({ bat: "Hitters", pit: "Pitchers" })[key] || key;
  const playerGroup = (sport, p) => Object.keys(sport.groups || {}).find((k) => S.positions(p).every((x) => sport.groups[k].includes(x))) || Object.keys(sport.groups || {}).find((k) => S.positions(p).some((x) => sport.groups[k].includes(x))) || null;
  const slotGroup = (sport, sl) => { const v = sport.slots[sl]; return Array.isArray(v) ? Object.keys(sport.groups || {}).find((k) => v.every((x) => sport.groups[k].includes(x))) || null : null; };

  const LABELS = { gp: "GP", g: "G", gs: "GS", min: "MIN", fgm: "FGM", fga: "FGA", ftm: "FTM", fta: "FTA", tpm: "3PM", pts: "PTS", reb: "REB", ast: "AST", stl: "STL", blk: "BLK", tov: "TO",
    pa: "PA", ab: "AB", r: "R", h: "H", hr: "HR", rbi: "RBI", sb: "SB", tb: "TB", bb: "BB", avg: "AVG", obp: "OBP", ops: "OPS", ip: "IP", w: "W", l: "L", sv: "SV", hld: "HLD", k: "K", er: "ER", era: "ERA", whip: "WHIP", qs: "QS",
    pass_cmp: "Cmp", pass_att: "Att", pass_yd: "Pass yd", pass_td: "Pass TD", pass_int: "INT", rush_att: "Car", rush_yd: "Rush yd", rush_td: "Rush TD", rec: "Rec", rec_tgt: "Targets", rec_yd: "Rec yd", rec_td: "Rec TD", fum_lost: "Fum",
    fgm_50p: "50+", xpmiss: "XP miss", fum_rec: "Fum rec", yds_allow: "Yds allowed", idp_tkl_solo: "Solo", idp_tkl_ast: "Ast tkl", idp_sack: "Sacks", idp_tkl_loss: "TFL",
    idp_qb_hit: "QB hits", idp_int: "INT", idp_ff: "FF", idp_fum_rec: "FR", idp_pass_def: "PD", idp_def_td: "TD", xpm: "XPM", def_td: "Def TD", def_int: "Def INT", def_sack: "Sacks", pts_allow: "Pts allowed", pts_std: "Std pts", pts_half_ppr: "Half PPR", pts_ppr: "PPR" };
  const label = (c) => LABELS[c] || c.toUpperCase();
  // a college player's class
  const YR = { Fr: "freshman", So: "sophomore", Jr: "junior", Ju: "junior", Se: "senior", Sr: "senior", Gr: "graduate student", RS: "redshirt" };
  // The player card. opts: { actions (html), note (html), scoring, status (html) }
  // A small sample: his games on his main line are under 40% of the most anyone in the pool has played (value.js
  // gamesMax), once the season is four games in. { g, of } or null. Rates from a few games swing a lot.
  function sampleOf(sport, p) {
    const gm = sport && sport.gMax; if (!gm || !p || !p.l) return null;
    let best = null;
    for (const [k, x] of Object.entries(gm)) {
      if (!p.l[k]) continue;
      const g = S.stat(sport, p, k, x.col) || 0;
      if (!best || g / x.hi > best.g / best.of) best = { g, of: x.hi };
    }
    return best && best.of >= 4 && best.g > 0 && best.g < 0.4 * best.of ? best : null;
  }
  const sampleTag = (sport, p) => { if (sport.statView === "week" && hasWeek(sport)) return ""; const s = sampleOf(sport, p); return s ? ` <span class="tag ss" title="Small sample: ${s.g} of ${s.of} games so far">${s.g} G</span>` : ""; };
  // a football card's stat lines: the columns for his position, in reading order (a receiver's passing and a back's
  // first downs stay out), and the league's own fantasy points rather than every scoring's
  const FB_CARD = (() => {
    const rush = ["rush_att", "rush_yd", "rush_td"], rec = ["rec_tgt", "rec", "rec_yd", "rec_td"], idp = ["idp_tkl_solo", "idp_tkl_ast", "idp_tkl_loss", "idp_sack", "idp_qb_hit", "idp_int", "idp_pass_def", "idp_ff", "idp_fum_rec", "idp_def_td"];
    return { QB: ["g", "pass_cmp", "pass_att", "pass_yd", "pass_td", "pass_int", ...rush, "fum_lost"], RB: ["g", ...rush, ...rec, "fum_lost"], WR: ["g", ...rec, ...rush, "fum_lost"], TE: ["g", ...rec, ...rush, "fum_lost"],
      K: ["g", "fgm", "fga", "fgm_50p", "xpm", "xpmiss"], DEF: ["g", "def_sack", "def_int", "fum_rec", "def_td", "pts_allow", "yds_allow"], DL: ["g", ...idp], LB: ["g", ...idp], DB: ["g", ...idp] };
  })();
  const HOOPS_MINOR = new Set(["oreb", "dreb", "pf", "tpa", "pm", "dd", "td"]);
  // baseball's bookkeeping columns: on the card only when the league scores them
  const MLB_MINOR = new Set(["ibb", "hbp", "sf", "cs", "outs", "bf"]);
  // his height and weight (p.ht in inches, p.wt in pounds), for the card's header
  const bodyOf = (p) => { const h = +p.ht, w = +p.wt, out = []; if (h > 48 && h < 96) out.push(`${Math.floor(h / 12)}'${Math.round(h % 12)}"`); if (w > 80 && w < 450) out.push(`${Math.round(w)} lbs`); return out.length ? `, ${out.join(", ")}` : ""; };
  const commas = (txt, v) => (Math.abs(v) >= 1000 && /^-?\d+$/.test(txt) ? Number(txt).toLocaleString("en-US") : txt);
  /* ---------- tracking data on the player card: Statcast (MLB), Next Gen Stats (NFL), NHL Edge ---------- */
  // Each hub pulls its sport's tracking file daily (mlb/data/savant.json, nfl/data/ngs.json, nhl/data/edge.json). The
  // card leaves a slot naming the player; once the card is open, the slot fills from the file (fetched once).
  // MLB and NHL ids are the leagues' own ids, as the hubs use; NFL players match on ESPN id; NBA players through the
  // tracking file's own map from Draft Lab ids to NBA ids (tools/nba_tracking.py matches them by name).
  // card-sized copies (tools/track_cards.py), with the hub's full file as the fallback
  const TRACK = { mlb: "/mlb/data/savant_card.json", nfl: "/nfl/data/ngs.json", nhl: "/nhl/data/edge_card.json", nba: "/nba/data/tracking_card.json" }, trackFiles = {};
  const TRACK_FULL = { mlb: "/mlb/data/savant.json", nhl: "/nhl/data/edge.json", nba: "/nba/data/tracking.json" };
  const getJson = (u) => fetch(u, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const trackFile = (k) => trackFiles[k] || (trackFiles[k] = getJson(TRACK[k]).then((j) => j || (TRACK_FULL[k] ? getJson(TRACK_FULL[k]) : null)).then((j) => {
    if (j && k === "nfl") { j.byEspn = {}; ["qb", "rb", "rec"].forEach((g) => Object.values(j[g] || {}).forEach((d) => { if (d.e) j.byEspn[d.e] = { g, d }; })); }
    return j;
  }));
  function trackSlot(sport, p) {
    const k = sport && sport.key;
    if (!TRACK[k] || !p) return "";
    const id = k === "nfl" ? p.espn : p.id;
    if (!id) return "";
    const ps = S.positions(p);
    const pit = k === "mlb" && ps.some((x) => /^(SP|RP|P)$/.test(x)) && !ps.some((x) => /^(C|1B|2B|3B|SS|OF|LF|CF|RF|DH|UT|IF)$/.test(x));
    return `<div class="pc-track" data-tk="${k}" data-tid="${esc(id)}"${pit ? ' data-pit="1"' : ""}${k === "nhl" && ps.includes("G") ? ' data-g="1"' : ""} hidden></div>`;
  }
  // a chip: [label, value text ("" for a percentile alone), percentile or null, tooltip]
  const trkChip = ([label, txt, pc, tip]) => (txt == null || (txt === "" && pc == null) ? "" : `<span class="pc-trk"${tip ? ` title="${esc(tip)}"` : ""}><small>${esc(label)}</small>${txt ? `<b>${txt}</b>` : ""}${pc != null ? `<i class="${pc >= 70 ? "hi" : pc <= 30 ? "lo" : ""}">${ord(pc)}</i>` : ""}</span>`);
  const r3 = (v) => (v == null ? null : v.toFixed(3).replace(/^0/, "")), fx = (v, d) => (v == null ? null : v.toFixed(d));
  const sgn = (n, d) => (n == null ? null : (n > 0 ? "+" : "") + n.toFixed(d));
  function trackHtml(k, j, el) {
    const id = el.dataset.tid;
    if (k === "mlb") {
      const pit = !!el.dataset.pit, d = (pit ? j.pit : j.bat)[id] || (pit ? j.bat : j.pit)[id];
      if (!d) return "";
      const P = d.pct || {}, x = d.x || [], isP = d === j.pit[id];
      let chips, luck = "";
      if (isP) {
        chips = [["xERA", fx(x[8], 2), P.xera, "Expected ERA, from the quality of contact he allowed, strikeouts and walks"], ["ERA", fx(x[7], 2), null], ["K%", "", P.k_percent, "Strikeout rate, as a percentile"], ["Whiff%", "", P.whiff_percent, "Swings and misses, as a percentile"], ["Barrels allowed", "", P.brl_percent, "How rarely he allows barrels, as a percentile"], ["Fastball velo", "", P.fb_velocity, "As a percentile"]];
        if (x[7] != null && x[8] != null && Math.abs(x[7] - x[8]) >= 0.75) luck = x[7] > x[8] ? "His ERA ran well above his xERA, so he's due for better." : "His ERA ran well below his xERA, so he's due for worse.";
      } else {
        chips = [["xwOBA", r3(x[6]), P.xwoba, "Expected weighted on-base average, from quality of contact, strikeouts and walks"], ["xBA", r3(x[2]), P.xba], ["Barrel%", d.ev ? fx(d.ev[3], 1) : null, P.brl_percent], ["Avg EV", d.ev ? fx(d.ev[0], 1) : null, P.exit_velocity, "Average exit velocity, mph"], ["Bat speed", d.bt ? fx(d.bt[0], 1) : null, P.bat_speed, "mph"], ["Sprint", d.spd ? fx(d.spd[0], 1) : null, P.sprint_speed, "Feet per second"]];
        if (x[5] != null && x[6] != null && Math.abs(x[5] - x[6]) >= 0.025) luck = x[5] < x[6] ? `His wOBA (${r3(x[5])}) trailed his xwOBA, so he's due for better.` : `His wOBA (${r3(x[5])}) beat his xwOBA, so he's due for worse.`;
      }
      return trackBlock("Statcast", j.season, chips, luck, "/mlb/#/statcast" + (isP ? "?k=p" : ""));
    }
    if (k === "nfl") {
      const h = j.byEspn && j.byEspn[id];
      if (!h) return "";
      const cols = (j.cols || {})[h.g] || [], v = (c) => { const i = cols.indexOf(c); return i >= 0 ? h.d.x[i] : null; }, pc = (c) => (h.d.pct || {})[c];
      const pcts = (c) => (v(c) == null ? null : fx(v(c), 1) + "%");
      const chips = h.g === "qb" ? [["CPOE", sgn(v("cpoe"), 1), pc("cpoe"), "Completion % over expected"], ["Rating", fx(v("rate"), 1), pc("rate")], ["Air yds/att", fx(v("iay"), 1), null], ["Time to throw", fx(v("ttt"), 2), null, "Seconds from snap to release"]]
        : h.g === "rb" ? [["Yds over exp./carry", sgn(v("ryoe_att"), 2), pc("ryoe_att"), "Rush yards over expected per carry"], ["Beat expected", pcts("beat"), pc("beat"), "Share of carries that gained more than expected"], ["8+ in box", pcts("box8"), null, "Share of carries against a stacked box"]]
        : [["Separation", fx(v("sep"), 2), pc("sep"), "Yards from the nearest defender when the ball arrives"], ["YAC over exp.", sgn(v("yacoe"), 2), pc("yacoe")], ["Air yds share", pcts("share"), pc("share"), "His share of his team's intended air yards"], ["Catch rate", pcts("catch"), pc("catch")]];
      return trackBlock("Next Gen Stats", j.season, chips, "", "/nfl/#/ngs?g=" + (h.g === "qb" ? "QB" : h.g === "rb" ? "RB" : h.d.pos));
    }
    if (k === "nba") {
      const nid = (j.dl || {})[id], d = nid && j.p[nid];
      if (!d) return "";
      const v = (c) => { const i = (j.cols || []).indexOf(c); return i >= 0 ? d.x[i] : null; }, pc = (c) => (d.pct || {})[c];
      const one = (c) => fx(v(c), 1), pcs = (c) => (v(c) == null ? null : (v(c) * 100).toFixed(1) + "%");
      const chips = [["Drives", one("drv"), pc("drv"), "Drives a game"], ["Touches", one("tch"), pc("tch")], ["Potential ast", one("pot_ast"), pc("pot_ast"), "Passes that would be assists if the shot went in"], ["C&S 3P%", pcs("cs3"), pc("cs3"), "Catch-and-shoot threes"], ["Deflections", one("defl"), pc("defl")], ["Contests", one("contest"), pc("contest")], ["Miles", one("dist"), pc("dist"), "Miles run a game"]];
      return trackBlock("Player tracking", j.season, chips, "", "/nba/#/track");
    }
    if (k === "nhl") {
      const g = !!el.dataset.g, e = (g ? j.g : j.sk)[id];
      if (!e) return "";
      const c = (key, label, f, tip) => { const x = e[key]; return [label, x ? f(x[0]) : null, x ? x[1] : null, tip]; };
      const pct = (v) => (v * 100).toFixed(1) + "%", int = (v) => String(Math.round(v)), d1 = (v) => v.toFixed(1);
      const chips = g ? [c("all.savePctg", "Sv%", r3), c("high.savePctg", "High-danger Sv%", r3, "Save % on shots from the slot and crease"), c("goalsAgainstAvg", "GAA", (v) => v.toFixed(2)), c("gamesAbove900", ".900+ games", pct)]
        : [c("speedMax", "Top speed", d1, "mph"), c("burstsOver20", "20+ mph bursts", int), c("topShotSpeed", "Hardest shot", d1, "mph"), c("offensiveZonePctg", "O-zone time", pct), c("sog.high.shots", "High-danger shots", int)];
      const yr = j.season ? j.season.slice(0, 4) + "-" + j.season.slice(6) : "";
      return trackBlock("NHL Edge", yr, chips, "", "/nhl/#/edge?g=" + (g ? "G" : "F"));
    }
    return "";
  }
  const trackBlock = (title, season, chips, note, link) => `<div class="pc-line pc-trackrow"><div class="pc-trkh"><span class="ps"><b>${esc(title)}</b>${season ? `, ${esc(String(season))}` : ""}</span><a class="ps" href="${link}">Leaderboard</a></div><div class="pc-trks">${chips.map(trkChip).join("")}</div>${note ? `<div class="ps pc-trknote">${esc(note)}</div>` : ""}</div>`;
  // The rankings' Tracking column: each player's headline tracking number for his position, with its percentile
  // (MLB xwOBA or xERA, NFL CPOE / yards over expected / separation, NHL top speed or high-danger save %, NBA
  // deflections). Sorts on the percentile. Resolves to [] for a sport without a tracking file.
  async function trackColumns(sport) {
    const k = sport && sport.key;
    if (!TRACK[k]) return [];
    const j = await trackFile(k);
    if (!j) return [];
    const ix = (cols, c) => (cols || []).indexOf(c);
    const pick = (p) => {
      const ps = S.positions(p);
      if (k === "mlb") {
        const pit = ps.some((x) => /^(SP|RP|P)$/.test(x)) && !ps.some((x) => /^(C|1B|2B|3B|SS|OF|LF|CF|RF|DH|UT)$/.test(x));
        const d = (pit ? j.pit : j.bat)[p.id]; if (!d || !d.x) return null;
        const P = d.pct || {};
        if (pit) { const v = d.x[8], e = d.x[7]; return v == null ? null : { label: "xERA", txt: v.toFixed(2), pc: P.xera, tag: e != null && e - v >= 0.75 ? "due" : e != null && e - v <= -0.75 ? "lucky" : null, why: e != null ? "ERA " + e.toFixed(2) + " vs. xERA " + v.toFixed(2) : "" }; }
        const v = d.x[6], w = d.x[5]; return v == null ? null : { label: "xwOBA", txt: r3(v), pc: P.xwoba, tag: w != null && w - v <= -0.025 ? "due" : w != null && w - v >= 0.025 ? "lucky" : null, why: w != null ? "wOBA " + r3(w) + " vs. xwOBA " + r3(v) : "" };
      }
      if (k === "nfl") {
        const h = j.byEspn && j.byEspn[p.espn]; if (!h) return null;
        const c = { qb: ["cpoe", "CPOE", 1], rb: ["ryoe_att", "Yds over exp./carry", 2], rec: ["sep", "Separation", 2] }[h.g], i = ix((j.cols || {})[h.g], c[0]), v = i >= 0 ? h.d.x[i] : null;
        return v == null ? null : { label: c[1], txt: (c[0] !== "sep" && v > 0 ? "+" : "") + v.toFixed(c[2]), pc: (h.d.pct || {})[c[0]] };
      }
      if (k === "nhl") {
        const g = ps.includes("G"), e = (g ? j.g : j.sk)[p.id], m = e && e[g ? "high.savePctg" : "speedMax"];
        return m ? { label: g ? "High-danger Sv%" : "Top speed", txt: g ? r3(m[0]) : m[0].toFixed(1), pc: m[1] } : null;
      }
      if (k === "nba") {
        const nid = (j.dl || {})[p.id], d = nid && j.p[nid], i = ix(j.cols, "defl"); if (!d || i < 0 || d.x[i] == null) return null;
        return { label: "Deflections", txt: d.x[i].toFixed(1), pc: (d.pct || {}).defl };
      }
      return null;
    };
    const memo = new Map(), get = (p) => { if (!memo.has(p.id)) memo.set(p.id, pick(p)); return memo.get(p.id); };
    const title = { mlb: "Statcast: xwOBA for hitters, xERA for pitchers (last season), with its percentile. Due or Lucky when his results ran well off his expected stats", nfl: "Next Gen Stats: CPOE for quarterbacks, rush yards over expected per carry for backs, separation for receivers, with the percentile at his position", nhl: "NHL Edge: top skating speed for skaters, high-danger save % for goalies, with the league percentile", nba: "NBA tracking: deflections a game, with the percentile among regulars" }[k];
    return [{ k: "trk", label: "Tracking", cls: "r num trkc", hide: "s", title, sort: (p) => { const t = get(p); return t && t.pc != null ? t.pc : -1; },
      html: (p) => { const t = get(p); if (!t) return '<span class="ps">-</span>';
        return `<span class="trk" title="${esc(t.label + " " + t.txt + (t.pc != null ? ", " + ord(t.pc) + " percentile" : "") + (t.why ? ". " + t.why : ""))}">${t.tag ? `<span class="trk-${t.tag}">${t.tag === "due" ? "Due" : "Lucky"}</span>` : ""}<b>${esc(t.txt)}</b>${t.pc != null ? `<i class="${t.pc >= 70 ? "hi" : t.pc <= 30 ? "lo" : ""}">${t.pc}</i>` : ""}</span>`; } }];
  }
  function fillTrack(root) {
    $$(".pc-track[data-tk]", root).forEach((el) => {
      const k = el.dataset.tk;
      trackFile(k).then((j) => {
        if (!el.isConnected) return;
        const h = j && trackHtml(k, j, el);
        const state = el.nextElementSibling;
        if (state && state.classList.contains("track-state")) {
          state.hidden = !!h;
          if (!h) state.textContent = "Tracking data is unavailable for this player.";
        }
        if (h) { el.innerHTML = h; el.hidden = false; }
      });
    });
  }
  // Recent games on any card, from the hubs' game log (assets/gamelog.js, which reads ESPN's): a slot in Overview that
  // fills once the card is on the page, and takes itself away when ESPN has no games for him. By ESPN id where the
  // pool has one (NBA, NFL, both colleges), by name for MLB and NHL. The file loads the first time a card needs it.
  const GL_LEAGUE = { nba: "nba", nfl: "nfl", mlb: "mlb", nhl: "nhl", cbb: "ncaab", cfb: "ncaaf" };
  const realPlayer = (p) => !!(p && p.n && p.id) && !S.positions(p).some((x) => x === "DEF");   // a team defense has no card of its own elsewhere
  const gameLogSlot = (sport, p) => (GL_LEAGUE[sport.key] && realPlayer(p) ? `<div class="pc-glslot" data-gl="${GL_LEAGUE[sport.key]}" data-espn="${esc(p.espn || "")}" data-name="${esc(p.n)}"></div>` : "");
  // His team's next game and its line, read from the hubs' own schedule files (the NBA and NHL Hubs' tonight.json, the
  // NFL Hub's games.json and betting.json), so the card and the hub can't disagree. Other sports have no line to show.
  const NG_ESPN = { nba: { BKN: "BRK", CHA: "CHO", GS: "GSW", NO: "NOP", NY: "NYK", PHX: "PHO", SA: "SAS", WSH: "WAS", UTAH: "UTA" }, nhl: { LA: "LAK", NJ: "NJD", SJ: "SJS", TB: "TBL" }, nfl: {} };
  const NG_HUB = { nba: "NBA", nhl: "NHL", nfl: "NFL" };
  const nextSlot = (sport, p) => (NG_ESPN[sport.key] && p && p.t && p.t !== "FA" ? `<div class="pc-next" data-ng="${sport.key}" data-t="${esc(p.t)}" hidden></div>` : "");
  // the latest headlines that name him: the shared slot (assets/pcard.js fills it from data/news-<sport>.json)
  const newsSlotOf = (sport, p) => (window.PCard && window.PCard.newsSlot && p && p.id != null ? window.PCard.newsSlot(sport.key, p.id, true) : "");
  const ngLoad = {};
  // { team: { at, when, a, h, line, ou, href } } for each team's next game that hasn't started
  function nextGames(k) {
    return (ngLoad[k] = ngLoad[k] || (async () => {
      const get = (u) => fetch(u, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const by = {}, now = Date.now(), put = (t, g) => { if (!by[t] || g.at < by[t].at) by[t] = g; };
      if (k === "nfl") {
        const [G, B] = await Promise.all([get("/nfl/data/games.json"), get("/nfl/data/betting.json")]);
        // a game: [type, week, date, away, home, away score, home score, the home team's line, neutral, , kickoff Eastern]
        ((G && G.games) || []).forEach((g) => {
          if (g[5] != null) return;
          const time = g[10] || "13:00", at = Date.parse(`${g[2]}T${time}:00-05:00`);
          if (!(at > now - 36e5)) return;
          const d = new Date(`${g[2]}T12:00:00Z`), hm = time.split(":").map(Number);
          const when = `${d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })}, ${((hm[0] + 11) % 12) + 1}:${String(hm[1]).padStart(2, "0")} ${hm[0] < 12 ? "AM" : "PM"} ET`;
          const bet = B && B.games && B.games[`${g[2]}|${g[3]}|${g[4]}`], tot = bet && bet.an && bet.an.tot ? bet.an.tot[0] : null;
          const v = g[7] != null ? g[7] : bet && bet.an && bet.an.sp && bet.an.sp[0] != null ? -bet.an.sp[0] : null;   // as the NFL Hub does: the betting feed's line until nflverse posts one
          const o = { at, when, a: g[3], h: g[4], line: v == null ? "" : Math.abs(v) < 0.25 ? "Pick'em" : `${v > 0 ? g[4] : g[3]} -${Math.abs(v)}`, ou: tot, href: `/nfl/#/game/${g[3]}-${g[4]}?w=${g[1]}` };
          put(g[3], o); put(g[4], o);
        });
      } else {
        const T = await get(`/${k}/data/tonight.json`), map = NG_ESPN[k], code = (ab) => map[ab] || ab;
        ((T && T.games) || []).forEach((g) => {
          const at = Date.parse(g.at);
          if (g.st !== "pre" || !(at > now - 36e5) || !g.a || !g.h) return;
          if (g.a.ab === "TBD" || g.h.ab === "TBD") return;      // a bracket game nobody's in yet (the NBA Cup's knockout rounds)
          const line = g.line ? String(g.line).replace(/^\S+/, (ab) => code(ab)) : "";
          const o = { at, when: new Date(at).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }), a: code(g.a.ab), h: code(g.h.ab), line, ou: g.ou, href: `/${k}/#/game/${g.id}` };
          put(o.a, o); put(o.h, o);
        });
      }
      return by;
    })());
  }
  function fillNext(root) {
    $$(".pc-next[data-ng]", root).forEach((el) => {
      const k = el.dataset.ng, t = el.dataset.t;
      nextGames(k).then((by) => {
        const g = by[t];
        if (!el.isConnected) return;
        if (!g) return el.remove();
        el.removeAttribute("data-ng");
        el.innerHTML = `<b>Next game</b><span>${t === g.h ? "vs" : "at"} ${esc(t === g.h ? g.a : g.h)}, ${esc(g.when)}</span>${g.line ? `<span>${esc(g.line)}</span>` : ""}${g.ou != null ? `<span>O/U ${esc(g.ou)}</span>` : ""}<a href="${esc(g.href)}" target="_blank" rel="noopener">Preview in the ${NG_HUB[k]} Hub &rarr;</a>`;
        el.hidden = false;
      });
    });
  }
  let glLoad = null;
  function fillGameLog(root) {
    const slots = $$(".pc-glslot[data-gl]", root);
    if (!slots.length) return;
    glLoad = glLoad || new Promise((res) => {
      if (window.GameLog) return res();
      const sc = document.createElement("script"); sc.src = "/assets/gamelog.js"; sc.onload = sc.onerror = () => res(); document.head.appendChild(sc);
    });
    glLoad.then(() => slots.forEach((el) => {
      if (!el.isConnected) return;
      if (!window.GameLog) return el.remove();
      el.outerHTML = window.GameLog.slot({ league: el.dataset.gl, espn: el.dataset.espn || "", name: el.dataset.name, rows: 3 });
    }));
  }
  // The same player in his sport's hub (/nba/, /nfl/ and the rest), in a new tab so a draft room stays open. The hub
  // opens his card from ?card=, and its search box with his name typed when it doesn't carry him (assets/search.js,
  // Search.miss). The NFL hub keys players by the league's ids, so it's sent his ESPN id.
  const HUBS = { nba: ["nba", "NBA Hub"], nfl: ["nfl", "NFL Hub"], mlb: ["mlb", "MLB Hub"], nhl: ["nhl", "NHL Hub"], cbb: ["cbb", "NCAAB Hub"], cfb: ["cfb", "NCAAF Hub"] };
  const hubLink = (sport, p) => {
    const h = HUBS[sport.key], id = h && realPlayer(p) ? (sport.key === "nfl" ? p.espn : p.id) : null;
    return id ? `<a class="pc-hub" href="/${h[0]}/?${new URLSearchParams({ card: id, n: p.n })}" target="_blank" rel="noopener">Open in the ${h[1]} <span aria-hidden="true">→</span></a>` : "";
  };
  // What the rest of the fantasy world thinks of him, from the market file (value.js market(): p.mk) and, in a dynasty
  // league, the outside consensus and his age outlook (value.js dynasty(): p.cons, p.dyn). Numbers already in the
  // card's headline row (the draft room's ECR, say) stay out.
  // The card's value number. Points: his projection (or this week's). Categories: a z-score total means little at a
  // glance, so it names the two categories he helps most instead ("HR, SB"), with the total on hover.
  function valueCell(sport, sc, p) {
    if (sc.type === "points") return [sport.weekOf != null ? `Week ${sport.weekOf}` : "Projection", p.v == null ? "-" : sport.weekOf != null ? (p.v / 17).toFixed(1) : String(Math.round(p.v))];
    const best = p.zc && sc.cats ? sc.cats.filter((c) => p.zc[c.k] != null && p.zc[c.k] >= 0.5).sort((a, b) => p.zc[b.k] - p.zc[a.k]).slice(0, 2).map((c) => c.label) : [];
    return best.length ? ["Best categories", best.join(", ")] : ["Value", p.v == null ? "-" : p.v.toFixed(1)];
  }
  // a prospect with no big-league value goes by his place on the prospect board (P12), as the rankings table shows him
  const proRank = (p) => (p.pro && p.prk && !(p.v > 0) ? `P${p.prk}` : p.rank);
  function marketBlock(sport, p, stats, opts = {}) {
    const mk = p.mk || {}, m = sport.market || {}, ros = m.fp === "rest of season", fpL = ros ? "ECR (ROS)" : "ECR";
    const shown = new Set((stats || []).map((x) => String(x[0])));
    const k = (n) => (n >= 1e4 ? `${Math.round(n / 1000)}K` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));
    const chips = [
      mk.fp && !shown.has(fpL) && !shown.has("ECR") && [fpL, `#${mk.fp}`, null, `FantasyPros expert consensus${ros ? ", rest of season" : ""}${m.fpType && m.fpType !== "ALL" ? `, ${m.fpType.toLowerCase()} scoring` : ""}`],
      mk.r && !shown.has("ESPN rank") && ["ESPN rank", `#${mk.r}`, null, "ESPN's rank for this kind of scoring"],
      mk.adp && !ros && ["ADP", mk.adp.toFixed(1), null, "Average draft position in ESPN leagues"],
      mk.tr && ["Trade value", `#${mk.tr}`, null, "His rank by FantasyCalc's values from real trades this season"],
      mk.own != null && ["Rostered, ESPN", `${mk.own >= 99.95 ? "100" : mk.own.toFixed(mk.own >= 10 ? 0 : 1)}%`, null, "Share of ESPN leagues with him on a roster"],
      mk.add && ["Adds, last day", k(mk.add), null, "Sleeper leagues that picked him up in the last 24 hours"],
      p.cons && ["Dynasty consensus", `#${p.cons}`, null, "His place in outside dynasty rankings (FantasyPros, FantasyCalc)"],
      p.dyn != null && Math.abs(p.dyn - 1) >= 0.03 && ["Age outlook", `${p.dyn > 1 ? "↑" : "↓"} ${p.dyn.toFixed(2)}`, null, "How age moves his value over the next five seasons: above 1 he's still climbing, below 1 he's fading"]
    ].filter(Boolean);
    // Yahoo's % rostered and its change over the week (data/own-<sport>.json, pulled daily for the pro sports) fills in
    // once the card is open (fillYahooOwn). A box with nothing else in it stays hidden until it does.
    const yown = YOWN.has(sport.key) && opts.yahooOwn !== false && p.id != null && !String(p.id).includes(":") ? `<span class="pc-trk" data-yown="${esc(p.id)}" data-ys="${sport.key}" hidden></span>` : "";
    return chips.length || yown ? `<div class="pc-line pc-trackrow pc-mkt"${chips.length ? "" : " hidden"}><div class="pc-trkh"><span class="ps"${m.source ? ` title="${esc(m.source)}"` : ""}><b>Market</b></span></div><div class="pc-trks">${chips.map(trkChip).join("")}${yown}</div></div>` : "";
  }
  // A prospect (sports.js prospects: p.pro, his rank on the board p.prk, and for baseball FanGraphs' FV, ETA and level)
  function prospectBlock(sport, p) {
    if (!p.pro || !p.prk) return "";
    const mlb = sport.key === "mlb";
    const chips = [["Rank", `#${p.prk}`, null, mlb ? "FanGraphs' The Board" : "Big Board consensus"], p.fv && ["Future value", esc(p.fv), null, "FanGraphs' Future Value, on the 20-80 scouting scale"], p.eta && ["ETA", esc(p.eta), null, "When FanGraphs expects him in the majors"], p.lv && ["Level", esc(p.lv)]].filter(Boolean);
    const link = mlb ? `<a class="ps" href="https://www.fangraphs.com/prospects/the-board" target="_blank" rel="noopener">FanGraphs</a>` : `<a class="ps" href="/draft/#${esc(sport.key)}" target="_blank" rel="noopener">Big Board</a>`;
    return `<div class="pc-line pc-trackrow pc-mkt"><div class="pc-trkh"><span class="ps"><b>${mlb ? "Prospect" : "Draft prospect"}</b>${p.bigs === 0 ? ", hasn't reached the majors" : ""}</span>${link}</div><div class="pc-trks">${chips.map(trkChip).join("")}</div></div>`;
  }
  function playerCard(sport, p, opts = {}) {
    const sc = sport.scorings[opts.scoring] || Object.values(sport.scorings)[0];
    const kd = S.positions(p).some((x) => x === "K" || x === "DEF");
    // each stat line as one compact row: a label over each number, the columns the pool has numbers in, a per-game
    // line to one decimal throughout
    const tbl = (title, cells, season = sport.data.season) => (cells.length && cells.length <= 2 ? `<div class="pc-line pc-line-s"><span class="ps"><b>${esc(title)}</b>, ${esc(season)}</span><span>${cells.map(([l, v]) => `<b class="num">${v}</b> <small class="ps">${esc(l)}</small>`).join(" &nbsp; ")}</span></div>` : cells.length ? `<div class="pc-line"><div class="ps"><b>${esc(title)}</b>, ${esc(season)}</div><div class="table-wrap"><table class="t dense pc-tbl"><thead><tr>${cells.map(([l, , t]) => `<th class="r"${t ? ` title="${esc(t)}"` : ""}>${esc(l)}</th>`).join("")}</tr></thead><tbody><tr>${cells.map(([, v]) => `<td class="r num">${v}</td>`).join("")}</tr></tbody></table></div></div>` : "");
    const fb = S.football(sport) ? FB_CARD[S.positions(p)[0]] : null, ptsCol = fb ? sc.col : null;
    const curWeek = +(sport.data && sport.data.week) || 0;
    // basketball's lesser columns (offensive boards, fouls, double-doubles) only when the league scores them
    const hoops = sport.key === "nba" || sport.key === "cbb", scJson = JSON.stringify(sc), scUses = (c) => scJson.includes(`"${c}"`) || scJson.includes(`.${c}"`);
    let bye = null;
    // one stat line; pp is the player, or his last season ({ l: p.l0 }), which reads through the same columns
    const lineHtml = (pp, k, def, season) => {
      // a past week's projection is history; this week's with no games in it is his bye
      if (def.week != null && curWeek && def.week < curWeek) return "";
      const empty = (sport.empty && sport.empty[k]) || new Set(), perGame = /per game/i.test(def.label || "") || /^p?pg$/.test(k);
      // football: his position's columns, then the league's fantasy points (and per game, on a season line)
      const order = fb ? fb.filter((c) => def.cols.includes(c)).concat(ptsCol && def.cols.includes(ptsCol) ? [ptsCol] : []) : def.cols;
      // football: a receiver who never carried it (or a back who was never thrown to) skips that row of zeros
      const pos0 = S.positions(p)[0], quiet = new Set(fb ? [["rush_att", ["rush_att", "rush_yd", "rush_td"], pos0 !== "RB" && pos0 !== "QB"], [def.cols.includes("rec_tgt") ? "rec_tgt" : "rec", ["rec_tgt", "rec", "rec_yd", "rec_td"], pos0 !== "WR" && pos0 !== "TE"]]
        .filter(([lead, , side]) => side && !(S.stat(sport, pp, k, lead) > 0)).flatMap(([, cols]) => cols) : []);
      const minor = (c) => ((hoops && HOOPS_MINOR.has(c)) || (sport.key === "mlb" && MLB_MINOR.has(c))) && !scUses(c);
      const kept = [];
      const cells = order.filter((c) => c !== "eg" && !empty.has(c) && !quiet.has(c) && !minor(c)).map((c) => {
        const v = S.stat(sport, pp, k, c);
        if (v == null || (S.football(sport) && v === 0 && (kd ? /^(pass|rush|rec|fum)/.test(c) : /^(fg|xpm|def_|pts_allow)/.test(c)))) return null;
        const f = /^(avg|obp|ops|slg|svp)$/.test(c) ? S.fmt.r3 : /^(era|whip|gaa)$/.test(c) ? S.fmt.f2 : /^(gp|g|gs)$/.test(c) ? S.fmt.f0 : perGame ? S.fmt.f1 : Number.isInteger(v) || Math.abs(v) >= 100 ? S.fmt.f0 : S.fmt.f1;
        kept.push([c, c === ptsCol ? "Fantasy pts" : label(c)]);
        return [c === ptsCol ? "Fantasy pts" : label(c), commas(f(v), v)];
      }).filter(Boolean);
      if (fb && ptsCol && !def.proj) { const g = S.stat(sport, pp, k, "g"), t = S.stat(sport, pp, k, ptsCol); if (g && t != null) cells.push(["FP/G", S.fmt.f1(t / g)]); }
      // a week's projection with nothing in it but his game count is a bye (the first one coming is the chip)
      if (def.week != null && !cells.some(([l, v]) => l !== "G" && v !== "0" && v !== "0.0")) { if (bye == null) bye = def.week; return ""; }
      const html = tbl(def.label, cells, season || def.season);
      // this week's NFL projection: once he's played, the slot swaps in what he really did (fillWeekActual)
      if (sport.key === "nfl" && def.week != null && def.week === curWeek && html && pp === p) return `<div class="pc-wkslot" data-wk="${def.week}" data-pid="${esc(p.id)}" data-cols="${esc(JSON.stringify(kept))}">${html}</div>`;
      return html;
    };
    const lines = Object.entries(sport.data.lines || {}).filter(([k]) => p.l[k]).map(([k, def]) => lineHtml(p, k, def)).filter(Boolean);
    // his last season (p.l0, the pool's data.prev), on the same lines as this season's
    const prevSeason = sport.data.prev || "last season";
    const past = p.l0 ? Object.entries(sport.data.lines || {}).filter(([k, def]) => Array.isArray(p.l0[k]) && p.l0[k].some((x) => x) && !def.proj && def.week == null).map(([k, def]) => lineHtml({ l: p.l0 }, k, def, p.l0t ? `${prevSeason}, at ${p.l0t}` : prevSeason)).filter(Boolean).join("") : "";
    // his advanced stats this season (football: the ones for his position), each from its category's formula
    const adv = (() => {
      if (!hasAdv(sport)) return "";
      // (an advanced stat built on a column the feed doesn't carry would only ever show a zero)
      const colsOf = (c) => [c.col, c.num, c.den].concat(c.ratio || []).flatMap((x) => (!x ? [] : typeof x === "string" ? [x] : Object.keys(x)));
      const missing = (c) => { const e = sport.empty && sport.empty[c.line]; return !!e && colsOf(c).some((x) => e.has(x)); };
      const mine = S.positions(p), cells = advColumns(sport).filter((c) => !c.pos || c.pos.some((x) => mine.includes(x))).filter((c) => !sport.groups || !c.group || p.l[c.line]).filter((c) => !missing(c)).map((c) => {
        let v;
        if (c.ratio) { const n = S.stat(sport, p, c.line, c.ratio[0]), d = S.stat(sport, p, c.line, c.ratio[1]); v = d ? S.ratioVal(c, n, d) : null; }
        else v = S.stat(sport, p, c.line, c.col);
        return v == null || !Number.isFinite(v) ? null : [c.label, c.fmt(v), c.title];
      }).filter(Boolean);
      return tbl("Advanced", cells);
    })();
    // a league's card leads with the week and the league; the season lines fold away under one heading
    // opts.lines === false: the card already shows his season and projection its own way (a category league's lines)
    // folded (a league's card, which leads with the week): his main line stays open, the rest folds under one heading
    // strength by category (z-scores against the pool) is a detail: it sits at the bottom, folded
    const zs = sc.type === "cats" && p.zc && !opts.noZ ? `<div class="zbars" aria-label="Category strength">${sc.cats.filter((c) => p.zc[c.k] != null).map((c) => { const z = Math.max(-3, Math.min(3, p.zc[c.k])); const w = (Math.abs(z) / 3) * 50; return `<span class="ps"><b>${esc(c.label)}</b></span><span class="zbar"><i class="${z < 0 ? "n" : ""}" style="${z < 0 ? `right:50%;width:${w}%` : `left:50%;width:${w}%`}"></i></span><span class="num ps" style="text-align:right">${z >= 0 ? "+" : ""}${z.toFixed(1)}</span>`; }).join("")}</div>` : "";
    const zsFold = zs ? `<details class="pc-more"><summary>Strength by category</summary><p class="ps" style="margin:6px 0">Against the player pool, in standard deviations</p>${zs}</details>` : "";
    const pastFold = past ? `<details class="pc-more"><summary>Last season, ${esc(prevSeason)}${p.l0t ? `, at ${esc(p.l0t)}` : ""}</summary><div class="stack">${past}</div></details>` : "";
    const stats = opts.stats || [["Overall", proRank(p)], ["Position", esc(p.prank)], valueCell(sport, sc, p), ["Auction", p.$ ? money(p.$) : "-"]];
    // League-specific values can carry trend markup. Keep those details intact in Overview.
    const head = [], details = [];
    for (const [l, v] of stats) {
      if (head.length < 4 && !/[<&]/.test(String(v))) head.push({ l, v });
      else details.push(`<div><small>${esc(l)}</small><b>${v}</b></div>`);
    }
    const sample = sampleOf(sport, p);
    const overview = [opts.week, opts.note, opts.extra, opts.after,
      sample && `<p class="small">Small sample · ${sample.g} of ${sample.of} games played</p>`,
      details.length && `<div class="stat-row pc-stats">${details.join("")}</div>`,
      // opts.recent === false: the card already shows his games its own way (a baseball league's splits and game log)
      prospectBlock(sport, p),
      // at a glance: the market's numbers beside his next game
      (() => { const g = [marketBlock(sport, p, stats, opts), nextSlot(sport, p)].filter(Boolean); return g.length ? `<div class="pc-glance">${g.join("")}</div>` : ""; })(),
      // a league's card brings its own news list (opts.news === false): no second, shorter one
      opts.news === false ? "" : newsSlotOf(sport, p), opts.recent !== false && gameLogSlot(sport, p), zsFold].filter(Boolean).join("");
    const tracking = trackSlot(sport, p), hub = hubLink(sport, p);
    const color = S.teamColor && S.teamColor(sport.key, p.t);
    const logo = opts.logo && p.t && p.t !== "FA" && S.teamLogo && S.teamLogo(sport.key, p.t, 32);
    return window.PCard.html({
      tab: opts.tab, badge: opts.status,
      name: p.n, face: playerAv(sport, p, "lg"), color: color && color.bg,
      team: (logo ? `<img src="${esc(logo)}" alt="" onerror="this.remove()">` : "") + proTeam(sport, p.t),
      // a pro's college (the NFL's p.col) and how many seasons he's been in the league (p.exp, 0 for a rookie)
      meta: [S.positions(p).join(" / "), p.school || (p.col && !sport.college ? p.col : ""), YR[p.yr], p.exp > 0 && `${ord(p.exp + 1)} season`, p.age && `Age ${Math.floor(p.age)}`, bodyOf(p).replace(/^, /, "")],
      chips: [[p.inj, "inj"], [(p.rk || p.exp === 0) && !p.pro && "Rookie", "tag"], [p.dr && `NBA draft prospect #${p.dr}`, "tag"], [bye && `Week ${bye} bye`, ""]], head,
      tabs: [
        // nothing card-specific to say: skip Overview rather than repeat the season line Stats opens with
        { id: "overview", label: "Overview", html: overview ? `<div class="stack">${overview}</div>` : "" },
        { id: "stats", label: "Stats", html: [opts.lines !== false && lines.join(""), projCmpSlot(sport, p), pastFold, adv].filter(Boolean).join("") },
        { id: "tracking", label: "Tracking", html: tracking && tracking + '<p class="ps track-state" aria-live="polite">Loading tracking data…</p>' },
        { id: "contract", label: "Contract", html: contractPanel(sport, p) },
        { id: "draft", label: "Draft", html: opts.draft }
      ],
      // (the link sits above the buttons: on a phone's sheet the buttons stick to the bottom edge)
      foot: [hub && `<p class="pc-hubrow">${hub}</p>`, opts.actions && `<div class="acts pc-acts">${opts.actions}</div>`].filter(Boolean).join("")
    });
  }

  const capMoney = (n) => n == null || !Number.isFinite(+n) ? "—" : +n >= 1e6 ? `$${(+n / 1e6).toFixed(2).replace(/\.?0+$/, "")}M` : `$${Math.round(+n).toLocaleString("en-US")}`;
  function contractPanel(sport, p) {
    if (sport.key === "nba" && realPlayer(p)) return `<div class="pc-nbacon" data-id="${esc(p.id)}" data-t="${esc(p.t || "")}"${Array.isArray(p.sals) ? ` data-sals="${esc(JSON.stringify(p.sals))}"` : ""}><p class="ps">Loading his contract…</p></div>`;
    if (sport.key !== "nhl") return "";
    const c = p.contract;
    if (!c) return `<section class="pc-contract"><h4>NHL contract</h4><p class="ps">No verified contract figure is available for this player yet.</p><a class="ps" href="../nhl/#/contracts?t=${encodeURIComponent(p.t)}">${esc(p.t)} cap sheet →</a></section>`;
    const years = c.seasons || [], salary = years.find((r) => r.season === sport.data.season);
    const rows = years.map((r) => `<tr><td>${esc(r.season)}</td><td class="r num">${capMoney(r.capHit)}${r.retained ? `<sup title="After retained salary">ret</sup>` : ""}</td><td class="r num">${capMoney(r.salary)}</td><td class="r num">${capMoney(r.signingBonus)}</td></tr>`).join("");
    const updated = c.updated && !isNaN(Date.parse(c.updated)) ? new Date(c.updated).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }) : "";
    return `<section class="pc-contract"><div class="pc-contract-h"><h4>NHL contract</h4><span class="tag">${c.estimated ? "Estimate" : "Reported figures"}</span></div>
      <div class="pc-contract-hero"><b>${capMoney(c.capHit)}</b><span>${esc(sport.data.season)} cap hit</span></div>
      <dl class="kv"><dt>Average annual value</dt><dd>${capMoney(c.aav)}</dd>${c.end ? `<dt>Signed through</dt><dd>${esc(c.end)}${c.expiry ? ` · ${esc(c.expiry)}` : ""}</dd>` : ""}${salary && salary.salary != null ? `<dt>Base salary this season</dt><dd>${capMoney(salary.salary)}</dd>` : ""}${c.clause ? `<dt>Trade protection</dt><dd>${esc(c.clause)}</dd>` : ""}</dl>
      ${rows ? `<details class="pc-contract-years"><summary>Year-by-year contract</summary><div class="table-wrap"><table class="t dense"><thead><tr><th>Season</th><th class="r">Cap hit</th><th class="r">Base salary</th><th class="r">Signing bonus</th></tr></thead><tbody>${rows}</tbody></table></div></details>` : ""}
      <p class="ps pc-contract-note">Real NHL contract figures. Fantasy auction values use the league's own budget. Missing figures show a dash.${c.estimated ? " This cap hit is estimated." : ""}</p>
      <div class="pc-contract-links"><a href="../nhl/#/contracts?t=${encodeURIComponent(p.t)}">${esc(p.t)} cap sheet →</a><a href="https://github.com/ehlersio/nhl-contracts" target="_blank" rel="noopener">nhl-contracts · CC0</a>${updated ? `<span>Updated ${esc(updated)}</span>` : ""}</div></section>`;
  }

  // The NBA's contracts, from the cap sheet Hard Cap uses (data/contracts-nba.json: { season, year, cap, players: { id:
  // [this season's salary, next, ...] } }). A Hard Cap league's card already carries his run (p.sals); any other card
  // loads the file the first time it's asked for.
  // An NFL card's projection for the week that's on, swapped for his real line once his game is in the week's box
  // scores (data/weeks-nfl.json, the file leagues score from), so a card on Monday doesn't project Thursday's game.
  let wkF = null;
  function fillWeekActual(root) {
    $$(".pc-wkslot[data-wk]", root).forEach((el) => {
      (wkF = wkF || getJson("/fantasy-kit/data/weeks-nfl.json")).then((f) => {
        if (!el.isConnected) return;
        const wk = el.dataset.wk, w = f && f.weeks && f.weeks[wk], line = w && w.lines && w.lines[el.dataset.pid], cols = (f && f.cols) || [];
        el.removeAttribute("data-wk");
        if (!line || !(line[cols.indexOf("g")] >= 1)) return;
        const cells = JSON.parse(el.dataset.cols || "[]").map(([c, l]) => { const v = line[cols.indexOf(c)]; return cols.indexOf(c) < 0 ? null : [l, v == null ? "0" : Number.isInteger(v) || Math.abs(v) >= 100 ? Math.round(v).toLocaleString("en-US") : (Math.round(v * 10) / 10).toString()]; }).filter(Boolean);
        if (!cells.length) return;
        el.innerHTML = `<div class="pc-line"><div class="ps"><b>Week ${esc(wk)}, ${w.final ? "final" : "played"}</b></div><div class="table-wrap"><table class="t dense pc-tbl"><thead><tr>${cells.map(([l]) => `<th class="r">${esc(l)}</th>`).join("")}</tr></thead><tbody><tr>${cells.map(([, v]) => `<td class="r num">${esc(v)}</td>`).join("")}</tr></tbody></table></div></div>`;
      });
    });
  }
  // Projection systems side by side on the Stats tab (data/projections-<sport>.json, sports.js withProjection): a few
  // headline numbers from each system that projects him, the one valuing this pool marked. The file's parts, by the
  // pool line they replace: baseball's bat and pit (pbat, ppit), basketball's ppg, football's proj.
  const PROJ_SHOW = { pbat: [["pa", "PA"], ["r", "R"], ["hr", "HR"], ["rbi", "RBI"], ["sb", "SB"], ["avg", "AVG"], ["obp", "OBP"], ["ops", "OPS"]], ppit: [["ip", "IP"], ["w", "W"], ["sv", "SV"], ["k", "K"], ["era", "ERA"], ["whip", "WHIP"]],
    ppg: [["min", "MIN"], ["pts", "PTS"], ["reb", "REB"], ["ast", "AST"], ["stl", "STL"], ["blk", "BLK"], ["tpm", "3PM"], ["tov", "TO"]], proj: [["pts_std", "Standard"], ["pts_half_ppr", "Half PPR"], ["pts_ppr", "PPR"]] };
  const PROJ_HEAD = { pbat: "Batting", ppit: "Pitching", ppg: "Per game", proj: "Fantasy points" };
  const PROJ_LINES = { mlb: { bat: "pbat", pit: "ppit" }, nba: { ppg: "ppg" }, nfl: { proj: "proj" } };
  function projCmpSlot(sport, p) {
    const want = PROJ_LINES[sport.key];
    if (!want || !p || !p.l) return "";
    const ix = {};
    for (const [kind, line] of Object.entries(want)) if (p.l[line] && sport.cols[line]) ix[kind] = { line, at: Object.fromEntries(PROJ_SHOW[line].map(([c]) => [c, sport.cols[line][c]])) };
    if (!Object.keys(ix).length) return "";
    const season = ((sport.data.lines || {})[Object.values(ix)[0].line] || {}).season || sport.data.season || "";
    return `<div class="pc-projcmp" data-id="${esc(p.id)}" data-sport="${sport.key}" data-ix="${esc(JSON.stringify(ix))}" data-cur="${esc(sport.data.projKey || "")}" data-yr="${esc(season)}" hidden></div>`;
  }
  const projCmpF = {};
  function fillProjCmp(root) {
    $$(".pc-projcmp[data-id]", root).forEach((el) => {
      const k = el.dataset.sport;
      (projCmpF[k] = projCmpF[k] || getJson(`/fantasy-kit/data/projections-${k}.json`)).then((f) => {
        if (!el.isConnected) return;
        const id = el.dataset.id, ix = JSON.parse(el.dataset.ix || "{}"), cur = el.dataset.cur && el.dataset.cur !== "auto" ? el.dataset.cur : f && f.default;
        el.removeAttribute("data-id");
        if (!f || !Array.isArray(f.systems) || f.systems.length < 2) return el.remove();
        const fmt = (c, v) => (v == null ? "" : /^(avg|obp|ops|whip)$/.test(c) ? v.toFixed(3).replace(/^0/, "") : c === "era" ? v.toFixed(2) : k === "mlb" ? String(Math.round(v)) : (Math.round(v * 10) / 10).toFixed(1));
        const blocks = Object.entries(ix).map(([kind, { line, at }]) => {
          const rows = f.systems.map((s) => [s, ((f[kind] || {})[s.k] || {})[id]]).filter(([, l]) => Array.isArray(l));
          if (rows.length < 2) return "";
          const cols = PROJ_SHOW[line].filter(([c]) => at[c] != null);
          return `<div class="table-wrap"><table class="t dense pc-tbl pc-projt"><thead><tr><th>${PROJ_HEAD[line]}</th>${cols.map(([, l]) => `<th class="r">${esc(l)}</th>`).join("")}</tr></thead><tbody>${rows.map(([s, l]) => `<tr${s.k === cur ? ' class="cur"' : ""}><td>${esc(s.name)}${s.k === cur ? ' <span class="tag" title="The projections valuing players here">In use</span>' : ""}</td>${cols.map(([c]) => `<td class="r num">${fmt(c, l[at[c]])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
        }).filter(Boolean);
        if (!blocks.length) return el.remove();
        const from = k === "mlb" ? `<a href="https://www.fangraphs.com/projections" target="_blank" rel="noopener">FanGraphs</a>` : "Sleeper and ESPN";
        el.innerHTML = `<div class="pc-line"><div class="ps"><b>Projection systems</b>${el.dataset.yr ? `, ${esc(el.dataset.yr)}` : ""}${f.kind === "rest of season" ? ", rest of season" : ""}</div>${blocks.join("")}<p class="ps" style="margin:4px 0 0">From ${from}. Pick which one values players in a league's rules or on the rankings page.</p></div>`;
        el.hidden = false;
      });
    });
  }
  // Yahoo's % rostered on a pro player's card: today's share and the change over the last week
  const YOWN = new Set(["mlb", "nfl", "nba", "nhl"]), yOwn = {};
  function fillYahooOwn(root) {
    $$("[data-yown]", root).forEach((el) => {
      const k = el.dataset.ys;
      (yOwn[k] = yOwn[k] || getJson(`/fantasy-kit/data/own-${k}.json`)).then((f) => {
        if (!el.isConnected) return;
        const row = (f && f.players && f.players[el.dataset.yown]) || [], cur = row[row.length - 1];
        el.removeAttribute("data-yown");
        if (cur == null) return el.remove();
        const was = row.length > 7 ? row[row.length - 8] : row[0], chg = cur - was;
        el.title = `Share of Yahoo leagues with him on a roster${f.dates && f.dates.length ? `, as of ${f.dates[f.dates.length - 1]}` : ""}`;
        el.innerHTML = `<small>Rostered, Yahoo</small><b>${cur}%</b>${chg ? `<i class="${chg > 0 ? "hi" : "lo"}" title="Change over the last week">${chg > 0 ? "+" : ""}${chg}</i>` : ""}`;
        el.hidden = false;
        const box = el.closest(".pc-mkt"); if (box) box.hidden = false;
      });
    });
  }
  let nbaCon = null;
  const nbaSeason = (y) => `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
  function fillContract(root) {
    $$(".pc-nbacon[data-id]", root).forEach((el) => {
      (nbaCon = nbaCon || getJson("/fantasy-kit/data/contracts-nba.json")).then((f) => {
        if (!el.isConnected) return;
        const id = el.dataset.id, t = el.dataset.t, own = el.dataset.sals ? JSON.parse(el.dataset.sals) : null;
        const run = (own && own.length ? own : f && f.players && f.players[id]) || [];
        el.removeAttribute("data-id");
        const team = t && t !== "FA" ? `<div class="pc-contract-links"><a href="/nba/#/team/${encodeURIComponent(t)}" target="_blank" rel="noopener">${esc(t)} in the NBA Hub →</a></div>` : "";
        if (!f || !run.length) { el.innerHTML = `<section class="pc-contract"><h4>NBA contract</h4><p class="ps">No contract on the cap sheet for him${f ? " (a two-way deal, unsigned, or not on the sheet yet)" : " right now"}.</p>${team}</section>`; return; }
        const y0 = f.year, total = run.reduce((a, b) => a + (b || 0), 0), share = f.cap ? run[0] / f.cap : null;
        const rows = run.map((v, i) => `<tr><td>${nbaSeason(y0 + i)}</td><td class="r num">${capMoney(v)}</td><td class="r num">${f.cap ? `${((v / f.cap) * 100).toFixed(1)}%` : ""}</td></tr>`).join("");
        el.innerHTML = `<section class="pc-contract"><div class="pc-contract-h"><h4>NBA contract</h4></div>
          <div class="pc-contract-hero"><b>${capMoney(run[0])}</b><span>${esc(f.season || nbaSeason(y0))} salary${share != null ? `, ${(share * 100).toFixed(1)}% of the cap` : ""}</span></div>
          <dl class="kv"><dt>Signed through</dt><dd>${nbaSeason(y0 + run.length - 1)}${run.length === 1 ? " · expiring" : ""}</dd><dt>Left on the deal</dt><dd>${capMoney(total)} over ${run.length} season${run.length === 1 ? "" : "s"}</dd></dl>
          ${run.length > 1 ? `<div class="table-wrap"><table class="t dense"><thead><tr><th>Season</th><th class="r">Salary</th><th class="r">Share of cap</th></tr></thead><tbody>${rows}</tbody></table></div>` : ""}
          <p class="ps pc-contract-note">Real NBA salaries${f.source ? ` (${esc(f.source)})` : ""}. Future seasons' share is against this season's cap. Fantasy auction values use the league's own budget.</p>${team}</section>`;
      });
    });
  }

  /* ---------- league modules (view models in, HTML out) ---------- */
  // games: [{ href, me, status: "final" | "live" | "proj", label, sub, a: { team, score, rec }, b }]
  // The scoreboard: a strip of games (opts.list stacks them full width, for phones). g.wp adds a win probability bar.
  function scoreboard(games, fmt = (x) => x, opts = {}) {
    return `<div class="scoreboard${opts.list ? " list" : ""}${!opts.list && games.length && games.length <= 6 ? " fill" : ""}${games.length === 4 ? " n4" : ""}">${games.map((g) => {
      const lead = g.a.score === g.b.score ? null : g.a.score > g.b.score ? "a" : "b";
      const ln = (s, k) => `<div class="ln ${lead ? (lead === k ? "lead" : "trail") : ""}">${teamAv(s.team, "sm")}<span class="ell">${esc(s.team.name)}</span><span class="ab">${esc(s.team.abbr || "")}</span><small>${esc(s.rec || "")}</small><b>${fmt(s.score)}</b></div>`;
      const wp = g.wp != null ? `<div class="wpm" aria-label="Win probability ${Math.round(g.wp * 100)} to ${Math.round((1 - g.wp) * 100)}"><i style="width:${(g.wp * 100).toFixed(1)}%;background:var(--t${g.a.team.color % 12})"></i><i style="width:${((1 - g.wp) * 100).toFixed(1)}%;background:var(--t${g.b.team.color % 12})"></i></div>` : "";
      return `<a class="game${g.me ? " me" : ""}${g.feat ? " feat" : ""}" href="${esc(g.href || "#")}"><div class="st"><span class="${g.status === "live" ? "live" : ""}">${esc(g.label || (g.status === "final" ? "Final" : g.status === "live" ? "Live" : "Projected"))}</span>${g.sub ? `<span>${esc(g.sub)}</span>` : g.wp != null && opts.list ? `<span>${Math.round(Math.max(g.wp, 1 - g.wp) * 100)}% ${esc(g.wp >= 0.5 ? g.a.team.abbr : g.b.team.abbr)}</span>` : ""}</div>${ln(g.a, "a")}${ln(g.b, "b")}${opts.list ? wp : ""}</a>`;
    }).join("")}</div>`;
  }
  // The matchup hero. vm: { a: { team, rec, score, proj }, b, wp (0..1 for a), status, live, cats: [{ label, fa, fb, d }], fmt }
  function versus(vm) {
    const lead = vm.a.score === vm.b.score ? null : vm.a.score > vm.b.score ? "a" : "b";
    const fmt = vm.fmt || ((x) => x);
    const side = (s, k) => `<div class="side ${k}${lead ? (lead === k ? " lead" : " trail") : ""}">${teamAv(s.team, "lg")}<div><span class="nm">${esc(s.team.name)}</span><span class="rec">${esc(s.rec || "")}${s.team.owner ? `, ${esc(s.team.owner)}` : ""}</span><span class="score">${fmt(s.score)}</span>${s.projText ? `<span class="proj">${esc(s.projText)}</span>` : s.proj != null ? `<span class="proj">Projected ${fmt(s.proj)}</span>` : ""}</div></div>`;
    const wp = vm.wp != null ? `<div class="wp"><div class="wp-bar" role="img" aria-label="Win probability ${Math.round(vm.wp * 100)} to ${Math.round((1 - vm.wp) * 100)}"><i style="width:${(vm.wp * 100).toFixed(1)}%;background:var(--t${vm.a.team.color % 12})"></i><i style="width:${((1 - vm.wp) * 100).toFixed(1)}%;background:var(--t${vm.b.team.color % 12})"></i></div><div class="wp-l"><span>${Math.round(vm.wp * 100)}%</span><span>Win probability</span><span>${Math.round((1 - vm.wp) * 100)}%</span></div></div>` : "";
    const cats = vm.cats && vm.cats.length ? `<div class="catgrid" style="--nc:${vm.cats.length};--nc2:${Math.ceil(vm.cats.length / 2)}"><div class="who"><small>&nbsp;</small><b>${esc(vm.a.team.abbr)}</b><b>${esc(vm.b.team.abbr)}</b>${vm.cats.some((c) => c.p != null) ? `<em class="who-p">${esc(vm.a.team.abbr)} odds</em>` : ""}</div>${vm.cats.map((c) => `<div${c.grp ? ` class="cgs"` : ""}${c.p != null ? ` title="${esc(c.label)} projects to ${esc(String(c.pa))} to ${esc(String(c.pb))}"` : ""}><small>${esc(c.label)}</small><b class="${c.d > 0 ? "w" : ""}">${c.fa}</b><b class="${c.d < 0 ? "w" : ""}">${c.fb}</b>${c.p != null ? catChance(c, vm) : ""}</div>`).join("")}</div>` : "";
    // categories still in play: the ones neither side has better than a two in three chance of
    const swing = vm.cats && vm.cats.some((c) => c.p != null) ? vm.cats.filter((c) => c.p != null && c.p > 1 / 3 && c.p < 2 / 3) : null;
    const swingHtml = swing ? `<div class="cat-sw">${swing.length ? `<span>Still in play:</span>${swing.map((c) => `<b>${esc(c.label)}</b>`).join("")}` : `<span>Every category leans one way.</span>`}</div>` : "";
    return `<div class="versus">${side(vm.a, "a")}<div class="mid">${vm.status ? `<span class="pill${vm.live ? " live" : ""}">${esc(vm.status)}</span>` : ""}<span>vs</span></div>${side(vm.b, "b")}</div>${wp}${cats}${swingHtml}`;
  }
  // one category's odds for the first team: a small bar and its chance, with the projected finish on hover
  function catChance(c, vm) {
    const q = Math.round(c.p * 100), lean = c.p >= 2 / 3 ? "up" : c.p <= 1 / 3 ? "dn" : "mid";
    return `<span class="cch ${lean}" aria-label="${esc(vm.a.team.abbr)} has a ${q}% chance to win ${esc(c.label)}, projected ${esc(String(c.pa))} to ${esc(String(c.pb))}"><i><s style="width:${Math.max(4, q)}%"></s></i><em>${q}%</em></span>`;
  }
  // Side-by-side lineups. rows: [{ slot, a: { p, pts, proj, w }, b: { ... } }], totals: { a, b }
  function vsTable(sport, rows, totals, fmt = (x) => (x == null ? "-" : x.toFixed(1))) {
    // a line with no points yet (before the week's games) leads with his projection
    const cell = (x) => (x && x.p ? (x.pts == null && x.proj != null ? `<span class="pj">${fmt(x.proj)}</span><small>proj</small>` : `${x.pts != null ? fmt(x.pts) : ""}${x.proj != null ? `<small>${fmt(x.proj)} proj</small>` : ""}`) : "");
    return `<div class="table-wrap"><table class="t vs"><tbody>${rows.map((r) => `<tr><td class="nm">${r.a.p ? `<span data-player="${esc(r.a.p.id)}" style="cursor:pointer">${pname(sport, r.a.p)}</span>${r.a.game ? `<div class="gmr">${r.a.game}</div>` : ""}` : `<span class="ps">Empty</span>`}</td><td class="pa ${r.a.w ? "w" : ""}">${cell(r.a)}</td><td class="sl"><span class="slot${r.slot === "CPT" ? " cpt" : ""}">${esc(r.slot)}</span></td><td class="pb ${r.b.w ? "w" : ""}">${cell(r.b)}</td><td class="nm">${r.b.p ? `<span data-player="${esc(r.b.p.id)}" style="cursor:pointer;display:flex;justify-content:flex-end">${pname(sport, r.b.p, "", { b: true })}</span>${r.b.game ? `<div class="gmr b">${r.b.game}</div>` : ""}` : `<span class="ps" style="float:right">Empty</span>`}</td></tr>`).join("")}
      ${totals ? `<tr class="tot"><td>${totals.proj ? "Projected" : "Total"}</td><td class="pa">${fmt(totals.a)}</td><td class="sl"></td><td class="pb">${fmt(totals.b)}</td><td></td></tr>` : ""}</tbody></table></div>`;
  }
  // rows: [{ rank, team, w, l, t, pct, gb, pf, pa, streak, form, me, cut, href }], opts: { pfLabel, paLabel, fmt, compact, extra }
  function standingsTable(rows, opts = {}) {
    const fmt = opts.fmt || ((x) => x.toFixed(1));
    const cols = [
      { k: "rank", label: "#", cls: "r num", html: (r) => `<span class="ps">${r.rank}</span>` },
      { k: "team", label: "Team", td: "nm", html: (r) => `<a href="${esc(r.href || "#")}" style="color:inherit;text-decoration:none">${teamName(r.team, { you: r.me, owner: !opts.compact, badge: r.badge })}</a>` },
      { k: "rec", label: "W-L-T", cls: "r num", html: (r) => `<b>${r.w}-${r.l}${r.t ? "-" + r.t : ""}</b>` },
      { k: "pct", label: "Pct", cls: "r num", hide: "s", html: (r) => r.pct.toFixed(3).replace(/^0/, "") },
      { k: "gb", label: "GB", cls: "r num", hide: "s", html: (r) => (r.gb ? r.gb.toFixed(r.gb % 1 ? 1 : 0) : "-") },
      // categories won repeat the W in a category league's W-L-T, so a phone leaves them out
      { k: "pf", label: opts.pfLabel || "PF", cls: "r num", hide: opts.pfHide || (/cat/i.test(opts.pfLabel || "") ? "s" : undefined), html: (r) => fmt(r.pf) },
    ];
    if (!opts.compact) cols.push({ k: "pa", label: opts.paLabel || "PA", cls: "r num", hide: "s", html: (r) => fmt(r.pa) },
      { k: "streak", label: "Strk", cls: "r", hide: "s", html: (r) => `<span class="${/^W/.test(r.streak) ? "win" : /^L/.test(r.streak) ? "loss" : ""}" style="font-weight:800">${esc(r.streak || "-")}</span>` },
      { k: "form", label: "Last 5", cls: "", hide: "s", html: (r) => `<span class="form">${(r.form || []).slice(-5).map((x) => `<i class="${x}" title="${x}"></i>`).join("")}</span>` });
    if (opts.extra) cols.push(...opts.extra);
    return table({ cols, rows, cls: "stand", rowAttr: (r) => `class="${r.me ? "me " : ""}${r.cut ? "cut" : ""}${r.zone ? ` z-${r.zone}` : ""}"` });
  }
  // items: [{ when, team, with, badge, lines: [html], note }]
  function feed(items, empty = "No moves yet.") {
    if (!items.length) return `<p class="empty">${esc(empty)}</p>`;
    return `<ul class="feed">${items.map((x) => `<li>${teamAv(x.team, "md")}<div class="what"><div class="row"><b>${esc(x.team.name)}</b>${x.with ? `<span class="ps">and</span><b>${esc(x.with.name)}</b>` : ""}${x.badge ? ` ${x.badge}` : ""}</div>${x.lines.join("")}${x.note ? `<span class="ps">${x.note}</span>` : ""}</div><time>${esc(x.when)}</time></li>`).join("")}</ul>`;
  }
  const TXI = { add: ["+", "Added"], drop: ["&minus;", "Dropped"], trade: ["&#8644;", "Traded for"], waiver: ["W", "Claimed"] };
  const txLine = (sport, kind, p, extra = "") => `<div class="row"><span class="txi ${kind}" role="img" aria-label="${TXI[kind][1]}" title="${TXI[kind][1]}">${TXI[kind][0]}</span><span data-player="${esc(p.id)}" style="cursor:pointer;min-width:0">${pname(sport, p, extra, { size: "sm" })}</span></div>`;
  // vm: { id, status, statusLabel, from, to, give: [players], get, faab: [give, get], note, when, acts (html) }
  function tradeCard(sport, vm) {
    const side = (t, ps, faab, label) => `<div class="side"><h4>${teamAv(t, "sm")}${esc(label)}</h4>${ps.map((p) => p.pick ? pname(sport, p) : `<span data-player="${esc(p.id)}" style="cursor:pointer">${pname(sport, p, p.price != null ? esc(p.price) : "")}</span>`).join("") || `<span class="ps">No players</span>`}${faab ? `<span><span class="tag gold">$${faab} FAAB</span></span>` : ""}</div>`;
    return `<div class="card" id="trade-${vm.id}"><div class="mod-h"><span class="status ${vm.status}">${esc(vm.statusLabel)}</span>${vm.sub ? `<span class="ps">${vm.sub}</span>` : ""}<span class="ps" style="margin-left:auto">${esc(vm.when || "")}</span></div>
      <div class="trade">${side(vm.from, vm.give, vm.faab && vm.faab[0], `${vm.from.name} sends`)}<span class="arrow" aria-hidden="true">&#8644;</span>${side(vm.to, vm.get, vm.faab && vm.faab[1], `${vm.to.name} sends`)}</div>
      ${vm.note ? `<p class="small" style="margin:0 16px 12px">&ldquo;${esc(vm.note)}&rdquo;</p>` : ""}${vm.acts ? `<div class="trade-foot">${vm.acts}</div>` : ""}</div>`;
  }

  /* The trade builder: the whole screen, your side and theirs. Each side has three tabs, players (with their stat
     line, rank and keeper cost), draft picks and FAAB, so nothing is a long scroll away. A phone shows one side at a
     time; a wide screen shows both. The bar at the bottom always shows the deal: what goes each way (tap one to take it
     out), how even it is, any drops it needs, a note and Send.
     opts: { sport, teams, me, other, roster(teamId) -> players (a { pick: true } item is a draft pick), picks(teamId),
             value(players, faab) or values(trade) -> [send, get], showValues (dollar amounts: auctions only),
             faab(teamId) (omit to hide), roomFor(trade) -> drops you need, theirDrops(trade) -> drops they'll need,
             check(trade) -> { ok, why, note }, submit(trade) -> { ok, why }, note(p) -> keeper cost and the like,
             scoring, prefill: { give, get, pickGive, pickGet, faabGive, faabGet, note, lockGet, counterOf }, title, dark, empty } */
  function tradeWindow(opts) {
    const pf = opts.prefill || {};
    const st = { other: opts.other, give: new Set(pf.give || []), get: new Set(pf.get || []), pgive: new Set(pf.pickGive || []), pget: new Set(pf.pickGet || []), drops: new Set(),
      faabGive: pf.faabGive || 0, faabGet: pf.faabGet || 0, note: pf.note || "", side: "give", tab: { give: "players", get: pf.pickGet && pf.pickGet.length && !(pf.get || []).length ? "picks" : "players" }, grp: { give: "", get: "" }, q: { give: "", get: "" } };
    const sport = opts.sport, me = opts.teams.find((t) => t.id === opts.me), team = (id) => opts.teams.find((t) => t.id === id);
    if (hasProj(sport) && !sport.statView) initView(sport);
    const trade = () => ({ from: opts.me, to: st.other, give: [...st.give], get: [...st.get], pickGive: [...st.pgive], pickGet: [...st.pget], faabGive: st.faabGive, faabGet: st.faabGet, dropsFrom: [...st.drops], note: st.note, counterOf: pf.counterOf || null });
    const D = dialog(`<div class="tw2"></div>`, null, { full: true, dark: opts.dark });
    D.classList.add("tw2-dlg");
    const fixed = (kind) => pf.lockGet && (kind === "get" || kind === "pget");
    // a player's numbers in the league's categories (the season or the projection, whichever the switch shows)
    const cols = statColumns(sport, opts.scoring);
    const grpOf = (p) => playerGroup(sport, p);
    const statLine = (p) => {
      if (p.pick) return "";
      // football: his position's stats (no passing line for a receiver), led by fantasy points a game
      const fb = S.football(sport);
      const cs = cols.filter((c) => c.group ? c.group === grpOf(p) : fb ? !c.fpts : !c.fpts && !c.fpg).filter((c) => !c.pos || S.positions(p).some((x) => c.pos.includes(x))).filter((c) => (c.col !== "g" || sport.key === "nhl") && c.col !== "gp").slice(0, 6);
      const bits = cs.map((c) => { const v = statCell(sport, p, c); return v == null ? null : `<span><b>${c.fmt ? c.fmt(v) : Math.round(v)}</b> ${esc(c.label)}</span>`; }).filter(Boolean);
      return bits.length ? `<span class="tw2-sl">${bits.join("")}</span>` : `<span class="tw2-sl ps">No ${sport.statView === "proj" ? "projection" : "stats"}</span>`;
    };
    const sets = (side) => (side === "give" ? { pl: st.give, pk: opts.picks ? st.pgive : st.give, pkKind: opts.picks ? "pgive" : "give" } : { pl: st.get, pk: opts.picks ? st.pget : st.get, pkKind: opts.picks ? "pget" : "get" });
    const assets = (side) => {
      const id = side === "give" ? opts.me : st.other;
      const items = opts.roster(id), players = items.filter((p) => !p.pick), picks = items.filter((p) => p.pick).concat(opts.picks ? opts.picks(id) : []);
      const lock = side === "get" && pf.lockGet;
      return { players: lock ? players.filter((p) => st.get.has(p.id)) : players, picks: lock ? picks.filter((k) => st.pget.has(k.id) || st.get.has(k.id)) : picks };
    };
    const totals = () => {
      const g = assets("give"), r = assets("get"), byId = Object.fromEntries(g.players.concat(r.players).map((p) => [p.id, p]));
      let [vg, vr] = opts.values ? opts.values(trade()) : [opts.value([...st.give].map((id) => byId[id]).filter(Boolean), st.faabGive), opts.value([...st.get].map((id) => byId[id]).filter(Boolean), st.faabGet)];
      if (opts.picks) { const pv = (list, set) => list.filter((k) => set.has(k.id)).reduce((a, k) => a + (k.$ || 0), 0); vg += pv(g.picks, st.pgive); vr += pv(r.picks, st.pget); }
      return { vg, vr, g, r };
    };
    const row = (p, set, kind) => {
      const on = set.has(p.id), dis = fixed(kind);
      const right = p.pick ? (opts.showValues && (p.price != null || p.$) ? `<span class="tw2-rk">${p.price != null ? esc(p.price) : money(p.$)}</span>` : "") : `<span class="tw2-rk" title="Overall rank${p.prank ? ", " + esc(p.prank) + " at his position" : ""}">#${p.rank}${p.prank ? `<small>${esc(p.prank)}</small>` : ""}</span>`;
      const note = !p.pick && opts.note ? opts.note(p) : "";
      return `<button type="button" class="tw2-row${on ? " on" : ""}${kind === "drop" ? " drop" : ""}" data-tw="${kind}" data-id="${esc(p.id)}" aria-pressed="${on}"${dis ? " disabled" : ""}><span class="tw2-ck" aria-hidden="true"></span><span class="tw2-who">${pname(sport, p, note ? esc(note) : "", { size: "sm" })}${statLine(p)}</span>${right}</button>`;
    };
    const sideHtml = (side) => {
      const id = side === "give" ? opts.me : st.other, t = team(id), a = assets(side), S2 = sets(side), tab = st.tab[side];
      const nPl = [...S2.pl].filter((x) => a.players.some((p) => p.id === x)).length, nPk = a.picks.filter((k) => S2.pk.has(k.id)).length, f = side === "give" ? st.faabGive : st.faabGet;
      const tabs = `<div class="tw2-tabs seg" role="tablist">${[["players", "Players", nPl], ["picks", "Picks", nPk]].concat(opts.faab ? [["faab", "FAAB", f ? "$" + f : 0]] : []).map(([k, n, c]) => `<button type="button" role="tab" data-twtab="${side}:${k}" aria-pressed="${tab === k}">${n}${c ? ` <i>${c}</i>` : ""}</button>`).join("")}</div>`;
      let body = "";
      if (tab === "players") {
        const g = st.grp[side], q = st.q[side].trim().toLowerCase();
        const list = a.players.filter((p) => (!g || grpOf(p) === g) && (!q || p.n.toLowerCase().includes(q)));
        const grp = sport.groups ? `<div class="tw2-grp chips">${[["", "All"]].concat(Object.keys(sport.groups).map((k) => [k, groupLabel(sport, k)])).map(([k, n]) => `<button type="button" data-twgrp="${side}:${k}" aria-pressed="${g === k}">${n}</button>`).join("")}</div>` : "";
        const need = side === "give" && opts.roomFor ? opts.roomFor(trade()) : 0;
        const drops = need > 0 ? `<div class="tw2-sec warn">Drop ${need} to make room${st.drops.size ? `: ${st.drops.size} picked` : ""}</div>${a.players.filter((p) => !st.give.has(p.id)).map((p) => row(p, st.drops, "drop")).join("")}` : "";
        body = `<div class="tw2-filter">${grp}<label class="sr" for="tw2-q-${side}">Find a player</label><input type="search" id="tw2-q-${side}" data-twq="${side}" placeholder="Find a player" value="${esc(st.q[side])}" autocomplete="off"></div>${list.map((p) => row(p, S2.pl, side)).join("") || `<p class="empty">No one matches.</p>`}${drops}`;
      } else if (tab === "picks") {
        body = a.picks.length ? a.picks.map((k) => row(k, S2.pk, S2.pkKind)).join("") : `<p class="empty">${side === "give" ? "You have" : esc(t.name) + " has"} no picks to trade.</p>`;
      } else {
        const have = opts.faab(id);
        body = `<div class="tw2-faab"><label for="tw2-f-${side}">${side === "give" ? "FAAB you send" : `FAAB ${esc(t.name)} sends`}</label><span class="ni"><i>$</i><input type="text" inputmode="numeric" pattern="[0-9]*" id="tw2-f-${side}" data-twf="${side}" value="${f || ""}" placeholder="0" autocomplete="off"${fixed("get") && side === "get" ? " disabled" : ""}></span><small>${side === "give" ? "You have" : "They have"} $${have}</small></div>`;
      }
      return `<section class="tw2-side${st.side === side ? " cur" : ""}" data-side="${side}" style="--tc:var(--t${(t.color || 0) % 12})"><div class="tw2-sh">${teamAv(t, "sm")}<b>${side === "give" ? "You send" : `${esc(t.name)} sends`}</b></div>${tabs}<div class="tw2-list" data-list="${side}">${body}</div></section>`;
    };
    // a piece in the deal bar: a player's face, name and position rank (a pick or FAAB is just its name)
    const chip = (kind, id, label, p) => `<button type="button" class="tw2-chip${p && !p.pick ? " tw2-pc" : ""}" data-twx="${kind}:${esc(id)}" title="Take it out">${p && !p.pick ? `${playerAv(sport, p, "sm")}<span class="tw2-cn"><b>${label}</b>${p.prank ? `<small>${esc(p.prank)}</small>` : ""}</span>` : `<span class="tw2-cn"><b>${label}</b></span>`}<span class="tw2-x" aria-hidden="true">&times;</span></button>`;
    const summaryHtml = () => {
      const { vg, vr, g, r } = totals();
      const nameOf = (list, id) => { const p = list.find((x) => x.id === id); return p ? esc(p.pick ? p.n : p.n) : ""; };
      const objOf = (list, id) => list.find((x) => x.id === id);
      const sendChips = [...st.give].map((id) => chip("give", id, nameOf(g.players.concat(g.picks), id), objOf(g.players.concat(g.picks), id))).concat([...st.pgive].map((id) => chip("pgive", id, nameOf(g.picks, id))), st.faabGive ? [chip("faabGive", 0, `$${st.faabGive} FAAB`)] : []);
      const getChips = [...st.get].map((id) => chip("get", id, nameOf(r.players.concat(r.picks), id), objOf(r.players.concat(r.picks), id))).concat([...st.pget].map((id) => chip("pget", id, nameOf(r.picks, id))), st.faabGet ? [chip("faabGet", 0, `$${st.faabGet} FAAB`)] : []);
      const picked = sendChips.length || getChips.length;
      const tot = vg + vr || 1, swing = (vr - vg) / tot;
      const verdict = !picked ? (opts.empty || "Pick players or picks on either side") : Math.abs(swing) < 0.08 ? "About even" : swing > 0 ? (swing > 0.35 ? "Lopsided your way" : "Leans your way") : swing < -0.35 ? "Lopsided their way" : "Leans their way";
      const need = opts.roomFor ? opts.roomFor(trade()) : 0, theirs = opts.theirDrops ? opts.theirDrops(trade()) : 0;
      let chk = opts.check ? opts.check(trade()) : { ok: true };
      const same = (x, y) => x.length === y.length && x.every((z) => y.includes(z));
      if (pf.counterOf && same([...st.give], pf.give || []) && same([...st.get], pf.get || []) && same([...st.pgive], pf.pickGive || []) && same([...st.pget], pf.pickGet || []) && st.faabGive === (pf.faabGive || 0) && st.faabGet === (pf.faabGet || 0)) chk = { ok: false, why: "Change something to counter, or accept their offer as it is" };
      const ready = chk.ok && picked && st.drops.size >= need;
      const msg = picked && need > st.drops.size ? `<span class="why">You'd be over your roster: pick ${need - st.drops.size} to drop under You send.</span>` : picked && !chk.ok ? `<span class="why">${esc(chk.why)}</span>` : picked && theirs > 0 ? `<span class="ps">${esc(team(st.other).name)} picks ${theirs} player${theirs === 1 ? "" : "s"} to drop when they accept.</span>` : picked && chk.note ? `<span class="ps ok">${esc(chk.note)}</span>` : "";
      const vals = opts.showValues ? [money(vg), money(vr)] : null;
      return `<div class="tw2-deal"><div class="tw2-way"><small>You send</small><div>${sendChips.join("") || `<span class="ps">Nothing yet</span>`}</div></div><span class="tw2-arrow" aria-hidden="true">&#8644;</span><div class="tw2-way"><small>You get</small><div>${getChips.join("") || `<span class="ps">Nothing yet</span>`}</div></div></div>
        <div class="tw2-meter"><div class="meter-l"><span class="tw2-me">${teamAv(team(opts.me), "sm")}${vals ? `You send ${vals[0]}` : "Their way"}</span><b>${esc(verdict)}</b><span class="tw2-them">${vals ? `You get ${vals[1]}` : "Your way"}${teamAv(team(st.other), "sm")}</span></div><div class="meter-bar"><i style="${!picked ? "width:0" : swing >= 0 ? `left:50%;width:${Math.min(50, swing * 50)}%;background:var(--win)` : `right:50%;width:${Math.min(50, -swing * 50)}%;background:var(--loss)`}"></i></div></div>
        ${msg ? `<div class="tw2-msg">${msg}</div>` : ""}
        <div class="tw2-send"><label class="sr" for="tw2-note">Note</label><input type="text" id="tw2-note" data-twnote maxlength="140" placeholder="Add a note (optional)" value="${esc(st.note)}"><button type="button" class="btn go" data-tw-send${ready ? "" : " disabled"}>Send offer</button></div>`;
    };
    const drawSummary = () => { const el = $(".tw2-sum", D); if (!el) return; const f = document.activeElement && document.activeElement.id === "tw2-note"; el.innerHTML = summaryHtml(); if (f) { const n = $("#tw2-note", D); n.focus(); n.setSelectionRange(n.value.length, n.value.length); } };
    const draw = () => {
      const keep = $$(".tw2-list", D).map((x) => [x.dataset.list, x.scrollTop]);
      const other = team(st.other);
      const view = hasProj(sport) ? `<div class="seg tw2-view" role="group" aria-label="Numbers">${[["proj", sport.key === "mlb" ? `${+sport.data.season + 1} projected` : "Projected"], ["stats", statsLabel(sport)]].concat(hasPrev(sport) ? [["prev", prevLabel(sport)]] : []).map(([v, l]) => `<button type="button" data-twview="${v}" aria-pressed="${sport.statView === v}">${esc(l)}</button>`).join("")}</div>` : "";
      const cnt = (side) => { const S2 = sets(side); return S2.pl.size + (opts.picks ? S2.pk.size : 0) + ((side === "give" ? st.faabGive : st.faabGet) ? 1 : 0); };
      $(".tw2", D).innerHTML = `<header class="tw2-h"><h3>${esc(opts.title || "Propose a trade")}</h3><div class="tw2-with"><label for="tw2-team">with</label><select id="tw2-team"${pf.lockGet ? " disabled" : ""}>${opts.teams.filter((t) => t.id !== opts.me).map((t) => `<option value="${t.id}"${t.id === st.other ? " selected" : ""}>${esc(t.name)}</option>`).join("")}</select></div>${view}<button type="button" class="tw2-x" data-tw-cancel aria-label="Close">&times;</button></header>
        <div class="tw2-pick seg" role="group" aria-label="Side"><button type="button" data-twside="give" aria-pressed="${st.side === "give"}">You send${cnt("give") ? ` <i>${cnt("give")}</i>` : ""}</button><button type="button" data-twside="get" aria-pressed="${st.side === "get"}">${esc(other.abbr || other.name)} sends${cnt("get") ? ` <i>${cnt("get")}</i>` : ""}</button></div>
        <div class="tw2-b">${sideHtml("give")}${sideHtml("get")}</div>
        <footer class="tw2-sum">${summaryHtml()}</footer>`;
      for (const [k, y] of keep) { const el = $(`.tw2-list[data-list="${k}"]`, D); if (el) el.scrollTop = y; }
    };
    const setOf = (k) => ({ give: st.give, get: st.get, pgive: st.pgive, pget: st.pget, drop: st.drops })[k];
    D.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || b.disabled) return;
      const d = b.dataset;
      if (d.twCancel != null) { D.close(); return; }
      if (d.twSend != null) { const r = opts.submit(trade()); if (r && r.ok === false) toast(r.why, true); else D.close(); return; }
      if (d.tw) { const set = setOf(d.tw); if (!set || fixed(d.tw)) return; if (set.has(d.id)) set.delete(d.id); else set.add(d.id); if (d.tw === "give") st.drops.delete(d.id); draw(); return; }
      if (d.twx) { const [k, id] = d.twx.split(":"); if (fixed(k)) return; if (k === "faabGive" || k === "faabGet") st[k] = 0; else { const set = setOf(k); if (set) set.delete(id); } draw(); return; }
      if (d.twtab) { const [side, k] = d.twtab.split(":"); st.tab[side] = k; draw(); if (k === "faab") { const f = $(`#tw2-f-${side}`, D); if (f) f.focus(); } return; }
      if (d.twgrp != null) { const [side, k] = d.twgrp.split(":"); st.grp[side] = k; draw(); return; }
      if (d.twside) { st.side = d.twside; draw(); return; }
      if (d.twview) { setView(sport, d.twview); draw(); return; }
    });
    // typing never redraws the field you're in: FAAB and the note only refresh the deal bar
    D.addEventListener("input", (e) => {
      const t = e.target;
      if (t.dataset.twf) { const side = t.dataset.twf, cap = opts.faab(side === "give" ? opts.me : st.other), clean = t.value.replace(/\D+/g, "").slice(0, 4); if (clean !== t.value) t.value = clean; const n = Math.min(cap, +clean || 0); st[side === "give" ? "faabGive" : "faabGet"] = n; if (+clean > cap) { t.value = String(cap); toast(`${side === "give" ? "You have" : "They have"} $${cap} of FAAB.`); } drawSummary(); const tab = $(`[data-twtab="${side}:faab"]`, D); if (tab) tab.innerHTML = `FAAB${n ? ` <i>$${n}</i>` : ""}`; return; }
      if (t.dataset.twnote != null) { st.note = t.value; return; }
      if (t.dataset.twq) { st.q[t.dataset.twq] = t.value; const side = t.dataset.twq, pos = t.selectionStart; draw(); const q = $(`#tw2-q-${side}`, D); if (q) { q.focus(); q.setSelectionRange(pos, pos); } }
    });
    D.addEventListener("change", (e) => {
      if (e.target.id === "tw2-team") { st.other = +e.target.value; st.get.clear(); st.pget.clear(); st.faabGet = 0; st.q.get = ""; draw(); }
    });
    draw();
  }

  /* ---------- draft room ---------- */
  /* FK.ui.room(opts) mounts a draft room into opts.el and returns { render, stop, ctx, refresh }.
       sport, players  an attached sport and its evaluated players
       draft()         the current draft document; save(D) runs after every change
       me()            your team id, or null to watch
       commish         true to show start, pause and undo
       drive           true if this page runs the clock (bots and autopicks)
       solo            true when nobody else is in the room (a mock): shows Sim to my pick and a bot speed control
       hooks           FK.draft hooks (a cap rule, a custom bot)
       brand           { name, mark } for the top bar; exit { href, label }; extra() html for the top bar when done, extraMenu() for its More menu; resultsTop() html above the
       Results tab (a mock's Draft Dare) */
  /* ---------- phone alerts: the control on My leagues and in a league's dialog (cloud.push does the work) ---------- */
  // Fills el with this device's alert state and a button to change it. compact: one line, for a dialog.
  function pushBox(el, compact) {
    const C = FK.cloud;
    if (!el || !C || !C.push) return;
    const what = "Your turn in a slow draft, a starter ruled out, trade offers and answers, waiver results and each week's result";
    const paint = async () => {
      const st = await C.push.state();
      const line = { on: "Alerts are on for this device.", off: `Get a notification on this device: ${what.toLowerCase()}.`, blocked: "Notifications are blocked for this site. Allow them in your browser's settings to turn alerts on.",
        install: "On an iPhone or iPad, add this site to your home screen first (Share, then Add to Home Screen), then open the David Solar app from there.", no: "This browser can't show alerts. Chrome, Edge, Firefox or Safari can." }[st];
      const btn = st === "on" ? `<button type="button" class="btn sm" data-push="off">Turn off</button>` : st === "off" ? `<button type="button" class="btn sm go" data-push="on">Turn on alerts</button>` : "";
      el.innerHTML = compact ? `<div class="push-row"><span class="grow"><b>Phone alerts</b> <span class="ps">${esc(line)}</span></span>${btn}</div>`
        : `<div class="card push-card"><div class="bd"><div class="push-row"><span class="push-ic" aria-hidden="true">&#128276;</span><span class="grow"><b>${st === "on" ? "Phone alerts are on" : "Phone alerts"}</b><small>${esc(line)}</small></span>${btn}</div></div></div>`;
    };
    el.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-push]"); if (!b) return;
      b.disabled = true;
      try { if (b.dataset.push === "on") { await C.push.on(); toast("Alerts are on for this device."); } else { await C.push.off(); toast("Alerts are off for this device."); } }
      catch (err) { toast(err.message, true); }
      paint();
    });
    paint();
  }
  /* ---------- bot speed: how long a bot takes to pick in a mock, kept in this browser ---------- */
  // the order is the button's cycle: Fast is the default (a 13-round mock at Normal took about 7 minutes), one tap is Normal
  const BOT_SPEEDS = [["fast", "Fast", 400], ["normal", "Normal", 1200], ["slow", "Slow", 2500]];
  const botSpeed = {
    get() { let v = null; try { v = localStorage.getItem("fk-botspeed"); } catch (e) { /* private mode */ } return BOT_SPEEDS.find((x) => x[0] === v) || BOT_SPEEDS[0]; },
    set(k) { try { localStorage.setItem("fk-botspeed", k); } catch (e) { /* private mode */ } },
    delay() { return botSpeed.get()[2]; },
  };
  /* ---------- your own board: a ranking you set on the Rankings page, one per sport, kept in this browser ---------- */
  // { ids: [player ids in your order], tiers: [ids that end a tier] }. Players you haven't placed (new to the data, or
  // past the first 400) fall in at their default rank, so the board always covers everyone.
  const myBoard = {
    key: (sk) => `fk-board:${sk}`,
    saved(sk) { try { const v = JSON.parse(localStorage.getItem(myBoard.key(sk)) || "null"); return v && Array.isArray(v.ids) && v.ids.length ? v : null; } catch (e) { return null; } },
    of(sk, players) {
      const def = players.slice().sort((a, b) => a.rank - b.rank).map((p) => p.id), v = myBoard.saved(sk);
      if (!v) return { ids: def, tiers: [], custom: false };
      const have = new Set(def), seen = new Set(), ids = v.ids.filter((id) => have.has(id) && !seen.has(id) && seen.add(id));
      def.forEach((id, i) => { if (!seen.has(id)) { ids.splice(Math.min(ids.length, i), 0, id); seen.add(id); } });
      return { ids, tiers: (v.tiers || []).filter((id) => seen.has(id)), custom: true };
    },
    save(sk, b) {
      const v = { ids: b.ids.slice(0, 400), tiers: b.tiers || [], at: Date.now() };
      try { localStorage.setItem(myBoard.key(sk), JSON.stringify(v)); } catch (e) { /* private mode */ }
      myBoard.push(sk, v);
    },
    reset(sk) { try { localStorage.removeItem(myBoard.key(sk)); } catch (e) { /* private mode */ } myBoard.push(sk, null); },
    // signed in, the board also lives with the account, so it follows you to another device: each save goes up (a
    // second after the last change), and sync(sk) brings down a newer copy. Resolves true when the board here changed.
    cloud: () => { const C = typeof window !== "undefined" && window.FK && window.FK.cloud; return C && C.boards && C.user() ? C : null; },
    timers: {},
    push(sk, v) {
      const C = myBoard.cloud(); if (!C) return;
      clearTimeout(myBoard.timers[sk]);
      myBoard.timers[sk] = setTimeout(() => C.boards.save(sk, v).catch(() => null), 1000);
    },
    synced: {},
    sync(sk) {
      const C = myBoard.cloud(); if (!C) return Promise.resolve(false);
      // once per page: a second caller gets false, so a redraw on change can't loop
      if (myBoard.synced[sk]) return myBoard.synced[sk].then(() => false);
      return (myBoard.synced[sk] = C.boards.get(sk).then((remote) => {
        const local = myBoard.saved(sk);
        if (remote && Array.isArray(remote.ids) && remote.ids.length && (!local || (remote.at || 0) > (local.at || 0))) {
          try { localStorage.setItem(myBoard.key(sk), JSON.stringify(remote)); } catch (e) { /* private mode */ }
          return true;
        }
        if (local && (!remote || (local.at || 0) > (remote.at || 0))) C.boards.save(sk, local).catch(() => null);
        return false;
      }).catch(() => { myBoard.synced[sk] = null; return false; }));
    },
    // { id: { n: 1-based place, tier: 1-based tier } }
    places(b) { const out = {}; let tier = 1; const ends = new Set(b.tiers); b.ids.forEach((id, i) => { out[id] = { n: i + 1, tier }; if (ends.has(id)) tier++; }); return out; },
  };

  /* ---------- draft alerts: a chime, a flashing tab and a desktop notification when you're up ---------- */
  // On by default (sound needs one click on the page first, which every browser asks for). The desktop notification
  // only shows while the tab is in the background, and only once the browser has allowed it.
  const alerts = (() => {
    const KEY = "fk-alerts";
    let ac = null, base = null, flashT = null, pending = null;
    const on = () => { try { return localStorage.getItem(KEY) !== "0"; } catch (e) { return true; } };
    const unlock = () => { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === "suspended") return ac.resume(); return Promise.resolve(); } catch (e) { return Promise.reject(e); } };
    const ready = () => !!ac && ac.state === "running";
    async function test() { try { await unlock(); chime("clock"); return ready(); } catch (e) { return false; } }
    function chime(kind) {
      if (!on()) return;
      if (!ready()) { pending = kind; return; }
      pending = null;
      try {
        const t0 = ac.currentTime + 0.02;
        // the TV's shot-clock horn: a low, buzzy blast (long when time's up)
        if (kind === "horn" || kind === "hornlong") {
          const len = kind === "hornlong" ? 1.4 : 0.55;
          [110, 116.5].forEach((f) => {
            const o = ac.createOscillator(), g = ac.createGain();
            o.type = "sawtooth"; o.frequency.value = f;
            g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.12, t0 + 0.03); g.gain.setValueAtTime(0.12, t0 + len - 0.08); g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
            o.connect(g); g.connect(ac.destination); o.start(t0); o.stop(t0 + len + 0.05);
          });
          return;
        }
        const notes = kind === "deck" ? [587] : kind === "pick" ? [523, 659, 784] : [659, 880];
        notes.forEach((f, i) => {
          const o = ac.createOscillator(), g = ac.createGain(), t = t0 + i * 0.17;
          o.type = "sine"; o.frequency.value = f;
          g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(kind === "deck" ? 0.08 : 0.16, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
          o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + 0.45);
        });
      } catch (e) { /* no audio */ }
    }
    function stop() { pending = null; if (flashT) { clearInterval(flashT); flashT = null; if (base != null) document.title = base; base = null; } }
    function flash(text) {
      stop();
      if (!on() || !document.hidden) return;
      base = document.title; let k = 0;
      flashT = setInterval(() => { document.title = k++ % 2 ? base : text; }, 1000);
    }
    function notify(title, body) {
      if (!on() || !document.hidden || typeof Notification === "undefined" || Notification.permission !== "granted") return;
      try { const n = new Notification(title, { body, tag: "fk-draft" }); n.onclick = () => { window.focus(); n.close(); }; } catch (e) { /* not allowed here */ }
    }
    async function set(v) {
      try { localStorage.setItem(KEY, v ? "1" : "0"); } catch (e) { /* private mode */ }
      if (!v) { stop(); return; }
      try { await unlock(); } catch (e) { /* unsupported */ }
      if (typeof Notification !== "undefined" && Notification.permission === "default") { try { await Notification.requestPermission(); } catch (e) { /* declined */ } }
      chime("deck");
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => { if (!document.hidden) stop(); });
      document.addEventListener("pointerdown", () => { unlock().then(() => { if (pending) chime(pending); }).catch(() => {}); }, { capture: true });
      document.addEventListener("keydown", () => { unlock().then(() => { if (pending) chime(pending); }).catch(() => {}); }, { capture: true });
    }
    return { on, set, chime, flash, stop, notify, test, ready };
  })();

  function room(opts) {
    const { el, sport } = opts;
    // baseball opens on hitters, so the pool shows stat columns to sort by (all players have no shared stats)
    const ui = { left: "players", right: "team", sort: { k: "rank", dir: 1 }, f: { q: "", pos: sport.groups ? "g:" + Object.keys(sport.groups)[0] : "" }, show: "avail", view: null, bidAmt: null, mobileRight: false };
    // a dynasty's rookie draft opens on the rookies
    try { if (opts.draft().rookie && (opts.players || []).some((p) => p.rk)) ui.f.pos = "rk"; } catch (e) { /* no draft yet */ }
    try { const q = new URLSearchParams(location.search); if (q.has("tv")) { ui.tv = true; ui.tvView = q.get("tv") === "card" ? "card" : "board"; } } catch (e) { /* no location */ }
    let ctx = null, timer = null;
    const D = () => opts.draft();
    const me = () => (opts.me ? opts.me() : null);
    const now = () => (opts.now ? opts.now() : Date.now());
    const refresh = () => { ctx = F.context(D(), opts.players, sport, opts.hooks); return ctx; };
    refresh();
    const save = () => { opts.save(D()); refresh(); };
    const team = (id) => D().teams[id];
    const isMe = (t) => me() != null && t && t.id === me();
    const auction = () => D().type === "auction";
    const dutch = () => F.dutchOn(D());
    // the slow sale: every draftable player on the board at once, falling for hours (draft.js, pace "drip")
    const drip = () => dutch() && D().auction.dutch.pace === "drip";
    const whenTxt = (ms) => new Date(ms).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
    const hoursTxt = (sec) => (sec >= 86400 && sec % 86400 === 0 ? `${sec / 86400} day${sec === 86400 ? "" : "s"}` : sec >= 3600 ? `${Math.round(sec / 360) / 10} hours` : `${Math.round(sec / 60)} minutes`);
    const mystery = () => D().type === "mystery";
    // an in-person draft (D.inPerson): no clock, nobody picks on his own, and the commissioner's device enters every
    // team's pick (or records each sale in an auction) as the room makes it
    const inPerson = () => !!D().inPerson;
    const enterAll = () => !!opts.commish && inPerson();
    const ipOk = () => { const d = D(); return !d.packs && !(d.auction && d.auction.dutch) && d.type !== "mystery" && !d.steals && !d.trivia; };
    const pts = () => isPoints(sport, D().scoring);
    const canTrade = () => { const d = D(); return d.trading && me() != null && d.phase !== "done"; };
    // a pick's short label for the ticker and board: 2.5 in a snake, #15 in mystery packages
    const plab = (k) => (mystery() ? `#${k + 1}` : F.pickLabel(D(), k));
    const elephant = () => !!D().steals;
    // the steal tax and golden pick, as words: "80%" and "115%" (or null when off)
    const pctOf = (x) => `${Math.round(x * 100)}%`;
    const taxTxt = () => { const t = F.taxOf ? F.taxOf(D()) : 1; return t < 1 ? pctOf(t) : null; };
    const goldTxt = () => { const g = F.goldenOf ? F.goldenOf(D()) : 1; return g > 1 ? pctOf(g) : null; };
    const stealNote = (fromName) => `${esc(fromName)} picks again right away${goldTxt() ? `, and that pick scores ${goldTxt()} all season` : ""}. ${taxTxt() ? `He scores ${taxTxt()} for you all season. ` : ""}They can't take him straight back.`;
    const stealOk = (pid) => { const d = D(); return elephant() && me() != null && d.phase === "live" && F.canSteal(d, ctx, me(), pid, now()); };
    const seenK = (k) => F.seen(D(), k, me());
    const bankFull = () => { const d = D(); return d.bank ? d.bank.perRound * d.rounds * 1000 : 0; };
    // what a team's leftover bank is worth at the end, on a league budget of $100
    const bankFaab = (t) => money(100 * (0.5 + Math.max(0, Math.min(1, t.bank / bankFull()))));
    function bankChips() {
      const d = D(), c = d.phase === "live" ? F.onClock(d, now()) : null;
      return d.round1.map((id) => { const t = team(id); return `<span class="${isMe(t) ? "me" : ""}${c && c.team === id ? " lead" : ""}" title="${esc(t.name)}: ${fmtLeft(t.bank)} left in the bank, worth ${bankFaab(t)} of FAAB now">${teamAv(t, "sm")}${fmtLeft(t.bank)} <span class="ps">${bankFaab(t)}</span></span>`; }).join("");
    }
    const viaOf = (k) => { const v = D().via[k]; return v != null ? team(v) : null; };
    // the board spots that belong to a team: picks it made or holds, in pick order (traded players move with theirs)
    const slotsOf = (id) => { const d = D(); return d.order.map((t, k) => ((d.board[k] ? d.board[k].team === id && !d.board[k].gone : t === id) ? k : -1)).filter((k) => k >= 0); };
    const pickVM = (k) => { const d = D(), v = viaOf(k); return { id: F.pickId(k), k, pick: true, n: mystery() ? `Pick ${k + 1}` : `Pick ${plab(k)}`, sub: `${ord(k + 1)} overall${v ? `, via ${v.abbr}` : ""}`, price: money(F.pickValue(d, ctx, k)) }; };
    // a pick you can't see yet (mystery packages, reveal "own") trades blind, valued at the average pick still to come
    const avgPick = () => { const d = D(), ks = d.order.map((t, k) => k).filter((k) => !d.board[k]); return ks.length ? ks.reduce((a, k) => a + F.pickValue(d, ctx, k), 0) / ks.length : 0; };
    const sealedVM = (k) => ({ id: F.pickId(k), k, pick: true, sealed: true, n: "Sealed pick", sub: "Somewhere later in the draft", price: "?" });
    const assetVM = (id) => (F.isPickId(id) ? (seenK(F.pickIdx(id)) ? pickVM(F.pickIdx(id)) : sealedVM(F.pickIdx(id))) : ctx.byId[id]);
    const valueOf = (id) => (F.isPickId(id) && !seenK(F.pickIdx(id)) ? avgPick() : F.assetValue(D(), ctx, id));

    /* the top bar: league, who's up and the clock, controls */
    function top() {
      const d = D(), n = now();
      const brand = opts.brand || {};
      const lg = `<a class="lg" href="${esc((opts.exit && opts.exit.href) || "#")}">${brand.mark || ""}<span><h1 class="lg-h">${esc(d.name || brand.name || "Draft")}</h1><small>${esc(F.FORMATS[F.formatOf(d)])}, ${d.teams.length} team${d.teams.length === 1 ? "" : "s"}, ${auction() && d.auction && d.auction.budget ? `$${d.auction.budget} budgets` : `${d.rounds} rounds`}</small></span></a>`;
      // Up front: what you do mid-draft (start, sim, trade, autodraft). Beside them on a wide screen, the league's own
      // tools and Exit; on a phone those fold into More. Settings (sound, bot speed, pause, undo) always live in More.
      const prim = [], side = [], menu = [];
      if (opts.commish && d.phase === "setup") prim.push(`<button class="btn sm go" data-act="start">Start the draft</button>`);
      if (opts.commish && d.phase === "live" && d.paused && !d.hold) prim.push(`<button class="btn sm go" data-act="pause">Resume</button>`);
      // a draft on your own (a mock, a practice draft): pause sits right in the bar, not tucked in More
      else if (opts.solo && opts.commish && d.phase === "live" && !d.paused) prim.push(`<button class="btn sm hide-s" data-act="pause">Pause</button>`);
      if (opts.solo && (d.phase === "live" || d.phase === "setup") && !auction() && !d.packs && me() != null) {
        const oc = d.phase === "live" && !d.paused ? F.onClock(d, n) : null, auto = team(me()).auto;
        if (oc && (oc.team !== me() || auto) && (auto || F.nextPickOf(d, me()) != null)) prim.push(`<button class="btn sm go" data-act="sim">Sim<span class="hide-s">${auto ? " to the end" : " to my pick"}</span></button>`);
        const bs = BOT_SPEEDS.find((x) => x[2] === d.botDelay) || botSpeed.get();
        menu.push(`<button class="btn sm" data-act="botspeed" title="How long each bot takes to pick">Bot speed: ${bs[1]}</button>`);
      }
      // an auction or a pack draft with autodraft on: the bots bid and pick for you, so the rest can play out at once
      else if (opts.solo && d.phase === "live" && !d.paused && (auction() || d.packs) && me() != null && team(me()).auto) prim.push(`<button class="btn sm go" data-act="sim">Sim<span class="hide-s"> to the end</span></button>`);
      if (canTrade() && d.phase === "live") prim.push(`<button class="btn sm" data-act="trade">Trade</button>`);
      if (me() != null && d.phase !== "done") {
        prim.push(`<button class="btn sm${team(me()).auto ? " on" : ""}" data-act="auto" aria-pressed="${!!team(me()).auto}" title="Let the bot draft for you">${team(me()).auto ? "Autodraft on" : "Autodraft"}</button>`);
        menu.push(`<button class="btn sm" data-act="alerts" title="A chime, and a notification while this tab is in the background, when you're up">${alerts.on() ? "Sound: on" : "Sound: off"}</button>`, `<button class="btn sm" data-act="test-sound">Test sound</button>`);
      }
      if (opts.commish && d.inPerson && !auction() && (d.phase === "setup" || d.phase === "live")) menu.push(`<button class="btn sm" data-act="room">Who's in the room</button>`);
      if (opts.commish && ipOk() && (d.phase === "setup" || d.phase === "live")) menu.push(`<button class="btn sm${d.inPerson ? " on" : ""}" data-act="inperson" aria-pressed="${!!d.inPerson}" title="${auction() ? "Bidding out loud in one room: no clock, and you record every sale here" : "Drafting in one room: no clock, and you enter every pick here"}">In-person ${auction() ? "auction" : "draft"}${d.inPerson ? ": on" : ""}</button>`);
      if (opts.commish && d.phase === "live" && !auction() && !d.packs && !enterAll() && F.onClock(d, n) && !Number.isFinite(F.onClock(d, n).left)) menu.push(`<button class="btn sm" data-act="shot" title="60 seconds on the TV for whoever is up; nothing is picked when it runs out">${d.shot && d.shot.k === F.onClock(d, n).index ? "Stop the shot clock" : "Shot clock (60 sec)"}</button>`);
      if (d.phase !== "done" && d.phase !== "heist" && !d.packs) menu.push(`<button class="btn sm" data-act="cheat" title="One printable page of tiers by position for this draft">Cheat sheet</button>`);
      if (d.phase !== "heist") menu.push(`<button class="btn sm" data-act="tv" title="The board full screen for a TV, with each ${auction() ? "sale" : "pick"} announced">TV mode</button>`, `<button class="btn sm" data-act="tvcard" title="The team on the clock and each ${auction() ? "sale" : "pick"} as a draft-night graphic, in a new window for a TV or projector. This screen stays the draft room">Pick screen (second TV)</button>`);
      if (opts.commish && d.phase === "live") menu.push(`${d.paused && !d.hold ? "" : `<button class="btn sm" data-act="pause">${d.paused ? "Resume" : "Pause the draft"}</button>`}<button class="btn sm" data-act="undo">Undo the last ${auction() ? "sale" : "pick"}</button>`);
      if (d.phase === "done" && opts.extra) prim.push(opts.extra());
      if (d.phase === "done" && opts.extraMenu) menu.unshift(opts.extraMenu());
      if (opts.tools) side.push(opts.tools());
      // a finished practice draft: the way back to the league is a button you can see, not one tucked in More
      if (opts.exit && d.phase === "done" && /^Back to/.test(opts.exit.label || "")) prim.unshift(`<a class="btn sm go" href="${esc(opts.exit.href)}">${esc(opts.exit.label)}</a>`);
      else if (opts.exit) side.push(`<a class="btn sm ghost" href="${esc(opts.exit.href)}">${esc(opts.exit.label || "Exit")}</a>`);
      const more = menu.length || side.length ? `<details class="dr-more"><summary class="btn sm ghost" aria-label="More draft settings">More</summary><div class="menu">${side.length ? `<div class="dr-mo">${side.join("")}</div>` : ""}${menu.join("")}</div></details>` : "";
      const ctl = prim.concat(side.length ? [`<span class="dr-sec">${side.join("")}</span>`] : [], more ? [more] : []);
      let mid = "";
      if (d.phase === "heist") mid = `<div class="otc me"><span class="ring" id="fk-ring"><span id="fk-timer"></span></span><span class="who"><small>The draft is done</small><b>The heist</b><span>Shield yours, strike at theirs</span></span></div>`;
      else if (d.phase === "setup" && d.startAt) mid = `<div class="otc"><span class="ring" style="--p:1"><span id="fk-startin" data-at="${d.startAt}">${esc(startIn(d.startAt))}</span></span><span class="who"><small>The draft starts</small><b>${esc(new Date(d.startAt).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }))}</b><span>On its own. Set your queue: if you're not here, your picks come from it.</span></span></div>`;
      else if (d.phase === "setup") mid = `<div class="otc"><span class="ring" style="--p:1"><span>${d.bank ? fmtLeft(bankFull()) : d.clock || d.auction ? (dutch() ? (d.auction.dutch.pace ? "$" : d.auction.dutch.fall) : auction() ? d.auction.bidClock : d.clock) : "-"}</span></span><span class="who"><small>Draft room is open</small><b>${mystery() && !seenK(0) ? "Packages are sealed" : dutch() ? "Scout the board" : "Build your queue"}</b><span>${drip() ? `$${d.auction.budget} budgets. Every player goes on sale at once and prices fall for ${hoursTxt(d.auction.dutch.window)}. Leave a price on anyone you want` : dutch() ? `$${d.auction.budget} budgets. ${d.auction.dutch.size} player${d.auction.dutch.size === 1 ? "" : "s"} a wave, ${d.auction.dutch.pace ? `${F.DUTCH_PACES[d.auction.dutch.pace].label.toLowerCase()} pace` : `prices fall for ${d.auction.dutch.fall} seconds`}` : auction() ? `$${d.auction.budget} budgets, ${d.auction.bidClock} seconds a bid` : d.bank ? `${fmtLeft(bankFull())} bank each. What's left becomes FAAB` : d.clock ? `${d.clock} seconds a pick` : "No pick clock"}</span></span></div>`;
      else if (d.phase === "done") mid = `<div class="otc"><span class="who"><small>Draft complete</small><b>${F.made(d).length} ${auction() ? "players bought" : "picks"}</b><span>See the Results tab</span></span></div>`;
      else if (dutch()) {
        const st = F.auctionState(d, n), mineUp = me() != null && F.spotsLeft(d, me()) > 0;
        mid = `<div class="otc${st.open && mineUp ? " me" : ""}"><span class="ring" id="fk-ring"><span id="fk-timer"></span></span><span class="who"><small>${st.drip ? "The sale" : `Wave ${st.n}`}</small><b>${!st.wave ? (st.drip ? "Opening the sale" : "Next wave coming") : st.open ? (st.unsold ? "Prices are falling" : "All claimed") : st.drip ? "Opens in a moment" : "On the block next"}</b><span>${d.sales.length} of ${d.teams.length * d.rounds} bought${d.paused ? ", paused" : st.drip && st.wave ? `, ends ${whenTxt(st.ends)}` : st.open ? `, ${st.unsold} left in this wave` : ""}</span></span></div>`;
      }
      else if (auction()) {
        const st = F.auctionState(d, n);
        // the high bidder shows once, by the bid itself; up here is who's on the block
        const t = st.kind === "lot" ? team(st.lot.team) : team(st.team), lp = st.kind === "lot" ? ctx.byId[st.lot.pid] : null;
        // in person the room does the nominating and the bidding out loud: nobody is up and there's no clock, only
        // the count and how a sale gets recorded
        if (inPerson()) mid = `<div class="otc"><span class="who"><small>In-person auction${d.paused ? ", paused" : ""}</small><b>Bid out loud</b><span>${d.sales.length} of ${d.teams.length * d.rounds} bought. ${opts.commish ? "Tap Sold next to a player to record each sale." : "The commissioner records each sale."}</span></span></div>`;
        else mid = `<div class="otc${isMe(t) && st.kind === "nominate" ? " me" : ""}${lp ? " lotc" : ""}">${lp ? playerAv(sport, lp, "md") : teamAv(t, "md")}<span class="who"><small>${st.kind === "lot" ? "On the block" : isMe(t) ? "Your nomination" : "Nominating"}</small><b>${esc(lp ? lp.n : t.name)}</b><span>${d.sales.length} of ${d.teams.length * d.rounds} bought${d.paused ? ", paused" : ""}</span></span><span class="ring" id="fk-ring"><span id="fk-timer"></span></span></div>`;
      } else if (d.packs) {
        // a pack draft: everyone picks from the pack in front of them at once, on one clock
        const tt = F.packTurnNow(d), at = F.packAt(d, tt), mineUp = me() != null && F.packSlot(d, me()) >= 0;
        const waiting = d.round1.filter((id) => F.packSlot(d, id) >= 0).length;
        mid = `<div class="otc${mineUp ? " me" : ""}"><span class="ring" id="fk-ring"><span id="fk-timer"></span></span><span class="who"><small>Pack ${at.q + 1} of ${at.sets}, pick ${at.j + 1} of ${at.size}</small><b>${mineUp ? "Your pick" : me() != null ? "Picked" : "Everyone picks"}</b><span>${waiting ? `${waiting} still picking` : "Passing the packs"}, then they go ${at.q % 2 === 0 ? "left" : "right"}</span></span></div>`;
      } else if (F.onClock(d, n).trivia) {
        // a trivia draft: the team on the clock answers first
        const c = F.onClock(d, n), t = team(c.team), mine = isMe(t);
        mid = `<div class="otc${mine ? " me" : ""}">${teamAv(t, "md")}<span class="who"><small>${mine ? "Answer to pick" : "Trivia, then the pick"}</small><b>${esc(mine ? "Your question" : t.name)}</b><span>${mine ? "Miss it and your pick moves to the end of the round" : `Answering for pick ${plab(c.index)}`}</span></span><span class="ring" id="fk-ring" title="Time left to answer"><span id="fk-timer"></span></span></div>`;
      } else {
        const c = F.onClock(d, n), t = team(c.team), mine = isMe(t);
        const next = me() != null ? F.nextPickOf(d, me()) : null;

        mid = `<div class="otc${mine ? " me" : ""}">${teamAv(t, "md")}<span class="who"><small>${d.paused && !d.hold ? (mine ? "Paused on your pick" : "Paused") : mine ? (c.makeup ? "You were robbed. Pick again" : "You're on the clock") : c.makeup ? "Make-up pick" : "On the clock"}</small><b>${esc(t.name)}</b><span>${c.makeup ? `Make-up pick: ${esc(team(c.makeup.from).abbr)} stole ${esc((ctx.byId[c.makeup.forbid] || {}).n || "a player")}` : mystery() ? `Pick ${c.pick} of ${c.total}` : `Round ${c.round}, pick ${c.inRound}<i class="otc-ov"> (${ord(c.pick)} overall)</i>`}${elephant() && mine ? (F.stealsOpen(d, c.index) ? `. ${F.stealsLeft(d, me())} steal${F.stealsLeft(d, me()) === 1 ? "" : "s"} left` : ". Steals are over") : ""}${viaOf(c.index) ? `, from ${isMe(viaOf(c.index)) ? "you" : esc(viaOf(c.index).name)}` : ""}${!mine && next ? `. You pick in ${next - c.pick}` : ""}${d.paused ? (d.hold ? `. Stopped while ${isMe(team(d.hold.team)) ? "you look" : `${esc(team(d.hold.team).name)} looks`} at a trade offer` : "") : ""}${d.bank && t.bank <= 0 ? `. Bank empty: ${d.bank.floor} seconds a pick` : ""}</span></span><span class="ring${d.paused ? " held" : ""}" id="fk-ring" title="${d.paused && !d.hold ? "Paused. Time left on the pick when the draft resumes" : d.bank ? "Time left in the bank" : "Time left on the pick"}"><span id="fk-timer"></span></span></div>`;
      }
      return `<div class="dr-top">${lg}${mid}${wheelHtml()}<div class="acts">${ctl.join("")}</div></div>`;
    }
    /* ---------- the heist: shield yours, strike at theirs ---------- */
    const hsel = () => (ui.hs = ui.hs || { shield: [], steal: [], jinx: [] });
    function heistView() {
      const d = D(), R = F.heistRules(d), mine = me(), foe = mine != null ? F.heistFoe(d, mine) : null, sel = hsel();
      const wk = (p) => (p ? (p.v || 0) / 17 : 0), fm = (x) => (Math.round(x * 10) / 10).toFixed(1);
      const status = d.heist.pairs.flat().map((t) => `<span class="${F.heistIn(d, t) ? "ok" : ""}">${teamAv(team(t), "sm")}${esc(team(t).abbr)} ${F.heistIn(d, t) ? "locked in" : "deciding"}</span>`).join("");
      const rules = `Shield up to ${R.shields} of yours. Steal ${R.steals} and jinx ${R.jinxes} of theirs. A strike at a shielded player fails. A stolen player scores ${R.steal}x for you in the same spot, and your player there is let go; a jinxed one scores half for them.`;
      if (mine == null || foe == null) return `<div class="hz"><div class="hz-h"><h2 class="disp">The heist</h2><p>${mine == null ? "Managers are making their moves." : "You have no opponent this week, so you sit this one out."} ${esc(rules)}</p></div><div class="hz-st">${status}</div></div>`;
      // a sealed league keeps your moves on the server; this page remembers what you sent, or asks for it
      const dm = d.heist.moves[mine];
      if (dm && dm.sealed && !ui.hzMine && opts.heist && !ui.hzAsked) { ui.hzAsked = true; opts.heist.get().then((r) => { if (r && r.mine) { ui.hzMine = r.mine; render(); } }, () => {}); }
      const done = dm && dm.sealed ? ui.hzMine || { shield: [], steal: [], jinx: [] } : dm;
      const a = F.heistLineup(d, ctx, mine), b = F.heistLineup(d, ctx, foe);
      const row = (slot, id, side, i) => {
        const p = id && ctx.byId[id];
        if (!p) return `<li><span class="slot">${esc(slot)}</span><span class="ps">Empty</span></li>`;
        const on = (k) => (done ? done[k] : sel[k]).includes(id);
        let btns = "";
        if (side === "me") btns = `<button type="button" class="hz-b sh${on("shield") ? " on" : ""}" data-hz="shield" data-pid="${esc(id)}" aria-pressed="${on("shield")}"${done ? " disabled" : ""}>Shield</button>`;
        else {
          const gain = R.steal * wk(p) - wk(a[i] && ctx.byId[a[i]]);
          btns = `<button type="button" class="hz-b st${on("steal") ? " on" : ""}" data-hz="steal" data-pid="${esc(id)}" aria-pressed="${on("steal")}"${done ? " disabled" : ""} title="Steal him: he plays ${R.steal}x for you at ${esc(slot)}">Steal <small>${gain >= 0 ? "+" : ""}${fm(gain)}</small></button><button type="button" class="hz-b jx${on("jinx") ? " on" : ""}" data-hz="jinx" data-pid="${esc(id)}" aria-pressed="${on("jinx")}"${done ? " disabled" : ""} title="Jinx him: he scores half for them">Jinx</button>`;
        }
        return `<li class="${on("shield") ? "sh" : ""}${on("steal") ? " st" : ""}${on("jinx") ? " jx" : ""}"><span class="slot">${esc(slot)}</span><span data-player="${esc(id)}" class="hz-p">${pname(sport, p, `about ${fm(wk(p))} a week`)}</span><span class="hz-a">${btns}</span></li>`;
      };
      const count = (k, n) => `<span class="hz-c${(done ? done[k] : sel[k]).length === n ? " full" : ""}"><b>${(done ? done[k] : sel[k]).length}</b> of ${n} ${k === "shield" ? "shields" : k === "steal" ? (n === 1 ? "steal" : "steals") : n === 1 ? "jinx" : "jinxes"}</span>`;
      return `<div class="hz"><div class="hz-h"><h2 class="disp">The heist</h2><p>${esc(rules)}</p></div>
        <div class="hz-cols">
          <section class="hz-col"><div class="hz-t">${teamAv(team(mine), "sm")}<b>Your lineup</b>${count("shield", R.shields)}</div><ul class="hz-l">${d.lineup.map((sl, i) => row(sl, a[i], "me", i)).join("")}</ul></section>
          <section class="hz-col"><div class="hz-t">${teamAv(team(foe), "sm")}<b>${esc(team(foe).name)}</b>${count("steal", R.steals)}${count("jinx", R.jinxes)}</div><ul class="hz-l">${d.lineup.map((sl, i) => row(sl, b[i], "foe", i)).join("")}</ul></section>
        </div>
        <div class="hz-go">${done ? `<b>Locked in.</b><span class="ps">Everything is revealed once both of you are in, or when the clock runs out.</span>` : `<span class="ps">Moves you don't make: your best starters get your shields, and you strike at no one.</span><span class="grow"></span><button class="btn go" data-act="heistgo">Lock in</button>`}</div>
        <div class="hz-st">${status}</div></div>`;
    }
    function heistPick(k, pid) {
      const d = D(), R = F.heistRules(d), sel = hsel(), cap = { shield: R.shields, steal: R.steals, jinx: R.jinxes }[k];
      const list = sel[k], i = list.indexOf(pid);
      if (i >= 0) list.splice(i, 1);
      else {
        // a player is stolen or jinxed, not both: picking one clears the other
        for (const o of ["steal", "jinx"]) if (o !== k && k !== "shield") { const j = sel[o].indexOf(pid); if (j >= 0) sel[o].splice(j, 1); }
        if (list.length >= cap) list.shift();
        list.push(pid);
      }
      render();
    }
    // team roulette: a football team's full name is its defense's; elsewhere the abbreviation does
    let fullNames = null;
    const teamFull = (t) => { if (!fullNames) { fullNames = {}; for (const p of opts.players) if (S.positions(p).includes("DEF") && p.t) fullNames[p.t] = p.n; } return fullNames[t] || t; };
    const spinNow = () => { const d = D(); if (!d.roulette || d.phase !== "live" || auction()) return null; const c = F.onClock(d, now()); return c ? { c, t: F.wheelFor(d, ctx, c.team) } : null; };
    // the pro team the pick on the clock has to come from, and a re-spin for the manager who's up
    function wheelHtml() {
      const d = D();
      if (!d.roulette || auction()) return "";
      if (d.phase === "setup") return `<div class="rl-now"><span class="rl-w" aria-hidden="true"></span><span class="rl-t"><small>Team roulette</small><b>${d.roulette.each === "round" ? "Each round" : "Each pick"}, the wheel picks the team</b></span><span class="ps">${d.roulette.respins ? `${d.roulette.respins} re-spin${d.roulette.respins > 1 ? "s" : ""} a team` : "No re-spins"}</span></div>`;
      const sn = spinNow();
      if (!sn || !sn.t) return "";
      const mine = isMe(team(sn.c.team)), left = mine ? F.respinsLeft(d, me()) : 0;
      return `<div class="rl-now${mine ? " me" : ""}"><span class="rl-w" aria-hidden="true"></span><span class="rl-t"><small>${mine ? "You have to take a player from" : `${esc(team(sn.c.team).abbr)} has to take a player from`}</small><b>${proTeam(sport, sn.t)} ${esc(teamFull(sn.t))}</b></span>${mine && left ? `<button class="btn sm" data-act="respin">Re-spin <span class="ps">${left} left</span></button>` : ""}</div>`;
    }
    // The pick ticker: the last few picks, the pick on the clock, and who's up next.
    function ticker() {
      const d = D(), n = d.teams.length;
      if (auction()) { const ask = yearsAsk(); return ask ? `<div>${ask}${lotBar()}</div>` : lotBar(); }
      const k0 = d.phase === "live" ? F.onClock(d, now()).index : d.phase === "done" ? d.order.length : 0;
      // a live draw of the order (lobby.js): the ticker waits for the reveal
      if (d.phase === "setup" && opts.drawing && opts.drawing()) return `<div class="ticker" id="fk-ticker" tabindex="0" aria-label="Picks"><div class="tk hid wide"><span class="n">${d.order.length} picks</span><b>The order is being drawn</b><small>Watch it come up in the Lobby</small></div></div>`;
      if (mystery() && d.phase === "setup" && !seenK(0)) return `<div class="ticker" id="fk-ticker" tabindex="0" aria-label="Picks"><div class="tk hid wide"><span class="n">${d.order.length} picks</span><b>Every package is dealt and sealed</b><small>They add up within ${(d.mystery.spread * 100).toFixed(1)}% of each other. You'll see them when the draft starts.</small></div></div>`;
      const from = Math.max(0, k0 - 6), to = Math.min(d.order.length, from + 22);
      const cards = [];
      for (let k = from; k < to; k++) {
        const pk = d.board[k], t = team(d.order[k]), lab = plab(k);
        const p = pk && pk.pid && ctx.byId[pk.pid], via = viaOf(k);
        if (!seenK(k)) { cards.push(`<div class="tk hid"><span class="n">${lab}</span><b>Sealed</b><small>${d.phase === "live" && k > k0 ? `${k - k0} away` : "Revealed at the start"}</small></div>`); continue; }
        if (p) cards.push(`<button type="button" class="tk done c${colorOf(sport, p)}${isMe(t) ? " me" : ""}${pk.steal ? " steal" : ""}${pk.gone ? " gone" : ""}" data-player="${esc(p.id)}"><span class="n">${lab} ${esc(t.abbr)}</span><b>${esc(p.n)}</b><small>${pk.steal ? `Stolen from ${esc(team(pk.from).abbr)}` : pk.gone ? "Later stolen" : `${S.positions(p).join(", ")} ${esc(p.t)}`}</small></button>`);
        else { const sp = d.roulette && !auction() ? (k === k0 && d.phase === "live" ? F.wheelFor(d, ctx, d.order[k]) : F.spinOf(d, k)) : null;
          // a pack draft's turn has everyone picking at once
          const packNow = d.packs && d.phase === "live" && Math.floor(k / n) === Math.floor(k0 / n);
          cards.push(`<div class="tk${(k === k0 || packNow) && d.phase === "live" ? " now" : ""}${isMe(t) ? " me" : ""}"><span class="n">${teamAv(t, "sm")} ${lab}</span><b>${isMe(t) ? "You" : esc(t.name)}</b><small>${sp ? `${proTeam(sport, sp)} ` : ""}${d.phase === "setup" ? (k === 0 ? "Up first" : `Pick ${k + 1}`) : packNow ? "Picking" : k === k0 && d.phase === "live" ? "On the clock" : d.packs && k > k0 ? `Pack turn ${Math.floor(k / n) + 1}` : k > k0 ? `${k - k0} away` : "Passed"}${via ? `, via ${esc(via.abbr)}` : ""}</small></div>`); }
      }
      const tk = `<div class="ticker" id="fk-ticker" tabindex="0" aria-label="Picks">${cards.join("")}</div>`;
      return d.bank ? `<div>${tk}<div class="budgets bank" aria-label="Time banks">${bankChips()}</div></div>` : tk;
    }
    // A contract league (D.auction.contracts): right after a manager wins a player, how many years he signs for
    function yearsAsk() {
      const d = D();
      if (!d.auction || !d.auction.contracts || me() == null) return "";
      const sale = d.sales.find((x) => x.team === me() && x.ask);
      const p = sale && ctx.byId[sale.pid];
      if (!p) return "";
      const max = d.auction.contracts.max, yrs = Array.from({ length: max }, (_, i) => i + 1);
      return `<div class="rl-now me yrs-ask" role="group" aria-label="Contract length for ${esc(p.n)}"><span class="rl-t"><small>You won ${esc(p.n)} for ${money(sale.price)}. How long is his deal?</small><b>He stays until it runs out, then goes back in the auction</b></span>
        <span class="yrs-b">${yrs.map((y) => `<button type="button" class="btn sm${sale.years === y ? " on" : ""}" data-years="${esc(sale.pid)}|${y}" aria-pressed="${sale.years === y}">${y} yr${y > 1 ? "s" : ""}</button>`).join("")}</span></div>`;
    }
    function lotBar() {
      const d = D(), n = now();
      if (d.phase !== "live") return `<div><div class="budgets">${budgetChips()}</div></div>`;
      const st = F.auctionState(d, n);
      const mine = me() != null;
      if (st.kind === "wave") return waveBar(st);
      if (st.kind === "nominate") {
        const t = team(st.team);
        // in person nobody is up to nominate: the room calls a name, and the budgets are what the room needs to see
        if (inPerson()) return `<div><div class="budgets">${budgetChips()}</div></div>`;
        return `<div><div class="lot">${teamAv(t, "lg")}<div class="lotp"><b class="disp">${isMe(t) ? "Your nomination" : esc(t.name) + " is nominating"}</b><span class="ps">${isMe(t) ? "Pick a player below and set an opening bid. Your queue nominates for you if time runs out." : "The next player goes up in a moment."}</span></div><span></span><span></span><span></span></div><div class="budgets">${budgetChips()}</div></div>`;
      }
      const lot = st.lot, p = ctx.byId[lot.pid], lead = team(lot.team);
      const can = mine && !isMe(lead) && F.maxBid(d, me()) > lot.bid && F.canAdd(d, ctx, me(), p).ok && !d.paused;
      if (ui.bidLot !== lot.pid) { ui.bidAmt = null; ui.bidLot = lot.pid; }
      const next = lot.bid + 1, max = mine ? F.maxBid(d, me()) : 0;
      const passed = mine && (lot.passed || []).includes(me());
      // a rental league: what the high bid buys, and the next line it would cross
      const RT = F.rentalOf(d), dealAt = (x) => F.rentalLabel(F.rentalTerms(RT, { price: x }));
      const up = RT ? F.rentalNext(RT, lot.bid) : null;
      const dealNow = RT ? `<span class="deal-n">${esc(dealAt(lot.bid))}</span>` : "";
      const dealUp = RT && up && up.at - lot.bid <= 15 ? `<span class="deal-n warn">${money(up.at)} or more: <b>${esc(F.rentalLabel(up.tier))}</b></span>` : "";
      const crosses = (x) => RT && F.rentalTerms(RT, { price: x }) !== F.rentalTerms(RT, { price: lot.bid });
      return `<div><div class="lot">${playerAv(sport, p, "lg")}<div class="lotp"><b class="disp">${esc(p.n)}</b><span class="ps">${posChips(sport, p)} ${proTeam(sport, p.t)}, ${esc(p.prank)}, value ${money(p.$)}. Nominated by ${esc(team(lot.by).name)}</span></div>
        <div class="bid"><small>${teamAv(lead, "sm")} ${isMe(lead) ? "Your bid" : esc(lead.abbr)}</small><b class="${isMe(lead) ? "win" : ""}">${money(lot.bid)}</b>${dealNow}${dealUp}</div>
        <div class="acts"><span class="bid-limit">${mine ? `Max bid ${money(max)} · ${F.spotsLeft(d, me())} spots left` : ""}</span>${can ? (() => { const v = ui.bidAmt && ui.bidAmt > lot.bid ? Math.min(max, ui.bidAmt) : next; return `<span class="bid-q">${[1, 5, 10].filter((x) => lot.bid + x <= max).map((x) => `<button type="button" class="btn sm${crosses(lot.bid + x) ? " cross" : ""}" data-bid="${lot.bid + x}" data-lot="${esc(lot.pid)}" aria-label="Bid ${money(lot.bid + x)} now${RT ? `: ${dealAt(lot.bid + x)}` : ""}" title="Bid ${money(lot.bid + x)} now${RT ? `: ${dealAt(lot.bid + x)}` : ""}">+${money(x)}</button>`).join("")}</span><label class="sr" for="fk-bid">Your bid</label><input type="number" inputmode="numeric" step="1" id="fk-bid" min="${next}" max="${max}" value="${v}"><button class="btn go" data-act="bid" data-lot="${esc(lot.pid)}">Bid <span id="fk-bidv">${money(v)}</span></button>${passed ? `<span class="ps">You passed</span>` : `<button class="btn ghost" data-act="pass">Pass</button>`}`; })()
          : mine ? `<span class="ps">${isMe(lead) ? "You have the high bid." : max <= lot.bid ? `Your max bid is ${money(max)}.` : esc(F.canAdd(d, ctx, me(), p).why || "")}</span>` : ""}</div></div>
        <div class="budgets">${budgetChips()}</div></div>`;
    }
    // A Dutch auction's wave: every player in it with the price showing, falling together. The first claim wins.
    // a rental league's Dutch auction: the deal each falling price buys (it gets longer as the price drops under a line)
    const waveDeal = (d, pid, price) => { const RT = F.rentalOf(d); if (!RT) return ""; const t = F.rentalTerms(RT, { price }); return ` · <span class="deal${t ? "" : " all"}" data-wdeal="${esc(pid)}">${esc(t ? `${t.starts} starts` : "All season")}</span>`; };
    function waveBar(st) {
      const d = D(), mine = me(), max = mine != null ? F.maxBid(d, mine) : 0, spots = mine != null ? F.spotsLeft(d, mine) : 0;
      const cards = (st.drip ? [] : st.lots).map((l) => {
        const p = ctx.byId[l.pid]; if (!p) return "";
        // claimed: he stays on the board, greyed, with who took him and for how much, until the wave ends
        if (l.sold) {
          const t = team(l.sold.team);
          return `<div class="wv-c sold${isMe(t) ? " mine" : ""}" data-wlot="${esc(l.pid)}">
            <span class="wv-p" data-player="${esc(p.id)}">${playerAv(sport, p, "sm")}<span class="wv-n"><b>${esc(p.n)}</b><small>${posChips(sport, p)} ${proTeam(sport, p.t)} · value ${money(p.$)}${waveDeal(d, p.id, l.sold.price).replace(/ data-wdeal="[^"]*"/, "")}</small></span></span>
            <span class="wv-d"><b>${money(l.sold.price)}</b><small>from ${money(l.start)}</small></span>
            <span class="wv-by">${teamAv(t, "sm")}<b>${isMe(t) ? "Yours" : esc(t.abbr)}</b></span></div>`;
        }
        const fit = mine != null && spots > 0 ? F.canAdd(d, ctx, mine, p) : null;
        const can = fit && fit.ok && st.open && !d.paused && l.price <= max;
        const why = mine == null ? "" : spots <= 0 ? "Your roster is full" : fit && !fit.ok ? fit.why || "Doesn't fit" : l.price > max ? `Yours at ${money(max)}` : !st.open ? "Opens in a moment" : "";
        const q = mine != null && team(mine).queue.includes(p.id), ord = mine != null ? (team(mine).orders || {})[p.id] : null;
        return `<div class="wv-c${q || ord ? " star" : ""}${fit && !fit.ok ? " off" : ""}" data-wlot="${esc(l.pid)}" data-start="${l.start}">
          <span class="wv-p" data-player="${esc(p.id)}">${playerAv(sport, p, "sm")}<span class="wv-n"><b>${esc(p.n)}</b><small>${posChips(sport, p)} ${proTeam(sport, p.t)} · value ${money(p.$)}${waveDeal(d, p.id, l.price)}</small></span></span>
          ${mine != null ? `<button type="button" class="wv-d wv-db" data-sale="${esc(l.pid)}" title="Leave a price: he's yours when he gets there" aria-label="${esc(p.n)}, ${money(l.price)} now. Leave a price${ord ? `, yours is ${money(ord.p)}` : ""}"><b data-wprice="${esc(l.pid)}">${money(l.price)}</b><small${ord ? ` class="mine"` : ""}>${ord ? `you ${money(ord.p)}` : `from ${money(l.start)}`}</small></button>` : `<span class="wv-d"><b data-wprice="${esc(l.pid)}">${money(l.price)}</b><small>from ${money(l.start)}</small></span>`}
          ${mine != null ? `<button class="btn sm go" data-claim="${esc(l.pid)}"${can ? "" : " disabled"} title="${esc(why || "Take him at the price showing")}">Claim</button><small class="wv-w" data-wwhy="${esc(l.pid)}">${esc(why)}</small>` : ""}
          <span class="wv-bar"><i data-wbar="${esc(l.pid)}" style="width:${Math.round(100 * (l.price - 1) / Math.max(1, l.start - 1))}%"></i></span></div>`;
      }).join("");
      // what you still need, where you're looking while prices fall: open starting spots, then bench spots
      let need = "";
      if (mine != null) {
        const ros = F.rosters(d)[mine].map((id) => ctx.byId[id]).filter(Boolean), got = F.assign(sport, ros, d.lineup);
        const open = d.lineup.filter((sl, i) => !got[i]), by = {};
        for (const sl of open) by[sl] = (by[sl] || 0) + 1;
        const bench = Math.max(0, spots - open.length);
        need = `<div class="wv-need" aria-label="Spots you still need"><b>Need</b>${Object.entries(by).map(([sl, k]) => `<span class="slot">${esc(sl)}${k > 1 ? ` <i>&times;${k}</i>` : ""}</span>`).join("") || `<span class="ps">Starters set</span>`}${bench ? `<span class="ps">+ ${bench} bench</span>` : ""}<span class="ps wv-max">Max ${money(max)}<span class="wv-long"> on one player</span></span></div>`;
      }
      if (st.drip) return saleBar(st, need);
      const head = !st.wave ? "The next wave is being set." : st.open ? (st.unsold ? `Every price falls until someone claims him. First claim wins.${mine != null ? " Tap a price to leave your own." : ""}` : "All claimed. The next wave is coming.") : `Look them over. Prices start falling in a moment.${mine != null ? " Tap a price to leave your own." : ""}`;
      return `<div><div class="wave${st.open ? " open" : ""}"><div class="wv-h"><b class="disp">Wave ${st.n}</b><span class="ps">${head}</span></div>${need}<div class="wv-g">${cards || `<p class="ps" style="margin:0">Everyone in this wave is sold.</p>`}</div></div><div class="budgets">${budgetChips()}</div></div>`;
    }
    // The slow sale's panel: what you need, the prices you've left, and the last few to go. The players themselves
    // are in the table below, each with his price now; the price is the button (saleDialog).
    function saleBar(st, need) {
      const d = D(), mine = me(), by = {};
      for (const l of st.lots) by[l.pid] = l;
      const ords = mine != null ? Object.entries(team(mine).orders || {}).map(([pid, o]) => ({ p: ctx.byId[pid], o, l: by[pid] })).filter((x) => x.p && x.l && !x.l.sold).sort((a, b) => (b.l.price - b.o.p) - (a.l.price - a.o.p)).reverse() : [];
      const chips = ords.map((x) => `<button type="button" class="sl-o" data-sale="${esc(x.p.id)}" title="Change or remove this price"><b>${esc(last(x.p.n))}</b> at ${money(x.o.p)}<small>now <span data-wprice="${esc(x.p.id)}">${money(x.l.price)}</span></small></button>`).join("");
      const gone = d.sales.filter((x) => !x.keeper).slice(-4).reverse().map((x) => { const p = ctx.byId[x.pid], t = team(x.team); return p ? `<span class="sl-g${isMe(t) ? " me" : ""}">${teamAv(t, "sm")}<b>${esc(last(p.n))}</b> ${money(x.price)}</span>` : ""; }).join("");
      const head = !st.wave ? "The sale is being set up." : !st.open ? "Prices start falling in a moment." : "Every player's price is falling. Tap a price to claim him now, or leave a price and he's yours when he gets there.";
      return `<div><div class="wave sale${st.open ? " open" : ""}"><div class="wv-h"><b class="disp">The sale</b><span class="ps">${head}</span></div>${need}
        ${mine != null ? `<div class="sl-r"><b>Your prices</b>${chips || `<span class="ps">None yet. Open a player and leave a price.</span>`}</div>` : ""}
        ${gone ? `<div class="sl-r"><b>Just went</b>${gone}</div>` : ""}</div><div class="budgets">${budgetChips()}</div></div>`;
    }
    // Claim a player in the sale, or leave a price on him. Before the sale opens there's no price yet, only the order.
    function saleDialog(pid) {
      const d = D(), p = ctx.byId[pid], mine = me();
      if (!p || mine == null || d.phase === "done") return;
      const st = d.phase === "live" ? F.auctionState(d, now()) : null, lot = st && st.lots.find((l) => l.pid === pid && !l.sold);
      const max = F.maxBid(d, mine), fit = F.canAdd(d, ctx, mine, p), has = (team(mine).orders || {})[pid];
      const canNow = lot && st.open && !d.paused && fit.ok && lot.price <= max;
      const why = !fit.ok ? fit.why || "He doesn't fit your roster" : lot && lot.price > max ? `He's ${money(lot.price)} now and the most you can spend on one player is ${money(max)}` : "";
      dialog(`<div class="pc-h">${playerAv(sport, p, "lg")}<div><h3 class="disp">${esc(p.n)}</h3><div class="ps">${posChips(sport, p)} ${proTeam(sport, p.t)} · value ${money(p.$)}${lot ? ` · <b>${money(lot.price)}</b> now, from ${money(lot.start)}` : d.phase === "live" ? (drip() ? " · not in the sale" : " · not up yet: your price waits for his wave") : ""}</div></div></div>
        <form class="stack">${lot ? `<div><button class="btn go" name="go" value="claim"${canNow ? "" : " disabled"}>Claim him now for ${money(lot.price)}</button>${why ? `<p class="ps bad" style="margin:6px 0 0">${esc(why)}</p>` : ""}</div>` : ""}
        <div class="field"><label for="fk-ord">${lot ? "Or claim him for me when he reaches" : "Claim him for me when he reaches"}</label><input type="number" id="fk-ord" name="amt" inputmode="numeric" min="${d.auction.minBid}" max="${max}" step="1" value="${has ? has.p : ""}" placeholder="${Math.max(d.auction.minBid, Math.round((p.$ || 1) * 0.9))}">
          <p class="hint">The first to get there wins, so a higher price beats a lower one. You pay your price, or less if he's already under it. You can spend up to ${money(max)} on one player.</p></div>
        <div class="row"><button class="btn${lot ? "" : " go"}" name="go" value="set">${has ? "Change my price" : "Leave this price"}</button>${has ? `<button class="btn ghost" name="go" value="off">Remove my price</button>` : ""}<button type="button" class="btn ghost" data-close>Cancel</button></div></form>`,
        (fd, f, sub) => {
          const go = sub && sub.value, n = now();
          if (go === "claim") { const r = F.claim(D(), ctx, mine, pid, n); if (r.ok) { toast(`${p.n} is yours for ${money(r.price)}.`); alerts.chime("deck"); } else toast(r.why, true); save(); render(); return; }
          const amt = go === "off" ? 0 : +fd.get("amt");
          if (go !== "off" && !(amt >= d.auction.minBid)) { toast(`Enter a price of ${money(d.auction.minBid)} or more.`, true); return false; }
          const r = F.order(D(), ctx, mine, pid, amt, n);
          if (!r.ok) { toast(r.why, true); return false; }
          toast(r.off ? `Your price on ${p.n} is off.` : r.got ? `${p.n} was already under ${money(amt)}: he's yours.` : `${p.n} is yours if he reaches ${money(amt)} first.`);
          save(); render();
        }, { dark: true });
    }
    // the falling prices, between renders: the number, its bar, and whether you can claim yet
    let saleDrawn = 0;
    function drawWave() {
      const d = D();
      if (!dutch() || d.phase !== "live") return;
      // the sale moves a dollar every few minutes: no need to repaint it four times a second
      if (drip()) { if (Date.now() - saleDrawn < 3000) return; saleDrawn = Date.now(); }
      const st = F.auctionState(d, now()), mine = me(), max = mine != null ? F.maxBid(d, mine) : 0, by = {};
      for (const l of st.lots) if (!l.sold) by[l.pid] = l;
      for (const b of $$("[data-wprice]", el)) {
        const l = by[b.dataset.wprice]; if (!l) continue;
        const txt = money(l.price);
        if (b.textContent !== txt) { b.textContent = txt; b.classList.remove("tick"); void b.offsetWidth; b.classList.add("tick"); }
      }
      for (const bar of $$("[data-wbar]", el)) { const l = by[bar.dataset.wbar]; if (l) bar.style.width = Math.round(100 * (l.price - 1) / Math.max(1, l.start - 1)) + "%"; }
      const RT = F.rentalOf(d);
      if (RT) for (const tg of $$("[data-wdeal]", el)) {
        const l = by[tg.dataset.wdeal]; if (!l) continue;
        const t = F.rentalTerms(RT, { price: l.price }), txt = t ? `${t.starts} starts` : "All season";
        if (tg.textContent !== txt) { tg.textContent = txt; tg.classList.toggle("all", !t); }
      }
      if (mine == null || !st.open || d.paused || F.spotsLeft(d, mine) <= 0) return;
      for (const btn of $$("button[data-claim][disabled]", el)) {
        const l = by[btn.dataset.claim];
        if (l && l.price <= max && F.canAdd(d, ctx, mine, ctx.byId[l.pid]).ok) { btn.disabled = false; const why = btn.parentNode.querySelector("[data-wwhy]"); if (why) why.textContent = ""; }
      }
    }
    function budgetChips() {
      const d = D(), lot = d.auction.lot;
      // each team's money; its max bid only when it can't top the bid on the block
      return d.round1.map((id) => { const t = team(id), mx = F.maxBid(d, id), out = lot && lot.team !== id && mx <= lot.bid; return `<span class="${isMe(t) ? "me" : ""}${lot && lot.team === id ? " lead" : ""}${out ? " out" : ""}" title="${esc(t.name)}: ${F.spotsLeft(d, id)} spots left, max bid ${money(mx)}">${teamAv(t, "sm")}<b>${esc(t.abbr)}</b> ${money(t.budget)}${out ? ` <span class="ps">can't top it</span>` : ""}</span>`; }).join("");
    }

    /* ---------- a pack draft: the sealed pack, the rip, the cards ---------- */
    const packKey = (q) => `fk-pack:${D().seed}:${q}`;
    function packOpened(q) {
      if ((ui.opened || {})[q]) return true;
      try { return !!sessionStorage.getItem(packKey(q)); } catch (e) { return false; }
    }
    // the pack in front of a team: who opened it, and who passed it on
    function packWhere(d, teamId) {
      const n = d.round1.length, seat = d.round1.indexOf(teamId), { q, j } = F.packAt(d, F.packTurnNow(d)), dir = q % 2 === 0 ? 1 : -1;
      const at = (k) => d.round1[(((seat - dir * k) % n) + n) % n];
      return { opener: at(j), from: at(1) };
    }
    const TIER = { chase: "Chase", star: "Star", rare: "Rare" };
    function packSealed(pat, pk) {
      return `<div class="pkd-seal"><button type="button" class="pkd-foil" data-act="rip" aria-label="Open pack ${pat.q + 1}"><span class="pkd-fm">${opts.brand && opts.brand.mark ? opts.brand.mark : ""}</span><b>Pack ${pat.q + 1}</b><small>${pk.length} cards</small><i aria-hidden="true"></i></button>
        <div class="pkd-sx"><h3 class="disp">Your pack is sealed</h3><p>${D().packs.price ? `Every pack has a star and one mystery card. Every card has a price, and you have $${D().packs.budget} for the whole draft, so the star isn't always the pick.` : "Every pack has a star. A few hold a chase card."} The cards turn over from the bottom up, so the best one comes last.</p><button type="button" class="btn go" data-act="rip">Open the pack</button></div></div>`;
    }
    function packGrid(rows, pat, myTurn, mine) {
      const d = D(), tier = d.packs.tier || {};
      const ripping = ui.rip && ui.rip.q === pat.q && Date.now() - ui.rip.at < 900 + rows.length * 380;
      const since = ripping ? Date.now() - ui.rip.at : 0;
      // the flip order: worst first, the hit last
      // a mystery card flips first and sits last, so neither gives away where he ranks
      const isM = (p) => !!(d.packs.mystery && d.packs.mystery[p.id]);
      const order = rows.filter(isM).concat(rows.filter((p) => !isM(p)).sort((a, b) => (b.rank || 1e5) - (a.rank || 1e5))).map((p) => p.id);
      const list = rows.filter((p) => !isM(p)).sort((a, b) => (a.rank || 1e5) - (b.rank || 1e5)).concat(rows.filter(isM));
      return `<div class="pkd-grid${ripping ? " rip" : ""}" role="list">${list.map((p) => {
        const t = tier[p.id] || "base", can = F.canAdd(d, ctx, mine, p), ok = can.ok, i = order.indexOf(p.id);
        const price = d.packs.price ? d.packs.price[p.id] || 1 : null, myst = d.packs.mystery && d.packs.mystery[p.id];
        const tag = price != null ? `<span class="pkd-p" title="What he costs from your budget">$${price}</span>` : "";
        const why = !ok ? `<span class="ps pkd-why">${/afford|limit|left/.test(can.why || "") ? esc(can.why) : "No room for him"}</span>` : "";
        // a mystery card stays face down: its tier and position, and what that tier goes for
        if (myst) return `<article role="listitem" class="pkd t-${t} myst${ok ? "" : " dim"}" style="--d:${i * 380 - since}ms">
          ${tag}${TIER[t] ? `<span class="pkd-t">${TIER[t]}</span>` : ""}<span class="pkd-q" aria-hidden="true">?</span>
          <b class="pkd-n">Mystery ${esc(S.positions(p)[0])}</b><span class="pkd-s">${posChips(sport, p)} Face down</span>
          <span class="pkd-r"><span><small>Priced at</small><b>the ${esc((TIER[t] || "base").toLowerCase())} average</b></span></span>
          ${myTurn && ok ? `<button class="btn go sm" data-pick="${esc(p.id)}">Draft him</button>` : why}</article>`;
        return `<article role="listitem" class="pkd t-${t}${ok ? "" : " dim"}" style="--d:${i * 380 - since}ms" data-player="${esc(p.id)}">
          ${tag}${TIER[t] ? `<span class="pkd-t">${TIER[t]}</span>` : ""}${playerAv(sport, p, "lg")}
          <b class="pkd-n">${esc(p.n)}</b><span class="pkd-s">${posChips(sport, p)} ${proTeam(sport, p.t)}</span>
          <span class="pkd-r"><span><small>Overall</small><b>#${p.rank || "-"}</b></span><span><small>Position</small><b>${esc(p.prank || "-")}</b></span></span>
          ${myTurn && ok ? `<button class="btn go sm" data-pick="${esc(p.id)}">Draft</button>` : why}</article>`;
      }).join("")}</div>`;
    }

    /* left side: players, board, picks, results */
    let adviceCache = null;
    // On a phone, your turn as a bar pinned to the bottom: the clock, and one tap to draft the top of your queue
    // (or the coach's best fit)
    function turnBar() {
      const d = D(), mine = me();
      if (mine == null || d.phase !== "live" || auction() || d.packs || mystery()) return "";
      const c = F.onClock(d, now());
      if (!c || c.team !== mine || c.trivia || team(mine).auto) return "";
      const ok = (p) => p && ctx.own[p.id] == null && F.canAdd(d, ctx, mine, p).ok;
      const q = team(mine).queue.map((id) => ctx.byId[id]).find(ok);
      const a = draftCoachAdvice() || {}, p = q || (ok(a.fit) ? a.fit : null) || ctx.available.find(ok);
      // what you need to decide: the pick, the player, where he ranks, and what's still open on your roster
      const open = Object.entries(openSpots(mine)).map(([sl, k]) => `${sl}${k > 1 ? `×${k}` : ""}`).join(" ");
      return `<div class="turn-bar show-m" role="status"><span class="ring" id="fk-ring3"><span id="fk-timer3"></span></span><span class="tb-who"><small>Your pick, ${esc(F.pickLabel(d, c.index))}${open ? `, need ${esc(open)}` : ""}</small>${p ? `<b data-player="${esc(p.id)}">${esc(p.n)}</b><span>${q ? "Top of your queue" : "Best fit"} · ${esc(S.positions(p).join(", "))} ${esc(p.t || "")} · #${p.rank}${p.prank ? `, ${esc(p.prank)}` : ""}</span>` : `<b>Pick a player</b>`}</span>${p ? `<button type="button" class="btn go" data-pick="${esc(p.id)}">Draft</button>` : ""}</div>`;
    }
    function draftCoachAdvice() {
      const E = FK.experience, d = D(), mine = me();
      if (!E || mine == null) return null;
      const key = `${d.created}:${d.phase}:${F.made(d).length}:${mine}:${sport.statView}:${ctx.players[0] && ctx.players[0].v}:${d.teams[mine].budget}`;
      if (!adviceCache || adviceCache.key !== key) adviceCache = { key, advice: E.draftAdvice(F, d, ctx, mine) };
      return adviceCache.advice;
    }
    // White elephant, on your turn: the best players you could steal instead, right above the list (the full list lives
    // in the Steals tab). Drafted players are hidden from the Available list, so without this the steal is easy to miss.
    function stealHint() {
      const d = D(), m = me();
      if (!elephant() || m == null || d.phase !== "live") return "";
      const c = F.onClock(d, now()); if (!c || c.team !== m) return "";
      const can = Object.keys(ctx.own).filter((id) => ctx.own[id] !== m && ctx.byId[id]).map((id) => ctx.byId[id]).sort((a, b) => a.rank - b.rank).filter((p) => { const ok = stealOk(p.id); return ok && ok.ok; }).slice(0, 3);
      if (!can.length) return "";
      return `<div class="steal-hint" role="note"><b>Or steal</b>${can.map((p) => `<span class="sh-p"><button type="button" class="sh-n" data-player="${esc(p.id)}">${esc(p.n)}</button><small>${esc(S.positions(p)[0] || "")} · ${esc(team(ctx.own[p.id]).name)}</small><button type="button" class="btn xs warn" data-steal="${esc(p.id)}">Steal</button></span>`).join("")}<small class="sh-left">${F.stealsLeft(d, m)} left</small></div>`;
    }
    function draftCoach() {
      const a = draftCoachAdvice(); if (!a) return stealHint();
      const item = (label, p, why) => `<div class="lab-coach-item"><small>${label}</small><div class="lcn"><button type="button" data-player="${esc(p.id)}">${esc(p.n)}</button>${injTag(p)}</div><span>${why}</span></div>`;
      // your pick isn't up yet (before the draft, or someone else is on the clock): the best player now will likely be
      // gone, so the suggestion is who should still be there when it comes, and the best fit among them
      if (a.wait > 0 && a.later) {
        const at = a.next ? plab(a.next - 1) : "", away = `${a.wait} ${a.wait === 1 ? "pick" : "picks"} away`;
        const lf = a.laterFit && a.laterFit.id !== a.later.id ? a.laterFit : null;
        return `<div class="lab-coach${lf ? "" : " one"}" aria-label="Draft guidance">${item(`Likely there at your pick${at ? `, ${esc(at)}` : ""}`, a.later, `${away}. A rank-based estimate: the best player now will likely be gone.`)}${lf ? item("Best fit then", lf, `Fills a spot you still need (${esc(S.positions(lf)[0] || "")}), and should still be there. #${lf.rank} overall`) : ""}</div>` + stealHint();
      }
      // one suggestion: the best player left when he's also what your roster needs, and only when they differ, both
      const same = a.fit.id === a.best.id, pos = S.positions(a.fit)[0];
      const pick = same ? item("Suggested pick", a.fit, `#${a.best.rank}, the best player left, and he fits your roster`)
        : item("Suggested pick", a.fit, auction() ? `Fits your open spots and your budget. #${a.fit.rank} overall` : `Fills a spot you still need (${esc(pos)}). #${a.fit.rank} overall`) + item("Best player left", a.best, `#${a.best.rank} for this scoring`);
      return `<div class="lab-coach${same ? " one" : ""}" aria-label="Draft guidance">${pick}${a.later && a.wait > 0 ? item("Next-pick watch", a.later, `Likely still there at your next pick, ${a.wait} ${a.wait === 1 ? "pick" : "picks"} away. A rank-based estimate.`) : ""}</div>` + stealHint();
    }
    let lastSort = "";
    function players() {
      const d = D(), n = now(), mine = me();
      lastSort = "";
      const c = !auction() && d.phase === "live" ? F.onClock(d, n) : null;
      // entering picks for the room: the buttons draft for whoever is on the clock
      const forTeam = enterAll() && c ? c.team : mine;
      const myTurn = d.packs ? mine != null && F.packSlot(d, mine) >= 0 : c && (c.team === mine || (enterAll() && !!c));
      const st = auction() && d.phase === "live" ? F.auctionState(d, n) : null;
      const myNom = st && st.kind === "nominate" && st.team === mine;
      let rows = (ui.show === "all" ? opts.players : ctx.available).filter((p) => passes(sport, p, ui.f));
      // healthy: leaves out anyone listed out, doubtful, on IR or suspended (questionable and probable stay)
      if (ui.show === "healthy") rows = rows.filter((p) => !/^(out|o|d|doubtful|ir|il|injured reserve|pup|nfi|sus|suspended)\b/i.test(String(p.inj || "").trim()));
      // prospect rounds: the list is the prospects (always, on "Prospects"), unless you ask for everyone
      const proNow = d.prospects && d.phase === "live" && c && F.prospectRound && F.prospectRound(d, c.index);
      if (d.prospects && (ui.show === "pros" || (proNow && ui.show !== "all"))) rows = rows.filter((p) => S.isProspect(d.prospects.rule, p)).sort((a, b) => (a.prk || 9999) - (b.prk || 9999));
      // team roulette: the list shows the wheel's team for the pick on the clock, unless you ask for everyone
      const sn = spinNow(), only = sn && sn.t && !ui.rlAll && ui.show !== "all";
      if (only) rows = rows.filter((p) => p.t === sn.t);
      // a pack draft: the list is the pack in front of you, unless you ask for everyone
      const pk = d.packs && d.phase === "live" && mine != null ? F.packFor(d, ctx, mine) : null, packOnly = pk && !ui.rlAll && ui.show !== "all";
      if (packOnly) rows = rows.filter((p) => pk.includes(p.id));
      // every pick you have left is needed for an open starting spot (only K and DEF to go, say): show only who fits
      let fitBar = "";
      // the team the buttons pick for: yours, or whoever is on the clock when you enter picks for the room
      const fitT = forTeam != null ? forTeam : mine;
      if (fitT != null && d.phase === "live" && ui.show !== "all") {
        const ros = F.rosters(d)[fitT].map((id) => ctx.byId[id]).filter(Boolean), left = F.sizeOf(d, fitT) - ros.length;
        const got = F.assign(sport, ros, d.lineup), open = d.lineup.filter((sl, i) => !got[i]);
        if (left > 0 && open.length && left <= open.length) {
          const names = [...new Set(open)], fitN = rows.filter((p) => F.canAdd(d, ctx, fitT, p).ok).length, spotW = auction() ? "spot" : "pick";
          if (!ui.fitAll && fitN) rows = rows.filter((p) => F.canAdd(d, ctx, fitT, p).ok);
          fitBar = `<div class="rl-bar"><span>${ui.fitAll ? "Showing everyone." : `Only ${names.join(names.length > 2 ? ", " : " and ").replace(/, ([^,]*)$/, ", and $1")} fit${fitT !== mine ? ` ${esc(team(fitT).name)}'s last ${left === 1 ? spotW : `${left} ${spotW}s`}` : left === 1 ? ` your last ${spotW}` : ` your last ${left} ${spotW}s`}, so that's who's showing.`}</span><button class="btn xs" data-act="fitall">${ui.fitAll ? "Only who fits" : "Show everyone"}</button></div>`;
        }
      }
      const cash = (n) => "$" + Math.round(n || 0);        // `money` is the pack draft's budget further down this function
      const saleLots = drip() && st && st.lots ? Object.fromEntries(st.lots.filter((l) => !l.sold).map((l) => [l.pid, l])) : null;
      const actions = (p) => {
        if (ctx.own[p.id] != null) { const ok = stealOk(p.id); return `${ok && ok.ok ? `<button class="btn xs warn" data-steal="${esc(p.id)}">Steal</button> ` : ""}${teamAv(team(ctx.own[p.id]), "sm")}`; }
        if (enterAll() && auction() && d.phase === "live") return `<button class="btn xs go" data-sold="${esc(p.id)}">Sold</button>`;
        if (mine == null && !enterAll()) return "";
        if (mine == null) return c && F.canAdd(d, ctx, forTeam, p).ok ? `<button class="btn xs go" data-pick="${esc(p.id)}">Draft for ${esc(team(forTeam).abbr || team(forTeam).name)}</button>` : "";
        const ok = F.canAdd(d, ctx, forTeam != null ? forTeam : mine, p).ok;
        const q = team(mine).queue.includes(p.id);
        if (drip() && d.phase !== "done") {
          const l = saleLots && saleLots[p.id], o = (team(mine).orders || {})[p.id];
          const btn = l ? `<button class="btn xs go sl-b" data-sale="${esc(p.id)}" aria-label="${esc(p.n)}, ${cash(l.price)} now${o ? `, your price ${cash(o.p)}` : ""}"><b data-wprice="${esc(p.id)}">${cash(l.price)}</b>${o ? `<small>you ${cash(o.p)}</small>` : ""}</button>` : d.phase === "setup" ? `<button class="btn xs sl-b" data-sale="${esc(p.id)}">${o ? `<b>${cash(o.p)}</b><small>your price</small>` : `Set<span class="hide-s"> price</span>`}</button>` : "";
          return `${btn} <button class="star${q ? " on" : ""}" data-queue="${esc(p.id)}" aria-label="${q ? "Remove" : "Add"} ${esc(p.n)} ${q ? "from" : "to"} your watch list" aria-pressed="${!!q}">${q ? "\u2605" : "\u2606"}</button>`;
        }
        return `${myTurn && ok && !d.packs ? `<button class="btn xs go" data-pick="${esc(p.id)}"${forTeam !== mine ? ` title="Draft for ${esc(team(forTeam).name)}" aria-label="Draft ${esc(p.n)} for ${esc(team(forTeam).name)}"` : ""}>Draft</button> ` : ""}${myNom && ok ? `<button class="btn xs go" data-nominate="${esc(p.id)}">Nominate</button> ` : ""}<button class="star${q ? " on" : ""}" data-queue="${esc(p.id)}" aria-label="${q ? "Remove" : "Add"} ${esc(p.n)} ${q ? "from" : "to"} your queue" aria-pressed="${!!q}" title="${q ? "In your queue" : "Add to queue"}">${q ? "&#9733;" : "&#9734;"}</button>`;
      };
      // a hard cap: players you can't fit under it can be hidden (opts.capHide hides them to start); anyone you can't
      // take for another reason (protected, his team already lost a player) stays, dimmed
      let capN = 0, capHid = false;
      if (d.hardCap && mine != null && d.phase !== "done" && ui.show !== "all") {
        const af = opts.hooks && opts.hooks.afford;   // a host's own salary test (hooks.afford), else the cap reasons canAdd gives
        const over = rows.filter((p) => { if (ctx.own[p.id] != null) return false; if (af) return !af(d, team(mine), p); const r = F.canAdd(d, ctx, mine, p); return !r.ok && /over the cap|under the cap|leaves \$|cap room|\bcap\b/i.test(r.why || ""); });
        capN = over.length; capHid = ui.capShow == null ? !!opts.capHide : !ui.capShow;
        if (capHid && capN) { const ov = new Set(over); rows = rows.filter((p) => !ov.has(p)); }
      }
      // your board, when you've made one: its place and tier, sortable, and the sort the room opens on
      const bd = mine != null ? myBoard.of(sport.key, opts.players) : null, at = bd && bd.custom ? myBoard.places(bd) : null;
      const lead = at ? [{ k: "my", label: "Mine", cls: "r num", title: "Your board, from the Rankings page", sort: (p) => (at[p.id] ? at[p.id].n : 1e4), asc: true, html: (p) => (at[p.id] ? `<b>${at[p.id].n}</b><span class="tier-n">T${at[p.id].tier}</span>` : "") }] : [];
      if (at && !ui.sortSet) { ui.sort = { k: "my", dir: 1 }; ui.sortSet = true; }
      const cols = poolColumns(sport, { players: opts.players, group: groupOf(sport, ui.f), scoring: d.scoring, actions, lead, compact: true, auction: auction(), dynasty: !!(d.season && d.season.dynasty), money: auction() || opts.money === true ? undefined : false, value: opts.value === true, salary: !!d.hardCap });
      rows = sortRows(rows, cols, ui.sort);
      const pat = pk ? F.packAt(d, F.packTurnNow(d)) : null, pw = pk ? packWhere(d, mine) : null;
      const sealed = pk && packOnly && pat.j === 0 && myTurn && !packOpened(pat.q);
      if (sealed) return packSealed(pat, pk);
      const chase = pk && pat.j === 0 ? d.round1.filter((id, seat) => (d.packs.cards[pat.q][seat] || []).some((x) => (d.packs.tier || {})[x] === "chase")) : [];
      const chaseLine = chase.length ? ` Chase card${chase.length > 1 ? "s" : ""} in ${chase.map((id) => (isMe(team(id)) ? "yours" : esc(team(id).name))).join(", ")}.` : "";
      const money = pk && d.packs.price && mine != null ? F.packMoney(d, mine) : null;
      const moneyBar = money ? `<div class="pkd-money"><span><b>$${money.left}</b> left of $${d.packs.budget}</span><span>${money.picks} pick${money.picks === 1 ? "" : "s"} to go, about $${Math.round(money.per)} each</span>${myTurn ? `<span>Most you can pay now <b>$${money.max}</b></span>` : ""}</div>` : "";
      const packBar = pk ? moneyBar + `<div class="rl-bar"><span>${packOnly ? `${pat.j === 0 ? `Pack ${pat.q + 1}: ${pk.length} cards.${chaseLine}` : `Passed from ${esc(team(pw.from).name)}${pw.opener !== pw.from ? `, opened by ${esc(team(pw.opener).name)}` : ""}: ${pk.length} left.`} ${myTurn ? "Take one" : "You've picked"}, then it goes ${pat.q % 2 === 0 ? "left" : "right"}.` : "Showing everyone. You can only take a player from your pack."}</span><button class="btn xs" data-act="rlall">${packOnly ? "Show everyone" : "Only my pack"}</button></div>` : "";
      const rlBar = packBar || sn && sn.t ? packBar || `<div class="rl-bar"><span>${only ? `Showing ${esc(teamFull(sn.t))} players: the wheel's team for this pick.` : `Showing everyone. This pick has to come from ${esc(teamFull(sn.t))}.`}</span><button class="btn xs" data-act="rlall">${only ? "Show everyone" : `Only ${esc(sn.t)}`}</button></div>` : "";
      if (packOnly) return fitBar + rlBar + packGrid(rows, pat, myTurn, mine);
      // Hard Cap: your payroll against the line, and what's left for each open spot
      const capBar = d.hardCap && mine != null ? (() => {
        const h = d.hardCap, pay = F.payroll(d, ctx, mine), open = Math.max(0, F.sizeOf ? F.sizeOf(d, mine) - F.rosters(d)[mine].length : 0), room = h.line - pay;
        return `<div class="pkd-money hc-bar"><span><b>${S.money(room)}</b> room under the ${S.money(h.line)} line</span><span>${S.money(pay)} paid${open ? `, ${open} spot${open === 1 ? "" : "s"} to fill: about ${S.money(room / open)} each` : ""}</span>${capN ? `<button class="btn xs" type="button" data-act="capshow" aria-pressed="${!capHid}">${capHid ? `Show ${capN} you can't afford` : `Hide ${capN} you can't afford`}</button>` : `<span class="ps">Everyone left fits under the line</span>`}</div>`;
      })() : "";
      // the phone's sort list skips name (tap the header), games played and points per game (total points covers it)
      const sortable = cols.filter((c) => c.sort && c.label && !c.raw && !c.gp && !c.fpg && c.k !== "name");
      const SORT_NAME = { rank: "Overall rank", name: "Name", prank: "Position rank", my: "My rank" };
      const sortSel = `<div class="psort show-m"><label for="fk-psort">Sort by</label><select id="fk-psort">${sortable.map((c) => `<option value="${esc(c.k)}"${ui.sort.k === c.k ? " selected" : ""} title="${esc(c.title || "")}">Sort: ${esc(SORT_NAME[c.k] || (/^<|\s{2}/.test(c.label) ? c.title : c.label) || c.title)}</option>`).join("")}</select></div>`;
      // the phone's sort menu sits in the filter bar, beside the stats menu (render and renderLeft put it there)
      lastSort = sortSel;
      const roomBar = enterAll() && c && !auction() ? `<div class="rl-bar"><span>${F.inRoom(d, c.team) ? `In-person draft: tap Draft next to a player to enter ${esc(team(c.team).name)}'s pick.` : `<b>${esc(team(c.team).name)}</b> is picking remotely${F.isBot(team(c.team)) ? "; its bot will pick" : ", from their own device"}. If they tell you the pick, you can enter it here.`}</span><button type="button" class="btn xs ghost" data-act="shot">${d.shot && d.shot.k === c.index ? "Stop the shot clock" : "Shot clock"}</button>${F.inRoom(d, c.team) ? `<button type="button" class="btn xs${c.softLeft != null && c.softLeft <= 0 ? " go" : " ghost"}" data-act="bestavail" title="Draft the best player available for ${esc(team(c.team).name)}, as autodraft would">Pick best available</button>` : ""}<button type="button" class="btn xs ghost" data-act="room">Who's in the room</button></div>`
        : inPerson() && !enterAll() && c && !auction() ? `<div class="rl-bar"><span>${c.team === mine ? "You're up. Make your pick here, or tell the commissioner." : `In-person draft: the commissioner enters picks for the teams in the room.`}</span></div>` : "";
      // a page that hosts the room can put its own notice above the list (opts.banner)
      const hostBar = opts.banner ? opts.banner() || "" : "";
      return draftCoach() + roomBar + fitBar + hostBar + capBar + rlBar + table({ cols, rows, sort: ui.sort, dense: true, id: "fk-pool", cls: (ui.sort.k && !["rank", "name", "my"].includes(ui.sort.k) ? "srtd" : "") + (myTurn && !d.packs ? " turn" : ""), limit: ui.limit || POOL_ROWS, step: 100, empty: "No one matches.",
        rowAttr: (p) => `data-player="${esc(p.id)}" class="${mine != null && ctx.own[p.id] == null && !F.canAdd(d, ctx, mine, p).ok ? "dim" : ""}"` });
    }
    // a board cell's name: first initial and last name ("J. Smith-Njigba"); a defense by its team
    // a TV card's name, the way a sticker board has it: the last name (a defense is its team)
    const lastOf = (p) => { if (S.positions(p).includes("DEF")) return `${p.t} D/ST`; const w = String(p.n).split(" "); return w.length > 1 ? w.slice(1).join(" ") : p.n; };
    const shortName = (p) => { if (S.positions(p).includes("DEF")) return `${p.t} D/ST`; const w = String(p.n).split(" "); return w.length > 1 && !/^(Jr\.?|Sr\.?|II|III|IV)$/.test(w[1]) ? `${w[0][0]}. ${w.slice(1).join(" ")}` : p.n; };
    // projections or last season's stats, side by side as a switch
    // which numbers the table shows, as dropdowns the way Yahoo and ESPN have them: this season's projections, this
    // season's stats or last season's (the columns and their sorts follow), and standard or advanced stat columns
    function statSeg() {
      // one menu: the week, projections, this season, last season, and (where there are any) advanced stats, which are
      // this season's numbers with the advanced columns
      const view = viewSelect(sport, "fk-statv", true);
      return view ? `<span class="stsel">${view}</span>` : "";
    }
    // big: the TV's board, where each pick is a card with his picture
    function board(big) {
      const d = D(), cols = d.round1, n = cols.length;
      const slots = auction() ? null : cols.map(slotsOf);
      const rounds = auction() ? d.rounds : Math.max(d.rounds, ...slots.map((x) => x.length));
      const cellOf = (r, col) => {
        if (auction()) { const s = d.sales.filter((x) => x.team === cols[col])[r]; return s ? { pk: s, label: money(s.price) } : null; }
        const k = slots[col][r];
        return k == null ? null : { pk: d.board[k], k };
      };
      const nowK = !auction() && d.phase === "live" ? F.onClock(d, now()).index : -1;
      let cells = `<div class="h"></div>${cols.map((id) => { const t = team(id); return `<div class="h${isMe(t) ? " me" : ""}" title="${esc(t.name)}${t.owner ? ", " + esc(t.owner) : t.phone ? ", picking on a phone" : ", bot"}">${teamAv(t, "sm")}<b>${esc(t.name)}</b><small>${auction() ? money(t.budget) + " left" : esc(t.owner || (t.phone ? "Phone" : t.style || "Bot"))}${inPerson() && !auction() && !F.inRoom(d, id) ? " · remote" : ""}</small></div>`; }).join("")}`;
      for (let r = 0; r < rounds; r++) {
        cells += `<div class="rn">${r + 1}</div>`;
        for (let col = 0; col < n; col++) {
          const x = cellOf(r, col), t = team(cols[col]);
          const pk = x && x.pk, p = pk && pk.pid && ctx.byId[pk.pid];
          if (x && x.k != null && !pk && !seenK(x.k)) { cells += `<div class="cell hid${isMe(t) ? " me" : ""}"><small class="ps">Sealed</small></div>`; continue; }
          const via = x && x.k != null ? (pk && pk.drafter != null && pk.drafter !== pk.team ? team(pk.drafter) : !pk ? viaOf(x.k) : null) : null;
          const cls = ["cell", p ? "f c" + colorOf(sport, p) : "", isMe(t) ? "me" : "", x && x.k === nowK ? "now" : "", pk && pk.keeper ? "keep" : "", pk && pk.steal ? "steal" : "", x && x.k != null && !pk && D().extra[x.k] ? "mk" : ""].join(" ").replace(/\s+/g, " ");
          cells += `<div class="${cls}"${p ? ` data-player="${esc(p.id)}" role="button" tabindex="0" title="${esc(p.n)}${pk.auto ? ", autopick" : ""}"` : ""}>${p ? `${big ? `${playerAv(sport, p, "sm")}<span class="tvc">` : ""}<b>${esc(big ? lastOf(p) : shortName(p))}</b><small>${pk.steal ? (taxTxt() ? `stolen ${taxTxt()}, ${esc(team(pk.from).abbr)}` : `stolen from ${esc(team(pk.from).abbr)}`) : D().extra && D().extra[x.k] && goldTxt() ? `golden, ${goldTxt()}` : via ? `from ${esc(via.abbr)}` : `${S.positions(p).join(", ")} ${esc(p.t)}`}${x.label ? " " + x.label : ""}</small>${big ? "</span>" : ""}` : pk ? "<b>Passed</b>" : x && x.k != null ? `<small class="ps">${plab(x.k)}${x.k === nowK ? ", on the clock" : via ? `, via ${esc(via.abbr)}` : ""}</small>` : ""}</div>`;
        }
      }
      return `<div class="board" id="fk-board"><div class="bgrid" style="--n:${n};--rows:${rounds};grid-template-columns:28px repeat(${n},minmax(0,1fr))">${cells}</div></div>`;
    }
    function picks() {
      const d = D(), list = F.made(d).reverse();
      return `<div class="table-wrap" id="fk-picks" style="flex:1;min-height:0">${list.length ? `<ol class="picks">${list.map((pk) => { const t = team(pk.team), p = ctx.byId[pk.pid];
        return `<li class="${isMe(t) ? "me" : ""}"><span class="no">${auction() ? money(pk.price) : plab(pk.n - 1)}</span><span ${p ? `data-player="${esc(p.id)}"` : ""} style="cursor:pointer;min-width:0">${p ? pname(sport, p, [pk.keeper ? "keeper" : pk.auto ? "autopick" : "", pk.drafter != null && pk.drafter !== pk.team ? `traded from ${team(pk.drafter).abbr}` : "", pk.steal ? `stole him from ${team(pk.from).abbr}` : "", pk.gone ? "later stolen" : ""].filter(Boolean).join(", ")) : "<b>Passed</b>"}</span><span class="row">${teamAv(t, "sm")}<span class="ps hide-s">${esc(t.name)}</span></span></li>`; }).join("")}</ol>` : `<p class="empty">No ${auction() ? "sales" : "picks"} yet.</p>`}</div>`;
    }
    // The recap above the team cards: best values, biggest reaches, position runs; Copy puts it in words for a group chat.
    const passedBy = (k) => `passed by ${k} team${k === 1 ? "" : "s"}`;
    // how a recap pick reads: dollars in an auction, picks in a snake (taken 6 picks after his rank is +6)
    const recapGap = (x, good) => { if (D().type === "auction") return `${good ? "+" : "-"}${money(Math.abs(x.diff))}`; const n = Math.max(1, Math.abs(x.at - x.rank)); return `${good ? "+" : "-"}${n} pick${n === 1 ? "" : "s"}`; };
    function recapLine(x) {
      const p = ctx.byId[x.pid];
      if (D().packs) return x.diff < 0 && x.over ? `${p.n}, with ${ctx.byId[x.over.pid].n} still in the pack` : x.passed ? `${p.n}, ${passedBy(x.passed)}` : `${p.n}, a ${x.tier || "top"} pull`;
      return D().type === "auction" ? `${p.n} for ${money(x.price)}, worth ${money(x.$)}` : `${p.n} at ${plab(x.at - 1)}, ranked #${x.rank}`;
    }
    function recapText() {
      const d = D(), R = F.recap(d, ctx), st = F.standings(d, ctx).sort((a, b) => a.rank - b.rank);
      const lines = [`${d.name || "Draft"} recap`, "", "Grades: " + st.map((r) => `${team(r.team).name} ${r.grade}`).join(", ")];
      if (R.pack) {
        if (R.budget && R.buys.length) lines.push("", "Best buys:", ...R.buys.map((x) => `  ${ctx.byId[x.pid].n}, $${x.price} for $${Math.round(x.$)} of value (${team(x.team).name})`));
        if (R.budget && R.mysteries.length) lines.push("", "Mystery cards:", ...R.mysteries.map((x) => `  ${ctx.byId[x.pid].n} for $${x.price}, worth $${Math.round(x.$)} (${team(x.team).name})`));
        if (R.pulls.length) lines.push("", "Best pulls:", ...R.pulls.map((x) => `  ${ctx.byId[x.pid].n}, ${x.tier} (${team(x.team).name}${x.opener !== x.team ? `, from ${team(x.opener).name}'s pack` : ""})`));
        if (R.steals.length) lines.push("", "Steals:", ...R.steals.map((x) => `  ${recapLine(x)} (${team(x.team).name})`));
        if (R.reaches.length) lines.push("", "Left in the pack:", ...R.reaches.map((x) => `  ${recapLine(x)} (${team(x.team).name})`));
        return lines.join("\n");
      }
      if (R.steals.length) lines.push("", "Best values:", ...R.steals.map((x) => `  ${recapLine(x)} (${team(x.team).name}, ${recapGap(x, true)})`));
      if (R.reaches.length) lines.push("", "Biggest reaches:", ...R.reaches.map((x) => `  ${recapLine(x)} (${team(x.team).name}, ${d.type === "auction" ? money(-x.diff) + " over" : recapGap(x, false)})`));
      if (R.runs.length) lines.push("", "Runs:", ...R.runs.map((r) => `  ${r.pos}: ${r.count} of ${r.of} picks, ${plab(r.fromPick - 1)} to ${plab(r.toPick - 1)}`));
      return lines.join("\n");
    }
    function recapCard() {
      const d = D(), R = F.recap(d, ctx);
      if (R.pack) return packRecapCard(R);
      if (!R.steals.length && !R.reaches.length) return "";
      if (d.type !== "auction") { const gap = (x) => Math.abs(x.at - x.rank); R.steals.sort((a, b) => gap(b) - gap(a)); R.reaches.sort((a, b) => gap(b) - gap(a)); } // the five biggest by value, shown by picks
      const item = (x, good) => `<li><span data-player="${esc(x.pid)}" style="cursor:pointer;min-width:0">${pname(sport, ctx.byId[x.pid], `${d.type === "auction" ? `${money(x.price)} for ${money(x.$)} of value` : `${plab(x.at - 1)}, ranked #${x.rank}`}, ${esc(team(x.team).name)}`, { size: "sm" })}</span><b class="${good ? "win" : "loss"} num" title="${d.type === "auction" ? "Value against price" : "Picks after (or before) his rank"}">${recapGap(x, good)}</b></li>`;
      return `<div class="card recap"><div class="mod-h"><b>Draft recap</b><span class="ps" style="margin-left:6px">Against the rankings at draft time</span><span class="grow"></span>${d.phase === "done" && d.teams.length > 1 ? `<button class="btn sm" data-act="recapimg">Recap images</button> ` : ""}<button class="btn sm" data-act="recap">Copy recap</button></div>
        <div class="recap-cols"><div><h4>Best values</h4><ul class="rslots">${R.steals.map((x) => item(x, true)).join("") || `<li class="ps">None to speak of</li>`}</ul></div>
        <div><h4>Biggest reaches</h4><ul class="rslots">${R.reaches.map((x) => item(x, false)).join("") || `<li class="ps">None to speak of</li>`}</ul></div>
        ${R.runs.length ? `<div><h4>Position runs</h4><ul class="rslots">${R.runs.map((r) => `<li><span><b>${esc(r.pos)}</b> ${r.count} of ${r.of} picks</span><span class="ps">${plab(r.fromPick - 1)} to ${plab(r.toPick - 1)}</span></li>`).join("")}</ul></div>` : ""}</div></div>`;
    }
    // a pack draft's recap: the pulls, the players who went around the table, and better ones left behind
    function packRecapCard(R) {
      if (!R.pulls.length && !R.steals.length && !R.reaches.length) return "";
      const li = (x, sub, tag) => `<li><span data-player="${esc(x.pid)}" style="cursor:pointer;min-width:0">${pname(sport, ctx.byId[x.pid], sub, { size: "sm" })}</span>${tag}</li>`;
      const pulls = R.pulls.map((x) => li(x, `${esc(team(x.team).name)}${x.opener !== x.team ? `, from ${esc(team(x.opener).name)}'s pack` : ", opened it"}`, `<span class="pkd-t tag-${x.tier}">${TIER[x.tier]}</span>`)).join("");
      const steals = R.steals.map((x) => li(x, esc(team(x.team).name), `<b class="win num">${x.passed} passed</b>`)).join("");
      const left = R.reaches.map((x) => li(x, `${esc(team(x.team).name)}, over ${esc(ctx.byId[x.over.pid].n)}`, `<b class="loss num">-${money(-x.diff)}</b>`)).join("");
      if (R.budget) {
        const gain = (x) => { const g = Math.round(x.$ - x.price); return `<b class="${g >= 0 ? "win" : "loss"} num">${g >= 0 ? "+" : "-"}$${Math.abs(g)}</b>`; };
        const buys = R.buys.map((x) => li(x, `${esc(team(x.team).name)}, $${x.price} for $${Math.round(x.$)} of value`, gain(x))).join("");
        const myst = R.mysteries.slice(0, 6).map((x) => li(x, `${esc(team(x.team).name)} paid $${x.price}`, gain(x))).join("");
        return `<div class="card recap"><div class="mod-h"><b>Draft recap</b><span class="ps" style="margin-left:6px">What each pick cost against what he's worth</span><span class="grow"></span><button class="btn sm" data-act="recap">Copy recap</button></div>
          <div class="recap-cols"><div><h4>Best buys</h4><ul class="rslots">${buys || `<li class="ps">Nobody found a bargain</li>`}</ul></div>
          <div><h4>Mystery cards</h4><ul class="rslots">${myst || `<li class="ps">Nobody took a mystery card</li>`}</ul></div>
          <div><h4>Steals: passed by the most teams</h4><ul class="rslots">${steals || `<li class="ps">None to speak of</li>`}</ul></div></div></div>`;
      }
      return `<div class="card recap"><div class="mod-h"><b>Draft recap</b><span class="ps" style="margin-left:6px">Each pick against the pack it came from</span><span class="grow"></span><button class="btn sm" data-act="recap">Copy recap</button></div>
        <div class="recap-cols"><div><h4>Best pulls</h4><ul class="rslots">${pulls || `<li class="ps">None to speak of</li>`}</ul></div>
        <div><h4>Steals: passed by the most teams</h4><ul class="rslots">${steals || `<li class="ps">None to speak of</li>`}</ul></div>
        <div><h4>Left in the pack</h4><ul class="rslots">${left || `<li class="ps">Nobody left a better player at his position</li>`}</ul></div></div></div>`;
    }
    // after a heist: every move, as it landed
    function heistOutcome() {
      const d = D(), hr = d.heist && d.heist.result;
      if (!hr) return "";
      const nm = (pid) => esc((ctx.byId[pid] || {}).n || "a player"), tn = (t) => (isMe(team(t)) ? "You" : esc(team(t).name));
      const line = (e) => e.type === "steal" ? (e.ok ? `<b>${tn(e.by)}</b> stole ${nm(e.pid)} from ${tn(e.on)}. He plays at 1.5x.` : `<b>${tn(e.by)}</b> went for ${nm(e.pid)}, but ${tn(e.on)} had him shielded.`)
        : e.ok ? `<b>${tn(e.by)}</b> jinxed ${nm(e.pid)}: half points for ${tn(e.on)}.` : `<b>${tn(e.by)}</b> tried to jinx ${nm(e.pid)}. Shielded.`;
      const mine = hr.events.filter((e) => isMe(team(e.by)) || isMe(team(e.on))), rest = hr.events.filter((e) => !mine.includes(e));
      return `<div class="card recap"><div class="mod-h"><b>The heist</b><span class="ps" style="margin-left:6px">${hr.events.filter((e) => e.ok).length} of ${hr.events.length} moves landed</span></div>
        <ul class="rslots" style="padding:4px 16px 12px">${mine.concat(rest).map((e) => `<li class="${isMe(team(e.by)) || isMe(team(e.on)) ? "me" : ""}"><span class="txi ${e.ok ? (e.type === "steal" ? "add" : "drop") : ""}" aria-hidden="true">${e.ok ? (e.type === "steal" ? "&#8644;" : "&#9660;") : "&#9632;"}</span><span>${line(e)}</span></li>`).join("") || `<li class="ps">Nobody made a move.</li>`}</ul></div>`;
    }
    function results() {
      // a page that hosts the room can show its own results instead (opts.results)
      if (opts.results) return `<div style="overflow:auto;flex:1;min-height:0">${opts.results()}</div>`;
      // your team's grade first, then everyone by projected finish
      const d = D(), st = F.standings(d, ctx).sort((a, b) => (isMe(team(b.team)) - isMe(team(a.team))) || a.rank - b.rank), R = F.recap(d, ctx);
      // your own card leads, full width, above the league's recap; everyone else follows in the grid
      // where each player came from: his price and the order he was bought in an auction, his pick number otherwise
      // (keepers say so); his overall rank on hover
      const sold = {}; let nth = 0; (d.sales || []).forEach((x) => { if (x && x.pid != null) sold[x.pid] = { price: x.price, n: x.keeper ? null : ++nth }; });
      const picked = {}; (d.board || []).forEach((x, k) => { if (x && x.pid != null) picked[x.pid] = { n: k + 1, keeper: !!x.keeper }; });
      const gotAt = (p) => { const a = sold[p.id], b = picked[p.id], tip = `Overall rank #${p.rank}`;
        if (a) return `<span class="res-at" title="${tip}"><b>$${a.price}</b><small class="ps">${a.n == null ? "kept" : `pick ${a.n}`}</small></span>`;
        if (b) return `<span class="ps" title="${tip}">${b.keeper ? "Kept, " : ""}pick ${b.n}</span>`;
        return `<span class="ps">#${p.rank}</span>`; };
      const cardOf = (r) => { const t = team(r.team), bv = R.best[r.team];
        return `<div class="card${isMe(t) ? " res-me" : ""}"${isMe(t) ? ` style="border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)"` : ""}><div class="mod-h">${teamAv(t, "md")}<div style="min-width:0"><b class="ell" style="display:block">${esc(t.name)}${isMe(t) ? ` <span class="tag you">You</span>` : ""}</b><span class="ps">${ord(r.rank)}, ${pts() ? `${Math.round(r.score)} projected` : `${r.score.toFixed(1)} value`}${r.spent != null ? `, spent ${money(r.spent)}` : ""}${d.bank ? `, ${fmtLeft(t.bank)} banked for ${bankFaab(t)} FAAB` : ""}${R.budget ? `<br>$${R.spent[r.team] || 0} of $${R.budget} spent` : ""}${bv && bv.diff > 0 ? `<br>${R.pack ? `Best steal: ${esc(last(ctx.byId[bv.pid].n))}, ${passedBy(bv.passed)}` : `Best value: ${esc(last(ctx.byId[bv.pid].n))}, ${recapGap(bv, true)}`}` : ""}${r.strong || r.thin ? `<br>${esc([r.strong ? `Strong at ${r.strong}` : "", r.thin ? `${r.strong ? "thin" : "Thin"} at ${r.thin}` : ""].filter(Boolean).join(", "))}` : ""}</span></div><b class="grade disp" title="${r.edge != null ? `${r.edge > 0 ? "+" : ""}${r.edge}% against the league average, above the waiver wire` : ""}">${r.grade}</b></div>
          <ol>${d.lineup.map((sl, i) => { const p = r.starters[i]; return `<li><span class="slot">${esc(sl)}</span>${p ? `<button class="btn link ell" data-player="${esc(p.id)}">${esc(p.n)}</button><span class="grow"></span>${gotAt(p)}` : `<span class="ps">Empty</span>`}</li>`; }).join("")}${r.bench.map((p) => `<li class="bn"><span class="slot">BN</span><button class="btn link ell" data-player="${esc(p.id)}">${esc(p.n)}</button><span class="grow"></span>${gotAt(p)}</li>`).join("")}</ol></div>`; };
      const mine = st.filter((r) => isMe(team(r.team))), rest = st.filter((r) => !isMe(team(r.team)));
      // the whole league at a glance: finish, grade, projection and best value; a row jumps to that team's card
      const table = st.length > 1 ? `<div class="card res-league"><div class="pk-h"><b>The league</b><span class="ps">By projected finish. Grades compare each team's starters to the league's, above what the waiver wire would start, so an even draft is mostly B's. Tap a team for its roster.</span></div><table class="t dense"><thead><tr><th class="r">#</th><th>Team</th><th class="r">Grade</th><th class="r">${pts() ? "Projected" : "Value"}</th><th class="hide-sm">Best value</th></tr></thead><tbody>${st.slice().sort((a, b) => a.rank - b.rank).map((r) => { const t = team(r.team), bv = R.best[r.team], bp = bv && bv.diff > 0 && ctx.byId[bv.pid];
          return `<tr class="${isMe(t) ? "me" : ""}" data-res-team="${esc(r.team)}" tabindex="0"><td class="r">${r.rank}</td><td><span class="res-tn">${teamAv(t, "sm")}<span class="ell">${esc(t.name)}${t.style && !isMe(t) ? ` <small class="bot-style">${esc(t.style)}</small>` : ""}</span>${isMe(t) ? ' <span class="tag you">You</span>' : ""}</span></td><td class="r"><b class="grade-sm">${r.grade}</b></td><td class="r">${pts() ? Math.round(r.score) : r.score.toFixed(1)}</td><td class="hide-sm ps">${bp ? esc(last(bp.n)) + ", " + esc(recapGap(bv, true)) : ""}</td></tr>`; }).join("")}</tbody></table></div>` : "";
      return `<div style="overflow:auto;flex:1;min-height:0">${opts.resultsTop ? opts.resultsTop() : ""}${heistOutcome()}${mine.length ? `<div class="res-mine">${mine.map(cardOf).join("")}</div>` : ""}${table}${recapCard()}<div class="teams">${rest.map((r) => cardOf(r).replace('<div class="card', `<div id="res-t-${esc(r.team)}" class="card`)).join("")}</div></div>`;
    }
    // Projected standings from the rosters so far: each team's best lineup, its category totals and the roto points
    // they'd earn (or its projected points), on the stats or projections the switch shows.
    function projected() {
      const d = D(), sc = sport.scorings[d.scoring] || Object.values(sport.scorings)[0], ros = F.rosters(d);
      const rows = d.teams.map((t) => {
        const ps = ros[t.id].map((id) => ctx.byId[id]).filter(Boolean);
        const asg = F.assign(sport, ps, d.lineup), st = asg.filter(Boolean);
        // one week: the week's points, a captain's at 1.5x
        const wkly = sport.weekOf != null, mult = (S.SHOWDOWN && S.SHOWDOWN.mult) || {};
        return { t, n: ps.length, st, tot: sc.type === "cats" ? FK.value.teamCats(sport, sc, st, (p, line) => lineOf(sport, p, line)) : null,
          pts: sc.type === "points" ? asg.reduce((a, p, i) => a + (p ? (p.v || 0) * (wkly ? (mult[d.lineup[i]] || 1) / 17 : 1) : 0), 0) : null };
      });
      const any = rows.some((r) => r.n);
      const head = `<div class="pk-h"><b>Projected standings</b><span class="ps">${sc.type === "cats" ? `Each team's starters so far, by ${sport.statView === "proj" && hasProj(sport) ? esc(projLabel(sport).toLowerCase().replace(/^(\d{4}) steamer/, "$1 Steamer")) : esc(statsLabel(sport))}. Roto points: ${d.teams.length} for the best in a category, 1 for the worst.` : sport.weekOf != null ? `Each team's starters so far, by projected points in week ${sport.weekOf}.` : "Each team's starters so far, by projected points for the season."}</span><span class="grow"></span>${viewSelect(sport, "fk-statv2")}</div>`;
      if (!any) return `<div style="overflow:auto;flex:1;min-height:0">${head}<p class="empty">Projections fill in as teams draft.</p></div>`;
      if (sc.type !== "cats") {
        const sorted = rows.slice().sort((a, b) => b.pts - a.pts);
        return `<div style="overflow:auto;flex:1;min-height:0">${head}<table class="t dense"><thead><tr><th class="r">#</th><th>Team</th><th class="r">Starters</th><th class="r">Projected points</th></tr></thead><tbody>${sorted.map((r, i) => `<tr${isMe(r.t) ? ' class="me"' : ""}><td class="r num">${i + 1}</td><td class="nm"><span class="row" style="gap:6px">${teamAv(r.t, "sm")}<span class="ell">${esc(r.t.name)}</span></span></td><td class="r num ps">${r.st.length} of ${d.lineup.length}</td><td class="r num"><b>${Math.round(r.pts)}</b></td></tr>`).join("")}</tbody></table></div>`;
      }
      // roto points per category: ties split the points
      const pts = rows.map(() => ({ tot: 0, by: {} }));
      for (const c of sc.cats) {
        const vals = rows.map((r, i) => ({ i, v: r.tot[c.k] })).filter((x) => x.v != null && rows[x.i].n);
        vals.sort((a, b) => (c.low ? b.v - a.v : a.v - b.v));
        vals.forEach((x) => { const same = vals.filter((y) => y.v === x.v), first = vals.indexOf(same[0]); const p = first + (same.length + 1) / 2; pts[x.i].by[c.k] = p; pts[x.i].tot += p; });
      }
      // sortable by any category (best first), or by roto points, the default
      const sk = ui.projSort && sc.cats.some((c) => c.k === ui.projSort) ? sc.cats.find((c) => c.k === ui.projSort) : null;
      const order = rows.map((r, i) => i).sort((a, b) => (sk ? (pts[b].by[sk.k] || 0) - (pts[a].by[sk.k] || 0) || pts[b].tot - pts[a].tot : pts[b].tot - pts[a].tot));
      const fmtC = (c, v) => (v == null ? "-" : c.fmt ? c.fmt(v) : c.num || c.rate === "avg" || c.rate === "obp" || c.rate === "ops" ? v.toFixed(3).replace(/^0/, "") : c.rate ? v.toFixed(2) : sport.key === "mlb" ? String(Math.round(v)) : v.toFixed(1));
      const n = d.teams.length;
      return `<div style="overflow:auto;flex:1;min-height:0">${head}<div class="table-wrap" style="border:0;border-radius:0"><table class="t dense proj"><thead><tr><th class="r">#</th><th>Team</th>${sc.cats.map((c) => `<th class="r sortable${sk === c ? " on" : ""}" data-act="projsort" data-k="${esc(c.k)}" title="Sort by ${esc(c.label)}" aria-sort="${sk === c ? "descending" : "none"}">${esc(c.label)}</th>`).join("")}<th class="r sortable${sk ? "" : " on"}" data-act="projsort" data-k="" title="Sort by roto points" aria-sort="${sk ? "none" : "descending"}">Roto</th></tr></thead><tbody>
        ${order.map((i, j) => { const r = rows[i]; return `<tr${isMe(r.t) ? ' class="me"' : ""}><td class="r num">${j + 1}</td><td class="nm"><span class="row" style="gap:6px">${teamAv(r.t, "sm")}<span class="ell">${esc(r.t.name)}</span></span></td>${sc.cats.map((c) => { const p = pts[i].by[c.k]; return `<td class="r num${p != null && p >= n - 0.5 ? " win" : p != null && p <= 1.5 ? " loss" : ""}" title="${p != null ? `${p} roto points` : ""}">${fmtC(c, r.tot[c.k])}</td>`; }).join("")}<td class="r num"><b>${Math.round(pts[i].tot * 10) / 10}</b></td></tr>`; }).join("")}
        </tbody></table></div></div>`;
    }
    // Mystery packages: every team's picks side by side, with what each package is worth on the pick curve.
    function packages() {
      const d = D(), M = d.mystery, nowK = d.phase === "live" ? F.onClock(d, now()).index : -1;
      const rows = d.round1.slice().sort((a, b) => (a === me() ? -1 : b === me() ? 1 : 0)).map((id) => {
        const ks = slotsOf(id), t = team(id), sealed = ks.some((k) => !seenK(k));
        const tot = ks.reduce((a, k) => a + M.curve[k], 0);
        const chips = ks.map((k) => {
          if (!seenK(k)) return `<span class="pkc hid" title="Sealed">?</span>`;
          const pk = d.board[k], p = pk && pk.pid && ctx.byId[pk.pid];
          return `<span class="pkc${p ? ` done c${colorOf(sport, p)}` : ""}${k === nowK ? " now" : ""}"${p ? ` data-player="${esc(p.id)}" title="${esc(p.n)}"` : ` title="${ord(k + 1)} pick, about ${money(F.pickValue(d, ctx, k))}"`}>${k + 1}</span>`;
        }).join("");
        return { id, t, sealed, tot, chips };
      });
      const max = Math.max(...rows.map((r) => r.tot), 1);
      const test = M.test ? ` The bot test drafted ${M.test.tries} deals and kept the one where the bots finished closest.` : "";
      return `<div style="overflow:auto;flex:1;min-height:0"><div class="pk-h"><b>Mystery packages</b><span class="ps">Every team's picks add up to the same value on the pick curve, within ${(M.spread * 100).toFixed(1)}% of each other.${test} ${d.phase === "setup" && !seenK(0) ? "Packages open when the draft starts." : M.reveal === "own" && d.phase === "live" ? "Other teams' picks show when they come up." : ""}</span></div>
        <ul class="pkl">${rows.map((r) => `<li class="${isMe(r.t) ? "me" : ""}"><span class="row">${teamAv(r.t, "sm")}<b class="ell">${esc(r.t.name)}</b></span><span class="pkv">${r.sealed ? `<span class="ps">Sealed</span>` : `<i style="width:${((r.tot / max) * 100).toFixed(1)}%"></i><span>${Math.round(r.tot)}</span>`}</span><span class="pkcs">${r.chips}</span></li>`).join("")}</ul></div>`;
    }
    // White elephant: everyone on another roster, whether you can take him, and why not.
    function steals() {
      const d = D(), m = me(), c = d.phase === "live" ? F.onClock(d, now()) : null;
      const rows = Object.entries(ctx.own).filter(([, t]) => t !== m).map(([id, t]) => ({ p: ctx.byId[id], t })).filter((x) => x.p).sort((a, b) => a.p.rank - b.p.rank).slice(0, 150);
      const left = m != null ? F.stealsLeft(d, m) : 0;
      const why = (id) => (m == null || !c ? null : F.canSteal(d, ctx, m, id, now()));
      return `<div style="overflow:auto;flex:1;min-height:0"><div class="pk-h"><b>Steal a player</b><span class="ps">On your turn, take someone already drafted instead of a new player. The team you take him from picks again right away and can't take him straight back.${taxTxt() ? ` A stolen player scores ${taxTxt()} for the thief all season, and the robbed team's make-up pick scores ${goldTxt() || "100%"}.` : ""} A player is frozen after ${d.steals.freeze} steals, every team gets ${d.steals.perTeam}, and steals end with ${d.steals.lastRounds} rounds to go.${m != null ? ` You have ${left} left.` : ""}</span></div>
        ${rows.length ? `<ul class="rslots">${rows.map(({ p, t }) => { const r = why(p.id), n = F.stealsOf(d, p.id), frozen = n >= d.steals.freeze; return `<li style="grid-template-columns:minmax(0,1fr) auto auto"><span data-player="${esc(p.id)}" style="cursor:pointer;min-width:0">${pname(sport, p, `#${p.rank}, ${money(p.$)}`, { size: "sm" })}</span><span class="row" style="gap:6px">${frozen ? `<span class="tag">Frozen</span>` : n ? `<span class="tag gold">Stolen ${n}x</span>` : ""}${teamAv(team(t), "sm")}<b class="ps">${esc(team(t).abbr)}</b></span>${r && r.ok ? `<button class="btn xs warn" data-steal="${esc(p.id)}">Steal</button>` : `<span class="ps" style="font-size:11px;max-width:150px;text-align:right">${r && c && c.team === m && !frozen ? esc(r.why) : ""}</span>`}</li>`; }).join("")}</ul>` : `<p class="empty">Nobody has drafted anyone yet.</p>`}</div>`;
    }
    // the starting spots a team still has open, keyed like the position chips ("" for a spot anyone can fill)
    function openSpots(id, starters) {
      const d = D();
      if (!starters) { const ps = F.rosters(d)[id].map((x) => ctx.byId[x]).filter(Boolean); starters = F.assign(sport, ps, d.lineup); }
      const open = {};
      d.lineup.forEach((sl, i) => { if (!starters[i]) open[sl] = (open[sl] || 0) + 1; });
      return open;
    }
    const chipOf = (sl) => (sport.slots[sl] === "*" ? "" : Array.isArray(sport.slots[sl]) && sport.slots[sl].length > 1 ? "s:" + sl : sl);
    function needChips(id) {
      if (id == null || D().phase === "done") return null;
      const m = {};
      for (const [sl, k] of Object.entries(openSpots(id))) { const v = chipOf(sl); if (v) m[v] = (m[v] || 0) + k; }
      return m;
    }
    // on a phone the players list carries the line from My team: when you pick, and what you still need
    function phoneNeeds() {
      const d = D(), id = me();
      if (id == null || d.phase === "done" || d.phase === "heist") return "";
      const bits = [];
      if (!auction() && !d.packs && d.phase === "live") {
        const c = F.onClock(d, now()), next = F.nextPickOf(d, id);
        // on the clock already fills the banner above
        if (c && c.team !== id && next != null) { const away = next - 1 - c.index; bits.push(`<b>${away <= 1 ? "You're on deck" : `Your pick in ${away}`}</b>`); }
      }
      const open = Object.entries(openSpots(id));
      // the position chips below carry what's still open; this line adds the coach's pick for your roster
      const a = FK.experience && d.phase !== "setup" ? (draftCoachAdvice() || {}) : {};
      // before your pick comes up, who should still be there for it; on it, the best fit now
      const soon = a.wait > 0 ? a.laterFit || a.later : null;
      if (soon) bits.push(`<span class="pf-fit">At your pick <button type="button" data-player="${esc(soon.id)}">${esc(soon.n)}</button></span>`);
      else if (a.fit) bits.push(`<span class="pf-fit">Best fit <button type="button" data-player="${esc(a.fit.id)}">${esc(a.fit.n)}</button></span>`);
      if (!open.length) bits.push(`<span>Starters set. Bench from here.</span>`);
      return bits.length ? `<div class="pf-now show-m" role="status">${bits.join("")}</div>` : "";
    }
    // your draft at a glance: when you pick next, the starting spots still open, and the top of your queue
    function brief(id, starters) {
      const d = D(), n = now(), out = [];
      if (!auction() && !d.packs && d.phase === "live") {
        const c = F.onClock(d, n), next = F.nextPickOf(d, id);
        if (c && c.team === id) out.push(`<div class="br-next on"><b>You're on the clock</b><span>Pick ${esc(plab(c.index))}</span></div>`);
        else if (next != null && c) { const away = next - 1 - c.index; out.push(`<div class="br-next"><b>${away <= 1 ? "You're on deck" : `Your pick in ${away}`}</b><span>Pick ${esc(plab(next - 1))}</span></div>`); }
      }
      const needs = Object.entries(openSpots(id, starters));
      if (needs.length) out.push(`<div class="br-row"><span class="br-k">Need</span><span class="br-chips">${needs.map(([sl, k]) => `<button type="button" class="br-chip" data-fpos="${esc(chipOf(sl))}" title="Show ${esc(sl)} players">${esc(sl)}${k > 1 ? ` <i>&times;${k}</i>` : ""}</button>`).join("")}</span></div>`);
      else if (d.phase !== "setup") out.push(`<div class="br-row"><span class="br-k">Need</span><span class="ps">Every starting spot is filled. Bench from here.</span></div>`);
      const q = team(id).queue.filter((pid) => ctx.own[pid] == null).slice(0, 3).map((pid) => ctx.byId[pid]).filter(Boolean);
      out.push(`<div class="br-row"><span class="br-k">Queue</span>${q.length ? `<span class="br-q">${q.map((p) => `<span data-player="${esc(p.id)}">${esc(p.n)}</span>`).join("")}</span>` : `<span class="ps">Star players to line them up.</span>`}</div>`);
      return `<div class="brief">${out.join("")}</div>`;
    }
    function upcoming(id) {
      const d = D();
      if (auction()) return "";
      const ks = F.picksOf(d, id).filter(seenK);
      if (!ks.length) return "";
      return `<div class="mod-h" style="border-top:1px solid var(--line)"><b>Picks to come</b><span class="ps" style="margin-left:auto">${ks.length}</span></div><div class="pkcs" style="padding:8px 12px 12px">${ks.map((k) => `<span class="pkc${viaOf(k) ? " via" : ""}" title="${ord(k + 1)} overall${viaOf(k) ? `, via ${esc(viaOf(k).name)}` : ""}">${plab(k)}</span>`).join("")}</div>`;
    }
    // a draft trade as a card: what each side sends, valued as it was when offered
    function roomTradeVM(T, acts) {
      const d = D();
      const LBL = { pending: "Pending", accepted: "Accepted", declined: "Declined", expired: "Expired", canceled: "Canceled" };
      const CLS = { pending: "pending", accepted: "accepted", declined: "rejected", expired: "cancelled", canceled: "cancelled" };
      // picks in a card read as they were offered: the pick and its value, without where it has gone since
      const cardVM = (id, T) => {
        const x = assetVM(id);
        if (!x || !x.pick || x.sealed) return x;
        const pk = d.board[x.k], who = pk && pk.pid && ctx.byId[pk.pid];
        const val = T && T.vals && T.vals[id] != null ? T.vals[id] : F.pickValue(d, ctx, x.k);
        return Object.assign({}, x, { sub: `${ord(x.k + 1)} overall${who ? `, became ${who.n}` : ""}` });
      };
      return ({ id: T.id, status: CLS[T.status], statusLabel: LBL[T.status], from: team(T.from), to: team(T.to), give: T.give.map((id) => cardVM(id, T)).filter(Boolean), get: T.get.map((id) => cardVM(id, T)).filter(Boolean),
        note: T.status === "declined" && T.why ? T.why : T.note, when: ago(T.done || T.at, now()), acts, sub: T.added && T.added.length ? "Evened out with a late pick" : "" });
    }
    function tradesPanel() {
      const d = D(), m = me(), vm = roomTradeVM;
      const list = d.trades.slice().reverse();
      const toMe = list.filter((T) => T.status === "pending" && T.to === m);
      const out = list.filter((T) => T.status === "pending" && T.from === m);
      const done = list.filter((T) => T.status === "accepted" || (T.status !== "pending" && (T.from === m || T.to === m) && T.status !== "expired")).slice(0, 15);
      const sec = (title, items) => items.length ? `<div class="mod-h"><b>${title}</b></div><div class="dtr">${items.join("")}</div>` : "";
      return `<div class="mod-h"><b>Trades</b><button class="btn xs go" data-act="trade" style="margin-left:auto"${canTrade() ? "" : " disabled"}>Propose a trade</button></div>
        ${!toMe.length && !out.length && !done.length ? `<p class="ps" style="margin:8px 12px">Trade picks, and players you've drafted, with any team. Bots answer right away. When the counts don't match, the team getting more adds its latest pick so every roster stays the same size.</p>` : ""}
        ${sec("Offers for you", toMe.map((T) => tradeCard(sport, vm(T, `<button class="btn sm go" data-tr-yes="${T.id}">Accept</button><button class="btn sm" data-tr-no="${T.id}">Decline</button>`))))}
        ${sec("You sent", out.map((T) => tradeCard(sport, vm(T, `<button class="btn sm" data-tr-cancel="${T.id}">Cancel</button>`))))}
        ${sec("Done", done.map((T) => tradeCard(sport, vm(T))))}`;
    }
    function openTrade(other, prefill) {
      const d = D(), m = me();
      const others = d.teams.filter((t) => t.id !== m);
      const roster = (id) => {
        const ks = F.picksOf(D(), id);
        const sealed = ks.filter((k) => !seenK(k)).sort((a, b) => F.hash01(`${D().seed}:${a}`) - F.hash01(`${D().seed}:${b}`)).map(sealedVM);
        return ks.filter(seenK).map(pickVM).concat(sealed, F.rosters(D())[id].map((x) => ctx.byId[x]).filter(Boolean));
      };
      const bal = (t) => F.balance(D(), t);
      tradeWindow({ sport, teams: d.teams, me: m, other: other != null ? other : (others.find((t) => !isMe(t)) || others[0]).id, roster, dark: true, title: "Trade during the draft", prefill, showValues: auction(), scoring: d.scoring,
        empty: "Pick picks or players on either side",
        values: (t) => { const b = bal(t), v = (ids) => ids.reduce((a, id) => a + valueOf(id), 0); return [v(b.give), v(b.get)]; },
        check: (t) => {
          const b = bal(t), c = F.tradeCheck(D(), ctx, b);
          if (!c.ok) return c;
          const add = b.added.map((x) => `${team(x.team).abbr} adds ${seenK(F.pickIdx(x.id)) ? pickVM(F.pickIdx(x.id)).n.replace("Pick ", "pick ") : "its last pick"}`);
          return { ok: true, note: [add.length ? `To keep rosters even, ${add.join(" and ")}.` : "", !team(t.to).owner ? "They'll answer right away." : ""].filter(Boolean).join(" ") };
        },
        submit: (t) => {
          const r = F.propose(D(), ctx, Object.assign({}, t, { by: "you" }), now());
          if (!r.ok) return r;
          if (r.pending) F.offerHold(D(), now());        // a manager on the clock gets time to read it
          save(); ui.right = "trades"; render();
          if (r.accepted) toast(`${team(t.to).name} accepted.`);
          else if (r.pending) toast("Offer sent.");
          else toast(`${team(t.to).name} declined: ${r.why}.`, true);
          return { ok: true };
        } });
    }

    /* right side: my team, queue, teams */
    function rosterPanel(id) {
      const d = D(), t = team(id);
      const ps = F.rosters(d)[id].map((x) => ctx.byId[x]).filter(Boolean);
      const starters = F.assign(sport, ps, d.lineup);
      const bench = ps.filter((p) => !starters.includes(p));
      const paid = (p) => { const s = auction() ? d.sales.find((x) => x.pid === p.id) : null; return s ? money(s.price) : ""; };
      const li = (slot, p) => `<li class="${p ? "" : "open"}"><span class="slot">${esc(slot)}</span>${p ? `<span data-player="${esc(p.id)}" style="cursor:pointer;min-width:0">${pname(sport, p, "", { size: "sm" })}</span><span class="ps">${paid(p) || "#" + p.rank}</span>` : `<span class="rs-empty">Empty</span><span></span>`}</li>`;
      // every spot on the roster as its own row, like Yahoo's draft room: the lineup in order, then the bench, each
      // empty until a pick fills it, so you can see at a glance what's left to fill
      const openBn = Math.max(0, d.bench - bench.length);
      return `<div class="mod-h">${teamAv(t, "sm")}<b class="ell">${esc(t.name)}</b><span class="ps" style="margin-left:auto;white-space:nowrap">${ps.length} of ${F.sizeOf(d, id)}${auction() ? `, ${money(t.budget)} left` : ""}</span></div>
        ${id === me() && d.phase !== "done" ? brief(id, starters) : ""}
        <ul class="rslots">${d.lineup.map((s, i) => li(s, starters[i] || null)).join("")}${bench.map((p) => li("BN", p)).join("")}${Array.from({ length: openBn }, () => li("BN", null)).join("")}</ul>${upcoming(id)}`;
    }
    /* league chat in the room (shared leagues pass opts.chat: posts(), send(body), unread(), seen()) */
    function chatPanel() {
      const c = opts.chat; c.seen();
      const posts = c.posts().slice(-150);
      const done = (D().trades || []).filter((T) => T.status === "accepted").map((T) => ({ at: T.done || T.at, trade: T }));
      const items = posts.map((p) => ({ at: p.at, p })).concat(done).sort((a, b) => a.at - b.at);
      const li = (it, prev) => {
        if (it.trade) return `<li class="sys"><span class="txi trade" aria-hidden="true">&#8644;</span><span><b>${esc(team(it.trade.from).name)}</b> and <b>${esc(team(it.trade.to).name)}</b> made a trade</span><time>${esc(ago(it.at, now()))}</time></li>`;
        const p = it.p, t = team(p.team) || { name: p.author, abbr: "", color: 0 };
        const cont = prev && prev.p && prev.p.team === p.team && it.at - prev.at < 6e5;
        return `<li class="${me() != null && p.team === me() ? "mine " : ""}${cont ? "cont" : ""}">${cont ? "<span></span>" : teamAv(t, "sm")}<div class="what">${cont ? "" : `<div class="who"><b>${esc(t.name)}</b><span class="ps">${esc(p.author)}</span><time>${esc(ago(p.at, now()))}</time></div>`}<p>${esc(p.body).replace(/\n/g, "<br>")}</p></div></li>`;
      };
      return `<div class="rchat"><ul class="chat" id="fk-rchatl">${items.length ? items.map((it, i) => li(it, items[i - 1])).join("") : `<li class="sys"><span></span><span class="ps">No posts yet. The whole league sees this.</span></li>`}</ul>
        ${me() != null ? `<form class="chat-f" id="fk-rchatf"><label class="sr" for="fk-rchat">Message the league</label><textarea id="fk-rchat" rows="1" maxlength="500" placeholder="Message the league">${esc(ui.chatDraft || "")}</textarea><button class="btn go">Send</button></form>` : ""}</div>`;
    }
    function queuePanel() {
      const t = team(me());
      return `<div class="mod-h"><b>Your queue</b><span class="ps" style="margin-left:auto">${t.queue.length} player${t.queue.length === 1 ? "" : "s"}</span></div>
        <p class="ps" style="margin:8px 12px">${drip() ? "Star players to keep an eye on them. To have one claimed for you, open him and leave a price." : dutch() ? "Star the players you want: they're marked when their wave comes up. Nothing is claimed for you unless autodraft is on." : `When your clock runs out${auction() ? " or it's your nomination" : ""}, the first player here who still fits ${auction() ? "goes up for bid" : "is your pick"}. Star players to add them.`}</p>
        <ul class="rslots">${t.queue.map((id, i) => { const p = ctx.byId[id], taken = ctx.own[id] != null; return `<li${taken ? ` style="opacity:.45"` : ""}><span class="slot">${i + 1}</span><span data-player="${esc(id)}" style="cursor:pointer;min-width:0">${pname(sport, p, taken ? "taken" : "", { size: "sm" })}</span><span class="row" style="gap:4px"><button class="btn xs" data-qup="${esc(id)}"${i ? "" : " disabled"} aria-label="Move up">&uarr;</button><button class="btn xs" data-queue="${esc(id)}" aria-label="Remove">&times;</button></span></li>`; }).join("") || `<li class="open"><span></span><span class="ps">Empty</span><span></span></li>`}</ul>`;
    }
    function teamsPanel() {
      const d = D();
      const id = ui.view != null ? ui.view : (d.round1.find((x) => x !== me()) ?? d.round1[0]);   // a one-team draft (the expansion draft's Seattle only) has nobody else
      return `<div style="padding:8px 12px 0"><label class="sr" for="fk-view">Team</label><select id="fk-view">${d.round1.map((x) => `<option value="${x}"${x === id ? " selected" : ""}>${esc(team(x).name)}${isMe(team(x)) ? " (you)" : ""}</option>`).join("")}</select>${canTrade() && !isMe(team(id)) && D().phase === "live" ? `<button class="btn xs" data-trade-with="${id}" style="margin-top:8px">Trade with ${esc(team(id).abbr)}</button>` : ""}</div>${rosterPanel(id)}`;
    }

    /* render and wire */
    // Sim to my pick: every bot ahead of you picks at once. Bots normally wait botDelay; with it at zero, one tick runs
    // them all and stops at your pick, since your clock hasn't run out. With autodraft on it runs to the end.
    function simAhead() {
      const d = D(); if (d.phase !== "live" || d.paused) return;
      if (auction() || d.packs) {
        // every bid is by proxy and every pick automatic, so play the clock forward: each lot closes when it ends
        if (me() == null || !team(me()).auto) return;
        const keep = d.botDelay; d.botDelay = 0;
        let t = now(), moved = 0;
        try {
          for (let i = 0; i < 20000 && d.phase === "live" && !d.paused; i++) {
            const lot = auction() && (d.auction.lot || d.auction.wave);
            if (lot && lot.ends > t) t = lot.ends;
            else if (!lot && !auction()) t += (d.clock || 30) * 1000 + 1;
            const m = F.tick(d, ctx, t, 5000);
            moved += m;
            if (!m && !(auction() && (d.auction.lot || d.auction.wave))) { if (auction()) t += (d.auction.nomClock || 30) * 1000 + 1; else if (i > 50) break; }
          }
        } finally { d.botDelay = keep; }
        if (moved) { d.clockStart = Math.min(d.clockStart || now(), now()); save(); render(); }
        return;
      }
      const t = now(), c = F.onClock(d, t);
      if (!c) return;
      if (F.isBot(d.teams[c.team])) d.clockStart = t;          // your clock starts now, not when the last bot came up
      const keep = d.botDelay; d.botDelay = 0;
      let moved = 0;
      try { moved = F.tick(d, ctx, t, 5000); } finally { d.botDelay = keep; }
      if (moved) { save(); render(); }
    }
    // Search, a position chip, a sort or a stat view only change the player list, so only the list is redrawn.
    function renderLeft() {
      const sec = $(".dr-left", el), bar = sec && $(".dr-bar", sec);
      if (!bar || ui.left !== "players" || D().phase === "heist") return render();
      const k = focusKey(el);
      while (bar.nextSibling) bar.nextSibling.remove();
      bar.insertAdjacentHTML("afterend", phoneNeeds() + posFilter(sport, ui.f.pos, [], D().lineup, needChips(me())) + players());
      const ps = $(".psort", bar);
      if (ps && lastSort) ps.outerHTML = lastSort;
      keyboardPlayers(sec);
      refocus(el, k);
      autoMore();
      fitLines(sec, "#fk-pool td.nm .pn");
    }
    // The list draws its first POOL_ROWS players, then the next batch as you scroll near the end, so each pick
    // redraws a short list (a phone lays out about half the room it used to)
    let moreIO = null;
    function autoMore() {
      if (moreIO) { moreIO.disconnect(); moreIO = null; }
      const b = $('#fk-pool button[data-more="fk-pool"]', el);
      if (!b || !window.IntersectionObserver) return;
      moreIO = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { moreIO.disconnect(); moreIO = null; poolMore(); } }, { rootMargin: "600px 0px" });
      moreIO.observe(b);
    }
    // the next batch, keeping the list where it was scrolled
    function poolMore() {
      const pl = $("#fk-pool", el), at = pl ? [pl.scrollTop, pl.scrollLeft] : null;
      ui.limit = (ui.limit || POOL_ROWS) + 100;
      renderLeft();
      const nl = $("#fk-pool", el);
      if (nl && at) { nl.scrollTop = at[0]; nl.scrollLeft = at[1]; }
      fitLines($(".dr-left", el), "#fk-pool td.nm .pn");
    }
    function render() {
      const d = D();
      if (d.phase === "done" && ui.phase && ui.phase !== "done") { ui.left = "results"; ui.mobileRight = false; }
      ui.phase = d.phase;
      // the lobby (opts.lobby) is the first tab until the draft starts, and opens first
      const lobbyOn = !!opts.lobby && d.phase === "setup";
      if (lobbyOn && !ui.lobbySeen) { ui.lobbySeen = true; if (opts.lobbyFirst !== false) ui.left = "lobby"; }
      const lefts = (lobbyOn ? [["lobby", "Lobby"]] : []).concat([["players", "Players"], ["board", "Board"], ["picks", auction() ? "Sales" : "Picks"], ["proj", "Standings"]].concat(mystery() ? [["packages", "Packages"]] : [], elephant() && d.phase !== "done" ? [["steal", "Steal"]] : [], d.phase === "done" ? [["results", "Results"]] : []));
      if (!lefts.some((x) => x[0] === ui.left)) ui.left = "players";
      const offers = me() != null ? d.trades.filter((T) => T.status === "pending" && T.to === me()).length : 0;
      const unread = opts.chat && ui.right !== "chat" ? opts.chat.unread() : 0;
      const over = d.phase === "done";
      const rights = (me() != null ? [["team", "My team"]].concat(over ? [] : [["queue", "Queue"]], [["teams", "Teams"]], d.trading && !over ? [["trades", offers ? `Trades (${offers})` : "Trades"]] : []) : [["teams", "Teams"]])
        .concat(opts.chat ? [["chat", unread ? `Chat (${unread})` : "Chat"]] : []);
      if (!rights.some((x) => x[0] === ui.right)) ui.right = rights[0][0];
      // once the draft is over, Results already shows your team: the side panel switches to everyone else's
      if (over && !ui.doneSeen) { ui.doneSeen = true; if (!ui.mobileRight && ui.right === "team" && rights.some((x) => x[0] === "teams")) ui.right = "teams"; }
      const keep = { f: focusKey(el), scroll: {} };
      $$("#fk-pool,#fk-board,#fk-picks,.dr-panel,#fk-ticker,#fk-seg,#fk-seg2,#fk-rchatl", el).forEach((x) => (keep.scroll[x.id || x.className] = [x.scrollTop, x.scrollLeft]));
      if (d.phase === "heist") { const sc = $(".hz-scroll", el), y = sc ? sc.scrollTop : 0; el.innerHTML = `<div class="droom hzr fk-dark">${top()}<div class="hz-scroll">${heistView()}</div></div>`; if (y) $(".hz-scroll", el).scrollTop = y; drawTimer(); if (opts.onChange) opts.onChange(d); return; }
      if (ui.tv) { if (ui.tvView === "card") tvCardRender(); else tvRender(); if (opts.onChange) opts.onChange(d); return; }
      const lobby = () => `<div class="dr-panel" style="overflow:auto;flex:1;min-height:0">${opts.lobby()}</div>`;
      const left = { lobby, players, board, picks, results, packages, steal: steals, proj: projected }[ui.left]();
      const right = { team: () => rosterPanel(me()), queue: queuePanel, teams: teamsPanel, trades: tradesPanel, chat: chatPanel }[ui.right]();
      // one view switch: the left views, plus the right panels as views on narrow screens
      // On a phone the views that matter while you draft stay as buttons (the lobby, players, the board, your team,
      // your queue, chat, results); the rest go under More, unless you're on one
      const PRIME = { lobby: 1, players: 1, board: 1, results: 1, team: 1, queue: 1, chat: 1 };
      const onL = (k) => !ui.mobileRight && ui.left === k, onR = (k) => ui.mobileRight && ui.right === k;
      const extraM = lefts.filter(([k]) => !PRIME[k] && !onL(k)).map(([k, n]) => ["data-left=" + k, n]).concat(rights.filter(([k]) => !PRIME[k] && !onR(k)).map(([k, n]) => ["data-mright=" + k, n]));
      const xm = (attr) => extraM.some(([v]) => v === attr) ? " x-m" : "";
      const moreM = extraM.length ? `<select class="seg-more show-m" aria-label="More views" onchange="var v=this.value.split('=');var b=this.parentNode.querySelector('['+v[0]+'=&quot;'+v[1]+'&quot;]');if(b)b.click();this.selectedIndex=0"><option value="">More</option>${extraM.map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join("")}</select>` : "";
      const seg = `<div class="seg" id="fk-seg" role="group" aria-label="View">${lefts.map(([k, n]) => `<button type="button" class="${xm("data-left=" + k).trim()}" data-left="${k}" aria-pressed="${onL(k)}">${esc(n)}</button>`).join("")}${rights.map(([k, n]) => `<button type="button" class="show-m${xm("data-mright=" + k)}" data-mright="${k}" aria-pressed="${onR(k)}">${esc(n)}</button>`).join("")}${moreM}</div>`;
      const filters = ui.left === "players" ? `${search(ui.f)}<span class="dr-sels"><label class="sr" for="fk-show">Show</label><select id="fk-show" style="width:auto;border-radius:999px;min-height:36px;font-size:13px"><option value="avail"${ui.show === "avail" ? " selected" : ""}>Available</option><option value="healthy"${ui.show === "healthy" ? " selected" : ""}>Available, healthy</option><option value="all"${ui.show === "all" ? " selected" : ""}>All players</option>${d.prospects ? `<option value="pros"${ui.show === "pros" ? " selected" : ""}>Prospects</option>` : ""}</select>${statSeg()}${lastSort}</span>` : "";
      const tq = d.phase === "live" && !auction() && me() != null ? F.onClock(d, now()) : null;
      if (tq && tq.trivia && tq.team === me() && !team(me()).auto) {
        const q = tq.trivia;
        el.innerHTML = `<div class="droom fk-dark">${top()}${ticker()}<div class="tq" role="dialog" aria-labelledby="tq-q"><div class="tq-card">
          <p class="tq-k">Pick ${esc(plab(tq.index))}: answer first</p><h2 id="tq-q" class="disp">${esc(q.q)}</h2>
          <div class="tq-o">${q.opts.map((o, i) => `<button type="button" class="tq-b" data-tq="${i}"><span class="tq-l">${"ABCD"[i]}</span>${esc(o)}</button>`).join("")}</div>
          <p class="ps tq-n">Right, and you pick with a full clock. Wrong or out of time, and your pick moves to the end of the round.</p></div></div></div>`;
        drawTimer();
        if (ui.told !== "q" + tq.index) { ui.told = "q" + tq.index; toast("Your question. Answer to pick."); alerts.chime("clock"); alerts.flash("Your question!"); alerts.notify("Your question", `${d.name || "Your draft"}: answer to make pick ${plab(tq.index)}`); }
        if (opts.onChange) opts.onChange(d);
        return;
      }
      el.innerHTML = `<div class="droom fk-dark${d.phase === "done" ? " done" : ""}">${top()}${ticker()}${offerStrip()}<div class="dr-main${ui.mobileRight ? " right" : ""}">
        <section class="dr-left"><div class="dr-bar">${seg}${filters}</div>${ui.left === "players" ? phoneNeeds() + posFilter(sport, ui.f.pos, [], d.lineup, needChips(me())) : ""}${left}</section>
        <aside class="dr-right"><div class="seg hide-m" role="group" aria-label="Panel">${rights.map(([k, n]) => `<button type="button" data-right="${k}" aria-pressed="${ui.right === k}">${esc(n)}</button>`).join("")}</div><div class="show-m" style="padding:10px 12px 0">${seg.replace('id="fk-seg"', 'id="fk-seg2"')}</div><div class="dr-panel">${right}</div></aside></div>${turnBar()}</div>`;
      $$("#fk-pool,#fk-board,#fk-picks,.dr-panel,#fk-ticker,#fk-seg,#fk-seg2,#fk-rchatl", el).forEach((x) => { const v = keep.scroll[x.id || x.className]; if (v) { x.scrollTop = v[0]; x.scrollLeft = v[1]; } });
      const tk = $("#fk-ticker", el), cur = tk && $(".tk.now", tk);
      const bd = $("#fk-board", el), mineH = bd && $(".bgrid .h.me", bd);
      if (bd && mineH && !keep.scroll["fk-board"] && !ui.boardSeen) { ui.boardSeen = true; bd.scrollLeft = Math.max(0, mineH.offsetLeft - bd.clientWidth / 2 + mineH.offsetWidth / 2); }
      // the pick on the clock, with the whole pick before it in view (a phone shows about three cards)
      if (cur && tk && (!keep.scroll["fk-ticker"] || ui.lastPick !== F.made(d).length)) { const prev = cur.previousElementSibling, lead = prev && prev.classList.contains("tk") && tk.clientWidth >= (cur.offsetWidth + prev.offsetWidth) * 1.4 ? prev : cur; tk.scrollLeft = Math.max(0, tk.scrollLeft + lead.getBoundingClientRect().left - tk.getBoundingClientRect().left - 12); }
      // the view switch scrolls sideways on a narrow phone: keep the view you're on in sight
      $$("#fk-seg,#fk-seg2", el).forEach((sg) => { const on = $('[aria-pressed="true"]', sg); if (!on || sg.scrollWidth <= sg.clientWidth) return; const r = on.getBoundingClientRect(), b = sg.getBoundingClientRect(); if (r.left < b.left - 1) sg.scrollLeft -= b.left - r.left + 8; else if (r.right > b.right + 1) sg.scrollLeft += r.right - b.right + 8; });
      ui.lastPick = F.made(d).length;
      fitLines($(".dr-left", el), "#fk-pool td.nm .pn");
      // on a phone the view switch scrolls: when the view changes, bring its button into sight
      const view = ui.mobileRight ? "r:" + ui.right : "l:" + ui.left;
      if (ui.lastView !== view) $$("#fk-seg,#fk-seg2", el).forEach((sg) => { const on = $('[aria-pressed="true"]', sg); if (on && sg.scrollWidth > sg.clientWidth) sg.scrollLeft = Math.max(0, on.offsetLeft - (sg.clientWidth - on.offsetWidth) / 2); });
      ui.lastView = view;
      keyboardPlayers(el);
      refocus(el, keep.f);
      autoMore();
      const cl = ui.right === "chat" && $("#fk-rchatl", el);
      if (cl) { const n = opts.chat.posts().length; if (ui.chatN !== n) { cl.scrollTop = cl.scrollHeight; ui.chatN = n; } }
      drawTimer();
      // your pick is up: an "on deck" toast from a moment ago is old news, paused or not (a trade offer can hold the
      // draft on your pick, and the code below only runs while it's moving)
      if (d.phase === "live" && me() != null && !auction()) {
        const c0 = F.onClock(d, now()), t0 = c0 && c0.team === me() ? $("#fk-toast") : null;
        if (t0 && !t0.hidden && /on deck/i.test(t0.textContent)) { t0.hidden = true; try { if (t0.matches(":popover-open")) t0.hidePopover(); } catch (e) { /* fine */ } }
      }
      // say it when you come on the clock (the toast is a live region), chime, and flash the tab if it's in the
      // background; a softer chime when you're on deck. Autodraft stays quiet.
      if (d.phase === "live" && !d.paused && me() != null && !team(me()).auto) {
        if (!auction()) {
          const c = F.onClock(d, now());
          if (c && c.team === me() && ui.told !== c.index) {
            ui.told = c.index;
            // on a phone the gold bar along the bottom already says it's your pick; a toast there would cover the list
            const tb = $(".turn-bar", el);
            if (c.makeup || !tb || !tb.getClientRects().length) toast(c.makeup ? "You were robbed. Pick again." : `You're on the clock: pick ${c.pick}.`);
            // the bar says it instead: clear a leftover "You're on deck." so it doesn't sit there while you pick
            else { const t0 = $("#fk-toast"); if (t0 && /on deck/i.test(t0.textContent)) { t0.hidden = true; try { if (t0.matches(":popover-open")) t0.hidePopover(); } catch (e) { /* fine */ } } }
            alerts.chime("clock"); alerts.flash("Your pick!"); alerts.notify("You're on the clock", `${d.name || "Your draft"}: pick ${plab(c.index)}`);
          } else if (c && c.team !== me()) {
            alerts.stop();
            const next = F.nextPickOf(d, me());
            if (next != null && next - 1 === c.index + 1 && ui.deck !== next) { ui.deck = next; toast("You're on deck."); alerts.chime("deck"); alerts.notify("You're on deck", `${d.name || "Your draft"}: you pick next`); }
          }
        } else {
          const st = F.auctionState(d, now()), k = (d.sales || []).length;
          const lot = d.auction.lot;
          if (lot && ui.highBid && ui.highBid.pid === lot.pid && ui.highBid.team === me() && lot.team !== me()) {
            toast(`You've been outbid: ${money(lot.bid)}.`); alerts.chime("deck");
          }
          ui.highBid = lot ? { pid: lot.pid, team: lot.team } : null;
          if (st && st.kind === "nominate" && st.team === me() && ui.nomTold !== k) { ui.nomTold = k; toast("Your nomination."); alerts.chime("clock"); alerts.flash("Your nomination!"); alerts.notify("Your nomination", d.name || "Your draft"); }
          else if (!(st && st.kind === "nominate" && st.team === me())) alerts.stop();
        }
      } else alerts.stop();
      // autopick follows your board when you have one: it rides on your team so the server's clock uses it too
      if (me() != null && d.phase !== "done") {
        const bd = myBoard.of(sport.key, opts.players), t = team(me());
        const want = bd.custom ? bd.ids.slice(0, 300) : null;
        if (JSON.stringify(t.board || null) !== JSON.stringify(want)) { if (want) t.board = want; else delete t.board; opts.save(d); refresh(); }
      }
      if (opts.onChange) opts.onChange(d);
    }
    /* TV mode, for a draft party: the whole board on a big screen, who's on the clock with the clock itself, the next
       teams up and the last few picks along the bottom, and each new pick announced across the screen for a few
       seconds with a fanfare. No controls but the way out (Esc, or the button that shows when the mouse moves).
       Anyone with the league's link can put it up, signed in or not; ?tv=1 on the link opens straight into it. */
    // the pick screen in a new window, for a second TV: this window stays the draft room. Same address with ?tv=card; any device with the link can put it up too.
    // a league draft: the pick screen's short link and QR code, to open it on a TV's own browser (or a streaming
    // stick's), with this window as the other choice. A mock lives in this browser only, so it opens a window here.
    function openPickScreen() {
      if (opts.tvLink) return pickScreenDialog(opts.tvLink);
      pickWindow();
    }
    async function pickScreenDialog(link) {
      await loadQr();
      const show = link.replace(/^https?:\/\//, "");
      let svg = "";
      try { const q = window.qrcode(0, "M"); q.addData(link); q.make(); svg = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }); } catch (e) { /* no QR here: the link still works */ }
      const dlg = dialog(`<h3>Put the pick screen on the TV</h3>
        <div class="tvl"><div class="tvl-q">${svg}</div><div class="tvl-t">
          <p class="ps">On the TV's web browser (or a Fire TV Stick's or Google TV's), go to:</p>
          <p class="tvl-u">${esc(show)}</p>
          <p class="ps">Or scan the code with a tablet or laptop plugged into the TV. The screen follows the draft by itself, announcer and all, and nobody signs in.</p>
          <div class="row"><button type="button" class="btn sm" data-tvlcopy>Copy link</button>${navigator.share ? `<button type="button" class="btn sm ghost" data-tvlshare>Share</button>` : ""}</div>
        </div></div>
        <div class="acts"><button type="button" class="btn ghost" data-tvlwin>Open it in a window here</button><button type="button" class="btn go" data-close>Done</button></div>`, null, { wide: true });
      dlg.onclick = (e) => {
        const b = e.target.closest("button"); if (!b) return;
        if (b.hasAttribute("data-tvlcopy")) (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).then(() => toast("Link copied."), () => toast(link));
        else if (b.hasAttribute("data-tvlshare")) navigator.share({ title: "Draft pick screen", url: link }).catch(() => {});
        else if (b.hasAttribute("data-tvlwin")) pickWindow();
      };
    }
    function pickWindow() {
      let url = "";
      try { const u = new URL(location.href); u.searchParams.set("tv", "card"); url = u.toString(); } catch (e) { return; }
      const w = window.open(url, "fk-pick-screen", "popup,width=1280,height=720");
      if (!w) { toast("Your browser blocked the new window. Allow pop-ups for this site, or open this page with ?tv=card on the other screen.", true); return; }
      // this screen stays as it is (the draft room, controls and all); the new window is the one to put on the TV
      toast("The pick screen opened in a new window. Drag it to the TV and make it full screen there.");
    }
    function tvMode(on) {
      ui.tv = on; ui.tvSeen = F.made(D()).length; ui.tvShow = null; if (!on) ui.tvView = "board";
      // the side panel and the end-of-draft show turn over every 8 seconds
      clearInterval(ui.tvRot); ui.tvRot = on ? setInterval(() => { if (ui.tv && !dialogOpen() && !(ui.tvShow && Date.now() < ui.tvShow.until)) render(); }, 8000) : null;
      if (on) loadQr().then(() => { if (ui.tv) render(); });
      try {
        if (on && document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().then(() => { ui.tvFs = true; }, () => {});
        if (!on) { ui.tvFs = false; if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {}); }
      } catch (e) { /* no fullscreen here */ }
      if (on) alerts.test().catch(() => {});   // the tap that opened it lets the fanfare play later
      render();
    }
    // last season in this draft's points (football's player file keeps it), for the TV's card: [["2025", "212.4 pts, 17 games"]]
    function lastYear(p) {
      const sc = (sport.scorings || {})[D().scoring] || {}, col = sc.type === "points" ? sc.col : null, ix = sport.cols && sc.line && sport.cols[sc.line];
      const ln = p.l0 && sc.line && p.l0[sc.line];
      if (!col || !ix || !ln || ix[col] == null) return [];
      const pts = ln[ix[col]], g = ix.g != null ? ln[ix.g] : null, yr = sport.data && sport.data.prev;
      return pts ? [[yr ? String(yr) : "Last season", `${(+pts).toFixed(1)} pts${g ? `<em>${Math.round(g)} games</em>` : ""}`]] : [];
    }
    /* The TV's announcer: each pick read out loud with the browser's own voice, after the fanfare ("With the 7th pick
       of round 3, Hail Mary selects Jahmyr Gibbs, running back"). On unless turned off on this device. */
    const tvVoiceOn = () => { try { return localStorage.getItem("fk-tv-voice") !== "0" && typeof speechSynthesis !== "undefined"; } catch (e) { return false; } };
    const POS_SAY = { QB: "quarterback", RB: "running back", WR: "wide receiver", TE: "tight end", K: "kicker", DEF: "defense", PG: "point guard", SG: "shooting guard", SF: "small forward", PF: "power forward", C: "center", G: "guard", F: "forward", SP: "starting pitcher", RP: "relief pitcher", "1B": "first baseman", "2B": "second baseman", "3B": "third baseman", SS: "shortstop", OF: "outfielder", LW: "left wing", RW: "right wing", D: "defenseman" };
    // the announcer's voice: a man's, the deepest-sounding this device has. Edge's and Windows' natural voices first
    // (Guy, Andrew, Christopher...), then the built-in ones (Microsoft David, Google UK English Male, Apple's Alex)
    const MALE_VOICES = [/\b(Guy|Andrew|Christopher|Eric|Roger|Steffan|Brian|Davis|Tony|Jason)\b.*(natural|online)/i, /\b(Guy|Andrew|Christopher|Eric|Roger|Steffan|Brian|Davis)\b/i,
      /Microsoft (David|Mark|George|Richard)/i, /Google UK English Male/i, /\b(Alex|Aaron|Evan|Nathan|Reed|Tom|Fred|Daniel|Arthur|Oliver|Rishi)\b/i, /\bmale\b/i];
    const FEMALE = /female|zira|aria|jenny|michelle|ana\b|samantha|victoria|karen|moira|tessa|susan|hazel|libby|sonia|emma|ava\b|allison|google us english/i;
    let tvVoiceCache = null;
    const tvVoiceName = () => { try { return localStorage.getItem("fk-tv-voice-name") || ""; } catch (e) { return ""; } };
    const tvVoices = () => { try { return speechSynthesis.getVoices().filter((x) => /^en(-|_)/i.test(x.lang)); } catch (e) { return []; } };
    function tvVoice() {
      if (tvVoiceCache) return tvVoiceCache;
      const pick = tvVoiceName(); if (pick) { const v = tvVoices().find((x) => x.name === pick); if (v) return (tvVoiceCache = v); }
      const all = speechSynthesis.getVoices().filter((x) => /^en(-|_)/i.test(x.lang) && !FEMALE.test(x.name));
      for (const re of MALE_VOICES) { const hit = all.filter((x) => re.test(x.name)).sort((a, b) => (/^en(-|_)US/i.test(b.lang) ? 1 : 0) - (/^en(-|_)US/i.test(a.lang) ? 1 : 0))[0]; if (hit) return (tvVoiceCache = hit); }
      return all.find((x) => /^en(-|_)US/i.test(x.lang)) || null;
    }
    try { if (typeof speechSynthesis !== "undefined" && speechSynthesis.addEventListener) speechSynthesis.addEventListener("voiceschanged", () => { tvVoiceCache = null; if (ui.tv && !$("#fk-tvvoice:focus", el)) render(); }); } catch (e) { /* no speech here */ }
    // the announcer's menu on the TV screens: off, or any English voice this device has (the best man's voice first,
    // as "Auto"); choosing one reads a sample pick in it
    function tvVoiceSel() {
      if (typeof speechSynthesis === "undefined") return "";
      const on = tvVoiceOn(), pick = tvVoiceName(), vs = tvVoices();
      const opt = (v, l, sel) => `<option value="${esc(v)}"${sel ? " selected" : ""}>${esc(l)}</option>`;
      return `<label class="sr" for="fk-tvvoice">Announcer</label><select id="fk-tvvoice" class="btn sm ghost tv-vsel">${opt("off", "Announcer: off", !on)}${opt("", "Announcer: auto (deep voice)", on && !pick)}${vs.map((v) => opt(v.name, `Announcer: ${v.name.replace(/^Microsoft /, "").replace(/ - English.*$/, "").replace(/ Online \(Natural\)/, " (natural)")}`, on && pick === v.name)).join("")}</select><button type="button" class="btn sm ghost" data-act="tvvoicetest"${on ? "" : " disabled"}>Test</button>`;
    }
    function tvSpeak(text) {
      if (!tvVoiceOn()) return;
      try {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        const v = tvVoice();
        if (v) u.voice = v;
        // a deep, unhurried read, like the man at the podium (the natural voices sound best near their own pitch)
        u.pitch = v && /natural|online/i.test(v.name) ? 0.8 : 0.62; u.rate = 0.9;
        setTimeout(() => speechSynthesis.speak(u), 650);
      } catch (e) { /* no speech here */ }
    }
    /* Chrome and Safari keep a page silent (no announcer, no horn) until someone clicks it. The pick screen usually
       opens in a new window that goes straight onto the TV untouched, so until it gets a click it says so in a corner. */
    const tvMuted = () => (tvVoiceOn() || alerts.on()) && typeof navigator !== "undefined" && !!navigator.userActivation && !navigator.userActivation.hasBeenActive;
    const tvSoundGate = () => (tvMuted() ? `<button type="button" class="tv-snd" data-act="tvsound">Click to turn on sound<small>The browser keeps the announcer quiet until this window gets a click</small></button>` : "");
    // the pro teams by name, for the announcer and the pick card ("Las Vegas Raiders")
    const PRO_TEAMS = {
      nfl: "ARI Arizona Cardinals|ATL Atlanta Falcons|BAL Baltimore Ravens|BUF Buffalo Bills|CAR Carolina Panthers|CHI Chicago Bears|CIN Cincinnati Bengals|CLE Cleveland Browns|DAL Dallas Cowboys|DEN Denver Broncos|DET Detroit Lions|GB Green Bay Packers|HOU Houston Texans|IND Indianapolis Colts|JAX Jacksonville Jaguars|KC Kansas City Chiefs|LAC Los Angeles Chargers|LAR Los Angeles Rams|LV Las Vegas Raiders|MIA Miami Dolphins|MIN Minnesota Vikings|NE New England Patriots|NO New Orleans Saints|NYG New York Giants|NYJ New York Jets|PHI Philadelphia Eagles|PIT Pittsburgh Steelers|SEA Seattle Seahawks|SF San Francisco 49ers|TB Tampa Bay Buccaneers|TEN Tennessee Titans|WAS Washington Commanders",
      nba: "ATL Atlanta Hawks|BOS Boston Celtics|BRK Brooklyn Nets|CHI Chicago Bulls|CHO Charlotte Hornets|CLE Cleveland Cavaliers|DAL Dallas Mavericks|DEN Denver Nuggets|DET Detroit Pistons|GSW Golden State Warriors|HOU Houston Rockets|IND Indiana Pacers|LAC Los Angeles Clippers|LAL Los Angeles Lakers|MEM Memphis Grizzlies|MIA Miami Heat|MIL Milwaukee Bucks|MIN Minnesota Timberwolves|NOP New Orleans Pelicans|NYK New York Knicks|OKC Oklahoma City Thunder|ORL Orlando Magic|PHI Philadelphia 76ers|PHO Phoenix Suns|POR Portland Trail Blazers|SAC Sacramento Kings|SAS San Antonio Spurs|TOR Toronto Raptors|UTA Utah Jazz|WAS Washington Wizards",
      mlb: "ARI Arizona Diamondbacks|ATH Athletics|ATL Atlanta Braves|BAL Baltimore Orioles|BOS Boston Red Sox|CHC Chicago Cubs|CIN Cincinnati Reds|CLE Cleveland Guardians|COL Colorado Rockies|CWS Chicago White Sox|DET Detroit Tigers|HOU Houston Astros|KC Kansas City Royals|LAA Los Angeles Angels|LAD Los Angeles Dodgers|MIA Miami Marlins|MIL Milwaukee Brewers|MIN Minnesota Twins|NYM New York Mets|NYY New York Yankees|PHI Philadelphia Phillies|PIT Pittsburgh Pirates|SD San Diego Padres|SEA Seattle Mariners|SF San Francisco Giants|STL St. Louis Cardinals|TB Tampa Bay Rays|TEX Texas Rangers|TOR Toronto Blue Jays|WSH Washington Nationals",
      nhl: "ANA Anaheim Ducks|BOS Boston Bruins|BUF Buffalo Sabres|CAR Carolina Hurricanes|CBJ Columbus Blue Jackets|CGY Calgary Flames|CHI Chicago Blackhawks|COL Colorado Avalanche|DAL Dallas Stars|DET Detroit Red Wings|EDM Edmonton Oilers|FLA Florida Panthers|LAK Los Angeles Kings|MIN Minnesota Wild|MTL Montreal Canadiens|NJD New Jersey Devils|NSH Nashville Predators|NYI New York Islanders|NYR New York Rangers|OTT Ottawa Senators|PHI Philadelphia Flyers|PIT Pittsburgh Penguins|SEA Seattle Kraken|SJS San Jose Sharks|STL St. Louis Blues|TBL Tampa Bay Lightning|TOR Toronto Maple Leafs|UTA Utah Mammoth|VAN Vancouver Canucks|VGK Vegas Golden Knights|WPG Winnipeg Jets|WSH Washington Capitals" };
    const proTeamName = (p) => {
      if (!p || !p.t || p.t === "FA") return p && p.school ? p.school : "";
      if (p.school) return p.school;
      const row = String(PRO_TEAMS[sport.key] || "").split("|").find((x) => x.startsWith(p.t + " "));
      const tm = sport.data && sport.data.teams && sport.data.teams[p.t];
      return row ? row.slice(p.t.length + 1) : tm && tm.n ? tm.n : p.t;
    };
    function tvSay(pk) {
      const p = ctx.byId[pk.pid], t = team(pk.team);
      if (!p || !t) return;
      const pos = POS_SAY[S.positions(p)[0]] || S.positions(p)[0] || "";
      if (auction()) { const tm = proTeamName(p); tvSpeak(`Sold! ${p.n}.${pos ? ` ${pos[0].toUpperCase()}${pos.slice(1)}.` : ""}${tm ? ` ${tm}.` : ""} To ${t.name}, for ${pk.price} dollars.`); return; }
      const nTeams = D().round1.length, r = Math.ceil(pk.n / nTeams), k = pk.n - (r - 1) * nTeams;
      const tm = proTeamName(p);
      tvSpeak(`With the ${ord(k)} pick in round ${r}... ${t.name} selects... ${p.n}.${pos ? ` ${pos[0].toUpperCase()}${pos.slice(1)}.` : ""}${tm ? ` ${tm}.` : ""}`);
    }
    /* ---------- the draft-night graphics: the team on the clock, then "the pick is in" ----------
       Built like the NFL and NBA drafts' own: the team making the pick owns the screen (its crest, its color, the
       round and pick), the player comes in big (the sharpest photo his source has, cut out where it's a cutout), with
       last season's line and what he's projected for, and the pick before his along the bottom. */
    const TV_HOLD = 20000;
    // the picks made at the draft (keepers were placed before it, so they're never "the pick")
    const realPicks = (d) => F.made(d).filter((x) => !x.keeper);   // the pick card stays up this long, then the screen turns to the next team on the clock
    const tvTeamColor = (t) => `var(--t${((t && t.color) || 0) % 12})`;
    // the manager's name under a team on the TV ("You" in a mock says nothing a room full of managers can use)
    const tvOwner = (t) => (t && t.owner && t.owner !== "You" ? `<em>${esc(t.owner)}</em>` : "");
    // the biggest headshot each source has: ESPN's and the NHL's are cutouts (transparent), MLB's "silo" too
    function bigFace(p) {
      const k = sport.key;
      if (!p || S.positions(p).includes("DEF")) return null;
      if (k === "nhl" && p.head && /^https:\/\/assets\.nhle\.com\//.test(p.head)) return { src: p.head, cut: true };
      if (k === "mlb" && /^\d{5,7}$/.test(String(p.id))) return { src: `https://img.mlbstatic.com/mlb-photos/image/upload/w_640,q_auto:best,f_png/v1/people/${p.id}/headshot/silo/current`, alt: `https://img.mlbstatic.com/mlb-photos/image/upload/w_640,q_auto:best/v1/people/${p.id}/headshot/67/current`, cut: true };
      const lg = { nba: "nba", nfl: "nfl", cbb: "mens-college-basketball", cfb: "college-football" }[k];
      let id = p.espn;
      // a face the page only knows by name (the faces registry)
      if (!id && window.DSFaces && DSFaces.find && /^(nba|nfl)$/.test(k)) id = DSFaces.find(k, p.n);
      if (id && /^nbacom:\d+$/.test(String(id))) return { src: `https://cdn.nba.com/headshots/nba/latest/1040x760/${String(id).slice(7)}.png`, cut: true };
      if (lg && id && /^\d+$/.test(String(id))) return { src: `https://a.espncdn.com/i/headshots/${lg}/players/full/${id}.png`, cut: true };
      return null;
    }
    function tvPhoto(p) {
      const f = bigFace(p), logo = p.t && p.t !== "FA" && S.teamLogo ? S.teamLogo(sport.key, p.t, 500) : null;
      const ini = esc(String(p.n).split(" ").filter((w) => !/^(Jr\.?|Sr\.?|II|III|IV)$/.test(w)).map((w, i, a) => (i === 0 || i === a.length - 1 ? w[0] : "")).join("").toUpperCase());
      // a photo that won't load: his other photo, then his team's logo, then his initials
      const steps = [f && f.alt, logo].filter(Boolean);
      const fall = `var s=JSON.parse(this.dataset.next||'[]');if(s.length){this.src=s.shift();this.dataset.next=JSON.stringify(s);if(!s.length&&${logo ? "true" : "false"})this.parentNode.classList.add('lgo')}else{this.parentNode.classList.add('none');this.remove()}`;
      const src = f ? f.src : logo;
      return `<div class="dg-photo${f && f.cut ? " cut" : ""}${!f && logo ? " lgo" : ""}${!src ? " none" : ""}"><span class="dg-ini">${ini}</span>${src ? `<img src="${esc(src)}" alt="" data-next="${esc(JSON.stringify(f ? steps : []))}" onerror="${fall}">` : ""}</div>`;
    }
    // his last season's line, the numbers that matter at his position (this season's so far when he has no last season)
    const TV_COLS = { nba: { pg: ["pts", "reb", "ast", "stl", "blk", "tpm"] }, cbb: { pg: ["pts", "reb", "ast", "stl", "blk", "tpm"] }, nhl: { sk: ["g", "a", "pts", "ppp", "sog", "hits"], goalie: ["w", "gaa", "svp", "so"] }, mlb: { bat: ["hr", "r", "rbi", "sb", "avg", "ops"], pit: ["w", "k", "era", "whip", "sv", "ip"] } };
    const TV_FB = { QB: ["pass_yd", "pass_td", "pass_int", "rush_yd"], RB: ["rush_yd", "rush_td", "rec", "rec_yd"], WR: ["rec", "rec_yd", "rec_td", "rec_tgt"], TE: ["rec", "rec_yd", "rec_td", "rec_tgt"], K: ["fgm", "fga", "fgm_50p", "xpm"], DEF: ["def_sack", "def_int", "fum_rec", "def_td", "pts_allow"] };
    function tvLine(p) {
      const L = (sport.data && sport.data.lines) || {};
      const rows = (src) => Object.entries(L).filter(([k, def]) => !def.proj && def.week == null && !/projection/i.test(def.label || "") && src && Array.isArray(src[k]) && src[k].some((x) => x));
      let src = p.l0, season = sport.data && sport.data.prev, now0 = false, rs = rows(p.l0);
      if (!rs.length) { src = p.l; season = sport.data && sport.data.season; now0 = true; rs = rows(p.l); }
      if (!rs.length) return null;
      const pos = S.positions(p), pitcher = pos.some((x) => /^(SP|RP|P)$/.test(x)), goalie = pos.includes("G") && sport.key === "nhl";
      const [k, def] = rs.find(([kk]) => (pitcher ? kk === "pit" : goalie ? kk === "goalie" : kk === "bat" || kk === "sk")) || rs[0];
      const P = { l: src }, perGame = /per game/i.test(def.label || "") || /^p?pg$/.test(k);
      const want = (S.football(sport) ? TV_FB[pos[0]] : (TV_COLS[sport.key] || {})[k]) || def.cols.filter((c) => !/^(gp|g|eg|gs|min)$/.test(c)).slice(0, 5);
      const cells = want.filter((c) => def.cols.includes(c)).map((c) => {
        const v = S.stat(sport, P, k, c);
        if (v == null) return null;
        const f = /^(avg|obp|ops|slg|svp)$/.test(c) ? S.fmt.r3 : /^(era|whip|gaa)$/.test(c) ? S.fmt.f2 : perGame ? S.fmt.f1 : Number.isInteger(v) || Math.abs(v) >= 100 ? S.fmt.f0 : S.fmt.f1;
        return [label(c), commas(f(v), v)];
      }).filter(Boolean);
      const g = ["gp", "g"].map((c) => (def.cols.includes(c) ? S.stat(sport, P, k, c) : null)).find((x) => x != null);
      if (!now0) cells.push(...lastYear(p).map(([, v]) => ["Fantasy pts", String(v).replace(/<em>.*<\/em>/, "").replace(/ pts$/, "")]));
      return cells.length ? { title: `${season ? season : now0 ? "This season" : "Last season"}${now0 ? " so far" : ""}${perGame ? ", per game" : ""}`, games: g ? Math.round(g) : null, cells } : null;
    }
    // what he's projected for: fantasy points in a points league (rest of season once one's underway), else his best categories
    function tvProj(p) {
      const sc = sport.scorings[D().scoring] || Object.values(sport.scorings)[0];
      if (sc.type !== "points") return valueCell(sport, sc, p);
      if (p.v == null) return null;
      if (sport.weekOf != null) return [`Proj. pts, week ${sport.weekOf}`, (p.v / 17).toFixed(1)];
      const ros = sport.market && sport.market.fp === "rest of season", fb = S.football(sport);
      return [ros ? "Proj. pts (ROS)" : "Proj. pts", `${commas(String(Math.round(p.v)), p.v)}${fb && !ros ? `<em>${(p.v / 17).toFixed(1)} a game</em>` : ""}`];
    }
    function tvRanks(p) {
      const mk = p.mk || {}, out = [];
      const pj = tvProj(p); if (pj) out.push(pj);
      out.push(["Rank", `${esc(String(proRank(p)))}${p.prank ? `<em>${esc(p.prank)}</em>` : ""}`]);
      if (auction() && p.$) out.push(["Value", money(p.$)]);
      else if (mk.adp && !(sport.market && sport.market.fp === "rest of season")) out.push(["ADP", String(Math.round(mk.adp * 10) / 10)]);
      else if (mk.fp) out.push(["Expert rank", `#${mk.fp}`]);
      return out.slice(0, 3);
    }
    const slotBits = (pk) => {
      if (auction()) return `<span><small>Sold for</small><b>${money(pk.price)}</b></span>`;
      const si = F.slotInfo(D(), pk.n - 1);
      return `<span><small>Round</small><b>${si.round}</b></span><span><small>Pick</small><b>${si.inRound}</b></span><span><small>Overall</small><b>${pk.n}</b></span>`;
    };
    // the pick before this one, for the bottom of the card
    function tvPrior(pk) {
      const made = realPicks(D()), i = made.indexOf(pk), q = i > 0 ? made[i - 1] : null, p = q && ctx.byId[q.pid], t = q && team(q.team);
      if (!p) return "";
      return `<div class="dg-prior"><small>Previous pick${auction() ? "" : ` · ${esc(plab(q.n - 1))}`}</small>${playerAv(sport, p, "sm")}<b>${esc(p.n)}</b><span>${esc(S.positions(p)[0] || "")}${p.t && p.t !== "FA" ? ` · ${esc(p.t)}` : ""}</span><span class="dg-by">${teamAv(t, "sm")}${esc(t.name)}</span></div>`;
    }
    // how the pick fits the team that made it: the lineup spot he takes, where he went against his ADP (or rank),
    // and who he joins: the lower right of the pick card
    function tvFit(pk, p, by) {
      const d = D(), ps = (F.rosters(d)[by.id] || []).map((id) => ctx.byId[id]).filter(Boolean), asg = F.assign(sport, ps, d.lineup);
      const at = asg.indexOf(p), cells = [];
      cells.push(["Slots in", at >= 0 ? esc(d.lineup[at]) : "Bench", at >= 0 ? "starter" : "depth"]);
      const adp = p.mk && p.mk.adp && !(sport.market && sport.market.fp === "rest of season") ? p.mk.adp : null;
      if (!auction()) {
        const ref = adp || p.rank, gap = ref ? Math.round(pk.n - ref) : null;
        if (gap != null) cells.push([adp ? "vs ADP" : "vs rank", Math.abs(gap) < 2 ? "Even" : `${gap > 0 ? "+" : "\u2212"}${Math.abs(gap)}`, Math.abs(gap) < 2 ? `went where expected` : gap > 0 ? `${gap} spots of value` : `${-gap} spots early`, Math.abs(gap) < 2 ? "" : gap > 0 ? "up" : "down"]);
      } else if (p.$) { const gap = Math.round((pk.price || 0) - p.$); cells.push(["vs value", gap === 0 ? "Even" : `${gap > 0 ? "+" : "\u2212"}${money(Math.abs(gap))}`, gap > 0 ? "paid up" : gap < 0 ? "a bargain" : "right on", gap < 0 ? "up" : gap > 0 ? "down" : ""]); }
      const mates = ps.filter((q) => q !== p).sort((a, b) => (a.rank || 1e5) - (b.rank || 1e5));
      const with_ = mates.length ? `<p class="dg-with"><small>Joins</small>${mates.slice(0, 3).map((q) => `<span>${esc(shortName(q))}</span>`).join("")}${mates.length > 3 ? `<em>+${mates.length - 3}</em>` : ""}</p>` : `<p class="dg-with"><small>First pick for ${esc(by.name)}</small></p>`;
      return `<section class="dg-fit"><h4>For ${esc(by.name)}</h4><dl>${cells.map(([k, v, sub, cls]) => `<div${cls ? ` class="${cls}"` : ""}><dt>${esc(k)}</dt><dd>${v}<em>${esc(sub || "")}</em></dd></div>`).join("")}</dl>${with_}</section>`;
    }
    function pickGraphic(pk, fresh) {
      const d = D(), p = ctx.byId[pk.pid], by = team(pk.team), brand = opts.brand || {};
      if (!p || !by) return "";
      const tc = S.teamColor ? S.teamColor(sport.key, p.t) : null, plogo = p.t && p.t !== "FA" && S.teamLogo ? S.teamLogo(sport.key, p.t, 120) : null;
      const words = String(p.n).split(" "), first = words.length > 1 ? words[0] : "", last = words.length > 1 ? words.slice(1).join(" ") : p.n;
      const ln = tvLine(p), rk = tvRanks(p), made = F.made(d);
      return `<article class="dg dg-pick${fresh ? " fresh" : ""}" style="--tc:${tvTeamColor(by)};${tc && tc.bg ? `--pc:${esc(tc.bg)};` : ""}" role="status" aria-live="assertive">
        <aside class="dg-side"><div class="dg-crest">${teamAv(by, "xl")}</div><p class="dg-team"><b>${esc(by.name)}</b>${tvOwner(by)}</p><p class="dg-slot">${slotBits(pk)}</p></aside>
        <div class="dg-main">
          <header class="dg-top"><span class="dg-k">${auction() ? "Sold" : "The pick is in"}</span><span class="dg-sel">${esc(by.name)} ${auction() ? "buys" : "selects"}</span></header>
          <div class="dg-hero">${tvPhoto(p)}
            <div class="dg-id"><h1 class="dg-name" style="--nl:${Math.max(6, last.length)}">${first ? `<small>${esc(first)}</small>` : ""}<b>${esc(last)}</b></h1>
              <p class="dg-meta"><span class="dg-pos">${esc(S.positions(p).join(" / "))}</span>${plogo ? `<img src="${esc(plogo)}" alt="" onerror="this.remove()">` : ""}${proTeamName(p) ? `<span>${esc(proTeamName(p))}</span>` : ""}${p.col && !p.school ? `<span>${esc(p.col)}</span>` : ""}${p.age ? `<span>Age ${Math.floor(p.age)}</span>` : ""}</p></div></div>
          <div class="dg-stats">${ln ? `<section class="dg-ln"><h4>${esc(ln.title)}${ln.games ? `<em>${ln.games} games</em>` : ""}</h4><dl>${ln.cells.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join("")}</dl></section>` : ""}
            ${rk.length ? `<section class="dg-rk"><h4>Outlook</h4><dl>${rk.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join("")}</dl></section>` : ""}${tvFit(pk, p, by)}</div>
        </div>
        <footer class="dg-foot">${tvPrior(pk)}<span class="dg-count">${auction() ? `${made.indexOf(pk) + 1} of ${d.teams.length * d.rounds} bought` : `Pick ${pk.n} of ${d.order.length}`}</span></footer>
      </article>`;
    }
    // before the draft: each team's keepers in turn, on its own graphic (the 8-second turnover moves it along)
    function keepersOf(d) {
      const out = {};
      if (auction()) (d.sales || []).filter((x) => x.keeper).forEach((x) => (out[x.team] = out[x.team] || []).push({ pid: x.pid, cost: money(x.price) }));
      else (d.board || []).forEach((pk, k) => { if (pk && pk.keeper && pk.pid) (out[pk.team] = out[pk.team] || []).push({ pid: pk.pid, cost: `Round ${F.slotInfo(d, k).round}`, k }); });
      return out;
    }
    function keeperGraphic() {
      const d = D(), all = keepersOf(d), ids = d.round1.filter((id) => all[id] && all[id].length);
      if (!ids.length) return "";
      const tid = ids[Math.floor(Date.now() / 8000) % ids.length], t = team(tid), list = all[tid].slice().sort((a, b) => (a.k || 0) - (b.k || 0));
      const when = d.startAt ? new Date(d.startAt).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }) : "";
      return `<article class="dg dg-keep" style="--tc:${tvTeamColor(t)}">
        <aside class="dg-side"><div class="dg-crest">${teamAv(t, "xl")}</div><p class="dg-team"><b>${esc(t.name)}</b>${tvOwner(t)}</p><p class="dg-slot"><span><small>Keepers</small><b>${list.length}</b></span></p></aside>
        <div class="dg-main">
          <header class="dg-top"><span class="dg-k">Keepers</span><span class="dg-sel">${when ? `The draft starts ${esc(when)}` : "Before the draft"}</span></header>
          <ol class="dg-klist${list.length > 4 ? " many" : ""}">${list.map((x) => { const p = ctx.byId[x.pid]; return p ? `<li>${playerAv(sport, p, "lg")}<span><b>${esc(p.n)}</b><em>${esc(S.positions(p).join(", "))}${proTeamName(p) ? ` · ${esc(proTeamName(p))}` : ""}</em></span><i>${esc(x.cost)}</i></li>` : ""; }).join("")}</ol>
          <p class="dg-best"><small>Teams</small>${ids.map((id) => `<span class="${id === tid ? "on" : ""}">${teamAv(team(id), "sm")}</span>`).join("")}</p>
        </div>
      </article>`;
    }
    // after the draft: each team's haul in turn, worst projected finish to best, with its grade, best value and biggest reach
    function recapGraphic() {
      const d = D(), st = F.standings(d, ctx).slice().sort((a, b) => b.rank - a.rank);
      if (!st.length) return "";
      const R = F.recap(d, ctx), r = st[Math.floor(Date.now() / 8000) % st.length], t = team(r.team);
      const bv = R.best[r.team], wv = R.worst[r.team], bp = bv && bv.diff > 0 && ctx.byId[bv.pid], wp = wv && wv !== bv && wv.diff < 0 && ctx.byId[wv.pid];
      const mine = realPicks(d).filter((x) => x.team === r.team).sort((a, b) => a.n - b.n);
      const kept = (keepersOf(d)[r.team] || []).map((x) => x.pid);
      return `<article class="dg dg-recap" style="--tc:${tvTeamColor(t)}">
        <aside class="dg-side"><div class="dg-crest">${teamAv(t, "xl")}</div><p class="dg-team"><b>${esc(t.name)}</b>${tvOwner(t)}</p><p class="dg-slot"><span><small>Grade</small><b>${esc(r.grade)}</b></span><span><small>Projected</small><b>${ord(r.rank)}</b></span></p></aside>
        <div class="dg-main">
          <header class="dg-top"><span class="dg-k">Draft recap</span><span class="dg-sel">Projected to finish ${ord(r.rank)} of ${st.length}</span></header>
          <ol class="dg-haul">${kept.map((id) => { const p = ctx.byId[id]; return p ? `<li class="kept c${colorOf(sport, p)}"><small>Kept</small><b>${esc(p.n)}</b><em>${esc(S.positions(p)[0] || "")}${p.t && p.t !== "FA" ? ` · ${esc(p.t)}` : ""}</em></li>` : ""; }).join("")}${mine.map((x) => { const p = ctx.byId[x.pid]; return p ? `<li class="c${colorOf(sport, p)}"><small>${auction() ? money(x.price) : esc(plab(x.n - 1))}</small><b>${esc(p.n)}</b><em>${esc(S.positions(p)[0] || "")}${p.t && p.t !== "FA" ? ` · ${esc(p.t)}` : ""}</em></li>` : ""; }).join("")}</ol>
          <div class="dg-stats">${bp ? `<section class="dg-ln"><h4>Best value</h4><p class="dg-x"><b>${esc(bp.n)}</b><em>${esc(recapLine(bv).replace(bp.n + " ", "").replace(/^, /, ""))}, ${esc(recapGap(bv, true))}</em></p></section>` : ""}${wp ? `<section class="dg-ln"><h4>Biggest reach</h4><p class="dg-x"><b>${esc(wp.n)}</b><em>${esc(recapLine(wv).replace(wp.n + " ", "").replace(/^, /, ""))}, ${esc(recapGap(wv, false))}</em></p></section>` : ""}</div>
        </div>
      </article>`;
    }
    // a trade during the draft: both teams on the screen with what each gets, for 12 seconds, read out by the announcer
    const tradeAsset = (id) => {
      const d = D();
      if (F.isPickId(id)) { const k = F.pickIdx(id), si = F.slotInfo(d, k); return { pick: true, k, label: `Round ${si.round}, pick ${si.inRound}`, sub: `${ord(k + 1)} overall`, say: `the ${ord(k + 1)} overall pick` }; }
      const p = ctx.byId[id];
      return p ? { p, label: p.n, sub: `${S.positions(p).join(", ")}${p.t && p.t !== "FA" ? ` · ${p.t}` : ""}`, say: p.n } : { label: "A player", sub: "", say: "a player" };
    };
    // trades made at the draft, oldest first; a new one is chimed and read out once
    const tvTrades = () => (D().trades || []).filter((T) => T.status === "accepted").slice().sort((a, b) => (a.done || 0) - (b.done || 0));
    function tvTradeNow() {
      const acc = tvTrades();
      if (ui.tvTradeSeen == null) ui.tvTradeSeen = acc.length;
      if (acc.length > ui.tvTradeSeen) {
        const T = acc[acc.length - 1], a = team(T.from), b = team(T.to);
        alerts.chime("pick");
        const list = (ids) => { const w = ids.map((id) => tradeAsset(id).say); return w.length > 1 ? `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}` : w[0]; };
        tvSpeak(`We have a trade! ${a.name} sends ${list(T.give)} to ${b.name}... for ${list(T.get)}.`);
      }
      ui.tvTradeSeen = acc.length;
    }
    // everything that's happened at the draft, picks and trades in the order they happened
    function tvFeed() {
      const ev = realPicks(D()).map((pk) => ({ k: "p" + pk.n, pick: pk, at: pk.at || 0 }));
      for (const T of tvTrades()) ev.push({ k: "t" + T.id, trade: T, at: T.done || 0 });
      return ev.sort((a, b) => a.at - b.at || (a.pick ? a.pick.n : 1e6) - (b.pick ? b.pick.n : 1e6));
    }
    const tradeLine = (T) => { const a = team(T.from), b = team(T.to); return { who: `${a.abbr || a.name} \u21c4 ${b.abbr || b.name}`, what: `${T.give.length} for ${T.get.length}`, a, b }; };
    // one move for the strip along the bottom: a pick, or a trade
    function tvMoveLi(e) {
      if (e.trade) { const x = tradeLine(e.trade); return `<li class="tr"><em>Trade</em><b>${esc(x.who)}</b><small>${esc(x.what)}</small></li>`; }
      const x = e.pick, q = ctx.byId[x.pid], t = team(x.team);
      return q ? `<li><em>${auction() ? money(x.price) : esc(plab(x.n - 1))}</em><b>${esc(shortName(q))}</b><small>${esc(S.positions(q)[0] || "")} · ${esc(t.abbr || t.name)}</small></li>` : "";
    }
    function tradeGraphic(T) {
      const side = (tid, ids) => {
        const t = team(tid);
        return `<section class="dg-trs" style="--tc:${tvTeamColor(t)}"><div class="dg-trt">${teamAv(t, "xl")}<p class="dg-team"><b>${esc(t.name)}</b>${tvOwner(t)}</p></div>
          <h4>Receives</h4><ul class="dg-tra">${ids.map((id) => { const x = tradeAsset(id); return `<li>${x.p ? playerAv(sport, x.p, "lg") : `<span class="dg-tpk">${esc(plab(x.k))}</span>`}<span><b>${esc(x.label)}</b><em>${esc(x.sub)}</em></span></li>`; }).join("")}</ul></section>`;
      };
      return `<article class="dg dg-trade${ui.tvcFresh && Date.now() < ui.tvcFresh ? " fresh" : ""}" role="status" aria-live="assertive"><header class="dg-top"><span class="dg-k">Trade</span><span class="dg-sel">${esc(team(T.from).name)} and ${esc(team(T.to).name)} make a deal</span></header>
        <div class="dg-trb">${side(T.from, T.get)}<span class="dg-swap" aria-hidden="true">⇄</span>${side(T.to, T.give)}</div></article>`;
    }
    /* ---------- recap images: one picture per team for the group chat (1080 x 1350, drawn on a canvas) ----------
       Its crest and color across the top with the grade and projected finish, then every pick, then its best value and
       biggest reach. Nothing from another site is drawn, so the picture always saves. */
    const cssVar = (name, fb) => { try { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb; } catch (e) { return fb; } };
    function crestImage(t, hex) {
      return new Promise((res) => {
        const img = new Image();
        img.onload = () => res(img); img.onerror = () => res(null);
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(logoSvg(t).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" ').replace(/var\(--c\)/g, hex));
      });
    }
    async function recapImage(r, R) {
      const d = D(), t = team(r.team), W = 1080, H = 1350, c = document.createElement("canvas");
      c.width = W; c.height = H;
      const g = c.getContext("2d"), hex = cssVar(`--t${(t.color || 0) % 12}`, "#2563EB"), brand = cssVar("--brand", "#F5B83D");
      const COND = '"Barlow Condensed","Arial Narrow",sans-serif', BODY = '"Barlow",system-ui,sans-serif';
      try { if (document.fonts && document.fonts.load) await Promise.all([document.fonts.load(`900 40px ${COND}`), document.fonts.load(`600 20px ${BODY}`)]); } catch (e) { /* the fallback fonts draw fine */ }
      const fit = (txt, max, weight, size, fam) => { let s = size; g.font = `${weight} ${s}px ${fam}`; while (s > 12 && g.measureText(txt).width > max) { s -= 1; g.font = `${weight} ${s}px ${fam}`; } return s; };
      // the dark field, the team's band across the top with its stripes
      g.fillStyle = "#070b12"; g.fillRect(0, 0, W, H);
      const band = g.createLinearGradient(0, 0, W, 380); band.addColorStop(0, hex); band.addColorStop(1, "#0b1220");
      g.fillStyle = band; g.fillRect(0, 0, W, 380);
      g.save(); g.globalAlpha = 0.07; g.strokeStyle = "#fff"; g.lineWidth = 3;
      for (let x = -400; x < W + 400; x += 28) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 220, 380); g.stroke(); }
      g.restore();
      const crest = await crestImage(t, hex);
      g.save(); g.shadowColor = "rgba(0,0,0,.45)"; g.shadowBlur = 30;
      g.fillStyle = "#fff"; g.beginPath(); g.roundRect(60, 70, 240, 240, 54); g.fill(); g.restore();
      g.fillStyle = hex; g.beginPath(); g.roundRect(68, 78, 224, 224, 48); g.fill();
      if (crest) g.drawImage(crest, 78, 88, 204, 204);
      g.fillStyle = brand; g.font = `800 26px ${COND}`; g.fillText("DRAFT RECAP", 340, 108);
      g.fillStyle = "#fff"; fit(t.name.toUpperCase(), 680, 900, 92, COND); g.fillText(t.name.toUpperCase(), 336, 196);
      g.fillStyle = "rgba(255,255,255,.8)"; g.font = `600 30px ${BODY}`; g.fillText(t.owner || "", 340, 240);
      // the grade and the finish
      const box = (x, label, val) => { g.fillStyle = "rgba(0,0,0,.35)"; g.beginPath(); g.roundRect(x, 262, 170, 92, 16); g.fill(); g.fillStyle = "rgba(255,255,255,.75)"; g.font = `800 18px ${COND}`; g.fillText(label, x + 18, 290); g.fillStyle = "#fff"; g.font = `900 52px ${COND}`; g.fillText(val, x + 18, 342); };
      box(340, "GRADE", r.grade); box(526, `PROJECTED, OF ${D().teams.length}`, ord(r.rank));
      // every pick: keepers first, then the draft in order, two columns
      const kept = (keepersOf(d)[r.team] || []).map((x) => ({ k: "Kept", p: ctx.byId[x.pid] }));
      const picks = realPicks(d).filter((x) => x.team === r.team).sort((a, b) => a.n - b.n).map((x) => ({ k: auction() ? money(x.price) : plab(x.n - 1), p: ctx.byId[x.pid] }));
      const rows = kept.concat(picks).filter((x) => x.p);
      const per = Math.ceil(rows.length / 2), rowH = Math.min(80, Math.floor(600 / Math.max(1, per))), y0 = 440;
      rows.forEach((x, i) => {
        const col = i < per ? 0 : 1, y = y0 + (i % per) * rowH, x0 = 60 + col * 490;
        g.fillStyle = x.k === "Kept" ? "rgba(255,255,255,.07)" : "rgba(255,255,255,.035)"; g.beginPath(); g.roundRect(x0, y - rowH * 0.62, 470, rowH - 8, 10); g.fill();
        g.fillStyle = brand; g.font = `800 ${Math.round(rowH * 0.3)}px ${COND}`; g.fillText(String(x.k).toUpperCase(), x0 + 14, y);
        const sub = `${S.positions(x.p)[0] || ""}${x.p.t && x.p.t !== "FA" ? " · " + x.p.t : ""}`;
        g.font = `600 ${Math.round(rowH * 0.3)}px ${BODY}`; const w = g.measureText(sub).width;
        g.fillStyle = "rgba(255,255,255,.6)"; g.fillText(sub, x0 + 456 - w, y);
        g.fillStyle = "#fff"; fit(x.p.n, 456 - w - 96 - 14, 800, Math.round(rowH * 0.44), COND); g.fillText(x.p.n, x0 + 96, y + 2);
      });
      // best value and biggest reach
      const bv = R.best[r.team], wv = R.worst[r.team], bp = bv && bv.diff > 0 && ctx.byId[bv.pid], wp = wv && wv !== bv && wv.diff < 0 && ctx.byId[wv.pid];
      const note = (y, label, p, x, good) => {
        g.fillStyle = "rgba(255,255,255,.05)"; g.beginPath(); g.roundRect(60, y, 960, 104, 16); g.fill();
        g.fillStyle = good ? "#3DD68C" : "#FF6B78"; g.font = `800 20px ${COND}`; g.fillText(label, 84, y + 34);
        g.fillStyle = "#fff"; fit(p.n.toUpperCase(), 480, 900, 40, COND); g.fillText(p.n.toUpperCase(), 84, y + 80);
        const sub = `${recapLine(x).replace(p.n + " ", "").replace(/^, /, "")}, ${recapGap(x, good)}`;
        g.fillStyle = "rgba(255,255,255,.7)"; fit(sub, 400, 600, 24, BODY); const w = g.measureText(sub).width; g.fillText(sub, 996 - w, y + 78);
      };
      let ny = 1150;
      if (bp && wp) { note(1030, "BEST VALUE", bp, bv, true); note(1146, "BIGGEST REACH", wp, wv, false); }
      else if (bp) note(ny, "BEST VALUE", bp, bv, true);
      else if (wp) note(ny, "BIGGEST REACH", wp, wv, false);
      // the footer: the draft's name and where it was drafted
      g.fillStyle = "rgba(255,255,255,.45)"; g.font = `700 22px ${COND}`;
      g.fillText(`${(d.name || (opts.brand && opts.brand.name) || "Draft").toUpperCase()}`, 60, 1312);
      const foot = "DRAFT LAB · DAVIDSOLAR.DEV"; g.fillText(foot, W - 60 - g.measureText(foot).width, 1312);
      return c;
    }
    async function recapImages() {
      const d = D(), st = F.standings(d, ctx).slice().sort((a, b) => a.rank - b.rank), R = F.recap(d, ctx);
      const D2 = dialog(`<h3>Recap images</h3><p class="ps" style="margin:0 0 10px">One picture per team, for the group chat or the league email. Tap one to save it.</p><div class="ri-grid"><p class="ps">Drawing them...</p></div><div class="acts"><button type="button" class="btn" data-close>Close</button><button type="button" class="btn go" data-riall>Download all</button></div>`, null, { wide: true });
      const box = D2 && (D2.el || D2).querySelector ? (D2.el || D2) : document;
      const grid = box.querySelector(".ri-grid"), files = [];
      grid.innerHTML = "";
      const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      for (const r of st) {
        const cv = await recapImage(r, R), url = cv.toDataURL("image/png"), name = `${slug(d.name || "draft")}-${slug(team(r.team).name)}.png`;
        files.push({ url, name });
        grid.insertAdjacentHTML("beforeend", `<a class="ri" href="${url}" download="${esc(name)}"><img src="${url}" alt="${esc(team(r.team).name)} draft recap"><span>${esc(team(r.team).name)} · ${esc(r.grade)}</span></a>`);
      }
      // a phone shares them straight to a group chat
      try {
        const asFiles = await Promise.all(files.map(async (f) => new File([await (await fetch(f.url)).blob()], f.name, { type: "image/png" })));
        if (navigator.canShare && navigator.canShare({ files: asFiles })) {
          const acts = box.querySelector(".acts");
          acts.insertAdjacentHTML("beforeend", `<button type="button" class="btn go" data-rishare>Share</button>`);
          acts.querySelector("[data-rishare]").onclick = () => navigator.share({ files: asFiles, title: `${d.name || "Draft"} recap` }).catch(() => {});
        }
      } catch (e) { /* no sharing here: the downloads still work */ }
      const all = box.querySelector("[data-riall]");
      if (all) all.onclick = () => files.forEach((f, i) => setTimeout(() => { const a = document.createElement("a"); a.href = f.url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); }, i * 250));
    }
    /* ---------- the cheat sheet: one printable page of tiers by position, for this draft ----------
       Each position's column runs as deep as the league drafts it, split into tiers where the value drops off.
       Players already taken (keepers too) are crossed out with their team; the ones in your queue get a star. */
    function cheatSheet() {
      const d = D(), sc = sport.scorings[d.scoring] || {}, mine = me() != null ? team(me()) : null, q = new Set(mine ? mine.queue : []);
      const pos = (sport.positions || []).filter((x) => x !== "UTIL");
      const slotsFor = (x) => d.lineup.filter((sl) => sl === x || (Array.isArray((sport.slots || {})[sl]) && sport.slots[sl].includes(x) && sport.slots[sl].length <= 3)).length;
      const n = d.teams.length, val = (p) => (auction() ? p.$ || 0 : p.v != null ? p.v : -(p.rank || 999));
      const cols = pos.map((x) => {
        const depth = Math.max(8, Math.min(60, Math.round(n * Math.max(1, slotsFor(x)) * 1.6)));
        const ps = ctx.players.filter((p) => S.positions(p)[0] === x && p.rank).sort((a, b) => a.rank - b.rank).slice(0, depth);
        const gaps = ps.slice(1).map((p, i) => val(ps[i]) - val(p)).filter((g) => g >= 0), mean = gaps.reduce((s, g) => s + g, 0) / Math.max(1, gaps.length);
        let tier = 1, size = 0;
        const rows = ps.map((p, i) => { if (i && size >= 2 && val(ps[i - 1]) - val(p) > mean * 1.9) { tier++; size = 0; } size++; return { p, tier }; });
        return { x, rows };
      }).filter((c) => c.rows.length);
      const narrow = cols.length > 7;
      const perCol = Math.max(...cols.map((c) => c.rows.length)), fs = perCol > 50 ? 7.4 : perCol > 40 ? 8 : 8.8;
      const cell = ({ p, tier }, i, all) => {
        const own = ctx.own[p.id], tm = own != null ? team(own) : null;
        const brk = i && all[i - 1].tier !== tier ? ` class="tb"` : "";
        return `<tr${brk}><td class="r">${i + 1}</td><td class="n${own != null ? " gone" : ""}">${q.has(p.id) ? "★ " : ""}${esc(p.n)}${tm ? ` <i>${esc(tm.name.split(" ").map((w) => w[0]).join("").slice(0, 3).toUpperCase())}</i>` : ""}</td>${narrow ? "" : `<td class="t">${esc(p.t && p.t !== "FA" ? p.t : "")}</td>`}<td class="o">${auction() ? (p.$ ? "$" + Math.round(p.$) : "") : esc(String(p.rank || ""))}</td></tr>`;
      };
      const w = window.open("", "_blank");
      if (!w) { toast("Allow pop-ups to open the cheat sheet.", true); return; }
      const title = `${d.name || (opts.brand && opts.brand.name) || "Draft"} cheat sheet`;
      w.document.write(`<!doctype html><title>${esc(title)}</title><style>
        @page{size:landscape;margin:.35in}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{font-family:"Barlow Condensed","Arial Narrow",Arial,sans-serif;margin:0;color:#111}
        h1{font-size:16px;margin:0}p.s{margin:2px 0 8px;font-size:10.5px;color:#555}
        .g{display:grid;grid-template-columns:repeat(${cols.length},1fr);gap:8px}
        h2{font-size:12px;margin:0 0 2px;padding:2px 4px;background:#111;color:#fff;letter-spacing:.06em}
        table{width:100%;border-collapse:collapse;font-size:${fs}px;line-height:1.25}td{padding:0 2px;white-space:nowrap}
        td.r{width:1.6em;color:#888;text-align:right}td.n{overflow:hidden;text-overflow:ellipsis;max-width:0;width:100%}td.t,td.o{color:#666;text-align:right}
        tr.tb td{border-top:1.5px solid #111;padding-top:1px}tr:nth-child(even) td{background:#f4f4f4}
        .gone{text-decoration:line-through;color:#999}.gone i{font-style:normal;text-decoration:none;color:#b00;font-size:.85em}
        .leg{margin-top:6px;font-size:9.5px;color:#666}
      </style><h1>${esc(title)}</h1><p class="s">${esc([`${n} teams`, sc.label, F.FORMATS[F.formatOf(d)], (sport.data && sport.data.season) ? `${sport.data.season} values` : ""].filter(Boolean).join(" · "))} · ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</p>
        <div class="g">${cols.map((c) => `<section><h2>${esc(c.x)}</h2><table>${c.rows.map(cell).join("")}</table></section>`).join("")}</div>
        <p class="leg">Lines split the tiers, where value drops off. Crossed out: already taken, with the team that has him. ★ your queue. Right column: ${auction() ? "auction value" : "overall rank"}.</p>
        <script>setTimeout(function(){print()},400)<\/script>`);
      w.document.close();
    }
    // the team on the clock, big: its crest, the countdown, what it still needs, and the pick just made
    function clockGraphic(c) {
      const d = D(), t = team(c.team), made = realPicks(d), last = made[made.length - 1], feed = tvFeed(), lastEv = feed[feed.length - 1];
      const si = F.slotInfo(d, c.index), fin = Number.isFinite(c.left) || c.soft != null;
      const ps = (F.rosters(d)[t.id] || []).map((id) => ctx.byId[id]).filter(Boolean), asg = F.assign(sport, ps, d.lineup);
      const need = [...new Set(d.lineup.filter((_, i) => !asg[i]))];
      const lp = last && ctx.byId[last.pid], lt = last && team(last.team);
      const best = ctx.available.slice(0, 3);
      const clock = fin ? `<div class="dg-clock"><b id="fk-timer3"></b><span class="dg-bar ring" id="fk-ring3"><i></i></span></div>`
        : d.paused ? `<div class="dg-clock"><b>Paused</b></div>` : `<div class="dg-clock"><span class="tv-up" id="fk-up" data-since="${d.clockStart}" data-k="${c.index}"><small></small><b></b></span></div>`;
      return `<article class="dg dg-otc" style="--tc:${tvTeamColor(t)}">
        <aside class="dg-side"><div class="dg-crest">${teamAv(t, "xl")}</div><p class="dg-team"><b>${esc(t.name)}</b>${tvOwner(t)}${inPerson() && !F.inRoom(d, c.team) ? `<em>picking remotely</em>` : ""}</p><p class="dg-slot"><span><small>Round</small><b>${si.round}</b></span><span><small>Pick</small><b>${si.inRound}</b></span><span><small>Overall</small><b>${c.index + 1}</b></span></p></aside>
        <div class="dg-main">
          <header class="dg-top"><span class="dg-k">On the clock${d.paused ? ", paused" : ""}</span><span class="dg-sel">${esc(t.name)}</span></header>
          ${clock}
          ${best.length ? `<p class="dg-best"><small>Best available</small>${best.map((q) => `<span><b>${esc(q.n)}</b><em>${esc(S.positions(q)[0] || "")}</em></span>`).join("")}</p>` : ""}
          <p class="dg-need">${need.length ? `<small>Still needs</small><b>${esc(need.join(" · "))}</b>` : `<small>Starters set</small><b>Drafting depth</b>`}</p>
          ${lastEv && lastEv.trade ? (() => { const T = lastEv.trade, x = tradeLine(T), names = (ids) => ids.map((id) => (F.isPickId(id) ? `pick ${plab(F.pickIdx(id))}` : tradeAsset(id).label)).join(", "); const half = (t, ids) => `<span class="lt-s">${teamAv(t, "md")}<span><b>${esc(t.name)}</b><em>gets ${esc(names(ids))}</em></span></span>`; return `<div class="dg-last dg-ltr"><small>The latest trade</small><div>${half(x.a, T.get)}<i aria-hidden="true">\u21c4</i>${half(x.b, T.give)}</div></div>`; })() : ""}
          ${lp && !(lastEv && lastEv.trade) ? `<div class="dg-last"><small>${auction() ? "Last sold" : `The last pick · ${esc(plab(last.n - 1))}`}</small><div>${playerAv(sport, lp, "lg")}<span><b>${esc(lp.n)}</b><em>${esc(S.positions(lp).join(", "))}${lp.t && lp.t !== "FA" ? ` · ${esc(lp.t)}` : ""} · to ${esc(lt.name)}</em></span></div></div>` : ""}
        </div>
      </article>`;
    }
    /* The TV's side panel while the draft is on: the best players left (overall, then the top few at each position the
       lineup has a spot for) and a position run when one is going ("RB run: 4 of the last 6 picks"). */
    function tvSide() {
      const turn = Math.floor(Date.now() / 8000) % 3 === 2, c = F.onClock(D(), now());
      if (turn && c && !auction()) return tvTeam(c);
      return tvBest();
    }
    // the team on the clock: who it has where, and the lineup spots it hasn't filled
    function tvTeam(c) {
      const d = D(), t = team(c.team), ps = (F.rosters(d)[t.id] || []).map((id) => ctx.byId[id]).filter(Boolean);
      const asg = F.assign(sport, ps, d.lineup), need = [...new Set(d.lineup.filter((_, i) => !asg[i]))];
      const bench = ps.filter((p) => !asg.includes(p));
      return `<aside class="tv-side" aria-label="${esc(t.name)}'s team"><p class="tv-run tv-need">${need.length ? `<b>Needs</b> ${esc(need.join(", "))}` : "<b>Starters set</b>, drafting depth"}</p>
        <h3 class="row" style="gap:8px">${teamAv(t, "sm")}${esc(t.name)}</h3>
        <ol class="tv-ba tv-ros">${d.lineup.map((sl, i) => { const p = asg[i]; return `<li class="${p ? `c${colorOf(sport, p)}` : "open"}"><small>${esc(sl)}</small><b>${p ? esc(shortName(p)) : "Open"}</b></li>`; }).join("")}</ol>
        ${bench.length ? `<h4>Bench</h4><p class="tv-bench">${bench.map((p) => esc(shortName(p))).join(", ")}</p>` : ""}${tvJoin()}</aside>`;
    }
    // a code to scan: the draft on your own phone (the link without TV mode)
    let qrLoad = null;
    const loadQr = () => qrLoad || (qrLoad = new Promise((res) => { if (window.qrcode) return res(window.qrcode); const sc = document.createElement("script"); sc.src = "/fantasy-kit/vendor/qrcode.min.js"; sc.onload = () => res(window.qrcode); sc.onerror = () => res(null); document.head.appendChild(sc); }));
    function tvJoin() {
      if (!window.qrcode || typeof location === "undefined") return "";
      if (!ui.tvQr) {
        try { const u = new URL(location.href); u.searchParams.delete("tv"); const q = window.qrcode(0, "M"); q.addData(u.toString()); q.make(); ui.tvQr = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); } catch (e) { ui.tvQr = ""; }
      }
      return ui.tvQr ? `<div class="tv-qr">${ui.tvQr}<span>Scan to follow the draft on your phone</span></div>` : "";
    }
    /* When the draft is done, the TV turns into the grades show: each team in turn, last projected to first, with
       its grade, its starters, its best value and its biggest reach, while the league's table runs down the side. */
    function tvShowGrades() {
      const d = D(), st = F.standings(d, ctx).slice().sort((a, b) => b.rank - a.rank), R = F.recap(d, ctx);
      const r = st[Math.floor(Date.now() / 8000) % st.length], t = team(r.team), bv = R.best[r.team], wv = R.worst[r.team];
      const bp = bv && ctx.byId[bv.pid], wp = wv && wv !== bv && wv.diff < 0 && ctx.byId[wv.pid];
      const card = `<section class="tv-gr"><div class="tv-gr-h">${teamAv(t, "lg")}<div><small>Projected to finish ${ord(r.rank)} of ${st.length}</small><h2 class="disp">${esc(t.name)}</h2>${t.owner ? `<em>${esc(t.owner)}</em>` : ""}</div><b class="tv-grade">${esc(r.grade)}</b></div>
        <div class="tv-gr-b"><ol class="tv-ba tv-ros">${d.lineup.map((sl, i) => { const p = r.starters[i]; return `<li class="${p ? `c${colorOf(sport, p)}` : "open"}"><small>${esc(sl)}</small><b>${p ? esc(p.n) : "Open"}</b></li>`; }).join("")}</ol>
        <div class="tv-gr-x">${bp ? `<div><small>Best value</small><b>${esc(bp.n)}</b><em>${esc(recapLine(bv))}, ${esc(recapGap(bv, true))}</em></div>` : ""}${wp ? `<div><small>Biggest reach</small><b>${esc(wp.n)}</b><em>${esc(recapLine(wv))}, ${esc(recapGap(wv, false))}</em></div>` : ""}</div></div></section>`;
      const table = `<aside class="tv-side"><h3>The grades</h3><ol class="tv-gl">${st.slice().sort((a, b) => a.rank - b.rank).map((x) => `<li class="${x.team === r.team ? "on" : ""}"><span>${x.rank}</span>${teamAv(team(x.team), "sm")}<b class="ell">${esc(team(x.team).name)}</b><em>${esc(x.grade)}</em></li>`).join("")}</ol>${tvJoin()}</aside>`;
      return card + table;
    }
    function tvBest() {
      const d = D(), avail = ctx.available.slice().sort((a, b) => (auction() ? (b.$ || 0) - (a.$ || 0) : (a.rank || 1e5) - (b.rank || 1e5)));
      const made = F.made(d), recent = made.slice(-6).map((pk) => ctx.byId[pk.pid]).filter(Boolean);
      const cnt = {}; for (const p of recent) { const ps = S.positions(p)[0]; cnt[ps] = (cnt[ps] || 0) + 1; }
      const run = Object.entries(cnt).filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1])[0];
      const pure = [...new Set(d.lineup)].filter((sl) => Array.isArray(sport.slots[sl]) && sport.slots[sl].length === 1 && sport.slots[sl][0] === sl).slice(0, 6);
      const li = (p) => `<li class="c${colorOf(sport, p)}"><b>${esc(shortName(p))}</b><small>${esc(S.positions(p)[0] || "")} ${esc(p.t || "")}${auction() ? ` · ${money(p.$)}` : ` · #${p.rank}`}</small></li>`;
      return `<aside class="tv-side" aria-label="Best available">${run ? `<p class="tv-run"><b>${esc(run[0])} run</b> ${run[1]} of the last ${recent.length} picks</p>` : ""}
        <h3>Best available</h3><ol class="tv-ba">${avail.slice(0, 5).map(li).join("")}</ol>
        ${pure.map((ps) => { const top = avail.filter((p) => S.positions(p).includes(ps)).slice(0, 2); return top.length ? `<h4>${esc(ps)}</h4><ol class="tv-ba sm">${top.map(li).join("")}</ol>` : ""; }).join("")}${tvJoin()}</aside>`;
    }
    /* While the draft is paused, the TV runs an intermission instead of a frozen clock: four cards in turn, 8 seconds
       each. The best values so far (taken furthest past their ADP), the projected standings on the rosters as they are,
       one team's roster so far (every team in turn), and the best players still on the board. */
    function pauseGraphic(c) {
      const d = D(), real = realPicks(d), views = [];
      const tAt = c ? team(c.team) : null;
      const head = (k, sel) => `<header class="dg-top"><span class="dg-k">Draft paused</span><span class="dg-sel">${esc(sel)}</span></header>`;
      const side = (t, big, sub) => `<aside class="dg-side dg-pz">${t ? `<div class="dg-crest">${teamAv(t, "xl")}</div><p class="dg-team"><b>${esc(t.name)}</b>${sub ? `<em>${esc(sub)}</em>` : tvOwner(t)}</p>` : `<div class="dg-pzi" aria-hidden="true"><i></i><i></i></div><p class="dg-team"><b>${esc(big)}</b>${sub ? `<em>${esc(sub)}</em>` : ""}</p>`}${c ? `<p class="dg-slot"><span><small>Up when it resumes</small><b class="dg-pzt">${esc(tAt.abbr || tAt.name)}</b></span><span><small>Pick</small><b>${esc(plab(c.index))}</b></span></p>` : ""}</aside>`;
      // 1: the best values so far
      const adp = (p) => (p && p.mk && p.mk.adp && !(sport.market && sport.market.fp === "rest of season") ? p.mk.adp : p && p.rank);
      const vals = real.map((pk) => { const p = ctx.byId[pk.pid], ref = adp(p); return p && ref ? { pk, p, gap: Math.round(pk.n - ref) } : null; }).filter((x) => x && x.gap >= 3).sort((a, b) => b.gap - a.gap).slice(0, 5);
      if (vals.length && !auction()) views.push(() => `<article class="dg dg-int" style="--tc:var(--brand)">${side(null, "Best values", `${real.length} picks in`)}<div class="dg-main">${head("v", "The best values so far")}
        <ol class="dg-klist">${vals.map((x) => { const t = team(x.pk.team); return `<li>${playerAv(sport, x.p, "lg")}<span><b>${esc(x.p.n)}</b><em>${esc(S.positions(x.p)[0] || "")} · ${esc(plab(x.pk.n - 1))} to ${esc(t.name)}</em></span><i>+${x.gap}</i></li>`; }).join("")}</ol></div></article>`);
      // 2: the projected standings
      const st = real.length >= d.teams.length ? F.standings(d, ctx).slice().sort((a, b) => a.rank - b.rank) : [];
      if (st.length > 1) views.push(() => `<article class="dg dg-int" style="--tc:${tvTeamColor(team(st[0].team))}">${side(team(st[0].team), "", "Projected first")}<div class="dg-main">${head("s", "Projected standings so far")}
        <ol class="dg-stand${st.length > 8 ? " many" : ""}">${st.map((r) => { const t = team(r.team); return `<li><span class="dg-rkn">${r.rank}</span>${teamAv(t, "sm")}<b>${esc(t.name)}</b>${r.grade ? `<i>${esc(r.grade)}</i>` : ""}</li>`; }).join("")}</ol></div></article>`);
      // 3: one team's roster so far, every team in turn
      const has = d.teams.filter((t) => (F.rosters(d)[t.id] || []).length);
      if (has.length) {
        const t = has[Math.floor(Date.now() / 32000) % has.length];
        views.push(() => { const ps = (F.rosters(d)[t.id] || []).map((id) => ctx.byId[id]).filter(Boolean), asg = F.assign(sport, ps, d.lineup), bench = ps.filter((p) => !asg.includes(p));
          return `<article class="dg dg-int" style="--tc:${tvTeamColor(t)}">${side(t, "", `${ps.length} ${ps.length === 1 ? "player" : "players"}`)}<div class="dg-main">${head("t", `${t.name} so far`)}
            <ol class="dg-ros">${d.lineup.map((sl, i) => { const p = asg[i]; return `<li class="${p ? `c${colorOf(sport, p)}` : "open"}"><small>${esc(sl)}</small><b>${p ? esc(p.n) : "Open"}</b>${p ? `<em>${esc(p.t || "")}</em>` : ""}</li>`; }).join("")}</ol>
            ${bench.length ? `<p class="dg-best"><small>Bench</small>${bench.map((p) => `<span><b>${esc(shortName(p))}</b><em>${esc(S.positions(p)[0] || "")}</em></span>`).join("")}</p>` : ""}</div></article>`; });
      }
      // 4: the best players left
      const left = ctx.available.slice(0, 6);
      if (left.length) views.push(() => `<article class="dg dg-int" style="--tc:var(--brand)">${side(null, "Still on the board", `${ctx.available.length} players left`)}<div class="dg-main">${head("b", "Best available")}
        <ol class="dg-klist dg-left">${left.map((p) => { const pj = tvProj(p); return `<li>${playerAv(sport, p, "lg")}<span><b>${esc(p.n)}</b><em>${esc(S.positions(p).join(", "))}${proTeamName(p) ? ` · ${esc(proTeamName(p))}` : ""}</em></span><i>${pj ? `${esc(pj[0].replace(/^Proj\. pts.*/, "Proj"))} ${String(pj[1]).replace(/<em>.*<\/em>/, "")}` : `#${p.rank}`}</i></li>`; }).join("")}</ol></div></article>`);
      if (!views.length) return c ? clockGraphic(c) : "";
      return views[Math.floor(Date.now() / 8000) % views.length]();
    }
    // before the draft (no keepers to show): the league's card and the draft order, in turn
    function setupGraphic() {
      const d = D(), brand = opts.brand || {}, when = d.startAt ? new Date(d.startAt).toLocaleString("en-US", { weekday: "long", hour: "numeric", minute: "2-digit" }) : "";
      const wait = `<article class="dg dg-wait"><div class="dg-main"><header class="dg-top"><span class="dg-k">The draft starts soon</span>${when ? `<span class="dg-sel">${esc(when)}</span>` : ""}</header><h1 class="dg-name"><b>${esc(d.name || brand.name || "Draft")}</b></h1><p class="dg-meta"><span>${d.teams.length} teams</span><span>${esc(F.FORMATS[F.formatOf(d)])}</span>${d.rounds ? `<span>${d.rounds} rounds</span>` : ""}</p></div></article>`;
      if (auction() || !d.round1 || !d.round1.length || Math.floor(Date.now() / 8000) % 2 === 0) return wait;
      return `<article class="dg dg-int" style="--tc:var(--brand)"><aside class="dg-side dg-pz"><div class="dg-pzi go" aria-hidden="true"><i></i></div><p class="dg-team"><b>Round 1</b><em>${esc(d.name || "")}</em></p></aside><div class="dg-main"><header class="dg-top"><span class="dg-k">The draft order</span>${when ? `<span class="dg-sel">Starts ${esc(when)}</span>` : ""}</header>
        <ol class="dg-stand${d.round1.length > 8 ? " many" : ""}">${d.round1.map((id, i) => { const t = team(id); return `<li><span class="dg-rkn">${i + 1}</span>${teamAv(t, "sm")}<b>${esc(t.name)}</b>${t.owner && t.owner !== "You" ? `<em>${esc(t.owner)}</em>` : ""}</li>`; }).join("")}</ol></div></article>`;
    }
    /* The pick screen, for a second TV (or a projector) beside the board: the latest pick full screen as a draft card,
       and along the bottom who's on the clock (with the pick clock, and "Time's up" in person), who's next and the
       picks before. ?tv=card on the room's link opens it; the room's More menu opens it in a new window. */
    function tvCardRender() {
      const d = D(), n = now(), made = F.made(d), brand = opts.brand || {};
      // the keepers before the draft and the recaps after it turn over every 8 seconds
      if (!ui.tvRot) ui.tvRot = setInterval(() => { if (ui.tv && !dialogOpen() && !(ui.tvShow && Date.now() < ui.tvShow.until)) render(); }, 8000);
      if (ui.tvcSeen == null) ui.tvcSeen = made.length;
      if (made.length > ui.tvcSeen) { alerts.chime("pick"); tvSay(made[made.length - 1]); }
      ui.tvcSeen = made.length;
      if (d.phase !== "setup") tvTradeNow();
      // the latest move, a pick or a trade, holds the screen for TV_HOLD; then the team on the clock (or, paused, the
      // intermission). A newer move takes over at once. The page opening shows the clock, not an old pick.
      const feed = tvFeed(), top = feed[feed.length - 1] || null;
      if (top && ui.tvcTop !== top.k) {
        const first = ui.tvcTop === undefined;
        ui.tvcTop = top.k; ui.tvcUntil = first ? 0 : Date.now() + TV_HOLD;
        if (!first) { ui.tvcFresh = Date.now() + 1800; clearTimeout(ui.tvcT); ui.tvcT = setTimeout(() => { if (ui.tv) render(); }, 1900); }
        clearTimeout(ui.tvcH); ui.tvcH = setTimeout(() => { if (ui.tv) render(); }, TV_HOLD + 50);
      } else if (!top && ui.tvcTop === undefined) ui.tvcTop = null;
      const held = !!top && Date.now() < (ui.tvcUntil || 0), fresh = ui.tvcFresh && Date.now() < ui.tvcFresh;
      const c = d.phase === "live" && !auction() && !d.packs ? F.onClock(d, n) : null, paused = d.phase === "live" && d.paused;
      const showTop = !!top && (held || (!c && !paused));
      // a finished draft: the last move for a moment, then each team's recap in turn
      const recap = d.phase === "done" && d.teams.length > 1 && !held ? recapGraphic() : "";
      const keep = d.phase === "setup" ? keeperGraphic() : "";
      const pause = paused && !held ? pauseGraphic(c) : "";
      const card = recap || keep || (showTop ? (top.trade ? tradeGraphic(top.trade) : pickGraphic(top.pick, fresh)) : pause || (c ? clockGraphic(c) : d.phase === "setup" ? setupGraphic() : `<article class="dg dg-wait"><div class="dg-main"><header class="dg-top"><span class="dg-k">On the clock</span></header><h1 class="dg-name"><b>${esc(d.name || brand.name || "Draft")}</b></h1><p class="dg-meta"><span>${d.teams.length} teams</span><span>${esc(F.FORMATS[F.formatOf(d)])}</span></p></div></article>`));
      // the bar: on the clock (when the card shows something else), up next, then the latest moves
      let otc = "";
      const clockUp = !recap && !keep && !showTop && !pause && !!c;
      if (c) {
        const t = team(c.team);
        const ring = Number.isFinite(c.left) || c.soft != null ? `<span class="ring tv-ring" id="fk-ring2"><span id="fk-timer2"></span></span>` : "";
        const up = d.order.slice(c.index + 1, c.index + 3).map((id, i) => ({ t: team(id), k: c.index + 1 + i }));
        otc = (!clockUp ? `<div class="tvc-otc">${ring}${teamAv(t, "md")}<span><small>On the clock${d.paused ? ", paused" : ""} · ${esc(plab(c.index))}</small><b>${esc(t.name)}</b>${inPerson() && !F.inRoom(d, c.team) ? `<em>picking remotely</em>` : tvOwner(t)}</span></div>` : "")
          + (up.length ? `<div class="tvc-next"><small>Up next</small>${up.map((x) => `<span>${teamAv(x.t, "sm")}<b>${esc(x.t.name)}</b><em>${esc(plab(x.k))}</em></span>`).join("")}</div>` : "");
      } else if (d.phase === "done") otc = `<div class="tvc-otc"><span><small>Draft complete</small><b>${made.length} ${auction() ? "players bought" : "picks"}</b></span></div>`;
      const past = (showTop ? feed.slice(0, -1) : feed).slice(clockUp ? -5 : -4).reverse();
      const before = d.phase === "setup" ? "" : past.map(tvMoveLi).join("");
      el.innerHTML = `<div class="droom fk-dark tv tvc">
        <div class="tvc-stage">${card}</div>
        <footer class="tvc-bar">${otc}${before ? `<ol class="tvc-prev" aria-label="The latest moves">${before}</ol>` : ""}</footer>
        <span class="tv-x"><button type="button" class="btn sm ghost" data-act="tvview">Board</button>${tvVoiceSel()}<button type="button" class="btn sm ghost" data-act="tvexit">Exit</button></span>${tvSoundGate()}</div>`;
      drawTimer();
      const root = $(".droom.tv", el);
      if (root && !ui.tvMove) {
        ui.tvMove = true;
        const wake = () => { const r = $(".droom.tv", el); if (!r) return; r.classList.add("awake"); clearTimeout(ui.tvHide); ui.tvHide = setTimeout(() => { const r2 = $(".droom.tv", el); if (r2) r2.classList.remove("awake"); }, 2500); };
        document.addEventListener("pointermove", wake); document.addEventListener("pointerdown", wake);
        document.addEventListener("pointerdown", () => { if ($(".tv-snd", el)) setTimeout(render, 0); });
      }
    }
    function tvRender() {
      const d = D(), n = now(), made = F.made(d);
      // opened straight into TV mode from a link (?tv=1): start the turnover and fetch the code's library here
      if (!ui.tvRot) ui.tvRot = setInterval(() => { if (ui.tv && !dialogOpen() && !(ui.tvShow && Date.now() < ui.tvShow.until)) render(); }, 8000);
      if (!window.qrcode && !ui.tvQrAsked) { ui.tvQrAsked = true; loadQr().then(() => { if (ui.tv) render(); }); }
      // a new pick since the last look: announce the latest one (a burst of autopicks shows only the last)
      if (ui.tvSeen == null) ui.tvSeen = made.length;
      if (made.length > ui.tvSeen) {
        const pk = made[made.length - 1];
        if (!ui.tvNoPop) { ui.tvShow = { pk, until: Date.now() + 7000 }; alerts.chime("pick"); tvSay(pk); }
        clearTimeout(ui.tvT); ui.tvT = setTimeout(() => { if (ui.tv) render(); }, 7100);
      }
      ui.tvSeen = made.length;
      const brand = opts.brand || {};
      let clock = "", who = "", next = "";
      if (d.phase === "setup") who = `<small>${d.startAt ? "The draft starts" : "Waiting for the draft"}</small><b>${d.startAt ? esc(new Date(d.startAt).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })) : esc(d.name || "Draft")}</b>`;
      else if (d.phase === "done") who = `<small>Draft complete</small><b>${made.length} ${auction() ? "players bought" : "picks"}</b>`;
      else if (auction() && inPerson()) who = `<span><small>Live auction${d.paused ? ", paused" : ""}</small><b>${made.length} of ${d.teams.length * d.rounds} bought</b></span>`;
      else if (auction()) {
        const st = F.auctionState(d, n);
        clock = `<span class="ring tv-ring" id="fk-ring2"><span id="fk-timer2"></span></span>`;
        if (st && st.kind === "lot") { const p = ctx.byId[st.lot.pid], lead = team(st.lot.team); who = `${playerAv(sport, p, "lg")}<span><small>On the block</small><b>${esc(p.n)}</b><em>${esc(lead.name)} leads at ${money(st.lot.bid)}</em></span>`; }
        else if (st && st.team != null) { const t = team(st.team); who = `${teamAv(t, "lg")}<span><small>Nominating</small><b>${esc(t.name)}</b></span>`; }
      } else if (!d.packs) {
        const c = F.onClock(d, n), t = c && team(c.team);
        if (c && (Number.isFinite(c.left) || c.soft != null)) clock = `<span class="ring tv-ring" id="fk-ring2"><span id="fk-timer2"></span></span>`;
        // no clock: how long he's been on it, or the shot clock the commissioner started
        else if (c && !d.paused) clock = `<span class="tv-up" id="fk-up" data-since="${d.clockStart}" data-k="${c.index}"><small></small><b></b></span>`;
        if (t) who = `${teamAv(t, "lg")}<span><small>On the clock${d.paused ? ", paused" : ""}, pick ${esc(plab(c.index))}</small><b>${esc(t.name)}</b>${t.owner || (inPerson() && !F.inRoom(d, c.team)) ? `<em>${esc([t.owner, inPerson() && !F.inRoom(d, c.team) ? "picking remotely" : ""].filter(Boolean).join(", "))}</em>` : ""}</span>`;
        const up = c ? d.order.slice(c.index + 1, c.index + 3).map((id, i) => ({ t: team(id), k: c.index + 1 + i })) : [];
        if (up.length) next = `<div class="tv-next"><small>Up next</small>${up.map((x) => `<span>${teamAv(x.t, "sm")}<b>${esc(x.t.name)}</b><em>${esc(plab(x.k))}</em></span>`).join("")}</div>`;
      }
      const last = made.filter((x) => !x.keeper).slice(-8).reverse().map((pk) => { const p = ctx.byId[pk.pid], t = team(pk.team); return p ? `<li class="c${colorOf(sport, p)}"><em>${auction() ? money(pk.price) : esc(plab(pk.n - 1))}</em><b>${esc(shortName(p))}</b><small>${esc(S.positions(p)[0] || "")} · ${esc(t.abbr || t.name)}</small></li>` : ""; }).join("");
      const sh = ui.tvShow && Date.now() < ui.tvShow.until ? ui.tvShow.pk : null;
      const shP = sh && ctx.byId[sh.pid], shT = sh && team(sh.team);
      const trB = d.phase === "live" ? tvTradeNow() : null;
      const reveal = trB ? `<div class="tv-pick">${tradeGraphic(trB)}</div>` : shP ? `<div class="tv-pick">${pickGraphic(sh, true)}</div>` : "";
      el.innerHTML = `<div class="droom fk-dark tv">
        <header class="tv-h"><div class="tv-lg">${brand.mark || ""}<span><b>${esc(d.name || brand.name || "Draft")}</b><small>${esc(F.FORMATS[F.formatOf(d)])}, ${d.teams.length} team${d.teams.length === 1 ? "" : "s"}, ${auction() && d.auction && d.auction.budget ? `$${d.auction.budget} budgets` : `${d.rounds} rounds`}</small></span></div>
          <div class="tv-otc">${clock}<div class="tv-who">${who}</div></div>${next}
          <span class="tv-x"><button type="button" class="btn sm ghost" data-act="tvview">Pick screen</button><button type="button" class="btn sm ghost" data-act="tvpop" aria-pressed="${!ui.tvNoPop}">Pick pop-ups: ${ui.tvNoPop ? "off" : "on"}</button>${tvVoiceSel()}<button type="button" class="btn sm ghost" data-act="tvexit">Exit TV mode</button></span>${tvSoundGate()}</header>
        <div class="tv-b">${d.phase === "done" && d.teams.length > 1 ? tvShowGrades() : board(true)}${d.phase === "live" ? tvSide() : d.phase === "done" ? "" : `<aside class="tv-side">${tvJoin()}</aside>`}</div>
        ${last ? `<ol class="tv-last" aria-label="Latest ${auction() ? "sales" : "picks"}">${last}</ol>` : ""}${reveal}</div>`;
      drawTimer();
      // every round on the screen at once, when a row stays tall enough to read (about 18px: a 16-round board on a
      // laptop, a 25-round one on a 1080p TV). Short rows drop the second line, then the face. A board taller than
      // that scrolls, with the pick on the clock kept in view.
      const bd = $("#fk-board", el), cur = bd && $(".cell.now", bd), grid = bd && $(".bgrid", bd);
      if (grid && bd.clientHeight) {
        const R = +grid.style.getPropertyValue("--rows") || 0, hd = $(".h", grid), gap = parseFloat(getComputedStyle(grid).rowGap) || 0;
        const rowH = R ? (bd.clientHeight - (hd ? hd.offsetHeight : 0) - 8 - gap * R) / R : 0;
        const fit = rowH >= 18;
        bd.classList.toggle("tvfit", fit); bd.classList.toggle("tight", fit && rowH < 38); bd.classList.toggle("tiny", fit && rowH < 28);
        if (fit) bd.style.setProperty("--rowh", `${rowH.toFixed(1)}px`);
      }
      if (bd && cur && !bd.classList.contains("tvfit")) bd.scrollTop = Math.max(0, cur.offsetTop - bd.clientHeight / 2);
      // the way out shows when the mouse moves, then hides again
      const root = $(".droom.tv", el);
      if (root && !ui.tvMove) {
        ui.tvMove = true;
        const wake = () => { const r = $(".droom.tv", el); if (!r) return; r.classList.add("awake"); clearTimeout(ui.tvHide); ui.tvHide = setTimeout(() => { const r2 = $(".droom.tv", el); if (r2) r2.classList.remove("awake"); }, 2500); };
        document.addEventListener("pointermove", wake); document.addEventListener("pointerdown", wake);
      }
    }
    // an in-person draft: which teams are in the room (the commissioner enters their picks) and which pick remotely
    // (from their own device, or their bot does). Nobody has a clock either way.
    function roomDialog() {
      const d = D(), here = (t) => F.inRoom(d, t.id);
      dialog(`<h3>Who's in the room?</h3><p class="muted" style="margin:0 0 10px">Check the teams drafting in person: you enter their picks here. Everyone else picks from their own phone or computer, and a bot picks for a team nobody has. There's no clock for anyone.</p>
        <form class="stack" style="gap:6px"><div class="stack" style="gap:4px;max-height:50vh;overflow:auto">${(d.round1 && d.round1.length === d.teams.length ? d.round1.map(team) : d.teams).map((t) => `<label class="check" style="display:flex;gap:10px;align-items:center;padding:6px 2px"><input type="checkbox" name="r" value="${t.id}"${here(t) ? " checked" : ""}>${teamAv(t, "sm")}<span><b>${esc(t.name)}</b> <small class="muted">${esc(t.owner || (t.phone ? "Phone" : t.style || "Bot"))}</small></span></label>`).join("")}</div>
        <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save</button></div></form>`, (fd) => {
        const ids = fd.getAll("r").map(Number);
        const dd = D();
        if (ids.length === dd.teams.length) delete dd.room; else dd.room = ids;
        save(); render();
        toast(ids.length === dd.teams.length ? "Every team is in the room." : `${ids.length} in the room, ${dd.teams.length - ids.length} picking remotely.`);
      });
    }
    // an in-person auction: who got him and for how much, the way the room settled it
    function soldDialog(pid) {
      const d = D(), p = ctx.byId[pid];
      if (!p) return;
      const can = d.teams.filter((t) => F.canAdd(d, ctx, t.id, p).ok && F.maxBid(d, t.id) >= d.auction.minBid);
      if (!can.length) { toast("No team has room for him", true); return; }
      const dl = dialog(`<h3>Sold: ${esc(p.n)}</h3><p class="muted" style="margin:0 0 10px">${esc(S.positions(p).join(", "))} ${esc(p.t || "")}, value ${money(p.$)}. Record who won him and the price.</p>
        <form class="stack" style="gap:10px"><label class="field"><span class="lbl">Team</span><select name="t">${can.map((t) => `<option value="${t.id}">${esc(t.name)}: ${money(t.budget)} left, up to ${money(F.maxBid(d, t.id))}</option>`).join("")}</select></label>
        <label class="field"><span class="lbl">Price</span><input type="number" name="v" min="${d.auction.minBid}" step="1" required inputmode="numeric" value="${Math.max(d.auction.minBid, Math.round(p.$ || d.auction.minBid))}"></label>
        <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Record the sale</button></div></form>`, (fd) => {
        const t = +fd.get("t"), v = Math.round(+fd.get("v"));
        if (!act(() => F.record(D(), ctx, t, pid, v, now()))) return false;
        toast(`${p.n} to ${team(t).name} for ${money(v)}.`);
      });
      const inp = dl && dl.querySelector("[name=v]"); if (inp) setTimeout(() => { inp.focus(); inp.select(); }, 30);
    }
    function drawTimer() {
      const d = D(), n = now();
      let left = null, total = 1;
      if (d.phase === "heist") { left = Math.max(0, d.heist.ends - n); total = F.heistRules(d).clock * 1000; }
      else if (d.packs && d.phase === "live") { left = d.clock ? Math.max(0, d.clockStart + d.clock * 1000 - n) : null; total = (d.clock || 1) * 1000; }
      else if (dutch()) { const st = F.auctionState(d, n); left = st ? st.left : null; total = (st && st.total) || 1; drawWave(); }
      else if (auction()) { const st = F.auctionState(d, n); left = st ? st.left : null; total = st && st.kind === "lot" ? d.auction.bidClock * 1000 : d.auction.nomClock * 1000; }
      else if (F.onClock(d, n) && F.onClock(d, n).trivia) { const c = F.onClock(d, n); left = Math.max(0, c.left - 2500); total = (d.trivia.sec || 15) * 1000; }   // the grace for the question to arrive isn't shown
      else { const c = F.onClock(d, n); if (c && c.softLeft != null) { left = Math.max(0, c.softLeft); total = (d.clock || 1) * 1000; } else { left = c ? c.left : null; total = d.bank ? (c && team(c.team).bank > d.bank.floor * 1000 ? bankFull() : d.bank.floor * 1000) : (d.clock || 1) * 1000; } }
      const fin = left != null && Number.isFinite(left);
      // in person: the room's pick clock ran out. The screens say so; nothing is picked until the commissioner does
      const oc0 = !auction() && !d.packs && d.phase === "live" ? F.onClock(d, n) : null, tup = !!(oc0 && oc0.softLeft != null && oc0.softLeft <= 0);
      const root0 = $(".droom", el); if (root0) root0.classList.toggle("tup", tup);
      // the TV screens' shot clock: a horn with 10 seconds left, and a long one with "Time's up!" when it runs out
      if (ui.tv && oc0 && !d.paused) {
        const rem = oc0.softLeft != null ? oc0.softLeft : oc0.left, key = `${oc0.index}:${d.clockStart}`;
        if (Number.isFinite(rem)) {
          if (rem <= 10000 && rem > 1000 && ui.tvWarn !== key) { ui.tvWarn = key; alerts.chime("horn"); }
          if (rem <= 0 && ui.tvUp !== key) { ui.tvUp = key; ui.tvWarn = key; alerts.chime("hornlong"); tvSpeak("Time's up!"); }
        }
      }
      const ba = $('[data-act="bestavail"]', el); if (ba) { ba.classList.toggle("go", tup); ba.classList.toggle("ghost", !tup); }
      const up = $("#fk-up", el);
      if (up) {
        const sh = d.shot && d.shot.k === +up.dataset.k ? d.shot : null, b = up.querySelector("b"), sm = up.querySelector("small");
        const mmss = (ms) => { const s2 = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s2 / 60)}:${String(s2 % 60).padStart(2, "0")}`; };
        if (sh) { const rem = sh.at + sh.sec * 1000 - n; sm.textContent = "Shot clock"; b.textContent = rem > 0 ? mmss(rem + 999) : "Time!"; up.classList.toggle("hot", rem < 10000); up.classList.toggle("over", rem <= 0); }
        else { sm.textContent = "On the clock for"; b.textContent = mmss(n - (+up.dataset.since || n)); up.classList.remove("hot", "over"); }
      }
      for (const [ti, ri] of [["#fk-timer", "#fk-ring"], ["#fk-timer2", "#fk-ring2"], ["#fk-timer3", "#fk-ring3"]]) {
        const t = $(ti, el), ring = $(ri, el);
        if (t) t.textContent = tup ? "Time's up" : fin ? fmtLeft(left) : "";
        if (ring) { ring.style.setProperty("--p", fin ? Math.max(0, Math.min(1, left / total)).toFixed(3) : 1); ring.classList.toggle("hot", fin && left < 10000 && !d.paused); ring.classList.toggle("over", tup); }
      }
    }
    const act = (fn) => { const r = fn(); if (r && r.ok === false) { toast(r.why, true); return false; } save(); render(); return true; };

    // The card's top numbers in the draft room: in a snake draft the market's rank stands in for auction dollars
    function cardStats(p) {
      const pts = isPoints(sport, D().scoring), mk = p.mk || {};
      const out = [["Overall", proRank(p)], ["Position", esc(p.prank)], valueCell(sport, sport.scorings[D().scoring] || Object.values(sport.scorings)[0], p)];
      if (auction() || D().hardCap) out.push(["Auction", p.$ ? money(p.$) : "-"]);
      if (mk.fp) out.push([sport.market && sport.market.fp === "rest of season" ? "ECR (ROS)" : "ECR", String(mk.fp)]);
      else if (mk.r) out.push(["ESPN rank", String(mk.r)]);
      else if (!auction() && !D().hardCap) out.push(["Auction", p.$ ? money(p.$) : "-"]);
      if (auction() && mk && (mk.aav || mk.a)) out.push(["ESPN $", money(Math.round(mk.aav || mk.a))]);
      return out;
    }
    // what the card says about this draft: when your next pick comes and whether he'll last, where he'd play for you,
    // and in an auction what he's worth and what you can bid
    function cardDraft(p, taken, can) {
      const d = D(), mine = me();
      if (mine == null || taken || d.phase === "done") return "";
      const bits = [];
      if (auction()) {
        const max = F.maxBid(d, mine), mk = p.mk || {};
        bits.push(`<b>Worth ${money(p.$ || 0)}</b> in this league${mk.aav ? `, and real ESPN auctions pay ${money(Math.round(mk.aav))}` : ""}. You can bid up to ${money(max)}.`);
      } else if (!d.packs && !mystery() && Array.isArray(d.order)) {
        const next = F.nextPickOf(d, mine), first = d.board.findIndex((x, i) => !x && d.order[i] != null) + 1;
        if (next != null && first > 0) {
          // Bots draft by these rankings, so against bots the rankings say who lasts. With other people in the draft,
          // the market does: ESPN's average draft position before a season, the experts' rest-of-season rank during one
          const humans = d.round1.some((x) => x !== mine && !F.isBot(team(x))), mk = p.mk || {}, ros = sport.market && sport.market.fp === "rest of season";
          const mpos = !humans ? null : !ros && mk.adp ? { at: mk.adp, how: "Drafters on ESPN take him around pick" } : mk.fp ? { at: mk.fp, how: "The experts rank him" } : null;
          const wait = next - first, ahead = ctx.available.indexOf(p);
          if (wait <= 0) bits.push(`<b>You're on the clock.</b>`);
          else if (mpos) {
            // scaled to this league's size: where he's taken is roughly normal around it, wider the later he goes;
            // given he's still here at this pick, the chance he's still here at yours
            const n = d.round1.length, at = mpos.at * (n / 10), sd = Math.max(2, at * 0.22), adp = true;
            const cdf = (x) => 0.5 * (1 + Math.tanh(0.7978845608 * (x + 0.044715 * x * x * x)));
            const stay = (k) => 1 - cdf((k - at) / sd), q = Math.max(0, Math.min(1, stay(next) / Math.max(1e-6, stay(first))));
            const pct = q > 0.97 ? "almost surely" : q < 0.03 ? "almost no chance" : (() => { const v = Math.round(q * 20) * 5; return `about ${/^(8|11|18)/.test(String(v)) ? "an" : "a"} ${v}% chance`; })();
            bits.push(`<b>Your next pick is ${esc(F.pickLabel(d, next - 1))}</b>, ${wait} pick${wait === 1 ? "" : "s"} away. ${mpos.how} ${mpos.how.endsWith("pick") ? Math.round(at) : ord(Math.round(mpos.at))}${n !== 10 && mpos.how.endsWith("pick") ? ` in a ${n}-team league` : ""}, so ${q > 0.97 ? "he'll almost surely be there" : q < 0.03 ? "he almost surely won't last" : `${pct} he's there`}.${ahead > 0 ? ` ${ahead} left rank ahead of him here.` : ""}`);
          } else if (ahead >= 0) {
            const verdict = ahead < wait * 0.6 ? "he likely won't last" : ahead >= wait * 1.5 ? "he should still be there" : "he may not last";
            bits.push(`<b>Your next pick is ${esc(F.pickLabel(d, next - 1))}</b>, ${wait} pick${wait === 1 ? "" : "s"} away. ${ahead ? `${ahead} player${ahead === 1 ? "" : "s"} left rank ahead of him, so ${verdict}.` : `He's the top player left, so ${verdict}.`}`);
          }
        }
      }
      if (can && can.ok && d.lineup) {
        const ros = F.rosters(d)[mine].map((id) => ctx.byId[id]).filter(Boolean);
        const before = F.assign(sport, ros, d.lineup).filter(Boolean).length, after = F.assign(sport, ros.concat(p), d.lineup);
        const at = after.findIndex((x) => x && x.id === p.id);
        bits.push(after.filter(Boolean).length > before && at >= 0 ? `He'd fill your open <b>${esc(d.lineup[at])}</b> spot.` : `Your spots for his position${S.positions(p).length > 1 ? "s" : ""} are full, so he'd start on your bench.`);
      }
      return bits.length ? `<div class="pc-draft">${bits.map((b) => `<p>${b}</p>`).join("")}</div>` : "";
    }
    function openCard(pid) {
      const d = D(), p = ctx.byId[pid];
      if (!p) return;
      const mine = me(), taken = ctx.own[pid] != null;
      const c = !auction() && d.phase === "live" ? F.onClock(d, now()) : null;
      const st = auction() && d.phase === "live" ? F.auctionState(d, now()) : null;
      const can = mine != null && !taken ? F.canAdd(d, ctx, mine, p) : null;
      let actions = "";
      if (mine != null && !taken) actions += `<button class="btn" data-card="queue">${team(mine).queue.includes(pid) ? "Remove from queue" : "Add to queue"}</button>`;
      if (can && can.ok && (d.packs ? F.packSlot(d, mine) >= 0 : c && c.team === mine)) actions += `<button class="btn go" data-card="pick">Draft ${esc(last(p.n))}</button>`;
      const sk = taken && ctx.own[pid] !== mine ? stealOk(pid) : null;
      if (sk && sk.ok) actions += `<button class="btn warn" data-card="steal">Steal ${esc(last(p.n))}</button>`;
      if (can && can.ok && st && st.kind === "nominate" && st.team === mine) actions += `<button class="btn go" data-card="nominate">Nominate</button>`;
      // a Dutch auction: claim him or leave a price, from his card too (his wave may not be up yet)
      if (dutch() && mine != null && !taken && d.phase !== "done") actions += `<button class="btn go" data-card="sale">${(team(mine).orders || {})[pid] ? "Change my price" : "Claim or leave a price"}</button>`;
      const status = taken ? `${teamAv(team(ctx.own[pid]), "sm")} On ${esc(team(ctx.own[pid]).name)}${elephant() ? `, stolen ${F.stealsOf(d, pid)} of ${d.steals.freeze} times${sk && !sk.ok && c && c.team === mine ? `. <span class="bad">${esc(sk.why)}</span>` : ""}` : ""}` : can && !can.ok ? `<span class="bad">${esc(can.why)}</span>` : "";
      const Dl = dialog(playerCard(sport, p, { scoring: d.scoring, actions, status, stats: cardStats(p), draft: cardDraft(p, taken, can), tab: "draft" }), null, { wide: true, dark: true });
      $$("[data-card]", Dl).forEach((b) => b.addEventListener("click", () => {
        const a = b.dataset.card;
        if (a === "pick") { const go = () => { if (act(() => F.pick(D(), ctx, mine, pid, now()))) Dl.close(); }; if (opts.beforePick) { Dl.close(); if (opts.beforePick(pid, go)) return; } go(); }
        else if (a === "steal") { Dl.close(); const from = team(ctx.own[pid]); confirm(`Steal ${p.n}?`, stealNote(from.name), "Steal him", () => { if (act(() => F.steal(D(), ctx, mine, pid, now()))) { ui.left = "players"; render(); toast(`You stole ${p.n} from ${from.abbr}.`); } }); }
        else if (a === "nominate") { Dl.close(); nominateDialog(pid); }
        else if (a === "sale") { Dl.close(); saleDialog(pid); }
        else { toggleQueue(pid); Dl.close(); }
      }));
    }
    function nominateDialog(pid) {
      const d = D(), p = ctx.byId[pid], max = F.maxBid(d, me());
      dialog(`<div class="pc-h">${playerAv(sport, p, "lg")}<div><h3 class="disp">Nominate ${esc(p.n)}</h3><div class="ps">Value ${money(p.$)}. You can bid up to ${money(max)}.</div></div></div><form class="stack"><div class="field"><label for="fk-open">Opening bid</label><input type="number" id="fk-open" name="amt" min="${d.auction.minBid}" max="${max}" value="${d.auction.minBid}"></div><div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Nominate</button></div></form>`,
        (fd) => act(() => F.nominate(D(), ctx, me(), pid, +fd.get("amt"), now())), { dark: true });
    }
    function toggleQueue(pid) {
      const t = team(me());
      if (t.queue.includes(pid)) t.queue = t.queue.filter((x) => x !== pid); else t.queue.push(pid);
      save(); render();
    }

    // the league table on Results: a row scrolls to that team's card
    const toTeamCard = (row) => { const id = row.dataset.resTeam, card = $("#res-t-" + id, el) || (row.classList.contains("me") ? $(".res-mine .card", el) : null); if (card) { card.scrollIntoView({ behavior: "smooth", block: "start" }); card.classList.add("res-flash"); setTimeout(() => card.classList.remove("res-flash"), 1400); } };
    el.addEventListener("keydown", (e) => { const row = e.key === "Enter" && e.target.closest && e.target.closest("[data-res-team]"); if (row) toTeamCard(row); });
    el.addEventListener("click", (e) => {
      const rtm = e.target.closest("[data-res-team]");
      if (rtm) { toTeamCard(rtm); return; }
      const lb = e.target.closest("[data-left]");
      if (lb) { ui.left = lb.dataset.left; ui.mobileRight = false; render(); return; }
      const rb = e.target.closest("[data-right]");
      if (rb) { ui.right = rb.dataset.right; render(); return; }
      const mr = e.target.closest("[data-mright]");
      if (mr) { ui.right = mr.dataset.mright; ui.mobileRight = true; render(); return; }
      const fp = e.target.closest("[data-fpos]");
      if (fp) { ui.f.pos = fp.dataset.fpos; if (fp.classList.contains("br-chip")) { ui.left = "players"; ui.mobileRight = false; render(); } else renderLeft(); return; }
      const th = e.target.closest("th[data-sort]");
      if (th) { const cols = poolColumns(sport, { scoring: D().scoring, group: groupOf(sport, ui.f), salary: !!D().hardCap, value: opts.value === true }); ui.sort = nextSort(ui.sort, th.dataset.sort, cols); renderLeft(); return; }
      const tb = e.target.closest("[data-tr-yes],[data-tr-no],[data-tr-cancel],[data-trade-with]");
      if (tb) {
        e.stopPropagation();
        const ds = tb.dataset;
        if (ds.tradeWith) { openTrade(+ds.tradeWith); return; }
        if (ds.trCancel) { act(() => F.cancel(D(), +ds.trCancel, me(), now())); return; }
        const yes = !!ds.trYes, id = +(ds.trYes || ds.trNo);
        if (yes) confirm("Accept this trade?", "The picks and players change hands right away.", "Accept trade", () => { if (act(() => F.respond(D(), ctx, id, me(), true, now()))) toast("Trade accepted."); });
        else if (act(() => F.respond(D(), ctx, id, me(), false, now()))) toast("Offer declined.");
        return;
      }
      const ov = e.target.closest("[data-offer-view]");
      if (ov) { const T = (D().trades || []).find((x) => x.id === +ov.dataset.offerView); if (T) offerDialog(T); return; }
      if (e.target.closest("[data-offer-hide]")) { ui.offer = null; render(); return; }
      const mb = e.target.closest("button[data-more]");
      if (mb) { if (mb.dataset.more === "fk-pool") poolMore(); else { ui.limit = (ui.limit || POOL_ROWS) + 100; render(); } return; }
      const sb = e.target.closest("button[data-steal]");
      if (sb) {
        e.stopPropagation();
        const pid = sb.dataset.steal, p = ctx.byId[pid], from = team(ctx.own[pid]);
        confirm(`Steal ${p.n}?`, `${stealNote(from.name)} You have ${F.stealsLeft(D(), me())} steal${F.stealsLeft(D(), me()) === 1 ? "" : "s"} left.`, "Steal him", () => { if (act(() => F.steal(D(), ctx, me(), pid, now()))) { ui.left = "players"; render(); toast(`You stole ${p.n} from ${from.abbr}.`); } });
        return;
      }
      const hz = e.target.closest("button[data-hz]");
      if (hz) { heistPick(hz.dataset.hz, hz.dataset.pid); return; }
      const tqb = e.target.closest("button[data-tq]");
      if (tqb) {
        const r = F.triviaAnswer(D(), ctx, me(), +tqb.dataset.tq, now());
        if (!r.ok) { toast(r.why, true); render(); return; }
        save(); render();
        toast(r.right ? "Right! Make your pick." : `Not quite: it was ${r.answer}. Your pick moves to the end of the round.`, !r.right);
        return;
      }
      const b = e.target.closest("button[data-pick],button[data-claim],button[data-sale],button[data-sold],button[data-queue],button[data-nominate],button[data-bid],button[data-bidq],button[data-qup],button[data-years],button[data-act],th[data-act]");
      if (b) {
        e.stopPropagation();
        const d = D(), n = now();
        if (b.dataset.pick) {
          const pid = b.dataset.pick, myst = d.packs && d.packs.mystery && d.packs.mystery[pid], cost = d.packs && d.packs.price ? F.packPrice(d, me(), pid) : null;
          const oc = enterAll() && !d.packs ? F.onClock(d, n) : null, who = oc ? oc.team : me();
          const go = () => { if (act(() => F.pick(D(), ctx, who, pid, now()))) { const p = ctx.byId[pid]; if (myst) toast(`The mystery card: ${p.n}, ${S.positions(p)[0]} ${p.t}, ranked #${p.rank}. You paid $${cost}.`); else if (p) toast(who !== me() ? `${team(who).name} drafted ${p.n}.` : `You drafted ${p.n}.`); } };
          // a page hosting the room can step in before your pick goes through (opts.beforePick returns true to hold it)
          if (!(opts.beforePick && who === me() && opts.beforePick(pid, go))) go();
        }
        else if (b.dataset.years) { const [pid, y] = b.dataset.years.split("|"); if (act(() => F.setYears(d, me(), pid, +y))) toast(`${ctx.byId[pid] ? ctx.byId[pid].n : "He"} signs for ${y} year${+y > 1 ? "s" : ""}.`); }
        else if (b.dataset.sale) saleDialog(b.dataset.sale);
        else if (b.dataset.sold) soldDialog(b.dataset.sold);
        else if (b.dataset.claim) {
          const pid = b.dataset.claim, r = F.claim(d, ctx, me(), pid, n);
          if (r.ok) { const p = ctx.byId[pid]; toast(`${p ? p.n : "He"} is yours for ${money(r.price)}.`); alerts.chime("deck"); } else toast(r.why, true);
          save(); render();
        }
        else if (b.dataset.queue) toggleQueue(b.dataset.queue);
        else if (b.dataset.nominate) nominateDialog(b.dataset.nominate);
        else if (b.dataset.bidq) { ui.bidAmt = +b.dataset.bidq; const inp = $("#fk-bid", el), bv = $("#fk-bidv", el); if (inp) inp.value = ui.bidAmt; if (bv) bv.textContent = money(ui.bidAmt); }
        else if (b.dataset.bid) {
          if (!d.auction.lot || d.auction.lot.pid !== b.dataset.lot) { toast("That nomination ended. Review the new player before bidding.", true); render(); return; }
          act(() => F.bid(d, ctx, me(), +b.dataset.bid, n));
        }
        else if (b.dataset.qup) { const q = team(me()).queue, i = q.indexOf(b.dataset.qup); if (i > 0) { [q[i - 1], q[i]] = [q[i], q[i - 1]]; save(); render(); } }
        else {
          const a = b.dataset.act;
          if (a === "start") {
            // a real league's draft starts for everyone, so one stray click shouldn't do it; mocks and practice stay one click
            if (opts.solo) act(() => F.start(d, n, ctx));
            else {
              const bots = d.teams.filter((t, i) => i !== me() && F.isBot(t)).length;
              confirm("Start the draft?", `It starts for everyone, and the first pick is on the clock right away.${bots ? ` ${bots} team${bots > 1 ? "s have" : " has"} no manager and will be drafted by bots.` : ""} You can pause it, but you can't undo the start.`, "Start the draft", () => { const d2 = D(); if (d2.phase === "setup") act(() => F.start(d2, now(), ctx)); });
            }
          }
          else if (a === "tv") tvMode(true);
          else if (a === "room") roomDialog();
          else if (a === "inperson") {
            const on = !d.inPerson;
            d.inPerson = on; if (!on) d.clockStart = n;   // back to a clock: the team that's up gets a full one
            // an auction going in person: whoever was on the block goes back in the pool (no bid was final), so nothing
            // sits there looking live while the room bids out loud
            if (on && auction() && d.auction && d.auction.lot && !d.auction.dutch) d.auction.lot = null;
            save(); render();
            if (on && !auction()) { roomDialog(); return; }
            toast(on ? (auction() ? "In-person auction: bid out loud, then tap Sold next to a player to record who got him and for how much." : "In-person draft: no clock. Tap Draft next to a player to enter the pick for whoever is on the clock.") : auction() ? "The bid clock is back on." : "The pick clock is back on.");
          }
          else if (a === "tvexit") tvMode(false);
          else if (a === "tvcard") openPickScreen();
          else if (a === "tvsound") { alerts.test(); tvSpeak("The announcer is ready."); render(); }
          else if (a === "tvview") { ui.tvView = ui.tvView === "card" ? "board" : "card"; ui.tvSeen = F.made(D()).length; ui.tvShow = null; render(); }
          else if (a === "tvpop") { ui.tvNoPop = !ui.tvNoPop; render(); }
          else if (a === "bestavail") {
            const oc = F.onClock(d, n);
            if (oc && F.inRoom(d, oc.team)) { const pl = F.autoChoice(d, ctx, oc.team, F.rng(d.seed + oc.index * 31 + 7)); if (!pl) toast("No one left who fits.", true); else act(() => F.pick(d, ctx, oc.team, pl.id, n, true)); }
          }
          else if (a === "tvvoicetest") tvSpeak(`With the 1st pick in round 1... ${(team(D().order[0]) || {}).name || "The Commissioners"} selects... Ja'Marr Chase. Wide receiver. Cincinnati Bengals.`);
          else if (a === "tvvoice") { const on = !tvVoiceOn(); try { localStorage.setItem("fk-tv-voice", on ? "1" : "0"); } catch (e2) { /* private mode */ } if (on) tvSpeak("The announcer is on."); else try { speechSynthesis.cancel(); } catch (e2) { /* no speech */ } render(); }
          else if (a === "shot") { const oc = F.onClock(d, n); if (oc) { d.shot = d.shot && d.shot.k === oc.index ? null : { k: oc.index, at: n, sec: 60 }; save(); render(); toast(d.shot ? `${team(oc.team).name} has 60 seconds. Nothing is picked for them when it runs out.` : "Shot clock off."); } }
          else if (a === "pause") act(() => F.pause(d, n, !d.paused));
          else if (a === "undo") act(() => F.undo(d, ctx, n));
          else if (a === "pass") act(() => F.pass(d, ctx, me(), n));
          else if (a === "bid") {
            if (!d.auction.lot || d.auction.lot.pid !== b.dataset.lot) { toast("That nomination ended. Review the new player before bidding.", true); render(); return; }
            const inp = $("#fk-bid", el); if (!inp || !inp.reportValidity()) return;
            act(() => F.bid(d, ctx, me(), +inp.value, n));
          }
          else if (a === "test-sound") { alerts.test().then(ok => toast(ok ? (alerts.on() ? "Test sound played. Leave this tab open for your turn alert." : "Sound is off. Turn sound on to hear alerts.") : "Sound is blocked. Check your browser’s sound settings.", !ok)); }
          else if (a === "trade") openTrade();
          else if (a === "recapimg") recapImages();
          else if (a === "cheat") cheatSheet();
          else if (a === "recap") { const txt = recapText(); (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => toast("Recap copied. Paste it in your group chat."), () => dialog(`<h3>Draft recap</h3><textarea rows="14" style="width:100%;font:inherit;font-size:13px" readonly>${esc(txt)}</textarea><div class="acts"><button type="button" class="btn" data-close>Close</button></div>`)); }
          else if (a === "alerts") { const v = !alerts.on(); alerts.set(v).then(() => { toast(v ? (typeof Notification !== "undefined" && Notification.permission === "denied" ? "Alerts on. Your browser blocks notifications, so you'll get the chime and tab only." : "Alerts on: a chime, and a notification when this tab is in the background.") : "Alerts off."); render(); }); }
          else if (a === "heistgo") {
            const sel = hsel();
            if (!opts.heist) { if (act(() => F.heistMove(d, ctx, me(), sel, n))) toast("Locked in."); }
            else if (!ui.hzBusy) {
              // a shared league: the moves go to the server sealed, and the league only learns that you're in
              const c = F.heistCheck(d, ctx, me(), sel);
              if (!c.ok) toast(c.why, true);
              else {
                ui.hzBusy = true; b.disabled = true;
                opts.heist.lock(c.move).then((r) => {
                  if (r && r.ok) { ui.hzMine = c.move; d.heist.moves[me()] = { sealed: true, at: n }; toast("Locked in. Your moves stay hidden until the reveal."); }
                  else toast((r && r.error) || "Couldn't lock in. Try again.", true);
                }, (e) => toast(`Couldn't lock in: ${e.message}`, true)).then(() => { ui.hzBusy = false; render(); });
              }
            }
          }
          else if (a === "respin") act(() => { const r = F.respin(d, ctx, me(), n); if (r.ok) toast(`The wheel lands on ${teamFull(r.team)}.`); return r; });
          else if (a === "rlall") { ui.rlAll = !ui.rlAll; render(); }
          else if (a === "sview") { setView(sport, b.dataset.v); render(); }
          else if (a === "sortdir") { ui.sort = { k: ui.sort.k, dir: -ui.sort.dir }; render(); }
          else if (a === "projsort") { ui.projSort = b.dataset.k || null; render(); }
          else if (a === "fitall") { ui.fitAll = !ui.fitAll; render(); }
          else if (a === "capshow") { ui.capShow = ui.capShow == null ? !!opts.capHide : !ui.capShow; render(); }
          else if (a === "rip") {
            const q = F.packAt(d, F.packTurnNow(d)).q;
            (ui.opened = ui.opened || {})[q] = true; try { sessionStorage.setItem(packKey(q), "1"); } catch (e) { /* private mode */ }
            ui.rip = { q, at: Date.now() }; render();
          }
          else if (a === "sim") simAhead();
          else if (a === "botspeed") {
            const i = BOT_SPEEDS.findIndex((x) => x[2] === D().botDelay), nx = BOT_SPEEDS[(Math.max(0, i) + 1) % BOT_SPEEDS.length];
            D().botDelay = nx[2]; botSpeed.set(nx[0]); save(); render(); toast(`Bots pick ${nx[1].toLowerCase()} now.`);
          }
          else if (a === "auto") { const t = team(me()); t.auto = !t.auto; if (t.auto) toast("Autodraft is on: the bot picks for you."); save(); render(); }
        }
        return;
      }
      const pl = e.target.closest("[data-player]");
      if (pl && pl.dataset.player) { e.preventDefault(); openCard(pl.dataset.player); }
    });
    el.addEventListener("keydown", (e) => {
      if (e.target.id === "fk-bid" && e.key === "Enter") { e.preventDefault(); $("[data-act=bid]", el).click(); }
    });
    el.addEventListener("input", (e) => {
      // wait for a pause in typing, then redraw the list only
      if (e.target.id === "fk-q") { ui.f.q = e.target.value; clearTimeout(ui.qT); ui.qT = setTimeout(renderLeft, 140); }
      if (e.target.id === "fk-bid") { ui.bidAmt = +e.target.value; const bv = $("#fk-bidv", el); if (bv) bv.textContent = money(ui.bidAmt || 0); }
      if (e.target.id === "fk-rchat") ui.chatDraft = e.target.value;
    });
    el.addEventListener("keydown", (e) => {
      if (e.target.id === "fk-rchat" && e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit(); }
    });
    el.addEventListener("submit", async (e) => {
      if (e.target.id !== "fk-rchatf" || !opts.chat) return;
      e.preventDefault();
      const body = (ui.chatDraft || "").trim();
      if (!body || ui.sending) return;
      ui.sending = true;
      const r = await opts.chat.send(body).catch((err) => ({ error: err.message }));
      ui.sending = false;
      if (r && r.error) { toast(r.error, true); return; }
      ui.chatDraft = ""; ui.chatN = -1; render();
      const box = $("#fk-rchat", el); if (box) box.focus();
    });
    el.addEventListener("change", (e) => {
      if (e.target.id === "fk-show") { ui.show = e.target.value; renderLeft(); }
      if (e.target.id === "fk-psort") { const k = e.target.value, c = poolColumns(sport, { scoring: D().scoring, salary: !!D().hardCap, value: opts.value === true }).find((x) => x.k === k); ui.sort = { k, dir: c && c.asc ? 1 : -1 }; render(); return; }
      if (e.target.id === "fk-statv" || e.target.id === "fk-statv2") { const v = e.target.value; if (v === "adv") { setView(sport, "stats"); setStatSet(sport, "adv"); } else { setView(sport, v); if (e.target.id === "fk-statv" && hasAdv(sport)) setStatSet(sport, "std"); } render(); }
      if (e.target.id === "fk-statset") { setStatSet(sport, e.target.value); render(); }
      if (e.target.id === "fk-tvvoice") {
        const v = e.target.value;
        try { localStorage.setItem("fk-tv-voice", v === "off" ? "0" : "1"); localStorage.setItem("fk-tv-voice-name", v === "off" ? tvVoiceName() : v); } catch (e2) { /* private mode */ }
        tvVoiceCache = null;
        if (v === "off") { try { speechSynthesis.cancel(); } catch (e2) { /* no speech */ } } else tvSpeak("The announcer is ready.");
        render();
      }
      if (e.target.id === "fk-view") { ui.view = +e.target.value; render(); }
    });

    // The clock: redraw the timer; when this page drives the draft, bots and expired clocks move it.
    let lastSig = "";
    const sig = () => { const d = D(); return [d.phase, d.paused, F.made(d).length, d.auction && d.auction.lot ? d.auction.lot.bid + ":" + d.auction.lot.team + ":" + (d.auction.lot.passed || []).length : d.auction && d.auction.wave ? `w${d.auction.wave.n}:${d.auction.wave.sold || 0}:${d.auction.ordv || 0}:${now() >= d.auction.wave.at ? 1 : 0}` : "", (d.trades || []).map((T) => T.status[0]).join(""), d.trivia ? `${d.trivia.cur ? d.trivia.cur.k : ""}:${(d.trivia.log || []).length}:${d.order.join("")}` : ""].join("|"); };
    let seenOffers = new Set((D().trades || []).map((T) => T.id)), seenDone = new Set((D().trades || []).filter((T) => T.status === "accepted").map((T) => T.id)), ready = true;
    let seenSteals = (D().log || []).filter((x) => x.kind === "steal").length;
    // a trivia draft: say it when a team misses its question (your own wrong answers are told when you answer)
    let seenMiss = ((D().trivia && D().trivia.log) || []).length;
    const newMisses = () => {
      const log = (D().trivia && D().trivia.log) || [];
      for (const x of log.slice(seenMiss)) {
        if (x.ok) continue;
        if (x.team === me()) { if (x.got == null) toast("Time's up. Your pick moves to the end of the round.", true); continue; }
        toast(`${team(x.team).name} missed ${x.got == null && !x.bot ? "the clock on " : ""}their question. That pick moves to the end of the round.`);
      }
      seenMiss = log.length;
    };
    const newSteals = () => {
      const st = (D().log || []).filter((x) => x.kind === "steal");
      for (const x of st.slice(seenSteals)) {
        const p = ctx.byId[x.pid];
        if (x.team === me()) continue;
        toast(x.from === me() ? `${team(x.team).name} stole ${p ? p.n : "a player"} from you. Pick again now.` : `${team(x.team).abbr} stole ${p ? p.n : "a player"} from ${team(x.from).abbr}.`, x.from === me());
      }
      seenSteals = st.length;
    };
    // An offer to you opens right away, over whatever you're doing (or as soon as the dialog you have open closes).
    // If the draft is holding for it, it says so and how long the hold lasts.
    const newOffers = () => {
      const d = D();
      // everyone in the room hears about a trade that went through
      for (const T of d.trades || []) {
        if (T.status !== "accepted" || seenDone.has(T.id)) continue;
        seenDone.add(T.id);
        if (ready && T.from !== me() && T.to !== me()) toast(`${team(T.from).name} and ${team(T.to).name} made a trade. See Trades.`);
      }
      ready = true;
      for (const T of d.trades || []) {
        if (seenOffers.has(T.id)) continue;
        if (T.status !== "pending" || T.to !== me() || T.from === me()) { seenOffers.add(T.id); continue; }
        seenOffers.add(T.id);
        ui.offer = T.id;
        // the offer card at the top of the room is the notice; a toast too would sit over the list on a phone
        if (dialogOpen()) toast(`${team(T.from).name} sent you a trade offer.`);
        // the clock chime, a flashing tab title and a desktop notification if they're on: an offer has a timer too
        alerts.chime("clock");
        alerts.flash("Trade offer");
        alerts.notify("Trade offer", `${team(T.from).name} sent you a trade offer.`);
        return;
      }
    };
    // an offer for you: a strip across the room, not a pop-up over your pick; Review opens the full offer
    function offerStrip() {
      const d = D(), T = ui.offer != null && (d.trades || []).find((x) => x.id === ui.offer && x.status === "pending" && x.to === me());
      if (!T) return "";
      const name = (id) => (F.isPickId(id) ? `pick ${plab(F.pickIdx(id))}` : (ctx.byId[id] || {}).n || "a player");
      const list = (ids) => ids.map(name).join(" and ");
      const held = d.hold && d.hold.trade === T.id;
      // a phone gets one line (who, and how long the draft waits); Review opens the whole deal
      const secs = held ? Math.max(1, Math.round(F.holdLeft(d, now()) / 1000)) : 0;
      return `<div class="dr-offer" role="status"><span class="grow"><span class="hide-m"><b>${esc(team(T.from).name)} offers ${esc(list(T.give))}</b> <span class="ps">for ${esc(list(T.get))}${held ? `. The draft waits up to ${secs} seconds while you decide.` : "."}</span></span><span class="show-m of-m"><b>Offer: ${esc(team(T.from).name)}</b>${held ? `<span class="ps">Draft waits ${secs}s</span>` : ""}</span></span>
        <button type="button" class="btn sm go" data-offer-view="${T.id}">Review</button><button type="button" class="btn sm" data-tr-no="${T.id}">Decline</button><button type="button" class="btn sm ghost" data-offer-hide title="Hide this offer for now" aria-label="Hide this offer for now"><span class="hide-m">Later</span><span class="show-m" aria-hidden="true">✕</span></button></div>`;
    }
    function offerDialog(T) {
      const d = D(), held = d.hold && d.hold.trade === T.id;
      const Dl = dialog(`<h3>${esc(team(T.from).name)} sent you a trade offer</h3>
        <p class="ps" style="margin:0 0 10px">${held ? `The draft is stopped while you decide: ${Math.max(1, Math.round(F.holdLeft(d, now()) / 1000))} seconds at most, then it goes on and the offer stays open.` : "The draft keeps going while you decide. The offer stays open until a pick in it is made."}</p>
        ${tradeCard(sport, roomTradeVM(T, ""))}
        <div class="acts"><button type="button" class="btn" data-od="later">Decide later</button><button type="button" class="btn" data-od="counter">Counter</button><button type="button" class="btn warn" data-od="no">Decline</button><button type="button" class="btn go" data-od="yes">Accept</button></div>`, null, { wide: true, dark: true });
      Dl.addEventListener("click", (e) => {
        const b = e.target.closest("[data-od]"); if (!b) return;
        const k = b.dataset.od;
        Dl.close();
        if (k === "yes") { if (act(() => F.respond(D(), ctx, T.id, me(), true, now()))) toast("Trade accepted."); }
        else if (k === "no") { if (act(() => F.respond(D(), ctx, T.id, me(), false, now()))) toast("Offer declined."); }
        else if (k === "counter") { act(() => F.respond(D(), ctx, T.id, me(), false, now())); openTrade(T.from, { give: T.get.slice(), get: T.give.slice() }); }
        else { ui.right = "trades"; render(); }
      });
    }
    // Esc leaves TV mode (in full screen the browser's own Esc comes first and leaves full screen)
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && ui.tv && !document.fullscreenElement && !dialogOpen()) tvMode(false); });
    // leaving full screen (the browser's Esc) leaves TV mode too, when TV mode is what went full screen
    document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && ui.tv && ui.tvFs) tvMode(false); });
    timer = setInterval(() => {
      // a paused or finished draft has no clock to run; check for changes from elsewhere once a second
      if (opts.drive && D().phase === "heist") {
        // sealed moves: once the heist is due, open them on the server, then settle it
        if (F.heistSealed(D()) && F.heistDue(D(), now())) {
          if (opts.heist && !ui.hzOpening && Date.now() - (ui.hzTried || 0) > 2000) {
            ui.hzOpening = true; ui.hzTried = Date.now();
            opts.heist.get().then((r) => {
              if (r && r.open && D().phase === "heist" && F.heistUnseal(D(), ctx, r.open) && F.heistTick(D(), ctx, now())) { save(); render(); }
            }, () => {}).then(() => { ui.hzOpening = false; });
          }
          drawTimer(); return;
        }
        if (F.heistTick(D(), ctx, now())) { save(); render(); } else drawTimer();
        return;
      }
      // a draft set for a time starts on its own (the server's clock does it too, if nobody's here)
      if (opts.drive && D().phase === "setup" && D().startAt && now() >= D().startAt) { if (F.start(D(), now(), ctx).ok) { save(); render(); } return; }
      const idle = D().phase !== "live" || (D().paused && !D().hold);
      if (idle && (ui.idleN = (ui.idleN || 0) + 1) % 4) { if (D().phase === "setup" && D().startAt) drawStart(); return; }
      if (opts.drive && D().phase === "live" && F.offerHold(D(), now())) save();
      if (opts.drive && D().phase === "live" && !D().paused) {
        const before = F.made(D()).length;
        const moved = F.tick(D(), ctx, now(), 3);
        if (moved) {
          save();
          const mineAuto = F.made(D()).slice(before).find((pk) => pk.team === me() && pk.auto);
          if (mineAuto && dialogOpen()) { const dl = $("#fk-dlg"); if (dl) dl.close(); }
          if (mineAuto) { const p = ctx.byId[mineAuto.pid], on = me() != null && team(me()).auto; toast(on ? (p ? `Autodraft took ${p.n}.` : "Autodraft made your pick.") : p ? `Time ran out. You took ${p.n}.` : "Time ran out on your pick.", !on); }
        }
      }
      const s = sig();
      if (s !== lastSig) { newOffers(); newSteals(); newMisses(); }
      if (s !== lastSig) { lastSig = s; if (!dialogOpen()) render(); else drawTimer(); } else drawTimer();
    }, 250);

    document.body.classList.add("fk-room");
    // Back from another tab or app while a draft with other people ran on: one line on what you missed. (A solo mock
    // pauses when you leave, so it has nothing to report.)
    let awayAt = null;
    const onVis = () => {
      const made = F.made(D());
      if (document.hidden) { awayAt = made.length; return; }
      if (awayAt == null) return;
      const n = made.length - awayAt; awayAt = null;
      if (n < 1) return;
      const pk = made[made.length - 1], p = pk && ctx.byId[pk.pid], t = pk && team(pk.team);
      toast(`While you were away: ${n} pick${n === 1 ? "" : "s"}${p && t ? `. Latest: ${p.n} to ${isMe(t) ? "you" : t.name}` : ""}.`);
    };
    document.addEventListener("visibilitychange", onVis);
    render();
    lastSig = sig();
    // your board from your account (another device's edits), for the Mine column
    myBoard.sync(sport.key).then((ch) => { if (ch && !dialogOpen()) render(); });
    return { render, stop: () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVis); document.body.classList.remove("fk-room"); }, get ctx() { return ctx; }, refresh: () => { refresh(); render(); }, ui };
  }

  /* ---------- lineup builder ---------- */
  // Used by Draft Lab's setup and the start-a-league form: preset buttons (data-preset) and a counter for every slot
  // (data-lb, data-d). lineupStep(sport, lineup, button) is the lineup after a press.
  // Common lineups for each sport, then a counter for every slot.
  const PRESETS = {
    nhl: [["Standard", "C C LW LW RW RW D D D D G G"], ["Flexible forwards", "F F F F F F D D D D G G"], ["Shallow", "C LW RW D D G UTIL UTIL"], ["Deep", "C C LW LW RW RW F F D D D D G G UTIL"]],
    nba: [["Standard", "PG SG G SF PF F C UTIL UTIL UTIL"], ["Two centers", "PG SG G SF PF F C C UTIL UTIL"], ["Shallow", "PG SG SF PF C UTIL UTIL"], ["Deep", "PG SG G SF PF F C C UTIL UTIL UTIL UTIL"]],
    nfl: [["Standard", "QB RB RB WR WR WR TE FLEX K DEF"], ["IDP", "QB RB RB WR WR WR TE FLEX K DEF DL DL LB LB DB DB IDP"], ["Superflex", "QB RB RB WR WR WR TE FLEX SFLEX K DEF"], ["2 QB", "QB QB RB RB WR WR WR TE FLEX K DEF"], ["2 WR", "QB RB RB WR WR TE FLEX K DEF"], ["No kicker", "QB RB RB WR WR WR TE FLEX FLEX DEF"]],
    mlb: [["Standard", "C 1B 2B 3B SS OF OF OF UTIL UTIL SP SP RP RP P P P P"], ["Corner and middle", "C 1B 2B 3B SS MI CI OF OF OF OF OF UTIL P P P P P P P P P"], ["Shallow", "C 1B 2B 3B SS OF OF OF UTIL SP SP SP RP RP"]],
  };
  const SLOT_NAMES = { G: "Guard", F: "Forward", UTIL: "Utility", FLEX: "Flex", SFLEX: "Superflex", IDP: "Defensive flex", MI: "Middle infield", CI: "Corner infield", P: "Pitcher" };
  const POS_NAMES = {
    nhl: { C: "Center", LW: "Left wing", RW: "Right wing", D: "Defenseman", G: "Goalie", W: "Wing" },
    nba: { PG: "Point guard", SG: "Shooting guard", SF: "Small forward", PF: "Power forward", C: "Center" },
    nfl: { QB: "Quarterback", RB: "Running back", WR: "Wide receiver", TE: "Tight end", K: "Kicker", DEF: "Team defense", DL: "Defensive lineman", LB: "Linebacker", DB: "Defensive back" },
    mlb: { C: "Catcher", "1B": "First base", "2B": "Second base", "3B": "Third base", SS: "Shortstop", OF: "Outfield", SP: "Starting pitcher", RP: "Relief pitcher" },
  };
  const slotDesc = (sport, k) => { const v = sport.slots[k]; if (v !== "*" && v.length === 1 && (!SLOT_NAMES[k] || sport.key === "nhl")) return (POS_NAMES[sport.key] || {})[k] || k; return `${(POS_NAMES[sport.key] || {})[k] || SLOT_NAMES[k] || k}: ${v === "*" ? "any player" : v.join(", ")}`; };
  function lineupBuilder(sport, lineup) {
    const keys = Object.keys(sport.slots).filter((k) => k !== "BN");
    const count = (k) => lineup.filter((x) => x === k).length;
    const cur = lineup.join(" ");
    return `<div class="chips presets" role="group" aria-label="Lineup presets">${(PRESETS[sport.key] || []).map(([n, l]) => `<button type="button" data-preset="${esc(l)}" aria-pressed="${l === cur}">${esc(n)}</button>`).join("")}</div>
      <div class="lb">${keys.map((k) => `<div class="lb-r${count(k) ? " on" : ""}"><span class="pp c${(sport.colors[(sport.slots[k] === "*" ? [] : sport.slots[k])[0]] || 6)}">${esc(k)}</span><span class="ps">${esc(slotDesc(sport, k))}</span>
        <span class="lb-n"><button type="button" class="btn icon" data-lb="${esc(k)}" data-d="-1" aria-label="One fewer ${esc(k)}"${count(k) ? "" : " disabled"}>&minus;</button><b>${count(k)}</b><button type="button" class="btn icon" data-lb="${esc(k)}" data-d="1" aria-label="One more ${esc(k)}"${count(k) >= 9 || lineup.length >= 25 ? " disabled" : ""}>+</button></span></div>`).join("")}</div>
      <div class="slots" id="slotprev">${lineup.map((x) => `<span class="pp c${(sport.colors[(sport.slots[x] === "*" ? [] : sport.slots[x])[0]] || 6)}">${esc(x)}</span>`).join("")}<span class="ps" style="margin-left:6px">${lineup.length} starters</span></div>
      <input type="hidden" name="lineup" value="${esc(cur)}">`;
  }
  // Slots kept in the sport's own order, so a lineup always reads QB, RB, WR...
  const orderLineup = (sport, list) => { const keys = Object.keys(sport.slots); return list.slice().sort((a, b) => keys.indexOf(a) - keys.indexOf(b)); };
  function lineupStep(sport, cur, btn) {
    if (btn.dataset.preset) return btn.dataset.preset.split(" ");
    if (+btn.dataset.d > 0) return orderLineup(sport, cur.concat(btn.dataset.lb));
    const i = cur.lastIndexOf(btn.dataset.lb);
    return i >= 0 ? cur.filter((_, j) => j !== i) : cur;
  }
  // Strips that scroll sideways (tabs, chips, the pick ticker, boards, wide tables): fade the edge with more to see,
  // and bring the current tab or chip into view when it's off the edge. Runs after every redraw.
  const STRIPS = ".fk-nav nav,.fk-subs .wrap,.chips,.ticker,.budgets,.seg,.board,.table-wrap,.scoreboard:not(.list)";
  function hintStrips() {
    for (const el of document.querySelectorAll(STRIPS)) {
      const over = el.scrollWidth > el.clientWidth + 2;
      if (over && !el.dataset.hint) {
        el.dataset.hint = "1";
        el.addEventListener("scroll", () => fadeOf(el), { passive: true });
        const cur = !el.classList.contains("ticker") && el.querySelector('[aria-current="page"],[aria-pressed="true"]');
        if (cur) { const r = cur.getBoundingClientRect(), b = el.getBoundingClientRect(); if (r.left < b.left || r.right > b.right) el.scrollLeft += r.left - b.left - (b.width - r.width) / 2; }
      }
      fadeOf(el, over);
    }
  }
  function fadeOf(el, over = el.scrollWidth > el.clientWidth + 2) {
    el.classList.toggle("fade-l", over && el.scrollLeft > 2);
    el.classList.toggle("fade-r", over && el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }
  if (typeof document !== "undefined" && typeof MutationObserver !== "undefined") {
    let raf = 0;
    const kick = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (window.document) hintStrips(); }); };
    const start = () => { new MutationObserver(kick).observe(document.body, { childList: true, subtree: true }); window.addEventListener("resize", kick); kick(); };
    if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
  }
  FK.ui = { nextGames, fillNext, leagueBrand, leagueCrest, brandC, statSwitch, setView, setSwitch, setStatSet, statSet, sampleOf, prevStat, hasPrev, pushBox, botSpeed, startIn, faceAv, squarePhoto, profileDialog, statColumns, LINEUP_PRESETS: PRESETS, lineupBuilder, orderLineup, lineupStep, slotDesc, esc, $, $$, store, toast, dialog, dialogOpen, focusKey, refocus, keyboardPlayers, confirm, theme, fmtLeft, money, ord, last, initials, ago,
    teamAv, SHAPES, GLYPHS, logoSvg, glyphOf, shapeOf, playerAv, pname, fitLines, teamName, posChip, posChips, colorOf, injTag,
    proTeam, shell, switcher, route, table, sortRows, nextSort, poolColumns, posFilter, search, passes, groupOf, statCell, label, isPoints,
    groupLabel, playerGroup, slotGroup, contractPanel, capMoney, playerCard, trackColumns, scoreboard, versus, vsTable, standingsTable, feed, txLine, tradeCard, tradeWindow, room, board: myBoard, viewSelect, setView, initView, hasProj, lineOf };
})(this);
