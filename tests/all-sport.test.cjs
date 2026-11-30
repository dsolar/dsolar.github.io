// All-sport leagues (fantasy-kit/leagues.js, tools/fantasykit_clubs.sql): pick the sports, get a league in each for
// the same managers, one invite and one overall table on finish points
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8"), pause = (ms) => new Promise((r) => setTimeout(r, ms));
const html = read("fantasy/leagues/index.html"), list = JSON.parse(html.match(/\n(\[\s*"nav\.js[^\]]*\])/)[1]);

// My leagues in a test browser, signed in, with `rpc` standing in for the database
async function boot(query, rpc, extra) {
  const body = html.slice(html.indexOf("<body"), html.indexOf("</body>")).replace(/<script[\s\S]*?<\/script>/g, "");
  const dom = new JSDOM("<!doctype html><html>" + body + "</body></html>", { url: "https://davidsolar.dev/fantasy/leagues/" + (query || ""), runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, errs = [], calls = [];
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); }; w.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); this.dispatchEvent(new w.Event("close")); };
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); w.Element.prototype.scrollIntoView = function () {};
  w.fetch = async (u) => { const rel = String(u).replace(/^https:\/\/davidsolar\.dev/, "").split("?")[0], p = rel[0] === "/" ? path.join(ROOT, rel) : path.resolve(ROOT, "fantasy-kit", rel);
    try { const t = fs.readFileSync(p, "utf8"); return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t }; } catch (e) { return { ok: false, status: 404, json: async () => { throw new Error("404"); }, text: async () => "" }; } };
  w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push("rejection: " + (e.reason && e.reason.message)));
  w.localStorage.setItem("fk-auth:session", JSON.stringify({ access_token: "x", refresh_token: "y", expires_at: Math.floor(Date.now() / 1000) + 99999, user: { id: "u1", email: "d@x.com" } }));
  for (const s of list.slice(0, -1).concat(extra || [], list.slice(-1))) {
    const f = s.split("?")[0], file = f.startsWith("../") ? path.join(ROOT, f.slice(3)) : path.join(ROOT, "fantasy-kit", f);
    try { w.eval(fs.readFileSync(file, "utf8")); } catch (e) { errs.push("load " + s + ": " + e.message); }
    if (/cloud\.js/.test(s)) { const C = w.FK.cloud; C.user = () => ({ id: "u1", email: "d@x.com" }); C.rpc = async (fn, a) => { calls.push([fn, a]); const r = await rpc(fn, a); return r === undefined ? {} : r; }; }
  }
  const d = w.document, until = async (ok, ms) => { for (let i = 0; i < (ms || 4000) / 20 && !ok(); i++) await pause(20); return ok(); };
  // a page often goes on working after a test's last check (a join opening the league's page, a save finishing):
  // closing the window a moment later keeps that work from landing in a closed window
  const close0 = w.close.bind(w); w.close = () => setTimeout(close0, 200);
  return { w, d, errs, calls, until, text: (el) => (el || d.body).textContent.replace(/\s+/g, " ").trim() };
}
// Start a league, then "All sports" in its sport row
async function openAll(p) {
  await p.until(() => p.d.querySelector('[data-a="new"]'));
  p.d.querySelector('[data-a="new"]').click();
  await p.until(() => p.d.querySelector('.nl-sports input[value="all"]'));
  const all = p.d.querySelector('.nl-sports input[value="all"]'); all.checked = true; all.dispatchEvent(new p.w.Event("change", { bubbles: true }));
  await p.until(() => p.d.querySelector("#club-new"));
}
const MINE = [{ id: "L1", name: "Wipe Yoenis", sport: "mlb", phase: "done", card: { teams: 12 } }];

