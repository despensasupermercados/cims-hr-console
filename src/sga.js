// TDG's Statement of General Account workbook ("DG3 SGA EXCEL <month>.xlsx") — pure parsers.
//
// Miguel, 15 Oct 2026: the SGA is the AUDITED number for seafarer cost; Rita's travel workbook is the operational one;
// the console shows where they disagree, and Rita types less over time. The workbook is TDG's own working file
// (~212 sheets; one "SOA <code><n>" sheet per crew statement). Two sheets carry what the console needs:
//
//   SUMMARY MANNING   one row per crew per ship for the month, TDG's ref "SYS-2026-09-39-02" (ship code, year, month,
//                     SGA number, sequence), the crew's name, the vessel, and every cost column — HOME ALLOTMENT, MANNING /
//                     AGENCY FEE, SOCIAL COSTS, JOINING FEE, ACCOUNTING FEE, TRAVEL / PLANEFARE, MEDICAL, VISA, HOTEL, HMO,
//                     TRANSPORTATION, REFUND, BANK CHARGE … and AMOUNT. Columns MOVE month to month (September 2026 gained
//                     ID NUMBER / NATIONALITY / HMO; August had none), so they are found by HEADER TEXT, never by position.
//   2026 SUMMARY TRAINREL (hidden)  the training-related costs by month and category — RENTAL FEE, UTILITIES, HOTEL,
//                     PLANEFARE, OTHER EXPENSES, BANK CHARGES — and a TOTAL per month that equals the "TRAINING RELATED
//                     COSTS <month>.pdf" statement to the cent (September 2026: 843.94 / 228.05 / 1,374.09 / 2,109.03 /
//                     1,399.83 = 5,954.94). The PDF itself is a scan with no text; the Excel is read instead.
//
// Input is the same shape the Travel upload sends: { sheetName: rows2D } with raw cell values (numbers or strings such as
// " 1,169.60 ", "$5,028.73", " -   ", "(138.46)"). Nothing here is money in the §1 sense (the bonus); it is a reference
// read (§10b) and never an invoice source.

// Exported (27 Oct 2026) so Rita's workbook is read with the same rules: travel.js had its own reader that turned an
// accounting negative "(138.46)" into +138.46 — a refund typed in brackets became a charge.
export const num = (v) => {
  if (v == null || v === "") return 0;
  if (typeof v === "number") return isFinite(v) ? Math.round(v * 100) / 100 : 0;
  const s = String(v).trim();
  if (!s || s === "-" || /^\$?\s*-\s*$/.test(s)) return 0;
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s.replace(/[$\s]/g, ""));
  const n = Number(s.replace(/[^0-9.]/g, ""));
  if (!isFinite(n)) return 0;
  return Math.round((neg ? -n : n) * 100) / 100;
};
const txt = (v) => String(v == null ? "" : v).replace(/\s+/g, " ").trim();
const up = (v) => txt(v).toUpperCase();

// TDG's ref: "ADV-2026-09-39-01" = ship code, year, a constant "09" (TDG's code for DG3 — NOT the month: February 2026's
// refs read ADV-2026-09-32-01, found 15 Oct 2026 when the February workbook staged as September), the SGA number, the row.
// The MONTH of a bill comes from the file's name ("DG3 SGA EXCEL FEBRUARY 2026.xlsx", "MARCH'26") or its month folder —
// sgaPeriodOf — never from the ref.
// The middle group is TDG's client code, two digits until September 2026, three from October ("ADV-2026-010-40-01": every
// October line lost its ref, ship code and row number on the 8 Dec 2026 review).
export const REF_RE = /^([A-Z]{2,4})-(\d{4})-(\d{2,3})-(\d+[A-Z]?)-(\d{2})$/;
const MONTH_WORDS = { JAN: 1, JANUARY: 1, FEB: 2, FEBRUARY: 2, MAR: 3, MARCH: 3, APR: 4, APRIL: 4, MAY: 5, JUN: 6, JUNE: 6, JUL: 7, JULY: 7, AUG: 8, AUGUST: 8,
  SEP: 9, SEPT: 9, SEPTEMBER: 9, OCT: 10, OCTOBER: 10, NOV: 11, NOVEMBER: 11, DEC: 12, DECEMBER: 12 };
