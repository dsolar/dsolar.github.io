// NFL pick'em's week view (pickem/app.js drawPicks): what's on now and what's still open come before the finished
// games, and one line sums up the week
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.parse("2026-11-29T15:00:00Z");
const G = (id, away, home, h, o) => Object.assign({ id, away, home, kickoff: new Date(T0 + h * 3600e3).toISOString(), spread: -3, locked: h <= 0, final: false, pick: null, result: null, homeScore: null, awayScore: null }, o || {});
const games = (some) => [
  G("g1", "GB", "LAR", -90, { final: true, pick: "home", result: 1, homeScore: 26, awayScore: 13 }),
  G("g2", "CHI", "DET", -70, { final: true, pick: "home", result: 0, homeScore: 35, awayScore: 39 }),
  G("g3", "KC", "BUF", -1, { pick: "away", homeScore: 7, awayScore: 3 }),
  G("g4", "ATL", "MIN", 3, { pick: some ? "home" : null }), G("g5", "BAL", "HOU", 3), G("g6", "NO", "CIN", 6),
];
async function boot(board) {
  const html = read("pickem/index.html"), body = html.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, "");
  const dom = new JSDOM("<!doctype html><html><head></head><body>" + body + "</body></html>", { url: "https://davidsolar.dev/pickem/", runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message));
  w.DSAccount = { me: () => ({ id: "me" }), cloud: async () => ({ rpc: async (fn) => (fn === "pk_board" ? board : fn === "pk_remind_get" ? { remind: false } : []) }) };
  w.eval(read("pickem/app.js"));
  for (let i = 0; i < 100 && !w.document.querySelector(".week h2"); i++) await pause(20);
  return { w, d: w.document, errs };
}
const board = (gs) => ({ season: 2026, stype: 2, week: 12, weeks: [{ stype: 2, week: 12 }], games: gs, me: { w: 9, l: 7, p: 0 } });

test("the week leads with what's on and what's open; finished games go last, each group under its own heading", async () => {
  const { w, d, errs } = await boot(board(games(true)));
  try {
    assert.deepEqual([...d.querySelectorAll(".gsec")].map((h) => h.textContent.replace(/\s+/g, " ").trim()), ["On now 1", "Still open 3", "Final 2"]);
    assert.deepEqual([...d.querySelectorAll("article.game")].map((a) => a.dataset.g), ["g3", "g4", "g5", "g6", "g1", "g2"]);
    assert.equal(d.querySelectorAll(".gwrap > .games").length, 3);
    const sum = d.querySelector(".wksum").textContent.replace(/\s+/g, " ");
    assert.match(sum, /^1-1 this week · 2 of 3 open games still to pick · next lock \w{3} \d/);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("one kind of game only: no headings; everything picked says so", async () => {
  const gs = games(false).slice(3).map((g) => Object.assign(g, { pick: "home" }));
  const { w, d, errs } = await boot(board(gs));
  try {
    assert.equal(d.querySelectorAll(".gsec").length, 0);
    assert.equal(d.querySelector(".wksum").textContent.replace(/\s+/g, " "), "all 3 open games picked");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("the page shows two games across on a wide screen and keeps room for the picks bar", () => {
  const css = read("pickem/index.html");
  assert.match(css, /@media \(min-width:1000px\)\{\.wrap\{max-width:1080px\}\.games\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\}/);
  assert.match(css, /\.gwrap\{margin:0 0 110px\}/);
});
