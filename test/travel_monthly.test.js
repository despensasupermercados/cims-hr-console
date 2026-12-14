// The monthly travel dashboard email (Miguel, 8 Dec 2026: "send that email to rita and myself .. keep the numbers .. this
// should be monthly"; 9 Dec 2026: "make this email the last Monday of the month instead"). The model reads what the Travel
// tab reads; the budget is crew travel's alone; a month not in the workbook is said, never counted; one send a month.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lastMondayOfMonth, reportYear, buildTravelMonthly, snapshotOf, postedMonths } from "../src/travel_monthly.js";
import { travelMonthlyEmail, TEMPLATE_ID } from "../src/emails/hr.travel.monthly.v1.js";
import { installTravelMonthly, recipientsOf, dueAt, localClock, META_SENT, snapshotKey, ACTION, reminderDueAt, reminderRecipients, META_REMINDED, REMINDER_ACTION } from "../src/travel_monthly_send.js";
import { travelReminderEmail } from "../src/emails/hr.travel.reminder.v1.js";
import { billMonths } from "../src/travel_monthly.js";

const rec = (year, month, kind, name, total, over = {}) => ({ year, month, kind, leg: kind === "crew" ? "on" : "shoreside", crew_name: name, ship: null, client: kind === "crew" ? "royal" : "shoreside",
  air: total, hotel: 0, medical: 0, visa: 0, food: 0, transport: 0, other: 0, total, ...over });
function travel(over = {}) {
  const records = [];
  for (let m = 1; m <= 12; m++) records.push(rec(2025, m, "crew", "Old, Crew", 14000));
  for (let m = 1; m <= 9; m++) { records.push(rec(2026, m, "crew", "Cruz, Ana", m === 8 ? 16000 : 6000, { ship: "Allure" })); records.push(rec(2026, m, "crew", "Reyes, Ben", 5000, { client: "celebrity", ship: "Apex", air: 4000, medical: 1000 })); }
  records.push(rec(2026, 10, "crew", "Cruz, Ana", 1700));   // a month the workbook on file does not cover
  for (let m = 1; m <= 9; m++) records.push(rec(2026, m, "shoreside", "Dexter Lawrance", 3000));
  for (let m = 1; m <= 12; m++) records.push(rec(2025, m, "shoreside", "Dexter Lawrance", 5000));
  return { today: "2026-12-28", budgetMo: 15000, closed: { 2026: 9, 2025: 12 }, workbookAsOf: { 2026: "2026-10-13" }, records, ...over };
}
const TRAINING = [1, 2, 3].flatMap((m) => [{ year: 2026, month: m, rental: 800, utilities: 100, hotel: 300, air: 200, other: 50, bank_charge: 0, total: 1450 }, { year: 2025, month: m, rental: 700, utilities: 100, hotel: 0, air: 0, other: 0, bank_charge: 0, total: 800 }]);

test("the last Monday of the month, and the year a send reports on", () => {
  assert.equal(lastMondayOfMonth("2026-12-09"), "2026-12-28");
  assert.equal(lastMondayOfMonth("2027-01-01"), "2027-01-25");
  assert.equal(lastMondayOfMonth("2027-05-31"), "2027-05-31"); // the month ends on a Monday
  assert.equal(lastMondayOfMonth("2027-02-10"), "2027-02-22");
  assert.equal(reportYear("2026-12-28"), 2026);
  assert.equal(reportYear("2027-01-25"), 2026); // January closes the year just finished: always January to December
  assert.equal(reportYear("2027-02-22"), 2027);
});

