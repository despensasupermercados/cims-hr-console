// src/roster_export.js
//
// Read-only roster export for cims-timecard (rest-hour compliance records).
//
// WHY THIS EXISTS
// The timecard app must not keep its own copy of the crew list. A second roster
// drifts, and a drifted roster chases the wrong people for time cards and misses
// the right ones. It draws from here instead — the parts pattern.
//
// THIS ROUTE IS PUBLICLY REACHABLE. READ THIS BEFORE CHANGING IT.
// It must be dispatched BEFORE the console's `/api/` session gate, because the
// caller is a Worker with no session cookie. That means it also answers on the
// public hostname. The shared X-Roster-Key header is therefore the ONLY thing
// standing between the internet and 101 crew names and email addresses.
// Consequences:
//   - the key is a 256-bit random value, compared in constant time below
//   - if it ever leaks, rotate it on BOTH workers in the same change
//   - never widen EXPORT_FIELDS without re-reading this paragraph
//
// AUTHORITATIVE SOURCES (per the glossary in maria.js)
//   crew              identity, docs, status, ship_crew_id
//   crew_override     Rita's manual edits; ALWAYS win, but only when not retired
//   keyman_contract3  the Contract Counter, the TDG file that carries sign-on / sign-off.
//                     Since 2026-09-14 the current leg comes from it through the ONE
//                     definition in counter_legs.js (brand from vessel, ports from Rita's
//                     edit or the snapshot's port memory, orphan snapshot legs kept).
//                     Before that this joined ship_leg, a frozen copy of the 6 Jul Counter.
//   assignment        the relief board's record of who is on which hull NOW.
//                     Read ONLY as a fallback where the Counter has no current leg.
//   registry_snapshot the latest TDG AdvancedQuery as uploaded (status, vessel, EMBARKEDDATE,
//                     DEBARKEDDATE). Since 11 Oct 2026 it places a crew the TDG file has On board
//                     when nothing above dates them, or when the file's embark is NEWER than the
//                     date the export would otherwise send; since 24 Oct 2026 the file also names
//                     the hull on a date tie, and its DEBARKEDDATE closes the same leg after the
//                     crew leaves On board. See placeFromRegistry below.
//
// WHY assignment IS READ HERE (3 Sep 2026)
// ship_leg is a one-time keyman_roster snapshot; nothing writes a CURRENT leg to
// it any more. Every crew movement since then has been recorded by the relief
// board in `assignment`, and leg_projection.js mirrors those into ship_leg as
// is_current = 0 — deliberately, because is_current = 1 is the billing-visible
// set and promotion is a separate decision with its own review.
//
// The consequence, live on 2 Sep 2026: eleven crew came through this endpoint
// with a NULL ship and a NULL brand, because their only record of being aboard
// was an assignment row this query could not see. Downstream in cims-timecard a
// crew member with no ship cannot owe a time card, so they were never chased,
// their filed cards stranded with ship='?', and their VESSELS disappeared from
// the client compliance report altogether — Azamara read "2 of 2 ships
// reported" while Journey and Quest were simply absent and Quest's printer was
// holding a confirmed MLC rest-hour violation. A hull that vanishes does not
// merely go unreported; it improves the score.
//
// Miguel, 2 Sep 2026: "the assignment of the ship comes from the hr console.
// that is what dictates the ship of the crew ... if u cant read the ship? u can
// read the crew?? where the crew data comes?? from the hr console."
//
// Scope of the fallback, deliberately narrow:
//   - a CURRENT ship_leg still wins every field. Verified against production:
//     102 rows before, 102 rows after, and every single difference is
//     null -> value. No existing value is overwritten by this change.
//   - only an IN-FORCE assignment counts: already started, not yet signed off.
//     A future join does not place anybody aboard — Alonzo's Ovation contract
//     starts 2 Nov and is correctly ignored.
//   - exactly one assignment per crew (ORDER BY sign_on DESC LIMIT 1), so the
//     join can never multiply a crew row into two.
//   - is_current is NOT touched, no row is written, and ship_leg is unchanged.
//     Billing reads is_current = 1 and cannot see any of this.
//   - status is NOT consulted. The estate glossary is explicit that movements
//     are truth and status is not: Lazo is 'Earmarked' and has been on Harmony
//     since 18 Aug, with two of his time cards sitting in the intake queue.
//
// WHAT LEAVES
// Identity, ship, status, email, leg dates. Nothing else. No passport, SIRB,
// visa, medical, DOB or phone crosses this boundary — the timecard app has no
// use for them and every field exported is a field that can leak.

