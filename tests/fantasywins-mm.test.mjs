// The March Madness team draft (the wins pool's sport "mm"): node --test tests/fantasywins-mm.test.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const W = require('../fantasy-kit/wins-core.js');

const g = (id, round, a, b, as, bs, w) => ({ id, round, region: 'East', tip: '2027-03-19T16:00:00Z', a, b, as, bs, w: w || null, final: !!w });
const field = (w = {}) => ({ season: 2027, real: true, games: [
  g('ff', 0, 'F2', 'F1', 16, 16, w.ff),
  g('r1a', 1, 'T1', 'F1', 1, 16, w.r1a), g('r1b', 1, 'T8', 'T9', 8, 9, w.r1b),
  g('r2', 2, 'T1', 'T9', 1, 9, w.r2),
] });
const teams = { T1: { n: 'Duke', ab: 'DUKE', r: [1, 0.98, 0.8, 0.6, 0.4, 0.3, 0.2] }, T8: { n: 'Iowa', r: [1, 0.5, 0.1, 0, 0, 0, 0] }, T9: { n: 'Utah', r: [1, 0.5, 0.1, 0, 0, 0, 0] },
  F1: { n: 'Howard', ab: 'HOW', r: [0.5, 0.01, 0, 0, 0, 0, 0] }, F2: { n: 'Wagner', ab: 'WAG', r: [0.5, 0.01, 0, 0, 0, 0, 0] } };

test('the field becomes lots: teams alone, the Opening Round pair together, best seed first', () => {
  const F = W.useField(field(), teams);
  assert.equal(F.real, true);
  assert.deepEqual(Object.keys(W.TEAMS.mm), ['T1', 'T8', 'T9', 'F1+F2']);
  assert.equal(W.teamFull('mm', 'F1+F2'), 'Howard or Wagner');
  assert.equal(W.teamName('mm', 'F1+F2'), 'HOW/WAG');
  assert.equal(W.teamName('mm', 'T1'), 'Duke');
  assert.match(W.logo('mm', 'F1+F2', 20), /teamlogos\/ncaa\/500\/F1\.png/);
  assert.equal(W.lot('T1').x, Math.round((0.98 + 0.8 * 2 + 0.6 * 4 + 0.4 * 8 + 0.3 * 16 + 0.2 * 32) * 10) / 10);
  assert.equal(W.unit('mm', 2), 'teams');
});

test('points by round, a pair is out only when both are, and the standings go by points', () => {
  const f = field({ ff: 'F1', r1a: 'T1', r1b: 'T9', r2: 'T1' });
  W.useField(f, teams);
  const recs = W.records('mm', f);
  assert.deepEqual(recs.T1, { w: 2, l: 0, pts: 3 }, 'a first-round win (1) and a second-round win (2)');
  assert.deepEqual(recs.T9, { w: 1, l: 1, pts: 1 });
  assert.deepEqual(recs.T8, { w: 0, l: 1, pts: 0 });
  assert.equal(recs['F1+F2'].l, 1, 'Wagner lost the Opening Round and Howard lost to Duke');
  assert.equal(recs['F1+F2'].w, 0, "Opening Round wins don't count");
  const board = { pool: { sport: 'mm', per: 2, draft: { order: ['a', 'b'], teams: Object.keys(W.TEAMS.mm), base: {} } },
    members: [{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bo', me: true }],
    picks: [{ n: 1, user: 'a', team: 'T8' }, { n: 2, user: 'b', team: 'T1' }, { n: 3, user: 'b', team: 'F1+F2' }, { n: 4, user: 'a', team: 'T9' }] };
  const t = W.table(board, recs);
  assert.deepEqual(t.map((r) => [r.name, r.pts, r.w]), [['Bo', 3, 2], ['Ann', 1, 1]]);
  assert.equal(t[0].teams[0].team, 'T1', "a row's teams, most points first");
});

test("the teams left: alive first, then what the hub's sim expects", () => {
  W.useField(field(), teams);
  const recs = W.records('mm', field({ r1b: 'T9' }));
  const board = { pool: { sport: 'mm', draft: { teams: Object.keys(W.TEAMS.mm), base: {} } }, picks: [] };
  assert.deepEqual(W.available(board, recs).map((t) => t.team), ['T1', 'T9', 'F1+F2', 'T8']);
});

test('a draft started part way counts points from then on', () => {
  assert.deepEqual(W.since({ w: 1, l: 0, pts: 1 }, { w: 3, l: 0, pts: 7 }), { w: 2, l: 0, pts: 6 });
  assert.deepEqual(W.since({ w: 1, l: 0 }, { w: 2, l: 0 }), { w: 1, l: 0 }, 'other sports have no points');
});
