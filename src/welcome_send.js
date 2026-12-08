// THE WELCOME ABOARD SEND (Miguel + Rita, 19 Oct 2026: "rita sends that email when the crew signs to the ship .. we will
// send it to the ship and to his personal email upon the same date"; then "we change the way we do it .. no more files with
// the exception of the excel file for expenses" — the Crew Hub carries what the PDFs did, so the email attaches NOTHING and
// the Expense Report is a download link). To: the ship's mailbox (cims-timecard ship_contact, the audit's own rule) AND the
// personal address; CC + reply-to Rita (it is her email today). Once per contract (welcome_send, keyed on the sign-on). The
// daily run (07:00 Miami time — Miguel, 19 Oct 2026: "the same day that the crew sign on .. 7am miami time") sends on the
// sign-on day, catching up WELCOME_CATCHUP_DAYS if a run was
// missed; it is OFF until switched on, and switching on never emails a contract that started before that day. A training
// visit is never welcomed. Nothing here is money (§1). Pinned by test/welcome_send.test.js.
import { welcomeContext, currentLeg, markCardVisits } from "./welcome_context.js";
import { welcomeEmail } from "./emails/hr.welcome.v1.js";
import { shipMailbox } from "./audit.js";
import { ABSORB_DAYS } from "./counter_sync.js";
import { shipWord } from "./ship_codes.js";

export const WELCOME_TEMPLATE = "hr.welcome.v1";
export const WELCOME_CATCHUP_DAYS = 2;
export const WELCOME_TZ = "America/New_York";
export const WELCOME_HOUR = "07";
export const WELCOME_CC = "Rita.Berenyi@dg3.com";
export const WELCOME_DDL = [
  "CREATE TABLE IF NOT EXISTS welcome_send (sc TEXT NOT NULL, on_key TEXT NOT NULL, sent_at TEXT NOT NULL, sent_by TEXT, to_json TEXT, ship TEXT, PRIMARY KEY (sc, on_key))",
];
// The ship each welcome went to (8 Dec 2026): "once per contract" is the same ship within ABSORB_DAYS, and a welcome on
// another ship is another contract. A new table has the column; production's gets it from this ALTER (addColumn). Rows
// written before it read their ship from their activity_log line.
export const WELCOME_ALTERS = ["ALTER TABLE welcome_send ADD COLUMN ship TEXT"];
const iso = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const emailOk = (e) => /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(String(e || "").trim());
export const addDays = (d, n) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// Who gets it: the ship's mailbox and the personal address, both To, never the same address twice; Rita in copy.
export function welcomeRecipients({ contacts, ship, personal }) {
  const box = shipMailbox(contacts, ship);
  const mine = emailOk(personal) ? String(personal).trim() : null;
  const to = [];
  for (const a of [box, mine]) if (a && !to.some((x) => x.toLowerCase() === a.toLowerCase())) to.push(a);
  return { to, ship: box, personal: mine, cc: [WELCOME_CC].filter((c) => !to.some((x) => x.toLowerCase() === c.toLowerCase())) };
}

// The contracts the daily run welcomes: running, not a visit, signed on between (today - catch-up) and today, and never
// before the day the switch went on.
// A SIGN-ON THE CONSOLE LEARNS LATE IS WELCOMED LATE (Miguel, 16 Nov 2026: "Send it late"): a contract TDG's file dates
// (no card told the console the day) can appear days after the embark, past the two-day catch-up — it got no welcome and
// nothing listed it. Such a contract is welcomed by itself up to WELCOME_LATE_DAYS after its sign-on; the email already
// says "is yours since <date>" on any day after the sign-on. Once per contract as ever (the run checks welcome_send).
export const WELCOME_LATE_DAYS = 10;
export function welcomeDue(legs, today, since) {
  const sinceDay = iso(since) || "0000-00-00";
  const lo = [addDays(today, -WELCOME_CATCHUP_DAYS), sinceDay].sort().pop();
  const loLate = [addDays(today, -WELCOME_LATE_DAYS), sinceDay].sort().pop();
  const seen = new Set(), out = [];
  for (const l of Array.isArray(legs) ? legs : []) {
    if (!l || !l.sc || seen.has(l.sc)) continue;
    const cur = currentLeg(legs, l.sc);
    seen.add(l.sc);
    if (!cur || cur.on > today) continue;
    if (cur.on >= lo || (cur.source === "registry" && cur.on >= loLate)) out.push(cur);
  }
  return out;
}

