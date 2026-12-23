// Mock your league (fantasy/league-mock/): the Yoenis keeper rule, bots keeping five, and bots that draft like their
// managers. The draft test runs real 16-team mocks with Draft Lab's own engine, with and without the habits.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), path = require("path");
const K = path.join(__dirname, "../fantasy-kit/");
const C = require(K + "league-mock-core.js"), S = require(K + "sports.js"), V = require(K + "value.js"), F = require(K + "draft.js");
const M = JSON.parse(fs.readFileSync(K + "data/mock-yoenis.json"));

test("the climbing keeper rule", () => {
  assert.deepEqual(C.plan([{ pid: "a", round: 5 }, { pid: "b", round: 5 }, { pid: "c", round: 4 }], 5).at, { c: 4, a: 5, b: 3 });
  assert.equal(C.plan([{ pid: "a", round: 1 }, { pid: "b", round: 1 }], 5).ok, false);
  assert.equal(C.plan([1, 2, 3, 4, 5, 6].map((r) => ({ pid: "p" + r, round: r })), 5).ok, false);
  // a 2nd-round keeper and a 1st: the 2nd can't move up into a used 1st
  assert.equal(C.plan([{ pid: "a", round: 1 }, { pid: "b", round: 2 }, { pid: "c", round: 2 }], 5).ok, false);
});

test("a bot keeps five, best gains first, within the rule", () => {
  const opts = [{ pid: "a", round: 1, $: 30 }, { pid: "b", round: 1, $: 40 }, { pid: "c", round: 10, $: 9 }, { pid: "d", round: 12, $: 3 }, { pid: "e", round: 20, $: 1 }, { pid: "f", round: 22, $: 0 }, { pid: "g", round: 15, $: -2 }];
  const valAt = (r) => 30 - r;
  const k = C.autoKeep(opts, 5, valAt);
  assert.equal(k.length, 5);
  assert.ok(k.includes("b") && !k.includes("a"), "only one 1st-rounder");
  assert.ok(C.plan(opts.filter((o) => k.includes(o.pid)), 5).ok);
});

test("the league file: 16 teams, a habit line for each, keeper options in the pool's ids", () => {
  assert.equal(M.teams.length, 16);
  for (const t of M.teams) assert.ok(M.tend[t.key], t.owner);
  const pool = new Set(JSON.parse(fs.readFileSync(K + "data/mlb.json")).players.map((p) => p.id).concat("yx-ohtani-b", "yx-ohtani-p"));
  const all = Object.values(M.keep).flat();
  assert.ok(all.length > 300);
  assert.ok(all.filter((k) => pool.has(k.pid)).length / all.length > 0.97);
});

test("bots lean the way their managers draft", () => {
  const data = JSON.parse(fs.readFileSync(K + "data/mlb.json"));
  let market = null; try { market = JSON.parse(fs.readFileSync(K + "data/market-mlb.json")); } catch (e) { /* none */ }
  const sport = S.attach(Object.assign({}, S.mlb), data);
  const players = data.players.map((p) => Object.assign({}, p));
  const lineup = M.rules.lineup.filter((s) => sport.slots[s]);
  V.evaluate(sport, players, { teams: 16, lineup, bench: 5, scoring: "yoenis", market });
  const byId = new Map(players.map((p) => [p.id, p])), kinds = (id) => (byId.get(id) ? S.positions(byId.get(id)) : null);
  const run = (on, seed) => {
    const hooks = { worth(D, team, p, w) {
      if (!on) return w;
      const k = D.board.findIndex((x) => !x), round = Math.floor(k / 16) + 1;
      const m = C.lean(M, team.persona, S.positions(p), p.t, round, C.haveOf(D, team.id, M.early, kinds), C.jitter(D.seed, team.persona));
      return w >= 0 ? w * m : w / m;
    } };
    const D = F.create({ sport, type: "snake", teams: M.teams.map((t) => ({ name: t.name, auto: true })), seed, now: 0, lineup, bench: 5, rounds: 25, posMax: M.rules.posMax, scoring: "yoenis", clock: 0, botDelay: 0 });
    D.teams.forEach((t, i) => (t.persona = M.teams[i].key));
    F.start(D, 0, F.context(D, players, sport, hooks));
    for (let now = 0, g = 0; D.phase !== "done" && g < 1000; g++) F.tick(D, F.context(D, players, sport, hooks), (now += 60000), 5000);
    assert.equal(D.phase, "done");
    const out = {};
    D.board.forEach((b, k) => {
      if (Math.floor(k / 16) >= M.early) return;
      const o = (out[b.team] = out[b.team] || { n: 0, pit: 0 }), ks = kinds(b.pid);
      o.n++; if (ks.some((x) => ["SP", "RP", "P"].includes(x))) o.pit++;
    });
    return out;
  };
  // early-pitcher share, against each manager's history: closer with the habits on, over a few mocks
  const err = (on) => { let e = 0; for (const s of [11, 12, 13]) { const o = run(on, s); M.teams.forEach((t, i) => (e += Math.abs(o[i].pit / o[i].n - M.tend[t.key].pitEarly))); } return e / 48; };
  const off = err(false), on = err(true);
  assert.ok(on < off, `habits on ${on.toFixed(3)} vs off ${off.toFixed(3)}`);
  assert.ok(on < 0.08, `early pitcher share off by ${on.toFixed(3)} on average`);
});
