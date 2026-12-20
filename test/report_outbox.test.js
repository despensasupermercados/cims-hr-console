// The report outbox (src/report_outbox.js): platform door for report emails whose data lives outside the estate.
// Pins: recipient domain lock, failed sends are not stamped, old rows expire instead of sending, drain cap.
import test from "node:test";
import assert from "node:assert/strict";
import { installReportOutbox, allowedRecipients, DRAIN_LIMIT, MAX_AGE_DAYS, REPORT_OUTBOX_DDL } from "../src/report_outbox.js";

test("allowedRecipients keeps only dg3.com and cims.work, dedupes, drops junk", () => {
  assert.deepEqual(
    allowedRecipients("Miguel.Sanmartin@dg3.com, miguel.sanmartin@DG3.com; cims@cims.work attacker@evil.com, not-an-email, rita@dg3.com"),
    ["Miguel.Sanmartin@dg3.com", "cims@cims.work", "rita@dg3.com"]
  );
  assert.deepEqual(allowedRecipients("someone@gmail.com, x@despensa.cl"), []);
  assert.deepEqual(allowedRecipients(""), []);
  assert.deepEqual(allowedRecipients(null), []);
});

function fakeDeps(rows, { sendOk = true } = {}) {
  const calls = { ensured: 0, sent: [], stamps: [], logs: [] };
  const deps = {
    ensure: async () => { calls.ensured++; },
    rows: async (_env, limit) => rows.slice(0, limit),
    stamp: async (_env, id, patch) => { calls.stamps.push({ id, ...patch }); },
    send: async (_env, envelope) => { calls.sent.push(envelope); return sendOk ? { ok: true } : { ok: false, error: "resend down" }; },
    log: async (_env, _email, action, detail) => { calls.logs.push({ action, detail }); },
    now: () => new Date("2026-12-20T12:00:00Z"),
  };
  return { deps, calls };
}

const freshRow = (over = {}) => ({ id: 1, created_at: "2026-12-20 09:00:00", template_id: "reports.invoices.monthly.v1", subject: "CIMS Invoices", html: "<p>x</p>", to_csv: "Miguel.Sanmartin@dg3.com", reply_to: null, attempts: 0, ...over });

test("drain sends a fresh row critical:true with locked recipients and stamps sent_at", async () => {
  const { deps, calls } = fakeDeps([freshRow()]);
  const out = await installReportOutbox(deps).drain({});
  assert.equal(out.length, 1);
  assert.equal(out[0].sent, true);
  assert.equal(calls.sent.length, 1);
  const env = calls.sent[0];
  assert.equal(env.critical, true);
  assert.equal(env.idempotencyKey, "report_outbox:1");
  assert.deepEqual(env.to, ["Miguel.Sanmartin@dg3.com"]);
  assert.ok(calls.stamps.some((s) => s.id === 1 && s.sent_at));
});

test("a failed send is NOT stamped sent; attempts and last_error are recorded", async () => {
  const { deps, calls } = fakeDeps([freshRow()], { sendOk: false });
  const out = await installReportOutbox(deps).drain({});
  assert.equal(out[0].sent, false);
  assert.ok(!calls.stamps.some((s) => s.sent_at));
  assert.ok(calls.stamps.some((s) => s.id === 1 && s.attempts === 1 && /resend down/.test(s.last_error)));
});

test("a row with no allowed recipient is rejected, never sent", async () => {
  const { deps, calls } = fakeDeps([freshRow({ to_csv: "boss@evil.com" })]);
  const out = await installReportOutbox(deps).drain({});
  assert.equal(out[0].rejected, true);
  assert.equal(calls.sent.length, 0);
  assert.ok(calls.stamps.some((s) => s.id === 1 && s.expired_at));
});

test("a row older than MAX_AGE_DAYS expires instead of sending", async () => {
  const { deps, calls } = fakeDeps([freshRow({ created_at: "2026-12-01 09:00:00" })]);
  const out = await installReportOutbox(deps).drain({});
  assert.equal(out[0].expired, true);
  assert.equal(calls.sent.length, 0);
  assert.ok(MAX_AGE_DAYS < 20); // the December 1 row above must stay older than the cap for this pin to mean anything
});

test("drain asks for at most DRAIN_LIMIT rows", async () => {
  const rows = Array.from({ length: 12 }, (_, i) => freshRow({ id: i + 1 }));
  const { deps, calls } = fakeDeps(rows);
  const out = await installReportOutbox(deps).drain({});
  assert.equal(out.length, DRAIN_LIMIT);
  assert.equal(calls.sent.length, DRAIN_LIMIT);
});

test("reply_to outside the allowed domains is dropped from the envelope", async () => {
  const { deps, calls } = fakeDeps([freshRow({ reply_to: "spoof@evil.com" })]);
  await installReportOutbox(deps).drain({});
  assert.equal(calls.sent[0].replyTo, undefined);
});

test("DDL creates the table idempotently", () => {
  assert.ok(/CREATE TABLE IF NOT EXISTS report_outbox/.test(REPORT_OUTBOX_DDL));
});

// CI trigger: apply-bot pushes with the Actions token, which emits no pull_request event; this comment re-runs the gate on the rebuilt worker.js.
