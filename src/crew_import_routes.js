// Crew import ROUTES — thin glue over the tested pure modules (crewimport, crew_review,
// crew_apply). Serves the review UI and the /stage + /apply endpoints. All decision logic
// lives in the pure modules; this file only talks to D1 (env.DB) and shapes HTTP.
//
// NOT YET WIRED into worker.js. Registration is a surgical edit (see docs/CREW_IMPORT_WIRING.md)
// and the /apply path must be validated on the STAGING Worker + staging D1 first (CLAUDE.md §4).
//
// Safety at this layer (defense in depth, on top of crew_apply's own guarantees):
//   - column names for UPDATE are whitelisted (CREW_WRITABLE) — vessel_observed is NOT in it,
//     so a ship value can never be written even if a bad plan slipped through. The ONE ship write
//     (plan.shipTakes, an explicit per-row "Take TDG", 2026-09-15) has its own fixed statement below.
//   - idempotent by import_run.file_hash (re-dropping the same file is a no-op).

import { mapRows, diffCrew, storableStatus } from "./crewimport.js";
import { buildReview, OVR_COL, unretireItems } from "./crew_review.js";
import { buildApplyPlan } from "./crew_apply.js";
import { CREW_IMPORT_HTML } from "./crew_import_ui.js";
import { htmlPage } from "./etag.js";
import { OVR_FIELDS } from "./override.js";
import { isMoneyUser } from "./policy.js";
import { reconcileShipFlags, boardShipsFromLegs, strictShipMatcher, AUTO_CLOSED } from "./crew_flags.js";
import { reconcileProjections, projectionSummary } from "./registry_sync.js";
import { daysBetween, ABSORB_DAYS } from "./counter_sync.js";
import { earmarkDiscrepancies, tdgEarmarksWithoutCard, earmarkSummary, loadEarmarkRecord, buildEarmarkNotice, earmarkSubject, renderEarmarkEmail, renderEarmarkText, TEMPLATE_ID as EARMARK_TEMPLATE } from "./earmark.js";
import { VESSEL_REF } from "./vessel_ref.js";

const SHIP_OF = strictShipMatcher(VESSEL_REF); // built once per isolate, not per request

// Rita's open projections (the yellow cards) come in through deps.openProjections — the worker's
// fetchOpenAssignments, the ONE yellow-card feed (ship_leg_source.js). This module never reads the
// schedule tables itself (status_consistency.test.js); without the dep (tests, tools) there are no
// projections to show in the review. The comparison here is for the REVIEW SCREEN and the apply
// sentence; the board derives the same verdict itself at read time from the snapshot written below.
const openProjections = (env, deps) => (deps && deps.openProjections ? deps.openProjections(env).catch(() => []) : Promise.resolve([]));
// What the file says per crew, carried from stage to apply inside the review (the groups only hold
// CHANGES, and a crew whose status is still "On board" has no change to show).
// name + status_raw (5 Oct 2026): the file's own words, so the board can list a row it cannot match to
// the roster by the name TDG gives it, and a status word the console cannot read.
const registryOf = (mapped) => mapped.map((m) => ({
  agency_id: m.agency_id, status: m.status || null, vessel_observed: m.vessel_observed || null,
  ship_crew_id: m.ship_crew_id || null, // the cruise-line id the file carries, to FILL a crew row without one (16 Oct 2026)
  name: [m.first_name, m.last_name].filter(Boolean).join(" ").trim() || null, status_raw: m.status_raw || null,
  embarked_at: m.embarked_at || null, debarked_at: m.debarked_at || null, // the schedule (7 Oct 2026)
}));
// THE FILE'S WORD PER CREW, kept (registry_snapshot, 5 Oct 2026). One row per crew the file carried:
// status + vessel exactly as the file said them, stamped with the run. The Keyman board derives each
// projection's verdict from this at READ time (registry_sync.registryFromStore + reconcileProjections)
// — not from a value written here — so the board reflects the last upload the moment it is applied,
// and a crew without a snapshot row yet falls back to crew.status + the open ship flag. This is NOT a
// ship allocation (D1): nothing here reaches crew.vessel_observed or the board's placement.
const SNAPSHOT_SQL =
  "INSERT INTO registry_snapshot (agency_id, status, vessel, run_at, import_run_id, name, raw_status, embarked_at, debarked_at) VALUES (?,?,?,?,?,?,?,?,?) " +
  "ON CONFLICT(agency_id) DO UPDATE SET status=excluded.status, vessel=excluded.vessel, run_at=excluded.run_at, import_run_id=excluded.import_run_id, name=excluded.name, raw_status=excluded.raw_status, embarked_at=excluded.embarked_at, debarked_at=excluded.debarked_at";
const snapshotStmt = (env, r, runAt, runId) =>
  env.DB.prepare(SNAPSHOT_SQL).bind(String(r.agency_id), r.status ?? null, r.vessel_observed ?? null, runAt, runId, r.name ?? null, r.status_raw ?? null, r.embarked_at ?? null, r.debarked_at ?? null);

// EVERY CONTRACT THE FILE HAS SHOWN, KEPT (registry_contract, bug hunt 16 Nov 2026). registry_snapshot holds ONE row per
// crew — the latest file's. The day TDG moves a crew's row on (Earmarked for the next ship with no dates, or a new embark),
// the contract that row described is gone from the console: its embark, its debark, the +1 on the completed count
// (Padilla, Quiming, Racho and Guazon lost theirs on the 10–15 Nov files; Paqueo's Reflection contract left the schedule
// when TDG embarked him on Radiance). This table is the RECORD: one row per crew and embark date, TDG's debark kept once a
// file gives it, the first and last file that carried it, and the file that stopped carrying it (closed_run_at).
// NOTHING READS IT YET: how a kept contract is drawn, dated and counted is Miguel's to decide (Brain rec3UjhXkYKvfz4N0).
// Written AFTER the import's own batch, on its own: a failure here never fails an Apply. A file with no embark dates
// says nothing about contracts and closes nothing.
export const REGISTRY_CONTRACT_DDL = "CREATE TABLE IF NOT EXISTS registry_contract (sc TEXT NOT NULL, embarked_at TEXT NOT NULL, vessel TEXT, debarked_at TEXT, name TEXT, first_run_at TEXT NOT NULL, last_run_at TEXT NOT NULL, closed_run_at TEXT, PRIMARY KEY (sc, embarked_at))";
// An empty record starts from the rows the console still holds (the latest file's); a record with rows is never re-seeded.
export const REGISTRY_CONTRACT_SEED_SQL = "INSERT OR IGNORE INTO registry_contract (sc, embarked_at, vessel, debarked_at, name, first_run_at, last_run_at, closed_run_at) " +
  "SELECT agency_id, substr(embarked_at,1,10), vessel, CASE WHEN debarked_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*' THEN substr(debarked_at,1,10) END, name, run_at, run_at, NULL FROM registry_snapshot " +
  "WHERE embarked_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*' AND run_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM registry_contract)";
