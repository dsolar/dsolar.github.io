// The expansion draft: keeper and dynasty leagues add teams between seasons.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const S = require('../fantasy-kit/sports.js');
const V = require('../fantasy-kit/value.js');
const F = require('../fantasy-kit/draft.js');
const G = require('../fantasy-kit/league.js');
const Z = require('../fantasy-kit/season.js');
const WEEK = 7 * 864e5;

function world(key = 'nfl') {
  const data = JSON.parse(readFileSync(new URL(`../fantasy-kit/data/${key}.json`, import.meta.url), 'utf8'));
  const sport = S.attach(Object.assign({}, S[key]), data);
  const have = new Set(data.players.flatMap((p) => p.pos));
  const lineup = sport.lineup.filter((s) => sport.slots[s] === '*' || sport.slots[s].some((x) => have.has(x)));
  const players = data.players.map((p) => ({ ...p }));
  const scoring = Object.keys(sport.scorings)[0];
  V.evaluate(sport, players, { teams: 8, lineup, scoring, budget: 200 });
  return { sport, players, lineup, scoring };
}
function drive(D, ctx, t) {
  F.start(D, t);
  for (let i = 0; i < 60000 && D.phase === 'live'; i++) { t += 3000; F.tick(D, ctx, t); }
  return t;
}
function season(W, D, now) {
  const L = Z.begin(D, W.sport, { now });
  const ctx = G.context(L, W.players, W.sport);
  Z.catchUp(L, ctx, L.start + (G.totalWeeks(L) + 1) * WEEK + 1);
  return { L, ctx, end: L.start + (G.totalWeeks(L) + 2) * WEEK };
}
function league(type, rules, key) {
  const W = world(key);
  const T0 = Date.UTC(2026, 8, 1);
  const D = F.create({ sport: W.sport, type, teams: 8, seed: 3, now: T0, lineup: W.lineup, scoring: W.scoring, botDelay: 0, budget: 200, bidClock: 5, nomClock: 5, contracts: rules.contracts });
  D.season = Object.assign({ format: 'h2h', weeks: 3, playoffTeams: 2 }, rules);
  const now = drive(D, F.context(D, W.players, W.sport), T0);
  return Object.assign({ W }, season(W, D, now));
}
const TEAMS = [{ name: 'Seattle Storm' }, { name: 'Vegas Aces', abbr: 'LV' }];

test('only keeper and dynasty leagues, between seasons, can add teams', () => {
  const r = league('snake', {});
  assert.match(Z.expansionWhyNot(r.L), /keeper and dynasty/);
  const k = league('snake', { keepers: 3 });
  assert.equal(Z.expansionWhyNot(k.L), '');
  assert.match(Z.expansionSetup(k.L, { teams: [], take: 2, protect: 4, lose: 1 }).why, /Add 1 to 4/);
  assert.match(Z.expansionSetup(k.L, { teams: [{ name: k.L.teams[0].name }], take: 2, protect: 4, lose: 1 }).why, /already a team/);
  assert.match(Z.expansionSetup(k.L, { teams: TEAMS, take: 4, protect: 4, lose: 1 }).why, /keeper limit/);
  assert.match(Z.expansionSetup(k.L, { teams: TEAMS, take: 3, protect: k.L.settings.lineup.length + k.L.settings.bench, lose: 1 }).why, /leave \d+ players/);
  assert.equal(Z.expansionSetup(k.L, { teams: TEAMS, take: 3, protect: 6, lose: 1 }).ok, true);
  assert.equal(k.L.expansion.teams[1].abbr, 'LV');
  assert.equal(k.L.expansion.teams[0].abbr, 'SS');
});

