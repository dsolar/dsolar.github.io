// A league's pages all open on the one-line header (fantasy-kit/ui.js shell, league-ui.js render): the front page
// used to carry a tall one that took nearly half a laptop screen. The week tracker rides beside the league's name,
// and the note about where scores come from sits under the front page.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function kit() {
  const w = new JSDOM("<!doctype html><body></body>", { url: "https://davidsolar.dev/fantasy/league/?id=x", runScripts: "outside-only", pretendToBeVisual: true }).window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  for (const f of ["sports.js", "value.js", "ui.js"]) w.eval(read("fantasy-kit/" + f));
  return w;
}
const weeks = Array.from({ length: 17 }, (_, i) => ({ n: i + 1, label: "Week " + (i + 1), po: i >= 14, gap: i === 14, k: i < 5 ? "done" : i === 5 ? "now" : "next" }));

test("the one-line header keeps the week tracker and drops the tall header's extra lines", () => {
  const w = kit(), U = w.FK.ui;
  const mast = { brand: U.leagueBrand("Wipe Yoenis"), sub: "Baseball, 16 teams. You're <b>3rd at 5-2</b>.", weeks, weekLine: "Week 6 of 14, then 3 of playoffs", note: "Real box scores, updated Sun 1:05 PM.", champs: [{ season: "2025", name: "Loins", abbr: "LOI", color: 2 }] };
  const d = w.document, draw = (slim) => { d.body.innerHTML = U.shell({ brand: { name: "Draft Lab", href: "/fantasy/" }, title: "<b>Wipe Yoenis</b>", tabs: [["league", "League"], ["team", "My Team"]], tab: "league", subs: [["overview", "Overview"]], sub: "overview", mast, slim }); return d.body; };
  const slim = draw(true);
  assert.ok(slim.querySelector(".fk-mast.lgm.slim"));
  assert.ok(slim.querySelector(".lgm-top .lgm-wk"), "the tracker sits on the name's line");
  assert.equal(slim.querySelectorAll(".lgm-ticks i").length, 17);
  assert.equal(slim.querySelector(".lgm-ticks i.now").title, "Week 6");
  assert.equal(slim.querySelector(".lgm-wl").textContent, "Week 6 of 14, then 3 of playoffs");
  assert.ok(!slim.querySelector(".lgm-sub") && !slim.querySelector(".lgm-note") && !slim.querySelector(".lgm-pn"), "no second line, no data note, no pennants");
  // the tall one still draws for anything that asks for it
  const tall = draw(false);
  assert.ok(tall.querySelector(".lgm-sub") && tall.querySelector(".lgm-note") && tall.querySelector(".lgm-pn") && tall.querySelectorAll(".lgm-wk").length === 1);
  // before the draft there are no weeks to track, and nothing is drawn for them
  d.body.innerHTML = U.shell({ brand: { name: "Draft Lab" }, tabs: [["league", "League"]], tab: "league", mast: Object.assign({}, mast, { weeks: [] }), slim: true });
  assert.ok(!d.querySelector(".lgm-wk"));
  w.close();
});

test("a league's front page asks for the one-line header and puts the data note under the page", () => {
  const ui = read("fantasy-kit/league-ui.js"), css = read("fantasy-kit/kit.css");
  assert.match(ui, /mast: mastVM\(\), slim: true,/, "every page, the front page too");
  assert.match(ui, /const dataNote = front && !pre\(\) \? scoreMsg\(\) : "";/);
  assert.match(ui, /<p class="lg-datanote ps">\$\{dataNote\}<\/p>/);
  // the tracker gives way before the league's name does: ticks first, then the week line, none on a phone
  assert.match(css, /@media \(max-width:1180px\)\{\.lgm\.slim \.lgm-ticks\{display:none\}\}/);
  assert.match(css, /@media \(max-width:900px\)\{\.lgm\.slim \.lgm-wk\{display:none\}\}/);
});

test("the data note names the feed once: \"Real stats from ESPN box scores\", not \"box scores from ... box scores\"", () => {
  const ui = require("node:fs").readFileSync(require("node:path").join(__dirname, "../fantasy-kit/league-ui.js"), "utf8");
  assert.match(ui, /msg = `Real stats from \$\{esc\(R\.source \|\| "the league feeds"\)\}, updated/);
  assert.doesNotMatch(ui, /Real box scores from/);
});
