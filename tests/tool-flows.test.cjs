// The hubs' tools, driven past their first screen on the repo's own data: the NBA and MLB trade builders with a third
// team, the NFL trade tool on a star no team can afford, and Play GM on a team over the cap.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8"), pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(hub, hash) {
  const html = read(hub + "/index.html"), body = html.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, "");
  const dom = new JSDOM("<!doctype html><html><head></head><body>" + body + "</body></html>", { url: "https://davidsolar.dev/" + hub + "/" + hash, runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {}, removeEventListener() {} }); w.scrollTo = () => {};
  w.Element.prototype.scrollIntoView = function () {};
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); }; w.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  w.fetch = async (url) => { const f = String(url).replace(/[?#].*$/, ""), p = f[0] === "/" ? path.join(ROOT, f) : path.resolve(ROOT, hub, f);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) { const t = fs.readFileSync(p, "utf8"); return { ok: true, status: 200, json: async () => JSON.parse(t), text: async () => t }; }
    return { ok: false, status: 404, json: async () => { throw new Error("404"); }, text: async () => "" }; };
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message));
  const own = [...html.matchAll(/<script src="([^"?]+)[^"]*"[^>]*><\/script>/g)].map((m) => m[1]).filter((s) => !/analytics|projects|navigation|hubswitch|tips/.test(s));
  for (const s of own) w.eval(read(path.posix.normalize(s[0] === "/" ? s.slice(1) : hub + "/" + s)));
  w.document.dispatchEvent(new w.Event("DOMContentLoaded")); w.dispatchEvent(new w.Event("load"));
  const view = w.document.getElementById("view");
  const settle = async (ms) => { await pause(ms || 120); for (let k = 0; k < 300 && /class="loading"/.test(view.innerHTML); k++) await pause(25); };
  await settle(200);
  return { w, view, errs, settle, hash: () => decodeURIComponent(w.location.hash),
    go: async (h) => { w.location.hash = h; await settle(150); },
    click: async (el) => { assert.ok(el, "something to click"); el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true })); await settle(); },
    set: async (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); el.dispatchEvent(new w.Event("change", { bubbles: true })); await settle(150); },
    text: (el) => (el ? el.textContent : "").replace(/\s+/g, " ").trim() };
}

test("NBA trade builder: a third team joins the deal as built (nothing already in it is rerouted), and dropping it puts the deal back", async () => {
  const h = await boot("nba", "#/trade"), { view } = h;
  try {
    const codes = [...new Set([...view.querySelectorAll("button[data-setteam]")].map((b) => b.dataset.setteam.split(":")[1]))];
    await h.click(view.querySelector('button[data-setteam="0:' + codes[0] + '"]'));
    await h.click(view.querySelector('button[data-setteam="1:' + codes[1] + '"]'));
    const row = (k) => view.querySelector('button.org-row[data-side="' + k + '"][data-name]');
    await h.click(row(0)); await h.click(row(1));
    const verdicts = () => [...view.querySelectorAll("[class*=tverdict]")].map((x) => h.text(x));
    const two = verdicts();
    assert.equal(two.length, 2);
    await h.click(view.querySelector("[data-addteam]"));
    assert.match(h.hash(), /&a=p:[^&~]+~b&b=p:[^&~]+~a&n=3/, "each piece is pinned to where it was going: " + h.hash());
    await h.click(view.querySelector('button[data-setteam="2:' + codes[2] + '"]'));
    assert.deepEqual(verdicts().slice(0, 2), two, "the first two teams' deal reads the same with a third team at the table");
    assert.ok(view.querySelector(".dchip"), "and each piece can be sent to the new team");
    await h.click(view.querySelector('[data-dropteam="2"]'));
    assert.deepEqual(verdicts(), two);
    assert.deepEqual(h.errs, []);
  } finally { h.w.close(); }
});