test('a keeper league: protections hold, nobody loses more than the limit, and the new teams keep what they took', () => {
  const k = league('snake', { keepers: 3 });
  assert.equal(Z.expansionSetup(k.L, { teams: TEAMS, take: 3, protect: 6, lose: 1 }).ok, true);
  // team 0 protects its own picks
  const mine = k.L.rosters[0].filter((pid) => !Z.keeperCost(k.L, pid).no).slice(-6);
  assert.equal(Z.expansionProtect(k.L, 0, mine).ok, true);
  assert.match(Z.expansionProtect(k.L, 0, k.L.rosters[0].slice(0, 7)).why, /up to 6/);
  // the first new team wants one of team 1's players most
  const pool = Z.expansionPool(k.L, k.ctx);
  const target = pool.find((x) => x.from === 1);
  assert.equal(Z.expansionList(k.L, 0, [target.pid]).ok, true);
  // seed 1 draws the first new team to pick first, so its list's man can't go to the other new team on pick 1 (seed 9
  // put the other team first, and it failed whenever team 1's best player was also the top of the whole pool)
  const r = Z.expansionRun(k.L, k.ctx, 1, k.end);
  assert.equal(r.ok, true);
  assert.equal(r.picks.length, 6);
  assert.ok(r.picks.some((x) => x.pid === target.pid && x.team === 0 && x.list), 'the ranked list got its man');
  for (const x of r.picks) assert.ok(!mine.includes(x.pid), 'no protected player taken');
  const lost = {}; for (const x of r.picks) lost[x.from] = (lost[x.from] || 0) + 1;
  assert.ok(Object.values(lost).every((c) => c <= 1), 'nobody lost more than one');
  assert.match(Z.expansionRun(k.L, k.ctx, 9, k.end).why, /already ran/);
  const D = Z.nextDraft(k.L, k.ctx, k.W.sport, null, { now: k.end, seed: 0.2 });
  assert.equal(D.teams.length, 10);
  assert.deepEqual(D.teams.slice(8).map((t) => t.name), ['Seattle Storm', 'Vegas Aces']);
  assert.ok([8, 9].includes(D.order[0]) && [8, 9].includes(D.order[1]), 'the new teams pick first');
  for (const x of r.picks) {
    const pk = D.board.find((b) => b && b.pid === x.pid);
    assert.ok(pk && pk.keeper && pk.team === 8 + x.team, 'each pick is a keeper for its new team');
    assert.ok(!D.board.some((b) => b && b.pid === x.pid && b.team === x.from), 'and not for his old team');
  }
  const now = drive(D, F.context(D, k.W.players, k.W.sport), k.end);
  assert.equal(D.phase, 'done');
  const s2 = season(k.W, D, now);
  assert.equal(s2.L.teams.length, 10);
  assert.ok(s2.L.week > G.totalWeeks(s2.L), 'a ten-team season played out');
});

test('an auction keeper league: a new team keeps its picks at their price and contract', () => {
  const a = league('auction', { contracts: { max: 3 } });
  assert.equal(Z.expansionSetup(a.L, { teams: TEAMS.slice(0, 1), take: 4, protect: 8, lose: 1 }).ok, true);
  const r = Z.expansionRun(a.L, a.ctx, 4, a.end);
  assert.equal(r.ok, true);
  for (const x of r.picks) assert.ok(a.L.draft.sales.find((s) => s.pid === x.pid).years >= 2, 'only players under contract are in play');
  const D = Z.nextDraft(a.L, a.ctx, a.W.sport, null, { now: a.end, seed: 0.5 });
  assert.equal(D.teams.length, 9);
  for (const x of r.picks) {
    const was = a.L.draft.sales.find((s) => s.pid === x.pid), now = D.sales.find((s) => s.pid === x.pid);
    assert.deepEqual([now.team, now.price, now.years], [8, was.price, was.years - 1]);
  }
  assert.equal(D.teams[8].budget, 200 - r.picks.reduce((s, x) => s + D.sales.find((y) => y.pid === x.pid).price, 0));
});

test('a dynasty: the picks move to the new teams, whose rosters carry into the rookie draft', () => {
  const d = league('snake', { dynasty: { rounds: 2 }, taxi: 2 });
  assert.equal(Z.expansionSetup(d.L, { teams: TEAMS, take: 5, protect: 8, lose: 2 }).ok, true);
  const before = d.L.rosters.map((r) => r.length);
  const r = Z.expansionRun(d.L, d.ctx, 2, d.end);
  assert.equal(r.ok, true);
  const D = Z.nextDraft(d.L, d.ctx, d.W.sport, null, { now: d.end, seed: 0.1 });
  assert.equal(D.rookie, true);
  assert.equal(D.teams.length, 10);
  assert.equal(D.carry.length, 10);
  assert.equal(D.carry[8].length + D.carry[9].length, 10);
  const lost = {}; for (const x of r.picks) lost[x.from] = (lost[x.from] || 0) + 1;
  for (let t = 0; t < 8; t++) assert.equal(D.carry[t].length, before[t] - (lost[t] || 0));
  assert.ok(Object.values(lost).every((c) => c <= 2));
  assert.ok(D.order.slice(0, 2).every((t) => t >= 8), 'the new teams pick first in the rookie draft');
  assert.equal(new Set(D.carry.flat()).size, D.carry.flat().length, 'nobody on two rosters');
  const now = drive(D, F.context(D, d.W.players, d.W.sport), d.end);
  assert.equal(D.phase, 'done');
  const s2 = season(d.W, D, now);
  assert.equal(s2.L.teams.length, 10);
});

test('a canceled expansion changes nothing', () => {
  const k = league('snake', { keepers: 2 });
  assert.equal(Z.expansionSetup(k.L, { teams: TEAMS, take: 2, protect: 4, lose: 1 }).ok, true);
  assert.equal(Z.expansionCancel(k.L).ok, true);
  const D = Z.nextDraft(k.L, k.ctx, k.W.sport, null, { now: k.end, seed: 0.2 });
  assert.equal(D.teams.length, 8);
});
