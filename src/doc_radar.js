/**
 * CIMS — Fleet Document Radar (weekly compliance email)
 * -----------------------------------------------------
 * Every active crew with a document EXPIRED, EXPIRING (<=90 days), or MISSING,
 * worst-first, on the CIMS/DG3 brand. Catches the lapses that ground a crew
 * change (medical, US C1/D visa, seaman's book, passport, Schengen) before they
 * bite — and surfaces missing records so the registry gets completed.
 *
 * Cadence: Monday 03:00 America/New_York (Miami), weekly, deduped. Sent via the
 * existing hourly cron (maybeSendDocRadar) — no new infrastructure.
 * Recipients: To Rita; CC Maryjoy, Joyce (TDG), Miguel.
 *
 * Read-only over the crew registry. Content-only; delivery is the cims-mailer
 * service binding (owns Resend key, retries, mail_log). Fail-safe: any error is
 * logged and swallowed so it can never break the shared cron.
 */

import { mastRows } from "./cims-mast.js";
import { isMoneyUser } from "./policy.js";
import { scheduleBySc, crewStatus, isOffFleet, TDG_ABSENT_JOIN, TDG_ABSENT_COL } from "./crew_status.js";

// --- recipients (edit here; lives in code so it survives every deploy) -------
const TO = ["Rita Berenyi <Rita.Berenyi@dg3.com>"];
const CC = [
  "Maryjoy Manzanares <maryjoy.manzanares@dg3.com>",
  "Joyce Castillo <Joyce.Castillo@tdgcm.ph>",
  "Miguel San Martin <Miguel.Sanmartin@dg3.com>",
];
// Replies go to Rita, like every other email of this console that people answer. The From address
// (cims@cims.work) receives nothing: Email Routing has no rule for it and refuses the mail with
// "550 5.1.1 Address does not exist", so Reply All on a radar without a Reply-To bounced on whoever
// answered (Miguel, 14 and 21 Dec 2026). Pinned by test/doc_radar_reply_to.test.js.
export const RADAR_REPLY_TO = "Rita.Berenyi@dg3.com";

const WINDOW_DAYS = 90;   // expiring horizon
const MAX_ROWS = 60;      // safety cap on email size

// A document cannot plausibly have lapsed more than five years ago and still sit on an ACTIVE
// crew record, nor be valid half a century out. Dates outside this band are import or data-entry
// damage, not compliance lapses, and must not be reported as though a seafarer is sailing on an
// expired passport. The live case: the duplicate crew row created on 2026-09-06 carried a
// passport of 1934-09-22 and a US visa of 1930-02-28 (a mangled read of 2034 and 2030), which
// took the "most urgent" headline off a genuinely expiring medical.
// SUSPECT still counts as a flag and still prints — it is relabelled, never hidden.
const SUSPECT_PAST_YEARS = 5;
const SUSPECT_FUTURE_YEARS = 50;

// --- brand palette: CIMS tokens only (cims-email-standard §3; Daylight §9) -----
// Solid tints, never rgba (Outlook drops rgba). Suspect keeps its own look (dashed outline) so a
// registry defect never reads as a compliance colour.
const C = { navy:'#1B3A5C', green:'#5FB946', greenInk:'#3E7F2E', ink:'#1F2A37', slate:'#6B7280', light:'#9CA3AF', border:'#E5E7EB', page:'#F3F4F6', card:'#FFFFFF', body:'#374151', red:'#96281B', amber:'#B7791F' };
const S = {
  valid:   { bg:'#EAF4E6', tx:'#3E7F2E', ac:'#5FB946' },
  expiring:{ bg:'#F6EEE1', tx:'#B7791F', ac:'#B7791F' },
  expired: { bg:'#F4E5E3', tx:'#96281B', ac:'#96281B' },
  missing: { bg:'#F3F4F6', tx:'#374151', ac:'#9CA3AF' },
  suspect: { bg:'#FFFFFF', tx:'#1B3A5C', ac:'#9CA3AF', bd:'1px dashed #9CA3AF' },
  na:      { bg:'#FFFFFF', tx:'#9CA3AF', ac:'#E5E7EB' },
};
const F  = "'DM Sans','Segoe UI',Helvetica,Arial,sans-serif";
const FH = "'Outfit','Segoe UI',Helvetica,Arial,sans-serif";

