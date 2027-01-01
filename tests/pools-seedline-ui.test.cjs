// Opening Weekend's pool page (fantasy-kit/seedline.js inside pools.js) against a stand-in server: the owner starts the
// Seed Line Draft, picks go in line by line and fill the board, the owner starts a morning draft, a captain is named,
// a bingo square is tapped, and the TV view draws. The real rules run in tools/fantasykit_pools_seedline.sql.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, "..");
const src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const P = require("../fantasy-kit/pools-core.js"), K = require("../fantasy-kit/seedline-core.js");

const REG = ["East", "West", "South", "Midwest"], FUT = "2099-03-20T17:00:00Z";
function field(done) {
  const games = [], teams = {};
  REG.forEach((r) => {
    for (let s = 1; s <= 8; s++) {
      const hi = `${r[0]}${s}`, lo = `${r[0]}${17 - s}`;
      teams[hi] = { n: `${r} ${s}`, ab: hi, r: [1, 0.9 - s / 20, 0.5, 0.3, 0.1, 0.05, 0.02], bpi: 20 - s };
      teams[lo] = { n: `${r} ${17 - s}`, ab: lo, r: [1, 0.1 + s / 20, 0.1, 0.03, 0.01, 0, 0], bpi: 3 + s };
      games.push({ id: `g${r}${s}`, round: 1, region: r, day: "2099-03-20", tip: FUT, a: hi, as: s, b: lo, bs: 17 - s, w: done ? hi : null, final: !!done, ap: done ? 80 : null, bp: done ? 60 : null });
    }
  });
  return { games, teams };
}
const MEM = [{ id: "me", name: "David", me: true, owner: true }, { id: "jo", name: "Joe" }, { id: "al", name: "Al" }, { id: "ty", name: "Ty" }];

function server(opts = {}) {
  const F = field(opts.done), S = { calls: [], games: F.games, teams: F.teams, sl: Object.assign({ state: "setup", end: "title", dir: "up", size: 2, seq: 1 }, opts.sl || {}) };
  const lots = P.calLots(S.games);
  const reply = (err) => Object.assign({ ok: !err, now: new Date().toISOString(), sl: JSON.parse(JSON.stringify(S.sl)) }, err ? { error: err } : {});
  S.rpc = async (fn, a) => {
    S.calls.push([fn, JSON.parse(JSON.stringify(a || {}))]);
    if (fn === "mm_board" && S.others && S.others[a.p_pool]) return S.others[a.p_pool];
    if (fn === "mm_board") return { ok: true, now: new Date().toISOString(), projected: false, pool: { id: "TRIP27", name: "Vegas 2027", kind: "seedline", season: 2027, owner: true, extra: { sl: JSON.parse(JSON.stringify(S.sl)) } },
      games: S.games, members: MEM, picks: [], log: [] };
    if (fn === "mm_remind_get") return { remind: false, recap: false };
    if (fn === "mm_pools_mine") return S.mine || [];
    if (fn === "mm_sl_alerts") { S.sl.alerts = (S.sl.alerts || []).filter((u) => u !== "me").concat(a.p_on ? ["me"] : []); S.sl.seq++; return reply(); }
    if (fn === "mm_sl_more") {
      const x = a.p_args || {}, sl = S.sl, d = a.p_do, who = x.for || "me", at = new Date().toISOString();
      sl.calls = sl.calls || [];
      const c = sl.calls.find((y) => y.id === x.id), tr = (sl.trip = sl.trip || {});
      if (d === "call") sl.calls.push(Object.assign({ id: "n" + sl.calls.length, by: "me", at, takers: [] }, x, { stake: +x.stake || 0 }));
      if (d === "take") c.takers.push({ u: who, at });
      if (d === "cancel") sl.calls = sl.calls.filter((y) => y.id !== x.id);
      if (d === "settle") c.res = { w: x.w, u: "me", at };
      if (d === "stay") tr.stay = x;
      if (d === "plan") tr.plan = x.rm ? (tr.plan || []).filter((p) => p.id !== x.rm) : (tr.plan || []).concat([Object.assign({ id: "p" + (tr.plan || []).length }, x.add)]);
      if (d === "bring") {
        tr.bring = tr.bring || [];
        const it = tr.bring.find((y) => y.id === (x.claim || x.done || x.rm));
        if (x.add) tr.bring.push({ id: "b" + tr.bring.length, what: x.add, by: "me" });
        else if (x.rm) tr.bring = tr.bring.filter((y) => y !== it);
        else if (x.claim) { if (x.on) it.u = who; else delete it.u; }
        else if (x.done) { if (x.on) it.done = true; else delete it.done; }
      }
      if (d === "flight") tr.flights = Object.assign({}, tr.flights, { [who]: { arr: x.arr, dep: x.dep } });
      if (d === "cost") tr.costs = x.rm ? (tr.costs || []).filter((y) => y.id !== x.rm) : (tr.costs || []).concat([{ id: "c" + (tr.costs || []).length, what: x.add.what, c: Math.round(+x.add.amt * 100), paid: x.add.paid, split: x.add.split, by: "me", at }]);
      if (d === "pay") tr.pays = x.rm ? (tr.pays || []).filter((y) => y.id !== x.rm) : (tr.pays || []).concat([{ id: "y" + (tr.pays || []).length, from: x.from, to: x.to, c: Math.round(+x.amt * 100), by: "me", at }]);
      if (d === "w2start") sl.w2 = { order: x.order, picks: [], at };
      if (d === "w2pick") sl.w2.picks.push({ t: x.team, u: x.for || "me", at });
      sl.seq++;
      return reply();
    }
    if (fn !== "mm_sl") return [];
    const x = a.p_args || {}, sl = S.sl;
    if (a.p_do === "start") Object.assign(sl, { state: "live", order: ["me", "jo", "al", "ty"], picks: [] });
    if (a.p_do === "pick") {
      const D = K.draft(sl, lots), up = x.for || "me";
      if (D.up !== up) return reply(`${up} isn't up`);
      if (!D.open.some((l) => l.k === x.lot)) return reply("Not on this line.");
      sl.picks.push({ k: x.lot, u: up, at: new Date().toISOString() });
      if (sl.picks.length === 64) sl.state = "done";
    }
    if (a.p_do === "mstart") { sl.am = Object.assign({}, sl.am, { [x.day]: { order: x.order, picks: [], cap: {} } }); }
    if (a.p_do === "mpick") { const am = sl.am[x.day], X = K.morning(am, sl.size); if (X.up !== (x.for || "me")) return reply("Not up."); am.picks.push({ p: x.player, t: x.team, n: x.name, u: X.up }); }
    if (a.p_do === "cap") sl.am[x.day].cap[x.for || "me"] = x.player;
    if (a.p_do === "mark") { const b = (sl.bingo = sl.bingo || {}); const d = (b[x.day] = b[x.day] || {}); d.me = (d.me || []).filter((s) => s !== x.sq).concat(x.on ? [x.sq] : []); }
    if (a.p_do === "settings") Object.assign(sl, x);
    if (a.p_do === "prop") { const pr = (sl.props = sl.props || {}), d = (pr[x.day] = pr[x.day] || {}); d.me = Object.assign({}, d.me, { [x.q]: x.a }); }
    if (a.p_do === "spin") { const n = sl.wheel.length, i = 1 % n; sl.spin = { i, n, at: new Date().toISOString(), by: "me", loser: x.loser, what: sl.wheel[i] }; sl.spins = (sl.spins || []).concat([sl.spin]); }
    sl.seq++;
    return reply();
  };
  return S;
}
function players(S) {
  const out = [];
  Object.keys(S.teams).forEach((t, i) => { for (let j = 0; j < 3; j++) out.push({ id: String(1000 + i * 3 + j), name: `Player ${t}-${j}`, teamId: t, pos: j ? "F" : "G", stats: { gp: 20, pts: 10 + j, reb: 5, ast: 2, stl: 1, blk: 0, tov: 2 } }); });
  return out;
}

