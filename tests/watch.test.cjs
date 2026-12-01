// What to Watch taste model (watch/score.js). Run: node tests/watch.test.cjs
const assert = require("assert");
const S = require("../watch/score.js");

const items = [
  { k: "t1", t: "The Bear", g: ["Drama", "Comedy"], kw: ["chef", "restaurant"], cr: ["Christopher Storer"], ca: ["Jeremy Allen White"], va: 8.2, vc: 900, r: ["t2"] },
  { k: "t2", t: "Kitchen Show", g: ["Drama", "Comedy"], kw: ["restaurant"], cr: ["Someone"], ca: ["Ayo"], va: 7.5, vc: 300, r: [] },
  { k: "m1", t: "Bridesmaids", g: ["Comedy", "Romance"], kw: ["wedding"], cr: ["Paul Feig"], ca: ["Kristen Wiig"], va: 6.9, vc: 5000, r: ["m2"] },
  { k: "m2", t: "Wedding Movie", g: ["Comedy", "Romance"], kw: ["wedding"], cr: ["Paul Feig"], ca: ["Kristen Wiig"], va: 6.8, vc: 800, r: [] },
  { k: "m3", t: "War Epic", g: ["War", "Action"], kw: ["battle"], cr: ["General Director"], ca: ["Tough Guy"], va: 7.6, vc: 3000, r: ["m4"] },
  { k: "m4", t: "Another Battle", g: ["War", "Action"], kw: ["battle"], cr: ["General Director"], ca: ["Tough Guy"], va: 7.2, vc: 900, r: [] },
];
const byKey = Object.fromEntries(items.map((i) => [i.k, i]));

// nobody rated anything: everything sits near 50, nudged by quality
const blank = S.profile({}, byKey);
const b = S.match(byKey.m4, blank, byKey).pct;
assert(b >= 30 && b <= 62, "unrated score near the middle, got " + b);

const david = S.profile({ m3: "love", m1: "no", t1: "like" }, byKey);
const natalie = S.profile({ m1: "love", m3: "no", t1: "love" }, byKey);
const dWar = S.match(byKey.m4, david, byKey), nWar = S.match(byKey.m4, natalie, byKey);
const dRom = S.match(byKey.m2, david, byKey), nRom = S.match(byKey.m2, natalie, byKey);
assert(dWar.pct > 70 && nWar.pct < 40, `war: david ${dWar.pct} natalie ${nWar.pct}`);
assert(nRom.pct > 70 && dRom.pct < 40, `romcom: david ${dRom.pct} natalie ${nRom.pct}`);
assert.strictEqual(dWar.why, "because you loved War Epic");
assert.strictEqual(S.lean(dWar.pct, nWar.pct, ["David", "Natalie"]), "David's pick");
assert.strictEqual(S.lean(nRom.pct, dRom.pct, ["Natalie", "David"]).indexOf("Natalie"), 0);

// both liked The Bear, so its neighbor is the best together pick
const both = (k) => S.together(S.match(byKey[k], david, byKey).pct, S.match(byKey[k], natalie, byKey).pct);
assert(both("t2") > both("m4") && both("t2") > both("m2"), `together: t2 ${both("t2")} m4 ${both("m4")} m2 ${both("m2")}`);
assert.strictEqual(S.lean(60, 55, ["David", "Natalie"]), "");
assert.strictEqual(S.together(80, 80), 80);
assert(S.together(100, 40) < S.together(70, 70));
console.log("watch: all good", { dWar: dWar.pct, nWar: nWar.pct, dRom: dRom.pct, nRom: nRom.pct, t2: both("t2") });
