// The close-game alerts' rules (supabase/functions/mm-close/close.mjs): node --test tests/mmclose.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseBoard, closeOf, clock, message, wanted } from '../supabase/functions/mm-close/close.mjs';

// ESPN's scoreboard, the fields the function reads
const ev = (id, per, clk, state, a, as, b, bs) => ({ id, competitions: [{ status: { period: per, clock: clk, type: { state } },
  competitors: [{ id: a.id, score: String(as), team: { id: a.id, shortDisplayName: a.n, abbreviation: a.ab } }, { id: b.id, score: String(bs), team: { id: b.id, shortDisplayName: b.n, abbreviation: b.ab } }] }] });
const DUKE = { id: '150', n: 'Duke', ab: 'DUKE' }, TAMU = { id: '245', n: 'Texas A&M', ab: 'TA&M' }, GCU = { id: '2253', n: 'Grand Canyon', ab: 'GCU' }, MISS = { id: '145', n: 'Ole Miss', ab: 'MISS' };
const SB = { events: [
  ev('401', 2, 131, 'in', DUKE, 64, TAMU, 63),   // close and late
  ev('402', 2, 798, 'in', GCU, 45, MISS, 50),    // second half, not late
  ev('403', 3, 250, 'in', { id: '1', n: 'One' }, 80, { id: '2', n: 'Two' }, 74),   // overtime, any margin
  ev('404', 2, 0, 'post', { id: '3', n: 'Three' }, 70, { id: '4', n: 'Four' }, 69),  // over
] };

test('the scoreboard reads into games with each team\'s score and short name', () => {
  const B = parseBoard(SB);
  assert.deepEqual(Object.keys(B), ['401', '402', '403', '404']);
  assert.deepEqual(B['401'], { st: 'in', per: 2, clk: 131, sc: { 150: 64, 245: 63 }, nm: { 150: 'Duke', 245: 'Texas A&M' } });
  assert.deepEqual(parseBoard(null), {});
});

test('close is within 5 in the last four minutes, or overtime, and only while it\'s on', () => {
  const B = parseBoard(SB);
  assert.equal(closeOf({ a: '150', b: '245' }, B['401']), true);
  assert.equal(closeOf({ a: '2253', b: '145' }, B['402']), false);
  assert.equal(closeOf({ a: '1', b: '2' }, B['403']), true);
  assert.equal(closeOf({ a: '3', b: '4' }, B['404']), false);
  assert.equal(closeOf({ a: '150', b: '999' }, B['401']), false, 'a team the game doesn\'t have');
  assert.equal(clock(B['401']), '2nd 2:11');
  assert.equal(clock(B['403']), 'OT 4:10');
});

test('the push names the score, the clock, whose teams they are and the pool, and links to it', () => {
  const B = parseBoard(SB);
  const m = message({ id: '401', a: '150', b: '245' }, B['401'], { pool: 'TRIP27', name: 'Vegas 2027', owners: { 150: 'David Solar', 245: 'Mike Reilly' } });
  assert.deepEqual(m, { title: 'Close: Duke 64, Texas A&M 63', body: '2nd 2:11. David vs Mike. Vegas 2027.', url: 'https://davidsolar.dev/pools/seed-line-draft/?p=TRIP27', tag: 'TRIP27:close:401' });
  const one = message({ id: '401', a: '150', b: '245' }, B['401'], { pool: 'X', name: 'Trip', owners: { 245: 'Mike Reilly' } });
  assert.equal(one.body, '2nd 2:11. Mike\'s team. Trip.');
});

test('each pool gets each close game once', () => {
  const B = parseBoard(SB);
  const games = [{ id: '401', a: '150', b: '245' }, { id: '402', a: '2253', b: '145' }, { id: '403', a: '1', b: '2' }];
  const pools = [{ pool: 'A', sent: [] }, { pool: 'B', sent: ['401'] }];
  assert.deepEqual(wanted(games, B, pools), [{ pool: 'A', game: '401' }, { pool: 'A', game: '403' }, { pool: 'B', game: '403' }]);
  assert.deepEqual(wanted(games, {}, pools), [], 'no scoreboard, nothing');
});
