// THE 8 DEC 2026 BUG HUNT — the Score Card (MONEY, §1: a draft for Miguel, never merged by the agent). Each case was
// reproduced on the old code first. bonus_outcome held 0 rows on 8 Dec 2026: nothing has been paid under any of these.
import { test } from "node:test";
import assert from "node:assert/strict";
import { commitBlock } from "../src/scorequeue.js";
import { gatherAuto } from "../src/score_auto.js";
import { readFileSync } from "node:fs";

const T = "2026-12-08";
const L = (o) => ({ sc: "SC-1", ours: true, is_current: false, source: "registry", offSource: "tdg", ...o });
const APEX = L({ ship: "Apex", on: "2025-11-01", off: "2026-05-20" }), EDGE = L({ ship: "Edge", on: "2026-07-01", off: "2026-11-30" });

test("an older contract typed after a newer one is refused: the count runs forward from the last outcome (Apex after Edge: 3 -> 4 -> 5)", () => {
  const outcomes = [{ span_start: "2026-07-01", span_end: "2026-11-30" }];
  const r = commitBlock([APEX, EDGE], "SC-1", T, outcomes, "2025-11-01", "2026-05-20");
  assert.equal(r && r.error, "out_of_order");
  assert.equal(commitBlock([APEX, EDGE], "SC-1", T, [], "2025-11-01", "2026-05-20"), null, "in order, Apex first: as before");
});

test("dates that are none of the crew's contracts are refused (the holiday between Apex and Edge paid a step)", () => {
  assert.equal(commitBlock([APEX, EDGE], "SC-1", T, [{ span_start: "2025-11-01", span_end: "2026-05-20" }], "2026-06-01", "2026-06-25").error, "no_contract");
  assert.equal(commitBlock([], "X", T, [], "2026-01-01", "2026-07-01"), null, "a crew the board knows nothing of: left to the commit's own checks, as before");
});

test("a day the calendar does not have, or a sign-off before the sign-on, is not a span", () => {
  assert.equal(commitBlock([EDGE], "SC-1", T, [], "2026-07-01", "2026-09-31").error, "span_invalid");
  assert.equal(commitBlock([EDGE], "SC-1", T, [], "2026-11-30", "2026-07-01").error, "span_invalid");
});

const st = (rows) => ({ bind: () => ({ all: async () => ({ results: rows }), first: async () => rows[0] || null, run: async () => ({}) }) });
const ROSTER = [{ agency_id: "SC-1", first_name: "Ryan Paolo", last_name: "Marto" }, { agency_id: "SC-2", first_name: "Ian", last_name: "Alega" }];

test("a schedule that cannot be read charges nobody a miss, and says so — never the typed-name rule in its place", async () => {
  const env = {
    DB: { prepare: (sql) => st(/FROM crew$/.test(sql) ? ROSTER : []) },
    PARTS_DB: { prepare: () => st([{ order_ref: "CIMS-9", ship: "Quantum", submitted_at: "2026-07-08T10:00:00", grand_total: 900, requester: "Ryan Marto" }]) },
    HON_DB: { prepare: () => st([]) },
  };
  const r = await gatherAuto(env, { sc: "SC-1", ship: "Quantum of the Seas", signOn: "2026-04-01", signOff: "2026-11-03", crewName: "Ryan Marto", today: "2026-11-10" },
    { engine: "none", boardLegs: async () => { throw new Error("D1 read failed"); } });
  assert.ok(!r.gates.rush, "the rush gate is not armed on a guess");
  assert.ok((r.evidence || []).some((n) => /schedule could not be read/.test(n.text)), JSON.stringify(r.evidence));
  assert.ok((r.evidence || []).some((n) => /CIMS-9 .*not counted\. Check whose miss it is/.test(n.text)));
});

test("Ray's answer to a window opened before this contract's sign-on is the previous contract's, never this one's pre-fill", async () => {
  const BEST = { order: "No", ontime: "Always", acc: "Accurate", par: "Maintained", audit: "No" };
  const env = { DB: { prepare: (sql) => st(/FROM crew$/.test(sql) ? ROSTER : /feedback_response2/.test(sql) ? [{ role: "ray", answers_json: JSON.stringify(BEST), submitted_at: "2026-10-28T10:00:00Z", requested_at: "2026-09-20T10:00:00Z" }] : []) } };
  const r = await gatherAuto(env, { sc: "SC-1", ship: "Quantum of the Seas", signOn: "2026-10-25", signOff: "2027-05-25", crewName: "Ryan Marto", today: "2026-11-10" }, { engine: "none" });
  assert.ok((r.evidence || []).some((n) => /answers the window opened 2026-09-20, before this contract/.test(n.text)), "listed as earlier feedback");
  assert.equal(r.sliders.sAcc, undefined, "not this contract's order accuracy");
});

// Miguel, 8 Dec 2026 ("Block until both are in"): the commit waits for the HON handover window (sign-off + 10 days) and for an
// audit requested in the contract to be graded.
test("the commit waits for the handover window: Edge off 30 Nov is committed from 11 Dec", () => {
  assert.deepEqual(commitBlock([APEX, EDGE], "SC-1", "2026-12-08", [{ span_start: "2025-11-01", span_end: "2026-05-20" }], "2026-07-01", "2026-11-30"), { error: "handover_open", off: "2026-11-30", from: "2026-12-11" });
  assert.equal(commitBlock([APEX, EDGE], "SC-1", "2026-12-10", [{ span_start: "2025-11-01", span_end: "2026-05-20" }], "2026-07-01", "2026-11-30").error, "handover_open", "the 10th day is still inside");
  assert.equal(commitBlock([APEX, EDGE], "SC-1", "2026-12-11", [{ span_start: "2025-11-01", span_end: "2026-05-20" }], "2026-07-01", "2026-11-30"), null);
  assert.equal(commitBlock([APEX], "SC-1", "2026-05-25", [], "2025-11-01", "2026-05-20"), null, "a contract ending before HON_FROM (1 Nov 2026) keeps Rolando's answer: no wait");
});
test("the commit waits for an audit requested in the contract and not graded yet", () => {
  const pend = { pendingAudits: [{ requested_at: "2026-11-20T09:00:00Z", ship: "Edge" }] };
  assert.deepEqual(commitBlock([APEX, EDGE], "SC-1", "2026-12-15", [{ span_start: "2025-11-01", span_end: "2026-05-20" }], "2026-07-01", "2026-11-30", pend), { error: "audit_pending", on: "2026-11-20", ship: "Edge" });
  assert.equal(commitBlock([APEX, EDGE], "SC-1", "2026-12-15", [{ span_start: "2025-11-01", span_end: "2026-05-20" }], "2026-07-01", "2026-11-30", { pendingAudits: [{ requested_at: "2026-06-10", ship: "Apex" }] }), null, "an audit of another contract does not hold this one");
  const W = readFileSync(new URL("../src/worker.js", import.meta.url), "utf8");
  assert.match(W, /if \(!pendAud\) return json\(\{ error: "audits_unread" \}, 503\);/, "an audit read that fails is a refusal, never 'none pending'");
});
