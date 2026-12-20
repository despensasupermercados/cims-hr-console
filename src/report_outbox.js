// REPORT OUTBOX — the platform door for report emails whose DATA lives outside the estate
// (Miguel, 20 Dec 2026: "Don't send it from my despensa email. Use the platform we have already develop at CIMS").
// First user: the monthly CIMS invoice analysis, built by a scheduled Claude task from Miguel's Outlook — the task
// cannot reach the MAILER binding (binding-only by design, Brain recEv9kZEp5G9HKcB), so it INSERTs the finished
// HTML into report_outbox over the authenticated Cloudflare D1 connection, and this worker's hourly cron sends it
// from CIMS <cims@cims.work>. No new route, no new key: writing the table already requires Cloudflare account auth.
//   - RECIPIENTS ARE LOCKED: only @dg3.com and @cims.work, pinned by test/report_outbox.test.js. A poisoned row
//     cannot mail outsiders; the worst a write can do is email the team a report.
//   - A failed send is not stamped; the next hour retries (same shape as travel_monthly_send). critical:true on the
//     envelope, so the mailer's own outbox also retries provider failures.
//   - At most DRAIN_LIMIT rows an hour; oldest first; a row older than MAX_AGE_DAYS is marked expired, never sent.
// Not money (CLAUDE.md §1). Content only; the mailer owns delivery.

export const DRAIN_LIMIT = 5;
export const MAX_AGE_DAYS = 7;
export const ALLOWED_DOMAINS = ["dg3.com", "cims.work"];

export const REPORT_OUTBOX_DDL =
  "CREATE TABLE IF NOT EXISTS report_outbox (" +
  "id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT (datetime('now')), " +
  "template_id TEXT NOT NULL, subject TEXT NOT NULL, html TEXT NOT NULL, to_csv TEXT NOT NULL, " +
  "reply_to TEXT, sent_at TEXT, expired_at TEXT, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT)";

export function allowedRecipients(toCsv) {
  const seen = new Set();
  return String(toCsv || "").split(/[,;\s]+/).map((s) => s.trim())
    .filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s))
    .filter((s) => ALLOWED_DOMAINS.includes(s.toLowerCase().split("@")[1]))
    .filter((s) => { const k = s.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

// deps: { ensure(env), rows(env, limit), stamp(env, id, patch), send(env, envelope), log(env, email, action, detail), now() }
export function installReportOutbox(deps) {
  async function drain(env) {
    await deps.ensure(env);
    const rows = await deps.rows(env, DRAIN_LIMIT);
    const out = [];
    for (const row of rows) {
      const ageDays = (deps.now().getTime() - new Date(row.created_at + "Z").getTime()) / 86400000;
      if (ageDays > MAX_AGE_DAYS) {
        await deps.stamp(env, row.id, { expired_at: deps.now().toISOString() });
        await deps.log(env, null, "report_outbox_expired", JSON.stringify({ id: row.id, template_id: row.template_id }));
        out.push({ id: row.id, expired: true });
        continue;
      }
      const to = allowedRecipients(row.to_csv);
      if (!to.length) {
        await deps.stamp(env, row.id, { expired_at: deps.now().toISOString(), last_error: "no allowed recipient" });
        await deps.log(env, null, "report_outbox_rejected", JSON.stringify({ id: row.id, to_csv: String(row.to_csv).slice(0, 200) }));
        out.push({ id: row.id, rejected: true });
        continue;
      }
      const envelope = { templateId: row.template_id, idempotencyKey: "report_outbox:" + row.id, to, subject: row.subject, html: row.html, critical: true };
      if (row.reply_to && allowedRecipients(row.reply_to).length) envelope.replyTo = allowedRecipients(row.reply_to)[0];
      const res = await deps.send(env, envelope);
      if (res && res.ok) {
        await deps.stamp(env, row.id, { sent_at: deps.now().toISOString() });
        await deps.log(env, null, "report_outbox_sent", JSON.stringify({ id: row.id, template_id: row.template_id, to, subject: String(row.subject).slice(0, 160) }));
        out.push({ id: row.id, sent: true, to });
      } else {
        await deps.stamp(env, row.id, { attempts: (row.attempts || 0) + 1, last_error: String((res && res.error) || "mailer").slice(0, 200) });
        out.push({ id: row.id, sent: false });
      }
    }
    return out;
  }
  return { drain };
}