const isoDay = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
export async function keepContracts(env, registry, runAt, held = []) {
  const rows = (registry || []).filter((r) => r && r.agency_id && isoDay(r.embarked_at));
  if (!rows.length) return { kept: 0, closed: 0 };
  const stmts = rows.map((r) => env.DB.prepare(
    "INSERT INTO registry_contract (sc, embarked_at, vessel, debarked_at, name, first_run_at, last_run_at, closed_run_at) VALUES (?,?,?,?,?,?,?,NULL) " +
    "ON CONFLICT(sc, embarked_at) DO UPDATE SET vessel=COALESCE(excluded.vessel, registry_contract.vessel), debarked_at=COALESCE(excluded.debarked_at, registry_contract.debarked_at), name=COALESCE(excluded.name, registry_contract.name), last_run_at=excluded.last_run_at, closed_run_at=NULL")
    // An EARMARKED row names the NEXT ship beside the last contract's dates (8 Dec 2026: Gayda, Earmarked Brilliance, still
    // carrying her Voyager contract's embark and debark — the kept contract was re-filed on Brilliance). Its ship is never
    // the contract's: the kept row keeps the hull it had.
    .bind(String(r.agency_id), isoDay(r.embarked_at), r.status === "Earmarked" ? null : (r.vessel_observed ?? null), isoDay(r.debarked_at), r.name ?? null, runAt, runAt));
  // a contract this file no longer carries: stamped once with the file that dropped it (never a date the console infers).
  // A crew the file still has On board THE SAME SHIP without a readable embark ("-", or a cell the parser refused) says nothing
  // about his contract: it stays open (16 Nov 2026 review: a blank embark closed a contract TDG still had On board). Earmarked
  // for the next ship, ashore or aboard another ship with no date: that contract is over. A collision's crew keeps his rows.
  // Earmarked for the very ship his contract runs on, undated, is his NEXT contract there (§11f, Purnama on Xcel), never the end
  // of this one (8 Dec 2026 review: it closed his row, and the board dropped his live leg).
  const undated = (registry || []).filter((r) => r && r.agency_id && !isoDay(r.embarked_at) && (r.status === "On board" || r.status === "Earmarked") && r.vessel_observed)
    .map((r) => ({ sc: String(r.agency_id), v: String(r.vessel_observed) }));
  stmts.push(env.DB.prepare("UPDATE registry_contract SET closed_run_at=? WHERE closed_run_at IS NULL AND last_run_at < ? AND sc NOT IN (SELECT value FROM json_each(?)) " +
    "AND NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.sc') = registry_contract.sc AND json_extract(j.value,'$.v') = registry_contract.vessel)")
    .bind(runAt, runAt, JSON.stringify((held || []).map(String)), JSON.stringify(undated)));
  const res = await env.DB.batch(stmts);
  const last = res && res[res.length - 1];
  return { kept: rows.length, closed: Number((last && last.meta && last.meta.changes) || 0) };
}

// The file's word per crew, from the parsed rows: the LAST row of a repeated agency id stands, and a row
// the file keyed on the cruise-line id (D7 rekeyed) is carried under the crew's real agency id.
// TWO FILE ROWS FOR ONE CREW ARE A COLLISION (§11b): neither reaches the crew row, and neither is TDG's word — the snapshot,
// the verdicts and the kept contracts skip both, and the crew keeps the word of the file before (16 Nov 2026 review: the
// agency-id row reached registry_snapshot and set the card through crewStatus step 0, the cruise-line-id row was kept
// under its bare number as a crew the roster lacks). heldOf lists the crew whose old rows stay.
function stagedRegistry(mapped, diff) {
  const realId = {}; for (const rk of (diff.rekeyed || [])) realId[String(rk.incoming_id)] = String(rk.agency_id);
  const clash = new Set(); for (const c of (diff.collisions || [])) for (const i of (c.incoming_ids || [])) clash.add(String(i));
  return registryOf(mapped).filter((r) => !clash.has(String(r.agency_id))).map(r => (realId[r.agency_id] ? { ...r, agency_id: realId[r.agency_id] } : r));
}
const heldOf = (diff) => [...new Set((diff.collisions || []).flatMap((c) => [c.agency_id, ...(c.incoming_ids || [])]).filter(Boolean).map(String))];

// THE SAME FILE, DROPPED AGAIN, FILLS THE BOARD'S COPY (Miguel, 5 Oct 2026: "I dont think so u are
// reading well the tdg file"). The console kept no copy of a registry file until #134; the 5 Oct 18:54
// upload ran before it, so the board rebuilt ships from change flags. Re-dropping that file used to be a
// no-op (already_processed). Now, when it is the LATEST run and the board holds no copy of it, its rows
// are kept as that run's snapshot — nothing else: no crew row, flag or status is touched (they were
// applied the first time). An older file never overwrites a newer word. Returns the rows kept.
async function keepCopyOfAppliedFile(env, deps, mapped, file_hash, seen) {
  if (!deps || !deps.ensureRegistrySnapshot || !file_hash) return 0;
  // The stage route is open to every login and the hash is the browser's word (6 Oct 2026 review): the
  // snapshot is TDG's word to every screen, so only a money user may fill it, and only with a file that
  // reads the same number of crew as the run it claims to be.
  if (!deps.canKeepCopy) return 0;
  await deps.ensureRegistrySnapshot(env);
  const [run, latest] = await Promise.all([
    env.DB.prepare("SELECT id, run_at, rows_seen FROM import_run WHERE file_hash=?").bind(file_hash).first(),
    env.DB.prepare("SELECT id FROM import_run ORDER BY run_at DESC LIMIT 1").first(),
  ]);
  if (!run || !latest || run.id !== latest.id) return 0;
  // rows_seen is every row the page read (a dateless trailer included); the same number is compared, not the rows that carry
  // an agency id — that mismatch kept the 7 Oct 2026 file's copy from ever being filled on a re-drop (16 Oct 2026).
  if (run.rows_seen != null && Number(run.rows_seen) !== Number(seen == null ? mapped.length : seen)) return 0;
  const held = await env.DB.prepare("SELECT COUNT(*) AS n FROM registry_snapshot WHERE import_run_id=?").bind(run.id).first();
  if (held && Number(held.n) > 0) return 0;
  const { existingByAgency } = await loadContext(env, null);
  const diff0 = diffCrew(mapped, existingByAgency);
  const registry = stagedRegistry(mapped, diff0).filter(r => r && r.agency_id);
  const held0 = heldOf(diff0);
  if (!registry.length) return 0;
  const stmts = registry.map(r => snapshotStmt(env, r, run.run_at, run.id));
  stmts.push(env.DB.prepare("DELETE FROM registry_snapshot WHERE import_run_id IS NOT ? AND agency_id NOT IN (SELECT value FROM json_each(?))").bind(run.id, JSON.stringify(held0)));
  await env.DB.batch(stmts);
  return registry.length;
}

