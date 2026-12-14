// hr.travel.monthly.v1 — the monthly travel dashboard email (Miguel, 8 Dec 2026: "create an email dashboard .. something
// that allows me to make a decision .. always January to December and YTD versus budget"; the render he saw that day is
// docs/mockups/travel_monthly_20261209/; "send that email to rita and myself"; 9 Dec 2026: "the last Monday of the month").
// Pure: model (src/travel_monthly.js buildTravelMonthly) in, { subject, html, text } out. Internal: Rita and Miguel only.
//
// CIMS email standard: the canonical letterhead (cims-mast.js), section 9 "Daylight" report layout — the answer in the
// first line, a three-count strip, cards for what needs attention. Miguel asked for the detail on this one ("I wanna see
// details"), so the Jan–Dec table and the breakdowns are listed in full. Outlook rules: tables and inline styles only, no
// rgba(), no gradient, every background paired with bgcolor. Works with the <style> block stripped (phone gutters are an
// enhancement). Not money (CLAUDE.md §1); the Travel tab is a reference read (§10b).
import { mastRows } from "../cims-mast.js";

export const TEMPLATE_ID = "hr.travel.monthly.v1";

const NAVY = "#1B3A5C", GREEN = "#5FB946", GINK = "#3E7F2E", SLATE = "#6B7280", CLOUD = "#F3F4F6", BORDER = "#E5E7EB",
  BODY = "#374151", RED = "#96281B", AMBER = "#B7791F", GREY = "#9CA3AF", AMBER_TINT = "#F6EEE1", RED_TINT = "#F4E5E3";
