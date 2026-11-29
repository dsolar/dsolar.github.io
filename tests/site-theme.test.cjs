// One light or dark choice for the whole site (assets/theme.js): the choice wins everywhere, no choice follows the
// device, and the device-styled rules are pointed at the choice
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const CSS = ":root{--bg:#fff} @media (prefers-color-scheme: dark){:root{--bg:#000}} @media (prefers-color-scheme: light){.only-light{color:red}} @media (prefers-color-scheme: dark) and (max-width: 600px){.x{color:blue}} @media (max-width: 600px){.y{color:green}}";
function page(stored, deviceDark) {
  const dom = new JSDOM("<!doctype html><html><head><style>" + CSS + "</style></head><body></body></html>", { url: "https://davidsolar.dev/nba/", runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
  w.matchMedia = () => ({ matches: !!deviceDark, addEventListener() {}, addListener() {} });
  if (stored != null) w.localStorage.setItem("fk-lab:theme", stored);
  w.eval(read("assets/theme.js"));
  const media = () => [...w.document.styleSheets[0].cssRules].filter((r) => r.media).map((r) => r.media.mediaText.replace(/\s+/g, ""));
  return { w, media, attr: () => w.document.documentElement.dataset.theme || "" };
}
const ASIS = ["(prefers-color-scheme:dark)", "(prefers-color-scheme:light)", "(prefers-color-scheme:dark)and(max-width:600px)", "(max-width:600px)"];

test("no choice: every page follows the device, and the device rules are left alone", () => {
  const a = page(null, false); assert.equal(a.w.DSTheme.get(), "light"); assert.equal(a.w.DSTheme.choice(), ""); assert.equal(a.attr(), ""); assert.deepEqual(a.media(), ASIS); a.w.close();
  const b = page(null, true); assert.equal(b.w.DSTheme.get(), "dark"); assert.equal(b.attr(), "dark", "Draft Lab and Pools go dark with the device too"); assert.deepEqual(b.media(), ASIS); b.w.close();
});

test("Dark chosen (as Draft Lab's button saves it) on a light device: the hubs' device rules are switched on", () => {
  const a = page('"dark"', false);
  assert.equal(a.w.DSTheme.get(), "dark"); assert.equal(a.attr(), "dark");
  assert.deepEqual(a.media(), ["(min-width:0px)", "(max-width:0px)", "(min-width:0px)and(max-width:600px)", "(max-width:600px)"], "dark rules always on, light-only rules off, other conditions kept");
  a.w.close();
});

test("Light chosen on a dark device: the dark rules are switched off, and the choice can be changed or dropped", () => {
  const a = page("light", true);
  assert.equal(a.w.DSTheme.get(), "light"); assert.equal(a.attr(), "");
  assert.deepEqual(a.media(), ["(max-width:0px)", "(min-width:0px)", "(max-width:0px)and(max-width:600px)", "(max-width:600px)"]);
  assert.equal(a.w.DSTheme.toggle(), "dark"); assert.equal(a.w.localStorage.getItem("fk-lab:theme"), '"dark"', "saved the way Draft Lab reads it");
  assert.equal(a.media()[0], "(min-width:0px)"); assert.equal(a.attr(), "dark");
  a.w.DSTheme.set(""); assert.equal(a.w.localStorage.getItem("fk-lab:theme"), null); assert.deepEqual(a.media(), ASIS, "back to following the device"); assert.equal(a.attr(), "dark", "which is dark here");
  a.w.close();
});

test("a stylesheet added after the page loads is pointed at the choice too", async () => {
  const a = page('"dark"', false);
  const st = a.w.document.createElement("style"); st.textContent = "@media (prefers-color-scheme: dark){.late{color:#fff}}"; a.w.document.head.appendChild(st);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(a.w.document.styleSheets[1].cssRules[0].media.mediaText.replace(/\s+/g, ""), "(min-width:0px)");
  a.w.close();
});

test("every hub, the home page, Draft Lab and Pools load the theme script in the head, after their styles; the menu has the switch", () => {
  const pages = ["index.html", "nba/index.html", "nfl/index.html", "nhl/index.html", "mlb/index.html", "cbb/index.html", "cfb/index.html", "my-teams/index.html", "tonight/index.html", "draft/index.html", "status/index.html",
    "fantasy/index.html", "fantasy/leagues/index.html", "fantasy/league/index.html", "fantasy/rankings/index.html", "fantasy/mock/index.html", "pools/index.html", "pools/bowls/index.html", "pools/nfl-survivor/index.html"];
  for (const p of pages) {
    const html = read(p), head = html.slice(0, html.indexOf("</head>"));
    const m = /<script src="(?:\/|\.\.\/|)assets\/theme\.js\?v=\w+"><\/script>/.exec(head), at = m ? m.index : -1;
    assert.ok(at > 0, p + " loads theme.js in its head");
    assert.ok(m && !/defer|async/.test(m[0]), p + ": not deferred, so the first paint is right");
    assert.ok(head.lastIndexOf('rel="stylesheet"') < at, p + ": after the stylesheets");
  }
  // Draft Lab's own first-paint snippet follows the device when nothing was chosen
  assert.match(read("fantasy/index.html"), /t!=="light"&&window\.matchMedia&&matchMedia\("\(prefers-color-scheme: dark\)"\)\.matches/);
  const nav = read("assets/navigation.js");
  assert.match(nav, /data-ds-theme/); assert.match(nav, /window\.DSTheme\.toggle\(\)/);
});