// Fields this route is allowed to UPDATE on crew. vessel_observed deliberately absent (D1).
export const CREW_WRITABLE = new Set([
  "first_name", "middle_name", "last_name", "status", "rank_observed",
  "dob", "province", "phone", "email", "gender", "pp_no",
  "med_exp", "sirb_exp", "pp_exp", "sch_exp", "usv_exp",
  "emergency_name", "emergency_relation", "emergency_phone", // 13 Oct 2026, once TDG's file carries the column
]);

// crew_override columns an ACCEPTED override conflict may set to NULL — only fields that exist on
// both sides (never vessel_observed: it is not writable, so it is never accepted either).
export const OVR_CLEARABLE = new Set(OVR_FIELDS.filter(f => CREW_WRITABLE.has(f) || Object.values(OVR_COL).includes(f)));

// Columns written when INSERTing a brand-new crew member (agency_code has a DB default).
const INSERT_COLS = ["id", "agency_id", "ship_crew_id", "first_name", "middle_name", "last_name", "status",
  "rank_observed", "vessel_observed", "dob", "province", "phone", "email", "gender", "pp_no",
  "med_exp", "sirb_exp", "pp_exp", "sch_exp", "usv_exp", "emergency_name", "emergency_relation", "emergency_phone", "created_at", "updated_at"];

const J = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const str = (v) => (v == null ? null : String(v));

// GET /api/crew/import — the review UI (session-gated by the caller).
export function crewImportPage() {
  return htmlPage(CREW_IMPORT_HTML); // revalidated, 304 when unchanged (16 Sep 2026, Starlink)
}

async function loadContext(env, deps) {
  // The projection feed reads assignment.deployed_at (5 Oct 2026), a column the memoized guard adds;
  // a dry run on a fresh isolate must not be the first reader of a column nobody has created yet.
  if (deps && deps.ensureRegistrySnapshot) await deps.ensureRegistrySnapshot(env);
  // One wave (§12): the roster, the manual overrides and Rita's open projections travel together.
  // The tagged (Retired) rows travel WHOLE (6 Oct 2026): the file reconciles their manual fields like any
  // other row (crew_review.reconcilableOverrideFields) — only the status kept with the tag is exempt.
  const [ex, ov, projections, rt] = await Promise.all([
    env.DB.prepare("SELECT * FROM crew").all(),
    env.DB.prepare("SELECT * FROM crew_override WHERE COALESCE(retired,0)=0").all(),
    openProjections(env, deps),
    env.DB.prepare("SELECT * FROM crew_override WHERE COALESCE(retired,0)=1").all(), // tagged Retired
  ]);
  const existingByAgency = Object.fromEntries((ex.results || []).map(r => [r.agency_id, r]));
  const overrideByAgency = Object.fromEntries((ov.results || []).concat((rt && rt.results) || []).map(r => [r.agency_id, r]));
  const retiredByAgency = Object.fromEntries(((rt && rt.results) || []).map(r => [r.agency_id, r]));
  return { existingByAgency, overrideByAgency, retiredByAgency, projections: projections || [] };
}

// POST /api/crew/import/stage — body { rows, file_hash, filename }. WRITES NOTHING — except the board's
// copy of a file that was already applied, when it is dropped again (keepCopyOfAppliedFile).
export async function apiCrewImportStage(request, env, deps) {
  const body = await request.json();
  const rows = body.rows || [];
  const file_hash = body.file_hash || null;
  const { mapped: mappedAll, invalidCount, unparsed } = mapRows(rows);
  // The same agency id twice in one file (5 Oct 2026 review): two INSERTs for a new crew failed the
  // whole batch (UNIQUE), and for an existing crew the first row's values were silently ignored. The
  // LAST row stands (what the review already compared against) and the repeat is reported (§6).
  const lastRow = {}, duplicateIds = [];
  for (const m of mappedAll) { if (m.agency_id in lastRow) duplicateIds.push(m.agency_id); lastRow[m.agency_id] = m; }
  const mapped = Object.values(lastRow);
  if (file_hash) {
    // WHEN and BY WHOM (27 Oct 2026): Rita re-dropped the very file she had applied two days before and read "already
    // imported" as a failed upload; the answer now names the import so the page can say the console already holds it.
    const dup = await env.DB.prepare("SELECT run_at, run_by FROM import_run WHERE file_hash=? ORDER BY run_at DESC LIMIT 1").bind(file_hash).first();
    if (dup) {
      const kept = await keepCopyOfAppliedFile(env, deps, mapped, file_hash, rows.length);
      const when = { imported_at: dup.run_at || null, imported_by: dup.run_by || null };
      return J(kept ? { ok: false, error: "already_processed", snapshot_saved: kept, ...when } : { ok: false, error: "already_processed", ...when });
    }
  }
  const incomingByAgency = Object.fromEntries(mapped.map(m => [m.agency_id, m]));
  const { existingByAgency, overrideByAgency, retiredByAgency, projections } = await loadContext(env, deps);
  const diff = diffCrew(mapped, existingByAgency);
  const review = buildReview(diff, existingByAgency, incomingByAgency, overrideByAgency);
  // THE BOARD AGAINST THE FILE (Miguel, 5 Oct 2026). Every open projection is compared with what the
  // registry says about that crew — shown here, written on Apply. The file's per-crew word travels
  // inside the review so Apply compares against what Rita reviewed, not a second reading. A row the
  // file keyed on the cruise-line id (D7 rekeyed) is carried under the crew's REAL agency id, so the
  // snapshot, the verdict and the flag closures all find them.
  const today = new Date().toISOString().slice(0, 10);
  const registry = stagedRegistry(mapped, diff);
  // THE CRUISE-LINE ID (16 Oct 2026): the file's SHIP CREW ID stays on the row only where Apply will FILL a crew row that has
  // none (bound IS NULL there); a new crew's INSERT carries it itself; a roster row whose id DIFFERS is listed (§6: flag,
  // never pick) and nothing is written for it.
  const kmMismatch = [];
  for (const r of registry) {
    if (!r.ship_crew_id) continue;
    const ex = existingByAgency[r.agency_id];
    if (ex && ex.ship_crew_id && String(ex.ship_crew_id) !== String(r.ship_crew_id)) kmMismatch.push({ agency_id: r.agency_id, roster: String(ex.ship_crew_id), file: String(r.ship_crew_id) });
    if (!ex || ex.ship_crew_id) r.ship_crew_id = null;
  }
  const proj = reconcileProjections({ projections, registry, today, shipOf: SHIP_OF });
  review.projections = proj.items;
  review.projection_counts = proj.counts;
  // THE EARMARK LOOP (Miguel, 7 Oct 2026, earmark.js): what the file disagrees with on Rita's earmarks, row
  // by row for a Keep / Accept decision; deployed earmarks the file still lacks; TDG earmarks with no card.
  // previous (8 Oct 2026): the LAST file's word per crew, read before this file replaces it — a crew it had On
  // board another ship whom this file no longer has aboard has signed off, and their earmark is ready for TDG.
  const [prevRows, shipRows] = await Promise.all([
    env.DB.prepare("SELECT agency_id, status, raw_status, vessel, embarked_at, debarked_at FROM registry_snapshot").all().then((r) => (r && r.results) || []).catch(() => []),
    env.DB.prepare("SELECT name FROM vessel ORDER BY name").all().then((r) => (r && r.results) || []).catch(() => []),
  ]);
  const em = earmarkDiscrepancies({ projections, registry, today, shipOf: SHIP_OF, previous: prevRows });
  review.early_moves = earlyMoves(registry, prevRows, today, SHIP_OF);
  review.earmarks = em.items;
  review.ships = shipRows.map((r) => r.name).filter(Boolean); // the Edit choice's ship list (the names a move accepts)
  // A TDG earmark Rita REJECTED from the board (earmark_dismiss, worker.js) is not re-created while the file
  // that showed it stands; a LATER file still carrying it lists it again (Joy did not correct TDG).
  const dismissed = deps && deps.dismissed ? await deps.dismissed(env).catch(() => []) : [];
  review.tdg_earmarks = tdgEarmarksWithoutCard({ projections, registry, shipOf: SHIP_OF, exclude: em.items.filter((i) => i.kind === "other_person" && i.file && i.file.other).map((i) => i.file.other.sc + "|" + String(i.ship).trim().toLowerCase()).concat(dismissed || []) });
  review.registry = registry;
  review.registry_held = heldOf(diff);   // a collision's crew: their previous snapshot row and contracts stay
  review.schedule = scheduleCheck(registry, prevRows);
  review.km_mismatch = kmMismatch;
  review.groups.unretire = unretireItems(registry, retiredByAgency);
  review.counts.unretire = review.groups.unretire.length;
  review.duplicate_ids = [...new Set(duplicateIds)];
  // unparsed: non-empty date cells no reading could make a real date (kept as-is on the roster;
  // before 2026-09-05 they vanished silently because null means "blank in source").
  return J({ ok: true, file_hash, filename: body.filename || null, rows_seen: rows.length, invalidCount, unparsed, review });
}

