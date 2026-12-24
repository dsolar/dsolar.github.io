/* Fantasy Kit: the draft. No DOM and no network: every page in a draft runs the same rules on the same saved
   document, so they agree on what happened, and a server can run it too.

   Formats: snake, linear (same order every round), 3rr (snake with the third round reversed again), mystery (every
   team gets a random package of picks dealt so the packages add up to the same value) and auction (teams nominate
   in turn; every bid resets the clock; the high bid wins when it runs out). Every format but auction can trade picks
   and drafted players while the draft runs.

   White elephant ("elephant") is a snake where your turn can be a steal: take a player someone already drafted.
   The team you took him from picks again right away (a make-up pick) and can't take him straight back. A player
   freezes after `steals.freeze` steals (2), each team gets `steals.perTeam` steals a draft (3), and steals stop
   for the last `steals.lastRounds` rounds (2). A stolen player scores `steals.tax` (0.8) for the season, and the
   player a robbed team takes with its make-up pick scores `steals.golden` (1.15): stealing a star costs something,
   and being robbed hurts less. tags(D) lists them; the league carries them as L.pmult (points scoring only).

   The draft is a plain JSON object (create()). Functions take (D, ctx, ...) where ctx = context(D, players, sport,
   hooks) holds the evaluated player pool (FK.value.evaluate first). Hooks let a league add its own rules:
     hooks.check(D, team, p, ctx)  -> { ok, why }  extra legality (a salary cap, a keeper rule)
     hooks.worth(D, team, p, w, ctx) -> number     how much a bot or autopick likes a player (w is the default)
   Clocks: a clock per pick (clock: seconds), or a time bank (bank: { perRound, floor }): each team gets one clock for
   the whole draft, all of it up front: perRound seconds times the rounds. Once it's gone every pick gets `floor` seconds. What's left at
   the end becomes FAAB in the league (bankShare). Bots don't really wait, so they're charged a made-up think time.

   Every change takes `now` (ms) so a replay of the same calls gives the same draft. */
