// The account sync (assets/account.js): the teams you follow and the leagues and pools you've hidden travel with the
// daily games' saves, and the database's key rule (tools/ds_sync.sql) lets them in
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8"), pause = (ms) => new Promise((r) => setTimeout(r, ms));
// the database's rule, read from the script that defines it
const RULE = new RegExp(read("tools/ds_sync.sql").match(/select k ~ '([^']+)'/)[1]);
const jwt = "x." + Buffer.from(JSON.stringify({ sub: "u1", user_metadata: { username: "solar" } })).toString("base64url") + ".y";

// a browser signed in to the account, with `local` in its storage and `server` as what the account holds
async function device(local, server, synced) {
  const dom = new JSDOM("<!doctype html><html><head></head><body><nav data-ds-navigation></nav></body></html>", { url: "https://davidsolar.dev/nba/", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, sent = [];
  w.localStorage.setItem("fk-auth:session", JSON.stringify({ access: jwt, refresh: "r" }));
  if (synced) w.localStorage.setItem("ds-sync:at", JSON.stringify(synced));
  Object.entries(local).forEach(([k, v]) => w.localStorage.setItem(k, v));
  w.FK = { cloud: { user: () => ({ id: "u1" }), signOut: async () => {}, rpc: async (name, a) => {
    if (name === "ds_sync_pull") return { ok: true, now: new Date().toISOString(), items: Object.fromEntries(Object.entries(server).filter(([, it]) => !a.p_since || it.at > a.p_since)) };
    if (name === "ds_sync_push") { let bad = 0; Object.entries(a.p_items).forEach(([k, v]) => { if (!RULE.test(k)) { bad++; return; } server[k] = { v, at: new Date().toISOString() }; sent.push(k); }); return { ok: true, now: new Date().toISOString(), skipped: bad }; }
    return {};
  } } };
  const events = []; w.addEventListener("dsolar:sync", (e) => events.push(Array.from(e.detail.keys).sort()));
  w.eval(read("assets/account.js"));
  await pause(60);
  return { w, sent, events, get: (k) => w.localStorage.getItem(k), toast: () => (w.document.body.textContent.match(/Your progress from your other devices/) || [""])[0] };
}

test("the database lets in what the site sends: follows and the hidden list, and nothing else new", () => {
  ["ds-fav:nba", "ds-fav:ncaab-p", "ds-fav:pinfo", "ds-hidden", "mtc.v2.daily.2026-11-29", "gtp-name", "jm-sport", "sr-daily-2026-10-29", "tempo-best"].forEach((k) => assert.ok(RULE.test(k), k));
  ["ds-hidden2", "ds-hidden:x", "ds-fav:", "fk-auth:session", "ds-sync:at", "fk-lab:theme", "ds-mine:home:u1"].forEach((k) => assert.ok(!RULE.test(k), k + " stays out"));
});

test("a device that synced before the change: its lists and the account's are joined, and the join goes back up", async () => {
  const server = { "ds-fav:nba": { v: '["BOS","NYK"]', at: "2026-11-29T12:00:00.000Z" }, "ds-hidden": { v: '{"leagues":{"L9":1},"pools":{"mm:P1":1}}', at: "2026-11-29T12:00:00.000Z" } };
  // its last sync was after those rows were written, so an ordinary pull would never see them
  const d = await device({ "ds-fav:nba": '["DEN","BOS"]', "ds-fav:nfl": '["NE"]', "ds-hidden": '{"leagues":{"L1":1}}' }, server, "2026-11-29T13:00:00.000Z");
  assert.deepEqual(JSON.parse(d.get("ds-fav:nba")), ["DEN", "BOS", "NYK"], "followed on either device");
  assert.deepEqual(JSON.parse(d.get("ds-hidden")), { leagues: { L9: 1, L1: 1 }, pools: { "mm:P1": 1 } });
  assert.equal(d.get("ds-sync:seed"), "2");
  await d.w.DSAccount.push(); await pause(20);
  assert.deepEqual(JSON.parse(server["ds-fav:nba"].v), ["DEN", "BOS", "NYK"]);
  assert.deepEqual(JSON.parse(server["ds-fav:nfl"].v), ["NE"], "a list only this device had goes up");
  assert.deepEqual(JSON.parse(server["ds-hidden"].v).leagues, { L9: 1, L1: 1 });
  assert.deepEqual(d.events, [["ds-fav:nba", "ds-hidden"]], "pages are told which lists changed");
  assert.equal(d.toast(), "", "no reload prompt for lists the page redraws itself");
  d.w.close();
});

test("after that, the newer save wins: an unfollow or a Show on one device reaches the other", async () => {
  const server = { "ds-fav:nba": { v: '["BOS"]', at: "2026-11-29T15:00:00.000Z" }, "ds-hidden": { v: '{"leagues":{}}', at: "2026-11-29T15:00:00.000Z" } };
  const d = await device({ "ds-fav:nba": '["BOS","NYK"]', "ds-hidden": '{"leagues":{"L1":1}}', "ds-sync:seed": "2" }, server, "2026-11-29T14:00:00.000Z");
  assert.deepEqual(JSON.parse(d.get("ds-fav:nba")), ["BOS"]);
  assert.deepEqual(JSON.parse(d.get("ds-hidden")), { leagues: {} });
  d.w.close();
});

test("hiding a league while signed in sends the list to the account; a game save still prompts a reload", async () => {
  const server = { "gtp-name": { v: '"Solar"', at: "2026-11-29T15:00:00.000Z" } };
  const d = await device({ "ds-sync:seed": "2" }, server, "2026-11-29T14:00:00.000Z");
  assert.match(d.toast(), /Your progress/);
  d.w.localStorage.setItem("ds-hidden", '{"leagues":{"L4":1}}');
  d.w.localStorage.setItem("fk-lab:theme", '"dark"');
  await d.w.DSAccount.push(); await pause(20);
  assert.deepEqual(d.sent, ["ds-hidden"], "the hidden list, and not the theme");
  assert.equal(server["ds-hidden"].v, '{"leagues":{"L4":1}}');
  d.w.close();
});