test("Start a league offers All sports; its form makes a league per sport, same size, and links them", async () => {
  const made = [];
  const p = await boot("", (fn, a) => {
    if (fn === "fk_mine") return MINE;
    if (fn === "fk_profile_me") return { ok: true, name: "Dave", username: "solar" };
    if (fn === "fk_create") { made.push(a); return { id: "N" + made.length, invite: "abc", version: 1 }; }
    if (fn === "fk_club_make") return { ok: true, id: "CLUB1", invite: "zzz" };
  });
  await openAll(p);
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
    // a sport that's out of season waits for its next real season: its draft is set for then
    const S = require("../fantasy-kit/sports.js"), d = new Date(); d.setUTCHours(13, 0, 0, 0); do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() !== 1);
    if (!S.seasonOn(m.p_sport, d)) assert.ok(m.p_draft.startAt > Date.now() && m.p_draft.season.waitFor, m.p_sport + " waits for its season");
    if (m.p_draft.startAt) assert.ok(S.seasonOn(m.p_sport, new Date(m.p_draft.startAt + 3 * 864e5)), m.p_sport + " drafts just before its first real week");
  }
  assert.deepEqual(JSON.parse(JSON.stringify(made.map((m) => m.p_draft.teams.map((t) => t.name).slice(1)))), made.map(() => ["Overtime", "Comeback Kids", "Home Field", "Sudden Death", "Clutch Gene", "Box Seats", "Bench Mob"]), "every bot team has one name in every sport");
  assert.deepEqual(Array.from(p.calls.find((c) => c[0] === "fk_club_make")[1].p_leagues), ["N1", "N2", "N3"]);
  assert.equal(p.calls.find((c) => c[0] === "fk_club_make")[1].p_name, "The Decathlon");
  assert.deepEqual(p.errs.filter((e) => !/navigation/i.test(e)), []);
  p.w.close();
});

