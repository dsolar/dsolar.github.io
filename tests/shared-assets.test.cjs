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
test("the hub bar shows league logos for the pros (Draft Lab's own), drawings for college, and the drawing if a logo fails", () => {
  const { JSDOM } = require("jsdom");
  const dom = new JSDOM('<!doctype html><body><header class="mast"></header><main id="view"></main></body>', { url: "https://davidsolar.dev/nba/", runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
  w.eval(read("assets/hubswitch.js"));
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
