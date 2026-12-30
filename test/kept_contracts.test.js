// THE CONTRACTS THE FILE HAS SHOWN AND FORGOTTEN ARE SHOWN AND COUNTED (Miguel, 16 Nov 2026: "Show and count them").
// registry_contract keeps every contract an AdvancedQuery carried; a row the latest file no longer carries becomes a history
// leg of the ONE schedule, and a debark TDG gave after the count's as-of date adds one to the completed count.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { keptLegs, legsFromRegistry, foldCounterHistory, fetchKeptContracts } from "../src/ship_leg_source.js";
import { completedSince } from "../src/contract_count.js";

let DatabaseSync = null;
try { ({ DatabaseSync } = await import("node:sqlite")); } catch { /* asserted below */ }

const VESSELS = [{ name: "Reflection", brand: "Celebrity" }, { name: "Radiance", brand: "Royal Caribbean" }, { name: "Liberty", brand: "Royal Caribbean" }];
const K = (o) => ({ sc: "SC-0038115", name: "Bernard Winzon Paqueo", vessel: "MV CELEBRITY REFLECTION", embarked_at: "2026-07-17", debarked_at: null, closed_run_at: "2026-11-15T16:02:59.427Z", ...o });

test("Paqueo: TDG embarked him on Radiance; his Reflection contract comes back as history, ended on Rita's typed date", () => {
  const rows = [{ sc: "SC-0038115", status: "On board", raw_status: "On board", vessel: "MV RADIANCE OF THE SEAS", embarked_at: "2026-11-14", debarked_at: null, run_at: "2026-11-15T16:02:59.427Z", crew_name: "Bernard Winzon Paqueo" }];
  const edits = [{ sc: "SC-0038115", seq: 1, on_key: "2026-07-17", sign_off: "2026-11-13", updated_at: "2026-11-01T10:00:00Z" }];
  const registry = legsFromRegistry({ rows, edits, counter: [], open: [], vessels: VESSELS, today: "2026-11-16", turnarounds: {}, visits: [], trainers: [] });
  const legs = keptLegs({ kept: [K()], registry, edits, vessels: VESSELS, visits: [], trainers: [] });
  assert.equal(legs.length, 1);
  assert.deepEqual({ ship: legs[0].ship, on: legs[0].on, off: legs[0].off, src: legs[0].offSource, cur: legs[0].is_current, kept: legs[0].kept }, { ship: "Reflection", on: "2026-07-17", off: "2026-11-13", src: "rita", cur: false, kept: true });
  assert.equal(legs[0].fileAt, undefined, "a kept leg never claims to be the latest file's word");
});

test("the sign-off: TDG's debark first, else Rita's typed date, else the day the file dropped it ('ended per TDG file')", () => {
  const one = (k, edits = []) => keptLegs({ kept: [K(k)], registry: [], edits, vessels: VESSELS })[0];
  assert.deepEqual([one({ debarked_at: "2026-11-12" }).off, one({ debarked_at: "2026-11-12" }).offSource], ["2026-11-12", "tdg"]);
  const f = one({});
  assert.deepEqual([f.off, f.offSource, f.byFile], ["2026-11-15", "file", true]);
  assert.equal(one({}, [{ sc: "SC-0038115", on_key: "2026-06-20", sign_off: "2026-11-13" }]).offSource, "file", "an edit 27 days off is another contract's");
});

test("a contract the current file still has, a visit, and the Counter's copy of the same contract are never drawn twice", () => {
  const registry = [{ sc: "SC-0038115", ship: "Reflection", on: "2026-07-19", is_current: true }];
  assert.deepEqual(keptLegs({ kept: [K()], registry, edits: [], vessels: VESSELS }), [], "TDG moved the embark by two days: the same contract");
  const v = keptLegs({ kept: [K({ debarked_at: "2026-07-25" })], registry: [], edits: [], vessels: VESSELS, visits: [], trainers: [{ sc: "SC-0038115" }] });
  assert.equal(v[0].visit, true, "a trainer's trip is a visit");
  const kept = keptLegs({ kept: [K({ debarked_at: "2026-11-13" })], registry: [], edits: [], vessels: VESSELS });
  const counter = [{ sc: "SC-0038115", ship: "Reflection", on: "2026-07-18", off: "2027-02-18", is_current: true, source: "counter" }];
  assert.deepEqual(foldCounterHistory(counter, kept), [], "the Counter's copy is folded");
});

