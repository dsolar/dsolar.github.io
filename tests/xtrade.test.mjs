// Cross-sport trades (fantasy-kit/xtrade.js): each sport's half runs through that league's own trade rules, with drops,
// and a half that went through can be taken back
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const S = require('../fantasy-kit/sports.js'), V = require('../fantasy-kit/value.js'), F = require('../fantasy-kit/draft.js'), G = require('../fantasy-kit/league.js'), X = require('../fantasy-kit/xtrade.js');
const T0 = Date.UTC(2026, 9, 20, 12, 0, 0);

// a drafted league in season, as tests/fantasyleague.test.mjs makes one; the vetoes are on, to show a cross-sport half skips them
function season(key, settings = {}) {
  const data = JSON.parse(readFileSync(new URL(`../fantasy-kit/data/${key}.json`, import.meta.url), 'utf8'));
  const sport = S.attach(Object.assign({}, S[key]), data);
  const have = new Set(data.players.flatMap((p) => p.pos));
  const lineup = sport.lineup.filter((s) => sport.slots[s] === '*' || sport.slots[s].some((x) => have.has(x)));
  const players = data.players.map((p) => ({ ...p }));
  V.evaluate(sport, players, { teams: 10, lineup });
  const D = F.create({ sport, teams: 10, seed: 11, now: T0, lineup, botDelay: 0 });
  const dctx = F.context(D, players, sport);
  F.start(D, T0); F.tick(D, dctx, T0 + 1);
  assert.equal(D.phase, 'done');
  const L = G.create({ sport, draft: D, now: T0, start: T0, settings: Object.assign({ weeks: 10, playoffTeams: 4, tradeReview: 'vote' }, settings) });
  return { id: key, name: key, sport: key, version: 1, L, ctx: G.context(L, players, sport), from: 2, to: 5 };
}
const P = (lg, id) => ({ id, n: lg.ctx.byId[id].n, pos: lg.ctx.byId[id].pos });
const last = (lg, team, k = 1) => lg.L.rosters[team].slice(-k);

test('a full roster needs a drop on the side that takes a player and gives none; with one, the half goes through at once', () => {
  const nba = season('nba'), nfl = season('nfl');
  const a = last(nba, nba.from)[0], b = last(nfl, nfl.to)[0];
  // basketball: the offering manager sends one and gets none, so the other side ends one over
  const legA = { league: 'nba', sport: 'nba', give: [P(nba, a)], get: [] }, legB = { league: 'nfl', sport: 'nfl', give: [], get: [P(nfl, b)] };
  assert.deepEqual(X.need(nba, legA), { from: 0, to: 1 });
  assert.deepEqual(X.need(nfl, legB), { from: 1, to: 0 });
  const no = X.check(nba, legA, T0 + 1000);
  assert.equal(no.ok, false); assert.equal(no.needDrops, 1);
  assert.match(X.check(nfl, legB, T0 + 1000).why, /too many players: add a drop/);
  assert.equal(nba.L.trades.length, 0, 'checking changes nothing');
  // with a drop on each side that needs one
  const dropA = nba.L.rosters[nba.to].find((x) => x !== a), dropB = nfl.L.rosters[nfl.from].find((x) => x !== b);
  legA.dropsTo = [P(nba, dropA)]; legB.dropsFrom = [P(nfl, dropB)];
  assert.equal(X.check(nba, legA, T0 + 1000).ok, true); assert.equal(X.check(nfl, legB, T0 + 1000).ok, true);
  const size = [nba.L.rosters[nba.from].length, nba.L.rosters[nba.to].length];
  const r = X.apply(nba, legA, T0 + 2000, 7, 'Cross-sport trade');
  assert.equal(r.ok, true);
  assert.ok(nba.L.rosters[nba.to].includes(a) && !nba.L.rosters[nba.from].includes(a), 'he changed teams');
  assert.ok(!nba.L.rosters[nba.to].includes(dropA), 'the drop was made');
  assert.deepEqual([nba.L.rosters[nba.from].length, nba.L.rosters[nba.to].length], [size[0] - 1, size[1]]);
  const t = nba.L.trades.find((x) => x.xs === 7);
  assert.equal(t.status, 'accepted', 'no veto window, even in a league that votes on trades');
  assert.equal(nba.ctx.own[a], nba.to, 'the league as loaded is up to date');
  const cut = nba.L.tx.find((x) => x.type === 'drop' && x.trade === t.id);
  assert.ok(cut && cut.team === nba.to && cut.drops[0] === dropA, 'the roster-room cut is in the transaction log');
  assert.equal(X.apply(nfl, legB, T0 + 2000, 7, '').ok, true);
  assert.ok(nfl.L.tx.some((x) => x.type === 'drop' && x.team === nfl.from && x.drops[0] === dropB), 'on the other side too');
  assert.ok(nfl.L.rosters[nfl.from].includes(b) && !nfl.L.rosters[nfl.from].includes(dropB));
});

