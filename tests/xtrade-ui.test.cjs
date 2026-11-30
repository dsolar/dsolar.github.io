// Cross-sport trades on the all-sport page, end to end against two real drafted leagues and a stand-in database:
// one manager builds an offer across basketball and football, the other accepts it, and both leagues are saved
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
    if (fn === "fk_club_trade_bot") { (db.bot = db.bot || []).push(JSON.parse(JSON.stringify(a))); return { ok: true, id: 99 }; }
    return [];
  };
  return db;
}
async function boot(rpc) {
  const body = html.slice(html.indexOf("<body"), html.indexOf("</body>")).replace(/<script[\s\S]*?<\/script>/g, "");
  const dom = new JSDOM("<!doctype html><html>" + body + "</body></html>", { url: "https://davidsolar.dev/fantasy/leagues/?club=CLUB1", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, errs = [];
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

test("an offer across two sports: built with a drop where the sender ends over, accepted with the receiver's drop, and both leagues saved", async () => {
  const db = world();
  const nbaGive = db.leagues.NBA1.league.rosters[2].slice(-1)[0], nflGet = db.leagues.NFL1.league.rosters[5].slice(-1)[0];

  // ---- Ann builds it: sends a basketball player, asks for a football player
  const a = await boot(db.rpc("Ann"));
  assert.ok(await a.until(() => a.d.querySelector('[data-xa="new"]')), "the trades card is on the all-sport page: " + a.errs.join(" | "));
  a.d.querySelector('[data-xa="new"]').click();
  await a.until(() => a.d.querySelector("#xt-to"));
  assert.deepEqual([...a.d.querySelectorAll('#xt-to [data-grp="managers"] input')].map((o) => o.value), ["kBo"]);
  assert.equal(a.d.querySelectorAll('#xt-to [data-grp="bots"] input').length, 8, "and the eight bot teams");
  { const r = a.d.querySelector('#xt-to input[value="kBo"]'); r.checked = true; r.dispatchEvent(new a.w.Event("change", { bubbles: true })); }
  assert.ok(await a.until(() => a.d.querySelectorAll(".xt-sport").length === 2, 20000), "both sports' rosters load: " + a.errs.join(" | "));
  assert.equal(a.d.querySelector('[data-xa="send"]').disabled, true, "nothing picked yet");
  a.tick(a.d.querySelector(`[data-xsel="give"][data-lg="NBA1"][value="${nbaGive}"]`));
  assert.equal(a.d.querySelector('[data-xa="send"]').disabled, true, "one sport isn't a cross-sport trade");
  a.tick(a.d.querySelector(`[data-xsel="get"][data-lg="NFL1"][value="${nflGet}"]`));
  // football: Ann takes one and sends none, so her full roster is one over and she owes a drop
  const dropBox = a.d.querySelector('[data-xsel="drop"][data-lg="NFL1"]');
  assert.ok(dropBox, "a drop is asked for in football"); assert.ok(!a.d.querySelector('[data-xsel="drop"][data-lg="NBA1"]'), "and not in basketball, where she sends one away");
  a.d.querySelector('[data-xa="send"]').click();
  await a.until(() => /too many players/.test(a.text(a.d.querySelector(".xt-build"))));
  assert.match(a.text(a.d.querySelector(".xt-build")), /NFL: .*too many players: add a drop/, "the league's own rule stops it until she picks one");
  const annDrop = a.d.querySelector('[data-xsel="drop"][data-lg="NFL1"]').value;
  a.tick(a.d.querySelector('[data-xsel="drop"][data-lg="NFL1"]'));
  a.d.querySelector('[data-xa="send"]').click();
  assert.ok(await a.until(() => db.trades.length === 1), "the offer is sent: " + a.text(a.d.querySelector(".xt")) + a.errs.join(" | "));
  const offer = db.trades[0];
  assert.deepEqual(offer.legs.map((g) => [g.league, g.sport, g.give.map((q) => q.id), g.get.map((q) => q.id), g.dropsFrom.map((q) => q.id)]),
    [["NBA1", "nba", [nbaGive], [], []], ["NFL1", "nfl", [], [nflGet], [annDrop]]]);
  assert.ok(offer.legs[0].give[0].n && offer.legs[1].get[0].n, "names ride along, so the offer reads without loading a sport");
  await a.until(() => a.d.querySelector('[data-xa="cancel"]'));
  assert.match(a.text(a.d.querySelector(".xt-card")), /Ann\s*and\s*Bo\s*Open.*Ann sends\s*Bo sends\s*NBA\s*Darius Garland.*⇄\s*Nothing\s*NFL\s*Nothing\s*⇄\s*Makai Lemon.*Ann drops Jahan Dotson\s*Waiting on Bo/);
  assert.equal(db.saves.length, 0, "an offer moves nobody");
  a.w.close();

  // ---- Bo accepts: basketball leaves him one over, so he picks a drop there, then confirms
  const b = await boot(db.rpc("Bo"));
  assert.ok(await b.until(() => b.d.querySelector('[data-xa="accept"]')), "Bo sees the offer: " + b.errs.join(" | "));
  b.d.querySelector('[data-xa="accept"]').click();
  assert.ok(await b.until(() => b.d.querySelector('[data-xa="confirm"]'), 20000), b.errs.join(" | "));
  assert.equal(b.d.querySelector('[data-xa="confirm"]').disabled, true, "he owes a drop first");
  assert.ok(b.d.querySelector('[data-xtake="NBA1"]') && !b.d.querySelector('[data-xtake="NFL1"]'), "in basketball only");
  const boDrop = b.d.querySelector('[data-xtake="NBA1"]').value;
  b.tick(b.d.querySelector('[data-xtake="NBA1"]'));
  b.d.querySelector('[data-xa="confirm"]').click();
  assert.ok(await b.until(() => offer.status === "done", 30000), "it goes through: " + offer.status + " " + b.text(b.d.querySelector(".xt")) + b.errs.join(" | "));
  const nba = db.leagues.NBA1.league, nfl = db.leagues.NFL1.league;
  assert.ok(nba.rosters[5].includes(nbaGive) && !nba.rosters[2].includes(nbaGive), "basketball: he's Bo's now");
  assert.ok(!nba.rosters[5].includes(boDrop), "Bo's drop was made");
  assert.ok(nfl.rosters[2].includes(nflGet) && !nfl.rosters[5].includes(nflGet), "football: he's Ann's now");
  assert.ok(!nfl.rosters[2].includes(annDrop), "Ann's drop was made");
  assert.deepEqual(db.saves.map((s) => s.id), ["NBA1", "NFL1"], "each league saved once");
  for (const l of [nba, nfl]) { const t = l.trades.find((x) => x.xs === offer.id); assert.equal(t.status, "accepted", "no veto window, though these leagues vote on trades"); assert.match(t.note, /^Cross-sport trade in The Decathlon\. NBA: Ann sends /); }
  assert.equal(db.saves[0].events[0].team, 2, "Ann is told by the league's own alerts");
  assert.deepEqual(db.posts.map((p) => p[0]).sort(), ["NBA1", "NFL1"], "and each league's feed says what moved");
  assert.deepEqual(b.errs, []);
  b.w.close();
});

test("a half that no longer works stops the whole trade before anything is saved", async () => {
  const db = world();
  const nbaGive = db.leagues.NBA1.league.rosters[2].slice(-1)[0], nbaGet = db.leagues.NBA1.league.rosters[5].slice(-1)[0], nflGive = db.leagues.NFL1.league.rosters[2].slice(-1)[0], nflGet = db.leagues.NFL1.league.rosters[5].slice(-1)[0];
  db.trades.push({ id: 1, from: "kAnn", to: "kBo", fromName: "Ann", toName: "Bo", note: "", status: "pending", why: "", at: Date.now(), legs: [
    { league: "NBA1", sport: "nba", give: [{ id: nbaGive, n: "A" }], get: [{ id: nbaGet, n: "B" }], dropsFrom: [], dropsTo: [] }, { league: "NFL1", sport: "nfl", give: [{ id: nflGive, n: "C" }], get: [{ id: nflGet, n: "D" }], dropsFrom: [], dropsTo: [] }] });
  // since the offer, Bo's football player was dropped
  const fl = db.leagues.NFL1.league; fl.rosters[5] = fl.rosters[5].filter((x) => x !== nflGet);
  const b = await boot(db.rpc("Bo"));
  await b.until(() => b.d.querySelector('[data-xa="accept"]'));
  b.d.querySelector('[data-xa="accept"]').click();
  await b.until(() => b.d.querySelector('[data-xa="confirm"]'), 20000);
  b.d.querySelector('[data-xa="confirm"]').click();
  assert.ok(await b.until(() => /isn't on/.test(b.text(b.d.querySelector(".xt"))), 30000), b.text(b.d.querySelector(".xt")) + b.errs.join(" | "));
  assert.match(b.text(b.d.querySelector(".xt")), /NFL: .* isn't on .*Nothing was changed\./);
  assert.equal(db.saves.length, 0, "basketball wasn't touched either");
  assert.equal(db.trades[0].status, "pending", "the offer is open again");
  b.w.close();
});

test("if the second sport can't be saved, the first is taken back and the offer stays open", async () => {
  const db = world();
  const nbaGive = db.leagues.NBA1.league.rosters[2].slice(-1)[0], nbaGet = db.leagues.NBA1.league.rosters[5].slice(-1)[0], nflGive = db.leagues.NFL1.league.rosters[2].slice(-1)[0], nflGet = db.leagues.NFL1.league.rosters[5].slice(-1)[0];
  db.trades.push({ id: 1, from: "kAnn", to: "kBo", fromName: "Ann", toName: "Bo", note: "", status: "pending", why: "", at: Date.now(), legs: [
    { league: "NBA1", sport: "nba", give: [{ id: nbaGive, n: "A" }], get: [{ id: nbaGet, n: "B" }], dropsFrom: [], dropsTo: [] }, { league: "NFL1", sport: "nfl", give: [{ id: nflGive, n: "C" }], get: [{ id: nflGet, n: "D" }], dropsFrom: [], dropsTo: [] }] });
  // the database won't take the football league's save (as when a player's game has kicked off)
  const rpc = db.rpc("Bo"), before = JSON.stringify(db.leagues.NBA1.league.rosters);
  const b = await boot((fn, a) => (fn === "fk_save" && a.p_id === "NFL1" ? { error: "A player in that move has kicked off." } : rpc(fn, a)));
  await b.until(() => b.d.querySelector('[data-xa="accept"]'));
  b.d.querySelector('[data-xa="accept"]').click();
  await b.until(() => b.d.querySelector('[data-xa="confirm"]'), 20000);
  b.d.querySelector('[data-xa="confirm"]').click();
  assert.ok(await b.until(() => /kicked off/.test(b.text(b.d.querySelector(".xt"))), 30000), b.text(b.d.querySelector(".xt")) + b.errs.join(" | "));
  assert.match(b.text(b.d.querySelector(".xt")), /NFL: A player in that move has kicked off\. Nothing was changed\./);
  assert.deepEqual(db.saves.map((s) => s.id), ["NBA1", "NBA1"], "basketball went through, then was taken back");
  assert.equal(JSON.stringify(db.leagues.NBA1.league.rosters.map((r) => r.slice().sort())), JSON.stringify(JSON.parse(before).map((r) => r.slice().sort())), "every basketball roster is as it was");
  assert.equal(db.trades[0].status, "pending");
  b.w.close();
});

test("draft picks and waiver budget ride along where a sport's league trades them: a pick one way, budget the other", async () => {
  const db = world({ pickTrades: "always" });
  const nbaGive = db.leagues.NBA1.league.rosters[2].slice(-1)[0], nbaGet = db.leagues.NBA1.league.rosters[5].slice(-1)[0];
  const a = await boot(db.rpc("Ann"));
  assert.ok(await a.until(() => a.d.querySelector('[data-xa="new"]')), a.errs.join(" | "));
  a.d.querySelector('[data-xa="new"]').click();
  await a.until(() => a.d.querySelector("#xt-to"));
  { const r = a.d.querySelector('#xt-to input[value="kBo"]'); r.checked = true; r.dispatchEvent(new a.w.Event("change", { bubbles: true })); }
  assert.ok(await a.until(() => a.d.querySelectorAll(".xt-sport").length === 2, 20000), a.errs.join(" | "));
  // basketball trades picks, football doesn't; both trade waiver budget
  assert.ok(a.d.querySelector('[data-xsel="pgive"][data-lg="NBA1"]') && a.d.querySelector('[data-xsel="pget"][data-lg="NBA1"]'));
  assert.ok(!a.d.querySelector('[data-xsel="pgive"][data-lg="NFL1"]'), "no picks offered where the league doesn't trade them");
  assert.equal(a.d.querySelectorAll("[data-xfaab]").length, 4, "budget each way in both sports");
  // a one-for-one swap and her first-round pick in basketball
  a.tick(a.d.querySelector(`[data-xsel="give"][data-lg="NBA1"][value="${nbaGive}"]`));
  a.tick(a.d.querySelector(`[data-xsel="get"][data-lg="NBA1"][value="${nbaGet}"]`));
  a.tick(a.d.querySelector('[data-xsel="pgive"][data-lg="NBA1"][value="1:2"]'));
  assert.ok(a.d.querySelector('[data-xsel="pgive"][data-lg="NBA1"]').closest("details").open, "the picks stay unfolded once one is ticked");
  assert.equal(a.d.querySelector('[data-xa="send"]').disabled, true, "still one sport");
  // football: budget only. Typing doesn't redraw; more than he has is held to what he has
  const cash = a.d.querySelector('[data-xfaab="fget"][data-lg="NFL1"]');
  const type = (v) => { cash.value = v; cash.dispatchEvent(new a.w.Event("input", { bubbles: true })); };
  type("500"); assert.equal(cash.value, "100", "Bo has $100");
  type("30");
  assert.ok(cash.isConnected, "the box he's typing in wasn't replaced");
  assert.equal(a.d.querySelector('[data-xa="send"]').disabled, false, "two sports now");
  a.d.querySelector('[data-xa="send"]').click();
  assert.ok(await a.until(() => db.trades.length === 1), "sent: " + a.text(a.d.querySelector(".xt")) + a.errs.join(" | "));
  const offer = db.trades[0];
  assert.deepEqual(JSON.parse(JSON.stringify(offer.legs[0].pickGive)), [{ id: "1:2", n: "1st-round pick" }]);
  assert.deepEqual([offer.legs[1].give.length, offer.legs[1].get.length, offer.legs[1].faabGet, offer.legs[1].faabGive], [0, 0, 30, undefined]);
  await a.until(() => a.d.querySelector('[data-xa="cancel"]'));
  assert.match(a.text(a.d.querySelector(".xt-card")), /NBA\s*Darius Garland.*1st-round pick\s*Draft pick\s*⇄\s*Payton Pritchard.*NFL\s*Nothing\s*⇄\s*\$30\s*Waiver budget/);
  a.w.close();

  const b = await boot(db.rpc("Bo"));
  assert.ok(await b.until(() => b.d.querySelector('[data-xa="accept"]')), b.errs.join(" | "));
  b.d.querySelector('[data-xa="accept"]').click();
  assert.ok(await b.until(() => b.d.querySelector('[data-xa="confirm"]'), 20000), b.errs.join(" | "));
  assert.equal(b.d.querySelector('[data-xa="confirm"]').disabled, false, "nobody owes a drop");
  b.d.querySelector('[data-xa="confirm"]').click();
  assert.ok(await b.until(() => offer.status === "done", 30000), offer.status + " " + b.text(b.d.querySelector(".xt")) + b.errs.join(" | "));
  const nba = db.leagues.NBA1.league, nfl = db.leagues.NFL1.league;
  assert.equal(nba.picks["1:2"], 5, "the pick is Bo's");
  assert.ok(nba.rosters[5].includes(nbaGive) && nba.rosters[2].includes(nbaGet));
  assert.deepEqual([nfl.teams[2].faab, nfl.teams[5].faab], [130, 70], "the budget moved in football");
  assert.deepEqual([nba.teams[2].faab, nba.teams[5].faab], [100, 100]);
  assert.match(db.posts[0][1], /NBA: Ann sends .*1st-round pick; Bo sends .*\. NFL: Bo sends \$30 of waiver budget/);
  assert.deepEqual(b.errs, []);
  b.w.close();
});

test("a bot team answers a cross-sport offer at once: a good one goes through in both sports, a lopsided one is turned down", async () => {
  const db = world(), G = require("../fantasy-kit/league.js");
  const nba = db.leagues.NBA1.league, nfl = db.leagues.NFL1.league;
  // Ann's best basketball player for the bot's least valuable football player: the bot says yes
  const order = (L, team, key) => { const data = JSON.parse(read(`fantasy-kit/data/${key}.json`)); const by = Object.fromEntries(data.players.map((p) => [p.id, p])); return L.rosters[team].slice().sort((x, y) => ((by[y] && by[y].rank) ? -by[y].rank : -9999) - ((by[x] && by[x].rank) ? -by[x].rank : -9999)); };
  const annBest = order(nba, 2, "nba")[0], botWorst = order(nfl, 0, "nfl").slice(-1)[0];
  const a = await boot(db.rpc("Ann"));
  await a.until(() => a.d.querySelector('[data-xa="new"]'), 15000);
  a.d.querySelector('[data-xa="new"]').click();
  await a.until(() => a.d.querySelector('#xt-to [data-grp="bots"] input'));
  const bot = a.d.querySelector('#xt-to input[value="bot:0"]');
  assert.match(bot.closest(".xt-tm").textContent, /Bot$/);
  { const r = a.d.querySelector('#xt-to input[value="bot:0"]'); r.checked = true; r.dispatchEvent(new a.w.Event("change", { bubbles: true })); }
  assert.ok(await a.until(() => a.d.querySelectorAll(".xt-sport").length === 2, 20000), a.errs.join(" | "));
  assert.match(a.text(a.d.querySelector(".xt-build")), /answers right away/);
  assert.equal(a.d.querySelector('[data-xa="send"]').textContent, "Offer it");
  a.tick(a.d.querySelector(`[data-xsel="give"][data-lg="NBA1"][value="${annBest}"]`));
  a.tick(a.d.querySelector(`[data-xsel="get"][data-lg="NFL1"][value="${botWorst}"]`));
  await a.until(() => a.d.querySelector('[data-xsel="drop"][data-lg="NFL1"]'));
  const annDrop = a.d.querySelector('[data-xsel="drop"][data-lg="NFL1"]').value;
  a.tick(a.d.querySelector('[data-xsel="drop"][data-lg="NFL1"]'));
  a.d.querySelector('[data-xa="send"]').click();
  assert.ok(await a.until(() => (db.bot || []).length === 1, 30000), "the bot answered: " + a.text(a.d.querySelector(".xt")) + a.errs.join(" | "));
  assert.equal(db.bot[0].p_status, "done"); assert.equal(db.bot[0].p_team, 0);
  assert.deepEqual(db.saves.map((x) => x.id), ["NBA1", "NFL1"], "each league saved once");
  const nba2 = db.leagues.NBA1.league, nfl2 = db.leagues.NFL1.league;
  assert.ok(nba2.rosters[0].includes(annBest) && !nba2.rosters[2].includes(annBest), "basketball: the bot has him");
  assert.ok(nfl2.rosters[2].includes(botWorst) && !nfl2.rosters[2].includes(annDrop), "football: Ann has hers, and made her drop");
  assert.equal(nba2.rosters[0].length, nba.rosters[0].length, "the bot dropped one to fit him");
  assert.equal(db.bot[0].p_legs.find((g) => g.league === "NBA1").dropsTo.length, 1, "and the trade says who");
  a.w.close();

  // the bot's best football player for Ann's least valuable basketball player: no
  const saves = db.saves.length, annWorst = order(db.leagues.NBA1.league, 2, "nba").slice(-1)[0], botBest = order(db.leagues.NFL1.league, 0, "nfl")[0];
  const c = await boot(db.rpc("Ann"));
  await c.until(() => c.d.querySelector('[data-xa="new"]'), 15000);
  c.d.querySelector('[data-xa="new"]').click();
  await c.until(() => c.d.querySelector('#xt-to input[value="bot:0"]'));
  { const r = c.d.querySelector('#xt-to input[value="bot:0"]'); r.checked = true; r.dispatchEvent(new c.w.Event("change", { bubbles: true })); }
  await c.until(() => c.d.querySelectorAll(".xt-sport").length === 2, 20000);
  c.tick(c.d.querySelector(`[data-xsel="give"][data-lg="NBA1"][value="${annWorst}"]`));
  c.tick(c.d.querySelector(`[data-xsel="get"][data-lg="NFL1"][value="${botBest}"]`));
  await c.until(() => c.d.querySelector('[data-xsel="drop"][data-lg="NFL1"]'));
  c.tick(c.d.querySelector('[data-xsel="drop"][data-lg="NFL1"]'));
  c.d.querySelector('[data-xa="send"]').click();
  assert.ok(await c.until(() => db.bot.length === 2, 30000));
  assert.equal(db.bot[1].p_status, "rejected"); assert.match(db.bot[1].p_why, /enough|close/i);
  await c.until(() => /says no/.test(c.text(c.d.querySelector(".xt-build"))));
  assert.equal(db.saves.length, saves, "nothing moved");
  assert.deepEqual(c.errs, []);
  c.w.close();
});
