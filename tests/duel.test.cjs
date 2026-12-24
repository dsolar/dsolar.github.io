// Duel (fantasy-kit/duel.js): the table is reachable only through its four functions, the seat order matches the
// page's, and the draft can't take a player whose game has started.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const ROOT = path.join(__dirname, ".."), read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("the duel table is locked down to duel_create, duel_join, duel_pick and duel_get", () => {
  const sql = read("tools/duel_supabase.sql");
  assert.match(sql, /revoke all on public\.duel from anon, authenticated/);
  for (const fn of ["duel_create(text, date, jsonb, text, text)", "duel_join(text, text, text)", "duel_pick(text, text, text, boolean)", "duel_get(text, text)"])
    assert.ok(sql.includes(`grant execute on function public.${fn} to anon, authenticated`), fn);
  assert.match(sql, /his game has started/);
  assert.match(sql, /interval '60 seconds'/);
});

test("the page and the database agree on the snake order and the clock", () => {
  const sql = read("tools/duel_supabase.sql"), js = read("fantasy-kit/duel.js");
  const dbOrder = sql.match(/array\[((?:'[ab]',?){10})\]/)[1].replace(/[^ab]/g, "");
  const jsOrder = js.match(/ORDER = \[([^\]]+)\]/)[1].replace(/[^ab]/g, "");
  assert.equal(jsOrder, dbOrder);
  assert.match(js, /CLOCK = 60e3/);
});
