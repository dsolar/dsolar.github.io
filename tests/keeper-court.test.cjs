// Keeper Court (fantasy-kit/keeper-court.js): the votes table is reachable only through its three functions, a
// ballot can't name more players than a league keeps, and every team in both league files has keeper options.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("the votes table is locked down to kc_vote, kc_tally and kc_mine", () => {
  const sql = read("tools/keeper_court_supabase.sql");
  assert.match(sql, /revoke all on public\.kc_votes from anon, authenticated/);
  for (const fn of ["kc_vote(text, int, text, text[])", "kc_tally(text)", "kc_mine(text, text)"]) assert.ok(sql.includes(`grant execute on function public.${fn} to anon, authenticated`), fn);
  assert.match(sql, /cardinality\(picks\) between 1 and 5/);
});

test("both leagues' files give every team keeper options, within the ballot's limit", () => {
  for (const l of ["yoenis", "rohan"]) {
    const M = JSON.parse(read(`fantasy-kit/data/mock-${l}.json`));
    assert.ok(M.rules.keepers >= 1 && M.rules.keepers <= 5, `${l} keeps ${M.rules.keepers}`);
    M.teams.forEach((t, i) => assert.ok((M.keep[i] || []).length >= M.rules.keepers, `${l} ${t.name} has ${(M.keep[i] || []).length} options`));
    for (const xs of Object.values(M.keep)) for (const o of xs) assert.match(o.pid, /^[0-9A-Za-z_-]{1,24}$/);
  }
});
