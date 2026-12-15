// Bracketology (fantasy-kit/pools-core.js bracketology, and its page in fantasy-kit/pools.js): call the field and every
// seed line before the selection show, scored like the Bracket Matrix, 3 for an exact seed, 2 for one line off, 1 for a
// team in the field. Before the show the board's games are the college hub's projection, a preview. The database side
// (ballots private until the show, the lock, the checks on a ballot) runs in tools/fantasykit_pools_bracketology.sql.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, "..");
const src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const P = require("../fantasy-kit/pools-core.js");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// a 64-team bracket, four regions, ids 1rr ss (region 1-4, seed 1-16); `swap` trades two teams' seeds
const REG = ["East", "West", "South", "Midwest"], PAIRS = [[1, 16], [8, 9], [5, 12], [4, 13], [6, 11], [3, 14], [7, 10], [2, 15]];
const tid = (r, s) => String(1000 + r * 100 + s);
function bracket(swap = {}) {
  const seed = (t, s) => (swap[t] != null ? swap[t] : s), games = [];
  REG.forEach((reg, r) => PAIRS.forEach(([x, y], i) => {
    const a = tid(r + 1, x), b = tid(r + 1, y);
    games.push({ id: `${reg}${i}`, round: 1, region: reg, day: "2027-03-19", tip: "2027-03-19T16:00:00Z", a, b, as: seed(a, x), bs: seed(b, y), final: false });
  }));
  return games;
}
const teams = {}; REG.forEach((reg, r) => { for (let s = 1; s <= 16; s++) teams[tid(r + 1, s)] = { n: `${reg} ${s}`, conf: "Big Ten", bpi: 30 - s }; });
teams["9001"] = { n: "Bubble U", conf: "A-10", bpi: 9 }; teams["9002"] = { n: "Long Shot", conf: "MAAC", bpi: -5 };
const ballot = (user, o) => Object.keys(o).map((t) => ({ user, slot: `s:${t}`, team: String(o[t]) }));
const board = (o = {}) => Object.assign({ pool: { id: "BKT27", name: "Bracket Matrix", kind: "bracketology", season: 2027, owner: true }, games: bracket(), projected: true,
  bktLock: "2027-03-14T22:00:00Z", members: [{ id: "me", name: "David", me: true, owner: true }, { id: "bea", name: "Bea" }], picks: [] }, o);

test("3 for an exact seed, 2 for a line off, 1 for any line, nothing for a team not in the field", () => {
  const seedOf = { a: 1, b: 5, c: 11 };
  assert.deepEqual(P.bktScore({ a: 1, b: 4, c: 14, d: 8 }, seedOf), { points: 3 + 2 + 1, inField: 3, exact: 1, near: 1, n: 4 });
  assert.equal(P.bktScore({}, seedOf).points, 0);
});

test("the projection is the starting ballot, and scores itself perfect", () => {
  const b = board(), start = P.bktStart(b);
  assert.equal(Object.keys(start).length, 64);
  assert.equal(start[tid(1, 1)], 1); assert.equal(start[tid(4, 16)], 16);
  const s = P.bktScore(start, P.mmField(b).seedOf);
  assert.equal(s.points, 64 * 3);
  assert.deepEqual(P.bktStart(board({ projected: false })), {}, "once the real bracket's in, nothing to start from");
});

test("standings: points, then exact seeds, then teams in, and a member with no ballot sits at the bottom", () => {
  const mine = P.bktStart(board()), hers = Object.assign({}, mine);
  mine[tid(1, 1)] = 2;                           // one line off: -1
  delete hers[tid(1, 16)]; hers["9001"] = 16;    // a bubble miss: -3
  const b = board({ members: board().members.concat([{ id: "cy", name: "Cy" }]), picks: ballot("me", mine).concat(ballot("bea", hers)) });
  const R = P.bracketology(b, Date.parse("2027-03-01T12:00:00Z"));
  assert.equal(R.projected, true); assert.equal(R.locked, false); assert.equal(R.size, 64); assert.equal(R.max, 192);
  assert.deepEqual(R.rows.map((r) => [r.name, r.points, r.place]), [["David", 191, 1], ["Bea", 189, 2], ["Cy", 0, 3]]);
  assert.equal(R.rows[0].near, 1); assert.equal(R.rows[1].inField, 63);
  assert.equal(R.rows[2].seen, false); assert.equal(R.winners, null, "no winner off a projection");
  assert.equal(P.bracketology(b, Date.parse("2027-03-14T22:00:01Z")).locked, true, "the show starts, the ballots lock");
});

