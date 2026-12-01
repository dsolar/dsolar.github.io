// The draft room's rough edges (fantasy-kit/ui.js, lab.js, kit.css, start.css), found by running a mock end to end:
// a quick mock that hung, a white dialog in a dark room, a list that scrolled sideways, a TV board that didn't fit
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("a quick mock started from the draft room's own address still opens the room", () => {
  // back from a finished mock the address is already #draft: setting the same hash fires no hashchange, and the button
  // sat on "Finding your seat" for good
  const lab = read("fantasy-kit/lab.js");
  assert.match(lab, /await newMock\(next\);\s*\/\/[^\n]*\n\s*if \(location\.hash === "#draft"\) route\(\); else location\.hash = "#draft";/);
});

test("anything opened over the draft room is dark like the room, and the room list is in draft order", () => {
  const w = new JSDOM("<!doctype html><body></body>", { url: "https://davidsolar.dev/fantasy/mock/", runScripts: "outside-only", pretendToBeVisual: true }).window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  for (const f of ["sports.js", "value.js", "ui.js"]) w.eval(read("fantasy-kit/" + f));
  const U = w.FK.ui;
  U.dialog("<h3>On a league page</h3>");
  assert.ok(!w.document.getElementById("fk-dlg").classList.contains("fk-dark"), "a page in the site's own theme keeps it");
  w.document.body.classList.add("fk-room");
  U.dialog("<h3>In the room</h3>");
  assert.ok(w.document.getElementById("fk-dlg").classList.contains("fk-dark"));
  w.close();
  assert.match(read("fantasy-kit/ui.js"), /d\.round1 && d\.round1\.length === d\.teams\.length \? d\.round1\.map\(team\) : d\.teams\)\.map\(\(t\) => `<label class="check"/, "who's in the room, first pick first");
});

test("the list keeps its width: Draft says Draft, a phone shows every stat, and the season groups cost no margin", () => {
  const ui = read("fantasy-kit/ui.js"), css = read("fantasy-kit/kit.css");
  assert.ok(!/>\$\{forTeam !== mine \? `Draft for/.test(ui), "the button no longer grows to 'Draft for TM' (the bar above names the team)");
  assert.match(ui, /title="Draft for \$\{esc\(team\(forTeam\)\.name\)\}"/, "the team is still in the button's label for a screen reader and on hover");
  assert.match(css, /\.droom #fk-pool table td\.st\.hide-s,\.droom #fk-pool table th\.st\.hide-s\{display:table-cell\}/, "a phone shows every stat column, scrolling sideways");
  assert.match(css, /\.droom #fk-pool table td\.nm,\.droom #fk-pool table th\.nm,\.droom #fk-pool table th:nth-child\(2\)\{position:sticky;left:34px/, "with the name pinned");
  assert.match(css, /td\.fbl-c\{word-spacing:10px\}/);
  assert.match(ui, /return out\.length \? out\.join\(" "\) : /);
});

test("TV mode sizes its rows to the screen, and the mock page's college chips have their icons", () => {
  const ui = read("fantasy-kit/ui.js"), css = read("fantasy-kit/kit.css");
  assert.match(ui, /--rows:\$\{rounds\}/);
  assert.match(ui, /const fit = rowH >= 18;/);
  assert.match(css, /\.droom\.tv \.board\.tvfit \.bgrid\{flex:1;min-height:0;grid-template-rows:auto repeat\(var\(--rows\),minmax\(0,1fr\)\)/);
  assert.match(css, /\.droom\.tv \.board\{scrollbar-width:none\}/);
  assert.match(read("fantasy-kit/start.css"), /\.start-sports \.sp-ic\{width:18px;height:18px;flex:none\}/, "a drawn icon had no size there and showed as a gap");
});
