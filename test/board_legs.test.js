import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeBoardLegs, fetchCurrentAssignments, fetchRecentSignoffs, boardLegsFromDb, legWithRecordedSignoff, applyRecordedSignoffs, fetchOpenAssignments, pendingProjections } from "../src/ship_leg_source.js";

// The board's current set = ship_leg is_current=1 rows PLUS crew aboard per the relief board
// (in-force `assignment` rows). Verified on prod 2026-09-04: 13 crew were aboard per Rita's
// board with no current ship_leg row at all, so they derived the wrong status, landed on the
// wrong ship / in the pool, and were missing from /api/billing/month. These tests pin the
// merge rules (pure) and the SQL wiring (arity + filters), the two halves a live DB would only
// reveal after serving a wrong number.

const leg = (o = {}) => ({
  ship: "Harmony", name: "A B", sc: "SC-1", ours: true, on: "2026-02-01", off: "2026-09-01",
  brand: "Royal", is_current: true, crew_id: "c1", ...o,
});
const asg = (o = {}) => ({
  id: "as_1", sign_on: "2026-08-18", planned_sign_off: "2027-02-18", on_port_seed: null,
  off_port_seed: null, ship: "Harmony", brand: "Royal Caribbean", crew_id: "c9", sc: "SC-9",
  crew_name: "Lazo X", ...o,
});
const SHAPE = ["ship", "name", "sc", "ours", "on", "off", "brand", "is_current"];

test("an in-force assignment becomes a CURRENT leg in the SHIP_HISTORY shape", () => {
  const out = mergeBoardLegs([leg()], [asg()]);
  assert.equal(out.length, 2);
  const a = out[1];
  for (const k of SHAPE) assert.ok(k in a, "missing key " + k);
  assert.equal(a.is_current, true);
  assert.equal(a.ours, true);
  assert.equal(a.sc, "SC-9");
  assert.equal(a.on, "2026-08-18");
  assert.equal(a.off, "2027-02-18");
  assert.equal(a.brand, "Royal");     // full vessel brand mapped to the board's short form
  assert.equal(a.source, "assignment");
});

test("ship_leg rows are returned first and untouched", () => {
  const rows = [leg(), leg({ sc: "SC-2", crew_id: "c2", ship: "Quest", brand: "Azamara" })];
  const out = mergeBoardLegs(rows, [asg()]);
  assert.deepEqual(out.slice(0, 2), rows);
});

const TODAY = "2026-08-25"; // inside leg()'s span (2026-02-01 .. 2026-09-01)

test("a crew with a current ship_leg row spanning today is never duplicated — by sc", () => {
  const out = mergeBoardLegs([leg({ sc: "SC-9", crew_id: "cX" })], [asg({ sc: "SC-9", crew_id: "c9" })], TODAY);
  assert.equal(out.length, 1);
  assert.equal(out[0].source, undefined);
});

test("a crew with a current ship_leg row spanning today is never duplicated — by crew_id", () => {
  const out = mergeBoardLegs([leg({ sc: "SC-OLD", crew_id: "c9" })], [asg({ sc: "SC-9", crew_id: "c9" })], TODAY);
  assert.equal(out.length, 1);
});

// Nothing ever flips is_current back to 0. A snapshot crew whose leg ENDED must not be "taken"
// forever, or their next relief-board contract never reaches status, the board, or billing.
test("a current ship_leg row whose off_date has passed does NOT block the crew's next assignment", () => {
  const out = mergeBoardLegs([leg({ sc: "SC-9", crew_id: "c9", off: "2026-08-10" })], [asg({ ship: "Jewel", sign_on: "2026-09-01" })], "2026-09-05");
  assert.equal(out.length, 2);
  assert.equal(out[1].ship, "Jewel");
  assert.equal(out[1].source, "assignment");
});

test("a current ship_leg row with a TBA (null) sign-off still blocks — the crew is still aboard", () => {
  const out = mergeBoardLegs([leg({ sc: "SC-9", crew_id: "c9", off: null })], [asg()], "2026-09-05");
  assert.equal(out.length, 1);
});

test("a NON-current ship_leg row (history) does not block the assignment", () => {
  const out = mergeBoardLegs([leg({ sc: "SC-9", crew_id: "c9", is_current: false })], [asg()]);
  assert.equal(out.length, 2);
  assert.equal(out[1].is_current, true);
});

