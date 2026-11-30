// The group's next game, nudged (supabase/functions/fk-clock poolNudges, tools/fantasykit_pools_nudge.sql): the owner
// hears when the calendar opens a game the group hasn't started. The calendar is shared with the Pools pages
// (pools-core.js upNextAt); the owner's switch and the link's landing are on the pool page (fantasy-kit/pools.js).
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8"), pause = (ms) => new Promise((r) => setTimeout(r, ms));
const P = require("../fantasy-kit/pools-core.js");
const at = (d) => Date.parse(d + "T17:00:00Z");

test("the shared calendar: what's open on a few days, in the order a nudge picks from", () => {
  assert.deepEqual(P.upNextAt(at("2026-12-10")).map((u) => u.key), ["bowls", "cfpo"]);
  assert.deepEqual(P.upNextAt(at("2027-03-15")).map((u) => u.key), ["bracket", "survivor", "five", "mmff"]);
  assert.deepEqual(P.upNextAt(at("2027-04-10")), []);
  assert.deepEqual(P.upNextAt(at("2027-06-15")).map((u) => u.key), ["slam"]);   // a Slam draft: a wins pool, which the nudge leaves alone
  // every window ends after it starts, and names a game the Pools page has
  const pools = src("fantasy-kit/pools.js");
  for (const u of P.UP_NEXT) { assert.ok(P.day0(u.until) > P.day0(u.from), `${u.key} ${u.from}`); assert.match(pools, new RegExp(`key: "${u.key}"`)); }
});

test("the job: one game per pool, not its own, not one already sent, a week apart, daytime, through the shared sender", () => {
  const fn = src("supabase/functions/fk-clock/index.ts"), job = fn.slice(fn.indexOf("async function poolNudges"), fn.indexOf("async function poolInvites"));
  assert.match(job, /P\.upNextAt\(now\)/);
  assert.match(job, /open\.find\(\(u\) => u\.key !== x\.kind && !sent\.has\(u\.key\)\)/);
  assert.match(job, /if \(x\.last && now - x\.last < 6\.5 \* 864e5\) continue;/);
  assert.match(job, /et\.getHours\(\) < 9 \|\| et\.getHours\(\) >= 20/);
  assert.match(job, /rpc\("mm_nudge_claim"/);
  assert.match(job, /pushSubs\(token, x\.push,/);
  assert.match(job, /&tab=settings&next=\$\{encodeURIComponent\(x\.up\.key\)\}/);
  assert.match(fn, /const nudges = await poolNudges\(token\)/);
  const sql = src("tools/fantasykit_pools_nudge.sql");
  assert.match(sql, /coalesce\(\(p\.extra ->> 'nudge'\)::boolean, true\)/);
  assert.match(sql, /jsonb_array_length\(coalesce\(p\.extra -> 'next', '\[\]'::jsonb\)\) = 0/);
  assert.match(sql, /primary key \(pool, kind\)/);
});

async function boot(url, extra) {
  const dom = new JSDOM('<!doctype html><body><main><div id="app"></div></main></body>', { url, runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, RealDate = w.Date, off = at("2026-12-10") - RealDate.now();
  w.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + off); } static now() { return RealDate.now() + off; } };
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.fetch = async () => ({ ok: true, json: async () => ({}) });
  const errs = [], calls = []; w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push(String(e.reason && e.reason.message)));
  const games = [0, 1].map((i) => ({ id: "g" + i, round: 0, label: "Bowl " + i, kickoff: new Date(Date.parse("2026-12-20T18:00:00Z") + i * 864e5).toISOString(), a: "A" + i, b: "B" + i, ap: null, bp: null, w: null, final: false }));
  const board = { ok: true, lock: games[1].kickoff, pool: { id: "BOWL26", name: "The guys", kind: "bowls", season: 2026, owner: true, extra: Object.assign({}, extra) }, games, members: [{ id: "me", name: "David", me: true, owner: true }, { id: "u2", name: "Mike" }], picks: [], links: [] };
  w.FK = { cloud: { user: () => ({ id: "me", email: "d@x.com" }), lastEmail: () => "", fromLink: async () => null, map: {}, NFL: {}, nflPost: async () => ({}),
    rpc: async (fn, a) => { calls.push([fn, a]); if (fn === "mm_pool_extra") { Object.assign(board.pool.extra, a.p_set); return { ok: true }; } return fn === "mm_board" ? board : fn === "mm_remind_get" ? { remind: false, recap: false } : []; } } };
  w.eval(src("fantasy-kit/nav.js")); w.eval(src("fantasy-kit/pools-core.js")); w.eval(src("fantasy-kit/wins-core.js")); w.eval(src("fantasy-kit/pools.js"));
  for (let i = 0; i < 100 && !w.document.querySelector("[data-tab]"); i++) await pause(20);
  await pause(40);
  return { w, d: w.document, errs, calls };
}

test("a nudge's link opens the pool's Settings with that game picked in Next game for this group", async () => {
  const { w, d, errs } = await boot("https://davidsolar.dev/pools/bowls/?p=BOWL26&tab=settings&next=nflpo");
  try {
    assert.equal(d.querySelector('[data-tab][aria-selected="true"]').dataset.tab, "settings");
    assert.equal(d.querySelector("#pl-spawn select[name=kind]").value, "nflpo");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("the owner's switch: on unless turned off, and it saves", async () => {
  const { w, d, errs, calls } = await boot("https://davidsolar.dev/pools/bowls/?p=BOWL26&tab=settings");
  try {
    const box = d.querySelector("[data-nudge]");
    assert.ok(box && box.checked, "on by default");
    assert.match(box.closest("label").textContent, /Tell me when it's time for the group's next game/);
    box.checked = false; box.dispatchEvent(new w.Event("change", { bubbles: true })); await pause(80);
    assert.equal(JSON.stringify(calls.find((c) => c[0] === "mm_pool_extra")[1]), JSON.stringify({ p_pool: "BOWL26", p_set: { nudge: false } }));
    assert.equal(d.querySelector("[data-nudge]").checked, false);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});
