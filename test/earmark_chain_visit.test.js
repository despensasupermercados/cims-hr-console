// NIGHT WATCH, 15 Dec 2026 — A TRAINING VISIT NEVER ANCHORS THE EARMARK CHAIN (Onward, production as it stood).
// Mary Vivien Medidas aboard Onward to 8 Jan 2027 (Rita's date). Two cards start that day: Kevin Leif Jugao, to 11 Apr
// 2027 (Rita's date), and Jonathan Alonzo, a TRAINER (crew_trainer), to 8 Jun 2027 — no contract_visit mark, so the trip
// is a training visit (visits.js; the board already draws it `planVisit` and never names it the reliever, §10i). The next
// earmark follows the last one (§10d, 8 Oct 2026), and the chain counted the trainer's visit as an earmark: the board's
// bench box was measured on 8 Jun, read "after Jonathan Alonzo", and the one-tap / drag / Add crew card started 8 Jun —
// Onward uncovered from 11 Apr to 8 Jun 2027 (58 days). A visit relieves nobody, so it is no link of the chain; a trip
// Rita marks a full contract is one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createProjection, defaultProjectionDates } from "../src/projection.js";
import { saveReliefAssignment, addMonthsISO } from "../src/relief_api.js";

let DatabaseSync = null;
try { ({ DatabaseSync } = await import("node:sqlite")); } catch { /* asserted below */ }

const TODAY = "2026-12-15";
// Medidas' seat as the board serves it: Rita's sign-off, relieved by Jugao's card (a card relief stays the chain's).
const LEGS = [{ ship: "Onward", sc: "SC-0038379", name: "Mary Vivien Medidas", ours: true, on: "2026-06-11", off: "2027-01-08", is_current: true, source: "registry",
  reliever: { sc: "SC-0039935", name: "Kevin Leif Jugao", cardId: "as_jugao", on: "2027-01-08" } }];
const JUGAO = { on: "2027-01-08", off: "2027-04-11", name: "Kevin Leif Jugao" };
const ALONZO = { on: "2027-01-08", off: "2027-06-08", name: "Jonathan Alonzo" };

test("dates: a training visit in the chain is skipped — the next earmark follows the last contract (Onward, 15 Dec 2026)", () => {
  const d = (chain) => defaultProjectionDates({ ship: "Onward", legs: LEGS, today: TODAY, brand: "Azamara", addMonths: addMonthsISO, chain });
  const withVisit = d([JUGAO, { ...ALONZO, visit: true }]);
  assert.deepEqual([withVisit.signOn, withVisit.signOff, withVisit.after, withVisit.follows], ["2027-04-11", "2027-09-11", "Kevin Leif Jugao", true]);
  // in either order
  assert.equal(d([{ ...ALONZO, visit: true }, JUGAO]).signOn, "2027-04-11");
  // a trip Rita marks a full contract is a link like any other
  assert.deepEqual([d([JUGAO, ALONZO]).signOn, d([JUGAO, ALONZO]).after], ["2027-06-08", "Jonathan Alonzo"]);
  // only a visit to come: the printer's sign-off, as with no earmark at all
  assert.deepEqual([d([{ ...ALONZO, visit: true }]).signOn, d([{ ...ALONZO, visit: true }]).after], ["2027-01-08", undefined]);
});

