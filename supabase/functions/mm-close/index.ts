// Opening Weekend's close-game alerts (/pools/seed-line-draft/). pg_cron calls this every minute while a real
// tournament game is on and some pool has alerts turned on (mm_sl_close_tick, tools/fantasykit_pools_seedline.sql).
// It reads ESPN's college scoreboard for the days of the games on, finds the close ones (within 5 in the last four
// minutes, or overtime: close.mjs), claims each (pool, game) so it goes out once, and pushes it to every member who
// turned alerts on, on each of their devices (fk_push), signed with the site's VAPID keys (fk_clock_vapid).
//
//   ?hello=1   members who just turned alerts on get a push saying so (mm_sl_alerts wakes this when they do), and any
//              other push waiting in mm_sl_note goes out (mm_sl_notify wakes this for each)
//   ?dry=1     a look at a day's scoreboard (&day=YYYY-MM-DD, today's by default): the games on, which are close and the
//              push each would be; nothing is claimed or sent
//
// Every call needs the clock's token (x-fk-token), the same as fk-clock's; the RPCs check it.
import webpush from "npm:web-push@3.6.7";
import { parseBoard, closeOf, clock, message, wanted } from "./close.mjs";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SB = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?groups=50&limit=300&dates=";
// ESPN turns away requests that don't look like a browser (fk-live found the same)
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const SITE = "https://davidsolar.dev/pools/seed-line-draft/";

async function rpc(fn: string, body: unknown) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${fn}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

let vapidAt = 0, vapidOk = false;
async function vapid(token: string) {
  if (Date.now() - vapidAt < 30 * 60e3) return vapidOk;
  vapidAt = Date.now();
  const v = await rpc("fk_clock_vapid", { p_token: token }).catch(() => null);
  vapidOk = !!(v && v.vapid_public && v.vapid_private);
  if (vapidOk) webpush.setVapidDetails(v.vapid_subject || "mailto:leagues@davidsolar.dev", v.vapid_public, v.vapid_private);
  return vapidOk;
}
// one push to each of a person's devices; a device the push service says is gone is dropped from fk_push
async function pushSubs(token: string, subs: any, msg: Record<string, string>) {
  const list = Array.isArray(subs) ? subs : [];
  if (!list.length || !(await vapid(token))) return 0;
  let sent = 0;
  for (const sub of list) {
    try { await webpush.sendNotification(sub, JSON.stringify(msg), { TTL: 10 * 60, urgency: "high" }); sent++; }
    catch (err: any) { if (err && (err.statusCode === 404 || err.statusCode === 410)) await rpc("fk_clock_push_gone", { p_token: token, p_endpoint: sub.endpoint }).catch(() => null); }
  }
  return sent;
}

async function board(day: string) {
  const r = await fetch(SB + String(day).replace(/-/g, ""), { headers: { "user-agent": BROWSER_UA, accept: "application/json" } });
  if (!r.ok) throw new Error(`ESPN ${r.status}`);
  return parseBoard(await r.json());
}

// the minute's run: the games on, the close ones, and a push for each pool that hasn't had it
async function tick(token: string) {
  const due = await rpc("mm_sl_close_due", { p_token: token });
  if (due && due.error) return { error: due.error };
  const games = due.games || [], pools = due.pools || [];
  if (!games.length || !pools.length) return { games: games.length, pools: pools.length, close: 0 };
  const live: Record<string, any> = {};
  for (const day of [...new Set(games.map((g: any) => String(g.day)))]) Object.assign(live, await board(day as string));
  const want = wanted(games, live, pools);
  const close = games.filter((g: any) => closeOf(g, live[g.id])).length;
  if (!want.length) return { games: games.length, pools: pools.length, close, claimed: 0 };
  const c = await rpc("mm_sl_close_claim", { p_token: token, p_rows: want });
  const claimed = (c && c.claimed) || [], seen = new Set<string>();
  let pushed = 0;
  for (const x of claimed) {
    const p = pools.find((y: any) => y.pool === x.pool), g = games.find((y: any) => y.id === x.game);
    if (!p || !g) continue;
    const msg = message(g, live[g.id], p, SITE);
    for (const t of p.to || []) {
      // someone in two of these pools hears about a game once
      if (seen.has(`${t.user}|${g.id}`)) continue;
      seen.add(`${t.user}|${g.id}`);
      pushed += await pushSubs(token, t.push, msg).catch(() => 0);
    }
  }
  return { games: games.length, pools: pools.length, close, claimed: claimed.length, pushed };
}

// the pushes waiting: a hello for each member who just turned alerts on, and every note in mm_sl_note (a bet offered to
// someone, someone taking a call, a turn in the Sweet 16 draft)
async function hello(token: string) {
  const r = await rpc("mm_sl_hello_take", { p_token: token });
  if (r && r.error) return { error: r.error };
  let pushed = 0;
  for (const h of r.hello || []) {
    pushed += await pushSubs(token, h.push, { title: h.name || "Opening Weekend", body: "Close-game alerts are on: you'll get one when a tournament game is within 5 in the last four minutes, or in overtime.",
      url: `${SITE}?p=${encodeURIComponent(h.pool)}`, tag: `${h.pool}:close:hello` }).catch(() => 0);
  }
  const n = await rpc("mm_sl_note_take", { p_token: token }).catch(() => null), notes = (n && n.notes) || [];
  for (const x of notes) {
    pushed += await pushSubs(token, x.push, { title: x.title || "Opening Weekend", body: x.body, url: `${SITE}?p=${encodeURIComponent(x.pool)}`, tag: `${x.pool}:note:${x.id}` }).catch(() => 0);
  }
  return { hello: (r.hello || []).length, notes: notes.length, pushed };
}

// a look at one day's scoreboard, every Division I game, without claiming or sending anything
async function dry(token: string, day: string) {
  const due = await rpc("mm_sl_close_due", { p_token: token });
  if (due && due.error) return { error: due.error };
  const live = await board(day), rows: any[] = [];
  for (const [id, x] of Object.entries(live) as [string, any][]) {
    if (x.st !== "in") continue;
    const [a, b] = Object.keys(x.sc), g = { id, a, b };
    rows.push({ id, clock: clock(x), close: closeOf(g, x), push: message(g, x, { pool: "TEST", name: "Dry run", owners: {} }, SITE) });
  }
  return { day, games: Object.keys(live).length, on: rows.length, close: rows.filter((r) => r.close).length, rows: rows.slice(0, 40), tournament: { games: (due.games || []).length, pools: (due.pools || []).length } };
}

const todayET = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });

Deno.serve(async (req) => {
  const token = req.headers.get("x-fk-token") || "";
  if (!token) return new Response("Not the clock", { status: 401 });
  const q = new URL(req.url).searchParams;
  const run = q.get("hello") ? hello(token) : q.get("dry") ? dry(token, q.get("day") || todayET()) : (async () => ({ ...(await tick(token)), hello: await hello(token) }))();
  const out = await run.catch((e) => ({ error: String(e && e.message || e) }));
  return new Response(JSON.stringify(out), { status: (out as any).error === "no" ? 401 : 200, headers: { "Content-Type": "application/json" } });
});
