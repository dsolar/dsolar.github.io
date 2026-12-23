// The home page's scoreboard strip (assets/scoreboard.js): what Tonight leaves out and counts, and the third button
// (Guillotine while the league is playing, Pools for someone in one that's on, otherwise neither)
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const src = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const NOW = Date.parse("2026-12-23T23:00:00Z");   // 6 PM in Boston
const team = (id, abbr, homeAway, score) => ({ homeAway, score, team: { id, abbreviation: abbr, shortDisplayName: abbr }, records: [{ type: "total", summary: "9-3" }] });
const ev = (id, date, away, home, state, extra) => ({ id, date, season: { type: 2 }, status: { type: { state, completed: state === "post", shortDetail: state === "in" ? "Q2 5:00" : "" } },
  competitions: [Object.assign({ competitors: [team(...away), team(...home)], status: { type: { state, completed: state === "post", shortDetail: state === "in" ? "Q2 5:00" : "" } } }, extra)] });
const BOWLS = [
  ev("501", "2026-12-23T22:30:00Z", ["11", "UTSA", "away", "7"], ["12", "AFA", "home", "3"], "in", { notes: [{ headline: "Armed Forces Bowl" }] }),
  ev("502", "2026-12-24T02:00:00Z", ["13", "LIB", "away", "0"], ["14", "UNM", "home", "0"], "pre", { notes: [{ headline: "Frisco Bowl" }] })].map((e) => Object.assign(e, { season: { type: 3 } }));
const pool = { ok: true, pool: { id: "B1", kind: "bowls", name: "Bowl Season", season: 2026 }, members: [{ id: "me", name: "David", me: true }, { id: "u2", name: "Nick Smith" }, { id: "u3", name: "Mike" }],
  games: [{ id: "500", round: 0, label: "Cure Bowl", kickoff: "2026-12-20T18:00:00Z", a: "1", b: "2", ap: 21, bp: 7, w: "1", final: true },
    { id: "501", round: 0, label: "Armed Forces Bowl", kickoff: "2026-12-23T22:30:00Z", a: "11", b: "12", final: false }, { id: "502", round: 0, label: "Frisco Bowl", kickoff: "2026-12-24T02:00:00Z", a: "13", b: "14", final: false }],
  picks: [["me", "500", "1", 1], ["u2", "500", "1", 3], ["u3", "500", "2", 2], ["me", "501", "11", 3], ["u2", "501", "12", 1], ["u3", "501", "11", 1], ["me", "502", "13", 2]].map(([user, g, t, pts]) => ({ user, slot: "g" + g, team: t, pts })) };

async function boot({ now = NOW, alive = 1, feed = null, saved = null, query = "" } = {}) {
  const dom = new JSDOM("<!doctype html><body></body>", { url: "https://davidsolar.dev/" + query, runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window, D = w.Date, off = now - D.now();
  w.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + off); } static now() { return D.now() + off; } };
  Object.defineProperty(w.document, "visibilityState", { value: "visible" });
  w.document.body.innerHTML = src("index.html").match(/<aside class="ticker"[\s\S]*?<\/aside>/)[0];
  if (saved) w.localStorage.setItem("ticker-view", saved);
  const at = (days) => new Date(now + days * 864e5).toISOString();
  w.fetch = async (u) => {
    u = String(u);
    let d = {};
    if (/guillotine\/data\.json/.test(u)) d = { season: 2026, teams: Array.from({ length: 5 }, (_, i) => (i < alive ? { name: "T" + i } : { name: "T" + i, out: i })) };
    else if (/nba\/teams\/bos\/schedule/.test(u)) d = { events: [ev("1", at(0.05), ["9", "POR", "away"], ["2", "BOS", "home"], "pre")] };
    else if (/mlb\/teams\/bos\/schedule/.test(u)) d = { events: [ev("2", at(90), ["2", "BOS", "away"], ["8", "SEA", "home"], "pre")] };
    else if (/nhl\/teams\/bos\/schedule/.test(u)) d = { events: [ev("3", at(3), ["7", "NYI", "away"], ["1", "BOS", "home"], "pre")] };
    else if (/college-football\/teams\/103\/schedule/.test(u)) d = { events: [ev("4", at(-30), ["103", "BC", "away"], ["6", "CLEM", "home"], "post")] };
    else if (/college-football\/scoreboard\?dates=20261223/.test(u)) d = { events: BOWLS };
    return { ok: true, json: async () => JSON.parse(JSON.stringify(d)) };
  };
  w.eval(src("fantasy-kit/pools-core.js"));
  if (feed) w.Mine = { GAME: { bowls: ["Bowl pick'em", "bowls"] }, dueText: () => "Wed 9 PM", feed: async () => feed(w) };
  w.eval(src("assets/scoreboard.js"));
  await new Promise((r) => setTimeout(r, 120));
  const btn = (v) => w.document.querySelector(`[data-view="${v}"]`);
  return { w, btn, text: () => w.document.getElementById("scoreboard-list").textContent, note: () => w.document.getElementById("scoreboard-note").textContent };
}
const feedOf = (board) => (w) => ({ mm: [{ id: "B1", kind: "bowls", name: "Bowl Season", members: 3 }], pk: [], wn: [], st: { mm: [w.FK.pools.status(board, w.Date.now(), null)], pk: null, wn: [] }, boards: { B1: board } });

test("Tonight counts every game today, and leaves out offseason teams and games over a week off", async () => {
  const p = await boot({ now: Date.parse("2026-12-23T20:00:00Z") });
  try {
    assert.match(p.text(), /POR/); assert.match(p.text(), /NYI/); assert.match(p.text(), /UTSA/);
    assert.ok(!/SEA/.test(p.text()), "the opener in March"); assert.ok(!/Offseason/.test(p.text()));
  } finally { p.w.close(); }
});
test("signed out with the league over: Tonight and Last night only, even if Guillotine was the saved view", async () => {
  const p = await boot({ saved: "guillotine" });
  try { assert.ok(p.btn("guillotine").hidden && p.btn("pools").hidden); assert.equal(p.btn("tonight").getAttribute("aria-pressed"), "true"); } finally { p.w.close(); }
});
test("while the league is playing, Guillotine is the third button; not in the summer", async () => {
  const p = await boot({ alive: 3 });
  try { assert.ok(!p.btn("guillotine").hidden && p.btn("pools").hidden); } finally { p.w.close(); }
  const q = await boot({ alive: 3, now: Date.parse("2027-06-01T15:00:00Z") });
  try { assert.ok(q.btn("guillotine").hidden); } finally { q.w.close(); }
});
test("in a bowl pool: the standings, then today's bowls with who has which side", async () => {
  const p = await boot({ feed: feedOf(pool), query: "?ticker=pools" });
  try {
    assert.ok(!p.btn("pools").hidden && p.btn("guillotine").hidden);
    assert.equal(p.btn("pools").getAttribute("aria-pressed"), "true");
    assert.match(p.text(), /Bowl Season1 of 3 played1\. Nick Smith32\. You1/);
    assert.match(p.text(), /AFA: Nick 1 · UTSA: You 3, Mike 1|UTSA: You 3, Mike 1 · AFA: Nick 1/);
    assert.match(p.text(), /LIB: You 2/); assert.equal(p.note(), "1 live");
  } finally { p.w.close(); }
});
test("a pool that's finished doesn't bring the button up", async () => {
  const done = JSON.parse(JSON.stringify(pool)); done.games.forEach((g) => { g.final = true; g.w = g.a; });
  const p = await boot({ feed: feedOf(done) });
  try { assert.ok(p.btn("pools").hidden); } finally { p.w.close(); }
});
