// Real NBA trades, found on their own. Runs after the twice-daily roster pull (tools/nba_moves.py) and adds each new
// trade to nba/data/deals.json, where tools/nba_deals.mjs grades it.
//
// Players: the league's transaction log (saved into nba/data/moves.json as "log") numbers each trade, and a trade is
// every player under one number. Roster moves the log doesn't explain yet (nba/data/moves.json logs every player who
// goes straight from one team to another between two snapshots) fall back to same-day moves among the same teams, but
// only for two or three teams: a bigger chain is several trades on a deadline day and waits for the log
// (tools/nba_deal_groups.mjs, Dec. 2026).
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
import { groupDeals } from "./nba_deal_groups.mjs";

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
  trades: opt("nba/data/trades.json"), board2028: opt("draft/nba2028.json"), ringer: opt("nba/data/ringer100.json"), valueModel: opt("nba/data/value_model.json"), valueModels: opt("nba/data/value_models.json"),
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

// ---------- new deals: the league's log first, then the roster moves it doesn't explain ----------
const book = read(DEALS), mdoc = read("nba/data/moves.json");
const moves = (mdoc.moves || []).filter((m) => m.kind === "trade" && dayNum(today) - dayNum(m.date) <= 10);
const log = ((mdoc.log && mdoc.log.rows) || []).filter((r) => dayNum(today) - dayNum(r[0]) <= 10);
const known = (m) => book.deals.some((d) => Math.abs(dayNum(d.date) - dayNum(m.date)) <= 5 && (d.moves || []).some((x) => x.kind === "p" && x.id === m.id));
const found = groupDeals({ moves, log, changes, hasPlayer: (id) => !!H.W.P[id], hasTeam: (c) => !!H.W.T[c], known });
const added = [], held = [];
for (const g of found) {
  if (dayNum(today) - dayNum(g.date) < 2) continue;               // give the pick ledger two days to catch up
  if (g.held) { held.push(g.held); continue; }
  const pl = g.moves.filter((m) => m.kind === "p");
  if (!pl.length) continue;                                       // picks only: nothing to name it by (rare; left to the hand-graded list)
  const nick = (c) => ((H.W.T[c] && H.W.T[c].name) || c).split(" ").pop();
  const head = pl.map((m) => H.W.P[m.id]).sort((a, b) => H.salary(b, 0) - H.salary(a, 0))[0], hm = pl.find((m) => m.id === head.id);
  const title = `${nick(hm.from)} trade ${head.n} to the ${nick(hm.to)}` + (g.teams.length > 2 ? ` in a ${g.teams.length}-team deal` : "");
  const id = `${g.teams.map((t) => t.toLowerCase()).join("-")}-${g.date}` + (book.deals.concat(added).some((d) => d.id === `${g.teams.map((t) => t.toLowerCase()).join("-")}-${g.date}`) ? `-${g.no || "b"}` : "");
  if (book.deals.some((d) => d.id === id)) continue;
  const owedNote = g.owed.filter((o) => !g.moves.some((m) => m.kind === "k" && m.to === o.to && m.from === o.from));
  const deal = { id, date: g.date, title, src: null, teams: g.teams, moves: g.moves, auto: true,
    note: (g.src === "log" ? "Found by the hub on its own: the players from the league's transaction log, the picks from changes in the pick ledger." : "Found by the hub on its own: the players from the twice-daily roster feed, the picks from changes in the pick ledger.") +
      (owedNote.length ? ` The league lists ${owedNote.map((o) => `${nick(o.to)} getting picks or cash from the ${nick(o.from)}`).join(" and ")} that the pick ledger hadn't caught; cash isn't counted.` : " Cash isn't counted.") +
      (g.dropped && g.dropped.length ? ` Left out: ${g.dropped.join(", ")} (no longer on the hub's rosters).` : "") };
  added.push(deal);
}

if (DRY) {
  console.log(`pick snapshot: ${Object.keys(owners).length} picks, ${changes.length} changes on file${prev.owners ? "" : " (first run: nothing to compare)"}`);
  for (const d of added) console.log("would add", d.id, d.title, d.moves.map((m) => m.id).join(", "));
  for (const h of held) console.log("held:", h);
  if (!added.length) console.log("no new deals");
  process.exit(0);
}
writeFileSync(path.join(ROOT, OWNERS), JSON.stringify({ updated: today, owners, changes }));
if (added.length) {
  book.deals.push(...added);
  writeFileSync(path.join(ROOT, DEALS), JSON.stringify(book, null, 1) + "\n");
}
console.log(`pick snapshot: ${Object.keys(owners).length} picks, ${changes.length} changes on file; ${added.length} new deal${added.length === 1 ? "" : "s"}${added.length ? ": " + added.map((d) => d.title).join("; ") : ""}${held.length ? "; held: " + held.join("; ") : ""}`);