import { COUNTER_LEG_SELECT } from "./counter_legs.js";
import { indexEdits, editFor, resolveLeg } from "./counter_sync.js";
import { buildShipKeys, canonShipWith, normShip } from "./shipname.js";

/** Columns this endpoint is permitted to emit. Anything not listed cannot leave. */
export const EXPORT_FIELDS = [
  'ship_crew_id', 'agency_id', 'first_name', 'last_name',
  'rank', 'ship', 'brand', 'status', 'email', 'sign_on', 'sign_off',
];

export const ROSTER_SQL = `
  SELECT c.ship_crew_id,
         c.agency_id,
         COALESCE(NULLIF(o.first_name,''), c.first_name) AS first_name,
         COALESCE(NULLIF(o.last_name,''),  c.last_name)  AS last_name,
         COALESCE(NULLIF(o.rank_override,''), c.rank_override, c.rank_observed) AS rank,
         COALESCE(l.ship_short, av.name, a.vessel_name,
                  NULLIF(o.vessel_observed,''), c.vessel_observed) AS ship,
         COALESCE(l.brand, av.brand) AS brand,
         COALESCE(NULLIF(o.status,''), c.status) AS status,
         COALESCE(NULLIF(o.email,''),  c.email)  AS email,
         COALESCE(l.on_date,  a.sign_on) AS sign_on,
         COALESCE(l.off_date, a.actual_sign_off, a.planned_sign_off) AS sign_off
    FROM crew c
    LEFT JOIN crew_override o
           ON o.agency_id = c.agency_id
          AND COALESCE(o.retired,0) = 0
    LEFT JOIN (${COUNTER_LEG_SELECT}) l
           ON l.crew_id = c.id
          AND l.is_current = 1
          AND l.ours = 1
    LEFT JOIN assignment a
           ON a.id = (
                SELECT a2.id
                  FROM assignment a2
                  JOIN contract k2 ON k2.id = a2.contract_id
                 WHERE k2.crew_id = c.id
                   AND a2.actual_sign_off IS NULL
                   AND a2.sign_on <= date('now')
                 ORDER BY a2.sign_on DESC
                 LIMIT 1)
    LEFT JOIN vessel av ON av.id = a.vessel_id
   WHERE c.redacted = 0
`;

/**
 * Timing-safe secret comparison.
 *
 * `a !== b` on strings short-circuits at the first differing byte, so response
 * time leaks how much of the key a guess got right. Digesting both to a fixed
 * 32 bytes first also stops length from leaking, and the XOR accumulation below
 * always walks all 32 bytes.
 */
export async function secretEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const x = new Uint8Array(da), y = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/**
 * Coverage counters travel with the payload on purpose.
 *
 * The timecard app matches crew to their Kronos card by ship_crew_id. A crew
 * member without one cannot be matched at all — they silently vanish from the
 * denominator, and "9 of 41 submitted" reads as good news when it should read
 * as an unknown. Reporting the gap is what stops a coverage hole from looking
 * like compliance.
 */
export function coverage(rows) {
  const onBoard = rows.filter((r) => r.status === 'On board');
  const has = (v) => v != null && v !== '';
  return {
    total: rows.length,
    on_board: onBoard.length,
    on_board_without_ship_crew_id: onBoard.filter((r) => !has(r.ship_crew_id)).length,
    on_board_without_email: onBoard.filter((r) => !has(r.email)).length,
    on_board_without_current_leg: onBoard.filter((r) => !has(r.sign_on)).length,
  };
}

