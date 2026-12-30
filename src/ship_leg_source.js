// src/ship_leg_source.js
// The board's live schedule: current legs from the Contract Counter (counter_legs.js, since
// 2026-09-14; before that the frozen ship_leg snapshot of the 6 Jul Counter) merged with the crew
// aboard per the relief board (in-force `assignment` rows). This module returns rows in the EXACT
// SHIP_HISTORY shape, so the existing readers only swap their data source — no logic change.
//
// Flip is a DATA change (no redeploy): app_config key 'board_source' = 'ship_leg' | 'ship_history'.
// 'ship_leg' means "the live database read" (its historical name); 'ship_history' / missing = the
// frozen SHIP_HISTORY code constant, fail-safe.

import { fetchCounterLegs } from "./counter_legs.js";
import { ABSORB_DAYS, REDATE_DAYS } from "./counter_sync.js";
import { VESSEL_REF } from "./vessel_ref.js";
import { buildShipKeys, canonShipWith, normShip, AZAMARA_SHORT } from "./shipname.js";
import { normalizeStatus } from "./crewimport.js";

const BRAND_SHORT = {
  "Royal Caribbean": "Royal",
  Celebrity: "Celebrity",
  Azamara: "Azamara",
  NCL: "NCL",
};

// Which source the board should read. Reads app_config: a missing row is 'ship_history'. A FAILED read is null (8 Oct
// 2026): it used to read as 'ship_history' too, so one transient D1 error served the frozen July constant as the live
// board with no error shown — boardLegs now fails loud on null instead.
export async function boardSource(env) {
  try {
    const r = await shareInflight(env.DB, "board_source", () => env.DB.prepare(
      "SELECT value FROM app_config WHERE key='board_source'"
    ).first());
    return r && r.value ? r.value : "ship_history";
  } catch {
    return null;
  }
}

// Returns SHIP_HISTORY-shaped rows from the Contract Counter (counter_legs.COUNTER_LEG_SQL):
//   { ship, name, sc, ours, on, off, brand, is_current[, embark][, disembark], crew_id, source }
// off === null  => TBA sign-off (readers already treat null off as still-onboard).
//
// Until 2026-09-14 this read `ship_leg`, the frozen 6 Jul snapshot. Projected forward legs
// (leg_projection.js, source 'assignment:%', is_current=0) never enter: the Counter has none and
// the orphan arm admits keyman_roster rows only — a forward leg would otherwise win the schEnr
// date-enrichment race in rotationSections and rewrite a crew's displayed sign-on/off.
export async function legsFromCounter(env) {
  const results = await fetchCounterLegs(env);
  return (results || []).map((r) => {
    const o = {
      ship: r.ship_short,
      name: r.crew_name || null,
      sc: r.sc,
      ours: !!r.ours,
      on: r.on_date || null,
      off: r.off_date || null,
      brand: BRAND_SHORT[r.brand] || r.brand,
      is_current: !!r.is_current,
      crew_id: r.crew_id || null,
      source: r.source || "counter",
    };
    if (r.embark) o.embark = r.embark;
    if (r.disembark) o.disembark = r.disembark;
    return o;
  });
}
// Old name, same contract — kept so nothing that imported it breaks.
export const legsFromShipLeg = legsFromCounter;

// -----------------------------------------------------------------------------
// Crew currently ABOARD per the relief board (2026-09-04).
//
// ship_leg is a one-time keyman_roster snapshot; nothing writes a CURRENT leg to it any
// more. Every movement since has been recorded by the relief board in `assignment`, and
// leg_projection.js mirrors only the FUTURE ones (is_current=0): the day an assignment
// starts it is "not_future", its projected row is removed, and the crew vanishes from the
// board's current set. Verified read-only on prod 2026-09-04: 13 in-force assignments,
// 13 with no current ship_leg row, 0 overlap. Those 13 derived a wrong status, sat on the
// wrong ship (or in the pool) and were absent from /api/billing/month.
//
// Fixed at the READ layer, same precedence as roster_export.js (3 Sep): an in-force
// assignment (started, not signed off) counts as a current leg — but only for a crew who
// has no current ship_leg row; a current ship_leg still wins every field. One assignment
// per crew (latest sign_on). Nothing is written, is_current is untouched, the DR export and
// the ux_leg_current index are unchanged. Promotion into ship_leg remains Phase 2.
// -----------------------------------------------------------------------------

// The ONLY place the in-force set is read. Mirrors roster_export.ROSTER_SQL's assignment
// arm: started (sign_on <= today), not signed off, one per crew PER SHIP (Miguel, 14 Sep 2026:
// "one crew can be in 2 ships" — travellers and jumpers; a second ship is never collapsed away).
export async function fetchCurrentAssignments(env, today) {
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.sign_on, a.planned_sign_off, a.on_port_seed, a.off_port_seed, a.on_date_conf,
            COALESCE(v.name, a.vessel_name) AS ship, v.brand AS brand,
            c.id AS crew_id, c.agency_id AS sc, c.first_name, c.last_name,
            TRIM(COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'')) AS crew_name
       FROM assignment a
       JOIN contract k ON k.id = a.contract_id
       JOIN crew     c ON c.id = k.crew_id
       LEFT JOIN vessel v ON v.id = a.vessel_id
      WHERE a.actual_sign_off IS NULL
        AND a.sign_on <= ?1
        AND a.id = (SELECT a2.id
                      FROM assignment a2
                      JOIN contract k2 ON k2.id = a2.contract_id
                     WHERE k2.crew_id = c.id
                       AND a2.actual_sign_off IS NULL
                       AND a2.sign_on <= ?1
                       AND COALESCE(a2.vessel_id, a2.vessel_name) = COALESCE(a.vessel_id, a.vessel_name)
                     ORDER BY a2.sign_on DESC
                     LIMIT 1)
      ORDER BY ship, a.sign_on`
  ).bind(today).all();
  return results || [];
}

// Assignments that ENDED via the relief board (actual_sign_off set) within the trailing window.
// fetchCurrentAssignments drops a row the moment Rita records the sign-off, and leg_projection
// never writes it to ship_leg — so without this arm a contract that just ended leaves no trace in
// the schedule: the scoring queue's "signed off in the last N days" and the Score Card's default
// span (the contract just completed) could never see it (2026-09-05 review of #87).
export const ENDED_WINDOW_DAYS = 60;
export async function fetchRecentSignoffs(env, today, days = ENDED_WINDOW_DAYS) {
  const from = new Date(today + "T00:00:00Z"); from.setUTCDate(from.getUTCDate() - days);
  const since = from.toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.sign_on, a.actual_sign_off, a.on_port_seed, a.off_port_seed,
            COALESCE(v.name, a.vessel_name) AS ship, v.brand AS brand,
            c.id AS crew_id, c.agency_id AS sc,
            TRIM(COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'')) AS crew_name
       FROM assignment a
       JOIN contract k ON k.id = a.contract_id
       JOIN crew     c ON c.id = k.crew_id
       LEFT JOIN vessel v ON v.id = a.vessel_id
      WHERE a.actual_sign_off IS NOT NULL
        AND a.actual_sign_off >= ?1
        AND a.actual_sign_off <= ?2
      ORDER BY ship, a.actual_sign_off`
  ).bind(since, today).all();
  return results || [];
}

