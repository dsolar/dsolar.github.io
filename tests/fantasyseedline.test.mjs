// Opening Weekend (Seed Line Draft, morning drafts, Chaos Bingo): node --test tests/fantasyseedline.test.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const P = require('../fantasy-kit/pools-core.js');
const K = require('../fantasy-kit/seedline-core.js');

// a full 64-slot field: four regions, seeds 1-16, with the 11s and 16s in two regions as Opening Round pairs
const REG = ['East', 'West', 'South', 'Midwest'];
function field() {
  const games = [];
  REG.forEach((r, ri) => {
    for (let s = 1; s <= 8; s++) {
      const hi = `${r[0]}${s}`, lo = `${r[0]}${17 - s}`;
      const pair = (17 - s === 16 || s === 6) && ri < 2;   // 16s and 11s in East and West
      if (pair) {
        const sd = 17 - s, a = `${lo}a`, b = `${lo}b`;
        games.push({ id: `ff${r}${sd}`, round: 0, region: r, day: '2027-03-16', tip: '2027-03-16T23:00:00Z', a, as: sd, b, bs: sd, w: null, final: false });
        games.push({ id: `g${r}${s}`, round: 1, region: r, day: '2027-03-18', tip: '2027-03-18T17:00:00Z', a: hi, as: s, b: null, bs: sd, w: null, final: false });
      } else games.push({ id: `g${r}${s}`, round: 1, region: r, day: s % 2 ? '2027-03-18' : '2027-03-19', tip: s % 2 ? '2027-03-18T17:00:00Z' : '2027-03-19T17:00:00Z', a: hi, as: s, b: lo, bs: 17 - s, w: null, final: false });
    }
  });
  return games;
}
const members = [{ id: 'A', name: 'Al' }, { id: 'B', name: 'Bo' }, { id: 'C', name: 'Cy', me: true }, { id: 'D', name: 'Di' }];

test('the field makes 64 slots, four on every seed line', () => {
  const lots = P.calLots(field());
  assert.equal(lots.length, 64);
  for (let s = 1; s <= 16; s++) assert.equal(lots.filter((l) => l.s === s).length, 4, `seed ${s}`);
});

test('the order snakes and the lines run 16 to 1 (or 1 to 16)', () => {
  const o = ['A', 'B', 'C', 'D'];
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => K.picker(o, n)), ['A', 'B', 'C', 'D', 'D', 'C', 'B', 'A', 'A']);
  assert.equal(K.lineAt(0, 'up'), 16); assert.equal(K.lineAt(4, 'up'), 15); assert.equal(K.lineAt(63, 'up'), 1); assert.equal(K.lineAt(64, 'up'), null);
  assert.equal(K.lineAt(0, 'down'), 1); assert.equal(K.lineAt(63, 'down'), 16);
  // with two people, each takes two on every line
  assert.deepEqual([0, 1, 2, 3].map((n) => K.picker(['A', 'B'], n)), ['A', 'B', 'B', 'A']);
});

// draft every slot: on each line, whoever is up takes the first one left
function drafted(games) {
  const lots = P.calLots(games), sl = { state: 'live', dir: 'up', end: 'title', order: ['A', 'B', 'C', 'D'], picks: [] };
  for (let n = 0; n < 64; n++) {
    const D = K.draft(sl, lots);
    assert.equal(D.line, K.lineAt(n, 'up'));
    sl.picks.push({ k: D.open[0].k, u: D.up });
  }
  sl.state = 'done';
  return { sl, lots };
}

test('everyone ends with exactly one team on every seed line', () => {
  const { sl, lots } = drafted(field()), D = K.draft(sl, lots);
  assert.ok(D.done);
  for (const u of ['A', 'B', 'C', 'D']) {
    const seeds = D.byUser[u].map((l) => l.s).sort((a, b) => a - b);
    assert.deepEqual(seeds, Array.from({ length: 16 }, (_, i) => i + 1), u);
  }
});

test('wins score the seed through the second round, then seed x (round - 1); a weekend pool stops after round 2', () => {
  assert.equal(K.winPts(12, 1), 12); assert.equal(K.winPts(12, 2), 12); assert.equal(K.winPts(12, 3), 24); assert.equal(K.winPts(1, 6), 5); assert.equal(K.winPts(5, 0), 0);
  const games = field();
  const g = games.find((x) => x.id === 'gEast5');   // 5 v 12
  Object.assign(g, { w: g.b, final: true, ap: 60, bp: 66 });
  const s2 = { id: 's2', round: 2, region: 'East', day: '2027-03-20', tip: '2027-03-20T17:00:00Z', a: 'E4', as: 4, b: 'E12', bs: 12, w: 'E12', final: true, ap: 70, bp: 71 };
  const s3 = { id: 's3', round: 3, region: 'East', day: '2027-03-26', tip: '2027-03-26T23:00:00Z', a: 'E1', as: 1, b: 'E12', bs: 12, w: 'E12', final: true, ap: 70, bp: 80 };
  const { sl } = drafted(games), owner = K.owners(sl, P.calLots(games))['E12'];
  const board = { games: [...games, s2, s3], members, pool: { id: 'X', extra: { sl } } };
  let S = K.standings(board, P.calLots(games));
  assert.equal(S.rows.find((r) => r.id === owner).pts, 12 + 12 + 24);
  board.pool.extra.sl = Object.assign({}, sl, { end: 'weekend' });
  S = K.standings(board, P.calLots(games));
  const row = S.rows.find((r) => r.id === owner);
  assert.equal(row.pts, 24);
  assert.equal(row.slots.find((x) => x.lot.t.includes('E12')).alive, false, 'done scoring after round 2');
});