test("the real bracket decides it: a projection's 1 seed who drops to a 2 costs the ballots that had him on top", () => {
  const mine = P.bktStart(board()), hers = Object.assign({}, mine); hers[tid(1, 1)] = 2; hers[tid(1, 2)] = 1;
  const real = board({ projected: false, games: bracket({ [tid(1, 1)]: 2, [tid(1, 2)]: 1 }), picks: ballot("me", mine).concat(ballot("bea", hers)) });
  const R = P.bracketology(real, Date.parse("2027-03-15T12:00:00Z"));
  assert.equal(R.real, true); assert.equal(R.done, true);
  assert.deepEqual(R.rows.map((r) => [r.name, r.points]), [["Bea", 192], ["David", 190]]);
  assert.deepEqual(R.winners, ["bea"]);
});

test("the pool knows the game: its name, page, rules and lock", () => {
  assert.match(src("fantasy-kit/pools.js"), /bracketology: "bracketology"/);
  assert.ok(fs.existsSync(path.join(ROOT, "pools/bracketology/index.html")));
  assert.match(src("tools/fantasykit_pools_bracketology.sql"), /2027-03-14 22:00/);
  assert.match(src("supabase/functions/fk-clock/index.ts"), /bracketology: "Bracketology"/);
  assert.match(src("assets/mine.js"), /bracketology: \["Bracketology", "bracketology"\]/);
});

