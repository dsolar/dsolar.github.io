// Rental leagues (the price sets how long a player stays): node --test tests/fantasyrental.test.mjs
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const S = require('../fantasy-kit/sports.js');
const V = require('../fantasy-kit/value.js');
const F = require('../fantasy-kit/draft.js');
const G = require('../fantasy-kit/league.js');
const Z = require('../fantasy-kit/season.js');
const WEEK = 7 * 864e5, DAY = 864e5;

const data = JSON.parse(readFileSync(new URL('../fantasy-kit/data/nfl.json', import.meta.url), 'utf8'));
function world(n, budget) {
  const sport = S.attach(Object.assign({}, S.nfl), data);
  const have = new Set(data.players.flatMap((p) => p.pos));
  const lineup = sport.lineup.filter((s) => sport.slots[s] === '*' || sport.slots[s].some((x) => have.has(x)));
  const players = data.players.map((p) => ({ ...p }));
  V.evaluate(sport, players, { teams: n, lineup, scoring: 'half', budget });
  return { sport, lineup, players };
}
function runDraft(D, players, sport, t) {
  F.start(D, t);
  const ctx = F.context(D, players, sport);
  for (let i = 0; i < 80000 && D.phase === 'live'; i++) { t += 3000; F.tick(D, ctx, t); }
  assert.equal(D.phase, 'done');
  return t;
}
// the table the mechanics tests are written against (the first Softer table), so retuning a preset doesn't move them
const TABLE = { tiers: [{ at: 150, starts: 5, weeks: 7, round: 2 }, { at: 75, starts: 8, weeks: 10, round: 5 }, { at: 25, starts: 10, weeks: 12, round: 9 }], rebid: false, scale: true, playoffs: 'run' };
const table = (o = {}) => F.rentalRules(Object.assign(JSON.parse(JSON.stringify(TABLE)), o));
// a 10-team rental league, drafted by bots: an auction out of one season budget, or a snake
function league({ type = 'auction', budget = 1000, preset = null, rental, season = {}, seed = 5 } = {}) {
  const n = 10, W = world(n, budget);
  const T0 = Date.UTC(2026, 8, 1);
  const D = F.create({ sport: W.sport, type, teams: n, seed, now: T0, lineup: W.lineup, scoring: 'half', botDelay: 0, budget, bidClock: 5, nomClock: 5 });
  D.season = Object.assign({ format: 'h2h', weeks: 10, playoffTeams: 4, faab: 100, rental: rental || (preset ? F.rentalPreset(preset, budget) : table()) }, season);
  const t = runDraft(D, W.players, W.sport, T0);
  const L = Z.begin(D, W.sport, { now: t });
  return { D, L, ctx: G.context(L, W.players, W.sport), t, ...W };
}
// the end of week w, with these lineups saved first (team -> pids in slot order)
function closeWeek(L, ctx, lineups) {
  const w = L.week;
  L.lineups[w] = L.lineups[w] || {};
  for (const [t, ids] of Object.entries(lineups || {})) L.lineups[w][t] = ids;
  G.finishWeek(L, ctx, G.weekStart(L, w + 1));
}
// a team's lineup with this player in it, or out of it
function lineupWith(L, ctx, team, pid, on) {
  const cur = G.lineupFor(L, ctx, team, L.week).slice();
  const i = cur.indexOf(pid);
  if (on && i < 0) { const k = L.settings.lineup.findIndex((sl) => S.fits(ctx.sport, ctx.byId[pid], sl)); cur[k] = pid; }
  if (!on && i >= 0) cur[i] = null;
  return cur;
}

