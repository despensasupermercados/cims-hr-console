// THE MONTHLY TRAVEL DASHBOARD EMAIL — the model (pure). Miguel, 8 Dec 2026: "create an email dashboard .. something that
// allows me to make a decision .. comparison over the year .. always January to December and YTD versus budget"; "send that
// email to rita and myself .. keep the numbers .. this should be monthly"; 9 Dec 2026: "make this email the last Monday of
// the month instead". Brain recUQNMtgQWjvxoYM, recoyjQaL7mwfDFJH.
//
// It reads what the Travel tab reads (/api/travel's records + the training statement) and decides nothing new:
//   - the budget is crew travel's alone, TRAVEL_BUDGET_MO flat (CLAUDE.md §10j); shoreside and the training centre have
//     none and are shown against last year's same months;
//   - a month counts only once the workbook was loaded after it ended (coveredMonths — `closed` from /api/travel); a month
//     that ended but is not in the workbook yet is said, never counted as a $0 month;
//   - nothing here is money (§1) and nothing is reconciled (§6).
import { TRAVEL_BUDGET_MO, closedMonths } from "./travel.js";

export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const CAT_LABELS = { air: "Air", hotel: "Hotel", medical: "Medical", visa: "Visa", food: "Food", transport: "Transport", other: "Other" };
export const LINE_LABELS = { royal: "Royal Caribbean", celebrity: "Celebrity", azamara: "Azamara", ncl: "Norwegian" };
export const FORECAST_MIN_MONTHS = 3; // a run-rate from fewer covered months is not said
// A THIN MONTH (9 Dec 2026). The workbook's load date says a month is IN the file, not that it is posted: on 8 Dec 2026 the
// 2026 workbook listed October (22 crew movements) and November (25) with almost no cost typed - $1,762 and $156 against
// $6,564 to $15,655 in every month before. Counted as budget months they read "34% under budget". So the LAST months on
// file, walking back from the end, are thin while each is under THIN_SHARE of the median of the months before it (at least
// THIN_MIN_BASE of them): shown with their figure, marked, and left out of every total and of the budget, like a month not
// loaded. Only the tail: a low month with posted months after it is a real month. The email says so; nothing is corrected (S6).
export const THIN_SHARE = 0.3;
export const THIN_MIN_BASE = 3;
const median = (a) => { const b = a.slice().sort((x, y) => x - y), n = b.length; return n ? (n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2) : 0; };
// A month at the end with NO crew row at all is not posted either, whatever came before it (bug hunt, 14 Dec 2026): a new
// year's workbook sent in February with January's sheet still empty read "100% under budget, Jan" — the ratio above cannot
// judge the year's first months. `moves` = crew rows per month (optional).
export function postedMonths(actuals, loaded, moves = null) {
  let n = Math.max(0, Math.min(loaded, actuals.length));
  while (n > 0 && moves && !moves[n - 1]) n--;
  while (n > THIN_MIN_BASE && actuals[n - 1] < THIN_SHARE * median(actuals.slice(0, n - 1))) n--;
  return n;
}

// The Travel tab's own thresholds (worker.js tvDecisions), so the email and the page flag the same things.
export const BILL_CATS = [["air", "Air"], ["hotel", "Hotel"], ["medical", "Medical"], ["visa", "Visa"]];
export const GAP_MIN = 150;        // a bill-vs-workbook gap under this is rounding or a fee (TV_GAP_MIN)
export const GROW_MIN = 1000;      // the category up most on last year: at least this much…
export const GROW_SHARE = 0.2;     // …and at least this share
export const OUTLIER_X = 2.5;      // a single movement this many times the usual one
export const OUTLIER_TOP = 5;

const r2 = (n) => Math.round((+n || 0) * 100) / 100;
const iso = (d) => d.toISOString().slice(0, 10);

// The last Monday of the month `today` (ISO date) falls in, as an ISO date.
export function lastMondayOfMonth(today) {
  const y = +String(today).slice(0, 4), m = +String(today).slice(5, 7);
  const d = new Date(Date.UTC(y, m, 0)); // the month's last day
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); // back to Monday (Mon = 1)
  return iso(d);
}

// The year the email reports on: the year of the last month that ENDED. A January send closes the year just finished
// ("always January to December"), February onwards reads the running year.
export function reportYear(today) {
  const y = +String(today).slice(0, 4), m = +String(today).slice(5, 7);
  return m === 1 ? y - 1 : y;
}

