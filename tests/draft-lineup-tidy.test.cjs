// A finished draft's lineups (draft.js standings): the better player holds his own slot and the lesser one FLEX,
// never Gibbs at FLEX with a pick-80 back at RB. Same starters and the same score as the plain matching.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("standings put each team's best players in their own slots, the better one first, FLEX last", () => {
  const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only" }), w = dom.window;
  for (const f of ["sports.js", "value.js", "draft.js"]) w.eval(read("fantasy-kit/" + f));
  const { sports: S, value: V, draft: F } = w.FK;
  const data = JSON.parse(read("fantasy-kit/data/nfl.json")), sport = S.attach(Object.assign({}, S.nfl), data), players = data.players.map((p) => Object.assign({}, p));
  const D = F.create({ sport, teams: 10, type: "snake", seed: 7, now: 0, scoring: "half", botDelay: 0 });
  V.evaluate(sport, players, { teams: 10, lineup: D.lineup, scoring: D.scoring });
  const ctx = F.context(D, players, sport);
  // hand each team a roster straight off the board, in snake order
  const sorted = players.slice().sort((a, b) => a.rank - b.rank), per = D.lineup.length + D.bench;
  D.board = sorted.slice(0, per * 10).map((p, i) => ({ pid: p.id, team: Math.floor(i / per), at: i, n: i + 1 }));
  const ctx2 = F.context(D, players, sport), st = F.standings(D, ctx2);
  const width = (s) => (sport.slots[s] === "*" ? 99 : (sport.slots[s] || []).length);
  let checked = 0;
  for (const r of st) {
    const plain = F.assign(sport, r.starters.filter(Boolean).concat(r.bench), D.lineup);
    assert.deepEqual(r.starters.filter(Boolean).map((p) => p.id).sort(), plain.filter(Boolean).map((p) => p.id).sort(), "the same starters");
    D.lineup.forEach((si, i) => D.lineup.forEach((sj, j) => {
      const a = r.starters[i], b = r.starters[j];
      if (!a || !b || !(width(si) < width(sj) || (si === sj && i < j)) || !S.fits(sport, b, si) || !S.fits(sport, a, sj)) return;
      checked++;
      assert.ok((a.v || 0) >= (b.v || 0), `${a.n} (${si}) should outrank ${b.n} (${sj})`);
    }));
  }
  assert.ok(checked > 0);
});
