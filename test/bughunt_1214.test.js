// THE 14 DEC 2026 BUG HUNT — what people read (Miguel: "review the code and find bugs and fix them . dont develop. just fix
// bugs found"). Seven readers; every finding reproduced on the old code first. This file pins:
//   1. the Notes window opens for a crew with an end-of-contract survey (53 crew: ntItem had no colour for 'survey');
//   2. a contract running past its sign-off (held / overdue) runs to today: the contract modal's notes, the Notes window's
//      grouping and the profile's career bar;
//   3. a training visit is never the relief board's printer, nor the profile's "who took over";
//   4. names and ports are text on the relief panel, the board's port line and the Hidden cards list;
//   5. the internal crew file's survey label fits its column;
//   6. "today", never "in 0 d" / "OFF IN 0 D"; an early end in months and days; "Ended per TDG file" by name.
// The page's inline script runs in a vm with a stub DOM, as test/bughunt_1016.test.js does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import vm from "node:vm";
import { printerLegsFromBoard } from "../src/relief_api.js";
import { handovers, buildCrewProfile } from "../src/crew_profile.js";
import { RELIEF_HTML } from "../src/relief_ui.js";
import { Pdf } from "../src/pdf.js";

const SRC = new URL("../src/worker.js", import.meta.url);
const TMP = new URL(`../src/__bh1214_${process.pid}__.mjs`, import.meta.url);
writeFileSync(TMP, readFileSync(SRC, "utf-8") + "\nexport { APP_HTML };\n", "utf-8");
let APP_HTML;
try { ({ APP_HTML } = await import(TMP.href)); } finally { unlinkSync(TMP); }

function pageContext(html = APP_HTML) {
  const els = {};
  const mk = (id) => els[id] || (els[id] = { id, style: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, addEventListener() {}, appendChild() {}, setAttribute() {}, getAttribute() { return null; }, querySelector: () => mk("q" + Math.random()), querySelectorAll() { return []; }, insertAdjacentHTML() {}, focus() {}, remove() {}, innerHTML: "", textContent: "", value: "", dataset: {} });
  const ctx = {
    document: { readyState: "complete", addEventListener() {}, removeEventListener() {}, getElementById: mk, querySelector: (s) => mk(s.replace(/^#/, "")), querySelectorAll() { return []; }, createElement: () => mk("tmp" + Math.random()), body: mk("body"), documentElement: mk("html"), cookie: "", hidden: false },
    location: { href: "", search: "", pathname: "/", hash: "" }, navigator: { userAgent: "node" },
    fetch: () => new Promise(() => {}), localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, console, Date,
    addEventListener() {}, removeEventListener() {}, alert() {}, confirm() { return true; }, requestAnimationFrame: (f) => f && f(),
    history: { replaceState() {}, pushState() {} }, matchMedia() { return { matches: false, addEventListener() {} }; },
    parent: null, postMessage() {},
  };
  ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  for (const code of [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])) new vm.Script(code).runInContext(ctx);
  return { ctx, els, mk };
}
const today = new Date().toISOString().slice(0, 10);
const addD = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

test("1. the Notes window draws an end-of-contract survey (it threw on 'survey' and stayed on Loading for 53 crew)", () => {
  const { ctx } = pageContext();
  const h = ctx.ntItem({ kind: "survey", at: "2026-11-20T08:00:00Z", who: "Crew survey", survey: { overall: 4, ret: 5, fives: 10, of: 20, low: [] } });
  assert.match(h, /Crew survey/);
  assert.doesNotThrow(() => ctx.ntItem({ kind: "something new", at: "2026-11-20" }));
});

test("2. a contract past its sign-off but still running keeps today's notes (contract modal, Notes window, career bar)", () => {
  const { ctx } = pageContext();
  const son = addD(today, -190), soff = addD(today, -30);
  const notes = [{ ts: today + "T09:00:00Z", text: "Called: still aboard, TDG has not signed him off" }];
  assert.match(ctx.contractNotes(notes, son, soff, true), /still aboard/);
  assert.match(ctx.contractNotes(notes, son, soff, false), /No notes logged in this contract/); // an ENDED contract still ends
  ctx.NOTES_STATE = { contracts: [{ n: 1, ship: "Onward", on: son, off: soff, current: true }] };
  assert.ok(ctx.ntGroup(today), "today's note belongs to the running contract");
  ctx.NOTES_STATE = { contracts: [{ n: 1, ship: "Onward", on: son, off: soff, current: false }] };
  assert.equal(ctx.ntGroup(today), null);
  // the career bar of a running contract reaches today (it stopped at the passed sign-off)
  const K = [{ on: son, off: soff, ship: "Onward", current: true }];
  const bar = ctx.pfCareer(K, [], today, son, null);
  const w = (re) => Number((bar.match(re) || [])[1]);
  const left = w(/class="pf2cb[^"]*" style="left:([\d.]+)%/), width = w(/class="pf2cb[^"]*" style="left:[\d.]+%;width:([\d.]+)%/);
  const todayPin = w(/class=pf2today[^>]*style="left:([\d.]+)%/) || null;
  if (todayPin != null && !Number.isNaN(todayPin)) assert.ok(Math.abs(left + width - todayPin) < 0.5, "the bar ends at today");
  const ended = ctx.pfCareer([{ ...K[0], current: false }], [], today, son, null);
  const wEnded = Number((ended.match(/class="pf2cb[^"]*" style="left:[\d.]+%;width:([\d.]+)%/) || [])[1]);
  assert.ok(width > wEnded, "the running contract's bar is longer than the same contract ended at its sign-off");
});

