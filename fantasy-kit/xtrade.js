/* Cross-sport trades for all-sport leagues (fantasy-kit/leagues.js draws them; tools/fantasykit_clubs.sql keeps the offers).

   A cross-sport trade is a package deal between two managers with players moving in two or more of the group's sports:
   you send a basketball player, I send a football player. Each sport's half ("leg") is an ordinary trade in that
   sport's league and has to pass that league's own trade rules: roster limits (with drops), the deadline, players whose
   games have started, one team per manager. All the halves go through, or none do.

   A leg is written from the offering manager's side: { league, sport, give: [player], get: [player], dropsFrom, dropsTo },
   where a player is { id, n, pos } (the name and position ride along so an offer reads without loading the sport).
   A leg can also carry draft picks and waiver budget, where that sport's league trades them: pickGive and pickGet
   are [{ id, n }] (the league's pick key and its label), faabGive and faabGet are dollars.
   `lg` is a league as opened here: { id, name, sport, version, L, ctx, from, to }, with `from` the offering manager's
   team in that league and `to` the receiving manager's.

   The rules half of this file (need, check, apply, undo, words) runs anywhere, tests included. The other half (open,
   save, run) loads leagues in the browser and saves them, the way a league's own page does. */
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) module.exports = factory(() => require("./league.js"), null);
  else (root.FK = root.FK || {}).xtrade = factory(() => root.FK.league, root);
})(typeof self !== "undefined" ? self : this, function (engine, root) {
  "use strict";
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const ids = (list) => (list || []).map((p) => (p && typeof p === "object" ? p.id : p));
  const cash = (x) => Math.max(0, Math.round(Number(x) || 0));
  // how many things a leg moves: players, picks, and a side's waiver budget counts as one
  const size = (leg) => (leg.give || []).length + (leg.get || []).length + (leg.pickGive || []).length + (leg.pickGet || []).length + (cash(leg.faabGive) ? 1 : 0) + (cash(leg.faabGet) ? 1 : 0);
  // what else a team can put in a trade in this league besides players: its draft picks ([{ id, n }], empty when the
  // league doesn't trade picks, or not right now) and its waiver budget (null when the league doesn't trade it)
  function extras(lg, team) {
    const G = engine(), L = lg.L, s = L.settings;
    const picksOn = G.pickRounds(L) > 0 && (s.pickTrades !== "offseason" || G.offseason(L));
    return { picks: picksOn ? G.picksOf(L, team).map((k) => ({ id: k, n: G.pickLabel(L, k) })) : [], faab: s.waivers === "faab" && s.faabTrades !== false ? Math.max(0, L.teams[team].faab || 0) : null };
  }

  // how many players each side has to drop in this sport for the leg to fit: { from, to }
  function need(lg, leg) {
    const G = engine(), L = lg.L;
    if (G.offseason(L)) return { from: 0, to: 0 };
    const give = ids(leg.give), get = ids(leg.get);
    const over = (team, out, inn) => Math.max(0, L.rosters[team].length - out.length + inn.length - G.maxRoster(L) - G.held(L, team).filter((x) => !out.includes(x)).length);
    return { from: over(lg.from, give, get), to: over(lg.to, get, give) };
  }
  // one leg through the league's own trade rules, on the league given: offered, accepted (with the receiver's drops)
  // and carried out in one step, with no veto window. Leaves the league untouched when it says no.
  function put(L, ctx, lg, leg, now, extra) {
    const G = engine(), give = ids(leg.give), get = ids(leg.get);
    if (L.settings.hardCap) return { ok: false, why: "Hard Cap leagues aren't part of cross-sport trades yet" };
    const mine = ids(leg.dropsFrom).filter((x) => L.rosters[lg.from].includes(x) && !give.includes(x));
    const fg = cash(leg.faabGive), fr = cash(leg.faabGet);
    if ((fg || fr) && L.settings.waivers !== "faab") return { ok: false, why: "This league has no waiver budget to trade" };
    const r = G.propose(L, ctx, lg.from, lg.to, give, get, now, { dropsFrom: mine, note: (extra && extra.note) || "", pickGive: ids(leg.pickGive), pickGet: ids(leg.pickGet), faabGive: fg, faabGet: fr, half: true });
    if (!r.ok) return r;
    const t = r.trade, back = () => { L.trades.splice(L.trades.indexOf(t), 1); L.nextId--; };
    const want = G.dropsNeeded(L, t), theirs = ids(leg.dropsTo).filter((x) => L.rosters[lg.to].includes(x) && !get.includes(x));
    if (theirs.length < want) { back(); return { ok: false, why: `${L.teams[lg.to].name} has to drop ${want} to take this`, needDrops: want }; }
    t.dropsTo = theirs.slice(0, want);
    if (extra && extra.xs != null) t.xs = extra.xs;
    t.status = "accepting";
    const c = G.tradeCheck(L, ctx, t, now);
    t.status = "pending";
    if (!c.ok) { back(); return c; }
    const done = G.execute(L, ctx, t, now);
    if (!done.ok) { back(); return done; }
    G.refresh(L, ctx);
    return { ok: true, trade: t.id };
  }
  // would this leg go through right now? Tried on a copy, so nothing changes
  function check(lg, leg, now) {
    const G = engine(), L = clone(lg.L);
    return put(L, G.context(L, lg.ctx.players, lg.ctx.sport, lg.ctx.hooks), lg, leg, now, null);
  }
  // carry the leg out in the league as loaded (the caller saves it). xs marks it as part of cross-sport trade number
  // xs, so running the same trade twice doesn't move anyone twice
  function apply(lg, leg, now, xs, note) {
    if (xs != null && lg.L.trades.some((t) => t.xs === xs && t.status === "accepted")) return { ok: true, already: true };
    return put(lg.L, lg.ctx, lg, leg, now, { xs, note });
  }
  // take a carried-out leg back (when a later sport's half couldn't be saved)
  function undo(lg, xs, now) {
    const G = engine(), t = lg.L.trades.find((x) => x.xs === xs && x.status === "accepted");
    if (!t) return { ok: true, already: true };
    const r = G.reverseTrade(lg.L, lg.ctx, t.id, now);
    if (r.ok) G.refresh(lg.L, lg.ctx);
    return r;
  }
  // "NBA: Dave sends Jokic; gets Tatum, Brown" for each sport, from the offering manager's side
  const SHORT = { nba: "NBA", nfl: "NFL", nhl: "NHL", mlb: "MLB", cbb: "NCAAB", cfb: "NCAAF" };
  // one side of a leg as a list of names: players, then picks, then "$15 of waiver budget"
  const side = (players, picks, faab) => (players || []).map((p) => (p && p.n) || "a player").concat((picks || []).map((p) => (p && p.n) || "a draft pick"), cash(faab) ? [`$${cash(faab)} of waiver budget`] : []);
  function words(legs, fromName, toName) {
    return (legs || []).map((g) => { const a = side(g.give, g.pickGive, g.faabGive), b = side(g.get, g.pickGet, g.faabGet); return `${SHORT[g.sport] || g.sport}: ${[a.length ? `${fromName} sends ${a.join(", ")}` : "", b.length ? `${toName} sends ${b.join(", ")}` : ""].filter(Boolean).join("; ")}`; }).join(". ");
  }
  /* A bot team answering a cross-sport offer, as a bot answers a trade in one league (league.js botAnswer), with every
     sport's half added up: what it gets (players, picks, waiver budget) against what it gives up, its own drops
     included. Player values are each sport's auction dollars, and every sport's dollars add up to the same total, so
     a dollar of basketball weighs the same as a dollar of football. lgs: { leagueId: lg with from (you) and to (the bot) }. */
  // the players a bot drops to fit what it takes in: its least valuable, not anyone in the trade
  function botDrops(lg, leg) {
    const G = engine(), n = need(lg, leg).to;
    if (!n) return [];
    const out = ids(leg.get), held = G.held(lg.L, lg.to);
    return lg.L.rosters[lg.to].filter((id) => !out.includes(id) && !held.includes(id) && lg.ctx.byId[id]).sort((a, b) => G.pValue(lg.ctx, a, lg.L) - G.pValue(lg.ctx, b, lg.L)).slice(0, n);
  }
  function botAnswer(lgs, legs) {
    const G = engine();
    let gets = 0, gives = 0;
    for (const leg of legs) {
      const lg = lgs[leg.league]; if (!lg) continue;
      const pv = (list) => (list || []).reduce((a, q) => a + G.pickValue(lg.L, lg.ctx, q && typeof q === "object" ? q.id : q), 0);
      gets += G.sideValue(lg.ctx, ids(leg.give), cash(leg.faabGive), lg.L) + pv(leg.pickGive);
      gives += G.sideValue(lg.ctx, ids(leg.get), cash(leg.faabGet), lg.L) + pv(leg.pickGet) + G.sideValue(lg.ctx, ids(leg.dropsTo), 0, lg.L);
    }
    if (gets >= gives * 1.06 + 1) return { accept: true, gets, gives };
    return { accept: false, gets, gives, why: gives > gets * 1.5 ? "Not even close." : "Close, but not enough coming back." };
  }

  /* A bot team offering a cross-sport trade: a star in one sport for a star in another, with a lesser player going back
     the other way in each, so both rosters stay the same size and nobody has to drop anyone. The bot asks for a little
     more than it gives by its own values (4 to 20%), the way a real manager opens. lgs: { leagueId: lg with from (the
     bot) and to (you) }. rand: a function returning [0, 1). Returns { legs, note } with the bot's side as "give", or
     null when no fair deal turns up. */
  function botOffer(lgs, rand, now) {
    const G = engine(), R = rand || Math.random, list = Object.entries(lgs).map(([id, lg]) => Object.assign({ id }, lg));
    if (list.length < 2) return null;
    const pv = (lg, id) => G.pValue(lg.ctx, id, lg.L);
    const pool = (lg, team) => { const h = G.held(lg.L, team); return lg.L.rosters[team].filter((id) => lg.ctx.byId[id] && !h.includes(id)).sort((a, b) => pv(lg, b) - pv(lg, a)); };
    const who = (lg, id) => { const q = lg.ctx.byId[id] || {}; return { id, n: q.n || "Player", pos: (q.pos || []).join("/"), t: q.t || "" }; };
    const shuffle = (xs) => { const a = xs.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    for (let tries = 0; tries < 24; tries++) {
      const [A, B] = shuffle(list);
      const botA = pool(A, A.from), youA = pool(A, A.to), botB = pool(B, B.from), youB = pool(B, B.to);
      if (botA.length < 4 || youA.length < 4 || botB.length < 4 || youB.length < 4) continue;
      // the bot's star: one of its better players in A; what it wants: one of your better players in B
      const top = (xs) => xs.slice(0, Math.max(2, Math.ceil(xs.length * 0.4))), low = (xs) => xs.slice(Math.floor(xs.length * 0.5));
      const sA = top(botA)[Math.floor(R() * top(botA).length)], cands = shuffle(top(youB));
      for (const sB of cands) {
        // the lesser players: you send one back in A, the bot one back in B
        for (const fA of shuffle(low(youA)).slice(0, 4)) for (const fB of shuffle(low(botB)).slice(0, 4)) {
          const gets = pv(B, sB) + pv(A, fA), gives = pv(A, sA) + pv(B, fB);
          if (gives <= 0 || gets < gives * 1.04 || gets > gives * 1.2) continue;
          const legs = [{ league: A.id, sport: A.sport, give: [who(A, sA)], get: [who(A, fA)], dropsFrom: [], dropsTo: [] },
            { league: B.id, sport: B.sport, give: [who(B, fB)], get: [who(B, sB)], dropsFrom: [], dropsTo: [] }];
          if (!check(A, legs[0], now || Date.now()).ok || !check(B, legs[1], now || Date.now()).ok) continue;
          return { legs, gets, gives, note: `Looking for ${SHORT[B.sport] || B.sport} help, paying in ${SHORT[A.sport] || A.sport}.` };
        }
      }
    }
    return null;
  }

  const api = { need, check, apply, undo, words, ids, size, extras, cash, botDrops, botAnswer, botOffer, SHORT };
  if (!root) return api;

  /* ---------- in the browser: open a league the way its own page does, and save it ---------- */
  const KIT = "/fantasy-kit/", loaded = {}, files = {};
  const script = (file) => (loaded[file] = loaded[file] || new Promise((ok, bad) => { const s = document.createElement("script"); s.src = KIT + file; s.onload = ok; s.onerror = () => bad(new Error("Couldn't load " + file)); document.head.appendChild(s); }));
  const json = (file) => fetch(KIT + file, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  // the league engine, for a page that doesn't carry it (My leagues)
  const ready = async () => { const F = root.FK; if (!F.league) await script("league.js"); if (!F.season) await script("season.js"); };
  // One league, with its players valued and its box scores in, as fantasy-kit/live.js sets a league's page up
  // (and fantasy-kit/home.js does for the matchup strip). `key` -> team picks out the two managers' teams.
  // `pre`: the league's fk_view answer, when the page already has it (the all-sport hub reads each league once)
  async function open(id, pre) {
    await ready();
    const { sports: S, value: V, league: G, season: Z, cloud: C } = root.FK;
    const v = pre && pre.league ? pre : await C.rpc("fk_view", { p_id: id, p_since: null });
    if (!v || v.error) throw new Error((v && v.error) || "Couldn't load one of the leagues.");
    const D = v.draft, L = v.league, k = v.sport;
    if (!L) throw new Error(`${v.name} hasn't finished its draft, so it has no rosters to trade from.`);
    if (L.settings.hardCap) throw new Error(`${v.name} is a Hard Cap league, and those aren't part of cross-sport trades yet.`);
    files[k] = files[k] || Promise.all([json(`data/${k}.json`), json(`data/weeks-${k}.json`), C.live ? C.live(k).catch(() => null) : null]);
    let [data, weeks0, live] = await files[k];
    if (!data || !Array.isArray(data.players)) { delete files[k]; throw new Error(`Couldn't load the ${SHORT[k] || k} players. Try again.`); }
    if (k === "nfl" && S.usesIdp(D)) {
      files.idp = files.idp || Promise.all([json("data/nfl-idp.json"), json("data/weeks-nfl-idp.json")]);
      const [xp, xw] = await files.idp;
      data = S.addIdp(data, xp); weeks0 = S.addIdpWeeks(weeks0, xw);
    }
    // baseball: the league's own projection system (sports.js withProjection)
    const pk = S.PROJ_SPORTS && S.PROJ_SPORTS.has(k) ? L.settings.proj || (D && D.season && D.season.proj) : null;
    if (pk && pk !== "auto" && S.withProjection) { files["proj" + k] = files["proj" + k] || json(`data/projections-${k}.json`); data = S.withProjection(data, await files["proj" + k], pk); }
    const weeks = weeks0 && String(weeks0.season) === String(data.season) ? clone(weeks0) : null;
    if (weeks && L.settings.daily) { files["d" + k] = files["d" + k] || json(`data/days-${k}.json`); const dd = await files["d" + k]; if (dd && String(dd.season) === String(weeks.season)) weeks.days = dd; }
    if (weeks && live && Z.mergeLive) Z.mergeLive(weeks, live);
    const sport = S.withScoring(S.attach(Object.assign({}, S[k]), data), D.scoringSpec);
    if (L.settings.confMax) sport.conf = L.settings.confMax;
    let players = data.players.filter((p) => S.inPool(L, p)).map((p) => Object.assign({}, p));
    if (L.settings.elig && k === "mlb" && S.applyElig) S.applyElig(players, L.settings.elig);
    const hide = new Set(L.hidePlayers || D.hidePlayers || []);
    if (hide.size) players = players.filter((p) => !hide.has(p.id));
    S.withExtras(players, { extraPlayers: L.extraPlayers || D.extraPlayers });
    // a dynasty values players over the next five seasons, as the league's own page does, so a bot weighs a 22-year-old
    // against a 34-year-old the way that league would
    const dyn = !!((D.season && D.season.dynasty) || L.settings.dynasty);
    const dr = dyn ? await (files["dyn" + k] = files["dyn" + k] || json(`data/dynasty-${k}.json`)) : null;
    V.evaluate(sport, players, { teams: D.teams.length, lineup: D.lineup, bench: D.bench, scoring: D.scoring, week: S.weekFor(L, sport), oneDay: !!(S.dayOf && S.dayOf(L)), dynasty: dyn, dynastyRanks: dr });
    if (live) G.setKicks(L, live);
    return { id, name: v.name, sport: k, version: v.version, L, ctx: G.context(L, players, sport, { real: weeks }) };
  }
  // save a league that `apply` changed; "stale" means someone else saved first
  async function save(lg, events) {
    const r = await root.FK.cloud.rpc("fk_save", { p_id: lg.id, p_version: lg.version, p_draft: null, p_league: lg.L, p_events: events || [] }).catch((e) => ({ error: e.message }));
    if (r && r.ok) { lg.version = r.version; return { ok: true }; }
    return { ok: false, stale: !!r && r.error === "stale", why: (r && r.error) || "Couldn't save" };
  }
  /* Carry a whole trade out: every leg checked on a fresh copy of its league first (nothing is saved if any says no),
     then each league changed and saved in turn. If a save loses a race it reloads that league and tries again; if a
     later sport still can't be done, the earlier ones are taken back. teamsOf(leagueId) -> { from, to }.
     Returns { ok } or { ok: false, why, partial } (partial: a half went through and couldn't be taken back). */
  async function run(trade, teamsOf, opts) {
    const now = () => Date.now(), legs = trade.legs, note = (opts && opts.note) || "", events = (opts && opts.events) || (() => []);
    const fresh = async (leg) => Object.assign(await open(leg.league), teamsOf(leg.league));
    // 1. would every half go through?
    const opened = [];
    for (const leg of legs) {
      const lg = await fresh(leg);
      if (!lg.L.trades.some((t) => t.xs === trade.id && t.status === "accepted")) { const c = check(lg, leg, now()); if (!c.ok) return { ok: false, why: `${SHORT[leg.sport] || leg.sport}: ${c.why}`, needDrops: c.needDrops, league: leg.league }; }
      opened.push(lg);
    }
    // 2. do them, one league at a time
    const done = [];
    for (let i = 0; i < legs.length; i++) {
      let lg = opened[i], out = null;
      for (let tries = 0; tries < 4; tries++) {
        const a = apply(lg, legs[i], now(), trade.id, note);
        if (!a.ok) { out = a; break; }
        if (a.already) { out = { ok: true }; break; }
        const s = await save(lg, events(lg, legs[i]));
        if (s.ok) { out = { ok: true }; break; }
        out = { ok: false, why: s.why };
        if (!s.stale) break;
        lg = await fresh(legs[i]);                       // someone saved first: take their copy and do it again
      }
      if (out && out.ok) { done.push(legs[i]); continue; }
      // 3. this sport won't go: take the earlier ones back
      let stuck = "";
      for (const leg of done.reverse()) {
        let ok = false;
        for (let tries = 0; tries < 4 && !ok; tries++) { const lg2 = await fresh(leg), u = undo(lg2, trade.id, now()); if (!u.ok) { stuck = u.why; break; } if (u.already) { ok = true; break; } const s = await save(lg2); ok = s.ok; if (!s.ok && !s.stale) { stuck = s.why; break; } }
        if (!ok) return { ok: false, partial: true, why: `${SHORT[legs[i].sport] || legs[i].sport} couldn't be done (${(out && out.why) || "it didn't save"}), and the ${SHORT[leg.sport] || leg.sport} half had already gone through and couldn't be taken back${stuck ? ` (${stuck})` : ""}. The commissioner can reverse it from that league's trades.` };
      }
      return { ok: false, why: `${SHORT[legs[i].sport] || legs[i].sport}: ${(out && out.why) || "it didn't save"}` };
    }
    return { ok: true };
  }
  return Object.assign(api, { open, save, run, ready });
});
