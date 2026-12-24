/* Draft Lab: mock drafts against bots, built on the Fantasy Kit. Everything stays on this device. */
(function () {
  "use strict";
  // ESPN market data (ranks, ADP, auction prices) exists for these sports only: tools/market_pull.py
  const MARKET_SPORTS = new Set(["nfl", "nba", "mlb", "nhl"]);
  const { sports: S, value: V, draft: F, ui: U } = window.FK;
  const E = window.FK.experience;
  const { esc, $, $$ } = U;
  const N = window.FK.nav;   // Draft Lab's one navigation (nav.js)
  const onRank = /\/rankings\/?$/.test(location.pathname);
  const store = U.store("fk-lab");
  const theme = U.theme("fk-lab");
  const top = $("#top"), app = $("#app");
  const BLURB = { nhl: "Real NHL stats, goalie workloads and contracts", nba: "Real per-game lines, 9-cat or points", nfl: "Season points, half PPR, PPR or standard", mlb: "Last season paced to full, 5x5 or 8x8" };
  const DEFAULTS = { sport: S.inSeason(), scoring: "", type: "snake", teams: 10, slot: 0, clock: 30, budget: 200, bench: null, lineup: "", name: "", reveal: "start", test: 1, trades: 1, ...window.FK.setup.ELEPHANT_DEF };
  let cfg = Object.assign({}, DEFAULTS, store.get("cfg", {}));
  // Draft Dare: a finished mock's link drops a friend into the same draft (the same settings, seed and seat, so the
  // bots pick the same way until someone's picks differ) with your grade to beat. ?dare=<base64url JSON>
  // { v: 1, c: the mock's settings, s: seed, n: who dared, g: grade, p: projected points or value, pts, k: pick }
  const DARE_TYPES = ["snake", "linear", "3rr"];
  const dareOk = (c) => !!c && DARE_TYPES.includes(c.type) && !c.day && !c.sd && !c.hz && !c.rl;
  const b64 = {
    enc: (o) => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
    dec: (x) => JSON.parse(decodeURIComponent(escape(atob(x.replace(/-/g, "+").replace(/_/g, "/"))))),
  };
  let dare = null;
  try { const q = new URLSearchParams(location.search).get("dare"); if (q) { const d = b64.dec(q); if (d && d.s != null && dareOk(d.c) && S[d.c.sport]) dare = d; } } catch (e) { /* a broken link: no dare */ }
  const aGrade = (g) => `${/^[AEF]/.test(g) ? "an" : "a"} ${g}`;
  const dareScore = (x) => (x.pts ? `${Math.round(x.p)} projected points` : `${Number(x.p).toFixed(1)} value`);
  // Bot styles (setup's "How the bots draft"): each bot can lean a way, through the room's hooks.worth. Dealt from the
  // draft's seed (on its own stream, so the order and the bots' names don't change), so a dare drafts the same way.
  //   m(p, round, have, team) -> a multiplier on how much that bot likes p; have = his players' positions so far
  const posIs = (p, k) => S.positions(p).includes(k);
  const young = (p) => (p.age ? p.age <= 24 : /^(FR|SO|RS-?FR)/i.test(p.yr || "")), old = (p) => (p.age ? p.age >= 29 : /^(SR|GR|5)/i.test(p.yr || ""));
  const STYLES = {
    zero: { label: "Zero RB", sports: ["nfl"], m: (p, r) => (posIs(p, "RB") && r <= 5 ? 0.6 : (posIs(p, "WR") || posIs(p, "TE")) && r <= 6 ? 1.12 : 1) },
    hero: { label: "Hero RB", sports: ["nfl"], m: (p, r, have) => { if (!posIs(p, "RB")) return 1; const n = have.filter((x) => x.includes("RB")).length; return n === 0 && r <= 2 ? 1.3 : n >= 1 && r <= 7 ? 0.7 : 1; } },
    robust: { label: "Robust RB", sports: ["nfl", "cfb"], m: (p, r) => (posIs(p, "RB") && r <= 6 ? 1.25 : 1) },
    qb: { label: "Quarterback early", sports: ["nfl", "cfb"], m: (p, r) => (posIs(p, "QB") && r <= 5 ? 2.3 : 1) },
    lateqb: { label: "Late quarterback", sports: ["nfl"], m: (p, r) => (posIs(p, "QB") && r <= 9 ? 0.45 : 1) },
    te: { label: "Tight end early", sports: ["nfl"], m: (p, r) => (posIs(p, "TE") && r <= 5 ? 2 : 1) },
    bigs: { label: "Bigs early", sports: ["nba", "cbb"], m: (p, r) => (posIs(p, "C") && r <= 6 ? 1.25 : 1) },
    aces: { label: "Aces early", sports: ["mlb"], m: (p, r) => (posIs(p, "SP") && r <= 6 ? 1.3 : 1) },
    bats: { label: "Bats first", sports: ["mlb"], m: (p, r) => ((posIs(p, "SP") || posIs(p, "RP")) && r <= 8 ? 0.7 : 1) },
    goalies: { label: "Goalies early", sports: ["nhl"], m: (p, r) => (posIs(p, "G") && r <= 5 ? 1.4 : 1) },
    youth: { label: "Youth movement", m: (p) => (young(p) ? 1.2 : old(p) ? 0.82 : 1) },
    vets: { label: "Win now", m: (p) => (old(p) ? 1.12 : young(p) ? 0.85 : 1) },
    homer: { label: "Homer", m: (p, r, have, t) => (t.homer && p.t === t.homer ? 1.4 : 1) },
    gut: { label: "Gut feel", m: (p, r, have, t) => 0.75 + ((fnv(t.id + ":" + p.id + ":" + (t.gut || 0)) % 1000) / 1000) * 0.55 },
  };
  const stylesFor = (sport) => Object.keys(STYLES).filter((k) => !STYLES[k].sports || STYLES[k].sports.includes(sport));
  // hand each bot its style; a homer gets a team that has players in the pool
  function dealStyles(D, c, P) {
    const pick = c.bots || "std"; if (pick === "std") return;
    const ks = stylesFor(c.sport), r = F.rng((D.seed ^ 0x5bd1e995) >>> 0);
    const pro = [...new Set(P.players.map((p) => p.t).filter((t) => t && t !== "FA"))].sort();
    D.teams.forEach((t, i) => {
      if (i === 0) return;
      const k = pick === "mix" ? ks[Math.floor(r() * ks.length)] : ks.includes(pick) ? pick : null;
      if (!k) return;
      t.styleKey = k; t.gut = Math.floor(r() * 1e6);
      if (k === "homer") t.homer = pro[Math.floor(r() * pro.length)];
      t.style = k === "homer" && t.homer ? `${t.homer} homer` : STYLES[k].label;
    });
  }
  const styleHooks = {
    worth(D, team, p, w) {
      const st = team && team.styleKey && STYLES[team.styleKey];
      if (!st || w == null || team.id === 0) return w;
      const k = D.board.findIndex((x) => !x), round = k < 0 ? D.rounds || 99 : Math.floor(k / D.teams.length) + 1;
      const have = D.board.filter((x) => x && x.team === team.id).map((x) => (P0 && P0.byId[x.pid] ? S.positions(P0.byId[x.pid]) : []));
      const m = st.m(p, round, have, team);
      return w >= 0 ? w * m : w / m;
    },
  };
  let P0 = null;   // the open mock's players by id, for styleHooks
  // Mock of the day: one seeded draft a day that everyone gets, the sport turning over among those in season, with a
  // board of grades (Supabase md_post / md_board, tools/mock_daily_supabase.sql). One try a device: the first result
  // posts; a replay doesn't count. Stored as fk-lab:md-<day> = { sport, g, p, pts, posted }.
  const SUPA = "https://baxrczyufqbzrogftmyn.supabase.co", SKEY = "sb_publishable_brDXGevzcoI7mBaPO7Plow_yaUy4gk4";
  const MD_SEASONS = { nfl: ["09-01", "02-10"], nba: ["10-20", "06-20"], nhl: ["10-05", "06-20"], mlb: ["03-25", "10-31"], cbb: ["11-03", "04-08"], cfb: ["08-25", "01-20"] };
  const nyDay = (t) => new Date(t || Date.now()).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const fnv = (x) => { let h = 2166136261; for (let i = 0; i < x.length; i++) { h ^= x.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  function dailyOf(day) {
    const md = day.slice(5), on = ([a, b]) => (a <= b ? md >= a && md <= b : md >= a || md <= b);
    const list = Object.keys(MD_SEASONS).filter((k) => S[k] && on(MD_SEASONS[k]));
    const sport = list.length ? list[fnv(day) % list.length] : "nfl";
    const c = Object.assign({}, DEFAULTS, { sport, scoring: Object.keys(S[sport].scorings)[0], type: "snake", teams: 10, slot: 0, clock: 30, lineup: "", bench: null, name: cfg.name || "", trades: 1 });
    return { day, sport, c, seed: fnv(day + ":" + sport + ":md") % 2 ** 31 };
  }
  function mdRpc(fn, body) {
    const h = { apikey: SKEY, "Content-Type": "application/json" };
    const call = (x) => fetch(`${SUPA}/rest/v1/rpc/${fn}`, { method: "POST", headers: x, body: JSON.stringify(body) });
    return call(h).then((r) => (r.status === 401 ? call(Object.assign({ Authorization: "Bearer " + SKEY }, h)) : r)).then((r) => { if (!r.ok) throw new Error(r.status); return r.status === 204 ? null : r.json(); });
  }
  const mdDevice = () => { let id = null; try { id = JSON.parse(localStorage.getItem("gtp-device")); } catch (e) { /* none yet */ } if (!id) { id = window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now(); try { localStorage.setItem("gtp-device", JSON.stringify(id)); } catch (e) { /* private mode */ } } return id; };
  const mdName = () => { try { return JSON.parse(localStorage.getItem("gtp-name")) || ""; } catch (e) { return ""; } };
  // a day's board: the top ten, cached for a minute so a re-render doesn't ask again
  const mdCache = {};
  const mdList = (day) => `<ol class="md-bl" data-mdboard="${esc(day)}" aria-label="Today's board">${(mdCache[day] && mdCache[day].html) || `<li class="md-note">Loading the board…</li>`}</ol>`;
  function mdFill() {
    setTimeout(() => document.querySelectorAll("[data-mdboard]").forEach((el) => {
      const day = el.dataset.mdboard, c = mdCache[day];
      if (c && c.html) el.innerHTML = c.html;
      if (c && (c.busy || Date.now() - c.at < 60e3)) return;
      mdCache[day] = Object.assign(c || {}, { busy: true });
      const put = (html) => { mdCache[day] = { html, at: Date.now() }; document.querySelectorAll(`[data-mdboard="${day}"]`).forEach((x) => { x.innerHTML = html; }); };
      mdRpc("md_board", { p_day: day, p_device: mdDevice() }).then((rows) => put((rows || []).slice(0, 10).map((r, i) => { const sc = parseFloat(r.score); return `<li class="${r.me ? "me" : ""}"><span>${i + 1}</span><b>${esc(r.player)}</b><em>${esc(r.grade)}, ${sc >= 100 ? Math.round(sc) : sc.toFixed(1)}</em></li>`; }).join("") || `<li class="md-note">Nobody has posted yet. Be first.</li>`),
        () => put(`<li class="md-note">The board isn't loading right now.</li>`));
    }), 0);
  }
  if ([-20, -30, -60].includes(cfg.clock)) cfg.clock = -200;                // the old per-round banks
  // ?s=nfl (from the fantasy hub) picks the sport for setup and rankings
  const query = new URLSearchParams(location.search), qs = query.get("s");
  if (S[qs] && qs !== cfg.sport) { cfg = Object.assign(cfg, { sport: qs, scoring: "", lineup: "", bench: null }); store.set("cfg", cfg); }
  if (S[cfg.sport].scorings[query.get("scoring")]) cfg.scoring = query.get("scoring");
  for (const k of ["teams", "budget", "bench"]) { const v = Number(query.get(k)); if (query.has(k) && Number.isInteger(v) && v >= (k === "teams" ? 2 : k === "budget" ? 1 : 0) && v <= (k === "teams" ? 20 : k === "budget" ? 10000 : 30)) cfg[k] = v; }
  if (query.get("lineup") && query.get("lineup").split(/[\s,]+/).every((k) => S[cfg.sport].slots[k] && k !== "BN")) cfg.lineup = query.get("lineup");
  store.set("cfg", cfg);
  let mock = store.get("mock", null);            // { cfg, D }
  const cache = {};
  let roomCtl = null;
  // ?p=<id> (from the header's player search) opens that player's card once the rankings are up
  let openPlayer = new URLSearchParams(location.search).get("p");
  const rank = { sport: cfg.sport, scoring: "", f: { q: "", pos: cfg.sport === "nhl" ? "g:sk" : "", team: "", conf: query.get("conf") || "" }, sort: { k: "rank", dir: 1 }, mode: "default" };

  // the conference filter, kept in the address so a link opens the same list (?conf=ACC|Big Ten)
  function setConf(v) {
    rank.f.conf = v; rank.f.team = "";
    const q = new URLSearchParams(location.search); if (v) q.set("conf", v); else q.delete("conf");
    history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : "") + location.hash);
  }

  // The fetch is shared while it's in flight, so a prefetch and the real load never download the file twice.
  const loading = {};
  async function loadSport(key) {
    if (!cache[key]) {
      loading[key] = loading[key] || fetch(`data/${key}.json`, { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(`Couldn't load ${key} players`); return r.json(); }).finally(() => { delete loading[key]; });
      cache[key] = await loading[key];
    }
    return cache[key];
  }
  // A fresh sport object linked to its data, the lineup this league uses (slots nobody in the pool can fill are
  // dropped, like kickers before the football feed has them), and the pool valued for this league.
  // When this sport's data last refreshed, and anything the daily health check (data/health.json) flagged for it.
  let health;
  async function freshness(sp) {
    if (health === undefined) health = await fetch("data/health.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const day = (t) => { const d = new Date(t); return isNaN(d) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" }); };
    const mine = ((health && health.problems) || []).filter((x) => x.includes(`${sp.key}.json`) || x.includes(`-${sp.key}.json`));
    return `Player data updated ${day(sp.data.updated)}${sp.market && sp.market.updated ? `, outside rankings ${day(sp.market.updated)}` : ""}. ${mine.length ? `<span class="loss">Data check: ${esc(mine.join("; "))}.</span> ` : ""}`;
  }
  // Outside dynasty rankings (data/dynasty-<sport>.json, rebuilt daily by tools/dynasty_pull.py), when there are any.
  const dynCache = {};
  const mktCache = {};
  async function loadMarket(k) {
    if (!(k in mktCache)) mktCache[k] = !MARKET_SPORTS.has(k) ? null : fetch(`data/market-${k}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    return mktCache[k];
  }
  // The projection systems for a sport (data/projections-<sport>.json; sports.js withProjection): FanGraphs' for
  // baseball, Sleeper's and ESPN's for football and basketball. Which one values the pool is cfg["proj_" + sport],
  // "auto" (or unset) for the file's default. projFiles holds each file once it's in, for the pickers.
  if (cfg.proj && !cfg.proj_mlb) { cfg.proj_mlb = cfg.proj; delete cfg.proj; }
  const projFiles = {}, projPs = {};
  const loadProj = (k) => (!S.PROJ_SPORTS.has(k) ? Promise.resolve(null) : projPs[k] || (projPs[k] = fetch(`data/projections-${k}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => (projFiles[k] = j || null))));
  const projPick = (id, k, cur) => { const f = projFiles[k], o = S.projOptions(f); return o.length > 1 ? `<label class="sr" for="${id}">Projections</label><select id="${id}" data-f="proj_${k}">${[["auto", `${(o.find((x) => x[0] === f.default) || [, "Default"])[1]} (default)`]].concat(o.filter((x) => x[0] !== f.default)).map(([v, l]) => `<option value="${esc(v)}"${v === (cur || "auto") ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>` : ""; };
  async function loadDynasty(k) {
    if (k === "nhl") return null;
    if (!(k in dynCache)) dynCache[k] = fetch(`data/dynasty-${k}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    return dynCache[k];
  }
  async function pool(c) {
    // the outside rankings download alongside the players rather than after them
    const mkt = loadMarket(c.sport), dynP = c.dynasty ? loadDynasty(c.sport) : null;
    let data = await loadSport(c.sport);
    const pk = c["proj_" + c.sport];
    if (pk && pk !== "auto") data = S.withProjection(data, await loadProj(c.sport), pk);
    const sport = S.attach(Object.assign({}, S[c.sport]), data);
    const have = new Set(data.players.flatMap((p) => p.pos));
    const ds = dayOn(c) ? daySlate(c) : null;
    if (dayOn(c) && !ds) throw new Error(scheds[c.sport] && scheds[c.sport].error ? "Couldn't reach the schedule. Try again in a moment." : scheds[c.sport] ? (S.daily(c.sport) ? "There are no games left tonight or tomorrow. Turn off one day to draft the season." : "There are no games left this week or next. Turn off one week to draft the season.") : "Tonight's games are still loading. Try again in a moment.");
    const want = ds ? ds.lineup.lineup.slice() : sdOn(c) ? S.SHOWDOWN.lineup.slice() : hzOn(c) ? ONE_WEEK_NFL.slice() : (c.lineup ? c.lineup.split(/[\s,]+/).filter(Boolean) : sport.lineup).filter((s) => sport.slots[s] && s !== "BN");
    const lineup = want.filter((s) => sport.slots[s] === "*" || sport.slots[s].some((x) => have.has(x)));
    const conf = confOf(c, data);
    let players = data.players.filter((p) => (!sdOn(c) || p.t === c.sdA || p.t === c.sdH) && (!ds || ds.slate.teams.includes(p.t)) && (!conf || (data.teams[p.t] && data.teams[p.t].conf === conf))).map((p) => Object.assign({}, p));
    const hcf = hcOn(c) ? await loadHc(c.sport) : null;
    if (hcOn(c) && !hcf) throw new Error("Couldn't load the contracts. Try again, or turn Hard Cap off.");
    if (hcf) { S.addContracts(players, hcf, { year: hcf.year, min: hcf.min }); players = S.capPool(players); }
    const scoring = sport.scorings[c.scoring] ? c.scoring : Object.keys(sport.scorings)[0];
    const bench = ds ? ds.lineup.bench : sdOn(c) ? S.SHOWDOWN.bench : hzOn(c) ? 0 : c.bench == null ? sport.bench : c.bench;
    const dyn = dynP ? await dynP : null;
    // a showdown of a real game on this week's or next week's schedule plays that week's projections
    const sdWk = sdOn(c) && sched ? (sched.weeks.find((w) => (w.games || []).some((g) => g.away === c.sdA && g.home === c.sdH)) || {}).week : null;
    V.evaluate(sport, players, { teams: c.teams, lineup, bench, scoring, budget: sdOn(c) ? 50 : c.budget, week: sdWk ? S.weekFor({ season: { showdown: { week: sdWk } } }, sport) : null, dynasty: !!c.dynasty, dynastyRanks: dyn, market: await mkt });
    return { sport, players, lineup, scoring, bench, data, slate: ds ? ds.slate : null, hcf, conf };
  }
  // college: a mock kept to one conference (cfg.conf), the way college leagues can keep their pool to chosen
  // conferences. A one-day or one-week slate already picks its own schools, so it wins
  function confOf(c, data) {
    if (!c.conf || !(S[c.sport] && S[c.sport].college) || dayOn(c)) return "";
    const t = data && data.teams && !Array.isArray(data.teams) ? data.teams : null;
    return t && Object.values(t).some((x) => x.conf === c.conf) ? c.conf : "";
  }
  function confList(key) {
    const d = cache[key], t = d && d.teams && !Array.isArray(d.teams) ? d.teams : null;
    if (!t) return null;
    const n = {};
    d.players.forEach((p) => { const cf = t[p.t] && t[p.t].conf; if (cf) n[cf] = (n[cf] || 0) + 1; });
    return Object.keys(n).sort((a, b) => ((RANK_POWERS[key] || []).indexOf(a) + 1 || 99) - ((RANK_POWERS[key] || []).indexOf(b) + 1 || 99) || a.localeCompare(b));
  }

  /* ---------- header ---------- */
  function header(tab) {
    const right = `<button class="btn sm ghost" data-act="theme">${theme.dark() ? "Light" : "Dark"}</button>${mock ? `<button class="btn sm" data-act="new">New mock</button>` : ""}`;
    top.innerHTML = U.shell({ brand: { name: "Draft Lab", href: N.HOME, mark: `<img src="mark.svg" alt="">` },
      tabs: N.TABS, inline: true, find: N.findHtml(""), tab, right,
      hrefOf: (t, sub) => (t === "draft" ? N.href("draft", { here: !onRank, sport: cfg.sport }) : t === "rankings" ? (onRank ? "" : N.href("rankings", { sport: cfg.sport })) + (sub ? "#rankings/" + sub : onRank ? "#rankings" : "") : N.href(t, { sport: cfg.sport })) });
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (!b || b.closest("#fk-room") || b.closest(".clock")) return;
    if (b.dataset.act === "theme") { theme.toggle(); route(); }
    if (b.dataset.act === "new") {
      U.dialog(`<h3>Start a new mock?</h3><p class="muted">This one ${mock && mock.D.phase === "done" ? "is saved until you start another" : "isn't finished"}. Starting over clears it from this device.</p><form><div class="acts"><button type="button" class="btn" data-close>Keep this one</button><button class="btn go">Start over</button></div></form>`,
        () => { mock = null; store.set("mock", null); location.hash = "#draft"; route(); });
    }
  });

  /* ---------- lineup builder (FK.ui.lineupBuilder) ---------- */
  const { lineupBuilder, orderLineup } = U;

  /* ---------- setup: the same look and controls as Start a league (FK.setup) ---------- */
  const K = window.FK.setup;
  const open = {};
  // a clock for each pick, or a time bank for the whole draft (a negative clock: its total in seconds)
  const PICK_CLOCKS = [[15, "15 sec"], [30, "30 sec"], [60, "1 min"], [90, "90 sec"], [0, "No clock"]];
  const BANKS = [[-120, "2 min"], [-200, "200 sec"], [-300, "5 min"], [-480, "8 min"]];
  const CLOCKS = PICK_CLOCKS.concat(BANKS.map(([v, l]) => [v, `${l} bank`]));
  const BID_CLOCKS = [[10, "10 sec"], [15, "15 sec"], [20, "20 sec"], [30, "30 sec"]];
  // a Dutch auction: how long a wave's prices take to fall to $1
  const FALL_CLOCKS = [[20, "20 sec"], [30, "30 sec"], [45, "45 sec"], [60, "60 sec"]];
  // a Dutch auction's pace: each wave's clock is sized to its priciest player (draft.js dutchLen)
  // "drip" is the slow sale leagues run over a day or more (every player at once, leave a price); a mock plays it in ten minutes
  const PACES = Object.entries(F.DUTCH_PACES).map(([k, x]) => [k, x.label]).concat([["drip", "One big sale"]]), paceOf = (c) => (c.pace === "drip" || F.DUTCH_PACES[c.pace] ? c.pace : "std");
  const SALE_MIN = 10;
  const fmtBank = (sec) => (sec % 60 ? `${sec} seconds` : `${sec / 60} minutes`);
  const NUM = /^(hc|teams|slot|wave|waveN|clock|bank|budget|bench|test|trades|rl|rlRound|hz|sd|day|elSteals|elFreeze|elTax|elGold)$/;
  // the one-week twists: team roulette (drafts that go pick by pick), and for football a showdown (one game, a
  // captain and five flex spots, no bench) or a heist right after the draft (the one-week lineup, no bench)
  const ONE_WEEK_NFL = ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX"];
  // the power conferences first in a college conference list, then the rest A to Z
  const RANK_POWERS = { cbb: ["ACC", "Big Ten", "Big 12", "SEC", "Big East"], cfb: ["SEC", "Big Ten", "Big 12", "ACC"] };
  const rlFits = (c) => ["snake", "linear", "3rr"].includes(c.type);
  // a rental league's auction: the price sets the deal (draft.js rentalTerms), shown in the room and used by the bots
  const rentFits = (c) => ["auction", "dutch"].includes(c.type) && !c.day && !sdOn(c) && !hzOn(c);
  const sdOn = (c) => c.sport === "nfl" && !!c.sd;
  // Hard Cap (sports.js): real contracts under a salary line, NBA and NHL, drafted in turn
  const hcOn = (c) => S.hardCapOk(c.sport) && rlFits(c) && !!c.hc && !c.day;
  const hcFiles = {};
  const loadHc = (k) => hcFiles[k] || (hcFiles[k] = fetch(`data/contracts-${k}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  // one day of basketball: tonight's (or tomorrow's) games from the schedule, as in a one-day league
  // A slate mock, like a one-day or one-week league: basketball and college hoops play a night's games (the "day"
  // switch), football a week's (full, Sunday or primetime; one game is the showdown switch). After the draft it plays
  // out on the real games (fantasy/demo/?play=mock), head to head or everyone vs everyone.
  const SLATE_SPORTS = ["nba", "cbb", "nfl"];
  const dayOn = (c) => SLATE_SPORTS.includes(c.sport) && !!c.day && !(c.sport === "nfl" && c.sd);
  const slateMock = (c) => dayOn(c) || sdOn(c);
  // a finished mock that can play out on real games: a slate's, or a showdown of a real game
  const playable = (D) => !!(D && D.season && D.season.oneWeek && !D.season.heist && (D.season.slate || (D.season.showdown && D.season.showdown.id)));
  // teams: head to head pairs everyone off (an even number, 2 to 20); everyone vs everyone ranks 2 to 16
  const slateTeams = (c) => (c.fmt1 === "allplay" ? [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] : [2, 4, 6, 8, 10, 12, 14, 16, 18, 20]);
  const teamVals = (c) => (slateMock(c) ? slateTeams(c) : [4, 6, 8, 10, 12, 14, 16]);
  const scheds = {}, slateAsked = {};
  function askSched(k) {
    if (slateAsked[k] || !window.FK.cloud) return;
    slateAsked[k] = true;
    window.FK.cloud.slates(k).then((d) => { scheds[k] = d || { weeks: [] }; if ($("#app #setup")) setupPage(); });
  }
  function dayOptions(k, now = Date.now()) {
    const SL = window.FK.slates, sch = scheds[k];
    if (!sch || !SL) return null;
    const daily = S.daily(k), out = [];
    for (const w of (sch.weeks || []).filter((w) => !!SL.isDay(w) === daily).slice(0, 2)) {
      const when = daily ? SL.dayName(w.day, now) : `Week ${w.week}`;
      for (const o of SL.list(w, now)) {
        if (o.kind === "custom") continue;
        if (o.kind === "one") {
          if (!daily) continue;   // football's one game is the showdown switch
          for (const g of SL.open(w, now)) out.push({ key: `${w.day}|one|${g.id}`, when, label: SL.label(g), sub: `${SL.tip(g.at)}, a captain and five flex`, w, kind: "one", ids: [g.id] });
          continue;
        }
        out.push({ key: `${daily ? w.day : "w" + w.week}|${o.kind}|`, when, label: o.label, sub: o.sub, w, kind: o.kind, ids: null });
      }
    }
    return out;
  }
  // the slate the mock plays: { slate, lineup } or null while the schedule loads
  function daySlate(c) {
    const os = dayOptions(c.sport);
    if (!os || !os.length) return null;
    const o = os.find((x) => x.key === c.dayK) || os[0];
    const sl = window.FK.slates.pick(o.w, o.kind, o.ids);
    if (!sl) return null;
    const lu = window.FK.slates.lineup(sl.games.length, c.teams, c.sport);
    return { key: o.key, slate: Object.assign(sl, lu.mult ? { mult: lu.mult } : {}), lineup: lu };
  }
  const hzOn = (c) => c.sport === "nfl" && !!c.hz && !c.sd;
  // team roulette: drafts that go pick by pick, not a showdown. College only on a night of 40 schools or fewer: the
  // wheel deals every school once before repeats, so across all of D1 most picks would land on nobody worth drafting.
  const rlOn = (c) => { if (!rlFits(c) || sdOn(c)) return false; if (!(S[c.sport] && S[c.sport].college)) return true; if (c.conf && !dayOn(c)) return true; const d = dayOn(c) ? daySlate(c) : null; return !!d && d.slate.teams.length <= 40; };
  function startPage() {
    document.body.classList.remove("fk-room");
    const sport = S[cfg.sport];
    const scoring = Object.values(sport.scorings)[0].label.replace(/ \(.*\)$/, "");
    // Someone who has been here (a saved mock on this device, or signed in) gets a one-line title, so the saved draft and
    // the three ways to start are on the first screen. The pitch is for a first visit.
    let back = !!mock; try { back = back || !!JSON.parse(localStorage.getItem("fk-auth:session") || "null"); } catch (e) { /* private mode */ }
    app.innerHTML = `<div class="wrap page">
      ${back ? `<section class="start-hero compact"><h1 class="disp">Mock draft</h1></section>`
        : `<section class="start-hero"><p class="start-kicker">Draft Lab</p><h1 class="disp">Mock draft</h1><p>Draft against bots that pick like real people. Snake, auction or something weirder.</p></section>`}
      ${dare ? (() => { const dc = dare.c, dsp = S[dc.sport], sc = ((dsp.scorings[dc.scoring] || Object.values(dsp.scorings)[0]).label || "").replace(/ \(.*\)$/, "");
        return `<article class="start-card start-card-primary dare-card"><p class="start-kicker">Draft dare</p><h2 class="disp">${esc(dare.n || "A friend")} got ${esc(aGrade(dare.g || "B"))}.</h2><p>${dare.k ? `From pick ${+dare.k} in a` : "In a"} ${+dc.teams}-team ${esc(dsp.name.toLowerCase())} ${esc((K.DRAFT_SHORT[dc.type] || dc.type).toLowerCase())} draft, ${esc(sc)}: ${esc(dareScore(dare))}. Same seat, same bots, the same draft until your picks change it. Beat it.</p><button type="button" class="btn go" data-dare>Take the dare →</button><p id="dare-error" role="alert"></p></article>`; })() : ""}
      ${(() => { const d = dailyOf(nyDay()), rec = store.get("md-" + d.day, null), sp = S[d.sport]; mdFill();
        if (location.hash === "#daily") setTimeout(() => { const el = document.getElementById("daily"); if (el) el.scrollIntoView({ block: "start" }); }, 60);
        return `<article class="start-card md-card" id="daily"><p class="start-kicker">Mock of the day</p><h2 class="disp">${rec ? `You got ${esc(aGrade(rec.g))} today.` : `Today: ${esc(sp.name.toLowerCase())}.`}</h2><p>${rec ? `${esc(dareScore(rec))}${rec.posted ? `, posted as ${esc(rec.posted)}` : ""}. A new draft comes out tomorrow.` : `A 10-team ${esc(sp.name.toLowerCase())} snake draft that everyone gets today: the same seat and the same bots. One try, then post your grade.`}</p>${mdList(d.day)}<div class="start-actions">${rec ? (rec.posted || !(mock && mock.daily && mock.daily.day === d.day) ? `<button type="button" class="btn ghost" data-daily="again">Play it again (won't count)</button>` : `<a class="btn go" href="#draft">Post your grade →</a>`) : `<button type="button" class="btn go" data-daily>Play today's mock →</button>`}</div><p id="daily-error" role="alert"></p></article>`; })()}
      ${E.mockConflict(qs && cfg.sport, mock) ? `<div class="banner"><b>You chose ${esc(sport.name.toLowerCase())}.</b> Your saved ${esc(S[mock.D.sport].name.toLowerCase())} draft is separate. Resume it below, or start a ${esc(sport.name.toLowerCase())} mock with the choices here.</div>` : ""}
      ${mock ? `<section class="start-resume" aria-label="Your saved mock"><div><h2 class="disp">${mock.D.phase === "done" ? "Your draft is done." : "You have a draft in progress."}</h2><p>${esc(S[mock.D.sport] ? S[mock.D.sport].name : "")} · ${esc(K.DRAFT_SHORT[F.formatOf(mock.D)] || mock.D.type)} · ${mock.D.teams.length} teams. ${mock.D.phase === "done" ? "See your roster and results." : "Continue your saved draft on this device."}</p></div><a class="btn go" href="${N.URLS.draft}#draft">${mock.D.phase === "done" ? "View your results" : "Continue your draft"}</a></section>` : ""}
      <div class="start-sports" role="group" aria-label="Choose a sport">${S.SEASON_SPORTS.map(s => `<button type="button" class="btn" data-entry-sport="${s.key}" aria-pressed="${s.key === cfg.sport}">${K.icon(s.key)} ${esc(s.short || s.name)}</button>`).join("")}</div>
      <section class="start-cards" aria-label="Choose how to play">
        <article class="start-card start-card-primary"><p class="start-kicker">Fastest</p><h2 class="disp">Quick mock</h2><p>A 10-team ${esc(sport.name.toLowerCase())} snake draft. ${esc(scoring)}, standard rosters, and 30 seconds a pick.</p><button type="button" class="btn go" data-quick>Start a quick mock →</button><p id="quick-error" role="alert"></p></article>
        <article class="start-card"><p class="start-kicker">Your settings</p><h2 class="disp">Customize a draft</h2><p>Choose your format, scoring, roster, and clock. Try an auction, mystery packages, white elephant, or your own take on a snake.</p><a class="btn" href="#setup">Customize your draft</a></article>
        <article class="start-card"><p class="start-kicker">Full season</p><h2 class="disp">Play a league</h2><p>Explore a ready-made demo, or create a shared league and invite your friends.</p><div class="start-actions"><a class="btn" href="/fantasy/leagues/?s=${esc(cfg.sport)}">Start a league</a><a class="btn ghost" href="/fantasy/demo/?s=${esc(cfg.sport)}&f=h">Explore a demo</a></div></article>
      </section>${presetsHtml()}<p class="start-note">Mock drafts save on this device. You can leave and come back to the same seat.</p>
      <p class="start-note"><a href="/fantasy/league-mock/">Mock your real league</a>: the Yoenis draft or the Rohan auction, with everyone's keepers and bots that draft like each manager.</p></div>`;
    prefetch(cfg.sport);
  }
  // Once the start page is up and the browser is idle, fetch this sport's players and outside rankings, so Quick
  // mock opens the room without waiting on the network. Skipped when the phone asks to save data.
  function prefetch(key) {
    const c = navigator.connection;
    if (c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || ""))) return;
    const go = () => { loadSport(key).catch(() => {}); loadMarket(key); };
    if (window.requestIdleCallback) requestIdleCallback(go, { timeout: 2500 }); else setTimeout(go, 800);
  }
  // Saved setups: "Save setup" on the setup screen keeps up to six; the start page starts any of them in one tap.
  // Stored as fk-lab:presets = [{ name, line, cfg }], newest first.
  const presetLine = (c) => { const sp = S[c.sport]; if (!sp) return ""; const sc = ((sp.scorings[c.scoring] || Object.values(sp.scorings)[0]).label || "").replace(/ \(.*\)$/, "");
    return `${sp.short || sp.name}, ${c.teams} teams, ${sc}, ${K.DRAFT_SHORT[c.type] || c.type}${c.type === "auction" ? ` $${c.budget}` : ""}${c.bots && c.bots !== "std" ? ", bot styles" : ""}`; };
  function presetsHtml() {
    const ps = store.get("presets", []);
    if (!ps.length) return "";
    return `<section class="mk-presets" aria-labelledby="pre-h"><h2 class="nl-h" id="pre-h">Your saved setups</h2><div class="pre-row">${ps.map((p, i) => `<span class="pre-chip"><button type="button" class="pre-go" data-preset="${i}"><b>${esc(p.name)}</b><small>${esc(p.line)}</small></button><button type="button" class="pre-x" data-predel="${i}" aria-label="Remove ${esc(p.name)}">×</button></span>`).join("")}</div></section>`;
  }
  function savePreset() {
    // a slate, showdown or heist belongs to one night: a saved setup keeps the rest
    const c = Object.assign({}, cfg); delete c.day; delete c.sd; delete c.hz; delete c.sdA; delete c.sdH;
    const line = presetLine(c);
    const name = (c.name || `${(S[c.sport].short || S[c.sport].name)} ${(K.DRAFT_SHORT[c.type] || c.type).toLowerCase()}`).slice(0, 28);
    const ps = store.get("presets", []).filter((p) => JSON.stringify(p.cfg) !== JSON.stringify(c));
    ps.unshift({ name, line, cfg: c }); store.set("presets", ps.slice(0, 6));
    U.toast(`Saved "${name}". It's on the mock draft start page.`);
  }
  async function takePreset(button) {
    const p = store.get("presets", [])[+button.dataset.preset]; if (!p) return;
    const label = button.innerHTML; button.disabled = true;
    try { await newMock(Object.assign({}, DEFAULTS, p.cfg)); history.replaceState(null, "", location.pathname + "#draft"); route(); }
    catch (err) { button.disabled = false; button.innerHTML = label; U.toast(err.message); }
  }
  async function takeDaily(button) {
    const d = dailyOf(nyDay()), again = button.dataset.daily === "again", label = button.textContent;
    button.disabled = true; button.textContent = "Finding your seat…";
    try {
      await newMock(d.c, d.seed);
      // a replay is just a mock: only the first try is the day's
      if (!again && !store.get("md-" + d.day, null)) { mock.daily = { day: d.day, sport: d.sport }; store.set("mock", mock); }
      history.replaceState(null, "", location.pathname + "#draft");
      route();
    } catch (err) {
      button.disabled = false; button.textContent = label;
      const el = $("#daily-error"); if (el) el.textContent = err.message;
    }
  }
  async function takeDare(button) {
    button.disabled = true; button.textContent = "Finding your seat…";
    try {
      await newMock(Object.assign({}, DEFAULTS, dare.c, { name: cfg.name || "" }), dare.s);
      mock.dare = { n: dare.n || "A friend", g: dare.g, p: dare.p, pts: !!dare.pts };
      store.set("mock", mock);
      history.replaceState(null, "", location.pathname + "#draft");
      route();
    } catch (err) {
      button.disabled = false; button.textContent = "Take the dare →";
      const el = $("#dare-error"); if (el) el.textContent = err.message;
    }
  }
  async function quickMock(button) {
    const error = $("#quick-error");
    button.disabled = true; button.textContent = "Finding your seat…";
    const next = Object.assign({}, DEFAULTS, { sport: cfg.sport });
    next.scoring = Object.keys(S[next.sport].scorings)[0];
    try {
      await newMock(next);
      // already on #draft (back from a finished mock): setting the same hash fires no hashchange, so go there by hand
      if (location.hash === "#draft") route(); else location.hash = "#draft";
    } catch (err) {
      button.disabled = false; button.textContent = "Start a quick mock →";
      if (error) error.textContent = err.message;
    }
  }
  app.addEventListener("click", e => {
    const sport = e.target.closest("[data-entry-sport]");
    if (sport && sport.dataset.entrySport !== cfg.sport) {
      cfg = Object.assign({}, cfg, { sport: sport.dataset.entrySport, scoring: "", lineup: "", bench: null });
      rank.sport = cfg.sport; rank.scoring = ""; store.set("cfg", cfg); startPage();
      const selected = $(`[data-entry-sport="${cfg.sport}"]`); if (selected) selected.focus({ preventScroll: true });
    }
    const pdel = e.target.closest("[data-predel]");
    if (pdel) { const ps = store.get("presets", []); ps.splice(+pdel.dataset.predel, 1); store.set("presets", ps); startPage(); return; }
    const pbtn = e.target.closest("[data-preset]");
    if (pbtn) { if (mock) U.confirm("Replace your saved mock?", "Starting a saved setup replaces the draft saved on this device.", "Start it", () => takePreset(pbtn)); else takePreset(pbtn); return; }
    const mbtn = e.target.closest("[data-daily]");
    if (mbtn) { if (mock) U.confirm("Replace your saved mock?", "Today's mock replaces the draft saved on this device.", "Play today's mock", () => takeDaily(mbtn)); else takeDaily(mbtn); return; }
    const dbtn = e.target.closest("[data-dare]");
    if (dbtn) { if (mock) U.confirm("Replace your saved mock?", "Taking the dare replaces the draft saved on this device.", "Take the dare", () => takeDare(dbtn)); else takeDare(dbtn); return; }
    const button = e.target.closest("[data-quick]");
    if (!button) return;
    if (mock) U.confirm("Replace your saved mock?", "Starting a quick mock replaces the draft saved on this device. You can keep it and return to your seat instead.", "Start quick mock", () => quickMock(button));
    else quickMock(button);
  });
  function setupView() {
    const sport = S[cfg.sport], c = cfg;
    const scoring = sport.scorings[c.scoring] ? c.scoring : Object.keys(sport.scorings)[0];
    const lu = (c.lineup || sport.lineup.join(" ")).split(/[\s,]+/).filter((x) => sport.slots[x] && x !== "BN");
    const bench = c.bench == null ? sport.bench : c.bench;
    const dutch = c.type === "dutch", auction = c.type === "auction" || dutch, mystery = c.type === "mystery", elephant = c.type === "elephant";
    const tradesOk = !auction && !elephant && c.type !== "pack";
    const clock = dutch ? [paceOf(c), paceOf(c) === "drip" ? `one big sale in ${SALE_MIN} min` : `${F.DUTCH_PACES[paceOf(c)].label} pace`] : (auction ? BID_CLOCKS : CLOCKS).find(([v]) => v === c.clock) || (auction ? BID_CLOCKS[1] : CLOCKS[1]);
    const waveN = c.waveN || 0, waves = [...new Set([0, 1, 2, 3, 4, 5, 6, 8, waveN])].sort((a, b) => a - b);
    const sc = (sport.scorings[scoring] || {}).label || "";
    const twHtml = twists(c);
    const dsl = dayOn(c) ? daySlate(c) : null;
    const tw = [dsl ? `${window.FK.slates.dayName(dsl.slate.day).toLowerCase()}: ${dsl.slate.label.toLowerCase()}` : dayOn(c) ? "one day" : "", sdOn(c) ? `showdown, ${c.sdA || "?"} at ${c.sdH || "?"}` : "", rlOn(c) && c.rl ? "team roulette" : "", hzOn(c) ? "a heist" : ""].filter(Boolean);
    const line = `${sport.name}${S[c.sport].college && c.conf && !dayOn(c) ? ` (${c.conf} only)` : ""}, ${c.teams} teams, ${sc.replace(/ \(.*\)$/, "")}, ${K.DRAFT_SHORT[c.type] || c.type}${auction ? `, $${sdOn(c) ? 50 : c.budget}` : ""}, ${clock[1].toLowerCase()}${c.slot && !mystery ? `, pick ${c.slot}` : ""}${tw.length ? `, ${tw.join(" and ")}` : ""}`;
    // snake and auction up front; the other formats one tap away (open when one of them is picked)
    const fcard = ([k, l]) => [k, K.DRAFT_SHORT[k] || l, K.DRAFTS[k] || ""], MAIN_F = ["snake", "auction"];
    const allF = Object.entries(F.FORMATS), restF = allF.filter(([k]) => !MAIN_F.includes(k));
    const formats = K.pickCards("type", allF.filter(([k]) => MAIN_F.includes(k)).map(fcard), c.type, "Draft format") +
      `<details class="more-fmt"${MAIN_F.includes(c.type) ? "" : " open"}><summary>${restF.length} more formats: ${esc(restF.map(([k, l]) => (K.DRAFT_SHORT[k] || l).toLowerCase()).join(", "))}</summary>${K.pickCards("type", restF.map(fcard), c.type, "More draft formats")}</details>`;
    const presets = Object.entries(sport.scorings).map(([k, x]) => [k, x.label.replace(/ \(.*\)$/, ""), K.SC_SUB[k] || ""]);
    const roster = `<div class="nr${open.roster ? " open" : ""}"><button type="button" class="nr-h" data-row="roster" aria-expanded="${!!open.roster}"><span class="nr-t"><b>Roster</b><small>Starting lineup and bench</small></span><span class="nr-v">${dayOn(c) ? (dsl ? `${dsl.lineup.lineup.length} starters, ${dsl.lineup.bench} bench (the slate sets it)` : "Set by the slate") : sdOn(c) ? "Captain and 5 flex, no bench (showdown)" : hzOn(c) ? "8 starters, no bench (heist)" : `${lu.length} starters, ${bench} bench`}</span><span class="chev" aria-hidden="true"></span></button>
      ${open.roster && (sdOn(c) || hzOn(c) || dayOn(c)) ? `<div class="nr-b"><p class="ps" style="margin:0">The ${dayOn(c) ? "night's slate" : sdOn(c) ? "showdown" : "heist"} sets the lineup. Turn it off to build your own.</p></div>` : open.roster ? `<div class="nr-b">${K.group("Starting lineup", lineupBuilder(sport, lu))}${K.group("Bench", K.fld("Bench spots", K.stepper("bench", [0, 1, 2, 3, 4, 5, 6, 7, 8, 10], bench, String, "Bench spots")))}</div>` : ""}</div>`;
    const tip = (t, b) => `<div class="mk-tip"><b>${esc(t)}</b><p>${b}</p></div>`;
    return `<div class="wrap page"><a class="start-back" href="#home">← Back to quick start</a><div class="su sp-${sport.key}">
      <div class="nl-band">${K.FIELD[sport.key]}<div class="nl-bi">
        <div class="nl-sports" role="radiogroup" aria-label="Sport">${S.SEASON_SPORTS.map((x) => `<label class="nl-sp"><input type="radio" name="sport" value="${x.key}"${x.key === c.sport ? " checked" : ""}>${K.icon(x.key)}<span class="sp-l">${esc(x.short || x.name)}</span><span class="sp-a">${esc(x.short || x.key.toUpperCase())}</span></label>`).join("")}</div>
        <h1 class="disp">Mock a ${esc(sport.name.toLowerCase())} draft</h1>
        <p>Draft against bots that know positions, budgets and the clock, with real player data. It saves on this device, so you can leave and come back.</p>
      </div></div>
      ${mock ? `<a class="mk-resume" href="${N.URLS.draft}#draft"><span><b>Your ${esc(S[mock.D.sport] ? S[mock.D.sport].name.toLowerCase() : "")} mock is ${mock.D.phase === "done" ? "done" : "still going"}</b><small>${esc(K.DRAFT_SHORT[F.formatOf(mock.D)] || "")}, ${mock.D.teams.length} teams${mock.D.phase === "done" ? ". See how it turned out." : ". Pick up where you left off."}</small></span><span class="btn sm">Back to your mock</span></a>` : ""}
      <form class="nl-body" id="setup" novalidate>
        <section class="nl-sec"><h2 class="nl-h">Format</h2>${formats}</section>
        <section class="nl-sec nl-ess">
          <div class="g2">${K.fld("Teams", K.stepper("teams", teamVals(c), c.teams, (x) => `${x} teams`, "Teams"))}
            ${mystery ? K.fld("Packages open", K.seg("reveal", Object.entries(F.REVEALS).map(([k, l]) => [k, l.replace(", the rest as they come up", ", then as picks come up")]), c.reveal, "Packages open", { wrap: true })) : dutch && paceOf(c) === "drip" ? "" : dutch ? K.fld("Players a wave", K.stepper("waveN", waves, waveN, (x) => (x ? `${x} player${x === 1 ? "" : "s"}` : `Auto (${F.dutchSize(c.teams)})`), "Players a wave"), "How many come up at once. Fewer is easier to follow, especially on a phone, and makes a longer draft.") : K.fld(auction ? "Your nomination turn" : "Your pick", K.stepper("slot", Array.from({ length: c.teams + 1 }, (_, i) => i), Math.min(c.slot, c.teams), (x) => (x ? U.ord(x) : "Random"), auction ? "Your nomination turn" : "Your pick"))}</div>
          ${K.fld("Scoring", K.cards("scoring", presets, scoring, "Scoring", presets.length > 3 ? 3 : presets.length))}
          ${projHtml}
          <div class="g2">${K.fld(dutch ? "Pace" : auction ? "Bid clock" : "Pick clock", dutch ? K.seg("pace", PACES, paceOf(c), "Pace", { wrap: true }) : K.seg("clock", auction ? BID_CLOCKS : PICK_CLOCKS.concat([[c.clock < 0 ? c.clock : -200, "Time bank"]]), clock[0], auction ? "Bid clock" : "Pick clock", { wrap: true }),
              dutch ? (() => { const P = F.DUTCH_PACES[paceOf(c)]; if (!P) return `A league runs this over a day or more so nobody has to be online together; this mock plays it in ${SALE_MIN} minutes. Every player is on sale at once and every price falls. Claim one at the price showing, or leave a price and he's yours when he gets there.`; return `Nobody bids. Every player in a wave opens above his value and falls to $1, and the first claim wins at the price showing. The clock fits the players: about ${Math.round(P.k * 9.5)} seconds for a wave of stars, ${Math.round(P.k * 5.5)} in the middle rounds, ${P.min} for the last $1 waves.`; })() : auction ? "Every bid resets the clock." : c.clock < 0 ? `One clock for your whole draft: ${fmtBank(-c.clock)} for all your picks, about ${Math.round(-c.clock / Math.max(1, (dsl ? dsl.lineup.lineup.length + dsl.lineup.bench : sdOn(c) ? 6 : hzOn(c) ? 8 : lu.length + bench)))} seconds each. Run it out and every pick gets 10 seconds. The bots finish with about half of theirs left. What's left becomes FAAB for the season.` : c.clock ? "When your clock runs out, your first queued player who fits is taken, then the best fit." : "Take as long as you like.")}
            ${auction ? K.fld("Budget per team", `<div class="row" style="flex-wrap:wrap">${K.numIn("budget", c.budget, { pre: "$", min: 10, max: 100000, label: "Budget per team" })}<span class="qk">${[100, 200, 260, 1000].map((x) => `<button type="button" data-bset="${x}" aria-pressed="${x === c.budget}">$${x}</button>`).join("")}</span></div>`, "Any amount, the same for every team.") : c.clock < 0 ? K.fld("Time bank", K.seg("bank", BANKS, c.clock, "Time bank", { wrap: true }), "For your whole draft.") : "<div></div>"}</div>
          <div class="g2"><div class="fl"><div class="fl-l"><label for="s-name">Your team name</label></div><input type="text" id="s-name" maxlength="28" value="${esc(c.name)}" placeholder="Your team"></div>${confField(c)}</div>
          ${tradesOk || mystery ? `<div class="nl-bb">${K.toggle("trades", "Trades during the draft", "Trade picks and drafted players with any team. Bots answer right away.", c.trades)}${mystery ? K.toggle("test", "Even out the packages", "Deal five times and keep the most even draft", c.test) : ""}</div>` : ""}
          ${elephant ? window.FK.setup.elephantFields(c, (sport.scorings[scoring] || {}).type === "points") : ""}
        </section>
        ${twHtml}
        <section class="nl-sec"><h2 class="nl-h">Fine-tune</h2><div class="nr-l">${roster}</div></section>
        <p class="pre-save"><button type="button" class="btn sm" data-save-setup>Save this setup</button><span class="ps">It goes on the mock draft start page, one tap to draft it again.</span></p>
        <section class="nl-sec mk-how">${tip("How the bots draft", `They value players over the replacement at each position and fill starters before the bench${c.sport === "nfl" ? ", saving kickers and defenses for last" : c.sport === "mlb" ? ", balancing hitters and pitchers as they go" : ""}. In an auction they bid by proxy up to a price set by their budget and needs.`)}
          ${tip("Your seat", "Queue players before you start. If your clock runs out, the first queued player who fits is your pick.")}
          ${tip("After the draft", slateMock(c) ? `Play it out live: your team against the bots on the real games, ${c.fmt1 === "allplay" ? "everyone ranked by score" : "head to head"}, final when the last game ends.` : `Play a season with your team in a demo league: <a href="/fantasy/demo/?s=${esc(c.sport)}&f=h">head to head</a> or <a href="/fantasy/demo/?s=${esc(c.sport)}&f=g">guillotine</a>.`)}</section>
        <div class="nl-bar"><div class="nl-sum">${K.icon(sport.key, "nl-sum-ic")}<span><b>${esc(c.name || "Your team")}</b><small>${esc(line)}</small></span></div>
          <p id="s-why" role="alert"></p><span class="grow"></span>${mock ? `<a class="btn ghost" href="${N.URLS.draft}#draft">Back to your mock</a>` : ""}<button type="submit" class="btn go">Take your seat</button></div>
      </form></div></div>`;
  }
  // college: draft every school, or keep the pool to one conference
  function confField(c) {
    if (!(S[c.sport] && S[c.sport].college) || dayOn(c)) return "<div></div>";
    const list = confList(c.sport);
    if (!list) { loadSport(c.sport).then(() => { if ($("#app #setup")) setupPage(); }).catch(() => {}); return "<div></div>"; }
    if (c.conf && !list.includes(c.conf)) c.conf = "";
    return `<div class="fl"><div class="fl-l"><label for="s-conf">Player pool</label></div><select id="s-conf" data-f="conf"><option value="">Every school</option>${list.map((x) => `<option value="${esc(x)}"${x === c.conf ? " selected" : ""}>${esc(x)} only</option>`).join("")}</select></div>`;
  }
  let sched = null, schedAsked = false, projHtml = "";
  function twists(c) {
    const nfl = c.sport === "nfl", teams = (cache.nfl ? [...new Set(cache.nfl.players.map((p) => p.t).filter((t) => t && t !== "FA"))].sort() : []);
    if (nfl && c.sd && !teams.length) loadSport("nfl").then(() => { if ($("#app #setup")) setupPage(); });
    if (teams.length && (!teams.includes(c.sdA) || !teams.includes(c.sdH) || c.sdA === c.sdH)) { c.sdA = teams.includes("KC") ? "KC" : teams[0]; c.sdH = teams.includes("BUF") ? "BUF" : teams[1]; }
    const sel = (f, cur) => `<select data-f="${f}" aria-label="${f === "sdA" ? "Away team" : "Home team"}">${teams.map((t) => `<option${t === cur ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
    // a showdown picks a real game from this week's or next week's schedule; any two teams is there for practice
    if (nfl && c.sd && !schedAsked && window.FK.cloud) { schedAsked = true; window.FK.cloud.slates().then((d) => { sched = d || { weeks: [] }; if ($("#app #setup")) setupPage(); }); }
    const real = sched && window.FK.slates ? sched.weeks.flatMap((w) => window.FK.slates.open(w).map((g) => Object.assign({ wk: w.week }, g))) : null;
    const gamePick = !teams.length ? "" : real && real.length ? `<div class="slg-l">${real.slice(0, 18).map((g) => { const on = c.sdA === g.away && c.sdH === g.home; return `<button type="button" class="slg${on ? " on" : ""}" data-sdg="${esc(g.away)}|${esc(g.home)}" aria-pressed="${on}"><b>${esc(g.away)} @ ${esc(g.home)}</b><small>Week ${g.wk}, ${esc(window.FK.slates.kick(g.at))}</small></button>`; }).join("")}</div>
      <details class="sd-any"><summary>Or any two teams</summary><div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px">${sel("sdA", c.sdA)}<span class="ps">at</span>${sel("sdH", c.sdH)}</div></details>`
      : `${real ? "" : `<p class="ps" style="margin:0 0 6px">Loading this week's games…</p>`}<div class="row" style="gap:8px;flex-wrap:wrap">${sel("sdA", c.sdA)}<span class="ps">at</span>${sel("sdH", c.sdH)}</div>`;
    const rows = [];
    // head to head or everyone vs everyone, for a mock that plays out on real games
    const fmtPick = K.fld("After the draft", K.seg("fmt1", [["h2h", "Head to head"], ["allplay", "Everyone vs everyone"]], c.fmt1 === "allplay" ? "allplay" : "h2h", "After the draft"), c.fmt1 === "allplay" ? "Top score wins. Everyone is ranked." : "Teams pair off, and you play the team you're paired with.");
    if (SLATE_SPORTS.includes(c.sport) && !(nfl && c.sd)) {
      const daily = S.daily(c.sport), tonight = daily ? "tonight's" : "this week's";
      if (c.day) askSched(c.sport);
      const sch = scheds[c.sport], os = c.day ? dayOptions(c.sport) : null, cur = c.day ? daySlate(c) : null;
      let when = "";
      const pickHtml = !c.day ? "" : `${fmtPick}${sch && sch.error ? `<p class="ps" style="margin:0">Couldn't reach ${tonight} schedule. <button type="button" class="btn sm" data-dayretry>Try again</button></p>` : !os ? `<p class="ps" style="margin:0">Loading ${tonight} games…</p>` : !os.length ? `<p class="ps" style="margin:0">${daily ? "No games left tonight or tomorrow." : "No games left this week or next."}</p>`
        : `<div class="slg-l">${os.map((o) => { const on = cur && cur.key === o.key, head = o.when !== when ? (when = o.when) : ""; return `${head ? `<b class="slg-day">${esc(head)}</b>` : ""}<button type="button" class="slg${on ? " on" : ""}" data-dayk="${esc(o.key)}" aria-pressed="${!!on}"><b>${esc(o.label)}</b><small>${esc(o.sub)}</small></button>`; }).join("")}</div>${cur ? `<p class="fl-h">${esc(cur.lineup.note)}.</p>` : ""}`}`;
      rows.push(daily ? K.toggle("day", "One day: tonight's games", "Draft only the players in a night's real games, with a one-day lineup, then play it out live, like a one-day league.", c.day, pickHtml)
        : K.toggle("day", "One week: this week's games", "Draft only the players in a week's real games (the full week, Sunday or primetime), with a one-week lineup, then play it out live.", c.day, pickHtml));
    }
    if (S.hardCapOk(c.sport) && rlFits(c) && !c.day) rows.push(K.toggle("hc", "Hard Cap", `Real ${S[c.sport].league} contracts under a salary line: every player carries his real salary, and you keep room to fill the roster at the minimum. The line is set from what this league's players are paid.`, c.hc));
    if (rentFits(c)) rows.push(K.toggle("rent", "Rental league", `Practice for a rental league: what you pay sets how long he's yours (the Softer table on a $${c.budget || 200} budget: ${F.rentalPreset("softer", c.budget || 200).tiers.map((t) => `$${t.at}+ ${t.starts} starts`).join(", ")}, all season under that). Every bid shows the deal it buys.`, c.rent));
    if (rlOn(c)) rows.push(K.toggle("rl", "Team roulette", `Each pick has to come from the ${S[c.sport].college ? "school" : "pro team"} the wheel lands on. One re-spin each.`, c.rl, K.fld("The wheel spins", K.seg("rlRound", [[0, "Every pick"], [1, "Every round"]], c.rlRound ? 1 : 0, "The wheel spins"))));
    if (S.PROJ_SPORTS.has(c.sport) && !(c.sport in projFiles)) { const k = c.sport; loadProj(k).then(() => { if ($("#app .su") && cfg.sport === k) setupPage(); }); }
    // which projections value the players: a setting, not a twist, so it sits under Scoring (setupView reads projHtml)
    projHtml = K.fld("How the bots draft", `<label class="sr" for="s-bots">How the bots draft</label><select id="s-bots" data-f="bots">${[["std", "Best available"], ["mix", "A mix of styles"]].concat(stylesFor(c.sport).map((k) => [k, STYLES[k].label])).map(([v, l]) => `<option value="${v}"${(c.bots || "std") === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`, "Best available is the usual. A mix gives each bot a lean of its own (a position early, a homer, youth), shown next to its name.");
    if (projFiles[c.sport] && S.projOptions(projFiles[c.sport]).length > 1 && !c.day) projHtml += (K.fld("Projections", projPick("s-proj", c.sport, c["proj_" + c.sport]), c.sport === "mlb" ? "Which projection system values the players. The default is FanGraphs' Depth Charts once it's out, Steamer until then." : "Which projections value the players: Sleeper's (the default) or ESPN's."));
    if (nfl && !c.day) rows.push(K.toggle("sd", "Showdown: one game", "Just the players in one game. A captain at 1.5x and five flex spots, no bench.", c.sd, `${c.sd ? fmtPick : ""}${gamePick}`));
    if (nfl && !sdOn(c) && !c.day) rows.push(K.toggle("hz", "Heist after the draft", "Shield three of your starters, steal one of your opponent's and jinx another. The one-week lineup, no bench.", c.hz));
    return rows.length ? `<section class="nl-sec"><h2 class="nl-h">Twists</h2><div class="nl-bb">${rows.join("")}</div></section>` : "";
  }
  function setupGrab() {
    const root = $("#app .su"); if (!root) return;
    const sp = root.querySelector("input[name=sport]:checked"); if (sp) cfg.sport = sp.value;
    root.querySelectorAll("[data-f]").forEach((el) => {
      if (el.type === "radio" && !el.checked) return;
      const k = el.dataset.f, v = el.type === "checkbox" ? (el.checked ? 1 : 0) : el.value;
      cfg[k] = NUM.test(k) ? Number(v) : v;
    });
    if (!(cfg.budget >= 10)) cfg.budget = 200;
    const nm = $("#s-name"); if (nm) cfg.name = nm.value;
    // a time bank: the bank's own control picks how big
    const bk = root.querySelector("input[data-f=bank]:checked");
    if (cfg.clock < 0 && bk) cfg.clock = Number(bk.value);
  }
  function setupPage(focusSel) {
    document.body.classList.remove("fk-room");
    // a team count the format allows (head to head pairs off; a slate mock can go down to two)
    { const ok = teamVals(cfg); if (!ok.includes(cfg.teams)) cfg.teams = ok.reduce((a, x) => (Math.abs(x - cfg.teams) < Math.abs(a - cfg.teams) ? x : a), ok[0]); }
    if (cfg.slot > cfg.teams) cfg.slot = 0;
    app.innerHTML = setupView();
    if (focusSel) { const el = $(focusSel); if (el && !el.disabled) el.focus({ preventScroll: true }); }
  }
  let setupWired = false;
  function wireSetup() {
    if (setupWired) return; setupWired = true;
    const live = () => !!$("#app #setup");
    const save = (focusSel) => { store.set("cfg", cfg); setupPage(focusSel); };
    app.addEventListener("click", (e) => {
      if (!live()) return;
      if (e.target.closest("[data-save-setup]")) { setupGrab(); savePreset(); return; }
      const sport = S[cfg.sport];
      const ty = e.target.closest("[data-type]");
      if (ty) { setupGrab(); const was = cfg.type; cfg.type = ty.dataset.type; if (cfg.type === "dutch") { if (![20, 30, 45, 60].includes(cfg.clock)) cfg.clock = 30; } else if (cfg.type === "auction") { if (was !== "auction" || ![10, 15, 20, 30].includes(cfg.clock)) cfg.clock = 15; } else if (!CLOCKS.some(([v]) => v === cfg.clock)) cfg.clock = 30; save(`[data-type="${cfg.type}"]`); return; }
      const st = e.target.closest("[data-stp]");
      if (st) {
        setupGrab();
        const inp = st.parentNode.querySelector("input[type=hidden]"), vals = inp.dataset.vals.split(",").map(Number);
        cfg[st.dataset.stp] = vals[Math.min(vals.length - 1, Math.max(0, vals.indexOf(Number(inp.value)) + Number(st.dataset.d)))];
        save(`#${st.id}`); return;
      }
      const bs = e.target.closest("[data-bset]");
      if (bs) { setupGrab(); cfg.budget = Number(bs.dataset.bset); save(`[data-bset="${bs.dataset.bset}"]`); return; }
      const row = e.target.closest("[data-row]");
      if (row) { setupGrab(); open[row.dataset.row] = !open[row.dataset.row]; save(`[data-row="${row.dataset.row}"]`); return; }
      if (e.target.closest("[data-dayretry]")) { setupGrab(); delete scheds[cfg.sport]; delete slateAsked[cfg.sport]; save(); return; }
      const dk = e.target.closest("[data-dayk]");
      if (dk) { setupGrab(); cfg.dayK = dk.dataset.dayk; save(`[data-dayk="${dk.dataset.dayk}"]`); return; }
      const sdg = e.target.closest("[data-sdg]");
      if (sdg) { setupGrab(); [cfg.sdA, cfg.sdH] = sdg.dataset.sdg.split("|"); save(`[data-sdg="${sdg.dataset.sdg}"]`); return; }
      const pr = e.target.closest("[data-preset]"), lb = e.target.closest("[data-lb]");
      if (!pr && !lb) return;
      setupGrab();
      const cur = (cfg.lineup || sport.lineup.join(" ")).split(/[\s,]+/).filter((x) => sport.slots[x] && x !== "BN");
      let next = cur;
      if (pr) next = pr.dataset.preset.split(" ");
      else if (+lb.dataset.d > 0) next = orderLineup(sport, cur.concat(lb.dataset.lb));
      else { const i = cur.lastIndexOf(lb.dataset.lb); if (i >= 0) next = cur.filter((_, j) => j !== i); }
      if (!next.length) { U.toast("A lineup needs at least one starter", true); return; }
      cfg.lineup = next.join(" ");
      save(lb ? `[data-lb="${lb.dataset.lb}"][data-d="${lb.dataset.d}"]` : `[data-preset="${pr.dataset.preset}"]`);
    });
    app.addEventListener("change", (e) => {
      if (!live() || e.target.id === "s-name") return;
      const was = cfg.sport;
      setupGrab();
      if (cfg.sport !== was) Object.assign(cfg, { scoring: "", lineup: "", bench: null });
      save(e.target.id ? `#${e.target.id}` : null);
    });
    app.addEventListener("input", (e) => { if (live() && e.target.id === "s-name") { const b = $("#app .nl-sum b"); if (b) b.textContent = e.target.value || "Your team"; } });
    app.addEventListener("submit", async (e) => {
      if (e.target.id !== "setup") return;
      e.preventDefault();
      setupGrab();
      const s = S[cfg.sport];
      cfg.scoring = s.scorings[cfg.scoring] ? cfg.scoring : Object.keys(s.scorings)[0];
      if (cfg.bench == null) cfg.bench = s.bench;
      cfg.lineup = (cfg.lineup || s.lineup.join(" ")).trim();
      cfg.name = (cfg.name || "").trim();
      store.set("cfg", cfg);
      const start = async () => {
        const go = $("#app .nl-bar button.go"), why = $("#s-why");
        go.disabled = true; go.textContent = cfg.type === "mystery" && cfg.test ? "Dealing and testing packages..." : "Setting up...";
        await new Promise((r) => setTimeout(r, 30));
        try { await newMock(cfg); }
        catch (err) { go.disabled = false; go.textContent = "Take your seat"; why.textContent = err.message; return; }
        location.hash = "#draft"; route();
      };
      if (mock) U.confirm("Replace your saved mock?", "This new draft replaces the mock saved on this device. Choose Cancel to keep it.", "Start this mock", start);
      else start();
    });
  }
  wireSetup();

  async function newMock(c, seedIn) {
    const P = await pool(c);
    const n = c.teams;
    // can the pool fill this league? every one-position slot needs that many players at the position, and every
    // roster spot needs a player
    const sp = P.sport, need = {};
    for (const sl of P.lineup) { const v = sp.slots[sl]; if (v !== "*" && v.length === 1) need[v[0]] = (need[v[0]] || 0) + n; }
    for (const [pos, k] of Object.entries(need)) {
      const have = P.players.filter((p) => S.positions(p).includes(pos)).length;
      if (have < k) throw new Error(`There aren't enough ${pos} for this lineup: ${n} teams need ${k}, and the pool has ${have}. Take out some ${pos} spots or use fewer teams.`);
    }
    const spots = n * (P.lineup.length + P.bench);
    if (spots > P.players.length && P.slate) throw new Error(`${P.slate.label} has ${P.players.length} players, enough for ${Math.floor(P.players.length / (P.lineup.length + P.bench))} teams. Pick fewer teams or a bigger slate.`);
    if (spots > P.players.length) { const fit = Math.floor(P.players.length / (P.lineup.length + P.bench)); throw new Error(`${n} teams with ${P.lineup.length + P.bench} roster spots need ${spots} players, and ${P.conf ? `the ${P.conf} has` : "the pool has"} ${P.players.length}. ${fit >= 4 ? `Pick ${fit} teams or fewer` : "Pick fewer teams"}${P.conf ? ", or a bigger conference" : ""}.`); }
    const seed = seedIn != null ? seedIn : Math.floor(Math.random() * 2 ** 31);
    const r = F.rng(seed);
    const others = [...Array(n).keys()].filter((x) => x !== 0);
    for (let i = others.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [others[i], others[j]] = [others[j], others[i]]; }
    const slot = c.slot ? c.slot - 1 : Math.floor(r() * n);
    const order = others.slice(0, slot).concat(0, others.slice(slot));
    const total = n * (P.lineup.length + P.bench);
    const D = F.create({ sport: P.sport, type: c.type, teams: n, seed, now: Date.now(), lineup: P.lineup, bench: P.bench, scoring: P.scoring,
      botDelay: U.botSpeed.delay(), clock: c.type === "auction" || c.type === "dutch" || c.clock < 0 ? 0 : c.clock, dutch: c.type === "dutch" ? (paceOf(c) === "drip" ? { pace: "drip", window: SALE_MIN * 60 } : { pace: paceOf(c), size: c.waveN || undefined }) : undefined, bank: c.clock < 0 && c.type !== "auction" && c.type !== "dutch" ? { perRound: -c.clock / Math.max(1, P.lineup.length + P.bench), floor: 10 } : null, bidClock: c.clock || 15, nomClock: 30, budget: sdOn(c) ? 50 : c.budget, order, name: P.slate ? `${window.FK.slates.dayName(P.slate.day)}: ${P.slate.label}` : P.conf ? `${P.conf} ${P.sport.name.toLowerCase()} mock` : `${P.sport.name} mock`,
      trades: c.trades !== 0, steals: c.type === "elephant" ? window.FK.setup.elephantSteals(c, (P.sport.scorings[P.scoring] || {}).type === "points") : undefined, curve: c.type === "mystery" ? F.pickCurve(P.players, total) : null, reveal: c.reveal });
    dealStyles(D, c, P);
    if (P.conf) D.pool = [...new Set(P.players.map((p) => p.t))];   // a season played after it keeps the same schools
    if (P.hcf) { const h = P.hcf; D.hardCap = { line: S.suggestLine(P.players, n, P.lineup.length + P.bench, h), min: h.min, year: h.year, cap: h.cap, held: [] }; }
    if (c.type === "mystery" && c.test) F.fairDeal(D, P.players, P.sport, null, { tries: 5 });
    if (c.type === "pack") F.dealPacks(D, P.players, P.sport);
    if (rlOn(c) && c.rl) D.roulette = { teams: [...new Set(P.players.map((p) => p.t).filter((t) => t && t !== "FA"))].sort(), each: c.rlRound ? "round" : "pick", respins: 1, spins: {}, used: {} };
    // a slate or showdown mock can play out on its real games afterward (fantasy/demo/?play=mock): head to head, or
    // everyone vs everyone (fmt1)
    const tally = c.fmt1 === "allplay" ? "allplay" : "game";
    if (sdOn(c)) {
      const g = sched && sched.weeks.flatMap((w) => (w.games || []).map((x) => Object.assign({ wk: w.week }, x))).find((x) => x.away === c.sdA && x.home === c.sdH && Date.parse(x.at) > Date.now());
      D.season = { format: "h2h", tally, weeks: 1, playoffTeams: 0, waiverDays: 0, oneWeek: true, showdown: Object.assign({ teams: [c.sdA, c.sdH], label: `${c.sdA} @ ${c.sdH}` }, g ? { id: g.id, at: Date.parse(g.at), week: g.wk } : {}) };
    }
    if (P.slate) D.season = { format: "h2h", tally, weeks: 1, playoffTeams: 0, waiverDays: 0, oneWeek: true, slate: P.slate };
    if (hzOn(c)) D.season = { format: "h2h", weeks: 1, oneWeek: true, heist: { shields: 3, steals: 1, jinxes: 1, clock: 60 } };
    if (rentFits(c) && c.rent && D.auction) D.season = { format: "h2h", weeks: 14, rental: F.rentalPreset("softer", D.auction.budget) };
    D.teams.forEach((t, i) => (t.color = (i * 5) % 12));      // each team its own color, as in a league
    D.teams[0].owner = "You";
    if (c.name) { D.teams[0].name = c.name; D.teams[0].abbr = c.name.replace(/[^A-Za-z0-9 ]/g, "").split(/\s+/).map((w) => w[0]).join("").slice(0, 3).toUpperCase() || "YOU"; }
    // no name typed: your team keeps the name the draft dealt it, like everyone's, so the TV and the board say a team
    // name a room full of people can follow, never "Your team"
    mock = { cfg: Object.assign({}, c), D };
    store.set("mock", mock);
  }

  /* ---------- the room ---------- */
  // A mock has nobody else in it, so time spent away shouldn't count. Left alone, the draft caught up to the clock when
  // you came back (a closed tab, another tab, a sleeping laptop) and autopicked every turn you had missed. So the room
  // marks the time whenever it drives the draft, and coming back after a gap pauses the draft as of that mark: the
  // clock is where you left it and Resume starts it again. The mark carries the draft it belongs to, so a new mock
  // never inherits an old one's; a mock saved before there was a mark goes by when its current pick's clock started.
  const AWAY = 20e3, BEAT = 3e3, LEFT_MIN = 5e3;
  let beat = 0;
  function awayGuard() {
    const D = mock && mock.D, now = Date.now();
    if (!D) return;
    // the slow Dutch sale is the exception: its prices are meant to fall over days while you're away
    const drip = D.auction && D.auction.dutch && D.auction.dutch.pace === "drip";
    if (D.phase === "live" && !D.paused && !drip) {
      const m = store.get("mockAt", null), last = m && m.c === D.created ? m.at : D.clockStart || 0;
      if (last && now - last > AWAY && F.pause(D, last, true).ok) {
        if (D.left != null) D.left = Math.max(D.left, LEFT_MIN);
        store.set("mock", mock);
        setTimeout(() => { if (roomCtl) roomCtl.refresh(); }, 0);
      }
    }
    if (now - beat > BEAT) { beat = now; store.set("mockAt", { c: D.created, at: now }); }
  }
  // the pick screen follows the room in the other window: each save there lands here as a storage event
  const pickScreen = /[?&]tv=card\b/.test(location.search);
  if (pickScreen) window.addEventListener("storage", (e) => {
    if (e.key !== "fk-lab:mock" || !roomCtl) return;
    const m = store.get("mock", null); if (!m) return;
    mock = m; roomCtl.refresh();
  });
  // your finished mock's grade and score, as the results show them
  function myResult(P) {
    const D = mock.D, ctx = F.context(D, P.players, P.sport), r = F.standings(D, ctx).find((x) => x.team === 0);
    const pts = ((P.sport.scorings[D.scoring] || {}).type || "") === "points";
    return r ? { g: r.grade, p: pts ? Math.round(r.score) : Math.round(r.score * 10) / 10, pts } : null;
  }
  // the top of the day's mock's Results tab: your result (kept the first time you see it), the post, the board
  function mdBox(P) {
    const day = mock.daily.day, key = "md-" + day;
    let rec = store.get(key, null);
    if (!rec) { const me = myResult(P); if (!me) return ""; rec = { sport: mock.daily.sport, g: me.g, p: me.p, pts: me.pts }; store.set(key, rec); }
    mdFill();
    return `<div class="card dare-box md-box"><div class="dare-t"><b>Mock of the day: you got ${esc(aGrade(rec.g))}</b><span class="ps">${esc(dareScore(rec))}. ${rec.posted ? `Posted as ${esc(rec.posted)}.` : "Post it to today's board."}</span></div>${rec.posted ? "" : `<form class="md-post" data-mdpost="${esc(day)}"><label class="sr" for="md-name">Your name</label><input id="md-name" maxlength="24" placeholder="Your name" autocomplete="nickname" value="${esc(mdName())}" required><button class="btn sm go">Post ${esc(rec.g)}</button></form>`}${mdList(day)}</div>`;
  }
  document.addEventListener("submit", (e) => {
    const f = e.target.closest("[data-mdpost]"); if (!f) return;
    e.preventDefault();
    const day = f.dataset.mdpost, key = "md-" + day, rec = store.get(key, null), name = f.querySelector("input").value.trim().slice(0, 24), btn = f.querySelector("button");
    if (!rec || !name) return;
    btn.disabled = true;
    mdRpc("md_post", { p_day: day, p_device: mdDevice(), p_player: name, p_sport: rec.sport, p_grade: rec.g, p_score: Math.max(0, rec.p) }).then(() => {
      try { localStorage.setItem("gtp-name", JSON.stringify(name)); } catch (err) { /* private mode */ }
      rec.posted = name; store.set(key, rec); delete mdCache[day]; route();
    }, () => { btn.disabled = false; btn.textContent = "Try again"; });
  });
  function dareBox(P) {
    const me = mock.dare ? myResult(P) : null, d = mock.dare, ok = dareOk(mock.cfg);
    if (!ok && !d) return "";
    const head = me && d ? `<b>${me.p > d.p ? "You beat the dare." : me.p === d.p ? "A tie: the dare stands." : "Not this time."}</b><span class="ps">${esc(d.n)}: ${esc(d.g)}, ${esc(dareScore(d))}. You: ${esc(me.g)}, ${esc(dareScore(me))}.</span>`
      : `<b>Dare a friend</b><span class="ps">Send this exact draft: the same seat and the same bots, with your grade to beat.</span>`;
    return `<div class="card dare-box"><div class="dare-t">${head}</div>${ok ? `<button type="button" class="btn sm go" data-dareout>${d ? "Pass it on" : "Send the dare"}</button>` : ""}</div>`;
  }
  function sendDare(P) {
    const me = myResult(P); if (!me) return;
    const c = Object.assign({}, mock.cfg); delete c.name;
    // who dared: the name you typed for your team, else your account's name (its first word), else "A friend"; never the
    // team name the draft dealt, which your friend's seat gets too
    let who = ""; try { const u = window.FK.cloud && window.FK.cloud.user(); who = u && !u.guest && u.username ? u.username.split(/\s+/)[0] : ""; } catch (e) { /* signed out */ }
    const n = (mock.cfg.name || who || "A friend").slice(0, 28), k = mock.D.order.indexOf(0) + 1;
    const url = `${location.origin}/fantasy/mock/?dare=${b64.enc({ v: 1, c, s: mock.D.seed, n, g: me.g, p: me.p, pts: me.pts, k })}`;
    const text = `I got ${aGrade(me.g)} in this mock draft. Same seat, same bots: beat it.`;
    if (navigator.share) { navigator.share({ title: "Draft dare", text, url }).catch(() => {}); return; }
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => U.toast("Dare link copied. Send it to a friend."), () => U.dialog(`<h3>Dare a friend</h3><p class="ps">Copy this link and send it.</p><input type="text" readonly value="${esc(url)}" style="width:100%" onfocus="this.select()">`));
  }
  async function draftPage() {
    if (!mock) return setupPage();
    document.body.classList.add("fk-room");
    const P = await pool(mock.cfg);
    if (roomCtl) roomCtl.stop();
    app.innerHTML = `<div id="room"></div>`;
    P0 = { byId: Object.fromEntries(P.players.map((p) => [p.id, p])) };
    roomCtl = U.room({ el: $("#room"), sport: P.sport, players: P.players, hooks: styleHooks, draft: () => mock.D, save: () => store.set("mock", mock), me: () => 0, commish: true, solo: true,
      // with the room open in two tabs, only the one you're looking at runs the clock and the bots
      // (and before it runs them, time away is taken off the clock: awayGuard)
      // the pick screen (?tv=card, a second window on the other TV) only follows: the room's own window runs the draft
      get drive() { if (document.hidden || pickScreen) return false; awayGuard(); return true; },
      brand: { name: "Draft Lab", mark: `<img src="mark.svg" alt="">` }, exit: { href: "#home", label: "Exit" },
      extra: () => `${playable(mock.D) ? `<a class="btn sm go" href="/fantasy/demo/?s=${mock.D.sport}&play=mock">Play it out live</a>` : mock.D.season && mock.D.season.oneWeek ? "" : `<a class="btn sm go" href="/fantasy/demo/?s=${mock.D.sport}&f=h&mock=1">Play a season with it</a>`}<button class="btn sm" data-new>New mock</button>`,
      // a phone's top bar fits two buttons and More: the league version of this draft goes in More
      extraMenu: () => `<a class="btn sm" href="/fantasy/leagues/?${new URLSearchParams({ rules: E.encode(E.fromDraft(mock.D)) })}">Draft this with friends</a>`,
      // the top of the Results tab: the dare you took, and a way to dare someone else
      resultsTop: () => (mock.D.phase !== "done" ? "" : mock.daily ? mdBox(P) : dareBox(P)) });
    // a new mock: stop this room's clock first, so it doesn't tick once more on a mock that's gone
    $("#room").addEventListener("click", (e) => { if (e.target.closest("[data-dareout]")) sendDare(P); });
    $("#room").addEventListener("click", (e) => { if (e.target.closest("[data-new]")) { if (roomCtl) { roomCtl.stop(); roomCtl = null; } mock = null; store.set("mock", null); route(); } });
  }

  /* ---------- rankings ---------- */
  async function rankingsPage() {
    document.body.classList.remove("fk-room");
    const c = Object.assign({}, cfg, { dynasty: rank.dyn, sport: rank.sport, scoring: rank.scoring || (rank.sport === cfg.sport ? cfg.scoring : ""), lineup: rank.sport === cfg.sport ? cfg.lineup : "", bench: rank.sport === cfg.sport ? cfg.bench : null });
    await loadProj(c.sport);
    const P = await pool(c);
    const sp = P.sport;
    if (sp.key === "nhl" && rank.mode === "prospects") rank.mode = "default";
    // dynasty: the outside consensus rank and how age moves each player's value
    const extra = rank.dyn ? [
      { k: "cons", label: "Cons", cls: "r num", title: "Outside dynasty consensus rank (FantasyPros, plus FantasyCalc for football)", sort: (p) => p.cons || 1e4, asc: true, html: (p) => (p.cons ? String(p.cons) : `<span class="ps">-</span>`) },
      { k: "dyn", label: "Outlook", cls: "r num", hide: "s", title: "How age moves his value over the next five seasons: above 1 he's still climbing, below 1 he's fading", sort: (p) => p.dyn || 1, html: (p) => (p.dyn && p.dyn !== 1 ? `<span class="${p.dyn > 1 ? "win" : "loss"}">&times;${p.dyn.toFixed(2)}</span>` : `<span class="ps">&times;1</span>`) },
    ] : [];
    const tcols = U.trackColumns ? await U.trackColumns(sp) : [];
    const cols = U.poolColumns(sp, { players: P.players, group: U.groupOf(sp, rank.f), scoring: P.scoring, extra: extra.concat(tcols), allLine: true });
    // college: a conference picker, and the school list narrows to it (by school name, not the abbreviation)
    const tinfo = (sp.college && sp.data && sp.data.teams && !Array.isArray(sp.data.teams)) ? sp.data.teams : null;
    const confs = tinfo ? [...new Set(P.players.map((p) => tinfo[p.t] && tinfo[p.t].conf).filter(Boolean))].sort((a, b) => ((RANK_POWERS[sp.key] || []).indexOf(a) + 1 || 99) - ((RANK_POWERS[sp.key] || []).indexOf(b) + 1 || 99) || a.localeCompare(b)) : [];
    // one conference or several (rank.f.conf "ACC|Big Ten", as ?conf= in the address): a league like The Challenge
    // draws from two, and its whole pool ranks in one list
    const cpick = String(rank.f.conf || "").split("|").filter((x) => confs.includes(x));
    rank.f.conf = cpick.join("|");
    const cLabel = !cpick.length ? "All conferences" : cpick.length <= 2 ? cpick.join(" + ") : cpick.length + " conferences";
    const tname = (t) => (tinfo && tinfo[t] && tinfo[t].n) || t;
    const teams = [...new Set(P.players.filter((p) => !cpick.length || (tinfo[p.t] && cpick.includes(tinfo[p.t].conf))).map((p) => p.t))].sort((a, b) => tname(a).localeCompare(tname(b)));
    if (rank.f.team && !teams.includes(rank.f.team)) rank.f.team = "";
    const rows = U.sortRows(P.players.filter((p) => U.passes(sp, p, rank.f)), cols, rank.sort);
    const mine = rank.mode === "board", B = U.board.of(sp.key, P.players);
    // signed in, the board comes from your account: redraw once if another device changed it
    U.board.sync(sp.key).then((ch) => { if (ch && $("#app") && rank.sport === sp.key) rankingsPage(); });
    const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(l)}</option>`;
    const focus = document.activeElement && document.activeElement.id;
    app.innerHTML = `<div class="wrap page">
      <div class="head"><h1 class="disp">${esc(sp.name)} rankings</h1><span class="ps">${esc(sp.data.source)}, ${esc(sp.data.season)}. ${c.teams} teams, ${esc(sp.scorings[P.scoring].label)}${P.lineup.length ? `, starting ${(() => { const n = {}; P.lineup.forEach((x) => (n[x] = (n[x] || 0) + 1)); return Object.entries(n).map(([x, k]) => (k > 1 ? `${k} ${x}` : x)).join(", "); })()}` : ""}.</span></div>
      <div class="tools"><label class="sr" for="r-sport">Sport</label><select id="r-sport">${S.SEASON_SPORTS.map((s) => opt(s.key, s.short || s.name, rank.sport)).join("")}</select>
        <details class="rk-set"${rank.setOpen || !matchMedia("(max-width:640px)").matches ? " open" : ""}><summary>League settings <span>${esc(sp.scorings[P.scoring].label.replace(/ \(.*\)$/, ""))} · ${c.teams} teams · $${c.budget}${rank.dyn ? " · Dynasty" : ""}</span></summary><div class="rk-set-in">
        <label class="sr" for="r-scoring">Scoring</label><select id="r-scoring">${Object.entries(sp.scorings).map(([k, s]) => opt(k, s.label.replace(/ \(.*\)$/, ""), P.scoring)).join("")}</select>
        <label class="sr" for="r-size">Teams</label><select id="r-size">${Array.from({ length: 19 }, (_, i) => i + 2).map((n) => opt(String(n), `${n} teams`, String(c.teams))).join("")}</select>
        <label class="sr" for="r-budget">Auction budget</label><select id="r-budget">${[...new Set([100, 200, 260, 500, 1000, c.budget])].sort((a, b) => a - b).map((n) => opt(String(n), `$${n} budget`, String(c.budget))).join("")}</select>
        ${U.viewSelect(sp, "r-statv")}${U.setSwitch(sp)}
        ${projPick("r-proj", sp.key, cfg["proj_" + sp.key])}
        <label class="sr" for="r-dyn">League type</label><select id="r-dyn">${opt("", "Redraft", rank.dyn ? "1" : "")}${opt("1", "Dynasty", rank.dyn ? "1" : "")}</select></div></details>
        <div class="seg" role="group" aria-label="Rankings"><button type="button" data-rmode="default" aria-pressed="${rank.mode === "default"}">Rankings</button><button type="button" data-rmode="board" aria-pressed="${mine}">My board</button>${sp.key === "nhl" ? "" : `<button type="button" data-rmode="prospects" aria-pressed="${rank.mode === "prospects"}">Prospects</button>`}</div></div>
      <div class="tools">${U.search(rank.f)}${confs.length ? `<details class="cf-pick${cpick.length ? " set" : ""}"${rank.confOpen ? " open" : ""}><summary aria-label="Conferences: ${esc(cLabel)}">${esc(cLabel)}</summary><div class="cf-menu" role="group" aria-label="Conferences">${confs.map((x) => `<label><input type="checkbox" data-conf="${esc(x)}"${cpick.includes(x) ? " checked" : ""}>${esc(x)}</label>`).join("")}${cpick.length ? `<button type="button" class="btn sm" data-confall>All conferences</button>` : ""}</div></details>` : ""}<label class="sr" for="fk-team">${tinfo ? "School" : `${esc(sp.league)} team`}</label><select id="fk-team" class="${rank.f.team ? "set" : ""}"><option value="">${tinfo ? (cpick.length && cpick.length <= 2 ? `All ${esc(cLabel)} schools` : "All schools") : `All ${esc(sp.league)} teams`}</option>${teams.map((t) => opt(t, tname(t), rank.f.team)).join("")}</select></div>${U.posFilter(sp, rank.f.pos)}
      ${rank.mode === "prospects" ? (sp.key === "mlb" ? await mlbProspectsView(sp, P) : await prospectsView(sp)) : mine ? myBoard(sp, P, B) : U.table({ cols, rows, sort: rank.sort, dense: true, limit: 300, rowAttr: (p) => `data-player="${esc(p.id)}"`, empty: "No one matches." })}
      <p class="ps">${rank.dyn ? "Dynasty: each player's value over the next five seasons, from an age curve for his position, blended with outside dynasty consensus where it ranks him. " : ""}${await freshness(sp)}${sp.data.lines && sp.data.lines.pbat ? `Values come from ${esc(sp.data.lines.pbat.label.replace(/, batting$/, ""))} projections from FanGraphs; the stat columns show last season. ` : ""}${sp.market ? `ESPN and ESPN $ are ESPN's rank and the average price in real ESPN auctions, for comparison. ` : ""}Ranks are value over the replacement player at each position, for the league size and lineup above. Auction values split ${c.teams} budgets of $${c.budget}.</p></div>`;
    const rs = $(".rk-set", app); if (rs) rs.addEventListener("toggle", () => { if (matchMedia("(max-width:640px)").matches) rank.setOpen = rs.open; });
    const cf = $(".cf-pick", app); if (cf) cf.addEventListener("toggle", () => { rank.confOpen = cf.open; });
    // the conference menu closes on a tap anywhere else on the page, or Escape (set up once)
    if (!rank.cfDoc) {
      rank.cfDoc = true;
      const shut = () => { const d = document.querySelector(".cf-pick[open]"); if (d) { d.open = false; rank.confOpen = false; } };
      document.addEventListener("click", (e) => { if (!e.target.closest(".cf-pick")) shut(); });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && document.querySelector(".cf-pick[open]")) { shut(); const sm = document.querySelector(".cf-pick summary"); if (sm) sm.focus(); } });
    }
    if (rank.focus) { const f = $(rank.focus, app); rank.focus = null; if (f) { f.focus(); f.scrollIntoView({ block: "nearest" }); } }
    else if (focus) { const f = document.getElementById(focus); if (f) { f.focus(); if (f.type === "search") f.setSelectionRange(f.value.length, f.value.length); } }
    if (openPlayer) {
      const p = P.players.find((x) => String(x.id) === String(openPlayer));
      openPlayer = null;
      history.replaceState(null, "", location.pathname + (qs ? `?s=${qs}` : "") + location.hash);
      if (p) U.dialog(U.playerCard(sp, p, { scoring: P.scoring }), null, { wide: true });
    }
    // your board: move a player past the next one showing, to a spot, or by dragging; tier breaks
    const visible = () => B.ids.filter((id) => { const p = P.players.find((x) => x.id === id); return p && U.passes(sp, p, rank.f); });
    const keep = () => { U.board.save(sp.key, B); rankingsPage(); };
    const moveTo = (id, at) => { const i = B.ids.indexOf(id); if (i < 0) return; B.ids.splice(i, 1); B.ids.splice(Math.max(0, Math.min(B.ids.length, at)), 0, id); keep(); };
    app.ondragstart = (e) => { const li = e.target.closest && e.target.closest("[data-bid]"); if (li) { e.dataTransfer.setData("text/plain", li.dataset.bid); e.dataTransfer.effectAllowed = "move"; li.classList.add("drag"); } };
    app.ondragover = (e) => { const li = e.target.closest && e.target.closest("[data-bid]"); if (li) { e.preventDefault(); $$(".mb.over", app).forEach((x) => x.classList.remove("over")); li.classList.add("over"); } };
    app.ondrop = (e) => { const li = e.target.closest && e.target.closest("[data-bid]"), id = e.dataTransfer.getData("text/plain"); if (!li || !id || li.dataset.bid === id) return; e.preventDefault(); moveTo(id, B.ids.indexOf(li.dataset.bid)); };
    app.ondragend = () => $$(".mb.drag,.mb.over", app).forEach((x) => x.classList.remove("drag", "over"));
    app.onclick = (e) => {
      // "All conferences" clears the conference picker
      if (e.target.closest("[data-confall]")) { setConf(""); rank.confOpen = false; rankingsPage(); return; }
      const ss = e.target.closest("[data-statset]");
      // the stat columns change, so a sort on one of them goes back to the overall rank
      if (ss) { U.setStatSet(sp, ss.dataset.statset); if (/^s\d+$/.test(rank.sort.k)) rank.sort = { k: "rank", dir: 1 }; rankingsPage(); return; }
      const rm = e.target.closest("[data-rmode]");
      if (rm) { rank.mode = rm.dataset.rmode; rankingsPage(); return; }
      const bu = e.target.closest("[data-bup],[data-bdown]");
      if (bu) {
        const up = !!bu.dataset.bup, id = bu.dataset.bup || bu.dataset.bdown, vis = visible(), k = vis.indexOf(id), other = vis[k + (up ? -1 : 1)];
        if (!other) return;
        rank.focus = `[data-${up ? "bup" : "bdown"}="${CSS.escape(id)}"]`;
        moveTo(id, B.ids.indexOf(other));                  // up: in front of him; down: right after him
        return;
      }
      const bt = e.target.closest("[data-btier]");
      if (bt) { const id = bt.dataset.btier; B.tiers = B.tiers.includes(id) ? B.tiers.filter((x) => x !== id) : B.tiers.concat(id); keep(); return; }
      const bm = e.target.closest("[data-bmove]");
      if (bm) {
        const id = bm.dataset.bmove, p = P.players.find((x) => x.id === id);
        U.dialog(`<h3>Move ${esc(p.n)}</h3><form class="stack"><div class="field"><label for="mb-to">To spot</label><input type="number" id="mb-to" name="to" min="1" max="${B.ids.length}" value="${B.ids.indexOf(id) + 1}"></div><div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Move</button></div></form>`,
          (fd) => { const to = Math.round(+fd.get("to")); if (!(to >= 1)) return false; moveTo(id, to - 1); });
        return;
      }
      if (e.target.closest("[data-breset]")) { U.confirm("Reset your board?", "Your order and tiers go back to the default rankings.", "Reset", () => { U.board.reset(sp.key); rankingsPage(); }); return; }
      const fp = e.target.closest("[data-fpos]");
      if (fp) { rank.f.pos = fp.dataset.fpos; rankingsPage(); return; }
      const th = e.target.closest("th[data-sort]");
      if (th) { rank.sort = U.nextSort(rank.sort, th.dataset.sort, cols); rankingsPage(); return; }
      const tr = e.target.closest("[data-player]");
      if (tr) { const p = P.players.find((x) => x.id === tr.dataset.player); U.dialog(U.playerCard(sp, p, { scoring: P.scoring }), null, { wide: true }); }
    };
    app.oninput = (e) => { if (e.target.id === "fk-q") { rank.f.q = e.target.value; rankingsPage(); } };
    app.onchange = (e) => {
      const cb = e.target.closest("[data-conf]");
      if (cb) {
        setConf([...app.querySelectorAll("[data-conf]:checked")].map((x) => x.dataset.conf).join("|"));
        rank.confOpen = true; rank.focus = `[data-conf="${cb.dataset.conf.replace(/"/g, '\\"')}"]`;
        rankingsPage(); return;
      }
      const id = e.target.id;
      if (id === "r-sport") { rank.sport = e.target.value; rank.scoring = ""; rank.f = { q: "", pos: rank.sport === "nhl" ? "g:sk" : "", team: "" }; rank.sort = { k: "rank", dir: 1 }; cfg = Object.assign({}, cfg, { sport: rank.sport, scoring: "", lineup: "", bench: null }); }
      else if (id === "r-scoring") { rank.scoring = e.target.value; cfg.scoring = rank.scoring; }
      else if (id === "r-size") cfg.teams = Number(e.target.value);
      else if (id === "r-budget") cfg.budget = Number(e.target.value);
      else if (id === "r-dyn") rank.dyn = !!e.target.value;
      else if (id === "r-proj") cfg["proj_" + rank.sport] = e.target.value;
      else if (id === "r-statv") U.setView(sp, e.target.value);
      else if (id === "fk-pos") rank.f.pos = e.target.value;
      else if (id === "fk-team") rank.f.team = e.target.value;
      else return;
      store.set("cfg", cfg);
      if (["r-sport", "r-scoring", "r-size", "r-budget"].includes(id)) {
        const q = new URLSearchParams(location.search); q.set("s", rank.sport); q.set("scoring", rank.scoring || cfg.scoring || Object.keys(S[rank.sport].scorings)[0]); q.set("teams", cfg.teams); q.set("budget", cfg.budget); q.delete("lineup"); q.delete("bench"); if (id === "r-sport") q.delete("conf");
        history.replaceState(null, "", location.pathname + "?" + q + location.hash); header("rankings");
      }
      rankingsPage();
    };
  }

  // Next year's class from the Big Board (../draft/), as a fantasy league would draft it: football's skill
  // positions, all of basketball. A dynasty league prices its rookie picks from the same list.
  const boards = {};
  async function prospectsView(sp) {
    if (!(sp.key in boards)) boards[sp.key] = await fetch(`../draft/${sp.key}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const B = boards[sp.key], all = S.prospectClass(B, sp.key);
    if (!all.length) return `<p class="empty">The Big Board isn't loading right now.</p>`;
    const q = (rank.f.q || "").toLowerCase(), pos = rank.f.pos;
    const rows = all.filter((p) => (!q || p.n.toLowerCase().includes(q) || String(p.school).toLowerCase().includes(q)) && (!pos || String(p.pos).split("/").includes(pos)));
    const move = (p) => { const h = p.hist || []; if (h.length < 2) return ""; const d = Math.round(h[0] - h[h.length - 1]); return d ? `<span class="${d > 0 ? "win" : "loss"}">${d > 0 ? "&#9650;" : "&#9660;"}${Math.abs(d)}</span>` : `<span class="ps">0</span>`; };
    const stat = (p) => (p.stats || []).slice(0, 3).map((x) => `${esc(x[1])} ${esc(x[0])}`).join(", ");
    const hasYr = all.some((p) => p.yr || p.age), hasMove = all.some((p) => (p.hist || []).length > 1);
    const head = `<p class="ps" style="margin:0 0 8px">The ${B.year} class by consensus of ${B.sources.length} outlets on the <a href="../draft/#${sp.key}">Big Board</a>, updated ${esc(String(B.asof || ""))}. ${sp.key === "nfl" ? "Skill positions only. " : ""}Class is his place among fantasy prospects by consensus. Dynasty leagues price next season's rookie picks from the class, each prospect against the league's own players at his position.</p>`;
    return head + `<div class="table-wrap"><table class="t dense"><thead><tr><th class="r">Class</th><th class="r hide-s">Board</th><th>Prospect</th>${hasYr ? `<th class="hide-s">Year, age</th>` : ""}<th class="r" title="His best and worst rank across outlets">Range</th>${hasMove ? `<th class="r hide-s" title="Consensus rank gained or lost since the first reading">Move</th>` : ""}<th class="hide-s">${sp.key === "nba" ? "This season" : "2026 season"}</th></tr></thead><tbody>
      ${rows.slice(0, 200).map((p) => `<tr><td class="r num"><b>${p.fr}</b></td><td class="r num hide-s ps">${p.rank}</td><td class="nm"><b>${esc(p.n)}</b><div class="ps">${esc(p.pos)}, ${esc(p.school || "")}${p.ht ? `, ${esc(p.ht)}` : ""}</div></td>${hasYr ? `<td class="hide-s ps">${esc(p.yr || "")}${p.age ? `${p.yr ? ", " : ""}${p.age.toFixed(1)}` : ""}</td>` : ""}<td class="r num ps">${p.hi === p.lo ? p.hi : `${p.hi}-${p.lo}`}</td>${hasMove ? `<td class="r num hide-s">${move(p)}</td>` : ""}<td class="hide-s ps">${stat(p)}</td></tr>`).join("") || `<tr><td colspan="7" class="empty">No one matches.</td></tr>`}
      </tbody></table></div>`;
  }

  // Baseball's prospects are minor leaguers, not a draft class: FanGraphs' The Board, each with his Future Value,
  // ETA, level and this season's minor league line. One who's reached the majors links to his pool card, with his
  // big league stats and projection.
  let mlbPros;
  const PRO_POS = { RHP: "SP", LHP: "SP", SP: "SP", P: "SP", SIRP: "RP", MIRP: "RP", RP: "RP", CF: "OF", LF: "OF", RF: "OF", OF: "OF", DH: "UT" };
  // FanGraphs' team codes where they differ from MLB's
  const FG_TEAM = { WSN: "WSH", CHW: "CWS", KCR: "KC", SDP: "SD", SFG: "SF", TBR: "TB", AZ: "ARI" };
  const proTeamOf = (t) => FG_TEAM[t] || t;
  const proPos = (p) => String(p.pos || "").split(/[\/,]/).map((x) => PRO_POS[x.trim().toUpperCase()] || x.trim().toUpperCase());
  async function mlbProspectsView(sp, P) {
    if (mlbPros === undefined) mlbPros = await fetch("data/prospects-mlb.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const B = mlbPros;
    if (!B || !B.players || !B.players.length) return `<p class="empty">The prospect list isn't loading right now.</p>`;
    const byId = Object.fromEntries(P.players.map((p) => [String(p.id), p]));
    // no MLBAM id (no minor league games this year): match him in the pool by name
    const nm = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");
    const byName = {}; for (const p of P.players) (byName[nm(p.n)] = byName[nm(p.n)] || []).push(p);
    const poolOf = (p) => (p.mlbam && byId[p.mlbam]) || ((byName[nm(p.n)] || []).length === 1 ? byName[nm(p.n)][0] : null);
    const q = (rank.f.q || "").toLowerCase(), pos = rank.f.pos, team = rank.f.team;
    const fits = (p) => { const ps = proPos(p); if (!pos) return true; if (pos === "g:pit") return p.pit; if (pos === "g:bat") return !p.pit; if (pos === "UT") return !p.pit; return ps.includes(pos); };
    const rows = B.players.filter((p) => (!q || p.n.toLowerCase().includes(q) || proTeamOf(p.t).toLowerCase() === q) && (!team || proTeamOf(p.t) === team) && fits(p));
    const n3 = (x) => (x == null ? "" : Number(x).toFixed(3).replace(/^0/, ""));
    const lineOf = (p) => {
      const l = p.line; if (!l) return `<span class="ps">No minor league games in ${esc(String(B.season))}</span>`;
      return p.pit ? `<span class="ps">${esc(l.lv)}</span> ${l.ip} IP, ${l.era.toFixed(2)} ERA, ${l.whip.toFixed(2)} WHIP, ${l.k}% K, ${l.bb}% BB`
        : `<span class="ps">${esc(l.lv)}</span> ${l.PA} PA, ${n3(l.avg)}/${n3(l.obp)}/${n3(l.slg)}, ${l.HR} HR, ${l.SB} SB, ${l.wrc} wRC+`;
    };
    const head = `<p class="ps" style="margin:0 0 8px">Minor leaguers, not a draft class: ${B.listSeason} prospects from <a href="https://www.fangraphs.com/prospects/the-board" rel="noopener">FanGraphs' The Board</a>, the ranked list plus everyone graded 45 FV or better, updated ${esc(String(B.updated).slice(0, 10))}. FV is his Future Value on the 20 to 80 scouting scale. The line is his ${B.season} minor league season, every level together. Tap a prospect who's reached the majors for his big league stats and projection.</p>`;
    return head + `<div class="table-wrap"><table class="t dense"><thead><tr><th class="r">Rank</th><th>Prospect</th><th class="r hide-s" title="Future Value, 20 to 80">FV</th><th class="r hide-s">ETA</th><th class="hide-s">Level</th><th class="r hide-s">Age</th><th class="hide-s">${B.season} minors</th></tr></thead><tbody>
      ${rows.slice(0, 400).map((p) => { const pl = poolOf(p);
        return `<tr${pl ? ` data-player="${esc(pl.id)}" style="cursor:pointer"` : ""}><td class="r num"><b>${p.rank || ""}</b>${p.rank ? "" : `<span class="ps" title="His place in his organization">${p.org ? `org ${p.org}` : ""}</span>`}</td>
          <td class="nm"><b>${esc(p.n)}</b><div class="ps">${esc(p.pos)}, ${U.proTeam(sp, proTeamOf(p.t))}${p.risk ? `, ${esc(p.risk.toLowerCase())} risk` : ""}${pl ? `, <span class="tag">In the pool, #${pl.rank}</span>` : ""}</div></td>
          <td class="r num hide-s"><b>${esc(p.fv)}</b></td><td class="r num hide-s">${esc(p.eta)}</td><td class="hide-s">${esc(p.lv)}</td><td class="r num hide-s">${p.age != null ? p.age.toFixed(1) : ""}</td><td class="hide-s small">${lineOf(p)}</td></tr>
          <tr class="show-s"><td></td><td class="small"><b>${esc(p.fv)} FV</b>, ETA ${esc(p.eta)}, ${esc(p.lv)}, age ${p.age != null ? p.age.toFixed(1) : "?"}<br>${lineOf(p)}</td></tr>`; }).join("")}
      </tbody></table></div>`;
  }

  // Your board: your order for every player, with tier breaks. The draft room shows it as the Mine column and opens
  // sorted by it, and autopick (an expired clock or Autodraft) follows it.
  function myBoard(sp, P, B) {
    const by = new Map(P.players.map((p) => [p.id, p])), ends = new Set(B.tiers), places = U.board.places(B);
    const shown = B.ids.filter((id) => U.passes(sp, by.get(id), rank.f)).slice(0, 300);
    const rows = shown.map((id, i) => {
      const p = by.get(id), pl = places[id];
      const tierHead = i === 0 || places[shown[i - 1]].tier !== pl.tier ? `<li class="mb-tier"><span>Tier ${pl.tier}</span></li>` : "";
      return `${tierHead}<li class="mb" draggable="true" data-bid="${esc(id)}"><button type="button" class="mb-n" data-bmove="${esc(id)}" title="Move to a spot" aria-label="Spot ${pl.n}: move ${esc(p.n)}">${pl.n}</button><span class="grip" aria-hidden="true">&#8942;&#8942;</span>
        <span class="mb-p" data-player="${esc(id)}">${U.pname(sp, p, `#${p.rank} by value`)}</span><span class="dollar">${p.$ ? U.money(p.$) : ""}</span>
        <span class="mb-act"><button type="button" class="btn icon" data-bup="${esc(id)}" aria-label="Move ${esc(p.n)} up">&uarr;</button><button type="button" class="btn icon" data-bdown="${esc(id)}" aria-label="Move ${esc(p.n)} down">&darr;</button><button type="button" class="btn xs" data-btier="${esc(id)}" aria-pressed="${ends.has(id)}" title="End a tier after him">Tier<span class="hide-s"> break</span></button></span></li>`;
    }).join("");
    return `<div class="card mb-card"><div class="mod-h"><b>My board</b><span class="ps" style="margin-left:6px">${B.custom ? (window.FK.cloud && window.FK.cloud.user() ? "Saved to your account" : "Saved in this browser. Sign in to keep it on every device.") : "Starts as the default rankings. Your first change saves it."}</span><span class="grow"></span>${B.custom ? `<button type="button" class="btn sm" data-breset>Reset to default</button>` : ""}</div>
      <ol class="myboard">${rows || `<li class="ps" style="padding:14px 16px">No one matches.</li>`}</ol>
      <div class="bd ps" style="border-top:1px solid var(--line)">Drag a player, use the arrows, or tap his number to move him to a spot. In any draft room (on any device you're signed in on), your board is the Mine column, the room opens sorted by it, and autopick follows it when your clock runs out or Autodraft is on.</div></div>`;
  }

  /* ---------- routing ---------- */
  // two pages, one app: /fantasy/mock/ (the start page, setup and the draft room, by hash) and /fantasy/rankings/.
  // A hash that belongs to the other page goes there.
  async function route() {
    const r = U.route(onRank ? "rankings" : "home");
    if (onRank && r.tab !== "rankings") { location.replace(N.URLS.draft + location.search + location.hash); return; }
    if (!onRank && r.tab === "rankings") { location.replace(N.URLS.rankings + location.search + (r.sub ? "#rankings/" + r.sub : "")); return; }
    const tab = ["draft", "rankings", "home", "setup"].includes(r.tab) ? r.tab : "home";
    header(tab === "home" || tab === "setup" ? "draft" : tab);
    if (tab !== "draft" && roomCtl) { roomCtl.stop(); roomCtl = null; }
    if (tab === "home") { app.onclick = app.oninput = app.onchange = null; return startPage(); }
    if (tab === "setup") { app.onclick = app.oninput = app.onchange = null; return setupPage(); }
    if (tab === "draft") { app.onclick = app.oninput = app.onchange = null; return mock && !E.mockConflict(qs && cfg.sport, mock) ? draftPage() : startPage(); }
    return rankingsPage();
  }
  window.addEventListener("hashchange", route);
  // the mock changed in another tab: follow it, so the two don't split into different drafts
  window.addEventListener("storage", (e) => {
    if (e.key !== "fk-lab:mock") return;
    const next = store.get("mock", null);
    const was = mock && mock.D && mock.D.created;
    // the other tab cleared it: stop this room before it reads a mock that's gone
    if (!next && roomCtl) { roomCtl.stop(); roomCtl = null; }
    mock = next;
    if (roomCtl && mock && mock.D && mock.D.created === was) roomCtl.refresh();
    else if (U.route("draft").tab === "draft") route();
  });
  // ?practice=logos: a practice mock whose teams have uploaded logos, made-up ones in each style people upload (a
  // transparent emblem, a full-bleed picture, a light wordmark, a dark monogram, a busy pattern, a low-contrast logo,
  // a wide logo cut to a square, a tiny old upload), so the pick screen and the board show how real logos come across.
  // Two teams keep the built-in crests to compare. It waits in setup: start it, open the pick screen, pause it, trade.
  const PRACTICE_LOGOS = [["Hot Corner", "shield"], ["Summit", "summit"], ["Box Seats", "wordmark"], ["The Q", "monogram"], ["Lucky 77", "stripes"], ["Lightning", "bolt"], ["Night Shift", "lowcontrast"], ["Mad Dogs", "mascot"], ["Waiver Wire", "cropped"], ["Red Zone", "tiny"]];
  const PRACTICE_OWNERS = ["Mike", "Sam", "Nick", "Jess", "Tony", "Kate", "Ray", "Lou", "Dee", "Max", "Gus"];
  async function practiceLogos() {
    const c = Object.assign({}, cfg, { teams: 12, type: "snake", slot: 1, clock: 60, name: "", rounds: undefined });
    await newMock(c);
    const D = mock.D;
    D.name = "Logo practice";
    D.botDelay = 2500;                     // bots pick in a few seconds, so there's plenty to watch
    D.teams.forEach((t, i) => {
      // your team autodrafts, so the picks flow on the pick screen from the start (turn it off to pick yourself)
      if (i === 0) { t.name = "Practice Squad"; t.abbr = "PS"; t.auto = true; return; }
      const lg = PRACTICE_LOGOS[i - 1];
      // a made-up manager's name for the TV, but still a bot: a team with an owner counts as a person and waits out
      // its clock, so it autodrafts
      t.owner = PRACTICE_OWNERS[i - 1]; t.auto = true;
      if (lg) { t.name = lg[0]; t.abbr = lg[0].replace(/[^A-Za-z0-9 ]/g, "").split(/\s+/).map((w) => w[0]).join("").slice(0, 3).toUpperCase(); t.img = `/fantasy-kit/img/practice/${lg[1]}.png`; }
    });
    mock.cfg = Object.assign({}, c); store.set("mock", mock);
    history.replaceState(null, "", location.pathname + location.search.replace(/[?&]practice=logos\b/, "").replace(/^&/, "?") + "#draft");
  }
  (/[?&]practice=logos\b/.test(location.search) && !pickScreen ? practiceLogos() : Promise.resolve()).then(route).catch((e) => { app.innerHTML = `<div class="wrap page"><div class="banner"><b>Couldn't load the players.</b> <span class="muted">${esc(e.message)}. Reload to try again.</span></div></div>`; });
})();
