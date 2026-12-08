// The count IMPORT route (apiContractCountImport) end to end against a recording D1 fake:
//   1. dry-run writes nothing and reports before -> after, duplicates, unmatched, unparsed;
//   2. apply upserts the MATCHED crew only, stamped with the file's as-of date;
//   3. a duplicate id in the file never reaches the table (§6: flag, never pick);
//   4. a half file (one tab) is refused before any read.
// And the board: rotationSections' Contracts number is TDG's count when it exists, the date-derived
// count only for a crew the count file does not carry — plus the board now reports its own age.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";

const SRC = new URL("../src/worker.js", import.meta.url);
const TMP = new URL(`../src/__cnt_${process.pid}__.mjs`, import.meta.url);
writeFileSync(TMP, readFileSync(SRC, "utf-8") + "\nexport { apiContractCountImport, KEYMAN_VERSION };\n", "utf-8");
let apiContractCountImport, KEYMAN_VERSION;
try { ({ apiContractCountImport, KEYMAN_VERSION } = await import(TMP.href)); } finally { unlinkSync(TMP); }

const HEAD = ["CREW ID", "CREW NAME", "COMPLETED CONTRACTS", "POSITION"];
const SHEETS = {
  ACTIVE: [HEAD,
    ["493010", "Espenilla, Zandro", "7 Contracts", "Senior Printer Specialist"],
    ["569037", "Olid, Jim", "2 Contracts", "Printer Specialist"],
    ["647250", "Encina, Ariel Rafhael", "Ongoing", "Junior Printer Specialist"]],
  INACTIVE: [HEAD,
    ["517755", "Paygane, Erik", "2 Contracts", "Printer Specialist"],
    ["517755", "Paygane, Erik", "4 Contracts", "Printer Specialist"]],
};
const ROSTER = [
  { agency_id: "SC-0038467", first_name: "Zandro", last_name: "Espenilla", ship_crew_id: "493010" },
  { agency_id: "SC-0040153", first_name: "Jim", last_name: "Olid", ship_crew_id: "569037" },
  { agency_id: "SC-0038385", first_name: "Erik", last_name: "Paygane", ship_crew_id: "517755" },
];

function fakeEnv(state = {}) {
  const writes = [], batches = [];
  const DB = {
    prepare(sql) {
      const S = String(sql).replace(/\s+/g, " ").trim();
      const s = { sql: S, args: [] };
      s.bind = (...a) => ({ ...s, args: a });
      s.run = async function () { writes.push(this); return { meta: { changes: 1 } }; };
      s.first = async () => null;
      s.all = async () => {
        if (S.startsWith("SELECT agency_id, first_name, last_name, ship_crew_id FROM crew")) return { results: ROSTER };
        if (/^SELECT sc, (km, )?completed(, as_of)? FROM contract_count/.test(S)) return { results: state.current || [] };
        return { results: [] }; // KC3_LEGS_SQL (the derived fallback) and anything else: empty
      };
      return s;
    },
    async batch(stmts) { batches.push(stmts); for (const st of stmts) writes.push(st); return stmts.map(() => ({ success: true })); },
  };
  return { env: { DB }, writes, batches };
}
const req = (body) => ({ json: async () => body });
const session = { email: "miguel@example.invalid" };
const dataWrites = (writes) => writes.filter((w) => /^INSERT INTO contract_count/.test(w.sql));

test("dry-run: nothing written; before -> after per crew, the duplicate flagged, the unmatched named", async () => {
  const { env, writes } = fakeEnv({ current: [{ sc: "SC-0040153", completed: 1 }] });
  const r = await (await apiContractCountImport(req({ sheets: SHEETS, asOf: "2026-09-24", dryRun: true }), env, session)).json();
  assert.equal(r.dryRun, true);
  assert.equal(r.asOf, "2026-09-24");
  assert.deepEqual(r.tabs, { ACTIVE: 3, INACTIVE: 2 });
  assert.equal(r.matched, 2, "Espenilla and Olid; Encina is not on this roster; Paygane is a duplicate");
  assert.equal(r.unmatched, 1);
  assert.equal(r.duplicates.length, 1);
  assert.equal(r.duplicates[0].id, "517755");
  const olid = r.changes.find((c) => c.sc === "SC-0040153"), zandro = r.changes.find((c) => c.sc === "SC-0038467");
  assert.deepEqual([olid.before, olid.after], [1, 2]);
  assert.deepEqual([zandro.before, zandro.after], [null, 7], "never counted before");
  assert.equal(dataWrites(writes).length, 0, "a dry-run writes nothing");
});

