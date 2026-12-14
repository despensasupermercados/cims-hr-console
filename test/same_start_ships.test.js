// ONE START DATE, TWO SHIPS, ONE CONTRACT — Miguel, 14 Dec 2026 ("One contract"), on Rita's answers of the same day.
// TDG's file keeps one row per crew: the contract's embark (and debark) and, in the vessel column, the ship the crew is on
// now — or, once home, the NEXT ship planned for them. A Contract Counter contract with the same sign-on on another ship is
// the same contract; every statement counted its days twice (Osorio 514 sea days, Calayag 477, Tuazon 382).
//   Osorio: Freedom from 8 Dec 2025; the file (Reserved Crew) says Legend — he did not pass the medical for it.
//   Calayag: Navigator from 2 Feb 2026; the file (On Vacation) says Radiance — she resigned while on vacation.
//   Tuazon: Explorer from 6 Jun 2026, moved to Jewel; the file has her On board Jewel from 6 Jun.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sameStartOtherShip, keptLegs, legsFromRegistry, foldCounterHistory } from "../src/ship_leg_source.js";
import { scoreContracts } from "../src/scorequeue.js";
import { statementContracts } from "../src/crew_profile.js";

const today = "2026-12-14";
const rows = [
  { sc: "SC-0038401", status: "Reserved", raw_status: "Reserved Crew", vessel: "MV LEGEND OF THE SEAS", embarked_at: "2025-12-08", debarked_at: "2026-08-22", run_at: "2026-12-14T17:39:46Z", crew_name: "Osorio" },
  { sc: "SC-0045797", status: "On Vacation", raw_status: "On Vacation", vessel: "MV RADIANCE OF THE SEAS", embarked_at: "2026-02-02", debarked_at: "2026-10-02", run_at: "2026-12-14T17:39:46Z", crew_name: "Calayag" },
  { sc: "SC-0046075", status: "On board", raw_status: "On board", vessel: "MV JEWEL OF THE SEAS", embarked_at: "2026-06-06", debarked_at: null, run_at: "2026-12-14T17:39:46Z", crew_name: "Tuazon" },
];
const counter = [
  { sc: "SC-0038401", ship: "Freedom", on: "2025-12-08", off: "2026-08-22", is_current: false, ours: true, source: "counter", offSource: "rita" },
  { sc: "SC-0045797", ship: "Navigator", on: "2026-02-02", off: "2026-09-25", is_current: false, ours: true, source: "counter", offSource: "rita" },
  { sc: "SC-0046075", ship: "Explorer", on: "2026-06-06", off: "2027-01-23", is_current: true, ours: true, source: "counter", offSource: "rita" },
];
const vessels = [{ name: "Freedom", brand: "Royal Caribbean" }, { name: "Legend", brand: "Royal Caribbean" }, { name: "Navigator", brand: "Royal Caribbean" },
  { name: "Radiance", brand: "Royal Caribbean" }, { name: "Jewel", brand: "Royal Caribbean" }, { name: "Explorer", brand: "Royal Caribbean" }];
const edits = [{ sc: "SC-0046075", seq: 1, on_key: "2026-06-06", sign_on: "2026-06-06", sign_off: "2027-01-23", ship: "Jewel", updated_at: "2026-10-29T16:49:26Z" }];

function schedule() {
  const ss = sameStartOtherShip(legsFromRegistry({ rows, edits, counter: [], open: [], vessels, today, turnarounds: {}, visits: [], trainers: [] }), counter);
  return ss.registry.concat(foldCounterHistory(ss.counter, ss.registry));
}

test("home: the contract sails on the Counter's ship, with TDG's dates; the file's word is kept as fileShip", () => {
  const L = schedule();
  const os = L.filter((l) => l.sc === "SC-0038401");
  assert.deepEqual(os.map((l) => [l.ship, l.on, l.off, l.offSource, l.fileShip]), [["Freedom", "2025-12-08", "2026-08-22", "tdg", "Legend"]]);
  const ca = L.filter((l) => l.sc === "SC-0045797");
  assert.deepEqual(ca.map((l) => [l.ship, l.on, l.off, l.offSource]), [["Navigator", "2026-02-02", "2026-10-02", "tdg"]], "TDG's debark stays final (§10d)");
});

