// Opening Weekend's extra games (live odds, close games, the Big TV picker, props, day squares, house squares, the
// awards): node --test tests/fantasyseedline-more.test.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const M = require('../fantasy-kit/seedline-more-core.js');
const K = require('../fantasy-kit/seedline-core.js');

const DAY = '2027-03-18', T0 = Date.parse('2027-03-18T16:15:00Z');
// a first-round Thursday: 16 games, seeds 1-16 in four regions, tipping every half hour
function thursday() {
  const gs = [];
  ['E', 'W', 'S', 'M'].forEach((r, ri) => {
    [1, 4, 5, 8].forEach((s, si) => {
      const n = ri * 4 + si;
      gs.push({ id: `g${r}${s}`, round: 1, day: DAY, tip: new Date(T0 + n * 30 * 60e3).toISOString(), a: `${r}${s}`, as: s, b: `${r}${17 - s}`, bs: 17 - s, w: null, final: false, ap: null, bp: null });
    });
  });
  return gs;
}
const fin = (g, ap, bp, status) => Object.assign(g, { final: true, ap, bp, w: ap > bp ? g.a : g.b, status: status || 'Final' });
const live = (per, clk, a, b) => ({ st: 'in', per, clk, sc: [a, b], ot: per > 2 });

test('live odds: even and tied is a coin flip, a lead late is nearly safe, the pregame spread fades with time', () => {
  assert.equal(M.liveProb(0, 0, 2400).toFixed(2), '0.50');
  assert.ok(M.liveProb(0, 6, 60) > 0.95, 'up 6 with a minute left');
  assert.ok(M.liveProb(0, -6, 60) < 0.05);
  assert.ok(M.liveProb(10, 0, 2400) > 0.8, 'a 10-point favorite before the tip');
  assert.ok(M.liveProb(10, 0, 30) < 0.6, 'the spread barely counts with 30 seconds left');
  assert.equal(M.liveProb(5, 3, 0), 1, 'the horn: ahead wins');
  assert.equal(M.liveProb(5, 0, null), null);
  // seconds left: the first half's clock plus the second half; overtime is its own five minutes
  assert.equal(M.secsLeft(live(1, 600, 30, 28)), 1800);
  assert.equal(M.secsLeft(live(2, 90, 60, 58)), 90);
  assert.equal(M.secsLeft({ st: 'post' }), 0);
  const g = { a: 'X', b: 'Y', final: true, w: 'Y' };
  assert.equal(M.gameProb(g, null, 5), 0, 'a final is settled');
  assert.equal(M.gameProb({ a: 'X', b: 'Y' }, null, null), null);
  assert.equal(M.clock(live(2, 75, 1, 1)), '2nd 1:15');
  assert.equal(M.clock(live(3, 300, 1, 1)), 'OT 5:00');
  assert.equal(M.clock(live(4, 9, 1, 1)), '2OT 0:09');
});

test('close is the last four minutes within five, or overtime; an upset is a dog 4+ lines worse leading after the half', () => {
  assert.equal(M.close(live(2, 200, 70, 66)), true);
  assert.equal(M.close(live(2, 200, 70, 64)), false, 'six is not close');
  assert.equal(M.close(live(2, 300, 70, 69)), false, 'five minutes left is not late yet');
  assert.equal(M.close(live(3, 250, 80, 71)), true, 'overtime always is');
  assert.equal(M.close({ st: 'post', per: 2, clk: 0, sc: [70, 69] }), false, 'over is over');
  const g = { as: 12, bs: 5 };
  assert.equal(M.upset(g, live(2, 900, 40, 38)), true);
  assert.equal(M.upset(g, live(1, 900, 30, 20)), false, 'first half');
  assert.equal(M.upset({ as: 8, bs: 9 }, live(2, 900, 30, 40)), false, 'an 8-9 game is no upset');
});

