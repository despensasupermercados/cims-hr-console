// ONE WELCOME PER CONTRACT IS PER SHIP (8 Dec 2026 review, Ida Purnama SC-0040010, read off production).
// 6 Dec 12:00 UTC: the run welcomed him aboard Xcel (to xc_printer@celebrity.com and his own address) off an import card
// dated that morning (#407 now waits for Rita's ON-date tick on such a card). At 12:54 Rita moved the card to Getaway,
// sign-on 9 Dec. The welcome inside the same-contract window (#407: max(ABSORB_DAYS, WELCOME_LATE_DAYS) = 10 days) is read
// "already welcomed" WHATEVER THE SHIP, so once Rita ticks the Getaway date, the 6 Dec Xcel row swallows his real welcome.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installWelcome, WELCOME_DDL, WELCOME_ALTERS } from "../src/welcome_send.js";
import { installHub, HUB_DDL } from "../src/crew_hub_routes.js";

let DatabaseSync;
try { ({ DatabaseSync } = await import("node:sqlite")); } catch { /* asserted below */ }

const CONTACTS = [{ ship: "Celebrity Xcel", email: "xc_printer@celebrity.com", role: "printer" }];
const at7Miami = (y, m, d) => ({ scheduledTime: Date.UTC(y, m - 1, d, 12, 0) }); // 07:00 EST

function setup(legs) {
  const d = new DatabaseSync(":memory:");
  d.exec("CREATE TABLE crew (id TEXT, agency_id TEXT, first_name TEXT, last_name TEXT, rank_observed TEXT, email TEXT, baseline_count INTEGER, redacted INTEGER DEFAULT 0)");
  d.exec("CREATE TABLE crew_override (agency_id TEXT, email TEXT)");
  d.exec("CREATE TABLE activity_log (id TEXT PRIMARY KEY, user_id TEXT, action TEXT, detail TEXT, at TEXT)");
  d.exec("CREATE TABLE app_setting (k TEXT PRIMARY KEY, v TEXT)");
  d.exec("INSERT INTO crew (id, agency_id, first_name, last_name, rank_observed, email) VALUES ('crew_SC_0040010','SC-0040010','Ida Bagus Made','Purnama','Printer Specialist','baguspurnama0791@gmail.com')");
  d.exec("INSERT INTO app_setting VALUES ('welcome_auto_enabled','true'), ('welcome_auto_since','2026-10-19')");
  for (const q of [...HUB_DDL, ...WELCOME_DDL]) d.exec(q);
  for (const q of WELCOME_ALTERS) assert.throws(() => d.exec(q), /duplicate column/, "a new table already has the column; the ALTER is for production's");
  const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, a), all: async () => ({ results: d.prepare(sql).all(...args) }),
    first: async () => d.prepare(sql).get(...args) ?? null, run: async () => ({ meta: { changes: d.prepare(sql).run(...args).changes } }) });
  const env = { DB: { prepare: (s) => stmt(s), batch: async (st) => { const o = []; for (const x of st) o.push(await x.run()); return o; } } };
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  const mail = [], state = { today: "2026-12-09" };
  const hub = installHub({ ensure: async () => {}, boardLegs: async () => legs, bonusCount: async () => null, json, today: () => state.today });
  const w = installWelcome({ ensure: async () => {}, boardLegs: async () => legs, linkFor: (e, sc, who) => hub.linkFor(e, sc, who), contacts: async () => CONTACTS,
    sendMail: async (e, m) => { mail.push(m); return { ok: true }; }, json, today: () => state.today, origin: () => "https://cims.work" });
  return { d, env, w, mail, state };
}

// Rita's card (assignment as_1b72b8be), its ON date ticked
const card = (ship, on, off) => ({ sc: "SC-0040010", name: "Ida Bagus Made Purnama", ship, on, off, is_current: true, ours: true,
  source: "assignment", assignment_id: "as_1b72b8be-b2cc-4075-9dea-ee26fb74ac6e", onConfirmed: true });
// production's row, written before the table had a ship: the ship is in its activity_log line
const XCEL_6DEC = (d) => {
  d.exec("INSERT INTO welcome_send (sc, on_key, sent_at, sent_by, to_json) VALUES ('SC-0040010','2026-12-06','2026-12-06T12:00:59.786Z','auto','{}')");
  d.exec("INSERT INTO activity_log VALUES ('act_1','auto','welcome_send','SC-0040010 Xcel 2026-12-06 to xc_printer@celebrity.com, baguspurnama0791@gmail.com','2026-12-06T12:00:59.786Z')");
};

test("node:sqlite is available, so the tests below actually run", () => assert.ok(DatabaseSync));

test("Purnama's Getaway welcome on 9 Dec is sent: the 6 Dec welcome went to another ship", async () => {
  const { d, env, w, mail } = setup([card("Getaway", "2026-12-09", "2027-07-03")]);
  XCEL_6DEC(d);
  const r = await w.run(env, at7Miami(2026, 12, 9));
  assert.deepEqual(r.sent.map((x) => [x.sc, x.ship]), [["SC-0040010", "Getaway"]]);
  assert.deepEqual(mail[0].to, ["baguspurnama0791@gmail.com"], "no Getaway mailbox on record: his own address");
  assert.equal(d.prepare("SELECT ship FROM welcome_send WHERE on_key='2026-12-09'").get().ship, "Getaway", "the welcome keeps its ship");
});

test("the same ship inside the window is still the same contract: one welcome (23 Oct 2026 rule)", async () => {
  const { d, env, w, mail, state } = setup([card("Xcel", "2026-12-08", "2027-07-08")]);
  d.exec("INSERT INTO welcome_send (sc, on_key, sent_at, sent_by, to_json, ship) VALUES ('SC-0040010','2026-12-06','2026-12-06T12:00:59Z','auto','{}','MV CELEBRITY XCEL')");
  state.today = "2026-12-08";
  await w.run(env, at7Miami(2026, 12, 8));
  assert.equal(mail.length, 0, "Xcel 6 Dec and Xcel 8 Dec: one contract re-dated, never a second welcome");
});

test("the same ship from the old log line: Xcel 6 Dec blocks an Xcel 9 Dec welcome", async () => {
  const { d, env, w, mail } = setup([card("Celebrity Xcel", "2026-12-09", "2027-07-09")]);
  XCEL_6DEC(d);
  await w.run(env, at7Miami(2026, 12, 9));
  assert.equal(mail.length, 0);
});

test("an old welcome whose ship cannot be read still counts: never a second welcome on a guess", async () => {
  const { d, env, w, mail } = setup([card("Getaway", "2026-12-09", "2027-07-03")]);
  d.exec("INSERT INTO welcome_send (sc, on_key, sent_at, sent_by, to_json) VALUES ('SC-0040010','2026-12-06','2026-12-06T12:00:59Z','auto','{}')");
  await w.run(env, at7Miami(2026, 12, 9));
  assert.equal(mail.length, 0);
});

test("the profile's dry run names the earlier welcome only when it was this ship", async () => {
  const { d, env, w } = setup([card("Getaway", "2026-12-09", "2027-07-03")]);
  XCEL_6DEC(d);
  const dry = await w.sendFor(env, "SC-0040010", { dry: true });
  assert.equal(dry.sent_before, null, "the Xcel welcome is not this contract's");
});