// ---------- the page, against a stand-in server ----------
function server(b) {
  const S = { calls: [], b };
  S.rpc = async (fn, a) => {
    S.calls.push([fn, JSON.parse(JSON.stringify(a || {}))]);
    if (fn === "mm_board") return Object.assign({ ok: true, now: new Date().toISOString(), log: [] }, JSON.parse(JSON.stringify(S.b)));
    if (fn === "mm_remind_get") return { remind: false, recap: false };
    if (fn === "mm_save_bkt") { S.b.picks = S.b.picks.filter((k) => k.user !== "me").concat(ballot("me", a.p_picks)); return { ok: true, saved: Object.keys(a.p_picks).length }; }
    return [];
  };
  return S;
}
async function boot(S, tab) {
  const dom = new JSDOM('<!doctype html><html data-game="bracketology"><body><main><div id="app"></div></main></body></html>', { url: "https://davidsolar.dev/pools/bracketology/?p=BKT27", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.fetch = async (u) => ({ ok: true, json: async () => (/cbb\/data\/teams\.json/.test(String(u)) ? { teams } : {}) });
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push(String(e.reason && e.reason.message)));
  w.FK = { cloud: { user: () => ({ id: "me", email: "d@x.com" }), lastEmail: () => "", fromLink: async () => null, map: {}, NFL: {}, nflPost: async () => ({}), rpc: S.rpc, listen: () => ({ live: () => true, close() {} }) } };
  w.eval(src("fantasy-kit/nav.js"));
  w.eval(src("fantasy-kit/pools-core.js")); w.eval(src("fantasy-kit/wins-core.js")); w.eval(src("fantasy-kit/pools.js"));
  for (let i = 0; i < 100 && !w.document.querySelector("[data-tab]"); i++) await pause(20);
  if (tab) { w.document.querySelector(`[data-tab="${tab}"]`).click(); await pause(60); }
  return { w, errs, app: w.document.getElementById("app") };
}
const lineOf = (app, x) => [...app.querySelectorAll(".bkt-line")][x - 1];
const namesOn = (app, x) => [...lineOf(app, x).querySelectorAll(".bkt-c b")].map((e) => e.textContent);

test("the ballot starts as the projection; move, drop and add teams, and save sends team to seed", async () => {
  const S = server(board()), { w, errs, app } = await boot(S);
  try {
    assert.deepEqual(errs, []);
    assert.equal(app.querySelectorAll(".bkt-line").length, 16);
    assert.deepEqual(namesOn(app, 1), ["East 1", "West 1", "South 1", "Midwest 1"]);
    assert.match(app.querySelector(".pl-bstat").textContent, /64 of 64 teams[\s\S]*192 of 192 pts/);
    assert.equal(app.querySelectorAll(".bkt-c.exact").length, 64, "everything green against the projection");
    // East 1 down to the 2 line: yellow, the 1 line shows 3 of 4
    lineOf(app, 1).querySelector(`[data-bktmv="${tid(1, 1)}|1"]`).click(); await pause(30);
    assert.ok(namesOn(app, 2).includes("East 1"));
    assert.ok(lineOf(app, 2).querySelector(".bkt-c.near"));
    assert.match(lineOf(app, 1).querySelector(".bkt-s small").textContent, /3 of 4/);
    assert.ok(lineOf(app, 1).classList.contains("bkt-off"));
    // drop Midwest 16, add Bubble U on the 16 line
    app.querySelector(`[data-bktrm="${tid(4, 16)}"]`).click(); await pause(30);
    assert.ok(!namesOn(app, 16).includes("Midwest 16"));
    const sel = app.querySelector("[data-bktseed]"); sel.value = "16"; sel.dispatchEvent(new w.Event("change", { bubbles: true })); await pause(30);
    const first = app.querySelector(".bkt-ol li b").textContent;
    assert.equal(first, "Midwest 16", "the projection's teams you left out come first");
    app.querySelector('[data-bktadd="9001"]').click(); await pause(30);
    assert.ok(namesOn(app, 16).includes("Bubble U"));
    assert.ok(lineOf(app, 16).querySelector(".bkt-c.out"), "red: not in the projection");
    // search finds someone past the first 24
    const q = app.querySelector("[data-bktq]"); q.value = "long"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
    assert.deepEqual([...app.querySelectorAll(".bkt-ol li:not([hidden]) b")].map((e) => e.textContent), ["Long Shot"]);
    app.querySelector("[data-bktsave]").click(); await pause(80);
    const save = S.calls.find(([f]) => f === "mm_save_bkt");
    assert.ok(save, "saved");
    assert.equal(save[1].p_pool, "BKT27");
    assert.equal(save[1].p_picks[tid(1, 1)], "2"); assert.equal(save[1].p_picks["9001"], "16"); assert.equal(save[1].p_picks[tid(4, 16)], undefined);
    assert.equal(Object.keys(save[1].p_picks).length, 64);
    assert.match(app.textContent, /Ballot saved: 64 teams/);
    assert.match(app.querySelector(".pl-bstat").textContent, /188 of 192 pts[\s\S]*62 exact, 1 one line off, 63 in the field/, "the saved ballot scores 3 + 2 + 1 per team against the projection");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("standings before the show: a preview, and a member with no ballot shows as such", async () => {
  const S = server(board({ picks: ballot("me", P.bktStart(board())) })), { w, errs, app } = await boot(S, "standings");
  try {
    assert.match(app.textContent, /Preview\./);
    const rows = [...app.querySelectorAll(".bkt-st tbody tr")].map((r) => [...r.cells].map((c) => c.textContent.trim()));
    assert.match(rows[0][1], /David/); assert.deepEqual(rows[0].slice(2), ["192", "64", "0", "64"]);
    assert.match(rows[1][2], /No ballot/);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("after the show: ballots are locked, and a tap on a row shows that member's ballot", async () => {
  const hers = P.bktStart(board()); hers[tid(2, 3)] = 4;
  const real = board({ projected: false, bktLock: "2020-03-14T22:00:00Z", picks: ballot("me", P.bktStart(board())).concat(ballot("bea", hers)) });
  const S = server(real), { w, errs, app } = await boot(S, "standings");
  try {
    assert.equal(app.querySelector(".pl-note"), null, "no preview note once the real bracket is in");
    app.querySelector('[data-bktview="bea"]').click(); await pause(60);
    assert.match(app.textContent, /Bea's ballot/);
    assert.ok(namesOn(app, 4).includes("West 3"));
    assert.equal(app.querySelector("[data-bktmv]"), null, "nothing to edit");
    assert.equal(app.querySelector("[data-bktsave]"), null);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});
