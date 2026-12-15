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

  // Only the fields tools/mlb_hub_pull.py reads (its BAT/PIT columns, roster and free agent "keep" lists, the board,
  // payroll and WAR columns): the full responses run to a couple of hundred MB.
  const pick = (o, ks) => { const r = {}; for (const k of ks) if (o && o[k] !== undefined && o[k] !== null) r[k] = o[k]; return r; };
  const K = {
    proj: ["playerid", "xMLBAMID", "PlayerName", "teamid", "Team", "minpos", "Pos", "PA", "WAR", "wRC+", "Off", "Def", "R", "HR", "AVG", "OBP", "SLG", "SB",
      "GS", "G", "IP", "ERA", "FIP", "K-BB%", "SV", "K/9"],
    roster: ["type", "role", "position", "player", "playerid", "mlbamid", "age", "bats", "throws", "position1", "servicetime", "options", "roster40", "eta",
      "projectedlevel", "acquired", "injurynotes", "dbTeam", "draftyear", "draftround", "isNRI"],
    board: ["PlayerId", "UPID", "playerName", "playerTeamId", "Position", "positionDB", "Age", "cFV", "FV_Current", "cETA", "ETA_Current", "cRisk", "cOVR",
      "Ovr_Rank", "cORG", "Org_Rank", "mlevel", "llevel", "TLDR", "cSeason", "Season", "minorMasterId", "Team", "BirthDate"],
    minors: ["minormasterid", "xMLBAMID", "TeamName", "level", "G", "PA", "HR", "R", "RBI", "SB", "AVG", "OBP", "SLG", "wRC+", "GS", "W", "SV", "SO", "IP",
      "ERA", "WHIP", "K%", "BB%"],
    fa: ["playerId", "playerName", "position", "age", "war_prev", "war_proj", "team_prev", "free_agent_status", "qo", "qo_accepted", "med_years", "med_aav",
      "servicetime", "team_new", "team_new_shortname", "contract_years", "ContractTotal", "YearsTotal", "aav", "option_type", "option_status", "option_holder",
      "ContractType", "Bats", "Throws"],
    war: ["playerid", "xMLBAMID", "PA", "WAR", "IP", "GS"],
    sum: ["playerId", "MLBAMID", "playerName", "ContractType", "AAV", "ContractTotal", "startSeason", "endSeason", "endSeasonAll", "age", "servicetime",
      "servicetimeFallback", "LongContractSummaryPayrollNote"],
    yr: ["Season", "Salary", "Type", "ArbYear", "ArbSalaryProjection", "OptionBuyout", "TotalCBTHit"],
    other: ["Season", "PaymentAmount", "PaymentDescription"],
  };
  const nextData = (data) => '<script id="__NEXT_DATA__" type="application/json">' +
    JSON.stringify({ props: { pageProps: { dehydratedState: { queries: [{ state: { data } }] } } } }).replace(/</g, "\x5cu003c") + "</script>";
  const trim = (p, txt) => {
    if (p.startsWith("/roster-resource/")) {
      const m = txt.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (!m) throw new Error("no __NEXT_DATA__ (a human check?)");
      const d = JSON.parse(m[1]).props.pageProps.dehydratedState.queries[0].state.data;
      if (p.includes("/payroll/")) return nextData({
        dataContract: (d.dataContract || []).map((c) => ({ description: c.description, contractSummary: pick(c.contractSummary, K.sum),
          contractYears: (c.contractYears || []).map((y) => pick(y, K.yr)) })),
        dataOtherPayments: (d.dataOtherPayments || []).map((o) => pick(o, K.other)) });
      return nextData((Array.isArray(d) ? d : []).map((r) => pick(r, K.fa)));
    }
    if (/^\s*</.test(txt)) throw new Error("HTML instead of JSON (a human check?)");
    const d = JSON.parse(txt);
    if (p.startsWith("/api/projections")) return JSON.stringify((Array.isArray(d) ? d : []).map((r) => pick(r, K.proj)));
    if (p.startsWith("/api/depth-charts/")) return JSON.stringify((Array.isArray(d) ? d : []).map((r) => pick(r, K.roster)));
    if (p.startsWith("/api/prospects/")) return JSON.stringify((Array.isArray(d) ? d : []).map((r) => pick(r, K.board)));
    if (p.startsWith("/api/leaders/")) return JSON.stringify({ data: ((d && d.data) || []).map((r) => pick(r, K.war)) });
    return txt;
  };
  const got = window.__fgGot = {}, failed = {};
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
        try { got[p] = trim(p, txt); } catch (e) { failed[p] = String(e.message || e); break; }
        delete failed[p];
        break;
      } catch (e) { failed[p] = String(e && e.message || e); await wait(3000); }
    }
    await wait(1200); // polite: one request a second or so
  }
  // this calendar year's minor league lines, for the Draft Lab prospect pool (tools/fantasykit_data.py mlb_prospects,
  // FG_MINORS). FanGraphs serves them 200 rows a page (Dec. 2026), so every page, kept together under the path without paging
  const cy = now.getFullYear();
  for (const st of ["bat", "pit"]) {
    const p = `/api/leaders/minor-league/data?pos=all&level=0&lg=2,4,5,6,7,8,9,10,11,14,12,13,15,16,17,18,30,32&stats=${st}&qual=0&type=0&team=&season=${cy}&seasonEnd=${cy}&org=&ind=0&splitTeam=false`;
    const rows = [];
    try {
      for (let pg = 1; pg <= 60; pg++) {
        window.__fgProgress = `minor league ${st}, page ${pg}`;
        const r = await fetch(`${p}&pageitems=200&pagenum=${pg}`, { cache: "no-store", credentials: "include", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(60000) });
        if (r.status === 429) { await wait(20000); pg--; continue; }
        if (!r.ok) throw new Error("HTTP " + r.status);
        const d = await r.json(), a = Array.isArray(d) ? d : (d && d.data) || [];
        rows.push(...a.map((x) => pick(x, K.minors)));
        if (!a.length || Array.isArray(d) || rows.length >= (d.totalCount || 0)) break;
        await wait(1200);
      }
      got[p] = JSON.stringify(rows);
    } catch (e) { failed[p] = String(e && e.message || e); }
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
  window.__fgSizes = { rawKB: Math.round(raw.length / 1024), gzKB: Math.round(gz.length / 1024), parts };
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
