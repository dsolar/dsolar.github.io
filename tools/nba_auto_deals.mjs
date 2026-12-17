// Real NBA trades, found on their own. Runs after the twice-daily roster pull (tools/nba_moves.py) and adds each new
// trade to nba/data/deals.json, where tools/nba_deals.mjs grades it.
//
// Players: nba/data/moves.json logs every player who goes straight from one team to another between two roster
// snapshots. Moves logged the same day among the same teams are one deal (three-team deals included).
// Picks: the roster feed doesn't carry them, so this keeps a snapshot of who owns every pick (nba/data/pick_owners.json,
// from the hub's own ledger) and logs each change; a pick that changes hands between a deal's teams within three days
// of it goes with the deal. The pick ledger can trail a trade by a day or two, so a deal waits two days before it's
// added. Cash isn't in either feed and isn't counted.
// Skipped: a deal already in deals.json (any of its players, within five days), and one-way moves with nothing coming
// back (a waiver claim looks like a trade to the roster feed).
//
//   node tools/nba_auto_deals.mjs           update the pick snapshot, add new deals
//   node tools/nba_auto_deals.mjs --dry     print what it would add, write nothing
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(ROOT, "tools", "x.mjs"));
const read = (p) => JSON.parse(readFileSync(path.join(ROOT, p), "utf8"));
const opt = (p) => { try { return read(p); } catch { return null; } };
const Hub = require("../nba/hub.js");
for (const f of ["contracts", "league", "season", "offseason", "model"]) require(`../nba/lib/${f}.js`);

const DRY = process.argv.includes("--dry");
const DEALS = "nba/data/deals.json", OWNERS = "nba/data/pick_owners.json";
const today = new Date().toISOString().slice(0, 10);
const dayNum = (d) => Date.parse(d + "T12:00:00Z") / 864e5;

const H = Hub.build({ data: read("celtics/data.json"), stats: opt("hardcap/stats.json") || {}, fixes: opt("hardcap/contracts.json"), live: opt("celtics/live.json"),
  board: opt("draft/nba.json") || {}, picks: read("nba/data/picks.json"), teams: opt("tools/draft_teams.json"), tpes: read("nba/data/tpes.json"),
  exceptions: read("nba/data/exceptions.json"), dead: read("nba/data/dead.json"), darko: opt("nba/data/darko.json"), taxhist: opt("nba/data/taxhist.json"),
  ratings: opt("nba/data/ratings.json"), lineups: opt("nba/data/lineups.json"), frozen: opt("nba/data/frozen.json"), moves: opt("nba/data/moves.json"),
  trades: opt("nba/data/trades.json"), board2028: opt("draft/nba2028.json"), ringer: opt("nba/data/ringer100.json"), valueModel: opt("nba/data/value_model.json"),
  deals: opt(DEALS) }, { sims: 200, futureSims: 50 });

// ---------- the pick snapshot ----------
// (picks in a better-of group, a tangle or a conditional only have an owner as things project, which moves with the
// standings: leave them out, or every projection change would read as a trade)
const owners = {};
for (const p of H.W.picks) {
  if (p.group || p.tangle || p.cond || p.owner === "OUT") continue;
  owners[p.id] = p.owner;
}
const prev = opt(OWNERS) || { owners: null, changes: [] };
const changes = (prev.changes || []).filter((c) => dayNum(today) - dayNum(c.date) <= 60);
if (prev.owners) for (const [id, o] of Object.entries(owners)) { const was = prev.owners[id]; if (was && was !== o) changes.push({ id, from: was, to: o, date: today }); }

// ---------- new deals from the roster moves ----------
const book = read(DEALS), moves = (read("nba/data/moves.json").moves || []).filter((m) => m.kind === "trade" && dayNum(today) - dayNum(m.date) <= 10);
const known = (m) => book.deals.some((d) => Math.abs(dayNum(d.date) - dayNum(m.date)) <= 5 && (d.moves || []).some((x) => x.kind === "p" && x.id === m.id));
const fresh = moves.filter((m) => !known(m) && H.W.P[m.id] && H.W.T[m.from] && H.W.T[m.to]);
// same day, connected teams: one deal
const byDay = {};
for (const m of fresh) (byDay[m.date] = byDay[m.date] || []).push(m);
const added = [];
for (const [date, ms] of Object.entries(byDay)) {
  if (dayNum(today) - dayNum(date) < 2) continue;                 // give the pick ledger two days to catch up
  const par = {}, find = (x) => (par[x] === undefined || par[x] === x ? (par[x] = x) : (par[x] = find(par[x])));
  for (const m of ms) par[find(m.from)] = find(m.to);
  const groups = {};
  for (const m of ms) (groups[find(m.from)] = groups[find(m.from)] || []).push(m);
  for (const g of Object.values(groups)) {
    const teams = [...new Set(g.flatMap((m) => [m.from, m.to]))].sort();
    const pk = changes.filter((c) => teams.includes(c.from) && teams.includes(c.to) && Math.abs(dayNum(c.date) - dayNum(date)) <= 3);
    const dm = g.map((m) => ({ kind: "p", id: m.id, from: m.from, to: m.to })).concat(pk.map((c) => ({ kind: "k", id: c.id, from: c.from, to: c.to })));
    // something has to come back: every team in it sends something and gets something
    if (!teams.every((t) => dm.some((m) => m.from === t) && dm.some((m) => m.to === t))) continue;
    const nick = (c) => ((H.W.T[c] && H.W.T[c].name) || c).split(" ").pop();
    const head = g.map((m) => H.W.P[m.id]).sort((a, b) => H.salary(b, 0) - H.salary(a, 0))[0], hm = g.find((m) => m.id === head.id);
    const title = `${nick(hm.from)} trade ${head.n} to the ${nick(hm.to)}` + (teams.length > 2 ? ` in a ${teams.length}-team deal` : "");
    const id = `${teams.map((t) => t.toLowerCase()).join("-")}-${date}`;
    if (book.deals.some((d) => d.id === id)) continue;
    const deal = { id, date, title, src: null, teams, moves: dm, auto: true,
      note: "Found by the hub on its own: the players from the twice-daily roster feed, the picks from changes in the pick ledger. Cash and anything the ledger hadn't caught yet aren't counted." };
    added.push(deal);
  }
}

if (DRY) {
  console.log(`pick snapshot: ${Object.keys(owners).length} picks, ${changes.length} changes on file${prev.owners ? "" : " (first run: nothing to compare)"}`);
  for (const d of added) console.log("would add", d.id, d.title, d.moves.map((m) => m.id).join(", "));
  if (!added.length) console.log("no new deals");
  process.exit(0);
}
writeFileSync(path.join(ROOT, OWNERS), JSON.stringify({ updated: today, owners, changes }));
if (added.length) {
  book.deals.push(...added);
  writeFileSync(path.join(ROOT, DEALS), JSON.stringify(book, null, 1) + "\n");
}
console.log(`pick snapshot: ${Object.keys(owners).length} picks, ${changes.length} changes on file; ${added.length} new deal${added.length === 1 ? "" : "s"}${added.length ? ": " + added.map((d) => d.title).join("; ") : ""}`);