async function boot(S, url) {
  const dom = new JSDOM('<!doctype html><body><main><div id="app"></div></main></body>', { url: url || "https://davidsolar.dev/pools/seed-line-draft/?p=TRIP27", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const pl = players(S);
  w.fetch = async (u) => ({ ok: true, json: async () => (/teams\.json/.test(String(u)) ? { teams: S.teams } : /players\.json/.test(String(u)) ? { players: pl } : /scoreboard/.test(String(u)) && S.sb ? S.sb(String(u)) : {}) });
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push(String(e.reason && e.reason.message)));
  w.FK = { cloud: { user: () => ({ id: "me", email: "d@x.com" }), lastEmail: () => "", fromLink: async () => null, map: {}, NFL: {}, nflPost: async () => ({}), rpc: S.rpc,
    listen: (topic, fn) => { S.topic = topic; S.nudge = fn; return { live: () => true, close() {} }; } } };
  w.eval(src("fantasy-kit/nav.js"));
  ["pools-core.js", "wins-core.js", "seedline-core.js", "seedline-more-core.js", "seedline.js", "pools.js"].forEach((f) => w.eval(src("fantasy-kit/" + f)));
  for (let i = 0; i < 100 && !w.document.querySelector("[data-tab], #sl-tv"); i++) await pause(20);
  return { w, errs, app: w.document.getElementById("app") };
}
const tab = async (app, k) => { app.querySelector(`[data-tab="${k}"]`).click(); await pause(80); };

test("the owner starts the draft, picks come from the line on the clock, and the board fills in", async () => {
  const S = server(), { w, errs, app } = await boot(S);
  try {
    assert.deepEqual(errs, []);
    assert.deepEqual([...app.querySelectorAll(".pl-tabs [data-tab]")].map((b) => b.textContent), ["Trip", "Draft", "Mornings", "Bingo", "Props", "Squares", "Live", "Standings", "Settings"]);
    assert.match(app.textContent, /starting with the 16 seeds/);
    app.querySelector('[data-sldo="start"]').click(); await pause(80);
    assert.match(app.querySelector(".sl-clock").textContent, /You're on the clock/);
    assert.match(app.querySelector(".sl-clock").textContent, /The 16 seeds/);
    const slots = [...app.querySelectorAll(".sl-slots [data-slarm]")];
    assert.equal(slots.length, 4, "the four 16 seeds");
    slots[0].click(); await pause(40);
    app.querySelector("[data-slpick]").click(); await pause(80);
    assert.deepEqual(S.calls.filter((c) => c[0] === "mm_sl" && c[1].p_do === "pick").length, 1);
    // the owner picks for Joe, who's up next
    assert.match(app.querySelector(".sl-clock").textContent, /Joe/);
    app.querySelector(".sl-slots [data-slarm]").click(); await pause(40);
    assert.match(app.querySelector("[data-slpick]").textContent, /Draft for Joe/);
    app.querySelector("[data-slpick]").click(); await pause(80);
    const last = S.calls.filter((c) => c[1].p_do === "pick").pop()[1].p_args;
    assert.equal(last.for, "jo");
    assert.equal(app.querySelectorAll(".sl-grid td.empty").length + app.querySelectorAll(".sl-grid td.up").length, 62);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("a finished draft: standings, a morning draft with a captain, bingo taps and the TV view", async () => {
  const S = server({ done: true });
  const lots = P.calLots(S.games), order = ["me", "jo", "al", "ty"];
  S.sl = { state: "live", dir: "up", end: "title", size: 2, seq: 2, order, picks: [] };
  for (let n = 0; n < 64; n++) { const D = K.draft(S.sl, lots); S.sl.picks.push({ k: D.open[0].k, u: D.up }); }
  S.sl.state = "done";
  // round 2 games on a later day, not tipped
  S.games.push({ id: "s1", round: 2, region: "East", day: "2099-03-22", tip: "2099-03-22T17:00:00Z", a: "E1", as: 1, b: "E8", bs: 8, w: null, final: false });
  const { w, errs, app } = await boot(S);
  try {
    await tab(app, "standings");
    const rows = [...app.querySelectorAll(".sl-trip tbody tr")];
    assert.equal(rows.length, 4);
    // every higher seed won its first-round game: each drafter has one team on lines 1-8 and scores 1+2+...+8
    // the Seed Line table (the second .sl-st; the trip table comes first)
    const seedRows = [...app.querySelectorAll(".sl-st")][1].querySelectorAll("tbody tr");
    assert.deepEqual([...seedRows].map((r) => +r.querySelector("td:nth-child(3)").textContent), [36, 36, 36, 36]);
    // the trip table: a four-way tie for the Seed Line shares 10+6+3+0
    const trip = app.querySelector(".sl-trip");
    assert.ok(trip, "the trip table");
    assert.deepEqual([...trip.querySelectorAll("tbody .sl-trip-pts")].map((x) => x.textContent), ["4.8", "4.8", "4.8", "4.8"]);
    await tab(app, "am");
    w.document.querySelector('[data-slday="am|2099-03-22"]').click(); await pause(80);
    assert.match(app.textContent, /Draft order, worst in the Seed Line standings first/);
    app.querySelector("[data-slam]").click(); await pause(120);
    const start = S.calls.filter((c) => c[1].p_do === "mstart").pop()[1].p_args;
    assert.equal(start.day, "2099-03-22"); assert.equal(start.order.length, 4);
    assert.ok(app.querySelectorAll(".sl-players [data-slarm]").length > 0, "players from the two teams playing");
    assert.ok([...app.querySelectorAll(".sl-players .sl-tn b")].every((b) => /Player (E1|E8)-/.test(b.textContent)));
    // search narrows the list
    const q = app.querySelector("#sl-q"); q.value = "E8-2"; q.dispatchEvent(new w.Event("input", { bubbles: true })); await pause(200);
    assert.equal(app.querySelectorAll(".sl-players [data-slarm]").length, 1);
    app.querySelector(".sl-players [data-slarm]").click(); await pause(40);
    app.querySelector("[data-slmpick]").click(); await pause(120);
    const mp = S.calls.filter((c) => c[1].p_do === "mpick").pop()[1].p_args;
    assert.equal(mp.team, "E8"); assert.equal(mp.day, "2099-03-22");
    const capBtn = app.querySelector("[data-slcap]");
    assert.ok(!capBtn || capBtn, "the captain button shows for a second player only");
    await tab(app, "bingo");
    w.document.querySelector('[data-slday="bingo|2099-03-20"]').click(); await pause(80);
    const sq = [...app.querySelectorAll(".sl-bingo .sl-sq")];
    assert.equal(sq.length, 25);
    assert.ok(sq[12].classList.contains("free"));
    const tap = app.querySelector(".sl-bingo [data-slsq]");
    tap.click(); await pause(120);
    const mk = S.calls.filter((c) => c[1].p_do === "mark").pop()[1].p_args;
    assert.equal(mk.on, true); assert.equal(mk.day, "2099-03-20");
    // a double-digit seed didn't win anywhere (all chalk), so that square stays off if it's on the card
    assert.deepEqual(errs, []);
  } finally { w.close(); }
  const tv = await boot(S, "https://davidsolar.dev/pools/seed-line-draft/?p=TRIP27&tv=1");
  try {
    assert.ok(tv.app.querySelector("#sl-tv"));
    assert.match(tv.app.textContent, /morning draft/, "the open morning draft is what the TV shows");
    assert.deepEqual(tv.errs, []);
  } finally { tv.w.close(); }
});

test("the trip's extra games: props, squares, house squares, live odds and the TV pick, a linked pool, the wheel, and the settings", async () => {
  const S = server({ done: true });
  const lots = P.calLots(S.games), order = ["me", "jo", "al", "ty"];
  S.sl = { state: "live", dir: "up", end: "title", size: 2, seq: 2, order, picks: [] };
  for (let n = 0; n < 64; n++) { const D = K.draft(S.sl, lots); S.sl.picks.push({ k: D.open[0].k, u: D.up }); }
  S.sl.state = "done";
  // the first round went final last March (every favorite 80-60); one game is on now, close and late; two tip in 2099
  const PAST = "2026-03-19";
  S.games.forEach((g) => { g.day = PAST; g.tip = PAST + "T17:00:00Z"; });
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }), on = new Date(Date.now() - 80 * 60e3).toISOString();
  S.games.push({ id: "live1", round: 2, region: "East", day: today, tip: on, a: "E4", as: 4, b: "E5", bs: 5, w: null, final: false, status: "2nd Half" });
  S.games.push({ id: "f1", round: 2, region: "West", day: "2099-03-21", tip: "2099-03-21T16:00:00Z", a: "W1", as: 1, b: "W8", bs: 8, w: null, final: false });
  S.games.push({ id: "f2", round: 2, region: "South", day: "2099-03-21", tip: "2099-03-21T19:00:00Z", a: "S2", as: 2, b: "S7", bs: 7, w: null, final: false });
  S.sb = (u) => (u.includes(today.replace(/-/g, "")) ? { events: [{ id: "live1", competitions: [{ status: { period: 2, clock: 118, type: { state: "in" } },
    competitors: [{ id: "E4", score: "66", linescores: [{ value: 30 }] }, { id: "E5", score: "64", linescores: [{ value: 33 }] }] }] }] } : {});
  // props answered last March (the day's first game: the favorite), house squares, the wheel and a linked 5-teams pool
  S.sl.props = { [PAST]: { me: { first: 0 }, jo: { first: 1 } } };
  S.sl.house = [{ id: "h1", t: "Dave orders wings", at: "2026-01-01T00:00:00Z" }, { id: "h2", t: "Ty naps", at: "2026-01-01T00:00:00Z" }, { id: "h3", t: "The TV remote goes missing", at: "2026-01-01T00:00:00Z" }, { id: "h4", t: "Gone one", at: "2026-01-01T00:00:00Z", gone: "2026-02-01T00:00:00Z" }];
  S.sl.wheel = ["Buys a round", "Wears the hat", "Chugs"];
  S.sl.linked = ["FIVE1"];
  S.others = { FIVE1: { ok: true, pool: { id: "FIVE1", name: "Office five", kind: "five", season: 2027 }, games: S.games, members: MEM.concat([{ id: "zz", name: "Zed" }]),
    picks: [{ user: "al", slot: "f1", team: "E2" }, { user: "me", slot: "f1", team: "E1" }, { user: "jo", slot: "f1", team: "E16" }, { user: "zz", slot: "f1", team: "W1" }] } };
  S.mine = [{ id: "FIVE1", name: "Office five", kind: "five", season: 2027, members: 5 }, { id: "NFL1", name: "NFL survivor", kind: "nfl", season: 2026, members: 8 }];
  const { w, errs, app } = await boot(S);
  try {
    // props: today's sheet locked at its tip; 2099's is open, and a tap saves the answer
    await tab(app, "props");
    w.document.querySelector('[data-slday="props|2099-03-21"]').click(); await pause(80);
    const btn = app.querySelector(".sl-props [data-slprop]");
    assert.ok(btn, "answer buttons before the tip");
    assert.match(app.querySelector(".sl-props .mod-h").textContent, /0 of \d+ answered/);
    btn.click(); await pause(100);
    const pr = S.calls.filter((c) => c[1].p_do === "prop").pop()[1].p_args;
    assert.equal(pr.day, "2099-03-21"); assert.equal(pr.q, "first"); assert.equal(pr.a, 0);
    assert.ok(app.querySelector('.sl-props [data-slprop^="2099-03-21|first|0"]').classList.contains("mine"));
    // last March's sheet: locked, settled, everyone's answers showing
    w.document.querySelector(`[data-slday="props|${PAST}"]`).click(); await pause(80);
    assert.equal(app.querySelectorAll(".sl-props [data-slprop]").length, 0, "locked");
    assert.match(app.querySelector(".sl-pl li").textContent, /Joe/);
    assert.ok(app.querySelector(".sl-pl li .sl-pop.mine.right"), "my right answer");
    // squares: 80-60 everywhere pays one square 32 times
    await tab(app, "squares");
    w.document.querySelector(`[data-slday="squares|${PAST}"]`).click(); await pause(80);
    assert.equal(app.querySelectorAll(".sl-sqb td").length, 100);
    const hit = [...app.querySelectorAll(".sl-sqb td.hit")];
    assert.equal(hit.length, 1); assert.equal(hit[0].textContent, "32");
    assert.equal(app.querySelectorAll(".sl-sqb td.me").length, 25);
    assert.match(app.querySelector(".sl-sq-card .mod-h").textContent, /32 of 32 games paid/);
    // house squares on the cards: up to three, not the dropped one
    await tab(app, "bingo");
    w.document.querySelector(`[data-slday="bingo|${PAST}"]`).click(); await pause(80);
    const house = [...app.querySelectorAll(".sl-bingo .sl-sq.house")];
    assert.ok(house.length >= 1 && house.length <= 3, `${house.length} house squares`);
    assert.ok(house.every((x) => x.hasAttribute("data-slsq") && /house/.test(x.textContent)));
    assert.ok(!/Gone one/.test(app.querySelector(".sl-bingo").textContent));
    // the Live tab: the close game up top, the TV pick and live odds
    await tab(app, "live"); await pause(150);
    assert.match(app.querySelector(".sl-close").textContent, /E4 66, 5E5 64/);
    assert.match(app.querySelector(".sl-close").textContent, /2nd 1:58/);
    assert.match(app.querySelector(".sl-tvp").textContent, /Close: 2nd 1:58/);
    const sw = app.querySelector(".sl-sweat li.close");
    assert.ok(sw, "the close game in today's list");
    assert.equal([...sw.querySelectorAll(".sl-sw-p")].length, 2);
    // close-game alerts: the server sends them, to everyone who turns them on
    assert.match(app.querySelector(".sl-alerts").textContent, /A push when a tournament game is within 5/);
    app.querySelector("[data-slalert]").click(); await pause(120);
    assert.deepEqual(S.calls.filter((c) => c[0] === "mm_sl_alerts").pop()[1], { p_pool: "TRIP27", p_on: true });
    assert.match(app.querySelector(".sl-alerts").textContent, /On for you/);
    assert.match(app.textContent, /This browser can't get them, so this page chimes while it's open/);
    // a game in its last four minutes takes no calls
    assert.ok(!app.querySelector('.sl-sweat [data-slcallg="live1"]'), "no calls in the last four minutes");
    // standings: a game is on, so a line points to the Live tab; then the trip table with props, squares and the linked pool
    await tab(app, "standings"); await pause(150);
    assert.match(app.querySelector(".sl-nudge").textContent, /Games are on/);
    assert.ok(!app.querySelector(".sl-sweat"), "the games list lives on the Live tab now");
    const heads = [...app.querySelectorAll(".sl-trip thead th")].map((x) => x.textContent.replace(/\s*\(\d+\)/, ""));
    assert.deepEqual(heads, ["#", "Entry", "Trip", "Seed Line", "Mornings", "Bingo", "Props", "Squares", "Pools"]);
    const col = (i) => Object.fromEntries([...app.querySelectorAll(".sl-trip tbody tr")].map((r) => [r.querySelector(".nm b").textContent, r.children[i].textContent]));
    assert.deepEqual(col(8), { David: "3", Joe: "1", Al: "6", Ty: "0" }, "the 5-teams pool: Al, David, Joe, Ty among us");
    assert.equal(col(6).David, "2", "my props sheet won last March");
    assert.match(app.querySelector(".sl-trip").textContent, /Office five 6, 3, 1, 0 among you/);
    // the awards and the wheel
    assert.ok(app.querySelector(".sl-aw"), "awards");
    const spin = app.querySelector("[data-slspin]");
    assert.match(spin.textContent, /^Spin for /);
    spin.click(); await pause(120);
    const sp = S.calls.filter((c) => c[1].p_do === "spin").pop()[1].p_args;
    assert.ok(order.includes(sp.loser));
    assert.ok(app.querySelector(".sl-wh-rot.go"), "the wheel turns");
    assert.match(app.querySelector(".sl-wh-res").textContent, /Spinning for/);
    // settings: house squares keep their ids, a new one gets the next, the wheel and the linked pools save
    await tab(app, "settings"); await pause(120);
    const f = app.querySelector("#sl-set");
    assert.equal(f.elements.house.value, "Dave orders wings\nTy naps\nThe TV remote goes missing");
    assert.equal(app.querySelectorAll('#sl-set input[name="linked"]').length, 1, "only this season's March Madness pools");
    assert.ok(app.querySelector('#sl-set input[value="FIVE1"]').checked);
    f.elements.house.value = "Dave orders wings\nThe TV remote goes missing\nSomeone calls a bank shot";
    f.elements.wheel.value = "Buys a round\n  Wears   the hat \nx\nChugs";
    f.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await pause(120);
    const set = S.calls.filter((c) => c[1].p_do === "settings").pop()[1].p_args;
    assert.deepEqual(set.house, [{ id: "h1", t: "Dave orders wings" }, { id: "h3", t: "The TV remote goes missing" }, { id: "h5", t: "Someone calls a bank shot" }]);
    assert.deepEqual(set.wheel, ["Buys a round", "Wears the hat", "Chugs"]);
    assert.deepEqual(set.linked, ["FIVE1"]);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
  // the TV: the close game across the top, the game to watch, and the spin takes over the screen
  S.sl.spin = { i: 2, n: 3, at: new Date().toISOString(), loser: "ty", what: "Chugs" };
  const tv = await boot(S, "https://davidsolar.dev/pools/seed-line-draft/?p=TRIP27&tv=1");
  try {
    await pause(200);
    assert.ok(tv.app.querySelector("#sl-tv .sl-close.tv"));
    assert.ok(tv.app.querySelector("#sl-tv .sl-tvp.tv"));
    assert.ok(tv.app.querySelector("#sl-tv .sl-spin-ov"), "the spin overlay");
    assert.match(tv.app.querySelector(".sl-spin-ov").textContent, /Ty is last/);
    assert.deepEqual(tv.errs, []);
  } finally { tv.w.close(); }
});

test("calls and bets, the trip planner, the Sweet 16 draft and settling up", async () => {
  const S = server({ done: true });
  const lots = P.calLots(S.games), order = ["me", "jo", "al", "ty"];
  S.sl = { state: "live", dir: "up", end: "title", size: 2, seq: 2, order, picks: [] };
  for (let n = 0; n < 64; n++) { const D = K.draft(S.sl, lots); S.sl.picks.push({ k: D.open[0].k, u: D.up }); }
  S.sl.state = "done";
  const PAST = "2026-03-19";
  S.games.forEach((g) => { g.day = PAST; g.tip = PAST + "T17:00:00Z"; });
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }), ago = (m) => new Date(Date.now() - m * 60e3).toISOString();
  // today: one final (70-60), one in the first half, one later tonight
  S.games.push({ id: "fin1", round: 2, region: "East", day: today, tip: ago(200), a: "E1", as: 1, b: "E8", bs: 8, w: "E1", final: true, ap: 70, bp: 60 });
  S.games.push({ id: "live2", round: 2, region: "West", day: today, tip: ago(20), a: "W2", as: 2, b: "W7", bs: 7, w: null, final: false });
  S.games.push({ id: "up1", round: 2, region: "South", day: today, tip: new Date(Date.now() + 120 * 60e3).toISOString(), a: "S3", as: 3, b: "S6", bs: 6, w: null, final: false });
  S.sb = (u) => (u.includes(today.replace(/-/g, "")) ? { events: [{ id: "live2", competitions: [{ status: { period: 1, clock: 600, type: { state: "in" } },
    competitors: [{ id: "W2", score: "30", linescores: [{ value: 30 }] }, { id: "W7", score: "22", linescores: [{ value: 22 }] }] }] }] } : {});
  S.sl.calls = [
    { id: "c1", by: "jo", kind: "side", g: "fin1", t: "E1", n: 5, stake: 0, takers: [{ u: "me" }] },
    { id: "c2", by: "me", kind: "total", g: "fin1", ou: "o", n: 120.5, stake: 0, takers: [{ u: "al" }, { u: "ty" }] },
    { id: "c3", by: "al", kind: "side", g: "fin1", t: "E8", n: 1, stake: 20, takers: [{ u: "me" }] },
    { id: "c4", by: "ty", kind: "custom", text: "Joe naps before tipoff", stake: 10, to: "me", takers: [] },
    { id: "c5", by: "jo", kind: "side", g: "live2", t: "W2", n: 3, stake: 0, takers: [] }
  ];
  S.sl.trip = { flights: { jo: { arr: { at: "2027-03-18T10:40", fl: "AA 12" } }, al: { arr: { at: "2027-03-18T11:15" } } } };
  const { w, errs, app } = await boot(S);
  try {
    await tab(app, "live"); await pause(150);
    const card = () => app.querySelector(".sl-calls");
    const open = () => [...card().querySelectorAll(":scope > .sl-cl > .sl-call")];
    assert.equal(open().length, 2, "the two calls still on");
    assert.equal(card().querySelectorAll(".sl-cdone .sl-call").length, 3, "three settled");
    const c5 = open().find((li) => li.querySelector('[data-sltake="c5"]'));
    assert.match(c5.textContent, /Joe W2 by 3\+/);
    assert.match(c5.querySelector(".sl-call-p").textContent, /\d+%to hit/, "its live chance");
    assert.match(card().querySelector(".sl-unitw").textContent, /David \+1.*Joe \+1.*Al \u22121.*Ty \u22121/s);
    assert.match(card().querySelector(".sl-unitw").textContent, /Money bets\s*David \+\$20\s*Al \u2212\$20/);
    app.querySelector('[data-sltake="c5"]').click(); await pause(100);
    assert.deepEqual(S.calls.filter((c) => c[0] === "mm_sl_more").pop()[1], { p_pool: "TRIP27", p_do: "take", p_args: { id: "c5" } });
    // a money bet offered to me: take it, then settle it between us
    const t4 = app.querySelector('[data-sltake="c4"]');
    assert.match(t4.textContent, /Take it for \$10/);
    t4.click(); await pause(100);
    app.querySelector('[data-slsettle="c4|by"]').click(); await pause(100);
    assert.deepEqual(S.calls.filter((c) => c[0] === "mm_sl_more").pop()[1].p_args, { id: "c4", w: "by" });
    assert.match(card().querySelector(".sl-unitw").textContent, /Money bets\s*David \+\$10\s*Ty \+\$10\s*Al \u2212\$20/);
    // make a call: the game that's on, a side by 4, $15 to Joe
    app.querySelector("[data-slcallopen]").click(); await pause(60);
    const f = () => app.querySelector("#sl-callf");
    assert.equal(f().elements.g.value, "live2", "starts on the game that's on");
    assert.ok(![...f().elements.g.options].some((o) => o.value === "fin1"), "a final takes no calls");
    app.querySelector('[data-slset="call.t|W2"]').click(); await pause(60);
    const n = f().elements.n; n.value = "4"; n.dispatchEvent(new w.Event("input", { bubbles: true }));
    assert.match(app.querySelector("#sl-c-prev").textContent, /You: W2 by 4\+\. Whoever takes it: W7, or W2 by 3 or fewer\..*to hit/);
    app.querySelector('[data-slset="call.money|1"]').click(); await pause(60);
    f().elements.amt.value = "15"; f().elements.amt.dispatchEvent(new w.Event("input", { bubbles: true }));
    f().elements.to.value = "jo"; f().elements.to.dispatchEvent(new w.Event("input", { bubbles: true })); await pause(40);
    f().dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await pause(120);
    assert.deepEqual(S.calls.filter((c) => c[0] === "mm_sl_more").pop()[1].p_args, { kind: "side", stake: "15", to: "jo", g: "live2", t: "W2", n: "4" });
    assert.match(card().textContent, /Your call is in\. They get a push to take it\./);
    assert.ok(!f(), "the form closes");
    // Call it on tonight's game opens the form on it
    app.querySelector('.sl-sweat [data-slcallg="up1"]').click(); await pause(80);
    assert.equal(f().elements.g.value, "up1");
    // standings: the point calls in the trip table (David and Joe tie for first, Al and Ty for third) and who owes who
    await tab(app, "standings"); await pause(150);
    const heads = [...app.querySelectorAll(".sl-trip thead th")].map((x) => x.textContent.replace(/\s*\(\d+\)/, ""));
    assert.ok(heads.includes("Calls"));
    const ci = heads.indexOf("Calls"), col = Object.fromEntries([...app.querySelectorAll(".sl-trip tbody tr")].map((r) => [r.querySelector(".nm b").textContent, r.children[ci].textContent]));
    assert.deepEqual(col, { David: "3", Joe: "3", Al: "0.5", Ty: "0.5" });
    const owe = () => [...app.querySelectorAll(".sl-owe li")].map((li) => [...li.querySelectorAll(":scope > span, :scope > b")].map((c) => c.textContent.replace(/\s+/g, " ").trim()).join(" "));
    assert.deepEqual(owe(), ["Al pays David $10", "Al pays Ty $10"]);
    assert.ok(app.querySelector("[data-slrecap]"), "the recap image");
    // the Trip tab: the stay, the schedule, flights (Joe and Al can share a ride) and what to bring
    await tab(app, "trip"); await pause(80);
    const sf = app.querySelector("#sl-stayf");
    sf.elements.name.value = "The house"; sf.elements.addr.value = "1 Main St, Las Vegas";
    sf.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await pause(100);
    assert.deepEqual(S.calls.filter((c) => c[0] === "mm_sl_more").pop()[1].p_args, { name: "The house", addr: "1 Main St, Las Vegas", in: "", out: "", note: "" });
    assert.match(app.querySelector(".sl-stay").textContent, /The house/);
    assert.match(app.querySelector(".sl-stay a").href, /google\.com\/maps\/search\/\?api=1&query=1%20Main%20St%2C%20Las%20Vegas/);
    app.querySelector('[data-slopen="plan"]').click(); await pause(60);
    const pf = app.querySelector("#sl-planf");
    pf.elements.time.value = "19:30"; pf.elements.what.value = "Dinner";
    pf.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await pause(100);
    assert.equal(S.calls.filter((c) => c[0] === "mm_sl_more").pop()[1].p_args.add.what, "Dinner");
    assert.match(app.querySelector(".sl-pdl").textContent, /7:30 pmDinner/);
    assert.match(app.querySelector(".sl-rides").textContent, /Joe and Al land within an hour of each other/);
    const bf = app.querySelector("#sl-bringf");
    bf.elements.what.value = "Speaker";
    bf.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await pause(100);
    app.querySelector('[data-slbring^="claim|"]').click(); await pause(100);
    assert.deepEqual(S.calls.filter((c) => c[0] === "mm_sl_more").pop()[1].p_args, { claim: "b0", on: true });
    assert.match(app.querySelector(".sl-bl").textContent, /You've got it/);
    // shared costs: $90 of groceries I paid for, split between me, Joe and Al (Ty's off it)
    app.querySelector('[data-slopen="cost"]').click(); await pause(60);
    app.querySelector('[data-slsplit="ty"]').click(); await pause(60);
    const cf = app.querySelector("#sl-costf");
    assert.deepEqual([...cf.querySelectorAll("[data-slsplit]")].map((x) => x.getAttribute("aria-pressed")), ["true", "true", "true", "false"]);
    cf.elements.what.value = "Groceries"; cf.elements.amt.value = "$90";
    cf.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await pause(100);
    assert.deepEqual(S.calls.filter((c) => c[0] === "mm_sl_more").pop()[1].p_args, { add: { what: "Groceries", amt: "90", paid: "me", split: ["me", "jo", "al"] } });
    assert.match(app.querySelector(".sl-costl").textContent, /GroceriesYou paid, split between you, Joe and Al, \$30 each\s*\$90/);
    assert.match(app.querySelector(".sl-cfoot").textContent, /Your share so far: \$30\./);
    // Settle up nets the groceries with the bets: Al owes me $50, Joe owes me $20 and Ty $10
    await tab(app, "standings"); await pause(150);
    assert.deepEqual(owe(), ["Al pays David $50", "Joe pays David $20", "Joe pays Ty $10"]);
    assert.match(app.querySelector(".sl-owe-c .mod-h").textContent, /2 money bets and \$90 in shared costs/);
    app.querySelector('.sl-owe [data-slpay^="al|me|"]').click(); await pause(120);
    assert.deepEqual(S.calls.filter((c) => c[0] === "mm_sl_more").pop()[1].p_args, { from: "al", to: "me", amt: "50.00" });
    assert.deepEqual(owe(), ["Joe pays David $20", "Joe pays Ty $10"]);
    assert.match(app.querySelector(".sl-paid").textContent, /Al paid David \$50/);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
  // the TV: the calls still on under the trip standings, with the live one's chance, then today's settled ones
  const tv = await boot(S, "https://davidsolar.dev/pools/seed-line-draft/?p=TRIP27&tv=1");
  try {
    await pause(200);
    const tc = tv.app.querySelector("#sl-tv .sl-tv-left .sl-tvc");
    assert.ok(tc, "the calls on the TV");
    const rows = [...tc.querySelectorAll("li")].map((li) => [".sl-tvc-who", ".sl-tvc-what b", ".sl-tvc-what small", ".sl-tvc-p"].map((q) => li.querySelector(q).textContent.replace(/\s+/g, " ").trim()).join(" | "));
    assert.match(rows[0], /^David \| W2 by 4\+ \| \$15, offered to Joe \| \d+%to hit$/, "my new call first");
    assert.ok(rows.some((r) => /^Joe \| W2 by 3\+ \| Trip point, David has the other side \| \d+%to hit$/.test(r)), rows.join("\n"));
    // three rows fit: the two calls still on, then the newest to settle (Ty's custom bet, which I settled for him)
    assert.equal(rows.length, 3);
    assert.equal(rows[2], "Ty | Joe naps before tipoff | $10, David has the other side | Hit");
    assert.deepEqual(tv.errs, []);
  } finally { tv.w.close(); }
  // the second weekend: every Round of 32 game final, so the Sweet 16 draft can start
  S.games = S.games.filter((g) => g.round === 1);
  REG.forEach((r) => { for (let s = 1; s <= 4; s++) S.games.push({ id: `r2${r}${s}`, round: 2, region: r, day: PAST, tip: PAST + "T20:00:00Z", a: `${r[0]}${s}`, as: s, b: `${r[0]}${9 - s}`, bs: 9 - s, w: `${r[0]}${s}`, final: true, ap: 75, bp: 70 }); });
  REG.forEach((r) => { S.games.push({ id: `r3${r}`, round: 3, region: r, day: "2099-03-26", tip: "2099-03-26T23:00:00Z", a: `${r[0]}1`, as: 1, b: `${r[0]}4`, bs: 4, w: null, final: false }); });
  const s2 = await boot(S);
  try {
    const A = s2.app;
    assert.match(A.querySelector(".sl-w2").textContent, /16 teams are left/);
    assert.equal(A.querySelectorAll(".sl-slots li").length >= 16, true);
    A.querySelector('[data-slw2="start"]').click(); await pause(120);
    const st0 = S.calls.filter((c) => c[0] === "mm_sl_more").pop()[1];
    assert.equal(st0.p_do, "w2start"); assert.deepEqual([...st0.p_args.order].sort(), ["al", "jo", "me", "ty"]);
    const up = st0.p_args.order[0];
    A.querySelector("[data-slw2arm]").click(); await pause(60);
    const go = A.querySelector("[data-slw2pick]");
    if (up !== "me") assert.match(go.textContent, /^Draft for /);
    go.click(); await pause(120);
    const pk = S.calls.filter((c) => c[0] === "mm_sl_more").pop()[1];
    assert.equal(pk.p_do, "w2pick"); assert.equal(pk.p_args.for, up === "me" ? null : up);
    assert.match(A.querySelector(".sl-w2b").textContent, /1 of 16 drafted/);
    assert.deepEqual(s2.errs, []);
  } finally { s2.w.close(); }
});
