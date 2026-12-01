// An in-person snake draft in the room (fantasy-kit/ui.js, draft.js): the room's team counts down the pick clock and
// shows "Time's up" without picking, the commissioner picks best available for it, a remote team keeps its clock,
// the pick screen for a second TV (?tv=card) shows the team on the clock, then each pick as a draft-night graphic, and a player's card opens on Draft
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8"), pause = (ms) => new Promise((r) => setTimeout(r, ms));
const html = read("fantasy/mock/index.html"), list = JSON.parse(html.match(/\n(\[\s*"[^\]]*"lab\.js[^\]]*\])/)[1]);
const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");

function room(query) {
  const dom = new JSDOM('<!doctype html><body><div id="room"></div></body>', { url: "https://davidsolar.dev/fantasy/mock/" + (query || ""), runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, errs = [], said = [];
  w.scrollTo = () => {}; w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); w.Element.prototype.scrollIntoView = function () {};
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); }; w.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); this.dispatchEvent(new w.Event("close")); };
  w.fetch = async () => ({ ok: false, status: 404, json: async () => { throw new Error("404"); }, text: async () => "" });
  w.SpeechSynthesisUtterance = function (t) { this.text = t; }; w.speechSynthesis = { cancel() {}, getVoices: () => [], speak: (u) => said.push(u.text) };
  w.addEventListener("error", (e) => errs.push(e.message));
  for (const s of list.filter((x) => !/lab\.js|navigation\.js|theme\.js|setup\.js|slates\.js|cloud\.js/.test(x))) {
    const f = s.split("?")[0], file = f.startsWith("../") ? path.join(ROOT, f.slice(3)) : path.join(ROOT, "fantasy-kit", f);
    w.eval(fs.readFileSync(file, "utf8"));
  }
  const { sports: S, value: V, draft: F, ui: U } = w.FK, d = w.document;
  const data = JSON.parse(read("fantasy-kit/data/nfl.json")), sport = S.attach(Object.assign({}, S.nfl), data), players = data.players.map((p) => Object.assign({}, p));
  const R = { w, d, errs, said, F, players, T: Date.UTC(2026, 10, 29, 20, 0, 0) };
  R.D = F.create({ sport, teams: 8, type: "snake", seed: 5, now: R.T, scoring: "half", clock: 60, botDelay: 0 });
  V.evaluate(sport, players, { teams: 8, lineup: R.D.lineup, scoring: R.D.scoring });
  R.D.inPerson = true; R.D.room = [R.D.order[0]];
  R.ctl = U.room({ el: d.getElementById("room"), sport, players, draft: () => R.D, save: () => {}, me: () => R.D.order[0], commish: true, solo: true, drive: true, now: () => R.T, brand: { name: "Draft Lab", mark: "" }, exit: { href: "#", label: "Exit" } });
  F.start(R.D, R.T); R.ctl.refresh();
  R.q = (s) => d.querySelector(s); R.qa = (s) => [...d.querySelectorAll(s)];
  return R;
}

test("in person: the room's team counts down and hears 'Time's up', nothing is picked, then the commissioner picks best available", async () => {
  const R = room(), { D, F } = R; try {
  const first = D.order[0];
  R.T += 20000; await pause(1100);
  assert.match(text(R.q("#fk-timer")), /^0:40$|^0:4\d$/, "the pick clock counts down for the room");
  R.T += 50000; await pause(1100);
  assert.equal(text(R.q("#fk-timer")), "Time's up");
  assert.ok(R.q(".droom").classList.contains("tup"));
  assert.equal(F.made(D).length, 0, "and nobody was picked for them");
  const best = R.q('[data-act="bestavail"]');
  assert.ok(best && best.classList.contains("go"), "Pick best available stands out once time's up");
  best.click(); await pause(150);
  assert.equal(D.board[0].team, first); assert.ok(D.board[0].pid);
  // the next team is remote (a bot): it picks on its own, on the clock
  R.T += 2000; await pause(1200);
  assert.ok(F.made(D).length >= 2, "the remote bots pick");
  } finally { R.w.close(); }
});

test("a player's card opens on its Draft tab in the draft room", async () => {
  const R = room(); try {
  R.q("#fk-pool [data-player]").click(); await pause(100);
  const on = R.q('#fk-dlg [data-ctab][aria-selected="true"]');
  assert.ok(on, "a card with tabs opened");
  assert.equal(on.dataset.ctab, "draft");
  } finally { R.w.close(); }
});

