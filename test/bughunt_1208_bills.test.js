// BUG HUNT 8 DEC 2026 — the bills (sga@cims.work, the inbox, the Travel tab). Every case was reproduced on the old code first.
// October 2026's bill (SGA 40-A) arrived on 23 Nov and was HELD for 15 days: TDG credits September's overpayment between
// the SUBTOTAL and the GRAND TOTAL, and the lines were compared with the GRAND TOTAL. Real MIME, postal-mime, SheetJS, SQLite.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import * as XLSX from "xlsx";
import { parseSgaManning, REF_RE, sgaPeriodFromName } from "../src/sga.js";
import { coveredMonths, workbookLoads, closedMonths } from "../src/travel.js";

const { DatabaseSync } = await import("node:sqlite");
const SRC = new URL("../src/worker.js", import.meta.url);
const TMP = new URL(`../src/__bh1208b_${process.pid}__.mjs`, import.meta.url);
writeFileSync(TMP, readFileSync(SRC, "utf-8") + "\nexport { intakeMailToInbox, applyInbox, apiSga, processStoredMail, ensureMailRaw };\n", "utf-8");
let intakeMailToInbox, applyInbox, apiSga, processStoredMail, ensureMailRaw;
try { ({ intakeMailToInbox, applyInbox, apiSga, processStoredMail, ensureMailRaw } = await import(TMP.href)); } finally { unlinkSync(TMP); }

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
const J = async (r) => JSON.parse(await r.text());
const H = ["", "REF. NO.", "", "CREW", "CREW", "VESSELS", "", "", "", "HOME ALLOTMENT", "FINAL PAY", "MANNING FEE/ AGENCY FEE", "SOCIAL COSTS", "JOINING FEE", "ACCOUNTING FEE", "TRANSITION FEE", "TRAVEL /PLANEFARE", "MEDICAL", "MEDICAL REPAT", "VISA", "HOTEL", "AMOUNT", "", ""];
const at = (n, cells) => { const r = Array(H.length).fill(""); for (const [j, v] of Object.entries(cells)) r[+j] = v; return r; };
// one line of $1,428.52, the bank charge, then (October's shape) SUBTOTAL, two adjustments, GRAND TOTAL. `amountOff` moves every
// number of the AMOUNT column `amountOff` cells right of its header, as October's sheet has it.
function octRows({ amountOff = 0, adjust = true, ref = "ANT-2026-010-40-01" } = {}) {
  const A = 21 + amountOff;
  const line = at(0, { 1: ref, 3: "CAAG, HAZIEL", 4: "CAAG, HAZIEL", 6: "ANTHEM OF THE SEAS", 9: 534.4, 11: 52, 12: 78.12, 13: 120, 14: 30, 16: 614, [A]: 1428.52 });
  const rows = [[], ["", "DATE", ":", "November 10, 2026"], ["", "SGA NO.", ":", "40-A"], H, ["", "1. ROYAL VESSELS"], line,
    at(0, { 1: "OTHERS", 8: "Bank Charge - October 2026 SGA", [A]: 15 })];
  if (adjust) {
    rows.push(at(0, { 8: "SUBTOTAL", [A]: 1443.52 }), [], at(0, { 8: "Less: Overpayment September 2026 SGA", [A]: -1000 }), at(0, { 9: "Bank Charge September 2026 SGA", [A]: 15 }), at(0, { 8: "GRAND TOTAL", [A]: 458.52 }));
  } else rows.push(at(0, { 8: "GRAND TOTAL", [A]: 1443.52 }));
  return rows;
}
const xlsx = (rows) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "SUMMARY MANNING"); return XLSX.write(wb, { type: "array", bookType: "xlsx" }); };
const b64 = (buf) => Buffer.from(buf).toString("base64").replace(/(.{76})/g, "$1\r\n");
function mime(name, buf) {
  const B = "----=_cims_" + Math.random().toString(36).slice(2);
  return `From: rita.berenyi@dg3.com\r\nTo: sga@cims.work\r\nSubject: SGA\r\nMessage-ID: <${Math.random().toString(36).slice(2)}@tdg>\r\nDate: Mon, 23 Nov 2026 03:11:09 +0000\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${B}"\r\n\r\n--${B}\r\nContent-Type: text/plain\r\n\r\nSGA attached.\r\n\r\n--${B}\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet; name="${name}"\r\nContent-Disposition: attachment; filename="${name}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(buf)}\r\n\r\n--${B}--\r\n`;
}
const msg = (raw) => ({ from: "rita.berenyi@dg3.com", to: "sga@cims.work", raw: new Blob([raw]).stream(), headers: new Map([["subject", "SGA"]]) });
const CREW = "CREATE TABLE crew (agency_id TEXT, first_name TEXT, last_name TEXT); INSERT INTO crew VALUES ('SC-0045584','Haziel','Caag'); CREATE TABLE activity_log (id TEXT PRIMARY KEY, at TEXT, user_id TEXT, action TEXT, detail TEXT);";
const OCT = "DG3 SGA EXCEL OCTOBER'2026.xlsx";

