// The all-sport hub (fantasy-kit/leagues.js clubPage) against two real drafted leagues and a stand-in database:
// this week in each sport, every team in the overall table, rosters side by side, the schedule, and one team look
// across the sports (fk_club_team). The stand-in database is the cross-sport trade tests' (tests/xtrade-ui.test.cjs).
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8"), pause = (ms) => new Promise((r) => setTimeout(r, ms));
const S = require("../fantasy-kit/sports.js"), V = require("../fantasy-kit/value.js"), F = require("../fantasy-kit/draft.js"), G = require("../fantasy-kit/league.js");
const html = read("fantasy/leagues/index.html"), list = JSON.parse(html.match(/\n(\[\s*"nav\.js[^\]]*\])/)[1]);
const T0 = Date.now() - 36e5;

// a drafted league in season with vetoes on, as the database would hand it to a page: {draft, league}
function league(key, settings) {
  const data = JSON.parse(read(`fantasy-kit/data/${key}.json`)), sport = S.attach(Object.assign({}, S[key]), data);
  const have = new Set(data.players.flatMap((p) => p.pos)), lineup = sport.lineup.filter((s) => sport.slots[s] === "*" || sport.slots[s].some((x) => have.has(x)));
  const players = data.players.map((p) => Object.assign({}, p));
  V.evaluate(sport, players, { teams: 10, lineup });
  const D = F.create({ sport, teams: 10, seed: 11, now: T0, lineup, botDelay: 0 });
  F.start(D, T0); F.tick(D, F.context(D, players, sport), T0 + 1);
  const L = G.create({ sport, draft: D, now: T0, start: T0, settings: Object.assign({ weeks: 14, playoffTeams: 4, tradeReview: "vote" }, settings) });
  return JSON.parse(JSON.stringify({ draft: D, league: L }));
}
// the stand-in database: two leagues in one club, Ann on team 2 and Bo on team 5 in both
function world(nbaSettings) {
  const db = { leagues: { NBA1: Object.assign(league("nba", nbaSettings), { sport: "nba", name: "Deca NBA", version: 4 }), NFL1: Object.assign(league("nfl"), { sport: "nfl", name: "Deca NFL", version: 9 }) }, trades: [], nextId: 1, posts: [], saves: [] };
  const seats = [{ team: 2, key: "kAnn", manager: "Ann", card: { teamName: "T3", rank: 1, w: 1, l: 0 } }, { team: 5, key: "kBo", manager: "Bo", card: { teamName: "T6", rank: 2, w: 0, l: 1 } }];
  db.rpc = (who) => (fn, a) => {
    const me = who === "Ann" ? "kAnn" : "kBo";
    if (fn === "fk_profile_me") return { ok: true, name: who };
    if (fn === "fk_club") return { ok: true, id: "CLUB1", name: "The Decathlon", teams: 10, open: 8, member: true, commish: who === "Ann", me, sports: ["nba", "nfl"], in: ["nba", "nfl"],
      leagues: Object.entries(db.leagues).map(([id, l]) => ({ id, name: l.name, sport: l.sport, phase: "season", card: { teams: 10, week: 1, weeks: 14, playoffWeeks: 2 }, seats })) };
    if (fn === "fk_club_trades") return { ok: true, trades: db.trades.map((t) => Object.assign({}, t, { mine: t.from === me ? "from" : t.to === me ? "to" : null })).reverse() };
    if (fn === "fk_club_trade_offer") { db.trades.push({ id: db.nextId++, from: me, to: a.p_to, fromName: who, toName: a.p_to === "kBo" ? "Bo" : "Ann", legs: JSON.parse(JSON.stringify(a.p_legs)), note: a.p_note, status: "pending", why: "", at: Date.now() }); return { ok: true, id: db.nextId - 1 }; }
    if (fn === "fk_club_trade_set") { const t = db.trades.find((x) => x.id === a.p_id); t.status = a.p_status; t.why = a.p_why || ""; if (a.p_legs) t.legs = JSON.parse(JSON.stringify(a.p_legs)); return { ok: true, status: t.status }; }
    if (fn === "fk_view") { const l = db.leagues[a.p_id]; return { version: l.version, name: l.name, sport: l.sport, me: who === "Ann" ? 2 : 5, seats: {}, draft: JSON.parse(JSON.stringify(l.draft)), league: JSON.parse(JSON.stringify(l.league)) }; }
    if (fn === "fk_save") { const l = db.leagues[a.p_id]; if (a.p_version !== l.version) return { error: "stale", version: l.version }; l.league = JSON.parse(JSON.stringify(a.p_league)); l.version++; db.saves.push({ id: a.p_id, events: JSON.parse(JSON.stringify(a.p_events)) }); return { ok: true, version: l.version }; }
    if (fn === "fk_post") { db.posts.push([a.p_id, a.p_body]); return { ok: true }; }
    if (fn === "fk_club_team") { (db.looks = db.looks || []).push(JSON.parse(JSON.stringify(a))); return { ok: true, leagues: 2, look: a.p_look }; }
    return [];
  };
  return db;
}
async function boot(rpc, hash) {
  const body = html.slice(html.indexOf("<body"), html.indexOf("</body>")).replace(/<script[\s\S]*?<\/script>/g, "");
  const dom = new JSDOM("<!doctype html><html>" + body + "</body></html>", { url: "https://davidsolar.dev/fantasy/leagues/?club=CLUB1" + (hash || ""), runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, errs = [];
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); }; w.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); this.dispatchEvent(new w.Event("close")); };
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); w.Element.prototype.scrollIntoView = function () {};
  w.fetch = async (u) => { const rel = String(u).replace(/^https:\/\/davidsolar\.dev/, "").split("?")[0], p = rel[0] === "/" ? path.join(ROOT, rel) : path.resolve(ROOT, "fantasy-kit", rel);
    try { const t = fs.readFileSync(p, "utf8"); return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t }; } catch (e) { return { ok: false, status: 404, json: async () => { throw new Error("404"); }, text: async () => "" }; } };
  w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push("rejection: " + (e.reason && (e.reason.stack || e.reason.message))));
  w.localStorage.setItem("fk-auth:session", JSON.stringify({ access_token: "x", refresh_token: "y", expires_at: Math.floor(Date.now() / 1000) + 99999, user: { id: "u1", email: "d@x.com" } }));
  // the league engine is on the page already here (the real page fetches it when a trade needs it)
  for (const s of list.slice(0, list.findIndex((x) => /^leagues\.js/.test(x))).concat(["league.js", "season.js"], list.filter((x) => /^leagues\.js/.test(x)))) {
    const f = s.split("?")[0], file = f.startsWith("../") ? path.join(ROOT, f.slice(3)) : path.join(ROOT, "fantasy-kit", f);
    try { w.eval(fs.readFileSync(file, "utf8")); } catch (e) { errs.push("load " + s + ": " + e.message); }
    if (/cloud\.js/.test(s)) { const C = w.FK.cloud; C.user = () => ({ id: "u1", email: "d@x.com" }); C.live = async () => null; C.rpc = async (fn, a) => { const r = await rpc(fn, a); return r === undefined ? {} : r; }; }
  }
  const d = w.document, until = async (ok, ms) => { for (let i = 0; i < (ms || 8000) / 20 && !ok(); i++) await pause(20); return ok(); };
  const tick = (el, on) => { el.checked = on !== false; el.dispatchEvent(new w.Event("change", { bubbles: true })); };
  return { w, d, errs, until, tick, text: (el) => (el || d.body).textContent.replace(/\s+/g, " ").trim() };
}