test("apply: matched crew upserted with the as-of date; the duplicate and the unmatched never reach the table", async () => {
  const { env, writes } = fakeEnv();
  const r = await (await apiContractCountImport(req({ sheets: SHEETS, asOf: "2026-09-24" }), env, session)).json();
  assert.equal(r.ok, true);
  assert.equal(r.applied, 2);
  const rows = dataWrites(writes);
  assert.equal(rows.length, 2);
  const bySc = Object.fromEntries(rows.map((w) => [w.args[0], w.args]));
  assert.deepEqual(bySc["SC-0038467"].slice(1, 6), ["493010", 7, "Senior Printer Specialist", "ACTIVE", "2026-09-24"]);
  assert.deepEqual(bySc["SC-0040153"].slice(1, 6), ["569037", 2, "Printer Specialist", "ACTIVE", "2026-09-24"]);
  assert.equal(bySc["SC-0038385"], undefined, "Paygane: the file says 2 and 4 — nothing is written until it says one thing");
  assert.match(rows[0].sql, /ON CONFLICT\(sc\) DO UPDATE/, "an upsert: re-importing a newer file replaces, never duplicates");
  assert.equal(bySc["SC-0038467"][7], "miguel@example.invalid", "who imported it is on the row");
});

test("a file with one tab is refused before any read", async () => {
  const { env, writes } = fakeEnv();
  const res = await apiContractCountImport(req({ sheets: { ACTIVE: SHEETS.ACTIVE } }), env, session);
  assert.equal(res.status, 400);
  const r = await res.json();
  assert.equal(r.error, "need_both_tabs");
  assert.equal(dataWrites(writes).length, 0);
});

test("no as-of in the request: REFUSED — the file says its own date, the import day is never stamped instead", async () => {
  const { env, writes } = fakeEnv();
  const res = await apiContractCountImport(req({ sheets: SHEETS, dryRun: true }), env, session);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "need_as_of");
  const bad = await apiContractCountImport(req({ sheets: SHEETS, asOf: "24 Sep 2026", dryRun: true }), env, session);
  assert.equal(bad.status, 400, "an unparseable as-of is refused too, never stored as text or replaced by today");
  assert.equal(dataWrites(writes).length, 0);
});

test("an OLDER file than the count loaded is refused unless forced; rows the file no longer carries are listed and removed on apply", async () => {
  const current = [{ sc: "SC-0040153", completed: 3, as_of: "2026-10-20" }, { sc: "SC-GONE", completed: 5, as_of: "2026-10-20" }];
  const { env, writes } = fakeEnv({ current });
  const dry = await (await apiContractCountImport(req({ sheets: SHEETS, asOf: "2026-09-24", dryRun: true }), env, session)).json();
  assert.equal(dry.loadedAsOf, "2026-10-20");
  assert.equal(dry.olderThanLoaded, true);
  assert.deepEqual(dry.notInFile, [{ sc: "SC-GONE", completed: 5, as_of: "2026-10-20" }], "a crew with a TDG count today that this file does not carry");
  const refused = await apiContractCountImport(req({ sheets: SHEETS, asOf: "2026-09-24" }), env, session);
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).error, "older_than_loaded");
  assert.equal(dataWrites(writes).length, 0, "nothing rolled back silently");
  const forced = await (await apiContractCountImport(req({ sheets: SHEETS, asOf: "2026-09-24", force: true }), env, session)).json();
  assert.equal(forced.ok, true);
  assert.equal(forced.removed, 1);
  // 6 Oct 2026 review: removal names the rows. "Everything this apply did not write" also wiped a crew the file
  // DOES carry but could not import (a duplicated cruise-line id, a collision) — see the next test.
  const del = writes.find((w) => /DELETE FROM contract_count WHERE sc IN \(\?\)/.test(w.sql));
  assert.ok(del, "the row the file no longer carries goes: the crew falls back to the derived count (§10c)");
  assert.deepEqual(del.args, ["SC-GONE"], "by name — only the crew listed as notInFile");
  assert.equal(writes.some((w) => /imported_at IS NOT/.test(w.sql)), false);
});

