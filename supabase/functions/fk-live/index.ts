// The Fantasy Kit's live box scores: GET /functions/v1/fk-live?sport=nba|nfl|mlb|nhl returns the current fantasy week's
// totals so far for every player, games in progress included, in the same shape as fantasy-kit/data/weeks-<sport>.json
// (columns as { line, cols } or { lines }, and each player's week under players), plus where each pro team stands this week ({ teams: { ABBR: { played, live, left } } }),
// which the league pages use for live win chances, each team's games ({ games: { ABBR: [{ at, state, detail, opp, home, us, them }] } }) for the
// matchup page, and for football Sleeper's projections for the week ({ proj: { id: line } }).
//
//   basketball  ESPN's scoreboard and box scores, Monday to Sunday weeks, player ids as name slugs (like Hard Cap)
//   college     every Division I game on ESPN's college scoreboard, ids as ESPN athlete ids, pool players only
//   college football  every FBS game on ESPN's scoreboard (cfb.mjs), Monday to Sunday, ESPN athlete ids, defenses by abbreviation
//   football    Sleeper's live weekly stats (the same feed as weeks-nfl.json), game states from ESPN's scoreboard
//   baseball    MLB's Stats API schedule and box scores, Monday to Sunday weeks
//
// Starting lineups (baseball): ?sport=mlb&lineups=1 (today and tomorrow) or &date=YYYY-MM-DD, see mlbLineups.
//
// The NFL playoffs, round by round (the playoff fantasy pool): ?sport=nfl&post=1..4&season=YYYY, see nflPost.
//
// Two more reads for one-day games:
//   ?sport=nba&slates=1          today's and tomorrow's NBA games (New York days), each { id, at, away, home, state }
//   ?sport=cbb&slates=1          tonight's and tomorrow's featured college games (cbb.mjs)
//   ?sport=cfb&slates=1          this and next college-football week, FBS-vs-FBS games
//   ?sport=nhl&slates=1          today's and tomorrow's NHL games (New York days), like the NBA's
//   ?sport=nba&games=id1,id2     those games' box scores and states, { games: { id: { state, lines } } }, whatever week
//                                they're in, so a one-day league can score its own games and know when they're final
//
// A result is kept about a minute (table fk_live), so the feeds get a request or two a minute however many pages are
// open, and a finished game's lines are kept for good (table fk_live_games) so they're only fetched once.
import { NHL_LINES, gameState as nhlState, boxLines as nhlBox, mergeLines as nhlMerge, finishLines as nhlFinish } from "./nhl.mjs";
import { CBB_COLS, cbbBox, cbbSummary, cbbSlates } from "./cbb.mjs";
import { CFB_COLS, CFB_ESPN, cfbBox, addInto as cfbAdd } from "./cfb.mjs";
import { cfbSlates as buildCfbSlates } from "./cfb-slates.mjs";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const UA = "davidsolar-fantasykit-live/1.0 (+https://davidsolar.dev/fantasy-kit/)";
// ESPN turns away requests that don't look like a browser (the guillotine league's live relay found the same)
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const FRESH_MS = 50e3;
const errors: string[] = [];
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, OPTIONS" };

const db = (path: string, init: RequestInit = {}) =>
  fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...(init.headers || {}) } });
async function getJSON(url: string) {
  const host = new URL(url).host;
  try {
    const r = await fetch(url, { headers: { "User-Agent": /espn/.test(host) ? BROWSER_UA : UA, Accept: "application/json" } });
    if (!r.ok) throw new Error(`${r.status}`);
    return await r.json();
  } catch (e) {
    errors.push(`${host}: ${String(e).slice(0, 80)}`);
    throw e;
  }
}
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>) {
  const out: R[] = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
// dates in New York, where the leagues' days are
const nyDate = (t = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const mondayOf = (iso: string) => { const d = new Date(iso + "T12:00:00Z"); return addDays(iso, -((d.getUTCDay() + 6) % 7)); };
const slug = (n: string) => n.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
// rows can differ in length (a game kept before the columns grew): the longer one sets it, missing parts count 0
const sumInto = (acc: Record<string, number[]>, id: string, row: number[]) => { const a = acc[id] || []; acc[id] = Array.from({ length: Math.max(a.length, row.length) }, (_, i) => (a[i] || 0) + (row[i] || 0)); };
type Teams = Record<string, { played: number; live: number; left: number }>;
// each pro team's games this week, for the matchup page: when, against whom, where it stands
type Game = { id: string; at: string; state: string; detail: string; opp: string; home: boolean; us: number | null; them: number | null };
type Games = Record<string, Game[]>;
function espnGames(games: Games, e: any, map: Record<string, string>) {
  const comp = e.competitions?.[0] || {}, cs = comp.competitors || [], state = e.status?.type?.state || "pre";
  const detail = String(e.status?.type?.shortDetail || "").replace(/\s+-\s+/, " ");
  for (const c of cs) {
    const o = cs.find((x: any) => x !== c); if (!o) continue;
    const ab = map[c.team?.abbreviation] || c.team?.abbreviation, oab = map[o.team?.abbreviation] || o.team?.abbreviation;
    (games[ab] ||= []).push({ id: String(e.id), at: e.date, state, detail, opp: oab, home: c.homeAway === "home", us: state === "pre" ? null : Number(c.score) || 0, them: state === "pre" ? null : Number(o.score) || 0 });
  }
}
const tally = (teams: Teams, abbr: string, state: string) => { const t = (teams[abbr] ||= { played: 0, live: 0, left: 0 }); if (state === "post") t.played++; else if (state === "in") t.live++; else t.left++; };

// a finished game's lines, kept; anything else fetched fresh
async function cached(sport: string, ids: string[]) {
  if (!ids.length) return {} as Record<string, any>;
  const r = await db(`fk_live_games?sport=eq.${sport}&final=is.true&gid=in.(${ids.map((x) => `"${x}"`).join(",")})&select=gid,lines`);
  const rows = r.ok ? await r.json() : [];
  return Object.fromEntries(rows.map((x: any) => [x.gid, x.lines]));
}
async function keep(sport: string, rows: { gid: string; day: string; final: boolean; lines: unknown }[]) {
  if (!rows.length) return;
  await db("fk_live_games", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(rows.map((x) => ({ sport, ...x, updated_at: new Date().toISOString() }))) });
}

/* ---------- basketball ---------- */
const nbaSummary = (id: string) => getJSON(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${id}`).catch(() => null);
// one game's lines from ESPN's summary, by player name slug, in NBA_COLS order
function nbaBox(s: any) {
  const out: Record<string, number[]> = {};
  for (const side of s?.boxscore?.players || []) {
    const st = side.statistics?.[0]; if (!st) continue;
    const ix = (k: string) => (st.labels || []).indexOf(k);
    for (const a of st.athletes || []) {
      if (a.didNotPlay || !a.stats?.length) continue;
      const v = (k: string) => a.stats[ix(k)] ?? "0";
      const pair = (k: string) => String(v(k)).split("-").map((x) => Number(x) || 0);
      const [fgm, fga] = pair("FG"), [tpm, tpa] = pair("3PT"), [ftm, fta] = pair("FT");
      const n = (k: string) => Number(v(k)) || 0, pts = n("PTS"), reb = n("REB"), ast = n("AST"), stl = n("STL"), blk = n("BLK");
      const oreb = n("OREB"), tens = [pts, reb, ast, stl, blk].filter((x) => x >= 10).length;
      out[slug(a.athlete?.displayName || "")] = [1, 1, n("MIN"), fgm, fga, ftm, fta, tpm, pts, reb, ast, stl, blk, n("TO"),
        oreb, Math.max(0, reb - oreb), n("PF"), tpa, n("+/-"), tens >= 2 ? 1 : 0, tens >= 3 ? 1 : 0];
    }
  }
  return out;
}
// the same columns as tools/fantasykit_data.py's NBA_COLS
const NBA_COLS = ["gp", "eg", "min", "fgm", "fga", "ftm", "fta", "tpm", "pts", "reb", "ast", "stl", "blk", "tov", "oreb", "dreb", "pf", "tpa", "pm", "dd", "td"];
const NBA_TEAM: Record<string, string> = { GS: "GSW", NY: "NYK", SA: "SAS", NO: "NOP", UTAH: "UTA", WSH: "WAS", BKN: "BRK", CHA: "CHO", PHX: "PHO" };
async function nba() {
  const today = nyDate(), start = mondayOf(today), end = addDays(start, 6);
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), sy = m >= 7 ? y : y - 1;
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const boards = await pool(days, 4, (d) => getJSON(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${d.replace(/-/g, "")}`).catch(() => ({ events: [] })));
  const teams: Teams = {}, games: { id: string; day: string; state: string }[] = [], sched: Games = {};
  boards.forEach((b: any, i) => {
    for (const e of b.events || []) {
      const state = e.status?.type?.state || "pre";
      espnGames(sched, e, NBA_TEAM);
      for (const c of e.competitions?.[0]?.competitors || []) tally(teams, NBA_TEAM[c.team?.abbreviation] || c.team?.abbreviation, state);
      if (state !== "pre") games.push({ id: String(e.id), day: days[i], state });
    }
  });
  const have = await cached("nba", games.map((g) => g.id)), fresh: any[] = [];
  const lines = await pool(games, 6, async (g) => {
    if (have[g.id]) return have[g.id];
    const s: any = await nbaSummary(g.id);
    const out = nbaBox(s);
    fresh.push({ gid: g.id, day: g.day, final: g.state === "post" && !!s, lines: out });
    return out;
  });
  await keep("nba", fresh);
  const acc: Record<string, number[]> = {};
  for (const l of lines) for (const [id, row] of Object.entries(l || {})) sumInto(acc, id, row as number[]);
  return { sport: "nba", season: `${sy}-${String(sy + 1).slice(2)}`, start, end, line: "pg", cols: NBA_COLS, players: acc, boxes: Object.fromEntries(games.map((g, i) => [g.id, lines[i]])), teams, games: sched };
}