test("the model: crew travel against the flat budget on the months in the workbook, the rest said and not counted", () => {
  const m = buildTravelMonthly({ travel: travel(), training: TRAINING, today: "2026-12-28" });
  assert.equal(m.year, 2026); assert.equal(m.ended, 11); assert.equal(m.covered, 9); assert.equal(m.coveredLabel, "Jan–Sep");
  assert.deepEqual(m.notLoaded, ["Oct", "Nov"]); assert.equal(m.workbookAsOf, "2026-10-13");
  assert.equal(m.crew.ytd, 8 * 11000 + 21000); assert.equal(m.crew.ytdBudget, 135000); assert.equal(m.crew.under, 135000 - 109000);
  assert.deepEqual(m.crew.overMonths, ["Aug"]); assert.equal(m.crew.months[7].variance, -6000);
  assert.equal(m.crew.months[9].state, "not_loaded"); assert.equal(m.crew.months[9].variance, null); // October's $1,700 is not a budget month
  assert.equal(m.crew.months[11].state, "open");
  assert.equal(m.crew.ytdPrev, 9 * 14000); assert.equal(m.crew.moves, 18); assert.equal(m.crew.movesPrev, 9);
  assert.equal(m.crew.perMove, Math.round((109000 / 18) * 100) / 100);
  assert.equal(m.crew.forecast, Math.round((109000 + (109000 / 9) * 3) * 100) / 100);
  // shoreside: no budget, the same months of last year beside it
  assert.equal(m.shoreside.total, 27000); assert.equal(m.shoreside.prev, 45000); assert.equal(m.shoreside.prevFull, 60000);
  assert.equal(m.shoreside.people[0].name, "Dexter Lawrance");
  // training: TDG's own months on file
  assert.equal(m.training.months, 3); assert.equal(m.training.now.total, 4350); assert.equal(m.training.prev.total, 2400);
  // where it goes, the months covered only
  assert.equal(m.cats[0].key, "air"); assert.equal(m.cats.find((c) => c.key === "medical").amount, 9000);
  assert.equal(m.lines.find((l) => l.key === "celebrity").amount, 45000); assert.equal(m.ships[0].ship, "Allure");
  const snap = snapshotOf(m);
  assert.equal(snap.crew.ytd, 109000); assert.equal(JSON.stringify(snap).includes("Dexter"), false); // the kept figures carry no names
});

test("a thin tail: months in the workbook with almost no cost typed are marked and left out, never read as a saving", () => {
  // 8 Dec 2026: the workbook loaded that day lists October ($1,762) and November ($156) against $6,564-$15,655 before
  const real = [13216.87, 13608.77, 13433.77, 6774.86, 9561.73, 14296.91, 13430.24, 15655.3, 6563.97, 1761.69, 156.24, 0];
  assert.equal(postedMonths(real, 11), 9);
  assert.equal(postedMonths(real, 9), 9);                       // April and September are low, and real
  assert.equal(postedMonths([5000, 100, 0], 3), 3);             // too few months before it to judge
  assert.equal(postedMonths([9000, 9000, 9000, 9000, 2800], 5), 5); // 31% of the median stands
  const t = travel({ closed: { 2026: 11, 2025: 12 }, workbookAsOf: {} }); // the workbook was loaded in December
  t.records.push({ year: 2026, month: 11, kind: "crew", leg: "on", crew_name: "Cruz, Ana", ship: "Allure", client: "royal", air: 0, hotel: 0, medical: 150, visa: 0, food: 0, transport: 0, other: 0, total: 150 });
  const m = buildTravelMonthly({ travel: t, today: "2026-12-28" });
  assert.equal(m.loaded, 11); assert.equal(m.covered, 9); assert.deepEqual(m.thin, ["Oct", "Nov"]); assert.deepEqual(m.notLoaded, []);
  assert.equal(m.crew.ytd, 109000); assert.equal(m.crew.ytdBudget, 135000); assert.equal(m.crew.months[9].variance, null);
  const mail = travelMonthlyEmail(m);
  assert.match(mail.subject, /19% under budget, Jan\u2013Sep \(Oct and Nov not posted\)/);
  assert.match(mail.html, /In the workbook, barely posted/); assert.match(mail.html, /left out of every total/);
});