test('the deal table: prices and rounds map to tiers, and a messy table is cleaned up', () => {
  // the Softer preset (retuned on tools/rental_sim.mjs): 12% of the budget for 7 starts, 6% for 10, and anything over 1%
  // for 12 starts in 15 weeks, so only the cheapest buys are all season; deals get shorter late by default
  assert.deepEqual(F.rentalPreset('softer', 1000).tiers.map((t) => [t.at, t.starts, t.weeks, t.round]), [[120, 7, 10, 2], [60, 10, 13, 5], [10, 12, 15, 10]]);
  assert.deepEqual(F.rentalPreset('softer', 200).tiers.map((t) => t.at), [24, 12, 2]);
  assert.equal(F.rentalPreset('softer', 200).shrink, true);
  const R = table();
  assert.deepEqual(R.tiers.map((t) => t.at), [150, 75, 25]);
  assert.equal(F.rentalLabel(F.rentalTerms(R, { price: 150 })), '5 starts in 7 weeks');
  assert.equal(F.rentalLabel(F.rentalTerms(R, { price: 149 })), '8 starts in 10 weeks');
  assert.equal(F.rentalLabel(F.rentalTerms(R, { price: 25 })), '10 starts in 12 weeks');
  assert.equal(F.rentalTerms(R, { price: 24 }), null, 'under the lowest line: all season');
  assert.equal(F.rentalTerms(R, { round: 2 }).starts, 5);
  assert.equal(F.rentalTerms(R, { round: 3 }).starts, 8);
  assert.equal(F.rentalTerms(R, { round: 10 }), null);
  assert.deepEqual(F.rentalNext(R, 140), { at: 150, tier: R.tiers[0] });
  // scaled to the budget: a $200 league's lines
  const c = F.rentalRules({ tiers: [{ at: '40', starts: 6, weeks: 3, round: 4 }, { at: 90, starts: 3, weeks: 0, round: 5 }, { at: 40, starts: 9 }] });
  assert.deepEqual(c.tiers, [{ at: 90, starts: 3, weeks: 0, round: 5 }, { at: 40, starts: 6, weeks: 6, round: 5 }]);
  assert.equal(c.preset, 'custom');
  assert.equal(F.rentalRules({ tiers: [] }), null);
});

test('an auction rental: every deal comes from its price, and the leftover budget is the FAAB', () => {
  const { D, L } = league();
  assert.ok(L.settings.rental, 'the rules carry into the league');
  assert.equal(L.settings.faab, 1000);
  assert.equal(L.settings.waivers, 'faab');
  for (const t of L.teams) assert.equal(t.faab, D.teams[t.id].budget, 'FAAB is what the draft left');
  assert.ok(L.teams.some((t) => t.faab > 0));
  let rentals = 0, season = 0;
  for (const s of D.sales) {
    const tier = F.rentalTerms(L.settings.rental, { price: s.price }), ls = G.leaseOf(L, s.pid);
    if (!tier) { assert.equal(ls, null, `${s.price}: all season`); season++; continue; }
    rentals++;
    assert.equal(ls.starts, tier.starts);
    assert.equal(ls.until, tier.weeks ? tier.weeks : null);
    assert.equal(ls.price, s.price);
    assert.equal(ls.used, 0);
  }
  assert.ok(rentals > 10 && season > 10, `both kinds: ${rentals} rentals, ${season} all season`);
});

test('a snake rental: the round sets the deal, and FAAB is its own budget', () => {
  const { D, L } = league({ type: 'snake' });
  assert.equal(L.teams[0].faab, 100);
  const n = D.teams.length;
  D.board.forEach((pk, k) => {
    if (!pk || !pk.pid) return;
    const round = Math.floor(k / n) + 1, ls = G.leaseOf(L, pk.pid);
    if (round <= 2) assert.equal(ls.starts, 5);
    else if (round <= 5) assert.equal(ls.starts, 8);
    else if (round <= 9) assert.equal(ls.starts, 10);
    else assert.equal(ls, null);
  });
});