test("the count: a debark TDG gave after the as-of adds one; a transfer is one contract; a dropped row without a debark adds nothing", () => {
  const asOf = "2026-10-08", today = "2026-11-16";
  // Padilla-like: Liberty contract ended 20 Oct, now Earmarked for Icon with no dates (the snapshot row has no embark)
  assert.equal(completedSince(asOf, { debarked_at: null, embarked_at: null, kept: [{ on: "2026-03-01", off: "2026-10-20" }] }, today), 1);
  // the snapshot's own debark and a kept one are two contracts
  assert.equal(completedSince(asOf, { debarked_at: "2026-11-14", embarked_at: "2026-11-05", kept: [{ on: "2026-03-01", off: "2026-10-12" }] }, today), 2);
  // a transfer: off Liberty 12 Oct, on Radiance 25 Oct (13 days) — counted when the last leg ends, not twice
  assert.equal(completedSince(asOf, { debarked_at: null, embarked_at: "2026-10-25", kept: [{ on: "2026-03-01", off: "2026-10-12" }] }, today), 0);
  assert.equal(completedSince(asOf, { debarked_at: null, embarked_at: null, kept: [{ on: "2026-07-17", off: null }] }, today), 0, "no debark: nothing");
  assert.equal(completedSince(asOf, { kept: [{ on: "2026-03-01", off: "2026-10-01" }] }, today), 0, "inside TDG's count already");
  assert.equal(completedSince(asOf, { kept: [{ on: "2026-10-10", off: "2026-10-15", visit: true }] }, today), 0, "a visit");
  assert.equal(completedSince(asOf, { kept: [{ on: "2026-10-10", off: "2026-12-15" }] }, today), 0, "not in the future");
});

test("the count's SQL reads the kept record on real SQLite, and still answers without the table", { skip: !DatabaseSync }, async () => {
  const SRC = readFileSync(new URL("../src/worker.js", import.meta.url), "utf-8");
  const TMP = new URL(`../src/__kept_${process.pid}__.mjs`, import.meta.url);
  writeFileSync(TMP, SRC + "\nexport { contractCountMap };\n", "utf-8");
  let W; try { W = await import(TMP.href); } finally { unlinkSync(TMP); }
  const mk = (withKept) => {
    const d = new DatabaseSync(":memory:");
    d.exec(`CREATE TABLE contract_count (sc TEXT PRIMARY KEY, completed INTEGER NOT NULL, as_of TEXT);
      CREATE TABLE registry_snapshot (agency_id TEXT PRIMARY KEY, embarked_at TEXT, debarked_at TEXT);
      CREATE TABLE contract_visit (sc TEXT NOT NULL, on_key TEXT NOT NULL, set_at TEXT, kind TEXT DEFAULT 'visit', PRIMARY KEY (sc, on_key));
      CREATE TABLE crew_trainer (sc TEXT PRIMARY KEY, set_at TEXT);
      CREATE TABLE crew (agency_id TEXT, first_name TEXT, last_name TEXT);
      INSERT INTO contract_count VALUES ('SC-A', 3, '2026-10-08'), ('SC-B', 5, '2026-10-08');
      INSERT INTO registry_snapshot VALUES ('SC-A', NULL, NULL), ('SC-B', '2026-04-01', '2026-10-30');
      INSERT INTO crew VALUES ('SC-A', 'Karen', 'Padilla'), ('SC-B', 'Ray', 'Quiming');`);
    if (withKept) d.exec(`CREATE TABLE registry_contract (sc TEXT NOT NULL, embarked_at TEXT NOT NULL, vessel TEXT, debarked_at TEXT, name TEXT, first_run_at TEXT NOT NULL, last_run_at TEXT NOT NULL, closed_run_at TEXT, PRIMARY KEY (sc, embarked_at));
      INSERT INTO registry_contract VALUES ('SC-A', '2026-03-01', 'MV LIBERTY OF THE SEAS', '2026-10-20', 'K', '2026-10-16', '2026-10-25', '2026-11-10'),
        ('SC-A', '2025-06-01', 'MV LIBERTY OF THE SEAS', '2025-12-20', 'K', '2026-10-16', '2026-10-16', '2026-10-25'),
        ('SC-B', '2026-04-01', 'MV INFINITY', '2026-10-30', 'R', '2026-10-16', '2026-11-15', NULL);`);
    return { DB: { prepare: (sql) => { const st = (a = []) => ({ bind: (...x) => st(x), all: async () => ({ results: d.prepare(sql).all(...a) }), first: async () => d.prepare(sql).get(...a) ?? null }); return st(); } } };
  };
  const m = await W.contractCountMap(mk(true));
  assert.equal(m["SC-A"].added, 1, "Padilla: the Liberty debark of 20 Oct, kept after the file re-listed her");
  assert.equal(m["SC-B"].added, 1, "Quiming: his snapshot row's debark; the open kept row is the same contract, not counted twice");
  const m0 = await W.contractCountMap(mk(false));
  assert.deepEqual([m0["SC-A"].added, m0["SC-B"].added], [0, 1], "no table yet: the snapshot's +1 still counts");
});