// Miguel, 14 Sep 2026: "one crew can be in 2 ships" — travellers and jumpers. One leg per crew
// PER SHIP: two assignments on two ships are both kept; two on the same ship collapse to the latest.
test("one leg per crew PER SHIP: two ships are both kept; on the same ship the latest sign_on wins", () => {
  const out = mergeBoardLegs([], [
    asg({ id: "a", sign_on: "2026-07-01", ship: "Jewel" }),
    asg({ id: "b", sign_on: "2026-08-20", ship: "Harmony" }),
    asg({ id: "c", sign_on: "2026-05-01", ship: "Vision" }),
    asg({ id: "d", sign_on: "2026-08-01", ship: "Harmony" }),
  ]);
  assert.deepEqual(out.map((o) => o.ship + "@" + o.on).sort(), ["Harmony@2026-08-20", "Jewel@2026-07-01", "Vision@2026-05-01"]);
});

test("a current Counter leg spanning today blocks only the assignment on the SAME ship; another ship is kept (jumper)", () => {
  const cur = leg({ sc: "SC-9", crew_id: "c9", ship: "Icon" });
  const same = mergeBoardLegs([cur], [asg({ sc: "SC-9", crew_id: "c9", ship: "icon " })], TODAY);
  assert.equal(same.length, 1, "same ship (case/space-insensitive) = the Counter already has it");
  const other = mergeBoardLegs([cur], [asg({ sc: "SC-9", crew_id: "c9", ship: "Oasis" })], TODAY);
  assert.equal(other.length, 2, "a second ship is a second card, never collapsed");
  assert.equal(other[1].ship, "Oasis");
});

test("brand falls back to the board's own brand for that ship, else null — the row is kept", () => {
  const known = mergeBoardLegs([leg({ ship: "Quest", brand: "Azamara" })], [asg({ ship: "Quest", brand: null })]);
  assert.equal(known[1].brand, "Azamara");
  const unknown = mergeBoardLegs([leg()], [asg({ ship: "Getaway", brand: null })]);
  assert.equal(unknown.length, 2, "an unknown vessel never drops the crew");
  assert.equal(unknown[1].brand, null);
});

test("honest nulls: embark/disembark appear only when a port seed exists (no homeport guess)", () => {
  const bare = mergeBoardLegs([], [asg()])[0];
  assert.equal("embark" in bare, false);
  assert.equal("disembark" in bare, false);
  const seeded = mergeBoardLegs([], [asg({ on_port_seed: "MIAMI", off_port_seed: "SAN JUAN" })])[0];
  assert.equal(seeded.embark, "MIAMI");
  assert.equal(seeded.disembark, "SAN JUAN");
});

test("TBA sign-off: a null planned_sign_off stays null (readers treat null off as still aboard)", () => {
  assert.equal(mergeBoardLegs([], [asg({ planned_sign_off: null })])[0].off, null);
});

test("an assignment with no vessel or no crew id is skipped, never invented", () => {
  assert.equal(mergeBoardLegs([], [asg({ ship: "" })]).length, 0);
  assert.equal(mergeBoardLegs([], [asg({ ship: null })]).length, 0);
  assert.equal(mergeBoardLegs([], [asg({ sc: null })]).length, 0);
});

/* ---- SQL wiring ---- */

function stubEnv({ legs = [], assignments = [], ended = [] } = {}) {
  const calls = [];
  const env = {
    DB: {
      prepare(sql) {
        const rec = { sql: sql.replace(/\s+/g, " ").trim(), args: null, t: null };
        return {
          bind(...args) { rec.args = args; return this; },
          async all() {
            rec.t = calls.length; calls.push(rec);
            if (/actual_sign_off IS NOT NULL/i.test(rec.sql)) return { results: ended };
            if (/FROM assignment/i.test(rec.sql)) return { results: assignments };
            if (/FROM keyman_contract3 k/i.test(rec.sql)) return { results: legs }; // counter_legs.COUNTER_LEG_SQL
            return { results: [] };
          },
        };
      },
    },
  };
  return { env, calls };
}

test("fetchCurrentAssignments: only ?1 placeholders, exactly one bound arg, in-force filters present", async () => {
  const { env, calls } = stubEnv();
  await fetchCurrentAssignments(env, "2026-09-04");
  assert.equal(calls.length, 1);
  const c = calls[0];
  const ph = c.sql.match(/\?\d*/g) || [];
  assert.ok(ph.length >= 2, "expected the today placeholder in both the outer and inner WHERE");
  assert.ok(ph.every((p) => p === "?1"), "every placeholder must be ?1: " + ph.join(","));
  assert.deepEqual(c.args, ["2026-09-04"]);
  assert.match(c.sql, /a\.actual_sign_off IS NULL/);
  assert.match(c.sql, /a\.sign_on <= \?1/);
  assert.match(c.sql, /ORDER BY a2\.sign_on DESC LIMIT 1/, "one assignment per crew per ship");
  assert.match(c.sql, /COALESCE\(a2\.vessel_id, a2\.vessel_name\) = COALESCE\(a\.vessel_id, a\.vessel_name\)/, "the one-per-crew pick is PER SHIP (14 Sep 2026: one crew can be on two ships)");
  assert.doesNotMatch(c.sql, /FROM ship_leg|FROM keyman_contract3/i, "exclusion by a current Counter leg is done in JS (mergeBoardLegs), not SQL");
});