// PURE. Merge the current ship_leg rows (SHIP_HISTORY shape, from legsFromShipLeg) with the
// in-force assignment rows (raw, from fetchCurrentAssignments). A crew whose current ship_leg
// row still spans `today` (off null = TBA, or off >= today) is never duplicated. A current
// ship_leg row whose off_date has PASSED does not block: nothing ever flips is_current back to
// 0 (2026-09-05 review), so without this every snapshot crew would be "taken" forever and their
// next relief-board contract would never reach status, the board, or billing. An assignment on
// a ship the board has never seen is still included — a vessel is never invented, but a crew is
// never dropped either: brand is simply null and downstream readers derive brand from VESSEL_REF.
export function mergeBoardLegs(shipLegRows, assignmentRows, today, endedRows) {
  const legs = shipLegRows || [];
  // "Taken" is per crew PER SHIP (Miguel, 14 Sep 2026: one crew can be on two ships — a jumper
  // holds a current leg on one hull and a next one on another). A Counter leg only suppresses the
  // assignment that duplicates it: same crew, same ship, still spanning today.
  const shipKey = (s) => String(s == null ? "" : s).trim().toLowerCase();
  const taken = new Set();
  const brandByShip = {};
  for (const r of legs) {
    // a seat the FILE holds is taken while it is current — held or overdue past its sign-off included (16 Nov 2026 review: a
    // held seat stopped suppressing Rita's card for the same contract, so the statement and the Score Card read two)
    if (r.is_current && (r.source === "registry" || !today || !r.off || r.off >= today)) {
      if (r.sc) taken.add("sc:" + r.sc + "|" + shipKey(r.ship));
      if (r.crew_id) taken.add("id:" + r.crew_id + "|" + shipKey(r.ship));
    }
    if (r.ship && r.brand && !brandByShip[r.ship]) brandByShip[r.ship] = r.brand;
  }
  const bySc = new Map(); // one per crew per ship, latest sign_on wins (defensive; the SQL already picks one)
  for (const a of assignmentRows || []) {
    if (!a || !a.sc) continue;
    const sk = shipKey(a.ship);
    if (taken.has("sc:" + a.sc + "|" + sk) || (a.crew_id && taken.has("id:" + a.crew_id + "|" + sk))) continue;
    const key = a.sc + "|" + sk;
    const prev = bySc.get(key);
    if (prev && (prev.sign_on || "") >= (a.sign_on || "")) continue;
    bySc.set(key, a);
  }
  const out = legs.slice();
  for (const a of bySc.values()) {
    const ship = a.ship == null ? "" : String(a.ship).trim();
    if (!ship) continue; // no vessel at all -> nothing to place; the registry still carries them
    const o = {
      ship,
      name: a.crew_name || null,
      sc: a.sc,
      ours: true,
      on: a.sign_on || null,
      off: a.planned_sign_off || null, // null => TBA sign-off, exactly like a ship_leg row
      brand: (a.brand && (BRAND_SHORT[a.brand] || a.brand)) || brandByShip[ship] || null,
      is_current: true,
      crew_id: a.crew_id || null,
      source: "assignment",
      assignment_id: a.id || null,   // which projection placed them here: the card acts on this
      onConfirmed: a.on_date_conf == null ? null : !!a.on_date_conf,   // Rita ticked the card's ON date (the welcome reads it)
    };
    if (a.on_port_seed) o.embark = a.on_port_seed;   // honest nulls: no homeport guess here
    if (a.off_port_seed) o.disembark = a.off_port_seed;
    if (a.visit) o.visit = true;                      // a trainer's trip only Rita's card holds (markAssignmentVisits)
    out.push(o);
  }
  // Ended assignments -> NON-current history legs (off = the actual sign-off). Skipped when a leg already records
  // that same crew's contract: the same sign-on (the snapshot has it), or — on the same hull — a sign-on within
  // ABSORB_DAYS (16 Oct 2026: TDG books the real port day, the card the nearest turnaround, so an exact-date match
  // alone drew two "Contract completed" rows for one contract).
  const sameContract = (a, ship) => legs.some((r) => r.sc === a.sc && r.on && (r.on === a.sign_on || (shipKey(r.ship) === shipKey(ship) && (() => { const g = daysApart(r.on, a.sign_on); return g != null && Math.abs(g) <= ABSORB_DAYS; })())));
  for (const a of endedRows || []) {
    if (!a || !a.sc || !a.actual_sign_off || !a.sign_on) continue;
    const ship = a.ship == null ? "" : String(a.ship).trim();
    if (!ship || sameContract(a, ship)) continue;
    const o = {
      ship, name: a.crew_name || null, sc: a.sc, ours: true,
      on: a.sign_on, off: a.actual_sign_off,
      brand: (a.brand && (BRAND_SHORT[a.brand] || a.brand)) || brandByShip[ship] || null,
      is_current: false, crew_id: a.crew_id || null, source: "assignment:ended",
    };
    if (a.on_port_seed) o.embark = a.on_port_seed;
    if (a.off_port_seed) o.disembark = a.off_port_seed;
    out.push(o);
  }
  return out;
}

// A recorded actual sign-off, keyed "sc|sign_on" to match a leg's sc + on-date. Rita records a
// sign-off in the Keyman board (contract_edit.sign_off) / keyman act_off, but nothing ever closes
// the matching July ship_leg snapshot row — is_current is never flipped back to 0 — so the crew
// keeps holding their card and stays billed as current (rotationSections/apiBillingMonth bill a
// current crew through today). We read these and fold them in at the READ layer, the same
// precedence already used for in-force and ended assignments (3-5 Sep).
//
// THE EDIT BELONGS TO A CONTRACT, NOT A POSITION (5 Oct 2026 review): the join is by `on_key` (the leg's
// sign-on) and falls back to `seq` only for an edit written before on_key existed — the same ladder as
// counter_sync.editFor. Joining by seq alone would hand Rita's recorded sign-off to a 2023 contract the
// moment a multi-block Counter renumbers the rows (every live edit sits on seq 1 today).
// THE NEWER WRITE WINS (Miguel, 14 Sep 2026): a recorded sign-off closes the leg only when the edit is
// newer than the Counter row (an unstamped row — every row today — is older than anything); a Counter
// that arrived after the edit reopens the leg, exactly as the upload's dry-run promised ("overrides").
// k.act_off is TDG's own actual sign-off and always counts.
// THE SAME CONTRACT WITHIN ABSORB_DAYS (16 Nov 2026): the contract modal files Rita's sign-off under the FILE's embark,
// which can sit a few days from the Counter's sign-on for the same contract (legsFromRegistry's editFor already allows
// that). Joined to the day, her date never reached the Counter leg — the one left once TDG moves the crew's row on.
export async function fetchRecordedSignoffs(env) {
  const { results } = await env.DB.prepare(
    `SELECT k.sc, k.sign_on,
            CASE WHEN k.act_off IS NOT NULL THEN k.act_off
                 WHEN e.sign_off IS NOT NULL AND (k.imported_at IS NULL OR (e.updated_at IS NOT NULL AND e.updated_at > k.imported_at)) THEN e.sign_off
                 END AS recorded_off,
            CASE WHEN k.act_off IS NOT NULL THEN 'tdg' ELSE 'rita' END AS recorded_src,
            CASE WHEN k.act_off IS NULL THEN e.updated_at END AS recorded_at
       FROM keyman_contract3 k
       LEFT JOIN contract_edit e ON e.sc = k.sc
                                 AND ((e.on_key IS NOT NULL AND abs(julianday(substr(e.on_key,1,10)) - julianday(substr(k.sign_on,1,10))) <= ${ABSORB_DAYS})
                                      OR (e.on_key IS NULL AND e.seq = k.seq))
      WHERE k.act_off IS NOT NULL OR e.sign_off IS NOT NULL`
  ).all();
  // WHOSE DATE IT IS rides beside the date (night watch, 15 Nov 2026): TDG's act_off is "tdg", Rita's typed sign-off is
  // "rita" — the words a file-dated contract already carries (legsFromRegistry). Kept off the map's own keys (non-enumerable)
  // so the date stays the value every reader and test compares.
  const m = {}, src = {};
  for (const r of results || []) if (r.recorded_off) {
    const k = (r.sc || "") + "|" + (r.sign_on || "");
    m[k] = r.recorded_off;
    src[k] = { offSource: r.recorded_src || "rita", offAt: r.recorded_at ? String(r.recorded_at).slice(0, 10) : null };
  }
  Object.defineProperty(m, "sources", { value: src, enumerable: false });
  return m;
}