test('the Big TV picker puts the close game with the room\'s teams on it first, and says why', () => {
  const gs = thursday(), now = T0 + 95 * 60e3;   // four games on
  const lv = {};
  lv[gs[0].id] = live(2, 100, 90, 60);  // a 1-16 blowout
  lv[gs[1].id] = live(2, 150, 61, 60);  // 4-13, close and late
  lv[gs[2].id] = live(2, 900, 40, 44);  // 5-12: the 12 seed leads
  lv[gs[3].id] = live(1, 600, 20, 22);  // 8-9
  const owners = { [gs[1].a]: 'A', [gs[1].b]: 'B', [gs[0].a]: 'A' };
  const L = M.tvPicks(gs, lv, { owners, winPts: K.winPts, spread: () => 0, name: (u) => ({ A: 'Al', B: 'Bo' })[u], now,
    am: { [gs[2].b]: [{ u: 'C', cap: true }] }, reach: () => [], sq: (g) => (g.id === gs[1].id ? 'D' : null) });
  assert.equal(L[0].g.id, gs[1].id, 'the 4-13 game');
  assert.deepEqual(L[0].reasons.map((r) => r.k), ['close', 'seed', 'sq']);
  assert.match(L[0].reasons[1].t, /Al vs Bo: 4 or 13 pts/);
  assert.equal(L[L.length - 1].g.id, gs[0].id, 'the blowout last');
  const up = L.find((x) => x.g.id === gs[2].id);
  assert.equal(up.reasons[0].k, 'upset');
  assert.match(up.reasons.find((r) => r.k === 'am').t, /1 morning player, 1 captain/);
  // games more than ten minutes from tipping aren't listed; final ones neither
  assert.equal(L.length, 4);
  fin(gs[0], 90, 60);
  assert.equal(M.tvPicks(gs, lv, { now }).some((x) => x.g.id === gs[0].id), false);
});

test('props: the sheet fits the day, and settles itself, early when it can', () => {
  const gs = thursday(), sheet = M.propsFor(DAY, gs);
  const ids = sheet.map((q) => q.id);
  assert.equal(ids[0], 'first');
  assert.equal(ids[ids.length - 1], 'night');
  assert.ok(sheet.length >= 6 && sheet.length <= 8, `${sheet.length} props`);
  assert.ok(ids.includes('twelve'), 'a first-round day asks about the 12-5 games');
  assert.ok(ids.includes('ot') && !ids.includes('high'), 'overtime makes the cut, the most points doesn\'t');
  assert.deepEqual(sheet.find((q) => q.id === 'upsets').opts, ['0 to 2', '3 or 4', '5 or more'], 'a 16-game day');
  assert.equal(M.propsFor(DAY, gs.slice(0, 1)).length, 0, 'one game is no sheet');
  const res = (id, lv) => M.propAnswer(sheet.find((q) => q.id === id), gs, lv || {});
  assert.deepEqual(res('first'), { a: null, done: false });
  fin(gs[0], 70, 80);                                 // the 16 seed beats the 1
  assert.deepEqual(res('first'), { a: 1, done: true });
  assert.deepEqual(res('dd'), { a: 0, done: true }, 'a double-digit seed won: yes, right away');
  fin(gs[2], 60, 62, 'Final/OT');                     // 12 over 5, in overtime
  assert.deepEqual(res('ot'), { a: 0, done: true });
  assert.deepEqual(res('close'), { a: 0, done: true }, 'a two-point game settles "1 or 2" at once');
  assert.deepEqual(res('upsets'), { a: null, done: false });
  // a 100-point team settles "the most points" while the game is still on
  const high = { id: 'high', cuts: [89, 99] };
  assert.deepEqual(M.propAnswer(high, gs, { [gs[3].id]: live(2, 100, 101, 80) }), { a: 2, done: true });
  assert.deepEqual(M.propAnswer(high, gs, { [gs[3].id]: live(2, 100, 88, 80) }), { a: null, done: false });
  // the rest go final: the favorites win by 10
  gs.forEach((g) => { if (!g.final) fin(g, 75, 65); });
  assert.deepEqual(res('upsets'), { a: 0, done: true }, 'two upsets: "0 to 2"');
  assert.deepEqual(res('twelve'), { a: 1, done: true }, 'one 12 seed');
  assert.deepEqual(res('big'), { a: 0, done: true }, 'the biggest margin was 10');
  const ans = { A: { first: 1, upsets: 0, close: 0 }, B: { first: 0, upsets: 0 }, C: {} };
  const S = M.propsScore(sheet, gs, {}, ans, ['A', 'B', 'C', 'D']);
  assert.equal(S.done, true);
  assert.deepEqual(S.rows.map((r) => [r.id, r.right, r.place]), [['A', 3, 1], ['B', 1, 2], ['C', 0, 3], ['D', 0, 3]]);
  assert.deepEqual(K.placePts(S.rows, K.TRIP.props), { A: 2, B: 1, C: 0, D: 0 });
});

