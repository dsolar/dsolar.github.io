// Which roster moves and pick changes make up one trade (used by tools/nba_auto_deals.mjs; tested in
// tests/nba_deal_groups.test.mjs against the 2026 deadline).
//
// The league's transaction log (NBA.com's player movement file, saved into nba/data/moves.json by tools/nba_moves.py)
// gives every player in a trade the same trade number, so a trade is whatever shares one. Without it, the only thing
// to go on is which teams swapped players that day, and on a deadline day that chains everything together: the 18
// trades of Feb. 5, 2026 would have come out as one 30-player deal. So a same-day group of roster moves the log
// doesn't explain is only taken as one trade when it's two or three teams; anything bigger waits for the log.
//
// Log rows: [date, trade number, receiving team, sending team, player slug ("" for a pick or cash), what it was].
// Teams in the log are NBA.com ids less 1610612700.

export const LOG_TEAM = { 37: "ATL", 38: "BOS", 39: "CLE", 40: "NOP", 41: "CHI", 42: "DAL", 43: "DEN", 44: "GSW", 45: "HOU", 46: "LAC",
  47: "LAL", 48: "MIA", 49: "MIL", 50: "MIN", 51: "BRK", 52: "NYK", 53: "ORL", 54: "IND", 55: "PHI", 56: "PHO", 57: "POR", 58: "SAC",
  59: "SAS", 60: "OKC", 61: "TOR", 62: "UTA", 63: "MEM", 64: "WAS", 65: "DET", 66: "CHO" };

const dayNum = (d) => Date.parse(d + "T12:00:00Z") / 864e5;

// moves: roster moves (kind "trade"), log: trade rows, changes: pick ledger changes ({id, from, to, date}),
// hasPlayer(id) / hasTeam(code): what the hub knows, known(move): already graded
// -> [{ date, teams, moves: [{kind, id, from, to}], src: "log" | "roster", owed: [{to, from}], held? }]
export function groupDeals({ moves = [], log = [], changes = [], hasPlayer = () => true, hasTeam = () => true, known = () => false }) {
  const out = [];
  // ---------- trades in the league's log ----------
  const byNo = {};
  for (const r of log) (byNo[r[1]] = byNo[r[1]] || []).push(r);
  const covered = new Set();
  for (const [no, rows] of Object.entries(byNo)) {
    const date = rows.map((r) => r[0]).sort()[0];
    const teams = [...new Set(rows.flatMap((r) => [LOG_TEAM[r[2]], LOG_TEAM[r[3]]]))].filter(Boolean).sort();
    if (!teams.length || !teams.every(hasTeam)) continue;
    const dm = rows.filter((r) => r[4]).map((r) => ({ kind: "p", id: r[4], from: LOG_TEAM[r[3]], to: LOG_TEAM[r[2]] }));
    // every roster move this trade explains (a player flipped twice in a day shows once in the roster feed, from his
    // first team to his last, but is in both trades here)
    for (const m of moves) if (dm.some((x) => x.id === m.id) && Math.abs(dayNum(m.date) - dayNum(date)) <= 3) covered.add(m);
    const players = dm.filter((x) => hasPlayer(x.id));
    // picks and cash the log only calls "draft consideration": who owes whom, for the ledger to fill in
    const owed = rows.filter((r) => !r[4]).map((r) => ({ to: LOG_TEAM[r[2]], from: LOG_TEAM[r[3]] }));
    out.push({ date, teams, moves: players, src: "log", no, owed, dropped: dm.filter((x) => !hasPlayer(x.id)).map((x) => x.id) });
  }
  // ---------- roster moves the log doesn't explain (yet) ----------
  const rest = moves.filter((m) => !covered.has(m) && hasPlayer(m.id) && hasTeam(m.from) && hasTeam(m.to));
  const byDay = {};
  for (const m of rest) (byDay[m.date] = byDay[m.date] || []).push(m);
  for (const [date, ms] of Object.entries(byDay)) {
    const par = {}, find = (x) => (par[x] === undefined || par[x] === x ? (par[x] = x) : (par[x] = find(par[x])));
    for (const m of ms) par[find(m.from)] = find(m.to);
    const groups = {};
    for (const m of ms) (groups[find(m.from)] = groups[find(m.from)] || []).push(m);
    for (const g of Object.values(groups)) {
      const teams = [...new Set(g.flatMap((m) => [m.from, m.to]))].sort();
      const d = { date, teams, moves: g.map((m) => ({ kind: "p", id: m.id, from: m.from, to: m.to })), src: "roster", owed: [] };
      // four or more teams chained on one day is far more likely several trades than one: wait for the league's log
      if (teams.length > 3) d.held = `${teams.length} teams chained on ${date}: waiting for the league's log to split them`;
      out.push(d);
    }
  }
  // ---------- picks: a ledger change between two teams of exactly one trade within three days goes with it ----------
  for (const c of changes) {
    const fits = out.filter((d) => !d.held && d.teams.includes(c.from) && d.teams.includes(c.to) && Math.abs(dayNum(c.date) - dayNum(d.date)) <= 3);
    // two trades between the same teams: the one the log says owed that team something
    const owedFits = fits.filter((d) => d.owed.some((o) => o.to === c.to && o.from === c.from));
    const home = fits.length === 1 ? fits[0] : owedFits.length === 1 ? owedFits[0] : null;
    if (home) home.moves.push({ kind: "k", id: c.id, from: c.from, to: c.to });
  }
  // ---------- keep: nothing already graded; from the roster feed alone, every team sends and gets something (a waiver
  // claim looks like a trade there). The league's log is a trade by its word, even one-way: cash isn't in it, so a
  // salary dump for cash shows a player going one way and nothing back. ----------
  return out.filter((d) => {
    if (d.held) return true;
    if (d.moves.some((m) => m.kind === "p" && known({ ...m, date: d.date }))) return false;
    if (d.src === "log") return d.moves.length > 0 || d.owed.length > 0;
    const sends = (t) => d.moves.some((m) => m.from === t) || d.owed.some((o) => o.from === t);
    const gets = (t) => d.moves.some((m) => m.to === t) || d.owed.some((o) => o.to === t);
    return d.moves.length > 0 && d.teams.every((t) => sends(t) && gets(t));
  });
}
