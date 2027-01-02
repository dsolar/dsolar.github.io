/* Opening Weekend (/pools/seed-line-draft/): the screens for the Seed Line Draft, the morning player drafts and Chaos
   Bingo, inside the Pools page. pools.js calls FK.seedline(ctx) once with its helpers and gets back the tabs, each
   tab's body, the owner's settings, the TV view and the live wiring. The rules are seedline-core.js (FK.slCore); every
   change goes through one server function, mm_sl (tools/fantasykit_pools_seedline.sql), which nudges everyone in the
   pool on mm:<pool> ("sl") so the draft rooms move together. A TV in the room opens the pool with ?tv=1. The extra games
   (props, day squares, house bingo squares, live odds, the Big TV picker, close-game buzzes, the awards, the last-place
   wheel and the group's other pools in the trip table) follow seedline-more-core.js (FK.slMore). */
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
    // each member's first name, or first name and last initial where two of them share one (the board's narrow
    // columns on a phone, and the TV)
    const shortNames = (b, ids) => {
      const seen = {}, out = {}, key = (u) => first(nameOf(b, u)).toLowerCase();
      ids.forEach((u) => { seen[key(u)] = (seen[key(u)] || 0) + 1; });
      ids.forEach((u) => { const w = String(nameOf(b, u) || "").trim().split(/\s+/); out[u] = seen[key(u)] > 1 && w.length > 1 ? `${w[0]} ${w[w.length - 1][0]}.` : first(nameOf(b, u)); });
      return out;
    };
    const todayET = () => new Date().toLocaleDateString("en-CA", ET);
    const isOwner = (b) => !!b.pool.owner;
    // a form's draft, kept as it's typed so a redraw doesn't lose it, and a message shown where its action was
    const fv = (k, d) => { const v = (st.slF || {})[k]; return v == null ? (d == null ? "" : d) : v; };
    const msgFor = (at) => (st.slMsg && (st.slMsgAt || "") === at ? `<p class="cal-msg sl-msg" role="status">${esc(st.slMsg)}</p>` : "");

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
    // the calls, the trip planner and the Sweet 16 draft go through mm_sl_more the same way
    async function more(what, args) {
      const r = await C.rpc("mm_sl_more", { p_pool: st.code, p_do: what, p_args: args || {} });
      if (r && r.sl) apply(r);
      if (r && r.error) throw new Error(r.error);
      return r;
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
    /* A day's games on ESPN's scoreboard: { gameId: { st: "pre" | "in" | "post", per, clk (seconds left in the period),
       sc: [a, b], ot, half: [a, b] } }. The halftime score and overtime mark bingo squares; the live score and clock drive
       the win odds, close-game alerts and the Big TV picker. Kept 45 seconds while games are on. */
    async function loadSb(day, games) {
      st.slSb = st.slSb || {};
      const have = st.slSb[day], now = Date.now(), live = games.some((g) => Date.parse(g.tip) <= now && !g.final);
      if (have && (now - have.at < (live ? 45e3 : 30 * 60e3))) return have.by;
      const by = {};
      try {
        const j = await fetch(SB + day.replace(/-/g, "")).then((r) => (r.ok ? r.json() : null));
        ((j && j.events) || []).forEach((ev) => {
          const c = (ev.competitions || [])[0]; if (!c) return;
          const g = games.find((x) => String(x.id) === String(ev.id)); if (!g) return;
          const h1 = {}, pts = {};
          (c.competitors || []).forEach((t) => { const id = String(t.id || (t.team && t.team.id)), ls = t.linescores || []; h1[id] = ls.length ? +ls[0].value : null; pts[id] = t.score != null && t.score !== "" ? +t.score : null; });
          const S = c.status || ev.status || {}, period = S.period || 0, state = (S.type && S.type.state) || "pre";
          by[g.id] = { st: state, per: period, clk: S.clock != null ? +S.clock : null, sc: pts[g.a] != null && pts[g.b] != null ? [pts[g.a], pts[g.b]] : null,
            ot: period > 2, half: period >= 2 && h1[g.a] != null && h1[g.b] != null ? [h1[g.a], h1[g.b]] : null };
        });
      } catch (e) { /* those squares can be tapped instead */ }
      st.slSb[day] = { at: now, by };
      return by;
    }
    // what a tab needs before it draws: called by pools.js after the board loads
    async function load(b) {
      if (!b || !b.ok) return;
      const sl = slOf(b), D = K.days(b.games || []), tab = st.tv ? "standings" : st.tab;
      if (!DATA_TABS.includes(tab)) return;
      // props and squares need only the day's scoreboard
      if (tab === "props" || tab === "squares") { const d = D.find((x) => x.day === pickDay(b, tab)); if (d) await loadSb(d.day, d.games); return; }
      // the Live tab: its day's scoreboard and box scores (the TV pick weighs morning players and bingo squares)
      if (tab === "live") {
        const d = D.find((x) => x.day === pickDay(b, "live"));
        if (!d) return;
        if (Object.keys(sl.am || {}).length) await loadPlayers();
        await Promise.all([loadBox(d.games), loadSb(d.day, d.games)]);
        return sync(b, [d]);
      }
      if (Object.keys(sl.am || {}).length || tab === "am") await loadPlayers();
      const now = Date.now(), days = D.filter((d) => (sl.am || {})[d.day] || d.day === pickDay(b, "bingo") || d.day === todayET() || (tab === "standings" && d.round <= 2 && d.first <= now));
      await Promise.all(days.map(async (d) => { await loadBox(d.games); if (tab !== "am") await loadSb(d.day, d.games); }).concat(tab === "standings" ? [loadLinked(b)] : []));
      sync(b, days);
    }
    const DATA_TABS = ["am", "bingo", "props", "squares", "standings", "live"];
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
      const all = K.days(b.games || []), D = key === "bingo" || key === "props" || key === "squares" ? all.filter((d) => d.round <= 2) : all, set = (st.slDay || {})[key];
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
      const msg = msgFor("");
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
      const head = D.done ? `<section class="card sl-clock done"><div class="bd"><h2 class="sl-h">The draft's done</h2><p>${D.total} slots drafted. ${weekendOver(b) ? (sl.end === "weekend" ? "The Seed Line Draft ended with the Round of 32." : "From the Sweet 16 on, a win scores its seed times (round - 1).") : "Every first- and second-round win from here scores its seed."}</p><div class="pl-row"><button type="button" class="btn sm go" data-tab="standings">Standings</button>${tvBtn}</div></div></section>`
        : clockCard(b, D, uid, owner, tvBtn);
      const pickable = !D.done && (D.up === uid || owner);
      return practice + cleared + msg + (D.done ? w2Section(b) : "") + head + (pickable ? slotList(b, lots, D, true) : "") + board(b, lots, D, false) + (owner ? ownerTools(b, D) : "");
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
      const sn = shortNames(b, order);
      const head = `<tr><th class="sl-sd" aria-label="Seed"></th>${order.map((u) => `<th class="${u === meId(b) ? "me" : ""}${!D.done && u === D.up ? " up" : ""}" title="${esc(nameOf(b, u))}">${tv ? esc(sn[u]) : `<span class="sl-nl">${esc(nameOf(b, u))}</span><span class="sl-ns">${esc(sn[u])}</span>`}${D.done || S.last ? `<small class="num">${(sc[u] || {}).pts || 0} pts</small>` : ""}</th>`).join("")}</tr>`;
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
      const msg = msgFor("");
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
      const d = K.days(b.games || []).find((x) => x.day === day), house = More.houseOn(slOf(b).house, d ? d.first : null);
      const c = bingoCtx(b, day, uid), ids = K.card(b.pool.id, uid, day, c.hasMine, c.hasAm, house);
      const hand = (((slOf(b).bingo || {})[day] || {})[uid]) || [];
      const m = K.marks(ids, c, hand, house);
      return { m, L: K.lines(m) };
    }
    function bingoTab(b) {
      const D = K.days(b.games || []).filter((d) => d.round <= 2);
      if (!D.length) return `<div class="pl-note"><b>Bingo cards come with the first-round games.</b> A new card every day of the opening weekend, different for each of you.</div>`;
      const day = pickDay(b, "bingo"), uid = meId(b), msg = msgFor("");
      const mine = cardOf(b, uid, day), inLine = {}; mine.L.cells.forEach((cs) => cs.forEach((i) => { inLine[i] = true; }));
      const grid = `<div class="sl-bingo" role="grid" aria-label="Your bingo card">${mine.m.map((x, i) => `<button type="button" role="gridcell" class="sl-sq ${x.kind}${x.on ? " on" : ""}${x.by === "auto" ? " auto" : ""}${inLine[i] ? " line" : ""}${String(x.t).length > 30 ? " long" : ""}"${x.tap ? ` data-slsq="${esc(day)}|${esc(x.id)}|${x.on ? 0 : 1}"` : " disabled"} aria-pressed="${x.on}">
        <span>${esc(x.t)}</span>${x.by === "auto" ? `<em>auto</em>` : x.kind === "house" ? `<em>house</em>` : x.tap ? `<em>${x.on ? "tapped" : "tap"}</em>` : ""}</button>`).join("")}</div>`;
      const others = b.members.filter((m) => !m.me).map((m) => { const c = cardOf(b, m.id, day), n = c.m.filter((x) => x.on).length; return `<li>${who({ id: m.id, name: m.name })}<span class="sl-mini">${c.m.map((x) => `<i class="${x.on ? "on" : ""}"></i>`).join("")}</span><span class="num">${c.L.n ? `<b class="sl-bg">${c.L.n === 1 ? "Bingo" : c.L.n + " lines"}</b>` : `${n} of 25`}</span></li>`; }).join("");
      const kinds = `<p class="ps">Squares about your teams and your morning players are yours alone. Most squares mark themselves from the scores; the ones that say <b>tap</b> are on the honor system${(slOf(b).house || []).length ? ", and the ones that say <b>house</b> are the owner's own, tapped the same way" : ""}.</p>`;
      return msg + dayBar(b, "bingo", D) + `<section class="card sl-card"><div class="mod-h"><h2>Your card</h2><span class="grow"></span><span class="ps">${mine.L.n ? `<b class="sl-bg">${mine.L.n === 1 ? "Bingo!" : mine.L.n + " lines!"}</b>` : `${mine.m.filter((x) => x.on).length} of 25 marked`}</span></div><div class="bd">${grid}${kinds}</div></section>
        ${others ? `<section class="card sl-others"><div class="mod-h"><h2>Everyone's cards</h2></div><ul>${others}</ul></section>` : ""}`;
    }

    // ---------- the trip table: every game scored on where you finish ----------
    function tripOf(b, E) {
      const sl = slOf(b), D = K.days(b.games || []), now = Date.now(), am = {}, bingo = {};
      Object.keys(sl.am || {}).forEach((day) => { const d = D.find((x) => x.day === day); if (!d) return; const l = amLines(b, d), o = {}; Object.keys(l).forEach((k) => { o[k] = l[k].fp; }); am[day] = o; });
      D.filter((d) => d.round <= 2 && d.first <= now).forEach((d) => { const o = {}; (sl.order || []).forEach((u) => { o[u] = cardOf(b, u, d.day).L.n; }); bingo[d.day] = o; });
      return K.trip(b, lotsOf(b), am, bingo, (E || extras(b)).more);
    }
    const sum = (r, kind) => Object.keys(r.by).filter((k) => k.indexOf(kind + ":") === 0).reduce((a, k) => a + r.by[k], 0);
    const pt = (v) => (Math.round(v * 10) / 10).toString();
    function tripTable(b, T) {
      if (!T.rows.length) return "";
      const live = T.events.some((e) => e.live), n = (k) => T.events.filter((e) => e.kind === k).length;
      // a column for each kind of game the trip has played, with how many of it
      const cols = [["am", "Mornings", "4-2-1-0 a morning"], ["bingo", "Bingo", "2 a day to the winner"], ["props", "Props", "2-1-0-0 a day"], ["squares", "Squares", "2 a day to whoever's squares paid most"], ["calls", "Calls", "4-2-1-0 on the weekend's point calls"], ["pool", "Pools", "6-3-1-0 in each of the group's other pools"]]
        .filter(([k]) => k === "am" || k === "bingo" || n(k));
      const pools = T.events.filter((e) => e.kind === "pool").map((e) => esc(e.name));
      return `<section class="card sl-trip"><div class="mod-h"><h2>Trip standings</h2><span class="grow"></span><span class="ps">${T.over ? "Final" : live ? "Live: unfinished games count on where everyone is now" : "Every game so far"}</span></div>
        <div class="table-wrap"><table class="t pl-st sl-st"><thead><tr><th class="r">#</th><th>Entry</th><th class="r">Trip</th><th class="r" title="10-6-3-0 for where you finish">Seed Line</th>${cols.map(([k, t, tip]) => `<th class="r" title="${tip}">${t}${n(k) ? ` <small>(${n(k)})</small>` : ""}</th>`).join("")}</tr></thead><tbody>
        ${T.rows.map((r) => `<tr class="${r.me ? "me" : ""}"><td class="r num">${r.place}</td><td class="nm">${who(r)}</td><td class="r num"><b class="sl-trip-pts">${pt(r.pts)}</b></td>
          <td class="r num">${pt(r.by.seed || 0)} <small class="ps">${r.seed} pts</small></td>${cols.map(([k]) => `<td class="r num">${pt(sum(r, k))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
        <p class="ps bd">Each game is scored on where you finish: the Seed Line Draft 10, 6, 3, 0; each morning draft 4, 2, 1, 0; each day's bingo 2 to whoever has the most lines (first to a line breaks a tie); each day's props 2, 1; each day's squares 2 to whoever's squares paid most${n("calls") ? "; the weekend's point calls 4, 2, 1, 0" : ""}${pools.length ? `; and ${pools.join(", ")} 6, 3, 1, 0 among you` : ""}. A tie shares the points.</p></section>`;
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
      const E = extras(b), T = tripOf(b, E);
      // what's on right now lives on the Live tab; a line here points there while games are on
      const on = today && today.games.some((g) => !g.final && Date.parse(g.tip) <= Date.now());
      const nudge = on ? `<button type="button" class="sl-nudge" data-tab="live"><b>Games are on.</b> <span>The Live tab has the scores, each side's chance, the game for the TV, and calls.</span></button>` : "";
      return nudge + w2Table(b) + tripTable(b, T) + settleCard(b) + awardsCard(b, T, E) + recapBar(b, T) + wheelCard(b, T) + seed
        + (mornings ? `<section class="card sl-days-t"><div class="mod-h"><h2>Morning drafts</h2><span class="grow"></span><span class="ps">Points that day</span></div><ul class="sl-dl">${mornings}</ul></section>` : "")
        + (bingo ? `<section class="card sl-days-t"><div class="mod-h"><h2>Chaos Bingo</h2><span class="grow"></span><span class="ps">Lines that day</span></div><ul class="sl-dl">${bingo}</ul></section>` : "");
    }
    // today's games with whose team is whose: the board to keep on the TV
    function sweat(b, d, S, tv, calls) {
      const own = K.owners(slOf(b), lotsOf(b)), now = Date.now(), live = liveOf(d.day);
      const tag = (t) => own[t] ? `<span class="sl-own-t" style="--av:${avColor(own[t])}">${esc(first(nameOf(b, own[t])))}</span>` : "";
      const pts = (t, g) => { const l = lotsOf(b).find((x) => x.t.includes(t)); return l ? K.winPts(l.s, g.round) : 0; };
      const rank = (g) => (g.final ? 2 : Date.parse(g.tip) <= now ? 0 : 1);
      // on the TV, the games still to finish
      const left = d.games.filter((g) => !g.final), list = tv && left.length ? left : d.games;
      const rows = list.slice().sort((x, y) => rank(x) - rank(y) || Date.parse(x.tip) - Date.parse(y.tip)).map((g) => {
        // ESPN's live score and clock when it has them (a minute fresher than the pool's), and each side's chance
        const x = live[g.id], on = Date.parse(g.tip) <= now && !g.final, sc = on && x && x.st === "in" && x.sc ? x.sc : [g.ap, g.bp];
        const p = g.final ? null : More.gameProb(g, on ? x : null, spreadOf(g)), close = on && More.close(x);
        const side = (t, s, v, q) => `<span class="sl-sw-t${g.w === t ? " w" : g.w ? " l" : ""}">${seedTag(s)}${logo(t, tv ? 30 : 22)}<b>${tv ? short(t) : name(t)}</b>${tag(t)}${q != null ? `<small class="sl-sw-p${q >= 0.5 ? " fav" : ""}" title="Chance to win">${pct(q)}</small>` : ""}<span class="num sl-sw-s">${v != null && (on || g.final) ? v : ""}</span></span>`;
        const clock = on && x && x.st === "in" ? More.clock(x) : g.status || "";
        return `<li class="${on ? "live" : g.final ? "final" : ""}${close ? " close" : ""}">${side(g.a, g.as, sc[0], p)}${side(g.b, g.bs, sc[1], p == null ? null : 1 - p)}<span class="sl-sw-st">${g.final ? "Final" : on ? `<b>${close ? "Close" : "Live"}</b>${clock ? ` <small>${esc(clock)}</small>` : ""}` : esc(tipTime(g.tip))}${!g.final && own[g.a] && own[g.b] && own[g.a] !== own[g.b] ? `<small>Swing: ${pts(g.a, g)} or ${pts(g.b, g)} pts</small>` : ""}${calls && callable(g) ? `<button type="button" class="btn xs ghost sl-callg" data-slcallg="${esc(g.id)}">Call it</button>` : ""}</span></li>`;
      }).join("");
      const done = d.games.length - left.length;
      return `<section class="card sl-sweat${tv ? " tv" : ""}"><div class="mod-h"><h2>${tv ? (list === left && done ? `Still to finish <small>${done} final</small>` : "Today") : `Today: ${esc(dayName(d.day))}`}</h2><span class="grow"></span><span class="ps">Names are whose Seed Line team it is; the percent is each side's chance</span></div><ul>${rows}</ul></section>`;
    }
    const AV = ["#3B6FF0", "#C2410C", "#10A36B", "#7C4DDB", "#C8102E", "#168AA4", "#B88A14", "#D6336C"];
    const avColor = (id) => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return AV[h % AV.length]; };

    // ---------- the extra games: props, squares, live odds, the Big TV picker, the recap and the wheel ----------
    // (the rules are seedline-more-core.js, FK.slMore)
    const More = window.FK.slMore;
    // the opening weekend's days (Thursday to Sunday): bingo, props and squares run on them
    const opening = (b) => K.days(b.games || []).filter((d) => d.round <= 2);
    const liveOf = (day) => ((st.slSb || {})[day] || {}).by || {};
    // everyone in the trip: the Seed Line order once the draft starts, the pool's members before
    const tripIds = (b) => ((slOf(b).order || []).length ? slOf(b).order : b.members.map((m) => m.id));
    // a game's spread for the live odds: the college hub's ratings, a's minus b's, on a neutral floor
    const spreadOf = (g) => { const A = team(g.a), B = team(g.b); return A && B && A.bpi != null && B.bpi != null ? A.bpi - B.bpi : null; };
    const pct = (p) => (p == null ? "" : p >= 0.995 ? ">99%" : p <= 0.005 ? "<1%" : Math.round(p * 100) + "%");
    // the squares board's colors go by the trip order, so no two people share one
    const ORD = ["#3B6FF0", "#C2410C", "#10A36B", "#7C4DDB"];
    const sqColor = (b, u) => ORD[Math.max(0, tripIds(b).indexOf(u)) % ORD.length];

    // the group's other March Madness pools (Settings), each board kept a minute
    async function loadLinked(b) {
      const ids = slOf(b).linked || [];
      if (!ids.length) return;
      st.slLinked = st.slLinked || {};
      await Promise.all(ids.map(async (id) => {
        const have = st.slLinked[id];
        if (have && Date.now() - have.at < 60e3) return;
        try { const x = await C.rpc("mm_board", { p_pool: id }); st.slLinked[id] = { at: Date.now(), b: x && x.ok ? x : null }; }
        catch (e) { st.slLinked[id] = { at: Date.now(), b: null }; }
      }));
    }
    // a linked pool's standings among the trip: { name, live, rows: [{ id, place }] }, or null if it didn't load
    function linkedRows(id, ids) {
      const x = ((st.slLinked || {})[id] || {}).b;
      if (!x || !x.pool) return null;
      const now = Date.now(), titleDone = (x.games || []).some((g) => g.round === 6 && g.final);
      let rows, done, same = null;
      try {
        const kind = x.pool.kind;
        if (kind === "bracket") { const R = P.mmBracket(x, now); rows = R.rows; done = !!R.done; }
        else if (kind === "five") { const R = P.five(x, now); rows = R.rows; done = !!R.done || titleDone; }
        else if (kind === "calcutta") { const R = P.calcutta(x, now); rows = R.rows; done = titleDone; }
        else if (kind === "bracketology") { const R = P.bracketology(x, now); rows = R.rows; done = !!R.done; }
        else if (kind === "survivor") {
          const R = P.survivor(x, now); rows = R.rows; done = !!R.winners;
          same = (r) => [r.winner ? 1 : 0, r.alive ? 1 : 0, r.out || 99, r.seeds, r.wins].join("|");
        } else return null;
      } catch (e) { return null; }
      const mine = rows.filter((r) => ids.indexOf(r.id) >= 0), out = [];
      mine.forEach((r, i) => {
        const tie = i > 0 && (same ? same(mine[i - 1]) === same(r) : mine[i - 1].place === r.place);
        out.push({ id: r.id, place: tie ? out[i - 1].place : i + 1 });
      });
      return { name: x.pool.name, live: !done, rows: out };
    }

    // ---------- props ----------
    function propsDay(b, day) {
      const d = opening(b).find((x) => x.day === day);
      if (!d) return null;
      const sheet = More.propsFor(day, d.games), ans = ((slOf(b).props || {})[day]) || {};
      return { d, sheet, ans, S: More.propsScore(sheet, d.games, liveOf(day), ans, tripIds(b)), locked: d.first <= Date.now() };
    }
    function propsTab(b) {
      const D = opening(b), msg = msgFor("");
      if (!D.length) return `<div class="pl-note"><b>Props come with the first-round games.</b> Every day of the opening weekend gets a sheet of quick calls that settles itself from the scores.</div>`;
      const day = pickDay(b, "props"), X = propsDay(b, day), uid = meId(b);
      if (!X || !X.sheet.length) return msg + dayBar(b, "props", D) + `<div class="pl-note"><b>That day's sheet comes once its games are set.</b></div>`;
      const mine = X.ans[uid] || {}, n = X.sheet.filter((q) => mine[q.id] != null).length, others = tripIds(b).filter((u) => u !== uid);
      const label = (q, i) => (q.kind === "team" ? short(q.opts[i]) : esc(q.opts[i]));
      const full = (q, i) => (q.kind === "team" ? name(q.opts[i]) : esc(q.opts[i]));
      const items = X.sheet.map((q) => {
        const r = X.S.res[q.id], pick = mine[q.id];
        const opts = q.opts.map((o, i) => {
          const cls = `sl-pop${pick === i ? " mine" : ""}${r.done && r.a === i ? " right" : ""}${r.done && pick === i && r.a !== i ? " wrong" : ""}`;
          const inner = `${q.kind === "team" ? logo(o, 20) : ""}<span>${full(q, i)}</span>`;
          return X.locked ? `<span class="${cls}">${inner}</span>` : `<button type="button" class="${cls}" data-slprop="${esc(day)}|${esc(q.id)}|${i}" aria-pressed="${pick === i}">${inner}</button>`;
        }).join("");
        const theirs = X.locked && others.length ? `<p class="sl-pth">${others.map((u) => { const a = (X.ans[u] || {})[q.id];
          return `<span class="${r.done && a === r.a ? "right" : ""}"><i class="sl-dot" style="--c:${sqColor(b, u)}"></i>${esc(first(nameOf(b, u)))} ${a == null ? `<small>no pick</small>` : `<b>${label(q, a)}</b>`}</span>`; }).join("")}</p>` : "";
        return `<li class="${r.done ? "done" : ""}"><p class="sl-pq">${esc(q.q)}</p><div class="sl-pos">${opts}</div>${theirs}</li>`;
      }).join("");
      const lock = X.locked ? "Locked at the first tip" : `Locks at the first tip, ${esc(tipTime(new Date(X.d.first).toISOString()))}`;
      const board = X.locked ? `<section class="card sl-prow"><div class="mod-h"><h2>${esc(dayName(day))}</h2><span class="grow"></span><span class="ps">${X.S.done ? "Final" : "Settling as the games go"}</span></div>
        <ul class="sl-dl"><li>${X.S.rows.map((r) => `<span class="${X.S.done && r.place === 1 ? "win" : ""}${r.id === uid ? " me" : ""}">${esc(first(nameOf(b, r.id)))} <b class="num">${r.right}</b></span>`).join("")}<small class="ps">right, of ${X.S.rows.length ? X.S.rows[0].settled : 0} settled</small></li></ul></section>` : "";
      return msg + dayBar(b, "props", D) + board + `<section class="card sl-props"><div class="mod-h"><h2>The sheet</h2><span class="grow"></span><span class="ps">${lock}${X.locked ? "" : ` &middot; ${n} of ${X.sheet.length} answered`}</span></div>
        <ol class="sl-pl">${items}</ol><p class="ps bd">A point for every right answer, and the day's best sheet takes 2 trip points (second gets 1). ${X.locked ? "" : "Everyone's answers show at the first tip."}</p></section>`;
    }

    // ---------- day squares ----------
    function squaresOf(b, day) {
      const d = opening(b).find((x) => x.day === day), ids = tripIds(b).slice().sort();
      const deal = d && ids.length ? More.sqDeal(b.pool.id, day, ids) : null;
      return { d, deal, H: More.sqHits(deal, d ? d.games : [], liveOf(day)) };
    }
    function squaresTab(b) {
      const D = opening(b);
      if (!D.length) return `<div class="pl-note"><b>Squares come with the first-round games.</b> A new 10 by 10 board every day of the opening weekend.</div>`;
      const day = pickDay(b, "squares"), X = squaresOf(b, day), uid = meId(b), dl = X.deal, ids = tripIds(b), live = liveOf(day);
      if (!dl) return dayBar(b, "squares", D) + `<div class="pl-note"><b>That day's board isn't dealt yet.</b></div>`;
      const at = (list) => { const o = {}; list.forEach((h) => { (o[h.i] = o[h.i] || []).push(h); }); return o; };
      const hitAt = at(X.H.hits), nowAt = at(X.H.now);
      const cell = (i) => {
        const u = dl.owner[i], hs = hitAt[i] || [], ns = nowAt[i] || [];
        const tip = `${nameOf(b, u)}${hs.length ? ": paid by " + hs.map((h) => `${team(h.g.a).ab || ""} ${h.g.ap}-${h.g.bp} ${team(h.g.b).ab || ""}`).join(", ") : ""}${ns.length ? " (on it now)" : ""}`;
        return `<td class="${u === uid ? "me" : ""}${hs.length ? " hit" : ""}${ns.length ? " now" : ""}" style="--c:${sqColor(b, u)}" title="${esc(tip)}">${hs.length ? `<b>${hs.length > 1 ? hs.length : "&#10003;"}</b>` : `<span>${esc(first(nameOf(b, u)).slice(0, 1))}</span>`}</td>`;
      };
      const grid = `<div class="sl-sqw"><p class="sl-sqx">Better seed's last digit</p><p class="sl-sqy">Worse seed's last digit</p><table class="sl-sqb"><thead><tr><th></th>${dl.cols.map((c) => `<th scope="col">${c}</th>`).join("")}</tr></thead>
        <tbody>${dl.rows.map((rv, r) => `<tr><th scope="row">${rv}</th>${dl.cols.map((cv, c) => cell(r * 10 + c)).join("")}</tr>`).join("")}</tbody></table></div>`;
      const best = Math.max(0, ...ids.map((u) => X.H.byUser[u] || 0));
      const tally = `<ul class="sl-sqt">${ids.map((u) => `<li class="${u === uid ? "me" : ""}"><i class="sl-dot" style="--c:${sqColor(b, u)}"></i>${esc(first(nameOf(b, u)))}<b class="num${best && (X.H.byUser[u] || 0) === best ? " lead" : ""}">${X.H.byUser[u] || 0}</b></li>`).join("")}</ul>`;
      const row = (h, fin) => { const sc = fin ? [h.g.ap, h.g.bp] : live[h.g.id].sc;
        return `<li><span class="sl-sqg">${seedTag(h.g.as)}${short(h.g.a)} <b class="num">${sc[0]}</b><span class="ps">,</span> ${seedTag(h.g.bs)}${short(h.g.b)} <b class="num">${sc[1]}</b></span><span class="sl-own-t" style="--av:${sqColor(b, h.u)}">${esc(first(nameOf(b, h.u)))}</span><small class="ps">${fin ? "Paid" : esc(More.clock(live[h.g.id]) || "Live")}</small></li>`; };
      const games = X.H.now.map((h) => row(h, false)).concat(X.H.hits.map((h) => row(h, true))).join("");
      return dayBar(b, "squares", D) + `<section class="card sl-sq-card"><div class="mod-h"><h2>${esc(dayName(day))}</h2><span class="grow"></span><span class="ps">${X.H.hits.length} of ${X.d.games.length} games paid</span></div><div class="bd">${tally}${grid}</div></section>
        ${games ? `<section class="card sl-sq-games"><div class="mod-h"><h2>Who each game pays</h2><span class="grow"></span><span class="ps">Live games: if it ended now</span></div><ul>${games}</ul></section>` : ""}
        <p class="ps">Every final pays the square where the better seed's last digit meets the worse seed's. The squares and the digits are dealt for the day, the same on every phone. Most squares paid takes the day's 2 trip points.</p>`;
    }

    // ---------- live: close games, win odds and the Big TV picker ----------
    const closeGames = (d) => d.games.filter((g) => !g.final && More.close(liveOf(d.day)[g.id]));
    function closeBanner(b, d, tv) {
      const cg = d ? closeGames(d) : [];
      if (!cg.length) return "";
      const own = K.owners(slOf(b), lotsOf(b)), live = liveOf(d.day);
      return `<section class="sl-close${tv ? " tv" : ""}" role="status"><b class="sl-close-k">Close</b>${cg.map((g) => { const x = live[g.id], who2 = [own[g.a], own[g.b]].filter(Boolean).map((u) => esc(first(nameOf(b, u))));
        return `<span class="sl-close-g">${seedTag(g.as)}${short(g.a)} <b class="num">${x.sc[0]}</b>, ${seedTag(g.bs)}${short(g.b)} <b class="num">${x.sc[1]}</b><small>${esc(More.clock(x))}${who2.length ? " &middot; " + who2.join(" vs ") : ""}</small></span>`; }).join("")}</section>`;
    }
    // the open bingo squares a game can still mark, by what kind of game it is right now
    function reachIds(g, x, p) {
      const out = [], late = x && x.per >= 2;
      if (p != null && late && p > 0.2 && p < 0.8) out.push("close3", "one", "two5", "ot", "mclose");
      if (p != null && (g.as >= 10 || g.bs >= 10) && (g.as >= 10 ? p : 1 - p) > 0.3) out.push("dd", "dog10", "up5", "mdd", "mdog");
      if (p != null && (g.as <= 4 || g.bs <= 4) && (g.as <= 4 ? p : 1 - p) < 0.5) out.push("top4");
      if (x && x.sc) { const gone = 2400 - (More.secsLeft(x) || 0); if (gone > 300 && (x.sc[0] + x.sc[1]) * 2400 / gone >= 160) out.push("t165", "s90", "s100"); }
      return out;
    }
    function tvPicks(b, d) {
      const sl = slOf(b), own = K.owners(sl, lotsOf(b)), am = {}, cards = {}, ids = tripIds(b);
      const X = (sl.am || {})[d.day] ? K.morning(sl.am[d.day], sl.size) : null;
      if (X) Object.keys(X.byUser).forEach((u) => X.byUser[u].forEach((p) => { (am[p.t] = am[p.t] || []).push({ u, cap: X.cap[u] === p.p }); }));
      const Q = squaresOf(b, d.day), card = (u) => (cards[u] = cards[u] || cardOf(b, u, d.day));
      return More.tvPicks(d.games, liveOf(d.day), {
        owners: own, winPts: K.winPts, spread: spreadOf, am, name: (u) => first(nameOf(b, u)),
        reach: (g, x, p) => { const want = reachIds(g, x, p); if (!want.length) return [];
          return ids.filter((u) => { const inIt = own[g.a] === u || own[g.b] === u; return card(u).m.some((s) => !s.on && want.indexOf(s.id) >= 0 && (s.kind !== "mine" || inIt)); }); },
        sq: (g) => { const h = Q.H.now.find((y) => y.g.id === g.id); return h ? h.u : null; }
      });
    }
    // the game to put on: the TV shows just it (today's games sit under it); a phone shows the next three too
    function tvCard(b, d, tv) {
      const L = d ? tvPicks(b, d).slice(0, tv ? 1 : 4) : [];
      if (!L.length) return "";
      const one = (x, big) => { const g = x.g, sc = x.on && x.x && x.x.sc, fav = x.p == null ? null : x.p >= 0.5 ? g.a : g.b;
        const mid = sc ? `<b class="num sl-tvp-sc">${sc[0]}-${sc[1]}</b>` : `<span class="ps sl-tvp-vs">vs</span>`;
        const m = big ? `<span class="sl-tvp-t">${logo(g.a, 44)}<span>${seedTag(g.as)}<b>${short(g.a)}</b></span></span>${mid}<span class="sl-tvp-t">${logo(g.b, 44)}<span>${seedTag(g.bs)}<b>${short(g.b)}</b></span></span>`
          : `<span class="sl-tvp-t">${seedTag(g.as)}${logo(g.a, 22)}<b>${short(g.a)}</b></span>${mid}<span class="sl-tvp-t">${logo(g.b, 22)}<b>${short(g.b)}</b>${seedTag(g.bs)}</span>`;
        return `<div class="sl-tvp-g${big ? " big" : ""}"><div class="sl-tvp-m">${m}</div>
          <p class="sl-tvp-s">${x.on ? esc(More.clock(x.x) || "Live") : "Tips " + esc(tipTime(g.tip))}${fav ? ` &middot; ${short(fav)} ${pct(x.p >= 0.5 ? x.p : 1 - x.p)} to win` : ""}</p>
          ${x.reasons.length ? `<ul class="sl-tvp-r">${x.reasons.map((r) => `<li class="${r.k}">${esc(r.t)}</li>`).join("")}</ul>` : ""}</div>`; };
      return `<section class="card sl-tvp${tv ? " tv" : ""}"><div class="mod-h"><h2>${tv ? "The game to watch" : "Put this on the big TV"}</h2><span class="grow"></span><span class="ps">What the room has riding on it, and how close it is</span></div>
        <div class="bd">${one(L[0], true)}${L.length > 1 ? `<div class="sl-tvp-more">${L.slice(1).map((x) => one(x, false)).join("")}</div>` : ""}</div></section>`;
    }

    /* Close-game alerts: a push from the server (supabase/functions/mm-close) to everyone who turned them on, on each of
       their devices, even with the page closed. This device gets them once it's set up for phone alerts (C.push, the
       same ones as the pool reminders); a device that can't (an iPhone before the site is on its Home Screen) chimes and
       buzzes instead while this page is open. */
    const alertsOn = (b) => (slOf(b).alerts || []).indexOf(meId(b)) >= 0;
    async function alertsSet(on) {
      const r = await C.rpc("mm_sl_alerts", { p_pool: st.code, p_on: on });
      if (r && r.sl) apply(r);
      if (r && r.error) throw new Error(r.error);
    }
    async function alertsToggle(b) {
      if (alertsOn(b)) { await alertsSet(false); st.slAlertMsg = "Close-game alerts are off."; return; }
      // this device first, so the push saying they're on finds it
      let dev = st.pushSt;
      if (C.push && dev === "off") { try { await C.push.on(); dev = st.pushSt = "on"; } catch (e) { dev = st.pushSt = "blocked"; } }
      chime(true);
      await alertsSet(true);
      st.slAlertMsg = dev === "on" ? "Close-game alerts are on. A test one is on its way to this device."
        : dev === "install" ? "Close-game alerts are on. On an iPhone they need the site on your Home Screen: Share, then Add to Home Screen, then open it from there and turn them on again. Until then this page chimes while it's open."
        : dev === "blocked" ? "Close-game alerts are on, but this browser is blocking notifications from the site. Allow them in its settings; until then this page chimes while it's open."
        : "Close-game alerts are on. This browser can't get them, so this page chimes while it's open.";
    }
    function alertsCard(b) {
      const games = (b.games || []).filter((g) => g.round >= 1);
      if (games.length && games.every((g) => g.final)) return "";
      const on = alertsOn(b), others = (slOf(b).alerts || []).filter((u) => u !== meId(b)).map((u) => esc(first(nameOf(b, u))));
      return `<section class="card sl-alerts${on ? " on" : ""}"><div class="bd"><p><b>Close-game alerts</b> <span class="ps">${on ? "On for you" : "A push when a tournament game is within 5 in the last four minutes, or in overtime"}${others.length ? `. On for ${others.join(", ")}` : ""}.</span></p>
        <button type="button" class="btn sm${on ? " ghost" : " go"}" data-slalert aria-pressed="${on}">${on ? "Turn off" : "Turn on"}</button>${st.slAlertMsg ? `<p class="sl-alerts-msg" role="status">${esc(st.slAlertMsg)}</p>` : ""}</div></section>`;
    }
    // a two-note chime (the tap that turned alerts on unlocks the sound)
    function chime(silent) {
      try {
        const A = st.slAudio || (st.slAudio = new (window.AudioContext || window.webkitAudioContext)());
        if (A.state === "suspended") A.resume();
        if (silent) return;
        [[880, 0], [1320, 0.16]].forEach(([f, t]) => { const o = A.createOscillator(), g = A.createGain(); o.frequency.value = f; g.gain.setValueAtTime(0.0001, A.currentTime + t); g.gain.exponentialRampToValueAtTime(0.25, A.currentTime + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, A.currentTime + t + 0.5); o.connect(g).connect(A.destination); o.start(A.currentTime + t); o.stop(A.currentTime + t + 0.55); });
      } catch (e) { /* no sound */ }
    }
    // the page's own buzz, for a device the pushes can't reach: once a game, while the page is open
    async function buzz(b) {
      if (!b || !b.ok || !alertsOn(b) || st.pushSt === "on") return;
      const d = K.days(b.games || []).find((x) => x.day === todayET());
      if (!d || !d.games.some((g) => !g.final && Date.parse(g.tip) <= Date.now())) return;
      await loadSb(d.day, d.games);
      st.slBuzzed = st.slBuzzed || {};
      const fresh = closeGames(d).filter((g) => !st.slBuzzed[g.id]);
      if (!fresh.length) return;
      fresh.forEach((g) => { st.slBuzzed[g.id] = 1; });
      chime();
      try { if (navigator.vibrate) navigator.vibrate([140, 80, 140]); } catch (e) { /* no buzz */ }
    }

    // ---------- the recap and the wheel ----------
    // the trip table with every game in: the Seed Line Draft, mornings and bingo (seedline-core.js), then each day's
    // props and squares and the linked pools
    function extras(b) {
      const ids = tripIds(b), now = Date.now(), props = {}, squares = {}, more = [];
      opening(b).filter((d) => d.first <= now).forEach((d) => {
        const X = propsDay(b, d.day);
        if (X && X.sheet.length && Object.keys(X.ans).length) {
          props[d.day] = X.S;
          more.push({ key: "props:" + d.day, name: d.day, kind: "props", live: !X.S.done, pts: K.placePts(X.S.rows, K.TRIP.props) });
        }
        const Q = squaresOf(b, d.day);
        if (Q.deal) {
          squares[d.day] = Q.H.byUser;
          more.push({ key: "squares:" + d.day, name: d.day, kind: "squares", live: !d.games.every((g) => g.final), pts: K.topPts(Q.H.byUser, ids, K.TRIP.squares) });
        }
      });
      (slOf(b).linked || []).forEach((id) => {
        const L = linkedRows(id, ids);
        if (L && L.rows.length) more.push({ key: "pool:" + id, name: L.name, kind: "pool", live: L.live, pts: K.placePts(L.rows, K.TRIP.pool) });
      });
      // the weekend's point calls, all as one event, once one has settled
      const CS = More.callsScore(slOf(b).calls, b.games || [], ids);
      if (CS.counted) more.push({ key: "calls:weekend", name: "Calls", kind: "calls", live: CS.open > 0, pts: K.placePts(CS.rows, K.TRIP.calls) });
      return { props, squares, more };
    }
    function awardsOf(b, T, E) {
      const sl = slOf(b), lots = lotsOf(b), S = K.standings(b, lots), all = K.days(b.games || []);
      const mornings = Object.keys(sl.am || {}).sort().map((day) => { const d = all.find((x) => x.day === day); if (!d) return null; const lb = amLines(b, d), stats = {}; Object.keys(lb).forEach((k) => { stats[k] = lb[k].fp; }); return { day, R: K.morningScore(b, day, stats) }; }).filter(Boolean);
      const bingo = {}; opening(b).filter((d) => d.first <= Date.now()).forEach((d) => { const o = {}; tripIds(b).forEach((u) => { o[u] = cardOf(b, u, d.day).L.n; }); bingo[d.day] = o; });
      return More.awards({ ids: tripIds(b), name: (u) => nameOf(b, u), S, T, games: (b.games || []).filter((g) => g.round >= 1), owners: K.owners(sl, lots), mornings, bingo, props: E.props, squares: E.squares });
    }
    function awardsCard(b, T, E, tv) {
      const A = awardsOf(b, T, E);
      if (A.length < 2) return "";
      return `<section class="card sl-aw${tv ? " tv" : ""}"><div class="mod-h"><h2>${weekendOver(b) ? "The weekend's awards" : "Awards so far"}</h2></div><ul>${A.map((a) => `<li class="${a.k}"><small>${esc(a.t)}</small><span class="sl-aw-who">${who({ id: a.u, name: nameOf(b, a.u) })}</span><span class="ps">${esc(a.v)}</span></li>`).join("")}</ul></section>`;
    }
    const weekendOver = (b) => { const D = opening(b); return D.length > 0 && D.every((d) => d.games.length && d.games.every((g) => g.final)); };
    // the last-place wheel: the server picks the spot, and every screen turns to it
    const SPIN_MS = 6000;
    function wheelSvg(items, spin, key) {
      const n = items.length, R = 100, seg = 360 / n, k = n % 8 === 1 ? 7 : 8;
      const xy = (deg, r) => { const a = (deg - 90) * Math.PI / 180; return [(r * Math.cos(a)).toFixed(2), (r * Math.sin(a)).toFixed(2)]; };
      const wedge = (i) => { const [x0, y0] = xy(i * seg, R), [x1, y1] = xy((i + 1) * seg, R); return `<path d="M0,0 L${x0},${y0} A${R},${R} 0 ${seg > 180 ? 1 : 0} 1 ${x1},${y1} Z" fill="${AV[i % k]}"/>`; };
      // a spin that landed on a spot that's still there turns to it (the pointer is at 3 o'clock): five turns and then
      // the spot, or straight to it for an old one
      const hit = spin && items[spin.i] === spin.what ? spin.i : null, to = hit == null ? 0 : 90 - (hit + 0.5) * seg;
      // each label runs along its wedge, turned so it doesn't read upside down where the wheel stops
      const label = (i) => { const mid = (i + 0.5) * seg, [x, y] = xy(mid, 57), t = items[i].length > 19 ? items[i].slice(0, 18) + "…" : items[i], on = (((mid + to) % 360) + 360) % 360;
        return `<text x="${x}" y="${y}" transform="rotate(${(on > 180 ? mid + 90 : mid - 90).toFixed(1)} ${x} ${y})">${esc(t)}</text>`; };
      const seen = spin && key ? (st.slSpinSeen = st.slSpinSeen || {})[key] : null, left = seen ? SPIN_MS - (Date.now() - seen) : 0;
      const style = hit == null ? "" : left > 0 ? `--to:${(to - 1800).toFixed(1)}deg;animation-delay:${((left - SPIN_MS) / 1000).toFixed(2)}s` : `transform:rotate(${to.toFixed(1)}deg)`;
      return `<svg class="sl-wh-svg" viewBox="-104 -104 222 208" role="img" aria-label="The wheel: ${esc(items.join(", "))}"><g class="sl-wh-rot${left > 0 ? " go" : ""}" style="${style}">${items.map((_, i) => wedge(i)).join("")}${items.map((_, i) => label(i)).join("")}</g>
        <circle r="10" class="sl-wh-hub"/><path class="sl-wh-ptr" d="M116,-10 L116,10 L93,0 Z"/></svg>`;
    }
    // a spin this screen hasn't shown yet starts its six seconds when it first sees it (the server's clock can be off)
    function spinFresh(b) {
      const sp = slOf(b).spin;
      if (!sp || !sp.at || Date.now() - Date.parse(sp.at) > 90e3) return null;
      st.slSpinSeen = st.slSpinSeen || {};
      const key = sp.at;
      if (!st.slSpinSeen[key]) { st.slSpinSeen[key] = Date.now(); setTimeout(redraw, SPIN_MS + 50); setTimeout(redraw, SPIN_MS + 15000); }
      const age = Date.now() - st.slSpinSeen[key];
      return age < SPIN_MS + 15000 ? { sp, key, spinning: age < SPIN_MS } : null;
    }
    function wheelCard(b, T) {
      const sl = slOf(b), items = sl.wheel || [];
      if (items.length < 2) return isOwner(b) ? `<section class="card sl-wh"><div class="mod-h"><h2>The last-place wheel</h2></div><div class="bd"><p class="ps">Write the penalties in Settings, and whoever's last in the trip standings spins for one.</p></div></section>` : "";
      const last = T.rows.length > 1 ? T.rows[T.rows.length - 1] : null, F = spinFresh(b), sp = sl.spin;
      // the spins before the last one
      const hist = (sl.spins || []).slice(0, -1).slice(-3).reverse().map((x) => `<li><b>${esc(x.loser ? first(nameOf(b, x.loser)) : "A spin")}</b>: ${esc(x.what || "")} <small class="ps">${esc(new Date(x.at).toLocaleString("en-US", Object.assign({ weekday: "short", hour: "numeric", minute: "2-digit" }, ET)))}</small></li>`).join("");
      const whose = sp && sp.loser ? esc(first(nameOf(b, sp.loser))) : "";
      const res = sp ? `<p class="sl-wh-res${F && F.spinning ? " wait" : ""}"><small>${F && F.spinning ? `Spinning${whose ? " for " + whose : ""}` : whose ? `${whose}'s spin` : "The last spin"}</small><b>${F && F.spinning ? "&hellip;" : esc(sp.what || "")}</b></p>` : "";
      return `<section class="card sl-wh"><div class="mod-h"><h2>The last-place wheel</h2><span class="grow"></span><span class="ps">${last ? `In last: ${esc(first(last.name))}` : ""}</span></div>
        <div class="bd sl-wh-bd">${wheelSvg(items, sp, F ? F.key : null)}<div class="sl-wh-side">${res}
          <button type="button" class="btn go" data-slspin="${esc(last ? last.id : "")}"${F && F.spinning ? " disabled" : ""}>${last ? `Spin for ${esc(first(last.name))}` : "Spin the wheel"}</button>
          ${hist ? `<ul class="sl-wh-h">${hist}</ul>` : ""}</div></div></section>`;
    }
    // the TV: a spin takes over the screen until a few seconds after it lands
    function spinOverlay(b) {
      const F = spinFresh(b), items = slOf(b).wheel || [];
      if (!F || items.length < 2) return "";
      return `<div class="sl-spin-ov" role="status"><p class="sl-tv-k">${F.sp.loser ? `${esc(nameOf(b, F.sp.loser))} is last` : "The wheel"}</p>${wheelSvg(items, F.sp, F.key)}
        <p class="sl-spin-res${F.spinning ? " wait" : ""}">${F.spinning ? "&hellip;" : esc(F.sp.what || "")}</p></div>`;
    }

    // ---------- the Live tab: the game for the TV, the day's games as they go, calls and bets ----------
    function liveTab(b) {
      const D = K.days(b.games || []);
      if (!D.length) return `<div class="pl-note"><b>The Live tab fills in once the games are set.</b> It picks the game for the big TV, shows every game's odds as it goes, and keeps the room's calls and side bets.</div>`;
      const d = D.find((x) => x.day === pickDay(b, "live"));
      return msgFor("") + dayBar(b, "live", D) + closeBanner(b, d) + tvCard(b, d) + callsCard(b, d) + (d ? sweat(b, d, null, false, true) : "") + alertsCard(b);
    }
    // a game takes calls until its last four minutes (or overtime); a custom bet any time until someone takes it
    const lateOf = (x) => !!(x && (x.st === "post" || (x.st === "in" && (x.per > 2 || (x.per === 2 && (x.clk || 0) <= 240)))));
    const callable = (g) => !!(g && g.a && g.b && !g.final && !lateOf(liveOf(g.day)[g.id]));
    const tName = (t) => team(t).ab || team(t).n || "TBD";
    // cents as dollars: $2,400 or $212.47
    const usd = (c) => { const v = Math.round(+c || 0), a = Math.abs(v), r = a % 100; return (v < 0 ? "\u2212" : "") + "$" + Math.floor(a / 100).toLocaleString("en-US") + (r ? "." + String(r).padStart(2, "0") : ""); };
    const andJoin = (xs) => (xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1]);
    const signed = (v) => (v > 0 ? "+" + v : v < 0 ? "\u2212" + -v : "0");
    // a game in one line: seeds, teams, the score once it's on, and the clock, the final or the tip
    function gameLine(g) {
      const x = liveOf(g.day)[g.id], on = !g.final && x && x.st === "in" && x.sc, sc = g.final ? [g.ap, g.bp] : on ? x.sc : null;
      return `<span class="sl-gl">${seedTag(g.as)}${short(g.a)}${sc ? ` <b class="num">${sc[0]}</b>` : ""}<span class="ps">, </span>${seedTag(g.bs)}${short(g.b)}${sc ? ` <b class="num">${sc[1]}</b>` : ""}</span> <small class="ps">${g.final ? "Final" : on ? esc(More.clock(x) || "Live") : esc(tipTime(g.tip))}</small>`;
    }
    function callItem(b, c, gById, uid, owner) {
      const g = c.g ? gById[c.g] : null, T = More.callText(c, tName, g), R = More.callResult(c, b.games || []);
      const x = g ? liveOf(g.day)[g.id] : null, p = R.done ? null : More.callProb(c, g, x, g ? spreadOf(g) : null);
      const takers = c.takers || [], mine = c.by === uid, onIt = takers.some((y) => y.u === uid), money = (+c.stake || 0) > 0;
      const stake = money ? `$${esc(c.stake)}${c.to ? ` with ${c.to === uid ? "you" : esc(first(nameOf(b, c.to)))}` : ""}` : "Trip point";
      const canTake = !R.done && !mine && !onIt && (!money || (!takers.length && (!c.to || c.to === uid))) && (c.kind === "custom" || callable(g));
      const canOff = !R.done && ((mine && !takers.length) || owner), ownOff = mine && !takers.length;
      const canSettle = c.kind === "custom" && !R.done && takers.length > 0 && (mine || onIt || owner);
      const them = andJoin(takers.map((y) => (y.u === uid ? "you" : esc(first(nameOf(b, y.u))))));
      const side = takers.length ? `${them.charAt(0).toUpperCase() + them.slice(1)} ${takers.length === 1 && takers[0].u !== uid ? "has" : "have"} the other side: ${esc(T.take)}`
        : money && c.to ? `Offered to ${c.to === uid ? "you" : esc(first(nameOf(b, c.to)))}. The other side: ${esc(T.take)}` : `The other side: ${esc(T.take)}`;
      const res = R.done ? `<span class="sl-res ${R.w}">${R.w === "push" ? "Push" : R.w === "by" ? "Hit" : "Missed"}</span>` : "";
      const chance = p != null ? `<span class="sl-call-p" title="The chance it hits, as the game stands"><b class="num">${pct(p)}</b><small>to hit</small></span>` : "";
      const armed = st.slArmOff === c.id;
      return `<li class="sl-call${R.done ? " done" : ""}${mine ? " mine" : ""}${onIt ? " on" : ""}">
        <div class="sl-call-m"><p class="sl-call-t"><b>${esc(first(nameOf(b, c.by)))}</b> <span>${esc(T.by)}</span> <span class="sl-chip${money ? " money" : ""}">${stake}</span></p>
          ${g ? `<p class="sl-call-g">${gameLine(g)}</p>` : ""}<p class="sl-call-w">${side}</p></div>
        <div class="sl-call-a">${res || chance}
          ${canTake ? `<button type="button" class="btn xs go" data-sltake="${esc(c.id)}">${money ? `Take it for $${esc(c.stake)}` : "Take it"}</button>` : ""}
          ${canSettle ? `<span class="sl-settle"><small>Who won it?</small><button type="button" class="btn xs" data-slsettle="${esc(c.id)}|by">It happened</button><button type="button" class="btn xs" data-slsettle="${esc(c.id)}|take">It didn't</button><button type="button" class="btn xs ghost" data-slsettle="${esc(c.id)}|push">Push</button></span>` : ""}
          ${canOff ? `<button type="button" class="${ownOff ? "btn xs ghost" : "sl-off"}${armed ? " danger" : ""}" data-sloff="${esc(c.id)}">${armed ? "Tap again: call it off" : "Call it off"}</button>` : ""}</div></li>`;
    }
    function callsCard(b, d) {
      const sl = slOf(b), uid = meId(b), owner = isOwner(b), calls = sl.calls || [], games = b.games || [], gById = {};
      games.forEach((g) => { gById[g.id] = g; });
      const live = [], done = [];
      calls.forEach((c) => { (More.callResult(c, games).done ? done : live).push(c); });
      const item = (c) => callItem(b, c, gById, uid, owner);
      const CS = More.callsScore(calls, games, tripIds(b)), L = More.ledger(calls, games);
      const units = CS.counted ? `<p class="sl-units"><small>Point calls</small><span class="sl-un">${CS.rows.map((r) => `<span class="${r.id === uid ? "me" : ""}">${esc(first(nameOf(b, r.id)))} <b class="num">${signed(r.units)}</b></span>`).join("")}</span></p>` : "";
      const up = Object.keys(L.net).filter((u) => L.net[u]).sort((x, y) => L.net[y] - L.net[x]);
      const owe = up.length ? `<p class="sl-units"><small>Money bets</small><span class="sl-un">${up.map((u) => `<span class="${u === uid ? "me" : ""}">${esc(first(nameOf(b, u)))} <b class="num">${L.net[u] > 0 ? "+" : ""}${usd(L.net[u] * 100)}</b></span>`).join("")}</span></p>` : "";
      return `<section class="card sl-calls" id="sl-calls"><div class="mod-h"><h2>Calls and bets</h2><span class="grow"></span><button type="button" class="btn sm${st.slCallOpen ? " ghost" : " go"}" data-slcallopen aria-expanded="${!!st.slCallOpen}">${st.slCallOpen ? "Close" : "Make a call"}</button></div>
        ${msgFor("calls")}${st.slCallOpen ? callForm(b, d) : ""}
        ${live.length ? `<ul class="sl-cl">${live.slice().reverse().map(item).join("")}</ul>` : st.slCallOpen ? "" : `<p class="bd ps">No calls on yet. Call a side or the total on any game for a trip point, or bet anyone in the pool on anything for money.</p>`}
        ${done.length ? `<details class="sl-cdone"${st.slDoneOpen ? " open" : ""}><summary data-slcdone>Settled <small class="ps">${done.length}</small></summary><ul class="sl-cl">${done.slice().reverse().slice(0, 40).map(item).join("")}</ul></details>` : ""}
        ${units || owe ? `<div class="sl-unitw">${units}${owe}</div>` : ""}</section>`;
    }
    // the call the form describes so far, as the server would keep it
    function draftCall() {
      const kind = fv("call.kind", "side");
      return { kind, g: fv("call.g", ""), t: fv("call.t", ""), n: kind === "side" ? Math.max(1, Math.floor(+fv("call.n", "1") || 1)) : fv("call.line", ""), ou: fv("call.ou", "o"), text: fv("call.text", "") };
    }
    // the words under the form: what you're calling, what whoever takes it is calling, and the chance as it stands
    function callPreview(b) {
      const c = draftCall(), g = (b.games || []).find((x) => x.id === c.g);
      if (c.kind === "custom") return c.text.trim().length >= 3 ? `You: <b>${esc(c.text.trim())}</b>. Whoever takes it: it doesn't happen. You settle it between you.` : "Say what the bet is, and who settles it is whoever's in it.";
      if (!g) return "";
      if (c.kind === "side" && !c.t) return "Pick a side.";
      if (c.kind === "total" && !/^\d{2,3}(\.5)?$/.test(String(c.n).trim())) return `Set a line, like 140.5.${paceLine(g)}`;
      const T = More.callText(Object.assign({}, c, { n: c.kind === "total" ? +c.n : c.n }), tName, g), p = More.callProb(Object.assign({}, c, { n: +c.n }), g, liveOf(g.day)[g.id], spreadOf(g));
      return `You: <b>${esc(T.by)}</b>. Whoever takes it: ${esc(T.take)}.${p != null ? ` About <b>${pct(p)}</b> to hit as it stands.` : ""}${c.kind === "total" ? paceLine(g) : ""}`;
    }
    // a live game's scoring pace, to set a total by
    function paceLine(g) {
      const x = liveOf(g.day)[g.id];
      if (!x || x.st !== "in" || !x.sc) return "";
      const secs = More.secsLeft(x), pts = x.sc[0] + x.sc[1], gone = x.per <= 2 ? 2400 - secs : 2400 + 300 * (x.per - 2) - secs;
      return gone >= 120 ? ` On pace for about ${Math.round(pts + ((pts + 35) / (gone + 600)) * secs)}.` : "";
    }
    function callForm(b, d) {
      const uid = meId(b), kind = fv("call.kind", "side"), money = kind === "custom" || fv("call.money", "0") === "1";
      const games = (d ? d.games : []).filter(callable);
      st.slF = st.slF || {};
      if (kind !== "custom" && !games.some((g) => g.id === st.slF["call.g"])) {
        // start on a game that's on, else the next to tip
        const on = games.find((g) => liveOf(g.day)[g.id] && liveOf(g.day)[g.id].st === "in");
        st.slF["call.g"] = (on || games[0] || {}).id || "";
      }
      const g = games.find((x) => x.id === st.slF["call.g"]);
      if (g && [g.a, g.b].indexOf(fv("call.t", "")) < 0) st.slF["call.t"] = "";
      const seg = (key, val, label, dflt) => `<button type="button" data-slset="${key}|${esc(val)}" aria-pressed="${fv(key, dflt) === val}">${label}</button>`;
      const others = b.members.filter((m) => m.id !== uid);
      const gameSel = kind === "custom" ? "" : games.length ? `<label class="sl-fl-w">Game<select id="sl-c-g" name="g" data-slf="call.g">${games.map((x) => `<option value="${esc(x.id)}"${x.id === st.slF["call.g"] ? " selected" : ""}>${esc(`${x.as || ""} ${tName(x.a)} vs ${x.bs || ""} ${tName(x.b)}`.trim())}${liveOf(x.day)[x.id] && liveOf(x.day)[x.id].st === "in" && liveOf(x.day)[x.id].sc ? `, ${liveOf(x.day)[x.id].sc.join("-")} ${esc(More.clock(liveOf(x.day)[x.id]))}` : `, ${esc(tipTime(x.tip))}`}</option>`).join("")}</select></label>`
        : `<p class="ps sl-fl-w">No games left to call ${d && d.day === todayET() ? "today" : "that day"}: calls close in a game's last four minutes. A bet on anything else still works.</p>`;
      const what = kind === "side" ? (g ? `<div class="sl-fl-w"><span class="sl-fl-l">Side</span><div class="sl-pos">${[g.a, g.b].map((t) => `<button type="button" class="sl-pop${fv("call.t", "") === t ? " mine" : ""}" data-slset="call.t|${esc(t)}" aria-pressed="${fv("call.t", "") === t}">${logo(t, 20)}<span>${short(t)}</span></button>`).join("")}</div></div>
          <label class="sl-fl-n">Wins by at least<input id="sl-c-n" name="n" data-slf="call.n" data-slprev type="number" min="1" max="40" inputmode="numeric" value="${esc(fv("call.n", "1"))}"></label>` : "")
        : kind === "total" ? (g ? `<div class="sl-fl-w"><span class="sl-fl-l">Total points</span><div class="seg">${seg("call.ou", "o", "Over", "o")}${seg("call.ou", "u", "Under", "o")}</div></div>
          <label class="sl-fl-n">Line<input id="sl-c-line" name="line" data-slf="call.line" data-slprev inputmode="decimal" placeholder="140.5" value="${esc(fv("call.line", ""))}" autocomplete="off"></label>` : "")
        : `<label class="sl-fl-w">The bet<input id="sl-c-text" name="text" data-slf="call.text" data-slprev maxlength="90" placeholder="Nick finishes the 48-ounce steak" value="${esc(fv("call.text", ""))}" autocomplete="off"></label>`;
      const stake = `${kind === "custom" ? "" : `<div class="sl-fl-w"><span class="sl-fl-l">For</span><div class="seg">${seg("call.money", "0", "A trip point", "0")}${seg("call.money", "1", "Money", "0")}</div></div>`}
        ${money ? `<label class="sl-fl-n">Dollars<input id="sl-c-amt" name="amt" data-slf="call.amt" type="number" min="1" max="9999" inputmode="numeric" placeholder="20" value="${esc(fv("call.amt", ""))}"></label>
          <label class="sl-fl-w">Offered to<select id="sl-c-to" name="to" data-slf="call.to"><option value="">Anyone in the pool</option>${others.map((m) => `<option value="${esc(m.id)}"${fv("call.to", "") === m.id ? " selected" : ""}>${esc(m.name)}</option>`).join("")}</select></label>` : ""}`;
      return `<form id="sl-callf" class="sl-cf bd" autocomplete="off"><div class="seg sl-ck">${seg("call.kind", "side", "A side", "side")}${seg("call.kind", "total", "The total", "side")}${seg("call.kind", "custom", "Anything", "side")}</div>
        <div class="sl-cf-g">${gameSel}${what}${stake}</div>
        <p class="sl-cprev" id="sl-c-prev" aria-live="polite">${callPreview(b)}</p>
        <div class="pl-row"><button class="btn go">Make the call</button><span class="ps">${kind === "custom" ? "Money only, settled by the two of you." : money ? "One person takes a money bet." : "Anyone can take it. Each taker is a trip point one way or the other at the final."}</span></div></form>`;
    }

    // ---------- the Trip tab: where you're staying, the schedule, flights and what to bring ----------
    const hm = (t) => { if (!t) return ""; const [h, m] = String(t).split(":").map(Number); return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "am" : "pm"}`; };
    const mapUrl = (q) => "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(q);
    const when = (x) => (x && x.at ? `${dayName(x.at.slice(0, 10))}, ${hm(x.at.slice(11, 16))}` : "");
    const input = (key, name, attrs, val) => `<input id="sl-f-${key.replace(/\./g, "-")}" name="${name}" data-slf="${key}" value="${esc(fv(key, val || ""))}" ${attrs}>`;
    function tripTab(b) {
      const tr = slOf(b).trip || {}, uid = meId(b);
      return stayCard(b, tr) + planCard(b, tr) + flightsCard(b, tr, uid) + costsCard(b, tr, uid) + bringCard(b, tr, uid) + `<p class="ps">Everyone in the pool can see the trip plan and change it.</p>`;
    }
    function stayCard(b, tr) {
      const s = tr.stay, edit = st.slEdit === "stay" || !s || !(s.name || s.addr);
      const view = `<div class="bd sl-stay"><p class="sl-stay-n">${esc(s && s.name ? s.name : "The place")}</p>
        ${s && s.addr ? `<p><a href="${esc(mapUrl(s.addr))}" target="_blank" rel="noopener">${esc(s.addr)}</a></p>` : ""}
        ${s && (s.in || s.out) ? `<p class="ps">${s.in ? "Check in " + esc(dayName(s.in)) : ""}${s.in && s.out ? ", check out " : s.out ? "Check out " : ""}${s.out ? esc(dayName(s.out)) : ""}</p>` : ""}
        ${s && s.note ? `<p class="sl-stay-note">${esc(s.note).replace(/\n/g, "<br>")}</p>` : ""}</div>`;
      const v = (k) => (s && s[k]) || "";
      const form = `<form id="sl-stayf" class="sl-f bd">
        <label class="sl-fl-w">Name${input("stay.name", "name", 'maxlength="80" placeholder="The house off the Strip" autocomplete="off"', v("name"))}</label>
        <label class="sl-fl-w">Address${input("stay.addr", "addr", 'maxlength="140" placeholder="Street, city" autocomplete="off"', v("addr"))}</label>
        <label class="sl-fl-n">Check in${input("stay.in", "in", 'type="date"', v("in"))}</label>
        <label class="sl-fl-n">Check out${input("stay.out", "out", 'type="date"', v("out"))}</label>
        <label class="sl-fl-w sl-fl-full">Notes<textarea id="sl-f-stay-note" name="note" data-slf="stay.note" rows="3" maxlength="300" placeholder="Parking, the door, who's in which room">${esc(fv("stay.note", v("note")))}</textarea></label>
        <div class="pl-row sl-fl-full"><button class="btn sm go">Save</button>${s && (s.name || s.addr) ? `<button type="button" class="btn sm ghost" data-sledit="">Cancel</button>` : ""}</div></form>`;
      return `<section class="card sl-stay-c"><div class="mod-h"><h2>Where you're staying</h2><span class="grow"></span>${!edit ? `<button type="button" class="btn xs ghost" data-sledit="stay">Edit</button>` : ""}</div>${msgFor("stay")}${edit ? form : view}</section>`;
    }
    function planCard(b, tr) {
      const list = (tr.plan || []).slice().sort((x, y) => (x.day + (x.time || "99")).localeCompare(y.day + (y.time || "99"))), byDay = {};
      list.forEach((p) => { (byDay[p.day] = byDay[p.day] || []).push(p); });
      const days = Object.keys(byDay).sort(), open = st.slOpenF === "plan";
      const item = (p) => `<li><span class="sl-pt num">${esc(hm(p.time))}</span><span class="sl-pw"><b>${esc(p.what)}</b>${p.where ? `<a href="${esc(mapUrl(p.where))}" target="_blank" rel="noopener">${esc(p.where)}</a>` : ""}${p.note ? `<small class="ps">${esc(p.note)}</small>` : ""}</span><button type="button" class="sl-rm" data-slplanrm="${esc(p.id)}" aria-label="Take ${esc(p.what)} off the schedule" title="Take it off the schedule">&times;</button></li>`;
      const dflt = (tr.stay && tr.stay.in) || (opening(b)[0] || {}).day || todayET();
      const form = `<form id="sl-planf" class="sl-f bd">
        <label class="sl-fl-n">Day${input("plan.day", "day", 'type="date" required', dflt)}</label>
        <label class="sl-fl-n">Time${input("plan.time", "time", 'type="time"')}</label>
        <label class="sl-fl-w">What${input("plan.what", "what", 'maxlength="60" placeholder="Dinner" required autocomplete="off"')}</label>
        <label class="sl-fl-w">Where${input("plan.where", "where", 'maxlength="80" placeholder="The restaurant, or an address" autocomplete="off"')}</label>
        <label class="sl-fl-w sl-fl-full">Note${input("plan.note", "note", 'maxlength="200" placeholder="Reservation under Dave, table for 4" autocomplete="off"')}</label>
        <div class="pl-row sl-fl-full"><button class="btn sm go">Add it</button><button type="button" class="btn sm ghost" data-slopen="plan">Cancel</button></div></form>`;
      return `<section class="card sl-plan"><div class="mod-h"><h2>The schedule</h2><span class="grow"></span>${open ? "" : `<button type="button" class="btn xs${list.length ? " ghost" : " go"}" data-slopen="plan">Add</button>`}</div>${msgFor("plan")}
        ${days.length ? `<div class="sl-pdl">${days.map((day) => `<h3>${esc(dayName(day))}</h3><ul>${byDay[day].map(item).join("")}</ul>`).join("")}</div>` : open ? "" : `<p class="bd ps">Nothing on it yet: dinner reservations, tee times, when to leave for the sportsbook.</p>`}${open ? form : ""}</section>`;
    }
    function flightsCard(b, tr, uid) {
      const A = More.arrivals(tr.flights || {}, tripIds(b)), mine = (tr.flights || {})[uid] || {}, open = st.slOpenF === "flight";
      const leg = (x, label) => `<span class="sl-leg"><small>${label}</small>${x && x.at ? `<b>${esc(when(x))}</b>` : `<span class="ps">Not yet</span>`}${x && (x.fl || x.note) ? `<span class="ps">${esc([x.fl, x.note].filter(Boolean).join(", "))}</span>` : ""}</span>`;
      const rows = A.list.map((x) => `<li class="${x.u === uid ? "me" : ""}"><span class="sl-fw">${who({ id: x.u, name: nameOf(b, x.u), me: x.u === uid })}</span>${leg(x.arr, "Lands")}${leg(x.dep, "Leaves")}</li>`).join("");
      const rides = A.rides.map((r) => `<p class="sl-ride"><b>${r.map((u) => esc(first(nameOf(b, u)))).join(", ").replace(/, ([^,]*)$/, " and $1")}</b> land within an hour of each other: share the ride in.</p>`).join("");
      const at = (k, x) => (x && x.at) || "";
      const form = `<form id="sl-flightf" class="sl-f bd">
        <label class="sl-fl-n">You land${input("fl.arr", "arr", 'type="datetime-local"', at("arr", mine.arr))}</label>
        <label class="sl-fl-n">Flight${input("fl.arrfl", "arrfl", 'maxlength="24" placeholder="AA 1432" autocomplete="off"', (mine.arr || {}).fl)}</label>
        <label class="sl-fl-n">You leave${input("fl.dep", "dep", 'type="datetime-local"', at("dep", mine.dep))}</label>
        <label class="sl-fl-n">Flight${input("fl.depfl", "depfl", 'maxlength="24" placeholder="AA 2210" autocomplete="off"', (mine.dep || {}).fl)}</label>
        <p class="ps sl-fl-full">Local times where you're going.</p>
        <div class="pl-row sl-fl-full"><button class="btn sm go">Save</button><button type="button" class="btn sm ghost" data-slopen="flight">Cancel</button></div></form>`;
      return `<section class="card sl-flights"><div class="mod-h"><h2>Flights</h2><span class="grow"></span>${open ? "" : `<button type="button" class="btn xs${mine.arr ? " ghost" : " go"}" data-slopen="flight">${mine.arr || mine.dep ? "Change yours" : "Add yours"}</button>`}</div>${msgFor("flight")}
        ${open ? form : ""}<ul class="sl-fll">${rows}</ul>${rides ? `<div class="bd sl-rides">${rides}</div>` : ""}</section>`;
    }
    // the trip's shared costs: who paid for what and who it's split between; Settle up (Standings) nets it with the bets
    const splitOf = (b) => { const v = (st.slF || {})["cost.split"]; return v == null ? b.members.map((m) => m.id) : v ? v.split(",") : []; };
    function costsCard(b, tr, uid) {
      const list = tr.costs || [], X = More.costs(list, []), open = st.slOpenF === "cost", owner = isOwner(b), n = b.members.length;
      const splitWords = (x) => (x.split.length === n ? `split ${n} ways` : x.split.length === 1 ? `all on ${x.split[0] === uid ? "you" : esc(first(nameOf(b, x.split[0])))}` : `split between ${andJoin(x.split.map((u) => (u === uid ? "you" : esc(first(nameOf(b, u))))))}`);
      const each = (x) => (x.split.length > 1 ? `, ${x.c % x.split.length ? "about " : ""}${usd(Math.round(x.c / x.split.length))} each` : "");
      const item = (x) => `<li><span class="sl-cw"><b>${esc(x.what)}</b><small class="ps">${x.paid === uid ? "You" : esc(first(nameOf(b, x.paid)))} paid, ${splitWords(x)}${each(x)}</small></span><b class="num sl-camt">${usd(x.c)}</b>
        ${owner || x.by === uid || x.paid === uid ? `<button type="button" class="sl-rm" data-slcostrm="${esc(x.id)}" aria-label="Take ${esc(x.what)} off the costs" title="Take it off">&times;</button>` : `<span class="sl-rm-sp"></span>`}</li>`;
      const sp = splitOf(b);
      const form = `<form id="sl-costf" class="sl-f bd">
        <label class="sl-fl-w">What${input("cost.what", "what", 'maxlength="60" placeholder="The house, groceries, the Uber XL" required autocomplete="off"')}</label>
        <label class="sl-fl-n">Amount${input("cost.amt", "amt", 'inputmode="decimal" placeholder="842.50" required autocomplete="off"')}</label>
        <label class="sl-fl-n">Paid by<select id="sl-f-cost-paid" name="paid" data-slf="cost.paid">${b.members.map((m) => `<option value="${esc(m.id)}"${fv("cost.paid", uid) === m.id ? " selected" : ""}>${esc(m.id === uid ? "You" : m.name)}</option>`).join("")}</select></label>
        <div class="sl-fl-w sl-fl-full"><span class="sl-fl-l">Split between</span><div class="sl-pos">${b.members.map((m) => `<button type="button" class="sl-pop${sp.includes(m.id) ? " mine" : ""}" data-slsplit="${esc(m.id)}" aria-pressed="${sp.includes(m.id)}">${esc(m.id === uid ? "You" : first(m.name))}</button>`).join("")}</div></div>
        <div class="pl-row sl-fl-full"><button class="btn sm go">Add it</button><button type="button" class="btn sm ghost" data-slopen="cost">Cancel</button></div></form>`;
      const mine = X.share[uid] || 0;
      return `<section class="card sl-costs"><div class="mod-h"><h2>Shared costs</h2><span class="grow"></span>${X.total ? `<span class="ps">${usd(X.total)} so far</span>` : ""}${open ? "" : `<button type="button" class="btn xs${list.length ? " ghost" : " go"}" data-slopen="cost">Add</button>`}</div>${msgFor("cost")}
        ${list.length ? `<ul class="sl-costl">${list.slice().reverse().map(item).join("")}</ul>` : open ? "" : `<p class="bd ps">The house, the groceries, the rides: put in who paid and who it's split between, and Settle up on Standings works out who owes who, money bets included.</p>`}
        ${open ? form : ""}${list.length ? `<p class="bd ps sl-cfoot">Your share so far: <b>${usd(mine)}</b>. <button type="button" class="sl-off" data-tab="standings">Settle up is on Standings</button>, with the money bets.</p>` : ""}</section>`;
    }
    function bringCard(b, tr, uid) {
      const list = (tr.bring || []).slice().sort((x, y) => (x.done ? 1 : 0) - (y.done ? 1 : 0));
      const item = (x) => `<li class="${x.done ? "done" : ""}"><button type="button" class="sl-chk" data-slbring="done|${esc(x.id)}|${x.done ? 0 : 1}" aria-pressed="${!!x.done}" aria-label="${x.done ? "Packed" : "Not packed yet"}: ${esc(x.what)}"></button>
        <span class="sl-bw"><span>${esc(x.what)}</span>${x.u ? `<small class="ps">${x.u === uid ? "You've got it" : esc(first(nameOf(b, x.u))) + " has it"}</small>` : ""}</span>
        ${!x.u ? `<button type="button" class="btn xs" data-slbring="claim|${esc(x.id)}|1">I'll bring it</button>` : x.u === uid ? `<button type="button" class="btn xs ghost" data-slbring="claim|${esc(x.id)}|0">Not me</button>` : ""}
        <button type="button" class="sl-rm" data-slbring="rm|${esc(x.id)}" aria-label="Take ${esc(x.what)} off the list" title="Take it off the list">&times;</button></li>`;
      return `<section class="card sl-bring"><div class="mod-h"><h2>What to bring</h2><span class="grow"></span><span class="ps">${((n) => (n ? `${n} still ${n === 1 ? "needs" : "need"} someone` : ""))(list.filter((x) => !x.u && !x.done).length)}</span></div>${msgFor("bring")}
        ${list.length ? `<ul class="sl-bl">${list.map(item).join("")}</ul>` : ""}
        <form id="sl-bringf" class="sl-bf bd">${input("bring.what", "what", 'maxlength="50" placeholder="Speaker, cards, the good cooler" aria-label="Something to bring" autocomplete="off"')}<button class="btn sm">Add</button></form></section>`;
    }

    // ---------- the Sweet 16 draft: the second weekend ----------
    // a Sweet 16 team's expected points from the college hub's sim, given it's still alive
    const xW2 = (t, s) => { const r = (st.teams[t] || {}).r; if (!r || !(r[2] > 0)) return null; let x = 0; for (let k = 3; k <= 6; k++) if (r[k] != null) x += (r[k] / r[2]) * K.winPts(s, k); return x; };
    // a team's next game (from the Sweet 16 on): who and when
    const nextOf = (b, t) => (b.games || []).filter((g) => g.round >= 3 && (g.a === t || g.b === t)).sort((x, y) => Date.parse(x.tip) - Date.parse(y.tip)).find((g) => !g.final) || null;
    function w2Section(b) {
      const sl = slOf(b), teams = More.sweet16(b.games || []), w2 = sl.w2, owner = isOwner(b), uid = meId(b);
      if (sl.state !== "done") return "";
      if (!w2) {
        if (!teams) return weekendOver(b) || !(b.games || []).some((g) => g.round === 2) ? "" : `<div class="pl-note"><b>Then the Sweet 16 draft.</b> Once every Round of 32 game is final, the owner can run a second draft of the 16 teams left, worst in the trip standings picking first.</div>`;
        const order = tripOf(b).rows.map((r) => r.id).reverse(), per = Math.floor(16 / Math.max(1, order.length));
        return `<section class="card sl-pre sl-w2"><div class="bd"><h2 class="sl-h">The Sweet 16 draft</h2>
          <p>The opening weekend's done and 16 teams are left. Draft them in a snake, ${per} each, worst in the trip standings first: ${order.map((u) => esc(first(nameOf(b, u)))).join(", ")}. Every win from here scores its seed times (round - 1), through the title game.</p>
          ${msgFor("w2")}${owner ? `<div class="pl-row"><button type="button" class="btn go" data-slw2="start">Start the Sweet 16 draft</button></div>` : `<p><b>${esc(nameOf(b, (b.members.find((m) => m.owner) || {}).id))} starts it.</b> You'll get a push when you're up.</p>`}</div></section>` + w2Teams(b, teams, null, false);
      }
      const T = teams || [], D = More.w2Draft(w2, T), mine = D.up === uid;
      if (D.done) return msgFor("w2") + w2Table(b) + (owner ? w2Own(b, D) : "");
      const last = (w2.picks || []).slice(-1)[0];
      const clock = `<section class="card sl-clock${mine ? " mine" : ""}"><div class="bd"><div class="sl-clock-top"><span class="sl-pickn">Sweet 16 draft: pick ${D.n + 1} of ${D.total}</span><span class="sl-line">Round ${D.round}</span></div>
        <p class="sl-up">${mine ? "<b>You're on the clock.</b>" : `<b>${esc(nameOf(b, D.up))}</b> is on the clock.`}</p>
        ${last ? `<p class="sl-last">${logo(last.t, 22)}<span>Last pick: <b>${esc(nameOf(b, last.u))}</b> took ${seedTag((T.find((x) => x.t === last.t) || {}).s)}${name(last.t)}</span></p>` : ""}</div></section>`;
      return msgFor("w2") + clock + (mine || owner ? w2Teams(b, D.open, D.up !== uid ? D.up : null, true) : "") + w2Board(b, D, T) + (owner ? w2Own(b, D) : "");
    }
    // the teams to pick (or, before the draft, to scout): seed, next game and expected points
    function w2Teams(b, list, forWho, pick) {
      const row = (x) => {
        const g = nextOf(b, x.t), opp = g ? (g.a === x.t ? g.b : g.a) : null, oppS = g ? (g.a === x.t ? g.bs : g.as) : null, ex = xW2(x.t, x.s), armed = pick && st.slW2Arm === x.t;
        const tipped = g && Date.parse(g.tip) <= Date.now();
        return `<li class="sl-slot${armed ? " armed" : ""}">${pick ? `<button type="button" class="sl-slot-b" data-slw2arm="${esc(x.t)}"${tipped ? " disabled" : ""}>` : `<div class="sl-slot-b">`}
          ${seedTag(x.s)}${logo(x.t, 28)}<span class="sl-tn"><b>${name(x.t)}</b><small>${esc(x.r || "")}${opp ? ` &middot; vs ${seedTag(oppS)}${name(opp)}, ${tipped ? "playing" : esc(tipTime(g.tip))}` : ""}</small></span>
          ${ex != null ? `<span class="sl-x" title="Points the college hub's sim expects this team to score from here"><b class="num">${ex.toFixed(1)}</b><small>exp. pts</small></span>` : ""}${pick ? `</button>` : `</div>`}
          ${armed ? `<button type="button" class="btn go sm sl-go" data-slw2pick="${esc(x.t)}">${forWho ? `Draft for ${esc(first(nameOf(b, forWho)))}` : "Draft"}</button>` : ""}</li>`;
      };
      return `<section class="card sl-slots"><div class="mod-h"><h2>${pick ? "The teams left" : "The Sweet 16"}</h2><span class="grow"></span><span class="ps">${pick ? "Tap one, then Draft" : "Best seeds first"}</span></div><ul>${list.map(row).join("")}</ul></section>`;
    }
    function w2Board(b, D, T) {
      const seed = {}; T.forEach((x) => { seed[x.t] = x.s; });
      const order = (slOf(b).w2 || {}).order || [], uid = meId(b);
      return `<section class="card sl-w2b"><div class="mod-h"><h2>The Sweet 16 board</h2><span class="grow"></span><span class="ps">${D.n} of ${D.total} drafted</span></div>
        <div class="sl-w2cols">${order.map((u) => `<div class="sl-am-col${u === uid ? " me" : ""}${u === D.up ? " up" : ""}"><h3>${who({ id: u, name: nameOf(b, u), me: u === uid })}</h3><ol>
          ${(D.byUser[u] || []).map((t) => `<li>${seedTag(seed[t])}${logo(t, 20)}<span class="sl-pn"><span>${name(t)}</span></span></li>`).join("")}
          ${Array.from({ length: Math.max(0, D.per - (D.byUser[u] || []).length) }, () => `<li class="empty"><span class="sl-pn ps">Open</span></li>`).join("")}</ol></div>`).join("")}</div></section>`;
    }
    // its standings, once it's drafted (Draft and Standings)
    function w2Table(b) {
      const sl = slOf(b);
      if (!sl.w2) return "";
      const T = More.sweet16(b.games || []) || [], D = More.w2Draft(sl.w2, T);
      if (!D.done) return `<div class="pl-note"><b>The Sweet 16 draft is on.</b> ${esc(nameOf(b, D.up))} is up: pick ${D.n + 1} of ${D.total} on the Draft tab.</div>`;
      const R = More.w2Score(sl.w2, T, b.games || []), uid = meId(b);
      return `<section class="card sl-w2t"><div class="mod-h"><h2>The Sweet 16 draft</h2><span class="grow"></span><span class="ps">${R.done ? "Final" : "A win scores its seed times (round - 1)"}</span></div>
        <div class="table-wrap"><table class="t pl-st sl-st"><thead><tr><th class="r">#</th><th>Entry</th><th class="r">Pts</th><th class="r" title="Teams still alive">Alive</th><th>Teams</th></tr></thead><tbody>
        ${R.rows.map((r) => `<tr class="${r.id === uid ? "me" : ""}"><td class="r num">${r.place}</td><td class="nm">${who({ id: r.id, name: nameOf(b, r.id), me: r.id === uid })}</td><td class="r num"><b>${r.pts}</b></td><td class="r num">${r.alive}</td>
          <td><span class="sl-tl">${r.teams.map((x) => `<span class="${x.out ? "out" : ""}" title="${x.s} seed${x.pts ? `, ${x.pts} pts` : ""}">${logo(x.t, 18)}</span>`).join("")}</span></td></tr>`).join("")}</tbody></table></div></section>`;
    }
    function w2Own(b, D) {
      return `<details class="card sl-own"><summary class="mod-h"><h2>Sweet 16 owner tools</h2><span class="grow"></span><span class="ps">Only you see this</span></summary><div class="bd pl-row">
        ${D.n ? `<button type="button" class="btn sm" data-slw2="undo">Take back the last pick</button>` : ""}
        <button type="button" class="btn sm ghost${st.slArmDo === "w2reset" ? " danger" : ""}" data-slw2="reset">${st.slArmDo === "w2reset" ? "Tap again: clear the Sweet 16 draft" : "Start the Sweet 16 draft over"}</button></div></details>`;
    }

    // ---------- settling up: the money bets, who owes who ----------
    function settleCard(b) {
      const sl = slOf(b), tr = sl.trip || {}, uid = meId(b), owner = isOwner(b);
      const Q = More.squareUp(sl.calls, b.games || [], tr.costs, tr.pays), B = Q.bets, X = Q.costs, pays = (tr.pays || []).slice(-6).reverse();
      if (!B.settled && !B.open && !X.total && !pays.length) return "";
      const lines = Q.settle.map((x) => `<li class="${x.from === uid || x.to === uid ? "me" : ""}"><span><b>${esc(first(nameOf(b, x.from)))}</b> pays <b>${esc(first(nameOf(b, x.to)))}</b></span><b class="num">${usd(x.c)}</b>
        ${owner || x.from === uid || x.to === uid ? `<button type="button" class="btn xs" data-slpay="${esc(x.from)}|${esc(x.to)}|${x.c}" title="Mark it paid once it's sent">Paid</button>` : ""}</li>`).join("");
      const what = [B.settled ? `${B.settled} money ${B.settled === 1 ? "bet" : "bets"}` : "", X.total ? `${usd(X.total)} in shared costs` : ""].filter(Boolean).join(" and ");
      const paid = pays.map((p) => `<li><span>${esc(first(nameOf(b, p.from)))} paid ${esc(first(nameOf(b, p.to)))} <b class="num">${usd(p.c)}</b></span>${owner || [p.from, p.to, p.by].includes(uid) ? `<button type="button" class="sl-off" data-slpayrm="${esc(p.id)}">Undo</button>` : ""}</li>`).join("");
      return `<section class="card sl-owe-c"><div class="mod-h"><h2>Settle up</h2><span class="grow"></span><span class="ps">${what || "Nothing yet"}${B.open ? `, ${B.open} ${B.open === 1 ? "bet" : "bets"} still on` : ""}</span></div>
        <div class="bd">${msgFor("owe")}${lines ? `<ul class="sl-owe">${lines}</ul>` : `<p>${what || pays.length ? "Everyone's square." : "Nothing's settled yet."}</p>`}
        <p class="ps">The fewest payments that square everyone up: the money bets on the Live tab and the shared costs on the Trip tab, together. Tap Paid once it's sent and it comes off.</p>
        ${paid ? `<h3 class="sl-paid-h">Paid back</h3><ul class="sl-paid">${paid}</ul>` : ""}</div></section>`;
    }

    // ---------- the recap image: a 1080 x 1350 card for the group chat ----------
    const canShareFiles = () => { try { return !!(navigator.canShare && navigator.canShare({ files: [new File([""], "x.png", { type: "image/png" })] })); } catch (e) { return false; } };
    function fontsWarm() {
      if (st.slFonts || !document.fonts || !document.fonts.load) return;
      st.slFonts = 1;
      ['800 60px "Barlow Condensed"', '700 30px "Barlow Condensed"', '700 26px "Barlow"', '500 24px "Barlow"'].forEach((f) => { document.fonts.load(f).catch(() => {}); });
    }
    function recapBar(b, T) {
      if (slOf(b).state !== "done" || T.rows.length < 2) return "";
      fontsWarm();
      return `<section class="card sl-recap"><div class="bd"><p><b>${T.over ? "The recap" : "The standings so far"}, as an image</b> <span class="ps">For the group chat: ${T.over ? "the champion" : "who's leading"}, the trip standings, the awards${slOf(b).spin ? ", the wheel" : ""}${More.squareUp(slOf(b).calls, b.games || [], (slOf(b).trip || {}).costs, (slOf(b).trip || {}).pays).settle.length ? " and who owes who" : ""}.</span></p>
        <div class="pl-row">${canShareFiles() ? `<button type="button" class="btn sm go" data-slrecap="share">Share it</button>` : ""}<button type="button" class="btn sm${canShareFiles() ? " ghost" : " go"}" data-slrecap="save">Save the image</button></div>${msgFor("recap")}</div></section>`;
    }
    function recapCanvas(b) {
      const sl = slOf(b), E = extras(b), T = tripOf(b, E), A = awardsOf(b, T, E).filter((a) => a.k !== "champ"), Q = More.squareUp(sl.calls, b.games || [], (sl.trip || {}).costs, (sl.trip || {}).pays), sp = sl.spin;
      const W = 1080, H = 1350, M = 72, cv = document.createElement("canvas");
      cv.width = W; cv.height = H;
      const x = cv.getContext("2d"), COND = '"Barlow Condensed", "Arial Narrow", sans-serif', BODY = '"Barlow", system-ui, sans-serif';
      // arena navy, the orange glow from the top corner, the fine lines of the band, and the orange bar across the top
      x.fillStyle = "#0B1B33"; x.fillRect(0, 0, W, H);
      let gr = x.createRadialGradient(W * 0.92, 60, 0, W * 0.92, 60, 760);
      gr.addColorStop(0, "rgba(242,113,28,0.34)"); gr.addColorStop(1, "rgba(242,113,28,0)"); x.fillStyle = gr; x.fillRect(0, 0, W, H);
      x.fillStyle = "rgba(255,255,255,0.03)"; for (let i = 0; i < W; i += 44) x.fillRect(i, 0, 1, H);
      gr = x.createLinearGradient(0, 0, W, 0); gr.addColorStop(0, "#F2711C"); gr.addColorStop(1, "#FFB347"); x.fillStyle = gr; x.fillRect(0, 0, W, 14);
      const text = (t, px, y, o) => {
        o = o || {};
        x.font = `${o.w || 800} ${px}px ${o.f || COND}`; x.fillStyle = o.c || "#fff"; x.textAlign = o.a || "left"; x.textBaseline = "alphabetic";
        const max = o.max || W - M * 2;
        let s = String(t);
        if (x.measureText(s).width > max) { while (s.length > 1 && x.measureText(s + "…").width > max) s = s.slice(0, -1); s += "…"; }
        x.fillText(s, o.x != null ? o.x : o.a === "right" ? W - M : M, y);
      };
      const rule = (y) => { x.fillStyle = "rgba(255,255,255,0.16)"; x.fillRect(M, y, W - M * 2, 2); };
      let y = 118;
      text(b.pool.name, 62, y); y += 50;
      text(`Opening Weekend${b.pool.season ? " " + b.pool.season : ""}${T.over ? "" : ", so far"}`, 34, y, { c: "#FFB347", w: 700 }); y += 104;
      const top = T.rows.filter((r) => r.place === 1), lead = T.rows[0];
      if (lead) {
        text(top.length > 1 ? "Tied for the trip" : T.over ? "Trip champion" : "Leading the trip", 32, y, { c: "#FFB347", w: 700 }); y += 124;
        text(top.map((r) => first(r.name)).join(" and "), 140, y); y += 58;
        text(`${pt(lead.pts)} trip points, ${lead.seed} in the Seed Line Draft`, 30, y, { c: "rgba(255,255,255,0.74)", w: 500, f: BODY }); y += 58;
      }
      rule(y); y += 66;
      T.rows.slice(0, 8).forEach((r) => {
        text(String(r.place), 46, y, { c: r.place === 1 ? "#F2711C" : "rgba(255,255,255,0.5)" });
        text(r.name, 46, y, { x: M + 74, max: W - M * 2 - 280, w: 700 });
        text(pt(r.pts), 46, y, { a: "right" });
        y += 64;
      });
      y += 4; rule(y); y += 64;
      // the wheel and who owes who go at the bottom; the awards get the room above them
      const tail = [];
      if (sp && sp.what) tail.push(`${sp.loser ? first(nameOf(b, sp.loser)) + "'s spin" : "The wheel"}: ${sp.what}`);
      Q.settle.slice(0, 4).forEach((s) => tail.push(`${first(nameOf(b, s.from))} pays ${first(nameOf(b, s.to))} ${usd(s.c).replace("\u2212", "-")}`));
      const room = H - 100 - (tail.length ? tail.length * 46 + 12 : 0), colW = (W - M * 2 - 48) / 2;
      for (let i = 0; i < A.length && y + 84 <= room; i += 2) {
        [A[i], A[i + 1]].forEach((a, j) => {
          if (!a) return;
          const x0 = M + j * (colW + 48);
          text(a.t, 26, y, { x: x0, max: colW, c: "#FFB347", w: 700, f: BODY });
          text(first(nameOf(b, a.u)), 42, y + 48, { x: x0, max: colW });
          text(a.v, 24, y + 84, { x: x0, max: colW, c: "rgba(255,255,255,0.64)", w: 500, f: BODY });
        });
        y += 132;
      }
      y = Math.max(y, room + 30);
      tail.forEach((t) => { text(t, 30, y, { w: 600, f: BODY, c: "rgba(255,255,255,0.88)" }); y += 46; });
      text("davidsolar.dev/pools", 24, H - 54, { w: 600, f: BODY, c: "rgba(255,255,255,0.5)" });
      return cv;
    }
    // drawn, encoded and handed to the share sheet (or saved) inside the tap itself, so the browser allows the share
    function recapGo(b, how) {
      const cv = recapCanvas(b), url = cv.toDataURL("image/png"), bin = atob(url.split(",")[1]), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const blob = new Blob([u8], { type: "image/png" }), fname = `${String(b.pool.name || "opening-weekend").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "opening-weekend"}-recap.png`;
      const save = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = fname; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); };
      if (how === "share" && canShareFiles()) {
        const file = new File([blob], fname, { type: "image/png" });
        return navigator.share({ files: [file], title: b.pool.name }).then(() => "Shared.").catch((e) => (e && e.name === "AbortError" ? "" : (save(), "Saved the image instead.")));
      }
      save();
      return Promise.resolve("Saved the image.");
    }

    /* The TV's calls: everything still on (who called what, for what, who has the other side, and the chance it hits as
       the game goes), newest first, then today's last few to settle */
    function tvCalls(b, day) {
      const calls = slOf(b).calls || [], games = b.games || [], gById = {};
      games.forEach((g) => { gById[g.id] = g; });
      const recent = (c) => { const g = c.g && gById[c.g]; return c.kind === "custom" ? !!(c.res && c.res.at && Date.now() - Date.parse(c.res.at) < 4 * 3600e3) : !!(g && g.day === day); };
      // three rows fit under the standings on one screen: the newest calls still on, then the last to settle today
      const live = calls.filter((c) => !More.callResult(c, games).done).reverse(), on = live.slice(0, 3);
      const done = calls.filter((c) => More.callResult(c, games).done && recent(c)).reverse().slice(0, 3 - on.length);
      if (!on.length && !done.length) return "";
      const row = (c) => {
        const g = c.g ? gById[c.g] : null, T = More.callText(c, tName, g), R = More.callResult(c, games), money = (+c.stake || 0) > 0;
        const p = R.done ? null : More.callProb(c, g, g ? liveOf(g.day)[g.id] : null, g ? spreadOf(g) : null), takers = (c.takers || []).map((y) => esc(first(nameOf(b, y.u))));
        const side = takers.length ? `${andJoin(takers)} ${takers.length === 1 ? "has" : "have"} the other side` : c.to ? `offered to ${esc(first(nameOf(b, c.to)))}` : "nobody's taken it";
        return `<li class="${R.done ? "done " + R.w : ""}"><span class="sl-tvc-who">${esc(first(nameOf(b, c.by)))}</span><span class="sl-tvc-what"><b>${esc(T.by)}</b><small>${money ? "$" + esc(c.stake) : "Trip point"}, ${side}</small></span>
          <span class="sl-tvc-p">${R.done ? (R.w === "push" ? "Push" : R.w === "by" ? "Hit" : "Missed") : p != null ? `${pct(p)}<small>to hit</small>` : ""}</span></li>`;
      };
      return `<section class="card sl-tvc"><h2>Calls${live.length ? ` <small>${live.length} on${live.length > on.length ? `, the newest ${on.length} here` : ""}</small>` : ""}</h2><ol>${on.map(row).join("")}${done.map(row).join("")}</ol></section>`;
    }

    // ---------- the TV view (?tv=1): whatever's live, big ----------
    function tv(b) {
      const sl = slOf(b), lots = lotsOf(b), D = K.draft(sl, lots), days = K.days(b.games || []), t = todayET();
      const openAm = Object.keys(sl.am || {}).sort().reverse().find((d) => !K.morning(sl.am[d], sl.size).done);
      const S16 = More.sweet16(b.games || []) || [], W2 = sl.w2 ? More.w2Draft(sl.w2, S16) : null;
      let main;
      if (sl.state === "live") {
        const last = (sl.picks || []).slice(-1)[0], ll = last && lots.find((l) => l.k === last.k);
        main = `<div class="sl-tv-top"><div><p class="sl-tv-k">Seed Line Draft &middot; Pick ${D.n + 1} of ${D.total}</p><h1>${esc(nameOf(b, D.up))}</h1><p class="sl-tv-sub">is on the clock for a <b>${D.line} seed</b></p></div>
          ${ll ? `<div class="sl-tv-last">${lotLogos(ll, 56)}<p><small>Last pick</small><b>${lotName(ll)}</b><span>${esc(nameOf(b, last.u))}, ${ll.s} seed</span></p></div>` : ""}</div>${board(b, lots, D, true)}`;
      } else if (openAm) {
        const d = days.find((x) => x.day === openAm), X = K.morning(sl.am[openAm], sl.size);
        main = `<div class="sl-tv-top"><div><p class="sl-tv-k">${esc(dayName(openAm))} morning draft &middot; Pick ${X.n + 1} of ${X.total}</p><h1>${esc(nameOf(b, X.up))}</h1><p class="sl-tv-sub">is on the clock</p></div></div>${amBoard(b, d, X)}`;
      } else if (W2 && !W2.done) {
        const last = (sl.w2.picks || []).slice(-1)[0], ls = last && S16.find((x) => x.t === last.t);
        main = `<div class="sl-tv-top"><div><p class="sl-tv-k">Sweet 16 draft &middot; Pick ${W2.n + 1} of ${W2.total}</p><h1>${esc(nameOf(b, W2.up))}</h1><p class="sl-tv-sub">is on the clock</p></div>
          ${last ? `<div class="sl-tv-last">${logo(last.t, 56)}<p><small>Last pick</small><b>${name(last.t)}</b><span>${esc(nameOf(b, last.u))}${ls ? `, ${ls.s} seed` : ""}</span></p></div>` : ""}</div>${w2Board(b, W2, S16)}`;
      } else if (sl.state === "done") {
        // the trip standings beside the game to watch and today's games still to finish; once the weekend's over,
        // the awards
        const S = K.standings(b, lots), today = days.find((x) => x.day === t), E = extras(b), T = tripOf(b, E), al = {}; S.rows.forEach((r) => { al[r.id] = r.alive; });
        const right = today && today.games.some((g) => !g.final) ? tvCard(b, today, true) + sweat(b, today, S, true)
          : weekendOver(b) ? awardsCard(b, T, E, true) || `<section class="card"><div class="bd"><p>The weekend's done.</p></div></section>`
          : today ? sweat(b, today, S, true) : `<section class="card"><div class="bd"><p>No games today.</p></div></section>`;
        main = closeBanner(b, today, true) + `<div class="sl-tv-split"><div class="sl-tv-left"><section class="card sl-tv-st"><h2>${T.over ? "Final trip standings" : "Trip standings"}</h2><ol>${T.rows.map((r) => `<li><span class="sl-tv-pl">${r.place}</span>${who(Object.assign({}, r, { me: false }))}<b class="num">${pt(r.pts)}</b><small>Seed Line ${r.seed}<br>${al[r.id]} alive</small></li>`).join("")}</ol></section>
          ${tvCalls(b, t)}</div><div class="sl-tv-right">${right}</div></div>`;
      } else main = `<div class="sl-tv-top"><div><p class="sl-tv-k">Seed Line Draft</p><h1>${esc(b.pool.name)}</h1><p class="sl-tv-sub">The draft starts when the owner starts it.</p></div></div>`;
      return `<div class="sl-tv">${main}<p class="sl-tv-foot">${esc(b.pool.name)} &middot; davidsolar.dev/pools</p>${spinOverlay(b)}</div>`;
    }

    // ---------- tabs, body and settings for pools.js ----------
    const tabs = () => [["trip", "Trip"], ["picks", "Draft"], ["am", "Mornings"], ["bingo", "Bingo"], ["props", "Props"], ["squares", "Squares"], ["live", "Live"], ["standings", "Standings"], ["settings", "Settings"]];
    const TABS = { trip: tripTab, am: amTab, bingo: bingoTab, props: propsTab, squares: squaresTab, live: liveTab, standings: standingsTab };
    // a tab's players, box scores and scoreboard: fetched the first time it shows (a tap on a tab draws from the board
    // in hand), then the tab draws again
    function ensure(b) {
      if (!DATA_TABS.includes(st.tab)) return;
      const key = st.tab + "|" + pickDay(b, st.tab);
      if (st.slHave === key) return;
      st.slHave = key;
      load(b).then(redraw);
    }
    function body(b) {
      ensure(b);
      return `<div id="sl-room" class="sl-room">${(TABS[st.tab] || draftTab)(b)}</div>`;
    }
    function settings(b) {
      const sl = slOf(b), set = sl.state === "setup", amRan = Object.keys(sl.am || {}).length > 0;
      return `<form id="sl-set" class="pl-setf"><h3>Opening Weekend</h3>
        <label>The Seed Line Draft ends<select name="end">${[["title", "After the title game (wins from the Sweet 16 on score seed x (round - 1))"], ["weekend", "After the Round of 32"]].map(([v, t]) => `<option value="${v}"${(sl.end || "title") === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>
        <label>Draft order of the lines<select name="dir"${set ? "" : " disabled"}>${[["up", "16 seeds first, 1 seeds last"], ["down", "1 seeds first"]].map(([v, t]) => `<option value="${v}"${(sl.dir || "up") === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>
        <label>Players each in a morning draft<input name="size" type="number" min="3" max="8" value="${sl.size || 5}"${amRan ? " disabled" : ""}></label>
        <label>House bingo squares <small class="ps">One a line, up to 12: the group's own calls. Each card gets up to 3 of them in place of tap squares, starting with the next day that hasn't tipped.</small>
          <textarea name="house" rows="${rowsFor(houseLive(sl).length)}" maxlength="800" placeholder="Someone's bracket is busted by 1 p.m.">${esc(houseLive(sl).map((h) => h.t).join("\n"))}</textarea></label>
        <label>The last-place wheel <small class="ps">One penalty a line, 2 to 16 of them. Whoever's last in the trip standings spins it from the Standings tab.</small>
          <textarea name="wheel" rows="${rowsFor((sl.wheel || []).length)}" maxlength="900" placeholder="Buys the next round">${esc((sl.wheel || []).join("\n"))}</textarea></label>
        <fieldset class="sl-link"><legend>Count the group's other pools</legend><p class="ps">Where you finish among yourselves in each one scores 6, 3, 1, 0 in the trip standings.</p>${linkBoxes(b)}</fieldset>
        <button class="btn sm">Save</button></form>`;
    }
    const houseLive = (sl) => (sl.house || []).filter((h) => !h.gone);
    const rowsFor = (n) => Math.min(9, Math.max(4, n + 1));
    // your March Madness pools from this season that could count (the list loads the first time Settings opens)
    function linkBoxes(b) {
      const on = slOf(b).linked || [];
      if (st.slMine === undefined) { st.slMine = null; C.rpc("mm_pools_mine").then((r) => { st.slMine = r || []; }).catch(() => { st.slMine = []; }).then(() => { if (st.tab === "settings") ctx.draw(); }); }
      if (st.slMine == null) return `<p class="ps">Loading your pools.</p>`;
      const list = st.slMine.filter((p) => LINKABLE[p.kind] && p.id !== b.pool.id && (b.pool.season == null || p.season === b.pool.season));
      on.forEach((id) => { if (!list.some((p) => p.id === id)) list.push({ id, name: id, kind: "" }); });
      if (!list.length) return `<p class="ps">No other March Madness pools this season. A bracket, survivor, 5-teams, Calcutta or Bracketology pool you're in shows up here.</p>`;
      return list.map((p) => `<label class="sl-lk"><input type="checkbox" name="linked" value="${esc(p.id)}"${on.includes(p.id) ? " checked" : ""}><span><b>${esc(p.name)}</b> <small class="ps">${esc(LINKABLE[p.kind] || "")}${p.members ? ` &middot; ${p.members} in it` : ""}</small></span></label>`).join("");
    }
    const LINKABLE = { bracket: "Bracket", survivor: "Survivor", five: "5 teams", calcutta: "Calcutta", bracketology: "Bracketology" };
    function rules() {
      return `<ul class="pl-rules">
        <li><b>The Seed Line Draft.</b> All 64 first-round slots, drafted one seed line at a time (an Opening Round game counts as one slot). Every line has four teams, so with four of you, each takes one team on every line. The order snakes.</li>
        <li><b>Scoring.</b> A win in the first two rounds scores the team's seed: a 12 seed's upset is worth 12. From the Sweet 16 on, a win scores its seed times (round - 1), unless the owner ends it after the Round of 32.</li>
        <li><b>Morning drafts.</b> On any tournament day, a snake draft of players whose teams play that day, worst in the standings first. Five each, and your captain scores double: points, 1.2 a rebound, 1.5 an assist, 3 a steal or block, minus a turnover.</li>
        <li><b>Chaos Bingo.</b> A new card every day of the opening weekend, different for each of you. Most squares mark themselves from the scores; a few are on the honor system, and the owner can add the group's own house squares.</li>
        <li><b>Props.</b> A sheet of 6 to 8 calls for each day of the opening weekend (upsets, the closest finish, overtime and more), answered before the first tip. They settle themselves from the scores: a point each, and the day's best sheet gets trip points.</li>
        <li><b>Squares.</b> A new 10 by 10 board each day, 25 squares each for four of you, dealt the same on every phone. Every final pays the square where the better seed's last digit meets the worse seed's.</li>
        <li><b>Trip standings.</b> Every game scores on where you finish: the Seed Line Draft 10, 6, 3, 0; each morning draft 4, 2, 1, 0; each day's bingo, props and squares 2 to the winner (props 2, 1). The owner can count the group's other March Madness pools too: 6, 3, 1, 0 among you.</li>
        <li><b>Live.</b> The Live tab shows every game's score and each side's chance to win as it goes, picks the game for the big TV (the one the room has the most riding on) and flags close finishes. Turn on close-game alerts there and your phone gets a push when a tournament game is within 5 in the last four minutes, or in overtime, even with the page closed (on an iPhone, once the site is on the Home Screen).</li>
        <li><b>Calls and bets.</b> Call a game on the Live tab as it goes: a side (Duke by 5 or more) or the total. A call for a trip point is open to everyone, and each person who takes the other side is a point one way or the other at the final; the weekend's point calls score 4, 2, 1, 0 in the trip standings. For money, bet one person (or whoever takes it first) on a game or on anything at all, and Standings keeps who owes who. Calls close in a game's last four minutes.</li>
        <li><b>The trip.</b> The Trip tab keeps where you're staying, the schedule, everyone's flights (and who lands close enough to share a ride), the shared costs and what to bring. Everyone in the pool can change it.</li>
        <li><b>Settling up.</b> Put each shared cost in with who paid and who it's split between. Settle up on Standings nets the costs with the money bets into the fewest payments; tap Paid once one's sent and it comes off.</li>
        <li><b>The Sweet 16 draft.</b> Once the Round of 32 is done, the owner can run a second draft of the 16 teams left, worst in the trip standings first, on the Draft tab. Every win from there scores its seed times (round - 1).</li>
        <li><b>The wheel.</b> The owner writes the penalties; whoever's last in the trip standings spins, and every screen watches it land.</li>
        <li><b>On the TV.</b> Open the TV view in a browser on the TV: it shows whoever's on the clock, then the standings, the game to watch and today's games, and the awards when the weekend's done.</li></ul>`;
    }

    // ---------- redraw and live wiring ----------
    function redraw() {
      if (st.tv) { const el = document.getElementById("sl-tv"); if (el && st.board) el.innerHTML = tv(st.board); return; }
      const el = document.getElementById("sl-room");
      if (!el || !st.board || !st.board.ok) return;
      const a = document.activeElement;
      // someone typing in a form: redrawing would pull the field (and a phone's keyboard) out from under them, so the
      // redraw waits until they leave it
      if (a && el.contains(a) && a.dataset && a.dataset.slf != null && a.tagName !== "SELECT") { st.slLater = true; return; }
      st.slLater = false;
      const keep = a && a.id && el.contains(a) ? a.id : null, pos = keep && a.selectionStart;
      el.innerHTML = (TABS[st.tab] || draftTab)(st.board);
      // a bingo square whose words run past its box (a long line on a narrow phone) steps its type down until they fit
      el.querySelectorAll(".sl-sq:not(.free)").forEach((q) => { for (const c of ["long", "xlong"]) { if (q.scrollHeight <= q.clientHeight + 1) break; q.classList.add(c); } });
      if (keep) { const f = document.getElementById(keep); if (f) { f.focus(); try { if (pos != null) f.setSelectionRange(pos, pos); } catch (e) { /* number inputs */ } } }
    }
    function wire() {
      const b = st.board, strip = document.querySelector(".g-sl .pl-tabs"), on = strip && strip.querySelector('[aria-selected="true"]');
      if (on && strip.scrollWidth > strip.clientWidth) strip.scrollLeft = Math.max(0, on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2);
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
        if (on || st.tv) { await ctx.reload(); redraw(); buzz(st.board); return; }
        if (DATA_TABS.includes(st.tab)) { await load(st.board); redraw(); }
      }, 60e3);
    }
    function unwire() {
      if (st.slRt) { try { st.slRt.close(); } catch (e) { /* closed */ } }
      clearInterval(st.slPollT); clearInterval(st.slScoreT);
      st.slRt = null; st.slPollT = null; st.slScoreT = null; st.slRtCode = null;
    }

    // ---------- taps ----------
    ctx.app.addEventListener("input", (e) => {
      const k = e.target.dataset && e.target.dataset.slf;
      if (k) {
        st.slF = Object.assign({}, st.slF, { [k]: e.target.value });
        if (e.target.tagName === "SELECT") return redraw();
        if (e.target.dataset.slprev != null && st.board && st.board.ok) { const pv = document.getElementById("sl-c-prev"); if (pv) pv.innerHTML = callPreview(st.board); }
        return;
      }
      if (e.target.id !== "sl-q") return;
      st.slQ = e.target.value; st.slArm = null;
      clearTimeout(st.slQT); st.slQT = setTimeout(redraw, 120);
    });
    ctx.app.addEventListener("focusout", (e) => {
      if (!st.slLater || !e.target.dataset || e.target.dataset.slf == null) return;
      // a beat later, so a tap on a button next to the field lands before the redraw replaces it
      clearTimeout(st.slLaterT); st.slLaterT = setTimeout(() => { if (st.slLater) redraw(); }, 450);
    });
    ctx.app.addEventListener("click", async (e) => {
      const t = e.target.closest("[data-sldo],[data-slarm],[data-slpick],[data-slday],[data-slam],[data-slmpick],[data-slmdo],[data-slcap],[data-slsq],[data-slprop],[data-slspin],[data-slalert],[data-slcallopen],[data-slcallg],[data-slset],[data-sltake],[data-sloff],[data-slsettle],[data-slcdone],[data-sledit],[data-slopen],[data-slplanrm],[data-slbring],[data-slw2],[data-slw2arm],[data-slw2pick],[data-slrecap],[data-slsplit],[data-slcostrm],[data-slpay],[data-slpayrm]");
      if (!t || t.disabled || !st.board || !st.board.ok || st.board.pool.kind !== "seedline") return;
      e.preventDefault();
      st.slMsg = ""; st.slMsgAt = "";
      const b = st.board, sl = slOf(b);
      const said = (m, at) => { st.slMsg = m; st.slMsgAt = at; };
      try {
        // the recap first: the share sheet has to open inside the tap, before anything waits
        if (t.dataset.slrecap) { const m = await recapGo(b, t.dataset.slrecap); if (m) said(m, "recap"); return redraw(); }
        // calls and bets
        if (t.dataset.slcallopen != null) { st.slCallOpen = !st.slCallOpen; return redraw(); }
        if (t.dataset.slcallg) {
          st.slF = Object.assign({}, st.slF, { "call.g": t.dataset.slcallg });
          if (fv("call.kind", "side") === "custom") st.slF["call.kind"] = "side";
          st.slCallOpen = true; redraw();
          const f = document.getElementById("sl-callf"); if (f && f.scrollIntoView) f.scrollIntoView({ behavior: "smooth", block: "center" });
          return;
        }
        if (t.dataset.slset) { const i = t.dataset.slset.indexOf("|"); st.slF = Object.assign({}, st.slF, { [t.dataset.slset.slice(0, i)]: t.dataset.slset.slice(i + 1) }); return redraw(); }
        if (t.dataset.slcdone != null) { st.slDoneOpen = !st.slDoneOpen; return redraw(); }
        if (t.dataset.sltake) { t.disabled = true; await more("take", { id: t.dataset.sltake }); said("You're on it.", "calls"); return redraw(); }
        if (t.dataset.sloff) {
          const c = (sl.calls || []).find((x) => x.id === t.dataset.sloff);
          if (c && (c.takers || []).length && st.slArmOff !== c.id) { st.slArmOff = c.id; return redraw(); }
          st.slArmOff = null; t.disabled = true;
          await more("cancel", { id: t.dataset.sloff }); said("Called off.", "calls");
          return redraw();
        }
        if (t.dataset.slsettle) { const [id, w] = t.dataset.slsettle.split("|"); t.disabled = true; await more("settle", { id, w }); said(w === "push" ? "Called a push." : "Settled.", "calls"); return redraw(); }
        // the trip planner
        if (t.dataset.sledit != null) { st.slEdit = t.dataset.sledit || null; clearF("stay."); return redraw(); }
        if (t.dataset.slopen != null) { st.slOpenF = st.slOpenF === t.dataset.slopen ? null : t.dataset.slopen; return redraw(); }
        if (t.dataset.slplanrm) { t.disabled = true; await more("plan", { rm: t.dataset.slplanrm }); return redraw(); }
        if (t.dataset.slbring) {
          const [what, id, on] = t.dataset.slbring.split("|");
          t.disabled = true;
          await more("bring", what === "rm" ? { rm: id } : { [what]: id, on: on === "1" });
          return redraw();
        }
        // shared costs and paying back
        if (t.dataset.slsplit) {
          const on = splitOf(b), u = t.dataset.slsplit, next = on.includes(u) ? on.filter((x) => x !== u) : on.concat([u]);
          st.slF = Object.assign({}, st.slF, { "cost.split": next.join(",") });
          return redraw();
        }
        if (t.dataset.slcostrm) { t.disabled = true; await more("cost", { rm: t.dataset.slcostrm }); said("Taken off.", "cost"); return redraw(); }
        if (t.dataset.slpay) {
          const [from, to, c] = t.dataset.slpay.split("|");
          t.disabled = true;
          await more("pay", { from, to, amt: (+c / 100).toFixed(2) });
          said(`Marked paid: ${first(nameOf(b, from))} to ${first(nameOf(b, to))}, ${usd(+c)}.`, "owe");
          return redraw();
        }
        if (t.dataset.slpayrm) { t.disabled = true; await more("pay", { rm: t.dataset.slpayrm }); said("Taken back.", "owe"); return redraw(); }
        // the Sweet 16 draft
        if (t.dataset.slw2) {
          const d = t.dataset.slw2;
          if (d === "reset" && st.slArmDo !== "w2reset") { st.slArmDo = "w2reset"; return redraw(); }
          st.slArmDo = null; t.disabled = true;
          if (d === "start") { await more("w2start", { order: tripOf(b).rows.map((r) => r.id).reverse() }); said("The Sweet 16 draft is on.", "w2"); }
          else { await more("w2" + d, {}); said(d === "undo" ? "Pick taken back." : "The Sweet 16 draft is cleared.", "w2"); }
          return redraw();
        }
        if (t.dataset.slw2arm) { st.slW2Arm = st.slW2Arm === t.dataset.slw2arm ? null : t.dataset.slw2arm; return redraw(); }
        if (t.dataset.slw2pick) {
          const W = More.w2Draft(sl.w2, More.sweet16(b.games || []) || []), me = meId(b), tm = t.dataset.slw2pick;
          t.disabled = true;
          await more("w2pick", { team: tm, for: W.up !== me ? W.up : null });
          st.slW2Arm = null; said(`${tName(tm)} is drafted.`, "w2");
          return redraw();
        }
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
        if (t.dataset.slprop) {
          const [day, q, a] = t.dataset.slprop.split("|");
          t.disabled = true;
          await call("prop", { day, q, a: +a });
          return redraw();
        }
        if (t.dataset.slspin != null) {
          t.disabled = true;
          await call("spin", { loser: t.dataset.slspin || null });
          return redraw();
        }
        if (t.dataset.slalert != null) { t.disabled = true; await alertsToggle(b); return redraw(); }
        const d = t.dataset.sldo;
        if (d === "reset" && st.slArmDo !== "reset") { st.slArmDo = "reset"; return redraw(); }
        st.slArmDo = null; t.disabled = true;
        await call(d);
        st.slMsg = { start: "The draft is on.", undo: "Pick taken back.", reset: "The draft is cleared." }[d] || "";
        redraw();
      } catch (x) {
        // the message goes where the tap was
        st.slMsg = x.message;
        st.slMsgAt = t.closest("#sl-calls") ? "calls" : t.dataset.slw2 || t.dataset.slw2pick ? "w2" : t.dataset.slbring ? "bring" : t.dataset.slplanrm ? "plan" : t.dataset.slrecap ? "recap"
          : t.dataset.slpay || t.dataset.slpayrm ? "owe" : t.dataset.slcostrm ? "cost" : "";
        redraw();
      }
    });
    const clearF = (pre) => { const o = Object.assign({}, st.slF); Object.keys(o).forEach((k) => { if (k.indexOf(pre) === 0) delete o[k]; }); st.slF = o; };
    // the forms on the Live and Trip tabs
    const FORMS = {
      "sl-callf": async (f, v) => {
        const c = draftCall(), money = c.kind === "custom" || fv("call.money", "0") === "1", args = { kind: c.kind, stake: "0" };
        if (money) {
          const amt = Math.floor(+v("amt") || 0);
          if (!(amt >= 1 && amt <= 9999)) throw new Error("Put a dollar amount on it, up to $9,999.");
          args.stake = String(amt);
          if (v("to")) args.to = v("to");
        }
        if (c.kind === "custom") args.text = v("text");
        else {
          if (!c.g) throw new Error("Pick a game.");
          args.g = c.g;
          if (c.kind === "side") { if (!c.t) throw new Error("Pick a side."); args.t = c.t; args.n = String(Math.max(1, Math.floor(+v("n") || 1))); }
          else { args.ou = c.ou; args.n = String(v("line")).trim(); }
        }
        await more("call", args);
        ["call.t", "call.n", "call.line", "call.text", "call.amt", "call.to"].forEach((k) => { if (st.slF) delete st.slF[k]; });
        st.slCallOpen = false;
        return ["Your call is in. " + (args.to ? "They get a push to take it." : "Anyone in the pool can take the other side."), "calls"];
      },
      "sl-stayf": async (f, v) => { await more("stay", { name: v("name"), addr: v("addr"), in: v("in"), out: v("out"), note: v("note") }); clearF("stay."); st.slEdit = null; return ["Saved.", "stay"]; },
      "sl-planf": async (f, v) => {
        await more("plan", { add: { day: v("day"), time: v("time"), what: v("what"), where: v("where"), note: v("note") } });
        ["plan.time", "plan.what", "plan.where", "plan.note"].forEach((k) => { if (st.slF) delete st.slF[k]; });
        st.slOpenF = null;
        return ["On the schedule.", "plan"];
      },
      "sl-flightf": async (f, v) => {
        await more("flight", { arr: { at: v("arr"), fl: v("arrfl") }, dep: { at: v("dep"), fl: v("depfl") } });
        clearF("fl."); st.slOpenF = null;
        return ["Saved.", "flight"];
      },
      "sl-costf": async (f, v) => {
        const amt = String(v("amt")).replace(/[$,\s]/g, "");
        if (String(v("what")).trim().length < 2) throw new Error("Say what it was for.");
        if (!/^\d{1,6}(\.\d{1,2})?$/.test(amt) || !(+amt > 0)) throw new Error("Put in what it cost, like 842.50.");
        const split = splitOf(st.board);
        if (!split.length) throw new Error("Split it between at least one person.");
        await more("cost", { add: { what: v("what"), amt, paid: v("paid") || meId(st.board), split } });
        clearF("cost."); st.slOpenF = null;
        return ["Added. Settle up on Standings has it.", "cost"];
      },
      "sl-bringf": async (f, v) => {
        if (String(v("what")).trim().length < 2) throw new Error("Say what to bring.");
        await more("bring", { add: v("what") });
        clearF("bring.");
        return ["", "bring"];
      }
    };
    ctx.app.addEventListener("submit", async (e) => {
      const f = e.target;
      if (FORMS[f.id] && st.board && st.board.ok) {
        e.preventDefault();
        const v = (n) => (f.elements[n] ? f.elements[n].value : ""), btn = f.querySelector("button:not([type])");
        const at = { "sl-callf": "calls", "sl-stayf": "stay", "sl-planf": "plan", "sl-flightf": "flight", "sl-bringf": "bring", "sl-costf": "cost" }[f.id];
        if (btn) btn.disabled = true;
        try { const [m, where] = await FORMS[f.id](f, v); st.slMsg = m; st.slMsgAt = where; }
        catch (x) { st.slMsg = x.message; st.slMsgAt = at; }
        if (document.activeElement && f.contains(document.activeElement)) document.activeElement.blur();
        if (btn) btn.disabled = false;
        return redraw();
      }
      if (f.id !== "sl-set") return;
      e.preventDefault();
      const args = { end: f.elements.end.value }, sl = slOf(st.board);
      if (!f.elements.dir.disabled) args.dir = f.elements.dir.value;
      if (!f.elements.size.disabled) args.size = Math.floor(+f.elements.size.value);
      const lines = (v, max, len) => Array.from(new Set(String(v || "").split("\n").map((x) => x.replace(/\s+/g, " ").trim().slice(0, len)).filter((x) => x.length >= 2))).slice(0, max);
      // a house square keeps its id while its words stay the same; a new or reworded one gets the next id
      const stored = sl.house || [];
      let next = Math.max(0, ...stored.map((h) => +String(h.id).slice(1) || 0));
      args.house = lines(f.elements.house.value, 12, 60).map((t) => { const h = stored.find((x) => x.t === t); return { id: h ? h.id : "h" + ++next, t }; });
      args.wheel = lines(f.elements.wheel.value, 16, 50);
      if (st.slMine != null) args.linked = Array.from(f.querySelectorAll('input[name="linked"]:checked')).map((x) => x.value);
      try { await call("settings", args); st.msg = "Saved."; } catch (x) { st.msg = x.message; }
      ctx.draw();
    });

    return { tabs, body, settings, rules, tv, load, wire, unwire, redraw, status: K.status };
  };
})();