// NIGHT WATCH 6 DEC 2026: ONE CONTRACT TDG RE-DATED IS ONE CONTRACT, ALSO ONCE BOTH COPIES ARE KEPT. TDG moved Anthony Rey
// Batadlan's Voyager embark from 14 to 16 Apr in the 22 Nov file (registry_contract kept both rows, the 14 Apr one closed on
// 22 Nov); the 28 Nov file earmarked him for Serenade with no dates, closing the 16 Apr row too. keptLegs folded a kept row
// only into the CURRENT file's contracts, never into another kept row, so the schedule drew two Voyager contracts (14 Apr ->
// 13 Nov on Rita's typed sign-off, 16 Apr -> 13 Nov on TDG's debark): the end-of-contract survey invited him twice (22 Nov for
// the 16 Apr contract, 29 Nov for the 14 Apr one) and reminded him twice. Real rows of 6 Dec 2026.
test("night watch 6 Dec: two kept rows of one re-dated contract are one contract (Batadlan, Voyager), the newer file's copy", () => {
  const SC = "SC-0038360";
  const kept = [
    { sc: SC, name: "Anthony Rey Batadlan", vessel: "MV VOYAGER OF THE SEAS", embarked_at: "2026-04-14", debarked_at: null, closed_run_at: "2026-11-22T09:53:58.730Z" },
    { sc: SC, name: "Anthony Rey Batadlan", vessel: "MV VOYAGER OF THE SEAS", embarked_at: "2026-04-16", debarked_at: "2026-11-13", closed_run_at: "2026-11-28T17:25:58.351Z" },
  ];
  const edits = [{ sc: SC, seq: 1, ship: "Voyager", on_key: "2026-04-14", sign_off: "2026-11-13", updated_at: "2026-10-26T09:20:47.931Z" }];
  const V = VESSELS.concat([{ name: "Voyager", brand: "Royal Caribbean" }]);
  const legs = keptLegs({ kept, registry: [], edits, vessels: V, visits: [], trainers: [] });
  assert.deepEqual(legs.map((l) => [l.ship, l.on, l.off, l.offSource]), [["Voyager", "2026-04-16", "2026-11-13", "tdg"]], "one contract, TDG's newer embark and its debark");
  // either order in, the same answer out; a different hull or a contract months apart is never folded
  assert.equal(keptLegs({ kept: kept.slice().reverse(), registry: [], edits, vessels: V }).length, 1);
  const apart = keptLegs({ kept: [kept[1], { ...kept[0], embarked_at: "2025-08-01", debarked_at: "2026-02-20" }], registry: [], edits: [], vessels: V });
  assert.equal(apart.length, 2, "two real Voyager contracts stay two");
  const hulls = keptLegs({ kept: [kept[1], { ...kept[0], vessel: "MV LIBERTY OF THE SEAS", debarked_at: "2026-04-15" }], registry: [], edits: [], vessels: V });
  assert.equal(hulls.length, 2, "another hull is another contract");
});