// PP/SIRB/MED/C1D/SCH — label, column, full name
const DOCS = [
  ['PP',   'pp_exp',   'Passport'],
  ['SIRB', 'sirb_exp', "Seaman's book"],
  ['MED',  'med_exp',  'Medical'],
  ['C1/D', 'usv_exp',  'US C1/D'],
  ['SCH',  'sch_exp',  'Schengen'],
];
const CRITICAL = new Set(['pp_exp', 'sirb_exp', 'med_exp', 'usv_exp']); // Schengen is optional

// --- date helpers ------------------------------------------------------------
const DAY = 86400000;
const MO = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const WDs = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

function nyDateStr(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
function isoOk(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s); }
function daysUntil(exp, todayStr) { return Math.round((new Date(exp.slice(0,10)+'T00:00:00Z') - new Date(todayStr+'T00:00:00Z')) / DAY); }
function shortDate(exp) { if (!isoOk(exp)) return ''; const d = new Date(exp.slice(0,10)+'T00:00:00Z'); return `${String(d.getUTCDate()).padStart(2,'0')} ${MO[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`; }
function longDate(exp) { if (!isoOk(exp)) return ''; const d = new Date(exp.slice(0,10)+'T00:00:00Z'); return `${String(d.getUTCDate()).padStart(2,'0')} ${MO[d.getUTCMonth()]} ${d.getUTCFullYear()}`; }
function fmtRun(runDate) { const d = new Date(runDate.slice(0,10)+'T00:00:00Z'); return `${WDs[d.getUTCDay()]} ${String(d.getUTCDate()).padStart(2,'0')} ${MO[d.getUTCMonth()]} ${d.getUTCFullYear()}`; }
function esc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

// --- assessment (pure) -------------------------------------------------------
export function docStatus(exp, todayStr) {
  if (!isoOk(exp)) return 'missing';
  const d = daysUntil(exp, todayStr);
  if (Number.isNaN(d)) return 'suspect'; // an impossible date (2027-13-01) read as VALID until 8 Oct 2026
  if (d < -365 * SUSPECT_PAST_YEARS || d > 365 * SUSPECT_FUTURE_YEARS) return 'suspect';
  if (d < 0) return 'expired';
  if (d <= WINDOW_DAYS) return 'expiring';
  return 'valid';
}

export function assessCrew(row, todayStr) {
  const cells = {};
  let expired = 0, expiring = 0, missing = 0, suspect = 0;
  for (const [, key] of DOCS) {
    let st = docStatus(row[key], todayStr);
    if (st === 'missing' && !CRITICAL.has(key)) st = 'na'; // blank Schengen = not held, not a gap
    cells[key] = st;
    if (st === 'expired') expired++;
    else if (st === 'expiring') expiring++;
    else if (st === 'missing') missing++;
    else if (st === 'suspect') suspect++;
  }
  const deployable = row.status === 'Earmarked' || row.status === 'On Vacation' || row.status === 'Reserved';
  const flagged = (expired + expiring + missing + suspect) > 0;
  // worst-first score: expired critical dominates, then missing, then expiring; deployable adds
  // urgency. SUSPECT scores lowest — it is a registry defect to correct, not a seafarer at risk.
  const score = expired * 100 + missing * 50 + expiring * 10 + suspect * 5
    + (deployable && (expired + missing > 0) ? 25 : 0);
  // earliest bad date for tiebreak
  let earliest = null;
  for (const [, key] of DOCS) {
    if ((cells[key] === 'expired' || cells[key] === 'expiring') && isoOk(row[key])) {
      const v = row[key].slice(0,10);
      if (!earliest || v < earliest) earliest = v;
    }
  }
  return { cells, expired, expiring, missing, suspect, deployable, flagged, score, earliest };
}

// --- data --------------------------------------------------------------------
const DOC_COLS = ['pp_exp', 'sirb_exp', 'med_exp', 'usv_exp', 'sch_exp'];