test("one sport isn't an all-sport league; nothing is made", async () => {
  const p = await boot("", (fn) => (fn === "fk_mine" ? [] : fn === "fk_profile_me" ? { ok: true, name: "Dave" } : {}));
  await openAll(p);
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

test("the hub: this week in every sport, and the overall table with every team, first earning 25", async () => {
  const p = await boot("?club=CLUB1", (fn) => (fn === "fk_club" ? CLUB : fn === "fk_profile_me" ? { ok: true, name: "Dave" } : fn === "fk_club_trades" ? { ok: true, trades: [] } : []));
  await p.until(() => p.d.querySelector(".cl-t"));
  const rows = [...p.d.querySelectorAll(".cl-t tbody tr")].map((tr) => [...tr.cells].map((c) => c.textContent.replace(/\s+/g, " ").trim()));
  assert.deepEqual(rows, [
    ["1", "Team 1Ann", "43", "2nd18 pts so far", "1st25 pts", "–"],
    ["1", "Team 2 YouDave", "43", "1st25 pts so far", "2nd18 pts", "–"],
    ["3", "Team 3Cy", "30", "3rd15 pts so far", "3rd15 pts", "–"]], "Ann and Dave are level on points and on firsts, so they share first; Cy is third");
  assert.deepEqual([...p.d.querySelectorAll(".cl-t thead th")].map((th) => th.textContent.trim()), ["#", "Team", "Points", "NBA", "NFL", "NHL"], "the total comes right after the name, so it stays on screen on a phone");
  assert.ok(p.d.querySelector(".cl-t tbody tr.me .cl-you"), "your row is marked");
  assert.deepEqual([...p.d.querySelectorAll(".cl-tabs a")].map((a) => a.textContent), ["Overview", "Standings", "My teams", "Trades", "Schedule", "Commissioner"]);
  // the week in every sport, each one tap from its league
  assert.deepEqual([...p.d.querySelectorAll(".hw-g a.hw")].map((a) => a.getAttribute("href").split("#")[0]), ["/fantasy/league/?id=A", "/fantasy/league/?id=B", "/fantasy/league/?id=C"], "each sport's league is one tap away");
  assert.match(p.text(p.d.querySelector(".hw-g")), /Week 6 of 20.*Season over.*Draft room open, 2 of 3 teams claimed/);
  // nobody's team is open, so no invite card; the Standings tab adds the most each team can still finish with
  assert.ok(!p.d.querySelector(".cl-link"));
  p.w.location.hash = "#table"; await p.until(() => p.d.querySelector(".cl-max"));
  assert.deepEqual([...p.d.querySelectorAll(".cl-t tbody tr")].map((tr) => tr.cells[3].textContent.trim()), ["75", "68", "65"], "first place in the two sports still going, plus what each banked in the finished one");
  // two of its sports have drafted, so cross-sport trades are offered on the Trades tab
  p.w.location.hash = "#trades";
  await p.until(() => p.d.querySelector(".xt") && /None yet/.test(p.text(p.d.querySelector(".xt"))));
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
  assert.match(p.text(c), /The Decathlon\s*NBA: draft room open.*· NFL: draft room open.*Overall table/);
  assert.equal(p.d.querySelectorAll(".cl-card").length, 1, "one card for the group, not one per sport");
  assert.ok(![...p.d.querySelectorAll("a[href*='league/?id=']")].some((a) => /id=(A|B)\b/.test(a.getAttribute("href"))), "and its sports aren't listed again on their own");
  assert.match(p.text(p.d.querySelector(".dl-lede")), new RegExp(`^${MINE.length + 1} leagues`), "it counts as one league");
  p.w.close();
});

test("the database script: the three functions, and the overall table's numbers come from the same card My leagues shows", () => {
  const sql = read("tools/fantasykit_clubs.sql");
  for (const f of ["fk_club_make(p_name text, p_leagues text[])", "fk_club(p_id text)", "fk_club_join(p_id text, p_invite text, p_manager text)"]) assert.ok(sql.includes("function public." + f), f);
  assert.match(sql, /'club', l\.club, 'clubName'/, "fk_mine says which all-sport league a league is in");
  assert.match(sql, /'card', fk_card\(l, s\.team\)/);
  assert.match(sql, /alter table public\.fk_clubs enable row level security/);
});

// ---- running one: the commissioner's controls, a sport added later, a failed setup, and sports that play no games ----
const submit = (p, sel) => p.d.querySelector(sel || "#fk-dlg form").dispatchEvent(new p.w.Event("submit", { bubbles: true, cancelable: true }));
const args = (p, fn) => { const c = p.calls.filter((x) => x[0] === fn).pop(); return c && Object.assign({}, c[1]); };

test("the commissioner renames it, takes a sport out, adds one, ends it and deletes it; a manager sees none of that", async () => {
  let club = JSON.parse(JSON.stringify(CLUB));
  const mine = [{ id: "M", name: "Roto Ball", sport: "mlb", commish: true, phase: "setup", card: { teams: 3 } }, { id: "M12", name: "Wipe Yoenis", sport: "mlb", commish: true, card: { teams: 12 } },
    { id: "Q", name: "Sunday", sport: "cfb", commish: true, oneWeek: true, card: { teams: 3 } }, { id: "A", name: "The Decathlon NBA", sport: "nba", commish: true, club: "CLUB1", card: { teams: 3 } }, { id: "F", name: "Friend's", sport: "cbb", commish: false, card: { teams: 3 } }];
  const p = await boot("?club=CLUB1#commish", (fn, a) => {
    if (fn === "fk_club") return club;
    if (fn === "fk_club_trades") return { ok: true, trades: [] };
    if (fn === "fk_mine") return mine;
    if (fn === "fk_club_rename") { club = Object.assign({}, club, { name: a.p_name }); return { ok: true, name: a.p_name }; }
    if (fn === "fk_club_unlink") return a.p_league ? { ok: true } : { ok: true, ended: true };
    if (fn === "fk_club_link") return { ok: true, sport: "mlb" };
    if (fn === "fk_club_delete") return { ok: true, leagues: 3 };
    return fn === "fk_profile_me" ? { ok: true, name: "Dave" } : [];
  });
  await p.until(() => p.d.querySelector(".cl-mg"));
  assert.deepEqual([...p.d.querySelectorAll(".cl-mg [data-ca]")].map((b) => b.dataset.ca + (b.dataset.lg ? ":" + b.dataset.lg : "")), ["rename", "kind", "slug", "unlink:A", "unlink:B", "unlink:C", "link", "end", "delete"]);
  // rename
  p.d.querySelector('[data-ca="rename"]').click();
  assert.equal(p.d.querySelector("#cl-rn").value, "The Decathlon");
  p.d.querySelector("#cl-rn").value = "Solar Cup"; submit(p);
  await p.until(() => /Solar Cup/.test(p.text(p.d.querySelector("h1"))));
  assert.deepEqual(args(p, "fk_club_rename"), { p_id: "CLUB1", p_name: "Solar Cup" });
  // take a sport out: it asks first, and says what happens to the league
  p.d.querySelector('[data-ca="unlink"][data-lg="C"]').click();
  assert.match(p.text(p.d.querySelector("#fk-dlg")), /Take NHL out\?\s*The Decathlon NHL carries on by itself/);
  assert.ok(!p.calls.some((c) => c[0] === "fk_club_unlink"), "nothing until it's confirmed");
  submit(p); await p.until(() => p.calls.some((c) => c[0] === "fk_club_unlink"));
  assert.deepEqual(args(p, "fk_club_unlink"), { p_id: "CLUB1", p_league: "C" });
  // add a sport: only leagues that fit are offered (yours, another sport, same size, not a quick game, not linked)
  await p.until(() => p.d.querySelector('[data-ca="link"]') && !p.d.querySelector('[data-ca="link"]').disabled);
  p.d.querySelector('[data-ca="link"]').click();
  await p.until(() => p.d.querySelector("#cl-add"));
  assert.deepEqual([...p.d.querySelectorAll("#cl-add option")].map((o) => o.value + "|" + o.textContent), ["M|MLB: Roto Ball"]);
  submit(p); await p.until(() => p.calls.some((c) => c[0] === "fk_club_link"));
  assert.deepEqual(args(p, "fk_club_link"), { p_id: "CLUB1", p_league: "M" });
  // delete: the name has to be typed
  await p.until(() => p.d.querySelector('[data-ca="delete"]'));
  p.d.querySelector('[data-ca="delete"]').click();
  p.d.querySelector("#cl-del").value = "the decathlon"; submit(p); await pause(30);
  assert.ok(!p.calls.some((c) => c[0] === "fk_club_delete"), "the wrong name deletes nothing");
  p.d.querySelector("#cl-del").value = "Solar Cup"; submit(p); await p.until(() => p.calls.some((c) => c[0] === "fk_club_delete"));
  assert.deepEqual(args(p, "fk_club_delete"), { p_id: "CLUB1", p_name: "Solar Cup" });
  // end it: the leagues are kept
  p.d.querySelector('[data-ca="end"]').click();
  assert.match(p.text(p.d.querySelector("#fk-dlg")), /Every sport's league carries on by itself/);
  submit(p); await p.until(() => p.calls.filter((c) => c[0] === "fk_club_unlink").length === 2);
  assert.deepEqual(args(p, "fk_club_unlink"), { p_id: "CLUB1", p_league: null });
  assert.deepEqual(p.errs.filter((e) => !/navigation/i.test(e)), []);
  p.w.close();
  // a two-sport league can't lose one; a manager who isn't the commissioner gets no controls
  const two = Object.assign({}, CLUB, { leagues: CLUB.leagues.slice(0, 2), sports: ["nba", "nfl"], in: ["nba", "nfl"] });
  const q = await boot("?club=CLUB1#commish", (fn) => (fn === "fk_club" ? two : fn === "fk_club_trades" ? { ok: true, trades: [] } : []));
  await q.until(() => q.d.querySelector(".cl-mg"));
  assert.ok([...q.d.querySelectorAll('[data-ca="unlink"]')].every((b) => b.disabled));
  q.w.close();
  const r = await boot("?club=CLUB1", (fn) => (fn === "fk_club" ? Object.assign({}, CLUB, { commish: false, invite: undefined }) : fn === "fk_club_trades" ? { ok: true, trades: [] } : []));
  await r.until(() => r.d.querySelector(".cl-t"));
  assert.ok(!r.d.querySelector(".cl-mg") && !r.d.querySelector("[data-ca]"));
  r.w.close();
});

test("a sport added after you joined: one tap gets you a team there, with no invite code", async () => {
  const club = Object.assign({}, CLUB, { commish: false, invite: undefined, me: "kC", in: ["nba", "nfl"] });
  const p = await boot("?club=CLUB1", (fn) => (fn === "fk_club" ? club : fn === "fk_club_trades" ? { ok: true, trades: [] } : fn === "fk_club_join" ? { ok: true, team: 2, leagues: ["C"] } : []));
  await p.until(() => p.d.querySelector('[data-ca="join"]'));
  assert.match(p.text(p.d.querySelector('[data-ca="join"]').closest(".card")), /You don't have a team in NHL yet\. Join and you're in\. Join NHL/);
  p.d.querySelector('[data-ca="join"]').click();
  await p.until(() => p.calls.some((c) => c[0] === "fk_club_join"));
  assert.deepEqual(args(p, "fk_club_join"), { p_id: "CLUB1", p_invite: "", p_manager: "" });
  p.w.close();
});

test("a setup that fails partway takes back the leagues it had made", async () => {
  let n = 0;
  const p = await boot("", (fn, a) => {
    if (fn === "fk_mine") return [];
    if (fn === "fk_profile_me") return { ok: true, name: "Dave" };
    if (fn === "fk_create") { n++; return n === 2 ? { error: "You've made 10 leagues today. Try again tomorrow." } : { id: "N" + n, invite: "abc", version: 1 }; }
    if (fn === "fk_club_undo") return { ok: true, removed: a.p_leagues.length };
  });
  await openAll(p);
  [...p.d.querySelectorAll("#club-new input[name=cs]")].forEach((b) => { b.checked = b.value === "nfl" || b.value === "nba"; });
  p.d.querySelector("#c-name").value = "The Decathlon"; p.d.querySelector("#c-me").value = "Dave";
  submit(p, "#club-new");
  await p.until(() => p.d.querySelector("#c-why") && p.d.querySelector("#c-why").textContent, 20000);
  assert.deepEqual(Array.from(args(p, "fk_club_undo").p_leagues), ["N1"]);
  assert.equal(p.d.querySelector("#c-why").textContent, "NFL: You've made 10 leagues today. Try again tomorrow. Nothing was made.");
  assert.ok(!p.calls.some((c) => c[0] === "fk_club_make"));
  p.w.close();
});

test("rotisserie, total points and guillotine sports get a finish from their own standings", async () => {
  const teams = [0, 1, 2].map((id) => ({ id, name: "T" + id }));
  const total = { teams, settings: { format: "total", weeks: 10 }, results: { 1: { total: [{ team: 0, score: 90, rank: 2 }, { team: 1, score: 120, rank: 1 }, { team: 2, score: 90, rank: 2 }] } } };
  const roto = { teams, settings: { format: "roto", weeks: 10 }, results: { 1: { cats: [{ k: "pts" }, { k: "to", low: true }], roto: { 0: { cats: { pts: 50, to: 9 }, parts: {} }, 1: { cats: { pts: 40, to: 5 }, parts: {} }, 2: { cats: { pts: 30, to: 7 }, parts: {} } } } } };
  const gl = { teams, settings: { format: "guillotine", weeks: 2 }, chopped: [{ team: 2, week: 1, place: 3 }], alive: [0, 1], results: { 1: { block: [{ team: 1, score: 100, rank: 1 }, { team: 0, score: 80, rank: 2 }, { team: 2, score: 60, rank: 3 }] } } };
  const docs = { T: total, R: roto, GL: gl };
  const seats = [seat(0, "kA", "Ann", {}), seat(1, "kB", "Dave", {}), seat(2, "kC", "Cy", {})];
  const club = Object.assign({}, CLUB, { sports: ["nba", "nfl", "mlb"], in: ["nba", "nfl", "mlb"], leagues: [
    { id: "T", name: "Total", sport: "nba", phase: "season", card: { teams: 3, week: 2, weeks: 10, playoffWeeks: 0, format: "total" }, seats },
    { id: "R", name: "Roto", sport: "mlb", phase: "season", card: { teams: 3, week: 2, weeks: 10, playoffWeeks: 0, format: "roto" }, seats },
    { id: "GL", name: "Chop", sport: "nfl", phase: "season", card: { teams: 3, week: 2, weeks: 2, playoffWeeks: 0, format: "guillotine" }, seats }] });
  const p = await boot("?club=CLUB1", (fn, a) => (fn === "fk_club" ? club : fn === "fk_club_trades" ? { ok: true, trades: [] } : fn === "fk_view" ? { name: a.p_id, sport: "nba", league: docs[a.p_id] } : []), ["league.js", "season.js"]);
  const rows = () => [...p.d.querySelectorAll(".cl-t tbody tr")].map((tr) => [...tr.cells].map((c) => c.textContent.replace(/\s+/g, " ").trim()));
  await p.until(() => p.d.querySelector(".cl-t") && /pts/.test(p.text(p.d.querySelector(".cl-t tbody"))), 8000);
  // total: Dave 120 is first, Ann and Cy level on 90 share second. roto: pts 3/2/1, turnovers (low wins) 1/3/2: Dave 5, Ann 4, Cy 3.
  // guillotine: Cy was chopped third (final); Dave leads Ann among the two still alive.
  assert.deepEqual(rows(), [
    ["1", "T1 YouDave", "75", "1st25 pts so far", "1st25 pts so far", "1st25 pts so far"],
    ["2", "T0Ann", "54", "2nd18 pts so far", "2nd18 pts so far", "2nd18 pts so far"],
    ["3", "T2Cy", "48", "2nd18 pts so far", "3rd15 pts", "3rd15 pts so far"]]);
  assert.equal(p.calls.filter((c) => c[0] === "fk_view").length, 3, "each of those leagues is read once");
  assert.deepEqual(p.errs, []);
  p.w.close();
});

test("the database script: running an all-sport league", () => {
  const sql = read("tools/fantasykit_clubs.sql");
  for (const f of ["fk_club_rename(p_id text, p_name text)", "fk_club_link(p_id text, p_league text)", "fk_club_unlink(p_id text, p_league text default null)", "fk_club_delete(p_id text, p_name text)", "fk_club_undo(p_leagues text[])"]) assert.ok(sql.includes("function public." + f), f);
  assert.match(sql, /if was is null and c\.invite <> coalesce\(p_invite, ''\)/, "a manager already in one sport joins an added sport without the code");
  assert.match(sql, /l\.created_at > now\(\) - interval '15 minutes'/, "the undo only reaches leagues made minutes ago");
  assert.match(sql, /btrim\(coalesce\(p_name, ''\)\) <> c\.name/, "deleting asks for the name");
});

test("All sports is a choice in Start a league's sport row, not a button of its own, and switching keeps what was typed", async () => {
  const p = await boot("", (fn) => (fn === "fk_mine" ? MINE : fn === "fk_profile_me" ? { ok: true, name: "Dave" } : []));
  await p.until(() => p.d.querySelector('[data-a="new"]'));
  assert.ok(!p.d.querySelector('[data-a="club"]'), "My leagues has Start a league and Quick game, nothing else to learn");
  p.d.querySelector('[data-a="new"]').click();
  await p.until(() => p.d.querySelector(".nl-sports"));
  assert.deepEqual([...p.d.querySelectorAll(".nl-sports input")].map((i) => i.value), ["nba", "nfl", "nhl", "mlb", "cbb", "cfb", "all"], "the six sports, then All sports");
  p.d.querySelector("#n-name").value = "The Decathlon";
  const pick = async (v, sel) => { const el = p.d.querySelector(`.nl-sports input[value="${v}"]`); el.checked = true; el.dispatchEvent(new p.w.Event("change", { bubbles: true })); await p.until(() => p.d.querySelector(sel)); };
  await pick("all", "#club-new");
  assert.match(p.text(p.d.querySelector("h1")), /Start an all-sport league/);
  assert.equal(p.d.querySelector('.nl-sports input[value="all"]').checked, true, "the same row, with All sports picked");
  assert.equal(p.d.querySelector("#c-name").value, "The Decathlon", "the name typed on the other form came along");
  p.d.querySelector("#c-name").value = "Solar Cup";
  // back to one sport
  await pick("nhl", "form#new");
  assert.match(p.text(p.d.querySelector("h1")), /Start a hockey league/);
  assert.equal(p.d.querySelector('.nl-sports input[value="nhl"]').checked, true);
  assert.ok(!p.d.querySelector("#club-new"));
  assert.deepEqual(p.errs, []);
  p.w.close();
  // a link can open straight on it
  const q = await boot("?new=all", (fn) => (fn === "fk_mine" ? [] : fn === "fk_profile_me" ? { ok: true, name: "Dave" } : []));
  await q.until(() => q.d.querySelector("#club-new"));
  assert.ok(q.d.querySelector("#club-new"));
  q.w.close();
});

test("Schedule: a sport that's out of season offers to wait for its next real season, and saves its draft for then", async () => {
  const S = require("../fantasy-kit/sports.js");
  // a sport that's out of season this week, whenever the test runs
  const nextMon = (() => { const d = new Date(); d.setUTCHours(13, 0, 0, 0); do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() !== 1); return d; })();
  const k = ["mlb", "nba", "nhl", "nfl"].find((x) => !S.seasonOn(x, nextMon));
  const draft = { phase: "setup", teams: [0, 1, 2].map((i) => ({ id: i, name: "T" + i })), board: [], order: [], season: { format: "h2h", weeks: 14, deadline: 11, playoffTeams: 2 } };
  const club = Object.assign({}, CLUB, { leagues: [CLUB.leagues[0], { id: "X", name: "The Decathlon " + k.toUpperCase(), sport: k, phase: "setup", card: { teams: 3, claimed: 3 }, seats: CLUB.leagues[0].seats }] });
  const saves = [];
  const p = await boot("?club=CLUB1#dates", (fn, a) => {
    if (fn === "fk_club") return club;
    if (fn === "fk_club_trades") return { ok: true, trades: [] };
    if (fn === "fk_view" && a.p_id === "X") return { name: "X", sport: k, version: 3, draft: JSON.parse(JSON.stringify(draft)), league: null };
    if (fn === "fk_save") { saves.push(a); return { ok: true, version: 4 }; }
    return fn === "fk_profile_me" ? { ok: true, name: "Dave" } : [];
  }, ["league.js", "season.js"]);
  await p.until(() => p.d.querySelector('[data-ca="wait"][data-lg="X"]'), 8000);
  assert.match(p.text(p.d.querySelector(".tl-list")), /Out of season now, so its scores would be simulated/);
  p.d.querySelector('[data-ca="wait"][data-lg="X"]').click();
  await p.until(() => saves.length === 1);
  const d = saves[0].p_draft, start = S.seasonStart(k, Date.now());
  assert.equal(saves[0].p_version, 3);
  assert.ok(d.startAt > Date.now() && d.startAt < start + 10 * 864e5, "the draft is set for when the next season starts");
  assert.ok(S.seasonOn(k, new Date(d.startAt + 3 * 864e5)), "its first week is inside the real season");
  assert.ok(d.season.weeks > 14 || k === "nfl", "sized to the whole season");
  assert.equal(d.season.deadline, d.season.weeks - 3);
  assert.match(d.season.waitFor, /^20\d\d/);
  await p.until(() => /waits for the/.test(p.text()));
  await pause(100);
  p.w.close();
});

test("One combined draft: the leagues wait for it, and the draft is saved with the all-sport league", async () => {
  const made = [], drafts = [];
  const p = await boot("", (fn, a) => {
    if (fn === "fk_mine") return MINE;
    if (fn === "fk_profile_me") return { ok: true, name: "Dave", username: "solar" };
    if (fn === "fk_create") { made.push(a); return { id: "N" + made.length, invite: "abc", version: 1 }; }
    if (fn === "fk_club_make") return { ok: true, id: "CLUB1", invite: "zzz" };
    if (fn === "fk_club_draft_save") { drafts.push(JSON.parse(JSON.stringify(a))); return { ok: true, version: 1 }; }
  });
  await openAll(p);
  [...p.d.querySelectorAll("#club-new input[name=cs]")].forEach((b) => { b.checked = b.value === "nba" || b.value === "mlb"; });
  p.d.querySelector("#c-name").value = "Deca"; p.d.querySelector("#c-me").value = "Dave"; p.d.querySelector("#c-teams").value = "6";
  p.d.querySelector('#club-new input[name=cdraft][value="one"]').checked = true;
  p.d.querySelector("#club-new").dispatchEvent(new p.w.Event("submit", { bubbles: true, cancelable: true }));
  await p.until(() => drafts.length || (p.d.querySelector("#c-why") && p.d.querySelector("#c-why").textContent), 20000);
  assert.equal(drafts.length, 1, "the combined draft is saved");
  assert.ok(made.every((m) => m.p_draft.viaClub && !m.p_draft.startAt), "each sport's league waits for the combined draft, with no draft time of its own");
  const D = drafts[0].p_draft;
  assert.equal(drafts[0].p_id, "CLUB1"); assert.equal(drafts[0].p_version, 0);
  assert.deepEqual(D.multi.sports.map((s) => s.key), ["nba", "mlb"]);
  assert.deepEqual(D.multi.sports.map((s) => s.league), ["N1", "N2"]);
  assert.equal(D.rounds, D.multi.sports.reduce((a, s) => a + s.size, 0), "every sport's roster, all in one draft");
  assert.equal(D.teams.length, 6); assert.equal(D.teams[0].name, made[0].p_draft.teams[0].name);
  assert.deepEqual(D.order.slice(6, 12), D.order.slice(0, 6).reverse(), "one snake order");
  await pause(100);
  p.w.close();
});