const submit = (p) => p.d.querySelector("#fk-dlg form").dispatchEvent(new p.w.Event("submit", { bubbles: true, cancelable: true }));

test("the hub's overview: this week's matchup in each sport, and every team in the table, bots too", async () => {
  const db = world(), p = await boot(db.rpc("Ann"));
  await p.until(() => p.d.querySelectorAll(".hw .hw-sc").length === 2, 15000);
  const cards = [...p.d.querySelectorAll(".hw-g a.hw")];
  assert.deepEqual(cards.map((a) => a.getAttribute("href").replace(/\/\d+$/, "")), ["/fantasy/league/?id=NBA1#matchup/1", "/fantasy/league/?id=NFL1#matchup/1"], "each card opens that week's matchup");
  const nba = db.leagues.NBA1.league, opp = nba.schedule[0].find((g) => g.includes(2)).find((t) => t !== 2);
  assert.match(p.text(cards[0]), new RegExp(`Week 1 vs ${nba.teams[opp].name}`), "against the team the schedule says");
  const rows = [...p.d.querySelectorAll(".cl-t tbody tr")];
  assert.equal(rows.length, 10, "every team, managed or not");
  assert.equal(rows.filter((tr) => /Bot/.test(tr.cells[1].textContent)).length, 8, "the eight unmanaged teams say so");
  assert.ok(p.d.querySelector(".cl-t tbody tr.me .cl-you"), "your row is marked");
  const fr = p.text(p.d.querySelector(".cl-fran")), mine = [nba.teams[2].name, db.leagues.NFL1.league.teams[2].name];
  assert.ok(fr.includes(mine[0]), "your team, with its name");
  if (mine[0] !== mine[1]) assert.match(fr, /Different names.*Use one name everywhere/, "it says when your team goes by two names");
  assert.deepEqual(p.errs, []);
  p.w.close();
});

