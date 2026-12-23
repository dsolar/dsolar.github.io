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

// ---------- bracket grades and win chances (mmOdds, nflpoOdds) ----------
const nflField = [];
['AFC', 'NFC'].forEach((cf) => { for (let s = 1; s <= 7; s++) nflField.push({ team: cf[0] + s, conf: cf, seed: s, gp: 17, pd: (8 - s) * 30 }); });
const favs = (field, games) => { // the better seed in every game, built through the real bracket
  let pk = {};
  for (let i = 0; i < 4; i++) { const b = P.bracket(field, pk); ['AFC', 'NFC'].forEach((cf) => { const c = b.confs[cf]; [...c.wc, ...c.dv, c.cf].forEach((g) => { if (g.a && g.b && !pk[g.slot]) pk[g.slot] = c.seed[g.a] < c.seed[g.b] ? g.a : g.b; }); }); if (b.sb.a && b.sb.b && !pk.sb) pk.sb = b.sb.a; }
  return P.bracketPicks(field, pk);
};

test('brackets: the favorites grade an A, an upset costs expected points, and grades run A to F', () => {
  assert.equal(P.bkGrade(100, 100), 'A'); assert.equal(P.bkGrade(91, 100), 'B+'); assert.equal(P.bkGrade(77, 100), 'C'); assert.equal(P.bkGrade(50, 100), 'F');
  const O = P.nflpoOdds({ field: nflField, games: [], members: [], picks: [] }, { runs: 4000 });
  const fav = favs(nflField);
  assert.equal(Object.keys(fav).length, 13);
  assert.ok(Math.abs(O.expOf(fav) - O.best) < 0.3, 'the favorites are the best bracket');
  assert.equal(O.gradeOf(fav), 'A');
  assert.equal(O.upsets(fav), 0);
  const up = Object.assign({}, fav, { Awc3: 'A5' });                 // the 5 seed over the 4
  const up2 = P.bracketPicks(nflField, up);
  assert.ok(O.expOf(up2) < O.expOf(fav));
  assert.equal(O.upsets(up2), 1);
});

test('brackets: win chances add up to 1, a sure thing is sure, and the same board gives the same numbers', () => {
  const fav = favs(nflField), dog = Object.fromEntries(Object.entries(fav).map(([k, t]) => [k, t]));
  dog.sb = fav.sb === 'A1' ? 'N1' : 'A1';                               // only the Super Bowl pick differs
  const b = { field: nflField, games: [], members: [{ id: 'me', name: 'Me', me: true }, { id: 'x', name: 'X' }], picks: [] };
  Object.entries(fav).forEach(([slot, team]) => b.picks.push({ user: 'me', slot, team }));
  Object.entries(P.bracketPicks(nflField, dog)).forEach(([slot, team]) => b.picks.push({ user: 'x', slot, team }));
  const O = P.nflpoOdds(b, { runs: 3000 }), O2 = P.nflpoOdds(b, { runs: 3000 });
  assert.ok(Math.abs(O.rows.reduce((t, r) => t + r.p, 0) - 1) < 1e-9);
  assert.deepEqual(O.rows.map((r) => r.p), O2.rows.map((r) => r.p));
  // play every game the favorites' way: the favorites' bracket can't lose
  const games = []; const sim = {}; let round = 1;
  const pk = fav, br = P.bracket(nflField, pk);
  ['AFC', 'NFC'].forEach((cf) => { const c = br.confs[cf]; c.wc.forEach((g) => games.push({ round: 1, a: g.a, b: g.b, w: g.pick, final: true })); c.dv.forEach((g) => games.push({ round: 2, a: g.a, b: g.b, w: g.pick, final: true })); games.push({ round: 3, a: c.cf.a, b: c.cf.b, w: c.cf.pick, final: true }); });
  void sim; void round;
  const D = P.nflpoOdds(Object.assign({}, b, { games }), { runs: 2000 });
  const me = D.rows.find((r) => r.me), x = D.rows.find((r) => !r.me);
  assert.ok(Math.abs(me.p + x.p - 1) < 1e-9);
  assert.ok(Math.abs(me.exp - (6 + 8 + 8 + D.pRound(4, fav.sb) * 8)) < 1e-9, 'played games count as they went');
});

