// THE MONTHLY TRAVEL DASHBOARD EMAIL — the send (Miguel, 8 Dec 2026: "send that email to rita and myself .. keep the numbers
// .. this should be monthly"; 9 Dec 2026: "make this email the last Monday of the month instead"; "wire all and make it
// ready"). Brain recUQNMtgQWjvxoYM, recoyjQaL7mwfDFJH.
//   - WHEN: the last Monday of the month, 08:00 Europe/Budapest, from the hourly cron. Once a month (data_meta
//     `travel_monthly_last_sent` = YYYY-MM). A missed hour is caught up: any later hour that Monday, or any later day of the
//     same month, sends it once. A mail that did not go is not stamped, so the next hour tries again.
//   - WHO: TRAVEL_REPORT_TO (wrangler.toml [vars]). Unset = nothing is sent, never a guess.
//   - WHAT: what the Travel tab reads (deps.travel = /api/travel's object, deps.training = training_cost), through
//     buildTravelMonthly. Nothing is parsed or reconciled here (CLAUDE.md §3, §6). Not money (§1).
//   - KEPT: the month's figures, no names, on data_meta `travel_monthly:<YYYY-MM>` (snapshotOf), so a later year reads
//     against this one whatever happens to the workbook.
import { buildTravelMonthly, snapshotOf, lastMondayOfMonth } from "./travel_monthly.js";
import { travelMonthlyEmail, TEMPLATE_ID } from "./emails/hr.travel.monthly.v1.js";
import { travelReminderEmail, TEMPLATE_ID as REMINDER_TEMPLATE } from "./emails/hr.travel.reminder.v1.js";

export const TRAVEL_TZ = "Europe/Budapest";
export const TRAVEL_HOUR = 8;
export const META_SENT = "travel_monthly_last_sent";
export const snapshotKey = (month) => "travel_monthly:" + month;
export const ACTION = "travel_monthly_email";
// THE REMINDER (Miguel, 10 Dec 2026, "ok deploy"): the email is only as current as the last workbook loaded, so four days
// before it (the Thursday before the last Monday, 08:00 Budapest; caught up until the Sunday) TRAVEL_REMINDER_TO is told
// which finished months are not posted. Nothing missing = nothing sent. Once a month, like the email.
export const REMINDER_DAYS_BEFORE = 4;
export const META_REMINDED = "travel_reminder_last_sent";
export const REMINDER_ACTION = "travel_reminder_email";
const dayPlus = (isoDay, n) => { const d = new Date(isoDay + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export function reminderRecipients(env) { return recipientsOf({ TRAVEL_REPORT_TO: (env && env.TRAVEL_REMINDER_TO) || "" }); }
// Is the reminder due at `now`? From 08:00 on the Thursday before the last Monday until that Monday begins.
export function reminderDueAt(now) {
  const { day, hour } = localClock(now), monday = lastMondayOfMonth(day), from = dayPlus(monday, -REMINDER_DAYS_BEFORE);
  return { due: day < monday && (day > from || (day === from && hour >= TRAVEL_HOUR)), day, month: day.slice(0, 7), monday, from };
}

export function recipientsOf(env) {
  const seen = new Set();
  return String((env && env.TRAVEL_REPORT_TO) || "").split(/[,;\s]+/).map((s) => s.trim()).filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s))
    .filter((s) => { const k = s.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

// The calendar day and hour in Budapest at `now` (a Date).
export function localClock(now, tz = TRAVEL_TZ) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false }).formatToParts(now);
  const get = (t) => (parts.find((x) => x.type === t) || {}).value;
  return { day: get("year") + "-" + get("month") + "-" + get("day"), hour: +get("hour") % 24 };
}

// Is the month's email due at `now`? From 08:00 on the last Monday to the end of that month.
export function dueAt(now) {
  const { day, hour } = localClock(now), monday = lastMondayOfMonth(day);
  return { due: day > monday || (day === monday && hour >= TRAVEL_HOUR), day, month: day.slice(0, 7), monday };
}

