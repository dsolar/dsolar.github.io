// Draft Lab Rankings: a column sort follows the season the table shows. The view switch is drawn after the rows are
// sorted, so the sort once read this season's numbers while the table showed last season's (or the projection's).
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(sport, qs = "") {
  const html = read("fantasy/rankings/index.html"), m = html.match(/<body([^>]*)>([\s\S]*)<\/body>/);
  const dom = new JSDOM("<!doctype html><html><head></head><body" + m[1] + ">" + m[2].replace(/<script[\s\S]*?<\/script>/g, "") + "</body></html>", { url: "https://davidsolar.dev/fantasy/rankings/?s=" + sport + qs, runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} }); w.scrollTo = () => {}; w.Element.prototype.scrollIntoView = function () {};
  w.fetch = async (url) => { const f = String(url).replace(/\?.*$/, ""); const p = f[0] === "/" ? path.join(ROOT, f) : path.resolve(ROOT, "fantasy-kit", f); return fs.existsSync(p) && fs.statSync(p).isFile() ? { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(p, "utf8")) } : { ok: false, status: 404, json: async () => null }; };
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message));
  w.eval(read("assets/theme.js"));
  for (const s of /\[("nav\.js[^\]]+)\]/.exec(html)[1].match(/"([^"]+)"/g).map((x) => x.slice(1, -1).replace(/\?.*$/, ""))) w.eval(read(path.posix.normalize("fantasy-kit/" + s)));
  w.document.dispatchEvent(new w.Event("DOMContentLoaded"));
  await pause(1500);
  return { w, d: w.document, errs };
}
const tick = async (h, conf) => { const e = h.d.querySelector(`[data-conf="${conf}"]`); e.checked = !e.checked; e.dispatchEvent(new h.w.Event("change", { bubbles: true })); await pause(300); };
const pick = async (h, id, v) => { const e = h.d.getElementById(id); e.value = v; e.dispatchEvent(new h.w.Event("change", { bubbles: true })); await pause(300); };
const ptsColumn = (h) => {
  const hs = [...h.d.querySelectorAll("thead th")].map((t) => t.textContent.trim()), i = hs.indexOf("PTS");
  return [...h.d.querySelectorAll("tbody tr")].slice(0, 25).map((r) => r.querySelectorAll("td")[i]).filter(Boolean).map((td) => ({ v: parseFloat(td.textContent), small: !!td.querySelector('[title^="Small sample"]') }));
};

test("college basketball Rankings: sorting by points follows last season, this season and the projection", async () => {
  const h = await boot("cbb");
  try {
    await tick(h, "ACC");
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

test("college basketball Rankings: two conferences at once, kept in the address, and the school list follows", async () => {
  const h = await boot("cbb");
  try {
    const teams = JSON.parse(read("fantasy-kit/data/teams-cbb.json"));
    const T = teams.teams || teams, confOf = (abbr) => (T[abbr] || {}).conf;
    await tick(h, "ACC"); await tick(h, "Big Ten");
    assert.match(h.d.querySelector(".cf-pick summary").textContent, /ACC \+ Big Ten/);
    assert.ok(h.d.querySelector(".cf-pick").open, "the menu stays open while you tick");
    assert.equal(new h.w.URLSearchParams(h.w.location.search).get("conf"), "ACC|Big Ten");
    const sch = [...h.d.querySelectorAll("#fk-team option")].slice(1).map((o) => o.value);
    assert.ok(sch.length > 25, "both conferences' schools: " + sch.length);
    const cf = new Set(sch.map(confOf));
    assert.deepEqual([...cf].sort(), ["ACC", "Big Ten"], [...cf].join());
    assert.match(h.d.querySelector("#fk-team option").textContent, /All ACC \+ Big Ten schools/);
    h.d.body.click(); await pause(50);
    assert.ok(!h.d.querySelector(".cf-pick").open, "a tap elsewhere closes the menu");
    h.d.querySelector(".cf-pick summary").click(); await pause(50);
    h.d.querySelector("[data-confall]").click(); await pause(300);
    assert.match(h.d.querySelector(".cf-pick summary").textContent, /All conferences/);
    assert.equal(new h.w.URLSearchParams(h.w.location.search).get("conf"), null);
    assert.deepEqual(h.errs, []);
  } finally { h.w.close(); }
  const h2 = await boot("cbb", "&conf=" + encodeURIComponent("ACC|Big Ten"));
  try {
    assert.match(h2.d.querySelector(".cf-pick summary").textContent, /ACC \+ Big Ten/, "a link opens the same list");
  } finally { h2.w.close(); }
});