// Reads the registry the SAME way the Crew tab does — that tab is the authority and this email
// must never contradict it. Status is DERIVED from the live board (retired flag > manual status >
// schedule > registry), not read off the raw `crew.status` column, which is only whatever the last
// AdvancedQuery import happened to say (CLAUDE.md §11). It matters here because `deployable`
// decides urgency: a crew the board shows signed off is not about to join a ship.
//
// deps.boardLegs is the ONE schedule (worker.js boardLegs). Without it there is no schedule and
// every status falls back to the registry value — the old behaviour, kept so tests and tools can
// call this without a board.
export async function fetchDocRadar(env, todayStr, deps = {}) {
  // PERF (§12): the reads are independent — one concurrent wave, never a chain.
  const [baseRes, ovRes, legs] = await Promise.all([
    env.DB.prepare(
      "SELECT agency_id, first_name, last_name, status, pp_exp, sirb_exp, med_exp, usv_exp, sch_exp, " + TDG_ABSENT_COL + " " +
      "FROM crew " + TDG_ABSENT_JOIN + " WHERE redacted=0"
    ).all(),
    env.DB.prepare("SELECT agency_id, status, retired, pp_exp, sirb_exp, med_exp, usv_exp, sch_exp FROM crew_override")
      .all().catch(() => ({ results: [] })),
    deps.boardLegs ? deps.boardLegs(env) : Promise.resolve([]),
  ]);
  const ovm = {};
  for (const o of (ovRes.results || [])) ovm[o.agency_id] = o;
  const sched = scheduleBySc(legs);

  const flagged = [];
  const counts = { crew: 0, expired: 0, expiring: 0, missing: 0, suspect: 0, deployable: 0, offFleet: 0 };
  for (const b of (baseRes.results || [])) {
    const ov = ovm[b.agency_id];
    const status = crewStatus(b, ov, sched[b.agency_id], todayStr);
    // An expired document on someone who has left the fleet is not an action item, and printing
    // it buries the people still sailing.
    if (isOffFleet(status)) { counts.offFleet++; continue; }
    // Manual document corrections win over the imported row. A RETIRED override contributes
    // nothing — same rule the crew list applies.
    const r = { ...b, status };
    if (ov && !ov.retired) for (const k of DOC_COLS) if (ov[k] != null && ov[k] !== '') r[k] = ov[k];
    const a = assessCrew(r, todayStr);
    if (!a.flagged) continue;
    counts.crew++; counts.expired += a.expired; counts.expiring += a.expiring;
    counts.missing += a.missing; counts.suspect += a.suspect;
    if (a.deployable) counts.deployable++;
    flagged.push({
      agency_id: r.agency_id,
      name: [r.first_name, r.last_name].filter(Boolean).join(' ').trim() || r.agency_id,
      status: r.status, docs: { pp_exp:r.pp_exp, sirb_exp:r.sirb_exp, med_exp:r.med_exp, usv_exp:r.usv_exp, sch_exp:r.sch_exp }, ...a,
    });
  }
  // The comparator used to read `b.score - a.score || cond ? -1 : 1`, which JavaScript parses as
  // `((b.score - a.score) || cond) ? -1 : 1` — so any score difference returned -1 whichever way
  // round the pair came, and the "worst first" order was never actually worst-first.
  flagged.sort((a, b) => (b.score - a.score) || String(a.earliest || '9999').localeCompare(String(b.earliest || '9999')));
  // Most-urgent callout: the worst crew that has a REAL lapse. A suspect date is a registry defect
  // and must never headline the email over a seafarer whose medical actually runs out.
  let urgent = null;
  for (const t of flagged) {
    let label = null, date = null;
    for (const [lab, key] of DOCS) if (t.cells[key] === 'expired') { label = lab; date = t.docs[key]; break; }
    if (!label) for (const [lab, key] of DOCS) if (t.cells[key] === 'missing') { label = lab; break; }
    if (label) { urgent = { name: t.name, status: t.status, deployable: t.deployable, label, date }; break; }
  }
  return { rows: flagged.slice(0, MAX_ROWS), truncated: Math.max(0, flagged.length - MAX_ROWS), counts, urgent };
}