test('starts count only from the starting lineup, and a deal with no starts left goes back on waivers', () => {
  const { L, ctx } = league();
  // a 5-start deal on team 0's roster
  const pid = Object.keys(L.leases).find((id) => L.leases[id].starts === 5 && L.rosters[0].includes(id)) || Object.keys(L.leases).find((id) => L.leases[id].starts === 5);
  const team = L.rosters.findIndex((r) => r.includes(pid));
  // sit him week 1: no start used
  closeWeek(L, ctx, { [team]: lineupWith(L, ctx, team, pid, false) });
  assert.equal(L.leases[pid].used, 0);
  // start him four weeks
  for (let i = 0; i < 4; i++) closeWeek(L, ctx, { [team]: lineupWith(L, ctx, team, pid, true) });
  assert.equal(L.leases[pid].used, 4);
  assert.deepEqual(G.leaseLeft(L, pid), { starts: 1, weeks: 2, last: 7, toEnd: false, used: 4, of: 5 });
  // the fifth start ends it
  closeWeek(L, ctx, { [team]: lineupWith(L, ctx, team, pid, true) });
  assert.equal(G.leaseOf(L, pid), null);
  assert.ok(!L.rosters[team].includes(pid), 'off the roster');
  assert.ok(G.onWaivers(L, pid, G.weekStart(L, L.week)), 'on waivers');
  const tx = L.tx.find((x) => x.type === 'lease' && x.drops[0] === pid);
  assert.ok(tx && tx.why === 'starts' && /all 5 starts used/.test(tx.text));
});

test('the clock: a deal ends after its weeks even with starts left, and the unused ones are noted', () => {
  const { L, ctx } = league();
  const pid = Object.keys(L.leases).find((id) => L.leases[id].starts === 5);
  const team = L.rosters.findIndex((r) => r.includes(pid));
  for (let w = 1; w <= 6; w++) {
    closeWeek(L, ctx, { [team]: lineupWith(L, ctx, team, pid, w <= 2) });
    assert.ok(G.leaseOf(L, pid), `still his after week ${w}`);
  }
  closeWeek(L, ctx, { [team]: lineupWith(L, ctx, team, pid, false) });
  assert.equal(G.leaseOf(L, pid), null, 'gone after week 7');
  const tx = L.tx.find((x) => x.type === 'lease' && x.drops[0] === pid);
  assert.equal(tx.why, 'clock');
  assert.match(tx.text, /3 starts unused/);
});

test('back on the market: no rebid for the old team, no free pickup, and the new price sets the new deal', () => {
  const { L, ctx } = league();
  const pid = Object.keys(L.leases).find((id) => L.leases[id].starts === 5);
  const old = L.rosters.findIndex((r) => r.includes(pid));
  for (let i = 0; i < 5; i++) closeWeek(L, ctx, { [old]: lineupWith(L, ctx, old, pid, true) });
  assert.equal(G.leaseOf(L, pid), null);
  const now = G.weekStart(L, L.week) + 3600e3, other = (old + 1) % 10;
  const room = (t) => L.rosters[t].find((id) => !G.leaseOf(L, id) && !L.settings.lineup.length) || G.lineupFor(L, ctx, t, L.week).length && L.rosters[t].filter((id) => !G.lineupFor(L, ctx, t, L.week).includes(id))[0];
  L.teams[old].faab = L.teams[other].faab = 500;
  // the old team can't claim him back in the run right after
  const back = G.claim(L, ctx, old, pid, room(old), 200, now);
  assert.equal(back.ok, false); assert.match(back.why, /just ended/);
  // nobody can pick him up for free, then or later
  const free = G.addDrop(L, ctx, other, pid, room(other), G.clearAt(L, pid) + DAY);
  assert.equal(free.ok, false); assert.match(free.why, /claim of at least \$1/);
  assert.equal(G.claim(L, ctx, other, pid, room(other), 0, now).ok, false);
  assert.ok(G.needsClaim(L, pid, G.clearAt(L, pid) + DAY));
  // another team's $80 claim wins him: an 8-start deal from this week
  const ok = G.claim(L, ctx, other, pid, room(other), 80, now);
  assert.ok(ok.ok, ok.why);
  G.runDue(L, ctx, G.clearAt(L, pid));
  assert.ok(L.rosters[other].includes(pid));
  const ls = G.leaseOf(L, pid);
  assert.equal(ls.starts, 8); assert.equal(ls.price, 80); assert.equal(ls.how, 'waiver');
  assert.equal(ls.from, L.week); assert.equal(ls.until, L.week + 9);
  // the clock stops at the season's end
  assert.equal(G.leaseLeft(L, pid).last, Math.min(L.week + 9, G.totalWeeks(L)));
  assert.equal(L.teams[other].faab, 420);
});