test("October's shape: the lines answer to the SUBTOTAL, the adjustments below it are kept in TDG's words — the bill loads by mail", async () => {
  const p = parseSgaManning(octRows(), { year: 2026, month: 10 });
  assert.equal(p.subtotal, 1443.52); assert.equal(p.grand_total, 458.52);
  assert.deepEqual(p.adjustments, [{ label: "Less: Overpayment September 2026 SGA", amount: -1000 }, { label: "Bank Charge September 2026 SGA", amount: 15 }]);
  assert.equal(p.records.length, 1, "no adjustment is a crew line");
  const d = new DatabaseSync(":memory:"); d.exec(CREW);
  const env = envFor(d);
  const r = await intakeMailToInbox(env, msg(mime(OCT, xlsx(octRows()))), null);
  assert.equal(r.outcome, "queued");
  assert.deepEqual(r.applied, ["loaded"], "the receipt says what the apply did");
  assert.deepEqual(d.prepare("SELECT DISTINCT status FROM sp_inbox").all().map((x) => x.status), ["ok"]);
  const f = d.prepare("SELECT rows, total, grand_total, subtotal, adjust_json FROM sga_file").get();
  assert.deepEqual([f.rows, f.total, f.grand_total, f.subtotal], [1, 1428.52, 458.52, 1443.52]);
  assert.equal(JSON.parse(f.adjust_json)[0].label, "Less: Overpayment September 2026 SGA");
  const rec = JSON.parse(d.prepare("SELECT files_json FROM mail_intake").get().files_json);
  assert.equal(rec[0].applied, "loaded");
  assert.equal((await J(await apiSga(env))).held.length, 0);
});

test("a row below the SUBTOTAL the console cannot read still holds the bill (subtotal + adjustments must reach the GRAND TOTAL)", async () => {
  const rows = octRows(); rows[rows.length - 1][21] = 999;   // the GRAND TOTAL no longer follows from what was read
  const d = new DatabaseSync(":memory:"); d.exec(CREW);
  const env = envFor(d);
  const r = await intakeMailToInbox(env, msg(mime(OCT, xlsx(rows))), null);
  assert.deepEqual(r.applied, ["held: does_not_reconcile"]);
  assert.equal(d.prepare("SELECT COUNT(*) n FROM sga_file").get().n, 0);
});

test("AMOUNT two cells right of its header (October): the line's amount is read, so a column the console does not know is seen", () => {
  const p = parseSgaManning(octRows({ amountOff: 2, adjust: false }), { year: 2026, month: 10 });
  assert.equal(p.records[0].amount, 1428.52);
  const rows = octRows({ amountOff: 2, adjust: false });
  rows[3] = rows[3].slice(); rows[3][22] = "SSS CONTRIBUTION"; rows[5][22] = 50; rows[5][23] = 1478.52;
  const q = parseSgaManning(rows, { year: 2026, month: 10 });
  assert.equal(q.records[0].amount, 1478.52);
  assert.equal(q.cols_off, 1);
  assert.deepEqual(q.unknown_cols, [{ header: "SSS CONTRIBUTION", total: 50 }]);
});

test("October's refs carry a three-digit client code: the ref, ship code and row number are read", () => {
  assert.ok(REF_RE.exec("ADV-2026-010-40-01"));
  assert.ok(REF_RE.exec("SYS-2026-09-39-02"), "the September shape still reads");
  const p = parseSgaManning(octRows(), { year: 2026, month: 10 });
  assert.deepEqual([p.records[0].ref, p.records[0].ship_code, p.records[0].seq, p.records[0].sga_no], ["ANT-2026-010-40-01", "ANT", 1, "40"]);
});

test("a file name with a curly apostrophe, a hyphen or 'OCT.' still says its month", () => {
  for (const n of ["DG3 SGA EXCEL OCTOBER’2026.xlsx", "DG3 SGA EXCEL OCTOBER-2026.xlsx", "DG3 SGA EXCEL OCT. 2026.xlsx", "DG3 SGA EXCEL OCTOBER'2026.xlsx", "DG3_SGA_EXCEL_OCTOBER_2026.xlsx"])
    assert.deepEqual([sgaPeriodFromName(n).year, sgaPeriodFromName(n).month], [2026, 10], n);
});

