// FanGraphs for the MLB hub, pulled through a browser on fangraphs.com. Since Nov 25, 2026 FanGraphs answers the site's
// GitHub job with a Cloudflare check (HTTP 403), so the requests tools/mlb_hub_pull.py makes are made here instead, in a
// real browser that passes the check. Run it on any www.fangraphs.com page: paste it into the console, or run it with a
// browser automation tool there (start it without awaiting, then poll window.__fgDone).
//
// It fetches the same paths the Python pull asks for (projections, depth-chart rosters, payroll pages, the prospect board,
// the free agent tracker, three seasons of WAR), keeps each response as text (just the __NEXT_DATA__ script of the HTML
// pages), gzips the bundle and hands it to Supabase in parts (fg_put, with the site's public key; see
// tools/fantasykit_pools.sql). The MLB hub job (mlb-hub.yml) reads the newest complete drop back (fg_get) and serves
// tools/mlb_hub_pull.py from it, so all the parsing stays in one place.
//
// Bundle: {season, pulled, got: {path: text}, failed: {path: reason}}
window.__fgDone = null;
window.__fgProgress = "starting";
(async () => {
  if (!/(^|\.)fangraphs\.com$/.test(location.hostname)) throw new Error("run this on a fangraphs.com page");
  const now = new Date(), S = now.getMonth() >= 10 ? now.getFullYear() + 1 : now.getFullYear(); // as season() in the pull
  const slugs = ["angels", "orioles", "red-sox", "white-sox", "guardians", "tigers", "royals", "twins", "yankees", "athletics",
    "mariners", "rays", "rangers", "blue-jays", "diamondbacks", "braves", "cubs", "reds", "rockies", "marlins", "astros",
    "dodgers", "brewers", "nationals", "mets", "phillies", "pirates", "cardinals", "padres", "giants"]; // FanGraphs team ids 1-30
  const paths = [];
  for (const sys of ["fangraphsdc", "steamer", "zips"]) for (const st of ["bat", "pit"]) paths.push(`/api/projections?type=${sys}&stats=${st}&pos=all&team=0&players=0&lg=all`);
  for (let t = 1; t <= 30; t++) paths.push(`/api/depth-charts/roster?teamid=${t}`);
  for (const s of slugs) paths.push(`/roster-resource/payroll/${s}`);
  const y = S - 1;
  for (const [d, yr] of [[`${y + 1}prospect`, y + 1], [`${y}updated`, y], [`${y}prospect`, y]]) paths.push(`/api/prospects/board/prospects-list?draft=${d}&season=${yr}&playerid=&position=&statType=player`);
  for (let yr = S - 5; yr <= S; yr++) paths.push(`/roster-resource/free-agent-tracker?season=${yr}`);
  for (let yr = S - 3; yr < S; yr++) for (const st of ["bat", "pit"]) paths.push(`/api/leaders/major-league/data?pos=all&stats=${st}&lg=all&qual=0&type=8&season=${yr}&season1=${yr}&month=0&team=0&pageitems=3000&pagenum=1&ind=0&rost=0&players=&sortdir=default&sortstat=WAR`);

  const got = {}, failed = {};
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i], html = p.startsWith("/roster-resource/");
    window.__fgProgress = `${i + 1}/${paths.length} ${p.slice(0, 60)}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetch(p, { cache: "no-store", credentials: "include", headers: { Accept: html ? "text/html" : "application/json" }, signal: AbortSignal.timeout(60000) });
        if (r.status === 429) { await wait(20000 * (attempt + 1)); continue; }
        const txt = await r.text();
        if (!r.ok) { failed[p] = "HTTP " + r.status; break; }
        if (html) {
          const m = txt.match(/<script id="__NEXT_DATA__"[^>]*>[\s\S]*?<\/script>/);
          if (!m) { failed[p] = "no __NEXT_DATA__ (a human check?)"; break; }
          got[p] = m[0];
        } else {
          if (/^\s*</.test(txt)) { failed[p] = "HTML instead of JSON (a human check?)"; break; }
          got[p] = txt;
        }
        delete failed[p];
        break;
      } catch (e) { failed[p] = String(e && e.message || e); await wait(3000); }
    }
    await wait(1200); // polite: one request a second or so
  }
  const n = Object.keys(got).length;
  if (n < 40) throw new Error(`only ${n} of ${paths.length} pages came back; first failure: ${Object.entries(failed)[0]}`);

  window.__fgProgress = "compressing";
  const raw = new TextEncoder().encode(JSON.stringify({ season: S, pulled: now.toISOString().slice(0, 16) + "Z", got, failed }));
  const gz = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
  let b64 = "";
  for (let i = 0; i < gz.length; i += 0x8000) b64 += String.fromCharCode.apply(null, gz.subarray(i, i + 0x8000));
  b64 = btoa(b64);
  const SIZE = 800000, parts = Math.ceil(b64.length / SIZE);
  if (parts > 12) throw new Error(`bundle too big: ${parts} parts`);
  const batch = now.toISOString().replace(/[-:]/g, "").slice(0, 13) + "-" + Math.random().toString(36).slice(2, 8).padEnd(6, "0");
  let last = null;
  for (let k = 0; k < parts; k++) {
    window.__fgProgress = `uploading part ${k + 1}/${parts}`;
    const r = await fetch("https://baxrczyufqbzrogftmyn.supabase.co/rest/v1/rpc/fg_put", { method: "POST",
      headers: { apikey: "sb_publishable_brDXGevzcoI7mBaPO7Plow_yaUy4gk4", "Content-Type": "application/json" },
      body: JSON.stringify({ batch, part: k, parts, data: b64.slice(k * SIZE, (k + 1) * SIZE) }) });
    const txt = await r.text();
    if (!r.ok) throw new Error("Supabase said " + r.status + ": " + txt.slice(0, 200));
    last = JSON.parse(txt);
  }
  window.__fgProgress = "done";
  window.__fgDone = Object.assign({ ok: true, pages: n, of: paths.length, failed: Object.keys(failed).map((p) => p.slice(0, 70) + " " + failed[p]),
    rawKB: Math.round(raw.length / 1024), gzKB: Math.round(gz.length / 1024), parts, batch }, last);
  return window.__fgDone;
})().catch((e) => { window.__fgDone = { error: String(e && e.message || e) }; });
