// src/contract_count.js
// TDG's own COMPLETED-CONTRACT COUNT — "DG3 Printer Specialist Completed Contract as of <date>.xlsx".
//
// Miguel, 24 Sep 2026: "the contract counter is something u got it on a excel file .. after that YOU
// suppose to count contract .. what happened ?? u forgot ?"  He is right, and this file settles HOW the
// count is known: TDG STATES IT. The console used to derive it from Contract Counter dates
// (contracts.js: ≤21-day gap = one contract, full = ≥6 months / ≥5 Azamara). Measured against this file
// on 24 Sep: of 41 comparable crew, 18 disagreed and the derivation was LOW every single time — Espenilla
// Zandro TDG 7 / derived 0, Dela Rosa 4 / 2, Villacortes 3 / 1. The duration rule drops contracts TDG
// counts as completed (short contracts, early departures, transfers). Rank and the ladder sit on this
// number, so the count is an IMPORT, not a calculation. Brain: recM1e5dbyfvhfm5m holds both tabs in full.
//
// THE FILE. Two tabs, ACTIVE and INACTIVE, four columns each:
//   CREW ID | CREW NAME | COMPLETED CONTRACTS | POSITION
// CREW ID is a 6-digit Royal id, or "PCN 6141HEL65159" / "PCN: …" (Celebrity), or "AZAM488831". The
// console stores the bare value in crew.ship_crew_id, so the PCN prefix is stripped before matching.
// COMPLETED CONTRACTS reads "4 Contracts", "1 Contract", "2 Contract" (the wording drifts) or "Ongoing"
// — a Junior with no completed contract yet, which is 0, not unknown. POSITION is the rank as TDG holds it.
//
// Pure: no IO. Everything here is unit-tested, and the importer route in worker.js is the only writer.

import { tierContracts } from "./ledger.js";
import { REDATE_DAYS } from "./counter_sync.js";
import { buildBridge, bridgeName, splitCollisions } from "./keymanimport.js";

const norm = (s) => String(s == null ? "" : s).toLowerCase().replace(/[^a-z]/g, "");
export const normId = (v) => String(v == null ? "" : v).replace(/^\s*pcn\s*:?\s*/i, "").replace(/\.0$/, "").trim();

// One tab (array-of-arrays, header row first) -> rows. Tab name is carried so the record says which.
export function parseCountTab(aoa, tab) {
  const out = [], unparsed = [];
  const rows = Array.isArray(aoa) ? aoa : [];
  // Locate the header by its content, not its position: someone will one day add a title row.
  let start = 0;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const j = (rows[i] || []).map(norm).join("|");
    if (j.includes("crewid") && j.includes("completed")) { start = i + 1; break; }
  }
  for (let i = start; i < rows.length; i++) {
    const r = rows[i] || [];
    const id = normId(r[0]), name = String(r[1] == null ? "" : r[1]).trim();
    const raw = String(r[2] == null ? "" : r[2]).trim(), position = String(r[3] == null ? "" : r[3]).trim();
    if (!name && !id) continue;                                   // a blank spacer row
    let completed = null;
    const m = /^(\d+)\s*contract/i.exec(raw);
    if (m) completed = Number(m[1]);
    else if (/^ongoing/i.test(raw)) completed = 0;                // a junior still on the first one
    else if (/^\d+$/.test(raw)) completed = Number(raw);
    if (completed == null) { unparsed.push({ tab, row: i + 1, id, name, raw }); continue; }
    out.push({ id, name, completed, position, tab, row: i + 1 });
  }
  return { rows: out, unparsed };
}

