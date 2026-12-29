// The links between Draft Lab's player cards and the hubs. Needs jsdom, like the hub UI tests:
//   npm install --no-save --prefix /tmp/qa jsdom && NODE_PATH=/tmp/qa/node_modules node --test tests/hub-links.test.cjs
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function page(url) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div class="mast"><h1>Hub</h1></div><div id="top"></div><div id="app"></div></body></html>', { url, runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
  w.matchMedia = w.matchMedia || (() => ({ matches: false, addEventListener() {}, addListener() {} }));
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  w.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  return w;
}

test("a hub that can't find a linked player opens its search with his name typed", () => {
  const w = page("https://davidsolar.dev/nba/?card=some-bench-guy&n=Some+Bench+Guy");
  w.eval(read("assets/search.js"));
  const opened = [];
  w.Search.mount({ sport: "nba", index: () => [{ id: "jayson-tatum", kind: "p", name: "Jayson Tatum" }], open: (x) => opened.push(x.id) });
  w.Search.miss("jayson-tatum");          // not the linked id (a click inside the hub): nothing happens
  assert.equal(w.document.querySelector("dialog.ds-srch"), null);
  w.Search.miss("some-bench-guy");
  const dlg = w.document.querySelector("dialog.ds-srch");
  assert.ok(dlg && dlg.hasAttribute("open"), "the search box is open");
  assert.equal(dlg.querySelector("input").value, "Some Bench Guy");
  assert.match(dlg.querySelector(".ds-srch-list").textContent, /No player or team matches/);
  dlg.close(); w.Search.miss("some-bench-guy");
  assert.ok(!dlg.hasAttribute("open"), "once only");
  w.Search.open();                        // the Search button still starts empty
  assert.equal(dlg.querySelector("input").value, "");
});

test("a link without a name, or a hub opened plainly, never opens the search box", () => {
  for (const url of ["https://davidsolar.dev/nba/?card=some-bench-guy", "https://davidsolar.dev/nba/"]) {
    const w = page(url);
    w.eval(read("assets/search.js"));
    w.Search.mount({ sport: "nba", index: () => [], open() {} });
    w.Search.miss("some-bench-guy");
    assert.equal(w.document.querySelector("dialog.ds-srch"), null, url);
  }
});

