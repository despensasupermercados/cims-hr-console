// The monthly travel dashboard email (Miguel, 8 Dec 2026: "send that email to rita and myself .. keep the numbers .. this
// should be monthly"; 9 Dec 2026: "make this email the last Monday of the month instead"). The model reads what the Travel
// tab reads; the budget is crew travel's alone; a month not in the workbook is said, never counted; one send a month.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lastMondayOfMonth, reportYear, buildTravelMonthly, snapshotOf, postedMonths } from "../src/travel_monthly.js";
import { travelMonthlyEmail, TEMPLATE_ID } from "../src/emails/hr.travel.monthly.v1.js";
import { installTravelMonthly, recipientsOf, dueAt, localClock, META_SENT, snapshotKey, ACTION } from "../src/travel_monthly_send.js";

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
  return { sent, logs, meta, travel: async () => travel(), training: async () => TRAINING,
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