/* ---------- college basketball ---------- */
// The week's Division I games (400 or so by Sunday). A finished game's box score is kept, so a request only fetches
// games in progress and ones that finished since. A cold start (nobody opened a college league since Monday) fetches
// at most CBB_FRESH new box scores a request, live games first, and says partial until the week is filled in; the
// pages ask again within the minute. Only players in the pool (fantasy-kit/data/cbb.json) are kept.
const CBB_FRESH = 90;
async function cbb() {
  const today = nyDate(), start = mondayOf(today), end = addDays(start, 6);
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), sy = m >= 7 ? y : y - 1;
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)).filter((d) => d <= today);
  const [boards, poolFile]: any[] = await Promise.all([
    pool(days, 4, (d) => getJSON(`https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?dates=${d.replace(/-/g, "")}&groups=50&limit=400`).catch(() => ({ events: [] }))),
    getJSON(`https://davidsolar.dev/fantasy-kit/data/cbb.json`).catch(() => null)]);
  const ids = new Set(((poolFile && poolFile.players) || []).map((p: any) => String(p.id)));
  const keepPool = (l: Record<string, number[]>) => (ids.size ? Object.fromEntries(Object.entries(l || {}).filter(([id]) => ids.has(id))) : l || {});
  const teams: Teams = {}, games: { id: string; day: string; state: string }[] = [], sched: Games = {};
  boards.forEach((b: any, i: number) => {
    for (const e of b.events || []) {
      const t = e.status?.type || {}; if (/postpon|cancel/i.test(`${t.name || ""} ${t.description || ""}`)) continue;
      const state = t.state || "pre";
      espnGames(sched, e, {});
      for (const c of e.competitions?.[0]?.competitors || []) tally(teams, c.team?.abbreviation, state);
      if (state !== "pre") games.push({ id: String(e.id), day: days[i], state });
    }
  });
  const have = await cached("cbb", games.map((g) => g.id)), fresh: any[] = [];
  // live games first, then the most recent finals
  const todo = games.filter((g) => !have[g.id]).sort((a, b) => (a.state === "in" ? 0 : 1) - (b.state === "in" ? 0 : 1) || b.day.localeCompare(a.day));
  const now = new Set(todo.slice(0, CBB_FRESH).map((g) => g.id)), partial = todo.length > CBB_FRESH;
  const lines = await pool(games, 8, async (g) => {
    if (have[g.id]) return keepPool(have[g.id]);
    if (!now.has(g.id)) return null;
    const s: any = await cbbSummary(getJSON, g.id);
    if (!s) return null;
    const out = keepPool(cbbBox(s));
    fresh.push({ gid: g.id, day: g.day, final: g.state === "post", lines: out });
    return out;
  });
  await keep("cbb", fresh);
  const acc: Record<string, number[]> = {};
  for (const l of lines) for (const [id, row] of Object.entries(l || {})) sumInto(acc, id, row as number[]);
  return { sport: "cbb", season: `${sy}-${String(sy + 1).slice(2)}`, start, end, line: "pg", cols: CBB_COLS, players: acc, partial: partial || undefined,
    boxes: Object.fromEntries(games.map((g, i) => [g.id, lines[i]]).filter(([, l]) => l)), teams, games: sched };
}

