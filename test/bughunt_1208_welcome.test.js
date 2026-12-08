// THE WELCOME, 8 Dec 2026 review (Ida Purnama, SC-0040010). Two faults, one crew, both read off production:
//  1. 6 Dec 10:11 UTC: TDG's file earmarked him for Xcel, where the seat has no embark date, so the import's earmark card
//     (createEarmarkCard -> defaultProjectionDates: sign-on = the printer's sign-off, else TODAY) was dated 6 Dec, the day
//     it was made. At 12:00 the welcome run read it as a contract that started that morning and welcomed him aboard Xcel,
//     to xc_printer@celebrity.com and his own address. Nobody had said he embarked: the date was a default.
//  2. At 12:54 Rita moved the card to Getaway, sign-on 9 Dec. On 9 Dec the run finds the 6 Dec Xcel row (any welcome within
//     ABSORB_DAYS of the sign-on, whatever the ship) and skips his real welcome without a word.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installWelcome, welcomeDue, datedByDefault, WELCOME_DDL, WELCOME_ALTERS } from "../src/welcome_send.js";
import { installHub, HUB_DDL } from "../src/crew_hub_routes.js";

let DatabaseSync;
try { ({ DatabaseSync } = await import("node:sqlite")); } catch { /* asserted below */ }

const CONTACTS = [
  { ship: "Celebrity Xcel", email: "xc_printer@celebrity.com", role: "printer" },
];
const at7Miami = (y, m, d) => ({ scheduledTime: Date.UTC(y, m - 1, d, 12, 0) }); // 07:00 EST

function setup({ legs, cards = [] }) {
  const d = new DatabaseSync(":memory:");
  d.exec("CREATE TABLE crew (id TEXT, agency_id TEXT, first_name TEXT, last_name TEXT, rank_observed TEXT, email TEXT, baseline_count INTEGER)");
  d.exec("CREATE TABLE crew_override (agency_id TEXT, email TEXT)");
  d.exec("CREATE TABLE activity_log (id TEXT PRIMARY KEY, user_id TEXT, action TEXT, detail TEXT, at TEXT)");
  d.exec("CREATE TABLE app_setting (k TEXT PRIMARY KEY, v TEXT)");
  d.exec("CREATE TABLE assignment (id TEXT PRIMARY KEY, created_at TEXT, updated_at TEXT, on_date_conf INTEGER)");
  d.exec("INSERT INTO crew VALUES ('crew_SC_0040010','SC-0040010','Ida Bagus Made','Purnama','Printer Specialist','baguspurnama0791@gmail.com',NULL)");
  d.exec("INSERT INTO app_setting VALUES ('welcome_auto_enabled','true'), ('welcome_auto_since','2026-10-19')");
  for (const c of cards) d.prepare("INSERT INTO assignment VALUES (?,?,?,?)").run(c.id, c.created_at, c.updated_at || c.created_at, c.on_date_conf);
  const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, a), all: async () => ({ results: d.prepare(sql).all(...args) }),
    first: async () => d.prepare(sql).get(...args) ?? null, run: async () => ({ meta: { changes: d.prepare(sql).run(...args).changes } }) });
  const env = { DB: { prepare: (s) => stmt(s), batch: async (st) => { const o = []; for (const x of st) o.push(await x.run()); return o; } } };
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  const mail = [];
  const state = { today: "2026-12-06", legs };
  // the tables as the guard leaves them: production's rows written before 8 Dec 2026 carry no ship (NULL)
  for (const q of [...HUB_DDL, ...WELCOME_DDL]) d.exec(q);
  for (const q of WELCOME_ALTERS) assert.throws(() => d.exec(q), /duplicate column/, "a new table already has the column; the ALTER is for production's");
  const ddl = async () => {};
  const hub = installHub({ ensure: ddl, boardLegs: async () => state.legs, bonusCount: async () => null, json, today: () => state.today });
  const w = installWelcome({ ensure: ddl, boardLegs: async () => state.legs, linkFor: (e, sc, who) => hub.linkFor(e, sc, who), contacts: async () => CONTACTS,
    sendMail: async (e, m) => { mail.push(m); return { ok: true }; }, json, today: () => state.today, origin: () => "https://cims.work" });
  return { d, env, w, mail, state, ddl };
}

// The card as production holds it (assignment as_1b72b8be): made by the import at 10:11:57 on 6 Dec, on Xcel, dated that day.
const CARD = { id: "as_1b72b8be-b2cc-4075-9dea-ee26fb74ac6e", created_at: "2026-12-06T10:11:57.657Z", on_date_conf: 0 };
const cardLeg = (ship, on, off) => ({ sc: "SC-0040010", name: "Ida Bagus Made Purnama", ship, on, off, is_current: true, ours: true,
  source: "assignment", assignment_id: CARD.id });

test("node:sqlite is available, so the tests below actually run", () => assert.ok(DatabaseSync));

test("a card dated by default to the day it was made is not an embark: no welcome aboard Xcel on 6 Dec", async () => {
  const { w, env, mail, d } = setup({ legs: [cardLeg("Xcel", "2026-12-06", "2027-07-06")], cards: [CARD] });
  const r = await w.run(env, at7Miami(2026, 12, 6));
  assert.equal(mail.length, 0, "nobody said he embarked: the sign-on was the import's default, today");
  assert.deepEqual(r.held.map((x) => [x.sc, x.ship, x.why]), [["SC-0040010", "Xcel", "card_dated_by_default"]]);
  assert.equal(d.prepare("SELECT COUNT(*) n FROM welcome_send").get().n, 0);
  assert.equal(d.prepare("SELECT COUNT(*) n FROM activity_log WHERE action='welcome_send_failed'").get().n, 0, "a held card is no failure");
});