// Both tabs. `sheets` = { ACTIVE: aoa, INACTIVE: aoa } (keys matched case-insensitively). A workbook
// missing either tab is refused: the rule Miguel set is "acknowledge both", and a half file silently
// imported reads as a whole one.
export function parseCompletedContracts(sheets) {
  const keys = Object.keys(sheets || {});
  const find = (want) => keys.find((k) => k.trim().toUpperCase() === want);
  const kA = find("ACTIVE"), kI = find("INACTIVE");
  if (!kA || !kI) return { error: "need_both_tabs", have: keys, rows: [], unparsed: [], duplicates: [] };
  const a = parseCountTab(sheets[kA], "ACTIVE"), b = parseCountTab(sheets[kI], "INACTIVE");
  const rows = a.rows.concat(b.rows);
  // A crew id appearing twice WITH DIFFERENT COUNTS is a defect in the FILE (Paygane, Erik: 517755 twice
  // in INACTIVE, 2 and 4). CLAUDE.md §6: flag, never pick. Neither row is imported until the file says
  // one thing. The same id twice with the SAME count (listed in both tabs) is one fact: the first row stays.
  const seen = {}, duplicates = [];
  for (const r of rows) if (r.id) (seen[r.id] = seen[r.id] || []).push(r);
  const dropId = new Set(), repeatIdx = new Set();
  for (const id of Object.keys(seen)) {
    if (seen[id].length < 2) continue;
    const counts = new Set(seen[id].map((r) => r.completed));
    if (counts.size > 1) { duplicates.push({ id, rows: seen[id] }); dropId.add(id); }
    else for (const r of seen[id].slice(1)) repeatIdx.add(r);
  }
  return {
    rows: rows.filter((r) => !dropId.has(r.id) && !repeatIdx.has(r)),
    unparsed: a.unparsed.concat(b.unparsed),
    duplicates,
    tabs: { ACTIVE: a.rows.length, INACTIVE: b.rows.length },
  };
}

// Bridge each file row to an SC agency id — THE SAME LADDER as the Contract Counter (keymanimport
// buildBridge / bridgeName: cruise-line id, full name, first word, a unique surname whose first name
// agrees, swapped columns), so the two TDG files cannot disagree about who somebody is. Until 5 Oct 2026
// this was a second, narrower copy (first word only, no first-name check), and it keyed two roster crew
// "Santos, Juan Carlos" / "Santos, Juan Miguel" on one key. Two file rows resolving to the SAME crew are
// a collision: neither is imported, both are reported (§6). Roster = [{agency_id, first_name,
// last_name, ship_crew_id}].
export function bridgeCounts(parsed, roster) {
  const bridge = buildBridge((roster || []).map((c) => ({ ...c, ship_crew_id: normId(c && c.ship_crew_id) || null })));
  const unmatched = [], resolved = [];
  for (const r of (parsed && parsed.rows) || []) {
    const [lastRaw, firstRaw = ""] = String(r.name).split(",");
    const sc = bridgeName({ km: normId(r.id), last: lastRaw.trim(), first: firstRaw.trim() }, bridge);
    if (!sc) { unmatched.push(r); continue; }
    resolved.push({ ...r, sc });
  }
  const { kept, collisions } = splitCollisions(resolved);
  for (const c of collisions) for (const e of c.rows) unmatched.push({ ...e, collision: c.sc });
  return { matched: kept, unmatched, collisions };
}

// The number the GRADE reads (psRank / psSalary — display and HR only, never a payout input).
// TDG's stated count when the file carries the crew; otherwise the pre-24-Sep rule, seeded baseline +
// full contracts derived from Counter dates, so a crew the file does not name keeps the number they
// had. `source` says which, so every screen can say where its number came from.
// `added` (Miguel, 8 Oct 2026: "so u can keep counting as seafarer keep finishing their contract from that
// moment forward .. is an addition to the number"): contracts TDG has ended SINCE the count file's as-of
// date (completedSince) ride on top of TDG's number until the next count file restates it.
export function cumulativeContracts(stated, baseline, derived, added = 0) {
  const plus = Number.isFinite(Number(added)) && Number(added) > 0 ? Number(added) : 0;
  if (typeof stated === "number" && Number.isFinite(stated)) return { n: stated + plus, source: "tdg", added: plus };
  return { n: tierContracts(baseline, derived), source: "derived", added: 0 };
}