test("fetchRecentSignoffs: trailing window [today-60, today], both bound, actual_sign_off filter", async () => {
  const { env, calls } = stubEnv();
  await fetchRecentSignoffs(env, "2026-09-05");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ["2026-07-07", "2026-09-05"]);
  assert.match(calls[0].sql, /a\.actual_sign_off IS NOT NULL/);
});

// A contract that ENDED on the relief board must still be in the schedule as history: the scoring
// queue's "signed off in the last N days" and the Score Card's default span depend on it.
test("an ended assignment becomes a NON-current leg with off = actual sign-off; a snapshot row for the same sign-on wins", () => {
  const ended = { id: "e1", sign_on: "2026-03-01", actual_sign_off: "2026-09-01", ship: "Symphony", brand: "Royal Caribbean", crew_id: "c7", sc: "SC-7", crew_name: "Q R" };
  const out = mergeBoardLegs([], [], "2026-09-05", [ended]);
  assert.equal(out.length, 1);
  assert.equal(out[0].is_current, false);
  assert.equal(out[0].off, "2026-09-01");
  assert.equal(out[0].source, "assignment:ended");
  const dup = mergeBoardLegs([leg({ sc: "SC-7", crew_id: "c7", on: "2026-03-01", off: "2026-09-01" })], [], "2026-09-05", [ended]);
  assert.equal(dup.length, 1, "snapshot already records that sign-on");
  assert.equal(mergeBoardLegs([], [], "2026-09-05", [{ ...ended, actual_sign_off: null }]).length, 0, "no actual sign-off = not ended");
});

// (7 Oct 2026) five more reads join the same wave: the kept AdvancedQuery (the schedule), Rita's edits, the
// Counter keys, the open cards and the vessel brands — still ONE round trip (registry_schedule.test.js has the rules).
test("boardLegsFromDb fires all fourteen reads concurrently and merges (the file's schedule first, the Counter folded in)", async () => {
  const { env, calls } = stubEnv({
    legs: [{ brand: "Royal Caribbean", ship_short: "Harmony", sc: "SC-1", crew_id: "c1", on_date: "2026-02-01", off_date: "2026-09-01", ours: 1, is_current: 1, crew_name: "A B", source: "counter" }],
    assignments: [asg()],
  });
  const out = await boardLegsFromDb(env, "2026-09-04");
  assert.equal(calls.length, 14); // + the fleet's turnaround days (8 Oct 2026) + the trips' marks and the trainer tag (17 Oct 2026) + the kept contracts (16 Nov 2026) + the open kept ones (21 Dec 2026)
  assert.ok(calls.some((c) => /FROM keyman_contract3 k/.test(c.sql)), "the Counter is still read (history, and the fallback for a crew the file does not date)");
  assert.ok(calls.some((c) => /FROM registry_snapshot s/.test(c.sql)), "the kept file is the schedule");
  assert.equal(out.length, 2);
  assert.equal(out[0].sc, "SC-1");
  assert.equal(out[0].brand, "Royal");
  assert.equal(out[0].source, "counter");
  assert.equal(out[0].crew_id, "c1", "legsFromCounter must expose crew_id so the merge can exclude by id");
  assert.equal(out[1].sc, "SC-9");
  assert.equal(out[1].is_current, true);
});

/* ---- recorded sign-off closes the stuck snapshot leg (card-drop + over-billing fix, 7 Sep) ---- */

test("legWithRecordedSignoff: no recorded date -> leg unchanged", () => {
  assert.deepEqual(legWithRecordedSignoff("2026-08-01", true, null, "2026-09-07"), { off: "2026-08-01", is_current: true });
  assert.deepEqual(legWithRecordedSignoff(null, false, undefined, "2026-09-07"), { off: null, is_current: false });
});

test("legWithRecordedSignoff: a recorded PAST sign-off closes the leg and sets the real off", () => {
  assert.deepEqual(legWithRecordedSignoff("2026-08-23", true, "2026-08-09", "2026-09-07"), { off: "2026-08-09", is_current: false });
});

test("legWithRecordedSignoff: a recorded FUTURE sign-off keeps the leg current, off = recorded", () => {
  assert.deepEqual(legWithRecordedSignoff("2026-08-01", true, "2026-09-12", "2026-09-07"), { off: "2026-09-12", is_current: true });
});