test("a hub's search also finds players in the other five hubs and sends you to their cards", async () => {
  const w = page("https://davidsolar.dev/nba/");
  w.fetch = async (url) => { const f = String(url).replace(/^\//, ""); return fs.existsSync(path.join(ROOT, f)) ? { ok: true, json: async () => JSON.parse(read(f)) } : { ok: false }; };
  w.eval(read("assets/search.js"));
  const rows = JSON.parse(read("fantasy-kit/data/search.json")).players;
  const qb = rows.find((r) => r[0] === "nfl" && r[4] === "QB"), hoop = rows.find((r) => r[0] === "nba");
  const went = [], opened = [];
  w.Search.mount({ sport: "nba", index: () => [{ id: hoop[1], kind: "p", name: hoop[2] }], open: (x) => opened.push(x.id), go: (u) => went.push(u) });
  w.Search.open();
  await new Promise((r) => setTimeout(r, 30));
  const dlg = w.document.querySelector("dialog.ds-srch"), input = dlg.querySelector("input"), type = (v) => { input.value = v; input.dispatchEvent(new w.Event("input")); };
  type(qb[2]);
  const labels = () => [...dlg.querySelectorAll(".ds-sr-lbl")].map((x) => x.textContent), names = () => [...dlg.querySelectorAll(".ds-sr b")].map((x) => x.textContent);
  assert.deepEqual(labels(), ["Other hubs"]);
  assert.ok(names().includes(qb[2]));
  assert.match(dlg.querySelector(".ds-sr small").textContent, /^NFL · QB/);
  assert.match(dlg.querySelector(".ds-sr-empty").textContent, /No one in this hub matches/);
  input.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter" }));
  assert.deepEqual(went, [`/nfl/?card=${encodeURIComponent(qb[1])}&n=${encodeURIComponent(qb[2])}`]);
  // this hub's own players never repeat under "Other hubs", and two letters aren't enough to search everything
  w.Search.open(hoop[2]);
  assert.deepEqual(labels().filter((x) => x === "Other hubs" ).length <= 1 && names()[0], hoop[2]);
  assert.ok(![...dlg.querySelectorAll(".ds-sr")].some((r) => /^NBA ·/.test(r.querySelector("small").textContent)));
  type(qb[2].slice(0, 2));
  assert.ok(!labels().includes("Other hubs"));
  // a college hub's key differs from Draft Lab's: its own sport is still left out
  const c = page("https://davidsolar.dev/cbb/"); c.fetch = w.fetch; c.eval(read("assets/search.js"));
  c.Search.mount({ sport: "ncaab", index: () => [], open() {} }); c.Search.open();
  await new Promise((r) => setTimeout(r, 30));
  const cb = rows.find((r) => r[0] === "cbb"), ci = c.document.querySelector("dialog.ds-srch input");
  ci.value = cb[2]; ci.dispatchEvent(new c.Event("input"));
  assert.ok(![...c.document.querySelectorAll(".ds-sr small")].some((x) => /^NCAAB ·/.test(x.textContent)));
});

test("Draft Lab's card: recent games in Overview and a link to the player's hub", () => {
  const w = page("https://davidsolar.dev/fantasy/mock/");
  for (const f of ["fantasy-kit/nav.js", "fantasy-kit/sports.js", "fantasy-kit/value.js", "fantasy-kit/draft.js", "assets/faces.js", "assets/pcard.js", "fantasy-kit/ui.js"]) w.eval(read(f));
  const { sports: S, value: V, ui: U } = w.FK;
  const want = { nba: ["nba", "id"], nfl: ["nfl", "espn"], mlb: ["mlb", "id"], nhl: ["nhl", "id"], cbb: ["ncaab", "id"], cfb: ["ncaaf", "id"] };
  for (const key of Object.keys(want)) {
    const data = JSON.parse(read(`fantasy-kit/data/${key}.json`)), sport = S.attach(Object.assign({}, S[key]), data), players = data.players.map((p) => ({ ...p }));
    V.evaluate(sport, players, { teams: 10, lineup: sport.lineup });
    const p = players.find((x) => x.espn || want[key][1] === "id") , d = new w.DOMParser().parseFromString(U.playerCard(sport, p, {}), "text/html");
    const slot = d.querySelector('[data-pane="overview"] .pc-glslot'), a = d.querySelector(".pc-foot a.pc-hub");
    assert.ok(slot, `${key}: a game log slot in Overview`);
    assert.equal(slot.dataset.gl, want[key][0]); assert.equal(slot.dataset.name, p.n);
    const u = new w.URL(a.getAttribute("href"), "https://davidsolar.dev");
    assert.equal(u.pathname, `/${key}/`); assert.equal(u.searchParams.get("card"), String(p[want[key][1]])); assert.equal(u.searchParams.get("n"), p.n);
    assert.equal(a.target, "_blank", "a new tab, so a draft room stays open");
    assert.doesNotMatch(U.playerCard(sport, p, { recent: false }), /pc-glslot/, `${key}: recent: false leaves the slot out`);
    const def = players.find((x) => (x.pos || []).includes("DEF"));
    if (def) assert.doesNotMatch(U.playerCard(sport, def, {}), /pc-glslot|class="pc-hub"/, `${key}: a team defense gets neither`);
  }
});

// A hub card's fantasy line (assets/pcard.js, o.fantasy), against the real index and market files
function hubPage() {
  const w = page("https://davidsolar.dev/nba/");
  w.fetch = async (url) => { const f = String(url).replace(/^\//, ""); return fs.existsSync(path.join(ROOT, f)) ? { ok: true, json: async () => JSON.parse(read(f)) } : { ok: false }; };
  w.eval(read("assets/pcard.js"));
  const card = (fantasy) => { const d = w.document.createElement("div"); d.innerHTML = w.PCard.html({ name: "x", tabs: [{ id: "ov", label: "Overview", html: "<p>.</p>" }], fantasy }); w.document.body.appendChild(d); return d; };
  return { w, card };
}

test("Draft Lab's card: the team's next game and its line, from the hubs' own schedule files", async () => {
  const w = page("https://davidsolar.dev/fantasy/mock/");
  w.fetch = async (url) => { const f = String(url).replace(/^\//, "").replace(/\?.*$/, ""); return fs.existsSync(path.join(ROOT, f)) ? { ok: true, json: async () => JSON.parse(read(f)) } : { ok: false }; };
  for (const f of ["fantasy-kit/nav.js", "fantasy-kit/sports.js", "fantasy-kit/value.js", "fantasy-kit/draft.js", "assets/faces.js", "assets/pcard.js", "fantasy-kit/ui.js"]) w.eval(read(f));
  const { sports: S, value: V, ui: U } = w.FK;
  const load = (key) => { const data = JSON.parse(read(`fantasy-kit/data/${key}.json`)), sport = S.attach(Object.assign({}, S[key]), data), players = data.players.map((p) => ({ ...p }));
    V.evaluate(sport, players, { teams: 10, lineup: sport.lineup }); return { sport, players }; };
  // only the three sports with a line get a slot, and a free agent gets none
  for (const key of ["mlb", "cbb", "cfb"]) { const { sport, players } = load(key); assert.doesNotMatch(U.playerCard(sport, players[0], {}), /pc-next/, key); }
  for (const key of ["nba", "nhl", "nfl"]) {
    const { sport, players } = load(key), teams = new Set(players.map((p) => p.t).filter((t) => t && t !== "FA"));
    assert.doesNotMatch(U.playerCard(sport, Object.assign({}, players[0], { t: "FA" }), {}), /pc-next/, key + ": no team, no slot");
    const by = await U.nextGames(key);
    // every team in a game is a team Draft Lab knows by that code (the hubs' ESPN codes are mapped)
    for (const t of Object.keys(by)) assert.ok(teams.has(t), `${key}: ${t} is one of Draft Lab's team codes`);
    const t = Object.keys(by)[0];
    if (!t) continue;                                   // the season is over: nothing upcoming in the hub's file
    const g = by[t], p = players.find((x) => x.t === t), box = w.document.createElement("div");
    box.innerHTML = U.playerCard(sport, p, {}); w.document.body.appendChild(box);
    const el = box.querySelector(".pc-next");
    assert.ok(el && el.hidden, `${key}: hidden until the schedule is in`);
    U.fillNext(box); await new Promise((r) => setTimeout(r, 20));
    assert.ok(!el.hidden);
    assert.match(el.textContent, new RegExp(`Next game(vs|at) ${t === g.h ? g.a : g.h}, `));
    if (g.line) assert.ok(el.textContent.includes(g.line), key + ": the line");
    const a = el.querySelector("a");
    assert.equal(a.target, "_blank"); assert.match(a.getAttribute("href"), new RegExp(`^/${key}/#/game/`));
    assert.match(a.textContent, new RegExp(`Preview in the ${key.toUpperCase()} Hub`));
    // a team with nothing upcoming: the slot goes away instead of sitting empty
    const none = w.document.createElement("div"); none.innerHTML = '<div class="pc-next" data-ng="' + key + '" data-t="ZZZ" hidden></div>'; w.document.body.appendChild(none);
    U.fillNext(none); await new Promise((r) => setTimeout(r, 20));
    assert.equal(none.querySelector(".pc-next"), null);
  }
});

test("a hub card's fantasy line: the market's numbers and a link to his Draft Lab card", async () => {
  const { w, card } = hubPage();
  const mf = JSON.parse(read("fantasy-kit/data/market-nba.json")), market = mf.players, id = Object.keys(market).find((k) => market[k].adp != null && market[k].own != null);
  const d = card({ sport: "nba", id });
  assert.ok(d.querySelector(".pc-fan").hidden, "hidden until it knows Draft Lab has him");
  await w.PCard.fantasy(d);
  const el = d.querySelector(".pc-fan");
  assert.ok(el && !el.hidden);
  assert.equal(el.querySelector("a").getAttribute("href"), "/fantasy/rankings/?s=nba&p=" + encodeURIComponent(id));
  // ESPN's ADP is draft-season data: in season (the experts' rank is rest of season) the line leaves it off
  if (mf.fp === "rest of season") assert.doesNotMatch(el.textContent, / ADP/);
  else assert.match(el.textContent, new RegExp(market[id].adp.toFixed(1).replace(".", "\\.") + " ADP"));
  assert.match(el.textContent, /% rostered/);
});

test("the fantasy line: no line for a player Draft Lab doesn't have, a link alone where there's no market file", async () => {
  const { w, card } = hubPage();
  const gone = card({ sport: "nba", id: "nobody-at-all" });
  await w.PCard.fantasy(gone);
  assert.equal(gone.querySelector(".pc-fan"), null);
  // college has no draft market file (the four pro leagues all do now), so its line is the link alone
  const row = JSON.parse(read("fantasy-kit/data/search.json")).players.find((r) => r[0] === "cbb"), one = card({ sport: "cbb", id: row[1] });
  await w.PCard.fantasy(one);
  const el = one.querySelector(".pc-fan");
  assert.ok(el && !el.hidden);
  assert.equal(el.querySelectorAll("b").length, 0, "no numbers");
  assert.equal(el.querySelector("a").getAttribute("href"), "/fantasy/rankings/?s=cbb&p=" + encodeURIComponent(row[1]));
});

test("the fantasy line: the NFL hub's players are matched by name and position, never across positions", async () => {
  const { w, card } = hubPage();
  const row = JSON.parse(read("fantasy-kit/data/search.json")).players.find((r) => r[0] === "nfl" && r[4] === "QB");
  const qb = card({ sport: "nfl", name: row[2], pos: "QB" }), lb = card({ sport: "nfl", name: row[2], pos: "LB" });
  await w.PCard.fantasy(qb); await w.PCard.fantasy(lb);
  assert.equal(qb.querySelector(".pc-fan a").getAttribute("href"), "/fantasy/rankings/?s=nfl&p=" + encodeURIComponent(row[1]));
  assert.equal(lb.querySelector(".pc-fan"), null, "a linebacker who shares a quarterback's name gets no line");
});

test("a card that doesn't ask for it has no fantasy line (Draft Lab's own cards)", () => {
  const { w } = hubPage();
  assert.doesNotMatch(w.PCard.html({ name: "x", tabs: [] }), /pc-fan/);
});

// My teams: your leagues (Draft Lab's own strip) and your pools, for someone signed in
function myTeams(session, fixtures) {
  const html = read("my-teams/index.html"), scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const w = page("https://davidsolar.dev/my-teams/");
  w.document.body.innerHTML = '<section id="view"></section><section id="mt-leagues" hidden></section><section id="mt-pools" hidden></section>';
  if (session) w.localStorage.setItem("fk-auth:session", JSON.stringify({ user: { id: "u1" } }));
  const asked = [], add = w.document.head.appendChild.bind(w.document.head);
  // the kit's files "load" at once; home.js brings FK.home and (through it) FK.cloud
  w.document.head.appendChild = (el) => {
    if (el.tagName !== "SCRIPT") return add(el);
    asked.push(el.getAttribute("src").replace(/\?.*$/, ""));
    if (/home\.js/.test(el.src)) w.FK = { home: { mount: async (box) => { box.innerHTML = "<h2>Your leagues, right now</h2>"; box.hidden = false; } }, cloud: { user: () => ({ id: "u1" }), rpc: async (name) => { if (!(name in fixtures)) throw new Error(name); return fixtures[name]; } } };
    setTimeout(() => el.onload && el.onload(), 0);
    return el;
  };
  w.eval(read("assets/mine.js"));
  w.eval(scripts[scripts.length - 1]);
  return { w, asked, settle: () => new Promise((r) => setTimeout(r, 60)) };
}

test("My teams lists your leagues and every kind of pool when you're signed in", async () => {
  const t = myTeams(true, {
    mm_pools_mine: [{ id: "AB12", kind: "bowls", name: "Bowl season", members: 6 }, { id: "ZZ9", kind: "oscars", name: "Oscar night", members: 1 }],
    pk_groups_mine: [{ name: "The guys", members: 8 }], wn_mine: [{ id: "W7", sport: "nba", mode: "ou", name: "Overs", members: 4 }] });
  await t.settle();
  assert.deepEqual(t.asked, ["/fantasy-kit/sports.js", "/fantasy-kit/value.js", "/fantasy-kit/home.js", "/fantasy-kit/pools-core.js", "/fantasy-kit/wins-core.js"]);
  assert.ok(!t.w.document.getElementById("mt-leagues").hidden);
  const el = t.w.document.getElementById("mt-pools"), rows = [...el.querySelectorAll("a.mt-pool")];
  assert.ok(!el.hidden);
  assert.deepEqual(rows.map((a) => a.getAttribute("href")), ["/pools/bowls/?p=AB12", "/pools/oscars/?p=ZZ9", "/pickem/", "/pools/wins/?p=W7"]);
  assert.match(rows[0].textContent, /Bowl season.*Bowl pick'em · 6 entries/);
  assert.match(rows[1].textContent, /Oscars ballot · 1 entry/);
  assert.match(rows[3].textContent, /NBA over\/under pool · 4 entries/);
});

test("My teams: no pools section without pools, and nothing loads for someone signed out", async () => {
  const none = myTeams(true, { mm_pools_mine: [], pk_groups_mine: [] });     // wn_mine fails: still no error, no section
  await none.settle();
  assert.ok(none.w.document.getElementById("mt-pools").hidden);
  const out = myTeams(false, {});
  await out.settle();
  assert.deepEqual(out.asked, []);
  assert.ok(out.w.document.getElementById("mt-leagues").hidden);
});

test("the pool games on My teams match the Pools page's own list", () => {
  const src = read("fantasy-kit/pools.js"), slug = Function("return (" + src.match(/const SLUG = (\{[^}]+\})/)[1] + ")")();
  const mine = Function("return (" + read("assets/mine.js").match(/var GAME = (\{[\s\S]*?\});/)[1] + ")")();
  assert.deepEqual(Object.keys(mine).sort(), Object.keys(slug).sort());
  for (const k of Object.keys(slug)) assert.equal(mine[k][1], slug[k], k);
});

// The home page's block for someone signed in: the same leagues and pools (assets/mine.js), above the hero
function homeMine(session, fixtures, before) {
  const html = read("index.html"), w = page("https://davidsolar.dev/");
  w.document.body.innerHTML = html.match(/<section class="mine"[\s\S]*?<\/section>/)[0];
  if (session) w.localStorage.setItem("fk-auth:session", JSON.stringify({ user: { id: "u1" } }));
  if (before) before(w);
  const add = w.document.head.appendChild.bind(w.document.head);
  w.document.head.appendChild = (el) => {
    if (el.tagName !== "SCRIPT") return add(el);
    if (/home\.js/.test(el.src)) w.FK = { home: { mount: async (box) => { if (!fixtures.leagues) return; box.innerHTML = '<a class="ym-c"><b>The Challenge</b><span data-ys>101.2</span></a><a class="ym-attention">1 trade offer</a>'; box.hidden = false; } },
      cloud: { user: () => ({ id: "u1" }), rpc: async (name) => { if (!(name in fixtures)) throw new Error(name); return fixtures[name]; } } };
    setTimeout(() => el.onload && el.onload(), 0);
    return el;
  };
  w.eval(read("assets/mine.js"));
  w.eval(html.match(/<script>(if \(window\.Mine\)[\s\S]*?)<\/script>/)[1]);
  return { w, $: (id) => w.document.getElementById(id), settle: () => new Promise((r) => setTimeout(r, 60)) };
}

test("home page: someone signed in gets their leagues and up to three pools above the hero", async () => {
  const many = [1, 2, 3, 4, 5, 6].map((i) => ({ id: "P" + i, kind: "bowls", name: "Pool " + i, members: i }));
  const h = homeMine(true, { leagues: true, mm_pools_mine: many, pk_groups_mine: [], wn_mine: [] });
  assert.ok(h.$("mine").hidden, "nothing shows until there is something to show");
  await h.settle();
  assert.ok(!h.$("mine").hidden && !h.$("mine-leagues").hidden && !h.$("mine-pools").hidden);
  // the block is kept slim so it doesn't crowd the page: index.html asks for three (Mine.mount's max)
  assert.match(read("index.html"), /Mine\.mount\(\{[^}]*max: 3\b/);
  assert.equal(h.$("mine-pools").querySelectorAll("a.mt-pool").length, 3);
  assert.match(h.$("mine-pools").querySelector(".sec-h a").textContent, /All 6 pools/);
  assert.ok(read("index.html").indexOf('<section class="mine"') < read("index.html").indexOf('<section class="hero"'), "it sits above the hero");
  // the next visit paints the same block at once, without the scores or the to-do line (those are worked out fresh)
  const saved = h.w.localStorage.getItem("ds-mine:home:u1");
  assert.ok(saved && !/101\.2|trade offer/.test(saved));
  const again = homeMine(true, { leagues: true, mm_pools_mine: many, pk_groups_mine: [], wn_mine: [] }, (w) => w.localStorage.setItem("ds-mine:home:u1", saved));
  assert.ok(!again.$("mine").hidden, "painted from the last visit before anything loads");
  assert.match(again.$("mine-leagues").textContent, /The Challenge/);
  // an account that has since left every league and pool: the remembered block goes away once the fresh answer is in
  const gone = homeMine(true, { mm_pools_mine: [], pk_groups_mine: [], wn_mine: [] }, (w) => w.localStorage.setItem("ds-mine:home:u1", saved));
  assert.ok(!gone.$("mine").hidden);
  await gone.settle();
  assert.ok(gone.$("mine").hidden && gone.$("mine-leagues").hidden);
});

test("home page: the block stays hidden for someone signed out, and for an account with no leagues or pools", async () => {
  const out = homeMine(false, {});
  await out.settle();
  assert.ok(out.$("mine").hidden);
  const none = homeMine(true, { mm_pools_mine: [], pk_groups_mine: [], wn_mine: [] });
  await none.settle();
  assert.ok(none.$("mine").hidden);
});

// The game cards' shared rows (assets/tonight.js): where the line opened, and the hub's chance
function tonightPage(hub) {
  const w = page(`https://davidsolar.dev/${hub}/`), files = { "data/tonight.json": read(`${hub}/data/tonight.json`), "data/betting.json": read(`${hub}/data/betting.json`) };
  w.fetch = async (url) => (files[String(url)] ? { ok: true, json: async () => JSON.parse(files[String(url)]) } : { ok: false });
  w.eval(read("assets/tonight.js")); w.eval(read("assets/pcard.js"));   // the slate's cards are drawn by PCard.slateCard
  return w;
}

test("game cards: the opener shows only when the line has moved, named for the favorite at the open", () => {
  const w = tonightPage("nba"), T = w.Tonight;
  assert.equal(T.openTxt(null, "ORL", "DET"), "");
  assert.equal(T.openTxt({ sp: [2.5, 38], tot: [213, 82] }, "ORL", "DET"), "", "no opener on file");
  assert.equal(T.openTxt({ op: [2.5, 213], sp: [2.5, 38], tot: [213, 82] }, "ORL", "DET"), "", "nothing moved");
  const both = T.openTxt({ op: [1.5, 214.5], sp: [2.5, 38], tot: [213, 82] }, "ORL", "DET");
  assert.match(both, /Opened <b>DET −1\.5<\/b> · O\/U <b>214\.5<\/b>/, "the home team opened +1.5, so the road team was the favorite");
  assert.match(T.openTxt({ op: [-3, 220], sp: [-4.5, 60], tot: [220, 50] }, "BOS", "NYK"), /Opened <b>BOS −3<\/b><\/span>$/, "the total didn't move");
  assert.match(T.openTxt({ op: [0, 5.5], sp: [-1.5, null], tot: [6.5, 42] }, "BOS", "TOR"), /pick'em.*O\/U <b>5\.5<\/b>/);
});

test("game cards: the hub's chance names the favorite, and stays off without a number", () => {
  const T = tonightPage("nba").Tonight;
  assert.equal(T.probRow(null, "BOS", "NYK"), ""); assert.equal(T.probRow(NaN, "BOS", "NYK"), ""); assert.equal(T.probRow(1.4, "BOS", "NYK"), "");
  assert.match(T.probRow(0.64, "BOS", "NYK"), /width:64%.*<b>BOS 64%<\/b>/);
  assert.match(T.probRow(0.31, "BOS", "NYK"), /width:69%.*<b>NYK 69%<\/b>/);
  assert.match(T.probRow(0.999, "BOS", "NYK"), /<b>BOS 99%<\/b>/, "never 100%");
});

test("game cards: an upcoming game carries the hub's chance, a finished one doesn't", async () => {
  for (const hub of ["nba", "nhl"]) {
    const w = tonightPage(hub), data = JSON.parse(read(`${hub}/data/tonight.json`));
    await w.Tonight.load();
    const cfg = { base: "tonight", preview: "game", href: (r) => "#/" + r, team: (ab, n) => ({ code: ab, short: n, name: n, logo: "", link: "#" }), prob: () => 0.6 };
    for (const st of ["pre", "post"]) {
      const g = data.games.find((x) => x.st === st); if (!g) continue;
      const d = new w.DOMParser().parseFromString(w.Tonight.list(cfg, { d: g.day }), "text/html");
      const n = d.querySelectorAll(".wg-prob").length, pre = data.games.filter((x) => x.day === g.day && x.st === "pre").length;
      assert.equal(n, pre, `${hub} ${g.day}: one row per game still to play`);
    }
    assert.doesNotMatch(w.Tonight.list(Object.assign({}, cfg, { prob: undefined }), {}), /wg-prob/, "a hub with no chance to give shows none");
  }
});

// The team switcher every hub's team page shares (PCard.teamPicker)
test("team switcher: division rivals as chips, every team in a grouped menu, and the menu navigates", () => {
  const w = page("https://davidsolar.dev/nba/");
  w.eval(read("assets/pcard.js"));
  const html = w.PCard.teamPicker({ label: "Atlantic", rivals: [{ logo: "<i></i>", name: "Knicks", href: "#/team/NYK" }, { name: "Nets", href: "#/team/BRK" }],
    groups: [{ label: "Atlantic", teams: [{ name: "Boston Celtics", href: "#/team/BOS", on: true }, { name: "New York Knicks", href: "#/team/NYK" }] }, { label: "Central", teams: [{ name: "Chicago Bulls", href: "#/team/CHI" }] }, { label: "Empty", teams: [] }] });
  w.document.body.innerHTML = html;
  const d = w.document;
  assert.equal(d.querySelector(".teamsw-l").textContent, "Atlantic");
  assert.deepEqual([...d.querySelectorAll(".teampick > a")].map((a) => a.getAttribute("href")), ["#/team/NYK", "#/team/BRK"]);
  assert.deepEqual([...d.querySelectorAll("optgroup")].map((g) => g.label), ["Atlantic", "Central"], "a group with no teams is left out");
  const sel = d.querySelector("select[data-tpick]");
  assert.equal(sel.value, "#/team/BOS", "the team you're on is the one selected");
  sel.value = "#/team/CHI"; sel.dispatchEvent(new w.Event("change", { bubbles: true }));
  assert.equal(w.location.hash, "#/team/CHI");
  assert.equal(w.PCard.teamPicker({}), "");
  const one = w.PCard.teamPicker({ all: "ACC teams…", groups: [{ teams: [{ name: "Duke", href: "#/team?id=150" }] }] });
  assert.match(one, /<option value="">ACC teams…<\/option><option value="#\/team\?id=150">Duke<\/option>/, "one unnamed group is a flat menu, with no chips or label");
  assert.doesNotMatch(one, /teamsw-l|optgroup/);
});

test("team switcher: the NBA's division list covers the hub's 30 teams once each", () => {
  const src = read("nba/app.js"), div = Function("return (" + src.match(/var NBA_DIV = (\{[\s\S]*?\});/)[1] + ")")();
  const all = Object.values(div).flat(), teams = Object.keys(JSON.parse(read("celtics/data.json")).teams);
  assert.equal(all.length, 30); assert.equal(new Set(all).size, 30);
  assert.deepEqual(all.slice().sort(), teams.filter((c) => all.includes(c)).sort());
  assert.deepEqual(teams.filter((c) => !all.includes(c)), [], "every team in the data has a division");
});

// One game card for every hub's slate: the frame and the team row live in assets/pcard.js, and each hub passes its rows
test("the shared slate card: one frame and one team row, used by all five slates", () => {
  const w = page("https://davidsolar.dev/nba/"); w.eval(read("assets/pcard.js"));
  const P = w.PCard, side = P.slateSide({ won: true, logo: "<img>", name: '<a class="nm" href="#/team/BOS">Celtics</a>', sub: "12-7 & rolling", right: '<b class="sc">108</b>' });
  assert.equal(side, '<div class="wgt won"><img><a class="nm" href="#/team/BOS">Celtics</a><small>12-7 &amp; rolling</small><b class="sc">108</b></div>');
  assert.equal(P.slateSide({ cls: "gt", rank: "<i>7</i>", name: "<span>x</span>", star: "<s>*</s>", sub: "<b>9-3</b>", subHtml: true }), '<div class="gt"><i>7</i><span>x</span><s>*</s><small><b>9-3</b></small></div>');
  const d = new w.DOMParser().parseFromString(P.slateCard({ cls: "gm", live: true, attrs: 'data-watch="81"', status: "7:00 PM ET", tag: '<span class="pill">Upset alert</span>', note: '<div class="note2">Rose Bowl</div>', sides: [side, side], foot: "<span>Line</span>", after: '<div class="bets">x</div>' }), "text/html");
  const card = d.querySelector("article");
  assert.equal(card.className, "gm is-live"); assert.equal(card.dataset.watch, "81");
  assert.deepEqual([...card.children].map((c) => c.tagName + (c.className ? "." + c.className.split(" ")[0] : "")), ["HEADER", "DIV.note2", "DIV.wgt", "DIV.wgt", "FOOTER", "DIV.bets"]);
  assert.equal(card.querySelector("header").children.length, 2, "status on the left, one tag on the right");
  for (const f of ["assets/tonight.js", "nfl/app.js", "cbb/app.js", "cfb/app.js"]) {
    const src = read(f);
    assert.match(src, /PCard\.slateCard\(/, f + " draws its cards with the shared frame");
    assert.match(src, /PCard\.slateSide\(/, f + " draws its team rows with the shared row");
    assert.doesNotMatch(src, /<article class="(wg|gm)/, f + " keeps no copy of the frame");
  }
});

// Player news (fantasy-kit/data/news-<sport>.json) on the cards: under the Fantasy line on a hub card, in Overview on Draft Lab's
test("player news: a hub card and Draft Lab's card show the newest headlines that name the player, or nothing", async () => {
  const market = JSON.parse(read("fantasy-kit/data/market-nba.json")).players, id = Object.keys(market).find((k) => market[k].adp != null);
  const hrs = (h) => new Date(Date.now() - h * 36e5).toISOString();
  const items = [{ t: "Old news", u: "https://www.espn.com/old", at: hrs(24 * 20), src: "ESPN", ids: [id] }, { t: "Out two weeks <b>", u: "https://www.espn.com/a", at: hrs(3), src: "ESPN", ids: [id, "BOS"] },
    { t: "Someone else", u: "https://www.espn.com/b", at: hrs(1), src: "ESPN", ids: ["nobody"] }, { t: "Back at practice", u: "https://www.espn.com/c", at: hrs(30), src: "ESPN", ids: [id] },
    { t: "Third and oldest", u: "https://www.espn.com/d", at: hrs(72), src: "ESPN", ids: [id] }, { t: "Bad link", u: "javascript:alert(1)", at: hrs(2), src: "x", ids: [id] }];
  const feed = (w) => { const real = w.fetch; w.fetch = async (url) => (/news-nba\.json/.test(String(url)) ? { ok: true, json: async () => ({ items }) } : /news-/.test(String(url)) ? { ok: true, json: async () => ({ items: [] }) } : real(url)); };
  // a hub card: the slot is added under the Fantasy line once his Draft Lab id is known
  const { w, card } = hubPage(); feed(w);
  const d = card({ sport: "nba", id });
  await w.PCard.fantasy(d);
  const box = d.querySelector(".pc-fan + .pc-newsl");
  assert.ok(box && !box.hidden, "under the Fantasy line");
  assert.deepEqual([...box.querySelectorAll("a")].map((a) => a.textContent), ["Out two weeks <b>", "Back at practice"], "the two newest from the last two weeks, newest first");
  assert.equal(box.querySelector("a").getAttribute("href"), "https://www.espn.com/a"); assert.equal(box.querySelector("a").target, "_blank");
  assert.match(box.querySelector("small").textContent, /ESPN · 3h ago/);
  assert.equal(box.querySelector("b"), null, "a headline is text, never markup");
  await w.PCard.fantasy(d);
  assert.equal(d.querySelectorAll(".pc-newsl").length, 1, "filled once");
  // a player nobody wrote about: no empty box
  const quiet = Object.keys(market).find((k) => k !== id && market[k].adp != null), d2 = card({ sport: "nba", id: quiet });
  await w.PCard.fantasy(d2);
  assert.equal(d2.querySelector(".pc-newsl"), null);
  // Draft Lab's card writes the slot itself, inside Overview; the college sports have no news file
  const lab = page("https://davidsolar.dev/fantasy/mock/");
  lab.fetch = async (url) => { const f = String(url).replace(/^\//, "").replace(/\?.*$/, ""); return fs.existsSync(path.join(ROOT, f)) ? { ok: true, json: async () => JSON.parse(read(f)) } : { ok: false }; };
  feed(lab);
  for (const f of ["fantasy-kit/nav.js", "fantasy-kit/sports.js", "fantasy-kit/value.js", "fantasy-kit/draft.js", "assets/faces.js", "assets/pcard.js", "fantasy-kit/ui.js"]) lab.eval(read(f));
  const { sports: S, value: V, ui: U } = lab.FK;
  const load = (key) => { const data = JSON.parse(read(`fantasy-kit/data/${key}.json`)), sport = S.attach(Object.assign({}, S[key]), data), players = data.players.map((p) => ({ ...p })); V.evaluate(sport, players, { teams: 10, lineup: sport.lineup }); return { sport, players }; };
  const nba = load("nba"), p = nba.players.find((x) => String(x.id) === String(id)), host = lab.document.createElement("div");
  host.innerHTML = U.playerCard(nba.sport, p, {}); lab.document.body.appendChild(host);
  const slot = host.querySelector('[data-pane="overview"] .pc-newsl.in');
  assert.ok(slot && slot.hidden && slot.dataset.nid === String(id));
  await lab.PCard.news(host);
  assert.ok(!slot.hidden); assert.equal(slot.querySelectorAll("a").length, 2);
  const cbb = load("cbb");
  assert.doesNotMatch(U.playerCard(cbb.sport, cbb.players[0], {}), /pc-newsl/);
});

// Small fixes from the audit's last group
test("a slate's injury counts link to the game's injury list, and a game page opens on the tab its link names", () => {
  const src = read("assets/tonight.js"), nfl = read("nfl/app.js");
  assert.match(src, /cfg\.href\(cfg\.preview \+ "\/" \+ g\.id, \{ tab: "injuries" \}\)/);
  assert.match(nfl, /href\("game\/" \+ a \+ "-" \+ h, \{ w: wk, tab: "injuries" \}\)/);
  const mk = (hash) => { const w = page("https://davidsolar.dev/nba/" + hash); w.eval(read("assets/pcard.js"));
    const d = new w.DOMParser().parseFromString(w.PCard.game({ away: { name: "A" }, home: { name: "H" }, tabs: [{ id: "matchup", label: "Matchup", html: "<p>m</p>" }, { id: "injuries", label: "Injuries", html: "<p>i</p>" }] }), "text/html");
    return [...d.querySelectorAll("[aria-selected=true], [aria-current=page]")].map((x) => x.textContent.trim())[0]; };
  assert.equal(mk("#/game/401?tab=injuries"), "Injuries");
  assert.equal(mk("#/game/401"), "Matchup");
  assert.equal(mk("#/game/401?w=12&tab=nonsense"), "Matchup", "a tab the page doesn't have falls back to the first");
});

test("every hub's footer links to the Status page", () => {
  for (const hub of ["nba", "nfl", "nhl", "mlb", "cbb", "cfb"]) assert.match(read(hub + "/index.html"), /<p class="foot foot-status"><a href="\/status\/">Data status<\/a>/, hub);
});

test("the slate's tag rules: must watch beats top matchup beats toss-up, and a final gets none", async () => {
  const w = tonightPage("nba"), data = JSON.parse(read("nba/data/tonight.json"));
  await w.Tonight.load();
  const pre = data.games.find((g) => g.st === "pre"), fin = data.games.find((g) => g.st === "post");
  // quality 0 keeps every game under the must-watch bar, so the other tags show
  const cfg = (o) => Object.assign({ base: "tonight", preview: "game", href: (r) => "#/" + r, quality: () => 0, team: (ab, n) => ({ code: ab, short: n, name: n, logo: "", link: "#" }) }, o);
  const tags = (c, day) => [...new w.DOMParser().parseFromString(w.Tonight.list(c, { d: day }), "text/html").querySelectorAll("article.wg > header .pill")].map((x) => x.textContent);
  const n = data.games.filter((g) => g.day === pre.day && g.st === "pre").length;
  assert.deepEqual(tags(cfg({ prob: () => 0.52 }), pre.day), Array(n).fill("Toss-up"));
  assert.deepEqual(tags(cfg({ prob: () => 0.52, top: () => true }), pre.day), Array(n).fill("Top matchup"));
  assert.deepEqual(tags(cfg({ prob: () => 0.7, top: (c) => c === pre.h.ab }), pre.day), [], "a clear favorite with one top team: no tag");
  // two strong teams in an even game: the day's two most watchable get Must watch, the rest keep their tag
  const mw = tags(cfg({ prob: () => 0.5, top: () => true, quality: () => 1 }), pre.day);
  assert.equal(mw.filter((t) => t === "Must watch").length, Math.min(2, n)); assert.equal(mw.filter((t) => t === "Top matchup").length, Math.max(0, n - 2));
  if (fin && !data.games.some((g) => g.day === fin.day && g.st !== "post")) assert.deepEqual(tags(cfg({ prob: () => 0.5, top: () => true }), fin.day), [], "finals carry no tag");
  for (const f of ["nba/app.js", "nhl/app.js"]) assert.match(read(f), /top: function \(c\)/, f + " tells the slate its top eight");
});

test("My teams has the search box, across every hub", async () => {
  const html = read("my-teams/index.html");
  assert.match(html, /assets\/search\.js/); assert.match(html, /Search\.mount\(\{ sport: "all", everywhere: true/);
  const w = page("https://davidsolar.dev/my-teams/");
  w.fetch = async (url) => { const f = String(url).replace(/^\//, ""); return fs.existsSync(path.join(ROOT, f)) ? { ok: true, json: async () => JSON.parse(read(f)) } : { ok: false }; };
  w.eval(read("assets/search.js"));
  const went = [];
  w.Search.mount({ sport: "all", everywhere: true, index: () => [], open() {}, go: (u) => went.push(u) });
  w.Search.open(); await new Promise((r) => setTimeout(r, 30));
  const dlg = w.document.querySelector("dialog.ds-srch"), input = dlg.querySelector("input"), type = (v) => { input.value = v; input.dispatchEvent(new w.Event("input")); };
  const rows = JSON.parse(read("fantasy-kit/data/search.json")).players, a = rows.find((r) => r[0] === "nba"), b = rows.find((r) => r[0] === "nfl" && r[4] === "QB");
  type(a[2]);
  assert.deepEqual([...dlg.querySelectorAll(".ds-sr-lbl")].map((x) => x.textContent), ["Players"]);
  assert.equal(dlg.querySelector(".ds-sr-empty"), null, "no 'not in this hub' line on a page that belongs to no hub");
  assert.match(dlg.querySelector(".ds-sr small").textContent, /^NBA ·/);
  type(b[2]); input.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter" }));
  assert.match(went[0], /^\/nfl\/\?card=/);
  type("zz"); assert.match(dlg.querySelector(".ds-sr-empty").textContent, /three letters/);
});

test("one sport order: the hubs' bar runs in the order Draft Lab uses", () => {
  const hubs = Function("return " + read("assets/hubswitch.js").match(/var HUBS = (\[[^\]]+\])/)[1])(), lab = Function("return " + read("fantasy/hub.js").match(/var ORDER = (\[[^\]]+\])/)[1])();
  assert.deepEqual(hubs, lab);
});

// Hiding a league (My leagues) keeps it off the "Your leagues, right now" strip everywhere that strip shows
test("a hidden league stays off the leagues strip, and the strip stays away when every league is hidden", async () => {
  const run = async (hidden) => {
    const w = page("https://davidsolar.dev/fantasy/");
    w.localStorage.setItem("fk-auth:session", JSON.stringify({ user: { id: "u1" } }));
    if (hidden) w.localStorage.setItem("ds-hidden", JSON.stringify({ leagues: Object.fromEntries(hidden.map((id) => [id, 1])) }));
    const add = w.document.head.appendChild.bind(w.document.head);
    w.document.head.appendChild = (el) => { if (el.tagName !== "SCRIPT") return add(el); setTimeout(() => el.onload && el.onload(), 0); return el; };
    w.FK = { sports: { leagueLogo: () => null, ALL: { mlb: { short: "MLB" }, cbb: { short: "NCAAB" } } },
      cloud: { user: () => ({ id: "u1" }), rpc: async () => [{ id: "yoenis", name: "Wipe Yoenis", sport: "mlb", phase: "done", card: {} }, { id: "chal", name: "The Challenge", sport: "cbb", phase: "draft", card: {} }] } };
    w.eval(read("fantasy-kit/home.js"));
    const el = w.document.createElement("section"); el.hidden = true; w.document.body.appendChild(el);
    await w.FK.home.mount(el);
    return { hidden: el.hidden, names: [...el.querySelectorAll(".ym-m b")].map((b) => b.textContent) };
  };
  assert.deepEqual((await run(null)).names.sort(), ["The Challenge", "Wipe Yoenis"]);
  assert.deepEqual((await run(["yoenis"])).names, ["The Challenge"]);
  const none = await run(["yoenis", "chal"]);
  assert.ok(none.hidden && !none.names.length);
  const src = read("fantasy-kit/leagues.js");
  assert.match(src, /const HID_KEY = "ds-hidden"/); assert.match(src, /data-lghide=/);
});

// An all-sport league shows as one card on the "Your leagues, right now" strip, opening the league's own page
test("an all-sport league is one card on the leagues strip, its sports folded in", async () => {
  const w = page("https://davidsolar.dev/fantasy/");
  w.localStorage.setItem("fk-auth:session", JSON.stringify({ user: { id: "u1" } }));
  const add = w.document.head.appendChild.bind(w.document.head);
  w.document.head.appendChild = (el) => { if (el.tagName !== "SCRIPT") return add(el); setTimeout(() => el.onload && el.onload(), 0); return el; };
  const club = { club: "ybk", clubName: "Decathlon", clubSlug: "decathlon" };
  w.FK = { sports: { leagueLogo: () => null, ALL: { nba: { short: "NBA" }, nfl: { short: "NFL" }, mlb: { short: "MLB" } } },
    cloud: { user: () => ({ id: "u1" }), rpc: async () => [{ id: "yoenis", name: "Wipe Yoenis", sport: "mlb", phase: "done", card: {} },
      Object.assign({ id: "n1", name: "Decathlon NFL", sport: "nfl", phase: "done", card: {} }, club), Object.assign({ id: "b1", name: "Decathlon NBA", sport: "nba", phase: "done", card: {} }, club),
      Object.assign({ id: "m1", name: "Decathlon MLB", sport: "mlb", phase: "done", card: {} }, club)] } };
  w.eval(read("fantasy-kit/home.js"));
  const el = w.document.createElement("section"); el.hidden = true; w.document.body.appendChild(el);
  await w.FK.home.mount(el);
  const cards = [...el.querySelectorAll("a.ym-c")];
  assert.deepEqual(cards.map((a) => a.querySelector(".ym-m b").textContent).sort(), ["Decathlon", "Wipe Yoenis"]);
  const d = cards.find((a) => /Decathlon/.test(a.textContent));
  assert.equal(d.getAttribute("href"), "/fantasy/decathlon");
  assert.match(d.textContent, /All-sport league · NBA: draft done · NFL: draft done · MLB: draft done/, "its sports in Draft Lab's order");
  assert.equal(d.querySelectorAll(".ym-cl .ym-lg").length, 3);
});
