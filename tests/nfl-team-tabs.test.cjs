// The NFL Hub's team page: eight pages under four tabs, a second row inside a group, and every old address still works
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function hub(hash) {
  const html = read("nfl/index.html"), body = html.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, "");
  const dom = new JSDOM("<!doctype html><html><head></head><body>" + body + "</body></html>", { url: "https://davidsolar.dev/nfl/" + hash, runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
  w.scrollTo = () => {};
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  w.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  w.fetch = async (url) => { const f = String(url).replace(/\?.*$/, ""); const p = path.resolve(ROOT, "nfl", f); return fs.existsSync(p) ? { ok: true, json: async () => JSON.parse(fs.readFileSync(p, "utf8")) } : { ok: false, status: 404, json: async () => null }; };
  const errs = []; w.addEventListener("error", (e) => errs.push(e.message));
  // the page's own scripts, in its order (the site-wide bar and analytics aren't part of the hub)
  const own = [...html.matchAll(/<script src="([^"?]+)[^"]*"><\/script>/g)].map((m) => m[1]).filter((s) => !/analytics|projects|navigation|hubswitch|tips/.test(s));
  for (const s of own) w.eval(read(path.posix.normalize("nfl/" + s)));
  const view = w.document.getElementById("view");
  for (let i = 0; i < 200 && !view.querySelector(".pt-tabs"); i++) await pause(25);
  return { w, view, errs, go: async (h) => { w.location.hash = h; await pause(60); } };
}
const tabs = (view) => [...view.querySelectorAll(".pt-tabs a")], cur = (view) => view.querySelector('.pt-tabs a[aria-current="page"]').textContent;
const sub = (view) => [...view.querySelectorAll(".teamsub a")].map((a) => a.textContent);

test("NFL team page: four tabs; a group's pages sit in a second row; old addresses open the right page", async () => {
  const { w, view, errs, go } = await hub("#/team/NE");
  try {
    assert.deepEqual(tabs(view).map((a) => a.textContent), ["Overview", "Roster", "Cap", "Draft and GM"]);
    assert.equal(cur(view), "Overview");
    assert.equal(view.querySelector(".teamsub"), null, "Overview stands alone, so no second row");
    for (const [v, tab, row, here] of [["depth", "Roster", ["Depth chart", "Next Gen Stats", "Advanced"], "Depth chart"], ["adv", "Roster", ["Depth chart", "Next Gen Stats", "Advanced"], "Advanced"],
      ["sheet", "Cap", ["Cap sheet", "Offseason planner"], "Cap sheet"], ["plan", "Cap", ["Cap sheet", "Offseason planner"], "Offseason planner"],
      ["draft", "Draft and GM", ["Draft", "Play GM"], "Draft"], ["gm", "Draft and GM", ["Draft", "Play GM"], "Play GM"]]) {
      await go("#/team/NE?v=" + v);
      assert.equal(cur(view), tab, v);
      assert.deepEqual(sub(view), row, v);
      assert.equal(view.querySelector('.teamsub a[aria-current="page"]').textContent, here, v);
    }
    // a tab returns to the page last opened in its group: Advanced was the last Roster page, the planner the last Cap page
    await go("#/team/NE");
    const hrefOf = (label) => tabs(view).find((a) => a.textContent === label).getAttribute("href");
    assert.match(hrefOf("Roster"), /v=adv/);
    assert.match(hrefOf("Cap"), /v=plan/);
    assert.match(hrefOf("Draft and GM"), /v=gm/);
    // the second row sits between the header and the team switcher
    await go("#/team/NE?v=sheet");
    const row = view.querySelector(".teamsub"), pick = view.querySelector(".teampick");
    assert.ok(row.previousElementSibling.classList.contains("pt") && (!pick || row.nextElementSibling === pick));
    assert.deepEqual(errs, []);
  } finally { w.close(); }
});