test("aboard: a transfer inside one contract — the file's leg, the Counter's ship as its first ship", () => {
  const tu = schedule().filter((l) => l.sc === "SC-0046075");
  assert.equal(tu.length, 1);
  assert.deepEqual([tu[0].ship, tu[0].transferFrom, tu[0].on, tu[0].is_current], ["Jewel", "Explorer", "2026-06-06", true]);
  // the Score Card reads both ships (the Parts Portal, HON and the audits are read on each), one contract
  assert.deepEqual(scoreContracts(schedule(), "SC-0046075").map((c) => [c.ships.join(", "), c.on]), [["Explorer, Jewel", "2026-06-06"]]);
  // the statement prints one row, both ships, and counts the days once
  const st = statementContracts(schedule(), "SC-0046075", today);
  assert.equal(st.contracts.length, 1); assert.equal(st.contracts[0].ship, "Explorer, Jewel");
});

test("the statements count the days once", () => {
  for (const sc of ["SC-0038401", "SC-0045797", "SC-0046075"]) {
    const before = statementContracts(legsFromRegistry({ rows, edits, counter: [], open: [], vessels, today, turnarounds: {}, visits: [], trainers: [] }).concat(counter), sc, today);
    const after = statementContracts(schedule(), sc, today);
    assert.equal(after.contracts.length, 1, sc);
    assert.ok(after.seaDays < before.seaDays, sc + ": " + after.seaDays + " < " + before.seaDays);
  }
});

test("nothing else moves: another start date, the same ship, a visit", () => {
  const reg = [{ sc: "A", ship: "Legend", on: "2026-01-10", off: "2026-08-01", source: "registry", ashore: true, ours: true }];
  assert.deepEqual(sameStartOtherShip(reg, [{ sc: "A", ship: "Freedom", on: "2025-05-01", off: "2025-12-01", source: "counter" }]).registry[0].ship, "Legend", "a contract months apart is its own");
  const same = sameStartOtherShip(reg, [{ sc: "A", ship: "Legend", on: "2026-01-12", off: "2026-08-01", source: "counter" }]);
  assert.equal(same.counter.length, 1, "the same hull is foldCounterHistory's, untouched here");
  assert.equal(same.registry[0].fileShip, undefined);
  const v = sameStartOtherShip([{ ...reg[0], visit: true }], [{ sc: "A", ship: "Freedom", on: "2026-01-10", source: "counter" }]);
  assert.equal(v.registry[0].ship, "Legend", "a training visit is never folded");
  assert.equal(reg[0].ship, "Legend", "the input legs are never changed in place");
});

test("the kept record of the same contract under the file's word is not drawn again", () => {
  const ss = sameStartOtherShip(legsFromRegistry({ rows, edits, counter: [], open: [], vessels, today, turnarounds: {}, visits: [], trainers: [] }), counter);
  const kept = [{ sc: "SC-0038401", embarked_at: "2025-12-08", vessel: "MV LEGEND OF THE SEAS", debarked_at: "2026-08-22", closed_run_at: null, name: "Osorio" }];
  assert.deepEqual(keptLegs({ kept, registry: ss.registry, edits: [], vessels, visits: [], trainers: [] }), []);
});

test("the board's schedule applies the rule (boardLegsFromDbUncached)", () => {
  const src = readFileSync(new URL("../src/ship_leg_source.js", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("async function boardLegsFromDbUncached"));
  assert.match(fn, /sameStartOtherShip\(legsFromRegistry\(/);
  assert.match(fn, /foldCounterHistory\(ss\.counter, registry\.concat\(keptH\)\)/);
});