test("legWithRecordedSignoff: recorded == today still counts as aboard (last day)", () => {
  assert.deepEqual(legWithRecordedSignoff("2026-08-01", true, "2026-09-07", "2026-09-07"), { off: "2026-09-07", is_current: true });
});

test("applyRecordedSignoffs: a recorded past sign-off closes the matching leg; others untouched", () => {
  const legs = [
    { ship: "Independence", sc: "SC-1", on: "2025-12-21", off: "2026-07-16", is_current: true },
    { ship: "Quest", sc: "SC-2", on: "2026-01-06", off: "2026-07-29", is_current: true },
  ];
  const out = applyRecordedSignoffs(legs, { "SC-1|2025-12-21": "2026-07-16" }, "2026-09-07");
  assert.equal(out[0].is_current, false, "matched leg closes");
  assert.equal(out[0].off, "2026-07-16");
  assert.equal(out[1].is_current, true, "unmatched leg untouched");
});

test("applyRecordedSignoffs: no map / no match -> legs returned unchanged", () => {
  const legs = [{ sc: "SC-1", on: "2025-12-21", off: "2026-07-16", is_current: true }];
  assert.deepEqual(applyRecordedSignoffs(legs, null, "2026-09-07"), legs);
  assert.deepEqual(applyRecordedSignoffs(legs, {}, "2026-09-07"), legs);
});

/* ---- Rita's projections: which still need a card of their own ---- */

test("pendingProjections drops the assignments already drawn on the board, keeps the rest", () => {
  const open = [
    { id: "a1", sc: "SC-1", ship: "Icon" },        // already drawn (aboard per Rita)
    { id: "a2", sc: "SC-1", ship: "Oasis" },       // same crew, second ship: a jumper's next hull
    { id: "a3", sc: "SC-2", ship: "Icon" },        // future contract
    { id: "a4", sc: "SC-3", ship: null },          // no vessel: never invented
    { id: "a5", sc: null, ship: "Icon" },          // no crew: never invented
  ];
  const out = pendingProjections(open, new Set(["SC-1|icon"]));
  assert.deepEqual(out.map((x) => x.id), ["a2", "a3"]);
  assert.deepEqual(pendingProjections(open, []).map((x) => x.id), ["a1", "a2", "a3"], "nothing drawn, everything pending");
  assert.deepEqual(pendingProjections([], ["SC-1|icon"]), []);
});

test("pendingProjections matches a ship name however it is cased or spaced", () => {
  const out = pendingProjections([{ id: "a1", sc: "SC-1", ship: "  ICON " }], new Set(["SC-1|icon"]));
  assert.deepEqual(out, [], "a case or spacing difference must not resurrect a card that is already on screen");
});

test("fetchOpenAssignments has NO date filter — a projection that has not started is still a card", async () => {
  const { env, calls } = stubEnv({ assignments: [] });
  await fetchOpenAssignments(env);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /WHERE a\.actual_sign_off IS NULL/);
  assert.doesNotMatch(calls[0].sql, /sign_on <=/, "a future contract is exactly the card Rita is working on");
  assert.match(calls[0].sql, /LEFT JOIN crew_override o/, "her manual rank must win over the imported one");
  assert.match(calls[0].sql, /LEFT JOIN vessel v ON v\.id = a\.vessel_id/, "selects v.name / v.brand — without the join D1 throws 'no such column: v.name' (2026-09-15, the empty board)");
});

// 16 Oct 2026 bug hunt: an ended card was drawn beside the registry leg of the SAME contract when the two dates differed
// by a day or two (TDG books the real port day, the card the nearest turnaround) — two "Contract completed" rows for one
// contract. The dedupe is within ABSORB_DAYS on the same hull, like everywhere else the file absorbs a card (§10d).
test("an ended assignment within ABSORB_DAYS of a leg of the same crew on the same hull is the same contract — drawn once", () => {
  const legs = [leg({ sc: "SC-1", ship: "Harmony", on: "2026-02-01", off: "2026-09-01", is_current: false, source: "registry" })];
  const ended = [{ id: "as_e", sc: "SC-1", crew_name: "A B", ship: "Harmony", sign_on: "2026-02-03", actual_sign_off: "2026-09-02", crew_id: "c1" }];
  const out = mergeBoardLegs(legs, [], "2026-10-16", ended);
  assert.equal(out.length, 1, "the card's contract is the leg's contract");
  const far = mergeBoardLegs(legs, [], "2026-10-16", [{ ...ended[0], sign_on: "2026-02-20" }]);
  assert.equal(far.length, 2, "19 days apart is another contract (history the Counter never saw)");
  const other = mergeBoardLegs(legs, [], "2026-10-16", [{ ...ended[0], ship: "Oasis" }]);
  assert.equal(other.length, 2, "the same dates on another hull are another contract");
});