(function (root, factory) {
  const m = factory(root.FK ? root.FK.sports : typeof require !== "undefined" ? require("./sports.js") : null);
  if (typeof module !== "undefined" && module.exports) module.exports = m;
  else (root.FK = root.FK || {}).draft = m;
})(this, function (S) {
  "use strict";

  const sum = (a) => a.reduce((s, x) => s + x, 0);
  function rng(seed) {                         // mulberry32
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function hash01(str) { let h = 2166136261; for (const c of String(str)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return ((h >>> 0) % 100000) / 100000; }

  const FORMATS = { snake: "Snake", linear: "Linear", "3rr": "Third-round reversal", mystery: "Mystery packages", elephant: "White elephant", pack: "Pack draft", auction: "Auction", dutch: "Dutch auction" };
  const REVEALS = { start: "When the draft starts", own: "Yours at the start, the rest as they come up", now: "Right away" };
  const NAMES = [
    ["Night Shift", "NS"], ["Bench Mob", "BM"], ["Waiver Wire", "WW"], ["Late Scratch", "LS"], ["Deep Sleepers", "DS"], ["Box Score", "BX"],
    ["Hot Corner", "HC"], ["Full Count", "FC"], ["Red Zone", "RZ"], ["Fast Break", "FB"], ["Two Minute", "TM"], ["Garbage Time", "GT"],
    ["Pick Six", "P6"], ["Rain Delay", "RD"], ["Shot Clock", "SC"], ["Trade Deadline", "TD"], ["Home Stand", "HS"], ["Overtime", "OT"],
    ["Sixth Man", "6M"], ["Bye Week", "BW"],
  ];
  const NHL_NAMES = [["Five Hole", "FH"], ["Blue Line", "BL"], ["Puck Luck", "PL"], ["Late Scratch", "LS"], ["Ice Time", "IT"], ["Net Gains", "NG"],
    ["Power Play", "PP"], ["Odd Man Rush", "OMR"], ["Hat Trick", "HT"], ["Top Shelf", "TS"], ["Empty Net", "EN"], ["Crease Crashers", "CC"],
    ["Short Handed", "SH"], ["Slap Shot", "SS"], ["Bench Minors", "BM"], ["Overtime", "OT"], ["Faceoff", "FO"], ["Neutral Zone", "NZ"], ["The Forecheck", "TF"], ["Trade Deadline", "TD"]];

  // Bot names in the sport's own slang (pro and college share them); NAMES for anything else
  const HOOPS_NAMES = [["Bench Mob", "BM"], ["Fast Break", "FB"], ["Shot Clock", "SC"], ["Sixth Man", "6M"], ["Garbage Time", "GT"], ["And One", "A1"],
    ["Pick and Roll", "PR"], ["Full Court Press", "FCP"], ["Box Score", "BX"], ["Alley Oop", "AO"], ["Buzzer Beaters", "BB"], ["Triple Double", "TD"],
    ["Late Scratch", "LS"], ["Swish", "SW"], ["Fadeaway", "FA"], ["Backdoor Cut", "BC"], ["Overtime", "OT"], ["Waiver Wire", "WW"], ["Glass Cleaners", "GC"], ["Deep Sleepers", "DS"]];
  const FOOTBALL_NAMES = [["Red Zone", "RZ"], ["Two Minute", "TM"], ["Pick Six", "P6"], ["Hail Mary", "HM"], ["Bye Week", "BW"], ["Blitz", "BZ"],
    ["Play Action", "PA"], ["Fourth and Long", "4L"], ["Waiver Wire", "WW"], ["Hard Count", "HC"], ["Deep Sleepers", "DS"], ["Goal Line", "GL"],
    ["Late Scratch", "LS"], ["Flea Flicker", "FF"], ["Onside Kick", "OK"], ["Box Score", "BX"], ["Overtime", "OT"], ["Garbage Time", "GT"], ["Two Point Try", "2PT"], ["Trade Deadline", "TDL"]];
  const BASEBALL_NAMES = [["Hot Corner", "HC"], ["Full Count", "FC"], ["Rain Delay", "RD"], ["Home Stand", "HS"], ["Seventh Inning", "7I"], ["Waiver Wire", "WW"],
    ["Late Scratch", "LS"], ["Deep Sleepers", "DS"], ["Box Score", "BX"], ["Walk Off", "WO"], ["Bullpen Day", "BD"], ["Bleacher Bums", "BB"],
    ["Squeeze Play", "SP"], ["Night Shift", "NS"], ["Double Play", "DP"], ["Knuckleballers", "KB"], ["Trade Deadline", "TD"], ["Extra Innings", "XI"], ["Opener", "OP"], ["Green Monsters", "GM"]];
  const namesFor = (key) => (key === "nhl" ? NHL_NAMES : key === "nba" || key === "cbb" ? HOOPS_NAMES : key === "nfl" || key === "cfb" ? FOOTBALL_NAMES : key === "mlb" ? BASEBALL_NAMES : NAMES);

  // Which team picks at each overall pick, from the first round's order.
  function makeOrder(type, first, rounds) {
    const out = [];
    for (let r = 0; r < rounds; r++) {
      const rev = type === "linear" ? false : type === "3rr" ? (r === 1 || (r >= 2 && r % 2 === 0)) : r % 2 === 1;
      out.push(...(rev ? first.slice().reverse() : first));
    }
    return out;
  }

  function create(opts) {
    const sport = typeof opts.sport === "string" ? S.ALL[opts.sport] : opts.sport;
    const lineup = opts.lineup || sport.lineup;
    const bench = opts.bench == null ? sport.bench : opts.bench;
    // prospect rounds at the end (keeper and dynasty leagues): prospects only, straight to the taxi squad
    const pros = opts.prospects && +opts.prospects.rounds > 0 ? Object.assign({ rounds: Math.max(1, Math.min(8, +opts.prospects.rounds | 0)), rule: opts.prospects.rule === "loose" ? "loose" : "strict" }, opts.prospects.pool === "devy" ? { pool: "devy" } : {}) : null;
    const rounds = opts.rounds || lineup.length + bench + (pros ? pros.rounds : 0);
    const seed = opts.seed == null ? Math.floor(Math.random() * 2 ** 31) : opts.seed;
    const list = Array.isArray(opts.teams) ? opts.teams : Array.from({ length: opts.teams || 10 }, () => ({}));
    const n = Math.max(2, Math.min(20, list.length));
    const r = rng(seed + 5);
    const names = namesFor(sport.key);
    const teams = list.slice(0, n).map((t, i) => ({
      id: i, name: t.name || names[i % names.length][0], abbr: t.abbr || names[i % names.length][1],
      owner: t.owner || null, auto: !!t.auto, queue: [], budget: opts.budget || 200,
    }));
    let first = opts.order ? opts.order.slice() : [...Array(n).keys()];
    if (!opts.order) for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [first[i], first[j]] = [first[j], first[i]]; }
    // teams that skip the draft (a vampire league's vampire) aren't in the order at all
    const sit = (opts.sit || []).filter((t) => t >= 0 && t < n);
    if (sit.length) first = first.filter((t) => !sit.includes(t));
    const m = first.length;
    // a Dutch auction is an auction underneath (budgets, sales, keepers by price); only how a player is sold differs
    const dutch = opts.type === "dutch";
    const type = dutch ? "auction" : FORMATS[opts.type] ? opts.type : "snake";
    const D = {
      v: 1, kind: "fk-draft", sport: sport.key, type, seed, created: opts.now || Date.now(), name: opts.name || "Mock draft",
      scoring: opts.scoring || Object.keys(sport.scorings)[0],
      lineup, bench, rounds, posMax: opts.posMax || sport.posMax || {},
      clock: opts.clock == null ? 60 : opts.clock, botDelay: opts.botDelay == null ? 1500 : opts.botDelay,
      teams, round1: first, order: type === "auction" ? [] : type === "mystery" ? Array(m * rounds).fill(0) : makeOrder(type === "elephant" ? "snake" : type === "pack" ? "linear" : type, first, rounds),
      board: type === "auction" ? [] : Array(m * rounds).fill(null), sales: [], sit: sit.length ? sit : undefined,
      phase: "setup", clockStart: null, paused: false, left: null, log: [],
      auction: type === "auction" ? { budget: opts.budget || 200, minBid: opts.minBid == null ? 1 : opts.minBid, nomClock: opts.nomClock || 30, bidClock: opts.bidClock || 15, nom: 0, lot: null,
        dutch: dutch ? dutchRules(opts.dutch, n) : undefined,
        // a contract league (season.js auctionKeep): each winner picks how many years, 1 to max
        contracts: opts.contracts && opts.contracts.max > 0 ? { max: Math.max(1, Math.min(10, opts.contracts.max | 0)) } : undefined } : null,
      bank: type !== "auction" && opts.bank ? { perRound: opts.bank.perRound || 30, floor: opts.bank.floor == null ? 10 : opts.bank.floor } : null,
      trading: type !== "auction" && type !== "elephant" && type !== "pack" && opts.trades !== false,
      steals: type === "elephant" ? { freeze: (opts.steals && opts.steals.freeze) || 2, perTeam: (opts.steals && opts.steals.perTeam) || 3, lastRounds: opts.steals && opts.steals.lastRounds != null ? opts.steals.lastRounds : 2,
        tax: stealMult(opts.steals && opts.steals.tax, 0.8, 0.5, 1), golden: stealMult(opts.steals && opts.steals.golden, 1.15, 1, 1.5) } : null,
      prospects: pros,
      extra: {}, botOffers: opts.botOffers !== false, trades: [], via: {}, offered: {},
    };
    if (D.bank) for (const t of D.teams) t.bank = D.bank.perRound * rounds * 1000;
    // Hard Cap (sports.js): real salaries under a line
    if (opts.hardCap && opts.hardCap.line > 0) {
      const h = opts.hardCap;
      D.hardCap = { line: Math.round(h.line), min: Math.round(h.min || 1e6), year: h.year | 0, cap: h.cap || null, held: (h.held || []).slice() };
    }
    if (type === "mystery") {
      const curve = (opts.curve || defaultCurve(m * rounds)).slice(0, m * rounds).map((v) => Math.round(v * 100) / 100);
      D.mystery = { reveal: REVEALS[opts.reveal] ? opts.reveal : "start", curve, tolerance: opts.tolerance == null ? 0.01 : opts.tolerance };
      applyDeal(D, dealPackages(n, rounds, curve, seed, { tolerance: D.mystery.tolerance }));
    }
    for (const k of opts.keepers || []) keep(D, k.team, k.pid, k.round, k.price);
    // a dynasty's rookie and free agent draft: every team brings its whole roster (D.carry) and adds a few rounds
    if (opts.carry) D.carry = D.teams.map((t) => (opts.carry[t.id] || []).slice());
    return D;
  }

  // Before the draft starts: the same draft with a different set of teams (the commissioner added or removed some).
  // teams: [{ name, abbr, owner, color }] in the new order. Keepers and a dynasty's carried rosters can't resize.
  // Before the draft starts: the commissioner sets the first round's order (team ids), or shuffles it. Later rounds
  // follow the draft type (snake, linear, third-round reversal). Not once keepers are on the board.
  // The commissioner draws the first round's order live: a shuffle everyone in the lobby watches revealed slot by slot
  // (lobby.js). D.drawn.at is when.
  function drawOrder(D, now, seed) {
    const r = setOrder(D, null, seed == null ? Math.floor((now || Date.now()) % 2 ** 31) : seed);
    if (r.ok) D.drawn = { at: now || Date.now() };
    return r;
  }
  function setOrder(D, first, seed) {
    if (D.phase !== "setup") return { ok: false, why: "The draft already started" };
    if (D.type === "auction") return { ok: false, why: "An auction has no draft order" };
    if ((D.board || []).some((pk) => pk && pk.keeper) || D.carry || D.type === "mystery") return { ok: false, why: "This draft's order is set by its keepers or packages" };
    const want = D.round1.slice();
    let next = first ? first.slice() : want.slice();
    if (!first) { const r = rng(seed == null ? Date.now() % 2 ** 31 : seed); for (let i = next.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [next[i], next[j]] = [next[j], next[i]]; } }
    if (next.length !== want.length || want.some((t) => !next.includes(t))) return { ok: false, why: "Every drafting team needs one spot" };
    D.round1 = next;
    D.order = makeOrder(D.type === "elephant" ? "snake" : D.type, next, D.rounds);
    D.board = Array(D.order.length).fill(null);
    D.via = {};
    return { ok: true };
  }
  function resize(D, sport, teams, players) {
    if (D.phase !== "setup") return { ok: false, why: "The draft has started" };
    if (teams.length < 2 || teams.length > 20) return { ok: false, why: "A league has 2 to 20 teams" };
    if (D.carry || (D.board || []).some((pk) => pk && pk.keeper) || (D.sales || []).some((x) => x.keeper)) return { ok: false, why: "Teams can't change once keepers or rosters are in place" };
    const n = teams.length, total = n * D.rounds;
    const N = create({ sport, type: D.type, teams: teams.map((t) => ({ name: t.name, abbr: t.abbr, owner: t.owner })), seed: D.seed, now: D.created,
      lineup: D.lineup, bench: D.bench, scoring: D.scoring, botDelay: D.botDelay, clock: D.clock, name: D.name, trades: D.trading, posMax: D.posMax,
      bidClock: D.auction ? D.auction.bidClock : undefined, nomClock: D.auction ? D.auction.nomClock : undefined, budget: D.auction ? D.auction.budget : (D.teams[0] || {}).budget,
      minBid: D.auction ? D.auction.minBid : undefined, bank: D.bank, steals: D.steals, botOffers: D.botOffers,
      curve: D.type === "mystery" && players ? pickCurve(players, total) : undefined, reveal: D.mystery ? D.mystery.reveal : undefined });
    N.teams.forEach((t, i) => { if (teams[i].color != null) t.color = teams[i].color; });
    for (const k of ["season", "scoringSpec", "year", "commishNote"]) if (D[k] !== undefined) N[k] = D[k];
    return { ok: true, draft: N };
  }

  // A keeper takes the team's pick in that round (or, in an auction, its price comes out of the budget).
  function keep(D, teamId, pid, round, price, hist) {
    if (D.type === "auction") {
      const sale = { team: teamId, pid, price: price || D.auction.minBid, at: D.created, keeper: true };
      // a keeper's history (season.js auctionKeep): years kept so far, and years left on a contract
      if (hist && hist.kept) sale.kept = hist.kept;
      if (hist && hist.years) sale.years = hist.years;
      D.sales.push(sale);
      D.teams[teamId].budget -= price || D.auction.minBid;
      return { ok: true };
    }
    const n = D.teams.length;
    for (let k = 0; k < D.order.length; k++) {
      if (D.order[k] !== teamId || D.board[k]) continue;
      if (round != null && Math.floor(k / n) + 1 < round) continue;
      D.board[k] = { n: k + 1, team: teamId, pid, at: D.created, keeper: true };
      return { ok: true, pick: k + 1 };
    }
    // nothing open from his round on (two keepers costing the last round, say): he moves up to the team's latest open pick
    for (let k = D.order.length - 1; k >= 0; k--) {
      if (D.order[k] !== teamId || D.board[k]) continue;
      D.board[k] = { n: k + 1, team: teamId, pid, at: D.created, keeper: true };
      return { ok: true, pick: k + 1, moved: true };
    }
    return { ok: false, why: "No pick left for that keeper" };
  }

  /* ---------- who has whom ---------- */
  const made = (D) => (D.type === "auction" ? D.sales.slice() : D.board.filter(Boolean).sort((a, b) => a.at - b.at || a.n - b.n));
  function rosters(D) {
    const out = D.teams.map((t) => (D.carry && D.carry[t.id] ? D.carry[t.id].slice() : []));
    for (const pk of D.type === "auction" ? D.sales : D.board) if (pk && pk.pid && !pk.gone) out[pk.team].push(pk.pid);
    return out;
  }
  function context(D, players, sport, hooks) {
    sport = sport || S.ALL[D.sport];
    const byId = Object.fromEntries(players.map((p) => [p.id, p]));
    const own = {};
    rosters(D).forEach((ids, t) => ids.forEach((id) => (own[id] = t)));
    const available = players.filter((p) => own[p.id] == null).sort((a, b) => a.rank - b.rank);
    const maxVor = Math.max(1e-9, ...players.map((p) => p.vor || 0));
    return { sport, players, byId, own, available, hooks: hooks || {}, maxVor };
  }

  // Best starting lineup: a matching of players to slots, most specific slots first (augmenting paths, so a
  // G/F who blocks a better player gets moved to his other slot).
  // limit { of(p) -> group or null, max }: at most max starters from one group (a college conference)
  function assign(sport, players, slots, limit) {
    const sorted = players.slice().sort((a, b) => (b.v || 0) - (a.v || 0));
    const at = Array(slots.length).fill(null);
    const width = (s) => (sport.slots[s] === "*" ? 99 : (sport.slots[s] || []).length);
    const idx = slots.map((s, i) => i).sort((a, b) => width(slots[a]) - width(slots[b]) || a - b);
    const tryPlace = (p, seen) => {
      for (const i of idx) {
        if (seen.has(i) || !S.fits(sport, p, slots[i])) continue;
        seen.add(i);
        if (!at[i] || tryPlace(at[i], seen)) { at[i] = p; return true; }
      }
      return false;
    };
    // best first; a placed player always stays in the lineup (a later one only moves him), so a group's count only grows
    const n = Object.assign({}, (limit && limit.used) || {});
    for (const p of sorted) {
      const g = limit && limit.max ? limit.of(p) : null;
      if (g && (n[g] || 0) >= limit.max) continue;
      if (tryPlace(p, new Set()) && g) n[g] = (n[g] || 0) + 1;
    }
    // a multiplier spot (a showdown's captain) holds the best player who can play there
    const mult = (S.SHOWDOWN && S.SHOWDOWN.mult) || {};
    slots.forEach((sl, i) => {
      if (!mult[sl] || !at[i]) return;
      let best = i;
      at.forEach((q, j) => { if (q && (q.v || 0) > (at[best].v || 0) && S.fits(sport, q, sl) && S.fits(sport, at[i], slots[j])) best = j; });
      if (best !== i) [at[i], at[best]] = [at[best], at[i]];
    });
    return at;
  }

  // For showing a lineup: assign's augmenting paths can leave a star in FLEX and a lesser player in his own slot
  // (Gibbs at FLEX, a pick-80 back at RB). Same players, same total: swap so each specific slot holds the better of
  // the two. Display only (draft results); league lineups keep assign's own order. Multiplier slots stay as they are.
  function tidy(sport, at, slots) {
    const out = at.slice(), mult = (S.SHOWDOWN && S.SHOWDOWN.mult) || {};
    const width = (s) => (sport.slots[s] === "*" ? 99 : (sport.slots[s] || []).length);
    for (let pass = 0, moved = true; moved && pass < 8; pass++) {
      moved = false;
      for (let i = 0; i < slots.length; i++) for (let j = 0; j < slots.length; j++) {
        // i the more specific slot, or the same kind of slot listed first (RB1 before RB2)
        const before = width(slots[i]) < width(slots[j]) || (slots[i] === slots[j] && i < j);
        if (i === j || !out[i] || !out[j] || mult[slots[i]] || mult[slots[j]] || !before || (out[j].v || 0) <= (out[i].v || 0)) continue;
        if (S.fits(sport, out[j], slots[i]) && S.fits(sport, out[i], slots[j])) { [out[i], out[j]] = [out[j], out[i]]; moved = true; }
      }
    }
    return out;
  }

  // A roster's size. A dynasty's rookie draft (D.carry) brings whole rosters, so each team's is what it carried plus
  // the picks it holds now (more after a trade for a pick, an IR player carried over); week 1 cuts back to size.
  // Without a team, the largest.
  const ownedPicks = (D, t) => D.order.reduce((a, x) => a + (x === t ? 1 : 0), 0);
  const sizeOf = (D, t) => {
    if (!D.carry) return D.lineup.length + D.bench + (D.prospects ? D.prospects.rounds : 0);
    if (t == null) return Math.max(...D.teams.map((x) => sizeOf(D, x.id)));
    return (D.carry[t] || []).length + ownedPicks(D, t);
  };

  // Can this team take this player now? Roster room, position limits, every starting slot still fillable, and the
  // league's own rule.
  function canAdd(D, ctx, teamId, p) {
    if (!p) return { ok: false, why: "Unknown player" };
    if (ctx.own[p.id] != null) return { ok: false, why: `${p.n} is already taken` };
    const spun = wheelFor(D, ctx, teamId);
    if (spun && p.t !== spun) return { ok: false, why: `This pick has to come from ${spun}` };
    const pk = D.packs && D.phase === "live" ? packFor(D, ctx, teamId) : null;
    if (pk) {
      if (!pk.includes(p.id)) return { ok: false, why: `${p.n} isn't in your pack` };
      const m = packMoney(D, teamId), cost = (id) => (D.packs.price[id] || 1);
      const ok = (id) => fitsRoster(D, ctx, teamId, ctx.byId[id]).ok && (!m || cost(id) <= m.max);
      const fit = fitsRoster(D, ctx, teamId, p);
      // nobody in the pack fits what the lineup still needs, or what's left of the budget: then any of them will do
      // (the cheapest when it's the money), so a pick is never stuck
      if (rosters(D)[teamId].length < sizeOf(D, teamId) && !pk.some(ok)) {
        if (m && !pk.some((id) => cost(id) <= m.max)) { const cheap = Math.min(...pk.map(cost)); return cost(p.id) === cheap ? { ok: true } : { ok: false, why: `You have $${m.left} left: only the cheapest card here` }; }
        return { ok: true };
      }
      if (m && cost(p.id) > m.max) return { ok: false, why: `${m.picks > 1 ? `With $${m.left} left and ${m.picks - 1} more to pick, $${m.max} is your limit` : `You have $${m.left} left`}` };
      return fit;
    }
    return fitsRoster(D, ctx, teamId, p);
  }

  /* ---------- pack draft ---------- */
  // Like a booster draft: every team opens a pack, takes one player from it, and passes the rest on; the next pick
  // comes from the pack passed in. Packs go left, then right for the next set. No two teams ever hold the same pack,
  // so a turn has everyone picking at once, on one clock. D.packs: { sizes: picks per pack, extra: players left over
  // in each, cards: [pack set][seat] -> player ids }. Seats are the first round's order.
  // Deal the packs from a valued pool so they come out alike: enough players at each lineup position (a quarter
  // more than the lineups need), the rest the best left, then every position spread across the packs in turn.
  function dealPacks(D, players, sport) {
    // with no bench every pick has to fill a lineup spot, so each pack carries a spare more
    const po = D.packOpts || {}, n = D.round1.length, R = D.rounds, Q = po.sets || (R >= 6 ? 2 : 1), extra = po.extra != null ? po.extra : D.bench ? 2 : 3;
    const sizes = Array.from({ length: Q }, (_, q) => Math.floor(R / Q) + (q < R % Q ? 1 : 0));
    const total = sizes.reduce((a, x) => a + (x + extra) * n, 0);
    const ok = players.filter((p) => D.lineup.some((sl) => S.fits(sport, p, sl)) && (p.v || 0) > -1e9).sort((a, b) => (a.rank || 1e5) - (b.rank || 1e5));
    const pick = new Set(), main = (p) => S.positions(p)[0];
    // each position's share of the pool is its share of the lineup (a flex spot split among what it takes, the bench
    // like the starters), and each position's best players fill it
    const all = [...new Set(ok.map(main))], demand = {};
    for (const sl of D.lineup) { const v = sport.slots[sl], el = v === "*" ? all : v.filter((x) => all.includes(x)); for (const x of el) demand[x] = (demand[x] || 0) + 1 / el.length; }
    const dsum = Object.values(demand).reduce((a, x) => a + x, 0) || 1;
    const want = {};
    let given = 0;
    for (const [pos, d] of Object.entries(demand)) { want[pos] = Math.floor((d / dsum) * total); given += want[pos]; }
    for (const pos of Object.keys(demand).sort((a, b) => ((demand[b] / dsum) * total % 1) - ((demand[a] / dsum) * total % 1))) { if (given >= total) break; want[pos]++; given++; }
    // a position with its own lineup spot gets at least one and a half players a team, taken from the biggest group
    const own = {};
    for (const sl of D.lineup) { const v = sport.slots[sl]; if (v !== "*" && v.length === 1) own[v[0]] = (own[v[0]] || 0) + 1; }
    for (const [pos, k] of Object.entries(own)) { const min = Math.ceil(k * n * (D.bench ? 1.5 : 1.7)); while ((want[pos] || 0) < min) { const big = Object.keys(want).filter((x) => x !== pos).sort((a, b) => want[b] - want[a])[0]; if (!big || want[big] <= (own[big] || 0) * n * 1.5) break; want[big]--; want[pos] = (want[pos] || 0) + 1; } }
    for (const [pos, k] of Object.entries(want)) { let left = k; for (const p of ok) { if (!left) break; if (main(p) === pos && !pick.has(p.id)) { pick.add(p.id); left--; } } }
    for (const p of ok) { if (pick.size >= total) break; pick.add(p.id); }
    const byId = Object.fromEntries(ok.map((p) => [p.id, p])), val = (id) => -(byId[id].rank || 1e5);   // draft rank, not raw points: a star is a star at his position
    const r = rng((D.seed ^ 0xbacc) >>> 0);
    // every pack's hit: one of the best players in the pool, so every pack has a star. The best few of those are
    // chase cards. Hits go out in a hidden snake: the seat that opens the best pack of one set opens the weakest of
    // the next, so the luck of the rip evens out over the draft.
    const ranked = [...pick].sort((a, b) => val(b) - val(a)), hits = ranked.slice(0, n * Q);
    const seatRank = D.round1.map((_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [seatRank[i], seatRank[j]] = [seatRank[j], seatRank[i]]; }
    const packs = [];
    for (let q = 0; q < Q; q++) for (let seat = 0; seat < n; seat++) {
      const k = q % 2 === 0 ? seatRank[seat] : n - 1 - seatRank[seat];
      packs.push({ q, seat, cap: sizes[q] + extra, ids: [hits[q * n + k]] });
    }
    // the rest, position by position (scarce ones first), snaking across the packs from the one with the weakest hit
    const groups = {}, isHit = new Set(hits);
    for (const id of pick) if (!isHit.has(id)) (groups[main(byId[id])] = groups[main(byId[id])] || []).push(byId[id]);
    const flow = packs.slice().sort((x, y) => val(x.ids[0]) - val(y.ids[0]));
    // kickers and defenses all come in the last set, so the first is all for the lineup's core and the last has
    // one for everyone
    const lateP = (pos) => !!(sport.late && sport.late.includes(pos));
    const order = Object.keys(groups).sort((a, b) => (lateP(b) - lateP(a)) || groups[a].length - groups[b].length);
    const lastSet = flow.filter((x) => x.q === Q - 1);
    const cur = new Map([[flow, { at: 0, dir: 1 }], [lastSet, { at: 0, dir: 1 }]]);
    for (const pos of order) {
      const lane = lateP(pos) && Q > 1 ? lastSet : flow, c = cur.get(lane);
      let { at, dir } = c;
      for (const p of groups[pos].sort((a, b) => (a.rank || 1e5) - (b.rank || 1e5))) {
        let tries = 0;
        while (lane[at].ids.length >= lane[at].cap && tries++ < lane.length * 2) { at += dir; if (at >= lane.length || at < 0) { dir = -dir; at += dir; } }
        if (lane[at].ids.length >= lane[at].cap) break;
        lane[at].ids.push(p.id);
        at += dir; if (at >= lane.length || at < 0) { dir = -dir; at += dir; }
      }
      Object.assign(c, { at, dir });
    }
    const cards = sizes.map((_, q) => packs.filter((x) => x.q === q).sort((x, y) => x.seat - y.seat).map((x) => x.ids));
    // Who opens which pack, set so the draft comes out even: a seat's haul is roughly the best card of the pack it
    // opens, the second best of the one passed to it, and so on. Swap openers until every seat's haul is close.
    const worth$ = (id) => Math.max(0, byId[id].$ || 0) + Math.max(0, 1e3 - (byId[id].rank || 1e3)) / 1e3;
    const depth = cards.map((set) => set.map((ids) => ids.map(worth$).sort((a, b) => b - a)));
    const haul = (seat) => sizes.reduce((sum, size, q) => { const d = q % 2 === 0 ? 1 : -1; let h = 0; for (let j = 0; j < size; j++) { const src = (((seat - d * j) % n) + n) % n; h += depth[q][src][j] || 0; } return sum + h; }, 0);
    const spread = () => { const hs = D.round1.map((_, i) => haul(i)); return Math.max(...hs) - Math.min(...hs); };
    let best = spread();
    for (let it = 0; it < 60 * n && best > 0; it++) {
      const q = Math.floor(r() * Q), a = Math.floor(r() * n), b = Math.floor(r() * n);
      if (a === b) continue;
      [cards[q][a], cards[q][b]] = [cards[q][b], cards[q][a]]; [depth[q][a], depth[q][b]] = [depth[q][b], depth[q][a]];
      const s2 = spread();
      if (s2 <= best) best = s2;
      else { [cards[q][a], cards[q][b]] = [cards[q][b], cards[q][a]]; [depth[q][a], depth[q][b]] = [depth[q][b], depth[q][a]]; }
    }
    // the rarity printed on each card: the hits are stars (the best of them chase cards), the next tier rares
    const tier = {}, chase = Math.floor((n * Q) / 6);
    hits.forEach((id, i) => (tier[id] = i < chase ? "chase" : "star"));
    ranked.filter((id) => !isHit.has(id)).slice(0, 2 * n * Q).forEach((id) => (tier[id] = "rare"));
    // Price tags: each card's draft value with a markup or a discount of up to a quarter, so a star can be a
    // splurge and a mid-round player a bargain. Every team has one budget for the whole draft ($1 a pick at least).
    // One card a pack is a mystery: face down, showing only its tier and position, and priced at what that tier and
    // position go for on average.
    const budget = 200, price = {}, mystery = {}, est = {};
    for (const set of cards) for (const ids of set) for (const id of ids) {
      const v = Math.max(0, byId[id].$ || 0), n = 0.75 + 0.55 * hash01(`${D.seed}:price:${id}`);
      price[id] = Math.max(1, Math.round(v * n));
    }
    const groupAvg = {};
    for (const set of cards) for (const ids of set) for (const id of ids) { const k = (tier[id] || "base") + ":" + main(byId[id]); (groupAvg[k] = groupAvg[k] || []).push(Math.max(0, byId[id].$ || 0)); }
    for (const set of cards) for (const ids of set) {
      const pool = ids.filter((id) => tier[id] !== "star" && tier[id] !== "chase" && !(sport.late || []).includes(main(byId[id])));
      if (!pool.length) continue;
      const id = pool[Math.floor(r() * pool.length)], g = groupAvg[(tier[id] || "base") + ":" + main(byId[id])];
      mystery[id] = 1;
      est[id] = g.reduce((a, x) => a + x, 0) / g.length;
      price[id] = Math.max(1, Math.round(est[id]));
    }
    D.packs = { sizes, extra, cards, tier, budget, price, mystery, est };
    D.trading = false;
    return D.packs;
  }
  // where the draft stands: pack set q, pick j within it, for turn t (a turn is one round of the board)
  function packAt(D, t) {
    let q = 0, j = t;
    while (q < D.packs.sizes.length - 1 && j >= D.packs.sizes[q]) { j -= D.packs.sizes[q]; q++; }
    return { q, j, size: D.packs.sizes[q], sets: D.packs.sizes.length };
  }
  const packTurnNow = (D) => { const k = nextIndex(D); return k < 0 ? -1 : Math.floor(k / D.round1.length); };
  // the pack in front of a team this turn: the one opened by the seat that many places back (left), or ahead (right)
  function packFor(D, ctx, teamId, t) {
    if (!D.packs) return null;
    if (t == null) t = packTurnNow(D);
    if (t < 0) return null;
    const n = D.round1.length, seat = D.round1.indexOf(teamId);
    if (seat < 0) return null;
    const { q, j } = packAt(D, t), dir = q % 2 === 0 ? 1 : -1;
    const src = (((seat - dir * j) % n) + n) % n;
    return (D.packs.cards[q][src] || []).filter((id) => !ctx || ctx.own[id] == null);
  }
  // the budget: what a team has spent, what it has left, and the most it can pay for this pick and still have $1 for
  // every pick after it
  const priced = (D) => !!(D.packs && D.packs.price);
  const packSpent = (D, teamId) => D.board.reduce((a, pk) => a + (pk && pk.team === teamId && pk.price ? pk.price : 0), 0);
  function packMoney(D, teamId) {
    if (!priced(D)) return null;
    const left = D.packs.budget - packSpent(D, teamId), picks = sizeOf(D, teamId) - rosters(D)[teamId].length;
    return { left, picks, max: Math.max(0, left - Math.max(0, picks - 1)), per: picks ? left / picks : 0 };
  }
  // what a card costs this team: its price, or, when nothing in the pack is affordable, all it has left
  const packPrice = (D, teamId, pid) => { const m = packMoney(D, teamId); return m ? Math.min(D.packs.price[pid] || 1, m.max) : 0; };
  // a team's spot on the board this turn, if it hasn't picked yet
  function packSlot(D, teamId) {
    const t = packTurnNow(D);
    if (t < 0 || D.phase !== "live") return -1;
    const k = t * D.round1.length + D.round1.indexOf(teamId);
    return D.board[k] ? -1 : k;
  }
  function packPick(D, ctx, teamId, pid, now, auto) {
    if (D.phase !== "live") return { ok: false, why: "The draft isn't open" };
    const k = packSlot(D, teamId);
    if (k < 0) return { ok: false, why: "You've picked from this pack. The next one comes when everyone has" };
    const p = ctx.byId[pid];
    const ok = canAdd(D, ctx, teamId, p);
    if (!ok.ok) return ok;
    const t = Math.floor(k / D.round1.length);
    D.board[k] = Object.assign({ n: k + 1, team: teamId, pid, at: now, auto: !!auto }, priced(D) ? { price: packPrice(D, teamId, pid) } : {});
    ctx.own[pid] = teamId;
    ctx.available = ctx.available.filter((x) => x.id !== pid);
    for (const tm of D.teams) tm.queue = tm.queue.filter((x) => x !== pid);
    // the turn is over once everyone has picked: the packs pass and the clock starts again
    if (packTurnNow(D) !== t) D.clockStart = now;
    finishIfDone(D, now);
    return { ok: true, pick: k + 1 };
  }
  // bots pick a moment into the turn; a manager whose clock runs out gets the best player left in his pack
  function packTick(D, ctx, now, max) {
    let n = 0;
    while (n < max && D.phase === "live" && !D.paused) {
      const t = packTurnNow(D);
      if (t < 0) break;
      const deadline = D.clockStart + clockLen(D, t * D.round1.length);
      let moved = false;
      for (const team of D.round1) {
        if (packSlot(D, team) < 0) continue;
        const bot = isBot(D.teams[team]), at = bot ? D.clockStart + D.botDelay : deadline;
        if (now < at) continue;
        const p = autoChoice(D, ctx, team, rng(D.seed + (t * 97 + team) * 31 + 7));
        if (!p) continue;
        if (packPick(D, ctx, team, p.id, Math.min(now, at), true).ok) { n++; moved = true; if (packTurnNow(D) !== t) break; }
      }
      if (!moved) break;
    }
    return n;
  }

  /* ---------- team roulette ---------- */
  // D.roulette: { teams: [pro teams], each: "pick" or "round", respins: per team, spins: { pick index: team }, used:
  // { team id: re-spins used } }. Every pick has to be a player from one pro team, drawn from a shuffled deck so each
  // team comes up once before any comes up again. With each: "round", the whole round draws the same team. A team the
  // wheel lands on with nobody this roster can use is skipped for the next card; a re-spin draws a fresh one.
  const decks = new WeakMap();
  function deckOf(D) {
    const R = D.roulette;
    if (decks.has(R)) return decks.get(R);
    const r = rng((D.seed ^ 0x5eed) >>> 0), out = [];
    const need = D.order.length + 64;
    while (out.length < need) {
      const t = R.teams.slice();
      for (let i = t.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [t[i], t[j]] = [t[j], t[i]]; }
      out.push(...t);
    }
    decks.set(R, out);
    return out;
  }
  // the card a pick starts on: its own, or its round's
  const cardOf = (D, k) => (D.roulette.each === "round" ? Math.floor(k / D.teams.length) : k);
  // can this roster use anyone left on that pro team?
  const usable = (D, ctx, teamId, t) => ctx.available.some((q) => q.t === t && ctx.own[q.id] == null && fitsRoster(D, ctx, teamId, q).ok);
  // The pro team pick k has to come from (with ctx, the first card this roster can use). null without roulette.
  function spinOf(D, k, ctx, teamId) {
    const R = D.roulette;
    if (!R || !R.teams || !R.teams.length || D.type === "auction") return null;
    if (R.spins && R.spins[k]) return R.spins[k];
    const deck = deckOf(D), c = cardOf(D, k);
    if (!ctx) return deck[c % deck.length];
    for (let j = 0; j < R.teams.length; j++) { const t = deck[(c + j) % deck.length]; if (usable(D, ctx, teamId, t)) return t; }
    return null;
  }
  // the team the pick on the clock is held to, for the team on the clock (cached per board state, since every row of
  // the player table asks)
  function wheelFor(D, ctx, teamId) {
    if (!D.roulette || D.phase !== "live" || D.type === "auction") return null;
    const k = nextIndex(D);
    if (k < 0 || D.order[k] !== teamId) return null;
    const key = `${k}:${D.board.filter(Boolean).length}:${(D.roulette.spins || {})[k] || ""}`;
    if (ctx._wheel && ctx._wheel.key === key && ctx._wheel.D === D) return ctx._wheel.t;
    const t = spinOf(D, k, ctx, teamId);
    ctx._wheel = { key, D, t };
    return t;
  }
  const respinsLeft = (D, teamId) => (D.roulette ? Math.max(0, (D.roulette.respins || 0) - ((D.roulette.used || {})[teamId] || 0)) : 0);
  // a re-spin: a fresh card for the pick on the clock, never the team it just landed on
  function respin(D, ctx, teamId, now) {
    const c = onClock(D, now);
    if (!D.roulette || !c || c.team !== teamId) return { ok: false, why: "It's not your pick" };
    if (!respinsLeft(D, teamId)) return { ok: false, why: "You're out of re-spins" };
    const R = D.roulette, was = wheelFor(D, ctx, teamId), r = rng((D.seed + 7919 * (c.index + 1) + 31 * ((R.used || {})[teamId] || 0)) >>> 0);
    const pool = R.teams.filter((t) => t !== was && usable(D, ctx, teamId, t));
    if (!pool.length) return { ok: false, why: "No other team has anyone you can use" };
    const t = pool[Math.floor(r() * pool.length)];
    (R.spins = R.spins || {})[c.index] = t;
    (R.used = R.used || {})[teamId] = ((R.used || {})[teamId] || 0) + 1;
    ctx._wheel = null;
    return { ok: true, team: t };
  }
  // Room for him on this roster: size, position limits, the starting lineup still fillable, the league's own rule.
  // Is pick k in the prospect rounds (the last D.prospects.rounds of the draft)?
  const prospectRound = (D, k) => !!(D.prospects && !D.carry && k >= 0 && slotInfo(D, k).round > D.rounds - D.prospects.rounds);
  // the picks a team made in the prospect rounds (they go to the taxi squad)
  const prospectPicks = (D, teamId) => (D.board || []).map((pk, k) => (pk && pk.pid && !pk.gone && pk.team === teamId && prospectRound(D, k) ? pk.pid : null)).filter(Boolean);
  function fitsRoster(D, ctx, teamId, p) {
    const team = D.teams[teamId];
    let ids = rosters(D)[teamId];
    let size = sizeOf(D, teamId);
    if (D.prospects && !D.carry) {
      // the prospect rounds take prospects only; before them, the regular roster fills without the prospect spots
      const k = nextIndex(D);
      if (prospectRound(D, k)) return S.isProspect(D.prospects.rule, p) ? { ok: true } : { ok: false, why: "The prospect rounds take prospects only" };
      const pp = new Set(prospectPicks(D, teamId));
      ids = ids.filter((id) => !pp.has(id)); size -= D.prospects.rounds;
    }
    if (ids.length >= size) return { ok: false, why: "Roster is full" };
    const mine = ids.map((id) => ctx.byId[id]).filter(Boolean);
    // a combined all-sport draft (multi.js): each sport's roster has its own size, and every one of its starting spots
    // has to stay fillable from the picks left in that sport
    if (D.multi) {
      const sp = String(p.id).split(":")[0], rule = D.multi.sports.find((x) => x.key === sp);
      if (!rule) return { ok: false, why: "That player's sport isn't in this draft" };
      const inSport = mine.filter((q) => String(q.id).split(":")[0] === sp).concat(p);
      if (inSport.length > rule.size) return { ok: false, why: `Your ${sp.toUpperCase()} roster is full` };
      const lu = rule.lineup.map((sl) => sp + ":" + sl), open = lu.length - assign(ctx.sport, inSport, lu).filter(Boolean).length;
      if (open > rule.size - inSport.length) return { ok: false, why: `Not enough ${sp.toUpperCase()} spots left to fill its starting lineup` };
    }
    for (const [pos, max] of Object.entries(D.posMax || {})) {
      if (!S.positions(p).every((x) => x === pos)) continue;
      if (mine.filter((q) => S.positions(q).every((x) => x === pos)).length >= max) return { ok: false, why: `Already ${max} at ${pos}, the limit` };
    }
    const after = mine.concat(p);
    const open = D.lineup.length - assign(ctx.sport, after, D.lineup).filter(Boolean).length;
    if (open > size - after.length) return { ok: false, why: `Not enough spots left to fill your starting lineup` };
    const hc = capRoom(D, ctx, teamId, p, after.length, size);
    if (!hc.ok) return hc;
    if (ctx.hooks.check) { const c = ctx.hooks.check(D, team, p, ctx); if (c && !c.ok) return c; }
    return { ok: true };
  }
  // Hard Cap: a team's payroll, and whether adding p leaves room under the line to fill the rest of the roster at
  // the minimum salary. A player without a real contract can't be drafted.
  const payroll = (D, ctx, teamId, ids) => (ids || rosters(D)[teamId]).reduce((s, id) => s + ((ctx.byId[id] && ctx.byId[id].sal) || 0), 0);
  function capRoom(D, ctx, teamId, p, count, size) {
    const h = D.hardCap;
    if (!h) return { ok: true };
    if (p.sal == null) return { ok: false, why: `${p.n} isn't on a standard contract` };
    const pay = payroll(D, ctx, teamId) + p.sal, open = Math.max(0, size - count);
    if (pay > h.line) return { ok: false, why: `${S.money(p.sal)} would put you ${S.money(pay - h.line)} over the ${S.money(h.line)} line` };
    if (pay + open * h.min > h.line) return { ok: false, why: `That leaves ${S.money(h.line - pay)} for ${open} more spot${open === 1 ? "" : "s"}: not enough at the ${S.money(h.min)} minimum` };
    return { ok: true };
  }

  /* ---------- the clock ---------- */
  const nextIndex = (D) => D.board.findIndex((x) => !x);
  // How long the pick on the clock gets: the pick clock, or what's left of the team's bank (never under the floor).
  // a team at the in-person draft (the commissioner enters its picks), as opposed to one picking remotely
  const inRoom = (D, teamId) => !!D.inPerson && (!Array.isArray(D.room) || D.room.includes(teamId));
  // In person, a team in the room has no hard clock (the room talks it over; the screens count down the pick clock
  // and say "Time's up", and nothing is picked for it until the commissioner does). A team picking remotely keeps the
  // pick clock, and autodrafts when it runs out, as in any draft.
  function clockLen(D, k) {
    if (D.inPerson && inRoom(D, D.order[k])) return Infinity;
    if (D.bank) { const t = D.teams[D.order[k]]; return Math.max(t.bank, D.bank.floor * 1000); }
    return D.clock ? D.clock * 1000 : Infinity;
  }
  // A bot's (or an autodrafting manager's) pretend time on a pick: each one has its own pace, and some picks take longer.
  // With a time bank it's sized to the bank: a bot uses about half of its share per pick, more or less by its pace, so
  // it ends the draft with about half its bank left, like a manager who isn't rushing.
  const thinkTime = (D, teamId, k) => {
    const pace = hash01(`${D.seed}:pace:${teamId}`), think = hash01(`${D.seed}:think:${k}`);
    if (D.bank) return Math.round(D.bank.perRound * 1000 * (0.25 + 0.5 * pace) * (0.5 + think));
    return Math.round((5 + 20 * pace) * (0.4 + 1.2 * think) * 1000);
  };
  function charge(D, k, teamId, now) {
    if (!D.bank) return;
    const t = D.teams[teamId];
    const used = isBot(t) ? Math.min(thinkTime(D, teamId, k), clockLen(D, k)) : Math.max(0, now - D.clockStart);
    t.bank = Math.max(0, t.bank - used);
  }
  // What share of each team's bank was left when the draft ended, 0 to 1.
  const bankShare = (D) => D.teams.map((t) => (D.bank ? Math.max(0, Math.min(1, t.bank / (D.bank.perRound * D.rounds * 1000))) : null));
  function onClock(D, now) {
    if (D.phase !== "live" || D.type === "auction") return null;
    const k = nextIndex(D);
    if (k < 0) return null;
    const n = D.teams.length;
    const len = clockLen(D, k);
    const tq = triviaUp(D, k);
    const deadline = tq ? tq.ends : D.clockStart + len;
    const si = slotInfo(D, k);
    // soft: the pick clock a team in the room is shown counting down (it never picks for him)
    const soft = Number.isFinite(len) || !D.clock || !inRoom(D, D.order[k]) ? null : D.clockStart + D.clock * 1000;
    return { pick: k + 1, index: k, round: si.round, inRound: si.inRound, makeup: si.makeup, team: D.order[k], total: D.order.length, soft, softLeft: soft != null && !D.paused ? soft - now : null,
      // paused with no clock (in person, or the clock off): no time left to show (pause() parks a huge number in D.left)
      deadline, left: D.paused ? (Number.isFinite(len) || tq ? D.left : Infinity) : deadline - now, trivia: tq || null };
  }
  // A pick's round and place in the round, counting only scheduled picks (make-up picks after a steal sit between them).
  function slotInfo(D, k) {
    const n = D.round1.length, ex = D.extra || {};
    let sched = 0;
    if (Object.keys(ex).length) { for (let i = 0; i < k; i++) if (!ex[i]) sched++; } else sched = k;
    if (ex[k]) return { round: Math.floor(Math.max(0, sched - 1) / n) + 1, inRound: null, makeup: ex[k] };
    return { round: Math.floor(sched / n) + 1, inRound: (sched % n) + 1, makeup: null };
  }
  const nextPickOf = (D, teamId) => { for (let k = 0; k < D.order.length; k++) if (!D.board[k] && D.order[k] === teamId) return k + 1; return null; };
  // a team with no manager signed in is a bot, unless the commissioner handed it a phone pick code (t.phone):
  // then someone is picking for it from a phone, and it gets the full clock like any manager
  const isBot = (t) => (!t.owner && !t.phone) || !!t.auto;
  // Autodraft only makes picks: trades are for teams nobody manages, never on a manager's behalf.
  const tradesForThem = (t) => !t.owner && !t.phone;

  function start(D, now, ctx) {
    if (D.phase !== "setup") return { ok: false, why: "The draft already started" };
    D.phase = "live"; D.clockStart = now; D.started = now; D.paused = false;
    if (D.type === "auction") skipFull(D);
    finishIfDone(D, now);
    if (ctx) triviaAsk(D, ctx, now);
    return { ok: true };
  }

  function pause(D, now, on) {
    if (D.phase !== "live") return { ok: false, why: "The draft isn't running" };
    const lot = D.auction && (D.auction.lot || D.auction.wave);
    if (on && !D.paused) {
      D.paused = true;
      D.left = lot ? lot.ends - now : D.clockStart + (D.type === "auction" ? D.auction.nomClock * 1000 : Math.min(1e12, clockLen(D, nextIndex(D)))) - now;
    } else if (!on && D.paused) {
      D.paused = false; delete D.hold;
      if (lot) { const shift = now + D.left - lot.ends; lot.ends += shift; if (lot.lots) lot.at += shift; }
      else D.clockStart = now - ((D.type === "auction" ? D.auction.nomClock * 1000 : Math.min(1e12, clockLen(D, nextIndex(D)))) - D.left);
      D.left = null;
    }
    return { ok: true };
  }

  function finishIfDone(D, now) {
    const full = rosters(D).every((ids, t) => ids.length >= sizeOf(D, t));
    if (D.type !== "auction" ? nextIndex(D) < 0 : full) {
      // a heist league isn't done yet: the heist comes right after the last pick
      if (D.season && D.season.heist && !D.heist) { startHeist(D, now); return true; }
      D.phase = "done"; D.done = now; return true;
    }
    return false;
  }

  /* ---------- the heist ---------- */
  // D.season.heist: { shields, steals, jinxes, clock (seconds) }. When the last pick is in the draft goes to phase
  // "heist": each team, against its opponent for the week, secretly shields some of its own starters and strikes at
  // the opponent's. A steal takes the player, who plays at 1.5x in the same lineup spot for the thief (the thief's own
  // player there is released); the robbed team can pick up a free agent for the hole, at normal points. A jinx halves
  // a player's points. A strike at a shielded player fails. Once every team is in, or the clock runs out, it all
  // resolves at once: a team that didn't choose shields its best starters and strikes at no one.
  const HEIST = { shields: 3, steals: 1, jinxes: 1, clock: 60, steal: 1.5, jinx: 0.5 };
  const heistRules = (D) => Object.assign({}, HEIST, (D.season && D.season.heist) || {});
  function startHeist(D, now) {
    const ids = D.teams.map((t, i) => i), r = rng((D.seed ^ 0x4e157) >>> 0);
    for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    const pairs = [];
    for (let i = 0; i + 1 < ids.length; i += 2) pairs.push([ids[i], ids[i + 1]]);
    D.phase = "heist";
    D.heist = { pairs, at: now, ends: now + heistRules(D).clock * 1000, moves: {} };
  }
  const heistFoe = (D, t) => { const p = D.heist && D.heist.pairs.find((x) => x.includes(t)); return p ? (p[0] === t ? p[1] : p[0]) : null; };
  // a team's lineup as the draft left it: one player per starting slot
  const heistLineup = (D, ctx, t) => assign(ctx.sport, rosters(D)[t].map((id) => ctx.byId[id]).filter(Boolean), D.lineup).map((p) => (p ? p.id : null));
  // whether a team may make these moves, and the moves cleaned up ({ ok, why, move })
  function heistCheck(D, ctx, t, m) {
    if (D.phase !== "heist") return { ok: false, why: "The heist is over" };
    const foe = heistFoe(D, t);
    if (foe == null) return { ok: false, why: "You sit this one out: no opponent this week" };
    const R = heistRules(D), mine = heistLineup(D, ctx, t).filter(Boolean), theirs = heistLineup(D, ctx, foe).filter(Boolean);
    const list = (x) => [...new Set(Array.isArray(x) ? x.map(String) : [])];
    const shield = list(m && m.shield), steal = list(m && m.steal), jinx = list(m && m.jinx);
    if (shield.length > R.shields || steal.length > R.steals || jinx.length > R.jinxes) return { ok: false, why: "That's more moves than you have" };
    if (!shield.every((id) => mine.includes(id))) return { ok: false, why: "Shield your own starters" };
    if (!steal.concat(jinx).every((id) => theirs.includes(id))) return { ok: false, why: "Strike at your opponent's starters" };
    if (steal.some((id) => jinx.includes(id))) return { ok: false, why: "A player can be stolen or jinxed, not both" };
    return { ok: true, move: { shield, steal, jinx } };
  }
  function heistMove(D, ctx, t, m, now) {
    if (D.phase === "heist" && D.heist.moves[t]) return { ok: false, why: "Your moves are locked in" };
    const c = heistCheck(D, ctx, t, m);
    if (!c.ok) return c;
    D.heist.moves[t] = Object.assign(c.move, { at: now });
    return { ok: true };
  }
  // In a shared league the moves are sealed: the server keeps them, and the league only shows { sealed: true, at }
  // until the heist is due (every manager in, or the clock out). Then heistUnseal puts the opened moves in, checked
  // again (a move that breaks the rules falls back to the default), and heistTick resolves it.
  const heistSealed = (D) => !!(D.phase === "heist" && D.heist && Object.values(D.heist.moves).some((m) => m && m.sealed));
  const heistIn = (D, t) => !!D.heist.moves[t] || !D.teams[t].owner;       // a bot is always ready; it moves at the reveal
  const heistDue = (D, now) => D.phase === "heist" && (D.heist.pairs.flat().every((t) => heistIn(D, t)) || now >= D.heist.ends);
  function heistUnseal(D, ctx, opened) {
    if (D.phase !== "heist") return false;
    let changed = false;
    for (const [k, m] of Object.entries(D.heist.moves)) {
      if (!m || !m.sealed) continue;
      const o = opened && opened[k], c = o ? heistCheck(D, ctx, +k, o) : { ok: false };
      D.heist.moves[k] = Object.assign(c.ok ? c.move : heistDefault(D, ctx, +k, false), { at: m.at });
      changed = true;
    }
    return changed;
  }
  // The moves a bot makes, or a manager who never chose (shield the best, strike at no one). A bot plays the guessing
  // game: it shields mostly but not always its best, steals where it gains the most from a player it guesses is open,
  // and jinxes a good player it doesn't steal.
  function heistDefault(D, ctx, t, bot, r) {
    const R = heistRules(D), foe = heistFoe(D, t), v = (id) => (id && ctx.byId[id] ? Math.max(0, ctx.byId[id].v || 0) : 0);
    const mine = heistLineup(D, ctx, t), theirs = heistLineup(D, ctx, foe);
    const byVal = (ids) => ids.filter(Boolean).sort((a, b) => v(b) - v(a));
    if (!bot) return { shield: byVal(mine).slice(0, R.shields), steal: [], jinx: [], auto: true };
    const draw = (cands, n) => { const out = [], c = cands.slice(); while (out.length < n && c.length) { const tot = c.reduce((s, x) => s + x.w, 0); if (tot <= 0) break; let x = r() * tot, i = 0; while (i < c.length - 1 && (x -= c[i].w) > 0) i++; out.push(c[i].id); c.splice(i, 1); } return out; };
    const shield = draw(byVal(mine).map((id) => ({ id, w: v(id) ** 2 })), R.shields);
    const rank = byVal(theirs), guard = (id) => (rank.indexOf(id) < R.shields ? 0.45 : 1);   // their best are likely shielded
    const steal = draw(theirs.map((id, i) => ({ id, w: id ? Math.max(0, R.steal * v(id) - v(mine[i])) ** 1.5 * guard(id) : 0 })).filter((x) => x.w > 0), R.steals);
    const jinx = draw(theirs.filter((id) => id && !steal.includes(id)).map((id) => ({ id, w: v(id) * guard(id) })), R.jinxes);
    return { shield, steal, jinx, auto: true };
  }
  function heistTick(D, ctx, now) {
    if (D.phase !== "heist" || heistSealed(D) || !heistDue(D, now)) return false;
    // bots move only now, so their moves are never in the league for anyone to read ahead
    for (const t of D.heist.pairs.flat()) {
      if (D.heist.moves[t]) continue;
      const bot = !D.teams[t].owner;
      D.heist.moves[t] = Object.assign(bot ? heistDefault(D, ctx, t, true, rng((D.seed + 977 * (t + 1)) >>> 0)) : heistDefault(D, ctx, t, false), { at: now });
    }
    resolveHeist(D, ctx, now);
    return true;
  }
  // Every move lands at once, from the lineups the draft left: steals first take their players, then each thief's
  // stolen player fills the matching spot (whoever was there is released unless someone stole him too).
  function resolveHeist(D, ctx, now) {
    const R = heistRules(D), H = D.heist, events = [], mult = {};
    const before = Object.fromEntries(D.teams.map((t, i) => [i, heistLineup(D, ctx, i)]));
    const after = Object.fromEntries(Object.entries(before).map(([t, l]) => [t, l.slice()]));
    const takes = [];
    for (const [a, b] of H.pairs) for (const [x, y] of [[a, b], [b, a]]) {
      const m = H.moves[x] || {}, guard = new Set((H.moves[y] || {}).shield || []);
      for (const pid of m.steal || []) { const ok = !guard.has(pid); events.push({ type: "steal", by: x, on: y, pid, ok }); if (ok) takes.push({ by: x, from: y, pid, slot: before[y].indexOf(pid) }); }
      for (const pid of m.jinx || []) { const ok = !guard.has(pid); events.push({ type: "jinx", by: x, on: y, pid, ok }); if (ok) mult[pid] = (mult[pid] || 1) * R.jinx; }
    }
    for (const k of takes) if (after[k.from][k.slot] === k.pid) after[k.from][k.slot] = null;
    for (const k of takes) { after[k.by][k.slot] = k.pid; mult[k.pid] = (mult[k.pid] || 1) * R.steal; }
    const kept = new Set(Object.values(after).flat().filter(Boolean));
    const released = Object.values(before).flat().filter((id) => id && !kept.has(id));
    H.result = { events, lineups: after, released, mult, shields: Object.fromEntries(H.pairs.flat().map((t) => [t, (H.moves[t] || {}).shield || []])) };
    H.done = now;
    D.phase = "done"; D.done = now;
  }

  /* ---------- a trivia draft ---------- */
  // D.trivia { sec, cur, ok: { pick: 1 }, bumped: { pick: 1 }, used: [question ids], mine: { team: [question ids] },
  // log: [] }: no manager ever gets the same question twice. Before each pick the
  // team on the clock answers an easy multiple-choice question (ctx.hooks.trivia(D, k) makes it). Right, and the pick
  // clock starts fresh. Wrong, or out of time, and the pick moves to the end of the round: everyone after it in the
  // round moves up one. A pick that was moved has no question. Bots get about four in five right; a manager on
  // autodraft skips the questions.
  const TRIVIA_BOT = 0.8;
  // the question up for pick k, still unanswered
  const triviaUp = (D, k) => { const T = D.trivia, q = T && T.cur; return q && q.k === k && q.ans == null && !T.ok[k] && !T.bumped[k] ? q : null; };
  function triviaAsk(D, ctx, now) {
    const T = D.trivia;
    if (!T || D.phase !== "live" || D.paused) return false;
    const k = nextIndex(D);
    if (k < 0 || T.ok[k] || T.bumped[k] || (T.cur && T.cur.k === k)) return false;
    const t = D.teams[D.order[k]];
    if ((!t.owner && !t.phone) || t.auto) return false;        // bots answer on their own; autodraft skips them
    const make = ctx && ctx.hooks && ctx.hooks.trivia;
    const q = make ? make(D, k) : null;
    // never the same question to the same manager twice (mine: every question each team has been asked; drafts from
    // before it kept only the log)
    const team = D.order[k], mine = (T.mine && T.mine[team]) || [];
    const asked = (x) => mine.includes(x.id) || (T.log || []).some((e) => e.team === team && e.q === x.q);
    if (!q || asked(q)) { T.ok[k] = 1; return false; }
    // a couple of seconds' grace for the question to reach the manager's page
    T.cur = { k, team: D.order[k], at: now, ends: now + (T.sec || 15) * 1000 + 2500, id: q.id, q: q.q, opts: q.opts, c: q.c, ans: null };
    T.used = (T.used || []).concat(q.id).slice(-200);
    T.mine = Object.assign({}, T.mine, { [team]: mine.concat(q.id) });
    return true;
  }
  function triviaAnswer(D, ctx, teamId, choice, now) {
    const c = onClock(D, now), q = c && c.trivia;
    if (!q || q.team !== teamId) return { ok: false, why: "No question for you right now" };
    if (now > q.ends) return { ok: false, why: "Time ran out" };
    q.ans = choice;
    const right = choice === q.c;
    D.trivia.log = (D.trivia.log || []).concat({ k: q.k, team: teamId, q: q.q, a: q.opts[q.c], got: q.opts[choice] != null ? q.opts[choice] : null, ok: right, at: now }).slice(-60);
    if (right) { D.trivia.ok[q.k] = 1; D.clockStart = now; D.trivia.cur = null; return { ok: true, right: true }; }
    triviaMiss(D, ctx, c, now, choice);
    return { ok: true, right: false, answer: q.opts[q.c] };
  }
  // a miss: the pick goes to the end of its round
  function triviaMiss(D, ctx, c, at, choice) {
    const T = D.trivia, k = c.index, n = D.round1.length, end = Math.min(D.order.length - 1, (Math.floor(k / n) + 1) * n - 1);
    if (T.cur && T.cur.k === k && choice == null) T.log = (T.log || []).concat({ k, team: c.team, q: T.cur.q, a: T.cur.opts[T.cur.c], got: null, ok: false, at }).slice(-60);
    if (!T.cur || T.cur.k !== k) T.log = (T.log || []).concat({ k, team: c.team, q: null, ok: false, bot: true, at }).slice(-60);
    T.cur = null;
    // everyone after it in the round moves up one, a pick that was already moved still marked as moved
    const team = D.order[k];
    for (let i = k; i < end; i++) { D.order[i] = D.order[i + 1]; if (T.bumped[i + 1]) T.bumped[i] = 1; else delete T.bumped[i]; delete T.ok[i]; }
    D.order[end] = team;
    T.bumped[end] = 1;
    D.clockStart = at;
    triviaAsk(D, ctx, at);
  }

  /* ---------- picks ---------- */
  function pick(D, ctx, teamId, pid, now, auto) {
    if (D.packs) return packPick(D, ctx, teamId, pid, now, auto);
    const c = onClock(D, now);
    if (!c) return { ok: false, why: "The draft isn't open" };
    if (c.team !== teamId) return { ok: false, why: "It's not your pick" };
    if (c.trivia && !auto) return { ok: false, why: "Answer the question first" };
    const p = ctx.byId[pid];
    const ok = canAdd(D, ctx, teamId, p);
    if (!ok.ok) return ok;
    charge(D, c.index, teamId, now);
    D.board[c.index] = { n: c.pick, team: teamId, pid, at: now, auto: !!auto };
    ctx.own[pid] = teamId;
    ctx.available = ctx.available.filter((x) => x.id !== pid);
    for (const t of D.teams) t.queue = t.queue.filter((x) => x !== pid);
    D.clockStart = now;
    finishIfDone(D, now);
    expireTrades(D, ctx, now);
    triviaAsk(D, ctx, now);
    return { ok: true, pick: c.pick };
  }

  // How much a bot (or an autopick) wants a player: his auction value, a little less for a bench spot while
  // starters are open, nothing for a kicker before the last rounds, and some noise so bots don't all agree.
  // What a team's roster needs right now, worked out once per pick: whether a player fills an open starting slot
  // depends only on his positions, so that answer is kept per position set.
  function needs(D, ctx, teamId) {
    const ids = rosters(D)[teamId];
    const mine = ids.map((id) => ctx.byId[id]).filter(Boolean);
    const filled = assign(ctx.sport, mine, D.lineup).filter(Boolean).length;
    const lateOpen = D.lineup.filter((s) => (ctx.sport.slots[s] || []) !== "*" && ctx.sport.late.some((x) => (ctx.sport.slots[s] || []).includes(x))).length;
    const memo = new Map();
    const fills = (p) => {
      const k = S.positions(p).join("/");
      if (!memo.has(k)) memo.set(k, assign(ctx.sport, mine.concat(p), D.lineup).filter(Boolean).length > filled);
      return memo.get(k);
    };
    // before the prospect rounds, their spots aren't the bench's to fill
    const proLeft = D.prospects && !D.carry && !prospectRound(D, nextIndex(D)) ? D.prospects.rounds - prospectPicks(D, teamId).length : 0;
    // for a football bench: how many of each position he has, the lineup spots only that position fills, and the teams
    // his running backs play for (a backup behind his own starter is a handcuff)
    const have = {}, ded = {}, rbTeams = new Set();
    for (const p of mine) { const k = S.positions(p)[0]; have[k] = (have[k] || 0) + 1; if (k === "RB" && p.t) rbTeams.add(p.t); }
    for (const sl of D.lineup) { const v = ctx.sport.slots[sl]; if (v !== "*" && v && v.length === 1) ded[v[0]] = (ded[v[0]] || 0) + 1; }
    return { left: sizeOf(D, teamId) - ids.length - proLeft, openStarters: D.lineup.length - filled, lateOpen, fills, have, ded, rbTeams,
      urgency: D.packs && D.phase === "live" ? packUrgency(D, ctx, teamId, mine) : null };
  }
  /* A football bench the way real drafters fill one: one backup at a position with a single lineup spot (a second
     quarterback or tight end) is fine, a third is wasted; running backs and receivers are where the depth goes, and a
     backup running back behind one of your own starters (a handcuff) is worth a little more. */
  const FOOTBALL = new Set(["nfl", "cfb"]);
  function benchDepth(ctx, p, need) {
    if (!FOOTBALL.has(ctx.sport.key) || !need.have) return 1;
    const k = S.positions(p)[0], d = need.ded[k] || 0, extra = (need.have[k] || 0) - d;
    if (!d || extra < 0 || S.isLate(ctx.sport, p)) return 1;
    let m = d === 1 ? (extra === 0 ? 0.6 : 0.12) : extra < d ? 1 : Math.pow(0.7, extra - d + 1);
    if (k === "RB" && p.t && need.rbTeams.has(p.t)) m *= 1.15;
    return m;
  }
  // In a pack draft a position can run out. For a team's open spots that only one position can fill (its TE, its QB):
  // how short that position is, as the teams still needing one against the players left at it in the packs to come.
  function packUrgency(D, ctx, teamId, mine) {
    const t = packTurnNow(D);
    if (t < 0) return null;
    const { q } = packAt(D, t), main = (p) => S.positions(p)[0];
    const supply = {};
    for (let x = q; x < D.packs.cards.length; x++) for (const ids of D.packs.cards[x]) for (const id of ids) if (ctx.own[id] == null && ctx.byId[id]) supply[main(ctx.byId[id])] = (supply[main(ctx.byId[id])] || 0) + 1;
    const openOwn = (team) => {
      const ros = rosters(D)[team].map((id) => ctx.byId[id]).filter(Boolean), got = assign(ctx.sport, ros, D.lineup), out = {};
      D.lineup.forEach((sl, i) => { const v = ctx.sport.slots[sl]; if (!got[i] && v !== "*" && v.length === 1) out[v[0]] = (out[v[0]] || 0) + 1; });
      return out;
    };
    const demand = {};
    for (const team of D.round1) for (const [pos, k] of Object.entries(openOwn(team))) demand[pos] = (demand[pos] || 0) + k;
    const mineOpen = teamId != null ? openOwn(teamId) : {};
    // a position with a single lineup spot (QB, TE): a third of the way in, take one the first time it's there
    const single = {};
    for (const sl of D.lineup) { const v = ctx.sport.slots[sl]; if (v !== "*" && v.length === 1) single[v[0]] = (single[v[0]] || 0) + 1; }
    const late = t >= D.rounds / 3;
    return (pos) => (mineOpen[pos] ? Math.min(3, (demand[pos] || 0) / Math.max(1, supply[pos] || 0)) + (late && single[pos] === 1 ? 2 : 0) : 0);
  }
  function worth(D, ctx, teamId, p, r, need) {
    const N = need || needs(D, ctx, teamId), { left, openStarters, lateOpen, fills, urgency } = N;
    const fillsStarter = fills(p);
    // a mystery card is worth what its tier and position go for: nobody, bots included, knows who it is
    const myst = D.packs && D.packs.mystery && D.packs.mystery[p.id] && D.phase === "live";
    let w = myst ? D.packs.est[p.id] : (p.$ || 0) + Math.max(0, p.vor || 0) / ctx.maxVor;
    if (S.isLate(ctx.sport, p)) {
      if (left > lateOpen + 1) w *= 0.05;
    }
    if (!fillsStarter && openStarters > 0) w *= left <= openStarters + 1 ? 0.1 : 0.75;
    // late in a draft values bottom out at a dollar or less (or go negative): the penalty also takes a flat amount off,
    // so a third tight end at $1 still loses to a $0 receiver, and a negative value only gets pushed further down
    if (!fillsStarter && !D.packs) { const m = benchDepth(ctx, p, N); if (m !== 1) w = (w >= 0 ? w * m : w / Math.max(0.05, m)) - (1 - m) * 1.5; }
    // a pack draft can't count on a position coming back around: fill the lineup first
    // the scarcer a position he alone can fill, the sooner a bot takes one while it's there
    // kickers and defenses still wait for the last rounds: there are plenty to go around
    const waits = S.isLate(ctx.sport, p) && left > lateOpen + 1;
    if (priced(D) && D.phase === "live") {
      // with price tags a card is worth what it adds over what it costs, the cost weighed by how tight the money is
      // (money left at the end buys nothing, so a team that's flush pays up), plus a bonus for filling the lineup
      const m = packMoney(D, teamId), par = D.packs.budget / sizeOf(D);
      const beta = 0.85 * Math.max(0.35, Math.min(2.2, par / Math.max(0.5, m.per)));
      const urg = urgency ? urgency(S.positions(p)[0]) : 0;
      w = w - beta * (D.packs.price[p.id] || 1) + (waits ? -5 : fillsStarter ? 0.35 * w + 1 + 20 * urg : openStarters > 0 ? -1000 : 0);
      if (r) w += (r() - 0.5) * 4;
      if (ctx.hooks.worth) w = ctx.hooks.worth(D, D.teams[teamId], p, w, ctx);
      return w;
    }
    if (D.packs && !waits) w = fillsStarter ? w * (1.4 + (urgency ? 6 * urgency(S.positions(p)[0]) : 0)) + 1 + (urgency ? 20 * urgency(S.positions(p)[0]) : 0) : openStarters > 0 ? w * 0.02 : w;
    // Hard Cap: a bot weighs the price against what's left per open spot. A bargain is worth a bit more, a contract
    // that eats several spots' worth of room a lot less, the tighter the money the more so
    if (D.hardCap && p.sal != null && w > 0) {
      const room = D.hardCap.line - payroll(D, ctx, teamId), per = room / Math.max(1, left);
      w *= Math.max(0.25, Math.min(1.25, Math.pow(Math.max(per, D.hardCap.min) / Math.max(p.sal, D.hardCap.min), 0.3)));
    }
    if (r) w *= 0.85 + r() * 0.3;
    if (ctx.hooks.worth) w = ctx.hooks.worth(D, D.teams[teamId], p, w, ctx);
    return w;
  }

  // The pick a team gets when its clock runs out: its queue first, then the best fit.
  function autoChoice(D, ctx, teamId, r) {
    const team = D.teams[teamId];
    for (const id of team.queue || []) { const p = ctx.byId[id]; if (p && canAdd(D, ctx, teamId, p).ok) return p; }
    // the prospect rounds: the best prospect left on the board (a rookie with no board rank goes by his overall rank)
    if (prospectRound(D, nextIndex(D))) {
      const score = (p) => (p.prk != null ? p.prk : Math.max(1, (p.rank || 999) / 4)) * (r ? 0.85 + r() * 0.3 : 1);
      const cand = ctx.available.filter((p) => S.isProspect(D.prospects.rule, p)).map((p) => [p, score(p)]).sort((a, b) => a[1] - b[1]);
      for (const [p] of cand) if (canAdd(D, ctx, teamId, p).ok) return p;
      return null;
    }
    let best = null, bw = -Infinity;
    const need = needs(D, ctx, teamId);
    // a manager's own board (team.board, from the Rankings page): the first player on it his roster has a use for
    // (no kicker while starters are open, no bench player while a starting slot he can't fill waits), so it follows
    // his order without taking a third quarterback
    if (team.board && team.board.length) {
      const base = (p) => (p.$ || 0) + Math.max(0, p.vor || 0) / ctx.maxVor;
      let first = null;
      for (const id of team.board) {
        const p = ctx.byId[id];
        if (!p || ctx.own[id] != null || !canAdd(D, ctx, teamId, p).ok) continue;
        first = first || p;
        const b = base(p);
        if (b <= 0 || worth(D, ctx, teamId, p, null, need) / b >= 0.7) return p;
      }
      if (first) return first;
    }
    for (const p of ctx.available.slice(0, 300)) {
      const w = worth(D, ctx, teamId, p, r, need);
      if (w > bw && canAdd(D, ctx, teamId, p).ok) { bw = w; best = p; }
    }
    if (best) return best;
    return ctx.available.find((p) => canAdd(D, ctx, teamId, p).ok) || null;
  }

  // Moves the draft forward to `now`: bots pick after a short delay, a manager whose clock ran out gets an
  // autopick stamped at the moment it expired.
  // A trade offer stops the clock so the manager can read it. D.offerHold: "clock" (the default) holds the draft
  // while the manager on the clock has an offer open, "all" holds it for any manager's offer, "off" never holds.
  // Each offer holds once, for up to HOLD_MAX, and the draft picks up where it was when the offer is answered.
  const HOLD_MAX = 90e3;
  function offerHold(D, now) {
    if (D.type === "auction" || D.phase !== "live") return false;
    const mode = D.offerHold || "clock", c = onClock(D, now);
    const open = (T) => T.status === "pending" && !isBot(D.teams[T.to]) && (mode === "all" || (c && T.to === c.team));
    if (D.hold) {
      const T = (D.trades || []).find((x) => x.id === D.hold.trade);
      if (!T || !open(T) || now - D.hold.at >= HOLD_MAX) { pause(D, now, false); return true; }
      return false;
    }
    if (mode === "off" || D.paused) return false;
    D.held = D.held || {};
    const T = (D.trades || []).find((x) => open(x) && !D.held[x.id]);
    if (!T) return false;
    D.held[T.id] = 1;
    if (now - T.at >= HOLD_MAX) return false;     // an offer from a while ago (the draft caught up on its own) doesn't stop it
    pause(D, now, true);
    D.hold = { trade: T.id, team: T.to, at: now };
    return true;
  }
  const holdLeft = (D, now) => (D.hold ? Math.max(0, HOLD_MAX - (now - D.hold.at)) : 0);
  function tick(D, ctx, now, max = 1000) {
    // an in-person draft has no clock. A team in the room (D.room, every team unless it's set) picks when the
    // commissioner enters it; a team picking remotely picks from its own device, or its bot does (a bot, or autodraft).
    // An in-person auction moves only when the commissioner records a sale.
    if (D.inPerson && D.type === "auction") return 0;
    if (D.type === "auction") return D.auction.dutch ? dutchTick(D, ctx, now, max) : auctionTick(D, ctx, now, max);
    if (D.packs) return packTick(D, ctx, now, max);
    offerHold(D, now);
    let n = 0;
    while (n < max && D.phase === "live" && !D.paused) {
      const c = onClock(D, now);
      if (!c) break;
      const team = D.teams[c.team];
      if (inRoom(D, c.team)) break;
      if (!isBot(team) && !D.offered[c.index]) { D.offered[c.index] = true; if (botOffer(D, ctx, c, Math.min(now, D.clockStart))) { offerHold(D, now); if (D.paused) break; } }
      if (D.trivia && !D.trivia.ok[c.index] && !D.trivia.bumped[c.index]) {
        if (!team.owner) {
          // a bot answers after its delay, and gets about four in five right
          const at = D.clockStart + D.botDelay;
          if (now < at) break;
          if (hash01(`${D.seed}:trivia:${c.index}:${c.team}`) >= TRIVIA_BOT) { triviaMiss(D, ctx, c, at, null); n++; continue; }
          D.trivia.ok[c.index] = 1;
        } else if (!team.auto) {
          if (!c.trivia) { if (triviaAsk(D, ctx, now)) n++; else D.trivia.ok[c.index] = 1; continue; }
          if (now < c.trivia.ends) break;
          triviaMiss(D, ctx, c, c.trivia.ends, null); n++; continue;
        }
      }
      const at = isBot(team) ? D.clockStart + D.botDelay : c.deadline;
      if (now < at) break;
      if (isBot(team) && team.owner == null && D.steals) {
        const st = botSteal(D, ctx, c, rng(D.seed + c.index * 37 + 3));
        if (st) { steal(D, ctx, c.team, st.id, at); n++; continue; }
      }
      const p = autoChoice(D, ctx, c.team, rng(D.seed + c.index * 31 + 7));
      if (!p) { charge(D, c.index, c.team, at); D.board[c.index] = { n: c.pick, team: c.team, pid: null, at, auto: true }; D.clockStart = at; finishIfDone(D, at); n++; continue; }
      const res = pick(D, ctx, c.team, p.id, at, true);
      if (!res.ok) break;
      n++;
    }
    return n;
  }

  function undo(D, ctx, now) {
    if (D.type === "auction") {
      const k = D.sales.map((s) => !s.keeper).lastIndexOf(true);
      if (k < 0) return { ok: false, why: "Nothing to undo" };
      const s = D.sales.splice(k, 1)[0];
      D.teams[s.team].budget += s.price;
      D.auction.lot = null; D.phase = "live"; D.clockStart = now; delete D.done;
      // a Dutch auction: he goes back in the pool and comes up again in a later wave
      if (D.auction.wave) {
        const w = D.auction.wave, l = w.lots.find((x) => x.pid === s.pid && x.sold);
        if (l) { delete l.sold; w.sold = Math.max(0, (w.sold || 0) - 1); if (w.ends < w.at + w.len) w.ends = Math.max(w.ends, Math.min(w.at + w.len, now + 5000)); }
      }
      if (ctx) refresh(D, ctx);
      return { ok: true, sale: s };
    }
    let k = -1, at = -Infinity;
    D.board.forEach((pk, i) => { if (pk && !pk.keeper && (pk.at > at || (pk.at === at && i > k))) { at = pk.at; k = i; } });
    if (k < 0) return { ok: false, why: "Nothing to undo" };
    const pk = D.board[k];
    if (pk.steal) {
      const was = D.board.find((x) => x && x.gone && x.stolenAt === k);
      if (was) { was.gone = false; delete was.stolenAt; }
      if (D.extra[k + 1] && !D.board[k + 1]) removePick(D, k + 1);
    }
    D.board[k] = null; D.phase = "live"; D.clockStart = now; delete D.done;
    if (ctx) refresh(D, ctx);
    return { ok: true, pick: pk };
  }
  function refresh(D, ctx) { const c = context(D, ctx.players, ctx.sport, ctx.hooks); Object.assign(ctx, c); }

  /* ---------- auction ---------- */
  const spotsLeft = (D, teamId) => sizeOf(D, teamId) - rosters(D)[teamId].length;
  // The most a team can bid and still have the minimum for every other open spot.
  const maxBid = (D, teamId) => { const left = spotsLeft(D, teamId); return left <= 0 ? 0 : D.teams[teamId].budget - D.auction.minBid * (left - 1); };

  function skipFull(D) {
    const n = D.round1.length;
    for (let i = 0; i < n; i++) {
      const t = D.round1[D.auction.nom % n];
      if (spotsLeft(D, t) > 0) return t;
      D.auction.nom++;
    }
    return null;
  }
  const nominator = (D) => (D.type === "auction" && D.phase === "live" ? D.round1[D.auction.nom % D.round1.length] : null);

  function auctionState(D, now) {
    if (D.type !== "auction" || D.phase !== "live") return null;
    const A = D.auction;
    if (A.dutch) return dutchState(D, now);
    if (A.lot) return { kind: "lot", lot: A.lot, ends: A.lot.ends, left: D.paused ? D.left : A.lot.ends - now };
    const t = nominator(D);
    return { kind: "nominate", team: t, ends: D.clockStart + A.nomClock * 1000, left: D.paused ? D.left : D.clockStart + A.nomClock * 1000 - now };
  }

  function nominate(D, ctx, teamId, pid, amt, now) {
    const st = auctionState(D, now);
    if (!st || st.kind !== "nominate") return { ok: false, why: "Nothing to nominate right now" };
    if (st.team !== teamId) return { ok: false, why: "It's not your nomination" };
    const p = ctx.byId[pid];
    const ok = canAdd(D, ctx, teamId, p);
    if (!ok.ok) return ok;
    amt = Math.max(D.auction.minBid, Math.round(amt || D.auction.minBid));
    if (amt > maxBid(D, teamId)) return { ok: false, why: `You can bid at most $${maxBid(D, teamId)}` };
    D.auction.lot = { pid, by: teamId, bid: amt, team: teamId, ends: now + D.auction.bidClock * 1000, at: now, bids: [[teamId, amt, now]], passed: [] };
    botsRespond(D, ctx, now);
    settle(D, ctx, now);
    return { ok: true };
  }

  function bid(D, ctx, teamId, amt, now) {
    const lot = D.auction && D.auction.lot;
    if (!lot || D.phase !== "live") return { ok: false, why: "Nothing is up for bid" };
    if (D.paused) return { ok: false, why: "The draft is paused" };
    if (now >= lot.ends) return { ok: false, why: "Bidding closed" };
    if (!Number.isFinite(amt) || !Number.isInteger(amt)) return { ok: false, why: "Enter a whole-dollar bid" };
    if (amt <= lot.bid) return { ok: false, why: `The bid is already $${lot.bid}` };
    if (amt > maxBid(D, teamId)) return { ok: false, why: `You can bid at most $${maxBid(D, teamId)}` };
    const ok = canAdd(D, ctx, teamId, ctx.byId[lot.pid]);
    if (!ok.ok) return ok;
    lot.bid = amt; lot.team = teamId; lot.ends = now + D.auction.bidClock * 1000; lot.bids.push([teamId, amt, now]);
    lot.passed = (lot.passed || []).filter((x) => x !== teamId);
    botsRespond(D, ctx, now);
    settle(D, ctx, now);
    return { ok: true };
  }

  // A manager who is out on this player. When every manager who could still bid has passed (bots answer at once),
  // the lot closes in three seconds instead of running out the clock.
  function pass(D, ctx, teamId, now) {
    const lot = D.auction && D.auction.lot;
    if (!lot || D.phase !== "live") return { ok: false, why: "Nothing is up for bid" };
    if (lot.team === teamId) return { ok: false, why: "You have the high bid" };
    lot.passed = lot.passed || [];
    if (!lot.passed.includes(teamId)) lot.passed.push(teamId);
    settle(D, ctx, now);
    return { ok: true };
  }
  function settle(D, ctx, now) {
    const lot = D.auction.lot;
    if (!lot) return;
    const p = ctx.byId[lot.pid];
    const live = D.teams.filter((t) => !isBot(t) && t.id !== lot.team && !(lot.passed || []).includes(t.id) && maxBid(D, t.id) > lot.bid && canAdd(D, ctx, t.id, p).ok);
    if (!live.length) lot.ends = Math.min(lot.ends, now + 3000);
  }

  // A bot's top price: the player's auction value, moved by how much money it has per open spot against the
  // league, how much it needs him, and a little private taste. In a rental league (rentalTop) the price also sets how
  // long he stays, so a bot pays for the starts it would get at each price and stops short of a line that isn't worth
  // crossing.
  function botMax(D, ctx, teamId, p) {
    if (!canAdd(D, ctx, teamId, p).ok) return 0;
    const left = spotsLeft(D, teamId);
    const rich = (D.teams[teamId].budget / left) / Math.max(1, sum(D.teams.map((t) => t.budget)) / Math.max(1, sum(D.teams.map((t) => spotsLeft(D, t.id)))));
    const R = rentalOf(D), style = D.teams[teamId].style;
    const base = worth(D, ctx, teamId, p, null) * (0.85 + 0.3 * hash01(`${D.seed}:${teamId}:${p.id}`)) * styleTaste(D, R, style, p);
    let v = R ? rentalTop(R, base * Math.min(1.35, Math.max(0.6, Math.sqrt(rich))), rentalWeeks(D), maxBid(D, teamId)) : Math.floor(base * Math.min(1.35, Math.max(0.6, Math.sqrt(rich))));
    v = styleCap(D, R, style, teamId, left, v);
    return Math.min(maxBid(D, teamId), Math.max(v, (p.$ || 0) >= 1 && left > 0 ? D.auction.minBid : 0));
  }
  /* A bot's draft style (t.style), so the rental season simulations (tools/rental_sim.mjs) can pit plans against
     each other. No style is the balanced default. "studs" pays up for the stars and fills in around them for a dollar;
     "cheap" stays under the lowest line, so everyone it buys is its own all season; "faab" spends about half the
     budget and keeps the rest for the players who come back on waivers. */
  const STAR_SHARE = 0.12;
  function styleTaste(D, R, style, p) {
    if (style !== "studs") return 1;
    const line = R && R.tiers.length ? R.tiers[0].at : D.auction.budget * STAR_SHARE;
    return (p.$ || 0) >= line * 0.8 ? 2.2 : 0.5;
  }
  function styleCap(D, R, style, teamId, left, v) {
    if (style === "cheap" && R && R.tiers.length) return Math.min(v, R.tiers[R.tiers.length - 1].at - 1);
    if (style === "faab") { const keep = Math.round(D.auction.budget * 0.5), mb = D.auction.minBid || 1; return Math.min(v, Math.max(mb, D.teams[teamId].budget - keep - (left - 1) * mb)); }
    return v;
  }

  /* ---------- rentals ----------
     A rental league (settings.rental, carried on D.season.rental): what a player costs sets how long his team keeps
     him. R = { tiers: [{ at, starts, weeks, round }], rebid }, top price first. A player bought for `at` or more is
     his team's for `starts` weeks in its starting lineup, and for no more than `weeks` weeks on its roster (0: no
     clock), whichever runs out first; then he goes back to waivers. Bought for less than the lowest `at`, he's the
     team's all season. A snake draft goes by round instead: a pick in round `round` or earlier gets that tier.
     One budget: in an auction the draft and the season's waivers share it (league.js create). The league engine
     counts the starts and lets players go (league.js leaseWeek). */
  const RENTAL_MAX_TIERS = 5;
  // presets, as shares of the budget (at) and snake rounds, tuned on season simulations (tools/rental_sim.mjs: ten-team
  // NFL auctions on one $200 budget, bots drafting four plans against each other, 400 seasons a table). What came out:
  //  - every tiered clock used to end before the playoffs (12 weeks at most in a 14-week season), so contenders faded
  //    and teams of cheap all-season players, cash in hand for the stars coming back, won about twice their share of
  //    titles. Now only the cheapest buys (under 1% of the budget: $1 of $200) are all season, and the cheapest tier
  //    runs into the playoffs (12 starts in 15 weeks)
  //  - with deals getting shorter late (shrink, now on by default), stars bought late with saved cash are short rentals
  //  - Softer: balanced drafting wins most (75% playoffs, 13% titles), stars-and-$1-players is viable but not the best
  //    plan (26%, 8%), saving half for waivers 23%, 14%; teams keep 93% of their lineup into the playoffs (was 79%).
  //    Standard and Steep cost stars more; Steep's top line is now one stars still clear
  const RENTAL_PRESETS = {
    softer: { label: "Softer", tiers: [[0.12, 7, 10, 2], [0.06, 10, 13, 5], [0.01, 12, 15, 10]] },
    standard: { label: "Standard", tiers: [[0.15, 5, 8, 2], [0.08, 8, 11, 5], [0.01, 12, 15, 10]] },
    steep: { label: "Steep", tiers: [[0.2, 4, 6, 1], [0.11, 6, 9, 3], [0.05, 9, 12, 6], [0.01, 12, 15, 10]] },
  };
  function rentalPreset(key, budget) {
    const pr = RENTAL_PRESETS[key] || RENTAL_PRESETS.softer, b = Math.max(1, budget || 200);
    return { preset: RENTAL_PRESETS[key] ? key : "softer", tiers: pr.tiers.map(([f, starts, weeks, round]) => ({ at: Math.max(2, Math.round(f * b)), starts, weeks, round })), rebid: false, scale: true, shrink: true, playoffs: "run" };
  }
  // a commissioner's table, cleaned: whole numbers, sorted top price first, no two tiers at one price, a clock at least
  // as long as the starts (or none), rounds that climb as prices fall
  function rentalRules(r) {
    if (!r || !Array.isArray(r.tiers)) return null;
    const int = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : d);
    const seen = new Set(), tiers = [];
    for (const t of r.tiers.slice().sort((a, b) => (+b.at || 0) - (+a.at || 0))) {
      const at = int(t.at, 1, 100000, null);
      if (at == null || seen.has(at)) continue;
      seen.add(at);
      const starts = int(t.starts, 1, 40, 4), weeks = int(t.weeks, 0, 60, 0);
      tiers.push({ at, starts, weeks: weeks && weeks < starts ? starts : weeks, round: int(t.round, 0, 40, 0) });
      if (tiers.length >= RENTAL_MAX_TIERS) break;
    }
    if (!tiers.length) return null;
    // a cheaper tier's rounds can't end before a pricier tier's
    for (let i = 1; i < tiers.length; i++) if (tiers[i].round && tiers[i - 1].round && tiers[i].round < tiers[i - 1].round) tiers[i].round = tiers[i - 1].round;
    return Object.assign({ tiers, rebid: !!r.rebid, scale: r.scale !== false, shrink: !!r.shrink, playoffs: r.playoffs === "stop" ? "stop" : "run" }, r.preset && RENTAL_PRESETS[r.preset] ? { preset: r.preset } : { preset: "custom" });
  }
  // Late in a season a price buys less: after week 1 every line shrinks with the share of the season left (R.scale,
  // on unless set false), so in week 12 of 16 a $150 line is $47. Lines stay whole dollars, top first, a dollar apart
  // at least; the tiers keep their starts and clocks (and `base`, the draft-day line).
  // Deals can shrink too (R.shrink, off unless set): every line's starts and clock shrink by the same share, at least one
  // start and a clock no shorter than its starts, so a late top-line claim stays a short rental instead of the rest of
  // the season. Off, a deal can't outlast the season anyway, so late on every line buys the rest of it.
  function rentalAt(R, week, total) {
    if (!R || !R.tiers || (R.scale === false && !R.shrink) || !(week > 1) || !(total > 0)) return R;
    const f = Math.max(0.05, Math.min(1, (total - week + 1) / total));
    const tiers = [];
    let last = Infinity;
    for (const t of R.tiers) {
      const at = R.scale === false ? t.at : Math.min(last - 1, Math.max(1, Math.round(t.at * f)));
      if (at < 1) break;
      const x = Object.assign({}, t, { at, base: t.base || t.at });
      if (R.shrink) {
        x.starts = Math.max(1, Math.round(t.starts * f));
        if (t.weeks) x.weeks = Math.max(x.starts, Math.round(t.weeks * f));
        x.baseStarts = t.baseStarts || t.starts;
      }
      tiers.push(x);
      last = at;
    }
    return Object.assign({}, R, { tiers, week });
  }
  const rentalOf = (D) => (D && D.season && D.season.rental && D.season.format !== "guillotine" ? rentalRules(D.season.rental) : null);
  // the deal a price (o.price) or a snake round (o.round) gets: a tier, or null for all season
  function rentalTerms(R, o) {
    if (!R || !R.tiers || !o) return null;
    if (o.round != null) { for (const t of R.tiers.filter((x) => x.round).sort((a, b) => a.round - b.round)) if (o.round <= t.round) return t; return null; }
    const p = +o.price || 0;
    for (const t of R.tiers) if (p >= t.at) return t;
    return null;
  }
  const rentalLabel = (t) => (!t ? "All season" : `${t.starts} start${t.starts === 1 ? "" : "s"}${t.weeks ? ` in ${t.weeks} weeks` : ""}`);
  // the next line above a price: { at, tier } or null
  function rentalNext(R, price) {
    const up = R && R.tiers ? R.tiers.filter((t) => t.at > price).sort((a, b) => a.at - b.at)[0] : null;
    return up ? { at: up.at, tier: up } : null;
  }
  // how many weeks a season deal has to cover (the regular season and a short postseason)
  const rentalWeeks = (D) => Math.max(4, ((D.season && D.season.weeks) || 14) + 2);
  // the share of a full season a tier is worth
  const rentalShare = (t, W) => (!t ? 1 : Math.min(1, Math.min(t.starts, t.weeks || Infinity, W) / W));
  // the most a bidder who values a full season at `full` pays, counting up from $1: each price buys its tier's share
  // of the season (the money left over buys players later, so it's worth a little more than its share)
  function rentalTop(R, full, W, limit) {
    const lines = [1].concat(R.tiers.map((t) => t.at).sort((a, b) => a - b));
    let best = 0;
    for (let i = 0; i < lines.length; i++) {
      const lo = lines[i], hi = i + 1 < lines.length ? lines[i + 1] - 1 : Infinity;
      if (limit < lo) break;
      const v = full * (rentalTerms(R, { price: lo }) ? Math.min(1, rentalShare(rentalTerms(R, { price: lo }), W) * 1.25) : 1);
      if (v < lo) break;
      best = Math.min(hi, Math.floor(v), limit);
      if (v < hi) break;
    }
    return best;
  }
  // who each drafted player went to and for what: { pid: { price } } in an auction, { pid: { round } } in turn
  function rentalDraft(D) {
    const out = {};
    if (D.type === "auction") { for (const s of D.sales || []) if (s && s.pid && !s.gone) out[s.pid] = { price: s.price || 0 }; return out; }
    (D.board || []).forEach((pk, k) => { if (pk && pk.pid && !pk.gone && !pk.keeper) out[pk.pid] = { round: slotInfo(D, k).round }; });
    return out;
  }

  // Bots bid by proxy: the bot with the highest top price leads at one dollar over the next best price.
  function botsRespond(D, ctx, now) {
    const lot = D.auction.lot;
    const p = ctx.byId[lot.pid];
    const tops = D.teams.filter((t) => isBot(t)).map((t) => [t.id, botMax(D, ctx, t.id, p)]).filter(([, m]) => m > 0);
    const leaderHuman = !isBot(D.teams[lot.team]);
    const field = tops.slice();
    if (leaderHuman) field.push([lot.team, lot.bid, true]);
    field.sort((a, b) => b[1] - a[1] || (a[2] ? -1 : 1));
    const top = field[0];
    if (!top || top[2]) return;                                    // a manager holds the high bid
    const second = field[1] ? field[1][1] : 0;
    const price = Math.min(top[1], Math.max(top[0] === lot.team ? lot.bid : lot.bid + 1, second + 1));
    if (price <= lot.bid && top[0] === lot.team) return;
    if (price <= lot.bid) return;
    lot.bid = price; lot.team = top[0]; lot.ends = now + D.auction.bidClock * 1000; lot.bids.push([top[0], price, now]);
  }

  /* An in-person auction (D.inPerson): the room does the bidding out loud and the commissioner records each sale as it
     happens, in any order: this player, to this team, for this price. The usual checks still hold (a roster spot for
     him, and no more than the team can bid while keeping $1 for each spot left). */
  function record(D, ctx, teamId, pid, price, now) {
    if (D.type !== "auction" || D.auction.dutch) return { ok: false, why: "Only an auction records sales" };
    if (D.phase !== "live") return { ok: false, why: "The draft isn't open" };
    const p = ctx.byId[pid];
    if (!p || ctx.own[pid] != null) return { ok: false, why: "He's already taken" };
    const t = D.teams[teamId];
    if (!t) return { ok: false, why: "Pick a team" };
    const ok = canAdd(D, ctx, teamId, p);
    if (!ok.ok) return ok;
    if (!Number.isInteger(price) || price < D.auction.minBid) return { ok: false, why: `Enter a whole-dollar price of at least $${D.auction.minBid}` };
    if (price > maxBid(D, teamId)) return { ok: false, why: `${t.name} can spend at most $${maxBid(D, teamId)}` };
    D.auction.lot = { pid, by: teamId, bid: price, team: teamId, ends: now, at: now, bids: [[teamId, price, now]], passed: [] };
    sell(D, ctx, now);
    return { ok: true };
  }
  /* Contract years (D.auction.contracts): a bot signs a bargain for as long as it can, a fair price for about half
     that, and an overpay for one year. A manager's sale starts at 1 year and is his to change (setYears) until the
     draft is over; the room asks right after he wins. */
  function botYears(D, ctx, pid, price) {
    const max = D.auction.contracts.max, p = ctx && ctx.byId[pid], worth = p ? p.$ || 0 : 0;
    if (max <= 1) return 1;
    const ratio = price > 0 ? worth / price : 2;
    return ratio >= 1.15 ? max : ratio >= 0.85 ? Math.max(1, Math.ceil(max / 2)) : 1;
  }
  function signYears(D, ctx, sale) {
    if (!D.auction || !D.auction.contracts) return;
    const t = D.teams[sale.team];
    if (t && isBot(t)) sale.years = botYears(D, ctx, sale.pid, sale.price);
    else { sale.years = 1; sale.ask = true; }
  }
  function setYears(D, teamId, pid, years) {
    const C = D.auction && D.auction.contracts;
    if (!C) return { ok: false, why: "This league has no contracts" };
    const sale = D.sales.find((x) => x.pid === pid && x.team === teamId && !x.keeper);
    if (!sale) return { ok: false, why: "That's not one of your auction wins" };
    if (D.phase === "done") return { ok: false, why: "Contracts lock when the draft ends" };
    const y = years | 0;
    if (y < 1 || y > C.max) return { ok: false, why: `Pick 1 to ${C.max} years` };
    sale.years = y; delete sale.ask;
    return { ok: true };
  }
  function sell(D, ctx, at) {
    const lot = D.auction.lot;
    D.sales.push({ team: lot.team, pid: lot.pid, price: lot.bid, at, by: lot.by });
    signYears(D, ctx, D.sales[D.sales.length - 1]);
    D.teams[lot.team].budget -= lot.bid;
    for (const t of D.teams) t.queue = t.queue.filter((x) => x !== lot.pid);
    D.auction.lot = null; D.auction.nom++;
    D.clockStart = at;
    refresh(D, ctx);
    if (!finishIfDone(D, at)) skipFull(D);
  }

  function auctionTick(D, ctx, now, max) {
    let n = 0;
    while (n < max && D.phase === "live" && !D.paused) {
      const A = D.auction;
      if (A.lot) {
        if (now < A.lot.ends) break;
        sell(D, ctx, A.lot.ends); n++; continue;
      }
      const t = skipFull(D);
      if (t == null) { finishIfDone(D, now); break; }
      const team = D.teams[t];
      const at = isBot(team) ? D.clockStart + D.botDelay : D.clockStart + A.nomClock * 1000;
      if (now < at) break;
      const r = rng(D.seed + D.sales.length * 17 + 3);
      const queued = (team.queue || []).map((id) => ctx.byId[id]).find((p) => p && canAdd(D, ctx, t, p).ok);
      const p = queued || autoChoice(D, ctx, t, r);
      if (!p) { A.nom++; D.clockStart = at; n++; continue; }
      nominate(D, ctx, t, p.id, A.minBid, at);
      n++;
    }
    return n;
  }


  /* ---------- Dutch auction ---------- */
  /* An auction turned upside down: nobody bids. Players come up in waves (auction.dutch.size at a time), each at well
     over his value, and every price falls on the same clock until someone claims him. The first claim wins at the
     price showing; waiting saves money and risks losing him. Budgets, the $1-a-spot guard (maxBid), keepers and the
     results are the auction's.

     auction.dutch = { pace ("fast", "std" or "slow": each wave's clock is sized to its priciest player, dutchLen), size (players a wave: about one for every two teams unless set), fall (seconds a wave's prices take
       to reach the floor), gap (seconds a wave shows before its prices move: 10), mult (the opening price, as a multiple of his value), passed: { pid: times unsold } }
     auction.wave  = { n, at (when prices start to fall), ends, len, wait, lots: [{ pid, start, sold: { team, price, at } }], sold }
     A claimed player stays in his wave, marked sold, until it ends; when the last one goes it ends three seconds later.
     pace "drip" is the slow sale: one wave of every draftable player, falling for dutch.window seconds; managers
     leave standing orders (order); when the window closes, open spots are filled at the minimum from who's left.
     The fall is quick at the top, slow around his value (where the standoff is) and quick again to the $1 floor.
     A player nobody claims comes back in a later wave at a lower opening price. A wave that sells no one is a dead
     wave: every team with an open spot is handed its best fit at the minimum, so the draft always ends. */
  const DUTCH_LINGER = 3000;
  /* Pace. A fixed clock is wrong at both ends: a $170 star loses $7 a second, too fast to time, and a $3 player
     takes as long to lose $2. Dollars a second can't be constant either (a $25 player would be gone in five seconds).
     So a wave's clock grows with the square root of its priciest opening price: k seconds times that root, between
     min and max. At Standard a $90 opener gets 38 seconds and moves about a dollar a second around his value; a $34
     opener gets 23; a $3 wave gets 6. The look before prices move (dutchWait) scales the same way, up to
     dutch.gap seconds for the stars and three for the last waves. */
  const DUTCH_PACES = { fast: { label: "Fast", k: 3, min: 5, max: 55 }, std: { label: "Standard", k: 4, min: 6, max: 75 }, slow: { label: "Slow", k: 5.5, min: 8, max: 100 } };
  const dutchTop = (lots) => Math.max(...lots.map((l) => l.start));
  function dutchLen(R, lots) {
    const P = DUTCH_PACES[R.pace];
    if (!P) return R.fall * 1000;
    return Math.round(Math.max(P.min, Math.min(P.max, P.k * Math.sqrt(dutchTop(lots))))) * 1000;
  }
  const dutchWait = (R, lots) => (DUTCH_PACES[R.pace] ? Math.max(Math.min(3, R.gap), Math.min(R.gap, Math.round(Math.sqrt(dutchTop(lots))))) : R.gap) * 1000;
  /* The fall: a quick first step off the opening price (nobody pays 135% of value), then 60% of the clock spent
     between about 117% and 78% of his value, where the standoff is, then a fast run to the floor. */
  const DUTCH_CURVE = [[0, 1], [0.15, 0.87], [0.75, 0.58], [1, 0]];     // [share of the clock gone, share of (start - floor) left]
  const dclamp = (x, d, lo, hi) => { const v = Number(x); return x == null || !Number.isFinite(v) ? d : Math.max(lo, Math.min(hi, v)); };
  // players a wave when the commissioner hasn't said: three (four in a big league), so a wave fits on a phone with
  // room to think. The last waves, all at the minimum opening price, come up two at a time as many (dutchWave).
  const dutchSize = (teams) => ((teams || 8) > 10 ? 4 : 3);
  function dutchRules(o, teams) {
    o = o || {};
    // pace: each wave's clock is set from its priciest player (dutchLen). A draft made with a fixed `fall` and no
    // pace keeps one length for every wave.
    // "drip" is the slow sale: one wave holding every draftable player, falling for `window` seconds (two days
    // unless set), so nobody has to be online together. Managers leave a price on a player (order) and the sale
    // claims him for them when he gets there.
    const drip = o.pace === "drip";
    const pace = drip ? "drip" : DUTCH_PACES[o.pace] ? o.pace : o.fall != null ? undefined : "std";
    return { window: drip ? Math.round(dclamp(o.window, 48 * 3600, 60, 14 * 86400)) : undefined, size: Math.round(dclamp(o.size, dutchSize(teams), 1, 20)), fall: Math.round(dclamp(o.fall, 30, 10, 120)), pace,
      gap: Math.round(dclamp(o.gap, 10, 0, 30)), mult: Math.round(dclamp(o.mult, drip ? 1.2 : 1.35, 1.1, 2.5) * 100) / 100, passed: {} };
  }
  const dutchOn = (D) => !!(D && D.auction && D.auction.dutch);
  const formatOf = (D) => (dutchOn(D) ? "dutch" : D.type);
  const dutchShare = (u) => {
    if (u <= 0) return 1;
    for (let i = 1; i < DUTCH_CURVE.length; i++) { const [u0, s0] = DUTCH_CURVE[i - 1], [u1, s1] = DUTCH_CURVE[i]; if (u <= u1) return s0 + (s1 - s0) * ((u - u0) / (u1 - u0)); }
    return 0;
  };
  // the clock a paused wave is stopped at
  const dutchNow = (D, now) => { const w = D.auction.wave; return D.paused && D.left != null && w ? w.ends - D.left : now; };
  // What a lot costs at a moment: whole dollars, never under the minimum bid.
  function dutchPrice(D, lot, now) {
    const w = D.auction.wave, floor = D.auction.minBid;
    if (!w || !lot) return null;
    const u = w.len > 0 ? (dutchNow(D, now) - w.at) / w.len : 1;
    return Math.max(floor, Math.round(floor + (lot.start - floor) * dutchShare(Math.min(1, u))));
  }
  // The first moment a lot costs `target` or less (Infinity when it never gets there).
  function dutchWhen(D, lot, target) {
    const w = D.auction.wave, floor = D.auction.minBid;
    if (target < floor) return Infinity;
    if (lot.start <= floor) return w.at;
    const share = (target + 0.499 - floor) / (lot.start - floor);
    if (share >= 1) return w.at;
    for (let i = 1; i < DUTCH_CURVE.length; i++) {
      const [u0, s0] = DUTCH_CURVE[i - 1], [u1, s1] = DUTCH_CURVE[i];
      if (share >= s1) return w.at + Math.ceil(w.len * (u0 + (u1 - u0) * ((s0 - share) / (s0 - s1))));
    }
    return w.ends;
  }
  const dutchOpen = (D, ctx) => D.teams.filter((t) => spotsLeft(D, t.id) > 0);
  // The next wave: the best players left that somebody can still roster.
  function dutchWave(D, ctx, at) {
    const A = D.auction, R = A.dutch, open = dutchOpen(D, ctx);
    if (!open.length) return null;
    const lots = [], low = A.minBid + 2, drip = R.pace === "drip";
    const pool = ctx.available.slice().sort((a, b) => (b.$ || 0) - (a.$ || 0) || a.rank - b.rank);
    // the slow sale: half again as many players as there are open spots, so there's choice to the end
    let size = drip ? Math.ceil(sum(open.map((t) => spotsLeft(D, t.id))) * 1.5) : R.size;
    for (const p of pool) {
      if (lots.length >= size) break;
      if (!open.some((t) => canAdd(D, ctx, t.id, p).ok)) continue;
      const cut = Math.pow(0.75, (R.passed || {})[p.id] || 0);
      const start = Math.max(low, Math.ceil(Math.max(1, p.$ || 0) * R.mult * cut));
      // the bargain waves: once the best player left opens at the minimum, twice as many come up at a time
      if (!lots.length && start <= low && DUTCH_PACES[R.pace]) size = Math.max(size, Math.min(6, size * 2));
      lots.push({ pid: p.id, start });
    }
    if (!lots.length) return null;
    const len = drip ? R.window * 1000 : dutchLen(R, lots), wait = drip ? Math.min(R.gap, 10) * 1000 : dutchWait(R, lots);
    A.wave = { n: (A.waves || 0) + 1, at: at + wait, ends: at + wait + len, len, wait, lots, sold: 0 };
    A.waves = A.wave.n;
    return A.wave;
  }
  function dutchState(D, now) {
    const A = D.auction, w = A.wave;
    if (!w) return { kind: "wave", drip: A.dutch.pace === "drip", wave: null, n: (A.waves || 0) + 1, open: false, lots: [], left: null, ends: null };
    const t = dutchNow(D, now), open = t >= w.at;
    return { kind: "wave", drip: A.dutch.pace === "drip", wave: w, n: w.n, open, opens: w.at, ends: w.ends, left: D.paused ? D.left : (open ? w.ends : w.at) - now, total: open ? w.len : w.wait,
      unsold: w.lots.filter((l) => !l.sold).length, lots: w.lots.map((l) => (l.sold ? { pid: l.pid, start: l.start, price: l.sold.price, sold: l.sold } : { pid: l.pid, start: l.start, price: open ? dutchPrice(D, l, now) : l.start })) };
  }
  function dutchSell(D, ctx, teamId, lot, price, at, auto, ord) {
    const w = D.auction.wave;
    const sale = { team: teamId, pid: lot.pid, price, at, wave: w ? w.n : undefined, from: lot.start };
    if (auto) sale.auto = true;
    if (ord) sale.order = true;                           // bought by a manager's standing order, not a click
    D.sales.push(sale);
    signYears(D, ctx, sale);
    D.teams[teamId].budget -= price;
    for (const t of D.teams) { t.queue = t.queue.filter((x) => x !== lot.pid); if (t.orders) delete t.orders[lot.pid]; }
    // he stays in the wave, marked sold, so the room can show who got him until the wave is over; once the last one
    // goes, the wave lingers three seconds and closes
    if (w) {
      const l = w.lots.find((x) => x.pid === lot.pid);
      if (l) l.sold = { team: teamId, price, at };
      w.sold = (w.sold || 0) + 1;
      if (w.lots.every((x) => x.sold)) w.ends = Math.min(w.ends, at + DUTCH_LINGER);
    }
    refresh(D, ctx);
    if (finishIfDone(D, at)) D.auction.wave = null;
  }
  // A bot waits for its price. Nobody pushes a Dutch price up, so a bot shades under what it thinks he's worth and
  // the room's first claim lands around his value, not over it; late in a draft with money left over, the market's
  // heat lifts everyone's number, the way an auction's last stars go for more.
  // How hot the market is: the money still to be spent for each dollar of value still to be bought. Over 1, there's
  // more money than talent left and prices should run above value; under 1, the room has overspent.
  function dutchHeat(D, ctx) {
    const min = D.auction.minBid, spots = sum(D.teams.map((t) => spotsLeft(D, t.id)));
    if (!spots) return 1;
    const money = sum(D.teams.map((t) => Math.max(0, t.budget - spotsLeft(D, t.id) * min)));
    const value = sum(ctx.available.map((p) => p.$ || 0).sort((a, b) => b - a).slice(0, spots).map((v) => Math.max(0, v - min)));
    return Math.max(0.85, Math.min(1.6, value > 0 ? money / value : 1.6));
  }
  function dutchTarget(D, ctx, teamId, p, heat, per) {
    if (!canAdd(D, ctx, teamId, p).ok) return 0;
    const left = spotsLeft(D, teamId), min = D.auction.minBid;
    if (left <= 0) return 0;
    // per: the league's money for each open spot (dutchNext works it out once for a whole pass)
    const rich = (D.teams[teamId].budget / left) / Math.max(1, per || sum(D.teams.map((t) => t.budget)) / Math.max(1, sum(D.teams.map((t) => spotsLeft(D, t.id)))));
    // 76% to 100% of what he's worth to this team: every bot waits for some discount, so the room's first claim comes
    // around his value and a manager who wants him has to go a little early
    const want = worth(D, ctx, teamId, p, null) * (0.76 + 0.24 * hash01(`${D.seed}:dutch:${teamId}:${p.id}`)) * (heat || 1) * Math.min(1.2, Math.max(0.8, Math.sqrt(rich)));
    return Math.max(min, Math.min(maxBid(D, teamId), Math.floor(want)));
  }
  // The next bot claim in this wave: { team, lot, at }. Worked out once per sale (every sale moves budgets and needs).
  const dutchMemo = new WeakMap();
  function dutchNext(D, ctx) {
    const w = D.auction.wave, sig = `${w.n}:${D.sales.length}:${w.at}:${D.auction.ordv || 0}`, min = D.auction.minBid;
    const m = dutchMemo.get(D);
    if (m && m.sig === sig) return m.next;
    const lag = Math.min(D.botDelay || 0, w.len * 0.1), heat = dutchHeat(D, ctx);
    const per = sum(D.teams.map((t) => t.budget)) / Math.max(1, sum(D.teams.map((t) => spotsLeft(D, t.id))));
    const bots = D.teams.filter((t) => spotsLeft(D, t.id) > 0);
    let next = null;
    for (const lot of w.lots) {
      const p = ctx.byId[lot.pid];
      if (!p || lot.sold) continue;
      for (const t of bots) {
        let tg, from = w.at + lag;
        if (isBot(t)) tg = dutchTarget(D, ctx, t.id, p, heat, per);
        else {
          // a manager's standing order: his at this price or less, from the moment the order went in
          const o = t.orders && t.orders[lot.pid];
          if (!o || !canAdd(D, ctx, t.id, p).ok) continue;
          tg = Math.min(o.p, maxBid(D, t.id)); from = Math.max(w.at, o.at || 0);
          if (tg < min) continue;
        }
        if (!tg) continue;
        const at = Math.max(dutchWhen(D, lot, tg), from);
        if (at > w.ends) continue;
        if (!next || at < next.at || (at === next.at && tg > next.tg)) next = { team: t.id, lot, at, tg, ord: !isBot(t) };
      }
    }
    dutchMemo.set(D, { sig, next });
    return next;
  }
  // The wave is over: unsold players go back (cheaper next time), and a wave that sold no one hands every team with
  // an open spot its best fit at the minimum.
  function dutchClose(D, ctx, at) {
    const A = D.auction, w = A.wave, R = A.dutch;
    R.passed = R.passed || {};
    for (const l of w.lots) if (!l.sold) R.passed[l.pid] = (R.passed[l.pid] || 0) + 1;
    const dead = !w.sold, drip = R.pace === "drip";
    A.wave = null; D.clockStart = at;
    if (drip) {
      // the sale is over: every open spot is filled from who's left, at the minimum, a team at a time in draft order
      for (let go = true; go && D.phase === "live";) {
        go = false;
        for (const t of D.round1) {
          if (D.phase !== "live" || spotsLeft(D, t) <= 0) continue;
          const p = autoChoice(D, ctx, t, rng(D.seed + D.sales.length * 17 + 5));
          if (!p) continue;
          dutchSell(D, ctx, t, { pid: p.id, start: A.minBid }, A.minBid, at, true); go = true;
        }
      }
      if (D.phase === "live") { D.phase = "done"; D.done = at; }
      return;
    }
    if (dead) {
      for (const t of D.round1) {
        if (D.phase !== "live" || spotsLeft(D, t) <= 0) continue;
        const p = autoChoice(D, ctx, t, rng(D.seed + D.sales.length * 17 + 5));
        if (!p) continue;
        dutchSell(D, ctx, t, { pid: p.id, start: A.minBid }, A.minBid, at, true);
      }
      // nobody could be handed anyone: there's no one left to draft
      if (D.phase === "live" && !ctx.available.some((p) => dutchOpen(D, ctx).some((t) => canAdd(D, ctx, t.id, p).ok))) { D.phase = "done"; D.done = at; }
    }
    finishIfDone(D, at);
  }
  function dutchTick(D, ctx, now, max) {
    let n = 0;
    while (n < max && D.phase === "live" && !D.paused) {
      const A = D.auction;
      if (!A.wave) {
        if (finishIfDone(D, now)) break;
        if (!dutchWave(D, ctx, D.clockStart)) { D.phase = "done"; D.done = now; break; }
        n++; continue;
      }
      const w = A.wave;
      if (now < w.at) break;
      const nx = dutchNext(D, ctx);
      if (nx && nx.at <= Math.min(now, w.ends)) { dutchSell(D, ctx, nx.team, nx.lot, dutchPrice(D, nx.lot, nx.at), nx.at, false, nx.ord); n++; continue; }
      if (now < w.ends) break;
      dutchClose(D, ctx, w.ends); n++;
    }
    return n;
  }
  /* A standing order: "he's mine at $price or less". It fires the moment his price gets there (or right away, at the
     price showing, when it's already under), ahead of any claim made after that moment, as long as he fits the roster
     and the budget guard allows it then. price 0 or null takes the order off. Orders can go in before the draft
     starts. teams[i].orders = { pid: { p, at } }. */
  function order(D, ctx, teamId, pid, price, now) {
    if (!dutchOn(D) || D.phase === "done") return { ok: false, why: "The sale is over" };
    const t = D.teams[teamId], p = ctx.byId[pid];
    if (!t || !p) return { ok: false, why: "No such player" };
    t.orders = t.orders || {};
    D.auction.ordv = (D.auction.ordv || 0) + 1;
    const v = Math.floor(Number(price) || 0);
    if (v <= 0) { delete t.orders[pid]; return { ok: true, off: true }; }
    if (ctx.own[pid] != null) return { ok: false, why: `${D.teams[ctx.own[pid]].name} has him` };
    if (v < D.auction.minBid) return { ok: false, why: `The least a player can go for is $${D.auction.minBid}` };
    if (v > t.budget) return { ok: false, why: `You have $${t.budget}` };
    t.orders[pid] = { p: v, at: now };
    if (D.phase === "live" && !D.paused) dutchTick(D, ctx, now, 50);
    return { ok: true, price: v, got: ctx.own[pid] === teamId };
  }
  // A manager takes a player at the price showing. Bots that would have claimed first already have (the tick runs
  // up to this moment before the claim counts).
  function claim(D, ctx, teamId, pid, now) {
    if (!dutchOn(D) || D.phase !== "live") return { ok: false, why: "Nothing is up for sale" };
    if (D.paused) return { ok: false, why: "The draft is paused" };
    dutchTick(D, ctx, now, 50);
    const w = D.auction.wave, lot = w && w.lots.find((l) => l.pid === pid && !l.sold);
    if (D.phase !== "live" || !lot) return { ok: false, why: ctx.own[pid] != null ? `${D.teams[ctx.own[pid]].name} got there first` : "He's not in this wave" };
    if (now < w.at) return { ok: false, why: "Prices haven't started falling yet" };
    if (now >= w.ends) return { ok: false, why: "That wave is over" };
    const p = ctx.byId[pid];
    const ok = canAdd(D, ctx, teamId, p);
    if (!ok.ok) return ok;
    const price = dutchPrice(D, lot, now);
    if (price > maxBid(D, teamId)) return { ok: false, why: `You can spend at most $${maxBid(D, teamId)} on one player` };
    dutchSell(D, ctx, teamId, lot, price, now);
    return { ok: true, price };
  }


  /* ---------- white elephant ---------- */
  // a steal setting in range, or its default
  function stealMult(x, d, lo, hi) { const v = Number(x); return x == null || !Number.isFinite(v) ? d : Math.max(lo, Math.min(hi, Math.round(v * 100) / 100)); }
  // What a stolen player and a golden pick score. Drafts made before the tax have neither (1).
  const taxOf = (D) => (D.steals && D.steals.tax != null ? D.steals.tax : 1);
  const goldenOf = (D) => (D.steals && D.steals.golden != null ? D.steals.golden : 1);
  // Every tagged player on a roster now: { pid: { mult, kind: "stolen" | "golden" } }. A player stolen after a golden
  // pick is just stolen; one stolen twice is taxed once.
  function tags(D) {
    const out = {};
    if (!D || !D.steals) return out;
    const tax = taxOf(D), gold = goldenOf(D);
    (D.board || []).forEach((x, i) => {
      if (!x || !x.pid || x.gone) return;
      if (x.steal && tax !== 1) out[x.pid] = { mult: tax, kind: "stolen" };
      else if (!x.steal && D.extra && D.extra[i] && gold !== 1) out[x.pid] = { mult: gold, kind: "golden" };
    });
    return out;
  }
  const tagMults = (D) => Object.fromEntries(Object.entries(tags(D)).map(([k, t]) => [k, t.mult]));
  // Every board entry that ever held this player, and how many times he's been stolen.
  const stealsOf = (D, pid) => D.board.filter((x) => x && x.pid === pid && x.steal).length;
  const stealsLeft = (D, teamId) => (D.steals ? D.steals.perTeam - D.board.filter((x) => x && x.steal && x.team === teamId).length : 0);
  const activeEntry = (D, pid) => D.board.find((x) => x && x.pid === pid && !x.gone);
  function stealsOpen(D, k) {
    if (!D.steals) return false;
    return slotInfo(D, k).round <= D.rounds - D.steals.lastRounds;
  }
  // Can the team on the clock take this player off another roster right now?
  function canSteal(D, ctx, teamId, pid, now) {
    if (!D.steals) return { ok: false, why: "No steals in this draft" };
    const c = onClock(D, now);
    if (!c) return { ok: false, why: "The draft isn't open" };
    if (c.team !== teamId) return { ok: false, why: "It's not your pick" };
    if (!stealsOpen(D, c.index)) return { ok: false, why: `No steals in the last ${D.steals.lastRounds} rounds` };
    const p = ctx.byId[pid], from = ctx.own[pid];
    if (!p || from == null) return { ok: false, why: "Nobody has him to steal" };
    if (from === teamId) return { ok: false, why: "He's already yours" };
    if (stealsLeft(D, teamId) <= 0) return { ok: false, why: `You've used all ${D.steals.perTeam} steals` };
    const e = activeEntry(D, pid);
    if (e && e.keeper) return { ok: false, why: `${p.n} is a keeper` };
    if (stealsOf(D, pid) >= D.steals.freeze) return { ok: false, why: `${p.n} is frozen: stolen ${D.steals.freeze} times` };
    const mk = D.extra[c.index];
    if (mk && mk.forbid === pid) return { ok: false, why: `You can't steal ${p.n} straight back` };
    return fitsRoster(D, ctx, teamId, p);
  }
  // A new pick slot right after index j, for `team`. Everything keyed by pick index past j moves up one.
  function insertPick(D, j, team, info) {
    D.order.splice(j, 0, team); D.board.splice(j, 0, null);
    const shift = (obj) => { const out = {}; for (const [k, v] of Object.entries(obj || {})) out[+k >= j ? +k + 1 : k] = v; return out; };
    D.extra = shift(D.extra); D.via = shift(D.via); D.offered = shift(D.offered);
    for (const x of D.board) if (x && x.stolenAt != null && x.stolenAt >= j) x.stolenAt++;
    D.extra[j] = info;
  }
  function removePick(D, j) {
    D.order.splice(j, 1); D.board.splice(j, 1);
    const shift = (obj) => { const out = {}; for (const [k, v] of Object.entries(obj || {})) { if (+k === j) continue; out[+k > j ? +k - 1 : k] = v; } return out; };
    D.extra = shift(D.extra); D.via = shift(D.via); D.offered = shift(D.offered);
  }
  function steal(D, ctx, teamId, pid, now) {
    const ok = canSteal(D, ctx, teamId, pid, now);
    if (!ok.ok) return ok;
    const c = onClock(D, now), from = ctx.own[pid], e = activeEntry(D, pid);
    charge(D, c.index, teamId, now);
    e.gone = true; e.stolenAt = c.index;
    D.board[c.index] = { n: c.pick, team: teamId, pid, at: now, steal: true, from };
    insertPick(D, c.index + 1, from, { from: teamId, forbid: pid, at: now });
    // board entries after the new slot keep their own pick numbers in sync
    D.board.forEach((x, i) => { if (x) x.n = i + 1; });
    for (const t of D.teams) t.queue = t.queue.filter((x) => x !== pid);
    D.clockStart = now;
    D.log.push({ kind: "steal", at: now, team: teamId, from, pid });
    refresh(D, ctx);
    return { ok: true, from, pick: c.pick };
  }
  // A bot steals when a drafted player is worth clearly more to it than the best one left, and some bots are greedier
  // than others.
  function botSteal(D, ctx, c, r) {
    if (!stealsOpen(D, c.index)) return null;
    if (stealsLeft(D, c.team) <= 0) return null;
    // greedier bots steal more, and everyone steals more as the good players dry up
    const greed = 0.15 + 0.5 * hash01(`${D.seed}:greed:${c.team}`);
    if (r() > (greed + 0.05) * (0.25 + slotInfo(D, c.index).round / D.rounds)) return null;
    const best = autoChoice(D, ctx, c.team, null);
    const bw = best ? worth(D, ctx, c.team, best, null) : 0;
    let pickP = null, pw = -Infinity;
    for (const [id, t] of Object.entries(ctx.own)) {
      if (t === c.team) continue;
      const p = ctx.byId[id];
      if (!p || !canSteal(D, ctx, c.team, id, D.clockStart).ok) continue;
      const w = worth(D, ctx, c.team, p, null);
      if (w > pw) { pw = w; pickP = p; }
    }
    const tax = taxOf(D);
    if (tax >= 1) return pickP && pw > bw * (1.7 - greed * 0.6) + 2 ? pickP : null;
    // With a tax, weigh points, not auction dollars: the tax takes a share of what he scores, so a stolen player is
    // worth his value over replacement less the taxed share of his points. Need (an open starting spot) carries over
    // from worth(). Steal when that beats the best new player by a margin.
    const base = (p) => (p.$ || 0) + Math.max(0, p.vor || 0) / ctx.maxVor;
    const need = (p, w) => (base(p) > 0 ? w / base(p) : 1);
    const pts = (p, w, t) => Math.max(0, (p.vor || 0) - (1 - t) * (p.v || 0)) * need(p, w);
    let sp = null, sv = -Infinity;
    for (const [id, t] of Object.entries(ctx.own)) {
      if (t === c.team) continue;
      const p = ctx.byId[id];
      if (!p || !canSteal(D, ctx, c.team, id, D.clockStart).ok) continue;
      const v = pts(p, worth(D, ctx, c.team, p, null), tax);
      if (v > sv) { sv = v; sp = p; }
    }
    const bv = best ? pts(best, bw, 1) : 0;
    return sp && sv > bv * (1.2 - greed * 0.25) + 3 ? sp : null;
  }

  /* ---------- mystery packages ---------- */
  // What each pick is worth before the draft: the auction dollars of the k-th best player, plus a dollar so a late
  // pick still counts for something. Without a player pool, a curve with the same shape.
  function pickCurve(players, total) {
    const vals = (players || []).map((p) => Math.max(0, p.$ || 0)).sort((a, b) => b - a);
    return Array.from({ length: total }, (_, k) => (k < vals.length ? vals[k] : 0) + 1);
  }
  // with no player list to price picks from: the same top-heavy shape as auction values (see value.js)
  const defaultCurve = (total) => Array.from({ length: total }, (_, k) => 1 + 70 * Math.max(0, 1 - k / Math.max(1, total * 0.6)) ** 2);
  function spreadOf(tots) { const mean = sum(tots) / tots.length; return mean ? (Math.max(...tots) - Math.min(...tots)) / mean : 0; }

  // Deals n packages of R picks: a random split, then swaps between the richest team and the others (the swap that
  // closes their gap closest to halfway) until the richest and poorest are within `tolerance` of the average. Each
  // swap shrinks the spread of totals, so it always stops; a few fresh shuffles keep the best deal.
  function dealPackages(n, R, curve, seed, opts = {}) {
    const N = n * R, tol = opts.tolerance == null ? 0.01 : opts.tolerance;
    let best = null;
    for (let tryN = 0; tryN < (opts.restarts || 8); tryN++) {
      const r = rng(seed * 7 + tryN * 977 + 13);
      const idx = [...Array(N).keys()];
      for (let i = N - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
      const packs = Array.from({ length: n }, (_, t) => idx.slice(t * R, (t + 1) * R));
      const tot = packs.map((ks) => sum(ks.map((k) => curve[k])));
      const trySwap = (a, b, gap) => {          // move value gap/2 from team a to team b
        let bi = -1, bj = -1, be = Infinity;
        for (let i = 0; i < R; i++) for (let j = 0; j < R; j++) {
          const g = curve[packs[a][i]] - curve[packs[b][j]];
          if (g <= 1e-9 || g >= gap - 1e-9) continue;
          const e = Math.abs(g - gap / 2);
          if (e < be) { be = e; bi = i; bj = j; }
        }
        if (bi < 0) return false;
        const g = curve[packs[a][bi]] - curve[packs[b][bj]];
        [packs[a][bi], packs[b][bj]] = [packs[b][bj], packs[a][bi]];
        tot[a] -= g; tot[b] += g;
        return true;
      };
      for (let it = 0; it < 5000; it++) {
        if (spreadOf(tot) <= tol) break;
        const order = [...Array(n).keys()].sort((a, b) => tot[b] - tot[a]);
        let moved = false;
        for (let x = 0; x < n && !moved; x++) for (let y = n - 1; y > x && !moved; y--) moved = trySwap(order[x], order[y], tot[order[x]] - tot[order[y]]);
        if (!moved) break;
      }
      const sp = spreadOf(tot);
      if (!best || sp < best.spread) best = { packs: packs.map((ks) => ks.slice().sort((a, b) => a - b)), tots: tot.slice(), spread: sp };
      if (sp <= tol) break;
    }
    return best;
  }
  function applyDeal(D, deal) {
    deal.packs.forEach((ks, t) => ks.forEach((k) => (D.order[k] = t)));
    D.mystery.packs = deal.packs;
    D.mystery.tots = deal.tots.map((v) => Math.round(v * 10) / 10);
    D.mystery.spread = deal.spread;
  }

  // The bot-draft check: deal a few sets of packages, let bots draft each one, and keep the deal where the bot teams
  // finished closest together. Every deal already balances on paper; this catches the ones where the way the picks
  // cluster (three picks in a row, a long wait) makes one package play better than the others.
  function fairDeal(D, players, sport, hooks, opts = {}) {
    if (D.type !== "mystery" || D.phase !== "setup") return null;
    const n = D.teams.length, tries = opts.tries || 5, out = [];
    let best = null;
    for (let i = 0; i < tries; i++) {
      const deal = dealPackages(n, D.rounds, D.mystery.curve, D.seed + 101 * i, { tolerance: D.mystery.tolerance });
      const T = JSON.parse(JSON.stringify(D));
      applyDeal(T, deal);
      T.teams.forEach((t) => { t.auto = true; t.queue = []; });
      T.botDelay = 0; T.botOffers = false; T.trading = false;
      const ctx = context(T, players, sport, hooks);
      start(T, 0); tick(T, ctx, 1e13, 100000);
      const scores = standings(T, ctx).map((r) => r.score);
      const range = Math.max(...scores) - Math.min(...scores);
      out.push(range);
      if (!best || range < best.range) best = { deal, range, i };
    }
    applyDeal(D, best.deal);
    const sorted = out.slice().sort((a, b) => a - b);
    D.mystery.test = { tries, kept: best.i, range: best.range, median: sorted[Math.floor(sorted.length / 2)], worst: sorted[sorted.length - 1] };
    return D.mystery.test;
  }

  // Can `viewer` see who owns pick k? Packages stay sealed until the draft starts. With reveal "own" you see your
  // own picks at the start and everyone else's once they're on the clock.
  function seen(D, k, viewer) {
    if (D.type !== "mystery" || D.board[k] || D.mystery.reveal === "now") return true;
    if (D.phase === "setup") return false;
    if (D.mystery.reveal === "start" || D.phase === "done") return true;
    if (viewer != null && D.order[k] === viewer) return true;
    const id = pickId(k);                       // a pick you traded away, or saw in a deal you made, stays known
    if (viewer != null && (D.trades || []).some((T) => T.status === "accepted" && (T.from === viewer || T.to === viewer) && (T.give.includes(id) || T.get.includes(id)))) return true;
    const next = nextIndex(D);
    return next >= 0 && k <= next;
  }

  /* ---------- trades during the draft ---------- */
  const PICK = "pick:";
  const isPickId = (x) => String(x).startsWith(PICK);
  const pickId = (k) => PICK + k;
  const pickIdx = (x) => +String(x).slice(PICK.length);
  function pickLabel(D, k) {
    if (D.type === "mystery") return `Pick ${k + 1}`;
    const si = slotInfo(D, k);
    return si.makeup ? `${si.round}.M` : `${si.round}.${si.inRound}`;
  }
  // A team's picks still to make, and its players so far.
  const picksOf = (D, teamId) => D.order.map((t, k) => (t === teamId && !D.board[k] ? k : -1)).filter((k) => k >= 0);

  // A pick's worth now: the auction dollars of the player you'd expect to be left when it comes up, plus a dollar.
  function pickValue(D, ctx, k) {
    const made = D.board.filter(Boolean).length;
    if (!ctx._pv || ctx._pv.made !== made) ctx._pv = { made, vals: ctx.available.map((p) => Math.max(0, p.$ || 0)).sort((a, b) => b - a) };
    let ahead = 0;
    for (let i = 0; i < k; i++) if (!D.board[i]) ahead++;
    return (ctx._pv.vals[ahead] || 0) + 1;
  }
  const assetValue = (D, ctx, id) => (isPickId(id) ? pickValue(D, ctx, pickIdx(id)) : ((ctx.byId[id] && ctx.byId[id].$) || 0) + 1);
  const sideValue = (D, ctx, ids) => sum((ids || []).map((id) => assetValue(D, ctx, id)));

  // Is this trade legal right now? Both teams still own what they'd send, nothing is a pick already made, and after
  // the swap each team can still fit its players and picks on its roster and fill its starting lineup.
  function tradeCheck(D, ctx, t) {
    if (!D.trading) return { ok: false, why: "Trades are off in this draft" };
    if (D.phase === "done") return { ok: false, why: "The draft is over" };
    if (D.type === "mystery" && D.phase === "setup" && D.mystery.reveal !== "now") return { ok: false, why: "Packages are sealed until the draft starts" };
    if (t.from === t.to || !D.teams[t.from] || !D.teams[t.to]) return { ok: false, why: "Pick a team to trade with" };
    const give = t.give || [], get = t.get || [];
    if (!give.length || !get.length) return { ok: false, why: "Add something from each side" };
    const R = rosters(D);
    const owns = (team, id) => (isPickId(id) ? D.order[pickIdx(id)] === team && !D.board[pickIdx(id)] : R[team].includes(id));
    for (const id of give) if (!owns(t.from, id)) return { ok: false, why: `${D.teams[t.from].name} no longer has ${label(D, ctx, id)}` };
    for (const id of get) if (!owns(t.to, id)) return { ok: false, why: `${D.teams[t.to].name} no longer has ${label(D, ctx, id)}` };
    for (const [team, out, inn] of [[t.from, give, get], [t.to, get, give]]) {
      const ps = R[team].filter((id) => !out.includes(id)).concat(inn.filter((id) => !isPickId(id))).map((id) => ctx.byId[id]).filter(Boolean);
      const picks = picksOf(D, team).filter((k) => !out.includes(pickId(k))).length + inn.filter(isPickId).length;
      const name = D.teams[team].name;
      // (a rookie draft's rosters are long on purpose and cut back at week 1)
      if (!D.carry && ps.length + picks > sizeOf(D)) return { ok: false, why: `${name} wouldn't have room for everyone` };
      const open = D.lineup.length - assign(ctx.sport, ps, D.lineup).filter(Boolean).length;
      if (open > picks) return { ok: false, why: `${name} couldn't fill its starting lineup` };
      for (const [pos, max] of Object.entries(D.posMax || {})) if (ps.filter((q) => S.positions(q).every((x) => x === pos)).length > max) return { ok: false, why: `${name} would have more than ${max} at ${pos}` };
      if (D.hardCap) {
        const pay = ps.reduce((s, q) => s + (q.sal || 0), 0);
        if (pay + picks * D.hardCap.min > D.hardCap.line) return { ok: false, why: `${name} would be over the ${S.money(D.hardCap.line)} line` };
      }
    }
    if (ctx.hooks.tradeCheck) { const c = ctx.hooks.tradeCheck(D, t, ctx); if (c && !c.ok) return c; }
    return { ok: true };
  }
  // Every team starts with exactly one pick per roster spot, so a 2-for-1 would leave someone with too many. The team
  // getting more pieces adds its latest picks until the counts match: the usual way leagues even these out.
  function balance(D, t) {
    const give = (t.give || []).slice(), get = (t.get || []).slice(), added = [];
    const fill = (team, side, need) => {
      const ks = picksOf(D, team).filter((k) => !side.includes(pickId(k))).reverse();
      for (const k of ks.slice(0, need)) { side.push(pickId(k)); added.push({ team, id: pickId(k) }); }
    };
    if (get.length > give.length) fill(t.from, give, get.length - give.length);
    else if (give.length > get.length) fill(t.to, get, give.length - get.length);
    return Object.assign({}, t, { give, get, added });
  }
  const label = (D, ctx, id) => (isPickId(id) ? pickLabel(D, pickIdx(id)) : (ctx.byId[id] || { n: "a player" }).n);

  // A bot takes a deal that gets it a little more value than it sends, by an amount that varies from bot to bot.
  function botAnswer(D, ctx, t) {
    const recv = sideValue(D, ctx, t.give), send = sideValue(D, ctx, t.get);
    const want = 1.03 + 0.07 * hash01(`${D.seed}:ask:${t.to}`);
    if (recv >= send * want) return { yes: true };
    return { yes: false, why: recv >= send ? "They want a little more" : recv >= send * 0.8 ? "They want more for it" : "Not close for them" };
  }

  function propose(D, ctx, t, now) {
    if (t.balance !== false) t = balance(D, t);
    const c = tradeCheck(D, ctx, t);
    if (!c.ok) return c;
    const T = { id: (D.trades.length ? D.trades[D.trades.length - 1].id : 0) + 1, from: t.from, to: t.to, give: t.give.slice(), get: t.get.slice(),
      note: t.note || "", at: now, status: "pending", by: t.by || null, added: (t.added || []).map((x) => x.id),
      // what each piece was worth when the offer went out, so the record doesn't drift as the draft goes on
      vals: Object.fromEntries(t.give.concat(t.get).map((id) => [id, Math.round(assetValue(D, ctx, id))])) };
    D.trades.push(T);
    if (tradesForThem(D.teams[t.to])) {
      const a = botAnswer(D, ctx, T);
      if (a.yes) { execute(D, ctx, T, now); return { ok: true, trade: T, accepted: true }; }
      T.status = "declined"; T.why = a.why; T.done = now;
      return { ok: true, trade: T, accepted: false, why: a.why };
    }
    return { ok: true, trade: T, pending: true };
  }
  function respond(D, ctx, id, teamId, yes, now) {
    const T = D.trades.find((x) => x.id === id);
    if (!T || T.status !== "pending") return { ok: false, why: "That offer is gone" };
    if (T.to !== teamId) return { ok: false, why: "That offer isn't yours to answer" };
    if (!yes) { T.status = "declined"; T.done = now; return { ok: true, trade: T }; }
    const c = tradeCheck(D, ctx, T);
    if (!c.ok) { T.status = "expired"; T.done = now; return c; }
    execute(D, ctx, T, now);
    return { ok: true, trade: T };
  }
  function cancel(D, id, teamId, now) {
    const T = D.trades.find((x) => x.id === id);
    if (!T || T.status !== "pending" || T.from !== teamId) return { ok: false, why: "That offer is gone" };
    T.status = "canceled"; T.done = now;
    return { ok: true };
  }
  function execute(D, ctx, T, now) {
    const c = onClock(D, now);
    const move = (ids, from, to) => {
      for (const id of ids) {
        if (isPickId(id)) { const k = pickIdx(id); if (D.via[k] == null) D.via[k] = from; D.order[k] = to; if (D.via[k] === to) delete D.via[k]; }
        else { const pk = D.board.find((x) => x && x.pid === id); if (pk) { if (pk.drafter == null) pk.drafter = pk.team; pk.team = to; } }
      }
    };
    move(T.give, T.from, T.to); move(T.get, T.to, T.from);
    T.status = "accepted"; T.done = now;
    if (c && D.order[c.index] !== c.team) D.clockStart = now;     // the pick on the clock changed hands: a fresh clock
    refresh(D, ctx);
    expireTrades(D, ctx, now);
  }
  // Offers that can't happen anymore (a pick was made, an asset moved) close.
  function expireTrades(D, ctx, now) {
    for (const T of D.trades || []) if (T.status === "pending" && !tradeCheck(D, ctx, T).ok) { T.status = "expired"; T.done = now || T.at; }
  }

  // When a manager comes on the clock, a bot that picks later sometimes offers to move up: its next pick plus the
  // cheapest later pick that makes the deal worth it to the manager.
  function botOffer(D, ctx, c, now) {
    if (!D.trading || !D.botOffers) return null;
    const r = rng(D.seed + c.index * 53 + 11);
    if (r() > 0.4) return null;
    let v = pickValue(D, ctx, c.index);
    const bots = D.teams.filter((t) => tradesForThem(t) && t.id !== c.team).map((t) => ({ t, ks: picksOf(D, t.id).filter((k) => k > c.index) })).filter((x) => x.ks.length >= 2 && x.ks[0] - c.index >= 3);
    if (!bots.length) return null;
    bots.sort((a, b) => a.ks[0] - b.ks[0]);
    const pool = bots.slice(0, 4);
    const b = pool[Math.floor(r() * pool.length)];
    const k2 = b.ks[0], v2 = pickValue(D, ctx, k2);
    const mineLast = picksOf(D, c.team).filter((k) => k !== c.index).pop();
    if (mineLast == null) return null;
    v += pickValue(D, ctx, mineLast);                 // the manager adds his last pick to even out the counts
    let k3 = null;
    for (const k of b.ks.slice(1).reverse()) if (v2 + pickValue(D, ctx, k) >= v * 1.04) { k3 = k; break; }
    if (k3 == null || v2 + pickValue(D, ctx, k3) > v * 1.3) return null;
    const t = balance(D, { from: b.t.id, to: c.team, give: [pickId(k2), pickId(k3)], get: [pickId(c.index)], note: "Looking to move up", by: "bot" });
    if (!tradeCheck(D, ctx, t).ok) return null;
    return propose(D, ctx, t, now);
  }

  /* ---------- results ---------- */
  // Each team's best lineup and what it adds up to: summed category z-scores or projected points of its starters.
  function standings(D, ctx) {
    const tg = D.steals ? tagMults(D) : {};
    const rows = rosters(D).map((ids, t) => {
      const ps = ids.map((id) => ctx.byId[id]).filter(Boolean);
      const starters = tidy(ctx.sport, assign(ctx.sport, ps, D.lineup), D.lineup);
      const mult = (S.SHOWDOWN && S.SHOWDOWN.mult) || {};
      const score = sum(starters.map((p, i) => (p ? (p.v || 0) * (mult[D.lineup[i]] || 1) * (tg[p.id] || 1) : 0)));
      const cats = {};
      for (const p of starters.filter(Boolean)) for (const [k, z] of Object.entries(p.zc || {})) cats[k] = (cats[k] || 0) + z;
      const spent = D.type === "auction" ? sum(D.sales.filter((s) => s.team === t).map((s) => s.price)) : null;
      return { team: t, score, starters, bench: ps.filter((p) => !starters.includes(p)), cats, spent };
    });
    const sorted = rows.slice().sort((a, b) => b.score - a.score);
    sorted.forEach((r, i) => { r.rank = i + 1; });
    grades(D, ctx, rows, (S.SHOWDOWN && S.SHOWDOWN.mult) || {}, tg);
    return rows;
  }
  /* Grades are earned, not curved: each team's starters against the league's, measured above what the waiver wire
     would start (the best lineup from the players nobody drafted). A team 12% above the league average there is an
     A+; a league that drafted evenly is mostly B's. edge is that share; why names the position where a team is
     furthest above and below the league's average starter. */
  const GRADE_AT = [[12, "A+"], [8, "A"], [5, "A-"], [2, "B+"], [-2, "B"], [-5, "B-"], [-8, "C+"], [-12, "C"], [-16, "C-"]];
  const gradeFor = (edge) => { for (const [t, g] of GRADE_AT) if (edge >= t) return g; return "D"; };
  function grades(D, ctx, rows, mult, tg) {
    if (!rows.length) return;
    const taken = new Set(rows.flatMap((r) => r.starters.concat(r.bench).filter(Boolean).map((p) => p.id)));
    const pool = ctx.players.filter((p) => !taken.has(p.id) && !p.gone).sort((a, b) => (b.v || 0) - (a.v || 0)).slice(0, Math.max(40, D.lineup.length * 4));
    const wire = assign(ctx.sport, pool, D.lineup);
    const repl = sum(wire.map((p, i) => (p ? (p.v || 0) * (mult[D.lineup[i]] || 1) : 0)));
    const avg = sum(rows.map((r) => r.score)) / rows.length, above = avg - repl;
    // by position: each team's starters at a position against the league's average there
    const posOf = (p) => S.positions(p)[0];
    const byPos = rows.map((r) => { const o = {}; r.starters.forEach((p, i) => { if (p) o[posOf(p)] = (o[posOf(p)] || 0) + (p.v || 0) * (mult[D.lineup[i]] || 1) * (tg[p.id] || 1); }); return o; });
    const allPos = [...new Set(byPos.flatMap((o) => Object.keys(o)))].filter((k) => !((ctx.sport.late || []).includes(k)));
    const posAvg = Object.fromEntries(allPos.map((k) => [k, sum(byPos.map((o) => o[k] || 0)) / rows.length]));
    rows.forEach((r, t) => {
      r.edge = above > 1e-9 && rows.length > 1 ? Math.round((1000 * (r.score - avg)) / above) / 10 : 0;
      r.grade = rows.length > 1 && above > 1e-9 ? gradeFor(r.edge) : "B";
      const gaps = allPos.map((k) => ({ k, d: (byPos[t][k] || 0) - posAvg[k] })).sort((a, b) => b.d - a.d);
      const big = Math.max(1e-9, above / D.lineup.length) * 0.35;   // a third of an average starter's edge, or it's noise
      r.strong = gaps.length && gaps[0].d > big ? gaps[0].k : null;
      r.thin = gaps.length && gaps[gaps.length - 1].d < -big ? gaps[gaps.length - 1].k : null;
      if (r.strong === r.thin) r.thin = null;
    });
  }

  // The draft in a few headlines: the best values and biggest reaches against the rankings (a pick's slot against
  // the player's overall rank; in an auction, his value against his price), each team's best value, and position
  // runs (four or more of one position inside six straight picks). Keepers and kickers/defenses are left out.
  function recap(D, ctx) {
    const sp = ctx.sport, auc = D.type === "auction";
    const made = made_(D).filter((pk) => pk && pk.pid && !pk.keeper && ctx.byId[pk.pid]);
    // a snake pick: how far he went from his rank, against how deep in the draft it was. A player who slides half a
    // round or more counts (falling from 55th to 85th is a steal; 1st going 2nd isn't news), and the same slide counts
    // for more early than late. An auction pick: his value against his price.
    const nT = D.teams.length, near = Math.max(3, Math.ceil(nT / 2));
    const rows = made.map((pk, i) => {
      const p = ctx.byId[pk.pid], at = auc ? i + 1 : pk.n, gap = at - p.rank;
      const diff = auc ? Math.round((p.$ || 0) - pk.price) : Math.abs(gap) >= near ? Math.round((100 * gap) / (at + nT)) : 0;
      return { team: pk.team, pid: pk.pid, at, rank: p.rank, price: auc ? pk.price : null, $: p.$ || 0, slot: auc ? pk.price : null,
        diff, late: !!(sp.late && sp.late.length && S.isLate(sp, p)), pos: S.positions(p)[0] };
    });
    const real = rows.filter((r) => !r.late);
    const steals = real.slice().sort((a, b) => b.diff - a.diff).filter((r) => r.diff > 0).slice(0, 5);
    const reaches = real.slice().sort((a, b) => a.diff - b.diff).filter((r) => r.diff < 0).slice(0, 5);
    const best = {}, worst = {};
    for (const r of real) { if (!best[r.team] || r.diff > best[r.team].diff) best[r.team] = r; if (!worst[r.team] || r.diff < worst[r.team].diff) worst[r.team] = r; }
    const runs = [];
    if (!auc) {
      const seq = made.slice().sort((a, b) => a.n - b.n).map((pk) => S.positions(ctx.byId[pk.pid])[0]);
      for (let i = 0; i + 6 <= seq.length; i++) {
        const win = seq.slice(i, i + 6), pos = win[0], n = win.filter((x) => x === pos).length;
        if (n < 4 || (sp.late || []).includes(pos)) continue;
        const prev = runs[runs.length - 1];
        if (prev && prev.pos === pos && prev.to >= i) { prev.to = i + 5; prev.count = seq.slice(prev.from, prev.to + 1).filter((x) => x === pos).length; continue; }
        runs.push({ pos, from: i, to: i + 5, count: n });
      }
      for (const r of runs) { const ks = made.slice().sort((a, b) => a.n - b.n); r.fromPick = ks[r.from].n; r.toPick = ks[r.to].n; r.of = r.to - r.from + 1; }
    }
    return D.packs ? Object.assign(packRecap(D, ctx, made), { runs: [], auction: false }) : { steals, reaches, best, worst, runs: runs.slice(0, 4), auction: auc };
  }
  // A pack draft's round says which pack a player was in, not what he cost. So a pick is judged by the pack he came
  // from: how many teams passed him by (a steal), and who was still in the pack when he was taken (a reach).
  function packRecap(D, ctx, made) {
    const n = D.round1.length, turnOf = {}, $ = (id) => (ctx.byId[id] ? Math.max(0, ctx.byId[id].$ || 0) : 0);
    for (const pk of made) turnOf[pk.pid] = Math.floor((pk.n - 1) / n);
    const rows = made.filter((pk) => pk.n - 1 < n * (D.rounds || 1e3)).map((pk) => {
      const t = Math.floor((pk.n - 1) / n), seat = (pk.n - 1) % n, { q, j } = packAt(D, t), d = q % 2 === 0 ? 1 : -1;
      const src = (((seat - d * j) % n) + n) % n, pack = D.packs.cards[q][src] || [];
      const left = pack.filter((id) => id !== pk.pid && !(turnOf[id] < t));           // still in the pack when he was taken
      const p = ctx.byId[pk.pid], pos = S.positions(p)[0];
      // the best one left at his position: a team that needed a quarterback didn't reach by taking one
      const top = left.filter((id) => ctx.byId[id] && S.positions(ctx.byId[id])[0] === pos).sort((a, b) => $(b) - $(a))[0];
      return { team: pk.team, pid: pk.pid, at: pk.n, rank: p.rank, $: $(pk.pid), passed: j, price: pk.price, myst: !!(D.packs.mystery && D.packs.mystery[pk.pid]), opener: D.round1[src], tier: (D.packs.tier || {})[pk.pid] || "",
        over: top != null && $(top) > $(pk.pid) ? { pid: top, by: $(top) - $(pk.pid) } : null, late: !!(ctx.sport.late && ctx.sport.late.length && S.isLate(ctx.sport, p)) };
    }).filter((r) => !r.late);
    // a steal: a good player who went around the table; the score is his value, more for every team that passed him
    const steals = rows.filter((r) => r.passed >= 2 && r.$ > 1).map((r) => Object.assign(r, { diff: Math.round(r.$ * r.passed / 2) })).sort((a, b) => b.diff - a.diff).slice(0, 5);
    const reaches = rows.filter((r) => r.over && r.over.by >= 3).map((r) => Object.assign({}, r, { diff: -Math.round(r.over.by) })).sort((a, b) => a.diff - b.diff).slice(0, 5);
    const pulls = rows.filter((r) => r.tier === "chase" || (r.tier === "star" && r.passed === 0)).sort((a, b) => b.$ - a.$).slice(0, 5);
    const best = {}, worst = {};
    for (const r of steals) if (!best[r.team]) best[r.team] = r;
    for (const r of reaches) if (!worst[r.team]) worst[r.team] = r;
    // with price tags: the best buys (value over what was paid), and how each mystery card turned out
    const paid = rows.filter((r) => r.price != null);
    const buys = paid.filter((r) => !r.myst && r.$ - r.price >= 3).sort((a, b) => (b.$ - b.price) - (a.$ - a.price)).slice(0, 5);
    const mysteries = paid.filter((r) => r.myst).sort((a, b) => (b.$ - b.price) - (a.$ - a.price));
    const spent = {};
    for (const r of paid) spent[r.team] = (spent[r.team] || 0) + r.price;
    return { steals, reaches, best, worst, pulls, buys, mysteries, spent, budget: D.packs.budget, pack: true };
  }
  const made_ = (D) => made(D);

  /* ---------- salary cap: no draft ---------- */
  // D.cap { budget, due, bonus }: each team builds one lineup (D.lineup, no bench) under the budget, and a player can
  // be on any number of teams. Entries are sealed on the server until due (the first kickoff), then capReveal makes
  // them the board. A player only one team picked scores D.cap.bonus times (1.25x) for that team.
  // Prices are set once, when the game is made (D.cap.prices), so they can't move under a saved lineup: by projection,
  // like a daily game, in proportion to each projection, from 40% of an even share of the budget to twice it. A
  // captain costs 1.5x. A $50,000 cap prices in $100 steps, like DraftKings; a small one ($100) in whole dollars.
  // The projection is this week's (this matchup), which backtested as well calibrated at every position: over weeks
  // 3 to 10 of 2026, players Sleeper projected for 5 to 8 half-PPR points scored 6.3 to 6.9 on average at every
  // position, and 14 to 17 scored 13.8 to 15.0. So a point costs the same anywhere, and every lineup that spends the
  // cap projects about the same: the edge is in knowing more than the projection.
  // A player ruled out (or doubtful, on IR, suspended) is priced as if healthy, like a real site: the game is often
  // made days before kickoff, and pricing him at the minimum would make him a steal if he's cleared. He shows his tag,
  // and a bot never starts him.
  const capStep = (D) => (D.cap && D.cap.budget >= 5000 ? 100 : 1);
  const HURT = /^(out|o|ir|pup|nfi|sus|suspended|cov|doubtful|d)$/i;
  const capBasis = (p) => (HURT.test(String(p.inj || "").trim()) && p.vHealthy != null ? Math.max(p.v || 0, p.vHealthy) : p.v || 0);
  function capPrices(D, players, sport) {
    const n = D.lineup.length, avg = D.cap.budget / n, step = capStep(D);
    const fit = players.filter((p) => D.lineup.some((sl) => S.fits(sport, p, sl))).map((p) => ({ p, b: capBasis(p) })).sort((a, b) => b.b - a.b);
    if (!fit.length) return {};
    // in proportion to the projection: the player ranked 4n (four lineups deep) costs an even share, a slight premium
    // on the stars (the 1.1 power), from 40% of an even share at the bottom to twice it at the top. A flat price for the
    // whole bottom half (how it was) made a cheap bench player the best buy on the board.
    const ref = fit[Math.min(fit.length - 1, n * 4)].b, out = {};
    const lo = Math.max(step, Math.round((avg * 0.4) / step) * step), hi = Math.round((avg * 2) / step) * step;
    for (const { p, b } of fit) {
      const x = ref > 0 ? avg * Math.pow(Math.max(0, b) / ref, 1.1) : avg;
      out[p.id] = Math.max(lo, Math.min(hi, Math.round(x / step) * step));
    }
    return out;
  }
  // a player with no price (a kicker, or someone added to the pool after the game was made) can't be picked: null
  const capPrice = (D, p) => (!p ? null : D.cap && D.cap.prices ? (D.cap.prices[p.id] == null ? null : D.cap.prices[p.id]) : Math.max(1, Math.round(p.$ || 1)));
  const capCost = (D, p, slot) => { const x = capPrice(D, p), st = capStep(D); return x == null ? null : slot === "CPT" ? Math.round((x * 1.5) / st) * st : x; };
  // $7,800; -$300 when over
  const capMoney = (x) => `${x < 0 ? "-" : ""}$${Math.abs(Math.round(x || 0)).toLocaleString("en-US")}`;
  function capCheck(D, ctx, entry) {
    const lu = D.lineup, budget = D.cap.budget;
    if (!Array.isArray(entry) || entry.length !== lu.length) return { ok: false, why: "Fill every spot in your lineup" };
    const seen = new Set(); let spent = 0;
    for (let i = 0; i < lu.length; i++) {
      const pid = entry[i], p = pid && ctx.byId[pid];
      if (!pid) return { ok: false, why: `Fill your ${lu[i]} spot` };
      if (!p || capPrice(D, p) == null) return { ok: false, why: "One of your players isn't in this game's pool" };
      if (seen.has(pid)) return { ok: false, why: `${p.n} is in your lineup twice` };
      if (!S.fits(ctx.sport, p, lu[i])) return { ok: false, why: `${p.n} can't play ${lu[i]}` };
      seen.add(pid); spent += capCost(D, p, lu[i]);
    }
    if (spent > budget) return { ok: false, why: `That's $${spent}, over the $${budget} cap` };
    const cm = D.season && D.season.confMax;
    if (cm) {
      const by = {};
      for (const pid of entry) { const c = S.confOf(ctx.byId[pid]); if (c) by[c] = (by[c] || 0) + 1; }
      const over = Object.keys(by).find((c) => by[c] > cm);
      if (over) return { ok: false, why: `Only ${cm} starters can come from the ${over}` };
    }
    return { ok: true, spent, left: budget - spent };
  }
  // a lineup for a team with no entry (a bot, or someone who didn't make it): the most value it can afford, slot by
  // slot, one-position slots first, keeping the cheapest price for each spot still to fill, with a little of its own taste
  function capAuto(D, ctx, seed) {
    const r = rng(seed >>> 0), lu = D.lineup, out = Array(lu.length).fill(null), used = new Set();
    const order = lu.map((sl, i) => i).sort((a, b) => (ctx.sport.slots[lu[a]] === "*" ? 99 : ctx.sport.slots[lu[a]].length) - (ctx.sport.slots[lu[b]] === "*" ? 99 : ctx.sport.slots[lu[b]].length));
    let left = D.cap.budget;
    const cm = D.season && D.season.confMax, conf = {};
    // the cheapest player there is, and how much projection a dollar buys on average
    const prices = ctx.players.map((p) => capPrice(D, p)).filter((x) => x != null), minP = prices.length ? Math.min(...prices) : 1;
    const vPer = ctx.players.reduce((a, p) => a + (p.v || 0), 0) / Math.max(1, prices.reduce((a, b) => a + b, 0));
    const hurt = (p) => HURT.test(String(p.inj || "").trim());
    order.forEach((i, k) => {
      const keep = order.length - k - 1;
      // spend toward an even share of what's left, with room to splurge
      const share = (left - keep * minP) / (keep + 1) * (1.3 + r() * 0.6);
      const minLeft = keep * minP;
      const pool = ctx.players.filter((p) => !used.has(p.id) && !hurt(p) && S.fits(ctx.sport, p, lu[i]) && capCost(D, p, lu[i]) != null && capCost(D, p, lu[i]) <= left - minLeft && !(cm && S.confOf(p) && (conf[S.confOf(p)] || 0) >= cm));
      const pick = pool.map((p) => ({ p, s: (p.v || 0) * (0.85 + r() * 0.3) - Math.max(0, capCost(D, p, lu[i]) - share) * vPer })).sort((a, b) => b.s - a.s)[0];
      if (pick) { out[i] = pick.p.id; used.add(pick.p.id); left -= capCost(D, pick.p, lu[i]); const c = S.confOf(pick.p); if (c) conf[c] = (conf[c] || 0) + 1; }
    });
    return out;
  }
  function capReveal(D, ctx, entries, now) {
    if (!D.cap || D.phase !== "setup") return false;
    const lineups = {};
    D.teams.forEach((t, i) => {
      const e = entries && entries[i];
      lineups[i] = e && capCheck(D, ctx, e).ok ? e.slice() : capAuto(D, ctx, (D.seed || 1) + i * 7919);
    });
    D.board = []; D.order = []; let n = 0;
    for (const i of Object.keys(lineups)) for (const pid of lineups[i]) if (pid) { D.board.push({ n: ++n, team: +i, pid, at: now, auto: !(entries && entries[i]) }); D.order.push(+i); }
    const count = {};
    for (const i of Object.keys(lineups)) for (const pid of lineups[i]) if (pid) count[pid] = (count[pid] || 0) + 1;
    D.cap.lineups = lineups;
    D.cap.unique = D.cap.bonus ? Object.keys(count).filter((pid) => count[pid] === 1) : [];
    D.cap.picked = count;
    D.rounds = D.lineup.length; D.bench = 0;
    D.phase = "done"; D.done = now; D.started = D.started || now;
    return true;
  }
  /* ---------- a sealed draft ---------- */
  // D.sealed { due }: everyone ranks players privately by due; then the draft runs itself, each team picking the best
  // player left on its list (bots and anyone without a list take the best player left).
  function sealedRun(D, ctx, lists, now) {
    if (!D.sealed || D.phase !== "setup") return false;
    D.teams.forEach((t, i) => { t.queue = ((lists && lists[i]) || []).filter((pid) => ctx.byId[pid]).slice(0, 400); t.auto = true; });
    D.botDelay = 0;
    start(D, now);
    let t = now;
    for (let k = 0; k < 20000 && D.phase === "live"; k++) { t += 1000; tick(D, ctx, t, 2000); }
    D.teams.forEach((x) => { x.auto = false; });
    D.sealed.ran = now;
    return true;
  }
  return { setYears, botYears, record, inRoom, payroll, capRoom, triviaAsk, triviaAnswer, triviaUp, TRIVIA_BOT, capPrices, capPrice, capCost, capMoney, capStep, capCheck, capAuto, capReveal, sealedRun, dealPacks, packMoney, packPrice, packFor, packAt, packSlot, packTurnNow, HEIST, heistRules, heistFoe, heistLineup, heistMove, heistCheck, heistDefault, heistTick, heistSealed, heistDue, heistIn, heistUnseal, spinOf, wheelFor, respin, respinsLeft, setOrder, recap, FORMATS, REVEALS, NAMES, rng, hash01, makeOrder, create, keep, made, rosters, context, assign, canAdd, onClock, nextPickOf, isBot,
    start, pause, pick, worth, resize, offerHold, holdLeft, HOLD_MAX, autoChoice, tick, undo, maxBid, spotsLeft, nominator, auctionState, nominate, bid, pass, claim, order, dutchOn, formatOf, dutchPrice, dutchRules, dutchSize, DUTCH_PACES, botMax, standings, sizeOf,
    clockLen, thinkTime, bankShare, slotInfo, fitsRoster, prospectRound, prospectPicks, drawOrder, canSteal, steal, stealsOf, stealsLeft, stealsOpen, botSteal, tags, tagMults, taxOf, goldenOf, pickCurve, dealPackages, fairDeal, seen, pickLabel, picksOf, pickValue, pickId, isPickId, pickIdx, assetValue, sideValue,
    tradeCheck, balance, propose, respond, cancel, botAnswer, botOffer,
    RENTAL_PRESETS, RENTAL_MAX_TIERS, rentalPreset, rentalRules, rentalAt, rentalOf, rentalTerms, rentalLabel, rentalNext, rentalShare, rentalTop, rentalDraft, rentalWeeks };
});