const SCHEMA = `
CREATE TABLE crew (id TEXT PRIMARY KEY, agency_id TEXT, first_name TEXT, last_name TEXT, redacted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE vessel (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, brand TEXT NOT NULL);
CREATE TABLE contract (id TEXT PRIMARY KEY, crew_id TEXT NOT NULL, contract_group_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE assignment (id TEXT PRIMARY KEY, contract_id TEXT NOT NULL, vessel_id TEXT, vessel_name TEXT NOT NULL, is_transfer INTEGER NOT NULL DEFAULT 0,
  sign_on TEXT NOT NULL, planned_sign_off TEXT, actual_sign_off TEXT, role TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  on_port_seed TEXT, off_port_seed TEXT, override_on_city TEXT, override_off_city TEXT, succeeds_assignment_id TEXT,
  eccr INTEGER NOT NULL DEFAULT 0, air INTEGER NOT NULL DEFAULT 0, hotel INTEGER NOT NULL DEFAULT 0, on_date_conf INTEGER NOT NULL DEFAULT 0, off_date_conf INTEGER NOT NULL DEFAULT 0,
  instructions_sent_at TEXT, signoff_link_sent_at TEXT, review_invite_sent_at TEXT, end_reason TEXT, readiness TEXT);
INSERT INTO vessel (id,name,brand) VALUES ('ves_onward','Onward','Azamara');
INSERT INTO crew (id,agency_id,first_name,last_name) VALUES
  ('crew_SC_0039935','SC-0039935','Kevin Leif','Jugao'), ('crew_SC_0041465','SC-0041465','Jonathan','Alonzo'), ('crew_new','SC-NEW','Next','Person');
INSERT INTO contract (id,crew_id,contract_group_id,created_at,updated_at) VALUES
  ('k1','crew_SC_0039935','g1','2026-11-10','2026-11-10'), ('k2','crew_SC_0041465','g2','2026-11-10','2026-11-10');
INSERT INTO assignment (id,contract_id,vessel_id,vessel_name,sign_on,planned_sign_off,role,created_at,updated_at,on_date_conf) VALUES
  ('as_jugao','k1','ves_onward','Onward','2027-01-08','2027-04-11','reliever','2026-11-10','2026-11-10',1),
  ('as_alonzo','k2','ves_onward','Onward','2027-01-08','2027-06-08','reliever','2026-11-10','2026-11-10',0);
`;
const TABLES = `
CREATE TABLE crew_trainer (sc TEXT PRIMARY KEY);
CREATE TABLE contract_visit (sc TEXT NOT NULL, on_key TEXT NOT NULL, kind TEXT, PRIMARY KEY (sc, on_key));
INSERT INTO crew_trainer (sc) VALUES ('SC-0038378'), ('SC-0038392'), ('SC-0041465');
INSERT INTO contract_visit (sc, on_key, kind) VALUES ('SC-0041465','2026-10-16','visit');
`;
function envFor(d) {
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: d.prepare(sql).all(...args) }),
    first: async () => d.prepare(sql).get(...args) ?? null,
    run: async () => { d.prepare(sql).run(...args); return { success: true }; },
  });
  const batch = async (stmts) => { const out = []; d.exec("BEGIN"); try { for (const s of stmts) out.push(await s.run()); d.exec("COMMIT"); } catch (e) { d.exec("ROLLBACK"); throw e; } return out; };
  return { DB: { prepare: (sql) => stmt(sql), batch } };
}
const deps = { boardLegs: async () => LEGS, save: saveReliefAssignment, addMonths: addMonthsISO, chain: true };

test("createProjection (the one-tap bench, the drag, Add crew) follows Jugao, not the trainer's visit card; a full-contract mark counts", async () => {
  assert.ok(DatabaseSync, "node:sqlite unavailable");
  const d = new DatabaseSync(":memory:"); d.exec(SCHEMA + TABLES);
  const r = await createProjection(envFor(d), { agencyId: "SC-NEW", ship: "Onward", today: TODAY }, deps);
  assert.deepEqual([r.ok, r.sign_on, r.planned_sign_off, r.after], [true, "2027-04-11", "2027-09-11", "Kevin Leif Jugao"]);

  // Rita marks Jonathan's 8 Jan trip a FULL CONTRACT (the contract window's chip): then it is the last link
  const d2 = new DatabaseSync(":memory:"); d2.exec(SCHEMA + TABLES + "INSERT INTO contract_visit (sc, on_key, kind) VALUES ('SC-0041465','2027-01-08','contract');");
  const r2 = await createProjection(envFor(d2), { agencyId: "SC-NEW", ship: "Onward", today: TODAY }, deps);
  assert.deepEqual([r2.ok, r2.sign_on, r2.after], [true, "2027-06-08", "Jonathan Alonzo"]);

  // the visit tables cannot be read: nothing is known to be a visit — the chain as before, never a failed earmark
  const d3 = new DatabaseSync(":memory:"); d3.exec(SCHEMA);
  const r3 = await createProjection(envFor(d3), { agencyId: "SC-NEW", ship: "Onward", today: TODAY }, deps);
  assert.deepEqual([r3.ok, r3.sign_on], [true, "2027-06-08"]);
});

