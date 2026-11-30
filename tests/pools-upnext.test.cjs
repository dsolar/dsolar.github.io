// Pools' "Up next" card (fantasy-kit/pools.js UP_NEXT): one game to set up now, by the calendar, all year. Checked on
// the Pools home, signed out, on dates through the season: each window shows the game it should, and the gaps are gaps.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8"), pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function upNextOn(day) {
  const dom = new JSDOM('<!doctype html><body><main><div id="app"></div></main></body>', { url: "https://davidsolar.dev/pools/", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, RealDate = w.Date, off = Date.parse(day + "T17:00:00Z") - RealDate.now();
  w.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + off); } static now() { return RealDate.now() + off; } };
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.fetch = async () => ({ ok: true, json: async () => ({}) });
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push(String(e.reason && e.reason.message)));
  w.FK = { cloud: { user: () => null, lastEmail: () => "", fromLink: async () => null, map: {}, NFL: {}, nflPost: async () => ({}), rpc: async () => [] } };
  w.eval(src("fantasy-kit/nav.js")); w.eval(src("fantasy-kit/pools-core.js")); w.eval(src("fantasy-kit/wins-core.js")); w.eval(src("fantasy-kit/pools.js"));
  for (let i = 0; i < 100 && !w.document.querySelector(".pl-sbar, .pl-next, [data-make]"); i++) await pause(20);
  await pause(30);
  const card = w.document.querySelector(".pl-next");
  const out = { title: card ? card.querySelector("h2").textContent : null, text: card ? card.querySelector("p").textContent : "", errs };
  w.close();
  return out;
}

test("Up next follows the calendar through the year", async () => {
  const want = [
    ["2026-11-29", "Bowl pick'em"],
    ["2026-12-10", "Bowl pick'em"],
    ["2026-12-16", "College Football Playoff bracket"],
    ["2027-01-12", "NFL playoff bracket"],
    ["2027-01-20", "Super Bowl prop sheet"],
    ["2027-02-20", "March Madness bracket"],
    ["2027-03-15", "March Madness bracket"],         // the field is out
    ["2027-03-17", "March Madness bracket"],         // during the Opening Round, before the lock
    ["2027-03-20", null],                            // the tournament is on: nothing new to start
    ["2027-04-10", null],                            // April: nothing opens
    ["2027-05-15", "Roland Garros Slam draft"],      // the two weeks before each Slam
    ["2027-06-15", "Wimbledon Slam draft"],
    ["2027-08-15", "NFL survivor"],                  // the next NFL season
  ];
  for (const [day, title] of want) {
    const r = await upNextOn(day);
    assert.deepEqual(r.errs, [], day);
    assert.equal(r.title, title, `${day}: ${r.title} (${r.text})`);
  }
});

test("once the field is out, the card says when the Opening Round starts and when brackets lock", async () => {
  const r = await upNextOn("2027-03-15");
  assert.equal(r.text, "The field is out. The Opening Round starts Mar 16, and brackets lock at the first Round of 64 tip, Mar 18.");
});
