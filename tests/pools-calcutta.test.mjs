// March Madness Calcutta scoring: node --test tests/pools-calcutta.test.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const P = require('../fantasy-kit/pools-core.js');

// a small field: one Opening Round game (F1 v F2 for the 16 line), then a first round of four games
const g = (id, round, a, b, as, bs, w) => ({ id, round, region: 'East', tip: '2027-03-19T16:00:00Z', a, b, as, bs, w: w || null, final: !!w });
const field = (w = {}) => [
  g('ff', 0, 'F1', 'F2', 16, 16, w.ff),
  g('r1a', 1, 'T1', 'F1', 1, 16, w.r1a), g('r1b', 1, 'T8', 'T9', 8, 9, w.r1b),
  g('r1c', 1, 'T5', 'T12', 5, 12, w.r1c), g('r1d', 1, 'T4', 'T13', 4, 13, w.r1d),
];
const members = [{ id: 'me', name: 'Me', me: true }, { id: 'bea', name: 'Bea' }];

test('lots: an Opening Round pair sells as one, every other team alone, by region then seed', () => {
  const L = P.calLots(field());
  assert.deepEqual(L.map((l) => l.k), ['T1', 'T4', 'T5', 'T8', 'T9', 'T12', 'T13', 'F1+F2']);
  assert.deepEqual(L.find((l) => l.k === 'F1+F2').t, ['F1', 'F2']);
});

test('the default shares pay out the whole pot, and a bad set of shares shows what it pays', () => {
  assert.equal(P.calPayTotal(P.CAL_PAY), 100);
  assert.equal(P.calPayTotal([1, 1, 2, 4, 8, 20]), 116);
});

test('a win pays its owner a share of the pot, more each round; net is earned less spent', () => {
  const sold = { T1: { u: 'me', p: 60 }, T8: { u: 'bea', p: 30 }, 'F1+F2': { u: null, n: 'Uncle Joe', p: 10 } };
  const board = { pool: { kind: 'calcutta', extra: { cal: { state: 'done', sold } } }, members, games: field({ ff: 'F1', r1a: 'T1', r1b: 'T9' }) };
  const C = P.calcutta(board, Date.parse('2027-03-20T00:00:00Z'));
  assert.equal(C.pot, 100);
  assert.equal(C.sold, 3);
  const me = C.rows.find((r) => r.me), bea = C.rows.find((r) => r.id === 'bea'), joe = C.rows.find((r) => r.name === 'Uncle Joe');
  assert.equal(me.earned, 0.5, 'one first-round win at 0.5% of a $100 pot');
  assert.equal(me.net, -59.5);
  assert.equal(me.alive, 1);
  assert.equal(bea.earned, 0); assert.equal(bea.alive, 0, 'T8 lost');
  assert.ok(joe.guest, 'a name the owner entered stands on its own');
  assert.equal(joe.alive, 0, "the pair's survivor lost to T1");
  assert.deepEqual(C.rows.map((r) => r.name), ['Uncle Joe', 'Bea', 'Me'], 'best net first: early on, the smallest outlay leads');
  assert.ok(me.left > 0, 'T1 can still earn');
  assert.equal(Math.round(me.left * 100) / 100, Math.round((1 + 2 + 4 + 8 + 20) * 100) / 100, 'the rest of the run at a $100 pot');
});

test("a lot's value from the hub's sim: either team of a pair counts", () => {
  const teams = { T1: { r: [1, 0.99, 0.8, 0.6, 0.4, 0.3, 0.2] }, F1: { r: [0.6, 0.02, 0, 0, 0, 0, 0] }, F2: { r: [0.4, 0.01, 0, 0, 0, 0, 0] } };
  const v1 = P.calValue({ t: ['T1'] }, teams);
  assert.ok(Math.abs(v1 - (0.99 * 0.5 + 0.8 * 1 + 0.6 * 2 + 0.4 * 4 + 0.3 * 8 + 0.2 * 20)) < 1e-9);
  const vp = P.calValue({ t: ['F1', 'F2'] }, teams);
  assert.ok(Math.abs(vp - 0.03 * 0.5) < 1e-9);
  assert.equal(P.calValue({ t: ['ZZ'] }, teams), null);
});

test('the pools list line follows the auction', () => {
  const b = (cal) => ({ pool: { kind: 'calcutta', extra: { cal } }, members, games: field() });
  assert.match(P.status(b({ state: 'setup' })).text, /Auction not started/);
  assert.match(P.status(b({ state: 'live', sold: { T1: { u: 'me', p: 5 } } })).text, /Auction live: 1 of 8 sold/);
  assert.equal(P.status({ pool: { kind: 'calcutta', extra: {} }, members, games: [] }).tone, 'wait');
});