// 8 DEC 2026: THE COUNT FOLDS A RE-DATED CONTRACT LIKE THE SCHEDULE DOES (#404 folded the schedule only). TDG re-dated
// Batadlan's Voyager embark 14 -> 16 Apr; both copies are kept. Once both carry TDG's debark — or the newer copy is still the
// file's own row — the count added one per copy. Rows as stored on 6 Dec 2026, with the debark TDG gave on 22 Nov.
test("8 Dec: the count folds the copies of one re-dated contract (Batadlan, Voyager) — the same rule as the schedule", () => {
  const asOf = "2026-10-08", today = "2026-12-08", V = "MV VOYAGER OF THE SEAS";
  const old = { on: "2026-04-14", off: "2026-11-13", vessel: V, closed: "2026-11-22T09:53:58.730Z" };
  const nw = { on: "2026-04-16", off: "2026-11-13", vessel: V, closed: "2026-11-28T17:25:58.351Z" };
  assert.equal(completedSince(asOf, { debarked_at: null, embarked_at: null, kept: [old, nw] }, today), 1, "both copies closed: one contract");
  assert.equal(completedSince(asOf, { debarked_at: null, embarked_at: null, kept: [nw, old] }, today), 1, "either order");
  // the 22 Nov state: the file still carries the 16 Apr copy (open) with its debark, the 14 Apr copy closed with one too
  assert.equal(completedSince(asOf, { debarked_at: "2026-11-13", embarked_at: "2026-04-16", kept: [old, { ...nw, closed: null, open: true }] }, today), 1, "the file's own row and a closed copy: one contract");
  // two real contracts on one hull, and a contract on another hull, still count
  assert.equal(completedSince(asOf, { debarked_at: null, embarked_at: null, kept: [nw, { on: "2026-02-01", off: "2026-10-20", vessel: V, closed: "2026-10-25T00:00:00Z" }] }, today), 2);
  assert.equal(completedSince(asOf, { debarked_at: null, embarked_at: null, kept: [nw, { ...old, vessel: "MV LIBERTY OF THE SEAS" }] }, today), 2);
});