/* ---------- college football ---------- */
// This week's FBS games (about 70 on a Saturday). A finished game's lines are kept, so a request fetches only games in
// progress and ones that finished since. Players outside the pool (fantasy-kit/data/cfb.json) are left out.
async function cfb() {
  const today = nyDate(), start = mondayOf(today), end = addDays(start, 6);
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), season = String(m >= 6 ? y : y - 1);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const [boards, poolFile]: any[] = await Promise.all([
    pool(days, 4, (d) => getJSON(`${CFB_ESPN}/scoreboard?dates=${d.replace(/-/g, "")}&groups=80&limit=300`).catch(() => ({ events: [] }))),
    getJSON(`https://davidsolar.dev/fantasy-kit/data/cfb.json`).catch(() => null)]);
  const ids = new Set(((poolFile && poolFile.players) || []).map((p: any) => String(p.id)));
  const keepId = (id: string) => !ids.size || ids.has(id);
  const teams: Teams = {}, games: { id: string; day: string; state: string }[] = [], sched: Games = {};
  boards.forEach((b: any, i: number) => {
    for (const e of b.events || []) {
      const t = e.status?.type || {}; if (/postpon|cancel/i.test(`${t.name || ""} ${t.description || ""}`)) continue;
      const state = t.state || "pre";
      espnGames(sched, e, {});
      for (const c of e.competitions?.[0]?.competitors || []) tally(teams, c.team?.abbreviation, state);
      if (state !== "pre") games.push({ id: String(e.id), day: days[i], state });
    }
  });
  const have = await cached("cfb", games.map((g) => g.id)), fresh: any[] = [];
  const lines = await pool(games, 6, async (g) => {
    if (have[g.id]) return have[g.id];
    const s: any = await getJSON(`${CFB_ESPN}/summary?event=${g.id}`).catch(() => null);
    if (!s) return null;
    const b = cfbBox(s), out: Record<string, number[]> = {};
    for (const [id, l] of Object.entries(b.lines)) if (keepId(id)) out[id] = l as number[];
    for (const [ab, l] of Object.entries(b.def)) if (keepId(ab)) out[ab] = l as number[];
    fresh.push({ gid: g.id, day: g.day, final: g.state === "post", lines: out });
    return out;
  });
  await keep("cfb", fresh);
  const acc: Record<string, number[]> = {};
  for (const l of lines) cfbAdd(acc, l || {});
  return { sport: "cfb", season, start, end, line: "tot", cols: CFB_COLS, players: acc,
    boxes: Object.fromEntries(games.map((g, i) => [g.id, lines[i]]).filter(([, l]) => l)), teams, games: sched };
}

/* ---------- hockey ---------- */
async function nhl() {
  const today = nyDate(), start = mondayOf(today), end = addDays(start, 6);
  const board: any = await getJSON(`https://api-web.nhle.com/v1/schedule/${start}`);
  if (!Array.isArray(board.gameWeek)) throw new Error("NHL schedule missing");
  const teams: Teams = {}, sched: Games = {}, games: { id: string; day: string; state: string }[] = [];
  let season = "";
  for (const d of board.gameWeek) for (const g of d.games || []) {
    if (g.gameType !== 2 || d.date < start || d.date > end) continue;
    const state = nhlState(g); if (state === "off") continue;
    const sy = String(g.season); season = `${sy.slice(0, 4)}-${sy.slice(-2)}`;
    const pd = g.periodDescriptor, detail = state === "post" ? `Final${pd?.periodType && pd.periodType !== "REG" ? ` (${pd.periodType})` : ""}` : state === "in" ? `${g.clock?.timeRemaining || ""} ${pd?.periodType === "OT" ? "OT" : pd?.periodType === "SO" ? "SO" : `P${pd?.number || 1}`}`.trim() : "";
    for (const [side, other] of [["awayTeam", "homeTeam"], ["homeTeam", "awayTeam"]]) {
      const me = g[side], op = g[other]; if (!me?.abbrev || !op?.abbrev) continue;
      tally(teams, me.abbrev, state);
      (sched[me.abbrev] ||= []).push({ id: String(g.id), at: g.startTimeUTC, state, detail, opp: op.abbrev, home: side === "homeTeam", us: state === "pre" ? null : me.score ?? 0, them: state === "pre" ? null : op.score ?? 0 });
    }
    if (state !== "pre") games.push({ id: String(g.id), day: d.date, state });
  }
  const have = await cached("nhl", games.map((g) => g.id)), fresh: any[] = [];
  const boxes = await pool(games, 6, async (g) => {
    if (have[g.id]) return have[g.id];
    const [box, landing, pbp]: any[] = await Promise.all([getJSON(`https://api-web.nhle.com/v1/gamecenter/${g.id}/boxscore`), getJSON(`https://api-web.nhle.com/v1/gamecenter/${g.id}/landing`),
      getJSON(`https://api-web.nhle.com/v1/gamecenter/${g.id}/play-by-play`).catch(() => null)]);
    const lines = nhlBox(box, landing, pbp);
    fresh.push({ gid: g.id, day: g.day, final: nhlState(box) === "post", lines });
    return lines;
  });
  await keep("nhl", fresh);
  const acc = {}; for (const lines of boxes) nhlMerge(acc, lines);
  if (!season) { const y = Number(today.slice(0, 4)), sy = Number(today.slice(5, 7)) >= 9 ? y : y - 1; season = `${sy}-${String(sy + 1).slice(-2)}`; }
  return { sport: "nhl", season, start, end, lines: NHL_LINES, players: nhlFinish(acc), boxes: Object.fromEntries(games.map((g, i) => [g.id, boxes[i]])), teams, games: sched };
}

/* ---------- football ---------- */
const NFL_COLS = ["g", "pass_yd", "pass_td", "pass_int", "rush_att", "rush_yd", "rush_td", "rec", "rec_tgt", "rec_yd", "rec_td", "fum_lost",
  "fgm", "fga", "xpm", "def_td", "def_int", "def_sack", "pts_allow", "pts_std", "pts_half_ppr", "pts_ppr",
  // the same extra columns as tools/fantasykit_data.py, on the end
  "pass_att", "pass_cmp", "pass_fd", "rush_fd", "rec_fd", "pass_2pt", "rush_2pt", "rec_2pt", "fum", "fgm_50p", "xpmiss",
  "fum_rec", "ff", "safe", "def_st_td", "yds_allow"];
