// THE 14 DEC 2026 BUG HUNT — crew emails and the audit briefing. Each reproduced on the old code first:
//   1. the instructions email never names a trainer's card that has not started as the reliever (the board's own rule
//      skips it): on Onward the printer's card and Jonathan Alonzo's both start 8 Jan 2027, and the pick fell to row order;
//   2. the staff-house pass greets "A.J." with one full stop ("Time to rest, A.J..");
//   3. the briefing's rush orders charge nobody when the schedule or the roster cannot be read, as the Score Card does
//      (a failed read used to fall back to the typed name);
//   4. a briefing with no running contract says so, and keeps TDG's count, instead of "the portal did not answer".
// The survey's own fixes are pinned in test/crew_survey.test.js ("14 Dec 2026").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { seatContexts } from "../src/signoff_context.js";
import { houseKeyCardEmail } from "../src/emails/house.signoff.keycard.v1.js";
import { rushSummary, installRushOrders } from "../src/rush_orders.js";

test("1. the instructions email skips a trainer's card that has not started (Onward, two cards on one day)", () => {
  const seat = { agency_id: "SC-0038379", name: "Outgoing Printer", ship: "Onward of the Seas", current: true, signOn: "2026-06-08", signOff: "2027-01-08" };
  const printer = { agency_id: "SC-0039935", name: "Next Printer", ship: "Onward of the Seas", signOn: "2027-01-08", signOff: "2027-08-08" };
  const trainer = { agency_id: "SC-0041465", name: "Jonathan Alonzo", ship: "Onward of the Seas", signOn: "2027-01-08", signOff: "2027-01-15", planVisit: true };
  for (const projections of [[trainer, printer], [printer, trainer]]) {
    const out = seatContexts([{ ship: "Onward of the Seas", brand: "Royal", crew: [seat], projections }]);
    assert.equal(out["SC-0038379"].reliever && out["SC-0038379"].reliever.sc, "SC-0039935");
  }
  // the trainer's card alone: nobody named, never the trainer
  const out = seatContexts([{ ship: "Onward of the Seas", brand: "Royal", crew: [seat], projections: [{ ...trainer, signOn: "2027-01-01" }] }]);
  assert.equal(out["SC-0038379"].reliever, null);
  // the board marks it (rotationSections → planVisit, the trip's own rule: trainer tag, Rita's per-trip mark)
  const src = readFileSync(new URL("../src/worker.js", import.meta.url), "utf-8");
  assert.match(src, /planVisit: isVisit\(_visitMap, a\.sc, a\.sign_on,/);
});

test("2. the staff-house pass: 'Time to rest, A.J.' with one full stop", () => {
  const m = houseKeyCardEmail({ name: "A.J. Balena", first_name: "A.J.", ship: "Celebrity Reflection", signoff_date: "2026-11-03", today: "2026-10-31" });
  assert.match(m.html, /Time to rest, A\.J\.<br>/);
  assert.doesNotMatch(m.html + m.text, /A\.J\.\./);
  assert.match(houseKeyCardEmail({ name: "Maria Santos", first_name: "Maria", ship: "Celebrity Reflection", signoff_date: "2026-11-03", today: "2026-10-31" }).html, /Time to rest, Maria\.<br>/);
});

test("3. the briefing's rush orders charge nobody when the schedule cannot be read (as the Score Card)", async () => {
  const order = { order_ref: "PO-1", submitted_at: "2026-11-20T10:00:00Z", ship: "Quantum of the Seas", miss_reason: "vessel", requester: "John Gorre", subtotal: 100, freight: 50, clearance: 0, grand_total: 150, items: "[]" };
  const roster = [{ agency_id: "SC-JG", first_name: "John", last_name: "Gorre" }, { agency_id: "SC-MS", first_name: "Mark", last_name: "Santos" }];
  const failed = rushSummary([order], { sc: "SC-JG", ship: "Quantum of the Seas", from: "2026-11-13", roster, legs: null, unread: "schedule" });
  assert.equal(failed.orders[0].his, null); assert.equal(failed.his.count, 0); assert.equal(failed.check, 1);
  assert.match(failed.orders[0].why, /could not be read: nobody was charged/);
  // through the module's own reads: a schedule that throws, a roster that answers
  const env = { PARTS_DB: null, DB: { prepare: () => ({ bind: () => ({ all: async () => ({ results: roster }) }) }) } };
  const R = installRushOrders({ boardLegs: async () => { throw new Error("D1 down"); } });
  const s = await R.summarize(env, [order], { sc: "SC-JG", ship: "Quantum of the Seas", from: "2026-11-13", to: null });
  assert.equal(s.his.count, 0); assert.equal(s.orders[0].his, null);
  // a roster that cannot be read: nobody either
  const env2 = { DB: { prepare: () => ({ bind: () => ({ all: async () => { throw new Error("D1 down"); } }) }) } };
  const s2 = await installRushOrders({ boardLegs: async () => [] }).summarize(env2, [order], { sc: "SC-JG", ship: "Quantum of the Seas", from: "2026-11-13", to: null });
  assert.equal(s2.orders[0].his, null);
});

test("4. a briefing with no running contract says so and keeps TDG's count", () => {
  const ui = readFileSync(new URL("../src/audit_ui.js", import.meta.url), "utf-8");
  assert.match(ui, /"Rush orders · no running contract"/);
  assert.match(ui, /\["No running contract", "Rush orders are read over a running contract\."\]/);
  assert.match(ui, /k: done \? done \+ " completed"/);
});
