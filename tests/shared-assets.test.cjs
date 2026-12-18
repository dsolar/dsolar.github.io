// Things the hubs, Draft Lab and Pools share by copy or by one file: the sport drawings and the college hubs' styles
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
// One set of sport drawings: the hub bar, Draft Lab and Pools each carry a copy (they load at different times), so
// the copies have to stay the same drawing
test("the sport icons are the same drawing in the hub bar, Draft Lab and Pools", () => {
  const sym = (src) => { const m = {}; for (const x of src.matchAll(/<symbol id="i-([a-z]+)"[^>]*>(.*?)<\/symbol>/g)) m[x[1]] = x[2]; return m; };
  const lab = sym(read("fantasy/hub.js")), art = sym(read("fantasy-kit/sport-art.js"));
  const ICON = JSON.parse(/var ICON = (\{.*?\});\n/s.exec(read("assets/hubswitch.js"))[1]);
  for (const k of ["nba", "nfl", "nhl", "mlb", "cbb", "cfb", "star"]) {
    assert.ok(lab[k], "Draft Lab draws " + k);
    assert.equal(art[k], lab[k], k + ": Pools' copy matches Draft Lab's");
    assert.equal(ICON[k].replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, ""), lab[k], k + ": the hub bar's copy matches Draft Lab's");
  }
});

// College has no league logo: the NCAA's is one mark for two sports. Draft Lab draws the hub bar's hoop and goalposts
// instead, everywhere it shows a sport (its home, Your leagues, league setup, quick games)
test("college sports get the hub bar's drawings in Draft Lab, in each hub's color; the pros keep their league logos", () => {
  const S = require("../fantasy-kit/sports.js");
  const lab = {}; for (const x of read("fantasy/hub.js").matchAll(/<symbol id="i-([a-z]+)"[^>]*>(.*?)<\/symbol>/g)) lab[x[1]] = x[2];
  const SC = Function("return " + /var SC = (\{.*?\});/.exec(read("assets/hubswitch.js"))[1])();
  for (const k of ["cbb", "cfb"]) {
    assert.equal(S.leagueLogo(k), null, k + " has no league logo");
    assert.equal(S.COLLEGE_ICON[k], lab[k], k + ": the same drawing as the hub bar and Draft Lab's home");
    const svg = S.collegeIcon(k, "ym-lg");
    assert.ok(svg.includes(lab[k]) && svg.includes('class="ym-lg"') && svg.includes("color:" + SC[k]), k + " is drawn in its hub's color");
  }
  for (const k of ["nba", "nfl", "nhl", "mlb"]) { assert.match(S.leagueLogo(k), /teamlogos\/leagues\/500\//); assert.equal(S.collegeIcon(k), ""); }
  assert.ok(!/ncaa\.png/.test(read("fantasy-kit/sports.js")), "the NCAA logo is gone");
  // every place that shows a sport falls back to the drawing when there is no logo
  assert.match(read("fantasy-kit/setup.js"), /svgIcon = \(k, cls\) => college\(k, cls\) \|\|/);
  assert.match(read("fantasy-kit/home.js"), /collegeIcon\(k, "ym-lg ym-dr"\)/);
});

// The two college hubs share one stylesheet for what they have in common, loaded right before each hub's own
test("the college hubs load their shared styles right before their own, and don't carry them twice", () => {
  const rulesOf = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{}]+\{[^{}]*\}/g).map((r) => r.replace(/\s+/g, " ").trim());
  const shared = new Set(rulesOf(read("assets/college.css")));
  assert.ok(shared.size > 100, "the shared file holds the common rules");
  for (const hub of ["cbb", "cfb"]) {
    assert.match(read(hub + "/index.html"), /<link rel="stylesheet" href="\.\.\/assets\/hub\.css\?v=\w+">\s*<link rel="stylesheet" href="\.\.\/assets\/college\.css\?v=\w+">\s*<link rel="stylesheet" href="hub\.css\?v=\w+">/, hub + ": base, then college, then its own");
    const own = rulesOf(read(hub + "/hub.css"));
    assert.equal(own.filter((r) => shared.has(r)).length, 0, hub + "/hub.css repeats nothing from the shared file");
  }
});

// The hub bar shows the same league logos Draft Lab's sport bar does for the four pro leagues
test("the hub bar shows league logos for the pros (Draft Lab's own), drawings for college, and the drawing if a logo fails", async () => {
  const { JSDOM } = require("jsdom");
  const dom = new JSDOM('<!doctype html><body><header class="mast"></header><main id="view"></main></body>', { url: "https://davidsolar.dev/nba/", runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
  w.eval(read("assets/hubswitch.js"));
  // the bar goes in once the page has loaded (a fresh jsdom page is still "loading")
  if (w.document.readyState === "loading") await new Promise((r) => w.document.addEventListener("DOMContentLoaded", r));
  const tab = (k) => w.document.querySelector('.hubswitch a[data-hub="' + k + '"]');
  const lab = /leagueLogo = [^\n]*?`(https:[^`]*?)\$\{sportKey\}/.exec(read("fantasy-kit/sports.js"))[1];
  for (const k of ["nba", "nfl", "nhl", "mlb"]) {
    const img = tab(k).querySelector("img.hs-logo");
    assert.ok(img && !tab(k).querySelector("svg"), k + " shows its logo");
    assert.ok(img.src.startsWith(lab + k + ".png"), k + ": the same logo file Draft Lab uses");
    assert.equal(img.alt, "");
  }
  for (const k of ["cbb", "cfb", "mine"]) assert.ok(tab(k).querySelector("svg") && !tab(k).querySelector("img"), k + " keeps its drawing");
  tab("nhl").querySelector("img").onerror();
  assert.ok(tab("nhl").querySelector("svg") && !tab("nhl").querySelector("img"), "a logo that won't load falls back to the drawing");
  assert.equal(tab("nhl").firstElementChild.tagName.toLowerCase(), "svg", "in the icon's place, before the label");
  w.close();
});

// Dynasty Mode on a phone: nothing on its pages may push the page wider than the screen. Its tab row and wide tables
// scroll inside themselves (the shared hub layout), and its settings and filter rows wrap, with long selects (the
// owner's spending choices) shrinking to fit (before Dec. 18, 2026, the Books tab scrolled sideways at 375px)
test("Dynasty Mode's phone layout can't be pushed wider than the screen by its tab row", () => {
  const hub = read("assets/hub.css"), css = read("franchise-mode/style.css");
  assert.match(hub, /\.tabs\{[^}]*flex-wrap:nowrap;overflow-x:auto/, "the tab row scrolls inside itself");
  assert.match(read("franchise-mode/index.html"), /assets\/hub\.css/, "Dynasty Mode uses the shared hub layout");
  assert.match(css, /\.dy-form label\{[^}]*flex-wrap:wrap[^}]*max-width:100%/, "a settings row wraps inside the screen");
  assert.match(css, /\.dy-form select,[^{]*\{max-width:100%;min-width:0\}/, "a long select shrinks to fit");
});
