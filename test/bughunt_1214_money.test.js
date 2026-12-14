// THE 14 DEC 2026 BUG HUNT — the Score Card (MONEY, §1: Miguel's merge). Each reproduced on the old code first; bonus_outcome
// held 0 rows that day, so nothing was ever paid under any of these:
//   1. an IN-APP answer (Ray / Rolando in the Scoring window) opens its own window: the reused request row kept the date of
//      the first window ever opened, so the 8 Dec rule threw every later in-app answer away ($675 -> $0 at count 3; Ray's
//      "failed inventory audit: Yes" unticked the gate) — and /api/feedback/crew applies the same window rule;
//   2. a clicks read that FAILED pre-fills no mono points (it read as "no click data: full points");
//   3. the waits read the CONTRACT, not the typed dates (a span typed to end early dodged the HON window and an ungraded
//      audit), and one outcome never covers two contracts one after the other;
//   4. two commits at once: the outcome row carries its own overlap + count check (the batch rolls back whole).
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { gatherAuto } from "../src/score_auto.js";
import { commitBlock } from "../src/scorequeue.js";
import { makeDb, d1 } from "./_import_db.mjs";

const SRC = new URL("../src/worker.js", import.meta.url);
const TMP = new URL(`../src/__bh1214m_${process.pid}__.mjs`, import.meta.url);
writeFileSync(TMP, readFileSync(SRC, "utf-8") + "\nexport { apiFeedbackScore, apiFeedbackCrew };\n", "utf-8");
let W;
try { W = await import(TMP.href); } finally { unlinkSync(TMP); }

test("1. an in-app answer opens its own window: used for this contract, never thrown away as the previous one's", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-14T10:00:00Z") });
  try {
    const d = makeDb(), DB = d1(d), env = { DB };
    d.exec("CREATE TABLE IF NOT EXISTS activity_log (id TEXT, ts TEXT, user_email TEXT, action TEXT, detail TEXT, user_id TEXT, at TEXT)");
    d.prepare("INSERT INTO crew (id, agency_id, first_name, last_name, status, created_at, updated_at) VALUES ('c1','SC-1','Ryan','Marto','On Vacation','2026-01-01','2026-01-01')").run();
    const post = (body) => ({ json: async () => body });
    const BEST = { order: "No", rushcause: "N/A", ontime: "Always", acc: "Accurate", par: "Maintained", audit: "No" };
    // contract A: the first in-app answer created the row (dated 20 Jul)
    await W.apiFeedbackScore(post({ agency_id: "SC-1", role: "ray", answers: { ...BEST, ontime: "Mostly" } }), env, { email: "ray@dg3.com" });
    d.prepare("UPDATE feedback_request2 SET requested_at='2026-07-20T11:00:00Z'").run();
    d.prepare("UPDATE feedback_response2 SET submitted_at='2026-07-20T11:30:00Z'").run();
    // contract B (10 Aug – 31 Oct): Ray answers in-app again today
    await W.apiFeedbackScore(post({ agency_id: "SC-1", role: "ray", answers: BEST }), env, { email: "ray@dg3.com" });
    assert.equal(d.prepare("SELECT requested_at FROM feedback_request2").get().requested_at.slice(0, 10), "2026-12-14", "the window is the answer's own");
    const a = await gatherAuto(env, { sc: "SC-1", ship: "Quantum of the Seas", signOn: "2026-08-10", signOff: "2026-10-31", crewName: "Ryan Marto", today: "2026-12-14" }, { engine: "none" });
    assert.equal(a.ok, true);
    assert.equal(a.sliders.sAcc, 25); assert.equal(a.sliders.sPar, 15);
    assert.ok(!(a.evidence || []).some((e) => /before this contract/.test(e.text)), "nothing listed as earlier feedback");
    // /api/feedback/crew: an answer to a window opened before the sign-on is earlier feedback there too
    d.prepare("UPDATE feedback_request2 SET requested_at='2026-07-20T11:00:00Z'").run();
    const fc = await (await W.apiFeedbackCrew(env, new URL("https://x/api/feedback/crew?id=SC-1&on=2026-08-10"))).json();
    assert.equal(fc.answers.ray, undefined);
    assert.equal(fc.previous[0].why, "before_sign_on");
  } finally { mock.timers.reset(); }
});

test("2. a clicks read that FAILED pre-fills no mono points, and says it was not checked", async () => {
  const st = (rows) => ({ bind: () => ({ all: async () => ({ results: rows }), first: async () => rows[0] || null, run: async () => ({}) }) });
  const ROSTER = [{ agency_id: "SC-1", first_name: "Ryan", last_name: "Marto" }];
  const HON = { prepare: (sql) => (/weekly_obp_clicks/.test(sql) ? { bind: () => ({ all: async () => { throw new Error("D1_ERROR: storage operation exceeded timeout"); } }) } : st([])) };
  const env = { DB: { prepare: (sql) => st(/FROM crew$/.test(sql) ? ROSTER : []) }, HON_DB: HON };
  const r = await gatherAuto(env, { sc: "SC-1", ship: "Quantum", signOn: "2026-04-01", signOff: "2026-10-20", crewName: "Ryan Marto", today: "2026-11-10" }, { engine: "none" });
  assert.equal("sMono" in r.sliders, false);
  assert.equal(r.sources.clicksRead, false);
  const lines = r.evidence.filter((e) => e.factor === "sMono").map((e) => e.text);
  assert.ok(lines.some((t) => /mono was NOT checked/.test(t)));
  assert.ok(!lines.some((t) => /full points/.test(t)));
  // no click data at all (nothing failed) keeps Miguel's rule: full points
  const env2 = { DB: env.DB, HON_DB: { prepare: () => st([]) } };
  const r2 = await gatherAuto(env2, { sc: "SC-1", ship: "Quantum", signOn: "2026-04-01", signOff: "2026-10-20", crewName: "Ryan Marto", today: "2026-11-10" }, { engine: "none" });
  assert.equal(r2.sliders.sMono, 5);
});

