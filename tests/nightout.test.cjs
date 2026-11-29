// Night Out's vote box (calendar/): the page, the price watcher and the database agree on one address and one contract
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8"), pause = (ms) => new Promise((r) => setTimeout(r, ms));
const taste = JSON.parse(read("calendar/taste.json")), events = JSON.parse(read("calendar/events.json")), sql = read("tools/nightout_supabase.sql");

test("the vote box address is the Supabase function, with the site's public key, in both files the page and the jobs read", () => {
  assert.match(taste.votes_url, /^https:\/\/[a-z0-9]+\.supabase\.co\/rest\/v1\/rpc\/nightout_box\?apikey=sb_publishable_[A-Za-z0-9_]+$/);
  assert.equal(events.votes_url, taste.votes_url, "events.json (what the page loads) carries the same address");
  assert.ok(!/workers\.dev/.test(read("calendar/index.html") + read("calendar/taste.json") + read("calendar/events.json") + read("tools/calendar_update.py") + read("tools/calendar_prices.py")), "nothing in Night Out still points at the Worker that never existed");
  assert.ok(!fs.existsSync(path.join(ROOT, "tools/calendar-votes.js")));
});

test("the database script defines both halves of the address and opens them to visitors who aren't signed in", () => {
  assert.match(sql, /create or replace function public\.nightout_box\(\) returns jsonb/);
  assert.match(sql, /create or replace function public\.nightout_box\(jsonb\) returns jsonb/);
  assert.match(sql, /grant execute on function public\.nightout_box\(\) to anon, authenticated/);
  assert.match(sql, /grant execute on function public\.nightout_box\(jsonb\) to anon, authenticated/);
  assert.match(sql, /alter table public\.nightout_box enable row level security/);
  for (const s of ["going", "interested", "want", "loved"]) assert.ok(sql.includes("'" + s + "'"), s + " is a status the box takes");
});

// The page against a stand-in box that answers the way the function does
async function page(box, opts) {
  const calls = [];
  const dom = new JSDOM(read("calendar/index.html"), { url: "https://davidsolar.dev/calendar/", runScripts: "dangerously", pretendToBeVisual: true, beforeParse(w) {
    w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} }); w.scrollTo = () => {}; w.Element.prototype.scrollIntoView = function () {};
    w.IntersectionObserver = class { observe() {} disconnect() {} };
    if (opts && opts.name) w.localStorage.setItem(opts.nameKey, JSON.stringify(opts.name));
    w.fetch = async (u, o) => {
      const url = String(u);
      if (url.startsWith(taste.votes_url)) {
        calls.push(o && o.method === "POST" ? JSON.parse(o.body) : "GET");
        if (box === null) return { ok: false, status: 404, json: async () => ({}) };
        if (o && o.method === "POST") { const b = JSON.parse(o.body); if (b.id) { box.votes[b.id] = box.votes[b.id] || {}; if (b.status) box.votes[b.id][b.name] = b.status; else delete box.votes[b.id][b.name]; } }
        return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(box)) };
      }
      const f = path.join(ROOT, "calendar", url.replace(/^https:\/\/davidsolar\.dev\/calendar\//, "").replace(/[?#].*$/, ""));
      if (fs.existsSync(f) && fs.statSync(f).isFile()) { const t = fs.readFileSync(f, "utf8"); return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t }; }
      return { ok: false, status: 404, json: async () => { throw new Error("404"); }, text: async () => "" };
    };
  } });
  await pause(400);
  return { w: dom.window, d: dom.window.document, calls, note: () => dom.window.document.getElementById("me").textContent.replace(/\s+/g, " ") };
}

test("the page reads the box at that address, and says so only when it doesn't answer", async () => {
  const up = await page({ votes: {}, plans: {}, ratings: {} });
  assert.equal(up.calls[0], "GET");
  assert.match(up.note(), /Marks are shared with everyone on the link\./);
  up.w.close();
  const down = await page(null);
  assert.match(down.note(), /The shared vote box isn't answering, so marks are saving on this phone for now\./);
  down.w.close();
});