// A month is one of TDG's spellings, whole — never "any word that starts with MAR" (27 Oct 2026: the prefix rule read
// MARTINEZ 2026 as March and NOVO 2026 as November; a word the list lacks is no period, and a file with no period is refused).
export const monthWord = (w) => MONTH_WORDS[String(w || "").toUpperCase()] || null;
// "DG3 SGA EXCEL FEBRUARY 2026.xlsx" / "MARCH'26" / "MAY'2026" / "REVISED DG3 SGA EXCEL JULY'2026.xlsx" → { year, month, source: "name" }
export function sgaPeriodFromName(name) {
  // "NOVEMBER 2025", "JULY'2026", "MARCH'26", "AUG2025", "NOVEMBER_2025" (an upload that swapped spaces for underscores).
  // The month AFTER "SGA EXCEL" is the bill's (27 Oct 2026: "FW SGA EXCEL AUGUST 2026 sent SEP 3 2026" is August); with no
  // such marker the first month word followed by a year is read, as before.
  const base = String(name || "").replace(/\.xlsx?$/i, "");
  const tail = /sga[\s_]*excel/i.test(base) ? base.slice(base.search(/sga[\s_]*excel/i)) : base;
  // the year ends where the digits end: "NOVEMBER 2026_REVISED" (an underscore is a word character, so \b never matched
  // there and the file had no period — ignored by mail, refused on Upload; 16 Nov 2026).
  // between the month and the year: spaces / underscores and at most one of ' ’ - . ("OCTOBER’2026" from a phone, "OCT. 2026",
  // "OCTOBER-2026": no period, so the mail intake ignored the bill as no workbook — 8 Dec 2026 review)
  const re = /([A-Za-z]{3,9})[\s_]*['’.\-]?[\s_]*(\d{4}|\d{2})(?![0-9])/g;
  for (const src of tail === base ? [base] : [tail, base]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src))) {
      const month = monthWord(m[1]); if (!month) continue;
      const year = m[2].length === 2 ? 2000 + +m[2] : +m[2];
      if (year >= 2020 && year <= 2099) return { year, month, source: "name" };
    }
  }
  return null;
}
// ".../SGA/2026/02 February 2026" → { year: 2026, month: 2, source: "path" }
export function sgaPeriodFromPath(path) {
  // the folder may be followed by the file itself (".../2026/02 February 2026/DG3 SGA EXCEL.xlsx" — the sync's `path`)
  const m = /(?:^|\/)(20\d{2})\/(0[1-9]|1[0-2])\b[^/]*(?:\/[^/]*\.(?:xlsx?|pdf))?\/?$/i.exec(String(path || "").trim());
  return m ? { year: +m[1], month: +m[2], source: "path" } : null;
}
export function sgaPeriodOf(name, path) { return sgaPeriodFromName(name) || sgaPeriodFromPath(path) || null; }

// The cost columns of SUMMARY MANNING, by the words TDG puts in the header row. Order = display order.
export const SGA_COLS = [
  // HOME ALLOTMENT since November 2025; the July–October 2025 bills head the same column "BASIC PAY" (the row above it reads
  // "Allotment Total" in every month). Without it October 2025 read $24,096.85 against TDG's $79,084.61.
  ["allotment", /HOME ALLOTMENT|^BASIC PAY$/],
  ["final_pay", /FINAL PAY/],
  ["agency_fee", /MANNING FEE|AGENCY FEE/],
  ["social", /SOCIAL COST/],
  ["joining_fee", /^JOINING FEE/],
  ["accounting_fee", /ACCOUNTING FEE/],
  ["transition_fee", /TRANSITION FEE/],
  ["air", /TRAVEL ?\/ ?PLANEFARE|PLANEFARE|TRAVEL FARE/],
  ["medical", /^MEDICAL$/],
  ["medical_repat", /MEDICAL REPAT/],
  ["visa", /^VISA/],
  ["hotel", /^HOTEL/],
  ["travel_insurance", /TRAVEL INSURANCE/],
  ["reimbursement", /REIMBURSEMENT/],
  ["funeral", /FUNERAL/],
  // TRANSPORTATION, TRANSPORTATION EXPENSE, SETTLEMENT TRANSPORTATION (February 2026: $12.50 that the first cut missed)
  ["transport", /TRANSPO/],
  ["hmo", /^HMO/],
  ["cash_advance", /CASH ADVANCE/],
  ["donation", /DONATION/],
  ["refund", /^REFUND/],
  // OTHER / OTHER EXPENSES / PORT AGENT EXPENSE: TDG's catch-all column (added 15 Oct 2026, migrations/0027)
  ["other", /^OTHERS?( EXPENSES?)?$|PORT AGENT/],
  ["bank_charge", /BANK CHARGE|COURIER/],
];
export const SGA_COL_KEYS = SGA_COLS.map(([k]) => k);

