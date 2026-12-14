// THE 14 DEC 2026 BUG HUNT — the travel workbook, the TDG count file and TDG's bill. Each reproduced on the old code first
// (real SQLite, worker.js internals through a copy of the file with an export line, as bughunt_1016_plumbing does):
//   1. a travel workbook without its CIMS sheet would wipe the year's shoreside travel (2026: 44 rows, $42,167.95): the
//      Upload dry-run says so in red and the inbox holds it (`cims_missing`), like a lost month (27 Oct 2026);
//   2. a travel load that fails half way leaves the year as it was (the year was deleted first, then 100 rows at a time);
//   3. a count-file row whose count cell cannot be read keeps the crew's loaded TDG count (it was "not in this file");
//   4. a named bill line with no ref that nets to $0 is kept with its columns (defensive; November 2025's real bill had no
//      such line — its fees are reversed on a line WITH a ref, which was always loaded).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { parseTravelSheets } from "../src/travel.js";
import { parseSgaManning } from "../src/sga.js";

const SRC = new URL("../src/worker.js", import.meta.url);
const TMP = new URL(`../src/__bh1214i_${process.pid}__.mjs`, import.meta.url);
writeFileSync(TMP, readFileSync(SRC, "utf-8") + "\nexport { applyTravelYear, apiTravelImport, travelMonthsMissing, syncDeps, apiContractCountImport };\n", "utf-8");
let W;
try { W = await import(TMP.href); } finally { unlinkSync(TMP); }

function envFor(d, failBatchN) {
  let batches = 0;
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: d.prepare(sql).all(...args) }),
    first: async () => d.prepare(sql).get(...args) ?? null,
    run: async () => ({ success: true, meta: { changes: d.prepare(sql).run(...args).changes } }),
  });
  return { DB: { prepare: (sql) => stmt(sql), batch: async (st) => {
    batches++;
    if (failBatchN && batches === failBatchN) throw new Error("D1_ERROR: simulated failure on batch " + batches);
    d.exec("BEGIN"); try { const o = []; for (const x of st) o.push(await x.run()); d.exec("COMMIT"); return o; } catch (e) { d.exec("ROLLBACK"); throw e; } } } };
}
function travelDb() {
  const d = new DatabaseSync(":memory:");
  d.exec("CREATE TABLE crew (agency_id TEXT, first_name TEXT, last_name TEXT); CREATE TABLE data_log (id TEXT, source TEXT, rows INTEGER, status TEXT, at TEXT); CREATE TABLE activity_log (id TEXT PRIMARY KEY, at TEXT, user_id TEXT, action TEXT, detail TEXT);");
  d.exec("CREATE TABLE travel_expense (id TEXT PRIMARY KEY, year INTEGER, month INTEGER, leg TEXT, kind TEXT DEFAULT 'crew', crew_name TEXT, ship TEXT, air REAL, hotel REAL, medical REAL, visa REAL, food REAL, transport REAL, other REAL DEFAULT 0, total REAL)");
  d.exec("INSERT INTO travel_expense VALUES ('a',2026,1,'on','crew','Caag, Haziel','Anthem',500,0,0,0,0,0,0,500)");
  d.exec("INSERT INTO travel_expense VALUES ('s1',2026,1,'shoreside','shoreside','Guerra, Ray',NULL,900,300,0,0,0,0,0,1200)");
  d.exec("INSERT INTO travel_expense VALUES ('s2',2026,2,'shoreside','shoreside','Abellan, Rolando',NULL,700,0,0,0,0,0,0,700)");
  return d;
}
const monthSheet = (n) => {
  const rows = [["", "CREW 1 / ON", "", "", "", "", "", ""], ["Ship", "Crew", "AIR", "HOTEL", "MEDICAL", "VISA", "FOOD", "TRANS"]];
  for (let i = 0; i < n; i++) rows.push(["Anthem", "Crew" + i + ", Test", 100 + i, 0, 0, 0, 0, 0]);
  return rows;
};
const shore = (d) => d.prepare("SELECT COUNT(*) n FROM travel_expense WHERE year=2026 AND kind='shoreside'").get().n;

test("1. a travel workbook without its CIMS sheet is held by the inbox and said on the Upload dry-run", async () => {
  const d = travelDb(), env = envFor(d);
  const sheets = { JAN: monthSheet(2), "CIMS 2026": [["Name", "Total", "JAN"], [], ["Guerra, Ray", 1200, 900, 300, 0, 0, 0]] };
  const res = await W.syncDeps(env).applyTravel(sheets, 2026, { by: "email:x", source: "agent", holdUnreconciled: true });
  assert.equal(res.held, "cims_missing"); assert.equal(res.shoreside, 2);
  assert.equal(shore(d), 2, "nothing loaded, the shoreside rows stand");
  const dry = await (await W.apiTravelImport({ json: async () => ({ year: 2026, sheets, dryRun: true }) }, env, { email: "rita" })).json();
  assert.equal(dry.cimsMissing, 2);
  assert.match(readFileSync(SRC, "utf-8"), /This workbook has no CIMS sheet<\/b>/);
  // a workbook WITH its CIMS sheet loads as before
  const ok = await W.syncDeps(env).applyTravel({ JAN: monthSheet(2), CIMS: [["Name", "Total", "JAN"], [], ["Guerra, Ray", 1200, 1200, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]] }, 2026, { by: "x", source: "agent", holdUnreconciled: true });
  assert.equal(ok.ok, true);
});

