// The bowl pick'em's pool page (fantasy-kit/pools.js) against a stand-in server: the standings tab draws (it crashed
// on a field from the 5 teams pool), and friends' hidden picks don't read as missing
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, "..");
const src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function board(now) {
  const games = [];
  for (let i = 0; i < 6; i++) games.push({ id: "g" + i, round: i === 5 ? 4 : 0, label: "Bowl " + i, kickoff: new Date(Date.parse("2026-12-20T18:00:00Z") + i * 864e5).toISOString(),
    a: i === 5 ? null : "A" + i, b: i === 5 ? null : "B" + i, ap: null, bp: null, w: null, final: false });
  games.slice(0, 3).forEach((g) => { if (Date.parse(g.kickoff) + 4 * 3600e3 < now) { g.final = true; g.ap = 21; g.bp = 14; g.w = g.a; } });
  const members = [{ id: "me", name: "David", me: true }, { id: "u2", name: "Mike" }];
  const picks = [];
  games.forEach((g, i) => { if (!g.a) return; picks.push({ user: "me", slot: "g" + g.id, team: g.a, pts: 6 - i }); if (Date.parse(g.kickoff) <= now) picks.push({ user: "u2", slot: "g" + g.id, team: g.b, pts: i + 1 }); });
  return { ok: true, lock: games[5].kickoff, pool: { id: "BOWL26", name: "Bowl test", kind: "bowls", season: 2026, owner: true, extra: {} }, games, members, picks };
}
async function boot(now, tab, noMine) {
  const dom = new JSDOM('<!doctype html><body><main><div id="app"></div></main></body>', { url: "https://davidsolar.dev/fantasy/pools/?p=BOWL26", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, RealDate = w.Date, off = now - RealDate.now();
  w.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + off); } static now() { return RealDate.now() + off; } };
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.fetch = async (u) => ({ ok: true, json: async () => (/hub\.json/.test(String(u)) ? {
    teams: [{ id: "A3", polls: { cfp: { rank: 7 } }, record: { w: 10, l: 2 }, conference: "SEC" }, { id: "B3", polls: {}, record: { w: 8, l: 4 }, conference: "Big Ten" }],
    games: [{ id: "g3", venue: "Camping World Stadium", city: "Orlando, FL", tv: "ABC", home: "B3", away: "A3", market: { details: "A3 -6.5", total: 54.5 } }] } : {}) });
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push(String(e.reason && e.reason.message)));
  w.FK = { cloud: { user: () => ({ id: "me", email: "d@x.com" }), lastEmail: () => "", fromLink: async () => null, map: {}, NFL: {}, nflPost: async () => ({}),
    rpc: async (fn) => (fn === "mm_board" ? (noMine ? Object.assign(board(now), { picks: board(now).picks.filter((k) => k.user !== "me") }) : board(now)) : fn === "mm_remind_get" ? { remind: false, recap: false } : []) } };
  w.eval(src("fantasy-kit/nav.js"));
  w.FK.cloud = Object.assign(w.FK.cloud, {});
  w.eval(src("fantasy-kit/pools-core.js")); w.eval(src("fantasy-kit/wins-core.js")); w.eval(src("fantasy-kit/pools.js"));
  for (let i = 0; i < 100 && !w.document.querySelector("[data-tab]"); i++) await pause(20);
  if (tab) { w.document.querySelector(`[data-tab="${tab}"]`).click(); await pause(50); }
  return { w, errs };
}

test("bowl standings draw mid-season, and a friend's hidden picks don't read as missing", async () => {
  const { w, errs } = await boot(Date.parse("2026-12-23T12:00:00Z"), "standings");
  try {
    const t = w.document.getElementById("app").textContent;
    assert.deepEqual(errs, []);
    assert.match(t, /David/); assert.match(t, /Mike/);
    assert.ok(!/of 5 picked/.test(t), "no line from the 5 teams pool");
    const row = [...w.document.querySelectorAll(".pl-st tbody tr")].find((r) => /Mike/.test(r.textContent)), mike = row.textContent, cells = [...row.cells].map((c) => c.textContent.trim());
    assert.ok(!/of \d+ picked/.test(mike), "his later picks are hidden, not missing: " + mike);
    // Max for him: his points plus every number he hasn't played yet (1..6 minus the 1, 2, 3 already played)
    assert.equal(cells[4], "15", "his max counts the numbers still to play: " + cells.join(" | "));
  } finally { w.close(); }
});

