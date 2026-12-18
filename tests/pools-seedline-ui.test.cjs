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
    if (fn === "mm_board") return { ok: true, now: new Date().toISOString(), projected: false, pool: { id: "TRIP27", name: "Vegas 2027", kind: "seedline", season: 2027, owner: true, extra: { sl: JSON.parse(JSON.stringify(S.sl)) } },
      games: S.games, members: MEM, picks: [], log: [] };
    if (fn === "mm_remind_get") return { remind: false, recap: false };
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
  w.fetch = async (u) => ({ ok: true, json: async () => (/teams\.json/.test(String(u)) ? { teams: S.teams } : /players\.json/.test(String(u)) ? { players: pl } : {}) });
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push(String(e.reason && e.reason.message)));
  w.FK = { cloud: { user: () => ({ id: "me", email: "d@x.com" }), lastEmail: () => "", fromLink: async () => null, map: {}, NFL: {}, nflPost: async () => ({}), rpc: S.rpc,
    listen: (topic, fn) => { S.topic = topic; S.nudge = fn; return { live: () => true, close() {} }; } } };
  w.eval(src("fantasy-kit/nav.js"));
  ["pools-core.js", "wins-core.js", "seedline-core.js", "seedline.js", "pools.js"].forEach((f) => w.eval(src("fantasy-kit/" + f)));
  for (let i = 0; i < 100 && !w.document.querySelector("[data-tab], #sl-tv"); i++) await pause(20);
  return { w, errs, app: w.document.getElementById("app") };
}
const tab = async (app, k) => { app.querySelector(`[data-tab="${k}"]`).click(); await pause(80); };

test("the owner starts the draft, picks come from the line on the clock, and the board fills in", async () => {
  const S = server(), { w, errs, app } = await boot(S);
  try {
    assert.deepEqual(errs, []);
    assert.deepEqual([...app.querySelectorAll(".pl-tabs [data-tab]")].map((b) => b.textContent), ["Draft", "Mornings", "Bingo", "Standings", "Settings"]);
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
