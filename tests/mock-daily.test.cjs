// Mock of the day (lab.js): the board's lockdown matches tools/mock_daily_supabase.sql, and the day's draft is
// one seed and one sport for everyone.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const ROOT = path.join(__dirname, ".."), lab = fs.readFileSync(path.join(ROOT, "fantasy-kit/lab.js"), "utf8"), sql = fs.readFileSync(path.join(ROOT, "tools/mock_daily_supabase.sql"), "utf8");

test("the board can only be reached through md_post and md_board", () => {
  assert.match(sql, /revoke all on public\.md_daily from anon, authenticated/);
  assert.match(sql, /grant execute on function public\.md_post\(date, text, text, text, text, numeric\) to anon, authenticated/);
  assert.match(sql, /on conflict \(day, device\) do update set player = excluded\.player/, "a device's first result stands");
  for (const k of ["p_day", "p_device", "p_player", "p_sport", "p_grade", "p_score"]) assert.ok(lab.includes(k + ":"), k);
});

test("the day's sport and seed come only from the date", () => {
  const fnv = new Function(`return ${lab.match(/const fnv = (\([^]*?\n)/)[1].replace(/;\n$/, "")}`)();
  const seasons = new Function(`return ${lab.match(/const MD_SEASONS = (\{[^\n]*\});/)[1]}`)();
  const pick = (day) => { const md = day.slice(5), on = ([a, b]) => (a <= b ? md >= a && md <= b : md >= a || md <= b); const l = Object.keys(seasons).filter((k) => on(seasons[k])); return l[fnv(day) % l.length]; };
  assert.equal(pick("2026-12-24"), pick("2026-12-24"));
  assert.ok(["nfl", "nba", "nhl", "cbb", "cfb"].includes(pick("2026-12-24")));
  assert.equal(pick("2027-07-04"), "mlb", "July has only baseball");
  const days = Array.from({ length: 28 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));
  assert.ok(new Set(days.map(pick)).size >= 3, "January turns over among the sports in season");
});