test('rebid on: the old team may claim him straight back', () => {
  const R = table({ rebid: true });
  const { L, ctx } = league({ rental: R });
  const pid = Object.keys(L.leases).find((id) => L.leases[id].starts === 5);
  const old = L.rosters.findIndex((r) => r.includes(pid));
  for (let i = 0; i < 5; i++) closeWeek(L, ctx, { [old]: lineupWith(L, ctx, old, pid, true) });
  L.teams[old].faab = 300;
  const bench = L.rosters[old].filter((id) => !G.lineupFor(L, ctx, old, L.week).includes(id))[0];
  assert.ok(G.claim(L, ctx, old, pid, bench, 30, G.weekStart(L, L.week) + 3600e3).ok);
});

test('a drop ends the deal and a trade carries it', () => {
  const { L, ctx } = league();
  const [a, b] = Object.keys(L.leases).filter((id) => L.rosters[0].includes(id) || L.rosters[1].includes(id));
  const ta = L.rosters.findIndex((r) => r.includes(a));
  const now = G.weekStart(L, 1) + 3600e3;
  G.addDrop(L, ctx, ta, null, a, now);
  assert.equal(G.leaseOf(L, a), null);
  assert.ok(L.leased[a], 'marked as back from a rental');
  // a trade: the deal stays with the player
  const tb = L.rosters.findIndex((r) => r.includes(b)), other = tb === 0 ? 2 : 0;
  const before = JSON.stringify(G.leaseOf(L, b));
  const give = L.rosters[other].find((id) => ctx.byId[id] && ctx.byId[id].pos[0] === ctx.byId[b].pos[0]);
  const t = G.propose(L, ctx, tb, other, [b], [give], now);
  assert.ok(t.ok, t.why);
  const r = G.respond(L, ctx, t.trade.id, true, now + 3600e3);
  if (L.trades.find((x) => x.id === t.trade.id).status !== 'done') G.execute(L, ctx, L.trades.find((x) => x.id === t.trade.id), now + 2 * 3600e3);
  assert.ok(L.rosters[other].includes(b), 'traded');
  assert.equal(JSON.stringify(G.leaseOf(L, b)), before);
});

test('rental rules leave leagues they don\'t fit: best ball, keepers, a guillotine', () => {
  for (const season of [{ bestBall: true }, { keepers: 2 }, { format: 'guillotine' }]) {
    const { L } = league({ type: 'snake', season });
    assert.equal(L.settings.rental, undefined, JSON.stringify(season));
    assert.equal(L.leases, undefined);
  }
});

test('auction bots stop short of a line that isn\'t worth crossing', () => {
  const R = table();
  // worth $300 for a full season: 8 starts of him are worth more than $149, 5 starts less than $150, so it stops at $149
  assert.equal(F.rentalTop(R, 300, 16, 900), 149);
  // worth $100: 10 starts are worth $78, under the $75-and-up tier's 8 starts ($62)
  assert.equal(F.rentalTop(R, 100, 16, 900), 74);
  // worth $1,000: 5 starts of him clears the line
  assert.ok(F.rentalTop(R, 1000, 16, 900) >= 150);
  // and the draft shows it: sales pile up under the top line, not over it
  const { D } = league({ seed: 9 });
  const under = D.sales.filter((s) => s.price >= 140 && s.price < 150).length, over = D.sales.filter((s) => s.price >= 150 && s.price < 160).length;
  assert.ok(under >= over, `${under} just under $150, ${over} just over`);
});