// PURE. The rule for one leg: a recorded sign-off sets the real off-date; if it has passed, the crew
// has left, so the leg is no longer current (drops the card, stops billing as current). A future
// recorded date keeps the leg current (aboard until then). No recorded date -> unchanged.
export function legWithRecordedSignoff(offDate, isCurrent, recordedOff, today) {
  if (!recordedOff) return { off: offDate || null, is_current: !!isCurrent };
  return { off: recordedOff, is_current: (today && recordedOff < today) ? false : !!isCurrent };
}

// PURE. Fold recorded sign-offs into the shaped snapshot legs (match on sc + on-date = sign_on).
export function applyRecordedSignoffs(legs, recMap, today) {
  if (!recMap) return legs || [];
  return (legs || []).map((r) => {
    const rec = recMap[(r.sc || "") + "|" + (r.on || "")];
    if (!rec) return r;
    const eff = legWithRecordedSignoff(r.off, r.is_current, rec, today);
    // A Counter contract closed by Rita's confirmed date read as a sign-off of no one's: the survey (tdg / rita / card only)
    // never asked Guazon (Liberty, off 5 Nov 2026) once TDG's next file earmarked him elsewhere with no dates.
    const why = recMap.sources && recMap.sources[(r.sc || "") + "|" + (r.on || "")];
    return { ...r, off: eff.off, is_current: eff.is_current, ...(why && !r.offSource ? { offSource: why.offSource, offAt: r.offAt || why.offAt } : {}) };
  });
}


// -----------------------------------------------------------------------------
// THE SCHEDULE IS THE ADVANCEDQUERY (Miguel, 7 Oct 2026). The weekly TDG registry file now carries
// EMBARKEDDATE and DEBARKEDDATE per seafarer (first file: 7 Oct 2026, 104 rows, every On board row
// dated). The console keeps the file (registry_snapshot) and reads the schedule from it:
//
//   sign-on   = the file's embark date, full stop. The Contract Counter (keyman_contract3) is HISTORY
//               only: it never seats, never dates a seat, never says overdue. A Counter contract the
//               file carries (same crew, same hull, sign-on within ABSORB_DAYS) is dropped in favour
//               of the file's dates; the rest of the Counter is served non-current.
//   sign-off  = the first of these the console knows, in this order:
//               tdg        TDG's own word: a DEBARKEDDATE on the row (final), or the Counter's actual
//                          sign-off for the same contract (final). The file's own cross-over — a SECOND
//                          crew the same file has On board the same hull with a later embark — is the
//                          sign-off DATE (source tdg, with the reliever), never the end (see "held"),
//                          UNLESS Rita typed a sign-off for this contract: hers wins over the cross-over
//                          (Miguel, 17 Oct 2026), the file's second crew still named as the reliever.
//               rita/card  whichever is NEWER: the sign-off Rita typed for this contract
//                          (contract_edit, keyed on the embark date), or Rita's yellow card for a
//                          RELIEVER on the same hull (its sign-on is the outgoing crew's sign-off —
//                          "the cross-over"). Her later action wins; the card is ignored once a file
//                          dated after its sign-on fails to have the reliever aboard.
//               projected  embark + CONTRACT_MONTHS (7; Azamara 5) — "TDG does not say the sign-off
//                          until very late", so every active seafarer gets a 7-month projection.
//   the swap  = when the reliever's sign-on (file or card) has PASSED, the outgoing contract ends on
//               that day (non-current → "Contract completed" underneath) and the reliever holds the
//               seat: from the file row if the file has them, else from the card (drawn green,
//               awaiting the next file, which absorbs the card when it carries them).
//   overdue   = a PROJECTED sign-off that has passed is still current (the seat is held, drawn red);
//               a tdg / rita / card sign-off that has passed ended the contract — UNLESS:
//   held      = "we follow what TDG has in the software" (Miguel, 8 Oct 2026, on Belhida / Reyes /
//               Villacortes: their relievers aboard since 2 and 7 Oct, TDG still listing them On board).
//               While the latest file — dated ON or AFTER that sign-off — still has the crew On board this
//               hull with no DEBARKEDDATE, the contract stays CURRENT: drawn red past its sign-off
//               (`heldByFile`), status On board. Only TDG ends it: a debark date, the Counter's actual
//               sign-off, or a file that no longer has them On board. A sign-off the file could not see
//               yet (after its date) still swaps as before.
//   ended     = a row On Vacation / Inactive / Reserved with embark + debark is the LAST contract,
//               non-current, dated by TDG (the Score Card's default span, the scoring queue's
//               "signed off recently").
// Pure (legsFromRegistry, foldCounterHistory); the reads join the board's one wave (CLAUDE.md §12).
// -----------------------------------------------------------------------------
import { snapToTurnaround, turnaroundsByShip } from "./turnaround.js";
import { fetchTurnarounds } from "./port_days.js";
import { shareInflight } from "./inflight.js";
import { visitMap, isVisit, trainerSet } from "./visits.js";
import { assignRelievers } from "./reliever.js";
export const CONTRACT_MONTHS = 7;
export const AZAMARA_CONTRACT_MONTHS = 5;
const SHIP_KEYS = buildShipKeys(VESSEL_REF);
const dayOf = (s) => (/^\d{4}-\d{2}-\d{2}/.test(String(s || "")) ? String(s).slice(0, 10) : null);
const addDaysIso = (d, n) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const shipKey = (s) => normShip(canonShipWith(s, SHIP_KEYS) || s || "");
function daysApart(a, b) {
  const x = dayOf(a), y = dayOf(b);
  if (!x || !y) return null;
  return Math.round((Date.parse(y + "T00:00:00Z") - Date.parse(x + "T00:00:00Z")) / 86400000);
}
// Calendar months clamped to the month's last day (8 Oct 2026): Jul 31 + 7 is Feb 28, not Mar 3.
function plusMonths(d, n) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ""));
  if (!m) return null;
  const t = new Date(Date.UTC(+m[1], +m[2] - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(+m[3], last));
  return t.toISOString().slice(0, 10);
}

// The kept file, one row per crew, with the roster's name and id beside it.
export async function fetchRegistryRows(env) {
  const { results } = await env.DB.prepare(
    `SELECT s.agency_id AS sc, s.status, s.raw_status, s.vessel, s.embarked_at, s.debarked_at, s.run_at,
            c.id AS crew_id, c.first_name, c.last_name,
            TRIM(COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'')) AS crew_name
       FROM registry_snapshot s
       LEFT JOIN crew c ON c.agency_id = s.agency_id`
  ).all();
  return results || [];
}
// Every Counter contract's key, so a legacy edit (no on_key) and TDG's own actual sign-off can be
// matched to the file's contract by sign-on.
export async function fetchCounterKeys(env) {
  const { results } = await env.DB.prepare(
    "SELECT sc, seq, sign_on, act_off FROM keyman_contract3 WHERE sign_on IS NOT NULL"
  ).all();
  return results || [];
}
export async function fetchContractEdits(env) {
  const { results } = await env.DB.prepare(
    "SELECT sc, seq, on_key, sign_on, sign_off, embark, disembark, eccr, air, hotel, on_conf, off_conf, updated_at FROM contract_edit"
  ).all();
  return results || [];
}
// Rita's per-trip marks (17 Oct 2026, visits.js): kind 'visit' | 'contract'. An older database without the table or the
// column reads as none (a trainer's trips are then visits by the tag alone).
export async function fetchContractVisits(env) {
  const r = await env.DB.prepare("SELECT sc, on_key, kind FROM contract_visit").all().catch(() => ({ results: [] }));
  return (r && r.results) || [];
}
// The crew tagged as trainers (crew_trainer, Rita's tag in Edit crew; 17 Oct 2026).
export async function fetchTrainers(env) {
  const r = await env.DB.prepare("SELECT sc FROM crew_trainer").all().catch(() => ({ results: [] }));
  return (r && r.results) || [];
}
export async function fetchVesselBrands(env) {
  const { results } = await env.DB.prepare("SELECT name, brand FROM vessel").all();
  return results || [];
}

