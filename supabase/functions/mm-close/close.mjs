// The mm-close function's rules, with nothing to run them on (node --test tests/mmclose.test.mjs): ESPN's college
// scoreboard read into games, the close-and-late rule (the same as the page's, fantasy-kit/seedline-more-core.js) and
// the push each pool's members get.

// ESPN's scoreboard: { gameId: { st: "pre" | "in" | "post", per, clk (seconds left in the period), sc: { team: score },
// nm: { team: short name } } }
export function parseBoard(j) {
  const out = {};
  for (const ev of (j && j.events) || []) {
    const c = (ev.competitions || [])[0];
    if (!c) continue;
    const S = c.status || ev.status || {};
    const x = { st: (S.type && S.type.state) || "pre", per: S.period || 0, clk: S.clock != null ? +S.clock : null, sc: {}, nm: {} };
    for (const t of c.competitors || []) {
      const id = String(t.id || (t.team && t.team.id));
      x.sc[id] = t.score != null && t.score !== "" ? +t.score : null;
      x.nm[id] = (t.team && (t.team.shortDisplayName || t.team.abbreviation || t.team.displayName)) || "";
    }
    out[String(ev.id)] = x;
  }
  return out;
}

// close and late: within 5 in the last four minutes of the second half, or any overtime. g: { a, b } team ids.
export function closeOf(g, x) {
  if (!x || x.st !== "in") return false;
  const a = x.sc[g.a], b = x.sc[g.b];
  if (a == null || b == null) return false;
  return x.per > 2 || (x.per === 2 && (x.clk || 0) <= 240 && Math.abs(a - b) <= 5);
}

export function clock(x) {
  if (!x || x.st !== "in") return "";
  const m = Math.floor((x.clk || 0) / 60), s = Math.floor((x.clk || 0) % 60), t = `${m}:${s < 10 ? "0" : ""}${s}`;
  return x.per > 2 ? `${x.per === 3 ? "OT" : `${x.per - 2}OT`} ${t}` : `${x.per === 1 ? "1st" : "2nd"} ${t}`;
}

const first = (n) => String(n || "").trim().split(/\s+/)[0] || "";

/* The push for one close game in one pool: "Close: Duke 64, Texas A&M 63" over "2nd 2:11. David vs Mike. Vegas 2027."
   p: { pool, name, owners: { team: member name } }. tag: one notification per game per pool, replaced if it comes again. */
export function message(g, x, p, site) {
  const nm = (t) => x.nm[t] || "?", own = p.owners || {}, oa = own[g.a], ob = own[g.b];
  const who = oa && ob && oa !== ob ? `${first(oa)} vs ${first(ob)}` : oa || ob ? `${first(oa || ob)}'s team` : "";
  return {
    title: `Close: ${nm(g.a)} ${x.sc[g.a]}, ${nm(g.b)} ${x.sc[g.b]}`,
    body: [clock(x), who, p.name].filter(Boolean).join(". ") + ".",
    url: `${site || "https://davidsolar.dev/pools/seed-line-draft/"}?p=${encodeURIComponent(p.pool)}`,
    tag: `${p.pool}:close:${g.id}`,
  };
}

/* What this run sends: for each pool, each close game it hasn't had yet. games: [{ id, a, b }] (the real tournament
   games on now); live: parseBoard's games; pools: mm_sl_close_due's. Returns [{ pool, game }] to claim. */
export function wanted(games, live, pools) {
  const close = games.filter((g) => closeOf(g, live[g.id]));
  const out = [];
  for (const p of pools) for (const g of close) if (!(p.sent || []).includes(g.id)) out.push({ pool: p.pool, game: g.id });
  return out;
}