test('a whole season runs with bots: deals end, stars come back, and the books balance', () => {
  const { L, ctx, t } = league({ seed: 11 });
  const spent0 = L.teams.reduce((s, x) => s + x.faab, 0);
  Z.catchUp(L, ctx, L.start + 13 * WEEK);
  assert.ok(L.week > G.totalWeeks(L), 'the season finished');
  const ends = L.tx.filter((x) => x.type === 'lease');
  assert.ok(ends.length >= 10, `${ends.length} deals ended`);
  const won = L.tx.filter((x) => x.type === 'waiver');
  assert.ok(won.length > 0, 'players were claimed');
  for (const x of won) if (x.faab >= 25) assert.ok(G.leaseOf(L, x.adds[0]) || !L.rosters.some((r) => r.includes(x.adds[0])) || L.tx.some((y) => y.type === 'lease' && y.drops[0] === x.adds[0] && y.id > x.id), 'a priced claim made a deal');
  const spent = won.reduce((s, x) => s + (x.faab || 0), 0);
  assert.equal(L.teams.reduce((s, x) => s + x.faab, 0), spent0 - spent, 'FAAB only goes out through claims');
  for (const [pid, ls] of Object.entries(L.leases || {})) {
    assert.ok(ls.used <= ls.starts);
    assert.ok(L.rosters.some((r) => r.includes(pid)), 'every open deal is on a roster');
  }
});

test('bots save a scarce rental\'s starts unless they look beaten without him, and spend them all in the playoffs', () => {
  const { L, ctx } = league({ seed: 13 });
  const wk = L.week;
  let checked = 0;
  for (const t of L.teams) {
    const sit = G.rentalSits(L, ctx, t.id, wk);
    for (const pid of sit) {
      const lf = G.leaseLeft(L, pid, wk);
      assert.ok(lf && lf.starts < (lf.weeks != null ? lf.weeks : G.totalWeeks(L) - wk + 1), 'only a scarce rental sits');
      checked++;
    }
  }
  assert.ok(checked > 0, 'some bot has a start to save in week 1');
  // the bench decision lands in the default lineup
  G.rentalBench(L, ctx, wk);
  for (const [t, sit] of Object.entries(L.rentSit[wk])) for (const pid of sit) assert.ok(!G.lineupFor(L, ctx, +t, wk).includes(pid), 'a saved rental is on the bench');
  // a manager's lineup is his own
  assert.equal(L.rentSit[wk][0] === undefined || L.teams[0].owner == null, true);
  // playoff weeks: nobody sits
  for (const t of L.teams) assert.deepEqual(G.rentalSits(L, ctx, t.id, L.settings.weeks + 1), []);
});

test('over a season, bots keep benching spare rental starts and still field full lineups', () => {
  const { L, ctx } = league({ seed: 17 });
  let sat = 0, holes = 0;
  // simulated weeks: bots decide late in the week, just before it closes; the closed week keeps its lineups
  for (let w = 1; w <= L.settings.weeks; w++) {
    Z.catchUp(L, ctx, G.weekStart(L, w + 1) + 1);
    for (const [t, ids] of Object.entries((L.rentSit && L.rentSit[w]) || {})) {
      // a saved rental sits, unless a roster move later that week means he's needed to fill a slot
      sat += ids.filter((id) => !L.lineups[w][t].includes(id)).length;
      // an empty slot one of the benched rentals could have filled (an empty slot for other reasons, like a bot
      // dropping its last healthy tight end in a claim, isn't the rental bench's doing)
      L.lineups[w][t].forEach((x, i) => { if (!x && ids.some((id) => S.fits(ctx.sport, ctx.byId[id], L.settings.lineup[i]))) holes++; });
    }
  }
  assert.ok(sat > 0, 'bots saved some starts');
  assert.equal(holes, 0, 'never by leaving a slot empty that a benched rental could fill');
});

