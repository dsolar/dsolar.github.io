// The March Madness Calcutta's pool page (fantasy-kit/pools.js) against a stand-in server: the owner starts the
// auction, the block shows the lot, its bid and clock, a tap bids, the clock running out asks the server to close the
// lot, and the standings and settings draw. The real rules run in tools/fantasykit_pools_calcutta.sql.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, "..");
const src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const g = (id, round, a, b, as, bs, w) => ({ id, round, region: "East", day: "2027-03-19", tip: "2027-03-19T16:00:00Z", a, b, as, bs, w: w || null, final: !!w });
const games = (w = {}) => [
  g("ff", 0, "F1", "F2", 16, 16, w.ff),
  g("r1a", 1, "T1", "F1", 1, 16, w.r1a), g("r1b", 1, "T8", "T9", 8, 9, w.r1b),
  g("r1c", 1, "T5", "T12", 5, 12, w.r1c), g("r1d", 1, "T4", "T13", 4, 13, w.r1d),
];
const teams = { T1: { n: "Duke", r: [1, 0.98, 0.8, 0.6, 0.4, 0.3, 0.2] }, T8: { n: "Iowa", r: [1, 0.5, 0.1, 0.04, 0.02, 0.01, 0] }, T9: { n: "Utah", r: [1, 0.5, 0.1, 0.04, 0.02, 0.01, 0] },
  T5: { n: "Kansas", r: [1, 0.7, 0.4, 0.2, 0.1, 0.05, 0.02] }, T12: { n: "Yale", r: [1, 0.3, 0.1, 0.03, 0.01, 0, 0] }, T4: { n: "Baylor", r: [1, 0.8, 0.5, 0.25, 0.12, 0.06, 0.03] },
  T13: { n: "Vermont", r: [1, 0.2, 0.05, 0.01, 0, 0, 0] }, F1: { n: "Howard", r: [0.5, 0.01, 0, 0, 0, 0, 0] }, F2: { n: "Wagner", r: [0.5, 0.01, 0, 0, 0, 0, 0] } };

// a tiny stand-in for the database's auction: enough to drive the page
function server(opts = {}) {
  const S = { calls: [], cal: Object.assign({ pay: [0.5, 1, 2, 4, 8, 20], open: 30, reset: 12, order: "random", state: "setup", seq: 1 }, opts.cal || {}), games: opts.games || games(), owner: opts.owner !== false, now: () => Date.now() };
  const reply = () => ({ ok: true, now: new Date(S.now()).toISOString(), cal: JSON.parse(JSON.stringify(S.cal)) });
  S.rpc = async (fn, a) => {
    S.calls.push([fn, JSON.parse(JSON.stringify(a || {}))]);
    if (fn === "mm_board") return { ok: true, now: new Date(S.now()).toISOString(), projected: !!opts.projected, pool: { id: "CALC27", name: "Office Calcutta", kind: "calcutta", season: 2027, owner: S.owner, extra: { cal: JSON.parse(JSON.stringify(S.cal)) } },
      games: S.games, members: [{ id: "me", name: "David", me: true, owner: S.owner }, { id: "bea", name: "Bea", owner: !S.owner }], picks: [], log: [] };
    if (fn === "mm_remind_get") return { remind: false, recap: false };
    if (fn === "mm_cal_state") {
      const l = S.cal.live;
      if (S.cal.state === "live" && l && Date.parse(l.ends) <= S.now()) {
        if (l.bid) S.cal.sold = Object.assign({}, S.cal.sold, { [l.lot]: { u: l.by, n: null, p: l.bid, at: new Date().toISOString(), how: "bid" } });
        const q = S.cal.queue || [];
        S.cal.live = q.length ? { lot: q[0], bid: 0, by: null, ends: new Date(S.now() + 30000).toISOString() } : null;
        S.cal.queue = q.slice(1); if (!q.length) S.cal.state = "done"; S.cal.seq++;
      }
      return reply();
    }
    if (fn === "mm_cal_bid") {
      const l = S.cal.live;
      if (a.p_amount <= l.bid) return Object.assign(reply(), { error: `The bid is already $${l.bid}.` });
      Object.assign(l, { bid: a.p_amount, by: "me", ends: new Date(Math.max(Date.parse(l.ends), S.now() + 12000)).toISOString() }); S.cal.seq++;
      return reply();
    }
    if (fn === "mm_cal_admin") {
      if (a.p_do === "start") { S.cal.state = "live"; S.cal.queue = ["T4", "T5"]; S.cal.live = { lot: "T1", bid: 0, by: null, ends: new Date(S.now() + 30000).toISOString() }; }
      if (a.p_do === "settings") Object.assign(S.cal, a.p_args);
      if (a.p_do === "pause") { S.cal.state = "paused"; S.cal.live.left = 20000; }
      S.cal.seq++;
      return reply();
    }
    return [];
  };
  return S;
}

