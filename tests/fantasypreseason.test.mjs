// A league drafted just before its real season (baseball in March, football in August) starts while the weeks file
// still holds last season. It's scored on real games anyway (fantasy-kit/season.js begin); one drafted in the
// offseason stays simulated. And sports.js seasonStart: when the next season begins.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const S = require('../fantasy-kit/sports.js'), V = require('../fantasy-kit/value.js'), F = require('../fantasy-kit/draft.js'), Z = require('../fantasy-kit/season.js');
const DAY = 864e5;
function drafted(key, at) {
  const data = JSON.parse(readFileSync(new URL(`../fantasy-kit/data/${key}.json`, import.meta.url), 'utf8'));
  const sport = S.attach(Object.assign({}, S[key]), data), players = data.players.map((p) => ({ ...p }));
  V.evaluate(sport, players, { teams: 8 });
  const D = F.create({ sport, teams: 8, seed: 3, now: at, botDelay: 0 });
  D.season = { format: 'h2h', weeks: 10, playoffTeams: 4 };
  F.start(D, at); F.tick(D, F.context(D, players, sport), at + 1);
  assert.equal(D.phase, 'done');
  return { D, sport };
}
// last season's weeks file: its last week ended months ago
const oldWeeks = (end) => ({ season: '2026', weeks: { a: { start: '2026-09-21', end, lines: {} } } });

test('drafted the week before Opening Day: real games, though the weeks file is still last season', () => {
  const at = Date.UTC(2027, 2, 24, 0, 0), { D, sport } = drafted('mlb', at);
  const L = Z.begin(D, sport, { now: at, real: oldWeeks('2026-09-27') });
  assert.ok(S.seasonOn('mlb', new Date(L.start)), 'its first week is inside the real season');
  assert.equal(L.settings.real, true);
});

test('drafted in the offseason: simulated, as before', () => {
  const at = Date.UTC(2026, 11, 1, 0, 0), { D, sport } = drafted('mlb', at);
  const L = Z.begin(D, sport, { now: at, real: oldWeeks('2026-09-27') });
  assert.ok(!S.seasonOn('mlb', new Date(L.start)));
  assert.ok(!L.settings.real);
});

test('football drafted the weekend before week 1 plays the real season', () => {
  const at = Date.UTC(2027, 8, 5, 0, 0), { D, sport } = drafted('nfl', at);
  const L = Z.begin(D, sport, { now: at, real: oldWeeks('2027-01-05') });
  assert.equal(L.settings.real, true);
  assert.equal(new Date(L.start).getUTCDay(), 2, 'a football week starts on Tuesday');
});

test("seasonStart: the next season, next year's while one is on", () => {
  assert.equal(new Date(S.seasonStart('mlb', Date.UTC(2026, 10, 30))).toISOString().slice(0, 10), '2027-03-25');
  assert.equal(new Date(S.seasonStart('nfl', Date.UTC(2026, 10, 30))).toISOString().slice(0, 10), '2027-09-01');
  assert.equal(new Date(S.seasonStart('nba', Date.UTC(2026, 10, 30))).toISOString().slice(0, 10), '2027-10-20');
  assert.equal(new Date(S.seasonStart('nba', Date.UTC(2026, 8, 1))).toISOString().slice(0, 10), '2026-10-20');
  assert.equal(S.seasonStart('xyz', Date.now()), null);
});
