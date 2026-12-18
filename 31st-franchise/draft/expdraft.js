/* The 31st Franchise, beta: the expansion draft run in Draft Lab's draft room (fantasy-kit/ui.js room on
   fantasy-kit/draft.js), with the expansion game's own rules plugged in.

   Two drafts run side by side and never disagree:
     - Draft Lab's draft (F): the room, the clock, the order, the bots' timing, the board and the screens.
     - The expansion game's draft (X, src/31st-franchise/engine.js): who's exposed, one player per NBA team, the
       hard cap with room held for the spots left, the shield rule and the draft-day side deals.
   The room asks the expansion rules whether a pick is legal (hooks.check) and how much a computer GM wants a player
   (hooks.worth). After every change the room saves, and save() plays each new pick into X (sync), taking any salary
   dump that came with it. Undo rebuilds X from the start and plays the picks back.

   When the last pick is in, the report (the grade, the over/under, holes, assets) is one tap away on the main game
   page, and Dynasty Mode picks up at the NBA draft from there. */
(function () {
  "use strict";
  const { draft: F, ui: U } = window.FK;
  const { esc, $ } = U;
  U.theme("fk-lab");
  const KEY = "dsolar-exp-beta";
  const now = () => Date.now();
  const money = (n) => "$" + (Math.round(n * 10) / 10).toFixed(1) + "M";
  const posLabel = (p) => plays(p).join("/");
  const q = new URLSearchParams(location.search);

  /* ---------- the sport the room drafts: NBA players by position, a hard cap, 14 spots ---------- */
  const POS = ["PG", "SG", "SF", "PF", "C"];
  const sport = {
    key: "exp", name: "Expansion draft", short: "NBA", league: "NBA", unit: "player", positions: POS.slice(),
    groups: null, groupLabels: {},
    // a starter can play one spot either side of his own, the way the expansion game lets him (it costs a little there)
    slots: { PG: ["PG", "SG"], SG: ["SG", "PG", "SF"], SF: ["SF", "SG", "PF"], PF: ["PF", "SF", "C"], C: ["C", "PF"], BN: "*" },
    lineup: POS.slice(), bench: 9, posMax: {}, late: [],
    scorings: { rating: { label: "2027-28 rating", type: "points" } }, columns: [], cols: null,
    colors: { PG: "#3B82F6", SG: "#06B6D4", SF: "#22C55E", PF: "#F59E0B", C: "#EF4444" },
    data: { season: "2027-28", source: "The 31st Franchise", lines: {}, teams: Object.assign({}, TEAMS) }, empty: "No players", hasAge: true,
  };

  /* ---------- setup ---------- */
  let st = null;            // { mode, human, shield, seed, passes: [offer ids], D (Draft Lab's draft) }
  let X = null;             // the expansion game's draft
  let players = null, room = null;
  const codesOf = (s) => (s.mode === "solo" ? ["SEA", "LV"] : ["SEA", "LV"]);
  const CODES = ["SEA", "LV"];
  const codeOf = (team) => CODES[typeof team === "object" ? team.id : team];
  const meIdx = () => CODES.indexOf(st.human);

  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* private mode */ } }
  function load() { try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); return v && v.D && v.D.kind === "fk-draft" ? v : null; } catch (e) { return null; } }

  // The expansion game's draft for these settings, with the pass deals you took replayed
  function buildX() {
    const x = newDraft(st.mode, st.human, mulberry32(st.seed), { shield: st.shield });
    // the computer GM takes pass deals the way it does in the expansion game: unless it's one of its top targets
    x.codes.forEach((c) => {
      if (x.teams[c].human) return;
      const pay = payrollOf(x, c), list = draftable(x, c);
      const top3 = new Set(list.map((p) => ({ p, s: aiScore(x.teams[c], p, pay, 0) })).sort((a, b) => b.s - a.s).slice(0, 3).map((o) => o.p.key));
      (x.offers || []).filter((o) => o.for === c && o.kind === "handsoff" && o.status === "open" && !top3.has(o.key)).forEach((o) => acceptOffer(x, c, o.id));
    });
    (st.passes || []).forEach((id) => acceptOffer(x, st.human, id));
    return x;
  }
  // The players the room shows: everyone the expansion teams could take, with the cap hit the room's hard cap reads
  function poolFor(x) {
    const list = poolOf(x).map((p) => ({
      id: p.key, n: p.n, t: p.t, pos: plays(p).filter((z) => POS.includes(z)).length ? plays(p).filter((z) => POS.includes(z)) : ["SF"], age: p.age,
      sal: Math.round(p.s * 1e6), v: ovr(p), vor: Math.max(0, rating(p) + 3), $: 0, ovr: ovr(p), tier: p.tier,
    }));
    list.sort((a, b) => b.v - a.v);
    list.forEach((p, i) => { p.rank = i + 1; });
    return list;
  }

  function create(opts) {
    st = { mode: opts.mode, human: opts.human, shield: opts.shield, seed: (Math.random() * 2 ** 31) | 0, passes: [] };
    X = buildX();
    players = poolFor(X);
    const first = CODES.indexOf(X.first), order = [first, 1 - first];
    st.D = F.create({
      sport, name: "2027 expansion draft", type: "linear", rounds: PICKS, lineup: POS.slice(), bench: 9, clock: opts.clock, botDelay: 900,
      teams: [{ name: "Seattle SuperSonics", abbr: "SEA", owner: st.human === "SEA" ? "You" : null, auto: st.human !== "SEA" }, { name: "Las Vegas Outlaws", abbr: "LV", owner: st.human === "LV" ? "You" : null, auto: st.human !== "LV" }],
      order, sit: st.mode === "solo" ? [1] : undefined, trades: false, hardCap: { line: Math.round(EXP_CAP * 1e6), min: 1500000, year: 2027 }, seed: st.seed, now: now(),
    });
    F.start(st.D, now(), F.context(st.D, players, sport, hooks));
    save();
  }

  /* ---------- the expansion rules inside the room ---------- */
  const hooks = {
    // legal only if the expansion game says so: exposed, one per NBA team, under the cap with room for the rest
    check(D, team, p) {
      const code = codeOf(team), xp = PBYKEY.get(p.id);
      if (!X || !xp) return { ok: false, why: "Not in the expansion pool" };
      const a = canDraft(X, code, xp);
      return a.ok ? { ok: true } : { ok: false, why: a.why };
    },
    // a computer GM wants who the expansion game's GM wants, and a salary dump's picks make its player worth more
    worth(D, team, p) {
      const code = codeOf(team), xp = PBYKEY.get(p.id), t = X && X.teams[code];
      if (!xp || !t) return -1e9;
      let s = aiScore(t, xp, payrollOf(X, code), 0);
      const deal = (X.offers || []).find((o) => o.for === code && o.kind === "dump" && o.status === "open" && o.key === p.id);
      if (deal) s += 0.5 * deal.picks.reduce((a, x) => a + x.value, 0);
      return s + (F.hash01(`${D.seed}:${team.id}:${p.id}`) - 0.5) * 0.3;
    },
  };

  // Play the room's picks into the expansion game's draft (and rebuild it after an undo)
  function sync() {
    const made = F.made(st.D).filter((x) => x.pid).sort((a, b) => a.n - b.n);
    if (made.length < X.log.length) { X = buildX(); }
    for (let i = X.log.length; i < made.length; i++) {
      const pk = made[i], code = CODES[pk.team], p = PBYKEY.get(pk.pid);
      if (!p) continue;
      const deal = (X.offers || []).find((o) => o.for === code && o.kind === "dump" && o.status === "open" && o.key === p.key);
      if (deal && onClock(X) === code && acceptOffer(X, code, deal.id)) continue;
      makePick(X, code, p, {});
    }
  }

  /* ---------- the side deals: offers from the 30 NBA teams, in their own window ---------- */
  const lastName = (n) => { const w = n.split(" "); let l = w[w.length - 1]; if (/^(Jr\.|Sr\.|II|III|IV)$/.test(l) && w.length > 1) l = w[w.length - 2]; return l; };
  const nick = (c) => (TEAMS[c] ? TEAMS[c].split(" ").pop() : c);
  function openOffers() {
    const c = st.human, list = (X.offers || []).filter((o) => o.for === c), mine = onClock(X) === c && F.onClock(st.D, now()) && F.onClock(st.D, now()).team === meIdx();
    const kind = (o) => (o.kind === "dump" ? (o.steer ? 1 : 0) : 2), heads = ["Salary dumps: they pay you to take him", "Take him instead: they steer you away from a better player", "Pass deals: they pay you to leave him alone"];
    const order = { open: 0, accepted: 1, declined: 2, expired: 3 };
    list.sort((a, b) => kind(a) - kind(b) || order[a.status] - order[b.status]);
    let last = -1;
    const rows = list.map((o) => {
      const p = PBYKEY.get(o.key), k = kind(o), head = k !== last ? `<h3 class="xo-h">${heads[k]}</h3>` : ""; last = k;
      const prize = o.protects ? PBYKEY.get(o.protects) : null, get = o.picks.map(pickLabel).join(" + ");
      const title = o.kind === "handsoff" ? `Pass on ${p.n}` : o.steer && prize ? `Take ${p.n} instead of ${prize.n}` : `Take ${p.n}'s contract`;
      const why = o.kind === "handsoff" ? `Worth about ${money(Math.max(0, surplus(p)))} more than he's paid, so the ${nick(p.t)} want him back. Passing costs you nothing but the chance to draft him.`
        : `Owed ${money([p.s, p.s28, p.s29].filter((v) => v != null).reduce((a, v) => a + v, 0))}, about ${money(o.dead || 0)} more than he's worth.${o.steer && prize ? ` Drafting anyone from the ${nick(p.t)} uses up their one loss, so ${lastName(prize.n)} stays put.` : ""}`;
      const can = o.kind === "dump" ? mine && canDraft(X, c, p).ok : true;
      const act = o.status !== "open" ? `<span class="xo-st">${o.status === "accepted" ? "Accepted" : o.status === "declined" ? "Declined" : "Off the table"}</span>`
        : `<div class="xo-act"><button class="btn sm go" type="button" data-xacc="${esc(o.id)}" ${can ? "" : "disabled"}>${o.kind === "dump" ? "Draft him and take the picks" : "Accept and pass"}</button><button class="btn sm" type="button" data-xdec="${esc(o.id)}">Decline</button></div>${o.kind === "dump" && !mine ? `<small class="ps">Uses your pick: take it when you're on the clock.</small>` : ""}`;
      return `${head}<div class="xo ${o.status}"><div class="xo-t"><span class="xo-tm">${esc(o.nba)}</span><b>${esc(title)}</b></div><small class="ps">${esc(TEAMS[p.t])} · ${esc(posLabel(p))} · ${p.age} · ${ovr(p)} rating · ${money(p.s)}</small><p>${esc(why)}</p><p class="xo-get">You get: <b>${esc(get)}</b></p>${act}</div>`;
    }).join("");
    const sh = (X.shields || []).filter((x) => x.to === c);
    U.dialog(`<h2 class="disp">Trade offers</h2><p class="ps">The 30 NBA teams call with deals. Salary dumps use your pick on their player; pass deals cost you nothing but him.</p>${sh.length ? `<p class="xo-sh"><b>${sh.length} team${sh.length > 1 ? "s" : ""} shielded their roster</b> and sent you three seconds each: ${sh.map((x) => esc(nick(x.nba))).join(", ")}.</p>` : ""}${rows || `<p class="ps">No offers.</p>`}`, null, { wide: true });
    const D = $("#fk-dlg");
    D.onclick = (e) => {
      const a = e.target.closest("[data-xacc]"), d = e.target.closest("[data-xdec]");
      if (d) { declineOffer(X, c, d.dataset.xdec); openOffers(); return; }
      if (!a) return;
      const o = X.offers.find((z) => z.id === a.dataset.xacc); if (!o) return;
      if (o.kind === "handsoff") { if (acceptOffer(X, c, o.id)) { st.passes.push(o.id); save(); U.toast(`Deal: you'll pass on ${PBYKEY.get(o.key).n}.`); } room.refresh(); openOffers(); return; }
      // a dump uses your pick: make it in the room, and sync takes the deal
      const r = F.pick(st.D, room.ctx, meIdx(), o.key, now());
      if (r && r.ok === false) { U.toast(r.why, true); return; }
      sync(); save(); D.close(); room.refresh(); U.toast(`${PBYKEY.get(o.key).n} is yours, and so are the picks.`);
    };
  }
  function openPicks() {
    const a = (X.teams[st.human].assets || []).slice().sort((x, y) => x.year - y.year || x.round - y.round);
    U.dialog(`<h2 class="disp">Picks you own</h2>${a.length ? `<ul class="xo-picks">${a.map((x) => `<li>${esc(pickLabel(x))}${x.shield ? ` <span class="ps">(shield)</span>` : ""}</li>`).join("")}</ul>` : `<p class="ps">None yet. Salary dumps and pass deals pay in picks, and teams that shield their rosters send three seconds.</p>`}<p class="ps">They carry into Dynasty Mode.</p>`, null, {});
  }

  /* ---------- the room ---------- */
  function mount() {
    document.body.classList.add("fk-room");
    const openN = () => (X.offers || []).filter((o) => o.for === st.human && o.status === "open").length;
    room = U.room({
      el: $("#app"), sport, players, draft: () => st.D, me: () => meIdx(), commish: true, solo: true, value: true, hooks,
      get drive() { return !document.hidden; },
      save: () => { sync(); save(); },
      onChange: () => { sync(); },
      brand: { name: "The 31st Franchise", mark: `<img src="../../assets/ds-mark.svg" alt="">` }, exit: { href: "../", label: "Exit" },
      tools: () => `<button class="btn sm go" type="button" data-x="offers">Trade offers${openN() ? ` (${openN()})` : ""}</button><button class="btn sm" type="button" data-x="picks">Picks you own (${(X.teams[st.human].assets || []).filter((a) => !a.cash).length})</button>`,
      extra: () => `<button class="btn sm go" type="button" data-x="report">See your draft report</button>`,
    });
    room.render();
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-x]"); if (!b) return;
    e.preventDefault();
    if (b.dataset.x === "offers") openOffers();
    if (b.dataset.x === "picks") openPicks();
    if (b.dataset.x === "report") { try { localStorage.setItem("dsolar-exp-report", JSON.stringify({ v: 1, mode: st.mode, human: st.human, seed: st.seed, X })); } catch (err) { /* private mode */ } location.href = "../?report=1"; }
    if (b.dataset.x === "new") { localStorage.removeItem(KEY); location.reload(); }
  }, true);

  /* ---------- the setup screen ---------- */
  function setup() {
    document.body.classList.remove("fk-room");
    $("#app").innerHTML = `<div class="wrap page xs-setup">
      <p class="xs-kick">The 31st Franchise · beta</p><h1 class="disp">The expansion draft</h1>
      <p>The NBA's 30 teams protect their best players. You build an expansion team from what's left: 14 players, one from any team, under a ${money(EXP_CAP)} hard cap, while teams call with salary dumps and pass deals. This beta runs in Draft Lab's draft room.</p>
      <form id="xs-form" class="xs-form">
        <fieldset><legend>Format</legend>
          <label><input type="radio" name="mode" value="solo" checked> Seattle only</label>
          <label><input type="radio" name="mode" value="ai"> Seattle and Las Vegas, you vs. the computer</label></fieldset>
        <fieldset><legend>You run</legend>
          <label><input type="radio" name="human" value="SEA" checked> SuperSonics</label>
          <label><input type="radio" name="human" value="LV"> Outlaws</label></fieldset>
        <fieldset><legend>Protection rules</legend>
          <label><input type="radio" name="shield" value="1" checked> New: teams can shield their roster for three seconds</label>
          <label><input type="radio" name="shield" value="0"> Classic: every team protects 8</label></fieldset>
        <fieldset><legend>Pick clock</legend>
          <label><input type="radio" name="clock" value="0" checked> No clock</label>
          <label><input type="radio" name="clock" value="60"> 60 seconds</label></fieldset>
        <button class="btn go" type="submit">Start the draft</button>
      </form>
      <p class="ps"><a href="../">Back to the current version</a></p></div>`;
    $("#xs-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      create({ mode: f.get("mode"), human: f.get("mode") === "solo" ? "SEA" : f.get("human"), shield: f.get("shield") === "1", clock: +f.get("clock") || 0 });
      mount();
    });
  }

  st = q.get("new") ? null : load();
  if (st) { X = buildX(); players = poolFor(X); sync(); mount(); } else setup();
})();
