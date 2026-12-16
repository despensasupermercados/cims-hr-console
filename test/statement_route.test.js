// THE ROUTE RITA TYPED, ON THE STATEMENT AS ON THE PROFILE (night watch, 16 Dec 2026).
// Manuel Joseph Vicedo, Azamara Journey: TDG's file embarked him 24 Jul 2026; Rita's contract edit is filed under
// 25 Jul (on_key) with Warnemünde -> Bridgetown. The profile reads an edit within 21 days (the nearest contract owns
// it) and shows the route; gatherStatement matched the day EXACTLY and printed his Journey contract with no route on
// the crew's statement PDF. The rows below are production's (registry_snapshot + contract_edit, read 16 Dec 2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { statementContracts, statementRoutes, ownedEdit, buildCrewProfile } from "../src/crew_profile.js";

// the statement's rows with the route, as gatherStatement builds them
function stmt(legs, sc, today, edits) {
  const s = statementContracts(legs, sc, today), own = statementRoutes(legs, sc, edits);
  s.contracts.forEach((k, i) => { const e = own[i]; if (e && !k.from && !k.to && (e.embark || e.disembark)) { k.from = e.embark || null; k.to = e.disembark || null; } });
  return s;
}

const SC = "SC-0038134";
const leg = { sc: SC, ship: "Journey", on: "2026-07-24", off: "2027-01-14", offSource: "rita", is_current: true, source: "registry" };
const edit = { on_key: "2026-07-25", sign_on: "2026-07-25", embark: "BERLIN (WARNEMUNDE), GERMANY", disembark: "BRIDGETOWN, BARBADOS" };

test("16 Dec: the statement prints the route Rita typed for the contract her edit belongs to (Vicedo, a day off)", () => {
  const s = stmt([leg], SC, "2026-12-16", [edit]);
  assert.equal(s.contracts.length, 1);
  assert.equal(s.contracts[0].from, "BERLIN (WARNEMUNDE), GERMANY");
  assert.equal(s.contracts[0].to, "BRIDGETOWN, BARBADOS");
});

test("16 Dec: the statement and the profile read the same edit for the same contract", () => {
  const p = buildCrewProfile({ today: "2026-12-16", crew: { agency_id: SC }, legs: [leg], edits: [edit] });
  const s = stmt([leg], SC, "2026-12-16", [edit]);
  assert.equal(p.contracts[0].embark, s.contracts[0].from);
  assert.equal(p.contracts[0].disembark, s.contracts[0].to);
});

test("16 Dec: an edit belongs to ONE contract, the nearest; a training visit owns its own edit though it is not printed", () => {
  // Jonathan Alonzo-shaped: a full contract, then a visit 20 days later with its own edit (Kobe). The visit is off the
  // statement; its edit must not drift onto the contract printed beside it.
  const L = [
    { sc: SC, ship: "Rhapsody", on: "2026-09-26", off: "2026-10-01", is_current: false, source: "registry", offSource: "tdg" },
    { sc: SC, ship: "Pursuit", on: "2026-10-16", off: "2026-10-24", is_current: false, source: "registry", offSource: "rita", visit: true },
  ];
  const s = stmt(L, SC, "2026-12-16", [{ on_key: "2026-10-16", embark: null, disembark: "KOBE, JAPAN" }]);
  assert.equal(s.contracts.length, 1);
  assert.equal(s.contracts[0].from, undefined);
  assert.equal(s.contracts[0].to, undefined);
});

test("16 Dec: an exact day still wins, an edit beyond 21 days belongs to nobody, the leg's own ports come first", () => {
  const two = [
    { sc: SC, ship: "Edge", on: "2026-05-08", off: "2027-01-14", is_current: true, source: "registry" },
    { sc: SC, ship: "Edge", on: "2026-05-18", off: "2026-12-18", is_current: false, source: "counter" },
  ];
  // Yambao-shaped: the file's 8 May edit carries no port, the Counter's 18 May edit carries Juneau -> Sydney
  const E = [{ on_key: "2026-05-08" }, { on_key: "2026-05-18", embark: "JUNEAU, ALASKA", disembark: "Sydney" }, { on_key: "2026-09-07", embark: "Sydney", disembark: "SYDNEY" }];
  const s = stmt(two, SC, "2026-12-16", E).contracts;
  assert.equal(s[0].from, undefined);                // 8 May owns the portless edit
  assert.equal(s[1].from, "JUNEAU, ALASKA");         // 18 May owns its own
  const own = ownedEdit(two, E);
  assert.equal(own(two[0]).on_key, "2026-05-08");
  assert.equal(own(two[1]).on_key, "2026-05-18");    // 7 Sep is 112 days away: nobody's
  const seeded = stmt([{ ...leg, embark: "LISBON", disembark: "MIAMI" }], SC, "2026-12-16", [edit]).contracts[0];
  assert.equal(seeded.from, "LISBON");
  assert.equal(seeded.to, "MIAMI");
});

test("16 Dec: gatherStatement hands Rita's edits to the schedule and reads the Counter's rows by the same rule", () => {
  const src = readFileSync(new URL("../src/worker.js", import.meta.url), "utf8");
  const g = src.slice(src.indexOf("async function gatherStatement("), src.indexOf("async function apiStatementPdf("));
  assert.match(g, /statementRoutes\(HIST, id, portRes\.results\)/);
  assert.match(g, /counterRows\.map\(ownedEdit\(counterRows, portRes\.results\)\)/);
  assert.doesNotMatch(g, /String\(r\.on_key \|\| r\.sign_on\)\.slice\(0, 10\) === String\(k\.on/);
});
