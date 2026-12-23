// The Slam draft: the wins pool at a tennis Grand Slam (sport "tennis": fantasy-kit/wins-core.js, fantasy-kit/wins.js,
// tools/tennis_slam.py, tools/fantasykit_wins_tennis.sql). Friends snake-draft players from the men's and women's
// draws; the most combined main-draw match wins takes it. Checked against the real 2026 US Open (tests/fixtures,
// pulled from ESPN by tools/tennis_slam.py) and the Australian Open list as it stands before its draw.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8"), pause = (ms) => new Promise((r) => setTimeout(r, ms));
const USO = JSON.parse(src("tests/fixtures/slam-uso-2026.json")), NOW = JSON.parse(src("tennis/data/slam.json"));
const W = require("../fantasy-kit/wins-core.js");

test("the rules on the 2026 US Open: champions 7-0, every match counted once, a pool's table", () => {
  const slam = W.useSlam(USO);
  assert.equal(slam.key, "uso-2026"); assert.equal(W.SPORTS.tennis.name, "US Open");
  const ids = Object.keys(W.TEAMS.tennis);
  assert.equal(ids.filter((k) => k[0] === "m").length, 128); assert.equal(ids.filter((k) => k[0] === "w").length, 128);
  const r = W.records("tennis", USO);
  const champs = ids.filter((k) => r[k].w === 7).map((k) => W.teamFull("tennis", k)).sort();
  assert.deepEqual(champs, ["Alexander Zverev", "Elena Rybakina"]);
  // a 128 draw is 127 matches: one win and one loss each
  for (const t of ["m", "w"]) { const xs = ids.filter((k) => k[0] === t); assert.equal(xs.reduce((a, k) => a + r[k].w, 0), 127); assert.equal(xs.reduce((a, k) => a + r[k].l, 0), 127); }
  const board = { pool: { sport: "tennis", per: 2, draft: { order: ["a", "b"], teams: ids, base: {} } }, members: [{ id: "a", name: "Ann" }, { id: "b", name: "Bob" }],
    picks: [{ n: 1, user: "a", team: "m2375" }, { n: 2, user: "b", team: "w3126" }, { n: 3, user: "b", team: "m9250" }, { n: 4, user: "a", team: "m2708" }] };
  const t = W.table(board, r);
  assert.deepEqual(t.map((x) => [x.name, x.w, x.l, x.rank]), [["Bob", 13, 1, 1], ["Ann", 12, 1, 2]]);
  assert.equal(W.unit("tennis", 8), "players"); assert.equal(W.unit("nfl", 1), "team");
  assert.match(W.logo("tennis", "m2375", 20), /headshots\/tennis\/players\/full\/2375\.png/);
});

test("before the draw: the top 128 of each ranking, nobody with a result", () => {
  const slam = W.useSlam(NOW);
  assert.equal(slam.key, "ao-2027"); assert.equal(slam.draw, false);
  const ids = Object.keys(W.TEAMS.tennis);
  assert.equal(ids.length, 256);
  assert.ok(ids.every((k) => (W.player(k).rk || 0) <= 128));
});

function boot(url, { board, mine = [], data = {} } = {}) {
  const dom = new JSDOM('<!doctype html><body><main id="app"></main></body>', { url, runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, calls = [], errs = [];
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); w.confirm = () => true;
  const files = Object.assign({ "/tennis/data/slam.json": NOW, "/tennis/data/slam-uso-2026.json": USO, "/tennis/data/slam-ao-2027.json": NOW }, data);
  w.fetch = async (u) => { const f = files[String(u).split("?")[0]]; return { ok: !!f, json: async () => f }; };
  w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push(String(e.reason && e.reason.message)));
  w.FK = { cloud: { user: () => ({ id: "me", email: "d@x.com" }), lastEmail: () => "", fromLink: () => null,
    rpc: async (fn, a) => { calls.push([fn, a]); return fn === "wn_board" ? board : fn === "wn_mine" ? mine : fn === "wn_start" || fn === "wn_pick" ? { ok: true } : []; } } };
  w.eval(src("fantasy-kit/wins-core.js")); w.eval(src("fantasy-kit/wins.js"));
  const q = (s) => w.document.querySelector(s), qa = (s) => [...w.document.querySelectorAll(s)], text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
  const ready = async (sel) => { for (let i = 0; i < 100 && !q(sel); i++) await pause(20); await pause(20); };
  return { w, q, qa, text, calls, errs, ready };
}
const ids = Object.keys(USO.players);
const pool = (extra) => Object.assign({ id: "SLAM26", name: "Slam test", sport: "tennis", mode: "wins", per: 2, mine: true, draft: null, done: false }, extra);
const members = [{ id: "me", name: "David", me: true }, { id: "u2", name: "Mike" }];