// Which brand a section header names ("1. ROYAL VESSELS" → royal).
const sectionBrand = (s) => { const u = up(s); if (/ROYAL/.test(u)) return "royal"; if (/CELEBRITY/.test(u)) return "celebrity"; if (/AZAMARA/.test(u)) return "azamara"; if (/NCL|NORWEGIAN/.test(u)) return "ncl"; return null; };

// Find the header row: the one that says REF. NO. and carries the cost headers. Returns { row, cols: {key: colIndex},
// nameCol, vesselCol, amountCol, refCol } or null.
export function sgaManningHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const r = rows[i] || [];
    const refCol = r.findIndex((c) => /^REF\.? ?NO/.test(up(c)));
    if (refCol < 0) continue;
    const cols = {};
    r.forEach((c, j) => {
      const u = up(c);
      if (!u || j === refCol) return;
      for (const [key, re] of SGA_COLS) { if (cols[key] == null && re.test(u)) { cols[key] = j; break; } }
    });
    // "TRANSPORTATION" appears twice in 2026 (TRANSPORTATION, TRANSPORTATION EXPENSE); CASH ADVANCE twice too. The first
    // wins above; the later duplicates are folded into the same key when read (sgaManningRows sums every column whose
    // header matches). Keep every index per key for that:
    const all = {};
    r.forEach((c, j) => { const u = up(c); if (!u || j === refCol) return; for (const [key, re] of SGA_COLS) if (re.test(u)) { (all[key] = all[key] || []).push(j); break; } });
    const nameCols = r.map((c, j) => (/^CREW$/.test(up(c)) ? j : -1)).filter((j) => j >= 0);
    const vesselCol = r.findIndex((c) => /^VESSELS?$/.test(up(c)));
    const amountCol = r.findIndex((c) => /^AMOUNT$/.test(up(c)));
    const idCol = r.findIndex((c) => /^ID NUMBER$/.test(up(c)));
    const natCol = r.findIndex((c) => /NATIONALITY/.test(up(c)));
    if (!nameCols.length || Object.keys(all).length < 5) continue;
    return { row: i, cols: all, nameCols, vesselCol, amountCol, refCol, idCol, natCol };
  }
  return null;
}

// An Excel date serial (the workbook's DATE cell read raw by SheetJS: 46057 = 2026-02-04; the connector's text dump
// rendered the same cell as "15-Oct-26", so this only shows on a real workbook — Miguel's uploads of 15 Oct 2026 and
// the mail intake) → "YYYY-MM-DD". Anything else (TDG's own "October 01, 2026") is kept as written.
export function excelSerialToISO(v) {
  const n = typeof v === "number" ? v : /^\d{5}(\.\d+)?$/.test(txt(v)) ? +txt(v) : NaN;
  if (!(n >= 20000 && n < 80000)) return null;   // 1954 … 2119; a bill's date, never an amount
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000).toISOString().slice(0, 10);
}
// The month's SGA header: date and number ("DATE : October 01, 2026", "SGA NO. : 39-A").
export function sgaManningMeta(rows) {
  let date = null, sgaNo = null;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const r = rows[i] || [];
    for (let j = 0; j < r.length; j++) {
      const u = up(r[j]);
      if (u === "DATE" || u === "DATE:") { const raw = r.slice(j + 1).find((x) => txt(x) && txt(x) !== ":"); const v = raw instanceof Date ? raw.toISOString().slice(0, 10) : excelSerialToISO(raw) || txt(raw); if (v) date = v; }
      if (/^SGA ?NO/.test(u)) { const v = r.slice(j + 1).map(txt).find((x) => x && x !== ":"); if (v) sgaNo = v; }
    }
  }
  return { date, sgaNo };
}

