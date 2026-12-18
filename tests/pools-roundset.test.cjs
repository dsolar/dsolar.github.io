// Bowl pick'em: the "playoff round is set" alert (supabase/functions/fk-clock bowlRoundSet). It goes out once every game
// of a playoff round has both teams, only to someone with a game in that round still to pick, keyed apart from the
// three-hours-before reminder, and in the daytime unless the round is close.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const ROOT = path.join(__dirname, ".."), src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

const P = require(path.join(ROOT, "fantasy-kit/pools-core.js"));
// the function out of the Deno file, its type annotations taken off so Node can run it
const ts = src("supabase/functions/fk-clock/index.ts");
const body = ts.slice(ts.indexOf("const ROUND_NAME"), ts.indexOf("async function sendRoundSet"))
  .replace(/: Record<number, string>/g, "").replace(/: (any|number|string)\b/g, "");
const bowlRoundSet = new Function(body + "; return bowlRoundSet;")();

const at = (s) => new Date(s).toISOString();
function board(qfSet, picked) {
  const games = [
    { id: "b1", round: 0, label: "Rose Bowl", kickoff: at("2026-12-26T18:00:00Z"), a: "A", b: "B" },
    { id: "q1", round: 2, label: "College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl", kickoff: at("2026-12-31T00:30:00Z"), a: "1", an: "Georgia Bulldogs", b: qfSet ? "9" : null, bn: qfSet ? "Indiana Hoosiers" : null },
    { id: "q2", round: 2, label: "College Football Playoff Quarterfinal at the Rose Bowl Presented by Prudential", kickoff: at("2027-01-01T21:00:00Z"), a: "2", an: "Utah Utes", b: "7", bn: "Miami Hurricanes" },
    { id: "s1", round: 3, label: "College Football Playoff Semifinal at the Allstate Sugar Bowl", kickoff: at("2027-01-08T00:30:00Z"), a: null, b: null },
  ];
  const picks = picked ? [{ user: "me", slot: "gq1", team: "1", pts: 40 }, { user: "me", slot: "gq2", team: "2", pts: 39 }] : [];
  return { ok: true, pool: { id: "BOWL26", kind: "bowls" }, games, members: [{ id: "me", me: true }], picks };
}
const row = (b) => ({ pool: "BOWL26", user: "me", kind: "bowls", board: b });

test("the quarterfinals set: one alert, keyed off the first kickoff less the round", () => {
  const now = Date.parse("2026-12-20T17:00:00Z"); // noon Eastern
  const r = bowlRoundSet(P, row(board(true, false)), now);
  assert.ok(r, "the alert is due");
  assert.equal(r.round, 2); assert.equal(r.open, 2); assert.equal(r.games.length, 2);
  assert.equal(r.due, Date.parse("2026-12-31T00:30:00Z") - 2, "apart from the reminder for that same kickoff");
});

test("no alert while a quarterfinal is still waiting on its team, or once the round is picked", () => {
  const now = Date.parse("2026-12-20T17:00:00Z");
  assert.equal(bowlRoundSet(P, row(board(false, false)), now), null);
  assert.equal(bowlRoundSet(P, row(board(true, true)), now), null);
});

test("overnight it waits for the morning, unless the round is close", () => {
  assert.equal(bowlRoundSet(P, row(board(true, false)), Date.parse("2026-12-20T07:00:00Z")), null, "2 AM Eastern, ten days out");
  assert.ok(bowlRoundSet(P, row(board(true, false)), Date.parse("2026-12-30T15:00:00Z")), "10 AM Eastern the day before");
  assert.ok(bowlRoundSet(P, row(board(true, false)), Date.parse("2026-12-30T16:00:00Z")));
});

test("only bowl pools", () => {
  const b = board(true, false); b.pool.kind = "cfpo";
  assert.equal(bowlRoundSet(P, Object.assign(row(b), { kind: "cfpo" }), Date.parse("2026-12-20T17:00:00Z")), null);
});

test("the bowl badge's short name and the bowl's title", () => {
  assert.equal(P.bowlShort("Union Home Mortgage Gasparilla Bowl").key, "Gasparilla", "not the LA Bowl");
  assert.equal(P.bowlShort("Bucked Up LA Bowl").key, "LA");
  assert.equal(P.bowlShort("College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl").key, "Fiesta");
  assert.equal(P.bowlShort("College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl").cfp, 2);
  assert.equal(P.bowlShort("CFP National Championship Presented by AT&T").cfp, 4);
  assert.equal(P.bowlTitle("College Football Playoff Semifinal at the Allstate Sugar Bowl"), "Playoff semifinal, Allstate Sugar Bowl");
  assert.match(P.bowlBadge("IS4S Salute to Veterans Bowl"), /SALUTE<br>VETERANS/);
});