test('day squares: everyone gets 25, the same deal on every phone, and a final pays the better seed\'s digit across', () => {
  const order = ['A', 'B', 'C', 'D'], D1 = M.sqDeal('TRIP27', DAY, order), D2 = M.sqDeal('TRIP27', DAY, order);
  assert.deepEqual(D1, D2, 'deterministic');
  assert.notDeepEqual(M.sqDeal('TRIP27', '2027-03-19', order).owner, D1.owner, 'a new board each day');
  const count = {}; D1.owner.forEach((u) => { count[u] = (count[u] || 0) + 1; });
  assert.deepEqual(count, { A: 25, B: 25, C: 25, D: 25 });
  assert.deepEqual(D1.cols.slice().sort(), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const g = { id: 'x', as: 12, bs: 5, a: 'lo', b: 'hi', final: true, ap: 71, bp: 68 };
  // the 5 seed (b) is the better seed: its 8 goes across, the 12 seed's 1 down
  const i = M.sqCell(D1, g, g.ap, g.bp);
  assert.equal(i, D1.rows.indexOf(1) * 10 + D1.cols.indexOf(8));
  const H = M.sqHits(D1, [g, { id: 'y', as: 1, bs: 16, a: 'p', b: 'q', final: false }], { y: live(2, 500, 55, 40) });
  assert.equal(H.hits.length, 1);
  assert.equal(H.byUser[D1.owner[i]], 1);
  assert.equal(H.now.length, 1, 'the live game sits on a square too');
  assert.deepEqual(K.topPts(H.byUser, order, K.TRIP.squares), { [D1.owner[i]]: 2 });
  assert.deepEqual(K.topPts({}, order, 2), {}, 'nobody paid yet');
  assert.equal(M.sqDeal('X', DAY, []), null);
});

test('house squares: on a day\'s cards only if added before its first tip and not dropped until after it', () => {
  const first = '2027-03-18T16:15:00Z';
  const house = [
    { id: 'h1', t: 'Dave orders wings', at: '2027-03-10T00:00:00Z' },
    { id: 'h2', t: 'Added at lunch', at: '2027-03-18T18:00:00Z' },
    { id: 'h3', t: 'Dropped Friday', at: '2027-03-10T00:00:00Z', gone: '2027-03-19T12:00:00Z' },
    { id: 'h4', t: 'Dropped early', at: '2027-03-10T00:00:00Z', gone: '2027-03-17T12:00:00Z' },
  ];
  assert.deepEqual(M.houseOn(house, first).map((h) => h.id), ['h1', 'h3']);
  assert.deepEqual(M.houseOn(house, null).map((h) => h.id), ['h1', 'h2'], 'with no day, the ones still in');
  // on a card: up to three, in place of tap squares, tapped like them
  const ids = K.card('TRIP27', 'A', DAY, true, false, M.houseOn(house, first));
  assert.equal(ids.length, 25);
  assert.ok(ids.includes('h1') && ids.includes('h3'));
  const m = K.marks(ids, { games: [], sb: {}, mine: {}, lines: [] }, ['h1'], house);
  const h1 = m.find((x) => x.id === 'h1');
  assert.deepEqual([h1.kind, h1.on, h1.tap, h1.t], ['house', true, true, 'Dave orders wings']);
  assert.equal(m.filter((x) => x.kind === 'hand').length, 8 - 2, 'two tap squares gave way');
  const none = K.card('TRIP27', 'A', DAY, true, false);
  assert.equal(none.filter((id) => /^h\d/.test(id)).length, 0);
});

test('the awards name who earned them and leave out the ones nobody did', () => {
  const gs = thursday();
  fin(gs[0], 70, 71);  // E16 beats E1 by 1
  fin(gs[2], 66, 70);  // E12 over E5
  fin(gs[1], 80, 60);
  const owners = { E16: 'A', E1: 'B', E12: 'A', E5: 'C', E4: 'D' };
  const T = { over: false, rows: [{ id: 'A', pts: 12.5 }, { id: 'B', pts: 4 }] };
  // A's best pick is the 16 seed, so Cinderella is another of A's teams: the 12
  const S = { rows: [{ id: 'A', slots: [{ pts: 16, lot: { s: 16, t: ['E16'] } }, { pts: 12, lot: { s: 12, t: ['E12'] } }] }, { id: 'B', slots: [] }] };
  const mornings = [{ day: DAY, R: { rows: [{ id: 'C', players: [{ cap: true, played: true, pts: 48, pick: { n: 'Big Man' } }, { cap: false, played: true, pts: 30, pick: { n: 'Guard' } }] }] } }];
  const A = M.awards({ ids: ['A', 'B', 'C', 'D'], S, T, games: gs, owners, mornings, bingo: { [DAY]: { A: 0, B: 2 } }, props: { [DAY]: { rows: [{ id: 'C', right: 4 }, { id: 'A', right: 1 }] } }, squares: { [DAY]: { D: 3 } } });
  const by = Object.fromEntries(A.map((a) => [a.k, a]));
  assert.equal(by.champ.u, 'A'); assert.equal(by.champ.t, 'Leading the trip');
  assert.equal(by.best.u, 'A'); assert.match(by.best.v, /16 seed, 16 points/);
  assert.equal(by.cinder.u, 'A'); assert.match(by.cinder.v, /12 seed/);
  assert.equal(by.hunter.u, 'A'); assert.match(by.hunter.v, /2 double-digit wins/);
  assert.equal(by.beat.u, 'B'); assert.match(by.beat.v, /lost a 1 seed by 1/);
  assert.equal(by.captain.u, 'C'); assert.equal(by.captain.v, 'Big Man: 48 points, doubled');
  assert.equal(by.bingo.u, 'B');
  assert.equal(by.props.u, 'C');
  assert.equal(by.squares.u, 'D');
  assert.equal(by.jinx, undefined, 'one loss as the better seed is no jinx');
});

test('calls settle from the final: a side by a margin, a total, a custom one by hand', () => {
  const g = { id: 'x', round: 1, a: 'A', b: 'B', final: true, ap: 70, bp: 64, w: 'A' };
  const side = (t, n) => ({ kind: 'side', g: 'x', t, n });
  assert.deepEqual(M.callResult(side('A', 6), [g]), { done: true, w: 'by' }, 'A by 6+: won by 6');
  assert.deepEqual(M.callResult(side('A', 7), [g]), { done: true, w: 'take' });
  assert.deepEqual(M.callResult(side('B', 1), [g]), { done: true, w: 'take' }, 'B wins: no');
  assert.deepEqual(M.callResult({ kind: 'total', g: 'x', ou: 'o', n: 133.5 }, [g]), { done: true, w: 'by' });
  assert.deepEqual(M.callResult({ kind: 'total', g: 'x', ou: 'u', n: 133.5 }, [g]), { done: true, w: 'take' });
  assert.deepEqual(M.callResult({ kind: 'total', g: 'x', ou: 'o', n: 134 }, [g]), { done: true, w: 'push' }, 'a whole-number line can push');
  assert.deepEqual(M.callResult(side('A', 3), [{ ...g, final: false }]), { done: false, w: null });
  assert.deepEqual(M.callResult({ kind: 'custom', text: 'Nick finishes the steak' }, [g]), { done: false, w: null });
  assert.deepEqual(M.callResult({ kind: 'custom', text: 'x', res: { w: 'take' } }, []), { done: true, w: 'take' });
  const nm = (t) => ({ A: 'Duke', B: 'Texas A&M' })[t];
  assert.deepEqual(M.callText(side('A', 5), nm, g), { by: 'Duke by 5+', take: 'Texas A&M, or Duke by 4 or fewer' });
  assert.deepEqual(M.callText(side('B', 1), nm, g), { by: 'Texas A&M wins', take: 'Duke wins' });
  assert.deepEqual(M.callText({ kind: 'total', ou: 'u', n: 140.5 }, nm, g), { by: 'Under 140.5', take: 'Over 140.5' });
});

test('point calls: a point from each taker to the caller, or back; money bets square up in the fewest payments', () => {
  const g1 = { id: 'g1', final: true, a: 'A', b: 'B', ap: 80, bp: 70, w: 'A' }, g2 = { id: 'g2', final: true, a: 'C', b: 'D', ap: 60, bp: 61, w: 'D' };
  const calls = [
    { by: 'n', kind: 'side', g: 'g1', t: 'A', n: 5, stake: 0, takers: [{ u: 'm' }, { u: 'c' }] },   // hits: n +2, m -1, c -1
    { by: 'm', kind: 'side', g: 'g2', t: 'C', n: 1, stake: 0, takers: [{ u: 'd' }] },                // misses: m -1, d +1
    { by: 'c', kind: 'total', g: 'g1', ou: 'o', n: 200.5, stake: 0, takers: [] },                    // nobody took it
    { by: 'd', kind: 'side', g: 'g9', t: 'E', n: 1, stake: 0, takers: [{ u: 'n' }] },                // not played yet
    { by: 'n', kind: 'side', g: 'g1', t: 'A', n: 1, stake: 20, takers: [{ u: 'm' }] },              // n +20, m -20
    { by: 'c', kind: 'side', g: 'g2', t: 'D', n: 1, stake: 50, takers: [{ u: 'm' }] },              // c +50, m -50
    { by: 'd', kind: 'custom', text: 'Steak', stake: 10, takers: [{ u: 'n' }], res: { w: 'take' } }, // n +10, d -10
    { by: 'd', kind: 'side', g: 'g1', t: 'B', n: 1, stake: 5, takers: [{ u: 'c' }], void: true },  // called off
  ];
  const S = M.callsScore(calls, [g1, g2], ['n', 'm', 'c', 'd']);
  assert.deepEqual(S.units, { n: 2, m: -2, c: -1, d: 1 });
  assert.deepEqual(S.rows.map((r) => [r.id, r.units, r.place]), [['n', 2, 1], ['d', 1, 2], ['c', -1, 3], ['m', -2, 4]]);
  assert.equal(S.counted, 2); assert.equal(S.open, 1);
  assert.deepEqual(K.placePts(S.rows, [4, 2, 1, 0]), { n: 4, d: 2, c: 1, m: 0 });
  const L = M.ledger(calls, [g1, g2]);
  assert.deepEqual(L.net, { n: 30, m: -70, c: 50, d: -10 });
  assert.deepEqual(L.settle, [{ from: 'm', to: 'c', amt: 50 }, { from: 'm', to: 'n', amt: 20 }, { from: 'd', to: 'n', amt: 10 }]);
  assert.equal(L.settled, 3);
});

test('the second weekend: the Sweet 16 once the second round is done, a snake draft, seed x round points', () => {
  const r2 = Array.from({ length: 16 }, (_, i) => ({ id: 'r2' + i, round: 2, region: ['E', 'W', 'S', 'M'][i % 4], a: 'T' + i, as: (i % 8) + 1, b: 'U' + i, bs: 16 - (i % 8), final: true, ap: 70, bp: 60, w: 'T' + i }));
  assert.equal(M.sweet16(r2.slice(1)), null, 'fifteen games is not the field');
  assert.equal(M.sweet16(r2.map((g, i) => (i ? g : { ...g, final: false, w: null }))), null, 'a game still on');
  const teams = M.sweet16(r2);
  assert.equal(teams.length, 16);
  assert.deepEqual(teams.slice(0, 2).map((x) => x.s), [1, 1]);
  const order = ['m', 'c', 'd', 'n'];
  let w2 = { order, picks: [] };
  const D0 = M.w2Draft(w2, teams);
  assert.deepEqual([D0.per, D0.total, D0.up, D0.open.length], [4, 16, 'm', 16]);
  w2 = { order, picks: teams.slice(0, 5).map((x, i) => ({ t: x.t, u: M.w2Draft({ order, picks: teams.slice(0, i).map((y, j) => ({ t: y.t, u: null })) }, teams).up })) };
  const D5 = M.w2Draft(w2, teams);
  assert.equal(D5.up, 'd', 'the snake turns back: m c d n n d ...');
  assert.equal(D5.round, 2);
  // the 3-seed wins the Sweet 16 (3 x 2 = 6) and the Elite Eight (3 x 3 = 9); the 1-seed loses its first
  const three = teams.find((x) => x.s === 3), one = teams.find((x) => x.s === 1);
  const picks = [{ t: three.t, u: 'm' }, { t: one.t, u: 'c' }];
  const late = [{ round: 3, final: true, a: three.t, b: 'zz', w: three.t }, { round: 4, final: true, a: three.t, b: 'yy', w: three.t }, { round: 3, final: true, a: one.t, b: 'xx', w: 'xx' }];
  const W = M.w2Score({ order, picks }, teams, late);
  assert.deepEqual(W.rows.map((r) => [r.id, r.pts, r.alive, r.place]), [['m', 15, 1, 1], ['c', 0, 0, 2], ['d', 0, 0, 2], ['n', 0, 0, 2]]);
  assert.equal(W.done, false);
});

test('flights in arrival order, and who lands within an hour of each other', () => {
  const f = { a: { arr: { at: '2027-03-18T10:40', fl: 'AA 12' } }, b: { arr: { at: '2027-03-18T11:25', fl: 'B6 9' } }, c: { arr: { at: '2027-03-18T16:00' } }, d: {} };
  const A = M.arrivals(f, ['d', 'c', 'b', 'a']);
  assert.deepEqual(A.list.map((x) => x.u), ['a', 'b', 'c', 'd']);
  assert.deepEqual(A.rides, [['a', 'b']]);
});

test('a call\'s live chance: a side needs its margin, a total goes by the pace, a settled call is 1 or 0', () => {
  const g = { id: 'g', a: 'A', b: 'B', as: 4, bs: 13, final: false };
  const at = (per, clk, a, b) => ({ st: 'in', per, clk, sc: [a, b] });
  // pregame: A by 1 is the win chance from the spread; A by 10 is less likely, and B's side is the rest
  const win = M.callProb({ kind: 'side', t: 'A', n: 1 }, g, null, 6), by10 = M.callProb({ kind: 'side', t: 'A', n: 10 }, g, null, 6);
  assert.ok(Math.abs(win - M.gameProb(g, null, 6)) < 1e-9, 'a straight win matches the win odds');
  assert.ok(by10 < win && by10 > 0.05);
  assert.ok(Math.abs(M.callProb({ kind: 'side', t: 'B', n: 1 }, g, null, 6) - (1 - win)) < 1e-9);
  assert.equal(M.callProb({ kind: 'side', t: 'A', n: 1 }, g, null, null), null, 'no spread and no tip: no chance to give');
  // up 12 with two minutes left: by 5+ is nearly sure, by 20+ nearly not
  assert.ok(M.callProb({ kind: 'side', t: 'A', n: 5 }, g, at(2, 120, 70, 58), 0) > 0.97);
  assert.ok(M.callProb({ kind: 'side', t: 'A', n: 20 }, g, at(2, 120, 70, 58), 0) < 0.02);
  // a total: 100 points at the half is a 200 pace, so over 140.5 is close to sure, under it close to gone
  const half = at(2, 1200, 52, 48);
  assert.ok(M.callProb({ kind: 'total', ou: 'o', n: 140.5 }, g, half, 0) > 0.95);
  assert.ok(M.callProb({ kind: 'total', ou: 'u', n: 140.5 }, g, half, 0) < 0.05);
  assert.equal(M.callProb({ kind: 'total', ou: 'o', n: 140.5 }, g, null, 0), null, 'no total before the tip');
  // a slow first 10 minutes (30 points) is pulled toward 140: over 120.5 still a real chance, not a lock either way
  const slow = M.callProb({ kind: 'total', ou: 'o', n: 120.5 }, g, at(1, 600, 16, 14), 0);
  assert.ok(slow > 0.3 && slow < 0.9, String(slow));
  // settled: 1 or 0, a push or a custom one has none
  const fin = Object.assign({}, g, { final: true, w: 'A', ap: 70, bp: 60 });
  assert.equal(M.callProb({ kind: 'side', t: 'A', n: 10 }, fin, null, 0), 1);
  assert.equal(M.callProb({ kind: 'side', t: 'A', n: 11 }, fin, null, 0), 0);
  assert.equal(M.callProb({ kind: 'total', ou: 'u', n: 130 }, fin, null, 0), null, 'a push');
  assert.equal(M.callProb({ kind: 'custom', text: 'x' }, g, null, 0), null);
});

test('the trip table counts the weekend\'s point calls as one 4-2-1-0 event', () => {
  assert.deepEqual(K.TRIP.calls, [4, 2, 1, 0]);
  const rows = [{ id: 'a', place: 1 }, { id: 'b', place: 1 }, { id: 'c', place: 3 }, { id: 'd', place: 3 }];
  assert.deepEqual(K.placePts(rows, K.TRIP.calls), { a: 3, b: 3, c: 0.5, d: 0.5 });
});

test('shared costs split to the cent, net with the money bets, and square up in the fewest payments', () => {
  // the house, $2,400 on David, four ways; groceries, $212.47 on Mike, between Mike and Nick (Mike takes the odd cent)
  const list = [{ what: 'House', c: 240000, paid: 'dave', split: ['chris', 'dave', 'mike', 'nick'] },
    { what: 'Groceries', c: 21247, paid: 'mike', split: ['mike', 'nick'] }];
  const X = M.costs(list, []);
  assert.equal(X.total, 261247);
  assert.deepEqual(X.share, { chris: 60000, dave: 60000, mike: 70624, nick: 70623 });
  assert.deepEqual(X.net, { dave: 180000, chris: -60000, mike: -49377, nick: -70623 });
  assert.equal(Object.values(X.net).reduce((a, v) => a + v, 0), 0, 'the costs net to zero');
  // a $20 bet Mike won from Dave, settled at the final
  const games = [{ id: 'g', a: 'A', b: 'B', final: true, w: 'A', ap: 70, bp: 60 }];
  const calls = [{ id: 'k', by: 'mike', kind: 'side', g: 'g', t: 'A', n: 1, stake: 20, takers: [{ u: 'dave' }] }];
  const S = M.squareUp(calls, games, list, []);
  assert.deepEqual(S.net, { mike: -47377, dave: 178000, chris: -60000, nick: -70623 });
  assert.deepEqual(S.settle, [{ from: 'nick', to: 'dave', c: 70623 }, { from: 'chris', to: 'dave', c: 60000 }, { from: 'mike', to: 'dave', c: 47377 }]);
  // Nick pays Dave back in full: he drops out, and the rest stands
  const paid = M.squareUp(calls, games, list, [{ from: 'nick', to: 'dave', c: 70623 }]);
  assert.deepEqual(paid.settle, [{ from: 'chris', to: 'dave', c: 60000 }, { from: 'mike', to: 'dave', c: 47377 }]);
  assert.ok(!('nick' in paid.net), 'square');
  // nothing owed: nothing to settle; a cost with no split or no amount is skipped
  assert.deepEqual(M.squareUp([], [], [{ c: 100, paid: 'a', split: [] }, { c: 0, paid: 'a', split: ['a', 'b'] }], []).settle, []);
  // the bets-only ledger still answers in dollars
  assert.deepEqual(M.ledger(calls, games).settle, [{ from: 'dave', to: 'mike', amt: 20 }]);
});