test("the form offers the Australian Open, says the draw isn't out, and drops over/under for tennis", async () => {
  const t = boot("https://davidsolar.dev/pools/wins/?make=tennis");
  try {
    await t.ready("#wp-new");
    const opt = t.q('#wp-new input[name=sport][value=tennis]');
    assert.ok(opt && opt.checked);
    assert.match(t.text(opt.closest("label")), /^Tennis: Australian Open\s*Draw not out yet: top 128 of each ranking$/);
    assert.equal(t.q("#wp-new [data-mode]").hidden, true);
    assert.equal(t.text(t.q("#wp-new [data-unit]")), "Players each entry drafts"); assert.equal(t.q("#wp-new select[name=per]").value, "8");
    const nfl = t.q('#wp-new input[name=sport][value=nfl]'); nfl.checked = true; nfl.dispatchEvent(new t.w.Event("change", { bubbles: true }));
    assert.equal(t.q("#wp-new [data-mode]").hidden, false); assert.equal(t.text(t.q("#wp-new [data-unit]")), "Teams each entry drafts");
    assert.deepEqual(t.errs, []);
  } finally { t.w.close(); }
});

test("the lobby before the draw: the warning, then Start sends every player and the Slam's key", async () => {
  const t = boot("https://davidsolar.dev/pools/wins/?p=SLAM26", { board: { ok: true, pool: pool(), members, picks: [] } });
  try {
    await t.ready("[data-start]");
    assert.match(t.text(t.q(".wp .pl-band")), /Slam draft · 2 entries, 2 players each · Draft not started/);
    assert.match(t.text(t.q(".pl-note")), /The Australian Open draw isn't out yet, so the players are the top 128 in each ranking/);
    assert.match(t.text(t.q("#app")), /drafting 2 each is 4 of the 256 players/);
    t.q("[data-start]").click(); await pause(60);
    const s = t.calls.find((c) => c[0] === "wn_start")[1];
    assert.equal(s.p_teams.length, 256); assert.equal(s.p_season, "ao-2027");
    assert.deepEqual(t.errs, []);
  } finally { t.w.close(); }
});

test("the draft: players left with a draw filter and a search, from the pool's own Slam", async () => {
  const board = { ok: true, pool: pool({ draft: { order: ["me", "u2"], started: "2026-08-29T12:00:00Z", teams: ids, base: {}, season: "uso-2026" } }), members, picks: [{ n: 1, user: "me", team: "m2375" }] };
  const t = boot("https://davidsolar.dev/pools/wins/?p=SLAM26", { board });
  try {
    await t.ready(".wp-grid");
    assert.match(t.text(t.q(".mod-h")), /^Players left\s*255 of 256, still in first, then by ranking$/);
    assert.equal(t.text(t.q(".wp-board td.me b")), "Zverev");
    const women = t.qa(".wp-find [data-tour]").find((b) => b.textContent === "Women"); women.click(); await pause(40);
    assert.ok(t.qa(".wp-grid [data-pick]").every((b) => b.dataset.pick[0] === "w"));
    const find = t.q("[data-find]"); find.value = "sabal"; find.dispatchEvent(new t.w.Event("input", { bubbles: true }));
    const shown = t.qa(".wp-grid [data-pick]").filter((b) => !b.hidden);
    assert.deepEqual(shown.map((b) => b.dataset.pick), ["w3038"]);
    assert.match(t.text(shown[0]), /^A\. Sabalenka\s*Women · #\d+ · 6-1, out$/);
    assert.deepEqual(t.errs, []);
  } finally { t.w.close(); }
});

test("the standings once it's over: surnames on the chips, wins since the draft", async () => {
  const picks = [{ n: 1, user: "me", team: "m2375" }, { n: 2, user: "u2", team: "w3126" }, { n: 3, user: "u2", team: "m9250" }, { n: 4, user: "me", team: "w3038" }];
  const board = { ok: true, pool: pool({ done: true, draft: { order: ["me", "u2"], started: "2026-08-29T12:00:00Z", teams: ids, base: {}, season: "uso-2026" } }), members, picks };
  const t = boot("https://davidsolar.dev/pools/wins/?p=SLAM26", { board });
  try {
    await t.ready(".wp-st");
    const rows = t.qa(".wp-st tbody tr").map((r) => t.text(r));
    assert.deepEqual(rows.map((r) => r.replace(/\s+/g, "")), ["1David131Zverev7-0Sabalenka6-1", "1Mike131Rybakina7-0Shelton6-1"]);
    assert.match(t.text(t.q("#app")), /Main-draw matches at the US Open only/);
    assert.deepEqual(t.qa("[data-tab]").map((b) => b.textContent), ["Standings", "Players", "Draft board", "Settings"]);
    assert.deepEqual(t.errs, []);
  } finally { t.w.close(); }
});

test("the database change keeps NBA and NFL pools as they were and adds tennis", () => {
  const sql = src("tools/fantasykit_wins_tennis.sql");
  assert.match(sql, /check \(sport in \('nba', 'nfl', 'tennis'\)\)/);
  assert.match(sql, /when 'nba' then 30 when 'nfl' then 32 else coalesce\(cardinality\(p_teams\), 0\) end/);
  assert.match(sql, /p\.sport = 'tennis' and t !~ '\^\[mw\]\[0-9\]\{1,9\}\$'/);
  assert.match(sql, /A tennis pool is most wins only\./);
});

test("after the draw, ranked players who missed it keep their names but can't be drafted", () => {
  const data = JSON.parse(JSON.stringify(USO));
  data.players.m999999 = { n: "Missed Draw", s: "Draw", t: "M", rk: 3, c: null, x: 1 };
  data.records.m999999 = { w: 0, l: 0 };
  W.useSlam(data);
  assert.ok(!W.draftable("tennis").includes("m999999"));
  assert.equal(W.draftable("tennis").length, Object.keys(USO.players).length);
  assert.equal(W.teamFull("tennis", "m999999"), "Missed Draw");
  const ids = Object.keys(data.players);
  const board = { pool: { sport: "tennis", per: 2, draft: { order: ["a", "b"], teams: ids, base: {} } }, members: [{ id: "a", name: "Ann" }, { id: "b", name: "Bob" }], picks: [] };
  assert.ok(!W.available(board, W.records("tennis", data)).some((t) => t.team === "m999999"));
});

test("while the Slam is on: an Alive column, and players who've lost dimmed", async () => {
  const live = JSON.parse(JSON.stringify(USO)); live.slam.done = false;
  const picks = [{ n: 1, user: "me", team: "m2375" }, { n: 2, user: "u2", team: "w3126" }, { n: 3, user: "u2", team: "m9250" }, { n: 4, user: "me", team: "w3038" }];
  const board = { ok: true, pool: pool({ done: true, draft: { order: ["me", "u2"], started: "2026-08-29T12:00:00Z", teams: ids, base: {}, season: "uso-2026" } }), members, picks };
  const t = boot("https://davidsolar.dev/pools/wins/?p=SLAM26", { board, data: { "/tennis/data/slam.json": live, "/tennis/data/slam-uso-2026.json": live } });
  try {
    await t.ready(".wp-st");
    assert.deepEqual(t.qa(".wp-st thead th").map((x) => t.text(x)), ["#", "Entry", "W", "L", "Alive", "Players, by match wins"]);
    assert.deepEqual(t.qa(".wp-st tbody tr").map((r) => t.text(r).replace(/\s+/g, "")), ["1David1311Zverev7-0Sabalenka6-1", "1Mike1311Rybakina7-0Shelton6-1"]);
    assert.deepEqual(t.qa(".wp-st .wp-chip.out").map((c) => t.text(c.querySelector("i"))), ["Sabalenka", "Shelton"]);
    assert.deepEqual(t.errs, []);
  } finally { t.w.close(); }
});