// A CARD DATED BY DEFAULT IS NOT AN EMBARK (8 Dec 2026, Ida Purnama). The import makes a console earmark for every TDG
// earmark with no card (createEarmarkCard), dated by defaultProjectionDates: the printer's sign-off, else TODAY. On a hull
// whose seat has no embark date (Xcel, 6 Dec) that is the day the card was made, so the card read as a contract that
// started that morning and the run welcomed him aboard a ship nobody said he had joined — to the ship's mailbox and his
// own address. A card made on or after its own sign-on day says when it was made, not when he embarked: it is welcomed
// once Rita confirms the date (the card's sign-on tick, on_date_conf), moves it to a later day, or TDG's file dates it.
// A card planned ahead (made before its sign-on) is welcomed on its day as before. The schedule is not touched: only
// the welcome holds it.
export function datedByDefault(card, leg) {
  if (!card || !leg || leg.source !== "assignment") return false;
  if (Number(card.on_date_conf) === 1) return false;
  const made = iso(card.created_at), on = iso(leg.on);
  return !!made && !!on && made >= on;
}
const sameShip = (a, b) => !!shipWord(a) && shipWord(a) === shipWord(b);
// "SC-0040010 Xcel 2026-12-06 to xc_printer@…" -> "Xcel": the line the send writes in the same batch as its row.
const shipOfLog = (line, sc, on) => {
  const s = String(line || ""), head = sc + " ", i = s.indexOf(" " + on + " to ", head.length);
  return s.startsWith(head) && i > head.length ? s.slice(head.length, i) : null;
};

