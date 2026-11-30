// The draft room's auction end to end (fantasy-kit/ui.js room, draft.js): a live auction with bots, the in-person
// auction where the room bids out loud and the commissioner records each sale, TV mode, and what the announcer says
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8"), pause = (ms) => new Promise((r) => setTimeout(r, ms));
const html = read("fantasy/mock/index.html"), list = JSON.parse(html.match(/\n(\[\s*"[^\]]*"lab\.js[^\]]*\])/)[1]);
const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");

// the room as the mock page builds it, on a clock the test moves (T), with the announcer's words recorded
function room() {
  const dom = new JSDOM('<!doctype html><body><div id="room"></div></body>', { url: "https://davidsolar.dev/fantasy/mock/", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, errs = [], said = [];
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); w.Element.prototype.scrollIntoView = function () {};
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); }; w.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); this.dispatchEvent(new w.Event("close")); };
  w.fetch = async () => ({ ok: false, status: 404, json: async () => { throw new Error("404"); }, text: async () => "" });
  w.SpeechSynthesisUtterance = function (t) { this.text = t; }; w.speechSynthesis = { cancel() {}, getVoices: () => [], speak: (u) => said.push(u.text) };
  w.addEventListener("error", (e) => errs.push(e.message)); w.addEventListener("unhandledrejection", (e) => errs.push(String(e.reason && e.reason.message)));
  for (const s of list.filter((x) => !/lab\.js|navigation\.js|theme\.js|setup\.js|slates\.js|cloud\.js/.test(x))) {
    const f = s.split("?")[0], file = f.startsWith("../") ? path.join(ROOT, f.slice(3)) : path.join(ROOT, "fantasy-kit", f);
    w.eval(fs.readFileSync(file, "utf8"));
  }
  const { sports: S, value: V, draft: F, ui: U } = w.FK, d = w.document;
  const data = JSON.parse(read("fantasy-kit/data/nfl.json")), sport = S.attach(Object.assign({}, S.nfl), data), players = data.players.map((p) => Object.assign({}, p));
  const R = { w, d, errs, said, F, players, T: Date.UTC(2026, 10, 29, 20, 0, 0) };
  R.D = F.create({ sport, teams: 10, type: "auction", seed: 5, now: R.T, scoring: "half", botDelay: 0 });
  V.evaluate(sport, players, { teams: 10, lineup: R.D.lineup, scoring: R.D.scoring, budget: 200 });
  R.D.teams[0].owner = "You";
  R.ctl = U.room({ el: d.getElementById("room"), sport, players, draft: () => R.D, save: () => {}, me: () => 0, commish: true, solo: true, drive: true, now: () => R.T, brand: { name: "Draft Lab", mark: "" }, exit: { href: "#home", label: "Exit" } });
  R.ctl.render();
  R.q = (s) => d.querySelector(s); R.qa = (s) => [...d.querySelectorAll(s)];
  R.menu = async (act) => { R.q(".dr-top .acts details summary").click(); await pause(30); R.q(`[data-act="${act}"]`).click(); await pause(150); };
  R.submit = async () => { R.q("#fk-dlg form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await pause(150); };
  return R;
}

test("an auction runs with bots: a nomination, a player on the block with bid buttons, sales as the clock runs", async () => {
  const R = room(), { D, F } = R; try {
  assert.match(text(R.q(".dr-top .otc")), /Draft room is open.*\$200 budgets, 15 seconds a bid/);
  R.qa(".dr-top .acts button").find((x) => /Start the draft/.test(x.textContent)).click(); await pause(200);
  for (let i = 0; i < 400 && !(F.auctionState(D, R.T).kind === "nominate" && F.auctionState(D, R.T).team === 0); i++) { R.T += 1000; await pause(10); }
  assert.match(text(R.q(".dr-top .otc")), /Your nomination/);
  assert.ok(D.sales.length > 0, "the bots bought players on the way to your turn");
  R.q("[data-nominate]").click(); await pause(60);
  assert.match(text(R.q("#fk-dlg")), /Nominate .*You can bid up to \$\d+\./);
  assert.ok(R.q("#fk-dlg").classList.contains("fk-dark"), "dark, like the room");
  await R.submit();
  assert.equal(F.auctionState(D, R.T).kind, "lot");
  assert.match(text(R.q(".dr-top .otc")), /On the block/);
  assert.deepEqual(R.qa("[data-bid],[data-bidq]").map(text).slice(0, 3), ["+$1", "+$5", "+$10"]);
  const n = D.sales.length;
  for (let i = 0; i < 40; i++) { R.T += 1000; await pause(10); }
  assert.ok(D.sales.length > n, "he sold when the bidding stopped");
  assert.deepEqual(R.errs, []);
  } finally { R.ctl.stop(); R.w.close(); }
});

test("an in-person auction: nobody is up and there's no clock; the commissioner records each sale, and can take the last one back", async () => {
  const R = room(), { D } = R; try {
  R.qa(".dr-top .acts button").find((x) => /Start the draft/.test(x.textContent)).click(); await pause(200);
  for (let i = 0; i < 20; i++) { R.T += 1000; await pause(10); }
  // the room's words are an auction's: budgets, not rounds; in-person auction, not draft; sales, not picks
  assert.match(text(R.q(".dr-top .lg small")), /10 teams, \$200 budgets$/);
  R.q(".dr-top .acts details summary").click(); await pause(30);
  assert.equal(text(R.q('[data-act="inperson"]')), "In-person auction"); assert.match(R.q('[data-act="inperson"]').title, /you record every sale here$/);
  assert.match(R.q('[data-act="tv"]').title, /each sale announced$/);
  R.q(".dr-top .acts details summary").click(); await pause(30);
  await R.menu("inperson");
  assert.equal(D.inPerson, true);
  assert.equal(D.auction.lot, null, "whoever was on the block went back in the pool");
  assert.match(text(R.q(".dr-top .otc")), /^In-person auction\s*Bid out loud\s*\d+ of 160 bought\. Tap Sold next to a player to record each sale\.$/);
  assert.ok(!R.q("#fk-ring") && !/nominat|on the block/i.test(text(R.q("#room"))), "no clock, and no talk of whose nomination it is");
  assert.ok(R.qa("[data-sold]").length > 20 && !R.q("[data-nominate]"));
  const had = D.sales.length; R.T += 3600e3; await pause(300);
  assert.equal(D.sales.length, had, "an hour on, nothing sold by itself");
  // Sold: who got him and for how much. More than the team can spend is refused and the dialog stays.
  const pid = R.q("[data-sold]").dataset.sold; R.q("[data-sold]").click(); await pause(60);
  const dl = () => R.q("#fk-dlg"), team = +dl().querySelector("select[name=t]").value, budget = D.teams[team].budget;
  assert.match(text(dl()), /Sold: .*Record who won him and the price\./);
  assert.equal(dl().querySelectorAll("select[name=t] option").length, 10);
  dl().querySelector("[name=v]").value = String(budget + 50); await R.submit();
  assert.ok(dl().hasAttribute("open")); assert.match(text(R.q("#fk-toast")), /can spend at most \$\d+/); assert.equal(D.sales.length, had);
  dl().querySelector("[name=v]").value = "42"; await R.submit();
  assert.equal(D.sales.length, had + 1); assert.equal(D.teams[team].budget, budget - 42);
  assert.ok(!R.q(`[data-sold="${pid}"]`), "he's off the list");
  // the menu says sale, not pick, and takes it back
  R.q(".dr-top .acts details summary").click(); await pause(30);
  assert.equal(text(R.q('[data-act="undo"]')), "Undo the last sale"); assert.equal(text(R.q('[data-act="inperson"]')), "In-person auction: on");
  R.q('[data-act="undo"]').click(); await pause(150);
  assert.equal(D.sales.length, had); assert.equal(D.teams[team].budget, budget); assert.ok(R.q(`[data-sold="${pid}"]`));
  assert.deepEqual(R.errs, []);
  } finally { R.ctl.stop(); R.w.close(); }
});

test("TV mode at an in-person auction shows each sale and the announcer calls it", async () => {
  const R = room(), { D, F } = R; try {
  R.qa(".dr-top .acts button").find((x) => /Start the draft/.test(x.textContent)).click(); await pause(200);
  await R.menu("inperson"); await R.menu("tv");
  assert.ok(R.q(".droom.tv"));
  assert.match(text(R.q(".tv-otc")), /Live auction\s*\d+ of 160 bought/);
  assert.match(text(R.q('#fk-tvvoice option:checked')), /Announcer: auto/, "the announcer is on, in the deepest voice the device has");
  const ctx = F.context(D, R.players, R.w.FK.sports.attach(Object.assign({}, R.w.FK.sports.nfl), JSON.parse(read("fantasy-kit/data/nfl.json")))), p = ctx.available.find((x) => F.canAdd(D, ctx, 3, x).ok);
  assert.equal(F.record(D, ctx, 3, p.id, 55, R.T).ok, true);
  R.T += 1000; R.ctl.refresh(); await pause(1100);
  assert.match(text(R.q(".tv-pick")), new RegExp(`^${D.teams[3].name}.*Sold for\\s*\\$55\\s*Sold\\s*${D.teams[3].name} buys.*${p.n.split(" ").pop()}`));
  assert.equal(R.said.length, 1);
  assert.match(R.said[0], new RegExp(`^Sold! ${p.n}\\..* To ${D.teams[3].name}, for 55 dollars\\.$`), "name, position and team, then who bought him");
  assert.match(text(R.q(".tv-lg small")), /10 teams, \$200 budgets$/);
  assert.equal(R.q(".tv-last").getAttribute("aria-label"), "Latest sales");
  // back out of TV mode and in person: it's the bid clock that returns
  R.q('[data-act="tvexit"]').click(); await pause(150); await R.menu("inperson");
  assert.equal(text(R.q("#fk-toast")), "The bid clock is back on.");
  assert.deepEqual(R.errs, []);
  } finally { R.ctl.stop(); R.w.close(); }
});