// THE FILE DATES THE BOARD (§10d): sign-on = the file's EMBARKEDDATE. A file in which no crew On board carries one, while
// the file on the board did, empties every seat's dates when applied — the board, the sign-off emails, the staff-house pass
// and the welcome all read them (night watch, 29 Oct 2026: the 28 Oct 12:10 UTC upload, 108 rows, 50 On board, not one
// embark date; the 27 Oct file had them: 28 seats lost their dates, 2 fell back to the Counter's, 2 left the board). Said
// on the review before Apply, never a block: whether to apply stays Rita's.
export function scheduleCheck(registry, previous) {
  const onboard = (registry || []).filter((r) => r && r.status === "On board");
  const dated = onboard.filter((r) => r.embarked_at).length;
  const keptDated = (previous || []).filter((r) => r && r.status === "On board" && r.embarked_at).length;
  return { onboard: onboard.length, dated, kept_dated: keptDated, lost: onboard.length > 0 && dated === 0 && keptDated > 0 };
}

// A FILE THAT MOVES A CREW BEFORE THEY LEAVE THEIR SHIP (night watch, 12 Nov 2026). TDG's file of 10 Nov 2026 had Bernard
// Paqueo "On board MV RADIANCE OF THE SEAS, embarked 2026-11-14" while the kept file had him On board Reflection (embarked
// 17 Jul, Rita's sign-off 13 Nov). The file keeps one row per crew, so applying it took his Reflection contract off the one
// schedule: Reflection read nobody aboard, and HON cancelled the Reflection handover count (Paqueo to Darryl Ramos, 13 Nov).
// The review said only "Current ship Reflection → Radiance, Take TDG". Listed here, before Apply, with what it does. Pure:
// a row On board a hull with an embark still ahead of today, for a crew the kept file has On board ANOTHER hull and not
// debarked. Warn, never block: Apply stays Rita's.
export function earlyMoves(registry, previous, today, shipOf) {
  const iso = (v) => { const s = String(v == null ? "" : v).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null; };
  const t = iso(today);
  const prev = {};
  for (const p of (previous || [])) if (p && p.agency_id) prev[String(p.agency_id)] = p;
  const out = [];
  for (const r of (registry || [])) {
    if (!r || r.status !== "On board") continue;
    const on = iso(r.embarked_at), to = shipOf(r.vessel_observed);
    if (!t || !on || on <= t || !to) continue;
    const p = prev[String(r.agency_id)];
    if (!p || (p.status || "") !== "On board") continue;
    const from = shipOf(p.vessel), off = iso(p.debarked_at);
    if (!from || from === to || (off && off <= t)) continue;
    out.push({ agency_id: r.agency_id, name: r.name || null, from, to, embark: on });
  }
  return out;
}

// Rita's edit of one earmark in the review: { ship, sign_on, sign_off }, blanks falling back to the card. ISO
// dates only, the sign-off on or after the sign-on; the ship is checked by the move path itself.
export function editOf(e, it) {
  const iso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "").trim()) ? String(v).trim() : null);
  const x = e && typeof e === "object" ? e : null;
  if (!x) return { ok: false, error: "no_edit" };
  const ship = String(x.ship || "").trim() || (it && it.ship) || null;
  const sign_on = x.sign_on ? iso(x.sign_on) : ((it && it.sign_on) || null);
  const sign_off = x.sign_off ? iso(x.sign_off) : ((it && it.sign_off) || null);
  if (!ship) return { ok: false, error: "ship_required" };
  if (x.sign_on && !sign_on) return { ok: false, error: "bad_sign_on" };
  if (x.sign_off && !sign_off) return { ok: false, error: "bad_sign_off" };
  if (!sign_on) return { ok: false, error: "sign_on_required" };
  if (sign_off && sign_off < sign_on) return { ok: false, error: "sign_off_before_sign_on" };
  return { ok: true, ship, sign_on, sign_off };
}