test("the same card once Rita confirms the date is welcomed the next morning, inside the catch-up", async () => {
  const { w, env, mail, d, state } = setup({ legs: [cardLeg("Xcel", "2026-12-06", "2027-07-06")], cards: [{ ...CARD, on_date_conf: 1 }] });
  state.today = "2026-12-07";
  const r = await w.run(env, at7Miami(2026, 12, 7));
  assert.deepEqual(r.sent.map((x) => x.sc), ["SC-0040010"]);
  assert.deepEqual(mail[0].to, ["xc_printer@celebrity.com", "baguspurnama0791@gmail.com"]);
  assert.equal(d.prepare("SELECT ship FROM welcome_send").get().ship, "Xcel", "the welcome keeps its ship");
});

test("a card planned ahead is welcomed on its sign-on as before (Eclipse, made 28 Nov for 3 Dec)", async () => {
  const card = { id: "as_9d700905", created_at: "2026-11-28T17:25:58Z", on_date_conf: 0 };
  const leg = { sc: "SC-0040010", ship: "Eclipse", on: "2026-12-03", off: "2027-07-03", is_current: true, ours: true, source: "assignment", assignment_id: card.id };
  const { w, env, mail, state } = setup({ legs: [leg], cards: [card] });
  state.today = "2026-12-03";
  assert.deepEqual((await w.run(env, at7Miami(2026, 12, 3))).sent.map((x) => x.sc), ["SC-0040010"]);
  assert.equal(mail.length, 1);
});

test("datedByDefault: only a card, only when made on or after its sign-on day, never once Rita confirmed the date", () => {
  const leg = cardLeg("Xcel", "2026-12-06");
  assert.equal(datedByDefault(CARD, leg), true);
  assert.equal(datedByDefault({ ...CARD, on_date_conf: 1 }, leg), false);
  assert.equal(datedByDefault({ ...CARD, created_at: "2026-12-05T23:00:00Z" }, leg), false, "made the day before: a plan");
  assert.equal(datedByDefault(CARD, { ...leg, source: "registry" }), false, "TDG's embark date is a fact");
  assert.equal(datedByDefault(null, leg), false);
});

test("Purnama's Getaway welcome on 9 Dec is sent: the 6 Dec welcome was another ship", async () => {
  const { w, env, mail, d, state } = setup({ legs: [cardLeg("Getaway", "2026-12-09", "2027-07-03")], cards: [CARD] });
  // production's row, written before the table had a ship: the ship is in its activity_log line
  d.exec("INSERT INTO welcome_send (sc, on_key, sent_at, sent_by, to_json) VALUES ('SC-0040010','2026-12-06','2026-12-06T12:00:59.786Z','auto','{}')");
  d.exec("INSERT INTO activity_log VALUES ('act_1','auto','welcome_send','SC-0040010 Xcel 2026-12-06 to xc_printer@celebrity.com, baguspurnama0791@gmail.com','2026-12-06T12:00:59.786Z')");
  state.today = "2026-12-09";
  const r = await w.run(env, at7Miami(2026, 12, 9));
  assert.deepEqual(r.sent.map((x) => [x.sc, x.ship]), [["SC-0040010", "Getaway"]]);
  assert.equal(mail.length, 1);
  assert.deepEqual(mail[0].to, ["baguspurnama0791@gmail.com"], "no Getaway mailbox on record: his own address");
});

test("the same ship within ABSORB_DAYS is still the same contract: one welcome (23 Oct 2026 rule)", async () => {
  const { w, env, mail, d, state } = setup({ legs: [cardLeg("Xcel", "2026-12-08", "2027-07-08")], cards: [{ ...CARD, created_at: "2026-12-01T09:00:00Z" }] });
  state.today = "2026-12-08";
  d.exec("INSERT INTO welcome_send (sc, on_key, sent_at, sent_by, to_json, ship) VALUES ('SC-0040010','2026-12-06','2026-12-06T12:00:59Z','auto','{}','MV CELEBRITY XCEL')");
  await w.run(env, at7Miami(2026, 12, 8));
  assert.equal(mail.length, 0, "Xcel 6 Dec and Xcel 8 Dec: one contract re-dated, never a second welcome");
});

test("an old welcome whose ship cannot be read still counts: never a second welcome on a guess", async () => {
  const { w, env, mail, d, state } = setup({ legs: [cardLeg("Getaway", "2026-12-09", "2027-07-03")], cards: [CARD] });
  d.exec("INSERT INTO welcome_send (sc, on_key, sent_at, sent_by, to_json) VALUES ('SC-0040010','2026-12-06','2026-12-06T12:00:59Z','auto','{}')");
  state.today = "2026-12-09";
  await w.run(env, at7Miami(2026, 12, 9));
  assert.equal(mail.length, 0);
});

test("welcomeDue is unchanged: the hold is the run's, read from the card", () => {
  assert.deepEqual(welcomeDue([cardLeg("Xcel", "2026-12-06")], "2026-12-06", "2026-10-19").map((l) => l.sc), ["SC-0040010"]);
});