// deps: { travel(env) -> /api/travel's object, training(env) -> rows, sga(env) -> /api/sga's object (optional), getMeta(env, k) -> string|null, setMeta(env, k, v),
//         send(env, envelope) -> { ok }, log(env, email, action, detail), now() -> Date }
export function installTravelMonthly(deps) {
  async function compose(env, day, test) {
    const [travel, training, sga] = await Promise.all([deps.travel(env), deps.training(env), deps.sga ? deps.sga(env).catch(() => null) : null]);
    const model = buildTravelMonthly({ travel, training, sga, today: day });
    return { model, mail: travelMonthlyEmail(model, { test: !!test }) };
  }
  // The cron's entry: sends at most once a month, and only when due.
  async function run(env, event) {
    const now = event && event.scheduledTime ? new Date(event.scheduledTime) : deps.now();
    const when = dueAt(now);
    if (!when.due) return { ok: true, skipped: "not_due", ...when };
    if ((await deps.getMeta(env, META_SENT)) === when.month) return { ok: true, skipped: "already_sent", ...when };
    const to = recipientsOf(env);
    if (!to.length) return { ok: false, error: "no_recipient", ...when };
    const { model, mail } = await compose(env, when.day, false);
    const res = await deps.send(env, { templateId: TEMPLATE_ID, idempotencyKey: TEMPLATE_ID + ":" + when.month, to, subject: mail.subject, html: mail.html, text: mail.text, critical: true });
    if (!res || !res.ok) {
      await deps.log(env, null, ACTION + "_failed", JSON.stringify({ month: when.month, error: String((res && res.error) || "mailer").slice(0, 200) }));
      return { ok: false, error: "not_sent", ...when };
    }
    await deps.setMeta(env, META_SENT, when.month);
    await deps.setMeta(env, snapshotKey(when.month), JSON.stringify(snapshotOf(model)));
    await deps.log(env, null, ACTION, JSON.stringify({ month: when.month, to, subject: mail.subject, covered: model.covered }));
    return { ok: true, sent: true, to, subject: mail.subject, ...when };
  }
  // The reminder's own run, from the same hourly cron. A month with nothing missing is stamped and nobody is written to.
  async function remind(env, event) {
    const now = event && event.scheduledTime ? new Date(event.scheduledTime) : deps.now();
    const when = reminderDueAt(now);
    if (!when.due) return { ok: true, skipped: "not_due", ...when };
    if ((await deps.getMeta(env, META_REMINDED)) === when.month) return { ok: true, skipped: "already_done", ...when };
    const to = reminderRecipients(env);
    if (!to.length) return { ok: false, error: "no_recipient", ...when };
    const { model } = await compose(env, when.day, false);
    const missing = model.thin.concat(model.notLoaded);
    if (!missing.length) { await deps.setMeta(env, META_REMINDED, when.month); return { ok: true, skipped: "nothing_missing", ...when }; }
    const mail = travelReminderEmail(model, { sendDay: when.monday });
    const res = await deps.send(env, { templateId: REMINDER_TEMPLATE, idempotencyKey: REMINDER_TEMPLATE + ":" + when.month, to, subject: mail.subject, html: mail.html, text: mail.text, critical: true });
    if (!res || !res.ok) {
      await deps.log(env, null, REMINDER_ACTION + "_failed", JSON.stringify({ month: when.month, error: String((res && res.error) || "mailer").slice(0, 200) }));
      return { ok: false, error: "not_sent", ...when };
    }
    await deps.setMeta(env, META_REMINDED, when.month);
    await deps.log(env, null, REMINDER_ACTION, JSON.stringify({ month: when.month, to, missing }));
    return { ok: true, sent: true, to, missing, subject: mail.subject, ...when };
  }
  // What the reminder would say today (signed in, sends nothing): null when nothing is missing.
  async function reminderPreview(env) {
    const day = localClock(deps.now()).day, { model } = await compose(env, day, false);
    return model.thin.concat(model.notLoaded).length ? travelReminderEmail(model, { sendDay: lastMondayOfMonth(day) }) : null;
  }
  // The page a signed-in user opens to see this month's email with today's data. Sends nothing, writes nothing.
  async function preview(env) {
    const { mail } = await compose(env, localClock(deps.now()).day, false);
    return mail;
  }
  // A signed-in user's own request. Without `send` it is a dry run that names the recipients and the subject. `test` sends
  // ONE copy to the person asking, marked [TEST], and stamps nothing; a real send goes to TRAVEL_REPORT_TO and stamps the
  // month like the cron (so the cron does not send it a second time).
  async function sendNow(env, session, body) {
    const when = dueAt(deps.now()), me = session && session.email, test = !!(body && body.test);
    const to = test ? (me ? [me] : []) : recipientsOf(env);
    const { model, mail } = await compose(env, when.day, test);
    const out = { recipients: to, subject: mail.subject, month: when.month, lastMonday: when.monday, alreadySent: (await deps.getMeta(env, META_SENT)) === when.month };
    if (!body || !body.send) return { ok: true, dryRun: true, ...out };
    if (!to.length) return { ok: false, error: "no_recipient", ...out };
    if (!test && out.alreadySent && !body.resend) return { ok: false, error: "already_sent", ...out };
    const res = await deps.send(env, { templateId: TEMPLATE_ID, to, subject: mail.subject, html: mail.html, text: mail.text, critical: !test });
    if (!res || !res.ok) return { ok: false, error: "not_sent", detail: (res && res.error) || "mailer", ...out };
    if (!test) { await deps.setMeta(env, META_SENT, when.month); await deps.setMeta(env, snapshotKey(when.month), JSON.stringify(snapshotOf(model))); }
    await deps.log(env, me, ACTION + (test ? "_test" : ""), JSON.stringify({ month: when.month, to, subject: mail.subject, by: me || null }));
    return { ok: true, sent: true, ...out };
  }
  return { run, remind, preview, reminderPreview, sendNow };
}