test("a crew the file carries but could not import (duplicated id with differing counts, a collision) keeps the loaded count", async () => {
  // Paygane 517755 is listed twice (2 and 4) in INACTIVE: flagged, never picked (§6) — and never wiped.
  const current = [{ sc: "SC-0038385", km: "517755", completed: 3, as_of: "2026-09-01" }, { sc: "SC-GONE", km: "999", completed: 5, as_of: "2026-09-01" }];
  const { env, writes } = fakeEnv({ current });
  const dry = await (await apiContractCountImport(req({ sheets: SHEETS, asOf: "2026-09-24", dryRun: true }), env, session)).json();
  assert.deepEqual(dry.notInFile.map((r) => r.sc), ["SC-GONE"], "Paygane is in the file (twice) — not 'not in file'");
  assert.equal(dry.duplicates.length, 1);
  const r = await (await apiContractCountImport(req({ sheets: SHEETS, asOf: "2026-09-24" }), env, session)).json();
  assert.equal(r.ok, true);
  assert.equal(r.removed, 1);
  const dels = writes.filter((w) => /DELETE FROM contract_count/.test(w.sql));
  assert.equal(dels.length, 1);
  assert.deepEqual(dels[0].args, ["SC-GONE"]);
  assert.equal(dataWrites(writes).some((w) => w.args[0] === "SC-0038385"), false, "the duplicated row is not imported either");
});


