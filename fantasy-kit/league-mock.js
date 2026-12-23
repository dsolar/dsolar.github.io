/* Mock your league (fantasy/league-mock/): the 2027 Don't Forget to Wipe Yoenis draft, run in Draft Lab's draft room.
   Every team but yours is a bot that drafts like its manager has since 2013 (data/mock-yoenis.json, built by
   tools/league_mock.mjs): how many pitchers he takes in the first ten rounds, how soon he takes a closer and a catcher,
   and the MLB team he can't stop drafting. Each bot keeps its best five under the league's climbing rule; you pick
   yours. Everything stays on this device ("fk-lm" in localStorage). */
(function () {
  "use strict";
  const { sports: S, value: V, draft: F, ui: U } = window.FK;
  const { esc, $ } = U;
  const store = U.store("fk-lm");
  const app = $("#app");
  U.theme("fk-lab");

  const TEAM_NAME = { ARI: "Diamondbacks", ATH: "Athletics", ATL: "Braves", BAL: "Orioles", BOS: "Red Sox", CHC: "Cubs", CIN: "Reds", CLE: "Guardians", COL: "Rockies", CWS: "White Sox", DET: "Tigers", HOU: "Astros",
    KC: "Royals", LAA: "Angels", LAD: "Dodgers", MIA: "Marlins", MIL: "Brewers", MIN: "Twins", NYM: "Mets", NYY: "Yankees", PHI: "Phillies", PIT: "Pirates", SD: "Padres", SEA: "Mariners", SF: "Giants", STL: "Cardinals",
    TB: "Rays", TEX: "Rangers", TOR: "Blue Jays", WSH: "Nationals" };
  const pct = (x) => Math.round(x * 100) + "%";

  let M = null, P = null, roomCtl = null;
  let mock = store.get("mock", null);   // { team, D }
  const cfg = Object.assign({ team: null, slot: 0, keep: null }, store.get("cfg", {}));

  /* ---------- the data ---------- */
  async function load() {
    const get = (u) => fetch(u, { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(`Couldn't load ${u}`); return r.json(); });
    const [m, data, market] = await Promise.all([get("data/mock-yoenis.json"), get("data/mlb.json"), get("data/market-mlb.json").catch(() => null)]);
    M = m;
    const sport = S.attach(Object.assign({}, S.mlb), data);
    // Yahoo carries Ohtani as two players, the batter and the pitcher, and so does this league
    let players = data.players.map((p) => Object.assign({}, p));
    const oh = players.find((p) => /^shohei ohtani$/i.test(p.n));
    if (oh) {
      const half = (re) => Object.fromEntries(Object.entries(oh.l || {}).filter(([k]) => re.test(k)));
      players = players.filter((p) => p !== oh).concat(
        Object.assign({}, oh, { id: "yx-ohtani-b", n: "Shohei Ohtani (Batter)", pos: ["UT"], l: half(/bat/) }),
        Object.assign({}, oh, { id: "yx-ohtani-p", n: "Shohei Ohtani (Pitcher)", pos: ["SP"], l: half(/pit/) }));
    }
    const R = M.rules, lineup = R.lineup.filter((s) => sport.slots[s]);
    V.evaluate(sport, players, { teams: R.teams, lineup, bench: R.bench, scoring: R.scoring, market });
    P = { sport, players, lineup, byId: new Map(players.map((p) => [p.id, p])) };
    if (cfg.team == null) cfg.team = Math.max(0, M.teams.findIndex((t) => t.owner === "David S"));
  }

  /* ---------- keepers and bots: the rules live in league-mock-core.js ---------- */
  const C = window.FK.leagueMock;
  const plan = (rows) => C.plan(rows, M.rules.keepers);
  // what a round's pick is usually worth: the value of the player who'd go in the middle of it
  let roundVal = null;
  function valAt(round) {
    if (!roundVal) roundVal = P.players.map((p) => p.$ || 0).sort((a, b) => b - a);
    return roundVal[Math.min(roundVal.length - 1, (round - 1) * M.rules.teams + Math.floor(M.rules.teams / 2))] || 0;
  }
  const options = (t) => (M.keep[t] || []).filter((k) => P.byId.has(k.pid)).map((k) => { const p = P.byId.get(k.pid); return Object.assign({ p, $: p.$ || 0, gain: (p.$ || 0) - valAt(k.round) }, k); });
  // a bot's keepers (and your suggested ones): the biggest gains over what their round would buy, five at most
  const autoKeep = (t) => C.autoKeep(options(t), M.rules.keepers, valAt);
  const hooks = {
    worth(D, team, p, w, ctx) {
      if (!team || !team.persona || w == null) return w;
      const k = D.board.findIndex((x) => !x), round = k < 0 ? D.rounds : Math.floor(k / D.teams.length) + 1;
      const have = C.haveOf(D, team.id, M.early, (id) => (ctx.byId[id] ? S.positions(ctx.byId[id]) : null));
      const m = C.lean(M, team.persona, S.positions(p), p.t, round, have, C.jitter(D.seed, team.persona));
      return w >= 0 ? w * m : w / m;
    },
  };

  /* ---------- a new mock ---------- */
  function newMock() {
    const R = M.rules, n = R.teams, me = cfg.team;
    const seed = Math.floor(Math.random() * 2 ** 31), r = F.rng(seed);
    const others = [...Array(n).keys()].filter((x) => x !== me);
    for (let i = others.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [others[i], others[j]] = [others[j], others[i]]; }
    const slot = cfg.slot ? cfg.slot - 1 : Math.floor(r() * n);
    const order = others.slice(0, slot).concat(me, others.slice(slot));
    const D = F.create({ sport: P.sport, type: "snake", teams: M.teams.map((t, i) => ({ name: t.name, abbr: t.abbr, owner: t.owner, auto: i !== me })), seed, now: Date.now(), lineup: P.lineup, bench: R.bench, rounds: R.rounds,
      posMax: R.posMax, scoring: R.scoring, order, clock: 90, botDelay: U.botSpeed.delay(), name: "Yoenis 2027 mock", trades: true });
    D.teams.forEach((t, i) => { t.color = (i * 5) % 12; if (i !== me) t.persona = M.teams[i].key; });
    D.teams[me].owner = "You";
    // keepers: yours as you picked them, each bot's best five
    for (let t = 0; t < n; t++) {
      const ids = t === me ? (cfg.keep || autoKeep(t)) : autoKeep(t);
      const rows = options(t).filter((k) => ids.includes(k.pid)), pl = plan(rows);
      if (!pl.ok) continue;
      for (const k of rows) F.keep(D, t, k.pid, pl.at[k.pid]);
    }
    mock = { team: me, D };
    store.set("mock", mock);
  }

  /* ---------- setup ---------- */
  function habits() {
    const L = M.lg, mark = (v, base, hiGood) => { const d = v - base; return Math.abs(d) < (hiGood === "pct" ? 0.06 : 2) ? "" : d > 0 ? " hi" : " lo"; };
    const rows = M.teams.map((t, i) => {
      const T = M.tend[t.key];
      if (!T) return "";
      return `<tr${i === cfg.team ? ` class="me"` : ""}><th scope="row"><b>${esc(t.owner)}</b><small>${esc(t.name)}</small></th>
        <td class="num${mark(T.pitEarly, L.pitEarly, "pct")}"><span>${pct(T.pitEarly)}</span></td>
        <td class="num${mark(L.rp, T.rp)}"><span>Rd ${Math.round(T.rp)}</span></td>
        <td class="num${mark(L.c, T.c)}"><span>Rd ${Math.round(T.c)}</span></td>
        <td>${T.fav ? `${esc(TEAM_NAME[T.fav.t] || T.fav.t)} <span class="ps">${T.fav.lift.toFixed(1)}&times;</span>` : `<span class="ps">None</span>`}</td>
        <td class="num ps">${T.drafts}</td></tr>`;
    }).join("");
    return `<div class="lm-tbl"><table class="lm-hab">
      <thead><tr><th scope="col">Manager</th><th scope="col" class="num" title="Pitchers among his picks in rounds 1 to ${M.early}, keepers left out">Early pitchers</th><th scope="col" class="num" title="The round he takes his first reliever, on average">First closer</th><th scope="col" class="num" title="The round he takes his first catcher, on average">First catcher</th><th scope="col" title="The MLB team he drafts most often against how often the league does">Drafts heavily from</th><th scope="col" class="num">Drafts</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><th scope="row">League</th><td class="num">${pct(L.pitEarly)}</td><td class="num">Rd ${Math.round(L.rp)}</td><td class="num">Rd ${Math.round(L.c)}</td><td></td><td class="num ps">${L.drafts}</td></tr></tfoot>
    </table></div>`;
  }
  function keepList() {
    const t = cfg.team;
    if (!cfg.keep || cfg.keepTeam !== t) { cfg.keep = autoKeep(t); cfg.keepTeam = t; cfg.keepShown = cfg.keep.slice(); }
    // the ones checked when the list opened stay on top (a box you tick doesn't jump), then by round
    const top = new Set(cfg.keepShown || cfg.keep), opts = options(t).sort((a, b) => top.has(b.pid) - top.has(a.pid) || a.round - b.round || b.gain - a.gain);
    const pick = opts.filter((k) => cfg.keep.includes(k.pid)), pl = plan(pick);
    const li = opts.map((k) => `<li><label><input type="checkbox" data-k="${esc(k.pid)}"${cfg.keep.includes(k.pid) ? " checked" : ""}>
      <span class="nm"><b>${esc(k.p.n)}</b><small>${esc(S.positions(k.p).join(", "))}, ${esc(k.p.t)}</small></span>
      <span class="rd">Rd ${pl.ok && pl.at[k.pid] ? pl.at[k.pid] : k.round}${pl.ok && pl.at[k.pid] && pl.at[k.pid] !== k.round ? ` <small>(moved up from ${k.round})</small>` : ""}<small>${k.year === 1 ? "1st" : k.year === 2 ? "2nd" : "3rd"} year kept</small></span>
      <span class="gain num ${k.gain > 0 ? "win" : "ps"}" title="His value over what that round usually buys">${k.gain > 0 ? "+" : ""}${Math.round(k.gain)}</span></label></li>`).join("");
    return `<p class="lm-kh">${cfg.keep.length} of ${M.rules.keepers} kept${pl.ok ? "" : `. <span class="loss">${esc(pl.why)}</span>`}. Checked to start: the five who beat their round by the most, the way each bot picks its own. The number is his value over what that round usually buys.</p>
      <ul class="lm-keep">${li || `<li class="ps">No one on this roster can be kept.</li>`}</ul>`;
  }
  function setupPage() {
    if (roomCtl) { roomCtl.stop(); roomCtl = null; }
    document.body.classList.remove("fk-room");
    const slots = [`<option value="0">Random</option>`].concat([...Array(M.rules.teams).keys()].map((i) => `<option value="${i + 1}"${cfg.slot === i + 1 ? " selected" : ""}>${U.ord(i + 1)} pick</option>`)).join("");
    app.innerHTML = `<section class="lm-hero"><div class="wrap lm-hero-in">
        <p class="lm-kick"><a href="/fantasy/">Draft Lab</a> / Mock your league</p>
        <h1>Mock the Yoenis draft</h1>
        <p class="lm-lead">Don't Forget to Wipe Yoenis, March 2027. Fifteen bots draft like the managers whose teams they run, from every Yoenis draft since 2013, and each keeps its own best five.</p>
      </div></section>
      <div class="wrap lm-grid">
        <section class="card lm-set"><div class="mod-h"><h2>Your seat</h2></div><div class="bd">
          <label class="fld"><span>Your team</span><select id="lm-team">${M.teams.map((t, i) => `<option value="${i}"${i === cfg.team ? " selected" : ""}>${esc(t.name)} (${esc(t.owner)})</option>`).join("")}</select></label>
          <label class="fld"><span>Your pick</span><select id="lm-slot">${slots}</select></label>
          <p class="ps lm-note">The 2027 order isn't set yet, so each mock deals one. Snake, ${M.rules.rounds} rounds, 8x8 categories, the league's lineup.</p>
          <h3>Your keepers</h3>
          <div id="lm-keeps">${keepList()}</div>
          <button class="btn go lm-go" id="lm-go">Start the mock</button>
          ${mock ? `<a class="btn ghost lm-go" href="#draft">Back to your mock in progress</a>` : ""}
        </div></section>
        <section class="card lm-who"><div class="mod-h"><h2>How they draft</h2><span class="ps">${M.lg.drafts} drafts, keepers left out</span></div>
          ${habits()}
          <div class="bd ps">Highlighted numbers are well above or below the league. A bot leans on these habits more the more drafts its manager has made, so Henry's three drafts count for less than Tom's fourteen. Everyone still drafts for value first.</div>
        </section>
      </div>`;
    $("#lm-team").onchange = (e) => { cfg.team = +e.target.value; cfg.keep = null; store.set("cfg", cfg); setupPage(); };
    $("#lm-slot").onchange = (e) => { cfg.slot = +e.target.value; store.set("cfg", cfg); };
    $("#lm-keeps").addEventListener("change", (e) => {
      const id = e.target.dataset.k; if (!id) return;
      cfg.keep = e.target.checked ? cfg.keep.concat(id) : cfg.keep.filter((x) => x !== id);
      store.set("cfg", cfg);
      $("#lm-keeps").innerHTML = keepList();
    });
    $("#lm-go").onclick = () => {
      const pl = plan(options(cfg.team).filter((k) => cfg.keep.includes(k.pid)));
      if (!pl.ok) return U.toast(pl.why, true);
      const go = () => { store.set("cfg", cfg); newMock(); location.hash = "#draft"; route(); };
      if (mock && mock.D.phase !== "done") U.confirm("Replace your mock?", "This new draft replaces the mock in progress on this device.", "Start a new mock", go); else go();
    };
  }

  /* ---------- the room ---------- */
  function draftPage() {
    if (!mock) { location.hash = ""; return setupPage(); }
    document.body.classList.add("fk-room");
    if (roomCtl) roomCtl.stop();
    app.innerHTML = `<div id="room"></div>`;
    roomCtl = U.room({ el: $("#room"), sport: P.sport, players: P.players, hooks, draft: () => mock.D, save: () => store.set("mock", mock), me: () => mock.team, commish: true, solo: true,
      get drive() { return !document.hidden; },
      brand: { name: "Draft Lab", mark: `<img src="mark.svg" alt="">` }, exit: { href: "/fantasy/league-mock/", label: "Exit" },
      extra: () => `<a class="btn sm" href="/fantasy/league-mock/">Change keepers or seat</a><button class="btn sm" data-new>New mock</button>` });
    $("#room").addEventListener("click", (e) => { if (e.target.closest("[data-new]")) { roomCtl.stop(); roomCtl = null; newMock(); draftPage(); } });
  }

  function route() { if (location.hash === "#draft" && mock) draftPage(); else setupPage(); }
  window.addEventListener("hashchange", route);
  load().then(route).catch((err) => { app.innerHTML = `<div class="wrap"><p class="loss">${esc(err.message)}. Reload to try again.</p></div>`; });
})();