test("a January send reports the whole year just closed", () => {
  const t = travel({ today: "2027-01-25", closed: { 2026: 12, 2025: 12 }, workbookAsOf: {} });
  for (let mo = 10; mo <= 12; mo++) t.records.push(rec(2026, mo, "crew", "Reyes, Ben", 9000)); // the last quarter, posted
  const m = buildTravelMonthly({ travel: t, today: "2027-01-25" });
  assert.equal(m.year, 2026); assert.equal(m.covered, 12); assert.deepEqual(m.notLoaded, []); assert.equal(m.crew.forecast, m.crew.ytd);
});

test("the email: the answer first, Jan-Dec in full, Outlook-safe, never a figure for a month not loaded", () => {
  const m = buildTravelMonthly({ travel: travel(), training: TRAINING, today: "2026-12-28" });
  const mail = travelMonthlyEmail(m);
  assert.equal(TEMPLATE_ID, "hr.travel.monthly.v1");
  assert.equal(mail.subject, "Travel expenses 2026: crew travel 19% under budget, Jan–Sep (Oct and Nov not posted)");
  assert.match(mail.html, /Crew travel is 19% under budget\./); assert.match(mail.html, /Oct and Nov are not posted yet\./); assert.match(mail.html, /Not in the workbook on file/);
  for (const name of ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]) assert.ok(mail.html.includes(">" + name + "</td>"), name);
  assert.match(mail.html, /CRUISE INDUSTRY MANAGED SERVICES/); // the canonical letterhead
  assert.equal(/rgba\(|gradient/i.test(mail.html), false);     // CIMS email standard, Outlook rules
  assert.match(mail.html, /sga@cims\.work/);                    // how the missing months get in
  assert.match(mail.html, /No budget line/);
  assert.match(mail.text, /Oct {2}\$1,700 {2}not loaded/);
  assert.equal(travelMonthlyEmail(m, { test: true }).subject.startsWith("[TEST] "), true);
  const overM = buildTravelMonthly({ travel: travel({ budgetMo: 10000 }), today: "2026-12-28" });
  assert.match(travelMonthlyEmail(overM).html, /over budget\./);
  const empty = buildTravelMonthly({ travel: { today: "2026-12-28", budgetMo: 15000, closed: { 2026: 0 }, workbookAsOf: {}, records: [] }, today: "2026-12-28" });
  assert.match(travelMonthlyEmail(empty).subject, /no month loaded yet/);
});

test("when it is due: from 08:00 Budapest on the last Monday to the end of that month", () => {
  assert.deepEqual(localClock(new Date("2026-12-28T07:00:00Z")), { day: "2026-12-28", hour: 8 }); // CET = UTC+1
  assert.equal(dueAt(new Date("2026-12-28T06:00:00Z")).due, false);  // 07:00 Budapest
  assert.equal(dueAt(new Date("2026-12-28T07:00:00Z")).due, true);
  assert.equal(dueAt(new Date("2026-12-27T12:00:00Z")).due, false);  // the Sunday before
  assert.equal(dueAt(new Date("2026-12-30T03:00:00Z")).due, true);   // a missed Monday is caught up inside the month
  assert.equal(dueAt(new Date("2027-01-04T09:00:00Z")).due, false);  // a new month waits for its own last Monday
  assert.equal(dueAt(new Date("2027-06-28T06:00:00Z")).due, true);   // CEST = UTC+2: 08:00 Budapest
  assert.deepEqual(recipientsOf({ TRAVEL_REPORT_TO: "rita.berenyi@dg3.com, Miguel.Sanmartin@dg3.com, RITA.BERENYI@dg3.com" }), ["rita.berenyi@dg3.com", "Miguel.Sanmartin@dg3.com"]);
  assert.deepEqual(recipientsOf({}), []);
});

