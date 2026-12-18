// The pools home page (fantasy-kit/pools.js home()): Up next by the calendar, every card naming its sport, squares
// out of "Playing now" until the playoffs, one list of your pools by what's due, and the catalog folded once you have some
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, "..");
const src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(now, signed, mine) {
  const dom = new JSDOM('<!doctype html><body><main><div id="app"></div></main></body>', { url: "https://davidsolar.dev/fantasy/pools/", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, RealDate = w.Date, off = now - RealDate.now();
  w.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + off); } static now() { return RealDate.now() + off; } };
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.fetch = async () => ({ ok: true, json: async () => ({}) });
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message));
  const soon = new RealDate(now + 864e5).toISOString();
  w.FK = { cloud: { user: () => (signed ? { id: "me", email: "d@x.com" } : null), lastEmail: () => "", fromLink: async () => null, map: {}, NFL: {}, nflPost: async () => ({}),
    signIn: async () => ({}), passwordSignIn: async () => ({}),
    rpc: async (fn) => fn === "mm_pools_mine" ? (mine || []) : fn === "pk_groups_mine" ? (signed ? [{ id: "g1", name: "Friday Picks", members: 9 }] : [])
      : fn === "pk_board" ? { week: 13, me: { w: 9, l: 7, p: 0 }, games: [{ kickoff: soon, spread: -3, locked: false, pick: null }] }
      : fn === "mm_board" ? { ok: false } : fn === "wn_mine" ? [] : [] } };
  w.eval(src("fantasy-kit/nav.js")); w.eval(src("fantasy-kit/sport-art.js")); w.eval(src("fantasy-kit/pools-core.js")); w.eval(src("fantasy-kit/wins-core.js")); w.eval(src("fantasy-kit/pools.js"));
  for (let i = 0; i < 100 && !w.document.querySelector(".pl-sports"); i++) await pause(20);
  return { w, errs, app: w.document.getElementById("app") };
}

