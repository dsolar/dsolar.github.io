// Bowl pick'em over a whole bowl season, on the real 2026-27 schedule's shape: node --test tests/pools-bowls-season.test.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const P = require('../fantasy-kit/pools-core.js');

// 36 bowls, 4 first-round games, 4 quarterfinals, 2 semifinals, the title game, one a day from Dec 15
const day = (i) => new Date(Date.UTC(2026, 11, 15 + i, 20)).toISOString();
const ROUNDS = [...Array(36).fill(0), 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 4];
const schedule = (filled) => ROUNDS.map((r, i) => {
  const set = filled === true || (filled === 'r1' && r <= 1);
  return { id: String(1000 + i), round: r, label: `Game ${i}`, kickoff: day(i), a: set ? `A${i}` : null, b: set ? `B${i}` : null, final: false, status: 'STATUS_SCHEDULED' };
});
const members = [{ id: 'me', name: 'David', me: true }, { id: 'f1', name: 'Tom' }, { id: 'f2', name: 'Nick' }];
const sheet = (user, games, pickA, prob) => {
  const picks = {};
  games.forEach((g) => { if (g.a) picks[g.id] = { team: pickA(g) ? g.a : g.b }; });
  const ranked = P.autoRank(games, picks, prob, Date.parse('2026-12-07T12:00:00Z'));
  return Object.entries(ranked).map(([id, k]) => ({ user, slot: 'g' + id, team: k.team || null, pts: k.pts }));
};

test('selection day: placeholders become real games, the auto-numbering saves the top numbers for the late playoff rounds', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const games = P.bowlGames(schedule('r1'), now);
  assert.equal(games.length, 47, 'later playoff rounds stay in while their teams are unknown');
  const picks = {};
  games.forEach((g) => { if (g.a) picks[g.id] = { team: g.a }; });
  const r = P.autoRank(games, picks, () => 0.6, now);
  const byRound = (rd) => games.filter((g) => g.round === rd).map((g) => r[g.id].pts);
  assert.deepEqual(byRound(4), [47]);
  assert.deepEqual(byRound(3).sort((a, b) => b - a), [46, 45]);
  assert.ok(Math.min(...byRound(2)) > Math.max(...byRound(0), ...byRound(1)));
  const nums = Object.values(r).map((k) => k.pts).sort((a, b) => a - b);
  assert.deepEqual(nums, Array.from({ length: 47 }, (_, i) => i + 1));
  assert.ok(P.bowlsCheck(r, games.length).ok);
});

test('a canceled bowl or a placeholder ESPN replaced drops out, so it holds no number and the pool can still finish', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const games = schedule('r1');
  games[3].a = games[3].b = null;          // ESPN swapped this placeholder for a new game id
  games[5].status = 'STATUS_CANCELED';
  assert.equal(P.bowlGames(games, now).length, 45);
  // before selection day the blanks are all still expected
  assert.equal(P.bowlGames(schedule(false), Date.parse('2026-12-02T12:00:00Z')).length, 47);
  // a playoff game that kicks off with no teams on it is gone too
  const late = schedule(true); late[46].a = null;
  assert.equal(P.bowlGames(late, Date.parse('2027-02-01T00:00:00Z')).length, 46);
});

test('a full season: right picks score their numbers, ties go to right picks then the title-game total, and the pool finishes', () => {
  let games = schedule(true);
  const prob = (g, t) => (t === g.a ? 0.6 : 0.4);
  const picks = [
    ...sheet('me', games, () => true, prob),                                  // takes every A team
    ...sheet('f1', games, (g) => Number(g.id) % 2 === 0, prob),               // A on even games
    ...sheet('f2', games, () => false, prob),                                 // every B team
    { user: 'me', slot: 'tb', team: '55' }, { user: 'f1', slot: 'tb', team: '48' }, { user: 'f2', slot: 'tb', team: '70' },
  ];
  // halfway: friends' picks on games still to come stay hidden, so their max is only an upper bound
  const mid = Date.parse(day(20)) + 3600e3;
  games = games.map((g, i) => (i < 20 ? { ...g, final: true, w: g.a, ap: 24, bp: 17 } : g));
  let B = P.bowls({ games, members, picks }, mid);
  assert.equal(B.done, false);
  assert.equal(B.rows.find((r) => r.id === 'me').right, 20);
  assert.equal(B.rows.find((r) => r.id === 'f2').points, 0);
  assert.ok(B.rows.find((r) => r.id === 'f1').hidden);
  // the rest: A teams win everything, title game 31-20 (51 total)
  games = games.map((g) => ({ ...g, final: true, w: g.a, ap: g.round === 4 ? 31 : 24, bp: g.round === 4 ? 20 : 17 }));
  B = P.bowls({ games, members, picks }, Date.parse('2027-01-27T00:00:00Z'));
  assert.equal(B.done, true);
  assert.equal(B.total, 51);
  assert.equal(B.rows[0].id, 'me');
  assert.equal(B.rows[0].points, 47 * 48 / 2);
  assert.deepEqual(B.winners, ['me']);
  assert.equal(B.rows.find((r) => r.id === 'f2').place, 3);
});

test('a tie on points and right picks goes to the closest title-game total guess', () => {
  const games = schedule(true).slice(44).map((g, i) => ({ ...g, final: true, w: i === 0 ? g.a : g.b, ap: 30, bp: 21 }));
  const picks = [
    { user: 'me', slot: 'g' + games[0].id, team: games[0].a, pts: 3 }, { user: 'me', slot: 'tb', team: '60' },
    { user: 'f1', slot: 'g' + games[0].id, team: games[0].a, pts: 3 }, { user: 'f1', slot: 'tb', team: '50' },
  ];
  const B = P.bowls({ games, members: members.slice(0, 2), picks }, Date.parse('2027-01-27T00:00:00Z'));
  assert.equal(B.rows[0].id, 'f1');
  assert.deepEqual(B.winners, ['f1']);
});
