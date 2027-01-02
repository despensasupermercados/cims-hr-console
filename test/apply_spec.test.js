// scripts/apply-spec.mjs must be a no-op on a file that already carries the change (docs/apply-bot.md: "Idempotent").
// 1 Jan 2027: the session branch was reset to main and force-pushed; the push carried apply/report-outbox.json, the
// apply-spec workflow re-ran it, and its second block — an INSERTION, whose new text contains the old anchor — was
// applied again: src/worker.js got the report-outbox block twice ("Identifier '_reportOutboxReady' has already been
// declared") on the branch of PR #430. The "already applied" test read `new present AND old absent`, which an
// insertion can never satisfy (its anchor stays in the file).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "apply-spec.mjs");
const b64 = (s) => Buffer.from(s, "utf-8").toString("base64");

function run(dir, spec) {
  writeFileSync(join(dir, "spec.json"), JSON.stringify(spec));
  const r = spawnSync(process.execPath, [SCRIPT, "spec.json"], { cwd: dir, encoding: "utf-8" });
  assert.equal(r.status, 0, r.stderr);
  return readFileSync(join(dir, spec.target), "utf-8");
}

function fixture(body) {
  const dir = mkdtempSync(join(tmpdir(), "apply-spec-"));
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "w.js"), body);
  return dir;
}

test("an insertion spec (new text contains the anchor) applies once and is a no-op the second time", () => {
  const anchor = "const a = 1;\n";
  const dir = fixture("// top\n" + anchor + "// end\n");
  const spec = { target: "src/w.js", blocks: [{ o: b64(anchor), n: b64(anchor + "const b = 2;\n") }] };
  const once = run(dir, spec);
  assert.equal(once, "// top\nconst a = 1;\nconst b = 2;\n// end\n");
  const twice = run(dir, spec);
  assert.equal(twice, once, "the block was inserted a second time");
});

test("a replace spec still applies once and is skipped once applied; a stale block is skipped", () => {
  const dir = fixture("let x = 'old';\n");
  const spec = { target: "src/w.js", blocks: [{ o: b64("'old'"), n: b64("'new'") }, { o: b64("gone();"), n: b64("here();") }] };
  assert.equal(run(dir, spec), "let x = 'new';\n");
  assert.equal(run(dir, spec), "let x = 'new';\n");
});

test("every spec kept under apply/ is a no-op on the repository's own files", () => {
  const root = join(dirname(SCRIPT), "..");
  for (const name of ["apply/report-outbox.json", "apply/recruitment-link.json"]) {
    let spec;
    try { spec = JSON.parse(readFileSync(join(root, name), "utf-8")); } catch { continue; }
    const dir = fixture("");
    writeFileSync(join(dir, spec.target), readFileSync(join(root, spec.target), "utf-8"));
    const before = readFileSync(join(dir, spec.target), "utf-8");
    assert.equal(run(dir, spec), before, name + " changed " + spec.target + " on a file that already carries it");
  }
});