// --- reconciliation ----------------------------------------------------------
// The import writes sync_conflict rows and NOTHING reads them back. On 2026-09-11 there were 292
// open vessel flags, the oldest from 23 July and the newest from 6 September, plus 5 absences and
// an identity collision — a backlog nobody could see because no report named it. The radar is the
// one thing that lands in Rita's inbox every week, so it is where the number belongs.
//
// Read-only and non-fatal: a failure here logs and returns zeros. A broken footer must never stop
// the compliance report going out.
export async function fetchReconciliation(env) {
  const out = { lastImportAt: null, lastImportBy: null, pendingStatus: 0, pendingIdentity: 0, pendingShip: 0, pendingAbsence: 0 };
  try {
    const [run, conflicts] = await Promise.all([   // §12: independent reads go as one wave
      env.DB.prepare("SELECT run_at, run_by FROM import_run ORDER BY run_at DESC LIMIT 1").first(),
      env.DB.prepare("SELECT field, COUNT(*) AS n FROM sync_conflict WHERE resolved=0 GROUP BY field").all(),
    ]);
    if (run) { out.lastImportAt = run.run_at || null; out.lastImportBy = run.run_by || null; }
    for (const r of (conflicts.results || [])) {
      if (r.field === 'status') out.pendingStatus = r.n || 0;
      else if (r.field === 'identity') out.pendingIdentity = r.n || 0;
      else if (r.field === 'vessel_observed') out.pendingShip = r.n || 0;
      else if (r.field === 'presence') out.pendingAbsence = r.n || 0;
    }
  } catch (e) {
    console.error('docradar_reconciliation', (e && e.stack) || e);
  }
  return out;
}

// --- email (pure) ------------------------------------------------------------
function head(runDate, preheader = '') {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><meta name="format-detection" content="telephone=no,date=no,address=no,email=no"><title>Fleet Document Radar</title>
<style>@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Outfit:wght@500;600;700&display=swap');
a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important;font-size:inherit!important;font-family:inherit!important;font-weight:inherit!important;line-height:inherit!important;pointer-events:none!important}
@media only screen and (max-width:620px){
  .wrap{width:100%!important;max-width:100%!important}
  .pagepad{padding:0!important}
  .px{padding-left:20px!important;padding-right:20px!important}
  .h1{font-size:30px!important}
  .sub,.note,.bnr{font-size:13.5px!important}
  /* THE MATRIX BECOMES A LIST (Miguel, 23 Sep 2026). Five document columns cannot fit a phone:
     names wrapped three lines deep and every date broke into "27 / Nov / 28". Each crew row turns
     into a block and each document into a chip that CARRIES ITS OWN LABEL, so losing the column
     header costs nothing. The desktop matrix is untouched — this is a phone-only rule. */
  .hdr{display:none!important}
  /* one left edge for the whole block: the name and every chip line up at 14px, including the
     chips that wrap onto a second row */
  .crow{display:block!important;width:100%!important;border-bottom:1px solid ${C.border}!important;padding:0 8px 8px!important}
  .cname{display:block!important;width:100%!important;border-bottom:none!important;padding:13px 6px 4px!important}
  .cnm{font-size:15px!important}
  .dcell{display:inline-block!important;width:auto!important;border-bottom:none!important;padding:4px 0 6px 6px!important;text-align:left!important}
  .dchip{font-size:12px!important;padding:5px 10px!important;white-space:nowrap!important}
  .dlbl{display:inline!important}
  .more{display:block!important;width:100%!important}
}</style></head>
<body style="margin:0;padding:0;background:${C.page};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;color:${C.page};">Fleet document radar · ${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page};"><tr><td align="center" class="pagepad" style="padding:24px 14px;">
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.card}" style="width:100%;max-width:600px;background:${C.card};">
${mastRows()}
<tr><td class="px" style="padding:22px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font-family:${F};font-size:12px;font-weight:700;letter-spacing:1.4px;color:${C.greenInk};">FLEET DOCUMENT RADAR</td>
<td align="right" style="font-family:${F};font-size:13px;color:${C.slate};white-space:nowrap;">${fmtRun(runDate)}</td></tr></table></td></tr>`;
}

// Daylight headline (§9): the first line says the answer; grey second clause; one plain lead.
function headline(dark, grey, lead) {
  return `<tr><td class="px" style="padding:16px 28px 0;"><div class="h1" style="font-family:${FH};font-size:36px;font-weight:600;line-height:1.1;letter-spacing:-.6px;color:${C.navy};">${esc(dark)}${grey ? `<br><span style="color:${C.light};">${esc(grey)}</span>` : ''}</div>`
    + (lead ? `<div class="sub" style="font-family:${F};font-size:15px;line-height:1.5;color:${C.body};margin-top:14px;">${lead}</div>` : '') + `</td></tr>`;
}

// Three counts, centred under a 3px status rule (§9 + amendment 24 Sep: centred).
function statStrip(stats) {
  const cells = stats.map((x, i) => `${i ? '<td width="12" style="font-size:0;">&nbsp;</td>' : ''}<td width="33%" valign="top" align="center" style="text-align:center;padding:14px 0 0;border-top:3px solid ${x.rule};">`
    + `<div style="font-family:${FH};font-size:30px;font-weight:700;color:${C.navy};line-height:1;">${x.n}</div>`
    + `<div style="font-family:${F};font-size:12px;color:${C.slate};margin-top:6px;">${esc(x.label)}</div></td>`).join('');
  return `<tr><td class="px" style="padding:22px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${cells}</tr></table></td></tr>`;
}