const NFL_POS = ["QB", "RB", "WR", "TE", "K", "DEF"];
const NFL_TEAM: Record<string, string> = { WSH: "WAS" };
// The playoffs (Dec 2026): Draft Lab numbers the rounds as weeks 19 to 22 (Wild Card, Divisional, Conference, Super
// Bowl), each a Tuesday-to-Monday window after Week 18; the Super Bowl's skips the bye week before it. Sleeper's stats
// take the round (season_type=post, 1 to 4); ESPN's scoreboard takes seasontype 3 with the Super Bowl as week 5.
const NFL_POST_NAME = ["", "Wild Card round", "Divisional round", "Conference championships", "Super Bowl"];
const espnPostWeek = (round: number) => (round === 4 ? 5 : round);
const nflTue1 = (season: number, state: any) => { const kick = (state && state.season_start_date) || `${season}-09-05`, kd = new Date(kick + "T12:00:00Z"); return addDays(kick, -((kd.getUTCDay() - 2 + 7) % 7)); };
const nflWindow = (tue1: string, week: number) => { const off = week <= 18 ? week - 1 : week === 22 ? 22 : week - 1; const start = addDays(tue1, 7 * off); return { start, end: addDays(start, 6) }; };
// the round ESPN's scoreboard is on now, once the regular season is over: 1 to 4, or 0
async function nflPostRound(): Promise<number> {
  const sb: any = await getJSON("https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard").catch(() => null);
  if (!sb || Number(sb.season?.type) !== 3) return 0;
  const w = Number(sb.week?.number || 0);
  return w >= 5 ? 4 : w >= 1 && w <= 3 ? w : 0;   // (week 4 is the Pro Bowl: no fantasy round)
}
// one week's stat lines, games and projections: a regular-season week, or a playoff round as week 19 to 22
async function nflWeek(season: number, week: number, tue1: string) {
  const post = week > 18, round = post ? week - 18 : 0, { start, end } = nflWindow(tue1, week);
  const q = NFL_POS.map((p) => `&position%5B%5D=${p}`).join("");
  const [rows, board]: any[] = await Promise.all([
    getJSON(`https://api.sleeper.com/stats/nfl/${season}/${post ? round : week}?season_type=${post ? "post" : "regular"}${q}`).catch(() => []),
    getJSON(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=${post ? 3 : 2}&week=${post ? espnPostWeek(round) : week}&dates=${season}`).catch(() => ({ events: [] })),
  ]);
  const lines: Record<string, number[]> = {};
  for (const r of Array.isArray(rows) ? rows : Object.values(rows || {})) {
    const pos = r.player?.position || r.position;
    if (!NFL_POS.includes(pos)) continue;
    const st = r.stats || {}, g = st.gp || st.gms_active || 0;
    const line = [g].concat(NFL_COLS.slice(1).map((c) => Math.round((st[c] || 0) * 100) / 100));
    if (g || line.slice(1).some(Boolean)) lines[String(r.player_id)] = line;
  }
  const teams: Teams = {}, sched: Games = {};
  for (const e of board.events || []) { espnGames(sched, e, NFL_TEAM); for (const c of e.competitions?.[0]?.competitors || []) tally(teams, NFL_TEAM[c.team?.abbreviation] || c.team?.abbreviation, e.status?.type?.state || "pre"); }
  return { sport: "nfl", season: String(season), week, round: round || undefined, name: post ? NFL_POST_NAME[round] : undefined, start, end, line: "tot", cols: NFL_COLS, players: lines, teams, games: sched,
    proj: await nflProj(season, week, q) };
}
async function nfl() {
  const state: any = await getJSON("https://api.sleeper.app/v1/state/nfl");
  const season = Number(state.season), week = Number(state.week || 0);
  // weeks run Tuesday to Monday, from the Tuesday on or before kickoff (as weeks-nfl.json does)
  const tue1 = nflTue1(season, state);
  if (state.season_type === "regular" && week) return nflWeek(season, week, tue1);
  // past the regular season: the playoff round that's on, if any (the season is still the one that started in September)
  const round = await nflPostRound();
  const sy = /^\d{4}$/.test(String(state.season)) ? season : new Date().getUTCMonth() >= 6 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1;
  if (round) return nflWeek(sy, 18 + round, nflTue1(sy, state.season === String(sy) ? state : null));
  return { sport: "nfl", season: String(season), start: null, end: null, line: "tot", cols: NFL_COLS, players: {}, teams: {} };
}

// Sleeper's projections for this week, same columns as the stat lines, so any scoring can total them. They move a
// few times a day, so they're kept half an hour (table fk_live, under "nfl-proj").
async function nflProj(season: number, week: number, q: string) {
  const key = `nfl-proj`;
  const r = await db(`fk_live?sport=eq.${key}&select=data,updated_at`);
  const row = r.ok ? (await r.json())[0] : null;
  if (row && row.data && row.data.week === week && Date.now() - Date.parse(row.updated_at) < 30 * 60e3) return row.data.lines;
  const rows: any = await getJSON(`https://api.sleeper.com/projections/nfl/${season}/${week > 18 ? week - 18 : week}?season_type=${week > 18 ? "post" : "regular"}${q}`).catch(() => null);
  if (!rows) return row && row.data && row.data.week === week ? row.data.lines : {};
  const lines: Record<string, number[]> = {};
  for (const x of Array.isArray(rows) ? rows : Object.values(rows || {})) {
    const st = x.stats || {};
    if (!st.pts_half_ppr && !st.pts_ppr && !st.pts_std) continue;
    lines[String(x.player_id)] = [1].concat(NFL_COLS.slice(1).map((c) => Math.round((st[c] || 0) * 100) / 100));
  }
  await db("fk_live", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ sport: key, data: { week, lines }, updated_at: new Date().toISOString() }) });
  return lines;
}