test("3. a training visit is never the relief board's printer nor the profile's 'who took over'", () => {
  const legs = [
    { ours: true, is_current: true, source: "registry", ship: "Pursuit", on: "2026-10-16", off: "2027-05-16", sc: "SC-AJ", name: "A.J. Balena" },
    { ours: true, is_current: true, source: "registry", ship: "Pursuit", on: "2026-10-18", off: "2026-10-24", sc: "SC-JA", name: "Jonathan Alonzo", visit: true },
  ];
  const p = printerLegsFromBoard(legs, [{ name: "Pursuit", brand: "Celebrity" }]);
  assert.deepEqual(p.map((x) => x.sc), ["SC-AJ"]);
  const P = { sc: "SC-P", ship: "Spectrum", on: "2026-04-10", off: "2026-11-10", source: "registry", is_current: false, brand: "Royal" };
  const L2 = [P, { sc: "SC-JA", ship: "Spectrum", on: "2026-11-03", off: "2026-11-11", source: "assignment", assignment_id: "as_1", is_current: true, visit: true, ours: true }];
  const cards = [{ id: "as_1", sc: "SC-JA", ship: "Spectrum", crew_name: "Jonathan Alonzo", sign_on: "2026-11-03", planned_sign_off: "2026-11-11" }];
  const h = handovers(P, { legs: L2, cards, tdgEarmarks: [], names: { "SC-JA": "Jonathan Alonzo" }, sc: "SC-P" });
  assert.ok(!h.after || h.after.sc !== "SC-JA", "the trainer's visit card is not who took over");
  // a printer's card is still found
  const h2 = handovers(P, { legs: [P], cards: [{ id: "as_2", sc: "SC-R", ship: "Spectrum", crew_name: "Rey", sign_on: "2026-11-09", planned_sign_off: "2027-06-09" }], tdgEarmarks: [], names: {}, sc: "SC-P" });
  assert.equal(h2.after && h2.after.sc, "SC-R");
});