function legend() {
  return `<tr><td class="px" style="padding:14px 28px 2px;"><span class="note" style="font-family:${F};font-size:11.5px;color:${C.slate};line-height:2;">`
    + `<span style="color:${S.valid.tx};font-weight:700;">&#9679;</span> Valid &nbsp; `
    + `<span style="color:${S.expiring.tx};font-weight:700;">&#9679;</span> Expiring &nbsp; `
    + `<span style="color:${S.expired.tx};font-weight:700;">&#9679;</span> Expired &nbsp; `
    + `<span style="color:${S.missing.tx};font-weight:700;">&#9679;</span> Missing &nbsp; `
    + `<span style="white-space:nowrap;"><span style="color:${S.suspect.ac};font-weight:700;">&#9675;</span> Suspect date</span> &nbsp; `
    + `<span style="white-space:nowrap;"><span style="color:${C.border};font-weight:700;">&#9679;</span> Not held</span></span></td></tr>`;
}
// One line, in the footer, in plain words: when the roster last came in, and how much of what it
// reported is still sitting unactioned.
export function reconLine(recon) {
  if (!recon) return '';
  const bits = [];
  if (recon.lastImportAt) {
    const when = longDate(String(recon.lastImportAt).slice(0, 10)) || String(recon.lastImportAt).slice(0, 10);
    bits.push(`TDG roster last imported <strong>${esc(when)}</strong>${recon.lastImportBy ? ` by ${esc(recon.lastImportBy)}` : ''}`);
  } else {
    bits.push('<strong>No TDG import on record</strong>');
  }
  const pend = [];
  if (recon.pendingShip) pend.push(`${recon.pendingShip} ship`);
  if (recon.pendingStatus) pend.push(`${recon.pendingStatus} status`);
  if (recon.pendingIdentity) pend.push(`${recon.pendingIdentity} identity`);
  if (recon.pendingAbsence) pend.push(`${recon.pendingAbsence} absence`);
  const total = (recon.pendingShip || 0) + (recon.pendingStatus || 0) + (recon.pendingIdentity || 0) + (recon.pendingAbsence || 0);
  // Lead with the total. With four categories, a reader should not have to add them up to know
  // how big the backlog is.
  bits.push(pend.length
    ? `<strong>${total} ${total === 1 ? 'change' : 'changes'}</strong> still unreconciled &mdash; ${pend.join(', ')}`
    : 'all imported changes reconciled');
  return bits.join(' &middot; ');
}

function foot(recon) {
  const rl = reconLine(recon);
  const reconHtml = rl ? `<div class="note" style="font-family:${F};font-size:12px;color:${C.slate};line-height:1.7;padding-bottom:9px;">${rl}</div>` : '';
  return `<tr><td class="px" style="padding:22px 28px 26px;"><div style="border-top:1px solid ${C.border};padding-top:15px;">${reconHtml}<div class="note" style="font-family:${F};font-size:12px;color:${C.slate};line-height:1.7;">Automated weekly report &middot; Monday 03:00 Miami time &middot; Source: CIMS crew registry, fed by the TDG AdvancedQuery export. Document states are derived from the expiry dates on file &mdash; accuracy depends on the registry being current.</div></div></td></tr></table></td></tr></table></body></html>`;
}

function cellHtml(state, exp, label) {
  const o = S[state] || S.na;
  // A suspect date prints its FULL year. The 2-digit year used everywhere else is what let
  // "22 Sep 1934" sit in the matrix reading as a plausible "22 Sep 34" for as long as it did.
  const txt = state === 'missing' ? 'MISSING'
    : state === 'na' ? '&mdash;'
    : state === 'suspect' ? longDate(exp)
    : shortDate(exp);
  const size = state === 'suspect' ? '9px' : '10px';
  // The label is hidden inline (so every desktop client keeps the clean matrix) and unhidden only
  // by the phone media query, where the column header is gone and a bare date means nothing.
  return `<td class="dcell" style="padding:7px 3px;text-align:center;border-bottom:1px solid ${C.border};"><div class="dchip" style="background:${o.bg};${o.bd ? `border:${o.bd};` : ''}border-radius:6px;padding:5px 2px;font-family:${F};font-size:${size};font-weight:600;color:${o.tx};"><span class="dlbl" style="display:none;font-weight:700;">${label} </span>${txt}</div></td>`;
}