test('prices fall with the season: the lines shrink after the draft, and a late claim buys the deal its price is worth now', () => {
  const R = table();
  assert.equal(F.rentalAt(R, 1, 16), R, 'draft day: the table as set');
  assert.deepEqual(F.rentalAt(R, 12, 16).tiers.map((t) => t.at), [47, 23, 8]);
  assert.deepEqual(F.rentalAt(R, 16, 16).tiers.map((t) => t.at), [9, 5, 2]);
  assert.equal(F.rentalAt(R, 12, 16).tiers[0].base, 150, 'the draft-day line is kept');
  assert.deepEqual(F.rentalAt(Object.assign({}, R, { scale: false }), 12, 16).tiers.map((t) => t.at), [150, 75, 25], 'off: the lines never move');
  // lines stay a dollar apart however small they get
  const tight = F.rentalAt({ tiers: [{ at: 3, starts: 3, weeks: 5 }, { at: 2, starts: 6, weeks: 8 }], scale: true }, 15, 16).tiers.map((t) => t.at);
  assert.ok(tight.every((x, i) => i === 0 || x < tight[i - 1]) && tight.every((x) => x >= 1), JSON.stringify(tight));
  // in a league: a $50 claim late in the season is a top-tier deal
  const { L, ctx } = league();
  for (let i = 0; i < 8; i++) closeWeek(L, ctx, {});
  const now = G.rentalNow(L);
  assert.ok(now.tiers[0].at < 150, `week ${L.week}: top line $${now.tiers[0].at}`);
  const fa = ctx.free.find((p) => !G.needsClaim(L, p.id, G.weekStart(L, L.week) + 3600e3) && p.pos[0] === 'WR');
  const team = 4, bench = L.rosters[team].filter((id) => !G.lineupFor(L, ctx, team, L.week).includes(id) && !G.leaseOf(L, id))[0];
  L.teams[team].faab = 500;
  const price = now.tiers[0].at;
  assert.ok(G.claim(L, ctx, team, fa.id, bench, price, G.weekStart(L, L.week) + 3600e3).ok);
  G.runDue(L, ctx, G.weekStart(L, L.week) + 3600e3 + 1);
  assert.ok(L.rosters[team].includes(fa.id));
  assert.equal(G.leaseOf(L, fa.id).starts, now.tiers[0].starts, `$${price} in week ${L.week} buys the top tier`);
});

test('deals get shorter (a setting): starts and clocks shrink with the season, off by default', () => {
  assert.equal(table().shrink, false, 'off unless set');
  const R = table({ shrink: true });
  assert.equal(F.rentalAt(R, 1, 16), R, 'draft day: the table as set');
  const late = F.rentalAt(R, 13, 16).tiers;   // a quarter of the season left
  assert.deepEqual(late.map((t) => t.starts), [1, 2, 3]);
  assert.deepEqual(late.map((t) => t.weeks), [2, 3, 3]);
  assert.ok(late.every((t) => t.weeks >= t.starts), 'a clock is never shorter than its starts');
  assert.equal(late[0].baseStarts, 5, 'the draft-day starts are kept');
  assert.deepEqual(late.map((t) => t.at), [38, 19, 6], 'prices still fall');
  const fixed = F.rentalAt(table({ shrink: true, scale: false }), 13, 16).tiers;
  assert.deepEqual(fixed.map((t) => t.at), [150, 75, 25], 'prices can stay put while deals shrink');
  assert.deepEqual(fixed.map((t) => t.starts), [1, 2, 3]);
  assert.deepEqual(F.rentalAt(table(), 13, 16).tiers.map((t) => t.starts), [5, 8, 10], 'off: deals keep their length');
  // in a league: a late top-line claim is a short rental
  const { L, ctx } = league({ rental: table({ shrink: true }) });
  for (let i = 0; i < 8; i++) closeWeek(L, ctx, {});
  const now = G.rentalNow(L), at = G.weekStart(L, L.week) + 3600e3;
  assert.ok(now.tiers[0].starts < 5, `week ${L.week}: top line ${now.tiers[0].starts} starts`);
  const fa = ctx.free.find((p) => !G.needsClaim(L, p.id, at) && p.pos[0] === 'WR');
  const team = 4, bench = L.rosters[team].filter((id) => !G.lineupFor(L, ctx, team, L.week).includes(id) && !G.leaseOf(L, id))[0];
  L.teams[team].faab = 500;
  assert.ok(G.claim(L, ctx, team, fa.id, bench, now.tiers[0].at, at).ok);
  G.runDue(L, ctx, at + 1);
  assert.equal(G.leaseOf(L, fa.id).starts, now.tiers[0].starts);
});

