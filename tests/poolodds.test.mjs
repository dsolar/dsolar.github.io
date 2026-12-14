// Pool odds: node --test tests/poolodds.test.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const P = require('../fantasy-kit/pools-core.js');

const K = (d) => `2026-12-${d}T20:00:00Z`;
const bg = (id, d, w) => ({ id, round: 0, kickoff: K(d), a: 'A' + id, b: 'B' + id, an: 'A', bn: 'B', w: w || null, final: !!w });
const mem = [{ id: 'me', name: 'Me', me: true }, { id: 'x', name: 'X' }];

test('bowls: no odds before the first kickoff or with one entry', () => {
  const b = { games: [bg('1', 20), bg('2', 21)], members: mem, picks: [] };
  assert.equal(P.bowlsOdds(b, K(19), () => 0.5).why, 'lock');
  assert.equal(P.bowlsOdds(Object.assign({}, b, { members: [mem[0]] }), K(22), () => 0.5).why, 'few');
});

test('bowls: a lead no one can catch is a sure win, and odds add up to 1', () => {
  const games = [bg('1', 15, 'A1'), bg('2', 16, 'A2'), bg('3', 30)];
  const picks = [
    { user: 'me', slot: 'g1', team: 'A1', pts: 3 }, { user: 'me', slot: 'g2', team: 'A2', pts: 2 }, { user: 'me', slot: 'g3', team: 'A3', pts: 1 },
    { user: 'x', slot: 'g1', team: 'B1', pts: 3 }, { user: 'x', slot: 'g2', team: 'B2', pts: 2 },
  ];
  const o = P.bowlsOdds({ games, members: mem, picks }, K(20), () => 0.5, 2000);
  assert.equal(o.ready, true);
  assert.equal(o.rows[0].id, 'me');
  assert.equal(o.rows[0].p, 1);
  assert.ok(Math.abs(o.rows.reduce((t, r) => t + r.p, 0) - 1) < 1e-9);
});

test('bowls: an open race goes with the likelier game', () => {
  const games = [bg('1', 15), bg('2', 30)];
  const picks = [{ user: 'me', slot: 'g1', team: 'A1', pts: 2 }, { user: 'x', slot: 'g1', team: 'B1', pts: 2 }];
  const o = P.bowlsOdds({ games, members: mem, picks }, K(20), (g) => (g.id === '1' ? 0.8 : 0.5), 4000);
  const me = o.rows.find((r) => r.me).p;
  assert.ok(me > 0.65 && me < 0.95, String(me));
});

// hub rows: [stype, week, date, away, home, awayScore, homeScore, homeMargin, neutral]
const hub = [
  ['REG', 17, '', 'AA', 'BB', null, null, 7, 0], ['REG', 17, '', 'CC', 'DD', null, null, 0, 0],
  ['REG', 18, '', 'BB', 'AA', null, null, 0, 0], ['REG', 18, '', 'DD', 'CC', null, null, -7, 0],
];
test('survivor: the entry on the safer path is likelier to win, shared outcomes count once', () => {
  const o = P.survOdds({ games: hub, ratings: {}, runs: 4000, entries: [
    { id: 'me', me: true, path: [{ week: 17, team: 'BB' }, { week: 18, team: 'CC' }] },
    { id: 'x', path: [{ week: 17, team: 'CC' }, { week: 18, team: 'AA' }] },
  ] });
  assert.equal(o.rows[0].id, 'me');
  assert.ok(Math.abs(o.rows.reduce((t, r) => t + r.p, 0) - 1) < 1e-9);
  const same = P.survOdds({ games: hub, ratings: {}, runs: 2000, entries: [{ id: 'a', path: [{ week: 17, team: 'BB' }] }, { id: 'b', path: [{ week: 17, team: 'BB' }] }] });
  same.rows.forEach((r) => assert.ok(Math.abs(r.p - 0.5) < 1e-9));
});

test('pick\'em: a big lead late is close to sure; equal footing is close to even', () => {
  const o = P.atsOdds([{ id: 'me', me: true, pts: 120, picks: 200 }, { id: 'x', pts: 100, picks: 200 }], 16, 200, 3000);
  assert.ok(o.rows.find((r) => r.me).p > 0.99);
  const e = P.atsOdds([{ id: 'me', me: true, pts: 100, picks: 200 }, { id: 'x', pts: 100, picks: 200 }], 60, 200, 4000);
  assert.ok(Math.abs(e.rows[0].p - 0.5) < 0.06);
});

test('bowls: stakes say which side of each game left helps you, and by how much', () => {
  const games = [bg('1', 15), bg('2', 30)];
  const picks = [{ user: 'me', slot: 'g1', team: 'A1', pts: 2 }, { user: 'x', slot: 'g1', team: 'B1', pts: 2 }, { user: 'me', slot: 'g2', team: 'A2', pts: 1 }, { user: 'x', slot: 'g2', team: 'A2', pts: 1 }];
  const o = P.bowlsOdds({ games, members: mem, picks }, K(20), () => 0.5, 4000);
  const s1 = o.stakes.find((x) => x.id === '1'), s2 = o.stakes.find((x) => x.id === '2');
  assert.ok(s1.ifA > 0.95 && s1.ifB < 0.05, JSON.stringify(s1));
  assert.ok(Math.abs(s2.ifA - s2.ifB) < 0.05, 'a game you both picked the same way barely matters: ' + JSON.stringify(s2));
  const none = P.bowlsOdds({ games, members: mem.map((m) => ({ id: m.id, name: m.name })), picks }, K(20), () => 0.5, 500);
  assert.deepEqual(none.stakes, [], 'no stakes without an entry of your own');
});
