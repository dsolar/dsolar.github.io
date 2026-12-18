/* Bowl season (/pools/bowl-season/): every bowl and playoff game from Dec 15 to Jan 25 on one page, with the
   sportsbook line and the college football hub's line (cfb/data/hub.json, cfb/data/extras.json, cfb/model.js) next to
   your Bowl pick'em picks, and the 12-team playoff bracket with each team's chances and your bracket pool's picks.
   Your pools come from the same league functions the Pools page uses (mm_pools_mine, mm_board); signed out, the page
   is the games, the lines and the bracket. */
(function () {
  "use strict";
  const C = window.FK.cloud, P = window.FK.pools, M = window.CFB;
  const app = document.getElementById("app");
  const FROM = "2026-12-15", TO = P.CAL.cfpTitle, ET = { timeZone: "America/New_York" };
  const st = { tab: "next", pool: null, msg: "" };
  try { st.tab = sessionStorage.getItem("bs-tab") || "next"; st.pool = localStorage.getItem("bs-pool"); } catch (e) { /* private mode */ }
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const pct = (p) => (p == null ? "" : p >= 0.995 ? ">99%" : p <= 0.005 ? "<1%" : Math.round(p * 100) + "%");
  const half = (v) => (Math.round(Math.abs(v) * 2) / 2).toFixed(1).replace(/\.0$/, "");
  const todayET = () => new Date().toLocaleDateString("en-CA", ET);
  const dayHead = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  // ESPN parks a kickoff it hasn't timed yet at midnight Eastern
  const clock = (at) => (/T05:00(:00)?(\.000)?Z$/.test(at) ? "Time TBA" : new Date(at).toLocaleTimeString("en-US", Object.assign({ hour: "numeric", minute: "2-digit" }, ET)) + " ET");

  // ---------- teams and lines ----------
  let H = null, X = null, T = {}, BET = {};
  const team = (id) => T[id] || { id: id, short: "TBD", abbr: "TBD" };
  const tbd = (id) => !id || +id < 0 || !T[id];
  const rank = (t) => (t.polls && t.polls.cfp && t.polls.cfp.rank) || null;
  const rec = (t) => (t.record ? t.record.w + "-" + t.record.l : "");
  const logo = (t) => (t.logo ? `<img class="bs-logo" src="${esc(t.logo)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="bs-logo bs-lm">${esc((t.abbr || "?").slice(0, 4))}</span>`);
  const ab = (t) => esc(t.abbr || t.short);
  // the playoff and bowl names, shortened: "College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl"
  const bowlName = (n) => !n ? "" : /Playoff First Round/i.test(n) ? "Playoff first round" : /Playoff Quarterfinal at the (.*)/i.test(n) ? "Playoff quarterfinal, " + n.replace(/.*Quarterfinal at the /i, "") : /Playoff Semifinal at the (.*)/i.test(n) ? "Playoff semifinal, " + n.replace(/.*Semifinal at the /i, "") : /National Championship/i.test(n) ? "National championship" : n;
  const logged = (g) => (X && X.lines && X.lines.games && X.lines.games[g.id]) || null;
  // the hub's line: its current one before kickoff, the one it logged before kickoff after that
  const hubLine = (g) => (tbd(g.home) || tbd(g.away) ? null : g.state === "pre" ? M.line(g.home, g.away, !!g.neutral, X) : logged(g) || M.line(g.home, g.away, !!g.neutral, X));
  const favText = (s, g) => (s == null ? "" : Math.abs(s) < 0.5 ? "Pick'em" : ab(team(s > 0 ? g.home : g.away)) + " −" + half(s));
  const R = () => (X && X.ratings) || {};
  const sd = () => (X && +X.sd) || 14, hfa = () => (X && X.hfa != null ? +X.hfa : 2.5);
  // a's chance to beat b, at a's stadium (home), b's, or a neutral site
  const winP = (a, b, home) => { const r = R(); if (!r[a] || !r[b]) return null; return P.normCdf((r[a].power - r[b].power + (home === a ? hfa() : home === b ? -hfa() : 0)) / sd()); };

  // ---------- your pools ----------
  let pools = [], boards = {};
  const hidden = () => { try { return (JSON.parse(localStorage.getItem("ds-hidden") || "null") || {}).pools || {}; } catch (e) { return {}; } };
  const meId = (b) => (b.members.find((m) => m.me) || {}).id;
  const bowlPools = () => pools.filter((p) => p.kind === "bowls" && boards[p.id]);
  const cfpPools = () => pools.filter((p) => p.kind === "cfpo" && boards[p.id]);
  const curPool = () => { const bp = bowlPools(); return bp.find((p) => p.id === st.pool) || bp[0] || null; };
  async function loadPools() {
    if (!C.user()) return;
    try {
      const hid = hidden();
      pools = ((await C.rpc("mm_pools_mine")) || []).filter((p) => (p.kind === "bowls" || p.kind === "cfpo") && !hid["mm:" + p.id]);
      await Promise.all(pools.map(async (p) => { try { const b = await C.rpc("mm_board", { p_pool: p.id }); if (b && b.ok) { if (p.kind === "bowls") b.games = P.bowlGames(b.games, Date.now()); boards[p.id] = b; } } catch (e) { /* that pool just doesn't show */ } }));
    } catch (e) { st.msg = "Your pools didn't load just now. The games and lines below are still current."; }
  }
  // the pool's own copy of a game: its score syncs every few minutes, sooner than the hub's
  const poolGame = (b, g) => b && (b.games || []).find((x) => String(x.id) === String(g.id));

  // ---------- the games ----------
  function games() {
    return (H.games || []).filter((g) => g.post && g.day >= FROM && g.day <= TO).sort((a, b) => a.at.localeCompare(b.at));
  }
  // where a game stands: the pool's score when it has a final the hub doesn't yet
  function result(g, b) {
    const pg = poolGame(b, g);
    if (pg && pg.final && pg.w) { const hs = pg.a === g.home ? pg.ap : pg.bp, as = pg.a === g.home ? pg.bp : pg.ap; return { final: true, w: String(pg.w), hs: hs, as: as }; }
    if (g.state === "post" && g.hs != null) return { final: true, w: g.hs > g.as ? g.home : g.away, hs: g.hs, as: g.as };
    if (g.state === "in" || (pg && Date.parse(pg.kickoff) <= Date.now() && !pg.final)) return { live: true, hs: g.hs, as: g.as };
    return null;
  }
  function pickLine(g, b) {
    if (!b) return "";
    const uid = meId(b), slot = "g" + g.id, pg = poolGame(b, g);
    if (!pg) return "";
    const mine = (b.picks || []).find((k) => k.user === uid && k.slot === slot) || {};
    const started = pg.kickoff && Date.parse(pg.kickoff) <= Date.now(), res = result(g, b);
    let s = "";
    if (mine.team) {
      const ok = res && res.final ? (res.w === String(mine.team) ? " bs-ok" : " bs-no") : "";
      s = `<span class="bs-mine${ok}">Your pick <b>${esc(team(mine.team).short)}</b>${mine.pts ? `, ${mine.pts} pts` : ""}${ok === " bs-ok" ? ", right" : ok === " bs-no" ? ", wrong" : ""}</span>`;
    } else if (!started) s = `<a class="bs-mine bs-none" href="/pools/bowls/?p=${encodeURIComponent(b.pool.id)}">No pick yet</a>`;
    // everyone's picks show at kickoff
    if (started) {
      const by = {}; let n = 0;
      (b.picks || []).forEach((k) => { if (k.slot === slot && k.team) { by[k.team] = (by[k.team] || 0) + 1; n++; } });
      const top = Object.keys(by).sort((x, y) => by[y] - by[x])[0];
      if (n > 1 && top) s += `<span class="bs-split">Pool: ${by[top]} of ${n} on ${esc(team(top).short)}</span>`;
    }
    return s;
  }
  // a line's number for one side: "−3.5", "+3.5", "PK"
  const sgn = (v) => (Math.abs(v) < 0.25 ? "PK" : (v > 0 ? "+" : "−") + half(v));
  const chip = (l, v, t) => `<span class="bs-ln"${t ? ` title="${t}"` : ""}><i>${l}</i>${v}</span>`;
  /* A game as a small scoreboard: the bowl's badge and name, each team on its own row with the book's spread, the
     hub's chance and the score, then every number on the line (the book's spread and total, where it opened, the
     hub's line, the share of bets and Kalshi's price) and your pick. */
  function gameRow(g, b) {
    const h = team(g.home), a = team(g.away), l = hubLine(g), m = g.market, res = result(g, b), pre = g.state === "pre" && !(res && res.live);
    const bx = (BET && BET[g.id]) || {}, an = bx.an, k = bx.k;
    const bm = m && m.spread != null && isFinite(+m.spread) ? +m.spread : null;
    const row = (t, home) => {
      if (tbd(t.id)) return `<div class="bs-tm"><span class="bs-logo bs-lm"></span><span class="bs-nm bs-tbd">${/Quarterfinal/i.test(g.note || "") ? "First-round winner" : /Semifinal/i.test(g.note || "") ? "Quarterfinal winner" : "To be set"}</span><span></span><span></span><span></span></div>`;
      const won = res && res.final && res.w === String(t.id), lost = res && res.final && !won;
      const bk = bm == null ? null : home ? -bm : bm, p = l ? (home ? l.prob : 1 - l.prob) : null;
      const sc = res && res.hs != null ? (home ? res.hs : res.as) : null;
      return `<div class="bs-tm${won ? " won" : lost ? " lost" : ""}">${logo(t)}<span class="bs-nm">${rank(t) ? `<small class="rk">${rank(t)}</small>` : ""}${esc(t.short)}${rec(t) ? ` <small>${esc(rec(t))}</small>` : ""}</span>
        <span class="bs-sp${bk != null && bk < 0 ? " fav" : ""}">${bk == null ? "" : sgn(bk)}</span><span class="bs-pc">${p == null ? "" : `<i style="--p:${Math.round(p * 100)}%"></i>${pct(p)}`}</span><b class="bs-sc">${sc == null ? "" : sc}</b></div>`;
    };
    const chips = [];
    if (bm != null) {
      chips.push(chip(esc(m.book || "Book"), `<b>${favText(bm, g)}</b>`, "The sportsbook line") + (m.total ? chip("O/U", `<b>${esc(m.total)}</b>`) : ""));
      // where it opened: betting.json carries the home side's number, the other way round from the book's margin
      if (an && an.op && isFinite(an.op[0]) && Math.abs(-an.op[0] - bm) >= 0.5) chips.push(chip("Opened", favText(-an.op[0], g)));
    }
    if (l) chips.push(chip("Hub", favText(l.spread, g), "The NCAAF hub's own line from its power ratings"));
    if (an && an.sp && isFinite(an.sp[1]) && an.sp[1] > 0 && an.sp[1] < 100) { const hp = an.sp[1] >= 50; chips.push(chip("Bets", `${Math.round(hp ? an.sp[1] : 100 - an.sp[1])}% ${ab(hp ? h : a)}`, "Share of bets on the spread across the books Action Network tracks")); }
    if (k && isFinite(k.h) && isFinite(k.a) && (k.v || 0) >= 500) { const hf = k.h >= k.a; chips.push(chip("Kalshi", `${ab(hf ? h : a)} ${Math.round(100 * (hf ? k.h : k.a))}¢`, "Kalshi's price on that team to win")); }
    if (l && bm != null && pre && Math.abs(l.spread - bm) >= 4) chips.push(`<span class="bs-edge">Hub likes <b>${ab(team(l.spread > bm ? g.home : g.away))}</b> by ${half(l.spread - bm)} more than the book</span>`);
    const when = res && res.live ? `<b class="bs-live">Live</b>` : res && res.final ? "Final" : esc(clock(g.at));
    const meta = [when, g.tv ? esc(g.tv) : "", [g.venue, g.city].filter(Boolean).map(esc).join(", ")].filter(Boolean).join('<span aria-hidden="true"> · </span>');
    const prev = !tbd(g.home) && !tbd(g.away) ? `<a class="bs-prev" href="/cfb/#/matchup?a=${esc(g.away)}&b=${esc(g.home)}&site=${g.neutral ? "n" : "b"}">Preview</a>` : "";
    const pick = pickLine(g, b);
    return `<article class="bs-g${/Playoff|National Championship/i.test(g.note || "") ? " cfp" : ""}">
      <header>${P.bowlBadge(g.note, 44)}<div class="bs-ht"><b class="bs-bowl">${esc(P.bowlTitle(g.note))}</b><span class="bs-when">${meta}</span></div></header>
      <div class="bs-tms"><div class="bs-th" aria-hidden="true"><span></span><span>${bm != null ? "Spread" : ""}</span><span>${l ? "Hub" : ""}</span><span></span></div>${row(a, false)}${row(h, true)}</div>
      ${chips.length || prev ? `<p class="bs-facts">${chips.join("")}${prev}</p>` : ""}
      ${pick ? `<p class="bs-pick">${pick}</p>` : ""}</article>`;
  }

  // ---------- the bracket ----------
  const field = () => { const s = X && X.season_sim, pj = s && (s.official || s.projected); return pj && Array.isArray(pj.seeds) ? pj.seeds.slice(0, 12).map((id, i) => ({ team: String(id), seed: i + 1 })) : []; };
  const pairGame = (a, b) => (H.games || []).find((g) => g.post && ((g.home === a && g.away === b) || (g.home === b && g.away === a)));
  const cfpGame = (a, re) => (H.games || []).find((g) => g.post && re.test(g.note || "") && (g.home === a || g.away === a));
  function bracketState(F) {
    const won = {};
    for (let i = 0; i < 4; i++) {
      const br = P.cfpBracket(F, won);
      br.r1.concat(br.qf, br.sf, [br.ch]).forEach((s) => { if (won[s.slot] || !s.a || !s.b) return; const g = pairGame(s.a, s.b); if (g && g.state === "post" && g.hs != null) won[s.slot] = g.hs > g.as ? g.home : g.away; });
    }
    return { br: P.cfpBracket(F, won), won: won };
  }
  // each team's chance to reach every round from here: the bracket played out with the hub's ratings (first-round
  // games at the higher seed's stadium, the rest neutral), games already played counting as played
  function reach(F, S) {
    const seedOf = {}; F.forEach((f) => { seedOf[f.team] = f.seed; });
    const dist = (s, teamsA, teamsB, home) => {
      const out = {};
      if (S.won[s]) { out[S.won[s]] = 1; return out; }
      Object.keys(teamsA).forEach((x) => Object.keys(teamsB).forEach((y) => {
        const p = winP(x, y, home ? (seedOf[x] < seedOf[y] ? x : y) : null); if (p == null) return;
        const w = teamsA[x] * teamsB[y]; out[x] = (out[x] || 0) + w * p; out[y] = (out[y] || 0) + w * (1 - p);
      }));
      return out;
    };
    const one = (t) => { const o = {}; if (t) o[t] = 1; return o; }, br = S.br;
    const r1 = br.r1.map((g) => dist(g.slot, one(g.a), one(g.b), true));
    const qf = br.qf.map((g, i) => dist(g.slot, one(g.a), r1[i], false));
    const sf = [0, 1].map((i) => dist("s" + (i + 1), qf[i * 2], qf[i * 2 + 1], false));
    const ch = dist("ch", sf[0], sf[1], false);
    return { r1: r1, qf: qf, sf: sf, ch: ch };
  }
  function bracket() {
    const F = field(); if (F.length < 12) return "";
    const S = bracketState(F), O = reach(F, S), br = S.br, seed = br.seed;
    const cp = cfpPools()[0], cb = cp && boards[cp.id], uid = cb && meId(cb), mine = {};
    if (cb) (cb.picks || []).forEach((k) => { if (k.user === uid && k.team && k.slot !== "tb") mine[k.slot] = String(k.team); });
    const tm = (t, p, slot, need) => {
      const x = t ? team(t) : null, w = S.won[slot], pk = mine[slot] && mine[slot] === t;
      return `<div class="bs-bt${w ? (w === t ? " won" : " lost") : ""}${pk ? " pk" : ""}">${x ? `<small>${seed[t]}</small>${logo(x)}<span>${esc(x.short)}</span>` : `<span class="ps">${esc(need)}</span>`}${p != null && !w ? `<b>${pct(p)}</b>` : ""}</div>`;
    };
    const when = (a, b, re) => { const g = a && b ? pairGame(a, b) : a ? cfpGame(a, re) : null; return g ? `${dayHead(g.day)}, ${esc(bowlName(g.note).replace(/^Playoff (first round|quarterfinal),? ?/, "") || g.venue || "")}` : ""; };
    const col = (title, list) => `<div class="bs-col"><h4>${title}</h4>${list.join("")}</div>`;
    const r1 = br.r1.map((g, i) => `<div class="bs-m"><p class="ps">${when(g.a, g.b, /First Round/i) || "First round"}</p>${tm(g.b, winP(g.b, g.a, g.a), g.slot)}${tm(g.a, winP(g.a, g.b, g.a), g.slot)}</div>`);
    const qf = br.qf.map((g, i) => { const op = O.r1[i], pa = O.qf[i][g.a]; return `<div class="bs-m"><p class="ps">${when(g.a, g.b, /Quarterfinal/i) || "Quarterfinal"}</p>${tm(g.a, pa, g.slot)}${g.b ? tm(g.b, O.qf[i][g.b], g.slot) : tm(null, null, g.slot, "First-round winner")}${!g.b ? `<p class="bs-odds">To win here: ${Object.keys(op).map((t) => esc(team(t).abbr) + " " + pct(O.qf[i][t])).join(" · ")}</p>` : ""}</div>`; });
    const sf = br.sf.map((g, i) => `<div class="bs-m"><p class="ps">Semifinal</p>${g.a ? tm(g.a, O.sf[i][g.a], g.slot) : tm(null, null, g.slot, "Quarterfinal winner")}${g.b ? tm(g.b, O.sf[i][g.b], g.slot) : tm(null, null, g.slot, "Quarterfinal winner")}</div>`);
    const fav = Object.keys(O.ch).sort((x, y) => O.ch[y] - O.ch[x]).slice(0, 4);
    const ch = `<div class="bs-m"><p class="ps">${dayHead(TO)}</p>${br.ch.a ? tm(br.ch.a, O.ch[br.ch.a], "ch") : tm(null, null, "ch", "Semifinal winner")}${br.ch.b ? tm(br.ch.b, O.ch[br.ch.b], "ch") : tm(null, null, "ch", "Semifinal winner")}</div><p class="bs-odds"><b>Title chances</b> ${fav.map((t) => esc(team(t).short) + " " + pct(O.ch[t])).join(" · ")}</p>`;
    const cr = cb ? P.cfpo(cb, Date.now()).rows.find((r) => r.me) : null;
    return `<section class="card bs-br" id="bracket" aria-label="Playoff bracket"><div class="mod-h"><h2>Playoff bracket</h2><span class="grow"></span>${cp ? `<a class="btn sm ghost" href="/pools/cfp-bracket/?p=${encodeURIComponent(cp.id)}">${esc(cp.name)}</a>` : `<a class="btn sm ghost" href="/cfb/#/playoff">Playoff odds</a>`}</div>
      <div class="bd"><p class="ps">Each team's chance to win that game, played out with the hub's ratings.${cb ? ` Your bracket's picks are outlined${cr ? `; you're ${P.ord(cr.place)} in ${esc(cp.name)} with ${cr.points} points` : ""}.` : ""}</p>
      <div class="bs-cols">${col("First round", r1)}${col("Quarterfinals", qf)}${col("Semifinals", sf)}${col("Title game", [ch])}</div></div></section>`;
  }

  // ---------- your pools card ----------
  function poolsCard() {
    if (!C.user()) return `<section class="card bs-you"><div class="bd"><p><b>Your picks go here.</b> Sign in on <a href="/pools/bowls/">Bowl pick'em</a> and join or make a pool, and this page shows your pick and confidence number on every game.</p></div></section>`;
    const bp = bowlPools(), cur = curPool();
    if (!bp.length && !cfpPools().length) return `<section class="card bs-you"><div class="bd"><p>You're not in a bowl pool yet. <a href="/pools/bowls/">Make one</a>, send the link, and your picks show up next to every game here.</p></div></section>`;
    let h = "";
    if (cur) {
      const b = boards[cur.id], B = P.bowls(b, Date.now()), me = B.rows.find((r) => r.me) || {};
      const top = B.rows.filter((r, i) => i < 5 || r.me);
      h = `<div class="mod-h"><h2>${esc(cur.name)}</h2><span class="grow"></span>${bp.length > 1 ? `<select data-pool aria-label="Pool">${bp.map((p) => `<option value="${esc(p.id)}"${p.id === cur.id ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select>` : ""}<a class="btn sm ghost" href="/pools/bowls/?p=${encodeURIComponent(cur.id)}">Open pool</a></div>
        <div class="bd"><p class="bs-me">${me.place ? `You're <b>${P.ord(me.place)}</b> of ${B.rows.length} with <b>${me.points}</b> points, ${me.right}-${me.wrong}, and up to ${me.max} possible.` : ""} ${me.picked < B.n ? `You've picked ${me.picked || 0} of ${B.n} games.` : ""}</p>
        <table class="t bs-st"><thead><tr><th class="r">#</th><th>Entry</th><th class="r">Pts</th><th class="r">Max</th></tr></thead><tbody>${top.map((r) => `<tr class="${r.me ? "me" : ""}"><td class="r num">${r.place}</td><td>${esc(r.name)}</td><td class="r num">${r.points}</td><td class="r num">${r.max}</td></tr>`).join("")}</tbody></table></div>`;
    } else h = `<div class="bd"><p>Your bracket pool is below. <a href="/pools/bowls/">Make a Bowl pick'em pool</a> to see a pick on every game here too.</p></div>`;
    return `<section class="card bs-you">${h}</section>`;
  }

  function render() {
    const all = games(), b = curPool() && boards[curPool().id], today = todayET();
    let list = st.tab === "done" ? all.filter((g) => result(g, b) && result(g, b).final).reverse() : st.tab === "next" ? all.filter((g) => g.day >= today || (result(g, b) && result(g, b).live)) : all;
    const days = []; list.forEach((g) => { const d = days[days.length - 1]; if (d && d.day === g.day) d.g.push(g); else days.push({ day: g.day, g: [g] }); });
    const seg = [["next", "Coming up"], ["done", "Results"], ["all", "All games"]].map(([k, l]) => `<button type="button" data-tab="${k}"${st.tab === k ? ' aria-pressed="true"' : ""}>${l}</button>`).join("");
    const upd = H.updated ? new Date(H.updated).toLocaleString("en-US", Object.assign({ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }, ET)) + " ET" : "";
    app.innerHTML = `<div class="wrap page pl g-bowls bs">
      <section class="pl-band"><div class="pl-band-in"><p class="pl-kick">Pools · NCAAF</p><h1 class="disp">Bowl season</h1><p class="pl-sub">Every bowl and playoff game from Dec 15 to Jan 25, with the book's line and the <a href="/cfb/">NCAAF hub</a>'s next to your pool picks.</p></div></section>
      ${st.msg ? `<div class="pl-note">${esc(st.msg)}</div>` : ""}
      <div class="bs-grid"><div class="bs-side">${poolsCard()}</div>
      <div class="bs-main"><div class="bs-top"><div class="bs-seg" role="group" aria-label="Which games">${seg}</div><a class="bs-jump" href="#bracket">Playoff bracket</a></div>
        ${days.length ? days.map((d) => `<h3 class="bs-day">${dayHead(d.day)}${d.day === today ? " <small>Today</small>" : ""}</h3>${d.g.map((g) => gameRow(g, b)).join("")}`).join("") : `<div class="pl-note">${st.tab === "done" ? "No bowl games are final yet. The first one kicks off Dec 15." : "That's the season."}</div>`}
        <p class="ps">Lines and scores from ESPN through the <a href="/cfb/">NCAAF hub</a>${upd ? `, updated ${esc(upd)}` : ""}. The hub's line is its own projection from its power ratings; its win chance is for the favorite.</p></div>
      <div class="bs-brw">${bracket()}</div></div></div>`;
  }
  app.addEventListener("click", (e) => {
    const j = e.target.closest(".bs-jump"); if (j) { e.preventDefault(); const br = document.getElementById("bracket"); if (br) br.scrollIntoView({ behavior: "smooth" }); return; }
    const t = e.target.closest("[data-tab]"); if (!t) return;
    st.tab = t.dataset.tab; try { sessionStorage.setItem("bs-tab", st.tab); } catch (x) { /* fine */ }
    render();
  });
  app.addEventListener("change", (e) => {
    if (!e.target.matches("[data-pool]")) return;
    st.pool = e.target.value; try { localStorage.setItem("bs-pool", st.pool); } catch (x) { /* fine */ }
    render();
  });
  // theme button in the masthead, as on the other pool pages
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-theme]"); if (!b) return;
    const on = document.documentElement.dataset.theme !== "dark";
    document.documentElement.dataset.theme = on ? "dark" : "light";
    try { localStorage.setItem("fk-lab:theme", JSON.stringify(on ? "dark" : "light")); } catch (x) { /* private mode */ }
    b.textContent = on ? "Light" : "Dark";
  });
  (async function start() {
    C.fromLink();
    const tb = document.querySelector("button[data-theme]"); if (tb) tb.textContent = document.documentElement.dataset.theme === "dark" ? "Light" : "Dark";
    try {
      [H, X] = await Promise.all(["/cfb/data/hub.json", "/cfb/data/extras.json"].map((u) => fetch(u, { cache: "no-cache" }).then((r) => r.json())));
      // the public side of each line (tools/betting_pull.py): where it opened, the share of bets, Kalshi's price
      try { BET = ((await fetch("/cfb/data/betting.json", { cache: "no-cache" }).then((r) => r.json())) || {}).games || {}; } catch (e) { BET = {}; }
      (H.teams || []).forEach((t) => { T[t.id] = t; });
    } catch (e) { app.querySelector(".pl-sub").insertAdjacentHTML("afterend", `<p class="pl-note">The games didn't load. Try again in a minute.</p>`); return; }
    await loadPools();
    render();
    if (location.hash === "#bracket") { const br = document.getElementById("bracket"); if (br) br.scrollIntoView(); }
    // while a game is on, the page picks up new scores every two minutes
    setInterval(async () => { if (document.hidden || !games().some((g) => g.state === "in" || (Date.parse(g.at) <= Date.now() && g.state === "pre"))) return; try { H = await fetch("/cfb/data/hub.json", { cache: "no-cache" }).then((r) => r.json()); boards = {}; await loadPools(); render(); } catch (e) { /* next time */ } }, 120e3);
  })();
})();
