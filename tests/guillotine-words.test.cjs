// tools/guillotine_words.py: the site's name for the guillotine league follows its season, both ways
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), { execFileSync } = require("node:child_process");
const ROOT = path.join(__dirname, "..");
const FILES = ["index.html", "assets/projects.js", "fantasy/hub.js", "guillotine/index.html"];
test("a new season turns the recap back into the odds everywhere, and its champion turns it into that year's recap", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"));
  try {
    for (const f of [...FILES, "guillotine/league.json", "assets/og/guillotine-recap-2026.jpg"]) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(dir, f)); }
    const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
    const run = (season, alive) => {
      const names = ["Tai Streetz Lata?", "Holofernes", "Deviated Rectums"];
      fs.writeFileSync(path.join(dir, "guillotine/data.json"), JSON.stringify({ season, total_teams: 3, teams: names.map((name, i) => (i < alive ? { name } : { name, out: i })) }));
      execFileSync("python3", [path.join(ROOT, "tools/guillotine_words.py"), "--root", dir]);
      new Function("window", read("assets/projects.js"))({}); new Function(read("fantasy/hub.js"));   // still valid scripts
      return FILES.map(read);
    };
    run(2027, 3).forEach((s, i) => { assert.match(s, /Bastille Day Odds/, FILES[i]); assert.doesNotMatch(s, /Bastille Day: \d+ recap/, FILES[i]); });
    assert.match(read("guillotine/index.html"), /og\/guillotine\.jpg/);
    run(2026, 1).forEach((s, i) => { assert.match(s, /Bastille Day: 2026 recap/, FILES[i]); assert.match(s, /Jeff won/, FILES[i] ); });
    assert.match(read("guillotine/index.html"), /og\/guillotine-recap-2026\.jpg/);
    run(2027, 1).forEach((s, i) => assert.match(s, /Bastille Day: 2027 recap/, FILES[i]));
    assert.match(read("guillotine/index.html"), /og\/guillotine\.jpg/, "no picture for that year yet");
  } finally { fs.rmSync(dir, { recursive: true }); }
});