function deps(over = {}) {
  const sent = [], logs = [], meta = new Map(over.meta || []);
  return { sent, logs, meta, travel: async () => (over.travel || travel()), training: async () => TRAINING, sga: async () => SGA,
    getMeta: async (env, k) => (meta.has(k) ? meta.get(k) : null), setMeta: async (env, k, v) => { meta.set(k, v); },
    send: async (env, m) => { sent.push(m); return over.fail ? { ok: false, error: "down" } : { ok: true }; },
    log: async (env, who, action, detail) => { logs.push({ who, action, detail }); }, now: () => new Date(over.now || "2026-12-28T07:00:00Z") };
}
const ENV = { TRAVEL_REPORT_TO: "rita.berenyi@dg3.com, Miguel.Sanmartin@dg3.com" };
const at = (iso) => ({ scheduledTime: Date.parse(iso) });

test("the cron: one email on the last Monday to Rita and Miguel, the month stamped and its figures kept", async () => {
  const d = deps(), tm = installTravelMonthly(d);
  assert.equal((await tm.run(ENV, at("2026-12-21T07:00:00Z"))).skipped, "not_due"); assert.equal(d.sent.length, 0);
  const r = await tm.run(ENV, at("2026-12-28T07:00:00Z"));
  assert.equal(r.sent, true); assert.equal(d.sent.length, 1);
  assert.deepEqual(d.sent[0].to, ["rita.berenyi@dg3.com", "Miguel.Sanmartin@dg3.com"]); assert.equal(d.sent[0].templateId, "hr.travel.monthly.v1");
  assert.equal(d.sent[0].critical, true); assert.equal(d.sent[0].idempotencyKey, "hr.travel.monthly.v1:2026-12");
  assert.equal(d.meta.get(META_SENT), "2026-12"); assert.equal(JSON.parse(d.meta.get(snapshotKey("2026-12"))).crew.ytd, 109000);
  assert.equal(d.logs[0].action, ACTION);
  // the next hours, and the rest of the month, send nothing more
  assert.equal((await tm.run(ENV, at("2026-12-28T08:00:00Z"))).skipped, "already_sent");
  assert.equal((await tm.run(ENV, at("2026-12-31T09:00:00Z"))).skipped, "already_sent"); assert.equal(d.sent.length, 1);
  // January has its own
  assert.equal((await tm.run(ENV, at("2027-01-25T07:00:00Z"))).sent, true); assert.equal(d.sent.length, 2);
});

test("the cron: a mail that did not go is not stamped and goes the next hour; no recipient = nothing sent", async () => {
  const d = deps({ fail: true }), tm = installTravelMonthly(d);
  const r = await tm.run(ENV, at("2026-12-28T07:00:00Z"));
  assert.equal(r.error, "not_sent"); assert.equal(d.meta.has(META_SENT), false); assert.equal(d.logs[0].action, ACTION + "_failed");
  const d2 = deps(), tm2 = installTravelMonthly(d2);
  assert.equal((await tm2.run({}, at("2026-12-28T07:00:00Z"))).error, "no_recipient"); assert.equal(d2.sent.length, 0);
  // a Monday the cron missed entirely is caught up the next day
  assert.equal((await tm2.run(ENV, at("2026-12-29T02:00:00Z"))).sent, true);
});