// THE TDG FILE PLACES WHOEVER NOTHING ELSE PLACES — 11 Oct 2026.
//
// What broke. On 8 Oct 2026 the relief board's in-force contracts and assignments were rebuilt
// (backups bak_contract_20261008 / bak_assignment_20261008) and every assignment left in the table
// starts on 16 Oct or later. ROSTER_SQL had two ways to place a crew — a Contract Counter leg (the
// July file) or an in-force assignment — so from the next morning seventeen printers whom the TDG
// file has On board came through with NO ship and NO dates: Vicedo/Journey, Jeyuson/Quest,
// Lazo/Harmony, Paqueo/Reflection, Tañgonan/Summit, Billones/Beyond, Bornea/Independence,
// Lumanglas/Rhapsody, Calang/Silhouette, Tuazon/Spectrum, Espenilla/Explorer, Caag/Anthem,
// Alega/Symphony, Encina/Serenade, Sapungan/Freedom, Valdesco/Brilliance, Eresmas/Solstice.
// cims-timecard counted 30 ships owing a card against 47 hulls with a printer aboard, and
// Valdesco's September card was owed with nobody chasing it. Nothing errored; the export answered
// 200 with a shorter fleet. The console's own board had read TDG's embark date since 7 Oct (§10d);
// this route was the open item still on the Counter.
//
// The rule, deliberately narrow — a TDG row replaces what the export would send only when:
//   - the file has the crew On board, with an EMBARKEDDATE that has already happened, and
//   - its vessel resolves to a hull in the `vessel` table (the same canonicaliser the board uses,
//     shipname.js); an unrecognised vessel string places nobody — a guessed hull is worse than none,
//   - AND either nothing else dates the crew (no sign-on from the Counter, Rita's edit or an
//     in-force assignment), or the file's embark is STRICTLY LATER than that sign-on: a newer
//     movement than the July Counter knows about (Noche: Counter Summit, ended 17 Jul; TDG
//     Constellation from 5 Oct). A tie keeps today's answer, Rita's recorded sign-off included.
// Sign-off is TDG's DEBARKEDDATE or nothing: while the file has them On board they are aboard
// (§10d HELD). Nothing is written, no status is touched, EXPORT_FIELDS is unchanged.
//
// AND THE FILE'S WORD OUTLIVES THE LEG — 24 Oct 2026, Calayag SC-0045797. Two gaps in the 11 Oct
// rule, found the same way the 8 Oct hole was: the numbers stopped adding up (46 active ships
// against TDG's 47 On-board hulls) with every check green.
//   1. THE HULL ON A TIE. The Counter said Navigator from 2 Feb; TDG had her On board RADIANCE
//      from the same 2 Feb. The embark dates tied, the tie kept today's answer, and the export
//      said Navigator for the whole eight-month leg. A tie still keeps today's DATES (that is what
//      the tie rule is for — Rita's recorded sign-off must stand, TDG's On-board row has none),
//      but the HULL is the file's to name (§10d: the AdvancedQuery is the schedule).
//   2. THE DEBARK. Only On-board rows were read, so the moment TDG recorded her debarked (2 Oct)
//      the export fell back to the Counter's 25 Sep sign-off. She owed September (aboard on the
//      30th), had filed her card, and was silently out of the denominator — with her hull.
//      §10d: sign-off, the first the console knows, is TDG's own word, final. So a row the file
//      no longer has On board still speaks, when it carries a real DEBARKEDDATE, about the leg the
//      console already knows (embark on or after the current sign-on). It never resurrects a crew
//      nothing else dates — an Inactive 2024 row must not put Maling back on Radiance — and a row
//      that contradicts itself (debark before embark: Del Rosario's live row) places nobody.
export function vesselIndex(vessels) {
  const rows = (vessels || []).filter((v) => v && v.name);
  const byKey = {};
  for (const v of rows) byKey[normShip(v.name)] = v;
  return { keys: buildShipKeys(rows), byKey };
}