const FH = "'Outfit',Helvetica,Arial,sans-serif", FB = "'DM Sans',Helvetica,Arial,sans-serif";

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const usd = (n) => (n < 0 ? "−" : "") + "$" + Math.round(Math.abs(+n || 0)).toLocaleString("en-US");
const signed = (n) => (n >= 0 ? "+" : "−") + "$" + Math.round(Math.abs(+n || 0)).toLocaleString("en-US");
const pct = (x) => Math.round(Math.abs(x) * 100) + "%";
const longDate = (iso) => { const d = new Date(String(iso).slice(0, 10) + "T12:00:00Z"); return isNaN(d) ? String(iso || "") : d.getUTCDate() + " " + ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()] + " " + d.getUTCFullYear(); };
const listOf = (a) => (a.length <= 1 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
const B = (t) => `<b style="color:${NAVY};">${t}</b>`;

const TH = `font-family:${FB};font-size:11px;font-weight:700;color:${SLATE};letter-spacing:.4px;padding:0 0 7px;border-bottom:2px solid ${NAVY};`;
const td = (t, { align = "right", color = BODY, weight = "400", extra = "" } = {}) =>
  `<td align="${align}" style="font-family:${FB};font-size:13px;color:${color};font-weight:${weight};padding:8px 0 8px 6px;border-bottom:1px solid ${BORDER};white-space:nowrap;${extra}">${t}</td>`;
function table(head, rows, boldLast = false) {
  const h = head.map((x, i) => `<th align="${i === 0 ? "left" : "right"}" style="${TH}">${x}</th>`).join("");
  const r = rows.map((row, k) => {
    const last = boldLast && k === rows.length - 1;
    return "<tr>" + row.map((x, i) => td(x, { align: i === 0 ? "left" : "right", color: i === 0 || last ? NAVY : BODY, weight: i === 0 || last ? "700" : "400", extra: i === 0 ? "padding-left:0;white-space:normal;" : "" })).join("") + "</tr>";
  }).join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${h}</tr>${r}</table>`;
}
const section = (title, sub = "") => `<tr><td class="g" style="padding:30px 24px 12px;"><div style="font-family:${FH};font-size:20px;font-weight:600;color:${NAVY};line-height:1.2;">${title}</div>${sub ? `<div style="font-family:${FB};font-size:13px;color:${SLATE};line-height:1.45;padding-top:4px;">${sub}</div>` : ""}</td></tr>`;
const block = (inner, pad = "0 24px") => `<tr><td class="g" style="padding:${pad};">${inner}</td></tr>`;
const pill = (t, color, bg) => `<span style="display:inline-block;font-family:${FB};font-size:12px;font-weight:700;color:${color};background:${bg};padding:6px 11px;border-radius:999px;white-space:nowrap;">${t}</span>`;
const stat = (num, label, color) => `<td width="33%" valign="top" style="padding:0 6px 0 0;"><div style="height:3px;background:${color};font-size:0;line-height:0;">&nbsp;</div><div style="font-family:${FH};font-size:30px;font-weight:700;color:${NAVY};line-height:1.1;padding-top:10px;">${num}</div><div style="font-family:${FB};font-size:12px;color:${SLATE};line-height:1.4;padding-top:4px;">${label}</div></td>`;
const note = (t, color) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;"><tr><td width="3" bgcolor="${color}" style="background:${color};font-size:0;line-height:0;width:3px;">&nbsp;</td><td style="padding:2px 0 2px 12px;font-family:${FB};font-size:14px;line-height:1.5;color:${BODY};">${t}</td></tr></table>`;
function card(name, pillHtml, ident, inner, exception) {
  const bg = exception ? CLOUD : "#FFFFFF", st = exception ? `background:${CLOUD};` : `background:#FFFFFF;border:1px solid ${BORDER};`;
  return `<tr><td class="g" style="padding:0 24px 12px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${bg}" style="${st}border-radius:16px;"><tr><td style="padding:18px;">
<div style="font-family:${FH};font-size:${exception ? 26 : 17}px;font-weight:600;color:${NAVY};line-height:1.15;">${name}</div>${pillHtml ? `<div style="padding-top:8px;">${pillHtml}</div>` : ""}
<div style="font-family:${FB};font-size:13px;color:${SLATE};line-height:1.5;padding-top:6px;">${ident}</div>${inner}</td></tr></table></td></tr>`;
}

export function travelMonthlyEmail(model, { test = false } = {}) {
  const m = model, c = m.crew, Y = m.year, P = m.prev, cov = m.coveredLabel;
  const none = !m.covered;
  const over = c.under < 0;
  const head1 = none ? "No " + Y + " travel month is loaded yet."
    : "Crew travel is " + pct(c.pct) + (over ? " over budget." : " under budget.");
  const missing = m.thin.concat(m.notLoaded);
  const head2 = missing.length ? listOf(missing) + (missing.length === 1 ? " is" : " are") + " not posted yet."
    : (c.overMonths.length && !over ? listOf(c.overMonths) + " ran over $" + Math.round(m.budgetMo / 1000) + "K." : "");
  const subject = (test ? "[TEST] " : "") + "Travel expenses " + Y + ": " + (none ? "no month loaded yet" : "crew travel " + pct(c.pct) + (over ? " over" : " under") + " budget, " + cov)
    + (missing.length ? " (" + listOf(missing) + " not posted)" : "");
  const context = none ? "The travel workbook on file for " + Y + " does not cover a finished month. Send the workbook to sga@cims.work and the next email carries it."
    : cov + ", the months posted in the workbook on file, cost " + B(usd(c.ytd)) + " against a " + usd(c.ytdBudget) + " budget."
      + (c.forecast != null && m.covered < 12 ? " At that monthly rate the year lands near " + B(usd(Math.round(c.forecast / 1000) * 1000)) + " against " + usd(m.budgetYear) + "." : "");
  // what decides, said once under the headline: what is left a month, and what grew most on last year
  const left = m.leftPerMonth == null ? "" : m.leftPerMonth >= 0
    ? "To land on budget, the " + (12 - m.covered) + (12 - m.covered === 1 ? " month" : " months") + " still to post can average " + B(usd(m.leftPerMonth)) + " each."
    : "The year is already " + B(usd(-m.leftPerMonth * (12 - m.covered))) + " past its " + usd(m.budgetYear) + " budget.";
  const drv = m.driver ? B(esc(m.driver.label)) + " is up " + pct(m.driver.pct) + " on " + P + ": " + usd(m.driver.amount) + " against " + usd(m.driver.prev) + " in the same months, " + usd(m.driver.more) + " more." : "";
  const decide = [left, drv].filter(Boolean).map((t) => `<div style="font-family:${FB};font-size:14px;color:${BODY};line-height:1.5;padding-top:8px;">${t}</div>`).join("");

  // ---- the strip
  const perMove = c.perMove != null ? stat(usd(c.perMove), "per crew movement" + (c.perMovePrev != null ? ", against " + usd(c.perMovePrev) + " in " + cov + " " + P : ""), c.perMovePrev != null && c.perMove > c.perMovePrev ? AMBER : GREEN) : stat("—", "per crew movement", GREY);
  const strip = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${
    stat(usd(Math.abs(c.under)), (over ? "over" : "under") + " budget, " + (cov || "no month yet") + " crew travel", over ? RED : GREEN)}${
    stat(String(c.overMonths.length), (c.overMonths.length === 1 ? "month" : "months") + " over the $" + Math.round(m.budgetMo / 1000) + "K budget" + (c.overMonths.length ? ": " + listOf(c.overMonths) : ""), c.overMonths.length ? AMBER : GREEN)}${perMove}</tr></table>`;

  // ---- crew travel, Jan–Dec
  let rows = c.months.map((x) => {
    const covd = x.state === "covered";
    return "<tr>" + td(x.name, { align: "left", color: NAVY, weight: "700", extra: "padding-left:0;" })
      + td(usd(x.actual), covd ? { color: NAVY, weight: "700" } : { color: GREY })
      + (covd ? td(signed(x.variance), { color: x.variance < 0 ? RED : GINK, weight: "700" }) : td(x.state === "thin" ? "thin" : x.state === "not_loaded" ? "not loaded" : "open", { color: AMBER, weight: "700" }))
      + td(usd(x.prev), { color: SLATE }) + "</tr>";
  }).join("");
  if (m.covered) {
    const top = `border-top:2px solid ${NAVY};`;
    rows += "<tr>" + td(cov, { align: "left", color: NAVY, weight: "700", extra: "padding-left:0;" + top }) + td(usd(c.ytd), { color: NAVY, weight: "700", extra: top })
      + td(signed(c.under), { color: over ? RED : GINK, weight: "700", extra: top }) + td(usd(c.ytdPrev), { color: SLATE, extra: top }) + "</tr>";
    if (c.forecast != null) {
      const nb = "border-bottom:0;", gap = m.budgetYear - c.forecast;
      rows += "<tr>" + td(m.covered < 12 ? "Year est." : "Year", { align: "left", color: NAVY, weight: "700", extra: "padding-left:0;" + nb }) + td(usd(c.forecast), { color: NAVY, weight: "700", extra: nb })
        + td(signed(gap), { color: gap < 0 ? RED : GINK, weight: "700", extra: nb }) + td(usd(c.fullPrev), { color: SLATE, extra: nb }) + "</tr>";
    }
  }
  const monthTable = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><th align="left" style="${TH}">MONTH</th><th align="right" style="${TH}">${Y}</th><th align="right" style="${TH}">VS $${Math.round(m.budgetMo / 1000)}K</th><th align="right" style="${TH}">${P}</th></tr>${rows}</table>`;

  // ---- movements by quarter (a movement = a sign-on, sign-off or transfer with a cost in the workbook)
  const q = [["Jan–Mar", 0, 3], ["Apr–Jun", 3, 6], ["Jul–Sep", 6, 9], ["Oct–Dec", 9, 12]].filter(([, a]) => a < m.covered).map(([label, a, b]) => {
    const part = c.months.slice(a, Math.min(b, m.covered)), full = Math.min(b, m.covered) === b;
    const n = part.reduce((s, x) => s + x.moves, 0), amt = part.reduce((s, x) => s + x.actual, 0), n2 = part.reduce((s, x) => s + x.prevMoves, 0), amt2 = part.reduce((s, x) => s + x.prev, 0);
    return [full ? label : part[0].name + (part.length > 1 ? "–" + part[part.length - 1].name : ""), String(n), n ? usd(amt / n) : "—", String(n2), n2 ? usd(amt2 / n2) : "—"];
  });

  // ---- needs attention
  let attention = "";
  if (m.thin.length) attention += card(listOf(m.thin), pill("In the workbook, barely posted", AMBER, AMBER_TINT),
    c.months.filter((x) => x.state === "thin").map((x) => x.name + " " + usd(x.actual) + ", " + x.moves + (x.moves === 1 ? " movement" : " movements") + " with a cost").join(" &nbsp;&middot;&nbsp; "),
    note((m.thin.length === 1 ? "This month is" : "These months are") + " in the workbook but under a third of a usual month, so " + (m.thin.length === 1 ? "it is" : "they are") + " left out of every total and of the budget here until the costs are typed in. Once the workbook is complete, send it to " + B("sga@cims.work") + ".", AMBER), true);
  if (m.notLoaded.length) attention += card(listOf(m.notLoaded), pill("Not in the workbook on file", AMBER, AMBER_TINT),
    (m.workbookAsOf ? "Workbook on file loaded " + esc(longDate(m.workbookAsOf)) + " &nbsp;&middot;&nbsp; " + m.notLoaded.length + (m.notLoaded.length === 1 ? " finished month" : " finished months") + " after it"
      : "No " + Y + " workbook on file yet &nbsp;&middot;&nbsp; " + m.notLoaded.length + (m.notLoaded.length === 1 ? " finished month" : " finished months")),
    note("These months are left out of every figure here, never counted as $0. Send the current " + B("UPDATED - Travel Expenses " + Y) + " workbook to " + B("sga@cims.work") + " from a dg3.com address; the console loads it within the hour and the next email carries it.", AMBER), true);
  if (c.overMonths.length) attention += card(listOf(c.overMonths), pill("Over $" + Math.round(m.budgetMo / 1000) + "K", RED, RED_TINT),
    c.months.filter((x) => x.state === "covered" && x.variance < 0).map((x) => x.name + " " + usd(x.actual) + " (" + usd(-x.variance) + " over)").join(" &nbsp;&middot;&nbsp; "), "", true);
  const shoreRows = m.shoreside.people.map((p) => [esc(p.name), usd(p.amount), Math.round(p.share * 100) + "%"]).concat([["Shoreside team", usd(m.shoreside.total), "100%"]]);
  const shore = card("Shoreside team", pill("No budget line", AMBER, AMBER_TINT),
    usd(m.shoreside.total) + " in " + (cov || "the year so far") + " " + Y + " &nbsp;&middot;&nbsp; " + usd(m.shoreside.prev) + " in the same months of " + P + " &nbsp;&middot;&nbsp; " + usd(m.shoreside.prevFull) + " in all of " + P,
    m.shoreside.people.length ? `<div style="padding-top:12px;">${table(["PERSON", (cov || "").toUpperCase() + " " + Y, "SHARE"], shoreRows, true)}</div>` : "", false);
  const t = m.training;
  // last year's statement may be on file as a total only (TDG's 2025 summary carries no category split): a dash, never $0
  const prevSplit = t.prev.rental + t.prev.utilities + t.prev.hotel + t.prev.air + t.prev.other > 0;
  const pv = (n) => (prevSplit ? usd(n) : "\u2014");
  const train = t.months ? card("Training centre", pill("No budget line", AMBER, AMBER_TINT),
    "TDG&rsquo;s training statement, " + t.monthsLabel + " " + Y + ": " + usd(t.now.total) + " &nbsp;&middot;&nbsp; " + usd(t.prev.total) + " in the same months of " + P,
    `<div style="padding-top:12px;">${table(["LINE", String(Y), String(P)], [["Rental", usd(t.now.rental), pv(t.prev.rental)], ["Utilities", usd(t.now.utilities), pv(t.prev.utilities)], ["Hotel", usd(t.now.hotel), pv(t.prev.hotel)], ["Airfare", usd(t.now.air), pv(t.prev.air)], ["Other", usd(t.now.other), pv(t.prev.other)], ["Training centre", usd(t.now.total), usd(t.prev.total)]], true)}</div>`, false) : "";

  // ---- where the crew money goes
  const catRows = m.cats.map((x) => [x.label, usd(x.amount), c.ytd ? Math.round((x.amount / c.ytd) * 100) + "%" : "—", usd(x.prev)]).concat([["Crew travel", usd(c.ytd), "100%", usd(c.ytdPrev)]]);
  // last year's rows carry a cruise line only where the bill placed them: the rest is its own row on both sides, so each
  // column adds up to the crew total and no line reads as up on a year whose money was simply not placed (night watch, 11 Dec 2026)
  const linePrev = m.lines.some((x) => x.prev);
  const unPrev = +m.unplacedPrev || 0;
  const lineRows = m.lines.map((x) => [x.label, usd(x.amount)].concat(linePrev ? [usd(x.prev)] : []))
    .concat(m.unplaced || (linePrev && unPrev) ? [["Not placed on a cruise line", usd(m.unplaced)].concat(linePrev ? [usd(unPrev)] : [])] : []);
  const all = c.ytd + m.shoreside.total + (t.months ? t.now.total : 0);
  const allRows = [["Crew travel, " + cov, usd(c.ytd), usd(c.ytdBudget)], ["Shoreside team, " + cov, usd(m.shoreside.total), "none"]]
    .concat(t.months ? [["Training centre, " + t.monthsLabel, usd(t.now.total), "none"]] : []).concat([["All travel", usd(all), ""]]);

  // ---- TDG's bill beside the workbook: the audited number beside the operational one, nothing reconciled
  let billSec = "";
  const bl = m.bill;
  if (bl && (bl.months.length || bl.ahead.length || bl.missing.length)) {
    const gapCell = (r) => (!r.flag ? "agree" : signed(r.gap));
    const rowsB = bl.rows.map((r) => "<tr>" + td(r.label, { align: "left", color: NAVY, weight: "700", extra: "padding-left:0;" }) + td(usd(r.bill)) + td(usd(r.workbook))
      + td(gapCell(r), { color: !r.flag ? GINK : r.gap < 0 ? RED : AMBER, weight: "700", extra: "white-space:normal;" }) + "</tr>").join("");
    const span = bl.months.length ? (bl.contiguous ? bl.label : listOf(bl.months)) : "";
    const tbl = bl.months.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><th align="left" style="${TH}">CATEGORY</th><th align="right" style="${TH}">BILL</th><th align="right" style="${TH}">WORKBOOK</th><th align="right" style="${TH}">WORKBOOK &minus; BILL</th></tr>${rowsB}</table>` : "";
    const lines2 = []
      .concat(bl.ahead.map((a) => B(a.name) + ": TDG billed " + usd(a.bill) + " of travel; the workbook has " + usd(a.workbook) + " posted."))
      .concat(bl.missing.length ? ["No TDG bill on file for " + listOf(bl.missing) + ". Finance sends it to sga@cims.work once a month."] : []);
    billSec = section("TDG\u2019s bill beside the workbook", span ? "Air, hotel, medical and visa in " + span + " " + Y + ", the months both hold. A minus is a TDG charge the workbook does not have; a plus was paid by DG3 directly or is not billed yet. A gap under " + usd(150) + " reads as agreeing. Nothing is corrected here: a gap is for Rita and TDG to settle." : "")
      + (tbl ? block(tbl) : "") + (lines2.length ? block(lines2.map((t) => note(t, AMBER)).join(""), "0 24px") : "");
  }
  // ---- single movements far above the usual one
  const o = m.outliers;
  const outSec = o && o.count ? section("Movements well above the usual", o.count + (o.count === 1 ? " movement" : " movements") + " above " + usd(o.limit) + ", two and a half times the usual " + usd(o.usual) + "." + (o.count > o.rows.length ? " The " + o.rows.length + " largest:" : ""))
    + block(table(["WHO", "MONTH", String(Y)], o.rows.map((r) => [esc(r.name) + (r.ship ? `<span style="font-weight:400;color:${SLATE};"> &middot; ${esc(r.ship)}</span>` : ""), ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][r.month - 1] || "", usd(r.total)]))) : "";

  const pre = head1 + (head2 ? " " + head2 : "") + (none ? "" : " " + cov + " " + usd(c.ytd) + " against " + usd(c.ytdBudget) + ".");
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(subject)}</title>
<style>@media (max-width:480px){.g{padding-left:20px!important;padding-right:20px!important}.hl{font-size:30px!important}.frame{padding:0!important}}</style></head>
<body style="margin:0;padding:0;background:${CLOUD};" bgcolor="${CLOUD}">
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:${CLOUD};">${esc(pre)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${CLOUD}" style="background:${CLOUD};"><tr><td class="frame" align="center" style="padding:16px 8px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="background:#FFFFFF;max-width:600px;">
${mastRows()}
<tr><td class="g" style="padding:26px 24px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font-family:${FB};font-size:12px;font-weight:700;letter-spacing:1.4px;color:${GINK};">TRAVEL EXPENSES &middot; JAN&ndash;DEC ${Y}</td>
<td align="right" style="font-family:${FB};font-size:13px;color:${SLATE};white-space:nowrap;">${esc(longDate(m.today))}</td></tr></table></td></tr>
<tr><td class="g" style="padding:16px 24px 0;"><div class="hl" style="font-family:${FH};font-size:36px;font-weight:600;letter-spacing:-0.6px;color:${NAVY};line-height:1.1;">${esc(head1)}${head2 ? ` <span style="color:${GREY};">${esc(head2)}</span>` : ""}</div>
<div style="font-family:${FB};font-size:15px;color:${BODY};line-height:1.55;padding-top:14px;">${context}</div>${decide}</td></tr>
${block(strip, "26px 24px 4px")}
${section("Crew travel, month by month", "Seafarer travel only, against the flat " + usd(m.budgetMo) + " monthly budget. " + P + " is the same month last year.")}
${block(monthTable)}
${q.length ? section("Crew movements and cost per movement", "A movement is a sign-on, sign-off or transfer with a cost in the workbook.") + block(table(["PERIOD", "MOVES " + Y, "COST / MOVE", "MOVES " + P, "COST / MOVE"], q)) : ""}
${section(attention ? "Needs attention" : "Shoreside and training")}
${attention}${shore}${train}
${billSec}
${outSec}
${m.cats.length ? section("Where the crew money goes", cov + " " + Y + " beside the same months of " + P + ".") + block(table(["CATEGORY", String(Y), "SHARE", String(P)], catRows, true)) : ""}
${lineRows.length ? block(table(["CRUISE LINE", String(Y)].concat(linePrev ? [String(P)] : []), lineRows), "22px 24px 0") : ""}
${m.ships.length ? section("Highest-cost ships", "Crew travel in " + cov + " " + Y + ".") + block(table(["SHIP", String(Y), "SHARE OF CREW TRAVEL"], m.ships.map((s) => [esc(s.ship), usd(s.amount), c.ytd ? ((s.amount / c.ytd) * 100).toFixed(1) + "%" : "—"]))) : ""}
${section("All travel, one view")}
${block(table(["BUCKET", String(Y), "BUDGET"], allRows, true))}
<tr><td class="g" style="padding:28px 24px 30px;"><div style="border-top:1px solid ${BORDER};padding-top:16px;font-family:${FB};font-size:12px;color:${SLATE};line-height:1.6;">Generated ${esc(longDate(m.today))} by the CIMS HR console from the travel workbook on file${m.workbookAsOf ? " (loaded " + esc(longDate(m.workbookAsOf)) + ")" : ""} and TDG&rsquo;s training statement. Sent on the last Monday of each month. The same figures, with every line item, are on cims.work under Travel. A month at the end of the workbook with under a third of a usual month&rsquo;s cost is treated as not posted yet. The year estimate is the monthly rate of the posted months carried to December. Operational figures as entered by the CIMS team, not the audited TDG statement.</div></td></tr>
</table></td></tr></table></body></html>`;

  const text = [subject, "", head1 + (head2 ? " " + head2 : ""), "",
    none ? "" : cov + " " + Y + ": " + usd(c.ytd) + " against " + usd(c.ytdBudget) + " (" + signed(c.under) + "). " + P + " same months: " + usd(c.ytdPrev) + ".",
    c.forecast != null && m.covered < 12 ? "Year estimate: " + usd(c.forecast) + " against " + usd(m.budgetYear) + "." : "",
    "", "Month by month (" + Y + " / vs budget / " + P + "):",
    ...c.months.map((x) => "  " + x.name + "  " + usd(x.actual) + "  " + (x.state === "covered" ? signed(x.variance) : x.state === "thin" ? "thin" : x.state === "not_loaded" ? "not loaded" : "open") + "  " + usd(x.prev)),
    "", "Shoreside team: " + usd(m.shoreside.total) + " (" + P + " same months " + usd(m.shoreside.prev) + ").",
    t.months ? "Training centre, " + t.monthsLabel + ": " + usd(t.now.total) + " (" + P + " " + usd(t.prev.total) + ")." : "",
    m.leftPerMonth != null && m.leftPerMonth >= 0 ? "To land on budget the " + (12 - m.covered) + " month(s) still to post can average " + usd(m.leftPerMonth) + " each." : "",
    bl && bl.months.length ? "TDG's bill beside the workbook, " + (bl.contiguous ? bl.label : listOf(bl.months)) + ": " + bl.rows.map((r) => r.label + " bill " + usd(r.bill) + " / workbook " + usd(r.workbook)).join("; ") + "." : "",
    o && o.count ? o.count + " movement(s) above " + usd(o.limit) + "." : "",
    m.thin.length ? "In the workbook but barely posted, left out of the totals: " + listOf(m.thin) + "." : "",
    m.notLoaded.length ? "Not in the workbook on file: " + listOf(m.notLoaded) + ". Send the workbook to sga@cims.work." : "",
    "", "Every line item: cims.work, Travel."].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
  return { subject, html, text };
}