test("the board reads TDG's count and says its own age (static: the wave carries both reads)", () => {
  const src = readFileSync(SRC, "utf-8");
  const body = src.slice(src.indexOf("async function rotationSections("), src.indexOf("// Days worked THIS MONTH"));
  // Both new reads sit INSIDE the one concurrent wave (§12), not as a second await.
  // The READ wave is the destructuring one (`const [HIST, ...] = await Promise.all([`); the ensure wave
  // comes first in the function and closes before it.
  const at = body.indexOf("= await Promise.all([");
  const wave = body.slice(at, body.indexOf("]);", at));
  assert.match(wave, /FROM contract_count/, "TDG's count is read in the wave");
  assert.match(wave, /MAX\(imported_at\) AS stamp, COUNT\(\*\) AS rows, COUNT\(DISTINCT sc\) AS crew FROM keyman_contract3/, "the Counter's age is read in the wave");
  // The imported count overrides the date-derived one, per crew, and the derived stays as the fallback —
  // through cumulativeContracts, with the seeded baseline, like every other reader (5 Oct 2026: the board
  // dropped the baseline and showed "Contracts 0" for a crew the crew list showed at 3).
  assert.match(body, /const cc = cumulativeContracts\(tdgCount\[sc\] != null \? tdgCount\[sc\] : null, applyOverride\(c, ovMap\[sc\]\)\.baseline_count, derivedBy\[sc\] \|\| 0, tdgAdded\[sc\] \|\| 0\);/);
  assert.match(body, /tdgAdded\[r\.sc\] = completedSince\(r\.as_of, ccRowOf\(r\), today\)/, "contracts finished since the count file ride on top (8 Oct 2026) — the whole row, embark included (16 Oct 2026)");
  assert.match(body, /derivedBy\[sc\] = fullContracts\(/, "derived remains the fallback for a crew the count file does not carry");
  assert.match(wave, /baseline_count, med_exp, sirb_exp, pp_exp, usv_exp, sch_exp, " \+ TDG_ABSENT_COL \+ " FROM crew " \+ TDG_ABSENT_JOIN \+ " WHERE redacted=0/, "the baseline rides the existing crew read");
  assert.match(wave, /retired, baseline_count, med_exp/, "and the manual baseline rides the override read (0 is a valid override)");
  // ...and the response says where its numbers come from.
  assert.match(body, /sources, issues, fileKept, inDock/, "the response carries its sources and the TDG-says-otherwise list");
  assert.match(body, /seed: KEYMAN_VERSION/, "a NULL stamp is named as the bundled seed, not left blank");
  // 7 Oct 2026 (Miguel: "remove this"): the page no longer prints a sources line, a hint or a ship count above the
  // ships — the API keeps `sources`, the Keyman board starts with the first ship.
  assert.doesNotMatch(src, /rotSourcesLine|Each ship shows its full crew history|id=rothead/);
  assert.match(body, /registry: \{ at: _lastRun\.run_at/, "the response carries the kept file's date");
});

test("every grade reader takes TDG's stated count first, in its own wave, and keeps the derived fallback (static)", () => {
  // The four places a rank / base salary is computed: the crew list, the Score Card, the ledger and
  // the PDF statement. Each reads contract_count INSIDE its existing wave (§12) and passes the result
  // through cumulativeContracts, whose fallback is the pre-24-Sep baseline + derived rule.
  const src = readFileSync(SRC, "utf-8");
  const fn = (name, len = 6000) => src.slice(src.indexOf(name), src.indexOf(name) + len);
  const wave = (body) => { const at = body.indexOf("= await Promise.all(["); return body.slice(at, body.indexOf("]);", at)); };
  const crew = fn("async function apiCrew(");
  assert.match(wave(crew), /contractCountMap\(env\)/, "crew list: the count is read in the wave");
  assert.match(crew, /ensureContractCount\(env\)\]\)/, "crew list: the table is ensured in the ensure wave, not per crew");
  const bonus = fn("async function apiBonusCrew(");
  const bonusWave2 = bonus.slice(bonus.indexOf("const [baseline, outs, legRowsRes, tdgRow, pendAud]"));
  assert.match(bonusWave2.slice(0, bonusWave2.indexOf("]);")), /FROM contract_count WHERE sc=\?/, "Score Card: the count is read in the second wave");
  assert.match(bonus, /cumulativeContracts\(tdgRow \? tdgRow\.completed : null, baseline, legN, tdgRow \? completedSince\(tdgRow\.as_of, ccRowOf\(tdgRow\), /);
  assert.match(bonus, /fullContracts\(legRows\.map\(legShape\)\)/, "the derived number is still computed — it is the fallback");
  const ledger = fn("async function apiContracts(");
  assert.match(wave(ledger), /contractCountMap\(env\)/, "ledger: the count is read in the wave");
  assert.match(ledger, /cumulativeContracts\(TDG\[b\.agency_id\]/);
  const stmt = fn("async function gatherStatement(", 4000); // 13 Oct 2026: the wave gained the typed-ports read
  assert.match(stmt, /FROM contract_count WHERE sc=\?/);
  assert.match(stmt, /cumulativeContracts\(tdgRow \? tdgRow\.completed : null, baseline, fc, tdgRow \? completedSince\(tdgRow\.as_of, ccRowOf\(tdgRow\), /);
  assert.match(stmt, /CC_ONE_WITH_OFF_SQL/, "the statement reads the count with the file's debark, one query");
  // Every one of them says where its number came from.
  for (const [n, body] of [["crew", crew], ["bonus", bonus], ["ledger", ledger], ["statement", stmt]]) assert.match(body, /contracts_source: cc\.source/, n + " reports contracts_source");
  // The consecutive bonus count (money, §1) is not what changed: crewCount / contractLedgerRow still feed `count`.
  assert.match(bonus, /const count = await crewCount\(env, cr\.id, baseline\)/);
  assert.match(ledger, /contractLedgerRow\(b\.baseline_count, ov\.baseline_count, lo\)/);
  assert.match(bonus, /nextRungIfClean: ladderValue\(count \+ 1\)/, "the ladder still reads the consecutive count, never the cumulative one");
});

test("the page labels the two counts apart: completed (grade) vs bonus count (consecutive)", () => {
  const src = readFileSync(SRC, "utf-8");
  // Before this change the crew card printed the CONSECUTIVE bonus count under the label
  // "completed contract(s)" — a crew reset by a gate read as having completed fewer contracts.
  // 12 Oct 2026 (crew profile A+): the profile's number row keeps the two apart, each tile with its source — the
  // completed count is TDG's (+ finished since), else the bonus route's cumulative number; the bonus count is the
  // consecutive one, read from the bonus route only.
  assert.match(src, /var cnN=CN&&CN\.n!=null\?CN\.n:\(bz&&bz\.contracts!=null\?bz\.contracts:0\);/);
  assert.match(src, /pfNum\(cnN,'Completed contracts',cnSrc\)/);
  assert.match(src, /pfNum\(bz&&!bz\.error&&bz\.count!=null\?bz\.count:'—','Bonus count \(consecutive\)'/);
  assert.match(src, /d\.rank\+' \('\+d\.contracts\+' completed '\+ctSrc\(d\)\+'\) · Bonus count <b>'\+d\.count/);
  assert.match(src, /function ctSrc\(x\)/);
  assert.match(src, /date-derived, count file not loaded/, "a missing count file is said, in amber, not hidden");
});

// TDG's newer count files spell the month in full ("..._as_of_08_October_2026.xlsx"); the page read only
// "08 Oct 2026". And the regex is page code inside a template literal: tested on the SERVED page, where a single
// backslash is dropped (the live page read d{1,2}, a literal "d", until 8 Oct 2026).
test("the count file's as-of date is read from TDG's filename with the month short or spelled in full (on the served page)", async () => {
  const SRC = new URL("../src/worker.js", import.meta.url);
  const TMPU = new URL(`../src/__ccre_${process.pid}__.mjs`, import.meta.url);
  writeFileSync(TMPU, readFileSync(SRC, "utf-8") + "\nexport { APP_HTML };\n", "utf-8");
  let APP_HTML; try { ({ APP_HTML } = await import(TMPU.href)); } finally { unlinkSync(TMPU); }
  const m = /var m=\/(as\[_ \]of[^\n]*?)\/i\.exec\(String\(f\.name/.exec(APP_HTML);
  assert.ok(m, "the page's as-of regex");
  const re = new RegExp(m[1], "i");
  for (const [name, d, mon, y] of [["DG3_Printer_Specialist_Completed_Contract_as_of_08_October_2026.xlsx", "08", "Oct", "2026"], ["DG3 Printer Specialist Completed Contract as of 24 Sep 2026.xlsx", "24", "Sep", "2026"], ["as of 5 September 2026.xlsx", "5", "Sep", "2026"]]) {
    const x = re.exec(name); assert.ok(x, name); assert.deepEqual([x[1], x[2].slice(0, 3), x[3]], [d, mon, y]);
  }
});

// No regex escape in the page may lose its backslash: inside the APP_HTML template literal "\d" renders as "d".
test("page code: no single-backslash regex escape inside APP_HTML (it is dropped when the page is served)", () => {
  const s = readFileSync(new URL("../src/worker.js", import.meta.url), "utf-8");
  const a = s.indexOf("const APP_HTML = `"); assert.ok(a > 0);
  let i = a + 18; for (; i < s.length; i++) { if (s[i] === "\\") { i++; continue; } if (s[i] === "`") break; }
  const body = s.slice(a + 18, i);
  const bad = body.match(/(^|[^\\])\\[dswDSW]/g) || [];
  assert.deepEqual(bad, [], "write \\\\d / \\\\s / \\\\w in page code");
});

// 16 Oct 2026 bug hunt: a crew the file DOES carry but the roster bridge could not place this time (the roster row hidden,
// a name respelt) read as "not in the file" — their loaded TDG count was deleted and the grade fell to the derived number.
// The file's unmatched ids are kept apart from "gone": a loaded row whose km the file still lists is held (§6).
test("a loaded count whose cruise-line id the file still carries, unmatched this time, is kept — not 'not in file'", async () => {
  // Encina 647250 is in ACTIVE and not on this roster (unmatched); his count was loaded on an earlier file
  const current = [{ sc: "SC-ENC", km: "647250", completed: 0, as_of: "2026-09-01" }, { sc: "SC-GONE", km: "999", completed: 5, as_of: "2026-09-01" }];
  const { env, writes } = fakeEnv({ current });
  const dry = await (await apiContractCountImport(req({ sheets: SHEETS, asOf: "2026-09-24", dryRun: true }), env, session)).json();
  assert.deepEqual(dry.notInFile.map((r) => r.sc), ["SC-GONE"], "Encina is in the file — the roster could not place him, that is a flag, not a removal");
  const r = await (await apiContractCountImport(req({ sheets: SHEETS, asOf: "2026-09-24" }), env, session)).json();
  assert.equal(r.removed, 1);
  const dels = writes.filter((w) => /DELETE FROM contract_count/.test(w.sql));
  assert.deepEqual(dels.flatMap((w) => w.args), ["SC-GONE"]);
});