// POST /api/crew/import/apply — body { review, decisions, file_hash, filename, rows_seen, run_by }.
// Executes the plan as one D1 batch (transaction). Idempotent by file_hash.
// deps.boardLegs(env) = the ONE live schedule (worker.js boardLegs, CLAUDE.md §11) — used to close
// ship flags the board already satisfies. Without it (tests, tools) no flag auto-closes on that rule.
export async function apiCrewImportApply(request, env, deps) {
  const body = await request.json();
  const file_hash = body.file_hash || null;
  if (file_hash) {
    const dup = await env.DB.prepare("SELECT 1 AS x FROM import_run WHERE file_hash=?").bind(file_hash).first();
    if (dup) return J({ ok: false, error: "already_processed" }, 409);
  }
  const run_at = new Date().toISOString();
  const run_by = (deps && deps.runBy) || body.run_by || "unknown"; // the session signs the run (16 Oct 2026); the body only for tests
  const plan = buildApplyPlan(body.review, body.decisions || {}, {
    file_hash, filename: body.filename || null, rows_seen: body.rows_seen ?? null, run_by, run_at,
  });

  // Ship flags: dedupe against what is already open, close what the board already satisfies or a
  // newer file supersedes (crew_flags.js). One read of the open flags + the live board, together.
  // The import itself never depends on the board: if the live read fails, the apply still runs and
  // only the "board already matches" rule is off for this run (reported as board_unavailable).
  const today = run_at.slice(0, 10);
  // registry_snapshot must exist before its upserts join the batch (one D1 transaction: a missing
  // table would fail the whole import). Memoized once per isolate by the caller (worker.js
  // ensureRegistrySnapshot); absent in tests and tools.
  if (deps && deps.ensureRegistrySnapshot) await deps.ensureRegistrySnapshot(env);
  const [openRes, legs, projections] = await Promise.all([
    env.DB.prepare("SELECT id, agency_id, field, new_value FROM sync_conflict WHERE field IN ('vessel_observed','presence') AND resolved=0").all(),
    deps && deps.boardLegs ? deps.boardLegs(env).catch(() => null) : Promise.resolve(null),
    openProjections(env, deps),
  ]);
  const board_unavailable = !!(deps && deps.boardLegs) && legs == null;
  // Rita's projections against the file (registry_sync.js), for the response; the file's word per crew
  // is the one staged (review.registry), kept below as the snapshot.
  const registry = Array.isArray(body.review && body.review.registry) ? body.review.registry : [];
  // Crew whose vessel in this file AGREES with the registry: the file names a vessel and the plan raised
  // no ship flag for them. Their older open flags close (crew_flags `agree`). A blank vessel in the file
  // says nothing and closes nothing.
  const flaggedNow = new Set(plan.conflicts.filter(c => c.field === "vessel_observed").map(c => c.agency_id));
  const agree = new Set(registry.filter(r => r && r.agency_id && r.vessel_observed && !flaggedNow.has(r.agency_id)).map(r => String(r.agency_id)));
  const present = new Set(registry.filter(r => r && r.agency_id).map(r => String(r.agency_id)));
  const flags = reconcileShipFlags({ open: openRes.results || [], incoming: plan.conflicts, boardShip: boardShipsFromLegs(legs || [], today, SHIP_OF), shipOf: SHIP_OF, agree, present });
  const openInserted = flags.insert.filter(c => c.resolved === 0).length;
  const proj = reconcileProjections({ projections: projections || [], registry, today, shipOf: SHIP_OF });

  const importRunId = crypto.randomUUID();
  const stmts = [];
  stmts.push(env.DB.prepare(
    "INSERT INTO import_run (id,file_hash,filename,rows_seen,rows_upserted,conflicts,run_by,run_at) VALUES (?,?,?,?,?,?,?,?)")
    .bind(importRunId, file_hash, plan.importRun.filename, plan.importRun.rows_seen,
      plan.importRun.rows_upserted, openInserted, run_by, run_at));
  for (const c of flags.close) {
    stmts.push(env.DB.prepare("UPDATE sync_conflict SET resolved=? WHERE id=? AND resolved=0").bind(AUTO_CLOSED, c.id));
  }

  for (const u of plan.crewUpdates) {
    if (!CREW_WRITABLE.has(u.field)) continue; // hard whitelist — no vessel_observed, no injection
    // crew.status takes only its four column words (storableStatus): a Reserved / Not for Rehire row failed the whole batch.
    const v = u.field === "status" ? storableStatus(u.value) : u.value;
    if (u.field === "status" && !v) continue;
    stmts.push(env.DB.prepare(`UPDATE crew SET ${u.field}=?, updated_at=? WHERE agency_id=?`)
      .bind(v ?? null, run_at, u.agency_id));
  }
  // D3 accepted: the manual value is superseded by the ratified TDG value. Clear ONLY that field
  // (the rest of the override row — retired flag, notes, other fields — stays), else the override
  // keeps winning at read time and the accept is a no-op on the card. The clear is bound to the
  // value Rita reviewed (`IS ?`): if someone changed the card between stage and apply, that newer
  // manual value is left alone and reported as skipped, never wiped unseen.
  const clears = (plan.overrideClears || []).filter(o => OVR_CLEARABLE.has(o.field));
  const clearIdx = [];
  for (const o of clears) {
    clearIdx.push(stmts.length);
    stmts.push(env.DB.prepare(`UPDATE crew_override SET ${o.field}=NULL, updated_at=? WHERE agency_id=? AND ${o.field} IS ?`)
      .bind(run_at, o.agency_id, o.expect ?? null));
  }
  // D1 amendment (2026-09-15): an explicit per-row "Take TDG" adopts the file's ship into the registry.
  // Fixed statement, no column interpolation, fed ONLY by plan.shipTakes (which only the ship_flag tier
  // with decision "take" can populate). The manual override ship is cleared with it — else the override
  // keeps winning at read time and the take never reaches the card (the same lesson as D3).
  // A Retired tag the file contradicts (TDG has them On board / Earmarked): the tag and the manual status kept
  // with it come off — bound to "still tagged", so a tag someone cleared since the review is left alone.
  for (const u of plan.unretire || []) {
    stmts.push(env.DB.prepare("UPDATE crew_override SET retired=0, status=NULL, updated_at=? WHERE agency_id=? AND COALESCE(retired,0)=1")
      .bind(run_at, u.agency_id));
  }
  for (const t of plan.shipTakes || []) {
    stmts.push(env.DB.prepare("UPDATE crew SET vessel_observed=?, updated_at=? WHERE agency_id=?")
      .bind(t.value ?? null, run_at, t.agency_id));
    stmts.push(env.DB.prepare("UPDATE crew_override SET vessel_observed=NULL, updated_at=? WHERE agency_id=? AND vessel_observed IS NOT NULL")
      .bind(run_at, t.agency_id));
  }
  for (const n of plan.newCrew) {
    const vals = INSERT_COLS.map(c =>
      c === "id" ? crypto.randomUUID()
        : c === "created_at" || c === "updated_at" ? run_at
          : c === "status" ? (storableStatus(n.status) || "On Vacation")
          : (n[c] ?? null));
    stmts.push(env.DB.prepare(
      `INSERT INTO crew (${INSERT_COLS.join(",")}) VALUES (${INSERT_COLS.map(() => "?").join(",")})`).bind(...vals));
  }
  for (const c of flags.insert) {
    stmts.push(env.DB.prepare(
      "INSERT INTO sync_conflict (id,import_run_id,agency_id,field,old_value,new_value,resolved,created_at) VALUES (?,?,?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), importRunId, c.agency_id, c.field, str(c.old_value), str(c.new_value), c.resolved, run_at));
  }
  // THE LOOP CLOSES FROM THE REGISTRY TOO (Miguel, 5 Oct 2026). The file's row per crew is kept, and the
  // board derives each projection's verdict from it at read time: one the file confirms aboard turns
  // green by itself; one it contradicts is flagged ON THE CARD; nothing is removed (§6: flag, never
  // silently fix). crew, Counter and override rows are untouched, and the Counter still absorbs the
  // card when it finally carries the leg.
  let kept = 0;
  for (const r of registry) {
    if (!r || !r.agency_id) continue;
    stmts.push(snapshotStmt(env, r, run_at, importRunId));
    kept++;
    // THE CRUISE-LINE ID REACHES THE CREW ROW (16 Oct 2026): the import read it off the file and dropped it, so the two TDG
    // contract files kept bridging by name (§6). Only a row WITHOUT one is filled (the stage left the id on exactly those rows).
    if (r.ship_crew_id) stmts.push(env.DB.prepare("UPDATE crew SET ship_crew_id=?, updated_at=? WHERE agency_id=? AND (ship_crew_id IS NULL OR ship_crew_id='')").bind(String(r.ship_crew_id), run_at, String(r.agency_id)));
  }
  // A crew the latest file does NOT carry has no word in it: their old snapshot row goes, so the board
  // never shows a previous file's verdict as current (silence is not a verdict). Only when this body
  // actually carried the file's rows — an empty list (an old cached page) must not wipe the table.
  const held = Array.isArray(body.review && body.review.registry_held) ? body.review.registry_held.map(String) : [];
  if (kept) stmts.push(env.DB.prepare("DELETE FROM registry_snapshot WHERE import_run_id IS NOT ? AND agency_id NOT IN (SELECT value FROM json_each(?))").bind(importRunId, JSON.stringify(held)));

  const results = await env.DB.batch(stmts);
  // the contracts this file shows, kept on their own after the import is in (registry_contract; never fails the Apply)
  let contracts_kept = null;
  if (kept && deps && deps.ensureRegistrySnapshot) {
    try { contracts_kept = await keepContracts(env, registry, run_at, held); } catch (e) { contracts_kept = { error: String((e && e.message) || e).slice(0, 160) }; }
  }
  // THE FILE ABSORBS THE CARD (Miguel, 7 Oct 2026: "when Rita uploads a new TDG file matching that seafarer,
  // take the file's row and eliminate the green template"). A card the file CONFIRMS aboard — same crew, On
  // board the same hull — whose sign-on sits within ABSORB_DAYS of the file's embark has done its job: the file's row is
  // the seat now. A file row WITHOUT an embark absorbs nothing (8 Dec 2026 review: the 6 Dec 10:11 file had Padilla, Xcel,
  // and Macay, Adventure, On board with EMBARKEDDATE "-"; their dated cards were deleted and both seats lost every date —
  // the card is the only date the console has until TDG's file carries one). A sign-off Rita CONFIRMED on the card is kept
  // for that contract first (contract_edit under the embark date: "that date stands until she changes it");
  // a card whose dates the file disagrees with by more than the window is left for Rita (reported confirmed,
  // not absorbed). Nothing else about the card is copied — the file is the record. After the batch: a card
  // removal that fails leaves the import applied and is reported, never the other way round.
  const absorbed = [];
  if (deps && deps.absorbCard) {
    const fileBy = {}; for (const r of registry) if (r && r.agency_id) fileBy[String(r.agency_id)] = r;
    for (const it of proj.items) {
      if (it.verdict !== "confirmed") continue;
      const a = (projections || []).find((x) => x && x.id === it.id); if (!a) continue;
      const w = fileBy[String(it.sc)] || {};
      const gap = w.embarked_at && it.sign_on ? daysBetween(w.embarked_at, it.sign_on) : null;
      if (gap == null || Math.abs(gap) > ABSORB_DAYS) continue;
      let kept = null;
      if (a.off_date_conf && a.planned_sign_off && deps.recordSignoff) {
        kept = await deps.recordSignoff(env, { sc: it.sc, on_key: w.embarked_at || it.sign_on, sign_off: a.planned_sign_off, embark: a.on_port_seed || null, disembark: a.off_port_seed || null }).catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
      }
      const r = await deps.absorbCard(env, it.id).catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
      absorbed.push({ id: it.id, sc: it.sc, crew_name: it.crew_name || null, ship: it.ship, sign_on: it.sign_on, embarked_at: w.embarked_at || null, ok: !!(r && r.ok), error: r && r.ok ? null : (r && r.error) || "failed", sign_off_kept: !!(kept && kept.ok) });
    }
  }
  // THE EARMARK LOOP (Miguel, 7 Oct 2026). Each discrepancy row Rita saw gets her decision: ACCEPT (default,
  // "follow the TDG file always") — a different hull moves her card there with her dates, Inactive / not
  // aboard removes it, a far embark absorbs it (the file's row is the seat); KEEP — the console stands and
  // Joy gets one email per seafarer, Rita in copy, with everything CIMS holds, so TDG is corrected and the
  // next export agrees. Only rows the stage itself listed are honoured (the body can never name a card).
  // A TDG earmark with no card becomes a console card (sign-on = the hull's current printer's projected
  // sign-off, + 7 months). Every outcome is reported as what happened; a failure never undoes the import.
  const dec = body.decisions || {};
  const earmarks = { accepted: [], kept: [], edited: [], emails: [], cards: [], told: [], held: 0 };
  const staged = Array.isArray(body.review && body.review.earmarks) ? body.review.earmarks : [];
  const liveIds = new Set((projections || []).map((x) => x && x.id).filter(Boolean));
  const fail = (e) => ({ ok: false, error: String((e && e.message) || e) });
  // ONE email, however the row was decided: the notice to Joy (mode kept / add), Rita in copy.
  const notify = async (it, mode) => {
    if (!(deps && deps.sendMail && deps.recipient)) return { ok: false, error: "no_mailer" };
    const to = deps.recipient(env);
    if (!to) return { ok: false, error: "no_recipient" };
    try {
      const record = await loadEarmarkRecord(env, it.id);
      const notice = buildEarmarkNotice({ record, item: it, today, mode });
      const toName = (env && env.TG_NOTIFY_NAME) || "Joy";
      const res = await deps.sendMail(env, { templateId: EARMARK_TEMPLATE, to: [to], cc: deps.cc ? deps.cc(env) : [], subject: earmarkSubject(notice),
        html: renderEarmarkEmail(notice, { toName, sender: run_by }), text: renderEarmarkText(notice, { toName }), critical: true });
      if (res && res.ok !== false) { earmarks.emails.push({ id: it.id, sc: it.sc, to, subject: earmarkSubject(notice) }); return { ok: true }; }
      return { ok: false, error: (res && res.error) || "mailer refused" };
    } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  };
  for (const it of staged) {
    if (!it || !it.id || !liveIds.has(it.id)) continue;          // the card went since the review
    // NOT IN TDG YET (the Deploy CTA, moved here, 7 Oct 2026): Tell Joy (email + the card is stamped told) /
    // Not yet (default: nothing) / Drop mine (the card goes).
    if (it.kind === "not_in_tdg") {
      // A crew who just signed off another ship (signed_off) is told by default (Miguel, 8 Oct 2026: "when that
      // crew signs off, you will email Joy and CC Rita"); Rita can still pick Not yet or Drop in the review.
      const c = dec["earmark:" + it.id] || (it.signed_off && !it.told_at ? "tell" : null);
      if (c === "tell") {
        const r = await notify(it, it.signed_off ? "signed_off" : "add");
        let stamped = null;
        if (r.ok && deps.markTold) stamped = await deps.markTold(env, it.id).catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
        earmarks.told.push({ id: it.id, sc: it.sc, crew_name: it.crew_name || null, ship: it.ship, emailed: !!r.ok, error: r.ok ? null : r.error, stamped: !!(stamped && stamped.ok) });
      } else if (c === "drop" && deps && deps.absorbCard) {
        const r = await deps.absorbCard(env, it.id).catch(fail);
        earmarks.accepted.push({ id: it.id, sc: it.sc, crew_name: it.crew_name || null, ship: it.ship, kind: it.kind, action: "removed", ok: !!(r && r.ok), error: r && r.ok ? null : (r && r.error) || "failed" });
      } else earmarks.held++;
      continue;
    }
    const choice = dec["earmark:" + it.id] === "keep" ? "keep" : dec["earmark:" + it.id] === "edit" ? "edit" : "accept";
    // EDIT (Miguel, 8 Oct 2026: "either accept it, change it, or ..."): Rita corrects her earmark in the review —
    // ship, sign-on, projected sign-off — the card is saved through the move path (unknown_ship / already_projected
    // checks), then Joy gets the corrected earmark. An edit that does not validate changes nothing.
    if (choice === "edit") {
      const ed = editOf(body.edits && body.edits["earmark:" + it.id], it);
      let r = ed.ok ? null : ed;
      if (!r) r = deps && deps.moveCard ? await deps.moveCard(env, { id: it.id, vessel_name: ed.ship, sign_on: ed.sign_on, planned_sign_off: ed.sign_off }).catch(fail) : { ok: false, error: "no_dep" };
      const done = !!(r && r.ok);
      const mail = done ? await notify({ ...it, ship: ed.ship, sign_on: ed.sign_on, sign_off: ed.sign_off }, "edited") : null;
      earmarks.edited.push({ id: it.id, sc: it.sc, crew_name: it.crew_name || null, ship: ed.ship || it.ship, sign_on: ed.sign_on || null, sign_off: ed.sign_off || null, kind: it.kind,
        ok: done, error: done ? null : (r && r.error) || "failed", emailed: !!(mail && mail.ok), mail_error: mail && !mail.ok ? mail.error : null });
      continue;
    }
    if (choice === "accept") {
      let r = { ok: false, error: "no_dep" }, action = null;
      if (it.kind === "hull" && it.file && it.file.ship && deps && deps.moveCard) { action = "moved to " + it.file.ship; r = await deps.moveCard(env, { id: it.id, vessel_name: it.file.ship }).catch(fail); }
      else if (it.kind === "other_person" && it.file && it.file.other && deps && deps.absorbCard && deps.createCard) {
        // TDG's person takes the earmark: Rita's card goes, the file's seafarer gets the card (same hull, default dates).
        action = "replaced by " + (it.file.other.name || it.file.other.sc);
        r = await deps.absorbCard(env, it.id).catch(fail);
        const c = r && r.ok ? await deps.createCard(env, { agencyId: it.file.other.sc, ship: it.ship, today }).catch(fail) : null;
        earmarks.cards.push({ sc: it.file.other.sc, ship: it.ship, name: it.file.other.name || null, ok: !!(c && c.ok), id: (c && c.id) || null, sign_on: (c && c.sign_on) || null, error: c && c.ok ? null : (c && c.error) || (r && r.ok ? "failed" : "not created: the card could not be removed") });
      }
      else if ((it.kind === "inactive" || it.kind === "not_aboard" || it.kind === "embark_date") && deps && deps.absorbCard) {
        action = it.kind === "embark_date" ? "absorbed by the file's row" : "removed";
        // the file's row becomes the seat: a sign-off Rita CONFIRMED on the card is kept first as hers for that contract, as
        // the ABSORB_DAYS route does (16 Nov 2026 review: this route dropped it)
        if (it.kind === "embark_date" && deps.recordSignoff) {
          const a = (projections || []).find((x) => x && x.id === it.id);
          const w = (registry || []).find((x) => x && String(x.agency_id) === String(it.sc)) || {};
          if (a && a.off_date_conf && a.planned_sign_off && w.embarked_at) {
            const kept = await deps.recordSignoff(env, { sc: it.sc, on_key: w.embarked_at, sign_off: a.planned_sign_off, embark: a.on_port_seed || null, disembark: a.off_port_seed || null }).catch(fail);
            if (kept && kept.ok) action += ", your confirmed sign-off kept";
          }
        }
        r = await deps.absorbCard(env, it.id).catch(fail);
      }
      earmarks.accepted.push({ id: it.id, sc: it.sc, crew_name: it.crew_name || null, ship: it.ship, kind: it.kind, action, ok: !!(r && r.ok), error: r && r.ok ? null : (r && r.error) || "failed" });
      continue;
    }
    const r = await notify(it, "kept");
    earmarks.kept.push({ id: it.id, sc: it.sc, crew_name: it.crew_name || null, ship: it.ship, kind: it.kind, emailed: !!r.ok, error: r.ok ? null : r.error });
  }
  for (const t of (Array.isArray(body.review && body.review.tdg_earmarks) ? body.review.tdg_earmarks : [])) {
    if (!t || !t.sc || !t.ship || !(deps && deps.createCard)) continue;
    if (dec["tdgmark:" + t.sc] === "skip") continue;
    const r = await deps.createCard(env, { agencyId: t.sc, ship: t.ship, today }).catch(fail);
    earmarks.cards.push({ sc: t.sc, ship: t.ship, name: t.name || null, ok: !!(r && r.ok), id: (r && r.id) || null, sign_on: (r && r.sign_on) || null, error: r && r.ok ? null : (r && r.error) || "failed" });
  }
  // A clear that matched 0 rows means the manual value moved since the review; count it as skipped.
  let override_cleared = 0;
  for (const i of clearIdx) { const m = results && results[i] && results[i].meta; if (!m || m.changes == null || m.changes > 0) override_cleared++; }
  const res = {
    ok: true, import_run_id: importRunId,
    applied: plan.crewUpdates.length, added: plan.newCrew.length,
    override_cleared, override_skipped: clears.length - override_cleared,
    ship_taken: (plan.shipTakes || []).length, unretired: (plan.unretire || []).length,
    open_conflicts: openInserted, ship_flags: flags.counts, board_unavailable, droppedShipWrites: plan.droppedShipWrites,
    projections: { counts: proj.counts, items: proj.items.map(i => ({ id: i.id, sc: i.sc, crew_name: i.crew_name, ship: i.ship, verdict: i.verdict, file: i.file })) },
    cards_absorbed: absorbed,
    earmarks,
    contracts_kept,
  };
  res.summary = applySummary(res); // ONE sentence for both import screens (they used to each compose their own)
  return J(res);
}

// The post-apply sentence, worded once from the counters. Both import screens render it verbatim.
export function applySummary(r) {
  const n = (k, one, many) => k === 1 ? "1 " + one : k + " " + many;
  const parts = ["Applied " + n(r.applied, "change", "changes"), "added " + n(r.added, "crew", "crew"), n(r.open_conflicts, "flag", "flags") + " for the board"];
  const f = r.ship_flags || {};
  const closed = [];
  if (f.closed_board_matches) closed.push(n(f.closed_board_matches, "already matched the board", "already matched the board"));
  if (f.closed_superseded) closed.push(n(f.closed_superseded, "superseded by this file", "superseded by this file"));
  if (f.closed_dismissed) closed.push(n(f.closed_dismissed, "dismissed", "dismissed"));
  if (f.closed_taken) closed.push(n(f.closed_taken, "settled by taking the file's ship", "settled by taking the file's ship"));
  if (f.closed_file_agrees) closed.push(n(f.closed_file_agrees, "the file now agrees with the registry", "the file now agrees with the registry"));
  if (f.closed_reappeared) closed.push(n(f.closed_reappeared, "crew back in the file", "crew back in the file"));
  if (closed.length) parts.push("earlier flags closed: " + closed.join(", "));
  if (r.board_unavailable) parts.push("board unavailable this run (no flag closed on the board rule)");
  if (r.ship_taken) parts.push(n(r.ship_taken, "ship taken from the file", "ships taken from the file") + " (registry updated)");
  if (r.unretired) parts.push(n(r.unretired, "Inactive tag", "Inactive tags") + " cleared (TDG has them active)");
  if (r.override_cleared) parts.push(n(r.override_cleared, "manual entry", "manual entries") + " replaced by the file" + (r.override_skipped ? " (" + n(r.override_skipped, "changed", "changed") + " since review, left alone)" : ""));
  const pj = r.projections && r.projections.counts ? projectionSummary(r.projections.counts) : "";
  if (pj) parts.push(pj);
  const ab = (r.cards_absorbed || []).filter((x) => x && x.ok).length;
  if (ab) parts.push(n(ab, "earmark absorbed by the file (the file's row is the seat now)", "earmarks absorbed by the file (the file's rows are the seats now)"));
  const em = r.earmarks || {};
  const es = earmarkSummary({ accepted: (em.accepted || []).filter((x) => x.ok).length, kept: (em.kept || []).length, emails: (em.kept || []).filter((x) => x.emailed).length, told: (em.told || []).filter((x) => x.emailed).length, held: em.held || 0, cards: (em.cards || []).filter((x) => x.ok).length, edited: (em.edited || []).filter((x) => x.ok).length });
  if (es) parts.push(es);
  // What did NOT happen is said too (8 Oct 2026): an edit the move path refused, an email that did not go.
  const who = (x) => (x.crew_name || x.sc) + " (" + (x.error || x.mail_error || "failed") + ")";
  const badEdit = (em.edited || []).filter((x) => !x.ok);
  if (badEdit.length) parts.push("not saved: " + badEdit.map(who).join(", "));
  const noMail = [].concat((em.edited || []).filter((x) => x.ok && !x.emailed), (em.kept || []).filter((x) => !x.emailed), (em.told || []).filter((x) => !x.emailed));
  if (noMail.length) parts.push("Joy NOT emailed for " + noMail.map(who).join(", "));
  // a TDG earmark on a hull whose printer has no dated sign-off gets no card by itself (8 Dec 2026): said, by name
  const noDate = (em.cards || []).filter((x) => !x.ok && x.error === "no_date_to_follow");
  if (noDate.length) parts.push("no card for " + noDate.map((x) => (x.name || x.sc) + " on " + x.ship).join(", ") + " (the ship's printer has no sign-off date to follow: place them on the board)");
  parts.push("logged to import history");
  return parts.join(" · ") + ".";
}

// Router — mirrors relief_api.handleRelief(request, url, env): returns a Response or null.
// worker.js delegates to this exactly like it does handleRelief (same session gate applies).
// /apply mutates crew AND (on an accepted D3) crew_override — MONEY_USERS only (Miguel + Rita).
// Any signed-in user may view the page and stage (stage writes nothing).
export async function handleCrewImport(request, url, env, session, deps) {
  const p = url.pathname;
  if (p === "/api/crew/import" && request.method === "GET") return crewImportPage();
  if (p === "/api/crew/import/stage" && request.method === "POST") return apiCrewImportStage(request, env, { ...(deps || {}), canKeepCopy: isMoneyUser(session && session.email) });
  if (p === "/api/crew/import/apply" && request.method === "POST") {
    if (!isMoneyUser(session && session.email)) return J({ ok: false, error: "money_users_only" }, 403);
    return apiCrewImportApply(request, env, { ...(deps || {}), runBy: session && session.email });
  }
  return null;
}
