// Draft Lab's home and sport pages: every player listed opens his Draft Lab card, and a sport poster is still one click
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(page) {
  const html = read(page + "index.html"), m = html.match(/<body([^>]*)>([\s\S]*)<\/body>/);
  const dom = new JSDOM("<!doctype html><html><head></head><body" + m[1] + ">" + m[2].replace(/<script[\s\S]*?<\/script>/g, "") + "</body></html>", { url: "https://davidsolar.dev/" + page, runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} }); w.scrollTo = () => {}; w.Element.prototype.scrollIntoView = function () {};
  w.fetch = async (url) => { const f = String(url).replace(/\?.*$/, ""); const p = f[0] === "/" ? path.join(ROOT, f) : path.resolve(ROOT, page, f); return fs.existsSync(p) && fs.statSync(p).isFile() ? { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(p, "utf8")) } : { ok: false, status: 404, json: async () => null }; };
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message));
  const own = [...html.matchAll(/<script src="([^"?]+)[^"]*"[^>]*><\/script>/g)].map((x) => x[1]).filter((s) => !/analytics|projects|navigation\.js/.test(s));
  for (const s of own) w.eval(read(path.posix.normalize(page + s)));
  w.document.dispatchEvent(new w.Event("DOMContentLoaded"));
  return { w, errs };
}
const card = (k) => new RegExp("^/fantasy/rankings/\\?s=" + k + "&p=.+");
const path_ = (w, a) => { const u = new w.URL(a.getAttribute("href"), w.location.href); return u.pathname + u.search; };

test("Draft Lab home: each sport poster's top three open their cards, and the poster still opens its sport", async () => {
  const { w, errs } = await boot("fantasy/");
  try {
    for (let i = 0; i < 200 && w.document.querySelectorAll(".door-board li a.pl").length < 12; i++) await pause(25);
    const doors = [...w.document.querySelectorAll(".doors > .door")];
    assert.ok(doors.length >= 5);
    for (const d of doors) {
      const k = [...d.classList].find((c) => c !== "door");
      assert.notEqual(d.tagName, "A", "the poster isn't one big link any more, so links can sit inside it");
      assert.equal(path_(w, d.querySelector(":scope > a.door-go")), "/fantasy/" + k + "/");
      assert.equal(d.querySelector("a a"), null, "no link inside a link");
      const links = [...d.querySelectorAll(".door-board li a.pl")];
      if (!links.length) continue;                                  // a sport whose board didn't load says so instead
      assert.equal(links.length, 3, k);
      for (const a of links) { assert.match(path_(w, a), card(k)); assert.ok(a.textContent.trim().length > 2); }
    }
    assert.ok(doors.filter((d) => d.querySelector(".door-board li a.pl")).length >= 4, "most boards loaded");
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});

test("a Draft Lab sport page: the ten players at the top of the board open their cards", async () => {
  const { w, errs } = await boot("fantasy/nba/");
  try {
    for (let i = 0; i < 200 && w.document.querySelectorAll(".rk li a.pl").length < 10; i++) await pause(25);
    const links = [...w.document.querySelectorAll(".rk li a.pl")];
    assert.equal(links.length, 10);
    for (const a of links) assert.match(path_(w, a), card("nba"));
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});