// PURE. rows: fetchRegistryRows · edits: fetchContractEdits · counter: fetchCounterKeys · open: the open
// assignments (fetchOpenAssignments, with created_at/updated_at) · vessels: [{name, brand}] · today ·
// visits: fetchContractVisits (Rita's per-trip marks) · trainers: fetchTrainers (the trainer tag) — visits.js.
// PURE. The latest TDG file's word per crew, as legsFromRegistry reads it: the status, the hull's key and the file's date.
export function fileWordBy(rows) {
  const by = {};
  for (const r of (rows || [])) {
    if (!r || !r.sc) continue;
    const status = r.status || normalizeStatus(r.raw_status) || null;
    const ship = r.vessel ? (canonShipWith(r.vessel, SHIP_KEYS) || String(r.vessel).trim()) : null;
    by[r.sc] = { status, key: ship ? normShip(ship) : null, at: dayOf(r.run_at) };
  }
  return by;
}
// PURE. The in-force cards the latest TDG file does not contradict (§11 "THE BOARD APPLIES THE FILE": a card the file
// contradicts — ashore / elsewhere — is off the board). The same rule the reliever cards obey in legsFromRegistry: a file
// dated AFTER the card's sign-on that does not have the crew On board (or Earmarked) that hull says the plan did not happen.
// A file dated on the sign-on day says nothing yet; a crew the file does not carry keeps the card.
export function dropContradictedCards(asg, rows, today) {
  const by = fileWordBy(rows);
  return (asg || []).filter((a) => {
    if (!a || !a.sc || !a.ship || !dayOf(a.sign_on)) return true;
    const w = by[a.sc];
    if (!w || !w.at || !(w.at > dayOf(a.sign_on))) return true;
    if (today && dayOf(a.sign_on) > today) return true;
    return (w.status === "On board" || w.status === "Earmarked") && w.key === shipKey(a.ship);
  });
}
// PURE. ONE PERSON, ONE SHIP. A card whose sign-on has come is "aboard, awaiting the TDG file" (§10d) — unless the console's
// own schedule says he is still under contract on ANOTHER hull past that day: the file has him On board there and that
// contract's sign-off — TDG's, the one Rita typed, or his reliever's card — is after the card's sign-on. Then the card is a
// plan that overlaps his running contract, never an embark. (9 Nov 2026, Joe Art Eresmas: On board Solstice per TDG, Rita's
// typed Solstice sign-off 15 Mar 2027, and a Norwegian Getaway card dated 9 Nov that was never moved — the console welcomed
// him aboard Getaway by email, and the Crew Hub, the audit site and HON's seat reader had him there until the next file.)
// A sign-off that is only PROJECTED says nothing (the console has no word on when he leaves), and a seat TDG still holds
// past its sign-off (heldByFile) has ended as far as Rita knows: neither blocks the card. legs = the schedule's legs.
export function cardOverlapsSeat(card, legs) {
  const sc = card && card.sc, on = card && dayOf(card.sign_on), k = card && card.ship ? shipKey(card.ship) : null;
  if (!sc || !on || !k) return null;
  for (const l of (legs || [])) {
    // the file's running contract, or — for a crew TDG has On board with no embark date — the Contract Counter's, with the
    // sign-off Rita typed or TDG gave (16 Nov 2026 review: Purnama's Counter-dated Xcel seat did not count)
    if (!l || l.sc !== sc || (l.source !== "registry" && l.source !== "counter") || !l.is_current || l.visit || l.heldByFile) continue;
    if (!l.ship || shipKey(l.ship) === k || !dayOf(l.off) || !(dayOf(l.off) > on)) continue;
    if (l.offSource !== "tdg" && l.offSource !== "rita" && l.offSource !== "card") continue;
    return { ship: l.ship, off: dayOf(l.off), offSource: l.offSource };
  }
  return null;
}
export function dropOverlappedCards(asg, legs) {
  return (asg || []).filter((a) => !cardOverlapsSeat(a, legs));
}
// PURE. A card of a trainer or of the shoreside team is a training visit unless Rita marked that trip a full contract
// (visits.js, §10i) — the same mark the file's row gets, so every reader of the schedule sees one rule.
export function markAssignmentVisits(asg, visits, trainers) {
  const vmap = visitMap(visits), tset = trainerSet(trainers);
  return (asg || []).map((a) => (a && a.sc && !a.visit && isVisit(vmap, a.sc, dayOf(a.sign_on), { agency_id: a.sc, first_name: a.first_name, last_name: a.last_name, trainer: tset.has(a.sc) }) ? { ...a, visit: true } : a));
}