test("My teams lines your rosters up side by side; Schedule draws each sport's season and deadline", async () => {
  const db = world(), p = await boot(db.rpc("Ann"), "#teams");
  await p.until(() => p.d.querySelectorAll(".hr .hr-l li").length > 20, 15000);
  const secs = [...p.d.querySelectorAll(".hr")];
  assert.equal(secs.length, 2);
  const L = db.leagues.NBA1.league, byId = Object.fromEntries(JSON.parse(read("fantasy-kit/data/nba.json")).players.map((x) => [x.id, x.n]));
  const names = [...secs[0].querySelectorAll(".hr-l li b")].map((b) => b.textContent);
  assert.deepEqual(names.slice().sort(), L.rosters[2].map((id) => byId[id]).sort(), "the whole basketball roster, starters first");
  assert.equal(secs[0].querySelectorAll(".hr-l li").length, L.rosters[2].length + (L.settings.lineup.length - Math.min(L.settings.lineup.length, L.rosters[2].length)) , "a line for every starting spot and bench player");
  p.w.location.hash = "#dates";
  await p.until(() => p.d.querySelector(".cl-tl"));
  assert.equal(p.d.querySelectorAll(".tl-r").length, 2);
  assert.ok(p.d.querySelectorAll(".tl-b").length >= 2, "a bar for each season");
  assert.match(p.text(p.d.querySelector(".tl-list")), /NBA Drafted.*trade deadline.*NFL Drafted/, "the dates in words too");
  assert.ok(p.d.querySelector(".tl-now"), "today is marked");
  assert.deepEqual(p.errs, []);
  p.w.close();
});