// NFL playoff rounds for the playoff fantasy pool: Sleeper's postseason weeks 1 to 4 (Wild Card to Super Bowl).
// ?sport=nfl&post=1..4&season=YYYY gives { season, round, final, players: { id: [std, half, ppr] } }, kept a minute while
// the round is on and for good once ESPN has every game in it final.
async function nflPost(season: number, round: number) {
  const key = `nfl-post-${season}-${round}`;
  const r = await db(`fk_live?sport=eq.${key}&select=data,updated_at`);
  const row = r.ok ? (await r.json())[0] : null;
  if (row && (row.data.final || Date.now() - Date.parse(row.updated_at) < FRESH_MS)) return row.data;
  const q = NFL_POS.map((p) => `&position%5B%5D=${p}`).join("");
  const [rows, board]: any[] = await Promise.all([
    getJSON(`https://api.sleeper.com/stats/nfl/${season}/${round}?season_type=post${q}`).catch(() => null),
    getJSON(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=3&week=${round === 4 ? 5 : round}&dates=${season}`).catch(() => ({ events: [] })),
  ]);
  if (!rows) { if (row) return Object.assign({}, row.data, { stale: true }); throw new Error("Sleeper's playoff stats didn't load"); }
  const players: Record<string, number[]> = {};
  for (const x of Array.isArray(rows) ? rows : Object.values(rows || {})) {
    const st = (x as any).stats || {};
    if (!st.gp && !st.pts_std && !st.pts_half_ppr) continue;
    players[String((x as any).player_id)] = [st.pts_std || 0, st.pts_half_ppr || 0, st.pts_ppr || 0].map((v: number) => Math.round(v * 100) / 100);
  }
  const ev = board.events || [];
  const data = { season, round, final: ev.length > 0 && ev.every((e: any) => e.status?.type?.completed), players, updated: new Date().toISOString() };
  await db("fk_live", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ sport: key, data, updated_at: data.updated }) });
  return data;
}

/* ---------- baseball ---------- */
const MLB_TEAMS: Record<string, string> = {
  "Arizona Diamondbacks": "ARI", "Athletics": "ATH", "Oakland Athletics": "ATH", "Atlanta Braves": "ATL", "Baltimore Orioles": "BAL", "Boston Red Sox": "BOS",
  "Chicago Cubs": "CHC", "Chicago White Sox": "CWS", "Cincinnati Reds": "CIN", "Cleveland Guardians": "CLE", "Colorado Rockies": "COL", "Detroit Tigers": "DET",
  "Houston Astros": "HOU", "Kansas City Royals": "KC", "Los Angeles Angels": "LAA", "Los Angeles Dodgers": "LAD", "Miami Marlins": "MIA", "Milwaukee Brewers": "MIL",
  "Minnesota Twins": "MIN", "New York Mets": "NYM", "New York Yankees": "NYY", "Philadelphia Phillies": "PHI", "Pittsburgh Pirates": "PIT", "San Diego Padres": "SD",
  "San Francisco Giants": "SF", "Seattle Mariners": "SEA", "St. Louis Cardinals": "STL", "Tampa Bay Rays": "TB", "Texas Rangers": "TEX", "Toronto Blue Jays": "TOR",
  "Washington Nationals": "WSH",
};
// the same columns as tools/fantasykit_data.py: the advanced categories' parts on the end
const WK_BAT = ["g", "pa", "ab", "r", "h", "hr", "rbi", "sb", "tb", "avg", "obp", "ops", "bb", "hbp", "sf", "2b", "3b", "so", "ibb", "cs"];
const WK_PIT = ["g", "gs", "ip", "w", "l", "sv", "hld", "k", "er", "bb", "h", "era", "whip", "qs", "outs", "hr", "hbp", "bf"];
const MLB = "https://statsapi.mlb.com/api/v1/";
async function mlb() {
  const today = nyDate(), start = mondayOf(today), end = addDays(start, 6);
  const sched: any = await getJSON(`${MLB}schedule?sportId=1&gameType=R&startDate=${start}&endDate=${end}&hydrate=linescore`).catch(() => ({ dates: [] }));
  const teams: Teams = {}, games: { id: string; day: string; state: string }[] = [], byTeam: Games = {};
  for (const d of sched.dates || []) for (const g of d.games || []) {
    const ab = g.status?.abstractGameState, state = ab === "Final" ? "post" : ab === "Live" ? "in" : "pre";
    if (g.status?.detailedState === "Postponed") continue;
    const ls = g.linescore || {}, detail = state === "post" ? "Final" : state === "in" ? `${ls.inningHalf || ls.inningState || ""} ${ls.currentInningOrdinal || ""}`.trim() : "";
    for (const [side, other] of [["away", "home"], ["home", "away"]]) {
      const me = g.teams?.[side], op = g.teams?.[other];
      const a1 = MLB_TEAMS[me?.team?.name] || me?.team?.abbreviation, a2 = MLB_TEAMS[op?.team?.name] || op?.team?.abbreviation;
      if (a1) (byTeam[a1] ||= []).push({ id: String(g.gamePk), at: g.gameDate, state, detail, opp: a2, home: side === "home", us: state === "pre" ? null : me?.score ?? 0, them: state === "pre" ? null : op?.score ?? 0 });
    }
    for (const side of ["away", "home"]) tally(teams, MLB_TEAMS[g.teams?.[side]?.team?.name] || g.teams?.[side]?.team?.abbreviation, state);
    if (state !== "pre") games.push({ id: String(g.gamePk), day: d.date, state });
  }
  const have = await cached("mlb", games.map((g) => g.id)), fresh: any[] = [];
  const per = await pool(games, 6, async (g) => {
    if (have[g.id]) return have[g.id];
    const box: any = await getJSON(`${MLB}game/${g.id}/boxscore`).catch(() => null);
    const out: Record<string, { b?: number[]; p?: number[] }> = {};
    for (const side of ["away", "home"]) for (const pl of Object.values(box?.teams?.[side]?.players || {}) as any[]) {
      const id = String(pl.person?.id), b = pl.stats?.batting || {}, q = pl.stats?.pitching || {}, row: { b?: number[]; p?: number[] } = {};
      if (b.plateAppearances || b.atBats || b.runs || b.stolenBases) row.b = [1, b.plateAppearances || 0, b.atBats || 0, b.runs || 0, b.hits || 0, b.homeRuns || 0, b.rbi || 0, b.stolenBases || 0, b.totalBases || 0, b.baseOnBalls || 0, b.hitByPitch || 0, b.sacFlies || 0,
        b.doubles || 0, b.triples || 0, b.strikeOuts || 0, b.intentionalWalks || 0, b.caughtStealing || 0];
      if (q.inningsPitched != null && q.inningsPitched !== "") {
        const [w, part] = String(q.inningsPitched).split("."), outs = (Number(w) || 0) * 3 + (Number(part) || 0), gs = q.gamesStarted ? 1 : 0;
        row.p = [1, gs, outs, q.wins || 0, q.losses || 0, q.saves || 0, q.holds || 0, q.strikeOuts || 0, q.earnedRuns || 0, q.baseOnBalls || 0, q.hits || 0, gs && outs >= 18 && (q.earnedRuns || 0) <= 3 ? 1 : 0,
          q.homeRuns || 0, q.hitByPitch || 0, q.battersFaced || 0];
      }
      if (row.b || row.p) out[id] = row;
    }
    fresh.push({ gid: g.id, day: g.day, final: g.state === "post" && !!box, lines: out });
    return out;
  });
  await keep("mlb", fresh);
  const acc: Record<string, { b?: number[]; p?: number[] }> = {};
  for (const l of per) for (const [id, row] of Object.entries(l || {})) {
    const a = (acc[id] ||= {});
    // a game cached before the columns grew is shorter: missing parts count 0
    for (const k of ["b", "p"] as const) if (row[k]) { const x = a[k] || [], y = row[k]!; a[k] = Array.from({ length: Math.max(x.length, y.length) }, (_, i) => (x[i] || 0) + (y[i] || 0)); }
  }
  return { sport: "mlb", season: start.slice(0, 4), start, end, lines: { bat: WK_BAT, pit: WK_PIT }, players: mlbLines(acc), boxes: Object.fromEntries(games.map((g, i) => [g.id, mlbLines(per[i] || {})])), teams, games: byTeam };
}
// Today's and tomorrow's starting lineups and probable pitchers (?sport=mlb&lineups=1, or &date=YYYY-MM-DD for one
// day), from MLB's schedule hydrated with lineups. Each day:
//   teams:  { ABBR: [{ game, at, opp, home, state, posted, ppd }] }   posted: the batting order is out
//   bat:    { playerId: [{ game, o }] }                               o: his spot in the order, 1 to 9
//   sp:     { playerId: [{ game, opp, home }] }                        the probable starters
// Lineups come out a few hours before first pitch; until then a team's games show posted: false.
const lineupCache: Record<string, { at: number; data: any }> = {};
async function mlbLineupDay(date: string) {
  const c = lineupCache[date];
  if (c && Date.now() - c.at < 90e3) return c.data;
  const sched: any = await getJSON(`${MLB}schedule?sportId=1&date=${date}&hydrate=lineups,probablePitcher`).catch(() => ({ dates: [] }));
  const day: any = { teams: {}, bat: {}, sp: {} };
  for (const d of sched.dates || []) for (const g of d.games || []) {
    const ab = g.status?.abstractGameState, state = ab === "Final" ? "post" : ab === "Live" ? "in" : "pre";
    const ppd = g.status?.detailedState === "Postponed" || g.status?.codedGameState === "D";
    for (const [side, other] of [["away", "home"], ["home", "away"]]) {
      const me = g.teams?.[side], op = g.teams?.[other];
      const a1 = MLB_TEAMS[me?.team?.name] || me?.team?.abbreviation, a2 = MLB_TEAMS[op?.team?.name] || op?.team?.abbreviation;
      if (!a1) continue;
      const order: any[] = (g.lineups && (g.lineups[`${side}Players`] || g.lineups[side])) || [];
      (day.teams[a1] ||= []).push({ game: String(g.gamePk), at: g.gameDate, opp: a2, home: side === "home", state, posted: order.length > 0, ppd });
      order.forEach((pl: any, i: number) => { const id = String(pl?.id ?? pl?.person?.id ?? ""); if (id) (day.bat[id] ||= []).push({ game: String(g.gamePk), o: i + 1 }); });
      const sp = me?.probablePitcher;
      if (sp && sp.id) (day.sp[String(sp.id)] ||= []).push({ game: String(g.gamePk), opp: a2, home: side === "home" });
    }
  }
  lineupCache[date] = { at: Date.now(), data: day };
  return day;
}
async function mlbLineups(date: string | null) {
  const dates = date ? [date] : [nyDate(), addDays(nyDate(), 1)];
  const days: Record<string, any> = {};
  for (const d of dates) days[d] = await mlbLineupDay(d);
  return { sport: "mlb", days, updated: new Date().toISOString(), ...(errors.length ? { errors: errors.slice(0, 5) } : {}) };
}
function mlbLines(acc: Record<string, { b?: number[]; p?: number[] }>) {
  const lines: Record<string, { bat?: number[]; pit?: number[] }> = {};
  const r3 = (x: number) => Math.round(x * 1000) / 1000, r2 = (x: number) => Math.round(x * 100) / 100;
  for (const [id, a] of Object.entries(acc)) {
    const row: { bat?: number[]; pit?: number[] } = {};
    if (a.b) {
      const [g, pa, ab, r, h, hr, rbi, sb, tb, bb, hbp, sf, d2 = 0, d3 = 0, so = 0, ibb = 0, cs = 0] = a.b, den = ab + bb + hbp + sf, obp = den ? (h + bb + hbp) / den : 0;
      row.bat = [g, pa, ab, r, h, hr, rbi, sb, tb, ab ? r3(h / ab) : 0, r3(obp), r3(obp + (ab ? tb / ab : 0)), bb, hbp, sf, d2, d3, so, ibb, cs];
    }
    if (a.p) {
      const [g, gs, outs, w, l, sv, hld, k, er, bb, h, qs, hra = 0, hbp = 0, bf = 0] = a.p, ip = outs / 3;
      row.pit = [g, gs, r2(ip), w, l, sv, hld, k, er, bb, h, ip ? r2(er * 9 / ip) : 0, ip ? r2((bb + h) / ip) : 0, qs, outs, hra, hbp, bf];
    }
    lines[id] = row;
  }
  return lines;
}

// One-week slates: this NFL week's games and next week's, each { id, at, away, home, state }, so a one-week league can
// pick its games (GET ?sport=nfl&slates=1). Kept ten minutes (table fk_live, under "nfl-slates").
async function nflSlates() {
  const key = "nfl-slates";
  const r = await db(`fk_live?sport=eq.${key}&select=data,updated_at`);
  const row = r.ok ? (await r.json())[0] : null;
  if (row && Date.now() - Date.parse(row.updated_at) < 10 * 60e3) return row.data;
  const state: any = await getJSON("https://api.sleeper.app/v1/state/nfl").catch(() => null);
  if (!state) return row ? row.data : { weeks: [] };
  const season = Number(state.season), week = Number(state.week || 0) || 1;
  const tue1 = nflTue1(season, state);
  // this week and next: regular-season weeks 1 to 18, then the playoff rounds as weeks 19 to 22 (Week 18 offers the
  // Wild Card round next, once ESPN lists its games; the Conference championships offer the Super Bowl)
  let cur = week;
  if (state.season_type !== "regular") { const rd = await nflPostRound(); cur = rd ? 18 + rd : 0; }
  const ids = !cur ? [] : [cur, cur === 21 ? 22 : cur + 1].filter((w) => w <= 22);
  const weeks = [];
  for (const w of ids) {
    const post = w > 18;
    const board: any = await getJSON(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=${post ? 3 : 2}&week=${post ? espnPostWeek(w - 18) : w}&dates=${season}`).catch(() => ({ events: [] }));
    const games = (board.events || []).map((e: any) => {
      const cs = e.competitions?.[0]?.competitors || [], side = (h: string) => cs.find((c: any) => c.homeAway === h)?.team?.abbreviation;
      const ab = (x: string) => NFL_TEAM[x] || x;
      return { id: String(e.id), at: e.date, away: ab(side("away")), home: ab(side("home")), state: e.status?.type?.state || "pre" };
    }).filter((g: any) => g.away && g.home && g.away !== "TBD" && g.home !== "TBD").sort((a: any, b: any) => Date.parse(a.at) - Date.parse(b.at));
    if (post && !games.length) continue;   // a round whose matchups aren't set yet
    const { start, end } = nflWindow(tue1, w);
    weeks.push({ week: w, start, end, games, name: post ? NFL_POST_NAME[w - 18] : undefined });
  }
  const data = { season: String(season), weeks, updated: new Date().toISOString() };
  await db("fk_live", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ sport: key, data, updated_at: data.updated }) });
  return data;
}