export function placeFromRegistry(out, tdg, vidx, today) {
  if (!out || !tdg || !vidx) return null;
  const embark = /^\d{4}-\d{2}-\d{2}/.test(String(tdg.embarked_at || '')) ? String(tdg.embarked_at).slice(0, 10) : null;
  const name = canonShipWith(tdg.vessel, vidx.keys);
  const hull = name ? vidx.byKey[normShip(name)] : null;
  if (!hull) return null;
  if (!embark || embark > today) {
    // AN UNDATED ON-BOARD ROW STILL NAMES THE HULL WHEN THE CONSOLE'S OWN DATES HAVE RUN OUT —
    // 11 Dec 2026, Padilla SC-0038802. TDG had him On board CELEBRITY XCEL with no EMBARKEDDATE
    // while the only leg this export knew had ENDED (Ascent, off 2 Nov) — so he left here dressed
    // in a closed leg on the wrong hull: dated-looking, inactive, invisible to cims-timecard's
    // onboard_undated invariant (which the equally undated Macay/Adventure row DID trip), out of
    // the compliance denominator, with Xcel silently missing from the fleet count. Two crew in
    // the same file in the same state, one caught and one not, because one once had a leg.
    // So: On board + no embark + the only dating is a leg that already CLOSED on a DIFFERENT
    // hull → the file names the hull, and the stale leg's dates are cleared (they describe the
    // leg that ended, not this placement). The missing embark date stays missing — Rita records
    // the placement upstream, never a guess here — so the crew lands in onboard_undated, owes
    // nothing yet, and joins no reminder ladder. A blank crew stays unplaced (the 11 Oct rule:
    // no date, no placement); a still-open leg keeps today's answer; a closed leg on the SAME
    // hull is Lanuza — TDG's stale On-board word about the leg they left — and stays silent.
    // A future embark still places nobody.
    if (embark || tdg.status !== 'On board') return null;
    const off = out.sign_off ? String(out.sign_off).slice(0, 10) : null;
    if (!off || off >= today) return null;
    if (out.ship && normShip(out.ship) === normShip(hull.name)) return null;
    return { ship: hull.name, brand: hull.brand || null, sign_on: null, sign_off: null };
  }
  const off = /^\d{4}-\d{2}-\d{2}/.test(String(tdg.debarked_at || '')) ? String(tdg.debarked_at).slice(0, 10) : null;
  const current = out.sign_on ? String(out.sign_on).slice(0, 10) : null;

  if (tdg.status === 'On board') {
    if (current && embark < current) return null;
    if (current && embark === current) {
      // A date tie keeps today's dates — Rita's recorded sign-off included — but the hull is the
      // file's to name. Returning no sign_on/sign_off keys leaves the console's dates untouched.
      if (!out.ship || normShip(out.ship) === normShip(hull.name)) return null;
      return { ship: hull.name, brand: hull.brand || null };
    }
    // A debark before the row's own embark is TDG's file contradicting itself (Ed Del Rosario's row, 16 Oct 2026): no sign-off,
    // never a contract that ends before it starts (27 Oct 2026 review; the schedule reads the same, legsFromRegistry tdgOff).
    return { ship: hull.name, brand: hull.brand || null, sign_on: embark, sign_off: off && off >= embark ? off : null };
  }

  // No longer On board: the row still closes the leg it describes, and only that.
  if (!off || off < embark) return null;   // no real debark, or a row that contradicts itself
  if (!current) return null;               // never resurrect a crew nothing else dates
  if (embark < current) return null;       // the console already knows a newer leg
  return { ship: hull.name, brand: hull.brand || null, sign_on: embark, sign_off: off };
}

/**
 * GET /api/roster/export
 *
 * Dispatch this BEFORE the `/api/` session gate in worker.js. The caller is a
 * Worker, not a person: it has no session cookie and would be rejected with
 * JSON 401 before ever reaching this function. Its credential is the header.
 */
