// Rewind (fantasy/rewind/, fantasy-kit/rewind-core.js): draft a past NFL week priced on what came before it,
// scored on what happened. Checked on the real 2026 data the page loads.
const test = require("node:test"), assert = require("node:assert/strict");
const R = require("../fantasy-kit/rewind-core.js");
const W = require("../fantasy-kit/data/weeks-nfl.json"), P = require("../fantasy-kit/data/nfl.json");
const F = R.finals(W), WK = F[Math.floor(F.length / 2)];

test("the day's week: final weeks only, the same for a given day, every week once before any repeats", () => {
  assert.ok(F.length >= 3 && F.every((k) => W.weeks[k].final && k >= 3));
  assert.equal(R.weekOf("2026-12-23", F), R.weekOf("2026-12-23", F));
  // a run of days as long as the list, starting on a cycle boundary, deals every week exactly once
  const n0 = Math.ceil(Date.parse("2026-12-01T12:00:00Z") / 864e5 / F.length) * F.length;
  const days = Array.from({ length: F.length }, (_, i) => new Date((n0 + i) * 864e5 + 12 * 36e5).toISOString().slice(0, 10));
  assert.deepEqual(days.map((d) => R.weekOf(d, F)).sort((a, b) => a - b), F);
});

test("the pool: players who played that week, priced only on the weeks before it", () => {
  const pl = R.pool(W, P, WK);
  assert.ok(pl.length > 150, "a full slate");
  for (const p of pl) {
    assert.ok(["QB", "RB", "WR", "TE"].includes(p.pos));
    assert.ok(p.sal >= R.FLOOR && p.sal <= 9900 && p.sal % 100 === 0);
    assert.ok(p.gp >= 2 && p.gp < WK, "games before the week only");
    assert.ok(p.played && p.opp, "a game that week");
  }
  // a higher average costs at least as much at the same position
  const rbs = pl.filter((p) => p.pos === "RB").sort((a, b) => a.avg - b.avg);
  for (let i = 1; i < rbs.length; i++) assert.ok(rbs[i].sal >= rbs[i - 1].sal);
  // the price never sees the week itself: changing the week's points changes no price
  const W2 = JSON.parse(JSON.stringify(W)), PI = W.cols.indexOf("pts_half_ppr");
  Object.values(W2.weeks[WK].lines).forEach((L) => { L[PI] = 99; });
  assert.deepEqual(R.pool(W2, P, WK).map((p) => p.sal), pl.map((p) => p.sal));
});

test("lineups: eight slots, the flex takes an RB, WR or TE, and the cap holds", () => {
  const pl = R.pool(W, P, WK), by = (pos) => pl.filter((p) => p.pos === pos).reverse();   // cheapest first
  const cheap = [by("QB")[0], by("RB")[0], by("RB")[1], by("WR")[0], by("WR")[1], by("WR")[2], by("TE")[0], by("RB")[2]].map((p) => p.id);
  const v = R.valid(pl, cheap);
  assert.ok(v.ok, v.why); assert.equal(v.slots[7].pos, "RB");
  assert.ok(!R.valid(pl, cheap.slice(0, 7)).ok, "seven isn't a lineup");
  const twoQB = cheap.slice(0, 7).concat(by("QB")[1].id), w = R.valid(pl, twoQB);
  assert.ok(!w.ok); assert.match(w.why, /No open slot/);
  const rich = pl.slice(0, 8).map((p) => p.id);   // the eight priciest: over the cap or out of position
  assert.ok(!R.valid(pl, rich).ok);
});

test("the perfect lineup is a real lineup under the cap and beats every bot", () => {
  const pl = R.pool(W, P, WK), b = R.best(pl), v = R.valid(pl, b.ids);
  assert.ok(v.ok, v.why); assert.ok(b.sal <= R.CAP);
  assert.equal(R.score(pl, b.ids), b.pts);
  const field = R.field(pl, 400, R.hash("field-" + WK));
  assert.equal(field.length, 400);
  assert.ok(field.every((x) => x <= b.pts + 1e-9));
  // the same field on every device
  assert.deepEqual(R.field(pl, 400, R.hash("field-" + WK)), field);
  const g = R.grade(b.pts, b.pts, field);
  assert.equal(g.pct, 100); assert.equal(g.letter, "A+");
});
