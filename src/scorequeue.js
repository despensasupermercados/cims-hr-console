// Score-queue window classifier — pure, testable. The Contributor Scoring window shows the crew
// whose contracts just ended or are about to end (the ones that need scoring). Given a crew's
// effective sign-off date, classify it relative to `today`:
//   "recent"   -> signed off within the last `days` (inclusive of today)
//   "upcoming" -> signing off within the next `days`
//   null       -> outside both windows or unparseable
// Default window = 14 days each side.

import { GAP_DAYS } from "./contracts.js";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

// Whole days from a -> b (b minus a), both ISO 'YYYY-MM-DD'. null if either is unparseable.
export function dayDiff(a, b) {
  if (!ISO.test(a || "") || !ISO.test(b || "")) return null;
  const da = new Date(a + "T00:00:00Z"), db = new Date(b + "T00:00:00Z");
  if (isNaN(da) || isNaN(db)) return null;
  return Math.round((db - da) / 86400000);
}

export function classifyWindow(signOff, today, days = 14) {
  const d = dayDiff(today, signOff); // signOff - today
  if (d === null) return null;
  if (d <= 0 && d >= -days) return "recent";   // already off, within the trailing window
  if (d > 0 && d <= days) return "upcoming";    // about to go off, within the leading window
  return null;
}

// A CREW'S CONTRACTS, FOR SCORING (Miguel, 17 Oct 2026, answers to the logic review). One schedule (boardLegs), grouped:
//   - A TRANSFER IS ONE CONTRACT ("One contract"): 21 days or less (contracts.GAP_DAYS) between one leg's sign-off and the
//     next leg's sign-on, on any ship, is one contract and one Score Card — Jeadrig Tuazon, Explorer 6 Jun – 23 Aug then
//     Jewel from 28 Aug, scored twice would take the count 0 -> 1 -> 2 on what TDG counts as his first contract. Legs that
//     OVERLAP are not merged: on one hull that is TDG's two files disagreeing (Quiming, §11d), never reconciled here.
//   - A TRAINING VISIT is a trip, not a contract (visits.js): never scored.
export function scoreContracts(legs, sc) {
  const L = (legs || []).filter((h) => h && h.ours && h.sc === sc && ISO.test(h.on || "") && !h.visit)
    .slice().sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
  const out = [];
  for (const h of L) {
    const cur = out[out.length - 1];
    const gap = cur && cur.off ? dayDiff(cur.off, h.on) : null;
    if (cur && !cur.current && gap != null && gap >= 0 && gap <= GAP_DAYS) {
      cur.legs.push(h); cur.off = h.off || null; cur.current = !!h.is_current; cur.held = cur.held || !!h.heldByFile;
      for (const s of shipsOf(h)) if (!cur.ships.includes(s)) cur.ships.push(s);
    } else out.push({ sc, on: h.on, off: h.off || null, ships: shipsOf(h), current: !!h.is_current, held: !!h.heldByFile, legs: [h] });
  }
  return out;
}
// WHERE A CONTRACT WITH NO SIGN-OFF DATE ENDS (bug hunt, 16 Nov 2026). Only a contract still RUNNING is open-ended. An
// ENDED one with no date (a Contract Counter row uploaded without a projected sign-off, served as history — 11 rows on
// 16 Oct 2026) was read as running to "9999": it overlapped every later date, so after the crew's first outcome every
// later contract was refused as already_scored. With no date on record it covers its sign-on day and nothing after.
// a leg's ships: a transfer inside the contract carries its first ship (`transferFrom`, Tuazon: Explorer then Jewel — 14 Dec 2026)
const shipsOf = (h) => [h.transferFrom, h.ship].filter((x, i, a) => x && a.indexOf(x) === i);
const endOf = (c) => c.off || (c.current || c.is_current ? "9999" : c.on);
const covered = (c, outcomes) => (outcomes || []).some((o) => o && o.span_start && o.span_end && c.on <= o.span_end && endOf(c) >= o.span_start);
// Ended: TDG's word, Rita's or a card's sign-off that has passed — never a contract still current (held by TDG's On board,
// or past a PROJECTED sign-off: overdue, not gone, §10d).
const endedBy = (c, today) => !c.current && !!c.off && c.off <= today;

