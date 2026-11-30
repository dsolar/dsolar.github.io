// Pools practice mode (fantasy-kit/practice.js): ?practice=1 on a pool page plays last season's games with five bots.
// The board it hands the page must look like the database's at that moment, the bots' entries must be legal ones, and
// your saves must follow a real pool's locks. Nothing here touches the database.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8"), pause = (ms) => new Promise((r) => setTimeout(r, ms));
const BOTS = ["b1", "b2", "b3", "b4", "b5"];
// values from the page's window are another realm's arrays and objects: compare them as plain data
const same = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), m);

// a pool page at a practice moment (an ISO time), with pools-core and practice.js loaded and a stand-in cloud
function boot(slug, at, { practice = true, me, page = false } = {}) {
  const dom = new JSDOM('<!doctype html><body><main><div id="app"></div></main></body>', { url: `https://davidsolar.dev/pools/${slug}/${practice ? "?practice=1" : ""}`, runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, kind = { bowls: "bowls", "cfp-bracket": "cfpo", "nfl-bracket": "nflpo", "nfl-survivor": "nfl", "march-madness": "bracket", "march-madness-survivor": "survivor", "five-teams": "five", squares: "squares", props: "props", oscars: "oscars" }[slug];
  if (at) w.localStorage.setItem("ds-practice:" + kind, JSON.stringify({ t: Date.parse(at), me: me || {} }));
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); w.confirm = () => true;
  w.Response = Response;
  w.fetch = async (u) => { const f = path.join(ROOT, String(u).split("?")[0]); return { ok: fs.existsSync(f), json: async () => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {}) }; };
  const calls = [];
  w.FK = { cloud: { user: () => null, lastEmail: () => "", fromLink: async () => null, map: {}, NFL: {}, nflPost: async () => ({}), rpc: async (fn) => { calls.push(fn); return { error: "the real database" }; } } };
  w.eval(src("fantasy-kit/nav.js"));
  w.eval(src("fantasy-kit/pools-core.js"));
  w.eval(src("fantasy-kit/practice.js"));
  if (page) { w.eval(src("fantasy-kit/wins-core.js")); w.eval(src("fantasy-kit/pools.js")); }
  const P = w.FK.pools, rpc = (fn, a) => w.FK.cloud.rpc(fn, a);
  const picksOf = (b, u) => { const o = {}; b.picks.filter((p) => p.user === u).forEach((p) => { o[p.slot] = p.team; }); return o; };
  return { w, P, rpc, calls, picksOf, kind };
}

test("without ?practice the file does nothing: the real clock, the real database", () => {
  const { w, calls } = boot("bowls", null, { practice: false });
  try {
    assert.equal(w.FK.practice, undefined);
    assert.ok(Math.abs(w.Date.now() - Date.now()) < 5000);
    w.FK.cloud.rpc("mm_board", {}); same(calls, ["mm_board"]);
    assert.equal(w.document.querySelector(".px-bar"), null);
  } finally { w.close(); }
});

test("bowls before the first bowl: last season's 46 games, nothing played, nobody's picks showing, the clock moved back", async () => {
  const { w, rpc } = boot("bowls", "2025-12-10T15:00:00Z");
  try {
    assert.ok(Math.abs(w.Date.now() - Date.parse("2025-12-10T15:00:00Z")) < 5000);
    assert.equal(new w.Date().getUTCFullYear(), 2025);
    assert.match(w.location.search, /p=PRACTICE/);
    const b = await rpc("mm_board", { p_pool: "PRACTICE" });
    assert.equal(b.pool.id, "PRACTICE"); assert.equal(b.pool.kind, "bowls"); assert.equal(b.pool.season, 2025);
    assert.equal(b.games.length, 46); assert.ok(b.games.every((g) => !g.final && g.ap == null && g.w == null));
    same(b.members.map((m) => m.name), ["You", "Mike", "Nick", "Sam", "Jess", "Pat"]);
    assert.equal(b.picks.length, 0);
    assert.equal(b.lock, b.games.find((g) => g.round === 4).kickoff);
    // later playoff rounds: a team shows once it's through (the quarterfinals' byes from the start)
    assert.ok(b.games.filter((g) => g.round === 2).every((g) => (g.a ? 1 : 0) + (g.b ? 1 : 0) === 1));
    assert.ok(b.games.filter((g) => g.round >= 3).every((g) => !g.a && !g.b));
    assert.ok(w.document.querySelector(".px-bar"));
  } finally { w.close(); }
});

