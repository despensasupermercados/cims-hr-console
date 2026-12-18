// A "TOTAL" ROW BELOW THE SUBTOTAL IS TDG'S TOTAL, NOT AN ADJUSTMENT (night watch, 18 Dec 2026).
// TDG's November 2026 bill (SGA 41-A, dated 15 Dec, mailed to sga@cims.work by TDG's accounting on 18 Dec) ends its
// SUMMARY MANNING sheet: SUBTOTAL $74,150.38 · "ADD: October SGA Balance" $2,284.37 · "TOTAL " $76,434.75 · "GRAND TOTAL"
// with NO number. parseSgaManning read every labelled row after the SUBTOTAL as an adjustment — the TOTAL included — and the
// blank GRAND TOTAL as $0, so the check subtotal + adjustments = grand total failed (74,150.38 + 78,719.12 against 0) and the
// inbox HELD a bill that adds up to the cent, telling Rita "does not reconcile". The numbers below are made up; the shape is
// the bill's (the repository is public: no real line is committed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import * as XLSX from "xlsx";
import { parseSgaManning } from "../src/sga.js";

const { DatabaseSync } = await import("node:sqlite");
const SRC = new URL("../src/worker.js", import.meta.url);
const TMP = new URL(`../src/__sgatotal_${process.pid}__.mjs`, import.meta.url);
writeFileSync(TMP, readFileSync(SRC, "utf-8") + "\nexport { intakeMailToInbox };\n", "utf-8");
let intakeMailToInbox;
try { ({ intakeMailToInbox } = await import(TMP.href)); } finally { unlinkSync(TMP); }

function envFor(d) {
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: d.prepare(sql).all(...args) }),
    first: async () => d.prepare(sql).get(...args) ?? null,
    run: async () => { d.prepare(sql).run(...args); return { success: true }; },
  });
  const store = new Map();
  return { DB: { prepare: (sql) => stmt(sql), batch: async (st) => { const o = []; for (const x of st) o.push(await x.run()); return o; } },
    EXPORTS: { store, async put(k, b, o) { store.set(k, { o }); }, async get(k) { return store.has(k) ? { body: "bytes" } : null; } } };
}
const H = ["", "REF. NO.", "", "CREW", "CREW", "VESSELS", "", "", "", "HOME ALLOTMENT", "FINAL PAY", "MANNING FEE/ AGENCY FEE", "SOCIAL COSTS", "JOINING FEE", "ACCOUNTING FEE", "TRANSITION FEE", "TRAVEL /PLANEFARE", "MEDICAL", "MEDICAL REPAT", "VISA", "HOTEL", "AMOUNT", "", ""];
const at = (cells) => { const r = Array(H.length).fill(""); for (const [j, v] of Object.entries(cells)) r[+j] = v; return r; };
const A = 21;
// two lines, the SUBTOTAL, last month's balance added, TDG's TOTAL, and a GRAND TOTAL row TDG left without a number
function novRows({ total = 1600.5, grand = "" } = {}) {
  return [[], ["", "DATE", ":", "December 15, 2026"], ["", "SGA NO.", ":", "41-A"], H, ["", "1. ROYAL VESSELS"],
    at({ 1: "ANT-2026-011-41-01", 3: "CAAG, HAZIEL", 4: "CAAG, HAZIEL", 6: "ANTHEM OF THE SEAS", 9: 1000, 11: 65, 12: 76.64, 14: 30, [A]: 1171.64 }),
    at({ 1: "ANT-2026-011-41-02", 3: "DOE, JANE", 4: "DOE, JANE", 6: "ANTHEM OF THE SEAS", 9: 100, 11: 6.5, 12: 76.64, 13: 120, 14: 30, [A]: 333.14 }),
    [], at({ 1: "OTHERS" }), [],
    at({ 8: "SUBTOTAL", 9: 1100, 11: 71.5, 12: 153.28, 13: 120, 14: 60, [A]: 1504.78 }), [],
    at({ 8: "ADD: October SGA  Balance ", [A]: 95.72 }),
    at({ 8: "TOTAL ", [A]: total }),
    at({ 8: "GRAND TOTAL", [A]: grand })];
}
const xlsx = (rows) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "SUMMARY MANNING"); return XLSX.write(wb, { type: "array", bookType: "xlsx" }); };
const b64 = (buf) => Buffer.from(buf).toString("base64").replace(/(.{76})/g, "$1\r\n");
function mime(name, buf) {
  const B = "----=_cims_" + Math.random().toString(36).slice(2);
  return `From: accounting@tdgcm.ph\r\nTo: sga@cims.work\r\nSubject: SGA\r\nMessage-ID: <${Math.random().toString(36).slice(2)}@tdg>\r\nDate: Fri, 18 Dec 2026 02:09:08 +0000\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${B}"\r\n\r\n--${B}\r\nContent-Type: text/plain\r\n\r\nSGA attached.\r\n\r\n--${B}\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet; name="${name}"\r\nContent-Disposition: attachment; filename="${name}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(buf)}\r\n\r\n--${B}--\r\n`;
}
const msg = (raw) => ({ from: "accounting@tdgcm.ph", to: "sga@cims.work", raw: new Blob([raw]).stream(), headers: new Map([["subject", "SGA"]]) });
const CREW = "CREATE TABLE crew (agency_id TEXT, first_name TEXT, last_name TEXT); INSERT INTO crew VALUES ('SC-0045584','Haziel','Caag'); CREATE TABLE activity_log (id TEXT PRIMARY KEY, at TEXT, user_id TEXT, action TEXT, detail TEXT);";
const NOV = "DG3 SGA EXCEL NOV'2026.xlsx";
const ENV = { SGA_MAIL_SENDERS: "dg3.com, tdgcm.ph" };