// THE CONTRACT THE SCORE CARD OPENS ON. Since 17 Oct 2026 ("After sign-off, oldest first"): the OLDEST ended contract
// nobody has scored, within SCORE_RECENT_DAYS (older ones are the baseline's, §10c); else the one running now (shown,
// not committable until its sign-off); else the most recent; else the next. The night watch's first cut (same morning)
// opened a running contract that ends sooner before an older unscored one — Miguel chose the order the other way.
export const SCORE_RECENT_DAYS = 180;
export function defaultScoreLeg(legs, sc, today, opts = {}) {
  const outcomes = (opts && opts.outcomes) || [];
  const C = scoreContracts(legs, sc);
  const shape = (c) => (c ? { on: c.on, off: c.off, ship: c.ships.join(", ") || null } : null);
  const open = C.filter((c) => endedBy(c, today) && !covered(c, outcomes) && dayDiff(c.off, today) <= SCORE_RECENT_DAYS);
  if (open.length) return { leg: shape(open[0]), contract: open[0], why: "ended_unscored" };
  const current = C.filter((c) => c.on <= today && !endedBy(c, today)).pop() || null;
  if (current) return { leg: shape(current), contract: current, why: current.held ? "held" : "current" };
  const past = C.filter((c) => endedBy(c, today)).pop() || null;
  if (past) return { leg: shape(past), contract: past, why: "ended" };
  const next = C.find((c) => c.on > today) || null;
  return { leg: shape(next), contract: next, why: next ? "next" : "none" };
}

