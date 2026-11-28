// The NHL Hub's Free agents and Draft lottery pages (nhl/app.js), drawn from today's data/hub.json in a stand-in browser
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const H = JSON.parse(read("nhl/data/hub.json")), YR = +String(H.season).slice(0, 4);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function hub(hash) {
  const body = read("nhl/index.html").match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, "");
  const dom = new JSDOM("<!doctype html><html><head></head><body>" + body + "</body></html>", { url: "https://davidsolar.dev/nhl/" + hash, runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
  w.scrollTo = () => {};
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  w.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  w.fetch = async (url) => { const f = String(url).replace(/\?.*$/, ""); const p = path.join(ROOT, "nhl", f); return fs.existsSync(p) ? { ok: true, json: async () => JSON.parse(fs.readFileSync(p, "utf8")) } : { ok: false, json: async () => null }; };
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message));
  for (const f of ["assets/tonight.js", "assets/follow.js", "assets/search.js", "assets/pcard.js", "assets/gamelog.js", "nhl/app.js"]) w.eval(read(f));
  for (let i = 0; i < 100 && /Loading the league/.test(w.document.getElementById("view").textContent); i++) await pause(20);
  return { w, view: w.document.getElementById("view"), errs, go: async (h) => { w.location.hash = h; await pause(40); } };
}

test("Free agents: every contract that ends this season, with a status for each, sortable and filterable", async () => {
  const { w, view, errs, go } = await hub("#/fa");
  try {
    const expiring = H.players.filter((p) => p.k && p.k.end === YR);
    assert.ok(expiring.length > 100, "the data has a free-agent class");
    assert.match(view.querySelector("h2").textContent, new RegExp((YR + 1) + " free agents"));
    assert.match(view.querySelector(".lede").textContent, new RegExp(expiring.length + " of them"));
    const rows = [...view.querySelectorAll("tbody tr")];
    assert.equal(rows.length, 50, "first page of 50");
    // default sort: this season's WAR, best first
    const best = expiring.slice().sort((a, b) => b.war - a.war)[0];
    assert.match(rows[0].textContent, new RegExp(best.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    for (const r of rows) assert.match(r.children[5].textContent, /^(UFA|RFA)\*?$/);
    // a listed status is kept as is; one worked out from age is starred
    const listed = expiring.find((p) => p.k.exp === "UFA");
    await go("#/fa?t=" + listed.team);
    const mine = [...view.querySelectorAll("tbody tr")].find((r) => r.textContent.includes(listed.name));
    assert.equal(mine.children[5].textContent, "UFA");
    assert.ok([...view.querySelectorAll("tbody tr")].every((r) => r.children[2].textContent.trim() === listed.team));
    // the Status filter and the sub-tab
    await go("#/fa?f=RFA");
    assert.ok([...view.querySelectorAll("tbody tr")].every((r) => /^RFA/.test(r.children[5].textContent)));
    assert.equal(w.document.querySelector('#subtabs a[aria-current="page"]').textContent, "Free agents");
    assert.equal(w.document.querySelector('.tabs a[aria-current="page"]').dataset.tab, "teams");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("Draft lottery: 16 teams, fewest projected points first, with the league's odds and the 10-spot rule", async () => {
  const { w, view, errs } = await hub("#/draft");
  try {
    const rows = [...view.querySelectorAll("tbody tr")];
    assert.equal(rows.length, 16);
    const pts = rows.map((r) => +r.children[3].textContent);
    assert.deepEqual(pts, pts.slice().sort((a, b) => a - b), "ordered by projected points");
    const first = rows.map((r) => r.children[7].textContent), draw = rows.map((r) => r.children[6].textContent);
    assert.equal(first[0], "25.5%"); assert.equal(draw[0], "18.5%");
    assert.equal(first[10], "3.0%"); assert.equal(first[11], "—", "seed 12 can't pick first");
    const total = (xs) => Math.round(xs.reduce((s, x) => s + (parseFloat(x) || 0), 0) * 10) / 10;
    assert.equal(total(draw), 100); assert.equal(total(first), 100);
    // no team the model has safely in the playoffs is listed
    const listed = new Set(rows.map((r) => r.dataset.team)), safe = H.teams.slice().sort((a, b) => b.odds.po - a.odds.po).slice(0, 16);
    assert.ok(safe.every((t) => !listed.has(t.abbr)));
    assert.match(w.document.title, /Draft lottery/);
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});
