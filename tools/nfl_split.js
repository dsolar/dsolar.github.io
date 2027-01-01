/* The NFL hub's page files, split from nfl/data/league.json (Jan 2027). Contracts are about 60% of that file, and the
   week, previews, lines, standings, power and stats pages never read them. So the page loads
     nfl/data/league-lite.json   everything but the contracts (each player's "c", and "c0")
     nfl/data/contracts.json     { id: { c, c0 } } for the players who have one
   and draws those pages from the first while the second arrives; the cap pages and player cards wait for both.
   league.json stays whole for the tools and tests that read it. Run after anything that rewrites league.json. */
const fs = require("fs"), path = require("path");
const D = path.join(__dirname, "..", "nfl", "data");
const L = JSON.parse(fs.readFileSync(path.join(D, "league.json"), "utf8"));
const contracts = {};
const players = (L.players || []).map((p) => {
  if (!p.c && !p.c0) return p;
  const o = Object.assign({}, p), k = {};
  if (o.c) { k.c = o.c; delete o.c; }
  if (o.c0) { k.c0 = o.c0; delete o.c0; }
  contracts[p.id] = k;
  return o;
});
fs.writeFileSync(path.join(D, "league-lite.json"), JSON.stringify(Object.assign({}, L, { players, contractsSplit: true })));
fs.writeFileSync(path.join(D, "contracts.json"), JSON.stringify({ season: L.season, updated: L.updated, p: contracts }));
console.log("league-lite.json:", players.length, "players; contracts.json:", Object.keys(contracts).length);