test("one team look in every sport: yours from the hub, and the commissioner gives the bots one name each", async () => {
  const db = world(), p = await boot(db.rpc("Ann"));
  await p.until(() => p.d.querySelector('.cl-fran [data-ca="team"]'), 15000);
  p.d.querySelector('[data-ca="team"]').click();
  await p.until(() => p.d.querySelector("#cf-n"));
  p.d.querySelector("#cf-n").value = "Solar Power"; p.d.querySelector("#cf-a").value = "sp";
  p.d.querySelector('[data-cf-color="7"]').click();
  submit(p);
  await p.until(() => (db.looks || []).length === 1);
  assert.deepEqual(db.looks[0], { p_club: "CLUB1", p_team: null, p_look: { name: "Solar Power", abbr: "sp", color: 7 } });
  // the commissioner's Match names: each bot team one name that fits any sport, abbreviations all different
  p.w.location.hash = "#commish";
  await p.until(() => p.d.querySelector('[data-ca="botnames"]') && !p.d.querySelector('[data-ca="botnames"]').disabled, 15000);
  db.looks = [];
  p.d.querySelector('[data-ca="botnames"]').click();
  await p.until(() => db.looks.length === 8);
  assert.deepEqual(db.looks.map((x) => x.p_team), [0, 1, 3, 4, 6, 7, 8, 9], "the teams nobody manages");
  assert.equal(new Set(db.looks.map((x) => x.p_look.abbr)).size, 8);
  assert.ok(db.looks.every((x) => x.p_look.name && x.p_club === "CLUB1"));
  assert.deepEqual(p.errs, []);
  p.w.close();
});

test("a new all-sport league names every team once: yours as you typed it, the bots with names that fit any sport", () => {
  const src = read("fantasy-kit/leagues.js");
  assert.match(src, /const CLUB_NAMES = \[/);
  assert.match(src, /one team, one look in every sport/);
  const sql = read("tools/fantasykit_clubs.sql");
  assert.match(sql, /function public\.fk_club_team\(p_club text, p_team int, p_look jsonb\)/);
  assert.match(sql, /'club', \(select jsonb_build_object\('id', c\.id, 'name', c\.name\) from fk_clubs c where c\.id = l\.club\)\)/, "fk_view says which all-sport league a league is in");
});

test("a dynasty in its second year: last year's finishes come from each league's history, a tab per year", async () => {
  const db = world(), rpc0 = db.rpc("Ann");
  db.leagues.NBA1.league.draft = Object.assign({}, db.leagues.NBA1.league.draft, { year: 2 });       // basketball started year 2
  const rpc = (fn, a) => {
    if (fn === "fk_history") return a.p_id === "NBA1" ? [{ year: 1, season: "2026-27", standings: [{ team: 5, place: 1, w: 12, l: 2 }, { team: 2, place: 2, w: 10, l: 4 }] }] : [];
    if (fn === "fk_club") return Object.assign(rpc0(fn, a), { slug: "decathlon", settings: { kind: "dynasty" } });
    return rpc0(fn, a);
  };
  const p = await boot(rpc, "#table");
  assert.ok(await p.until(() => p.d.querySelector(".cl-yrs") && p.d.querySelectorAll(".cl-t tbody tr").length === 10, 15000), p.errs.join(" | "));
  assert.match(p.text(p.d.querySelector(".cl-hub")), /Dynasty/, "the league type shows up top");
  assert.equal(p.d.querySelector(".cl-short a").getAttribute("href"), "/fantasy/decathlon", "and its short link");
  assert.equal(p.d.querySelector('a[data-ct="trades"]').getAttribute("href"), "/fantasy/decathlon/trades", "each tab has its own address");
  assert.deepEqual([...p.d.querySelectorAll(".cl-yrs button")].map((b) => p.text(b)), ["Year 1 · now", "Year 2 · now"]);
  assert.match(p.text(p.d.querySelector("#cl-table h2")), /Year 1 table/);
  const row = (who) => [...p.d.querySelectorAll(".cl-t tbody tr")].find((tr) => tr.textContent.includes(who));
  assert.equal(p.text(row("Bo").cells[4]), "1st12-2 · 25 pts", "Bo won last year's basketball: 25 points, final");
  assert.equal(p.text(row("Ann").cells[4]), "2nd10-4 · 18 pts");
  p.d.querySelector('.cl-yrs button[data-y="2"]').click();
  assert.ok(await p.until(() => /Year 2 table/.test(p.text(p.d.querySelector("#cl-table h2")))));
  assert.equal(p.text(row("Bo").cells[5]), "–", "football hasn't started year 2");
});