test("8 Dec: the count's SQL hands the vessel and the open copy to the fold (Batadlan's rows on real SQLite)", { skip: !DatabaseSync }, async () => {
  const SRC = readFileSync(new URL("../src/worker.js", import.meta.url), "utf-8");
  const TMP = new URL(`../src/__kept2_${process.pid}__.mjs`, import.meta.url);
  writeFileSync(TMP, SRC + "\nexport { contractCountMap };\n", "utf-8");
  let W; try { W = await import(TMP.href); } finally { unlinkSync(TMP); }
  const d = new DatabaseSync(":memory:");
  d.exec(`CREATE TABLE contract_count (sc TEXT PRIMARY KEY, completed INTEGER NOT NULL, as_of TEXT);
    CREATE TABLE registry_snapshot (agency_id TEXT PRIMARY KEY, embarked_at TEXT, debarked_at TEXT);
    CREATE TABLE contract_visit (sc TEXT NOT NULL, on_key TEXT NOT NULL, set_at TEXT, kind TEXT DEFAULT 'visit', PRIMARY KEY (sc, on_key));
    CREATE TABLE crew_trainer (sc TEXT PRIMARY KEY, set_at TEXT);
    CREATE TABLE crew (agency_id TEXT, first_name TEXT, last_name TEXT);
    CREATE TABLE registry_contract (sc TEXT NOT NULL, embarked_at TEXT NOT NULL, vessel TEXT, debarked_at TEXT, name TEXT, first_run_at TEXT NOT NULL, last_run_at TEXT NOT NULL, closed_run_at TEXT, PRIMARY KEY (sc, embarked_at));
    INSERT INTO contract_count VALUES ('SC-0038360', 5, '2026-10-08');
    INSERT INTO crew VALUES ('SC-0038360', 'Anthony Rey', 'Batadlan');
    INSERT INTO registry_snapshot VALUES ('SC-0038360', '2026-04-16', '2026-11-13');
    INSERT INTO registry_contract VALUES ('SC-0038360', '2026-04-14', 'MV VOYAGER OF THE SEAS', '2026-11-13', 'A', '2026-11-15T16:02:59.427Z', '2026-11-15T16:02:59.427Z', '2026-11-22T09:53:58.730Z'),
      ('SC-0038360', '2026-04-16', 'MV VOYAGER OF THE SEAS', '2026-11-13', 'A', '2026-11-22T09:53:58.730Z', '2026-11-22T09:53:58.730Z', NULL);`);
  const env = { DB: { prepare: (sql) => { const st = (a = []) => ({ bind: (...x) => st(x), all: async () => ({ results: d.prepare(sql).all(...a) }), first: async () => d.prepare(sql).get(...a) ?? null }); return st(); } } };
  assert.equal((await W.contractCountMap(env))["SC-0038360"].added, 1, "the file's 16 Apr row and the closed 14 Apr copy are one contract");
});

// ---- BUG HUNT 8 DEC 2026 (each reproduced on the old code first; my own logic of 16 Nov, corrected) ----
import { scoreContracts } from "../src/scorequeue.js";
import { keepContracts, REGISTRY_CONTRACT_DDL } from "../src/crew_import_routes.js";
const KE = (o) => ({ sc: "SC-T", name: "Jaramiz Tuazon", vessel: "MV EXPLORER OF THE SEAS", embarked_at: "2026-06-06", debarked_at: null, closed_run_at: "2026-11-22T09:00:00Z", ...o });
const V2 = VESSELS.concat([{ name: "Explorer", brand: "Royal Caribbean" }, { name: "Jewel", brand: "Royal Caribbean" }, { name: "Voyager", brand: "Royal Caribbean" }, { name: "Brilliance", brand: "Royal Caribbean" }]);

test("8 Dec: a contract 'ended per TDG file' ends the day before the crew's next embark — a transfer stays one contract", () => {
  const registry = [{ sc: "SC-T", ship: "Jewel", on: "2026-11-15", is_current: true, source: "registry" }];
  const legs = keptLegs({ kept: [KE()], registry, edits: [], vessels: V2 });
  assert.deepEqual(legs.map((l) => [l.ship, l.on, l.off, l.offSource]), [["Explorer", "2026-06-06", "2026-11-14", "file"]], "not 22 Nov, past the Jewel embark");
  const contracts = scoreContracts(legs.concat([{ ...registry[0], off: "2027-05-15", ours: true }]), "SC-T");
  assert.equal(contracts.length, 1, "Explorer + Jewel: one Score Card");
  // TDG's own debark is never moved
  assert.equal(keptLegs({ kept: [KE({ debarked_at: "2026-11-20" })], registry, edits: [], vessels: V2 })[0].off, "2026-11-20");
});

test("8 Dec: TDG re-dated the embark by more than a week (6 -> 16 Apr): one contract, never a phantom first one", () => {
  const registry = [{ sc: "SC-T", ship: "Explorer", on: "2026-04-16", is_current: true, source: "registry" }];
  assert.deepEqual(keptLegs({ kept: [KE({ embarked_at: "2026-04-06", closed_run_at: "2026-06-15T09:00:00Z" })], registry, edits: [], vessels: V2 }), []);
  const two = keptLegs({ kept: [KE({ embarked_at: "2026-04-06", closed_run_at: "2026-06-15T09:00:00Z" }), KE({ embarked_at: "2026-04-16", debarked_at: "2026-11-13", closed_run_at: "2026-11-28T09:00:00Z" })], registry: [], edits: [], vessels: V2 });
  assert.deepEqual(two.map((l) => [l.on, l.off]), [["2026-04-16", "2026-11-13"]]);
});