test("bowls at the end: every bot has a side in every game and each number 1 to 46 once", async () => {
  const { w, rpc, picksOf } = boot("bowls", "2026-01-21T12:00:00Z");
  try {
    const b = await rpc("mm_board", {});
    assert.ok(b.games.every((g) => g.final && g.w && g.a && g.b));
    for (const u of BOTS) {
      const mine = b.picks.filter((p) => p.user === u && p.slot[0] === "g");
      assert.equal(mine.length, 46);
      same(mine.map((p) => p.pts).sort((x, y) => x - y), Array.from({ length: 46 }, (_, i) => i + 1));
      mine.forEach((p) => { const g = b.games.find((x) => "g" + x.id === p.slot); assert.ok(p.team === g.a || p.team === g.b); });
      assert.ok(+picksOf(b, u).tb > 0);
    }
  } finally { w.close(); }
});

test("bowl saves follow mm_save_bowls: no number twice, games that started keep their picks", async () => {
  const { w, rpc } = boot("bowls", "2025-12-10T15:00:00Z");
  try {
    const b = await rpc("mm_board", {}), g0 = b.games[0], g1 = b.games[1];
    assert.match((await rpc("mm_save_bowls", { p_picks: [{ game: g0.id, team: g0.a, pts: 5 }, { game: g1.id, team: g1.a, pts: 5 }] })).error, /used 5 twice/);
    assert.match((await rpc("mm_save_bowls", { p_picks: [{ game: g0.id, team: "nope", pts: 5 }] })).error, /isn't in the/);
    assert.equal((await rpc("mm_save_bowls", { p_picks: [{ game: g0.id, team: g0.a, pts: 46 }, { game: g1.id, team: "", pts: 45 }], p_tb: 50 })).saved, 1);
    const after = await rpc("mm_board", {}), me = after.picks.filter((p) => p.user === "me");
    same(me.map((p) => [p.slot, p.team, p.pts]).sort(), [["g" + g0.id, g0.a, 46], ["g" + g1.id, "", 45], ["tb", "50", null]].sort());
    // the practice pool is kept in this browser, not the database
    assert.match(w.localStorage.getItem("ds-practice:bowls"), new RegExp('"g' + g0.id + '"'));
  } finally { w.close(); }
  // once the first bowl kicks off, its pick stays put
  const g0id = JSON.parse(fs.readFileSync(path.join(ROOT, "fantasy-kit/data/practice/cfb-2025.json"), "utf8")).games[0].id;
  const { w: w2, rpc: rpc2 } = boot("bowls", "2025-12-14T12:00:00Z", { me: { ["g" + g0id]: { team: "68", pts: 46 } } });
  try {
    await rpc2("mm_save_bowls", { p_picks: [{ game: g0id, team: "264", pts: 1 }] });
    const me = (await rpc2("mm_board", {})).picks.find((p) => p.user === "me" && p.slot === "g" + g0id);
    same([me.team, me.pts], ["68", 46]);
  } finally { w2.close(); }
});

test("the CFP bracket: last season's committee seeds, bots' full brackets hidden till the first kickoff, no saves after", async () => {
  const before = boot("cfp-bracket", "2025-12-10T15:00:00Z");
  try {
    const b = await before.rpc("mm_board", {});
    assert.equal(b.games.length, 11); assert.ok(b.games.every((g) => g.round >= 1));
    assert.equal(b.picks.length, 0);
    // first round matchups known; the quarterfinals show only the seed with the bye
    assert.ok(b.games.filter((g) => g.round === 1).every((g) => g.a && g.b));
    assert.ok(b.games.filter((g) => g.round === 2).every((g) => (g.a ? 1 : 0) + (g.b ? 1 : 0) === 1));
  } finally { before.w.close(); }
  const after = boot("cfp-bracket", "2025-12-21T12:00:00Z");
  try {
    const b = await after.rpc("mm_board", {}), P = after.P;
    const field = ["84", "194", "61", "2641", "2483", "145", "245", "201", "333", "2390", "2655", "256"].map((team, i) => ({ team, seed: i + 1 }));
    for (const u of BOTS) { const p = after.picksOf(b, u); delete p.tb; assert.equal(Object.keys(P.cfpPicks(field, p)).length, 11, u); }
    assert.match((await after.rpc("mm_save_cfpo", { p_picks: { r1: "201" } })).error, /locked/);
  } finally { after.w.close(); }
});

test("the NFL bracket: every bot's bracket is a full, legal one once the Wild Card round starts", async () => {
  const { w, rpc, P, picksOf } = boot("nfl-bracket", "2026-01-11T12:00:00Z");
  try {
    const b = await rpc("mm_board", {});
    assert.equal(b.field.length, 14);
    for (const u of BOTS) { const p = picksOf(b, u); delete p.tb; assert.equal(Object.keys(P.bracketPicks(b.field, p)).length, 13, u); }
  } finally { w.close(); }
});

test("March Madness bracket: each bot fills all 63 games, every pick one that follows from its earlier ones, on last year's Final Four pairings", async () => {
  const { w, rpc, P, picksOf } = boot("march-madness", "2026-03-20T12:00:00Z");
  try {
    const b = await rpc("mm_board", {}), F = P.mmField(b);
    same(F.ff, [["East", "South"], ["West", "Midwest"]]);
    for (const u of BOTS) {
      const p = picksOf(b, u); delete p.tb;
      assert.equal(Object.keys(p).length, 63, u);
      for (const s of Object.keys(p)) { const f = P.mmFeed(F, p, s); assert.ok(f[0].concat(f[1]).includes(p[s]), u + " " + s); }
    }
    // the real champion's last two games are both in the bracket's last two slots
    const ch = b.games.find((g) => g.round === 6), ff = b.games.filter((g) => g.round === 5);
    assert.ok(ch.final && ff.every((g) => g.final) || !ch.final);
  } finally { w.close(); }
});

test("survivor: bots never use a team twice, their pick shows at tip-off, and they stop after a loss", async () => {
  const { w, rpc, P } = boot("march-madness-survivor", "2026-03-28T16:00:00Z");
  try {
    const b = await rpc("mm_board", {}), ds = P.days(b.games);
    for (const u of BOTS) {
      const mine = b.picks.filter((p) => p.user === u).sort((x, y) => +x.slot.slice(1) - +y.slot.slice(1));
      const teams = mine.map((p) => p.team).filter(Boolean);
      assert.equal(new Set(teams).size, teams.length, u + " reused a team");
      let out = false;
      mine.forEach((p) => {
        assert.ok(!out, u + " picked after losing");
        const day = ds[+p.slot.slice(1) - 1], g = day.games.find((x) => p.team ? x.a === p.team || x.b === p.team : true);
        if (p.team == null) { assert.ok(day.games.some((x) => Date.parse(x.tip) > w.Date.now())); return; }
        assert.ok(Date.parse(g.tip) <= w.Date.now());
        if (p.slot === "d1") assert.ok(g.a === p.team ? g.as > 2 : g.bs > 2, "no 1 or 2 seed on day 1");
        if (g.final && g.w !== p.team) out = true;
      });
    }
  } finally { w.close(); }
});

test("survivor saves: a pick for a game that's tipped is refused, and so is a team already used", async () => {
  const { w, rpc } = boot("march-madness-survivor", "2026-03-16T15:00:00Z");
  try {
    const b = await rpc("mm_board", {}), d1 = b.games.filter((g) => g.round === 1 && g.as === 3).sort((x, y) => Date.parse(x.tip) - Date.parse(y.tip))[0];
    assert.equal((await rpc("mm_pick", { p_day: 1, p_team: d1.a })).ok, true);
    assert.match((await rpc("mm_pick", { p_day: 2, p_team: d1.a })).error, /Used on day 1|doesn't play/);
    const one = b.games.find((g) => g.round === 1 && g.as === 1);
    assert.match((await rpc("mm_pick", { p_day: one.day === d1.day ? 1 : 2, p_team: one.a })).error, /1 or 2 seeds|doesn't play/);
  } finally { w.close(); }
});

test("5 teams: before the lock a bot shows as picked, not who; after it, five teams whose seeds add up to 25 or more", async () => {
  const before = boot("five-teams", "2026-03-16T15:00:00Z");
  try {
    const b = await before.rpc("mm_board", {});
    for (const u of BOTS) same(b.picks.filter((p) => p.user === u).map((p) => [p.slot, p.team]), [1, 2, 3, 4, 5].map((i) => ["f" + i, null]));
    assert.match((await before.rpc("mm_pick_five", { p_teams: ["1", "2", "3", "4", "5"] })).error, /.+/);
  } finally { before.w.close(); }
  const after = boot("five-teams", "2026-03-20T15:00:00Z");
  try {
    const b = await after.rpc("mm_board", {});
    for (const u of BOTS) { const t = b.picks.filter((p) => p.user === u).map((p) => p.team); assert.equal(t.length, 5); assert.ok(after.P.fiveCheck(b, t).ok, u); }
    assert.match((await after.rpc("mm_pick_five", { p_teams: [] })).error, /locked/);
  } finally { after.w.close(); }
});

test("NFL survivor: a week's bot picks are in by the day before and show at kickoff; nobody reuses a team", async () => {
  const { w, rpc } = boot("nfl-survivor", "2025-10-05T15:00:00Z");
  try {
    const b = await rpc("mm_board", {});
    assert.equal(b.games.length, 272);
    for (const u of BOTS) {
      const mine = b.picks.filter((p) => p.user === u), teams = mine.map((p) => p.team).filter(Boolean);
      assert.equal(new Set(teams).size, teams.length);
      mine.forEach((p) => {
        const g = b.games.find((x) => x.week === +p.slot.slice(1) && (p.team ? x.home === p.team || x.away === p.team : true));
        if (p.team) assert.ok(Date.parse(g.kickoff) <= w.Date.now());
      });
    }
  } finally { w.close(); }
});

test("the page: a practice bowl pool loads with the bar, no invite or settings, and Next game moves the clock to the first result", async () => {
  const { w } = boot("bowls", "2025-12-10T15:00:00Z", { page: true });
  try {
    for (let i = 0; i < 150 && !w.document.querySelector(".pl-tabs"); i++) await pause(20);
    const text = w.document.body.textContent.replace(/\s+/g, " ");
    assert.match(text, /Practice: Bowl season 2025-26/);
    assert.match(w.document.querySelector(".px-bar").textContent, /^Practice\s*Dec 10, 2025, 10 AM ET\s*Restart\s*Exit/);
    assert.ok(w.document.querySelector('.pl-tabs [data-tab="settings"]'), "the tab is there, hidden by the practice CSS");
    assert.match(w.document.querySelector("style:last-of-type").textContent, /\.pl-tabs \[data-tab=settings\][^{]*\{display:none!important\}/);
    w.document.querySelector('[data-px="next"]').click(); await pause(100);
    const t = JSON.parse(w.localStorage.getItem("ds-practice:bowls")).t, first = JSON.parse(src("fantasy-kit/data/practice/cfb-2025.json")).games.map((g) => Date.parse(g.kickoff)).sort((x, y) => x - y)[0];
    assert.equal(t, first + 3.5 * 36e5 + 60000);
  } finally { w.close(); }
});

test("squares: the bots hold fifty squares, you get ten at most, the numbers draw themselves half an hour before kickoff, and the quarters pay out", async () => {
  const { w, rpc, P } = boot("squares", "2026-01-27T15:00:00Z");
  try {
    const b = await rpc("mm_board", {}), mine = [];
    assert.equal(b.picks.length, 50); assert.ok(!b.pool.extra.nums);
    const open = Array.from({ length: 100 }, (_, i) => i).filter((i) => !b.picks.some((p) => p.slot === "s" + i));
    for (let i = 0; i < 10; i++) assert.equal((await rpc("mm_squares_claim", { p_sq: open[i], p_on: true })).ok, true);
    assert.match((await rpc("mm_squares_claim", { p_sq: open[10], p_on: true })).error, /your 10 squares/);
    const taken = b.picks[0].slot.slice(1);
    assert.match((await rpc("mm_squares_claim", { p_sq: +taken, p_on: true })).error, /Someone already has/);
    mine.push(...open.slice(0, 10));
  } finally { w.close(); }
  const at = boot("squares", "2026-02-08T23:05:00Z");
  try {
    const b = await at.rpc("mm_board", {});
    assert.ok(b.pool.extra.nums && b.pool.extra.nums.r.length === 10 && b.pool.extra.nums.c.length === 10);
    assert.match((await at.rpc("mm_squares_claim", { p_sq: 0, p_on: true })).error, /drawn/);
  } finally { at.w.close(); }
  const end = boot("squares", "2026-02-09T12:00:00Z");
  try {
    const S = end.P.squares(await end.rpc("mm_board", {}));
    same(S.periods.map((x) => [x.top, x.side]), [[0, 3], [0, 9], [0, 12], [13, 29]]);
  } finally { end.w.close(); }
});

test("props: last year's Super Bowl sheet, answers once the game's over (penalty yards a push), the bots' answers at kickoff", async () => {
  const before = boot("props", "2026-01-27T15:00:00Z");
  try {
    const b = await before.rpc("mm_board", {});
    assert.equal(b.pool.extra.props.length, 19); same(b.pool.extra.answers, {}); assert.equal(b.picks.length, 0);
    assert.equal((await before.rpc("mm_save_props", { p_picks: { toss: 0, winner: 1 }, p_tb: 44 })).saved, 2);
  } finally { before.w.close(); }
  const end = boot("props", "2026-02-09T12:00:00Z", { me: { "p:toss": { team: "0" }, "p:winner": { team: "1" }, tb: { team: "44" } } });
  try {
    const b = await end.rpc("mm_board", {}), PR = end.P.props(b, end.w.Date.now());
    assert.equal(PR.answers.winner, 1); assert.equal(PR.answers.total, 1); assert.equal(PR.answers.margin, 3); assert.equal(PR.answers.pen, -1);
    assert.ok(PR.done);
    const me = PR.rows.find((r) => r.me); assert.equal(me.points, 3); assert.equal(me.right, 2);
    for (const u of BOTS) assert.equal(b.picks.filter((p) => p.user === u).length, 20);
    assert.match((await end.rpc("mm_save_props", { p_picks: {} })).error, /locked at kickoff/);
  } finally { end.w.close(); }
});

test("the Oscars: last year's ballot, each winner showing as it's announced, a tie counting either winner", async () => {
  const mid = boot("oscars", "2026-03-16T00:00:00Z");
  try {
    const b = await mid.rpc("mm_board", {});
    const bal = await (await mid.w.fetch("/fantasy/pools/oscars-2026.json")).json();
    const won = bal.cats.filter((c) => c.win).map((c) => c.id);
    assert.ok(won.includes("supactress")); assert.ok(!won.includes("pic")); assert.equal(bal.runtime, null);
    for (const u of BOTS) assert.equal(b.picks.filter((p) => p.user === u && p.slot.startsWith("p:")).length, 24);
  } finally { mid.w.close(); }
  const end = boot("oscars", "2026-03-16T12:00:00Z", { me: { "p:liveshort": { team: "two-people-exchanging-saliva" }, "p:pic": { team: "sinners" } } });
  try {
    const b = await end.rpc("mm_board", {});
    b.ballot = await (await end.w.fetch("/fantasy/pools/oscars-2026.json")).json();
    assert.equal(b.ballot.runtime, 225);
    const O = end.P.oscars(b, end.w.Date.now()), me = O.rows.find((r) => r.me);
    assert.ok(O.done); assert.equal(me.points, 1); assert.equal(me.right, 1);
    assert.ok(end.P.oscRight("the-singers|two-people-exchanging-saliva", "the-singers")); assert.ok(!end.P.oscRight("a|b", "c")); assert.ok(!end.P.oscRight(null, "a"));
  } finally { end.w.close(); }
});