test("18 Dec: TDG's TOTAL row is the bill's total, never an adjustment; a GRAND TOTAL with no number takes it", () => {
  const p = parseSgaManning(novRows(), { year: 2026, month: 11 });
  assert.equal(p.subtotal, 1504.78);
  assert.deepEqual(p.adjustments, [{ label: "ADD: October SGA Balance", amount: 95.72 }]);
  assert.equal(p.grand_total, 1600.5);
  assert.equal(p.records.length, 2, "no total row is a crew line");
});

test("18 Dec: a GRAND TOTAL with its own number stands, and the TOTAL row is still no adjustment", () => {
  const p = parseSgaManning(novRows({ grand: 1600.5 }), { year: 2026, month: 11 });
  assert.equal(p.grand_total, 1600.5);
  assert.equal(p.adjustments.length, 1);
});

test("18 Dec: November's bill by mail loads (it was held as 'does not reconcile')", async () => {
  const d = new DatabaseSync(":memory:"); d.exec(CREW);
  const env = Object.assign(envFor(d), ENV);
  const r = await intakeMailToInbox(env, msg(mime(NOV, xlsx(novRows()))), null);
  assert.equal(r.outcome, "queued");
  assert.deepEqual(r.applied, ["loaded"]);
  const f = d.prepare("SELECT rows, total, grand_total, subtotal, adjust_json FROM sga_file").get();
  assert.deepEqual([f.rows, f.total, f.grand_total, f.subtotal], [2, 1504.78, 1600.5, 1504.78]);
  assert.deepEqual(JSON.parse(f.adjust_json).map((x) => x.label), ["ADD: October SGA Balance"]);
});

test("18 Dec: a TOTAL that does not follow from the subtotal and the balance still holds the bill", async () => {
  const d = new DatabaseSync(":memory:"); d.exec(CREW);
  const env = Object.assign(envFor(d), ENV);
  const r = await intakeMailToInbox(env, msg(mime(NOV, xlsx(novRows({ total: 1700 })))), null);
  assert.deepEqual(r.applied, ["held: does_not_reconcile"]);
  assert.equal(d.prepare("SELECT COUNT(*) n FROM sga_file").get().n, 0);
});