test("static: the board's bench chain carries the card's planVisit to defaultProjectionDates", () => {
  const W = readFileSync(new URL("../src/worker.js", import.meta.url), "utf8");
  assert.match(W, /const chain = \(sec\.projections \|\| \[\]\)\.filter\(\(p\) => !p\.aboard && p\.signOn\)\.map\(\(p\) => \(\{ on: p\.signOn, off: p\.signOff, name: p\.name, visit: !!p\.planVisit \}\)\);/);
  assert.match(W, /planVisit: isVisit\(_visitMap, a\.sc, a\.sign_on,/);
});

// THE RELIEF PANEL (Add earmark / "+ N more" opens it on a NEW reliever, `lastInChain`) and the relief board's reliever read
// the same cards: the trainer's visit card is neither the ship's reliever nor the last link the new earmark follows.
import { buildReliefBoard } from "../src/relief_board.js";
const R = (id, crew, on, off, visit) => ({ id, role: "reliever", crew_name: crew, vessel_key: "Azamara|Onward", on_date: on, off_date: off, sc: id, visit });
const PRINTER = { id: "leg:medidas", role: "printer", crew_name: "Mary Vivien Medidas", vessel_key: "Azamara|Onward", on_date: "2026-06-11", off_date: "2027-01-08" };

test("relief board: the trainer's visit card is never the ship's reliever, and stays on the row for Rita to open", () => {
  // the trainer's card first in the query's order (no ORDER BY): it was the reliever picked
  const row = buildReliefBoard({ assignments: [PRINTER, R("as_alonzo", "Jonathan Alonzo", "2027-01-08", "2027-06-08", true), R("as_jugao", "Kevin Leif Jugao", "2027-01-08", "2027-04-11", false)], today: TODAY })
    .find((r) => r.vessel_key === "Azamara|Onward");
  assert.equal(row.reliever.crew_name, "Kevin Leif Jugao");
  assert.deepEqual(row.relievers.map((x) => [x.crew_name, x.visit]), [["Jonathan Alonzo", true], ["Kevin Leif Jugao", false]]);
  // only a visit on the hull: no reliever yet
  const only = buildReliefBoard({ assignments: [PRINTER, R("as_alonzo", "Jonathan Alonzo", "2027-01-08", "2027-06-08", true)], today: TODAY })[0];
  assert.equal(only.reliever, null);
});

test("relief panel: lastInChain skips the visit — the new earmark relieves Jugao (11 Apr), not the trainer (8 Jun)", () => {
  const U = readFileSync(new URL("../src/relief_ui.js", import.meta.url), "utf8");
  // a function of the page, as served: from its name to the line its last statement ends ("...;}")
  const fn = (name) => { const i = U.indexOf("function " + name + "("); assert.ok(i >= 0, name); let j = U.indexOf("\n", i); while (!/;\}\s*$/.test(U.slice(i, j))) j = U.indexOf("\n", j + 1); return U.slice(i, j); };
  const lastInChain = new Function(fn("addMonths") + "\n" + fn("lastInChain") + "\nreturn lastInChain;")();
  const row = { vessel_key: "Azamara|Onward", printer: { off_date: "2027-01-08" }, reliever: null,
    relievers: [R("as_jugao", "Kevin Leif Jugao", "2027-01-08", "2027-04-11", false), R("as_alonzo", "Jonathan Alonzo", "2027-01-08", "2027-06-08", true)] };
  assert.equal(lastInChain(row).crew_name, "Kevin Leif Jugao");
  // a full-contract trip (no visit mark) is the last link, as before
  row.relievers[1].visit = false;
  assert.equal(lastInChain(row).crew_name, "Jonathan Alonzo");
});

test("static: the relief board marks each card with the trip's own rule (isVisit over contract_visit + crew_trainer)", () => {
  const A = readFileSync(new URL("../src/relief_api.js", import.meta.url), "utf8");
  assert.match(A, /const visitsP = Promise\.all\(\[fetchContractVisits\(env\), fetchTrainers\(env\)\]\);\n  const \[cfgRow, pd, taRows, flagRes, boardRows, vessels, inForceRes\] = await Promise\.all\(\[/, "the visit reads start in the wave's own turn (one D1 batch)");
  assert.match(A, /visit: isVisit\(vm, r\.sc, r\.sign_on, \{ agency_id: r\.sc, first_name: r\.first_name, last_name: r\.last_name, trainer: ts\.has\(r\.sc\) \}\),/);
});
