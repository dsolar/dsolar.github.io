// Pool pick reminders as phone alerts (fantasy-kit/pools.js settingsTab, supabase/functions/fk-clock poolReminders):
// with reminders on, the pool page says whether this device gets them as alerts too, and turns alerts on in one tap
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8"), pause = (ms) => new Promise((r) => setTimeout(r, ms));

function board() {
  const games = [0, 1, 2].map((i) => ({ id: "g" + i, round: 0, label: "Bowl " + i, kickoff: new Date(Date.parse("2026-12-20T18:00:00Z") + i * 864e5).toISOString(), a: "A" + i, b: "B" + i, ap: null, bp: null, w: null, final: false }));
  return { ok: true, lock: games[2].kickoff, pool: { id: "BOWL26", name: "Bowl test", kind: "bowls", season: 2026, owner: false, extra: {} }, games, members: [{ id: "me", name: "David", me: true }, { id: "u2", name: "Mike" }], picks: [] };
}
async function boot(remind, pushState) {
  const dom = new JSDOM('<!doctype html><body><main><div id="app"></div></main></body>', { url: "https://davidsolar.dev/pools/bowls/?p=BOWL26", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, RealDate = w.Date, off = Date.parse("2026-12-10T12:00:00Z") - RealDate.now();
  w.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + off); } static now() { return RealDate.now() + off; } };
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.fetch = async () => ({ ok: true, json: async () => ({}) });
  const errs = [], calls = []; w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push(String(e.reason && e.reason.message)));
  let st = pushState;
  w.FK = { cloud: { user: () => ({ id: "me", email: "d@x.com" }), lastEmail: () => "", fromLink: async () => null, map: {}, NFL: {}, nflPost: async () => ({}),
    rpc: async (fn, a) => { calls.push(fn); return fn === "mm_board" ? board() : fn === "mm_remind_get" ? { remind, recap: false } : fn === "mm_remind_set" ? { ok: true } : []; },
    push: { state: async () => st, on: async () => { calls.push("push.on"); st = "on"; return true; } } } };
  w.eval(src("fantasy-kit/nav.js"));
  w.eval(src("fantasy-kit/pools-core.js")); w.eval(src("fantasy-kit/wins-core.js")); w.eval(src("fantasy-kit/pools.js"));
  for (let i = 0; i < 100 && !w.document.querySelector('[data-tab="settings"]'); i++) await pause(20);
  w.document.querySelector('[data-tab="settings"]').click(); await pause(60);
  const q = (s) => w.document.querySelector(s), text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
  return { w, q, text, errs, calls };
}

test("reminders on, alerts off on this device: one tap turns alerts on and the line says so", async () => {
  const { w, q, text, errs, calls } = await boot(true, "off");
  try {
    assert.match(text(q(".pl-remind")), /^Remind me before a pick is due About 3 hours ahead, only if I haven't made it\. By email, and as a phone alert on devices where alerts are on\.$/);
    assert.match(text(q(".pl-push")), /^Get it as an alert on this device too\. Turn on alerts$/);
    q("[data-plpush]").click(); await pause(80);
    assert.ok(calls.includes("push.on"));
    assert.equal(text(q(".pl-push")), "This device gets reminders as alerts too.");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("an iPhone that isn't on the home screen is told how; a browser that can't do alerts shows nothing extra", async () => {
  let r = await boot(true, "install");
  try { assert.match(r.text(r.q(".pl-push")), /Share, then Add to Home Screen, then open the David Solar app/); assert.deepEqual(r.errs, []); } finally { r.w.close(); }
  r = await boot(true, "no");
  try { assert.equal(r.q(".pl-push"), null); } finally { r.w.close(); }
});

test("with reminders off there's no alerts line; turning reminders on brings it", async () => {
  const { w, q, text, errs } = await boot(false, "off");
  try {
    assert.equal(q(".pl-push"), null);
    const box = q("[data-remind]"); box.checked = true; box.dispatchEvent(new w.Event("change", { bubbles: true })); await pause(80);
    assert.match(text(q(".pl-push")), /Turn on alerts/);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("the reminder job sends an alert along with the email, to the devices the database gives it", () => {
  const fn = src("supabase/functions/fk-clock/index.ts"), sql = src("tools/fantasykit_pools.sql");
  const rem = fn.slice(fn.indexOf("async function poolReminders"), fn.indexOf("async function poolInvites"));
  assert.match(rem, /pushed \+= await pushSubs\(token, x\.push, \{ title: x\.pool_name/);
  assert.match(rem, /return \{ due: due\.length, sent, failed, pushed \}/);
  assert.match(fn, /async function pushOne[\s\S]*?return pushSubs\(token, subs, msg\);/, "league alerts go through the same sender");
  const q = sql.slice(sql.indexOf("create or replace function public.mm_remind_boards"), sql.indexOf("create or replace function public.mm_remind_claim"));
  assert.match(q, /'push', \(select coalesce\(jsonb_agg\(fp\.sub\), '\[\]'::jsonb\) from fk_push fp where fp\.user_id = m\.user_id\)/);
});