test("REVISED beats plain across mails too: a plain copy mailed after the month's REVISED bill is held, the month keeps the REVISED", async () => {
  const d = new DatabaseSync(":memory:"); d.exec(CREW);
  const env = envFor(d);
  const rows = octRows({ adjust: false });
  await intakeMailToInbox(env, msg(mime("REVISED " + OCT, xlsx(rows))), null);
  const rows2 = octRows({ adjust: false }); rows2[5][21] = 1400; rows2[5][16] = 585.48; rows2[rows2.length - 1][21] = 1415;   // a different (older) bill
  const r = await intakeMailToInbox(env, msg(mime(OCT, xlsx(rows2))), null);
  assert.deepEqual(r.applied, ["held: revised_on_file"]);
  assert.deepEqual(d.prepare("SELECT file_name, total FROM sga_file").all().map((x) => [x.file_name, x.total]), [["REVISED " + OCT, 1428.52]]);
  const held = (await J(await apiSga(env))).held;
  assert.equal(held.length, 1); assert.equal(held[0].why, "revised_on_file"); assert.equal(held[0].revised, "REVISED " + OCT);
});

test("a second copy of a bill never resets the rows another run is applying", async () => {
  const d = new DatabaseSync(":memory:"); d.exec(CREW);
  const env = envFor(d);
  const rows = octRows({ adjust: false }); rows[rows.length - 1][21] = 1500;   // held on arrival, so its rows can be queued again
  const buf = xlsx(rows);
  await intakeMailToInbox(env, msg(mime(OCT, buf)), null);
  d.prepare("UPDATE sp_inbox SET status='applying', detail='claim_other'").run();   // another run holds it (Rita's Apply now, say)
  await intakeMailToInbox(env, msg(mime(OCT, buf)), null);
  assert.deepEqual(d.prepare("SELECT DISTINCT status, detail FROM sp_inbox").all().map((x) => [x.status, x.detail]), [["applying", "claim_other"]]);
});

test("a stored mail whose read kills the run every time is parked as failed after its tries, and the mail behind it is read", async () => {
  const d = new DatabaseSync(":memory:"); d.exec(CREW);
  const env = envFor(d);
  await ensureMailRaw(env);
  const old = new Date(Date.now() - 3600e3).toISOString();
  d.prepare("INSERT INTO mail_raw (key, from_addr, to_addr, subject, state, attempts, received_at, claimed_at) VALUES ('k1','rita.berenyi@dg3.com','sga@cims.work','SGA','claimed',3,?,?)").run(old, old + "|x");
  let reads = 0; const get = env.EXPORTS.get; env.EXPORTS.get = async (k) => { reads++; return get(k); };
  const r = await processStoredMail(env);
  assert.deepEqual(d.prepare("SELECT state, attempts FROM mail_raw WHERE key='k1'").all().map((x) => [x.state, x.attempts]), [["failed", 3]]);
  assert.equal(reads, 0, "never read a fourth time: a read that kills the run reaches no catch, so the cap holds at the release");
  assert.deepEqual(r.failed.map((x) => x.key), ["k1"]);
  // a claim with tries left is released, as before
  d.prepare("INSERT INTO mail_raw (key, from_addr, to_addr, subject, state, attempts, received_at, claimed_at) VALUES ('k2','rita.berenyi@dg3.com','sga@cims.work','SGA','claimed',1,?,?)").run(old, old + "|y");
  await processStoredMail(env);
  assert.notEqual(d.prepare("SELECT state FROM mail_raw WHERE key='k2'").get().state, "claimed");
});

test("the budget counts a closed month only once the workbook covers it (2026 workbook last loaded 13 Oct: 9 months on 8 Dec, not 11)", () => {
  assert.equal(closedMonths("2026-12-08", 2026), 11);
  assert.equal(coveredMonths("2026-12-08", 2026, "2026-10-13T10:47:55.290Z"), 9);
  assert.equal(coveredMonths("2026-12-08", 2025, "2026-06-25T14:40:05Z"), 12, "a past year loaded after it ended is whole");
  assert.equal(coveredMonths("2026-12-08", 2026, null), 11, "no load on record: no cap");
  assert.deepEqual(workbookLoads([{ source: "travel_expense (2026, by rita.berenyi@dg3.com)", at: "2026-10-13T10:47:55.290Z" }, { source: "travel_expense (2025 history incl. shoreside)", at: "2026-06-25T14:40:05Z" }, { source: "sga (2026-09)", at: "2026-11-01" }]),
    { 2026: "2026-10-13T10:47:55.290Z", 2025: "2026-06-25T14:40:05Z" });
});