test("4. names and ports are text: the relief picker, its port lines, the board's port, the Hidden cards list", () => {
  const evil = 'Ana <img src=x onerror=alert(1)>"\'';
  // the relief panel: the picker passes the id only and draws the name escaped
  const { ctx: R } = pageContext(RELIEF_HTML);           // the relief panel's script still parses and runs
  assert.equal(vm.runInContext("typeof RB.pick", R), "function");
  assert.doesNotMatch(RELIEF_HTML, /RB\.pick\([^)]*\.name/, "no name travels through onclick");
  // the page's niceCity escapes (it is drawn into HTML everywhere)
  const { ctx } = pageContext();
  assert.equal(ctx.niceCity("<b>MIAMI</b>").includes("<b>"), false);
  assert.equal(ctx.niceCity("Miami"), "Miami");
  assert.equal(ctx.niceCity("PORT CANAVERAL"), "Port Canaveral");
  // the Hidden cards list escapes the name and the ship
  const src = readFileSync(SRC, "utf-8");
  const hid = src.slice(src.indexOf("async function hiddenCardsModal"), src.indexOf("async function restoreCrew"));
  assert.match(hid, /escHtml\(nm\)/); assert.match(hid, /escHtml\(c\.vessel_observed\)/);
  // the relief panel's port lines
  const rsrc = readFileSync(new URL("../src/relief_ui.js", import.meta.url), "utf-8");
  assert.match(rsrc, /city\?rEsc\(city\)/); assert.match(rsrc, /rEsc\(printer\.off_city/); assert.match(rsrc, /rEsc\(h\.relieverCity/);
  assert.match(rsrc, /\$\("mpicked"\)\.innerHTML='<b>'\+rEsc\(name\)/);
  void evil;
});

test("5. the internal crew file's survey label fits its column", () => {
  const LABEL_COL = 112 - 9 - 4;   // statement.js: the label starts at L+9, the answers at L+LX (LX = 112)
  const p = buildCrewProfile({ crew: { agency_id: "SC-1", first_name: "Ana", last_name: "Cruz" }, today, survey: [] });
  void p;
  const KINDS = readFileSync(new URL("../src/crew_profile.js", import.meta.url), "utf-8").match(/survey: "([^"]+)"/)[1];
  assert.ok(Pdf.width(KINDS, 7.5, true) <= LABEL_COL, KINDS + " fits");
  assert.match(readFileSync(new URL("../src/statement.js", import.meta.url), "utf-8"), /fit\(it\.label, LX - 13, 7\.5, true\)/);
});

test("6. 'today' on the day, never 'in 0 d' / 'OFF IN 0 D'; an early end in months and days; 'Ended per TDG file'", () => {
  const { ctx } = pageContext();
  const s = ctx.offSpan(today);
  assert.equal(s.today, true);
  const src = readFileSync(SRC, "utf-8");
  assert.match(src, /os\.today\?'OFF TODAY'/); assert.match(src, /ra\.today\?'OFF TODAY'/);
  assert.match(src, /r\.days===0\?'today':'in '\+daysMD/);
  assert.doesNotMatch(src, /x\.earlyDays\+' d early'/);
  assert.match(src, /file:'Ended per TDG file'/);
});

test("7. a Counter contract on ANOTHER ship for the same sign-on is flagged on the profile (Osorio, Calayag, Tuazon)", () => {
  const reg = [{ sc: "SC-0038401", ship: "Legend", on: "2025-12-08", off: "2026-08-22", source: "registry", is_current: false, offSource: "tdg" }];
  const counter = [{ sc: "SC-0038401", ship: "Freedom", on: "2025-12-08", off: "2026-08-22", source: "counter", is_current: false }];
  const prof = buildCrewProfile({ today, crew: { agency_id: "SC-0038401" }, legs: reg.concat(counter) });
  const flag = prof.checks.find((c) => c.key === "counter_overlap");
  assert.ok(flag && /Freedom contract from Dec 8, 2025 beside the file’s Legend contract/.test(flag.text), flag && flag.text);
  // a Counter contract on another ship whose sign-on is far from the file's (an earlier contract) is no flag
  const prof2 = buildCrewProfile({ today, crew: { agency_id: "SC-1" }, legs: [{ ...reg[0], sc: "SC-1" }, { ...counter[0], sc: "SC-1", on: "2025-01-10", off: "2025-08-10" }] });
  assert.equal(prof2.checks.filter((c) => c.key === "counter_overlap").length, 0);
});
