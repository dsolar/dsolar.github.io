// Draft Lab short links (404.html): /fantasy/<slug>[/<sport or tab>] looks the name up with fk_slug and goes there
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const html = fs.readFileSync(path.join(__dirname, "..", "404.html"), "utf8");
const code = html.match(/<script>\s*(\/\* Draft Lab short links[\s\S]*?)<\/script>/)[1];
async function go(pathname, hash, answer) {
  const sent = [], went = [], style = { visibility: "" };
  const location = { pathname, hash: hash || "", replace: (u) => went.push(u) };
  const fetch = async (url, o) => { sent.push(JSON.parse(o.body)); return { json: async () => answer }; };
  vm.runInNewContext(code, { location, fetch, document: { documentElement: { style } }, setTimeout: () => 0, JSON });
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  return { sent, went, style };
}
test("a club's link and its tabs, a sport inside it, and a league with a tab", async () => {
  let r = await go("/fantasy/decathlon", "", { kind: "club", id: "ybk", rest: [] });
  assert.deepEqual(r.sent, [{ p_parts: ["decathlon"] }]);
  assert.deepEqual(r.went, ["/fantasy/leagues/?club=ybk"]);
  assert.equal(r.style.visibility, "hidden", "the 404 page stays hidden while it goes");
  r = await go("/fantasy/Decathlon/trades/", "", { kind: "club", id: "ybk", rest: ["trades"] });
  assert.deepEqual(r.sent, [{ p_parts: ["decathlon", "trades"] }]);
  assert.deepEqual(r.went, ["/fantasy/leagues/?club=ybk#trades"]);
  r = await go("/fantasy/decathlon", "#dates", { kind: "club", id: "ybk", rest: [] });
  assert.deepEqual(r.went, ["/fantasy/leagues/?club=ybk#dates"], "a hash rides along");
  r = await go("/fantasy/decathlon/draft", "", { kind: "club", id: "ybk", combined: true, rest: ["draft"] });
  assert.deepEqual(r.went, ["/fantasy/club-draft/?club=ybk"]);
  r = await go("/fantasy/decathlon/nba", "", { kind: "league", id: "flg", rest: [] });
  assert.deepEqual(r.went, ["/fantasy/league/?id=flg"]);
  r = await go("/fantasy/yoenis/players", "", { kind: "league", id: "yoenis", rest: ["players"] });
  assert.deepEqual(r.went, ["/fantasy/league/?id=yoenis#players"]);
});
test("no match shows the 404, and other addresses never ask", async () => {
  let r = await go("/fantasy/nope", "", { error: "No league with that link." });
  assert.deepEqual(r.went, []); assert.equal(r.style.visibility, "");
  r = await go("/some/where", "", null);
  assert.deepEqual(r.sent, []); assert.deepEqual(r.went, []);
});

test("an invite link: the league's name, /join/ and the code, as typed", async () => {
  let r = await go("/fantasy/decathlon/join/AbC123", "", { kind: "club", id: "ybk", rest: ["join", "abc123"] });
  assert.deepEqual(r.went, ["/fantasy/leagues/?club=ybk&code=AbC123"]);
  r = await go("/fantasy/yoenis/join/Zz9", "", { kind: "league", id: "yoenis", rest: ["join", "zz9"] });
  assert.deepEqual(r.went, ["/fantasy/leagues/?join=yoenis&code=Zz9"]);
});

test("the rest of a link rides along: ?tv=card for a second screen", async () => {
  const sent = [], went = [];
  const location = { pathname: "/fantasy/decathlon-nba", hash: "#draft", search: "?tv=card", replace: (u) => went.push(u) };
  const fetch = async (u, o) => { sent.push(1); return { json: async () => ({ kind: "league", id: "flg", rest: [] }) }; };
  vm.runInNewContext(code, { location, fetch, document: { documentElement: { style: {} } }, setTimeout: () => 0, JSON });
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  assert.deepEqual(went, ["/fantasy/league/?id=flg&tv=card#draft"]);
});