export function installWelcome(deps) {
  const { ensure, boardLegs, linkFor, contacts, sendMail, json, today, origin } = deps;

  // the schedule as the welcome reads it: the board's legs, a trainer's card trip marked a visit (welcome_context)
  const legsOf = async (env) => {
    const rowsOf = (sql) => Promise.resolve().then(() => env.DB.prepare(sql).all()).then((r) => (r && r.results) || []).catch(() => []);
    const [legs, vis, tr] = await Promise.all([boardLegs(env), rowsOf("SELECT sc, on_key, kind FROM contract_visit"), rowsOf("SELECT sc FROM crew_trainer")]);
    return markCardVisits(legs, vis, tr);
  };
  // The welcome already sent for THIS contract: its sign-on can move by a few days after the send (Rita's card said 9 Nov,
  // TDG's file embarks him 8 Nov and absorbs the card — the file absorbs within ABSORB_DAYS, §10d), so a row within
  // ABSORB_DAYS of the sign-on is the same contract, never a second welcome to the ship and his address (23 Oct 2026 review).
  // ON THE SAME SHIP (8 Dec 2026): a welcome within ABSORB_DAYS on ANOTHER ship is another contract — Purnama's wrong Xcel
  // welcome of 6 Dec would have swallowed his Getaway one of 9 Dec. A row whose ship cannot be read counts as the same
  // contract: never a second welcome on a guess.
  const priorFor = async (env, sc, on, ship) => {
    const r = await env.DB.prepare(`SELECT w.sent_at, w.to_json, w.on_key, w.ship,
        CASE WHEN w.ship IS NULL THEN (SELECT l.detail FROM activity_log l WHERE l.action = 'welcome_send' AND l.detail LIKE w.sc || ' % ' || w.on_key || ' to %' ORDER BY l.at DESC LIMIT 1) END AS logline
        FROM welcome_send w WHERE w.sc = ? AND w.on_key BETWEEN ? AND ? ORDER BY w.on_key DESC`)
      .bind(sc, addDays(on, -ABSORB_DAYS), addDays(on, ABSORB_DAYS)).all();
    return ((r && r.results) || []).find((x) => { const s = x.ship || shipOfLog(x.logline, sc, x.on_key); return !s || !ship || sameShip(s, ship); }) || null;
  };
  // The cards behind the due legs, one read: when each was made and whether Rita confirmed its sign-on.
  const cardsOf = async (env, ids) => {
    if (!ids.length) return new Map();
    const r = await env.DB.prepare(`SELECT id, created_at, on_date_conf FROM assignment WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all();
    return new Map(((r && r.results) || []).map((c) => [c.id, c]));
  };

  async function sendFor(env, sc, { by = "system", resend = false, dry = false, base } = {}) {
    await ensure(env);
    const [crew, legs, cts] = await Promise.all([
      env.DB.prepare("SELECT c.agency_id, c.first_name, c.last_name, c.rank_observed, COALESCE(NULLIF(o.email,''), c.email) AS email FROM crew c LEFT JOIN crew_override o ON o.agency_id = c.agency_id WHERE c.agency_id=?").bind(sc).first(),
      legsOf(env),
      contacts(env).catch(() => []),
    ]);
    if (!crew) return { ok: false, error: "not_found" };
    const ctx0 = welcomeContext({ crew, legs, today: today(), links: {} });
    if (!ctx0) return { ok: false, error: "no_running_contract" };
    const leg = currentLeg(legs, sc);
    const onKey = leg.on;
    const rc = welcomeRecipients({ contacts: cts, ship: leg.ship, personal: crew.email });
    const prior = await priorFor(env, sc, onKey, leg.ship);
    const out = { ok: true, sc, ship: leg.ship, on: onKey, to: rc.to, cc: rc.cc, noShipMailbox: !rc.ship, noPersonal: !rc.personal, sent_before: prior ? prior.sent_at : null };
    if (!rc.to.length) return { ...out, ok: false, error: "no_recipient" };
    if (dry) return out;
    if (prior && !resend) return { ...out, ok: false, error: "already_sent" };
    const o = String(base || origin(env)).replace(/\/+$/, "");
    const link = await linkFor(env, sc, by);
    const mail = welcomeEmail({ ...ctx0, links: { hub: o + "/hub/" + link.token, expense: o + "/hub/expense.xlsx", icons: o + "/hub/i" } });
    const res = await sendMail(env, { to: rc.to, cc: rc.cc.length ? rc.cc : undefined, replyTo: WELCOME_CC, subject: mail.subject, html: mail.html, text: mail.text,
      templateId: WELCOME_TEMPLATE, idempotencyKey: WELCOME_TEMPLATE + ":" + sc + ":" + onKey + (resend ? ":" + Date.now() : ""), critical: true });
    if (!res || res.ok !== true) return { ...out, ok: false, error: "mail_failed", detail: res && res.error ? String(res.error).slice(0, 200) : null };
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO welcome_send (sc, on_key, sent_at, sent_by, to_json, ship) VALUES (?,?,?,?,?,?) ON CONFLICT(sc, on_key) DO UPDATE SET sent_at=excluded.sent_at, sent_by=excluded.sent_by, to_json=excluded.to_json, ship=excluded.ship")
        .bind(sc, onKey, now, by, JSON.stringify({ to: rc.to, cc: rc.cc }), leg.ship || null),
      env.DB.prepare("INSERT INTO activity_log (id,user_id,action,detail,at) VALUES (?,?,?,?,?)").bind("act_" + crypto.randomUUID(), by, "welcome_send", sc + " " + leg.ship + " " + onKey + " to " + rc.to.join(", "), now),
    ]);
    return { ...out, sent: true, sent_at: now };
  }

  const setting = async (env, k) => { try { const r = await env.DB.prepare("SELECT v FROM app_setting WHERE k=?").bind(k).first(); return r ? r.v : null; } catch { return null; } };
  const hourIn = (now) => new Intl.DateTimeFormat("en-US", { timeZone: WELCOME_TZ, hour: "2-digit", hour12: false }).formatToParts(now).find((p) => p.type === "hour").value;

  // The daily run: 07:00 Miami time (the hourly cron's run in that hour), the switch, the due contracts, one send each. A failed send is not logged and
  // is tried again the next morning while the contract is inside the catch-up window.
  async function run(env, event) {
    const now = event && event.scheduledTime ? new Date(event.scheduledTime) : new Date();
    if (hourIn(now) !== WELCOME_HOUR) return { skipped: "not_gate_hour" };
    if ((await setting(env, "welcome_auto_enabled")) !== "true") return { skipped: "disabled" };
    await ensure(env);
    const t = today(), since = await setting(env, "welcome_auto_since");
    const due = welcomeDue(await legsOf(env), t, since);
    const report = { sent: [], failed: [], held: [] };
    const ids = [...new Set(due.filter((l) => l.source === "assignment" && l.assignment_id).map((l) => l.assignment_id))];
    let cards = new Map(), cardErr = null;
    try { cards = await cardsOf(env, ids); } catch (e) { cardErr = String(e && e.message || e).slice(0, 160); }
    for (const leg of due) {
      // a card the run could not read is not welcomed on a guess: listed as failed, tried again the next morning
      if (cardErr && leg.source === "assignment") { report.failed.push({ sc: leg.sc, ship: leg.ship, on: leg.on, error: "card_read_failed: " + cardErr }); continue; }
      if (datedByDefault(cards.get(leg.assignment_id), leg)) { report.held.push({ sc: leg.sc, ship: leg.ship, on: leg.on, why: "card_dated_by_default" }); continue; }
      if (await priorFor(env, leg.sc, leg.on, leg.ship)) continue;
      const r = await sendFor(env, leg.sc, { by: "auto" }).catch((e) => ({ ok: false, error: String(e && e.message || e).slice(0, 160) }));
      (r.sent ? report.sent : report.failed).push({ sc: leg.sc, ship: leg.ship, on: leg.on, error: r.error || null });
    }
    if (report.failed.length) {
      try { await env.DB.prepare("INSERT INTO activity_log (id,user_id,action,detail,at) VALUES (?,?,?,?,?)").bind("act_" + crypto.randomUUID(), "auto", "welcome_send_failed", JSON.stringify(report.failed).slice(0, 900), new Date().toISOString()).run(); } catch {}
    }
    return report;
  }

  async function handle(p, request, env, url, session) {
    if (p !== "/api/hub/welcome/send" && p !== "/api/hub/welcome/auto") return null;
    if (!session) return json({ error: "unauthorized" }, 401);
    const who = session.email || null;
    if (p === "/api/hub/welcome/send") {
      if (request.method !== "POST") return json({ error: "method" }, 405);
      const b = await request.json().catch(() => ({}));
      const sc = String(b.agency_id || "").trim();
      if (!sc) return json({ error: "bad_request" }, 400);
      const r = await sendFor(env, sc, { by: who, resend: b.resend === true, dry: b.dry === true, base: env.HUB_ORIGIN || url.origin });
      return json(r, r.ok ? 200 : r.error === "not_found" || r.error === "no_running_contract" ? 404 : r.error === "already_sent" ? 409 : r.error === "no_recipient" ? 422 : 502);
    }
    await ensure(env);
    const setS = (k, v) => env.DB.prepare("INSERT INTO app_setting (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, v).run();
    if (request.method === "POST") {
      const b = await request.json().catch(() => ({}));
      const was = (await setting(env, "welcome_auto_enabled")) === "true", on = b.enabled === true;
      await setS("welcome_auto_enabled", on ? "true" : "false");
      if (on && !was) await setS("welcome_auto_since", today());
      await env.DB.prepare("INSERT INTO activity_log (id,user_id,action,detail,at) VALUES (?,?,?,?,?)").bind("act_" + crypto.randomUUID(), who, "autosend_welcome", on ? "on" : "off", new Date().toISOString()).run();
    }
    return json({ ok: true, enabled: (await setting(env, "welcome_auto_enabled")) === "true", since: await setting(env, "welcome_auto_since") });
  }

  return { sendFor, run, handle };
}