test("3. the waits read the contract, not the typed dates; one outcome never covers two contracts", () => {
  const L = (o) => ({ sc: "SC-1", ours: true, is_current: false, source: "registry", offSource: "tdg", ...o });
  const APEX = L({ ship: "Apex", on: "2025-11-01", off: "2026-05-20" }), EDGE = L({ ship: "Edge", on: "2026-07-01", off: "2026-11-30" });
  const scored = [{ span_start: "2025-11-01", span_end: "2026-05-20" }];
  const pend = { pendingAudits: [{ requested_at: "2026-11-25T09:00:00Z", ship: "Edge" }] };
  assert.equal(commitBlock([APEX, EDGE], "SC-1", "2026-12-05", scored, "2026-07-01", "2026-11-30", pend).error, "handover_open");
  const typed = commitBlock([APEX, EDGE], "SC-1", "2026-12-05", scored, "2026-07-01", "2026-11-20", pend);
  assert.equal(typed && typed.error, "handover_open", "a sign-off typed 10 days early waits like the contract");
  assert.equal(commitBlock([APEX, EDGE], "SC-1", "2026-12-14", scored, "2026-07-01", "2026-11-20", pend).error, "audit_pending", "the audit requested 25 Nov is in the contract");
  assert.equal(commitBlock([APEX, EDGE], "SC-1", "2026-12-14", [], "2025-11-01", "2026-11-30").error, "two_contracts");
  assert.equal(commitBlock([APEX, EDGE], "SC-1", "2026-12-14", scored, "2026-07-01", "2026-11-30"), null, "Edge alone, after both waits");
});

test("4. two commits at once: the outcome row carries its own overlap and count check, the batch rolls back whole", () => {
  const w = readFileSync(SRC, "utf8");
  const fn = w.slice(w.indexOf("async function apiBonusCommit("), w.indexOf("/* ----------------------- feedback windows"));
  const lit = fn.slice(fn.indexOf('"INSERT INTO bonus_outcome (id,contract_id'), fn.indexOf(")\n    .bind(oid, cr.id, b.spanEnd"));
  const SQL = new Function("return " + lit)();
  const sql = (f) => readFileSync(new URL("../migrations/" + f, import.meta.url), "utf8");
  const db = new DatabaseSync(":memory:");
  db.exec(sql("0001_init.sql")); db.exec(sql("0028_bonus_policy_v2.sql")); db.exec(sql("0033_bonus_outcome_unique.sql"));
  db.exec("INSERT INTO crew (id, agency_id, first_name, last_name, status, created_at, updated_at) VALUES ('c1','SC-1','Ana','Cruz','On board','t','t')");
  // the batch apiBonusCommit sends: contract, leg, guarded outcome — one transaction
  const commit = (n, on, off, countBefore, base = 2) => {
    db.exec("BEGIN");
    try {
      db.prepare("INSERT INTO contract (id,crew_id,contract_group_id,status,created_at,updated_at) VALUES (?,?,?,'Closed','t','t')").run("k" + n, "c1", "SC-1-C" + n);
      db.prepare("INSERT INTO assignment (id,contract_id,vessel_name,is_transfer,sign_on,actual_sign_off,end_reason,created_at,updated_at) VALUES (?,?,'Apex',0,?,?,'completed','t','t')").run("a" + n, "k" + n, on, off);
      db.prepare(SQL).run("bo" + n, "c1", off, on, "c1", base, countBefore, "k" + n, "SC-1-C" + n, "c1", 2, "{}", 90, null, null, countBefore, countBefore + 1, 500, on, off, "[\"Apex\"]", "miguel", "2026-12-14T10:00:0" + n + "Z", null);
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  };
  const n = (t) => db.prepare("SELECT COUNT(*) n FROM " + t).get().n;
  commit(1, "2026-03-14", "2026-10-07", 2);
  assert.throws(() => commit(2, "2026-03-15", "2026-10-07", 2), /NOT NULL/, "a span a day apart: one contract paid twice");
  assert.throws(() => commit(3, "2027-01-01", "2027-07-01", 2), /NOT NULL/, "another contract read the same count: N -> N+1 twice");
  assert.deepEqual({ outcomes: n("bonus_outcome"), contracts: n("contract"), legs: n("assignment") }, { outcomes: 1, contracts: 1, legs: 1 }, "nothing left behind");
  commit(4, "2027-01-01", "2027-07-01", 3);
  assert.equal(n("bonus_outcome"), 2, "the next contract, from the new count, goes through");
});