// One record per crew row of SUMMARY MANNING.
//   { ref, ship_code, year, month, sga_no, seq, crew_name, vessel, brand, id_number, nationality, <cost keys>, amount }
// `year` / `month` are the FILE's period (`period` = { year, month } from sgaPeriodOf) on every row — the ref's "09" is not
// the month (see REF_RE). A row without a readable ref but with a name and an amount is kept with ref null, so nothing
// billed is dropped.
export function parseSgaManning(rows, period = {}) {
  const h = sgaManningHeader(rows || []);
  if (!h) return { meta: sgaManningMeta(rows || []), records: [], others: [], grand_total: null, error: "no_header" };
  const meta = sgaManningMeta(rows);
  const records = [], others = [];
  let brand = null, grand = null, subtotal = null;
  // BELOW THE SUBTOTAL (8 Dec 2026): October 2026's bill reads lines + the bank charge = SUBTOTAL $78,331.31, then "Less:
  // Overpayment September 2026 SGA -76,061.94" and "Bank Charge September 2026 SGA 15.00", GRAND TOTAL $2,284.37. The lines
  // were compared with the GRAND TOTAL, so a whole bill was held as "$76,046.94 too much" for 15 days. Rows between SUBTOTAL
  // and GRAND TOTAL are TDG's adjustments: kept with their own words, never a crew line.
  const adjustments = [];
  // A COST COLUMN THE CONSOLE DOES NOT KNOW (16 Nov 2026). TDG's AMOUNT is the line's total; the cost columns read by their
  // header must add up to it (every line of the 15 bills July 2025 – September 2026 does, to the cent). A new or renamed
  // column was dropped in silence while the bill still "reconciled" (AMOUNT is read on its own): the month's categories
  // came up short and nobody was told. Here: the lines that are off, the gap, and the headers nothing matched that carry money.
  const known = new Set([h.refCol, h.amountCol, h.vesselCol, h.idCol, h.natCol, ...h.nameCols, ...Object.values(h.cols).flat()].filter((j) => j >= 0));
  const head = rows[h.row] || [], extra = {};
  let colsGap = 0, colsOff = 0;
  // a cell that is a number (TDG's own number, or " 1,169.60 " / "$15.00" / "(50.00)"), never a label with digits in it
  const isNumCell = (x) => typeof x === "number" || (/\d/.test(String(x)) && !/[A-Za-z]/.test(String(x)));
  const lastNum = (r) => { for (let j = r.length - 1; j >= 0; j--) if (r[j] !== "" && r[j] != null && isNumCell(r[j])) return num(r[j]); return 0; };
  const hasNum = (r) => r.some((x) => x !== "" && x != null && isNumCell(x));
  // TDG'S "TOTAL" ROW (night watch, 18 Dec 2026): November 2026's bill reads SUBTOTAL $74,150.38 · "ADD: October SGA Balance"
  // $2,284.37 · "TOTAL" $76,434.75 · a GRAND TOTAL row with no number. The TOTAL was kept as one more adjustment and the blank
  // GRAND TOTAL read as $0, so a bill that adds up to the cent was held as "does not reconcile". The TOTAL row is TDG's total;
  // a GRAND TOTAL TDG left without a number takes it.
  let total = null;
  for (let i = h.row + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const first = txt(r.slice(0, 3).map(txt).find((x) => x) || "");
    const sb = sectionBrand(first);
    if (sb && /VESSELS/.test(up(first))) { brand = sb; continue; }
    // the GRAND TOTAL row ends the table: its last number is TDG's total; the rows after it are signatures
    const joined = r.map(up).join(" ");
    if (/GRAND TOTAL/.test(joined)) { grand = hasNum(r) || total == null ? lastNum(r) : total; break; }
    if (/(^| )SUB ?TOTAL( |$)/.test(joined)) { subtotal = lastNum(r); continue; }
    if (subtotal != null) {
      const label = txt(r.map(txt).find((x) => x && !isNumCell(x)) || "");
      const amt = lastNum(r);
      if (/^TOTAL$/i.test(label)) { if (hasNum(r)) total = amt; continue; }
      if (label && amt) adjustments.push({ label, amount: amt });
      continue;
    }
    const ref = txt(r[h.refCol]);
    const m = REF_RE.exec(ref);
    const name = txt(h.nameCols.map((j) => r[j]).find((x) => txt(x)));
    // AMOUNT is a merged header too: October 2026's sits two cells left of its numbers, so every line read blank and fell
    // back to the sum of its columns — the unknown-column guard could never fire. The cell under it, else the first number
    // up to three cells right of it under a BLANK header (the merged cell's span; a column with a header of its own is a
    // cost column, known or not — 8 Dec 2026 review).
    const amount = h.amountCol >= 0 ? (() => {
      for (let j = h.amountCol; j <= h.amountCol + 3; j++) {
        if (j > h.amountCol && txt(head[j])) continue;
        const x = r[j]; if (x !== "" && x != null && isNumCell(x)) return num(x);
      }
      return 0;
    })() : null;
    if (/^OTHERS?$/.test(up(first))) {
      // "OTHERS  Bank Charge - August 2026 SGA  15.00": a line that is nobody's; the amount is the row's last number
      const label = txt(r.map(txt).find((x) => x && !/^OTHERS?$/i.test(x) && !isNumCell(x)) || "Others");
      others.push({ label, amount: amount || lastNum(r) });
      continue;
    }
    // a crew line carries TDG's ref; without one it must at least name someone AND bill something (a signature row does not)
    // ...or carry any figure in a cost column: a line billed and refunded in the same month nets to 0 and was dropped with its
    // columns (bug hunt 14 Dec 2026, defensive). NOT the November 2025 gap first blamed on it: that bill reverses the fees on
    // Joseph's own line (CCO-2026-09-29-02) and its summary sheet calls the same money a refund — nothing was dropped.
    const anyCost = Object.values(h.cols).flat().some((j) => j >= 0 && r[j] !== "" && r[j] != null && isNumCell(r[j]) && num(r[j]) !== 0);
    if (!m && !(name && (amount || lastNum(r) || anyCost))) continue;
    // VESSELS is a merged header: the hull sits under it or one to three cells to its right (September 2026: one right)
    const vessel = h.vesselCol >= 0 ? txt(r.slice(h.vesselCol, h.vesselCol + 4).map(txt).find((x) => x && !isNumCell(x)) || "") || null : null;
    const rec = { ref: m ? ref : null, ship_code: m ? m[1] : null, year: period.year || null, month: period.month || null,
      sga_no: m ? m[4] : (meta.sgaNo || null), seq: m ? +m[5] : null, crew_name: name || null, vessel,
      brand, id_number: h.idCol >= 0 ? txt(r[h.idCol]) || null : null, nationality: h.natCol >= 0 ? txt(r[h.natCol]) || null : null };
    let sum = 0;
    for (const key of SGA_COL_KEYS) { const v = (h.cols[key] || []).reduce((a, j) => a + num(r[j]), 0); rec[key] = Math.round(v * 100) / 100; sum += v; }
    rec.amount = amount != null && amount !== 0 ? amount : Math.round(sum * 100) / 100;
    rec.cols_sum = Math.round(sum * 100) / 100;
    if (!rec.crew_name && !rec.amount) continue;
    records.push(rec);
    if (Math.abs(rec.amount - rec.cols_sum) >= 0.05) {
      colsOff++; colsGap += rec.amount - rec.cols_sum;
      head.forEach((c, j) => { if (!known.has(j) && txt(c) && isNumCell(r[j] == null ? "" : r[j]) && num(r[j]) !== 0) extra[j] = (extra[j] || 0) + num(r[j]); });
    }
  }
  const unknown_cols = Object.keys(extra).map((j) => ({ header: txt(head[j]), total: Math.round(extra[j] * 100) / 100 })).filter((x) => x.total !== 0);
  return { meta, records, others, grand_total: grand, subtotal, adjustments, cols_off: colsOff, cols_gap: Math.round(colsGap * 100) / 100, unknown_cols };
}

