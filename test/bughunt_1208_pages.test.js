// BUG HUNT 8 DEC 2026 — what people read: the audit's part life, the Crew Hub, the profile's relay, the dashboard. Every case
// was reproduced on the old code first, on the production rows named.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shownLife, lifeCheckKey } from "../src/audit_read.js";
import { hubModel } from "../src/crew_hub_routes.js";
import { hubPage } from "../src/crew_hub.js";
import { handovers } from "../src/crew_profile.js";
import { buildOps } from "../src/ops_dashboard.js";

test("a part-life figure is shown only where its own double read agreed on that number (Independence, Machine 2)", () => {
  // au_29507f2d…, as stored: HON verified, but its check rows contradict three figures
  const s = { kind: "machine-list", lifeVerified: true, lifeNotShown: [],
    check: [["corona/Y", "530 (%)", "530", true], ["devunit/C", "119 (%)", "119", true], ["corona/K", "394 (%)", "384", false], ["developer/K", "521 (%)", "521", true]],
    lifeOver: [{ name: "Charging Corona/Y(Time %)", label: "Charging corona yellow", pct: 591 }, { name: "Developing Unit/C(Distance %)", label: "Developing unit cyan", pct: 440 },
      { name: "Charging Corona/K(Time %)", label: "Charging corona black", pct: 394 }, { name: "Developer/K(Distance %)", label: "Developer black", pct: 521 }] };
  const r = shownLife(s);
  assert.deepEqual(r.lifeOver.map((x) => x.label), ["Developer black"]);
  assert.deepEqual(r.lifeNotShown, ["Charging corona yellow", "Developing unit cyan", "Charging corona black"]);
  assert.equal(r.lifePartial, true);
  assert.equal(shownLife({ ...s, lifeOver: [s.lifeOver[3]] }).lifePartial, undefined, "every figure agreeing: the read as it is");
  assert.deepEqual(["Drum Unit/Y(%)", "Developing Unit/M(Distance %)", "Developer/C(Distance %)", "Charging Corona/K(Time %)"].map(lifeCheckKey), ["drum/Y", "devunit/M", "developer/C", "corona/K"]);
  // the crew's page never states a count a check row contradicts
  const AR = readFileSync(new URL("../src/audit_request.js", import.meta.url), "utf8");
  assert.match(AR, /\(!lifeTrusted\(s\) \|\| shownLife\(s\)\.lifePartial\)/);
});

test("the hourly re-read never touches an audit already filed (Independence, filed 16 Nov, read again)", () => {
  const AR = readFileSync(new URL("../src/audit_request.js", import.meta.url), "utf8");
  const q = AR.match(/const stale = \(await env\.DB\.prepare\("([^"]+)"/)[1];
  assert.match(q, /NOT EXISTS \(SELECT 1 FROM audit_eval e WHERE e\.request_id = r\.id\)/);
});

test("History opens on the last 12 months, never the calendar year that is empty on 1 January", () => {
  const UI = readFileSync(new URL("../src/audit_ui.js", import.meta.url), "utf8");
  assert.match(UI, /\["year", "Last 12 months"\]/);
  assert.match(UI, /if \(p === "year"\) return days\(d, t\) <= 365;/);
});

test("the Crew Hub: TDG has the crew On board with no embark date — aboard, never 'Between contracts' (Padilla, Xcel)", () => {
  const m = hubModel({ crew: { first_name: "Toby" }, leg: null, count: null, today: "2026-12-08", tdg: { status: "On board", vessel: "MV CELEBRITY XCEL", embarked_at: null } });
  assert.equal(m.aboardUndated, true); assert.equal(m.ship, "Xcel");
  const html = hubPage(m);
  assert.doesNotMatch(html, /Between contracts/);
  assert.match(html, /Aboard\. Your contract dates are not in the crew file yet/);
  const home = hubPage(hubModel({ crew: { first_name: "Toby" }, leg: null, count: null, today: "2026-12-08", tdg: { status: "On Vacation", vessel: "MV CELEBRITY XCEL" } }));
  assert.match(home, /Between contracts/, "ashore is still between contracts");
});

test("the profile names who relieved a contract TDG ended (Marto, Quantum), and 'in TDG' for a reliever whose card has started", () => {
  const legs = [
    { sc: "SC-M", ship: "Quantum", on: "2026-03-01", off: "2026-10-05", is_current: false, source: "registry", offSource: "tdg" },
    { sc: "SC-C", ship: "Quantum", on: "2026-10-04", off: "2027-05-04", is_current: true, source: "registry" },
  ];
  const h = handovers(legs[0], { legs, cards: [], tdgEarmarks: [], sc: "SC-M" });
  assert.equal(h.after && h.after.sc, "SC-C", "not 'Not on record'");
  // Ordoño: his Eclipse card's sign-on came, TDG earmarks him there — the relay is in TDG
  const L2 = [{ sc: "SC-V", ship: "Eclipse", on: "2026-05-12", off: "2026-12-12", is_current: true, source: "registry", reliever: { sc: "SC-O", on: "2026-12-03", cardId: "as_o" } },
    { sc: "SC-O", ship: "Eclipse", on: "2026-12-03", off: "2027-07-03", is_current: true, source: "assignment" }];
  const h2 = handovers(L2[0], { legs: L2, cards: [], tdgEarmarks: [{ agency_id: "SC-O", vessel: "MV CELEBRITY ECLIPSE" }], sc: "SC-V" });
  assert.equal(h2.after && h2.after.tdg, true);
});

test("the dashboard counts a card aboard-awaiting-the-file as aboard, like the audit and HON (Ordoño, Eclipse)", () => {
  const sec = { ship: "Eclipse", brand: "Celebrity", crew: [], projections: [{ agency_id: "SC-O", name: "Raymond Ordono", signOn: "2026-12-03", signOff: "2027-07-03", awaiting: true }] };
  const o = buildOps({ today: "2026-12-13", sections: [sec], crew: [], queue: {}, sources: {} });
  assert.equal(o.kpis.aboard.n, 1);
});
