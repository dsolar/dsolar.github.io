/* Opening Weekend (/pools/seed-line-draft/): the screens for the Seed Line Draft, the morning player drafts and Chaos
   Bingo, inside the Pools page. pools.js calls FK.seedline(ctx) once with its helpers and gets back the tabs, each
   tab's body, the owner's settings, the TV view and the live wiring. The rules are seedline-core.js (FK.slCore); every
   change goes through one server function, mm_sl (tools/fantasykit_pools_seedline.sql), which nudges everyone in the
   pool on mm:<pool> ("sl") so the draft rooms move together. A TV in the room opens the pool with ?tv=1. */
(function () {
  "use strict";
  window.FK = window.FK || {};
  window.FK.seedline = function (ctx) {
    const { C, P, st, esc, logo, name, team, seedTag, who, nameOf, meId, tipTime, dayName, ET } = ctx;
    const K = window.FK.slCore;
    const ESPN = "https://site.web.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/";
    const SB = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?groups=50&limit=300&dates=";
    const LABEL = { PTS: "pts", REB: "reb", AST: "ast", STL: "stl", BLK: "blk", TO: "tov" };
    const RD = ["", "Round of 64", "Round of 32", "Sweet 16", "Elite Eight", "Final Four", "Title game"];
    const slOf = (b) => K.slOf(b);
    const lotsOf = (b) => P.calLots(b.games || []);
    const lotName = (l) => l.t.map((id) => name(id)).join(" or ");
    const lotLogos = (l, px) => `<span class="sl-logos${l.t.length > 1 ? " pair" : ""}">${l.t.map((id) => logo(id, px)).join("")}</span>`;
    const short = (id) => esc(team(id).ab || team(id).n || "TBD");
    const lotShort = (l) => l.t.length > 1 ? l.t.map(short).join("/") : name(l.t[0]);
    const first = (nm) => String(nm || "").trim().split(/\s+/)[0] || "?";
    const todayET = () => new Date().toLocaleDateString("en-CA", ET);
    const isOwner = (b) => !!b.pool.owner;

    // ---------- the server ----------
    async function call(what, args) {
      const t0 = Date.now(), r = await C.rpc("mm_sl", { p_pool: st.code, p_do: what, p_args: args || {} });
      if (r && r.sl) apply(r, t0);
      if (r && r.error) throw new Error(r.error);
      return r;
    }
    function apply(r) {
      const b = st.board;
      if (!b || !b.ok || !r || !r.sl) return;
      b.pool.extra = Object.assign({}, b.pool.extra, { sl: r.sl });
    }
    async function fetchState() {
      if (!st.code || !st.board || !st.board.ok || st.board.pool.kind !== "seedline" || st.slBusy) return;
      st.slBusy = true;
      try { const r = await C.rpc("mm_sl", { p_pool: st.code, p_do: "state", p_args: {} }); if (r && r.ok) { apply(r); redraw(); } } catch (e) { /* the next poll tries again */ }
      st.slBusy = false;
    }

    // ---------- data: players, box scores and ESPN's scoreboard ----------
    async function loadPlayers() {
      if (st.slPl) return st.slPl;
      try { const j = await fetch("/cbb/data/players.json", { cache: "no-cache" }).then((r) => r.json()); st.slPl = {}; (j.players || []).forEach((p) => { st.slPl[p.id] = p; }); } catch (e) { st.slPl = {}; }
      return st.slPl;
    }
    // every box score of a day that has tipped: { player: { pts, reb, ..., fp } }, kept a minute while the game is on
    async function loadBox(games) {
      st.slBox = st.slBox || {};
      const now = Date.now();
      await Promise.all(games.filter((g) => Date.parse(g.tip) <= now && !String(g.id).startsWith("proj")).map(async (g) => {
        const have = st.slBox[g.id];
        if (have && (have.final || now - have.at < 60e3)) return;
        try {
          const j = await fetch(ESPN + "summary?event=" + encodeURIComponent(g.id)).then((r) => (r.ok ? r.json() : null));
          const lines = {};
          ((j && j.boxscore && j.boxscore.players) || []).forEach((tm) => (tm.statistics || []).forEach((sec) => {
            const names = sec.names || sec.labels || [];
            (sec.athletes || []).forEach((a) => {
              if (!a.athlete || !a.stats || !a.stats.length) return;
              const line = {}; names.forEach((n, i) => { if (LABEL[n]) line[LABEL[n]] = +a.stats[i] || 0; });
              line.fp = P.mmffPoints(line);
              lines[a.athlete.id] = line;
            });
          }));
          st.slBox[g.id] = { at: now, final: !!g.final, lines };
        } catch (e) { /* the day shows what it has */ }
      }));
    }
    const boxLines = (games) => { const o = {}; games.forEach((g) => { const x = (st.slBox || {})[g.id]; if (x) Object.assign(o, x.lines); }); return o; };
    // a morning's lines: the saved final lines (am.lines) over the live box scores
    const amLines = (b, d) => {
      const o = boxLines(d.games), saved = (((slOf(b).am || {})[d.day]) || {}).lines || {};
      Object.keys(saved).forEach((p) => { o[p] = Object.assign({}, saved[p], { fp: K.mmffPts(saved[p]), saved: true }); });
      return o;
    };
    // halftime scores and overtime for a day's games, from ESPN's scoreboard: { gameId: { ot, half: [a, b] } }
    async function loadSb(day, games) {
      st.slSb = st.slSb || {};
      const have = st.slSb[day], now = Date.now(), live = games.some((g) => Date.parse(g.tip) <= now && !g.final);
      if (have && (now - have.at < (live ? 90e3 : 30 * 60e3))) return have.by;
      const by = {};
      try {
        const j = await fetch(SB + day.replace(/-/g, "")).then((r) => (r.ok ? r.json() : null));
        ((j && j.events) || []).forEach((ev) => {
          const c = (ev.competitions || [])[0]; if (!c) return;
          const g = games.find((x) => String(x.id) === String(ev.id)); if (!g) return;
          const sc = {}; (c.competitors || []).forEach((t) => { const ls = t.linescores || []; sc[String(t.id || (t.team && t.team.id))] = ls.length ? +ls[0].value : null; });
          const period = (c.status && c.status.period) || 0;
          by[g.id] = { ot: period > 2, half: period >= 2 && sc[g.a] != null && sc[g.b] != null ? [sc[g.a], sc[g.b]] : null };
        });
      } catch (e) { /* those squares can be tapped instead */ }
      st.slSb[day] = { at: now, by };
      return by;
    }
    // what a tab needs before it draws: called by pools.js after the board loads
    async function load(b) {
      if (!b || !b.ok) return;
      const sl = slOf(b), D = K.days(b.games || []);
      const want = st.tab === "am" || st.tab === "bingo" || st.tab === "standings" || st.tv;
      if (!want) return;
      if (Object.keys(sl.am || {}).length || st.tab === "am") await loadPlayers();
      const now = Date.now(), days = D.filter((d) => (sl.am || {})[d.day] || d.day === pickDay(b, "bingo") || d.day === todayET() || (st.tab === "standings" && d.round <= 2 && d.first <= now));
      await Promise.all(days.map(async (d) => { await loadBox(d.games); if (st.tab === "bingo" || st.tab === "standings" || st.tv) await loadSb(d.day, d.games); }));
      sync(b, days);
    }
    /* Lock in what the page can see: drafted players' final box score lines once their games are over, and the first
       time each card has a line. Any member's page does it (the server keeps the first and ignores the rest), once each. */
    function sync(b, days) {
      const sl = slOf(b), now = Date.now();
      st.slSent = st.slSent || {};
      days.forEach((d) => {
        const am = (sl.am || {})[d.day];
        if (am) {
          const box = boxLines(d.games), saved = am.lines || {}, out = {};
          (am.picks || []).forEach((p) => {
            const g = d.games.find((x) => x.a === p.t || x.b === p.t), key = d.day + "|" + p.p;
            if (!g || !g.final || saved[p.p] || !box[p.p] || st.slSent[key]) return;
            const l = box[p.p]; out[p.p] = { pts: l.pts, reb: l.reb, ast: l.ast, stl: l.stl, blk: l.blk, tov: l.tov }; st.slSent[key] = 1;
          });
          if (Object.keys(out).length) C.rpc("mm_sl", { p_pool: st.code, p_do: "mlines", p_args: { day: d.day, lines: out } }).then((r) => { if (r && r.sl) { apply(r); redraw(); } }).catch(() => {});
        }
        if (d.round <= 2 && d.first <= now) {
          const first = ((sl.bfirst || {})[d.day]) || {};
          (sl.order || []).forEach((u) => {
            const key = "b|" + d.day + "|" + u;
            if (first[u] || st.slSent[key] || !cardOf(b, u, d.day).L.n) return;
            st.slSent[key] = 1;
            C.rpc("mm_sl", { p_pool: st.code, p_do: "bingo", p_args: { day: d.day, u } }).then((r) => { if (r && r.sl) apply(r); }).catch(() => {});
          });
        }
      });
    }

    // ---------- the shared bits ----------
    function dayBar(b, key, days) {
      const on = pickDay(b, key);
      return `<div class="seg pl-gsel sl-days" role="tablist">${days.map((d) => `<button type="button" role="tab" data-slday="${key}|${d.day}" aria-selected="${d.day === on}">${esc(dayName(d.day))}<small>${esc(RD[d.round] || "")}</small></button>`).join("")}</div>`;
    }
    // the day a tab shows: the one tapped, else today, else the next with games, else the last
    function pickDay(b, key) {
      const D = K.days(b.games || []), set = (st.slDay || {})[key];
      if (set && D.some((d) => d.day === set)) return set;
      const t = todayET(), sl = slOf(b);
      if (key === "am") { const open = D.find((d) => (sl.am || {})[d.day] && !K.morning(sl.am[d.day], sl.size).done); if (open) return open.day; }
      const x = D.find((d) => d.day === t) || D.find((d) => d.day > t) || D[D.length - 1];
      return x ? x.day : null;
    }
    const xSL = (l, weekend) => {
      let r0 = 0, x = 0, have = false;
      l.t.forEach((id) => { const t = st.teams[id]; if (t && t.r && t.r[0] > 0) { have = true; r0 += t.r[0]; } });
      if (!have) return null;
      for (let k = 1; k <= (weekend ? 2 : 6); k++) { let pk = 0; l.t.forEach((id) => { const t = st.teams[id]; if (t && t.r && t.r[k] != null) pk += t.r[k]; }); x += (pk / r0) * K.winPts(l.s, k); }
      return x;
    };
    // a slot's first-round game: its opponent, chance to win and tip
    function r1Of(b, l) {
      const g = (b.games || []).find((x) => x.round === 1 && (l.t.includes(x.a) || l.t.includes(x.b) || (x.region === l.r && [x.as, x.bs].some((v) => v === l.s || v === 17 - l.s))));
      if (!g) return null;
      const opp = l.t.includes(g.a) ? g.b : l.t.includes(g.b) ? g.a : g.as === 17 - l.s ? g.a : g.b, oppSeed = opp === g.a ? g.as : g.bs;
      const p = l.t.length === 1 && opp ? P.winProb(team(l.t[0]), team(opp)) : null;
      return { g, opp, oppSeed, p };
    }

    // ---------- the Seed Line Draft (Draft tab) ----------
    function draftTab(b) {
      const sl = slOf(b), lots = lotsOf(b), uid = meId(b), owner = isOwner(b);
      if (!lots.length) return `<div class="pl-note"><b>The field comes out on Selection Sunday, ${esc(ctx.shortDate(ctx.CAL.selection))}.</b> You can run a practice draft once the college hub posts its projected field.</div>`;
      const D = K.draft(sl, lots), M = b.members.length;
      const msg = st.slMsg ? `<p class="cal-msg sl-msg" role="status">${esc(st.slMsg)}</p>` : "";
      const tvBtn = `<a class="btn sm ghost" href="?p=${encodeURIComponent(b.pool.id)}&tv=1" target="_blank" rel="noopener">Open the TV view</a>`;
      const practice = b.projected ? `<div class="pl-note"><b>Practice draft.</b> These are the college hub's projected teams. A practice draft clears itself when the real field comes out on Selection Sunday.</div>` : "";
      const cleared = sl.cleared && sl.state === "setup" ? `<div class="pl-note"><b>The real field is out,</b> so the practice draft was cleared. ${owner ? "Start the real one when everyone's ready." : "The owner starts the real one."}</div>` : "";
      if (sl.state === "setup") {
        const okN = M === 4 || M === 2;
        return practice + cleared + msg + `<section class="card sl-pre"><div class="bd">
          <h2 class="sl-h">The Seed Line Draft</h2>
          <p>All 64 first-round slots, one seed line at a time, ${sl.dir === "down" ? "the 1 seeds first" : "starting with the 16 seeds"}. Every line has four teams, so ${M === 2 ? "each of you takes two on every line" : "each of you takes exactly one team on every line"}: everyone ends up with a 1 seed and a 16 seed. The order is drawn at random and snakes the whole way.</p>
          <p class="ps">A win in the first two rounds scores the team's seed. ${sl.end === "weekend" ? "The pool ends after the Round of 32." : "From the Sweet 16 on, a win scores its seed times (round - 1), through the title game."}</p>
          ${!okN ? `<p class="sl-warn"><b>This pool has ${M} ${M === 1 ? "member" : "members"}.</b> The draft needs exactly 4 (or 2). Send the invite link first.</p>` : ""}
          ${owner ? `<div class="pl-row"><button type="button" class="btn go" data-sldo="start"${okN ? "" : " disabled"}>${b.projected ? "Start a practice draft" : "Start the draft"}</button><button type="button" class="btn sm ghost" data-tab="settings">Settings</button>${tvBtn}</div>`
            : `<p><b>${esc(nameOf(b, (b.members.find((m) => m.owner) || {}).id))} starts the draft.</b> Keep this page open: picks show up live.</p>`}
        </div></section>` + slotList(b, lots, D, false);
      }
      const head = D.done ? `<section class="card sl-clock done"><div class="bd"><h2 class="sl-h">The draft's done</h2><p>${D.total} slots drafted. Every first- and second-round win from here scores its seed.</p><div class="pl-row"><button type="button" class="btn sm go" data-tab="standings">Standings</button>${tvBtn}</div></div></section>`
        : clockCard(b, D, uid, owner, tvBtn);
      const pickable = !D.done && (D.up === uid || owner);
      return practice + cleared + msg + head + (pickable ? slotList(b, lots, D, true) : "") + board(b, lots, D, false) + (owner ? ownerTools(b, D) : "");
    }
    function clockCard(b, D, uid, owner, tvBtn) {
      const mine = D.up === uid, last = (slOf(b).picks || []).slice(-1)[0], lots = lotsOf(b), lastLot = last && lots.find((l) => l.k === last.k);
      return `<section class="card sl-clock${mine ? " mine" : ""}"><div class="bd">
        <div class="sl-clock-top"><span class="sl-pickn">Pick ${D.n + 1} of ${D.total}</span><span class="sl-line">The ${D.line} seeds</span></div>
        <p class="sl-up">${mine ? "<b>You're on the clock.</b>" : `<b>${esc(nameOf(b, D.up))}</b> is on the clock.`}</p>
        <p class="ps">${mine ? `Take one of the ${D.open.length} ${D.line} ${D.open.length === 1 ? "seed" : "seeds"} left below.` : owner ? `You can pick for ${esc(first(nameOf(b, D.up)))} below.` : "Picks show up here the moment they're made."}</p>
        ${lastLot ? `<p class="sl-last">${lotLogos(lastLot, 22)}<span>Last pick: <b>${esc(nameOf(b, last.u))}</b> took ${seedTag(lastLot.s)}${lotName(lastLot)}</span></p>` : ""}
        <div class="pl-row">${tvBtn}</div></div></section>`;
    }
    // the open slots on the line being drafted (to pick), or the whole field before the draft (to scout)
    function slotList(b, lots, D, pick) {
      const sl = slOf(b), weekend = sl.end === "weekend", uid = meId(b), forWho = D.up && D.up !== uid ? D.up : null;
      const list = pick ? D.open : lots;
      const row = (l) => {
        const r = r1Of(b, l), x = xSL(l, weekend), armed = st.slArm === l.k;
        const vs = r && r.opp ? `vs ${seedTag(r.oppSeed)}${name(r.opp)}${r.p != null ? ` <span class="ps">${Math.round(r.p * 100)}% to win</span>` : ""}` : "";
        return `<li class="sl-slot${armed ? " armed" : ""}">${pick ? `<button type="button" class="sl-slot-b" data-slarm="${esc(l.k)}">` : `<div class="sl-slot-b">`}
          ${seedTag(l.s)}${lotLogos(l, 28)}<span class="sl-tn"><b>${lotName(l)}</b><small>${esc(l.r || "")}${l.t.length > 1 ? ", Opening Round winner" : ""}${vs ? ` &middot; ${vs}` : ""}</small></span>
          ${x != null ? `<span class="sl-x" title="Points the college hub's sim expects this slot to score"><b class="num">${x.toFixed(1)}</b><small>exp. pts</small></span>` : ""}
          ${pick ? `</button>` : `</div>`}
          ${armed ? `<button type="button" class="btn go sm sl-go" data-slpick="${esc(l.k)}">${forWho ? `Draft for ${esc(first(nameOf(b, forWho)))}` : "Draft"}</button>` : ""}</li>`;
      };
      if (pick) return `<section class="card sl-slots"><div class="mod-h"><h2>The ${D.line} seeds left</h2><span class="grow"></span><span class="ps">Tap one, then Draft</span></div><ul>${list.map(row).join("")}</ul></section>`;
      const byLine = {}; list.forEach((l) => { (byLine[l.s] = byLine[l.s] || []).push(l); });
      const order = Object.keys(byLine).map(Number).sort((x, y) => (sl.dir === "down" ? x - y : y - x));
      return `<details class="card sl-slots sl-scout"><summary class="mod-h"><h2>Scout the field</h2><span class="grow"></span><span class="ps">${list.length} slots, by seed line</span></summary>
        ${order.map((s) => `<h3 class="sl-lh">${s} seeds</h3><ul>${byLine[s].map(row).join("")}</ul>`).join("")}
        <p class="ps bd">Expected points come from the college hub's tournament sim: each round's chance to win times what a win there scores.</p></details>`;
    }
    // the board: a row per seed line, in draft order, and a column per drafter
    function board(b, lots, D, tv) {
      const sl = slOf(b), order = D.order, lotBy = {}; lots.forEach((l) => { lotBy[l.k] = l; });
      const cells = {}; (sl.picks || []).forEach((p, i) => { cells[p.u + "|" + (lotBy[p.k] || {}).s] = { l: lotBy[p.k], i }; });
      const S = K.standings(b, lots), sc = {}; S.rows.forEach((r) => { sc[r.id] = r; r.slots.forEach((x) => { x.lot && (sc[r.id + "|" + x.lot.k] = x); }); });
      const lines = []; for (let i = 0; i < 16; i++) lines.push(sl.dir === "down" ? i + 1 : 16 - i);
      const upCell = D.done ? null : D.up + "|" + D.line;
      const head = `<tr><th class="sl-sd" aria-label="Seed"></th>${order.map((u) => `<th class="${u === meId(b) ? "me" : ""}${!D.done && u === D.up ? " up" : ""}">${esc(tv ? first(nameOf(b, u)) : nameOf(b, u))}${D.done || S.last ? `<small class="num">${(sc[u] || {}).pts || 0} pts</small>` : ""}</th>`).join("")}</tr>`;
      const body = lines.map((s) => `<tr class="${!D.done && s === D.line ? "now" : ""}"><th class="sl-sd">${s}</th>${order.map((u) => {
        const c = cells[u + "|" + s], k = u + "|" + s;
        if (!c) return `<td class="${k === upCell ? "up" : "empty"}">${k === upCell ? `<span class="sl-otc"><b>On the clock</b><i>Up</i></span>` : ""}</td>`;
        const x = sc[u + "|" + c.l.k] || {}, out = x.alive === false && S.last >= 1;
        return `<td class="${out ? "out" : ""}${x.wins && x.wins.length ? " won" : ""}" title="${esc(lotName(c.l).replace(/<[^>]+>/g, ""))}">${lotLogos(c.l, tv ? 34 : 22)}<span class="sl-cn">${tv ? lotShort(c.l) : lotShort(c.l)}</span>${x.pts ? `<em class="num">+${x.pts}</em>` : ""}</td>`;
      }).join("")}</tr>`).join("");
      return `<section class="card sl-board${tv ? " tv" : ""}">${tv ? "" : `<div class="mod-h"><h2>The board</h2><span class="grow"></span><span class="ps">${D.n} of ${D.total} drafted</span></div>`}<div class="table-wrap"><table class="sl-grid">${head}${body}</table></div></section>`;
    }
    function ownerTools(b, D) {
      const am = Object.keys(slOf(b).am || {}).length;
      return `<details class="card sl-own"><summary class="mod-h"><h2>Owner tools</h2><span class="grow"></span><span class="ps">Only you see this</span></summary><div class="bd pl-row">
        ${D.n && !am ? `<button type="button" class="btn sm" data-sldo="undo">Take back the last pick</button>` : ""}
        <button type="button" class="btn sm ghost${st.slArmDo === "reset" ? " danger" : ""}" data-sldo="reset">${st.slArmDo === "reset" ? "Tap again: clear the whole draft, mornings and bingo too" : "Start over"}</button></div></details>`;
    }

    // ---------- morning drafts (Mornings tab) ----------
    function amTab(b) {
      const sl = slOf(b), D = K.days(b.games || []), owner = isOwner(b), uid = meId(b);
      if (sl.state !== "done") return `<div class="pl-note"><b>Morning drafts open once the Seed Line Draft is done.</b> Each one is a quick snake draft of players whose teams play that day, worst in the standings picking first. Five players each, and your captain scores double.</div>`;
      if (!D.length) return `<div class="pl-note">The tournament's days show up here once the games are set.</div>`;
      const day = pickDay(b, "am"), d = D.find((x) => x.day === day), am = (sl.am || {})[day];
      const msg = st.slMsg ? `<p class="cal-msg sl-msg" role="status">${esc(st.slMsg)}</p>` : "";
      let body;
      if (!am) {
        const S = K.standings(b, lotsOf(b)), order = K.morningOrder(S), tipped = d.first <= Date.now();
        body = `<section class="card sl-pre"><div class="bd"><h2 class="sl-h">${esc(dayName(day))}: ${d.games.length} games</h2>
          <p>${d.ready ? `Draft ${sl.size || 5} players each from the ${d.games.length * 2} teams playing. Your captain scores double; until you name one, it's your first pick.` : "Not every game that day has both teams yet. The draft can start once they do."}</p>
          <p class="ps">Draft order, worst in the Seed Line standings first: ${order.map((u) => esc(first(nameOf(b, u)))).join(", ")}. It snakes.</p>
          ${owner ? `<div class="pl-row"><button type="button" class="btn go" data-slam="${esc(day)}"${d.ready && !tipped ? "" : " disabled"}>Start the ${esc(dayName(day))} draft</button><a class="btn sm ghost" href="?p=${encodeURIComponent(b.pool.id)}&tv=1" target="_blank" rel="noopener">Open the TV view</a></div>${tipped ? `<p class="ps">That day's games have started.</p>` : ""}`
            : `<p><b>The owner starts it.</b> Usually over breakfast, before the first tip.</p>`}</div></section>`;
      } else {
        const X = K.morning(am, sl.size), mine = X.up === uid;
        const clock = X.done ? "" : `<section class="card sl-clock${mine ? " mine" : ""}"><div class="bd"><div class="sl-clock-top"><span class="sl-pickn">Pick ${X.n + 1} of ${X.total}</span><span class="sl-line">Round ${X.round}</span></div>
          <p class="sl-up">${mine ? "<b>You're on the clock.</b>" : `<b>${esc(nameOf(b, X.up))}</b> is on the clock.`}</p></div></section>`;
        body = clock + (!X.done && (mine || owner) ? playerList(b, d, X, X.up !== uid ? X.up : null) : "") + amBoard(b, d, X) + (owner ? `<details class="card sl-own"><summary class="mod-h"><h2>Owner tools</h2></summary><div class="bd pl-row">
          ${X.n ? `<button type="button" class="btn sm" data-slmdo="mundo|${esc(day)}">Take back the last pick</button>` : ""}
          <button type="button" class="btn sm ghost${st.slArmDo === "mreset" ? " danger" : ""}" data-slmdo="mreset|${esc(day)}">${st.slArmDo === "mreset" ? "Tap again: clear this day's draft" : "Clear this day's draft"}</button></div></details>` : "");
      }
      return msg + dayBar(b, "am", D) + body;
    }
    // the players you can take: everyone on a team playing that day whose game hasn't tipped, best season average first
    function playerList(b, d, X, forWho) {
      const Pl = st.slPl || {}, playing = {}, tips = {};
      d.games.forEach((g) => { [g.a, g.b].forEach((t) => { if (t) { playing[t] = g; tips[t] = Date.parse(g.tip); } }); });
      const now = Date.now(), q = (st.slQ || "").toLowerCase().trim();
      const avg = (p) => (p.stats ? P.mmffPoints({ pts: p.stats.pts, reb: p.stats.reb, ast: p.stats.ast, stl: p.stats.stl, blk: p.stats.blk, tov: p.stats.tov }) : 0);
      let list = Object.values(Pl).filter((p) => playing[p.teamId] && !X.taken[p.id] && (p.stats && p.stats.gp >= 3));
      if (q) list = list.filter((p) => (p.name + " " + team(p.teamId).n + " " + (team(p.teamId).ab || "")).toLowerCase().includes(q));
      // players whose games haven't tipped first: the ones you can still take
      list.sort((x, y) => ((tips[x.teamId] <= now) - (tips[y.teamId] <= now)) || avg(y) - avg(x));
      const rows = list.slice(0, q ? 60 : 30).map((p) => {
        const s = p.stats || {}, tipped = tips[p.teamId] <= now, armed = st.slArm === p.id;
        return `<li class="sl-slot${armed ? " armed" : ""}"><button type="button" class="sl-slot-b" data-slarm="${esc(p.id)}"${tipped ? " disabled" : ""}>
          ${logo(p.teamId, 26)}<span class="sl-tn"><b>${esc(p.name)}</b><small>${esc(p.pos || "")} &middot; ${name(p.teamId)} &middot; ${tipped ? "playing" : esc(tipTime(tips[p.teamId]))}</small></span>
          <span class="sl-avg num">${(+s.pts || 0).toFixed(1)}<small>pts</small></span><span class="sl-avg num">${(+s.reb || 0).toFixed(1)}<small>reb</small></span><span class="sl-avg num">${(+s.ast || 0).toFixed(1)}<small>ast</small></span>
          <span class="sl-x"><b class="num">${avg(p).toFixed(1)}</b><small>fp/g</small></span></button>
          ${armed ? `<button type="button" class="btn go sm sl-go" data-slmpick="${esc(p.id)}">${forWho ? `Draft for ${esc(first(nameOf(b, forWho)))}` : "Draft"}</button>` : ""}</li>`;
      }).join("");
      return `<section class="card sl-slots sl-players"><div class="mod-h"><h2>Players</h2><span class="grow"></span><label class="sl-q"><span class="sr">Find a player</span><input id="sl-q" type="search" placeholder="Find a player or team" value="${esc(st.slQ || "")}" autocomplete="off"></label></div>
        ${Object.keys(Pl).length ? `<ul>${rows || `<li class="ps bd">No one matches.</li>`}</ul><p class="ps bd">Fantasy points a game this season: points, 1.2 a rebound, 1.5 an assist, 3 a steal or block, minus a turnover.</p>` : `<p class="bd ps">Loading players.</p>`}</section>`;
    }
    // each person's players that day, live points, and captains
    function amBoard(b, d, X) {
      const lines = amLines(b, d), stats = {}; Object.keys(lines).forEach((k) => { stats[k] = lines[k].fp; });
      const R = K.morningScore(b, d.day, stats), uid = meId(b), now = Date.now(), owner = isOwner(b), sl = slOf(b);
      const tipOf = (t) => { const g = d.games.find((x) => x.a === t || x.b === t); return g ? Date.parse(g.tip) : 0; };
      const capLocked = (u) => { const c = X.cap[u], p = (X.byUser[u] || []).find((x) => x.p === c); return !!(p && tipOf(p.t) <= now); };
      return `<section class="card sl-am"><div class="mod-h"><h2>${esc(dayName(d.day))}</h2><span class="grow"></span><span class="ps">${X.done ? "Captains score double" : `${X.n} of ${X.total} drafted`}</span></div>
        <div class="sl-am-cols">${R.rows.map((r) => `<div class="sl-am-col${r.me ? " me" : ""}"><h3>${who(r)}<b class="num sl-am-pts">${r.pts}</b></h3><ol>
          ${r.players.map((x) => { const pl = (st.slPl || {})[x.pick.p], tipped = tipOf(x.pick.t) <= now, can = (r.id === uid || owner) && !x.cap && !tipped && !capLocked(r.id);
            return `<li class="${x.cap ? "cap" : ""}">${logo(x.pick.t, 20)}<span class="sl-pn"><span>${esc(x.pick.n || (pl && pl.name) || "Player")}${x.cap ? ` <span class="sl-c" title="Captain: double points">C</span>` : ""}</span><small>${pl ? esc(pl.pos || "") + " &middot; " : ""}${short(x.pick.t)}${x.played ? ` &middot; ${lines[x.pick.p].pts} pts, ${lines[x.pick.p].reb} reb, ${lines[x.pick.p].ast} ast` : tipped ? " &middot; playing" : ` &middot; ${esc(tipTime(tipOf(x.pick.t)))}`}</small></span>
              <b class="num">${x.played ? x.pts : ""}</b>${can ? `<button type="button" class="btn xs ghost" data-slcap="${esc(d.day)}|${esc(x.pick.p)}|${esc(r.id)}">Captain</button>` : ""}</li>`; }).join("")}
          ${Array.from({ length: Math.max(0, (sl.size || 5) - r.players.length) }, () => `<li class="empty"><span class="sl-pn ps">Open</span></li>`).join("")}</ol></div>`).join("")}</div></section>`;
    }

    // ---------- Chaos Bingo ----------
    function bingoCtx(b, day, uid) {
      const sl = slOf(b), lots = lotsOf(b), own = K.owners(sl, lots), d = K.days(b.games || []).find((x) => x.day === day);
      const mine = {}; Object.keys(own).forEach((t) => { if (own[t] === uid) mine[t] = true; });
      const am = (sl.am || {})[day], X = am ? K.morning(am, sl.size) : null, lb = d ? amLines(b, d) : {};
      const finalTeam = {}; (d ? d.games : []).forEach((g) => { if (g.final) { finalTeam[g.a] = true; finalTeam[g.b] = true; } });
      const myLines = X ? (X.byUser[uid] || []).map((p) => ({ cap: X.cap[uid] === p.p, final: !!finalTeam[p.t], line: lb[p.p] || null })) : [];
      return { games: d ? d.games : [], sb: ((st.slSb || {})[day] || {}).by || {}, mine, lines: myLines, hasMine: Object.keys(mine).length > 0, hasAm: !!X };
    }
    function cardOf(b, uid, day) {
      const c = bingoCtx(b, day, uid), ids = K.card(b.pool.id, uid, day, c.hasMine, c.hasAm);
      const hand = (((slOf(b).bingo || {})[day] || {})[uid]) || [];
      const m = K.marks(ids, c, hand);
      return { m, L: K.lines(m) };
    }
    function bingoTab(b) {
      const D = K.days(b.games || []).filter((d) => d.round <= 2);
      if (!D.length) return `<div class="pl-note"><b>Bingo cards come with the first-round games.</b> A new card every day of the opening weekend, different for each of you.</div>`;
      const day = pickDay(b, "bingo"), uid = meId(b), msg = st.slMsg ? `<p class="cal-msg sl-msg" role="status">${esc(st.slMsg)}</p>` : "";
      const mine = cardOf(b, uid, day), inLine = {}; mine.L.cells.forEach((cs) => cs.forEach((i) => { inLine[i] = true; }));
      const grid = `<div class="sl-bingo" role="grid" aria-label="Your bingo card">${mine.m.map((x, i) => `<button type="button" role="gridcell" class="sl-sq ${x.kind}${x.on ? " on" : ""}${x.by === "auto" ? " auto" : ""}${inLine[i] ? " line" : ""}"${x.tap ? ` data-slsq="${esc(day)}|${esc(x.id)}|${x.on ? 0 : 1}"` : " disabled"} aria-pressed="${x.on}">
        <span>${esc(x.t)}</span>${x.by === "auto" ? `<em>auto</em>` : x.tap ? `<em>${x.on ? "tapped" : "tap"}</em>` : ""}</button>`).join("")}</div>`;
      const others = b.members.filter((m) => !m.me).map((m) => { const c = cardOf(b, m.id, day), n = c.m.filter((x) => x.on).length; return `<li>${who({ id: m.id, name: m.name })}<span class="sl-mini">${c.m.map((x) => `<i class="${x.on ? "on" : ""}"></i>`).join("")}</span><span class="num">${c.L.n ? `<b class="sl-bg">${c.L.n === 1 ? "Bingo" : c.L.n + " lines"}</b>` : `${n} of 25`}</span></li>`; }).join("");
      const kinds = `<p class="ps">Squares about your teams and your morning players are yours alone. Most squares mark themselves from the scores; the ones that say <b>tap</b> are on the honor system.</p>`;
      return msg + dayBar(b, "bingo", D) + `<section class="card sl-card"><div class="mod-h"><h2>Your card</h2><span class="grow"></span><span class="ps">${mine.L.n ? `<b class="sl-bg">${mine.L.n === 1 ? "Bingo!" : mine.L.n + " lines!"}</b>` : `${mine.m.filter((x) => x.on).length} of 25 marked`}</span></div><div class="bd">${grid}${kinds}</div></section>
        ${others ? `<section class="card sl-others"><div class="mod-h"><h2>Everyone's cards</h2></div><ul>${others}</ul></section>` : ""}`;
    }

    // ---------- the trip table: every game scored on where you finish ----------
    function tripOf(b) {
      const sl = slOf(b), D = K.days(b.games || []), now = Date.now(), am = {}, bingo = {};
      Object.keys(sl.am || {}).forEach((day) => { const d = D.find((x) => x.day === day); if (!d) return; const l = amLines(b, d), o = {}; Object.keys(l).forEach((k) => { o[k] = l[k].fp; }); am[day] = o; });
      D.filter((d) => d.round <= 2 && d.first <= now).forEach((d) => { const o = {}; (sl.order || []).forEach((u) => { o[u] = cardOf(b, u, d.day).L.n; }); bingo[d.day] = o; });
      return K.trip(b, lotsOf(b), am, bingo);
    }
    const sum = (r, kind) => Object.keys(r.by).filter((k) => k.indexOf(kind + ":") === 0).reduce((a, k) => a + r.by[k], 0);
    const pt = (v) => (Math.round(v * 10) / 10).toString();
    function tripTable(b, T) {
      if (!T.rows.length) return "";
      const live = T.events.some((e) => e.live), nAm = T.events.filter((e) => e.kind === "am").length, nB = T.events.filter((e) => e.kind === "bingo").length;
      return `<section class="card sl-trip"><div class="mod-h"><h2>Trip standings</h2><span class="grow"></span><span class="ps">${T.over ? "Final" : live ? "Live: unfinished games count on today's order" : "Every game so far"}</span></div>
        <div class="table-wrap"><table class="t pl-st sl-st"><thead><tr><th class="r">#</th><th>Entry</th><th class="r">Trip</th><th class="r" title="10-6-3-0 for where you finish">Seed Line</th><th class="r" title="4-2-1-0 a morning">Mornings${nAm ? ` <small>(${nAm})</small>` : ""}</th><th class="r" title="2 a day to the winner">Bingo${nB ? ` <small>(${nB})</small>` : ""}</th></tr></thead><tbody>
        ${T.rows.map((r) => `<tr class="${r.me ? "me" : ""}"><td class="r num">${r.place}</td><td class="nm">${who(r)}</td><td class="r num"><b class="sl-trip-pts">${pt(r.pts)}</b></td>
          <td class="r num">${pt(r.by.seed || 0)} <small class="ps">${r.seed} pts</small></td><td class="r num">${pt(sum(r, "am"))}</td><td class="r num">${pt(sum(r, "bingo"))}</td></tr>`).join("")}</tbody></table></div>
        <p class="ps bd">Each game is scored on where you finish: the Seed Line Draft 10, 6, 3, 0; each morning draft 4, 2, 1, 0; each day's bingo 2 to whoever has the most lines (first to a line breaks a tie). A tie shares the points.</p></section>`;
    }

    // ---------- standings ----------
    function standingsTab(b) {
      const sl = slOf(b), lots = lotsOf(b);
      if (sl.state === "setup" || !lots.length) return `<div class="pl-note"><b>Nothing drafted yet.</b> The standings fill in once the Seed Line Draft runs.</div>`;
      const S = K.standings(b, lots), D = K.days(b.games || []);
      const t = todayET(), today = D.find((d) => d.day === t) || null;
      const seed = `<section class="card"><div class="mod-h"><h2>Seed Line Draft</h2><span class="grow"></span><span class="ps">${sl.end === "weekend" ? "Ends after the Round of 32" : "Runs through the title game"}</span></div>
        <div class="table-wrap"><table class="t pl-st sl-st"><thead><tr><th class="r">#</th><th>Entry</th><th class="r">Pts</th><th class="r">Wins</th><th class="r" title="Slots that can still score">Alive</th><th class="pl-hide-s">Teams</th></tr></thead><tbody>
        ${S.rows.map((r) => `<tr class="${r.me ? "me" : ""}"><td class="r num">${r.place}</td><td class="nm">${who(r)}</td><td class="r num"><b>${r.pts}</b></td><td class="r num">${r.wins}</td><td class="r num">${r.alive}</td>
          <td class="pl-hide-s"><span class="sl-tl">${r.slots.slice().sort((x, y) => x.lot.s - y.lot.s).map((x) => `<span class="${x.alive || !S.last ? "" : "out"}" title="${x.lot.s} seed${x.pts ? `, ${x.pts} pts` : ""}">${lotLogos(x.lot, 18)}</span>`).join("")}</span></td></tr>`).join("")}</tbody></table></div>
        <p class="ps bd">A win in the first two rounds scores the team's seed${sl.end === "weekend" ? "" : "; from the Sweet 16 on, its seed times (round - 1)"}. Alive is how many slots can still score.</p></section>`;
      const mornings = Object.keys(sl.am || {}).sort().map((day) => {
        const d = D.find((x) => x.day === day); if (!d) return "";
        const lb = amLines(b, d), stats = {}; Object.keys(lb).forEach((k) => { stats[k] = lb[k].fp; });
        const R = K.morningScore(b, day, stats), done = d.games.every((g) => g.final);
        return `<li><span class="sl-md">${esc(dayName(day))}</span>${R.rows.map((r) => `<span class="${r.place === 1 && done ? "win" : ""}${r.me ? " me" : ""}">${esc(first(r.name))} <b class="num">${r.pts}</b></span>`).join("")}${done ? "" : `<small class="ps">in progress</small>`}</li>`;
      }).join("");
      const bingo = D.filter((d) => d.round <= 2 && d.first <= Date.now()).map((d) => {
        const rows = b.members.map((m) => ({ m, n: cardOf(b, m.id, d.day).L.n })).sort((x, y) => y.n - x.n);
        return `<li><span class="sl-md">${esc(dayName(d.day))}</span>${rows.map((x) => `<span class="${x.n && x.n === rows[0].n ? "win" : ""}${x.m.me ? " me" : ""}">${esc(first(x.m.name))} <b class="num">${x.n}</b></span>`).join("")}</li>`;
      }).join("");
      return tripTable(b, tripOf(b)) + (today ? sweat(b, today, S) : "") + seed
        + (mornings ? `<section class="card sl-days-t"><div class="mod-h"><h2>Morning drafts</h2><span class="grow"></span><span class="ps">Points that day</span></div><ul class="sl-dl">${mornings}</ul></section>` : "")
        + (bingo ? `<section class="card sl-days-t"><div class="mod-h"><h2>Chaos Bingo</h2><span class="grow"></span><span class="ps">Lines that day</span></div><ul class="sl-dl">${bingo}</ul></section>` : "");
    }
    // today's games with whose team is whose: the board to keep on the TV
    function sweat(b, d, S, tv) {
      const own = K.owners(slOf(b), lotsOf(b)), now = Date.now();
      const tag = (t) => own[t] ? `<span class="sl-own-t" style="--av:${avColor(own[t])}">${esc(first(nameOf(b, own[t])))}</span>` : "";
      const pts = (t, g) => { const l = lotsOf(b).find((x) => x.t.includes(t)); return l ? K.winPts(l.s, g.round) : 0; };
      const rank = (g) => (g.final ? 2 : Date.parse(g.tip) <= now ? 0 : 1);
      const rows = d.games.slice().sort((x, y) => rank(x) - rank(y) || Date.parse(x.tip) - Date.parse(y.tip)).map((g) => {
        const on = Date.parse(g.tip) <= now && !g.final, side = (t, s, sc) => `<span class="sl-sw-t${g.w === t ? " w" : g.w ? " l" : ""}">${seedTag(s)}${logo(t, tv ? 30 : 22)}<b>${tv ? short(t) : name(t)}</b>${tag(t)}<span class="num sl-sw-s">${sc != null && (on || g.final) ? sc : ""}</span></span>`;
        return `<li class="${on ? "live" : g.final ? "final" : ""}">${side(g.a, g.as, g.ap)}${side(g.b, g.bs, g.bp)}<span class="sl-sw-st">${g.final ? "Final" : on ? `<b>Live</b>${g.status ? ` <small>${esc(g.status)}</small>` : ""}` : esc(tipTime(g.tip))}${!g.final && own[g.a] && own[g.b] && own[g.a] !== own[g.b] ? `<small>Swing: ${pts(g.a, g)} or ${pts(g.b, g)} pts</small>` : ""}</span></li>`;
      }).join("");
      return `<section class="card sl-sweat${tv ? " tv" : ""}"><div class="mod-h"><h2>${tv ? "Today" : `Today: ${esc(dayName(d.day))}`}</h2><span class="grow"></span><span class="ps">Names are whose Seed Line team it is</span></div><ul>${rows}</ul></section>`;
    }
    const AV = ["#3B6FF0", "#C2410C", "#10A36B", "#7C4DDB", "#C8102E", "#168AA4", "#B88A14", "#D6336C"];
    const avColor = (id) => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return AV[h % AV.length]; };

    // ---------- the TV view (?tv=1): whatever's live, big ----------
    function tv(b) {
      const sl = slOf(b), lots = lotsOf(b), D = K.draft(sl, lots), days = K.days(b.games || []), t = todayET();
      const openAm = Object.keys(sl.am || {}).sort().reverse().find((d) => !K.morning(sl.am[d], sl.size).done);
      let main;
      if (sl.state === "live") {
        const last = (sl.picks || []).slice(-1)[0], ll = last && lots.find((l) => l.k === last.k);
        main = `<div class="sl-tv-top"><div><p class="sl-tv-k">Seed Line Draft &middot; Pick ${D.n + 1} of ${D.total}</p><h1>${esc(nameOf(b, D.up))}</h1><p class="sl-tv-sub">is on the clock for a <b>${D.line} seed</b></p></div>
          ${ll ? `<div class="sl-tv-last">${lotLogos(ll, 56)}<p><small>Last pick</small><b>${lotName(ll)}</b><span>${esc(nameOf(b, last.u))}, ${ll.s} seed</span></p></div>` : ""}</div>${board(b, lots, D, true)}`;
      } else if (openAm) {
        const d = days.find((x) => x.day === openAm), X = K.morning(sl.am[openAm], sl.size);
        main = `<div class="sl-tv-top"><div><p class="sl-tv-k">${esc(dayName(openAm))} morning draft &middot; Pick ${X.n + 1} of ${X.total}</p><h1>${esc(nameOf(b, X.up))}</h1><p class="sl-tv-sub">is on the clock</p></div></div>${amBoard(b, d, X)}`;
      } else if (sl.state === "done") {
        const S = K.standings(b, lots), today = days.find((x) => x.day === t), T = tripOf(b), al = {}; S.rows.forEach((r) => { al[r.id] = r.alive; });
        main = `<div class="sl-tv-split"><section class="card sl-tv-st"><h2>Trip standings</h2><ol>${T.rows.map((r) => `<li><span class="sl-tv-pl">${r.place}</span>${who(r)}<b class="num">${pt(r.pts)}</b><small>Seed Line ${r.seed}<br>${al[r.id]} alive</small></li>`).join("")}</ol></section>
          ${today ? sweat(b, today, S, true) : `<section class="card"><div class="bd"><p>No games today.</p></div></section>`}</div>`;
      } else main = `<div class="sl-tv-top"><div><p class="sl-tv-k">Seed Line Draft</p><h1>${esc(b.pool.name)}</h1><p class="sl-tv-sub">The draft starts when the owner starts it.</p></div></div>`;
      return `<div class="sl-tv">${main}<p class="sl-tv-foot">${esc(b.pool.name)} &middot; davidsolar.dev/pools</p></div>`;
    }

    // ---------- tabs, body and settings for pools.js ----------
    const tabs = () => [["picks", "Draft"], ["am", "Mornings"], ["bingo", "Bingo"], ["standings", "Standings"], ["settings", "Settings"]];
    // a tab's players, box scores and scoreboard: fetched the first time it shows (a tap on a tab draws from the board
    // in hand), then the tab draws again
    function ensure(b) {
      if (st.tab !== "am" && st.tab !== "bingo" && st.tab !== "standings") return;
      const key = st.tab + "|" + pickDay(b, st.tab);
      if (st.slHave === key) return;
      st.slHave = key;
      load(b).then(redraw);
    }
    function body(b) {
      ensure(b);
      const inner = st.tab === "am" ? amTab(b) : st.tab === "bingo" ? bingoTab(b) : st.tab === "standings" ? standingsTab(b) : draftTab(b);
      return `<div id="sl-room" class="sl-room">${inner}</div>`;
    }
    function settings(b) {
      const sl = slOf(b), set = sl.state === "setup", amRan = Object.keys(sl.am || {}).length > 0;
      return `<form id="sl-set" class="pl-setf"><h3>Opening Weekend</h3>
        <label>The Seed Line Draft ends<select name="end">${[["title", "After the title game (wins from the Sweet 16 on score seed x (round - 1))"], ["weekend", "After the Round of 32"]].map(([v, t]) => `<option value="${v}"${(sl.end || "title") === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>
        <label>Draft order of the lines<select name="dir"${set ? "" : " disabled"}>${[["up", "16 seeds first, 1 seeds last"], ["down", "1 seeds first"]].map(([v, t]) => `<option value="${v}"${(sl.dir || "up") === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>
        <label>Players each in a morning draft<input name="size" type="number" min="3" max="8" value="${sl.size || 5}"${amRan ? " disabled" : ""}></label>
        <button class="btn sm">Save</button></form>`;
    }
    function rules() {
      return `<ul class="pl-rules">
        <li><b>The Seed Line Draft.</b> All 64 first-round slots, drafted one seed line at a time (an Opening Round game counts as one slot). Every line has four teams, so with four of you, each takes one team on every line. The order snakes.</li>
        <li><b>Scoring.</b> A win in the first two rounds scores the team's seed: a 12 seed's upset is worth 12. From the Sweet 16 on, a win scores its seed times (round - 1), unless the owner ends it after the Round of 32.</li>
        <li><b>Morning drafts.</b> On any tournament day, a snake draft of players whose teams play that day, worst in the standings first. Five each, and your captain scores double: points, 1.2 a rebound, 1.5 an assist, 3 a steal or block, minus a turnover.</li>
        <li><b>Chaos Bingo.</b> A new card every day of the opening weekend, different for each of you. Most squares mark themselves from the scores; a few are on the honor system.</li>
        <li><b>On the TV.</b> Open the TV view in a browser on the TV: it shows whoever's on the clock, then the standings and today's games.</li></ul>`;
    }

    // ---------- redraw and live wiring ----------
    function redraw() {
      if (st.tv) { const el = document.getElementById("sl-tv"); if (el && st.board) el.innerHTML = tv(st.board); return; }
      const el = document.getElementById("sl-room");
      if (!el || !st.board || !st.board.ok) return;
      const a = document.activeElement, keep = a && a.id && el.contains(a) ? a.id : null, pos = keep && a.selectionStart;
      const inner = st.tab === "am" ? amTab(st.board) : st.tab === "bingo" ? bingoTab(st.board) : st.tab === "standings" ? standingsTab(st.board) : draftTab(st.board);
      el.innerHTML = inner;
      if (keep) { const f = document.getElementById(keep); if (f) { f.focus(); try { if (pos != null) f.setSelectionRange(pos, pos); } catch (e) { /* number inputs */ } } }
    }
    function wire() {
      const b = st.board;
      if (!b || !b.ok || b.pool.kind !== "seedline") return unwire();
      if (st.slRtCode === st.code) return;
      unwire();
      st.slRtCode = st.code;
      if (C.listen) st.slRt = C.listen("mm:" + st.code, (ev, d) => { if (ev === "sl" && (!d || d.seq == null || d.seq > (slOf(st.board).seq || 0))) fetchState(); });
      // the socket can join and still hear nothing: poll, fast while a draft is on
      st.slPollT = setInterval(() => {
        if (document.hidden || !st.board || !st.board.ok || st.board.pool.kind !== "seedline") return;
        const sl = slOf(st.board), drafting = sl.state === "live" || Object.keys(sl.am || {}).some((d) => !K.morning(sl.am[d], sl.size).done);
        const rt = st.slRt && st.slRt.live && st.slRt.live(), every = drafting ? (rt ? 20000 : 3000) : rt ? 60000 : 30000;
        if (Date.now() - (st.slPolled || 0) >= every) { st.slPolled = Date.now(); fetchState(); }
      }, 1000);
      // scores and box scores: the board again every minute on the TV, the tab's data every minute elsewhere
      st.slScoreT = setInterval(async () => {
        if (document.hidden || !st.board || !st.board.ok) return;
        const now = Date.now(), on = (st.board.games || []).some((g) => g.round >= 1 && Date.parse(g.tip) <= now && !g.final);
        if (on || st.tv) { await ctx.reload(); redraw(); return; }
        if (st.tab === "am" || st.tab === "bingo" || st.tab === "standings") { await load(st.board); redraw(); }
      }, 60e3);
    }
    function unwire() {
      if (st.slRt) { try { st.slRt.close(); } catch (e) { /* closed */ } }
      clearInterval(st.slPollT); clearInterval(st.slScoreT);
      st.slRt = null; st.slPollT = null; st.slScoreT = null; st.slRtCode = null;
    }

    // ---------- taps ----------
    ctx.app.addEventListener("input", (e) => {
      if (e.target.id !== "sl-q") return;
      st.slQ = e.target.value; st.slArm = null;
      clearTimeout(st.slQT); st.slQT = setTimeout(redraw, 120);
    });
    ctx.app.addEventListener("click", async (e) => {
      const t = e.target.closest("[data-sldo],[data-slarm],[data-slpick],[data-slday],[data-slam],[data-slmpick],[data-slmdo],[data-slcap],[data-slsq]");
      if (!t || t.disabled || !st.board || !st.board.ok || st.board.pool.kind !== "seedline") return;
      e.preventDefault();
      st.slMsg = "";
      const b = st.board, sl = slOf(b);
      try {
        if (t.dataset.slday) { const [k, d] = t.dataset.slday.split("|"); st.slDay = Object.assign({}, st.slDay, { [k]: d }); st.slArm = null; st.slHave = null; await load(b); st.slHave = st.tab + "|" + d; return redraw(); }
        if (t.dataset.slarm) { st.slArm = st.slArm === t.dataset.slarm ? null : t.dataset.slarm; return redraw(); }
        if (t.dataset.slpick) {
          const D = K.draft(sl, lotsOf(b)), me = meId(b);
          t.disabled = true;
          await call("pick", { lot: t.dataset.slpick, for: D.up !== me ? D.up : null });
          st.slArm = null; const l = lotsOf(b).find((x) => x.k === t.dataset.slpick); st.slMsg = l ? `${lotName(l).replace(/<[^>]+>/g, "")} is drafted.` : "Drafted.";
          return redraw();
        }
        if (t.dataset.slmpick) {
          const day = pickDay(b, "am"), X = K.morning(sl.am[day], sl.size), p = (st.slPl || {})[t.dataset.slmpick], me = meId(b);
          if (!p) return;
          t.disabled = true;
          await call("mpick", { day, player: p.id, team: p.teamId, name: p.name, for: X.up !== me ? X.up : null });
          st.slArm = null; st.slQ = ""; st.slMsg = `${p.name} is drafted.`;
          return redraw();
        }
        if (t.dataset.slam) {
          const S = K.standings(b, lotsOf(b));
          t.disabled = true;
          await call("mstart", { day: t.dataset.slam, order: K.morningOrder(S) });
          await loadPlayers(); st.slMsg = "The morning draft is on.";
          return redraw();
        }
        if (t.dataset.slmdo) {
          const [what, day] = t.dataset.slmdo.split("|");
          if (what === "mreset" && st.slArmDo !== "mreset") { st.slArmDo = "mreset"; return redraw(); }
          st.slArmDo = null; t.disabled = true;
          await call(what, { day }); st.slMsg = what === "mundo" ? "Pick taken back." : "That day's draft is cleared.";
          return redraw();
        }
        if (t.dataset.slcap) {
          const [day, player, u] = t.dataset.slcap.split("|");
          t.disabled = true;
          await call("cap", { day, player, for: u !== meId(b) ? u : null }); st.slMsg = "Captain set.";
          return redraw();
        }
        if (t.dataset.slsq) {
          const [day, sq, on] = t.dataset.slsq.split("|");
          t.disabled = true;
          await call("mark", { day, sq, on: on === "1" });
          return redraw();
        }
        const d = t.dataset.sldo;
        if (d === "reset" && st.slArmDo !== "reset") { st.slArmDo = "reset"; return redraw(); }
        st.slArmDo = null; t.disabled = true;
        await call(d);
        st.slMsg = { start: "The draft is on.", undo: "Pick taken back.", reset: "The draft is cleared." }[d] || "";
        redraw();
      } catch (x) { st.slMsg = x.message; redraw(); }
    });
    ctx.app.addEventListener("submit", async (e) => {
      const f = e.target;
      if (f.id !== "sl-set") return;
      e.preventDefault();
      const args = { end: f.elements.end.value };
      if (!f.elements.dir.disabled) args.dir = f.elements.dir.value;
      if (!f.elements.size.disabled) args.size = Math.floor(+f.elements.size.value);
      try { await call("settings", args); st.msg = "Saved."; } catch (x) { st.msg = x.message; }
      ctx.draw();
    });

    return { tabs, body, settings, rules, tv, load, wire, unwire, redraw, status: K.status };
  };
})();
