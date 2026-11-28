// The MLB Hub's player card: Overview leads with value and the deal by year; the recent-games chart follows only in season
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function hub(now) {
  const html = read("mlb/index.html"), body = html.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, "");
  const dom = new JSDOM("<!doctype html><html><head></head><body>" + body + "</body></html>", { url: "https://davidsolar.dev/mlb/#/value", runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
  const RealDate = w.Date, off = Date.parse(now) - RealDate.now();
  w.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + off); } static now() { return RealDate.now() + off; } };
  w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} }); w.scrollTo = () => {};
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  w.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  w.fetch = async (url) => { const f = String(url).replace(/\?.*$/, ""); const p = f[0] === "/" ? path.join(ROOT, f) : path.resolve(ROOT, "mlb", f); return fs.existsSync(p) && fs.statSync(p).isFile() ? { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(p, "utf8")) } : { ok: false, status: 404, json: async () => null }; };
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message));
  const own = [...html.matchAll(/<script src="([^"?]+)[^"]*"[^>]*><\/script>/g)].map((m) => m[1]).filter((s) => !/analytics|projects|navigation|hubswitch|tips/.test(s));
  for (const s of own) w.eval(read(path.posix.normalize("mlb/" + s)));
  const view = w.document.getElementById("view");
  for (let i = 0; i < 300 && !view.querySelector("[data-p]"); i++) await pause(25);
  return { w, view, errs };
}
// read right after the click: the recent-games slot is filled from ESPN a moment later, and goes away when ESPN can't be reached (as here)
const open = async (h) => { h.view.querySelector("[data-p]").click(); return h.w.document.querySelector("#card"); };
const pane = (card, id) => card.querySelector(`[data-pane="${id}"]`);

test("MLB card in the offseason: Overview leads with value and the deal by year, and the recent games sit on Stats", async () => {
  const h = await hub("2026-11-28T17:00:00Z");
  try {
    const card = await open(h), ov = pane(card, "ov"), st = pane(card, "st");
    assert.ok(card.hasAttribute("open"));
    const first = [...ov.children].find((c) => !/pc-sec|pc-facts/.test(c.className));   // a prospect's grade may sit above it
    assert.ok(first.classList.contains("vcs"), "value, contract and surplus come first");
    assert.match(first.textContent, /Value.*Contract.*Surplus/s);
    const t = ov.querySelector("table.ovdeal");
    assert.ok(t, "the deal year by year");
    assert.deepEqual([...t.querySelectorAll("th")].map((x) => x.textContent), ["Year", "Age", "Proj WAR", "Salary", "Surplus"]);
    assert.ok(t.querySelectorAll("tbody tr").length >= 1 && t.querySelectorAll("tbody tr").length <= 6);
    assert.equal(ov.querySelectorAll(".vcs").length, 1);
    assert.doesNotMatch(ov.innerHTML, /What he should produce/, "the old three-number row is gone: the strip says it");
    const gl = /class="pc-gl"/;
    assert.doesNotMatch(ov.innerHTML, gl, "no months-old game chart in Overview");
    assert.match(st.innerHTML, gl, "it is on the Stats tab");
    assert.ok(pane(card, "ct").querySelector(".vcs"), "the Contract tab keeps its full breakdown");
    assert.deepEqual(h.errs, []);
  } finally { h.w.close(); }
});

test("MLB card in season: the recent games stay in Overview, under the deal", async () => {
  const h = await hub("2027-06-15T17:00:00Z");
  try {
    const card = await open(h), ov = pane(card, "ov"), gl = /class="pc-gl"/;
    assert.match(ov.innerHTML, gl);
    assert.ok(ov.innerHTML.search(gl) > ov.innerHTML.indexOf("ovdeal"), "after the deal table");
    assert.doesNotMatch(pane(card, "st").innerHTML, gl);
  } finally { h.w.close(); }
});