export async function apiRosterExport(request, env) {
  const key = request.headers.get('X-Roster-Key');
  if (!env.ROSTER_KEY || !(await secretEquals(key, env.ROSTER_KEY))) {
    return new Response(JSON.stringify({ error: 'forbidden' }), {
      status: 403, headers: { 'content-type': 'application/json' },
    });
  }

  // WHAT THE TIMECARD SEES IS WHAT THE BOARD SHOWS (23 Sep 2026).
  // ROSTER_SQL reads the Contract Counter and the relief board, and never read contract_edit — so a
  // sign-off Rita recorded in the console stopped at the console. Alonzo SC-0041465 left here as
  // "Rhapsody, off 2026-08-01" (the July Counter) while the board had shown "Symphony, off
  // 2026-09-12" since 22 Aug. Two systems disagreeing about where a seafarer is, from one missing
  // join. The rule is not re-implemented in SQL: this runs the board's OWN pair (editFor +
  // resolveLeg, the newer write wins) over the same current leg, so there is one definition of
  // precedence in the console and the export cannot drift from the card again.
  //
  // A FAILED READ FAILS THE EXPORT — 30 Oct 2026. These side reads carried
  // `.catch(() => ({ results: [] }))`, and on 29 Oct 2026 one of them failed
  // for a moment during cims-timecard's 10:00 UTC sync: every TDG-registry
  // placement (and with another read, every resolved edit) silently vanished
  // from ONE response, the route answered 200, and the timecard recorded a
  // fleet of 29 owing crew against 48 TDG hulls as truth — eighteen crew and
  // their ships out of the compliance denominator with every check green.
  // The same silent-narrowing shape as 2 Sep and 8 Oct. A missing table was
  // the original reason for the .catch, but every table here has existed in
  // production for weeks, and "the table is missing" deserves the same loud
  // answer as "the read failed": the caller records a FAILED sync, keeps
  // yesterday's roster, and its stale-sync check escalates if it stands.
  // One night of staleness beats a silently narrowed fleet.
  const read = (label, sql) => env.DB.prepare(sql).all().then(
    (r) => r,
    (e) => { throw new Error(`${label} read failed — ${(e && e.message) || e}`); },
  );
  let results, editRes, legRes, tdgRes, vesRes;
  try {
    [{ results }, editRes, legRes, tdgRes, vesRes] = await Promise.all([
      read('roster', ROSTER_SQL),
      read('contract_edit', 'SELECT sc, seq, sign_on, sign_off, ship, on_key, updated_at FROM contract_edit'),
      read('keyman_contract3', 'SELECT sc, seq, ship, sign_on, proj_off, act_off, imported_at FROM keyman_contract3 WHERE sign_on IS NOT NULL'),
      read('registry_snapshot', "SELECT agency_id, status, vessel, embarked_at, debarked_at FROM registry_snapshot WHERE status = 'On board' OR debarked_at IS NOT NULL"),
      read('vessel', 'SELECT id, name, brand FROM vessel'),
    ]);
  } catch (e) {
    return new Response(JSON.stringify({
      error: 'export_read_failed',
      detail: String((e && e.message) || e),
    }), { status: 503, headers: { 'content-type': 'application/json' } });
  }
  const idx = indexEdits(editRes.results || []);
  // The current leg is the crew's highest seq — the same definition counter_legs.js uses for is_current.
  const currentLeg = {};
  for (const l of (legRes.results || [])) {
    const held = currentLeg[l.sc];
    if (!held || (l.seq || 0) > (held.seq || 0)) currentLeg[l.sc] = l;
  }
  const resolved = {};
  for (const sc of Object.keys(currentLeg)) {
    const leg = currentLeg[sc];
    const e = editFor(leg, idx);
    resolved[sc] = resolveLeg(leg, e && e.sc ? e : null);
  }

  // The TDG file's rows that may place or close a leg — On board, or debarked with a date — one per
  // crew (registry_snapshot is keyed on agency_id).
  const tdgBySc = {};
  for (const t of (tdgRes.results || [])) if (t && t.agency_id) tdgBySc[t.agency_id] = t;
  const vidx = vesselIndex(vesRes.results || []);
  const today = new Date().toISOString().slice(0, 10);

  const crew = (results || []).map((r) => {
    const out = {};
    for (const f of EXPORT_FIELDS) out[f] = r[f] ?? null;
    const rl = resolved[r.agency_id];
    // Only a crew whose ship came FROM that Counter leg is corrected here. A crew placed by the
    // relief board alone has no Counter row and keeps the assignment's ship and dates.
    if (rl && out.ship) {
      if (rl.ship) out.ship = rl.ship;
      if (rl.signOn) out.sign_on = rl.signOn;
      if (rl.signOff) out.sign_off = rl.signOff;
    }
    // Last, so it sees exactly what would otherwise leave: see placeFromRegistry.
    const tdg = placeFromRegistry(out, tdgBySc[r.agency_id], vidx, today);
    if (tdg) Object.assign(out, tdg);
    return out;
  });

  return new Response(JSON.stringify({ crew, coverage: coverage(crew) }), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}
