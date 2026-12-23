/* Mock your league (fantasy/league-mock/): a league's next draft in Draft Lab's draft room, where every team but yours
   is a bot that drafts like its manager. Two leagues, each from tools/league_mock.mjs:
     ?l=yoenis  Don't Forget to Wipe Yoenis, the March 2027 snake (data/mock-yoenis.json): every draft since 2013 says
                how many pitchers each manager takes early, when he takes a closer and a catcher, the MLB team he can't
                quit. Five keepers under the league's climbing rule.
     ?l=rohan   Lige de Rohan, the 2027 auction (data/mock-rohan.json): the 2025 and 2026 auctions say how each manager
                splits his money by position and how much goes to his two biggest buys. Three keepers, priced by the
                One-Third Compromise.
   The rules for keepers and bots live in league-mock-core.js. Everything stays on this device ("fk-lm" in localStorage). */
(function () {
  "use strict";
  const { sports: S, value: V, draft: F, ui: U } = window.FK;
  const C = window.FK.leagueMock;
  const { esc, $ } = U;
  const store = U.store("fk-lm");
  const app = $("#app");
  U.theme("fk-lab");

  const MLB_NAME = { ARI: "Diamondbacks", ATH: "Athletics", ATL: "Braves", BAL: "Orioles", BOS: "Red Sox", CHC: "Cubs", CIN: "Reds", CLE: "Guardians", COL: "Rockies", CWS: "White Sox", DET: "Tigers", HOU: "Astros",
    KC: "Royals", LAA: "Angels", LAD: "Dodgers", MIA: "Marlins", MIL: "Brewers", MIN: "Twins", NYM: "Mets", NYY: "Yankees", PHI: "Phillies", PIT: "Pirates", SD: "Padres", SEA: "Mariners", SF: "Giants", STL: "Cardinals",
    TB: "Rays", TEX: "Rangers", TOR: "Blue Jays", WSH: "Nationals" };
  const pct = (x) => Math.round(x * 100) + "%";
  const ordYear = (n) => (n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : n + "th");

  /* ---------- the two leagues ---------- */
  const LEAGUES = {
    yoenis: {
      key: "yoenis", short: "Yoenis", title: "Mock the Yoenis draft", sport: "mlb", file: "data/mock-yoenis.json", me: "David S", auction: false,
      lede: () => "Don't Forget to Wipe Yoenis, March 2027. Fifteen bots draft like the managers whose teams they run, from every Yoenis draft since 2013, and each keeps its own best five.",
      note: (M) => `The 2027 order isn't set yet, so each mock deals one. Snake, ${M.rules.rounds} rounds, 8x8 categories, the league's lineup.`,
      keepNote: "Checked to start: the five who beat their round by the most, the way each bot picks its own. The number is his value over what that round usually buys.",
      habitsSub: (M) => `${M.lg.drafts} drafts, keepers left out`,
      habitsFoot: "Highlighted numbers are well above or below the league. A bot leans on these habits more the more drafts its manager has made, so Henry's three drafts count for less than Tom's fourteen. Everyone still drafts for value first.",
    },
    rohan: {
      key: "rohan", short: "Rohan", title: "Mock the Rohan auction", sport: "nfl", file: "data/mock-rohan.json", me: "Dave", auction: true,
      lede: () => "Lige de Rohan, 2027. Nine bots bid like the managers whose teams they run, from the 2025 and 2026 auctions, and each keeps its own best three.",
      note: (M) => `$${M.rules.budget} budgets, keepers first. Rohan's scoring: half PPR, 0.7 a completion, minus 1 an incompletion, 0.13 a rushing or receiving yard. Values are from the 2026 season.`,
      keepNote: "Checked to start: the three who beat their price by the most, the way each bot picks its own. The number is his value over his 2027 price. A player kept in 2026 too moves a third of the way toward his ESPN value, estimated here from Draft Lab's: ESPN posts the real ones in August.",
      habitsSub: (M) => `${M.lg.auctions} auctions, keepers left out`,
      habitsFoot: "Each position column is his share of auction money spent there. Highlighted numbers are well above or below the league. Every bot still bids for value first, and the money has to go somewhere, so a bot lands near its manager's split, not on it.",
    },
  };
  const qs = new URLSearchParams(location.search).get("l");
  const LG = LEAGUES[qs] || LEAGUES[store.get("league", "yoenis")] || LEAGUES.yoenis;
  store.set("league", LG.key);

  let M = null, P = null, roomCtl = null;
  let mock = store.get("mock-" + LG.key, null);   // { team, D }
  const cfg = Object.assign({ team: null, slot: 0, keep: null }, store.get("cfg-" + LG.key, {}));
  const saveCfg = () => store.set("cfg-" + LG.key, cfg);

  /* ---------- the data ---------- */
  async function load() {
    const get = (u) => fetch(u, { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(`Couldn't load ${u}`); return r.json(); });
    const [m, data, market] = await Promise.all([get(LG.file), get(`data/${LG.sport}.json`), get(`data/market-${LG.sport}.json`).catch(() => null)]);
    M = m;
    let players = data.players.map((p) => Object.assign({}, p));
    let sport, lineup, scoring, bench;
    if (LG.sport === "mlb") {
      sport = S.attach(Object.assign({}, S.mlb), data);
      // Yahoo carries Ohtani as two players, the batter and the pitcher, and so does this league
      const oh = players.find((p) => /^shohei ohtani$/i.test(p.n));
      if (oh) {
        const half = (re) => Object.fromEntries(Object.entries(oh.l || {}).filter(([k]) => re.test(k)));
        players = players.filter((p) => p !== oh).concat(
          Object.assign({}, oh, { id: "yx-ohtani-b", n: "Shohei Ohtani (Batter)", pos: ["UT"], l: half(/bat/) }),
          Object.assign({}, oh, { id: "yx-ohtani-p", n: "Shohei Ohtani (Pitcher)", pos: ["SP"], l: half(/pit/) }));
      }
      lineup = M.rules.lineup.filter((s) => sport.slots[s]); scoring = M.rules.scoring; bench = M.rules.bench;
    } else {
      // Rohan's own points (custom scoring), on Draft Lab's football lineup, which is Rohan's
      sport = S.withScoring(S.attach(Object.assign({}, S.nfl), data), M.rules.scoring);
      lineup = sport.lineup.slice(); scoring = "custom"; bench = 6;
    }
    V.evaluate(sport, players, { teams: M.rules.teams, lineup, bench, scoring, budget: M.rules.budget, market });
    P = { sport, players, lineup, scoring, bench, byId: new Map(players.map((p) => [p.id, p])) };
    if (cfg.team == null) cfg.team = Math.max(0, M.teams.findIndex((t) => t.owner === LG.me));
  }

  /* ---------- keepers ---------- */
  // what a snake round's pick is usually worth: the value of the player who'd go in the middle of it
  let roundVal = null;
  function valAt(round) {
    if (!roundVal) roundVal = P.players.map((p) => p.$ || 0).sort((a, b) => b - a);
    return roundVal[Math.min(roundVal.length - 1, (round - 1) * M.rules.teams + Math.floor(M.rules.teams / 2))] || 0;
  }
  // a team's options: { pid, p, $, cost, gain } plus the league's own fields (round and year, or prev, kept and how)
  function options(t) {
    return (M.keep[t] || []).filter((k) => P.byId.has(k.pid)).map((k) => {
      const p = P.byId.get(k.pid), v = p.$ || 0;
      if (!LG.auction) return Object.assign({ p, $: v, gain: v - valAt(k.round) }, k);
      const cost = C.compromise(k.prev, k.kept, v);
      return Object.assign({ p, $: v, cost, gain: v - cost }, k);
    });
  }
  function plan(rows) {
    if (!LG.auction) return C.plan(rows, M.rules.keepers);
    if (rows.length > M.rules.keepers) return { ok: false, why: `Keep up to ${M.rules.keepers}` };
    const spent = rows.reduce((s, k) => s + k.cost, 0), open = P.lineup.length + P.bench - rows.length;
    if (spent + open * M.rules.minBid > M.rules.budget) return { ok: false, why: `Those keepers cost $${spent}, which leaves too little to fill ${open} more spots` };
    return { ok: true, at: {} };
  }
  // a bot's keepers (and your suggested ones): the biggest gains, as many as the league keeps (every team in both
  // leagues has kept its full set every recent year)
  function autoKeep(t) {
    if (!LG.auction) return C.autoKeep(options(t), M.rules.keepers, valAt);
    const out = [];
    for (const k of options(t).sort((a, b) => b.gain - a.gain)) { if (out.length >= M.rules.keepers) break; if (plan(out.concat(k)).ok) out.push(k); }
    return out.map((k) => k.pid);
  }

  /* ---------- how each bot drafts ---------- */
  const hooks = {
    worth(D, team, p, w, ctx) {
      if (!team || !team.persona || w == null) return w;
      let m;
      if (LG.auction) m = C.leanAuction(M, team.persona, S.positions(p), p.$ || 0, C.spendOf(D, team.id, (id) => ctx.byId[id]));
      else {
        const k = D.board.findIndex((x) => !x), round = k < 0 ? D.rounds : Math.floor(k / D.teams.length) + 1;
        const have = C.haveOf(D, team.id, M.early, (id) => (ctx.byId[id] ? S.positions(ctx.byId[id]) : null));
        m = C.lean(M, team.persona, S.positions(p), p.t, round, have, C.jitter(D.seed, team.persona));
      }
      return w >= 0 ? w * m : w / m;
    },
  };

  /* ---------- a new mock ---------- */
  function newMock() {
    const n = M.rules.teams, me = cfg.team;
    const seed = Math.floor(Math.random() * 2 ** 31), r = F.rng(seed);
    const others = [...Array(n).keys()].filter((x) => x !== me);
    for (let i = others.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [others[i], others[j]] = [others[j], others[i]]; }
    const slot = cfg.slot ? cfg.slot - 1 : Math.floor(r() * n);
    const order = others.slice(0, slot).concat(me, others.slice(slot));
    const teams = M.teams.map((t, i) => ({ name: t.name, abbr: t.abbr, owner: t.owner, auto: i !== me }));
    const D = LG.auction
      ? F.create({ sport: P.sport, type: "auction", teams, seed, now: Date.now(), lineup: P.lineup, bench: P.bench, scoring: P.scoring, order, budget: M.rules.budget, minBid: M.rules.minBid, bidClock: 15, nomClock: 30, clock: 0, botDelay: U.botSpeed.delay(), name: "Rohan 2027 mock" })
      : F.create({ sport: P.sport, type: "snake", teams, seed, now: Date.now(), lineup: P.lineup, bench: P.bench, rounds: M.rules.rounds, posMax: M.rules.posMax, scoring: P.scoring, order, clock: 90, botDelay: U.botSpeed.delay(), name: "Yoenis 2027 mock", trades: true });
    D.teams.forEach((t, i) => { t.color = (i * 5) % 12; if (i !== me) t.persona = M.teams[i].key; });
    D.teams[me].owner = "You";
    for (let t = 0; t < n; t++) {
      const ids = t === me ? (cfg.keep || autoKeep(t)) : autoKeep(t);
      const rows = options(t).filter((k) => ids.includes(k.pid)), pl = plan(rows);
      if (!pl.ok) continue;
      for (const k of rows) { if (LG.auction) F.keep(D, t, k.pid, null, k.cost); else F.keep(D, t, k.pid, pl.at[k.pid]); }
    }
    mock = { team: me, D };
    store.set("mock-" + LG.key, mock);
  }

  /* ---------- setup ---------- */
  const mark = (v, base, gap) => (Math.abs(v - base) < gap ? "" : v > base ? " hi" : " lo");
  function habits() {
    const L = M.lg;
    if (LG.auction) {
      const POS = ["QB", "RB", "WR", "TE"];
      const rows = M.teams.map((t, i) => {
        const T = M.tend[t.key]; if (!T) return "";
        return `<tr${i === cfg.team ? ` class="me"` : ""}><th scope="row"><b>${esc(t.owner)}</b><small>${esc(t.name)}</small></th>
          ${POS.map((k) => `<td class="num${mark(T.share[k], L.share[k], k === "QB" || k === "TE" ? 0.04 : 0.1)}"><span>${pct(T.share[k])}</span></td>`).join("")}
          <td class="num${mark(T.top2, L.top2, 0.06)}"><span>${pct(T.top2)}</span></td></tr>`;
      }).join("");
      return `<div class="lm-tbl"><table class="lm-hab">
        <thead><tr><th scope="col">Manager</th><th scope="col" class="num">QB</th><th scope="col" class="num">RB</th><th scope="col" class="num">WR</th><th scope="col" class="num">TE</th><th scope="col" class="num" title="Share of his auction money on his two biggest buys">Top two buys</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><th scope="row">League</th>${POS.map((k) => `<td class="num">${pct(L.share[k])}</td>`).join("")}<td class="num">${pct(L.top2)}</td></tr></tfoot>
      </table></div>`;
    }
    const rows = M.teams.map((t, i) => {
      const T = M.tend[t.key];
      if (!T) return "";
      return `<tr${i === cfg.team ? ` class="me"` : ""}><th scope="row"><b>${esc(t.owner)}</b><small>${esc(t.name)}</small></th>
        <td class="num${mark(T.pitEarly, L.pitEarly, 0.06)}"><span>${pct(T.pitEarly)}</span></td>
        <td class="num${mark(L.rp, T.rp, 2)}"><span>Rd ${Math.round(T.rp)}</span></td>
        <td class="num${mark(L.c, T.c, 2)}"><span>Rd ${Math.round(T.c)}</span></td>
        <td>${T.fav ? `${esc(MLB_NAME[T.fav.t] || T.fav.t)} <span class="ps">${T.fav.lift.toFixed(1)}&times;</span>` : `<span class="ps">None</span>`}</td>
        <td class="num ps">${T.drafts}</td></tr>`;
    }).join("");
    return `<div class="lm-tbl"><table class="lm-hab">
      <thead><tr><th scope="col">Manager</th><th scope="col" class="num" title="Pitchers among his picks in rounds 1 to ${M.early}, keepers left out">Early pitchers</th><th scope="col" class="num" title="The round he takes his first reliever, on average">First closer</th><th scope="col" class="num" title="The round he takes his first catcher, on average">First catcher</th><th scope="col" title="The MLB team he drafts most often against how often the league does">Drafts heavily from</th><th scope="col" class="num">Drafts</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><th scope="row">League</th><td class="num">${pct(L.pitEarly)}</td><td class="num">Rd ${Math.round(L.rp)}</td><td class="num">Rd ${Math.round(L.c)}</td><td></td><td class="num ps">${L.drafts}</td></tr></tfoot>
    </table></div>`;
  }
  function keepRow(k, pl) {
    const pos = `${esc(S.positions(k.p).join(", "))}, ${esc(k.p.t)}`;
    let cost;
    if (LG.auction) {
      const why = k.kept ? `2nd straight year, from $${k.prev}` : k.how === "pickup" ? "His pickup price" : "His 2026 price";
      cost = `$${k.cost}<small>${why}</small>`;
    } else {
      const at = pl.ok && pl.at[k.pid];
      cost = `Rd ${at || k.round}${at && at !== k.round ? ` <small>(moved up from ${k.round})</small>` : ""}<small>${ordYear(k.year)} year kept</small>`;
    }
    return `<li><label><input type="checkbox" data-k="${esc(k.pid)}"${cfg.keep.includes(k.pid) ? " checked" : ""}>
      <span class="nm"><b>${esc(k.p.n)}</b><small>${pos}</small></span>
      <span class="rd">${cost}</span>
      <span class="gain num ${k.gain > 0 ? "win" : "ps"}" title="${LG.auction ? "His value over his 2027 price" : "His value over what that round usually buys"}">${k.gain > 0 ? "+" : ""}${Math.round(k.gain)}</span></label></li>`;
  }
  function keepList() {
    const t = cfg.team;
    if (!cfg.keep || cfg.keepTeam !== t) { cfg.keep = autoKeep(t); cfg.keepTeam = t; cfg.keepShown = cfg.keep.slice(); }
    // the ones checked when the list opened stay on top (a box you tick doesn't jump), then by cost or gain
    const top = new Set(cfg.keepShown || cfg.keep);
    const opts = options(t).sort((a, b) => top.has(b.pid) - top.has(a.pid) || (LG.auction ? b.gain - a.gain : a.round - b.round || b.gain - a.gain));
    const pick = opts.filter((k) => cfg.keep.includes(k.pid)), pl = plan(pick);
    const spent = LG.auction ? pick.reduce((s, k) => s + k.cost, 0) : 0;
    return `<p class="lm-kh">${cfg.keep.length} of ${M.rules.keepers} kept${LG.auction ? `, $${spent} of $${M.rules.budget}` : ""}${pl.ok ? "" : `. <span class="loss">${esc(pl.why)}</span>`}. ${esc(LG.keepNote)}</p>
      <ul class="lm-keep">${opts.map((k) => keepRow(k, pl)).join("") || `<li class="ps">No one on this roster can be kept.</li>`}</ul>`;
  }
  function setupPage() {
    if (roomCtl) { roomCtl.stop(); roomCtl = null; }
    document.body.classList.remove("fk-room");
    const slots = [`<option value="0">Random</option>`].concat([...Array(M.rules.teams).keys()].map((i) => `<option value="${i + 1}"${cfg.slot === i + 1 ? " selected" : ""}>${LG.auction ? `${U.ord(i + 1)} to nominate` : `${U.ord(i + 1)} pick`}</option>`)).join("");
    const tabs = Object.values(LEAGUES).map((x) => `<a href="/fantasy/league-mock/?l=${x.key}"${x === LG ? ` aria-current="page"` : ""}>${esc(x.short)}</a>`).join("");
    app.innerHTML = `<section class="lm-hero"><div class="wrap lm-hero-in">
        <p class="lm-kick"><a href="/fantasy/">Draft Lab</a> / Mock your league</p>
        <h1>${esc(LG.title)}</h1>
        <p class="lm-lead">${esc(LG.lede(M))}</p>
        <nav class="lm-tabs" aria-label="League">${tabs}</nav>
      </div></section>
      <div class="wrap lm-grid">
        <section class="card lm-set"><div class="mod-h"><h2>Your seat</h2></div><div class="bd">
          <label class="fld"><span>Your team</span><select id="lm-team">${M.teams.map((t, i) => `<option value="${i}"${i === cfg.team ? " selected" : ""}>${esc(t.name)} (${esc(t.owner)})</option>`).join("")}</select></label>
          <label class="fld"><span>${LG.auction ? "Your turn to nominate" : "Your pick"}</span><select id="lm-slot">${slots}</select></label>
          <p class="ps lm-note">${esc(LG.note(M))}</p>
          <h3>Your keepers</h3>
          <div id="lm-keeps">${keepList()}</div>
          <button class="btn go lm-go" id="lm-go">Start the mock</button>
          ${mock && mock.D.phase !== "done" ? `<a class="btn ghost lm-go" href="#draft">Back to your mock in progress</a>` : ""}
        </div></section>
        <section class="card lm-who"><div class="mod-h"><h2>How they ${LG.auction ? "bid" : "draft"}</h2><span class="ps">${esc(LG.habitsSub(M))}</span></div>
          ${habits()}
          <div class="bd ps">${esc(LG.habitsFoot)}</div>
        </section>
      </div>`;
    $("#lm-team").onchange = (e) => { cfg.team = +e.target.value; cfg.keep = null; saveCfg(); setupPage(); };
    $("#lm-slot").onchange = (e) => { cfg.slot = +e.target.value; saveCfg(); };
    $("#lm-keeps").addEventListener("change", (e) => {
      const id = e.target.dataset.k; if (!id) return;
      cfg.keep = e.target.checked ? cfg.keep.concat(id) : cfg.keep.filter((x) => x !== id);
      saveCfg();
      $("#lm-keeps").innerHTML = keepList();
    });
    $("#lm-go").onclick = () => {
      const pl = plan(options(cfg.team).filter((k) => cfg.keep.includes(k.pid)));
      if (!pl.ok) return U.toast(pl.why, true);
      const go = () => { saveCfg(); newMock(); location.hash = "#draft"; route(); };
      if (mock && mock.D.phase !== "done") U.confirm("Replace your mock?", "This new draft replaces the mock in progress on this device.", "Start a new mock", go); else go();
    };
  }

  /* ---------- the room ---------- */
  function draftPage() {
    if (!mock) { location.hash = ""; return setupPage(); }
    document.body.classList.add("fk-room");
    if (roomCtl) roomCtl.stop();
    app.innerHTML = `<div id="room"></div>`;
    const back = `/fantasy/league-mock/?l=${LG.key}`;
    roomCtl = U.room({ el: $("#room"), sport: P.sport, players: P.players, hooks, draft: () => mock.D, save: () => store.set("mock-" + LG.key, mock), me: () => mock.team, commish: true, solo: true,
      get drive() { return !document.hidden; },
      brand: { name: "Draft Lab", mark: `<img src="mark.svg" alt="">` }, exit: { href: back, label: "Exit" },
      extra: () => `<a class="btn sm" href="${back}">Change keepers or seat</a><button class="btn sm" data-new>New mock</button>` });
    $("#room").addEventListener("click", (e) => { if (e.target.closest("[data-new]")) { roomCtl.stop(); roomCtl = null; newMock(); draftPage(); } });
  }

  function route() { if (location.hash === "#draft" && mock) draftPage(); else setupPage(); }
  window.addEventListener("hashchange", route);
  load().then(route).catch((err) => { app.innerHTML = `<div class="wrap"><p class="loss">${esc(err.message)}. Reload to try again.</p></div>`; });
})();
