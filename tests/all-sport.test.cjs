// All-sport leagues (fantasy-kit/leagues.js, tools/fantasykit_clubs.sql): pick the sports, get a league in each for
// the same managers, one invite and one overall table on finish points
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8"), pause = (ms) => new Promise((r) => setTimeout(r, ms));
const html = read("fantasy/leagues/index.html"), list = JSON.parse(html.match(/\n(\[\s*"nav\.js[^\]]*\])/)[1]);

// My leagues in a test browser, signed in, with `rpc` standing in for the database
async function boot(query, rpc) {
  const body = html.slice(html.indexOf("<body"), html.indexOf("</body>")).replace(/<script[\s\S]*?<\/script>/g, "");
  const dom = new JSDOM("<!doctype html><html>" + body + "</body></html>", { url: "https://davidsolar.dev/fantasy/leagues/" + (query || ""), runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, errs = [], calls = [];
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); w.Element.prototype.scrollIntoView = function () {};
  w.fetch = async (u) => { const rel = String(u).replace(/^https:\/\/davidsolar\.dev/, "").split("?")[0], p = rel[0] === "/" ? path.join(ROOT, rel) : path.resolve(ROOT, "fantasy-kit", rel);
    try { const t = fs.readFileSync(p, "utf8"); return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t }; } catch (e) { return { ok: false, status: 404, json: async () => { throw new Error("404"); }, text: async () => "" }; } };
  w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push("rejection: " + (e.reason && e.reason.message)));
  w.localStorage.setItem("fk-auth:session", JSON.stringify({ access_token: "x", refresh_token: "y", expires_at: Math.floor(Date.now() / 1000) + 99999, user: { id: "u1", email: "d@x.com" } }));
  for (const s of list) {
    const f = s.split("?")[0], file = f.startsWith("../") ? path.join(ROOT, f.slice(3)) : path.join(ROOT, "fantasy-kit", f);
    try { w.eval(fs.readFileSync(file, "utf8")); } catch (e) { errs.push("load " + s + ": " + e.message); }
    if (/cloud\.js/.test(s)) { const C = w.FK.cloud; C.user = () => ({ id: "u1", email: "d@x.com" }); C.rpc = async (fn, a) => { calls.push([fn, a]); const r = await rpc(fn, a); return r === undefined ? {} : r; }; }
  }
  const d = w.document, until = async (ok, ms) => { for (let i = 0; i < (ms || 4000) / 20 && !ok(); i++) await pause(20); return ok(); };
  return { w, d, errs, calls, until, text: (el) => (el || d.body).textContent.replace(/\s+/g, " ").trim() };
}
const MINE = [{ id: "L1", name: "Wipe Yoenis", sport: "mlb", phase: "done", card: { teams: 12 } }];

test("My leagues offers an all-sport league; its form makes a league per sport, same size, and links them", async () => {
  const made = [];
  const p = await boot("", (fn, a) => {
    if (fn === "fk_mine") return MINE;
    if (fn === "fk_profile_me") return { ok: true, name: "Dave", username: "solar" };
    if (fn === "fk_create") { made.push(a); return { id: "N" + made.length, invite: "abc", version: 1 }; }
    if (fn === "fk_club_make") return { ok: true, id: "CLUB1", invite: "zzz" };
  });
  await p.until(() => p.d.querySelector('[data-a="club"]'));
  p.d.querySelector('[data-a="club"]').click();
  await p.until(() => p.d.querySelector("#club-new"));
  const boxes = [...p.d.querySelectorAll("#club-new input[name=cs]")];
  assert.deepEqual(boxes.map((b) => b.value), ["nba", "nfl", "nhl", "mlb", "cbb", "cfb"], "any of the six sports");
  boxes.forEach((b) => { b.checked = b.value === "nfl" || b.value === "nba" || b.value === "nhl"; });
  p.d.querySelector("#c-name").value = "The Decathlon"; p.d.querySelector("#c-me").value = "Dave"; p.d.querySelector("#c-teams").value = "8";
  p.d.querySelector("#club-new").dispatchEvent(new p.w.Event("submit", { bubbles: true, cancelable: true }));
  await p.until(() => p.calls.some((c) => c[0] === "fk_club_make") || p.d.querySelector("#c-why").textContent, 20000);
  assert.equal(p.d.querySelector("#c-why") ? p.d.querySelector("#c-why").textContent : "", "", "no error");
  assert.deepEqual(made.map((m) => m.p_sport), ["nba", "nfl", "nhl"], "one league per sport picked, in the site's sport order");
  assert.deepEqual(made.map((m) => m.p_name), ["The Decathlon NBA", "The Decathlon NFL", "The Decathlon NHL"]);
  for (const m of made) {
    assert.equal(m.p_manager, "Dave");
    assert.equal(m.p_draft.teams.length, 8, m.p_sport + " has the same number of teams");
    assert.ok(m.p_draft.season && m.p_draft.order && m.p_draft.order.length > 8, m.p_sport + " is a whole league: a draft order and a season");
  }
  assert.deepEqual(Array.from(p.calls.find((c) => c[0] === "fk_club_make")[1].p_leagues), ["N1", "N2", "N3"]);
  assert.equal(p.calls.find((c) => c[0] === "fk_club_make")[1].p_name, "The Decathlon");
  assert.deepEqual(p.errs.filter((e) => !/navigation/i.test(e)), []);
  p.w.close();
});

test("one sport isn't an all-sport league; nothing is made", async () => {
  const p = await boot("", (fn) => (fn === "fk_mine" ? [] : fn === "fk_profile_me" ? { ok: true, name: "Dave" } : {}));
  await p.until(() => p.d.querySelector('[data-a="club"]'));
  p.d.querySelector('[data-a="club"]').click();
  await p.until(() => p.d.querySelector("#club-new"));
  [...p.d.querySelectorAll("#club-new input[name=cs]")].forEach((b) => { b.checked = b.value === "nfl"; });
  p.d.querySelector("#c-name").value = "Solo"; p.d.querySelector("#c-me").value = "Dave";
  p.d.querySelector("#club-new").dispatchEvent(new p.w.Event("submit", { bubbles: true, cancelable: true }));
  await p.until(() => p.d.querySelector("#c-why") && p.d.querySelector("#c-why").textContent);
  assert.match(p.d.querySelector("#c-why").textContent, /Pick at least two sports/);
  assert.ok(!p.calls.some((c) => c[0] === "fk_create"));
  assert.equal(p.d.querySelector("#c-name").value, "Solo", "what was typed is kept");
  p.w.close();
});

// what fk_club answers for a member: three managers, football finished, basketball in season, hockey not drafted
const seat = (team, key, manager, card) => ({ team, key, manager, card: Object.assign({ teamName: "Team " + (team + 1) }, card) });
const CLUB = { ok: true, id: "CLUB1", name: "The Decathlon", teams: 3, open: 0, member: true, commish: true, invite: "zzz", me: "kB", sports: ["nba", "nfl", "nhl"], in: ["nba", "nfl", "nhl"], leagues: [
  { id: "A", name: "The Decathlon NBA", sport: "nba", phase: "season", card: { teams: 3, week: 6, weeks: 20, playoffWeeks: 3 }, seats: [seat(0, "kA", "Ann", { rank: 2, w: 3, l: 2 }), seat(1, "kB", "Dave", { rank: 1, w: 4, l: 1 }), seat(2, "kC", "Cy", { rank: 3, w: 0, l: 5 })] },
  { id: "B", name: "The Decathlon NFL", sport: "nfl", phase: "season", card: { teams: 3, week: 18, weeks: 14, playoffWeeks: 3 }, seats: [seat(0, "kA", "Ann", { rank: 1, place: 1, w: 10, l: 4 }), seat(1, "kB", "Dave", { rank: 2, place: 2, w: 8, l: 6 }), seat(2, "kC", "Cy", { rank: 3, w: 3, l: 11 })] },
  { id: "C", name: "The Decathlon NHL", sport: "nhl", phase: "setup", card: { teams: 3, claimed: 2 }, seats: [seat(0, "kA", "Ann", {}), seat(1, "kB", "Dave", {})] }] };

test("the overall table: first of N earns N, standings in progress count as they stand, and a sport with no result counts nothing", async () => {
  const p = await boot("?club=CLUB1", (fn) => (fn === "fk_club" ? CLUB : fn === "fk_profile_me" ? { ok: true, name: "Dave" } : fn === "fk_club_trades" ? { ok: true, trades: [] } : []));
  await p.until(() => p.d.querySelector(".cl-t"));
  const rows = [...p.d.querySelectorAll(".cl-t tbody tr")].map((tr) => [...tr.cells].map((c) => c.textContent.replace(/\s+/g, " ").trim()));
  assert.deepEqual(rows, [
    ["1", "Ann", "5", "2nd2 pts so far", "1st3 pts", "–"],
    ["1", "Dave You", "5", "1st3 pts so far", "2nd2 pts", "–"],
    ["3", "Cy", "2", "3rd1 pt so far", "3rd1 pt", "not in"]], "Ann and Dave are level on points and on firsts, so they share first; Cy is third");
  assert.deepEqual([...p.d.querySelectorAll(".cl-t thead th")].map((th) => th.textContent.trim()), ["#", "Manager", "Points", "NBA", "NFL", "NHL"], "the total comes right after the name, so it stays on screen on a phone");
  assert.ok(p.d.querySelector(".cl-t tbody tr.me .cl-you"), "your row is marked");
  assert.match(p.d.querySelector(".cl-link").value, /^https:\/\/davidsolar\.dev\/fantasy\/leagues\/\?club=CLUB1&code=zzz$/, "the commissioner gets one invite link");
  assert.deepEqual([...p.d.querySelectorAll(".lgl a.lgc")].map((a) => a.getAttribute("href")), ["/fantasy/league/?id=A", "/fantasy/league/?id=B", "/fantasy/league/?id=C"], "each sport's league is one tap away");
  assert.match(p.text(p.d.querySelector(".lgl")), /Week 6 of 20.*Season over.*Draft room open, 2 of 3 teams claimed/);
  // two of its sports have drafted, so cross-sport trades are offered
  await p.until(() => /None yet/.test(p.text(p.d.querySelector(".xt"))));
  assert.match(p.text(p.d.querySelector(".xt")), /Cross-sport trades\s*Propose a trade\s*None yet/);
  assert.deepEqual(p.errs, []);
  p.w.close();
});

test("the invite: one name joins every sport; someone not in it sees no standings", async () => {
  const peek = { ok: true, id: "CLUB1", name: "The Decathlon", teams: 8, open: 5, member: false, commish: false, sports: ["nfl", "nba"], in: [] };
  const p = await boot("?club=CLUB1&code=zzz", (fn, a) => (fn === "fk_club" ? peek : fn === "fk_profile_me" ? { ok: true, name: "Pat" } : fn === "fk_club_join" ? { ok: true, team: 3, leagues: ["A", "B"] } : []));
  await p.until(() => p.d.querySelector("#club-join"));
  assert.match(p.text(p.d.querySelector("#club-join")), /The Decathlon An all-sport league: NBA, NFL\. 8 managers, 5 open\. Join once and you have a team in both sport/);
  assert.ok(!p.d.querySelector(".cl-t"));
  p.d.querySelector("#cj-name").value = "Pat";
  p.d.querySelector("#club-join").dispatchEvent(new p.w.Event("submit", { bubbles: true, cancelable: true }));
  await p.until(() => p.calls.some((c) => c[0] === "fk_club_join"));
  assert.deepEqual(Object.assign({}, p.calls.find((c) => c[0] === "fk_club_join")[1]), { p_id: "CLUB1", p_invite: "zzz", p_manager: "Pat" });
  p.w.close();
  // without the code, a stranger gets a plain message
  const q = await boot("?club=CLUB1", (fn) => (fn === "fk_club" ? peek : []));
  await q.until(() => /You're not in The Decathlon/.test(q.text()));
  assert.match(q.text(), /You're not in The Decathlon\. Ask its commissioner for the invite link\./);
  q.w.close();
});

test("My leagues lists the all-sport leagues you're in, each one tap from its table", async () => {
  const mine = MINE.concat([{ id: "A", name: "The Decathlon NBA", sport: "nba", phase: "setup", club: "CLUB1", clubName: "The Decathlon", card: { teams: 8, claimed: 1 } }, { id: "B", name: "The Decathlon NFL", sport: "nfl", phase: "setup", club: "CLUB1", clubName: "The Decathlon", card: { teams: 8, claimed: 1 } }]);
  const p = await boot("", (fn) => (fn === "fk_mine" ? mine : fn === "fk_profile_me" ? { ok: true, name: "Dave" } : []));
  await p.until(() => p.d.querySelector(".cl-card"));
  const c = p.d.querySelector(".cl-card");
  assert.equal(c.getAttribute("href"), "/fantasy/leagues/?club=CLUB1");
  assert.match(p.text(c), /The Decathlon\s*NBA, NFL\s*Overall table/);
  assert.equal(p.d.querySelectorAll(".cl-card").length, 1, "one card for the group, not one per sport");
  p.w.close();
});

test("the database script: the three functions, and the overall table's numbers come from the same card My leagues shows", () => {
  const sql = read("tools/fantasykit_clubs.sql");
  for (const f of ["fk_club_make(p_name text, p_leagues text[])", "fk_club(p_id text)", "fk_club_join(p_id text, p_invite text, p_manager text)"]) assert.ok(sql.includes("function public." + f), f);
  assert.match(sql, /'club', l\.club, 'clubName'/, "fk_mine says which all-sport league a league is in");
  assert.match(sql, /'card', fk_card\(l, s\.team\)/);
  assert.match(sql, /alter table public\.fk_clubs enable row level security/);
});
