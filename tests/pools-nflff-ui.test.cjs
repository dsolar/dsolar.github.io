// NFL playoff fantasy's lineup page (fantasy-kit/pools.js ffPicks) on the site's own player file: the slim header
// inside a pool, the player list open beside the lineup on a wide screen, team and average on each lineup row, and
// the round's games with your starters once the lineup is full
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, "..");
const src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const FIELD = [["AFC", ["BUF", "DEN", "JAX", "CIN", "KC", "PIT", "CLE"]], ["NFC", ["SF", "NYG", "CHI", "CAR", "DET", "MIN", "LAR"]]].flatMap(([conf, ts]) => ts.map((team, i) => ({ team, conf, seed: i + 1 })));

async function boot(phone, over) {
  const dom = new JSDOM('<!doctype html><body><main><div id="app"></div></main></body>', { url: "https://davidsolar.dev/pools/nfl-playoff-fantasy/?p=FF26", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  w.scrollTo = () => {}; w.matchMedia = (q) => ({ matches: !!phone && /max-width/.test(q), addEventListener() {}, removeEventListener() {} });
  w.fetch = async (u) => { const f = String(u).replace(/[?#].*$/, ""); return /fantasy-kit\/data\/nfl\.json$/.test(f) ? { ok: true, json: async () => JSON.parse(src("fantasy-kit/data/nfl.json")) } : { ok: true, json: async () => ({}) }; };
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push(String(e.reason && e.reason.message)));
  const saved = [];
  const board = () => { const b = { ok: true, pool: { id: "FF26", name: "Playoff pals", kind: "nflff", season: 2026, owner: true, extra: {} }, games: [], field: FIELD, members: [{ id: "me", name: "David", me: true }, { id: "u2", name: "Mike" }], picks: saved.slice() }; return over ? over(b) : b; };
  w.FK = { cloud: { user: () => ({ id: "me", email: "d@x.com" }), lastEmail: () => "", fromLink: async () => null, map: {}, NFL: {}, nflPost: async () => ({}),
    rpc: async (fn, a) => (fn === "mm_board" ? board() : fn === "mm_remind_get" ? { remind: false, recap: false } : { ok: true }) } };
  w.eval(src("fantasy-kit/nav.js")); w.eval(src("fantasy-kit/pools-core.js")); w.eval(src("fantasy-kit/wins-core.js")); w.eval(src("fantasy-kit/pools.js"));
  for (let i = 0; i < 200 && !w.document.querySelector("[data-ffslot]"); i++) await pause(20);
  return { w, d: w.document, errs, click: async (el) => { assert.ok(el, "something to click"); el.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); await pause(40); } };
}

test("inside a pool the band is the slim header", async () => {
  const { w, d, errs } = await boot();
  try {
    assert.ok(d.querySelector(".pl-band.pl-in"), "the pool's own band carries pl-in");
    assert.match(src("fantasy-kit/pools.css"), /\.pl \.pl-band\.pl-in h1\{font-size:clamp\(26px/);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("wide screen: the list opens on the first empty spot, picks move down the lineup, and a full lineup shows the round's games", async () => {
  const { w, d, errs, click } = await boot();
  try {
    const picker = () => d.querySelector(".pl-ffpick"), title = () => picker() && picker().querySelector("h2").textContent.trim();
    assert.match(title(), /^Pick your QB/, "open on the quarterback without a tap");
    await click(picker().querySelector('.pl-ffp[data-ffpick]:not([disabled])'));
    assert.match(title(), /^Pick your RB/, "on to the next empty spot");
    const row = d.querySelector('.pl-ffs[data-ffslot="QB"]');
    assert.ok(row.querySelector(".pl-ffm .pl-logo"), "his team's logo by the matchup");
    assert.match(row.querySelector(".pl-ffm").textContent, /^[A-Z]{2,3} (vs|at) [A-Z]{2,3}/);
    assert.match(row.querySelector(".pl-ffpg").textContent, /^\d+\.\d\s*a game$/, "his average on the right");
    // Close keeps it closed until a spot is tapped
    await click(picker().querySelector('[data-ffslot=""]'));
    assert.ok(!picker(), "closed stays closed");
    await click(d.querySelector('.pl-ffs[data-ffslot="RB1"]'));
    for (let i = 0; i < 8; i++) await click(picker().querySelector('.pl-ffp[data-ffpick]:not([disabled])'));
    assert.ok(!picker(), "a full lineup closes the list");
    assert.match(d.querySelector(".pl-save .ps").textContent, /9 of 9 set, averaging \d+\.\d a game together/);
    const games = [...d.querySelectorAll(".pl-ffgames li")];
    assert.equal(games.length, 6, "six projected Wild Card games");
    assert.equal(games[0].querySelector(".pl-ffg-t").textContent.replace(/\s+/g, ""), "CLEatDEN", "the 7 seed at the 2 seed");
    assert.equal(d.querySelectorAll(".pl-ffgames .pl-gchip").length, 9, "every starter sits under his game");
    const def = [...d.querySelectorAll(".pl-ffgames .pl-gchip")].find((c) => /^DEF/.test(c.textContent));
    assert.doesNotMatch(def.textContent, /^DEF\s+\S\. /, "a defense keeps its whole name");
    // a road team's player reads "at"
    const roadRow = [...d.querySelectorAll(".pl-ffslots .pl-ffm")].map((x) => x.textContent).find((t) => /^(CLE|PIT|KC|LAR|MIN|DET) /.test(t));
    if (roadRow) assert.match(roadRow, / at /);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("phone: nothing opens by itself (the list is a sheet over the page)", async () => {
  const { w, d, errs } = await boot(true);
  try { assert.ok(!d.querySelector(".pl-ffpick")); assert.deepEqual(errs, []); } finally { w.close(); }
});

test("the seeds moved: a player saved in a projected Wild Card lineup whose team took the bye reads No game this round, isn't set or used, and the page says to swap him", async () => {
  // Bo Nix went in while Denver was the projected 2 seed; Denver then won the 1 seed, so it sits out the Wild Card round
  const moved = FIELD.map((f) => (f.team === "DEN" ? { ...f, seed: 1 } : f.team === "BUF" ? { ...f, seed: 2 } : f));
  const at = (d) => new Date(Date.now() + d * 864e5).toISOString();
  const wc = [["CLE", "BUF"], ["PIT", "JAX"], ["KC", "CIN"], ["LAR", "NYG"], ["MIN", "CHI"], ["DET", "CAR"]].map(([a, b], i) => ({ id: "wc" + i, round: 1, a, b, kickoff: at(2 + (i % 3)), final: false }));
  const { w, d, errs } = await boot(false, (b) => ({ ...b, field: moved, games: wc, picks: [{ user: "me", slot: "r1:QB", team: "11563@DEN" }, { user: "me", slot: "r1:RB1", team: "10219@JAX" }] }));
  try {
    const qb = d.querySelector('.pl-ffs[data-ffslot="QB"]');
    assert.match(qb.textContent, /Bo Nix/);
    assert.match(qb.querySelector(".pl-ffidle").textContent, /No game this round/);
    assert.match(d.querySelector(".pl-note.pl-warn").textContent, /The seeds moved\. One of your players has no game this round\. Swap him out/);
    assert.match(d.querySelector(".pl-save .ps").textContent, /^1 of 9 set/, "only the running back counts");
    const me = w.FK.pools.nflff({ members: [{ id: "me", me: true }], field: moved, games: wc, picks: [{ user: "me", slot: "r1:QB", team: "11563@DEN" }] }, {}).rows[0];
    assert.equal(JSON.stringify(me.rounds[1].idle), '["QB"]'); assert.equal(me.used.length, 0, "he never played for you");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

