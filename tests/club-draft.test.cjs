// The combined draft room (fantasy-kit/club-draft.js) against a stand-in database: it opens with every sport's players,
// a pick saves to the all-sport league, and a finished draft hands each sport's league its picks.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8"), pause = (ms) => new Promise((r) => setTimeout(r, ms));
const S = require("../fantasy-kit/sports.js"), F = require("../fantasy-kit/draft.js"), M = require("../fantasy-kit/multi.js");
const html = read("fantasy/club-draft/index.html"), list = JSON.parse(html.match(/\n(\[\s*"nav\.js[^\]]*\])/)[1]);
const CFG = { nba: { lineup: ["PG", "SG", "SF", "PF", "C", "UTIL"], bench: 2, scoring: "cats9" }, nfl: { lineup: ["QB", "RB", "WR", "TE", "FLEX", "K", "DEF"], bench: 2, scoring: "half" } };
const parts = Object.entries(CFG).map(([key, c], i) => ({ key, sport: S[key], lineup: c.lineup, bench: c.bench, scoring: c.scoring, league: "L" + key }));
function combined() { const D = M.create(parts, { teams: 4, seed: 3, now: Date.now() - 1000 }); D.teams.forEach((t, i) => (t.name = "Team " + (i + 1))); return D; }
async function boot(rpc) {
  const body = html.slice(html.indexOf("<body"), html.indexOf("</body>")).replace(/<script[\s\S]*?<\/script>/g, "");
  const dom = new JSDOM("<!doctype html><html>" + body + "</body></html>", { url: "https://davidsolar.dev/fantasy/club-draft/?club=CLUB1", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, errs = [];
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); }; w.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); w.Element.prototype.scrollIntoView = function () {};
  w.fetch = async (u) => { const rel = String(u).replace(/^https:\/\/davidsolar\.dev/, "").split("?")[0], p = rel[0] === "/" ? path.join(ROOT, rel) : path.resolve(ROOT, "fantasy-kit", rel);
    try { const t = fs.readFileSync(p, "utf8"); return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t }; } catch (e) { return { ok: false, status: 404, json: async () => { throw new Error("404"); }, text: async () => "" }; } };
  w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push("rejection: " + (e.reason && (e.reason.stack || e.reason.message))));
  w.localStorage.setItem("fk-auth:session", JSON.stringify({ access_token: "x", refresh_token: "y", expires_at: Math.floor(Date.now() / 1000) + 99999, user: { id: "u1", email: "d@x.com" } }));
  for (const s of list) {
    const f = s.split("?")[0], file = f.startsWith("../") ? path.join(ROOT, f.slice(3)) : path.join(ROOT, "fantasy-kit", f);
    try { w.eval(fs.readFileSync(file, "utf8")); } catch (e) { errs.push("load " + s + ": " + e.message); }
    if (/cloud\.js/.test(s)) { const C = w.FK.cloud; C.user = () => ({ id: "u1", email: "d@x.com" }); C.rpc = async (fn, a) => { const r = await rpc(fn, a); return r === undefined ? {} : r; }; }
  }
  const d = w.document, until = async (ok, ms) => { for (let i = 0; i < (ms || 8000) / 20 && !ok(); i++) await pause(20); return ok(); };
  return { w, d, errs, until, text: (el) => (el || d.body).textContent.replace(/\s+/g, " ").trim() };
}

test("the combined room: every sport's players, a filter for each sport, and your pick saved to the all-sport league", async () => {
  const D = combined(); F.start(D, Date.now() - 500);
  const me = D.order[0], saves = [];
  const p = await boot((fn, a) => {
    if (fn === "fk_club_draft") return a.p_since == null ? { ok: true, id: "CLUB1", name: "Decathlon", version: 5, me, commish: false, seats: { [me]: "Dave" }, leagues: [{ id: "Lnba", sport: "nba" }, { id: "Lnfl", sport: "nfl" }], draft: JSON.parse(JSON.stringify(D)) } : { ok: true, version: 5 };
    if (fn === "fk_club_draft_save") { saves.push(JSON.parse(JSON.stringify(a))); return { ok: true, version: a.p_version + 1 }; }
    return {};
  });
  await p.until(() => p.d.querySelector("[data-pick]"), 15000);
  assert.ok(/NBA/.test(p.text()) && /NFL/.test(p.text()), "a tab for each sport");
  const btn = p.d.querySelector("[data-pick]"), pid = btn.dataset.pick;
  assert.match(pid, /^(nba|nfl):/);
  btn.click();
  await p.until(() => saves.length > 0);
  assert.equal(saves[0].p_id, "CLUB1"); assert.equal(saves[0].p_version, 5);
  assert.equal(saves[0].p_draft.board[0].pid, pid); assert.equal(saves[0].p_draft.board[0].team, me);
  assert.deepEqual(p.errs, []);
  p.w.close();
});

test("a finished combined draft hands each sport's league its picks, once", async () => {
  const D = combined(); F.start(D, Date.now() - 900000);
  const S2 = { nba: S.attach(Object.assign({}, S.nba), JSON.parse(read("fantasy-kit/data/nba.json"))), nfl: S.attach(Object.assign({}, S.nfl), JSON.parse(read("fantasy-kit/data/nfl.json"))) };
  // finish it with bots
  const V = require("../fantasy-kit/value.js");
  const full = parts.map((pt) => { const data = JSON.parse(read(`fantasy-kit/data/${pt.key}.json`)), pl = data.players.map((x) => ({ ...x })); V.evaluate(S2[pt.key], pl, { teams: 4, lineup: pt.lineup, bench: pt.bench, scoring: pt.scoring }); return Object.assign({}, pt, { sport: S2[pt.key], players: pl }); });
  const c = M.combine(full), ctx = F.context(D, c.players, c.sport);
  let t = Date.now() - 800000; for (let i = 0; i < 400 && D.phase !== "done"; i++) { t += 1000; F.tick(D, ctx, t, 2000); }
  assert.equal(D.phase, "done");
  const own = (key) => { const pt = parts.find((x) => x.key === key); const d = F.create({ sport: S2[key], teams: 4, seed: 1, now: Date.now(), lineup: pt.lineup, bench: pt.bench }); d.season = { format: "h2h", weeks: 10, playoffTeams: 2 }; d.viaClub = true; return d; };
  const leagues = { Lnba: { v: 2, draft: own("nba") }, Lnfl: { v: 7, draft: own("nfl") } }, saved = [], club = [];
  const p = await boot((fn, a) => {
    if (fn === "fk_club_draft") return { ok: true, id: "CLUB1", name: "Decathlon", version: 9, me: 0, commish: true, seats: { 0: "Dave" }, leagues: [{ id: "Lnba", sport: "nba" }, { id: "Lnfl", sport: "nfl" }], draft: JSON.parse(JSON.stringify(D)) };
    if (fn === "fk_view") { const l = leagues[a.p_id]; return { version: l.v, name: a.p_id, sport: a.p_id.slice(1), draft: JSON.parse(JSON.stringify(l.draft)), league: null }; }
    if (fn === "fk_save") { const l = leagues[a.p_id]; if (a.p_version !== l.v) return { error: "stale" }; l.draft = a.p_draft; l.v++; saved.push(a.p_id); return { ok: true, version: l.v }; }
    if (fn === "fk_club_draft_save") { club.push(a.p_draft); return { ok: true, version: a.p_version + 1 }; }
    return {};
  });
  await p.until(() => club.some((x) => x.multi && x.multi.handed), 15000);
  assert.deepEqual(saved.sort(), ["Lnba", "Lnfl"], "each sport's league saved once");
  for (const [id, key] of [["Lnba", "nba"], ["Lnfl", "nfl"]]) {
    const d = leagues[id].draft;
    assert.equal(d.phase, "done"); assert.ok(!d.viaClub);
    assert.equal(d.board.length, (CFG[key].lineup.length + CFG[key].bench) * 4);
    assert.ok(d.board.every((b) => b && !b.pid.includes(":")));
    assert.deepEqual(JSON.parse(JSON.stringify(d.teams.map((x) => x.name))), ["Team 1", "Team 2", "Team 3", "Team 4"]);
  }
  assert.deepEqual(p.errs, []);
  p.w.close();
});
