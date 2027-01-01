// The Pages deploy (.github/workflows/pages-deploy.yml) publishes after every workflow that commits to main: a commit
// pushed by a workflow doesn't start other workflows, so each one has to be named in its workflow_run list, or its
// commits would wait for the hourly backstop.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = path.join(ROOT, ".github", "workflows");
const nameOf = (src) => { const m = src.match(/^name:\s*(.+)$/m); return m ? m[1].trim().replace(/^["']|["']$/g, "") : null; };
const deploy = fs.readFileSync(path.join(DIR, "pages-deploy.yml"), "utf8");
const listed = (() => {
  const block = deploy.slice(deploy.indexOf("workflow_run:"), deploy.indexOf("types: [completed]"));
  return [...block.matchAll(/^\s+- "([^"]+)"$/gm)].map((m) => m[1]);
})();

test("every workflow that commits to main starts a publish when it finishes", () => {
  const pushers = fs.readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f) && f !== "pages-deploy.yml")
    .map((f) => [f, fs.readFileSync(path.join(DIR, f), "utf8")]).filter(([, src]) => /\bgit push\b/.test(src));
  assert.ok(pushers.length > 10, "found the data workflows");
  for (const [f, src] of pushers) assert.ok(listed.includes(nameOf(src)), `${f} ("${nameOf(src)}") commits to main: add its name to pages-deploy.yml's workflow_run list`);
});

test("every workflow named there exists", () => {
  const names = new Set(fs.readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f)).map((f) => nameOf(fs.readFileSync(path.join(DIR, f), "utf8"))));
  assert.ok(listed.length > 10);
  for (const n of listed) assert.ok(names.has(n), `no workflow is named "${n}"`);
});

test("the publish minifies only Draft Lab's and Pools' own files, and never an already-minified one", () => {
  const src = fs.readFileSync(path.join(ROOT, "tools", "minify-draftlab.mjs"), "utf8");
  assert.match(src, /const DIRS = \["fantasy-kit", "fantasy"\]/);
  assert.match(src, /\\\.min\\\.\(js\|css\)\$/);
  assert.match(deploy, /node tools\/minify-draftlab\.mjs/);
  // the browser checks gate the minified code, and a failure publishes the source
  assert.match(deploy, /git checkout -- fantasy-kit fantasy/);
});
