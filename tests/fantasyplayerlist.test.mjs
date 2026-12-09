import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const S = require('../fantasy-kit/sports.js');
const data = JSON.parse(readFileSync(new URL('../fantasy-kit/data/nfl.json', import.meta.url), 'utf8'));
const byName = (n) => data.players.find((p) => p.n === n);

test('player list: names match one a line, or out of a pasted Yahoo players page', () => {
  const pasted = [
    'Patrick Mahomes',
    'C.J. StroudVideo ForecastPlayer Note',
    'Hou - QB',
    ' Kenneth Walker III KC RB',
    'Marvin Harrison Jr.',
    'Nobody Real Guy',
  ].join('\n');
  const r = S.matchNames(data.players, pasted);
  const names = r.found.map((f) => f.n);
  for (const n of ['Patrick Mahomes', 'C.J. Stroud', 'Kenneth Walker III', 'Marvin Harrison Jr.']) if (byName(n)) assert.ok(names.includes(n), n);
  assert.deepEqual(r.missed, ['Nobody Real Guy']);
  assert.equal(new Set(r.ids).size, r.ids.length);
});

test('player list: "only" keeps the list, "out" drops it, and a rostered player always stays', () => {
  const a = data.players[0], b = data.players[1], c = data.players[2];
  const only = { settings: { players: { mode: 'only', ids: [a.id] } }, rosters: [[c.id], []] };
  assert.equal(S.inPool(only, a), true);
  assert.equal(S.inPool(only, b), false);
  assert.equal(S.inPool(only, c), true, 'on a roster');
  const out = { season: { players: { mode: 'out', ids: [a.id] } } };
  assert.equal(S.inPool(out, a), false);
  assert.equal(S.inPool(out, b), true);
  assert.equal(S.inPool({ settings: { players: { mode: 'out', ids: [] } } }, a), true, 'an empty list is no list');
  assert.match(S.listLabel(out), /All but 1 player/);
});

test('player list: works with a conference-only pool', () => {
  const afc = S.POOL_SETS.nfl.AFC, inAfc = data.players.find((p) => afc.includes(p.t)), inNfc = data.players.find((p) => p.t && !afc.includes(p.t));
  const doc = { sport: 'nfl', settings: { poolOnly: 'AFC', players: { mode: 'out', ids: [inAfc.id] } }, rosters: [[]] };
  assert.equal(S.inPool(doc, inAfc), false);
  assert.equal(S.inPool(doc, inNfc), false);
});

test('player pool: positions with no starting spot (K, DEF here) can\'t be drafted, unless already rostered', () => {
  const k = data.players.find((p) => (p.pos || []).includes('K')), qb = data.players.find((p) => (p.pos || []).includes('QB'));
  const lineup = ['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'FLEX', 'SFLEX'];
  assert.equal(S.inPool({ sport: 'nfl', lineup }, k), false);
  assert.equal(S.inPool({ sport: 'nfl', lineup }, qb), true);
  assert.equal(S.inPool({ sport: 'nfl', lineup: lineup.concat('K') }, k), true);
  assert.equal(S.inPool({ sport: 'nfl', settings: { lineup }, rosters: [[k.id]] }, k), true, 'on a roster');
});