test("2. a travel load that fails half way leaves the year on file as it was", async () => {
  const d = travelDb(), env = envFor(d, 2);
  const recs = parseTravelSheets({ JAN: monthSheet(250) }, 2026);
  await assert.rejects(() => W.applyTravelYear(env, recs, 2026, "rita", "upload"));
  assert.equal(d.prepare("SELECT COUNT(*) n FROM travel_expense WHERE year=2026").get().n, 3, "the three rows on file, nothing of the failed run");
  assert.equal(shore(d), 2);
  // and a load that goes through replaces the year whole, ids unique
  const d2 = travelDb(), env2 = envFor(d2);
  const r = await W.applyTravelYear(env2, recs, 2026, "rita", "upload");
  assert.equal(r.applied, 250);
  assert.equal(d2.prepare("SELECT COUNT(*) n FROM travel_expense WHERE year=2026").get().n, 250);
  await W.applyTravelYear(env2, recs.slice(0, 10), 2026, "rita", "upload");
  assert.equal(d2.prepare("SELECT COUNT(*) n FROM travel_expense WHERE year=2026").get().n, 10, "a second load replaces the first");
});

test("3. a count-file row whose count cell cannot be read keeps the crew's TDG count", async () => {
  const d = new DatabaseSync(":memory:");
  d.exec("CREATE TABLE crew (agency_id TEXT, first_name TEXT, last_name TEXT, ship_crew_id TEXT, redacted INTEGER DEFAULT 0); CREATE TABLE data_log (id TEXT, source TEXT, rows INTEGER, status TEXT, at TEXT); CREATE TABLE activity_log (id TEXT PRIMARY KEY, at TEXT, user_id TEXT, action TEXT, detail TEXT);");
  d.exec("INSERT INTO crew VALUES ('SC-1','Zandro','Espenilla','349001',0), ('SC-2','Maria','Garcia','349002',0)");
  d.exec("CREATE TABLE contract_count (sc TEXT PRIMARY KEY, km TEXT, completed INTEGER NOT NULL, position TEXT, tab TEXT, as_of TEXT, imported_at TEXT, imported_by TEXT)");
  d.exec("INSERT INTO contract_count VALUES ('SC-1','349001',7,'Printer Specialist','ACTIVE','2026-10-08','x','x'), ('SC-2','349002',3,'Printer Specialist','ACTIVE','2026-10-08','x','x')");
  const env = envFor(d);
  const H = ["CREW ID", "CREW NAME", "COMPLETED CONTRACTS", "POSITION"];
  const sheets = { ACTIVE: [H, ["349001", "ESPENILLA, ZANDRO", "", "Printer Specialist"], ["349002", "GARCIA, MARIA", "3 Contracts", "Printer Specialist"]], INACTIVE: [H] };
  const req = (b) => ({ json: async () => b });
  const dry = await (await W.apiContractCountImport(req({ sheets, asOf: "2026-12-10", dryRun: true }), env, { email: "rita" })).json();
  assert.equal((dry.unparsed || []).length, 1);
  assert.deepEqual(dry.notInFile, []);
  await W.apiContractCountImport(req({ sheets, asOf: "2026-12-10" }), env, { email: "rita" });
  assert.equal(d.prepare("SELECT completed FROM contract_count WHERE sc='SC-1'").get().completed, 7, "Espenilla's 7 stays");
});

test("4. a named bill line with no ref that nets to $0 is kept with its columns", () => {
  const H = ["", "REF. NO.", "CREW", "VESSELS", "", "HOME ALLOTMENT", "MANNING FEE/ AGENCY FEE", "SOCIAL COSTS", "JOINING FEE", "ACCOUNTING FEE", "TRAVEL /PLANEFARE", "REFUND", "BANK CHARGE", "AMOUNT"];
  const rows = [[], ["", "DATE", ":", "December 01, 2025"], ["", "SGA NO.", ":", "29-A"], H, ["", "1. ROYAL VESSELS"],
    ["", "ANT-2025-09-29-01", "CAAG, HAZIEL", "ANTHEM", "", 500, 52, 78, 0, 0, 614, 0, 0, 1244],
    ["", "", "SANTOS, JUAN", "ANTHEM", "", 0, 67.17, 0, 60, 60, 0, -187.17, 0, 0],
    ["", "", "Prepared by:", "", "", "", "", "", "", "", "", "", "", ""],
    ["", "", "", "", "", "", "", "", "", "", "", "", "GRAND TOTAL", 1244]];
  const p = parseSgaManning(rows, { year: 2025, month: 11 });
  assert.deepEqual(p.records.map((r) => r.crew_name), ["CAAG, HAZIEL", "SANTOS, JUAN"]);
  assert.equal(Math.round(p.records.reduce((a, r) => a + r.refund, 0) * 100) / 100, -187.17);
  assert.equal(Math.round(p.records.reduce((a, r) => a + r.agency_fee, 0) * 100) / 100, 119.17);
});