// One-day slates: today's and tomorrow's NBA games in New York days, each { id, at, away, home, state }
// (GET ?sport=nba&slates=1). Shaped like the NFL's weeks so the same slate code reads both: each day is a "week"
// with a day. Kept five minutes (table fk_live, under "nba-slates"), so tip times and late scratches stay fresh.
async function nbaSlates() {
  const key = "nba-slates";
  const r = await db(`fk_live?sport=eq.${key}&select=data,updated_at`);
  const row = r.ok ? (await r.json())[0] : null;
  if (row && Date.now() - Date.parse(row.updated_at) < 5 * 60e3) return row.data;
  const today = nyDate(), days = [today, addDays(today, 1)];
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), sy = m >= 7 ? y : y - 1;
  const boards: any[] = await Promise.all(days.map((d) => getJSON(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${d.replace(/-/g, "")}`).catch(() => null)));
  if (boards.every((b) => !b)) return row ? row.data : { weeks: [] };
  const weeks = days.map((d, i) => {
    const games = ((boards[i] && boards[i].events) || []).map((e: any) => {
      const cs = e.competitions?.[0]?.competitors || [], side = (h: string) => cs.find((c: any) => c.homeAway === h)?.team?.abbreviation;
      const ab = (x: string) => NBA_TEAM[x] || x;
      return { id: String(e.id), at: e.date, away: ab(side("away")), home: ab(side("home")), state: e.status?.type?.state || "pre", off: /postpon|cancel/i.test(e.status?.type?.description || "") };
    }).filter((g: any) => g.away && g.home && !g.off).map(({ off, ...g }: any) => g).sort((a: any, b: any) => Date.parse(a.at) - Date.parse(b.at));
    return { day: d, start: d, end: d, games };
  });
  const data = { sport: "nba", season: `${sy}-${String(sy + 1).slice(2)}`, weeks, updated: new Date().toISOString() };
  await db("fk_live", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ sport: key, data, updated_at: data.updated }) });
  return data;
}

// One-night hockey slates: today's and tomorrow's regular-season NHL games in New York days, shaped like the NBA's
// (GET ?sport=nhl&slates=1), from the NHL's own schedule so the game ids match the week feed's box scores. Kept five
// minutes (table fk_live, under "nhl-slates").
async function nhlSlates() {
  const key = "nhl-slates";
  const r = await db(`fk_live?sport=eq.${key}&select=data,updated_at`);
  const row = r.ok ? (await r.json())[0] : null;
  if (row && Date.now() - Date.parse(row.updated_at) < 5 * 60e3) return row.data;
  const today = nyDate(), days = [today, addDays(today, 1)];
  const board: any = await getJSON(`https://api-web.nhle.com/v1/schedule/${today}`).catch(() => null);
  if (!board || !Array.isArray(board.gameWeek)) return row ? row.data : { weeks: [] };
  let season = "";
  const weeks = days.map((d) => {
    const day = board.gameWeek.find((x: any) => x.date === d);
    const games = ((day && day.games) || []).filter((g: any) => g.gameType === 2).map((g: any) => {
      const sy = String(g.season || ""); if (sy) season = `${sy.slice(0, 4)}-${sy.slice(-2)}`;
      return { id: String(g.id), at: g.startTimeUTC, away: g.awayTeam?.abbrev, home: g.homeTeam?.abbrev, state: nhlState(g) };
    }).filter((g: any) => g.away && g.home && g.state !== "off").sort((a: any, b: any) => Date.parse(a.at) - Date.parse(b.at));
    return { day: d, start: d, end: d, games };
  });
  if (!season) { const y = Number(today.slice(0, 4)), sy = Number(today.slice(5, 7)) >= 9 ? y : y - 1; season = `${sy}-${String(sy + 1).slice(-2)}`; }
  const data = { sport: "nhl", season, weeks, updated: new Date().toISOString() };
  await db("fk_live", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ sport: key, data, updated_at: data.updated }) });
  return data;
}