test("8 Dec: a contract TDG debarked that the file still carries beside an Earmarked row for the next ship is drawn on its own hull (Gayda)", { skip: !DatabaseSync }, async () => {
  // the file: Earmarked Brilliance, still carrying her Voyager contract's dates; the kept record holds it on Voyager, open
  const d = new DatabaseSync(":memory:"); d.exec(REGISTRY_CONTRACT_DDL);
  d.prepare("INSERT INTO registry_contract VALUES ('SC-G','2025-09-03','MV VOYAGER OF THE SEAS','2026-04-14','Gayda','2026-10-07','2026-12-06',NULL), ('SC-X','2026-08-01','MV CELEBRITY XCEL',NULL,'X','2026-10-07','2026-12-06',NULL)").run();
  const env = { DB: { prepare: (sql) => ({ all: async () => ({ results: d.prepare(sql).all() }) }) } };
  const kept = await fetchKeptContracts(env);
  assert.deepEqual(kept.map((k) => k.sc), ["SC-G"], "an open row TDG debarked is read; an open running one is not");
  const legs = keptLegs({ kept, registry: [], edits: [], vessels: V2 });
  assert.deepEqual(legs.map((l) => [l.ship, l.on, l.off, l.offSource]), [["Voyager", "2025-09-03", "2026-04-14", "tdg"]]);
  // an On Vacation crew's open kept row is the file's own ended leg: never drawn twice
  const ended = [{ sc: "SC-G", ship: "Voyager", on: "2025-09-03", off: "2026-04-14", is_current: false, source: "registry" }];
  assert.deepEqual(keptLegs({ kept, registry: ended, edits: [], vessels: V2 }), []);
});

test("8 Dec: the count adds one for one contract — a re-dated copy (more than a week), a transfer's last leg without a debark, a visit", () => {
  const AS = "2026-09-24", T = "2026-12-08", VY = "MV VOYAGER OF THE SEAS";
  // TDG re-dated the embark by 10 days after the debark: the closed copy and the file's own (open) row are one contract
  assert.equal(completedSince(AS, { embarked_at: "2026-03-24", debarked_at: "2026-11-16", kept: [{ on: "2026-03-14", off: "2026-11-16", vessel: VY, closed: "2026-11-20" }, { on: "2026-03-24", off: "2026-11-16", vessel: VY, open: true }] }, T), 1);
  // two closed copies 12 days apart, each with TDG's debark
  assert.equal(completedSince(AS, { embarked_at: "2027-01-10", debarked_at: null, kept: [{ on: "2026-03-14", off: "2026-11-16", vessel: VY, closed: "2026-11-20" }, { on: "2026-03-26", off: "2026-11-16", vessel: VY, closed: "2026-11-28" }] }, T), 1);
  // a transfer whose last leg the file closed without a debark: the first leg's debark counts
  assert.equal(completedSince(AS, { embarked_at: "2027-01-10", debarked_at: null, kept: [{ on: "2026-06-06", off: "2026-11-10", vessel: "MV EXPLORER OF THE SEAS", closed: "2026-11-22" }, { on: "2026-11-15", off: null, vessel: "MV JEWEL OF THE SEAS", closed: "2026-12-06" }] }, T), 1);
  // a training visit embarked 10 days after is no successor
  assert.equal(completedSince(AS, { embarked_at: "2026-11-20", debarked_at: null, visit: true, kept: [{ on: "2026-04-01", off: "2026-11-10", vessel: VY, closed: "2026-11-22" }] }, T), 1);
  // a real transfer still counts once, at its end
  assert.equal(completedSince(AS, { embarked_at: "2026-11-15", debarked_at: null, kept: [{ on: "2026-06-06", off: "2026-11-10", vessel: "MV EXPLORER OF THE SEAS", closed: "2026-11-22" }] }, T), 0);
});