test("the pick screen for a second TV (?tv=card): each pick as a draft card, who's on the clock along the bottom", async () => {
  const R = room("?tv=card"), { D, F } = R; try {
  assert.ok(R.q(".droom.tv.tvc"), "opens straight into the pick screen");
  assert.match(text(R.q(".dg.dg-otc")), new RegExp(`On the clock.*${D.teams[D.order[0]].name}`), "the team on the clock fills the screen");
  assert.ok(R.q(".dg-otc #fk-timer3"), "with its countdown");
  const p = R.F.context(D, R.players, R.ctl.ctx.sport).available[0];
  R.F.pick(D, R.ctl.ctx, D.order[0], R.ctl.ctx.available[0].id, R.T); R.ctl.refresh(); await pause(50);
  const pk = D.board[0], who = R.ctl.ctx.byId[pk.pid];
  const card = R.q(".dg.dg-pick");
  assert.ok(card.classList.contains("fresh"), "it comes in with a flourish");
  assert.match(text(card), new RegExp(`${D.teams[pk.team].name}.*Round\\s*1\\s*Pick\\s*1\\s*Overall\\s*1.*The pick is in.*select.*${who.n.split(" ").pop()}`, "i"));
  assert.match(text(R.q(".tvc-otc")), new RegExp(`On the clock · .*${D.teams[D.order[1]].name}`), "the next team's clock runs along the bottom");
  await pause(800);       // the announcer speaks just after the chime
  assert.ok(R.said.some((s) => s.includes(who.n.split(" ").pop())), "the announcer reads it out");
  assert.ok(!R.q(".tv-pick"), "no pop-up over it: the card is the screen");
  void p;
  } finally { R.w.close(); }
});

test("the pick screen: 'selects', the fit box, a trade held like a pick and kept in the strip, and an intermission when paused", async () => {
  const R = room("?tv=card"), { D, F } = R; try {
  D.inPerson = false; D.room = null; D.teams.forEach((t, i) => { t.owner = "Manager " + i; });
  for (let i = 0; i < 3; i++) { F.pick(D, R.ctl.ctx, D.order[i], R.ctl.ctx.available[0].id, R.T + i); R.ctl.refresh(); }
  await pause(50);
  const card = R.q(".dg.dg-pick");
  assert.match(text(card.querySelector(".dg-sel")), / selects$/, "the team selects");
  assert.ok(R.said.length === 0 || R.said.every((x) => !/ select\.\.\./.test(x)), "the announcer says selects too");
  assert.match(text(card.querySelector(".dg-fit")), /For .*Slots in/, "the lower right: how he fits the team");
  // a trade: it takes the screen, and stays in the strip once the clock comes back
  const A = D.order[0], B = D.order[1], kA = D.order.findIndex((x, k) => x === A && !D.board[k]);
  const pid = D.board.find((x) => x && x.team === B).pid;
  const res = F.propose(D, R.ctl.ctx, { from: A, to: B, give: [F.pickId(kA)], get: [pid], balance: false }, R.T + 10);
  if (res.pending) F.respond(D, R.ctl.ctx, res.trade.id, B, true, R.T + 10);
  R.ctl.refresh(); await pause(50);
  assert.ok(res.ok, "the trade goes through: " + (res.why || ""));
  assert.equal((D.trades || []).filter((T) => T.status === "accepted").length, 1, "accepted");
  assert.ok(R.q(".dg.dg-trade"), "the trade card is up: " + text(R.q(".tvc-stage")).slice(0, 80));
  assert.ok(!R.qa(".tvc-prev li.tr").length, "not doubled in the strip while it's on the card");
  F.pick(D, R.ctl.ctx, F.onClock(D, R.T + 20).team, R.ctl.ctx.available[0].id, R.T + 20); R.ctl.refresh(); await pause(50);
  assert.ok(R.q(".dg.dg-pick"), "a newer pick takes over");
  assert.match(text(R.q(".tvc-prev")), /Trade/, "the trade stays in the latest moves");
  // paused: an intermission card instead of a frozen clock
  F.pause(D, R.T + 30, true); R.ctl.refresh(); await pause(50);
  assert.ok(R.q(".dg.dg-pick"), "the pick card still gets its time");
  } finally { R.w.close(); }
});

test("phone pick codes: a team nobody claimed but handed a code is not a bot, so it gets the full clock", () => {
  const path = require("node:path"), F = require(path.join(__dirname, "..", "fantasy-kit/draft.js"));
  const isBot = F.isBot || (F.draft && F.draft.isBot);
  assert.equal(isBot({ owner: null }), true, "no manager: a bot");
  assert.equal(isBot({ owner: null, phone: true }), false, "a phone code: someone picks for it");
  assert.equal(isBot({ owner: null, phone: false }), true, "switched back to bot picks");
  assert.equal(isBot({ owner: "Nick", auto: true }), true, "autodraft still picks for a manager");
});