test('playoff clocks: running, a deal can end mid-playoffs; stopped, it lasts until its starts run out', () => {
  for (const playoffs of ['run', 'stop']) {
    const { L, ctx } = league({ rental: table({ playoffs }) });
    // a 10-start, 12-week deal from the draft: its clock (through week 12) outlasts the 10-week regular season either way,
    // so use a fresh 5-start, 7-week deal bought in week 5: its clock ends in week 11, the playoffs' first week
    for (let i = 0; i < 4; i++) closeWeek(L, ctx, {});
    const team = 2, fa = ctx.free.find((p) => !G.needsClaim(L, p.id, G.weekStart(L, L.week) + 3600e3) && p.pos[0] === 'RB');
    const bench = L.rosters[team].filter((id) => !G.lineupFor(L, ctx, team, L.week).includes(id) && !G.leaseOf(L, id))[0];
    L.teams[team].faab = 900;
    const price = G.rentalNow(L).tiers[0].at;
    assert.ok(G.claim(L, ctx, team, fa.id, bench, price, G.weekStart(L, L.week) + 3600e3).ok);
    G.runDue(L, ctx, G.weekStart(L, L.week) + 3600e3 + 1);
    const ls = G.leaseOf(L, fa.id);
    assert.equal(ls.until, L.week + 6);
    // he sits: no starts used, so only the clock can end it
    while (L.week <= G.totalWeeks(L) - 1 && G.leaseOf(L, fa.id)) closeWeek(L, ctx, { [team]: lineupWith(L, ctx, team, fa.id, false) });
    if (playoffs === 'run') assert.equal(G.leaseOf(L, fa.id), null, 'running: the clock ran out in the playoffs');
    else { assert.ok(G.leaseOf(L, fa.id), 'stopped: still his'); assert.ok(G.leaseLeft(L, fa.id).toEnd); }
  }
});

test('bot draft styles for the season simulations: studs buy top-line deals, cheap stays under the lowest line, faab keeps half', () => {
  const n = 10, budget = 200, W = world(n, budget), T0 = Date.UTC(2026, 8, 1);
  const D = F.create({ sport: W.sport, type: 'auction', teams: n, seed: 7, now: T0, lineup: W.lineup, scoring: 'half', botDelay: 0, budget, bidClock: 5, nomClock: 5 });
  D.season = { format: 'h2h', weeks: 14, playoffTeams: 4, faab: 100, rental: F.rentalPreset('softer', budget) };
  D.teams[0].style = 'studs'; D.teams[1].style = 'cheap'; D.teams[2].style = 'faab';
  runDraft(D, W.players, W.sport, T0);
  const R = F.rentalRules(D.season.rental), top = R.tiers[0].at, low = R.tiers[R.tiers.length - 1].at;
  const sales = (t) => D.sales.filter((x) => x.team === t);
  assert.ok(sales(0).filter((x) => x.price >= top).length >= 2, 'studs: stars on top-line deals');
  assert.ok(sales(1).every((x) => x.price < low), 'cheap: everyone all season');
  assert.ok(D.teams[2].budget >= budget * 0.45, `faab: about half kept (${D.teams[2].budget} left)`);
});