// Contracts TDG has ENDED since the count file's as-of date, from the crew's row in the last AdvancedQuery
// (registry_snapshot): a DEBARKEDDATE after the as-of date and not in the future is one contract the count
// file could not have counted yet. 0 or 1 — the snapshot holds the crew's latest row only, so a crew who
// finishes a contract AND starts the next before a new count file arrives carries the debark of the newer
// row (the next count file restates the number either way). A debark on or before the as-of date is
// already inside TDG's count. Pure. row = { debarked_at, embarked_at } (or a bare debark date string).
export function completedSince(asOf, row, today) {
  const off = row && typeof row === "object" ? row.debarked_at || row.tdg_off : row;
  const on = row && typeof row === "object" ? row.embarked_at || null : null;
  const d = (v) => (v ? String(v).slice(0, 10) : null);
  const o = d(off), a = d(asOf), t = d(today), e = d(on);
  if (!a) return 0;
  if (!o || !/^\d{4}-\d{2}-\d{2}$/.test(o)) return keptSince(a, row, t);
  return snapshotPlus(row, o, a, t, e) + keptSince(a, row, t);
}
const isoD = (v) => (v ? String(v).slice(0, 10) : null);
const dayNum = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;
function snapshotPlus(row, o, a, t, e) {
  if (o <= a) return 0;
  if (t && o > t) return 0;
  if (e && e > o) return 0;
  // A training visit is not a contract (17 Oct 2026, visits.js): Ohji's five days on Onward never add to his count.
  if (row && typeof row === "object" && row.visit) return 0;
  return 1;
}
// THE CONTRACTS THE FILE HAS SHOWN AND FORGOTTEN COUNT TOO (Miguel, 16 Nov 2026: "Show and count them"; registry_contract).
// row.kept = [{ on, off, visit }]: each contract TDG ENDED (a debark) after the count's as-of date, not in the future, not a
// training visit, adds one — unless the crew embarked again within GAP_DAYS (21) of that debark: a transfer, one contract,
// counted when its last leg ends. Only TDG's debark counts; a contract the file merely stopped carrying adds nothing.
const TRANSFER_DAYS = 21;
// ONE CONTRACT TDG RE-DATED IS ONE CONTRACT, here as in the schedule (ship_leg_source.keptLegs, #404; 8 Dec 2026). TDG moved
// Batadlan's Voyager embark 14 -> 16 Apr and both rows are kept: a copy whose embark is within SAME_CONTRACT_DAYS of another
// row of the same crew on the same hull — the row the current file still carries (open), or a copy a later file closed —
// is that contract, never one more. k.open marks the file's own row (counted through the snapshot, never here);
// k.vessel / k.closed come from the kept record; a row without a vessel (older reads, tests) is never folded.
// = counter_sync.REDATE_DAYS since 8 Dec 2026: the schedule folds a re-dated kept copy within a month (keptLegs), so does the count
const SAME_CONTRACT_DAYS = REDATE_DAYS;
const vesselKey = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const rankOf = (k) => [k.open ? "~" : String(k.closed || ""), isoD(k.off) ? 1 : 0, isoD(k.on) || ""];
const newerThan = (a, b) => { const x = rankOf(a), y = rankOf(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
function supersededCopy(k, all) {
  const v = vesselKey(k.vessel), on = isoD(k.on); if (!v || !on) return false;
  return all.some((o) => o !== k && vesselKey(o.vessel) === v && isoD(o.on) && Math.abs(dayNum(isoD(o.on)) - dayNum(on)) <= SAME_CONTRACT_DAYS && newerThan(o, k));
}
function keptSince(a, row, t) {
  const all = row && typeof row === "object" && Array.isArray(row.kept) ? row.kept.filter(Boolean) : [];
  const kept = all.filter((k) => !k.open);
  if (!kept.length) return 0;
  // A successor that makes this a transfer (8 Dec 2026 review): a later embark within TRANSFER_DAYS of the debark that ends
  // the contract in its turn — the file's own row (running, or debarked: counted there) or a kept copy TDG debarked — and
  // never a training visit. A last leg the file closed WITHOUT a debark suppressed the first leg and was never counted itself;
  // a trainer's teaching visit 10 days after a full contract hid that contract.
  const successors = all.filter((k) => !k.visit && isoD(k.on) && (k.open || isoD(k.off))).map((k) => isoD(k.on))
    .concat(isoD(row.embarked_at || null) && !row.visit ? [isoD(row.embarked_at)] : []);
  let n = 0;
  for (const k of kept) {
    const on = isoD(k && k.on), off = isoD(k && k.off);
    if (!on || !off || !/^\d{4}-\d{2}-\d{2}$/.test(off) || off <= a || (t && off > t) || on > off || k.visit) continue;
    if (supersededCopy(k, all)) continue;
    if (successors.some((x) => x > off && dayNum(x) - dayNum(off) <= TRANSFER_DAYS)) continue;
    n++;
  }
  return n;
}

// What an apply would change. current = { sc: completed today } (from contract_count), derived =
// { sc: the console's date-derived count } for the comparison the dry-run shows.
export function diffCounts(matched, current, derived) {
  const changes = [], same = [];
  for (const m of matched) {
    const before = current && current[m.sc] != null ? current[m.sc] : null;
    const d = derived && derived[m.sc] != null ? derived[m.sc] : null;
    const row = { sc: m.sc, name: m.name, id: m.id, tab: m.tab, position: m.position, before, after: m.completed, derived: d };
    if (before === m.completed) same.push(row); else changes.push(row);
  }
  changes.sort((x, y) => (y.after - (y.before || 0)) - (x.after - (x.before || 0)));
  return { changes, same };
}