test('an Opening Round pair scores for whichever team comes through', () => {
  const games = field();
  const ff = games.find((x) => x.id === 'ffEast16'); Object.assign(ff, { w: ff.b, final: true, ap: 60, bp: 70 });
  const r1 = games.find((x) => x.id === 'gEast1'); Object.assign(r1, { b: ff.b, w: ff.b, final: true, ap: 50, bp: 52 });
  const lots = P.calLots(games), { sl } = drafted(games), who = K.owners(sl, lots)[ff.b];
  const S = K.standings({ games, members, pool: { id: 'X', extra: { sl } } }, lots);
  assert.equal(S.rows.find((r) => r.id === who).pts, 16, 'a 16 seed beating a 1 is worth 16');
});

test('the morning order puts last place first, and captains default to the first pick', () => {
  const S = { rows: [{ id: 'A', pts: 30, slot: 0 }, { id: 'B', pts: 10, slot: 1 }, { id: 'C', pts: 10, slot: 2 }, { id: 'D', pts: 50, slot: 3 }] };
  assert.deepEqual(K.morningOrder(S), ['C', 'B', 'A', 'D']);
  const am = { order: ['C', 'B'], picks: [{ p: '1', t: 'E1', u: 'C' }, { p: '2', t: 'E2', u: 'B' }, { p: '3', t: 'E3', u: 'B' }, { p: '4', t: 'E4', u: 'C' }], cap: { B: '3' } };
  const X = K.morning(am, 2);
  assert.ok(X.done); assert.equal(X.cap.C, '1'); assert.equal(X.cap.B, '3');
  const R = K.morningScore({ members, pool: { extra: { sl: { size: 2, am: { d: am } } } } }, 'd', { 1: 20, 2: 30, 3: 10, 4: 5 });
  assert.equal(R.rows.find((r) => r.id === 'C').pts, 45);   // 2x20 + 5
  assert.equal(R.rows.find((r) => r.id === 'B').pts, 50);   // 30 + 2x10
  assert.equal(R.rows[0].id, 'B');
});

test('bingo cards: 25 squares, free in the middle, the same every time and different for each person', () => {
  const a = K.card('X', 'A', '2027-03-20', true, true), b = K.card('X', 'B', '2027-03-20', true, true);
  assert.equal(a.length, 25); assert.equal(a[12], 'free'); assert.equal(new Set(a).size, 25);
  assert.deepEqual(a, K.card('X', 'A', '2027-03-20', true, true));
  assert.notDeepEqual(a, b);
  const noTeams = K.card('X', 'A', '2027-03-18', false, false);
  assert.ok(noTeams.every((id) => !['m20', 'mdd', 'm2', 'mclose', 'mdog', 'm85', 'cap25', 'cap9', 'dbl', 'reb12', 'all8'].includes(id)));
});

test('bingo squares mark themselves from the scores, hand squares from taps, and lines count', () => {
  const games = [{ id: 'g', round: 1, a: 'X', as: 12, b: 'Y', bs: 5, ap: 70, bp: 69, w: 'X', final: true }];
  const ctx = { games, sb: { g: { ot: true, half: [30, 42] } }, mine: { X: true }, lines: [] };
  const ids = ['dd', 'one', 'close3', 'ot', 'blown', 'mdd', 'mdog', 'buzz', 'tech', 'foul', 'free', 'b30', 'free', 'u55', 'air', 'top4', 'cry', 'half', 'review', 'parent', 'stand', 'drought', 'onions', 'rock', 'm20'];
  const m = K.marks(ids, ctx, ['buzz', 'tech', 'foul', 'free']);
  const on = Object.fromEntries(m.map((x) => [x.id, x.on]));
  assert.equal(on.dd, true); assert.equal(on.one, true); assert.equal(on.ot, true); assert.equal(on.blown, true); assert.equal(on.mdd, true); assert.equal(on.mdog, true);
  assert.equal(on.b30, false); assert.equal(on.m20, false);
  assert.equal(m.find((x) => x.id === 'buzz').by, 'hand');
  // the top row: dd, one, close3, ot, blown are all on
  assert.ok(K.lines(m).n >= 1);
  assert.deepEqual(K.lines(m).cells[0], [0, 1, 2, 3, 4]);
});

test('the pools list line says whose pick it is', () => {
  const games = field(), sl = { state: 'live', dir: 'up', order: ['C', 'A', 'B', 'D'], picks: [] };
  const board = { games, members, pool: { kind: 'seedline', extra: { sl } } };
  let x = K.status(board, 0, P);
  assert.equal(x.tone, 'todo'); assert.match(x.text, /16 seed/);
  sl.picks.push({ k: K.draft(sl, P.calLots(games)).open[0].k, u: 'C' });
  x = K.status(board, 0, P);
  assert.equal(x.tone, 'ok'); assert.match(x.text, /pick 2 of 64/);
  assert.equal(K.status({ games: [], members, pool: { extra: {} } }, 0, P).tone, 'wait');
});
