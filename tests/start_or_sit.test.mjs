// Start or Sit (fantasy/start-or-sit/): the nightly pairs come out fair, seeded and playable.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pairs, dkPerGame } from "../tools/start_or_sit.mjs";

const pool = JSON.parse(readFileSync(new URL("../fantasy-kit/data/nba.json", import.meta.url), "utf8"));
const teams = [...new Set(pool.players.map((p) => p.t))].sort();
// a full 15-game night, every team playing
const games = [];
for (let i = 0; i < teams.length - 1; i += 2) games.push({ id: "g" + i, at: new Date(Date.UTC(2026, 11, 24, 0 + (i % 3), 0)).toISOString(), away: teams[i], home: teams[i + 1] });

test("DK points per game follow the scoring", () => {
  const pg = new Array(21).fill(0);
  pg[8] = 20; pg[9] = 10; pg[10] = 5; pg[7] = 2; pg[13] = 4; pg[19] = 1;
  assert.equal(dkPerGame(pg), 20 + 12.5 + 7.5 + 1 - 2 + 1.5);
});

test("a full night gives five close calls between different teams", () => {
  const ps = pairs(pool, games, "2026-12-24");
  assert.equal(ps.length, 5);
  const ids = new Set();
  for (const p of ps) {
    assert.notEqual(p.a.t, p.b.t);
    assert.ok(Math.abs(p.a.avg - p.b.avg) / Math.max(p.a.avg, p.b.avg) <= 0.065, `${p.a.n} ${p.a.avg} v ${p.b.n} ${p.b.avg}`);
    assert.ok(!ids.has(p.a.id) && !ids.has(p.b.id)); ids.add(p.a.id); ids.add(p.b.id);
    assert.ok(Date.parse(p.lock) <= Math.min(...games.filter((g) => g.id === p.a.game || g.id === p.b.game).map((g) => Date.parse(g.at))));
  }
});

test("the same day picks the same pairs, another day can differ", () => {
  const key = (ps) => ps.map((p) => p.a.id + "-" + p.b.id).join();
  assert.equal(key(pairs(pool, games, "2026-12-24")), key(pairs(pool, games, "2026-12-24")));
  const days = new Set(["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"].map((d) => key(pairs(pool, games, d))));
  assert.ok(days.size > 1);
});

test("players ruled out or idle that night never appear", () => {
  const out = pool.players.filter((p) => /^(out|o)$/i.test(String(p.inj || "").trim())).map((p) => p.id);
  const two = games.slice(0, 2), on = new Set(two.flatMap((g) => [g.away, g.home]));
  for (const ps of [pairs(pool, games, "2026-12-24"), pairs(pool, two, "2026-12-24")])
    for (const p of ps) for (const x of [p.a, p.b]) assert.ok(!out.includes(x.id));
  for (const p of pairs(pool, two, "2026-12-24")) assert.ok(on.has(p.a.t) && on.has(p.b.t));
  assert.deepEqual(pairs(pool, [], "2026-12-24"), []);
});