test("the pool page loads before the matchups are set", async () => {
  const { w, errs } = await boot(Date.parse("2026-11-25T12:00:00Z"));
  try {
    assert.deepEqual(errs, []);
    assert.ok(w.document.getElementById("app").textContent.length > 0);
  } finally { w.close(); }
});

test("a tap picks and numbers only that game; the favorites button fills the rest; a hand-set number stays put", async () => {
  const { w, errs } = await boot(Date.parse("2026-12-10T12:00:00Z"), null, true);
  try {
    const app = w.document.getElementById("app");
    const nums = () => [...app.querySelectorAll("select[data-bpts]")].map((s) => s.value);
    assert.match(app.textContent, /Picks save as you go/, "no 'Saved' before any pick");
    app.querySelector('[data-bteam="g1|A1"]').click(); await pause(20);
    assert.deepEqual(nums().filter(Boolean).length, 2, "the picked game gets a number, and the title game holds one");
    assert.equal(app.querySelector('select[data-bpts="g5"]').value, "6", "the title game, not set yet, holds the biggest");
    assert.match(app.textContent, /the biggest numbers are held for it/);
    // set one by hand, then let the favorites fill the rest: the hand-set number survives
    const sel = app.querySelector('select[data-bpts="g1"]'); sel.value = "2"; sel.dispatchEvent(new w.Event("change", { bubbles: true })); await pause(20);
    app.querySelector("[data-bfav]") && app.querySelector("[data-bfav]").click(); await pause(20);
    assert.equal(app.querySelector('select[data-bpts="g1"]').value, "2");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("played games fold into one line and the list starts at the next open game", async () => {
  const { w, errs } = await boot(Date.parse("2026-12-23T12:00:00Z"));
  try {
    const app = w.document.getElementById("app"), fold = app.querySelector(".pl-bdone");
    assert.ok(fold && !fold.open, "folded");
    assert.match(fold.querySelector("summary").textContent, /3 games finished/);
    assert.match(fold.querySelector("summary").textContent, /3-0, 15 points/);
    assert.match(app.textContent, /1st of 2/);
    assert.match(app.textContent, /playoff game fills in as teams advance/);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("reminders: no pick at all means one before the first bowl, then none; a kickoff ESPN hasn't timed reads 'time TBA'", async () => {
  const { w } = await boot(Date.parse("2026-12-10T12:00:00Z"));
  try {
    const P = w.FK.pools, b = board(Date.parse("2026-12-23T12:00:00Z"));
    b.picks = b.picks.filter((k) => k.user !== "me");
    const before = P.status(Object.assign({}, b, { picks: [] }), Date.parse("2026-12-10T12:00:00Z"), "me");
    assert.ok(before.due, "one before the season starts");
    const after = P.status(b, Date.parse("2026-12-23T12:00:00Z"), "me");
    assert.equal(after.tone, "todo"); assert.equal(after.due, null, "no more once games are under way and he hasn't picked");
    const mine = board(Date.parse("2026-12-23T12:00:00Z"));
    mine.games[4].a = "A4"; mine.games[4].b = "B4"; mine.picks = mine.picks.filter((k) => k.slot !== "gg4");
    assert.ok(P.status(mine, Date.parse("2026-12-23T12:00:00Z"), "me").due, "someone who's picking still gets them");
  } finally { w.close(); }
  assert.ok(/time TBA/.test(src("fantasy-kit/pools.js")));
});

test("a bowl card shows each team's rank, record and conference, and where, on what channel and the line", async () => {
  const { w, errs } = await boot(Date.parse("2026-12-10T12:00:00Z"));
  try {
    const t = w.document.getElementById("app").textContent;
    assert.match(t, /No\. 7, 10-2, SEC/); assert.match(t, /8-4, Big Ten/);
    const meta = [...w.document.querySelectorAll(".pl-bmeta")].map((x) => x.textContent).find((x) => /Orlando/.test(x)) || "";
    assert.match(meta, /Camping World Stadium, Orlando, FL/); assert.match(meta, /ABC/);
    // the line in its strip: the book's spread (read off its words when that's all that came) and total, on each side's button too
    const card = meta && [...w.document.querySelectorAll(".pl-bowl")].find((x) => /Orlando/.test(x.textContent));
    const lines = card.querySelector(".bw-lines").textContent.replace(/\s+/g, " ");
    assert.match(lines, /Book\s*A3 −6\.5/); assert.match(lines, /O\/U\s*54\.5/);
    assert.equal(card.querySelector('[data-bteam="g3|A3"] .bw-sp').textContent, "−6.5"); assert.equal(card.querySelector('[data-bteam="g3|B3"] .bw-sp').textContent, "+6.5");
    assert.ok(card.querySelector('.bw-lines a[href="/cfb/#/matchup?a=A3&b=B3&site=n"]'), "a preview link to the hub's matchup page");
    assert.ok(card.querySelector(".bw-badge"), "the bowl's badge");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("a game being played stays at the top of the list, out of the fold; a tap redraws without asking the server", async () => {
  const { w, errs } = await boot(Date.parse("2026-12-22T19:00:00Z"), null, true);
  try {
    const app = w.document.getElementById("app");
    const fold = app.querySelector(".pl-bdone");
    assert.match(fold.querySelector("summary").textContent, /2 games finished/);
    const first = app.querySelector(".pl-bowls > .pl-bowl");
    assert.match(first.textContent, /Bowl 2/); assert.match(first.textContent, /Playing/);
    let calls = 0; const rpc = w.FK.cloud.rpc; w.FK.cloud.rpc = async (...a) => { calls++; return rpc(...a); };
    app.querySelector('[data-bteam="g3|A3"]').click(); await pause(30);
    assert.equal(calls, 0, "picking a team is drawn from the board in hand");
    // the playoff game still waiting on its teams is counted apart from the games you can pick now
    assert.match(app.textContent, /1 of 2 picked \+ 1 to come/);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("bowl pool settings: the recap line has nobody going out, and the next-game card keeps its own layout class", async () => {
  const { w, errs } = await boot(Date.parse("2026-12-23T12:00:00Z"), "settings");
  try {
    const app = w.document.getElementById("app"), t = app.textContent;
    assert.match(t, /Email me a weekly recap\s*Tuesday mornings: the week's results, the standings and what's due/);
    assert.doesNotMatch(t, /went out/);
    assert.equal(app.querySelector(".pl-next"), null, "the home page's Up next grid stays off the settings card");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("the calendar's first bowl (pools-core.js CAL) is the first game the pool covers (Dec 15, not the FCS Celebration Bowl's Dec 12)", () => {
  assert.match(src("fantasy-kit/pools-core.js"), /bowlsSet: "2026-12-06", bowls: "2026-12-15", cfpR1: "2026-12-18"/);
});

test("standings: an initials disc and You on your row, the gap to the leader under the points, and where you stand above the table", async () => {
  const { w, errs } = await boot(Date.parse("2026-12-23T12:00:00Z"), "standings");
  try {
    const d = w.document, rows = [...d.querySelectorAll(".pl-st tbody tr")];
    assert.equal(rows.length, 2);
    const mine = rows.find((r) => r.classList.contains("me")), other = rows.find((r) => !r.classList.contains("me"));
    assert.equal(mine.querySelector(".pl-av.me").textContent, "DA"); assert.equal(mine.querySelector(".pl-you").textContent, "You");
    assert.equal(other.querySelector(".pl-av").textContent, "MI"); assert.ok(!other.querySelector(".pl-you"));
    // David took the three winners at 6, 5 and 4: 15 points to Mike's 0
    assert.equal(mine.querySelector(".pl-pts b").textContent, "15"); assert.equal(mine.querySelector(".pl-pts small").textContent, "Leader");
    assert.equal(other.querySelector(".pl-pts small").textContent, "-15");
    assert.equal(d.querySelector(".pl-where").textContent, "You lead by 15.");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("standings before anything has scored: no gap, no line above the table", async () => {
  const { w, errs } = await boot(Date.parse("2026-12-10T12:00:00Z"), "standings");
  try {
    const d = w.document;
    assert.ok(d.querySelector(".pl-st .pl-av"), "the discs are there from the start");
    assert.ok(!d.querySelector(".pl-pts small") && !d.querySelector(".pl-where"));
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("scores: the game your pick is in is marked", async () => {
  const { w, errs } = await boot(Date.parse("2026-12-23T12:00:00Z"), "games");
  try {
    const d = w.document, mine = [...d.querySelectorAll(".pl-gm.mine")];
    assert.ok(mine.length > 0, "at least one game carries your pick");
    assert.ok(mine.every((a) => a.querySelector(".pl-gmine").textContent === "Your pick" && a.querySelector(".pl-gchip.me")));
    assert.ok([...d.querySelectorAll(".pl-gm:not(.mine)")].every((a) => !a.querySelector(".pl-gchip.me")));
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

// from the dry run against last season's real slate: two entries level on points, split by the tiebreak
test("standings: level on points but behind on the tiebreak reads Level, not Leader", async () => {
  const dom = new JSDOM('<!doctype html><body><main><div id="app"></div></main></body>', { url: "https://davidsolar.dev/fantasy/pools/?p=BOWL26", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.fetch = async () => ({ ok: true, json: async () => ({}) });
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message));
  const games = [{ id: "g0", round: 0, label: "Bowl", kickoff: "2020-12-20T18:00:00Z", a: "A0", b: "B0", ap: 21, bp: 14, w: "A0", final: true }, { id: "g1", round: 4, label: "Title", kickoff: "2021-01-10T18:00:00Z", a: "A1", b: "B1", ap: 27, bp: 21, w: "A1", final: true }];
  const picks = [].concat(...["me", "u2"].map((u) => [{ user: u, slot: "gg0", team: "A0", pts: 1 }, { user: u, slot: "gg1", team: "A1", pts: 2 }]), [{ user: "me", slot: "tb", team: "60" }, { user: "u2", slot: "tb", team: "48" }]);
  const bd = { ok: true, lock: games[1].kickoff, pool: { id: "BOWL26", name: "Tie", kind: "bowls", season: 2020, owner: true, extra: {} }, games, members: [{ id: "me", name: "David", me: true }, { id: "u2", name: "Mike" }], picks };
  w.FK = { cloud: { user: () => ({ id: "me", email: "d@x.com" }), lastEmail: () => "", fromLink: async () => null, map: {}, NFL: {}, nflPost: async () => ({}), rpc: async (fn) => (fn === "mm_board" ? bd : fn === "mm_remind_get" ? { remind: false, recap: false } : []) } };
  w.eval(src("fantasy-kit/nav.js")); w.eval(src("fantasy-kit/pools-core.js")); w.eval(src("fantasy-kit/wins-core.js")); w.eval(src("fantasy-kit/pools.js"));
  for (let i = 0; i < 100 && !w.document.querySelector("[data-tab]"); i++) await pause(20);
  w.document.querySelector('[data-tab="standings"]').click(); await pause(50);
  try {
    const rows = [...w.document.querySelectorAll(".pl-st tbody tr")].map((r) => [r.cells[0].textContent.trim(), /Mike/.test(r.textContent) ? "Mike" : "David", r.querySelector(".pl-pts b").textContent, r.querySelector(".pl-pts small").textContent]);
    assert.deepEqual(rows, [["1", "Mike", "3", "Leader"], ["2", "David", "3", "Level"]], "the title game totaled 48: Mike's 48 beats David's 60");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("picks save themselves: taps close together go out as one save, and the board in hand keeps them", async () => {
  const { w, errs } = await boot(Date.parse("2026-12-10T12:00:00Z"), null, true);
  try {
    const app = w.document.getElementById("app"), calls = [], rpc = w.FK.cloud.rpc;
    w.FK.cloud.rpc = async (fn, a) => { calls.push([fn, a]); return fn === "mm_save_bowls" ? { ok: true, saved: a.p_picks.length } : rpc(fn, a); };
    assert.ok(!app.querySelector("[data-bsave]"), "no Save button");
    app.querySelector('[data-bteam="g1|A1"]').click(); await pause(20);
    app.querySelector('[data-bteam="g2|B2"]').click(); await pause(900);
    const saves = calls.filter((c) => c[0] === "mm_save_bowls");
    assert.equal(saves.length, 1);
    assert.equal(saves[0][1].p_picks.filter((x) => x.team).map((x) => x.team).sort().join(","), "A1,B2");
    assert.match(app.querySelector("[data-savestate]").textContent, /Saved/);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("one at a time: a tap moves to the next open game; the end has a summary", async () => {
  const { w, errs } = await boot(Date.parse("2026-12-10T12:00:00Z"), null, true);
  try {
    const app = w.document.getElementById("app");
    app.querySelector('[data-bwmode="step"]').click(); await pause(20);
    assert.match(app.querySelector(".bw-step .pl-bowl").textContent, /Bowl 0/);
    app.querySelector('.bw-step [data-bteam="g0|A0"]').click(); await pause(500);
    assert.match(app.querySelector(".bw-step .pl-bowl").textContent, /Bowl 1/);
    for (let i = 0; i < 4; i++) { const b = app.querySelector(".bw-step [data-bteam]:not([disabled])"); if (b) { b.click(); await pause(450); } }
    assert.ok(app.querySelector(".bw-done"), "every open game picked: the summary");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("game day: the live card shows the game on now with your pick, and the next kickoff", async () => {
  const { w, errs } = await boot(Date.parse("2026-12-22T19:00:00Z"));
  try {
    const live = w.document.querySelector(".bw-live").textContent;
    assert.match(live, /Live now/); assert.match(live, /Bowl 2/); assert.match(live, /Your pick/);
    assert.match(live, /Next kickoff/); assert.match(live, /Bowl 3/);
    w.document.querySelector('[data-tab="standings"]').click(); await pause(50);
    assert.ok(w.document.querySelector(".bw-live"), "on Standings too");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("the race: an entry that can't reach the leader reads Out, and your card says who can still finish first", async () => {
  // Dec 24: games 0-2 went your way (15 points); Mike's numbers 1 to 4 are played, so his max is 11
  const { w, errs } = await boot(Date.parse("2026-12-24T13:00:00Z"), "standings");
  try {
    assert.deepEqual(errs, []);
    const d = w.document, race = d.querySelector(".bw-race");
    assert.ok(race, "a race card under the standings");
    assert.match(race.textContent, /Your race/);
    assert.match(race.textContent, /1 of 2 entries can still finish first/);
    const mike = [...d.querySelectorAll(".pl-st tbody tr")].find((r) => /Mike/.test(r.textContent));
    assert.equal(mike.querySelector(".pl-otd").textContent.trim(), "Out");
  } finally { w.close(); }
});

test("the race: a game that decides it says which team to root for, with your chance either way", async () => {
  // after the first bowl: you lead 6-0, and Mike's hidden numbers (2 to 6) could still pass you
  const { w, errs } = await boot(Date.parse("2026-12-21T12:00:00Z"), "standings");
  try {
    assert.deepEqual(errs, []);
    const race = w.document.querySelector(".bw-race");
    assert.ok(race, "a race card");
    assert.match(race.textContent, /Everyone can still finish first/);
    const items = [...race.querySelectorAll(".bw-rc li")].map((li) => li.textContent);
    assert.ok(items.length >= 1 && items.length <= 3, "up to three games: " + items.length);
    items.forEach((t) => assert.match(t, /Root for [\s\S]+ if they win,[\s\S]+ if not/));
    assert.match(items[0], /Bowl 1/, "the biggest number left (your 5 on Bowl 1) matters most");
  } finally { w.close(); }
});