export function buildDocRadarEmail({ runDate, rows, counts, urgent, truncated = 0, recon = null }) {
  // Daylight top: headline answer, lead sentence, stat strip (none when all clear).
  let banner, pre;
  if (!rows.length) {
    pre = 'All clear. No document lapses in the next 90 days.';
    banner = headline('All clear.', 'No document lapses in the next 90 days.',
      'No active crew has a document expired, expiring within 90 days, or missing.');
  } else {
    const bits = [];
    if (counts.expired) bits.push(`${counts.expired} expired`);
    if (counts.expiring) bits.push(`${counts.expiring} expiring`);
    if (counts.missing) bits.push(`${counts.missing} missing`);
    if (counts.suspect) bits.push(`${counts.suspect} suspect`);
    let urgentLine = '';
    if (urgent && urgent.label) {
      const where = urgent.date ? `${urgent.label} lapsed ${longDate(urgent.date)}` : `${urgent.label} not on file`;
      const dep = urgent.deployable ? ` — <strong>${esc(urgent.status)}</strong> (next to deploy)` : '';
      urgentLine = ` Most urgent: <strong>${esc(urgent.name)}</strong>${dep}, ${where}.`;
    }
    const dark = `${counts.crew} crew need a document fixed.`;
    pre = urgent && urgent.label ? `${dark} Most urgent: ${urgent.name}.` : dark;
    const grey = counts.expired ? `${counts.expired} already expired.`
      : counts.missing ? `${counts.missing} not on file.`
      : `${counts.expiring} expiring within 90 days.`;
    banner = headline(dark, grey, `<strong>${counts.crew} crew · ${bits.join(' + ')} documents.</strong>${urgentLine}`)
      + statStrip([
        { n: counts.expired || 0, label: 'Expired', rule: C.red },
        { n: counts.expiring || 0, label: 'Expiring', rule: C.amber },
        { n: counts.missing || 0, label: 'Missing', rule: C.light },
      ]);
  }

  let table = '';
  if (rows.length) {
    const hdr = `<tr class="hdr" style="background:${C.navy};"><th style="padding:9px 10px;font-family:${F};font-size:10px;letter-spacing:.5px;text-transform:uppercase;color:#fff;text-align:left;">Crew</th>`
      + DOCS.map(([l]) => `<th style="padding:9px 4px;font-family:${F};font-size:10px;letter-spacing:.3px;text-transform:uppercase;color:#fff;text-align:center;">${l}</th>`).join('') + `</tr>`;
    let body = '';
    rows.forEach((c, i) => {
      const bg = i % 2 ? '#F7F8FA' : '#FFFFFF';
      const cells = DOCS.map(([lab, key]) => cellHtml(c.cells[key], c.docs[key], lab)).join('');
      const tag = c.deployable
        ? `<span style="font-family:${F};font-size:9px;font-weight:700;color:${S.expiring.tx};background:${S.expiring.bg};padding:1px 6px;border-radius:10px;">${esc(c.status)}</span>`
        : `<span style="font-family:${F};font-size:10px;color:${C.light};">${esc(c.status)}</span>`;
      body += `<tr class="crow" style="background:${bg};"><td class="cname" style="padding:7px 10px;border-bottom:1px solid ${C.border};"><div class="cnm" style="font-family:${F};font-size:12.5px;font-weight:600;color:${C.ink};line-height:1.35;">${esc(c.name)}</div><div style="padding-top:2px;">${tag}</div></td>${cells}</tr>`;
    });
    const more = truncated ? `<tr class="more"><td colspan="6" style="padding:9px 10px;font-family:${F};font-size:11px;color:${C.light};text-align:center;">+ ${truncated} more crew flagged — see the console.</td></tr>` : '';
    table = `<tr><td class="px" style="padding:14px 28px 4px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;border:1px solid ${C.border};border-radius:8px;overflow:hidden;">${hdr}${body}${more}</table></td></tr>`;
  }

  // A suspect date is a registry defect, so it gets an explicit instruction rather than sitting in
  // the matrix looking like a compliance failure someone has to chase a seafarer about.
  const note = counts && counts.suspect
    ? `<tr><td class="px" style="padding:12px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page};border-radius:16px;"><tr><td style="padding:16px 20px;"><div class="bnr" style="padding-left:12px;border-left:3px solid ${C.light};font-family:${F};font-size:13.5px;color:${C.body};line-height:1.55;"><strong style="color:${C.navy};">${counts.suspect} suspect date${counts.suspect > 1 ? 's' : ''}.</strong> Outside the plausible range for an active crew record &mdash; treat as a data error, not a lapse. Correct it on the Crew tab; the correction carries into this report automatically.</div></td></tr></table></td></tr>`
    : '';
  return head(runDate, pre) + banner + legend() + table + note + foot(recon);
}