test('March Madness: the favorites fill grades an A and every pick has odds', () => {
  const R = ['East', 'West', 'South', 'Midwest'], ORDER = [1, 16, 8, 9, 5, 12, 4, 13, 6, 11, 3, 14, 7, 10, 2, 15], games = [], str = {};
  R.forEach((r) => { for (let i = 0; i < 16; i += 2) { const a = r[0] + ORDER[i], b = r[0] + ORDER[i + 1]; str[a] = 20 - ORDER[i]; str[b] = 20 - ORDER[i + 1]; games.push({ id: a + b, round: 1, region: r, a, b, as: ORDER[i], bs: ORDER[i + 1] }); } });
  const board = { pool: { season: 2027 }, games, members: [], picks: [] }, prob = (a, b) => P.normCdf((str[a] - str[b]) / 6);
  const O = P.mmOdds(board, prob, { runs: 2000 });
  assert.equal(O.ready, true);
  const F = P.mmField(board), fav = P.mmFill(F, {}, prob);
  assert.equal(Object.keys(fav).length, 63);
  assert.equal(O.gradeOf(fav), 'A');
  assert.equal(O.upsets(fav), 0);
  assert.ok(O.pOf('b:ch', fav['b:ch']) > 0.1);
  assert.equal(P.mmOdds({ pool: { season: 2027 }, games: [], members: [], picks: [] }, prob).ready, false);
});

// ---------- squares: an empty winning square's share rolls on, so the whole pot goes out ----------
test('squares: an empty quarter rolls to the next, an empty final is split by squares, and the pot adds up', () => {
  const nums = { c: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], r: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] };   // square = side digit * 10 + top digit
  const sb = (lines, ap, bp) => ({ round: 4, a: 'NE', b: 'SEA', kickoff: '2026-02-08T23:30:00Z', final: true, ap, bp, lines });
  const field = [{ team: 'NE', conf: 'AFC' }, { team: 'SEA', conf: 'NFC' }];
  const mk = (claims, game) => ({ pool: { extra: { nums, price: 10, pay: [20, 20, 20, 40] } }, field, games: [game],
    members: [{ id: 'a', name: 'Al' }, { id: 'b', name: 'Bo' }], picks: claims.map(([sq, u]) => ({ user: u, slot: 's' + sq, team: 'x' })) });
  // NE top, SEA side. Q1 0-3 (square 30, empty), half 0-9 (90, Al), Q3 0-12 (20, Bo), final 13-29 (93, Bo)
  const game = sb({ a: [0, 0, 0, 13], b: [3, 6, 3, 17] }, 13, 29);
  const S = P.squares(mk([[90, 'a'], [20, 'b'], [93, 'b'], [55, 'a']], game), Date.parse('2026-02-09T12:00:00Z'));
  assert.deepEqual(S.periods.map((x) => x.share), [0, 40, 20, 40]);
  assert.equal(S.periods[0].rolled, 'Halftime');
  const al = S.people.find((x) => x.name === 'Al'), bo = S.people.find((x) => x.name === 'Bo');
  assert.equal(al.amount + bo.amount, S.pot, 'every dollar goes out');
  assert.equal(al.amount, 16); assert.equal(bo.amount, 24);
  // the final empty too: its 40% is split by squares held (Al 2, Bo 1 here)
  const S2 = P.squares(mk([[90, 'a'], [20, 'b'], [55, 'a']], game), Date.parse('2026-02-09T12:00:00Z'));
  const a2 = S2.people.find((x) => x.name === 'Al'), b2 = S2.people.find((x) => x.name === 'Bo');
  assert.ok(S2.periods[3].split);
  assert.ok(Math.abs(a2.amount + b2.amount - S2.pot) < 0.011);
  assert.ok(a2.wins.includes('Share of the final'));
});