// The training sheet ("2026 SUMMARY TRAINREL"): blocks headed by a year cell, then month rows, then TOTAL.
// Returns [{ year, month, rental, utilities, hotel, air, other, bank_charge, total }], one per month with any amount.
const MONTHS = { JANUARY: 1, FEBRUARY: 2, MARCH: 3, APRIL: 4, MAY: 5, JUNE: 6, JULY: 7, AUGUST: 8, SEPTEMBER: 9, OCTOBER: 10, NOVEMBER: 11, DECEMBER: 12 };
export const TRAIN_COLS = [
  ["rental", /RENTAL/], ["utilities", /UTILIT/], ["hotel", /^HOTEL$/], ["air", /PLANEFARE|AIR ?FARE|TRAVEL/], ["other", /OTHER/], ["bank_charge", /BANK/],
  ["training_related", /^TRAINING RELATED/],
];
export function parseSgaTraining(rows) {
  const out = [];
  let year = null, cols = null, totalCol = -1, summaryBlock = false;
  for (const r0 of rows || []) {
    const r = r0 || [];
    const a = up(r[0]);
    if (/^20\d\d$/.test(a)) {
      year = +a; cols = {}; totalCol = -1;
      r.forEach((c, j) => { const u = up(c); if (!u || j === 0) return; if (/^TOTAL$/.test(u)) { totalCol = j; return; } for (const [k, re] of TRAIN_COLS) if (cols[k] == null && re.test(u)) { cols[k] = j; break; } });
      // Two block shapes share the sheet. The 2026 block is the training centre BY CATEGORY (RENTAL FEE, UTILITIES, HOTEL,
      // PLANEFARE, OTHER …, TOTAL). The 2025 block is the WHOLE SGA by category (HOME ALLOTMENT … HOTEL … TRAINING RELATED,
      // TOTAL): there the month's training figure is the TRAINING RELATED column alone, and its HOTEL is the crew's hotels,
      // not the centre's. The block decides by its header, never row by row.
      summaryBlock = cols.training_related != null;
      continue;
    }
    if (!year || !cols) continue;
    const m = MONTHS[a];
    if (!m) continue;
    const rec = { year, month: m };
    if (summaryBlock) {
      rec.total = num(r[cols.training_related]);
      rec.summary_only = true;
      if (!rec.total) continue;
      out.push(rec); continue;
    }
    let sum = 0;
    for (const [k] of TRAIN_COLS) { if (k === "training_related") continue; const v = cols[k] != null ? num(r[cols[k]]) : 0; rec[k] = v; sum += v; }
    rec.total = totalCol >= 0 ? num(r[totalCol]) : Math.round(sum * 100) / 100;
    if (!rec.total && !sum) continue;
    out.push(rec);
  }
  return out;
}