// Box scores for named games (GET ?sport=nba&games=id1,id2): { games: { id: { state, lines } } }, with the week's
// columns. Games in this week come from the week's feed (kept a minute); a game from an earlier week (a Sunday night
// game read on Monday) from the finished games kept for good, or from ESPN. A postponed game reads "off".
async function cfbSlates() {
  const r = await db("fk_live?sport=eq.cfb-slates&select=data,updated_at");
  const row = r.ok ? (await r.json())[0] : null;
  if (row && Date.now() - Date.parse(row.updated_at) < 60e3) return row.data;
  try {
    const data = await buildCfbSlates(getJSON);
    await db("fk_live", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ sport: "cfb-slates", data, updated_at: data.updated }) });
    return data;
  } catch (e) { if (row) return { ...row.data, stale: true }; throw e; }
}

async function gamesFor(sport: string, ids: string[]) {
  // College contests read their selected games directly instead of fetching a whole week's box scores.
  const wk = sport === "cbb" || sport === "cfb" ? null : await liveData(sport).catch(() => null);
  const out: Record<string, { state: string; lines: unknown }> = {};
  const state: Record<string, string> = {};
  for (const gs of Object.values((wk && wk.games) || {}) as Game[][]) for (const g of gs) state[g.id] = g.state;
  for (const id of ids) if (state[id]) out[id] = { state: state[id], lines: (wk && wk.boxes && wk.boxes[id]) || {} };
  const rest = ids.filter((id) => !out[id]);
  if (rest.length) {
    const have = await cached(sport, rest);
    for (const id of rest) if (have[id]) out[id] = { state: "post", lines: have[id] };
    if (sport === "nba") {
      const fresh: any[] = [];
      await pool(rest.filter((id) => !out[id]), 4, async (id) => {
        const s: any = await nbaSummary(id);
        if (!s) return;
        const st = s.header?.competitions?.[0]?.status?.type || {}, lines = nbaBox(s);
        const stt = /postpon|cancel/i.test(st.description || "") ? "off" : st.state || "pre";
        out[id] = { state: stt, lines };
        if (stt === "post") fresh.push({ gid: id, day: nyDate(Date.parse(s.header?.competitions?.[0]?.date || "") || Date.now()), final: true, lines });
      });
      await keep(sport, fresh);
    } else if (sport === "cbb") {
      const fresh: any[] = [];
      await pool(rest.filter((id) => !out[id]), 4, async (id) => {
        const s: any = await cbbSummary(getJSON, id);
        if (!s) return;
        const st = s.header?.competitions?.[0]?.status?.type || {}, lines = cbbBox(s);
        const stt = /postpon|cancel/i.test(st.description || "") ? "off" : st.state || "pre";
        out[id] = { state: stt, lines };
        if (stt === "post") fresh.push({ gid: id, day: nyDate(Date.parse(s.header?.competitions?.[0]?.date || "") || Date.now()), final: true, lines });
      });
      await keep(sport, fresh);
    } else if (sport === "cfb") {
      const schedule = await cfbSlates().catch(() => null), known: Record<string, any> = {};
      for (const w of (schedule && schedule.weeks) || []) for (const g of w.games) known[g.id] = g;
      const fresh: any[] = [];
      await pool(rest.filter(id => !out[id]), 4, async id => {
        const g = known[id];
        // No box score is needed before kickoff. A stale schedule must not hide a game that may have started.
        if (g && g.state === "pre" && Date.parse(g.at) > Date.now()) { out[id] = { state: "pre", lines: {} }; return; }
        const s: any = await getJSON(`${CFB_ESPN}/summary?event=${id}`).catch(() => null); if (!s) return;
        const type = s.header?.competitions?.[0]?.status?.type || {}, b = cfbBox(s);
        const st = /postpon|cancel/i.test(`${type.name || ""} ${type.description || ""}`) ? "off" : type.state || "pre";
        const lines = st === "pre" || st === "off" ? {} : { ...b.lines, ...b.def };
        out[id] = { state: st, lines };
        if (st === "post") fresh.push({ gid: id, day: nyDate(Date.parse(s.header?.competitions?.[0]?.date || "") || Date.now()), final: true, lines });
      });
      await keep(sport, fresh);
    } else if (sport === "nhl") {
      const fresh: any[] = [];
      await pool(rest.filter((id) => !out[id]), 4, async (id) => {
        const [box, landing, pbp]: any[] = await Promise.all([getJSON(`https://api-web.nhle.com/v1/gamecenter/${id}/boxscore`), getJSON(`https://api-web.nhle.com/v1/gamecenter/${id}/landing`),
          getJSON(`https://api-web.nhle.com/v1/gamecenter/${id}/play-by-play`).catch(() => null)]);
        const st = nhlState(box), lines = st === "pre" || st === "off" ? {} : nhlBox(box, landing, pbp);
        out[id] = { state: st, lines };
        if (st === "post") fresh.push({ gid: id, day: box.gameDate || nyDate(), final: true, lines });
      });
      await keep(sport, fresh);
    }
  }
  const cols = wk ? (wk.lines ? { lines: wk.lines } : { line: wk.line, cols: wk.cols }) : sport === "nba" ? { line: "pg", cols: NBA_COLS } : sport === "cbb" ? { line: "pg", cols: CBB_COLS } : sport === "cfb" ? { line: "tot", cols: CFB_COLS } : sport === "nhl" ? { lines: NHL_LINES } : {};
  return { sport, ...cols, games: out, updated: new Date().toISOString() };
}