async function boot(S, tab) {
  const dom = new JSDOM('<!doctype html><body><main><div id="app"></div></main></body>', { url: "https://davidsolar.dev/pools/calcutta/?p=CALC27", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.fetch = async (u) => ({ ok: true, json: async () => (/cbb\/data\/teams\.json/.test(String(u)) ? { teams } : {}) });
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push(String(e.reason && e.reason.message)));
  w.FK = { cloud: { user: () => ({ id: "me", email: "d@x.com" }), lastEmail: () => "", fromLink: async () => null, map: {}, NFL: {}, nflPost: async () => ({}), rpc: S.rpc,
    // the realtime nudge: the test sends it by hand (S.nudge)
    listen: (topic, fn) => { S.topic = topic; S.nudge = fn; return { live: () => true, close() {} }; } } };
  w.eval(src("fantasy-kit/nav.js"));
  w.eval(src("fantasy-kit/pools-core.js")); w.eval(src("fantasy-kit/wins-core.js")); w.eval(src("fantasy-kit/pools.js"));
  for (let i = 0; i < 100 && !w.document.querySelector("[data-tab]"); i++) await pause(20);
  if (tab) { w.document.querySelector(`[data-tab="${tab}"]`).click(); await pause(60); }
  return { w, errs, app: w.document.getElementById("app") };
}

test("before the auction: every lot with its value, and the owner's start button starts it", async () => {
  const S = server(), { w, errs, app } = await boot(S);
  try {
    assert.deepEqual(errs, []);
    assert.match(app.textContent, /Auction/);
    const lots = [...app.querySelectorAll(".cal-reg li")].map((li) => li.querySelector(".cal-ln").textContent);
    assert.deepEqual(lots, ["Duke", "Baylor", "Kansas", "Iowa", "Utah", "Yale", "Vermont", "Howard or Wagner"], "by seed, the Opening Round pair as one lot");
    assert.match(app.querySelector(".cal-reg li .cal-v").textContent, /%$/, "Duke's value from the sim");
    app.querySelector('[data-caldo="start"]').click(); await pause(60);
    assert.ok(S.calls.some(([f, a]) => f === "mm_cal_admin" && a.p_do === "start"));
    const block = app.querySelector(".cal-block");
    assert.ok(block, "the block is up");
    assert.match(block.querySelector(".cal-name").textContent, /Duke/);
    assert.match(block.textContent, /No bids/);
    assert.ok(+block.querySelector(".cal-sec").textContent > 25, "the clock counts from 30");
  } finally { w.close(); }
});

test("a member waits for the owner; a bid tap bids, and a too-low bid says why", async () => {
  const S = server({ owner: false }), { w, errs, app } = await boot(S);
  try {
    assert.match(app.textContent, /Bea starts the auction/);
    assert.equal(app.querySelector('[data-caldo="start"]'), null);
    assert.equal(S.topic, "mm:CALC27", "the page listens for the pool's nudges");
    S.cal = Object.assign(S.cal, { state: "live", queue: ["T4"], live: { lot: "T1", bid: 0, by: null, ends: new Date(Date.now() + 30000).toISOString() } }); S.cal.seq++;
    S.nudge("cal", { seq: S.cal.seq }); await pause(60);
    const first = app.querySelector("[data-calbid]");
    assert.equal(first.textContent, "$1");
    first.click(); await pause(60);
    assert.ok(S.calls.some(([f, a]) => f === "mm_cal_bid" && a.p_lot === "T1" && a.p_amount === 1));
    assert.match(app.querySelector(".cal-by").textContent, /You have the high bid/);
    assert.match(app.textContent, /You're winning this one/);
    // someone tops it; then a bid of our own that's too low
    assert.equal(app.querySelector("#cal-amt"), null, "no bid box while you're the high bidder");
    S.cal.live.bid = 40; S.cal.live.by = "bea"; S.cal.seq++;
    S.nudge("cal", { seq: S.cal.seq }); await pause(60);
    assert.match(app.querySelector(".cal-by").textContent, /High bid: Bea/);
    const f = app.querySelector("#cal-bidf"); f.elements.amt.value = "40"; f.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await pause(60);
    assert.match(app.querySelector(".cal-msg").textContent, /already \$40/);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("when the clock runs out the page asks the server, and says who got the team", async () => {
  const S = server({ cal: { state: "live", queue: ["T4"], live: { lot: "T1", bid: 25, by: "bea", ends: new Date(Date.now() + 600).toISOString() } } });
  const { w, errs, app } = await boot(S);
  try {
    assert.match(app.querySelector(".cal-name").textContent, /Duke/);
    await pause(1600);
    assert.ok(S.calls.filter(([f]) => f === "mm_cal_state").length >= 1, "asked the server at zero");
    assert.match(app.querySelector(".cal-name").textContent, /Baylor/, "the next lot is up");
    assert.match(app.querySelector(".cal-msg").textContent, /Duke sold to Bea for \$25/);
    assert.match(app.querySelector(".cal-side").textContent, /Just sold[\s\S]*Duke[\s\S]*\$25/);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("standings: net is won less spent, and the payout table shows the shares", async () => {
  const S = server({ cal: { state: "done", sold: { T1: { u: "me", p: 60 }, T8: { u: "bea", p: 30 }, "F1+F2": { u: null, n: "Uncle Joe", p: 10 } } }, games: games({ ff: "F1", r1a: "T1", r1b: "T9" }) });
  const { w, errs, app } = await boot(S, "standings");
  try {
    const rows = [...app.querySelectorAll(".cal-stand tbody tr")].map((r) => [...r.cells].map((c) => c.textContent.replace(/\s+/g, " ").trim()));
    assert.equal(rows.length, 3);
    assert.match(rows[0][1], /Uncle Joe/);
    const me = rows.find((r) => /David/.test(r[1]));
    assert.equal(me[3], "$60"); assert.equal(me[4], "$0.50"); assert.equal(me[5], "-$59.50");
    assert.match(app.querySelector(".cal-pay").textContent, /First round\s*0\.5%\s*\$0\.50/);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("settings: the shares' running total, and saving sends the auction settings", async () => {
  const S = server(), { w, errs, app } = await boot(S, "settings");
  try {
    const f = app.querySelector("#cal-set");
    assert.ok(f, "the owner's auction settings");
    f.elements.pay0.value = "1"; f.elements.pay0.dispatchEvent(new w.Event("input", { bubbles: true }));
    assert.match(f.querySelector("[data-caltotal] b").textContent, /116%/);
    assert.ok(f.querySelector("[data-caltotal] b").classList.contains("bad"));
    f.elements.pay0.value = "0.5"; f.elements.cap.value = "200"; f.elements.order.value = "seed";
    f.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await pause(60);
    const call = S.calls.find(([fn, a]) => fn === "mm_cal_admin" && a.p_do === "settings");
    assert.deepEqual(call[1].p_args, { open: 30, reset: 12, cap: 200, pay: [0.5, 1, 2, 4, 8, 20], order: "seed" });
    assert.equal(app.querySelector("#pl-money"), null, "no buy-in form: the auction makes the pot");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});