test("8 Dec: the kept record keeps a contract's hull when an Earmarked row names the next ship, and Earmarked-here never closes it", { skip: !DatabaseSync }, async () => {
  const d = new DatabaseSync(":memory:"); d.exec(REGISTRY_CONTRACT_DDL);
  const env = { DB: { prepare: (sql) => { const st = (args = []) => ({ bind: (...a) => st(a), run: async () => { const r = d.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; } }); return st(); }, batch: async (s) => { const o = []; for (const x of s) o.push(await x.run()); return o; } } };
  const R = (agency_id, vessel_observed, embarked_at, debarked_at = null, status = "On board") => ({ agency_id, name: agency_id, status, vessel_observed, embarked_at, debarked_at });
  await keepContracts(env, [R("SC-G", "MV VOYAGER OF THE SEAS", "2025-09-03", "2026-04-14", "On Vacation"), R("SC-P", "MV CELEBRITY XCEL", "2026-04-26")], "2026-11-28T10:00:00Z");
  await keepContracts(env, [R("SC-G", "MV BRILLIANCE OF THE SEAS", "2025-09-03", "2026-04-14", "Earmarked"), R("SC-P", "MV CELEBRITY XCEL", null, null, "Earmarked")], "2026-12-06T10:00:00Z");
  const rows = d.prepare("SELECT sc, vessel, closed_run_at FROM registry_contract ORDER BY sc").all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [{ sc: "SC-G", vessel: "MV VOYAGER OF THE SEAS", closed_run_at: null }, { sc: "SC-P", vessel: "MV CELEBRITY XCEL", closed_run_at: null }]);
});

// Bug hunt, 14 Dec 2026 (latent: no production row hit it that day). Two copies of one contract TDG re-dated: (A) the
// superseded copy was read as the NEXT contract and cut the survivor to a day; (B) the copy the latest file still carries
// ranked as the oldest, so a stale closed copy beat TDG's debark; (C, D) Rita's typed sign-off filed under the other copy's
// embark was lost and the file's drop date stood.
test("14 Dec 2026: a re-dated contract is drawn whole, the open copy wins, Rita's date is found under either embark", () => {
  const V = [{ name: "Journey", brand: "Azamara" }, { name: "Voyager", brand: "Royal Caribbean" }];
  const row = (sc, vessel, embarked_at, debarked_at, closed_run_at) => ({ sc, name: sc, vessel, embarked_at, debarked_at, closed_run_at });
  const f = (L) => L.map((l) => [l.ship, l.on, l.off, l.offSource]);
  assert.deepEqual(f(keptLegs({ kept: [row("A", "MV AZAMARA JOURNEY", "2026-07-24", null, "2026-12-28T08:00:00Z"), row("A", "MV AZAMARA JOURNEY", "2026-07-25", null, "2026-12-11T08:02:31Z")], registry: [], edits: [], vessels: V })),
    [["Journey", "2026-07-24", "2026-12-28", "file"]]);
  assert.deepEqual(f(keptLegs({ kept: [row("B", "MV VOYAGER OF THE SEAS", "2026-04-14", "2026-11-13", null), row("B", "MV VOYAGER OF THE SEAS", "2026-04-16", null, "2026-11-01T08:00:00Z")], registry: [], edits: [], vessels: V })),
    [["Voyager", "2026-04-14", "2026-11-13", "tdg"]]);
  const C = [row("C", "MV VOYAGER OF THE SEAS", "2026-04-16", null, "2026-05-01T08:00:00Z"), row("C", "MV VOYAGER OF THE SEAS", "2026-04-06", null, "2026-11-28T08:00:00Z")];
  assert.deepEqual(f(keptLegs({ kept: C, registry: [], edits: [{ sc: "C", seq: 1, on_key: "2026-04-16", sign_off: "2026-11-13", updated_at: "2026-10-26T09:20:47Z" }], vessels: V })),
    [["Voyager", "2026-04-06", "2026-11-13", "rita"]]);
  const D = [row("D", "MV VOYAGER OF THE SEAS", "2026-04-06", null, "2026-05-01T08:00:00Z"), row("D", "MV VOYAGER OF THE SEAS", "2026-04-16", null, "2026-11-28T08:00:00Z")];
  assert.deepEqual(f(keptLegs({ kept: D, registry: [], edits: [{ sc: "D", on_key: "2026-04-06", sign_off: "2026-11-13", updated_at: "2026-10-26T09:20:47Z" }], vessels: V })),
    [["Voyager", "2026-04-16", "2026-11-13", "rita"]]);
  // a real next contract on another hull still ends a file-dated one the day before (8 Dec 2026)
  assert.deepEqual(f(keptLegs({ kept: [row("E", "MV VOYAGER OF THE SEAS", "2026-04-06", null, "2026-11-28T08:00:00Z"), row("E", "MV AZAMARA JOURNEY", "2026-11-20", null, "2026-12-11T08:00:00Z")], registry: [], edits: [], vessels: V }))[0],
    ["Voyager", "2026-04-06", "2026-11-19", "file"]);
});