const BUILD: Record<string, () => Promise<any>> = { nba, nfl, mlb, nhl, cbb, cfb };
// the week's feed for a sport: the kept copy if it's under a minute old, else built fresh and kept; a feed that's down
// gives the last copy marked stale
// While a game is on, the feed is rebuilt every 15 seconds (every 50 otherwise), shared by everyone asking. When it's
// due, one request claims the rebuild (moving updated_at forward only if nobody else has) and the rest get what's
// there, so a full league of open pages doesn't all hit ESPN at once.
const LIVE_MS = 15e3;
const isLive = (d: any) => !!(d && d.teams && Object.values(d.teams).some((t: any) => t && t.live > 0));
const freshFor = (d: any) => (isLive(d) ? LIVE_MS : FRESH_MS);
async function liveData(sport: string) {
  const r = await db(`fk_live?sport=eq.${sport}&select=data,updated_at`);
  const row = r.ok ? (await r.json())[0] : null;
  if (row && Date.now() - Date.parse(row.updated_at) < freshFor(row.data)) return row.data;
  // (a copy more than two minutes old isn't worth waiting on someone else for: it could be last week's)
  if (row && Date.now() - Date.parse(row.updated_at) < 120e3) {
    const claim = await db(`fk_live?sport=eq.${sport}&updated_at=eq.${encodeURIComponent(row.updated_at)}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ updated_at: new Date().toISOString() }) }).catch(() => null);
    const got = claim && claim.ok ? await claim.json().catch(() => []) : [];
    if (claim && claim.ok && !got.length) return row.data;          // someone else is rebuilding it right now
  }
  try {
    errors.length = 0;
    const data = await BUILD[sport]();
    // Server-owned player kickoff map also guards roster saves from older clients.
    const playerPool: any = await getJSON(`https://davidsolar.dev/fantasy-kit/data/${sport}.json`);
    data.kicks = {};
    for (const p of playerPool.players || []) {
      const times = (data.games?.[p.t] || []).map((g: Game) => Date.parse(g.at)).filter(Number.isFinite);
      if (times.length) data.kicks[String(p.id)] = Math.min(...times);
    }
    data.updated = new Date().toISOString();
    if (errors.length) data.errors = errors.slice(0, 5);
    await db("fk_live", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ sport, data, updated_at: data.updated }) });
    return data;
  } catch (e) {
    if (row) return Object.assign({}, row.data, { stale: true });
    throw e;
  }
}
const json = (data: unknown, extra: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...CORS, "content-type": "application/json", ...extra } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const q = new URL(req.url).searchParams, sport = q.get("sport") || "";
  if (sport === "nfl" && q.get("post")) {
    const round = Number(q.get("post")), now = new Date();
    const season = /^\d{4}$/.test(q.get("season") || "") ? Number(q.get("season")) : now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
    if (!(round >= 1 && round <= 4)) return json({ error: "post must be 1 to 4" }, {}, 400);
    errors.length = 0;
    return json(await nflPost(season, round).catch((e) => ({ season, round, players: {}, error: String(e) })), { "cache-control": "max-age=30" });
  }
  if (sport === "nfl" && q.get("slates")) return json(await nflSlates().catch((e) => ({ weeks: [], error: String(e) })), { "cache-control": "max-age=120" });
  if (sport === "nba" && q.get("slates")) return json(await nbaSlates().catch((e) => ({ weeks: [], error: String(e) })), { "cache-control": "max-age=60" });
  if (sport === "nhl" && q.get("slates")) return json(await nhlSlates().catch((e) => ({ weeks: [], error: String(e) })), { "cache-control": "max-age=60" });
  // college hoops: its featured slates for one-day games; the weekly feed below serves season leagues
  if (sport === "cbb" && q.get("slates")) return json(await cbbSlates(getJSON).catch((e) => ({ weeks: [], error: String(e) })), { "cache-control": "max-age=120" });
  if (sport === "cfb" && q.get("slates")) return json(await cfbSlates().catch((e) => ({ weeks: [], error: String(e) })), { "cache-control": "max-age=60" });
  if (sport === "mlb" && q.get("lineups")) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(q.get("date") || "") ? q.get("date") : null;
    errors.length = 0;
    return json(await mlbLineups(date).catch((e) => ({ days: {}, error: String(e) })), { "cache-control": "max-age=90" });
  }
  if (!BUILD[sport]) return json({ error: "sport must be nba, nfl, mlb, nhl, cbb or cfb" }, {}, 400);
  if (q.get("games")) {
    const ids = [...new Set(String(q.get("games")).split(",").map((x) => x.trim()).filter((x) => /^\d{1,12}$/.test(x)))].slice(0, sport === "cfb" ? 150 : 20);
    return json(await gamesFor(sport, ids).catch((e) => ({ games: {}, error: String(e) })), { "cache-control": "max-age=30" });
  }
  try {
    const d = await liveData(sport);
    return json(d, { "cache-control": isLive(d) ? "max-age=10" : "max-age=30" });
  } catch (e) {
    return json({ error: String(e) }, {}, 502);
  }
});