test("a signed-in request: a dry run first; a test goes to the person asking and stamps nothing; a real send stamps the month", async () => {
  const d = deps(), tm = installTravelMonthly(d), S = { email: "Miguel.Sanmartin@dg3.com" };
  const dry = await tm.sendNow(ENV, S, {});
  assert.equal(dry.dryRun, true); assert.deepEqual(dry.recipients, ["rita.berenyi@dg3.com", "Miguel.Sanmartin@dg3.com"]); assert.equal(dry.lastMonday, "2026-12-28"); assert.equal(d.sent.length, 0);
  const t = await tm.sendNow(ENV, S, { send: true, test: true });
  assert.equal(t.sent, true); assert.deepEqual(d.sent[0].to, ["Miguel.Sanmartin@dg3.com"]); assert.match(d.sent[0].subject, /^\[TEST\] /); assert.equal(d.meta.has(META_SENT), false);
  const real = await tm.sendNow(ENV, S, { send: true });
  assert.equal(real.sent, true); assert.equal(d.meta.get(META_SENT), "2026-12");
  assert.equal((await tm.sendNow(ENV, S, { send: true })).error, "already_sent");
  assert.equal((await tm.run(ENV, at("2026-12-28T09:00:00Z"))).skipped, "already_sent"); // the cron does not send it a second time
  assert.match((await tm.preview(ENV)).html, /TRAVEL EXPENSES/);
});