test("signed out in late November: organized by sport, in-season sports first; Up next is the bowl pick'em; squares waits for the playoffs", async () => {
  const { w, errs, app } = await boot(Date.parse("2026-11-25T15:00:00Z"), false);
  try {
    const nx = app.querySelector(".pl-next");
    assert.ok(nx, "an Up next spot"); assert.match(nx.textContent, /Bowl pick'em/); assert.match(nx.textContent, /Dec 6/);
    assert.deepEqual([...app.querySelectorAll(".pl-sbar button")].map((b) => b.textContent.trim()), ["All sports", "NFL", "NBA", "NCAAF", "NCAAB", "Tennis", "Oscars"]);
    assert.deepEqual([...app.querySelectorAll(".pl-door")].map((d) => d.id), ["sp-nfl", "sp-nba", "sp-cfb", "sp-cbb", "sp-ten", "sp-osc"], "what's in season first, then by what opens soonest (Bracketology opens Dec 15)");
    const nfl = app.querySelector("#sp-nfl").textContent;
    // one plain status per card (Dec. 17 "cleaner cards"): live, or the date it opens; practice has its own link
    assert.match(nfl, /Super Bowl squares\s*Fill it now/, "squares can be filled in now, so it says so, not Live now (the status follows the name on its row)");
    assert.match(app.querySelector("#sp-cfb .pl-door-st").textContent, /Dec 6/);
    assert.ok(app.querySelector("#sp-nfl").classList.contains("wide"), "six NFL games run the full width");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("signed in: one list by what's due, Up next skips a game you're already in, and a sport in the bar narrows everything", async () => {
  const mine = [{ id: "BOWL26", name: "Bowl Season", kind: "bowls", members: 5 }, { id: "S1", name: "Office survivor", kind: "nfl", members: 14 }];
  const { w, errs, app } = await boot(Date.parse("2026-11-25T15:00:00Z"), true, mine);
  try {
    const names = () => [...app.querySelectorAll(".pl-list li b")].map((b) => b.textContent);
    assert.equal(names()[0], "Friday Picks", "the pick'em group due tomorrow comes first: " + names().join(", "));
    assert.ok(!app.querySelector(".pl-next"), "no 'make a bowl pool' when he's in one");
    app.querySelector('.pl-sbar [data-sport="cfb"]').click(); await pause(60);
    assert.deepEqual(names(), ["Bowl Season"]);
    assert.deepEqual([...app.querySelectorAll(".pl-door")].map((d) => d.id), ["sp-cfb"]);
    assert.equal(w.location.hash, "#cfb");
    app.querySelector('.pl-sbar [data-sport=""]').click(); await pause(60);
    assert.equal(app.querySelectorAll(".pl-door").length, 6);   // NFL, NBA, college football, tennis, the Oscars, March Madness
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});
test("January: Up next moves to the NFL playoff bracket, and says the field is set once it is", async () => {
  const a = await boot(Date.parse("2027-01-05T15:00:00Z"), false);
  try { assert.match(a.app.querySelector(".pl-next").textContent, /NFL playoff bracket[\s\S]*Practice on the projected field/); } finally { a.w.close(); }
  const b = await boot(Date.parse("2027-01-12T15:00:00Z"), false);
  try { assert.match(b.app.querySelector(".pl-next").textContent, /The field is set\. Brackets lock/); } finally { b.w.close(); }
});
test("February: Up next is the bracket, or the Oscars ballot for someone already in a bracket pool; the Oscars filter shows the ballot", async () => {
  const a = await boot(Date.parse("2027-02-20T15:00:00Z"), false);
  try {
    assert.match(a.app.querySelector(".pl-next").textContent, /March Madness bracket/);
    a.app.querySelector('.pl-sbar [data-sport="osc"]').click(); await pause(60);
    assert.match(a.app.querySelector(".pl-next").textContent, /Oscars ballot/);
  } finally { a.w.close(); }
  const b = await boot(Date.parse("2027-02-20T15:00:00Z"), true, [{ id: "BR27", name: "Office bracket", kind: "bracket", members: 8 }]);
  try { assert.match(b.app.querySelector(".pl-next").textContent, /Oscars ballot/); } finally { b.w.close(); }
});

test("hide a pool: it leaves Your pools, waits in the Hidden list, stays hidden on the next visit, and comes back with Show", async () => {
  const mine = [{ id: "BOWL26", name: "Bowl Season", kind: "bowls", members: 5 }, { id: "S1", name: "Office survivor", kind: "nfl", members: 14 }];
  const { w, errs, app } = await boot(Date.parse("2026-11-25T15:00:00Z"), true, mine);
  try {
    const names = () => [...app.querySelectorAll(".pl-list li b")].map((b) => b.textContent).sort();
    const man = () => app.querySelector(".pl-manage");
    assert.deepEqual(names(), ["Bowl Season", "Friday Picks", "Office survivor"]);
    assert.match(man().querySelector("summary").textContent, /Hide a pool/); assert.ok(!man().open, "folded until something is hidden");
    assert.equal(man().querySelectorAll("[data-plhide]").length, 3, "pools, pick'em groups and wins pools can all be hidden");
    man().querySelector('[data-plhide="mm:S1"]').click(); await pause(80);
    assert.deepEqual(names(), ["Bowl Season", "Friday Picks"]);
    assert.match(man().querySelector("summary").textContent, /Hidden pools \(1\)/); assert.ok(man().open);
    assert.equal(man().querySelector("li b").textContent, "Office survivor", "the hidden one leads the list");
    assert.equal(man().querySelector("li a").getAttribute("href"), "/pools/nfl-survivor/?p=S1", "and still opens");
    assert.deepEqual(JSON.parse(w.localStorage.getItem("ds-hidden")), { pools: { "mm:S1": 1 } });
    man().querySelector('[data-plhide="pk:g1"]').click(); await pause(80);
    man().querySelector('[data-plhide="mm:BOWL26"]').click(); await pause(80);
    assert.deepEqual(names(), []); assert.match(app.querySelector(".pl-empty").textContent, /Every pool is hidden/);
    assert.ok(!app.querySelector(".pl-todo"), "nothing nags about a hidden pool");
    man().querySelector('[data-plhide="mm:S1"]').click(); await pause(80);
    assert.deepEqual(names(), ["Office survivor"]);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("the home page and My teams leave hidden pools out of Your pools", async () => {
  const dom = new JSDOM("<!doctype html><body><section id=p hidden></section></body>", { url: "https://davidsolar.dev/", runScripts: "outside-only" });
  const w = dom.window;
  try {
    w.localStorage.setItem("ds-hidden", JSON.stringify({ pools: { "mm:S1": 1, "wn:W1": 1 } }));
    w.localStorage.setItem("fk-auth:session", JSON.stringify({ user: { id: "me" } }));
    w.FK = { cloud: { user: () => ({ id: "me" }), rpc: async (fn) => fn === "mm_pools_mine" ? [{ id: "BOWL26", name: "Bowl Season", kind: "bowls", members: 5 }, { id: "S1", name: "Office survivor", kind: "nfl", members: 14 }]
      : fn === "pk_groups_mine" ? [{ id: "g1", name: "Friday Picks", members: 9 }] : fn === "wn_mine" ? [{ id: "W1", name: "Wins", sport: "nba", members: 4 }] : [] } };
    const add = w.document.head.appendChild.bind(w.document.head);
    w.document.head.appendChild = (el) => { if (el.tagName !== "SCRIPT") return add(el); setTimeout(() => el.onload && el.onload(), 0); return el; };
    w.eval(src("assets/mine.js"));
    const el = w.document.getElementById("p");
    w.Mine.mount({ pools: el });
    for (let i = 0; i < 60 && !el.querySelector(".mt-pool"); i++) await pause(20);
    assert.deepEqual([...el.querySelectorAll(".mt-pool b")].map((b) => b.textContent), ["Bowl Season", "Friday Picks"]);
  } finally { w.close(); }
});

test("signed in, the page opens on your pools: a slim band, league logos for the pros in the sport bar, and every game's name a link", async () => {
  const mine = [{ id: "S1", name: "Office survivor", kind: "nfl", members: 14 }];
  const a = await boot(Date.parse("2026-11-25T15:00:00Z"), true, mine);
  try {
    assert.ok(a.app.querySelector(".pl-band.pl-in"), "the slim band for someone signed in");
    const bar = (k) => a.app.querySelector('.pl-sbar [data-sport="' + k + '"]');
    for (const k of ["nfl", "nba"]) { const img = bar(k).querySelector("img.pl-sblogo"); assert.ok(img && /teamlogos\/leagues\/500\/\w+\.png/.test(img.src) && img.src.includes("/" + k + ".png"), k + " shows its league logo"); }
    for (const k of ["cfb", "cbb", "osc"]) assert.ok(!bar(k).querySelector("img") && bar(k).querySelector("svg"), k + " keeps its drawing");
    const names = [...a.app.querySelectorAll(".pl-door-games .pl-dg-h > b")];
    assert.ok(names.length > 8 && names.every((b) => b.querySelector("a[href]")), "every game's name links somewhere: " + names.filter((b) => !b.querySelector("a")).map((b) => b.textContent).join(", "));
    assert.equal(a.app.querySelector("#sp-nfl .pl-dg-h > b a").getAttribute("href"), "/pickem/", "pick'em's name goes to pick'em");
    assert.deepEqual(a.errs, []);
  } finally { a.w.close(); }
  const b = await boot(Date.parse("2026-11-25T15:00:00Z"), false);
  try { assert.ok(b.app.querySelector(".pl-band") && !b.app.querySelector(".pl-band.pl-in"), "signed out keeps the poster"); } finally { b.w.close(); }
});

test("Your pools on the home page: what's waiting on you first, with when it's due, by the Pools page's own rules", async () => {
  const dom = new JSDOM("<!doctype html><body><section id=p hidden></section></body>", { url: "https://davidsolar.dev/", runScripts: "outside-only" });
  const w = dom.window, RealDate = w.Date, off = Date.parse("2026-12-10T15:00:00Z") - RealDate.now();
  w.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + off); } static now() { return RealDate.now() + off; } };
  try {
    w.localStorage.setItem("fk-auth:session", JSON.stringify({ user: { id: "me" } }));
    // two bowl pools: one with every pick in, one with none (the first game is Dec 13)
    const games = [0, 1, 2].map((i) => ({ id: "g" + i, round: 0, label: "Bowl " + i, kickoff: new Date(Date.parse("2026-12-13T17:00:00Z") + i * 864e5).toISOString(), a: "A" + i, b: "B" + i, ap: null, bp: null, w: null, final: false }));
    const bowl = (id, picks) => ({ ok: true, lock: games[2].kickoff, pool: { id, name: id, kind: "bowls", season: 2026, extra: {} }, games, members: [{ id: "me", name: "David", me: true }, { id: "u2", name: "Mike" }], picks });
    const boards = { DONE: bowl("DONE", games.map((g, i) => ({ user: "me", slot: "g" + g.id, team: g.a, pts: i + 1 }))), TODO: bowl("TODO", []) };
    w.FK = { cloud: { user: () => ({ id: "me" }), rpc: async (fn, a) => fn === "mm_pools_mine" ? [{ id: "DONE", name: "All picked", kind: "bowls", members: 2 }, { id: "TODO", name: "Needs picks", kind: "bowls", members: 2 }]
      : fn === "mm_board" ? boards[a.p_pool]
      : fn === "pk_groups_mine" ? [] : fn === "wn_mine" ? [{ id: "W1", name: "Slam test", sport: "tennis", mode: "wins", per: 4, members: 3, started: true, done: false, up: true, picks: 4 }] : [] } };
    // the kit's scripts: the pools' and wins pools' rules for real, the rest just load
    const add = w.document.head.appendChild.bind(w.document.head);
    w.document.head.appendChild = (el) => { if (el.tagName !== "SCRIPT") return add(el); setTimeout(() => { if (/pools-core|wins-core/.test(el.src)) w.eval(src("fantasy-kit/" + el.src.split("/").pop().split("?")[0])); el.onload && el.onload(); }, 0); return el; };
    w.eval(src("assets/mine.js"));
    const el = w.document.getElementById("p");
    await w.Mine.mount({ pools: el });
    for (let i = 0; i < 60 && !el.querySelector(".mt-pool"); i++) await pause(20);
    const rows = [...el.querySelectorAll(".mt-pool")].map((a) => [a.querySelector("b").textContent, (a.querySelector(".mt-due") || {}).textContent || "", a.classList.contains("todo")]);
    // the Slam draft (your turn, no deadline) and the bowl pool with no picks both wait on you; the one due goes first
    assert.deepEqual(rows, [["Needs picks", "Due Sun 12 PM", true], ["Slam test", "Your pick", true], ["All picked", "", false]]);
    assert.match(el.querySelector(".sec-h p").textContent, /^2 need your picks, the first due Sun 12 PM\. Brackets, survivor/);
    assert.match(el.querySelectorAll(".mt-pool small")[1].textContent, /^Slam draft · You're up: pick 5$/);
  } finally { w.close(); }
});