// MAY THIS SPAN BE COMMITTED? (Miguel, 17 Oct 2026). null = yes; else { error, ... } in the page's words:
//   not_ended     — the sign-off has not come ("After sign-off");
//   held_by_tdg   — TDG still lists the crew On board past the sign-off ("Wait for TDG": Belhida, Apex, 7 Oct);
//   still_aboard  — the contract is still running per the schedule (past a projected sign-off: overdue, not gone);
//   visit         — a training visit is not a contract;
//   older_first   — an older ended contract within SCORE_RECENT_DAYS has no outcome yet ("oldest first");
//   already_scored — an outcome already covers part of these dates: one outcome per contract. The exact span is the
//                    commit's duplicate path (returns the outcome, pays nothing); a span moved by a day used to slip past
//                    it and pay the contract twice (Radiance: the Counter's 6 Mar contract and the file's 5 Oct one).
//   span_invalid  — a date that is not an ISO day (27 Oct 2026 review: "2026-7-1" passed every check above, because the
//                    route compared strings and this function stepped aside for a non-ISO span; a blank span is still the
//                    route's span_required);
//   transfer_partial — the span covers only part of a transfer (one Score Card, Miguel 17 Oct 2026: "One contract"); the
//                    running case was refused as still_aboard, an ENDED transfer could be committed leg by leg (27 Oct 2026).
// already_scored is contract-aware (27 Oct 2026): an outcome overlapping ANY leg of the contract the span belongs to blocks,
// not only one overlapping the typed dates — the other leg of a scored transfer used to be committable as a second outcome.
//   out_of_order  — (8 Dec 2026 review) a span that ends before the start of an outcome already recorded for the crew: the
//                    count steps from the LAST committed outcome (crewCount), so an older contract typed after a newer one
//                    stepped the count a second time and paid the next ladder step (Apex scored after Edge: 3 -> 4 -> 5);
//   no_contract   — (8 Dec 2026 review) a span that is none of the crew's contracts on the schedule (a holiday between two
//                    contracts was committable: count + 1 and a payout); a crew the board knows nothing of is left as before;
//   span_invalid  — also a day the calendar does not have ("2026-09-31") and a sign-off before the sign-on.
//   handover_open — (Miguel, 8 Dec 2026: "Block until both are in") a contract that needs HON's signed handover (sign-off on or
//                    after HON_FROM) is committed only once its window has closed, the day after sign-off + 10 days: before
//                    that the card read 0 for a handover still allowed to come;
//   audit_pending — an audit REQUESTED in the contract (sent, not cancelled, not a TEST) that Dexter has not graded yet: the card
//                    read "no audit in this contract: full points" while one was being graded.
// opts.pendingAudits = [{ requested_at, ship }] (the commit route and the card read them; pure here).
export const HANDOVER_WAIT_DAYS = 10;
const HANDOVER_FROM = "2026-11-01";   // = bonus.HON_FROM (scorequeue never imports bonus.js)
const blank = (v) => !String(v == null ? "" : v).trim();
const realDay = (d) => ISO.test(d) && !isNaN(Date.parse(d + "T00:00:00Z")) && new Date(d + "T00:00:00Z").toISOString().slice(0, 10) === d;
export function commitBlock(legs, sc, today, outcomes, spanStart, spanEnd, opts = {}) {
  if (blank(spanStart) || blank(spanEnd)) return null;                       // the route's span_required answers a blank span
  if (!realDay(spanStart) || !realDay(spanEnd) || spanEnd < spanStart) return { error: "span_invalid" };
  const C = scoreContracts(legs, sc);
  const mine = C.filter((c) => c.on <= spanEnd && endOf(c) >= spanStart);
  const reach = mine.reduce((r, c) => ({ on: c.on < r.on ? c.on : r.on, off: endOf(c) > r.off ? endOf(c) : r.off }), { on: spanStart, off: spanEnd });
  const prior = (outcomes || []).find((o) => o && o.span_start && o.span_end && reach.on <= o.span_end && reach.off >= o.span_start);
  if (prior) return { error: "already_scored", on: prior.span_start, off: prior.span_end };
  const latest = (outcomes || []).filter((o) => o && o.span_start).sort((a, b) => (a.span_start < b.span_start ? 1 : -1))[0];
  if (latest && spanEnd < latest.span_start) return { error: "out_of_order", on: latest.span_start, off: latest.span_end };
  if (spanEnd > today) return { error: "not_ended", off: spanEnd };
  // THE WAITS READ THE CONTRACT, NOT THE TYPED DATES (bug hunt 14 Dec 2026, MONEY §1): a span typed to end before the
  // contract did dodged handover_open and audit_pending (Edge, 1 Jul – 30 Nov, typed to 20 Nov) — `reach` is the typed span
  // widened to the contract(s) it touches (a running one is refused below as still_aboard, whatever was typed).
  const known = /^9999/.test(reach.off) ? spanEnd : reach.off;
  const all = (legs || []).filter((h) => h && h.ours && h.sc === sc && ISO.test(h.on || ""));
  const hits = all.filter((h) => h.on <= spanEnd && endOf(h) >= spanStart);
  if (hits.length && hits.every((h) => h.visit)) return { error: "visit" };
  // the board knows this crew's contracts and the dates are none of them; a crew the board knows nothing of is left to the
  // commit's own checks, as before
  if (C.length && !mine.length) return { error: "no_contract" };
  // ONE OUTCOME, ONE CONTRACT (17 Oct 2026): a span across two contracts one after the other stepped the count once for both
  // (bug hunt 14 Dec 2026). Two that OVERLAP are TDG's two files on one contract (Radiance, §11d): one outcome, as before.
  const apart = mine.find((a, i) => mine.some((b, j) => j > i && (endOf(a) < b.on || endOf(b) < a.on)));
  if (apart) return { error: "two_contracts", on: mine[0].on, off: endOf(mine[mine.length - 1]), ship: mine.map((c) => c.ships.join(", ")).join(" · ") };
  const held = mine.find((c) => c.held);
  if (held) return { error: "held_by_tdg", on: held.on, off: held.off, ship: held.ships.join(", ") };
  const running = mine.find((c) => c.current);
  if (running) return { error: "still_aboard", on: running.on, off: running.off, ship: running.ships.join(", ") };
  const part = mine.find((c) => c.legs.length > 1 && c.legs.some((l) => l.on > spanEnd || (l.off && l.off < spanStart)));
  if (part) return { error: "transfer_partial", on: part.on, off: part.off, ship: part.ships.join(", ") };
  const older = C.find((c) => endedBy(c, today) && c.off < spanStart && !mine.includes(c) && !covered(c, outcomes) && dayDiff(c.off, today) <= SCORE_RECENT_DAYS);
  if (older) return { error: "older_first", on: older.on, off: older.off, ship: older.ships.join(", ") };
  const cEnd = known, cOn = reach.on;
  if (cEnd >= HANDOVER_FROM && dayDiff(cEnd, today) <= HANDOVER_WAIT_DAYS) {
    const from = new Date(Date.parse(cEnd + "T00:00:00Z") + (HANDOVER_WAIT_DAYS + 1) * 864e5).toISOString().slice(0, 10);
    return { error: "handover_open", off: cEnd, from };
  }
  const pend = (opts.pendingAudits || []).find((a) => a && a.requested_at && String(a.requested_at).slice(0, 10) >= cOn && String(a.requested_at).slice(0, 10) <= cEnd);
  if (pend) return { error: "audit_pending", on: String(pend.requested_at).slice(0, 10), ship: pend.ship || "" };
  return null;
}