// Roll-ups the console shows: per month per brand, per crew, by category.
export function summarizeSga(records) {
  const byMonth = {}, byBrand = {}, byCat = {};
  let total = 0;
  for (const r of records || []) {
    const k = r.year + "-" + String(r.month).padStart(2, "0");
    byMonth[k] = Math.round(((byMonth[k] || 0) + r.amount) * 100) / 100;
    byBrand[r.brand || "other"] = Math.round(((byBrand[r.brand || "other"] || 0) + r.amount) * 100) / 100;
    for (const c of SGA_COL_KEYS) if (r[c]) byCat[c] = Math.round(((byCat[c] || 0) + r[c]) * 100) / 100;
    total += r.amount;
  }
  return { total: Math.round(total * 100) / 100, rows: (records || []).length, crew: new Set((records || []).map((r) => r.crew_name)).size, byMonth, byBrand, byCat };
}

// The manning sheet's name, as TDG has spelled it: "SUMMARY MANNING", "SUMMARY MANNIING" (July–August 2025), "SEPTEMBER
// SUMMARY MANNING" (September 2025) — never the hidden "SUMMARY MANNIING (2)", a CODE / PARTICULARS / REF. NO. / AMOUNT
// summary that sits in every workbook and has no CREW column. One regex for the page, the mail intake, the inbox and here.
export const MANNING_SHEET_RE = /SUMMARY MANN?I+NG(?! *\(\d+\))/i;
export const isManningSheet = (n) => MANNING_SHEET_RE.test(String(n || ""));