const sum = (rows, f) => r2(rows.reduce((a, r) => a + (+f(r) || 0), 0));
const byMonthOf = (rows) => { const out = Array(12).fill(0); for (const r of rows) if (r.month >= 1 && r.month <= 12) out[r.month - 1] += +r.total || 0; return out.map(r2); };
const countByMonth = (rows) => { const out = Array(12).fill(0); for (const r of rows) if (r.month >= 1 && r.month <= 12) out[r.month - 1] += 1; return out; };

// TDG's bill per month, as the Travel tab reads it (sgaBillOf): a month's LINES when the bill's lines are on file, else its
// SUMMARY row; medical includes the repatriation column. sga = /api/sga's object ({ lines, summary }).
export function billMonths(sga, year) {
  const L = ((sga && sga.lines) || []).filter((l) => +l.year === year), SM = ((sga && sga.summary) || []).filter((r) => +r.year === year);
  const lineMonths = new Set(L.map((l) => +l.month));
  const months = [...new Set([...lineMonths, ...SM.map((r) => +r.month)])].filter((m) => m >= 1 && m <= 12).sort((a, b) => a - b);
  const val = (row, k) => (+row[k] || 0) + (k === "medical" ? (+row.medical_repat || 0) : 0);
  const sumOf = (m, k) => {
    if (lineMonths.has(m)) return L.filter((l) => +l.month === m).reduce((a, l) => a + val(l, k), 0);
    const r = SM.find((x) => +x.month === m); return r ? val(r, k) : 0;
  };
  return { months, sum: sumOf };
}