// Night watch, 30 Dec 2026 (Sapungan, Freedom). TDG's 26 Dec file moved her Freedom embark from 8 Aug to 7 Dec with no
// debark: the kept record closed the 8 Aug row and opened 7 Dec (121 days apart, beyond REDATE_DAYS). The 8 Aug contract
// took the sign-off Rita had typed for it on 17 Oct (25 Mar 2027), so it ran beside the new contract from 7 Dec: two
// Freedom contracts at once on her statement (sea days counted twice) and, from 25 Mar, a phantom ended contract on the
// Score Card. A typed date may not run past the same crew's next TDG embark either: it ends the day before, like the file's.
test("30 Dec: Rita's typed sign-off of a dropped contract never runs past the crew's next embark (Sapungan, Freedom)", () => {
  const V = [{ name: "Freedom", brand: "Royal Caribbean" }];
  const kept = [{ sc: "SC-S", name: "Queencel Sapungan", vessel: "MV FREEDOM OF THE SEAS", embarked_at: "2026-08-08", debarked_at: null, closed_run_at: "2026-12-26T19:48:57.503Z" }];
  const edits = [
    { sc: "SC-S", seq: 1, on_key: "2026-08-08", sign_off: "2027-03-25", updated_at: "2026-10-17T06:18:58.269Z" },
    { sc: "SC-S", seq: 2, on_key: "2026-12-07", sign_off: "2027-04-03", updated_at: "2026-12-29T12:46:47.750Z" },
  ];
  const registry = [{ sc: "SC-S", ship: "Freedom", on: "2026-12-07", off: "2027-04-03", is_current: true, ours: true, source: "registry" }];
  const legs = keptLegs({ kept, registry, edits, vessels: V, visits: [], trainers: [] });
  assert.deepEqual(legs.map((l) => [l.ship, l.on, l.off, l.offSource, !!l.byFile]), [["Freedom", "2026-08-08", "2026-12-06", "file", true]],
    "the 8 Aug contract ends the day before TDG's 7 Dec embark, never on Rita's old 25 Mar");
  // the Score Card reads one contract, 8 Aug to 3 Apr: no phantom contract beside the running one
  const C = scoreContracts(legs.concat(registry), "SC-S");
  assert.deepEqual(C.map((c) => [c.on, c.off, c.current]), [["2026-08-08", "2027-04-03", true]]);
  // a typed date BEFORE the next embark stands (Paqueo, above), and so does one ON the day of a same-day transfer
  const sameDay = keptLegs({ kept, registry: [{ ...registry[0], on: "2027-03-25" }], edits: edits.slice(0, 1), vessels: V });
  assert.deepEqual(sameDay.map((l) => [l.off, l.offSource]), [["2027-03-25", "rita"]]);
});
