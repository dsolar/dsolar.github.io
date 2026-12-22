// The trade finder against the 2026 deadline: the league's own log, and what the roster feed alone would have made of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { groupDeals, LOG_TEAM } from '../tools/nba_deal_groups.mjs';

const log = JSON.parse(readFileSync(new URL('./fixtures/nba_trade_log_2026_deadline.json', import.meta.url), 'utf8'));
const day = (d) => log.filter((r) => r[0] === d);
// what the twice-daily roster feed saw: each player from his first team that day to his last
const rosterMoves = (rows) => {
  const first = {}, last = {};
  for (const r of rows.filter((x) => x[4])) { if (!first[r[4]]) first[r[4]] = { id: r[4], from: LOG_TEAM[r[3]], date: r[0] }; last[r[4]] = LOG_TEAM[r[2]]; }
  return Object.values(first).map((m) => ({ ...m, to: last[m.id], kind: 'trade' })).filter((m) => m.from !== m.to);
};

test('deadline day 2026: the league log splits 58 rows into the 18 real trades', () => {
  const rows = day('2026-02-05'), moves = rosterMoves(rows);
  const deals = groupDeals({ moves, log: rows });
  assert.equal(deals.filter((d) => d.src === 'log').length, 18);
  assert.equal(deals.filter((d) => d.src === 'roster').length, 0, 'every roster move is explained by the log');
  // the nine-player Anthony Davis trade is three teams; Boston's dumps are each their own deal
  const ad = deals.find((d) => d.moves.some((m) => m.id === 'anthony-davis'));
  assert.deepEqual(ad.teams, ['CHO', 'DAL', 'WAS']);
  assert.equal(ad.moves.length, 9);
  assert.equal(deals.filter((d) => d.teams.includes('BOS')).length, 4);
  // Dalen Terry: Chicago to New York, then New York to New Orleans, two trades
  assert.equal(deals.filter((d) => d.moves.some((m) => m.id === 'dalen-terry')).length, 2);
});

test('deadline day 2026 without the log: the chain is held, not posted as one giant trade', () => {
  const rows = day('2026-02-05'), deals = groupDeals({ moves: rosterMoves(rows), log: [] });
  const big = deals.filter((d) => d.teams.length > 3);
  assert.ok(big.length >= 1 && big.every((d) => d.held), 'a 4+ team chain waits');
});

test('a Boston dump with a pick only the ledger knows: the pick goes with the right trade', () => {
  const rows = day('2026-02-05').filter((r) => r[1] === '2025048' || r[1] === '2025034');   // Tillman to BOS for a CHA pick; Simons for Vucevic
  const changes = [{ id: '2030-2-CHO', from: 'CHO', to: 'BOS', date: '2026-02-06' }, { id: '2027-2-BOS', from: 'BOS', to: 'CHI', date: '2026-02-06' }];
  const deals = groupDeals({ moves: [], log: rows, changes });
  const t = deals.find((d) => d.teams.includes('CHO')), s = deals.find((d) => d.teams.includes('CHI'));
  assert.ok(t.moves.some((m) => m.kind === 'k' && m.id === '2030-2-CHO'));
  assert.ok(s.moves.some((m) => m.kind === 'k' && m.id === '2027-2-BOS'));
  assert.ok(!t.moves.some((m) => m.id === '2027-2-BOS'));
});

test('one-way: a roster move with nothing back is not a trade, a logged one is (cash); a player the hub lost track of drops out', () => {
  assert.equal(groupDeals({ moves: [{ id: 'x-player', from: 'CHO', to: 'BOS', date: '2026-02-05', kind: 'trade' }] }).length, 0);
  assert.equal(groupDeals({ log: [['2026-02-05', '9', 38, 66, 'x-player', '']] }).length, 1);
  const two = [['2026-02-05', '9', 38, 66, 'x-player', ''], ['2026-02-05', '9', 66, 38, 'y-player', ''], ['2026-02-05', '9', 66, 38, 'z-player', '']];
  const d = groupDeals({ log: two, hasPlayer: (id) => id !== 'z-player' });
  assert.equal(d.length, 1);
  assert.deepEqual(d[0].dropped, ['z-player']);
});

test('the rest of last season: every trade from Jan. 9 to Feb. 4 comes out whole', () => {
  const rows = log.filter((r) => r[0] < '2026-02-05');
  const deals = groupDeals({ moves: rosterMoves(rows), log: rows });
  assert.equal(deals.filter((d) => d.src === 'log').length, new Set(rows.map((r) => r[1])).size);
  assert.equal(deals.filter((d) => d.src === 'roster').length, 0);
});