// travel = /api/travel's object ({ records, closed, workbookAsOf, budgetMo, today }); training = training_cost rows;
// sga = /api/sga's object (TDG's bill; optional); today = the run's ISO date (defaults to travel.today).
export function buildTravelMonthly({ travel, training = [], sga = null, today }) {
  const day = String(today || (travel && travel.today) || "").slice(0, 10);
  const year = reportYear(day), prev = year - 1;
  const budgetMo = (travel && travel.budgetMo) || TRAVEL_BUDGET_MO;
  const ended = closedMonths(day, year);                       // months of `year` that have ended
  const closedMap = (travel && travel.closed) || {};
  // …and are in the workbook. A year /api/travel has no row for has NO workbook loaded (bug hunt, 14 Dec 2026): it read as
  // every finished month loaded, so February 2027 with only the 2026 workbook on file said "100% under budget, Jan" and the
  // reminder found nothing missing.
  const loaded = Math.min(ended, closedMap[year] != null ? +closedMap[year] : 0);
  const asOf = (travel && travel.workbookAsOf && travel.workbookAsOf[year]) || null;
  const recs = ((travel && travel.records) || []).filter((r) => r && (r.year === year || r.year === prev));
  const of = (y, kind) => recs.filter((r) => r.year === y && (r.kind || "crew") === kind);
  const crewY = of(year, "crew"), crewP = of(prev, "crew"), shoreY = of(year, "shoreside"), shoreP = of(prev, "shoreside");

  // ---- crew travel, month by month
  const mY = byMonthOf(crewY), mP = byMonthOf(crewP), nY = countByMonth(crewY), nP = countByMonth(crewP);
  const covered = postedMonths(mY, loaded, nY); // …and are posted (the thin tail, and a tail with no crew row, left out)
  const inCov = (r) => r.month >= 1 && r.month <= covered;
  const months = MONTH_NAMES.map((name, i) => {
    const state = i < covered ? "covered" : i < loaded ? "thin" : i < ended ? "not_loaded" : "open";
    return { month: i + 1, name, actual: mY[i], prev: mP[i], moves: nY[i], prevMoves: nP[i], state,
      variance: state === "covered" ? r2(budgetMo - mY[i]) : null };
  });
  const cov = months.slice(0, covered);
  const ytd = r2(cov.reduce((a, m) => a + m.actual, 0)), ytdBudget = r2(budgetMo * covered), ytdPrev = r2(cov.reduce((a, m) => a + m.prev, 0));
  const moves = cov.reduce((a, m) => a + m.moves, 0), movesPrev = cov.reduce((a, m) => a + m.prevMoves, 0);
  const overMonths = cov.filter((m) => m.variance < 0).map((m) => m.name);
  const forecast = covered >= FORECAST_MIN_MONTHS && covered < 12 ? r2(ytd + (ytd / covered) * (12 - covered)) : (covered === 12 ? ytd : null);

  // ---- where it goes (covered months, like for like with last year)
  const cy = crewY.filter(inCov), cp = crewP.filter(inCov);
  const cats = Object.keys(CAT_LABELS).map((k) => ({ key: k, label: CAT_LABELS[k], amount: sum(cy, (r) => r[k]), prev: sum(cp, (r) => r[k]) }))
    .filter((c) => c.amount || c.prev).sort((a, b) => b.amount - a.amount);
  const lineOf = (r) => (LINE_LABELS[String(r.client || "").toLowerCase()] ? String(r.client).toLowerCase() : "none");
  const lines = Object.keys(LINE_LABELS).map((k) => ({ key: k, label: LINE_LABELS[k], amount: sum(cy.filter((r) => lineOf(r) === k), (r) => r.total), prev: sum(cp.filter((r) => lineOf(r) === k), (r) => r.total) }))
    .filter((l) => l.amount || l.prev);
  // Last year's rows carry a cruise line only where TDG's bill placed them (the 2025 workbook has no ship, and the bill on
  // file starts in July 2025), so last year's column is short by what the bill never placed. Night watch, 11 Dec 2026: on the
  // first send (28 Dec) $67,548 of Jan–May 2025 (52% of last year's Jan–Oct) had no line, and every line read as up on 2025
  // while crew travel was down. The unplaced money is counted on both sides, so each column adds up to its crew total.
  const unplaced = sum(cy.filter((r) => lineOf(r) === "none"), (r) => r.total);
  const unplacedPrev = sum(cp.filter((r) => lineOf(r) === "none"), (r) => r.total);
  const shipMap = new Map();
  for (const r of cy) if (r.ship) shipMap.set(r.ship, (shipMap.get(r.ship) || 0) + (+r.total || 0));
  const ships = [...shipMap].map(([ship, amount]) => ({ ship, amount: r2(amount) })).sort((a, b) => b.amount - a.amount).slice(0, 6);

  // ---- shoreside (no budget: the year against last year)
  const sy = shoreY.filter(inCov), sp = shoreP.filter(inCov);
  const pMap = new Map();
  for (const r of sy) pMap.set(r.crew_name, (pMap.get(r.crew_name) || 0) + (+r.total || 0));
  const shoreTotal = sum(sy, (r) => r.total);
  const people = [...pMap].map(([name, amount]) => ({ name, amount: r2(amount), share: shoreTotal ? amount / shoreTotal : 0 })).sort((a, b) => b.amount - a.amount);

  // ---- training centre (TDG's statement; its own months on file, never the workbook's)
  const trOf = (y) => (training || []).filter((t) => +t.year === y && +t.month >= 1 && +t.month <= 12);
  const trY = trOf(year), trMonths = trY.length ? Math.max(...trY.map((t) => +t.month)) : 0;
  const trP = trOf(prev).filter((t) => +t.month <= trMonths);
  const trLine = (rows) => ({ rental: sum(rows, (t) => t.rental), utilities: sum(rows, (t) => t.utilities), hotel: sum(rows, (t) => t.hotel), air: sum(rows, (t) => t.air), other: sum(rows, (t) => (+t.other || 0) + (+t.bank_charge || 0)), total: sum(rows, (t) => t.total) });

  // ---- what decides: what is left a month, the category up most on last year, the movements far above the usual
  const leftPerMonth = covered > 0 && covered < 12 ? r2((budgetMo * 12 - ytd) / (12 - covered)) : null;
  let driver = null;
  for (const c of cats) { const d = c.amount - c.prev; if (c.prev > 0 && d >= GROW_MIN && d / c.prev >= GROW_SHARE && (!driver || d > driver.more)) driver = { key: c.key, label: c.label, amount: c.amount, prev: c.prev, more: r2(d), pct: d / c.prev }; }
  const paid = cy.filter((r) => (+r.total || 0) > 0), usual = median(paid.map((r) => +r.total));
  const far = usual > 0 ? paid.filter((r) => +r.total > OUTLIER_X * usual).sort((a, b) => b.total - a.total) : [];
  const outliers = { usual: r2(usual), limit: r2(usual * OUTLIER_X), count: far.length,
    rows: far.slice(0, OUTLIER_TOP).map((r) => ({ name: r.crew_display || r.crew_name, month: r.month, ship: r.ship || null, total: r2(r.total) })) };

  // ---- TDG's bill beside the workbook (the audited number beside the operational one; nothing is reconciled, S6)
  let bill = null;
  if (sga) {
    const B = billMonths(sga, year), onBill = B.months.filter((m) => m <= ended);
    const wb = (m, k) => crewY.filter((r) => r.month === m).reduce((a, r) => a + (+r[k] || 0), 0);
    const both = onBill.filter((m) => m <= covered);                 // billed AND posted: the comparison
    const rows = BILL_CATS.map(([k, label]) => {
      const b = r2(both.reduce((a, m) => a + B.sum(m, k), 0)), w = r2(both.reduce((a, m) => a + wb(m, k), 0));
      return { key: k, label, bill: b, workbook: w, gap: r2(w - b), flag: Math.abs(w - b) >= GAP_MIN };
    });
    const four = (m, f) => r2(BILL_CATS.reduce((a, [k]) => a + f(m, k), 0));
    bill = { months: both.map((m) => MONTH_NAMES[m - 1]), rows,
      label: both.length ? (both.length === 1 ? MONTH_NAMES[both[0] - 1] : MONTH_NAMES[both[0] - 1] + "\u2013" + MONTH_NAMES[both[both.length - 1] - 1]) : "",
      contiguous: both.length > 0 && both[both.length - 1] - both[0] + 1 === both.length,
      // a month TDG billed that the workbook has not posted: the bill's own travel figure, as evidence
      ahead: onBill.filter((m) => m > covered).map((m) => ({ name: MONTH_NAMES[m - 1], bill: four(m, B.sum), workbook: four(m, wb) })),
      // a posted month with no bill on file yet
      missing: cov.filter((x) => !onBill.includes(x.month) && x.actual > 0).map((x) => x.name) };
  }

  const under = r2(ytdBudget - ytd);
  return {
    today: day, year, prev, budgetMo, budgetYear: r2(budgetMo * 12), ended, covered, workbookAsOf: asOf,
    coveredLabel: covered ? (covered === 1 ? "Jan" : "Jan–" + MONTH_NAMES[covered - 1]) : "",
    loaded, notLoaded: months.filter((m) => m.state === "not_loaded").map((m) => m.name), thin: months.filter((m) => m.state === "thin").map((m) => m.name),
    crew: { months, ytd, ytdBudget, under, pct: ytdBudget ? under / ytdBudget : 0, ytdPrev, moves, movesPrev,
      perMove: moves ? r2(ytd / moves) : null, perMovePrev: movesPrev ? r2(ytdPrev / movesPrev) : null,
      overMonths, forecast, fullPrev: r2(mP.reduce((a, b) => a + b, 0)) },
    cats, lines, unplaced, unplacedPrev, ships, leftPerMonth, driver, outliers, bill,
    shoreside: { total: shoreTotal, prev: sum(sp, (r) => r.total), prevFull: sum(shoreP, (r) => r.total), people },
    training: { months: trMonths, monthsLabel: trMonths ? (trMonths === 1 ? "Jan" : "Jan–" + MONTH_NAMES[trMonths - 1]) : "", now: trLine(trY), prev: trLine(trP) },
  };
}

// What is kept each month so a later year can be read against this one (Miguel: "keep the numbers"): the figures, no names.
export function snapshotOf(model) {
  return {
    today: model.today, year: model.year, covered: model.covered, workbookAsOf: model.workbookAsOf, budgetMo: model.budgetMo,
    crew: { months: model.crew.months.map((m) => ({ month: m.month, actual: m.actual, moves: m.moves, state: m.state })), ytd: model.crew.ytd, ytdBudget: model.crew.ytdBudget, forecast: model.crew.forecast },
    cats: model.cats.map((c) => ({ key: c.key, amount: c.amount })), lines: model.lines.map((l) => ({ key: l.key, amount: l.amount })),
    shoreside: model.shoreside.total, training: { months: model.training.months, total: model.training.now.total },
  };
}