test("NFL trade tool: a star no five picks can buy still gets an offer (the buyer's five best) and a line saying how far it goes", async () => {
  const h = await boot("nfl", "#/trade"), { view } = h;
  try {
    const top = view.querySelector("a.plink").getAttribute("href");                   // the most valuable trade asset
    // the buyers as the page lists them once he's picked: every team but his own (when the top asset was Josh Allen,
    // reading the list first offered Buffalo a trade for its own quarterback)
    await h.go(top);
    const buyers = [...view.querySelector('select[data-q="t"]').options].map((o) => o.value).filter(Boolean);
    let short = 0;
    for (const t of buyers.slice(0, 12)) {
      await h.go(top + "&t=" + t);
      const deal = view.querySelector(".deal2"); assert.ok(deal, "a deal panel for " + t);
      assert.doesNotMatch(h.text(deal), /nothing yet/, t + " offers something");
      if (/can't get there on picks alone/.test(h.text(view))) { short++; assert.equal(deal.querySelectorAll(".side")[0].querySelectorAll(".pchip.on").length, 5); assert.match(h.text(view), /their five best come to \d+% of his price/); }
    }
    assert.ok(short > 0, "at least one of twelve teams can't afford the league's most valuable player on picks");
    assert.deepEqual(h.errs, []);
  } finally { h.w.close(); }
});

test("NFL Play GM: every team finishes under the cap, the restructure step can be turned off, and a team left over is told so", async () => {
  const h = await boot("nfl", "#/team/DAL?v=gm"), { view } = h;
  try {
    const teams = [...view.querySelector("select[data-tpick]").options].map((o) => o.value).filter(Boolean);
    const read1 = () => { const m = /(-?\$[\d.]+M) → (-?\$[\d.]+M)\s*\d{4} cap space/.exec(h.text(view)); assert.ok(m, "the cap line"); return m.slice(1).map((s) => +s.replace(/[$M]/g, "")); };
    let over = 0, fixed = 0;
    for (const t of teams) {
      await h.go(t);
      const [b, a] = read1(), card = [...view.querySelectorAll(".gmgrid .panel")].find((p) => /^Restructured/.test(h.text(p.querySelector("h3"))));
      assert.ok(a >= 0 && !view.querySelector(".gm-over"), t + " finishes under the cap");
      if (b < 0) { over++; if (card) fixed++; }
    }
    if (over) assert.ok(fixed > 0, "of " + over + " teams over the cap, at least one gets under by restructuring");
    // the switch: off, a team that was restructured is left where its other moves put it
    const t0 = teams.find((t) => t.includes("/DAL")) || teams[0];
    await h.go(t0);
    const sw = view.querySelector('[data-gm="rs"]'); assert.ok(sw && sw.checked, "the restructure step is a switch, on by default");
    assert.match(h.text(sw.closest("label")), /Restructure for cap room/);
    await h.click(sw);
    assert.match(h.hash(), /rs=0/); assert.ok(![...view.querySelectorAll(".gmgrid .panel h3")].some((x) => /^(Restructured|Traded or cut)/.test(h.text(x))));
    const [b0, a0] = read1();
    if (b0 < 0 && a0 < 0) assert.match(h.text(view.querySelector(".gm-over")), /Still \$[\d.]+M over the \d{4} cap[\s\S]*Turn on "Restructure for cap room"/, "left over the cap, it says so and names the switch");
    assert.deepEqual(h.errs, []);
  } finally { h.w.close(); }
});

test("MLB trade builder: three teams get a grade each, a player can be sent to either of the other two, and Sox are plural", async () => {
  const h = await boot("mlb", "#/trade"), { view } = h;
  try {
    const sel = () => [...view.querySelectorAll("select[data-tside]")], row = (k, i) => view.querySelectorAll('button.org-row[data-side="' + k + '"]')[i || 0];
    await h.set(sel()[0], "NYY"); await h.set(sel()[1], "BOS");
    await h.click(row("a")); await h.click(row("b"));
    // the grades: a verdict line (.tg-head) over one card per team (.tg-card) with its surplus in, out and net
    const g = () => h.text(view.querySelector(".tg2 .tg-head"));
    assert.doesNotMatch(g(), /Red Sox wins/);
    const idA = /[?&]a=([^&~,]+)/.exec(h.hash())[1];
    await h.click(view.querySelector("[data-three]"));
    assert.match(h.hash(), new RegExp("a=" + idA + "~b"), "the two-team swap is pinned when a third team joins: " + h.hash());
    assert.equal(view.querySelectorAll(".tg2 .tg-card").length, 2, "an empty third side isn't graded");
    await h.set(sel()[2], "LAD"); await h.click(row("c"));
    assert.equal(view.querySelectorAll(".tg2 .tg-card").length, 3);
    assert.match(g(), /^Three-team deal\. .+ furthest ahead \([+-]\$[\d.]+M\), .+ furthest behind/);
    const gets = () => [...view.querySelectorAll(".tg2 .tg-card .tg-led > div:first-child dd")].map((x) => h.text(x).trim());
    const before = gets();
    assert.equal(view.querySelectorAll(".tdest").length, 3, "every piece says where it's going");
    await h.click(view.querySelector('.tdest [data-dest="' + idA + '|c"]'));
    assert.match(h.hash(), new RegExp("a=" + idA + "~c"));
    assert.notDeepEqual(gets(), before, "sending him to the third team changes who gets what");
    assert.equal(gets()[1], "$0.0M", "the second team now takes in nothing");
    assert.doesNotMatch(g(), /Sox comes|Sox wins/);
    // a link that lists a player under a team he isn't on (he's been traded since) drops him
    await h.go("#/trade?ta=BOS&a=" + idA + "&tb=LAD");
    assert.equal(view.querySelectorAll(".side")[0].querySelectorAll(".rlist [data-rm]").length, 0, "a Yankee isn't listed as a Red Sox player");
    assert.deepEqual(h.errs, []);
  } finally { h.w.close(); }
});
