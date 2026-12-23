/* Mock your league, the rules without the page (fantasy/league-mock/, fantasy-kit/league-mock.js; tests in
   tests/league-mock.test.cjs).
   FK.leagueMock.plan(rows, max)            the league's climbing keeper rule: rows [{ pid, round }] → { ok, why, at: { pid: round } }
   FK.leagueMock.autoKeep(opts, max, valAt) a team's best keepers: opts [{ pid, round, $ }], valAt(round) = a round's usual value
   FK.leagueMock.lean(M, key, kinds, team, round, have, jit)  how much more (or less) a manager's bot wants a player now
   FK.leagueMock.haveOf(D, teamId, early, kindsOf)  a team's own picks so far, for lean
   FK.leagueMock.jitter(seed, key)          this mock's give in a manager's closer and catcher timing
   M is data/mock-yoenis.json (tools/league_mock.mjs). kinds: the player's positions. */
(function (root) {
  "use strict";
  var clamp = function (x, lo, hi) { return Math.max(lo, Math.min(hi, x)); };

  // A second keeper costing a round the team already used moves up a round (and up again if that's taken); round 1
  // can't move, so two 1st-round keepers can't both be kept.
  function plan(rows, max) {
    var used = {}, at = {}, list = rows.slice().sort(function (a, b) { return a.round - b.round; });
    if (max != null && rows.length > max) return { ok: false, why: "Keep up to " + max };
    for (var i = 0; i < list.length; i++) {
      var r = list[i].round;
      while (used[r]) { if (r === 1) return { ok: false, why: "Two keepers can't both cost a 1st-round pick" }; r--; }
      used[r] = true; at[list[i].pid] = r;
    }
    return { ok: true, at: at };
  }

  // The keepers who beat what their round usually buys by the most, as many as the rule allows: every Yoenis team has
  // kept all five every year since 2023, so a bot does too, even when the fifth is only about even with his round.
  // The gain counts the round a keeper actually lands in, after any move up.
  function autoKeep(opts, max, valAt) {
    var gain = function (k, round) { return (k.$ || 0) - valAt(round); };
    var cand = opts.slice().sort(function (a, b) { return gain(b, b.round) - gain(a, a.round); }), out = [];
    for (var i = 0; i < cand.length && out.length < max; i++) if (plan(out.concat(cand[i]), max).ok) out.push(cand[i]);
    return out.map(function (k) { return k.pid; });
  }

  // From the manager's history against the league's: pitchers or hitters in the first M.early rounds, how soon he
  // takes a closer and a catcher, and the MLB team he drafts from far more than the league does. A manager with few
  // drafts leans toward the league: drafts / (drafts + 3) of the way to his own habits.
  /* How a bot drafts like its manager. Rather than a fixed tilt (small tilts swing a 25-round draft far past the
     manager's real numbers), each habit steers toward his own number as the draft goes:
       early pitchers  in the first M.early rounds, behind his pace of pitchers he wants one more, ahead of it less
       first closer    before about the round he usually takes one, relievers wait (the longer the earlier it is); from
                       there they move up each round until he has one
       first catcher   the same
       favorite team   a small, steady lean toward the MLB team he drafts far more than the league does
     A manager with few drafts steers toward the league's numbers: drafts / (drafts + 3) of the way to his own.
     have: his own picks so far, keepers left out (haveOf). jit: this mock's few rounds of give in his closer and catcher
     timing, so he doesn't take them in the same round every time. */
  var K = { pit: 4, wait: 0.06, floor: 0.45, rush: 0.2, fav: 0.02 };
  // before his usual round: the further off it is, the longer he waits (down to k.floor); from there it moves up each round
  function timing(k, round, r) { return round < r - 1 ? Math.max(k.floor, 1 - k.wait * (r - 1 - round)) : 1 + k.rush * Math.max(0, round - r + 1); }
  function target(M, T, k) { var L = M.lg, w = T.drafts / (T.drafts + 3); return L[k] + (T[k] - L[k]) * w; }
  function lean(M, key, kinds, team, round, have, jit, k) {
    var T = M.tend[key];
    if (!T) return 1;
    k = k || K; have = have || { early: 0, pit: 0, rp: false, c: false }; jit = jit || { rp: 0, c: 0 };
    var has = function (x) { return kinds.indexOf(x) >= 0; };
    var pit = has("SP") || has("RP") || has("P"), rp = has("RP") && !has("SP"), m = 1;
    if (round <= M.early) {
      var want = target(M, T, "pitEarly"), now = (have.pit + want * 2) / (have.early + 2);
      m *= Math.exp((pit ? 1 : -1) * k.pit * (want - now));
    }
    if (rp && !have.rp) {
      m *= timing(k, round, target(M, T, "rp") + jit.rp);
    }
    if (has("C") && !pit && !have.c) {
      m *= timing(k, round, target(M, T, "c") + jit.c);
    }
    if (T.fav && team === T.fav.t) m *= 1 + k.fav * (T.fav.lift - 1) * (T.drafts / (T.drafts + 3));
    return clamp(m, 0.4, 2.5);
  }
  // a team's own picks so far in a draft (draft.js D), keepers left out: picks in the first `early` rounds, pitchers
  // among them, and whether he has a reliever and a catcher yet. kindsOf(pid) gives a player's positions.
  function haveOf(D, teamId, early, kindsOf) {
    var n = D.teams.length, out = { early: 0, pit: 0, rp: false, c: false };
    for (var i = 0; i < D.board.length; i++) {
      var b = D.board[i];
      if (!b || b.team !== teamId || b.keeper) continue;
      var ks = kindsOf(b.pid) || [], pit = ks.indexOf("SP") >= 0 || ks.indexOf("RP") >= 0 || ks.indexOf("P") >= 0;
      if (Math.floor(i / n) + 1 <= early) { out.early++; if (pit) out.pit++; }
      if (ks.indexOf("RP") >= 0 && ks.indexOf("SP") < 0) out.rp = true;
      if (ks.indexOf("C") >= 0 && !pit) out.c = true;
    }
    return out;
  }
  // this mock's give in a manager's timing: up to two rounds either way, the same all draft
  function jitter(seed, key) {
    var h = 2166136261, s = seed + ":" + key;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    h >>>= 0;
    return { rp: (h % 5) - 2, c: ((h >>> 8) % 5) - 2 };
  }

  var api = { plan: plan, autoKeep: autoKeep, lean: lean, haveOf: haveOf, jitter: jitter, target: target, K: K };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FK = root.FK || {}; root.FK.leagueMock = api;
})(typeof window !== "undefined" ? window : globalThis);
