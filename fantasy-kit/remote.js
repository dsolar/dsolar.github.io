/* The phone remote (fantasy/remote/?id=<league>&t=<team>&k=<code>): one team's picks at a draft in one room.
   The commissioner hands each team a QR code (live.js remoteCodes). Scanning it opens this page, no sign-in needed:
   who's on the clock and how long is left, the best players still there, and a Draft button when it's this team's
   turn. A pick goes to the server (fk_remote_pick); the commissioner's draft room takes it, checks it, makes it and
   saves, and this page sees it land on the board. */
(function () {
  "use strict";
  const { sports: S, value: V, draft: F, ui: U, cloud: C } = window.FK;
  const { esc, $ } = U;
  const q = new URLSearchParams(location.search);
  const id = q.get("id"), team = Number(q.get("t")), code = q.get("k") || "";
  const app = $("#app");
  let D = null, info = null, version = null, sport = null, players = null, ctx = null;
  let filt = { q: "", pos: "" }, sending = null, last = null, sheet = null, rt = null;
  const now = () => C.now();
  const fail = (msg) => { app.innerHTML = `<div class="rm-load"><b>${esc(msg)}</b><span>This page opens from the pick link the commissioner sends. Ask for a fresh one.</span><a class="rm-home" href="/fantasy/">Go to Draft Lab</a></div>`; };
  const getJSON = (u) => fetch(u).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Couldn't load ${u}`))));
  const slot = (k) => { const si = F.slotInfo(D, k); return si.inRound ? `${si.round}.${si.inRound}` : `Round ${si.round}`; };
  const buzz = (ms) => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) { /* no vibration */ } };

  async function boot() {
    if (!id || !Number.isInteger(team) || !code) return fail("This pick code is missing a piece.");
    const chk = await C.rpc("fk_remote_check", { p_id: id, p_team: team, p_token: code }).catch((e) => ({ error: e.message }));
    if (!chk || chk.error) return fail((chk && chk.error) || "Couldn't reach the draft.");
    last = chk.last;
    const v = await C.rpc("fk_view", { p_id: id, p_since: null }).catch((e) => ({ error: e.message }));
    if (!v || v.error) return fail((v && v.error) || "Couldn't reach the draft.");
    take(v);
    if (!D.teams[team]) return fail("That team isn't in this league anymore.");
    if (D.type === "auction") return fail("Phone picks work in snake and linear drafts. This one's an auction.");
    const k = info.sport;
    let data = await getJSON(`data/${k}.json`);
    const projKey = S.PROJ_SPORTS && S.PROJ_SPORTS.has(k) ? (D.season && D.season.proj) || null : null;
    if (projKey && projKey !== "auto") { const pf = await getJSON(`data/projections-${k}.json`).catch(() => null); data = S.withProjection(data, pf, projKey); }
    sport = S.withScoring(S.attach(Object.assign({}, S[k]), data), D.scoringSpec);
    players = data.players.filter((p) => S.inPool(D, p)).map((p) => Object.assign({}, p));
    { const hide = new Set(D.hidePlayers || []); if (hide.size) players = players.filter((p) => !hide.has(p.id)); }
    S.withExtras(players, { extraPlayers: D.extraPlayers });
    V.evaluate(sport, players, { teams: D.teams.length, lineup: D.lineup, bench: D.bench, scoring: D.scoring, budget: 200, week: S.weekFor ? S.weekFor(D, sport) : undefined, dynasty: !!(D.season && D.season.dynasty) });
    document.title = `${D.teams[team].name} | Draft Lab`;
    rebuild(); render();
    setInterval(() => { tick(); }, 1000);
    poll();
    if (C.listen) rt = C.listen(`fk:${id}`, (ev, x) => {
      if (ev === "save" && (x.v == null || x.v > version)) pull();
      else if (ev === "remote-done" && x.team === team) check();
    });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) pull(); });
  }
  function take(v) {
    info = { sport: v.sport, name: v.name, seats: v.seats || {} };
    version = v.version;
    if ("draft" in v) D = v.draft;
  }
  const rebuild = () => { ctx = F.context(D, players, sport, {}); };
  // this team's picks on the board, to spot one the clock made for it
  const myPicks = () => new Set((D && D.board || []).filter((x) => x && x.team === team && x.pid).map((x) => x.pid));
  async function pull() {
    const v = await C.rpc("fk_view", { p_id: id, p_since: version }).catch(() => null);
    if (!v || v.error) return;
    const had = "draft" in v, before = myPicks();
    take(v);
    if (had) {
      rebuild(); landed();
      // time ran out and the clock drafted for this team: say so, rather than leaving "already taken" on screen
      const auto = [...myPicks()].filter((pid) => !before.has(pid) && !(sending && sending.pid === pid));
      auto.forEach((pid) => { const p = ctx.byId[pid]; U.toast(`Time ran out, so ${p ? p.n : "a player"} was picked for you.`); buzz([60, 40, 60]); });
      // the player open in the sheet just went to someone: close it
      if (sheet && ctx.own[sheet] != null) sheet = null;
      render();
    }
  }
  function poll() { setTimeout(async () => { await pull(); if (sending) await check(); poll(); }, document.hidden ? 15000 : rt && rt.live() ? 8000 : 2500); }
  // what happened to the pick we sent
  async function check() {
    const r = await C.rpc("fk_remote_check", { p_id: id, p_team: team, p_token: code }).catch(() => null);
    if (!r) return;
    if (r.error) { fail(r.error); return; }
    last = r.last;
    if (sending && last && last.id === sending.id && last.status !== "pending") {
      if (last.status === "failed") { U.toast(last.why || "That pick didn't go through.", true); sending = null; render(); }
      else if (last.status === "done") pull();
      else if (last.status === "replaced") { sending = null; render(); }
    }
  }
  // our pick on the board: the moment it lands
  function landed() {
    if (!sending) return;
    const pk = (D.board || []).find((x) => x && x.pid === sending.pid);
    if (pk) { const p = ctx.byId[sending.pid]; U.toast(`You drafted ${p ? p.n : "him"}.`); buzz([60, 40, 120]); sending = null; }
  }

  function status() {
    const t = D.teams[team];
    if (D.phase === "setup") return `<section class="rm-st"><small>Before the draft</small><b>Hang tight</b><em>${D.startAt ? `The draft starts ${esc(new Date(D.startAt).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }))}.` : "This page comes alive when the commissioner starts the draft."}</em></section>`;
    if (D.phase === "done") return `<section class="rm-st"><small>Draft complete</small><b>That's a wrap</b><em>Your full team is below.</em></section>`;
    const c = F.onClock(D, now());
    if (!c) return `<section class="rm-st"><small>The draft</small><b>${D.paused ? "Paused" : "Between picks"}</b></section>`;
    const left = c.softLeft != null ? c.softLeft : c.left;
    if (c.team === team) return `<section class="rm-st me${Number.isFinite(left) && left < 10000 ? " hot" : ""}"><small>Pick ${esc(slot(c.index))} · ${esc(t.name)}</small><b>You're on the clock</b>${Number.isFinite(left) ? `<span class="rm-clock" id="rm-clock">${U.fmtLeft(left)}</span>` : ""}<em>${sending ? "Your pick is on its way to the board…" : "Tap a player below to draft him."}</em></section>`;
    const mine = D.order.findIndex((x, k) => k >= c.index && x === team && !D.board[k]);
    const away = mine < 0 ? null : mine - c.index;
    const ot = D.teams[c.team];
    return `<section class="rm-st"><small>On the clock · ${esc(slot(c.index))}</small><b>${esc(ot.name)}</b>${Number.isFinite(left) ? `<span class="rm-clock sm" id="rm-clock">${U.fmtLeft(left)}</span>` : ""}<em>${away == null ? "You're out of picks." : away === 1 ? `<strong>You're up next</strong> (${esc(slot(mine))}).` : `Your next pick: ${esc(slot(mine))}, ${away} picks away.`}</em></section>`;
  }
  function positions() {
    const all = new Set();
    for (const p of ctx.available.slice(0, 400)) for (const x of S.positions(p)) all.add(x);
    const order = (sport.positions || []).filter((x) => all.has(x));
    return order.length ? order : [...all].slice(0, 10);
  }
  function list() {
    const qq = filt.q.trim().toLowerCase();
    const rows = ctx.available.filter((p) => (!filt.pos || S.positions(p).includes(filt.pos)) && (!qq || p.n.toLowerCase().includes(qq))).slice(0, 80);
    if (!rows.length) return `<p class="rm-empty">No one left who matches.</p>`;
    return `<ol class="rm-list">${rows.map((p) => `<li><button type="button" data-p="${esc(p.id)}">${U.playerAv(sport, p, "sm")}<span class="rm-n"><b>${esc(p.n)}</b><em>${esc(S.positions(p).join(", "))}${p.t && p.t !== "FA" ? ` · ${esc(p.t)}` : ""}${p.prank ? ` · ${esc(p.prank)}` : ""}</em></span><span class="rm-r">${p.rank ? `#${p.rank}` : ""}</span></button></li>`).join("")}</ol>`;
  }
  function roster() {
    const ps = (F.rosters(D)[team] || []).map((pid) => ctx.byId[pid]).filter(Boolean);
    if (!ps.length) return "";
    const kept = new Set((D.board || []).filter((x) => x && x.keeper && x.team === team).map((x) => x.pid));
    return `<details class="rm-ros"${D.phase === "done" ? " open" : ""}><summary>Your team <span>${ps.length}</span></summary><ul>${ps.map((p) => `<li>${U.playerAv(sport, p, "sm")}<b>${esc(p.n)}</b><em>${esc(S.positions(p)[0] || "")}${kept.has(p.id) ? " · kept" : ""}</em></li>`).join("")}</ul></details>`;
  }
  function render() {
    if (!D || !ctx) return;
    const t = D.teams[team], fq = document.activeElement && document.activeElement.id === "rm-q";
    const pos = positions();
    app.innerHTML = `<header class="rm-top" style="--tc:var(--t${(t.color || 0) % 12})">${U.teamAv(t, "md")}<div><b>${esc(t.name)}</b><small>${esc(info.name || D.name || "Draft")}${t.owner ? ` · ${esc(t.owner)}` : ""}</small></div></header>
      <div id="rm-st">${status()}</div>
      ${D.phase === "done" ? "" : `<div class="rm-f"><input id="rm-q" type="search" placeholder="Find a player" value="${esc(filt.q)}" autocomplete="off" enterkeyhint="search"><div class="rm-chips"><button type="button" data-pos="" class="${filt.pos ? "" : "on"}">All</button>${pos.map((x) => `<button type="button" data-pos="${esc(x)}" class="${filt.pos === x ? "on" : ""}">${esc(x)}</button>`).join("")}</div></div>
      <div id="rm-list">${list()}</div>`}
      ${roster()}
      ${sheet ? sheetHtml() : ""}`;
    if (fq) { const i = $("#rm-q"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
  }
  function tick() {
    if (!D || D.phase !== "live") return;
    const el = $("#rm-st"); if (!el) return;
    const before = el.querySelector(".rm-st") && el.querySelector(".rm-st").className;
    el.innerHTML = status();
    const after = el.querySelector(".rm-st") && el.querySelector(".rm-st").className;
    if (before !== after && /\bme\b/.test(after || "") && !/\bme\b/.test(before || "")) buzz([200, 100, 200]);
  }
  function sheetHtml() {
    const p = ctx.byId[sheet]; if (!p) return "";
    const c = F.onClock(D, now()), mine = !!c && c.team === team, can = mine ? F.canAdd(D, ctx, team, p) : { ok: false };
    return `<div class="rm-sheet" role="dialog" aria-label="Draft ${esc(p.n)}"><div class="rm-sh">${U.playerAv(sport, p, "lg")}<div><b>${esc(p.n)}</b><em>${esc(S.positions(p).join(", "))}${p.t && p.t !== "FA" ? ` · ${esc(p.t)}` : ""}${p.rank ? ` · ranked #${p.rank}` : ""}</em></div></div>
      ${mine ? (can.ok ? `<button type="button" class="btn go rm-go" data-draft="${esc(p.id)}">Draft ${esc(p.n.split(" ").slice(-1)[0])}</button>` : `<p class="rm-why">${esc(can.why || "He doesn't fit your roster.")}</p>`) : `<p class="rm-why">You can draft when you're on the clock.</p>`}
      <button type="button" class="btn ghost" data-close>Cancel</button></div>`;
  }
  async function draft(pid) {
    const c = F.onClock(D, now());
    if (!c || c.team !== team) { U.toast("It isn't your pick right now.", true); return; }
    sheet = null; render();
    const r = await C.rpc("fk_remote_pick", { p_id: id, p_team: team, p_token: code, p_pid: pid, p_k: c.index }).catch((e) => ({ error: e.message }));
    if (!r || r.error) { U.toast((r && r.error) || "Couldn't send the pick.", true); return; }
    sending = { id: r.id, pid };
    buzz(40); tick();
    setTimeout(() => { if (sending && sending.id === r.id) check(); }, 1500);
  }

  app.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.p) { sheet = b.dataset.p; render(); }
    else if (b.hasAttribute("data-close")) { sheet = null; render(); }
    else if (b.dataset.draft) draft(b.dataset.draft);
    else if (b.dataset.pos != null) { filt.pos = b.dataset.pos; render(); }
  });
  app.addEventListener("input", (e) => { if (e.target.id === "rm-q") { filt.q = e.target.value; const l = $("#rm-list"); if (l) l.innerHTML = list(); } });

  boot().catch((e) => fail(e.message || "Something went wrong."));
})();
