// A daily log of every NBA player's value, for the line on each player card (nba/data/value_history.json).
// The hub works its values out fresh each day and keeps no history, so this records two numbers a day for each player:
//   v  - on-court value for a full season this year, in $0.1M (what the player card calls his value this season)
//   tv - trade value, in $0.1M (what Trade Targets and the Trade Builder use)
// node tools/nba_value_log.mjs                         today's files, today's date (Eastern)
// node tools/nba_value_log.mjs --rev <commit> --date D  the data files as they stood at a commit (the backfill)
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const OUT = path.join(ROOT, "nba/data/value_history.json");
const args = process.argv.slice(2), arg = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const rev = arg("--rev");
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const date = arg("--date") || today;

// a data file now, or as it stood at a commit
const raw = (f) => (rev ? execFileSync("git", ["-C", ROOT, "show", `${rev}:${f}`], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] }) : readFileSync(path.join(ROOT, f), "utf8"));
const read = (f) => JSON.parse(raw(f));
const opt = (f) => { try { return read(f); } catch { return null; } };

const Hub = require("../nba/hub.js");
for (const f of ["contracts", "league", "season", "offseason", "model"]) require(`../nba/lib/${f}.js`);
const inputs = { data: read("celtics/data.json"), stats: opt("hardcap/stats.json") || {}, fixes: opt("hardcap/contracts.json"), live: opt("celtics/live.json"),
  board: opt("draft/nba.json") || {}, picks: read("nba/data/picks.json"), teams: opt("tools/draft_teams.json"), tpes: read("nba/data/tpes.json"),
  exceptions: read("nba/data/exceptions.json"), dead: read("nba/data/dead.json"), darko: opt("nba/data/darko.json"), taxhist: opt("nba/data/taxhist.json"),
  ratings: opt("nba/data/ratings.json"), lineups: opt("nba/data/lineups.json"), frozen: opt("nba/data/frozen.json"), moves: opt("nba/data/moves.json"),
  trades: opt("nba/data/trades.json"), board2028: opt("draft/nba2028.json"), ringer: opt("nba/data/ringer100.json"), valueModel: JSON.parse(readFileSync(path.join(ROOT, "nba/data/value_model.json"), "utf8")), valueModels: opt("nba/data/value_models.json") };
// (the value model is the fit, not the day's data: always today's, so a backfilled day differs only by what happened)
// (the backfill: a day's two weeks of DARKO history, which darko.json only started carrying on Dec. 21, 2026)
if (arg("--hist") && inputs.darko) inputs.darko.hist = JSON.parse(readFileSync(arg("--hist"), "utf8"));
const H = Hub.build(inputs, {});

const day = {};
for (const p of H.players()) {
  if (p.two) continue;
  const s = H.surplus(p), r0 = s.rows[0];
  if (!r0) continue;
  const v = r0.value / (r0.part || 1), tv = H.tradeValue(p);
  if (!isFinite(v) || !isFinite(tv)) continue;
  day[p.id] = [Math.round(v / 1e5), Math.round(tv / 1e5)];
}

const book = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { cols: ["v", "tv"], unit: "$0.1M", dates: [], p: {} };
let k = book.dates.indexOf(date);
if (k < 0) {
  // keep the dates in order: slot the new one in and pad everyone else's row
  k = book.dates.filter((d) => d < date).length;
  book.dates.splice(k, 0, date);
  for (const id of Object.keys(book.p)) book.p[id].splice(k, 0, null);
}
for (const id of Object.keys(day)) { if (!book.p[id]) book.p[id] = book.dates.map(() => null); book.p[id][k] = day[id]; }
for (const id of Object.keys(book.p)) if (!day[id]) book.p[id][k] = null;
book.updated = date;
writeFileSync(OUT, JSON.stringify(book).replace(/\],"/g, '],\n"'));
console.log(`value history: ${date}${rev ? " (" + rev.slice(0, 8) + ")" : ""}, ${Object.keys(day).length} players, ${book.dates.length} days`);