// THE CONTRACTS THE FILE HAS SHOWN, READ BACK (Miguel, 16 Nov 2026: "Show and count them"). registry_contract keeps every
// contract an AdvancedQuery carried (crew_import_routes.keepContracts); a row the latest file no longer carries
// (closed_run_at) is a FINISHED contract the snapshot has forgotten — Paqueo's Reflection contract once TDG embarked him on
// Radiance. Each becomes a history leg of the ONE schedule (profile, statement, Score Card list, board history):
// sign-off = TDG's debark (tdg), else the sign-off Rita typed for it (rita, the edit keyed within ABSORB_DAYS of the embark),
// else the day of the file that stopped carrying it ("ended per TDG file", offSource file — never a date the console
// invents). A contract the current file still has (same crew, same hull, embark within ABSORB_DAYS) is the file's, not kept.
// Pure. kept = [{ sc, embarked_at, vessel, debarked_at, closed_run_at, name }].
export async function fetchKeptContracts(env) {
  try {
    // closed rows, and a row TDG gave a debark that the latest file still carries (8 Dec 2026 review: Gayda's file row is
    // Earmarked for her next ship beside her Voyager contract's dates, so the schedule drew that contract nowhere — her
    // statement and profile lost it). A row the file's own ended leg already draws (same hull, REDATE_DAYS) is skipped in keptLegs.
    const { results } = await env.DB.prepare("SELECT sc, embarked_at, vessel, debarked_at, closed_run_at, name FROM registry_contract WHERE closed_run_at IS NOT NULL OR debarked_at IS NOT NULL").all();
    return results || [];
  } catch (e) { return []; }   // the table is made by the import's guard; until then nothing is kept
}
// THE FILE'S LAST DATED WORD FOR A CONTRACT IT STILL CARRIES (night watch, 21 Dec 2026: Ida Purnama, Xcel). TDG's file of
// 14 Dec embarked him on Xcel on 9 Dec; the file of 20 Dec still has him On board Xcel but WITHOUT the embark date. A blank
// embark never closes a kept contract (keepContracts, 16 Nov 2026), yet nothing read the open row: the schedule had no running
// leg for him, and the board's "known completed" rule read the 28 Nov sign-off of his PREVIOUS Xcel contract as the end of the
// one TDG has him On board for — off the board, the audit site and HON's seat reader. An On board row with no readable embark
// takes the embark of the crew's open kept contract on the SAME hull (the newest): TDG's own word, never a date the console
// infers. A row with its own embark, a kept contract on another hull or one the record closed changes nothing.
export async function fetchOpenKept(env) {
  try {
    const { results } = await env.DB.prepare("SELECT sc, embarked_at, vessel FROM registry_contract WHERE closed_run_at IS NULL AND debarked_at IS NULL").all();
    return results || [];
  } catch (e) { return []; }   // the table is made by the import's guard; until then nothing is kept
}
export function datedFromKept(rows, openKept) {
  const vk = (v) => String(v || "").trim().toLowerCase();
  const by = {};
  for (const k of openKept || []) if (k && k.sc && dayOf(k.embarked_at) && vk(k.vessel)) (by[k.sc] = by[k.sc] || []).push(k);
  return (rows || []).map((r) => {
    if (!r || dayOf(r.embarked_at) || String(r.status || "").trim().toLowerCase() !== "on board" || !vk(r.vessel)) return r;
    const hit = (by[r.sc] || []).filter((k) => vk(k.vessel) === vk(r.vessel)).sort((a, b) => String(b.embarked_at).localeCompare(String(a.embarked_at)))[0];
    return hit ? { ...r, embarked_at: dayOf(hit.embarked_at) } : r;
  });
}
export function keptLegs({ kept, registry, edits, vessels, visits, trainers } = {}) {
  const vmap = visitMap(visits), tset = trainerSet(trainers);
  const brandOf = {};
  for (const v of (vessels || [])) if (v && v.name) brandOf[shipKey(v.name)] = BRAND_SHORT[v.brand] || v.brand || null;
  // RE-DATED BY MORE THAN A WEEK IS STILL ONE CONTRACT (8 Dec 2026 review): the window between kept rows, and between a kept
  // row and the current file's row on the same hull, is REDATE_DAYS — a 6 -> 16 Apr re-date left a phantom 6 Apr -> <file
  // date> contract that opened first on the Score Card and made the real one `already_scored`.
  const redated = (a, b) => { const g = daysApart(a, b); return g != null && Math.abs(g) <= REDATE_DAYS; };
  const near = (a, b) => { const g = daysApart(a, b); return g != null && Math.abs(g) <= ABSORB_DAYS; };   // Rita's edit for it
  // ONE CONTRACT TDG RE-DATED IS ONE CONTRACT, also between two kept rows (night watch, 6 Dec 2026): TDG moved Batadlan's
  // Voyager embark 14 -> 16 Apr between files, both rows were kept and later closed, and both were drawn — the survey asked
  // him twice. Of two rows for the same crew and hull with embarks within ABSORB_DAYS, the copy the later file carried stands
  // (closed later; a tie: the one with TDG's debark, then the later embark).
  // A copy the latest file still carries (no closed_run_at) is the NEWEST, never the oldest (bug hunt 14 Dec 2026: a stale
  // closed copy without a debark beat the open copy with TDG's debark — contract_count.rankOf already read open as "~").
  const rank = (k) => [String(k.closed_run_at || "~"), dayOf(k.debarked_at) ? 1 : 0, dayOf(k.embarked_at) || ""];
  const newer = (a, b) => { const x = rank(a), y = rank(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
  const all = (kept || []).filter((k) => k && k.sc && dayOf(k.embarked_at) && k.vessel);
  const superseded = (k) => all.some((o) => o !== k && o.sc === k.sc && shipKey(o.vessel) === shipKey(k.vessel)
    && redated(dayOf(o.embarked_at), dayOf(k.embarked_at)) && newer(o, k));
  const out = [];
  for (const k of (kept || [])) {
    const on = dayOf(k && k.embarked_at); if (!k || !k.sc || !on || !k.vessel) continue;
    if (superseded(k)) continue;
    const ship = canonShipWith(k.vessel, SHIP_KEYS) || String(k.vessel).trim();
    const key = shipKey(ship);
    // ...the file's own leg, under its ship or under the file's word for it (`fileShip`: home, the next planned ship, 14 Dec 2026)
    if ((registry || []).some((r) => r && r.sc === k.sc && (shipKey(r.ship) === key || (r.fileShip && shipKey(r.fileShip) === key)) && redated(r.on, on))) continue;
    let off = dayOf(k.debarked_at), offSource = "tdg", offAt = dayOf(k.closed_run_at);
    // the other copies of this contract TDG re-dated (same crew, same hull, REDATE_DAYS): never its next contract, and Rita's
    // typed sign-off may be filed under any of their embarks (bug hunt 14 Dec 2026)
    const copies = all.filter((o) => o !== k && o.sc === k.sc && shipKey(o.vessel) === shipKey(k.vessel) && redated(dayOf(o.embarked_at), on));
    const embarks = [on].concat(copies.map((o) => dayOf(o.embarked_at)));
    if (!off || off < on) {
      const gap = (x) => Math.min(...embarks.map((d) => Math.abs(daysApart(x.on_key, d))));
      const e = (edits || []).filter((x) => x && x.sc === k.sc && x.on_key && embarks.some((d) => near(x.on_key, d)) && dayOf(x.sign_off) && dayOf(x.sign_off) >= on)
        .sort((a, b) => gap(a) - gap(b))[0];
      if (e) { off = dayOf(e.sign_off); offSource = "rita"; offAt = String(e.updated_at || "").slice(0, 10) || null; }
      else { off = dayOf(k.closed_run_at); offSource = "file"; }
    }
    // "ENDED PER TDG FILE" NEVER RUNS INTO THE NEXT CONTRACT (8 Dec 2026 review): the file that drops a contract usually shows
    // the crew's next embark already (a transfer, or the next ship), so the drop date overlapped it — a transfer read as two
    // contracts and the Score Card scored the first leg alone. A sign-off only the file's date gives ends the day before the
    // crew's next embark on any hull, when that embark is earlier (TDG's own date, like the cross-over).
    // Rita's typed date neither (night watch, 30 Dec 2026, Sapungan, Freedom): typed for the old plan before TDG re-embarked
    // the crew, it ran beside the new contract; a typed date AFTER the next embark ends the day before it (one on that very
    // day, a same-day transfer, stands). TDG's own debark is never moved.
    if (offSource === "file" || offSource === "rita") {
      const nexts = [].concat((registry || []).filter((r) => r && r.sc === k.sc && !r.visit).map((r) => dayOf(r.on)), all.filter((o) => o !== k && o.sc === k.sc && !copies.includes(o)).map((o) => dayOf(o.embarked_at)))
        .filter((d) => d && d > on).sort();
      if (nexts[0] && (offSource === "file" ? nexts[0] <= off : nexts[0] < off)) {
        off = addDaysIso(nexts[0], -1);
        if (offSource === "rita") { offSource = "file"; offAt = dayOf(k.closed_run_at); }
      }
    }
    if (!off || off < on) continue;
    const leg = { ship, name: k.name || null, sc: k.sc, ours: true, on, off, is_current: false, offSource, offAt, source: "registry", kept: true,
      brand: brandOf[normShip(ship)] || (AZAMARA_SHORT.includes(normShip(ship)) ? "Azamara" : null) };
    if (offSource === "file") leg.byFile = true;
    if (isVisit(vmap, k.sc, on, { agency_id: k.sc, trainer: tset.has(k.sc) })) leg.visit = true;
    out.push(leg);
  }
  return out;
}

export function legsFromRegistry({ rows, edits, counter, open, vessels, today, turnarounds, visits, trainers } = {}) {
  const vmap = visitMap(visits), tset = trainerSet(trainers);
  const brandOf = {};
  for (const v of (vessels || [])) if (v && v.name) brandOf[shipKey(v.name)] = BRAND_SHORT[v.brand] || v.brand || null;
  const isAz = (k) => AZAMARA_SHORT.includes(k);
  // The fleet's turnaround days re-keyed the way legs are keyed (shipKey): turnaroundsByShip keys by the lower-cased
  // name WITH its spaces, so "Celebrity Compass" (key "celebritycompass") never found its days (13 Oct 2026 bug hunt).
  const taBy = {};
  for (const k in (turnarounds || {})) taBy[shipKey(k)] = turnarounds[k];
  // Rita's edits for a crew: by contract key (on_key), and by Counter position for rows older than on_key.
  const editsBy = {};
  for (const e of (edits || [])) if (e && e.sc) (editsBy[e.sc] = editsBy[e.sc] || []).push(e);
  const counterBy = {};
  for (const k of (counter || [])) if (k && k.sc) (counterBy[k.sc] = counterBy[k.sc] || []).push(k);
  const near = (a, b) => { const g = daysApart(a, b); return g != null && Math.abs(g) <= ABSORB_DAYS; };
  // The edit that belongs to THIS contract: keyed on its embark date (within the absorb window — TDG
  // books the real port day, the Counter the nearest turnaround), else a legacy seq-keyed edit whose
  // Counter position carries the same sign-on. Never an edit that KNOWS it belongs to another contract.
  const editFor = (sc, on) => {
    const list = editsBy[sc] || [];
    let best = null;
    for (const e of list) if (e.on_key && near(e.on_key, on) && (!best || Math.abs(daysApart(e.on_key, on)) < Math.abs(daysApart(best.on_key, on)))) best = e;
    if (best) return best;
    for (const k of (counterBy[sc] || [])) if (near(k.sign_on, on)) { const e = list.find((x) => !x.on_key && x.seq != null && Number(x.seq) === Number(k.seq)); if (e) return e; }
    return null;
  };
  const counterActOff = (sc, on) => { for (const k of (counterBy[sc] || [])) if (near(k.sign_on, on) && dayOf(k.act_off)) return dayOf(k.act_off); return null; };
  const fileBy = {};
  const current = [], ended = [];
  for (const r of (rows || [])) {
    if (!r || !r.sc) continue;
    const status = r.status || normalizeStatus(r.raw_status) || null;
    const ship = r.vessel ? (canonShipWith(r.vessel, SHIP_KEYS) || String(r.vessel).trim()) : null;
    const key = ship ? normShip(ship) : null;
    const on = dayOf(r.embarked_at), off = dayOf(r.debarked_at);
    fileBy[r.sc] = { status, key, at: dayOf(r.run_at) };
    if (!ship || !on) continue;
    const base = { ship, name: r.crew_name || null, sc: r.sc, ours: true, on, brand: brandOf[key] || (isAz(key) ? "Azamara" : null), crew_id: r.crew_id || null, source: "registry", fileAt: dayOf(r.run_at) };
    // A TRAINING VISIT (17 Oct 2026, visits.js): a trainer's trip unless Rita marked it a full contract, a trip Rita
    // marked a visit, or a trip of the shoreside team.
    if (isVisit(vmap, r.sc, on, { agency_id: r.sc, first_name: r.first_name, last_name: r.last_name, trainer: tset.has(r.sc) })) base.visit = true;
    if (status === "On board") current.push({ ...base, key, tdgOff: off && off >= on ? off : null });
    else if ((status === "On Vacation" || status === "Inactive" || status === "Reserved" || status === "Not for Rehire") && off && off >= on) ended.push({ ...base, off, is_current: false, offSource: "tdg", offAt: dayOf(r.run_at), ashore: true });
  }
  const out = [];
  for (const L of current) {
    const cand = [];
    // 1. TDG's word, final: the row's own debark, the Counter's actual sign-off, or the file's cross-over.
    if (L.tdgOff) cand.push({ off: L.tdgOff, source: "tdg", at: L.fileAt, final: true });
    const act = counterActOff(L.sc, L.on);
    if (!L.tdgOff && act && act >= L.on) cand.push({ off: act, source: "tdg", at: null, final: true });
    // 2. Rita: the sign-off she typed for this contract, or her reliever card on this hull — the newer wins.
    const e = editFor(L.sc, L.on);
    if (e && dayOf(e.sign_off) && dayOf(e.sign_off) >= L.on) cand.push({ off: dayOf(e.sign_off), source: "rita", at: String(e.updated_at || ""), conf: e.off_conf != null ? !!e.off_conf : false });
    const cards = [];
    for (const a of (open || [])) {
      if (!a || !a.sc || a.sc === L.sc || !a.ship || !dayOf(a.sign_on)) continue;
      if (shipKey(a.ship) !== L.key || dayOf(a.sign_on) <= L.on) continue;
      // A card whose sign-on has passed holds only while no later file contradicts it: a file dated AFTER the
      // sign-on that does not have the reliever On board this hull says the relief did not happen. A file dated ON
      // the sign-on day says nothing yet — the export runs in the morning, the reliever embarks that day (16 Oct 2026;
      // the same strict rule as earmark.js, seen = signOn < fileAt). TDG EARMARKING him for this very hull is not a
      // contradiction either (17 Oct 2026, Corpin on Grandeur: "turn green"): TDG has the plan, not the embark yet.
      const w = fileBy[a.sc];
      if (dayOf(a.sign_on) <= today && w && w.at && w.at > dayOf(a.sign_on) && !((w.status === "On board" || w.status === "Earmarked") && w.key === L.key)) continue;
      // A TRAINER'S (or the shoreside team's) CARD is a visit like his file row (27 Oct 2026 review; §10i): it never dates
      // the printer's sign-off and never names him the reliever — unless Rita marked that trip a full contract.
      if (isVisit(vmap, a.sc, dayOf(a.sign_on), { agency_id: a.sc, first_name: a.first_name, last_name: a.last_name, trainer: tset.has(a.sc) })) continue;
      cards.push({ on: dayOf(a.sign_on), at: String(a.updated_at || a.created_at || ""), id: a.id || null, sc: a.sc, name: a.crew_name || null });
    }
    const card = cards.reduce((b, c) => (!b || c.on < b.on ? c : b), null);
    if (card) cand.push({ off: card.on, source: "card", at: card.at });
    // A visit never dates the printer's sign-off (17 Oct 2026): the trainer embarking is not the relief. Nor is the
    // printer's own visit dated by anybody else's embark — a visit ends on its own word (TDG's debark, Rita's date).
    const next = L.visit ? null : current.filter((o) => o.sc !== L.sc && o.key === L.key && o.on > L.on && !o.visit).map((o) => o.on).sort()[0];
    // The cross-over dates the sign-off but is not final: the same file still lists this crew On board (held).
    const cross = next ? { off: next, source: "tdg", at: L.fileAt } : null;
    const typedOff = cand.find((c) => c.source === "rita");
    // Who relieves him is decided after every leg on the hull has its sign-off (assignRelievers, below).
    const rowCands = current.filter((o) => o.sc !== L.sc && o.key === L.key && !o.visit).map((o) => ({ sc: o.sc, on: o.on, row: o }));
    let pick = cand.find((c) => c.final) || null;
    if (pick) { const t = cand.filter((c) => c.final).sort((a, b) => (a.off < b.off ? -1 : 1)); pick = t[0]; }
    // RITA'S TYPED DATE OUTRANKS THE CROSS-OVER while TDG still lists the crew On board (Miguel, 17 Oct 2026, on Kevin Jugao,
    // Pursuit: the 16 Oct file has his relievers aboard, Rita typed 31 Oct, TDG still lists him On board — "Rita's typed
    // date"). The reliever is named by the one rule below; the held rule still applies once her date passes.
    if (!pick && cross) pick = typedOff || cross;
    if (!pick) {
      const rc = cand.filter((c) => c.source === "rita" || c.source === "card");
      if (rc.length === 1) pick = rc[0];
      else if (rc.length === 2) pick = rc[0].at === rc[1].at ? rc.find((c) => c.source === "rita") : (rc[0].at > rc[1].at ? rc[0] : rc[1]);
    }
    if (!pick) {
      // A PROJECTED sign-off lands on a turnaround day (8 Oct 2026, turnaround.js): the raw seven months, moved to
      // the nearest crew-change day of the ship's itinerary — a few days under or over. TDG's, Rita's and a card's
      // dates are never moved. No itinerary for the hull: the raw date stands.
      const raw = plusMonths(L.on, isAz(L.key) ? AZAMARA_CONTRACT_MONTHS : CONTRACT_MONTHS);
      const sn = snapToTurnaround(raw, taBy[L.key] || []);
      pick = { off: sn.date || raw, source: "projected", at: null, snapped: sn.snapped ? sn.delta : 0, port: sn.port };
    }
    const passed = pick.off < today;
    // HELD (8 Oct 2026): a sign-off that is not TDG's final word, passed, and the file dated on/after it still
    // has them On board this hull — the file wins, the contract stays current (red, past its sign-off).
    const held = passed && !pick.final && pick.source !== "projected" && !!L.fileAt && L.fileAt >= pick.off;
    const leg = { ship: L.ship, name: L.name, sc: L.sc, ours: true, on: L.on, off: pick.off, brand: L.brand, is_current: pick.source === "projected" || held ? true : !passed, crew_id: L.crew_id, source: "registry", offSource: pick.source, offAt: pick.at ? dayOf(pick.at) : null, fileAt: L.fileAt };
    if (held) leg.heldByFile = true;
    if (L.visit) leg.visit = true;
    if (pick.source === "projected" && pick.snapped) leg.offSnapped = pick.snapped;   // days moved to the turnaround
    if (pick.source === "projected" && pick.port) leg.disembark = pick.port;         // the turnaround port, unless Rita's edit names one (below)
    // The reliever's candidates ride on the leg (non-enumerable) until every leg on the hull has its sign-off.
    if (!L.visit) Object.defineProperty(leg, "_rel", { value: { key: L.key, az: isAz(L.key), cands: rowCands.concat(cards.map((c) => ({ sc: c.sc, on: c.on, card: c }))) } });
    if (pick.source === "rita" && pick.conf && !held) leg.offConfirmed = true;
    if (e) { if (e.embark) leg.embark = e.embark; if (e.disembark) leg.disembark = e.disembark; leg.edit = { eccr: !!e.eccr, air: !!e.air, hotel: !!e.hotel, onConfirmed: !!e.on_conf, seq: e.seq != null ? Number(e.seq) : null }; }
    out.push(leg);
  }
  // THE RELIEVER, ONE RULE (reliever.js, Miguel 17 Oct 2026: "Adopt it everywhere"): the first person to sign on the hull
  // after him, never a training visit, counted from RELIEF_WINDOW_DAYS before the earlier of his shown sign-off and his
  // projected one; one person relieves one seat. His OWN sign-on rides with the name: since Rita's typed date outranks the
  // cross-over the sign-off is no longer the reliever's embark (the held note printed "<reliever> embarked <typed date>").
  // It names; it never dates — the sign-off above is the file's, Rita's or the card's (§10d). Myrna Suarez (embarked
  // Enchantment 3 Oct) is not Valderrama's relief for 31 Jan; Karl Lanuza's card is.
  const byHull = {};
  for (const leg of out) if (leg._rel) (byHull[leg._rel.key] = byHull[leg._rel.key] || []).push(leg);
  for (const legsOn of Object.values(byHull)) {
    const hits = assignRelievers(legsOn.map((l) => ({ sc: l.sc, on: l.on, off: l.off, azamara: l._rel.az, cands: l._rel.cands })));
    legsOn.forEach((l, i) => {
      const h = hits[i]; if (!h) return;
      l.reliever = h.card ? { sc: h.card.sc, name: h.card.name || null, cardId: h.card.id || null, on: h.card.on || null }
        : { sc: h.row.sc, name: h.row.name || null, cardId: null, on: h.row.on || null };
    });
  }
  for (const E of ended) { const { key, ...leg } = E; out.push(leg); }
  return out;
}

// ONE START DATE, TWO SHIPS, ONE CONTRACT (Miguel, 14 Dec 2026: "One contract", on Rita's answers of the same day). TDG's file
// keeps ONE row per crew: the contract's embark (and debark), and in the vessel column the ship the crew is on NOW — or, once
// home, the NEXT ship planned for them. So a Contract Counter contract with the same sign-on (within ABSORB_DAYS) on ANOTHER
// ship is the same contract, and every statement counted its days twice:
//   - the file has them HOME (On Vacation / Reserved / Inactive / Not for Rehire, `ashore`): the file's ship is the next,
//     planned one; the contract sailed on the Counter's ship (Osorio: Freedom from 8 Dec 2025, the file says Legend — he did
//     not pass the medical for it; Calayag: Navigator from 2 Feb 2026, the file says Radiance — she resigned on vacation).
//     The leg takes the Counter's ship, keeps TDG's dates, and remembers the file's word (`fileShip`);
//   - the file has them ABOARD: a transfer inside the contract (Tuazon: Explorer from 6 Jun 2026, moved to Jewel). The leg
//     stays the file's, the Counter's ship rides on it as the contract's first ship (`transferFrom`).
// The Counter contract is dropped either way. Pure; the registry legs are copied, never changed in place.
export function sameStartOtherShip(registry, counterLegs) {
  const reg = (registry || []).map((r) => (r ? { ...r } : r));
  const C = counterLegs || [], used = new Set();
  const near = (a, b) => { const g = daysApart(a, b); return g != null && Math.abs(g) <= ABSORB_DAYS; };
  for (const r of reg) {
    if (!r || r.source !== "registry" || r.visit || !r.sc || !r.on || !r.ship) continue;
    const k = shipKey(r.ship);
    const i = C.findIndex((h, j) => h && !used.has(j) && h.sc === r.sc && h.ship && shipKey(h.ship) !== k && near(h.on, r.on)
      // a Counter contract the file also carries on its own hull is folded the usual way (foldCounterHistory)
      && !reg.some((o) => o && o !== r && o.sc === r.sc && shipKey(o.ship) === shipKey(h.ship) && near(o.on, h.on)));
    if (i < 0) continue;
    used.add(i);
    const h = C[i];
    if (r.ashore) { r.fileShip = r.ship; r.ship = h.ship; if (h.brand) r.brand = h.brand; }
    else r.transferFrom = h.ship;
  }
  return { registry: reg, counter: C.filter((_, j) => !used.has(j)) };
}

// PURE. The Counter is history once the file dates a crew: its legs go non-current, and a Counter
// contract the file itself carries (same crew, same hull, sign-on within ABSORB_DAYS of the embark) is
// dropped — the file's dates stand. A crew the file gives no dates for keeps their Counter legs as they
// were (the seat still comes from the file; this is the fallback for an older file without the columns).
export function foldCounterHistory(counterLegs, registryLegs) {
  const reg = {};
  for (const r of (registryLegs || [])) if (r && r.sc) (reg[r.sc] = reg[r.sc] || []).push(r);
  const out = [];
  for (const h of (counterLegs || [])) {
    const rs = h && h.sc ? reg[h.sc] : null;
    if (!rs || !rs.length) { out.push(h); continue; }
    const k = shipKey(h.ship);
    // THE SAME CONTRACT is the sign-on within ABSORB_DAYS of the embark — nothing wider (§10d, Miguel's rule). A Counter
    // contract further off that still overlaps the file's on the same hull is TDG's two files DISAGREEING: it is served
    // as history and the profile FLAGS it (crew_profile "counter_overlap"); the console never drops or re-dates it (§6,
    // §10b). 13 Oct 2026: an overlap rule here silently removed Quiming's Infinity Apr-Oct contract (255 -> 67 sea days).
    const dup = rs.some((r) => shipKey(r.ship) === k && (() => { const g = daysApart(r.on, h.on); return g != null && Math.abs(g) <= ABSORB_DAYS; })());
    if (dup) continue;
    out.push(h.is_current ? { ...h, is_current: false } : h);
  }
  return out;
}

// Board legs from the database — the file's schedule first (legsFromRegistry), the Counter folded in as
// history, then crew aboard per the relief board. All reads fire together (one wave, CLAUDE.md §12).
export async function boardLegsFromDb(env, today) {
  // Two requests computing the schedule at the same moment share ONE computation (inflight.js); each gets its own copy
  // of the array and of every leg, so a caller that annotates a leg never reaches the other (the turnarounds map,
  // read-only, rides on the copy as before).
  const shared = await shareInflight(env.DB, "boardLegs|" + today, () => boardLegsFromDbUncached(env, today));
  const out = shared.map((l) => ({ ...l }));
  Object.defineProperty(out, "turnarounds", { value: shared.turnarounds, enumerable: false });
  return out;
}
async function boardLegsFromDbUncached(env, today) {
  const [legs, asg, ended, recMap, fileRows, edits, counter, open, vessels, taRows, visits, trainers, kept, openKept] = await Promise.all([
    legsFromCounter(env), fetchCurrentAssignments(env, today), fetchRecentSignoffs(env, today), fetchRecordedSignoffs(env),
    fetchRegistryRows(env), fetchContractEdits(env), fetchCounterKeys(env), fetchOpenAssignments(env), fetchVesselBrands(env),
    fetchTurnarounds(env, today).catch(() => []), // the fleet's turnaround days (8 Oct 2026): a projected sign-off lands on one
    fetchContractVisits(env), fetchTrainers(env), // training visits (17 Oct 2026, visits.js)
    fetchKeptContracts(env), // the contracts the file has shown and forgotten (16 Nov 2026)
    fetchOpenKept(env), // ...and the ones it still carries: an undated On board row keeps its kept embark (21 Dec 2026)
  ]);
  const turnarounds = turnaroundsByShip(taRows);
  const rows = datedFromKept(fileRows, openKept);
  // ONE PERSON, ONE SHIP for the relief cards too (16 Nov 2026 review): a card the rule rejects — its crew still under a dated
  // contract on another hull past its sign-on — must not date the printer's sign-off or name the reliever either, or the
  // hull's printer is drawn "Contract completed" and the ship empty. A second pass without those cards.
  const counterLegs = applyRecordedSignoffs(legs, recMap, today);
  // one start date, two ships, one contract (14 Dec 2026): the file's leg takes the Counter's ship or its first ship
  let ss = sameStartOtherShip(legsFromRegistry({ rows, edits, counter, open, vessels, today, turnarounds, visits, trainers }), counterLegs);
  let registry = ss.registry;
  const firstHistory = foldCounterHistory(ss.counter, registry);
  const openOk = dropOverlappedCards(open, registry.concat(firstHistory));
  if (openOk.length !== (open || []).length) { ss = sameStartOtherShip(legsFromRegistry({ rows, edits, counter, open: openOk, vessels, today, turnarounds, visits, trainers }), counterLegs); registry = ss.registry; }
  const keptH = keptLegs({ kept, registry, edits, vessels, visits, trainers });
  // a Counter contract the kept record also carries (same crew, same hull, within ABSORB_DAYS) is folded like one the file has
  const history = foldCounterHistory(ss.counter, registry.concat(keptH)).concat(keptH);
  // THE SCHEDULE CARRIES WHAT THE BOARD SHOWS (27 Oct 2026 review). A card the latest TDG file contradicts — a file dated
  // after its sign-on has the crew aboard another hull or ashore — is off the board (§11) but used to stay a CURRENT leg
  // here, so the statement, the profile, the Score Card's contracts and whose-miss rule, the bench and the crew page's
  // sign-off buttons all read a running contract the board had taken off (Gayda's Allure card beside her Jewel seat).
  // And a trainer's card is a visit, as his file row is (§10i), never a seat the emails or the count read as a contract.
  // ...nor is a card a contract while his own running contract on another hull is dated past the card's sign-on (16 Nov 2026).
  const cards = markAssignmentVisits(dropOverlappedCards(dropContradictedCards(asg, rows, today), registry.concat(history)), visits, trainers);
  const out = mergeBoardLegs(registry.concat(history), cards, today, ended);
  // The same map rides on the schedule (non-enumerable) so the board's other projections — the earmark bench's
  // one-tap dates — snap to the same days without a second read (§12).
  Object.defineProperty(out, "turnarounds", { value: turnarounds, enumerable: false });
  return out;
}

// -----------------------------------------------------------------------------
// Rita's projections — every OPEN assignment, with what a board card needs.
//
// This is the yellow-card feed (Miguel, 14 Sep 2026: "rita create projections .. and when she is
// sure .. cta is trigger to joy"). Unlike fetchCurrentAssignments it has NO date filter: a
// projection that has not started yet is exactly the card Rita is working on, and a projection
// whose sign-on has passed is a seafarer aboard per her board and not yet in a Contract Counter.
// Nothing here feeds status or the schedule — boardLegs still decides who is aboard.
// -----------------------------------------------------------------------------
export async function fetchOpenAssignments(env) {
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.role, a.sign_on, a.planned_sign_off, a.on_port_seed, a.off_port_seed,
            a.override_on_city, a.override_off_city, a.succeeds_assignment_id,
            a.eccr, a.air, a.hotel, a.on_date_conf, a.off_date_conf,
            a.instructions_sent_at, a.signoff_link_sent_at, a.review_invite_sent_at,
            a.deployed_at, a.deploy_log_id, a.created_at, a.updated_at,
            COALESCE(v.name, a.vessel_name) AS ship, v.brand AS brand,
            c.id AS crew_id, c.agency_id AS sc, c.first_name, c.last_name,
            COALESCE(NULLIF(o.rank_override,''), c.rank_override, c.rank_observed) AS rank,
            TRIM(COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'')) AS crew_name
       FROM assignment a
       JOIN contract k ON k.id = a.contract_id
       JOIN crew     c ON c.id = k.crew_id
       LEFT JOIN vessel v ON v.id = a.vessel_id
       LEFT JOIN crew_override o ON o.agency_id = c.agency_id
      WHERE a.actual_sign_off IS NULL
      ORDER BY ship, a.sign_on`
  ).all();
  return results || [];
}

// PURE. Which open assignments still need a card of their own.
//
// An assignment already drawn on the board — its crew is standing on that ship because of it —
// must not be drawn twice. `drawn` is the set of "sc|ship" a caller has already rendered as a
// yellow card. Everything else is a projection: a future contract, or a crew Rita has placed on a
// ship the board does not otherwise show them on.
export function pendingProjections(open, drawn) {
  const key = (sc, ship) => sc + "|" + String(ship == null ? "" : ship).trim().toLowerCase();
  const seen = drawn instanceof Set ? drawn : new Set(drawn || []);
  const out = [];
  for (const a of (open || [])) {
    if (!a || !a.sc || !a.ship) continue;
    if (seen.has(key(a.sc, a.ship))) continue;
    out.push(a);
  }
  return out;
}