// Find the sheets by their job, whatever TDG called them this month.
export function pickSgaSheets(sheets) {
  const names = Object.keys(sheets || {});
  // Several names may qualify: the one whose rows carry the REF. NO. + CREW header is the manning sheet; else the first.
  const manningNames = names.filter((n) => isManningSheet(n));
  const manning = manningNames.find((n) => Array.isArray(sheets[n]) && sheets[n].length && sgaManningHeader(sheets[n])) || manningNames[0] || null;
  const training = names.find((n) => /TRAINREL/i.test(n)) || names.find((n) => /^TRAINING$/i.test(n.trim())) || null;
  // "2026 SUMMARY (2)": the whole SGA by month and category — 2025 whole, the current year to the bill's month
  const summary = names.find((n) => isSummarySheet(n)) || null;
  return { manning, training, summary };
}
// "2026 SUMMARY (2)", "2025 SUMMARY", "DG3 SUMMARY 2025" (September 2025's workbook)
export const isSummarySheet = (n) => /^(DG3 )?(\d{4} SUMMARY|SUMMARY \d{4})( \(\d+\))?$/i.test(String(n || "").trim());

// THE MONTHLY SUMMARY SHEET ("2026 SUMMARY (2)", 15 Oct 2026). It sits third in TDG's workbook, so the connector delivers
// it whole even when SUMMARY MANNING is cut (January, April, May 2026 were) — it is what makes the month's totals and the
// year-over-year reliable through the inbox. Blocks headed by a year cell, then one row per month: every SGA_COLS word
// ("MANNING FEE/AGENCY FEE2", "SETTLEMENT TRANSPO", "PORT AGENT EXPENSE"…), TRAINING RELATED, SETTLEMENT PAYMENT, TOTAL.
// Checked on September 2026: TOTAL 82,016.88 = the crew lines 76,046.94 + the 15.00 bank charge + training 5,954.94, so
// crew_total = total − training − settlement is the bill's crew costs (= the GRAND TOTAL of SUMMARY MANNING).
// Returns [{ year, month, <SGA_COL_KEYS>, training, settlement, total, crew_total }] for every month with a total.
export function parseSgaSummary(rows) {
  const out = [];
  let year = null, cols = null, totalCol = -1, trainCol = -1, settleCol = -1;
  for (const r0 of rows || []) {
    const r = r0 || [];
    const a = up(r[0]);
    if (/^20\d\d$/.test(a)) {
      year = +a; cols = {}; totalCol = -1; trainCol = -1; settleCol = -1;
      r.forEach((c, j) => {
        const u = up(c); if (!u || j === 0) return;
        if (/^TOTAL$/.test(u)) { totalCol = j; return; }
        if (/^TRAINING RELATED/.test(u)) { trainCol = j; return; }
        if (/^SETTLEMENT PAYMENT/.test(u)) { settleCol = j; return; }
        for (const [key, re] of SGA_COLS) if (re.test(u)) { (cols[key] = cols[key] || []).push(j); break; }
      });
      continue;
    }
    if (!year || !cols || totalCol < 0) continue;
    const m = MONTHS[a];
    if (!m) continue;
    const rec = { year, month: m };
    for (const key of SGA_COL_KEYS) rec[key] = Math.round((cols[key] || []).reduce((acc, j) => acc + num(r[j]), 0) * 100) / 100;
    rec.training = trainCol >= 0 ? num(r[trainCol]) : 0;
    rec.settlement = settleCol >= 0 ? num(r[settleCol]) : 0;
    rec.total = num(r[totalCol]);
    if (!rec.total) continue;
    rec.crew_total = Math.round((rec.total - rec.training - rec.settlement) * 100) / 100;
    out.push(rec);
  }
  return out;
}
