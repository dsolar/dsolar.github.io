// The NFL Hub's season sim once the playoffs are set (nfl/lib/season.js): the real Wild Card matchups fix the
// bracket, a finished playoff game's winner wins it in every simulated season, and each team's odds of reaching
// each round (rd = divisional, cg = conference title game, conf = Super Bowl, sb = champion) add up.
const test = require("node:test"), assert = require("node:assert");
const S = require("../nfl/lib/season.js");
const L = require("../nfl/data/league.json");
const teams = Object.keys(S.divOf);

// the regular season played out (any open game: the home team by 3), then the field as S.picture sets it
function finished() {
  const games = L.games.filter((g) => g[0] === "REG").map((g) => (g[5] == null ? g.slice(0, 5).concat([17, 20]).concat(g.slice(7)) : g.slice()));
  return { games, pic: S.picture(games, teams) };
}
const wcGames = (pic, winner) => ["AFC", "NFC"].flatMap((c) => { const sd = pic[c].seeds; return [[1, 6], [2, 5], [3, 4]].map(([h, a]) => ["WC", 19, "2027-01-16", sd[a], sd[h], winner === "home" ? 10 : winner === "away" ? 24 : null, winner === "home" ? 24 : winner === "away" ? 10 : null, null, 0, 0, "16:30"]); });

test("the playoff field from the real Wild Card games: seed 1 has the bye, the six others play", () => {
  const { games, pic } = finished();
  const sim = S.simulate(games.concat(wcGames(pic, null)), teams, { sims: 400 });
  for (const c of ["AFC", "NFC"]) {
    const sd = pic[c].seeds;
    sd.forEach((t) => assert.equal(sim.teams[t].playoffs, 1, t + " is in"));
    assert.equal(sim.teams[sd[0]].bye, 1, "seed 1 has the bye");
    assert.equal(sim.teams[sd[0]].rd, 1, "and is in the divisional round");
  }
  // each round's odds add up: 8 teams reach the divisional round, 4 the title games, 2 the Super Bowl, 1 wins
  const sum = (k) => teams.reduce((a, t) => a + sim.teams[t][k], 0);
  assert.ok(Math.abs(sum("rd") - 8) < 1e-9); assert.ok(Math.abs(sum("cg") - 4) < 1e-9); assert.ok(Math.abs(sum("conf") - 2) < 1e-9); assert.ok(Math.abs(sum("sb") - 1) < 1e-9);
  // and the upcoming playoff games carry a home win chance for the cards
  const open = games.concat(wcGames(pic, null)).filter((g) => g[0] === "WC");
  const sim2 = S.simulate(games.concat(open), teams, { sims: 50 });
  assert.equal([...sim2.winP.keys()].filter((g) => g[0] === "WC").length, 6);
});

test("a finished playoff game is decided: the guest who won it is in the next round every time", () => {
  const { games, pic } = finished();
  const sim = S.simulate(games.concat(wcGames(pic, "away")), teams, { sims: 400 });
  for (const c of ["AFC", "NFC"]) {
    const sd = pic[c].seeds;
    [4, 5, 6].forEach((i) => assert.equal(sim.teams[sd[i]].rd, 1, sd[i] + " won its Wild Card game"));
    [1, 2, 3].forEach((i) => assert.equal(sim.teams[sd[i]].rd, 0, sd[i] + " lost at home"));
  }
});
