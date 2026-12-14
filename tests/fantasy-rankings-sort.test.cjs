// Draft Lab Rankings: a column sort follows the season the table shows. The view switch is drawn after the rows are
// sorted, so the sort once read this season's numbers while the table showed last season's (or the projection's).
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(sport) {
  const html = read("fantasy/rankings/index.html"), m = html.match(/<body([^>]*)>([\s\S]*)<\/body>/);
  const dom = new JSDOM("<!doctype html><html><head></head><body" + m[1] + ">" + m[2].replace(/<script[\s\S]*?<\/script>/g, "") + "</body></html>", { url: "https://davidsolar.dev/fantasy/rankings/?s=" + sport, runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} }); w.scrollTo = () => {}; w.Element.prototype.scrollIntoView = function () {};
  w.fetch = async (url) => { const f = String(url).replace(/\?.*$/, ""); const p = f[0] === "/" ? path.join(ROOT, f) : path.resolve(ROOT, "fantasy-kit", f); return fs.existsSync(p) && fs.statSync(p).isFile() ? { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(p, "utf8")) } : { ok: false, status: 404, json: async () => null }; };
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message));
  w.eval(read("assets/theme.js"));
  for (const s of /\[("nav\.js[^\]]+)\]/.exec(html)[1].match(/"([^"]+)"/g).map((x) => x.slice(1, -1).replace(/\?.*$/, ""))) w.eval(read(path.posix.normalize("fantasy-kit/" + s)));
  w.document.dispatchEvent(new w.Event("DOMContentLoaded"));
  await pause(1500);
  return { w, d: w.document, errs };
}
const pick = async (h, id, v) => { const e = h.d.getElementById(id); e.value = v; e.dispatchEvent(new h.w.Event("change", { bubbles: true })); await pause(300); };
const ptsColumn = (h) => {
  const hs = [...h.d.querySelectorAll("thead th")].map((t) => t.textContent.trim()), i = hs.indexOf("PTS");
  return [...h.d.querySelectorAll("tbody tr")].slice(0, 25).map((r) => r.querySelectorAll("td")[i]).filter(Boolean).map((td) => ({ v: parseFloat(td.textContent), small: !!td.querySelector('[title^="Small sample"]') }));
};

test("college basketball Rankings: sorting by points follows last season, this season and the projection", async () => {
  const h = await boot("cbb");
  try {
    await pick(h, "fk-conf", "ACC");
    for (const view of ["prev", "stats", "proj"]) {
      await pick(h, "r-statv", view);
      const th = () => [...h.d.querySelectorAll("th[data-sort]")].find((t) => t.textContent.trim() === "PTS");
      th().click(); await pause(200);
      if (th().getAttribute("aria-sort") !== "descending") { th().click(); await pause(200); }
      const col = ptsColumn(h).filter((x) => Number.isFinite(x.v));
      assert.ok(col.length >= 10, view + ": rows with points");
      for (let k = 1; k < col.length; k++) assert.ok(col[k - 1].v >= col[k].v, view + ": points run high to low: " + col.map((x) => x.v).join(", "));
      if (view === "proj") assert.ok(!col.some((x) => x.small), "a projection isn't marked a small sample");
    }
    assert.deepEqual(h.errs, []);
  } finally { h.w.close(); }
});