test("the Worker wires it: the cron runs it, the routes sit behind the session, the recipients are in wrangler.toml", async () => {
  const { readFileSync } = await import("node:fs");
  const w = readFileSync(new URL("../src/worker.js", import.meta.url), "utf8"), toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  assert.match(w, /ctx\.waitUntil\(_travelMonthly\.run\(env, event\)\.catch\(/);
  const gate = w.indexOf("// ---- everything below requires a session ----"), route = w.indexOf('"/api/travel/monthly/send"');
  assert.ok(gate > 0 && route > gate);
  assert.match(toml, /^TRAVEL_REPORT_TO = "rita\.berenyi@dg3\.com, Miguel\.Sanmartin@dg3\.com"$/m);
});

// ---- 10 Dec 2026 (Miguel, on five improvements: "ok deploy"): TDG's bill beside the workbook, the reminder four days
// before, what is left a month, the category up most on last year, the movements far above the usual, a test from the tab.
const SGA = { lines: [1, 2, 3].map((m) => ({ year: 2026, month: m, air: 9000, hotel: 0, medical: 800, medical_repat: 200, visa: 0 })),
  summary: [{ year: 2026, month: 4, air: 10000, hotel: 0, medical: 1000, medical_repat: 0, visa: 300 }, { year: 2026, month: 10, air: 14000, hotel: 500, medical: 0, visa: 0 }, { year: 2025, month: 1, air: 1 }] };

test("TDG's bill beside the workbook: the months both hold, as the Travel tab reads the bill, nothing reconciled", () => {
  const B = billMonths(SGA, 2026);
  assert.deepEqual(B.months, [1, 2, 3, 4, 10]); assert.equal(B.sum(1, "medical"), 1000); assert.equal(B.sum(4, "visa"), 300); // lines, else the summary row; repatriation is medical
  const m = buildTravelMonthly({ travel: travel(), sga: SGA, today: "2026-12-28" });
  assert.deepEqual(m.bill.months, ["Jan", "Feb", "Mar", "Apr"]); assert.equal(m.bill.label, "Jan\u2013Apr");
  const air = m.bill.rows.find((r) => r.key === "air"), med = m.bill.rows.find((r) => r.key === "medical"), hotel = m.bill.rows.find((r) => r.key === "hotel");
  assert.equal(air.bill, 37000); assert.equal(air.workbook, 40000); assert.equal(air.gap, 3000); assert.equal(air.flag, true);   // the workbook has more
  assert.equal(med.bill, 4000); assert.equal(med.workbook, 4000); assert.equal(med.flag, false);
  assert.equal(hotel.flag, false);
  assert.deepEqual(m.bill.ahead, [{ name: "Oct", bill: 14500, workbook: 1700 }]);          // billed, not posted: the bill's own figure
  assert.deepEqual(m.bill.missing, ["May", "Jun", "Jul", "Aug", "Sep"]);                   // posted, no bill on file
  const html = travelMonthlyEmail(m).html;
  assert.match(html, /TDG\u2019s bill beside the workbook/); assert.match(html, />\+\$3,000</); assert.match(html, />agree</);
  assert.match(html, /TDG billed \$14,500 of travel; the workbook has \$1,700 posted/);
  assert.equal(buildTravelMonthly({ travel: travel(), today: "2026-12-28" }).bill, null);  // no bill read = no section, never zeros
  assert.equal(/bill beside/.test(travelMonthlyEmail(buildTravelMonthly({ travel: travel(), today: "2026-12-28" })).html), false);
});

test("what decides: what is left a month, the category up most on last year, movements 2.5 times the usual", () => {
  const m = buildTravelMonthly({ travel: travel(), today: "2026-12-28" });
  assert.equal(m.leftPerMonth, Math.round(((180000 - 109000) / 3) * 100) / 100);
  assert.equal(m.driver, null);                                         // nothing grew by $1,000 and 20%
  assert.equal(m.outliers.usual, 5500); assert.equal(m.outliers.limit, 13750); assert.equal(m.outliers.count, 1);
  assert.deepEqual(m.outliers.rows[0], { name: "Cruz, Ana", month: 8, ship: "Allure", total: 16000 });
  const html = travelMonthlyEmail(m).html;
  assert.match(html, /the 3 months still to post can average/); assert.match(html, /Movements well above the usual/);
  const t = travel(); for (const r of t.records) if (r.year === 2025 && r.kind === "crew") { r.air = 2000; r.medical = 12000; }
  for (let mo = 1; mo <= 9; mo++) t.records.push(rec(2026, mo, "crew", "Lim, Jo", 3000, { air: 0, visa: 3000 }));
  t.records.filter((r) => r.year === 2025 && r.kind === "crew").forEach((r) => { r.visa = 100; });
  const d = buildTravelMonthly({ travel: t, today: "2026-12-28" }).driver;
  assert.equal(d.key, "air");                                           // air: 90,000 against 18,000 — the largest rise
  const over = buildTravelMonthly({ travel: travel({ budgetMo: 5000 }), today: "2026-12-28" });
  assert.ok(over.leftPerMonth < 0); assert.match(travelMonthlyEmail(over).html, /already <b[^>]*>\$49,000<\/b> past its \$60,000 budget/);
});

test("the reminder: the Thursday before the last Monday, only when a finished month is not posted, once a month", async () => {
  assert.equal(reminderDueAt(new Date("2026-12-24T06:00:00Z")).due, false);   // Thursday 07:00 Budapest
  assert.equal(reminderDueAt(new Date("2026-12-24T07:00:00Z")).due, true);
  assert.equal(reminderDueAt(new Date("2026-12-27T20:00:00Z")).due, true);    // caught up until the Sunday
  assert.equal(reminderDueAt(new Date("2026-12-28T07:00:00Z")).due, false);   // the Monday is the email's
  assert.equal(reminderDueAt(new Date("2026-12-23T12:00:00Z")).due, false);
  assert.deepEqual(reminderRecipients({ TRAVEL_REMINDER_TO: "rita.berenyi@dg3.com" }), ["rita.berenyi@dg3.com"]); assert.deepEqual(reminderRecipients({}), []);
  const E2 = { ...ENV, TRAVEL_REMINDER_TO: "rita.berenyi@dg3.com" };
  const d = deps(), tm = installTravelMonthly(d);
  assert.equal((await tm.remind(E2, at("2026-12-23T07:00:00Z"))).skipped, "not_due");
  const r = await tm.remind(E2, at("2026-12-24T07:00:00Z"));
  assert.equal(r.sent, true); assert.deepEqual(r.missing, ["Oct", "Nov"]); assert.deepEqual(d.sent[0].to, ["rita.berenyi@dg3.com"]);
  assert.equal(d.sent[0].templateId, "hr.travel.reminder.v1"); assert.equal(d.meta.get(META_REMINDED), "2026-12"); assert.equal(d.logs[0].action, REMINDER_ACTION);
  assert.match(d.sent[0].subject, /^Travel workbook: Oct and Nov 2026 not posted, the monthly email goes 28 Dec 2026$/);
  assert.match(d.sent[0].html, /The travel email goes on Monday\./); assert.match(d.sent[0].html, /sga@cims\.work/); assert.equal(/rgba\(|gradient/i.test(d.sent[0].html), false);
  assert.equal((await tm.remind(E2, at("2026-12-25T07:00:00Z"))).skipped, "already_done"); assert.equal(d.sent.length, 1);
  assert.equal((await tm.run(E2, at("2026-12-28T07:00:00Z"))).sent, true);    // the reminder never stands in for the email
  // nothing missing: nobody is written to, the month is done
  const full = travel({ closed: { 2026: 11, 2025: 12 }, workbookAsOf: {} }); for (const mo of [10, 11]) full.records.push(rec(2026, mo, "crew", "Reyes, Ben", 9000));
  const d2 = deps({ travel: full }), tm2 = installTravelMonthly(d2);
  assert.equal((await tm2.remind(E2, at("2026-12-24T07:00:00Z"))).skipped, "nothing_missing"); assert.equal(d2.sent.length, 0); assert.equal(await tm2.reminderPreview(E2), null);
  // no recipient, a failed mail
  assert.equal((await installTravelMonthly(deps()).remind(ENV, at("2026-12-24T07:00:00Z"))).error, "no_recipient");
  const d3 = deps({ fail: true }); assert.equal((await installTravelMonthly(d3).remind(E2, at("2026-12-24T07:00:00Z"))).error, "not_sent"); assert.equal(d3.meta.has(META_REMINDED), false);
  assert.match(travelReminderEmail(buildTravelMonthly({ travel: travel(), today: "2026-12-24" }), { sendDay: "2026-12-28" }).html, /Oct 2026/);
});

test("the Worker wires the reminder and the Travel tab offers a preview and a test copy", async () => {
  const { readFileSync } = await import("node:fs");
  const w = readFileSync(new URL("../src/worker.js", import.meta.url), "utf8"), toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  assert.match(w, /ctx\.waitUntil\(_travelMonthly\.remind\(env, event\)\.catch\(/);
  assert.match(w, /sga: async \(env\) => \(await apiSga\(env\)\)\.json\(\)/);
  assert.match(w, /onclick="tvMailTest\(\)"/); assert.match(w, /function tvMailTest\(\)\{/); assert.match(w, /JSON\.stringify\(\{send:true,test:true\}\)/);
  assert.match(toml, /^TRAVEL_REMINDER_TO = "rita\.berenyi@dg3\.com"$/m);
});

test("the training centre: last year on file as a total only reads a dash per line, never $0", () => {
  const tr = [{ year: 2026, month: 1, rental: 800, utilities: 100, hotel: 0, air: 0, other: 0, bank_charge: 0, total: 900 }, { year: 2025, month: 1, rental: 0, utilities: 0, hotel: 0, air: 0, other: 0, bank_charge: 0, total: 2072.44 }];
  const html = travelMonthlyEmail(buildTravelMonthly({ travel: travel(), training: tr, today: "2026-12-28" })).html;
  const row = html.slice(html.indexOf(">Rental<"), html.indexOf(">Utilities<"));
  assert.match(row, /\$800/); assert.match(row, /\u2014/); assert.equal(/\$0</.test(row), false);
  assert.match(html, /\$2,072/); // the total is said
});

// Night watch, 11 Dec 2026: last year's rows carry a cruise line only where TDG's bill placed them. On production the 2025
// workbook has no ship and the bill on file starts in July 2025, so $67,548 of Jan–May 2025 (52% of last year's Jan–Oct) had
// no line. The table printed last year's column without it and a blank on "Not placed": every line read as up on 2025 while
// crew travel was down. The unplaced money is counted on both sides, so each column adds up to the crew total.
test("by cruise line: last year's money the bill never placed is its own row, so each column adds up to the crew total", () => {
  const t = travel();
  for (const r of t.records) if (r.year === 2025 && r.kind === "crew" && r.month <= 5) r.client = null; // before the first bill
  const m = buildTravelMonthly({ travel: t, training: TRAINING, today: "2026-12-28" });
  assert.equal(m.unplacedPrev, 5 * 14000);
  assert.equal(m.lines.reduce((a, l) => a + l.prev, 0) + m.unplacedPrev, m.crew.ytdPrev);
  assert.equal(m.lines.reduce((a, l) => a + l.amount, 0) + m.unplaced, m.crew.ytd);
  const html = travelMonthlyEmail(m).html;
  const row = html.slice(html.indexOf("Not placed on a cruise line"), html.indexOf("</tr>", html.indexOf("Not placed on a cruise line")));
  assert.ok(row.includes("$70,000"), "last year's unplaced money is printed on the row");
  // nothing unplaced on either side: no such row
  assert.equal(travelMonthlyEmail(buildTravelMonthly({ travel: travel(), training: TRAINING, today: "2026-12-28" })).html.includes("Not placed on a cruise line"), false);
});

// Bug hunt, 14 Dec 2026: a year /api/travel has no row for has no workbook loaded. With only the 2026 workbook on file, the
// February 2027 email read "100% under budget, Jan" and the Thursday reminder found nothing missing. And a new year's
// workbook whose January sheet has no crew row yet is not a posted $0 month either.
test("a year with no workbook, or a tail month with no crew row, is not posted (14 Dec 2026)", async () => {
  const rows = [];
  for (let m = 1; m <= 12; m++) rows.push(rec(2026, m, "crew", "Cruz, Ana", 13000));
  const t = { today: "2027-02-22", budgetMo: 15000, closed: { 2026: 12, 2025: 12 }, workbookAsOf: {}, records: rows };
  const m = buildTravelMonthly({ travel: t, today: "2027-02-22" });
  assert.equal(m.year, 2027); assert.equal(m.covered, 0); assert.deepEqual(m.notLoaded, ["Jan"]);
  const mail = travelMonthlyEmail(m);
  assert.doesNotMatch(mail.subject, /under budget/);
  assert.match(mail.html, /No 2027 workbook on file yet/);
  assert.doesNotMatch(mail.html, /Workbook on file loaded +&nbsp;/);
  const sent = [];
  const svc = installTravelMonthly({ travel: async () => t, training: async () => [], getMeta: async () => null,
    setMeta: async (e, k, v) => sent.push(["meta", k, v]), send: async (e, env) => { sent.push(["mail", env.subject]); return { ok: true }; },
    log: async () => {}, now: () => new Date("2027-02-18T08:00:00Z") });
  const r = await svc.remind({ TRAVEL_REMINDER_TO: "rita@example.com" }, { scheduledTime: Date.parse("2027-02-18T08:00:00Z") });
  assert.equal(r.sent, true); assert.deepEqual(r.missing, ["Jan"]);
  // the 2027 workbook is loaded in February, January's crew sheet still empty (only the shoreside sheet typed)
  const t2 = { ...t, closed: { 2027: 1, 2026: 12, 2025: 12 }, records: rows.concat([rec(2027, 1, "shoreside", "Dexter Lawrance", 900)]) };
  const m2 = buildTravelMonthly({ travel: t2, today: "2027-02-22" });
  assert.equal(m2.covered, 0); assert.equal(m2.crew.ytdBudget, 0);
  assert.doesNotMatch(travelMonthlyEmail(m2).subject, /under budget/);
  assert.equal(postedMonths([5000, 0], 2, [3, 0]), 1);          // a tail month with no crew row
  assert.equal(postedMonths([5000, 0, 4000], 3, [3, 0, 2]), 3);  // a quiet month with posted months after it stands
});