// --- delivery (self-contained; mirrors worker.sendViaMailer) -----------------
async function sendViaMailer(env, envelope) {
  if (!env.MAILER) return { ok: false, error: "MAILER binding missing" };
  try {
    const res = await env.MAILER.fetch("https://mailer/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app: "cims-hr-console", from: env.MAIL_FROM || "CIMS <cims@cims.work>", ...envelope }),
    });
    const out = await res.json().catch(() => ({}));
    return out && typeof out === "object" ? out : { ok: false, error: "bad mailer response" };
  } catch (e) {
    return { ok: false, error: "mailer call threw: " + String((e && e.message) || e).slice(0, 300) };
  }
}

export async function renderDocRadar(env, runDate, deps = {}) {
  const today = nyDateStr();
  const rd = runDate || today;
  const [{ rows, counts, urgent, truncated }, recon] = await Promise.all([
    fetchDocRadar(env, today, deps),
    fetchReconciliation(env),
  ]);
  return { html: buildDocRadarEmail({ runDate: rd, rows, counts, urgent, truncated, recon }), count: counts.crew };
}

// toOverride: optional single address (or array) for a self-test — sends To that only, no CC.
export async function sendDocRadar(env, runDate, toOverride, deps = {}) {
  const { html, count } = await renderDocRadar(env, runDate, deps);
  if (!env.MAILER) return { ok: false, sent: false, note: "no_mailer", count };
  const to = toOverride ? (Array.isArray(toOverride) ? toOverride : [toOverride]) : TO;
  const cc = toOverride ? [] : CC;
  const out = await sendViaMailer(env, {
    templateId: "hr.docradar.v1",
    to, cc, replyTo: RADAR_REPLY_TO,
    subject: `Fleet Document Radar · ${runDate} · ${count} flagged`,
    html,
    idempotencyKey: toOverride ? undefined : `docradar-${runDate}`,
    critical: true,
  });
  return { ok: !!out.ok, sent: !!out.ok, status: out.status || (out.ok ? "sent" : "failed"), to, cc, count };
}

// --- weekly cron: Monday 03:00 America/New_York, deduped ---------------------
export async function maybeSendDocRadar(env, event, deps = {}) {
  try {
    const now = event && event.scheduledTime ? new Date(event.scheduledTime) : new Date();
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', hour12: false }).formatToParts(now);
    const get = t => (parts.find(x => x.type === t) || {}).value;
    if (get('weekday') !== 'Mon' || get('hour') !== '03') return;
    const runDate = nyDateStr(now);
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS data_meta (k TEXT PRIMARY KEY, v TEXT)").run();
    const prev = await env.DB.prepare("SELECT v FROM data_meta WHERE k='docradar_last_sent'").first();
    if (prev && prev.v === runDate) return;
    const res = await sendDocRadar(env, runDate, undefined, deps);
    if (res.sent) await env.DB.prepare("INSERT INTO data_meta (k,v) VALUES ('docradar_last_sent',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(runDate).run();
  } catch (e) { console.error("docradar_cron", (e && e.stack) || e); }
}

// --- HTTP handlers (return Response) -----------------------------------------
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });

export async function docRadarPreviewResponse(env, url, deps = {}) {
  const date = url.searchParams.get('date') || undefined;
  const { html } = await renderDocRadar(env, date, deps);
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

export async function docRadarSendResponse(request, env, session, deps = {}) {
  if (!session || !isMoneyUser(session.email)) return json({ error: "forbidden" }, 403);
  const b = await request.json().catch(() => ({}));
  const runDate = b.date || nyDateStr(new Date());
  const res = await sendDocRadar(env, runDate, b.to, deps); // b.to (your address) => self-test, no CC
  return json(res);
}