test('the same trade run twice moves nobody twice, and a half can be taken back', () => {
  const nba = season('nba');
  const a = last(nba, nba.from)[0], b = last(nba, nba.to)[0];
  const leg = { league: 'nba', sport: 'nba', give: [P(nba, a)], get: [P(nba, b)] };
  assert.equal(X.apply(nba, leg, T0 + 1000, 9, '').ok, true);
  const again = X.apply(nba, leg, T0 + 2000, 9, '');
  assert.deepEqual(again, { ok: true, already: true });
  assert.equal(nba.L.trades.filter((x) => x.xs === 9).length, 1);
  assert.equal(X.undo(nba, 9, T0 + 3000).ok, true);
  assert.ok(nba.L.rosters[nba.from].includes(a) && nba.L.rosters[nba.to].includes(b), 'both are back');
  assert.deepEqual(X.undo(nba, 9, T0 + 4000), { ok: true, already: true }, 'nothing left to take back');
});

test("a league's own rules still say no: its deadline, a league with no trades, a player who isn't on that team, Hard Cap", () => {
  const late = season('nfl', { deadline: 1 }); late.L.week = 3;
  const a = last(late, late.from)[0], b = last(late, late.to)[0], leg = (lg, x, y) => ({ league: lg.id, sport: lg.sport, give: [P(lg, x)], get: [P(lg, y)] });
  assert.match(X.check(late, leg(late, a, b), T0).why, /trade deadline was week 1/);
  const off = season('nba', { trades: false });
  assert.match(X.check(off, leg(off, last(off, 2)[0], last(off, 5)[0]), T0).why, /no trades/);
  const nba = season('nba');
  assert.match(X.check(nba, leg(nba, last(nba, 5)[0], last(nba, 2)[0]), T0).why, /isn't on/);
  nba.L.settings.hardCap = { line: 1 };
  assert.match(X.apply(nba, leg(nba, last(nba, 2)[0], last(nba, 5)[0]), T0, 3, '').why, /Hard Cap/);
  assert.equal(nba.L.trades.length, 0, 'a refused half leaves no offer behind');
});

test('the summary reads from the offering side, sport by sport', () => {
  const legs = [{ sport: 'nba', give: [{ n: 'Nikola Jokic' }], get: [] }, { sport: 'nfl', give: [], get: [{ n: 'Josh Allen' }, { n: 'James Cook' }] }];
  assert.equal(X.words(legs, 'Dave', 'Pat'), 'NBA: Dave sends Nikola Jokic. NFL: Pat sends Josh Allen, James Cook');
});

test('a half can carry draft picks and waiver budget where that league trades them, and taking it back returns them', () => {
  const nba = season('nba', { pickTrades: 'always' }), nfl = season('nfl');
  // what each team can add: basketball trades next season's picks, football doesn't; both trade waiver budget
  const mine = X.extras(nba, nba.from), theirs = X.extras(nba, nba.to);
  assert.ok(mine.picks.length > 0 && mine.picks.every((p) => p.id.split(':')[1] === String(nba.from)), 'your own picks, every round');
  assert.match(mine.picks[0].n, /1st-round pick/);
  assert.equal(mine.faab, 100); assert.equal(theirs.faab, 100);
  assert.deepEqual(X.extras(nfl, nfl.from), { picks: [], faab: 100 });
  const a = last(nba, nba.from)[0], b = last(nba, nba.to)[0];
  const legA = { league: 'nba', sport: 'nba', give: [P(nba, a)], get: [P(nba, b)], pickGive: [mine.picks[0]], faabGet: 10 };
  const legB = { league: 'nfl', sport: 'nfl', give: [], get: [], faabGive: 25 };            // football: budget only
  assert.equal(X.size(legA), 4); assert.equal(X.size(legB), 1);
  assert.equal(X.words([legA, legB], 'Dave', 'Pat'), `NBA: Dave sends ${nba.ctx.byId[a].n}, 1st-round pick; Pat sends ${nba.ctx.byId[b].n}, $10 of waiver budget. NFL: Dave sends $25 of waiver budget`);
  assert.equal(X.check(nba, legA, T0 + 1000).ok, true); assert.equal(X.check(nfl, legB, T0 + 1000).ok, true);
  assert.equal(nba.L.teams[nba.from].faab, 100, 'checking changes nothing');
  assert.equal(X.apply(nba, legA, T0 + 2000, 9, '').ok, true);
  assert.equal(X.apply(nfl, legB, T0 + 2000, 9, '').ok, true);
  assert.equal(G.pickOwner(nba.L, mine.picks[0].id), nba.to, 'the pick changed hands');
  assert.deepEqual([nba.L.teams[nba.from].faab, nba.L.teams[nba.to].faab], [110, 90]);
  assert.deepEqual([nfl.L.teams[nfl.from].faab, nfl.L.teams[nfl.to].faab], [75, 125]);
  assert.ok(X.extras(nba, nba.to).picks.some((p) => p.id === mine.picks[0].id && /from /.test(p.n)), 'it shows on the other team now, marked as acquired');
  // taken back: the pick and the money return
  assert.equal(X.undo(nba, 9, T0 + 3000).ok, true);
  assert.equal(G.pickOwner(nba.L, mine.picks[0].id), nba.from);
  assert.deepEqual([nba.L.teams[nba.from].faab, nba.L.teams[nba.to].faab], [100, 100]);
  // what a league says no to
  assert.match(X.check(nfl, { league: 'nfl', give: [], get: [], pickGive: [{ id: `1:${nfl.from}`, n: '1st-round pick' }] }, T0).why, /doesn't trade draft picks/);
  assert.match(X.check(nfl, { league: 'nfl', give: [], get: [], faabGive: 500 }, T0).why, /Not enough FAAB/);
  assert.match(X.check(nba, { league: 'nba', give: [], get: [], pickGive: [theirs.picks[0]] }, T0).why, /doesn't have that pick/);
  const rolling = season('nhl', { waivers: 'rolling' });
  assert.equal(X.extras(rolling, rolling.from).faab, null);
  assert.match(X.check(rolling, { league: 'nhl', give: [], get: [], faabGive: 5 }, T0).why, /no waiver budget to trade/);
  const off = season('mlb', { faabTrades: false });
  assert.equal(X.extras(off, off.from).faab, null);
  assert.match(X.check(off, { league: 'mlb', give: [], get: [], faabGive: 5 }, T0).why, /doesn't trade FAAB/);
});

test('a bot answers by value across sports, with its own drops counted against the deal', () => {
  const nba = season('nba'), nfl = season('nfl');
  const lgs = { nba: Object.assign({}, nba, { from: 2, to: 0 }), nfl: Object.assign({}, nfl, { from: 2, to: 0 }) };
  const byVal = (lg, team) => lg.L.rosters[team].slice().sort((a, b) => G.pValue(lg.ctx, b) - G.pValue(lg.ctx, a));
  // your best basketball player for its least valuable football player
  const good = [{ league: 'nba', sport: 'nba', give: [P(nba, byVal(nba, 2)[0])], get: [] }, { league: 'nfl', sport: 'nfl', give: [], get: [P(nfl, byVal(nfl, 0).slice(-1)[0])] }];
  good[0].dropsTo = X.botDrops(lgs.nba, good[0]).map((id) => P(nba, id));
  assert.equal(good[0].dropsTo.length, 1, 'it drops one to fit him');
  assert.ok(!X.ids(good[0].dropsTo).includes(X.ids(good[0].give)[0]));
  assert.equal(X.botAnswer(lgs, good).accept, true);
  // your least valuable for its best
  const bad = [{ league: 'nba', sport: 'nba', give: [P(nba, byVal(nba, 2).slice(-1)[0])], get: [] }, { league: 'nfl', sport: 'nfl', give: [], get: [P(nfl, byVal(nfl, 0)[0])] }];
  const no = X.botAnswer(lgs, bad);
  assert.equal(no.accept, false); assert.equal(no.why, 'Not even close.');
});

test('a bot offers a star in one sport for one of yours in another, a lesser player back each way, asking 4 to 20% more by value', () => {
  const nba = season('nba'), nfl = season('nfl');
  let seed = 7; const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const o = X.botOffer({ nba, nfl }, rand, T0 + 1000);
  assert.ok(o, 'a deal turns up');
  assert.equal(o.legs.length, 2);
  for (const g of o.legs) { assert.equal(g.give.length, 1); assert.equal(g.get.length, 1, 'one for one in each sport: nobody drops anyone'); }
  assert.ok(o.gets >= o.gives * 1.04 && o.gets <= o.gives * 1.2, `${o.gets} against ${o.gives}`);
  const lg = { nba, nfl };
  for (const g of o.legs) {
    const L = lg[g.league];
    assert.ok(L.L.rosters[L.from].includes(g.give[0].id), 'the bot sends its own player');
    assert.ok(L.L.rosters[L.to].includes(g.get[0].id), 'and asks for one of yours');
    assert.equal(X.check(L, g, T0 + 1000).ok, true);
  }
  assert.match(o.note, /^Looking for (NBA|NFL) help, paying in (NBA|NFL)\.$/);
  assert.equal(nba.L.trades.length + nfl.L.trades.length, 0, 'working it out changes nothing');
  assert.equal(X.botOffer({ nba }, rand, T0), null, 'one sport is no cross-sport deal');
});
