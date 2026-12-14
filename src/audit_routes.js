// PRINTSHOP AUDIT — the routes (14 Oct 2026). Same install pattern as installSbm: worker.js hands in what it owns
// (json, the memoized table guard, the board, the crew profile) and calls the returned handler INSIDE the fetch
// handler's error boundary (§11). Every read route fires its queries as ONE wave (§12).
//
// PR A + B (this file today): the shell, the health proof, the ships list and the briefing. READ-ONLY: nothing here
// sends an email or writes a crew-facing record. The request, the seafarer's upload page, the blind count and the
// gate arrive in the next PR (C), the reading of the files through HON in PR G.
import { AUDIT_HOST, isAuditHost, auditShellPath, contractLabel, normShip, iso, aboardOf, isOpenRequest, SHIP_OPEN_SQL } from "./audit.js";
import { AUDIT_HTML, AUDIT_MANIFEST, AUDIT_SW } from "./audit_ui.js";
import { installAuditRequest, isLive } from "./audit_request.js";
import { feedbackPlain, auditPlain, intelFallback, plainKey, rewritePlain, mergeIntel, numbersKept, datesKept } from "./audit_plain.js";
import { pickEngine, INTEL_MODEL_CLAUDE, INTEL_MODEL_WORKERSAI } from "./intelai.js";

export const AUDIT_VERSION = "2026-10-16.r1";

// The briefing's order-portal read covers this many days back in its first wave; a longer contract reads again.
export const RUSH_LOOKBACK_DAYS = 460;
const shiftDays = (isoDate, n) => { const t = Date.parse(String(isoDate).slice(0, 10) + "T00:00:00Z"); return isNaN(t) ? isoDate : new Date(t + n * 86400000).toISOString().slice(0, 10); };

export const auditOpen = (env, host) => String((env && env.AUDIT_OPEN) || "").toLowerCase() === "true" && isAuditHost(host);

// A reporter is shown by name, never by address: "Ray Guerra <ray@…>" and "ray.guerra@…" both read "Ray Guerra".
export function personName(v) {
  const t = String(v || "").trim();
  if (!t) return null;
  const named = t.replace(/\s*<[^>]*>\s*/g, "").replace(/^"|"$/g, "").trim();
  if (named && !/@/.test(named)) return named;
  const local = t.replace(/^.*</, "").split("@")[0];
  return local.split(/[._-]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ") || null;
}
export function aboardSomewhere(board, sc) {
  for (const s of (board && board.sections) || []) if (aboardOf(s).some((c) => c.agency_id === sc)) return true;
  return false;
}
// A POST from another site, or from another *.cims.work app carrying the shared cookie, is refused: the browser always
// names the page that sent it (Origin), and the audit's own pages are on this host.
export function crossSite(request, url) {
  if (request.method !== "POST") return false;
  const o = request.headers.get("Origin");
  if (!o) return false;
  try { return new URL(o).host !== url.host; } catch (e) { return true; }
}

export function installAudit(deps) {
  const { json, htmlResponse, ensureAudit, rotationSections, crewProfile, TODAY, rushOrders } = deps;
  // PR C: the request, the seafarer's page, the reads, the count, the gate, the sweep (src/audit_request.js)
  const R = installAuditRequest(deps);

  async function health(env) {
    let tables = false, r2 = null, timecard = null;
    try { await ensureAudit(env); tables = true; } catch (e) { tables = String((e && e.message) || e).slice(0, 120); }
    const [r2r, tcr] = await Promise.all([
      env.AUDIT_FILES ? env.AUDIT_FILES.head("health/probe").then(() => "ok", (e) => "error: " + String((e && e.message) || e).slice(0, 80)) : Promise.resolve(null),
      env.TIMECARD_DB ? env.TIMECARD_DB.prepare("SELECT COUNT(*) AS n FROM ship_contact").first().then((r) => (r ? Number(r.n) : 0), () => "error") : Promise.resolve(null),
    ]);
    r2 = r2r; timecard = tcr;
    return json({
      ok: tables === true, version: AUDIT_VERSION, host: AUDIT_HOST,
      bindings: { AUDIT_FILES: !!env.AUDIT_FILES, TIMECARD_DB: !!env.TIMECARD_DB, MAILER: !!env.MAILER, HON: !!env.HON },
      live: isLive(env),
      tables, r2, shipContacts: timecard,
      recipients: String(env.AUDIT_TO || "").split(",").map((s) => s.trim()).filter(Boolean).length,
    });
  }

  // A1 · Ships: who is aboard every hull (the board's ONE schedule, §10d), and when each was last asked for an audit.
  async function ships(env, session) {
    await ensureAudit(env);
    const [board, reqs, cnt] = await Promise.all([
      rotationSections(env),
      env.DB.prepare("SELECT r.id, r.ship, r.agency_id, r.crew_name, r.status, r.created_at, r.sent_at, r.due_at, r.overdue_at, r.complete_at, r.test_mode, e.score AS grade FROM audit_request r LEFT JOIN audit_eval e ON e.request_id = r.id WHERE r.status != 'cancelled' ORDER BY r.created_at DESC").all().catch(() => ({ results: [] })),
      // the home's two doors (History · Follow-ups): how many audits are filed and how many follow-ups are open, TEST never
      env.DB.prepare("SELECT (SELECT COUNT(*) FROM audit_eval e JOIN audit_request r ON r.id = e.request_id WHERE COALESCE(r.test_mode, 0) = 0) AS filed, (SELECT COUNT(*) FROM audit_followup f JOIN audit_request r ON r.id = f.request_id WHERE f.status = 'open' AND COALESCE(r.test_mode, 0) = 0) AS open_fu").first().catch(() => null),
    ]);
    const lastBy = {}, bySc = {};
    for (const r of reqs.results || []) {
      const k = normShip(r.ship); if (!lastBy[k]) lastBy[k] = r;
      if (!r.test_mode) (bySc[r.agency_id] = bySc[r.agency_id] || []).push(r);
    }
    // THIS contract's audit (an audit belongs to the contract it was asked in, Miguel 16 Oct 2026): the newest live request
    // for the seafarer made on or after the contract's sign-on. The landing sorts by it: not audited first.
    // A seat with NO sign-on (an undated TDG row): only a request on THIS hull can be this contract's — any request of the
    // crew, an older contract's on another ship, used to be read as it (27 Oct 2026); `undated` says the match is by hull.
    const auditOf = (sc, on, ship) => {
      const r = (bySc[sc] || []).find((x) => (on ? iso(x.created_at) >= on : normShip(x.ship) === normShip(ship)));
      return r ? { id: r.id, status: r.status, at: iso(r.created_at), grade: r.grade != null ? Number(r.grade) : null, open: isOpenRequest(r), ...(on ? {} : { undated: true }) } : null;
    };
    const out = [];
    for (const s of (board && board.sections) || []) {
      const aboard = aboardOf(s)
        .map((c) => ({ sc: c.agency_id, name: c.name, rank: c.rank || null, signOn: iso(c.signOn), signOff: iso(c.signOff), contract: contractLabel(c.contracts, true), heldByFile: !!c.heldByFile, audit: auditOf(c.agency_id, iso(c.signOn), s.ship) }));
      const seen = new Set();
      const uniq = aboard.filter((c) => (seen.has(c.sc) ? false : (seen.add(c.sc), true)));
      const last = lastBy[normShip(s.ship)] || null;
      // `open`: the request still open on this ship (one person at a time, isOpenRequest), the page's "Open requests"
      out.push({ ship: s.ship, brand: s.brand || null, from: s.from || null, aboard: uniq, open: !!(last && isOpenRequest(last)), last: last ? { id: last.id, at: iso(last.created_at), sent: iso(last.sent_at), in: iso(last.complete_at), status: last.status, crew: last.crew_name, sc: last.agency_id, due: last.due_at || null, overdue: !!last.overdue_at, test: !!last.test_mode, grade: last.grade != null ? Number(last.grade) : null } : null });
    }
    out.sort((a, b) => (b.aboard.length > 0) - (a.aboard.length > 0) || String(a.last ? a.last.at : "").localeCompare(String(b.last ? b.last.at : "")) || a.ship.localeCompare(b.ship));
    return json({ today: TODAY(), auditor: session.email, ships: out, counts: cnt ? { filed: Number(cnt.filed) || 0, openFollowups: Number(cnt.open_fu) || 0 } : null });
  }

  // A2 · The briefing: the crew profile the console already builds (ONE wave inside apiCrewOne) folded to what an
  // auditor reads before asking for documents, plus this crew's earlier audit requests. Nothing here is money: the
  // Score Card, the bonus count and the supervisor evaluation are not read.
  async function brief(env, url, session) {
    const sc = String(url.searchParams.get("sc") || "").trim();
    const ship = String(url.searchParams.get("ship") || "").trim();
    if (!sc) return json({ error: "sc_required" }, 400);
    await ensureAudit(env);
    // OPEN MODE answers only for a seafarer the audit can reach: aboard a hull per the board, or already asked for an
    // audit. Without it the briefing is a lookup of any crew's private record by id (Inactive and Not for Rehire too).
    // Rush orders (src/rush_orders.js, injected): the order portal's miss-tagged orders, read in the same wave with a
    // lower bound wide enough for any contract and cut to the contract below. A failed read says nothing.
    const today = TODAY(), lo = shiftDays(today, -RUSH_LOOKBACK_DAYS);
    const readRush = (from) => (rushOrders ? rushOrders.read(env, from, today) : Promise.resolve(null));
    const ns = ship ? normShip(ship) : null;
    const [prof, reqs, board, rushRows, onShip, shipFiled, shipFus, shipForms] = await Promise.all([
      crewProfile(env, sc, session),
      env.DB.prepare("SELECT r.id, r.ship, r.status, r.created_at, r.sent_at, r.complete_at, r.due_at, r.auditor, r.test_mode, e.score AS grade, e.filed_at AS graded_at FROM audit_request r LEFT JOIN audit_eval e ON e.request_id = r.id WHERE r.agency_id=? ORDER BY r.created_at DESC LIMIT 10").bind(sc).all().catch(() => ({ results: [] })),
      session.open ? rotationSections(env).catch(() => null) : null,
      readRush(lo),
      ship ? env.DB.prepare(SHIP_OPEN_SQL).bind(ns).first().catch(() => null) : null,
      // the ship's own record (the briefing's "Audits of <ship>" and "Open follow-ups"): filed audits, never a TEST one
      ns ? env.DB.prepare("SELECT r.id, r.crew_name, e.score, e.filed_at FROM audit_request r JOIN audit_eval e ON e.request_id = r.id WHERE r.normalized_ship=? AND COALESCE(r.test_mode, 0) = 0 ORDER BY e.filed_at DESC LIMIT 5").bind(ns).all().catch(() => ({ results: [] })) : { results: [] },
      ns ? env.DB.prepare("SELECT id, owner, due, text, crew_name, created_at FROM audit_followup WHERE normalized_ship=? AND status='open' ORDER BY created_at LIMIT 20").bind(ns).all().catch(() => ({ results: [] })) : { results: [] },
      // ...and the audits before the app on this hull (the Forms survey, audit_forms, src/audit_forms.js): read beside the
      // filed ones, never scored (Miguel, 20 Oct 2026, the briefing read "The 61 Forms audits are not imported yet": "ensure
      // this is wire correctly")
      ns ? env.DB.prepare("SELECT id, crew_name, crew_raw, score, audit_date FROM audit_forms WHERE normalized_ship=? ORDER BY audit_date DESC LIMIT 5").bind(ns).all().catch(() => ({ results: [] })) : { results: [] },
    ]);
    // OPEN MODE: a seafarer the board has aboard, or one a LIVE request was made for (a cancelled or TEST row is no pass)
    const liveReq = (reqs.results || []).some((r) => r.status !== "cancelled" && !r.test_mode);
    if (session.open && !liveReq && !aboardSomewhere(board, sc)) return json({ error: "not_found" }, 404);
    if (!prof || prof.error) return json({ error: (prof && prof.error) || "not_found" }, 404);
    const P = prof.profile || {}, crew = prof.crew || {};
    const contracts = Array.isArray(P.contracts) ? P.contracts : [];
    const cur = contracts.find((c) => c.current) || null;
    const count = P.count || null;
    const completed = count && count.n != null ? count.n : null;
    // "What others said": never his own end-of-contract survey (§10m: his answers about CIMS stay HR's — the profile and the
    // crew file); a filed audit reads its ratings (it has no text: both drew empty rows, night watch 14 Dec 2026)
    const feed = mergeIntel(((P.people && P.people.feed) || []).filter((f) => f && !f.superseded && f.kind !== "survey").slice(0, 12).map((f) => ({
      at: iso(f.at), kind: f.kind, who: personName(f.who), role: f.role || null,
      rating: f.kind === "audit" ? (f.score != null ? Number(f.score) : null) : f.rating != null ? f.rating : null,
      text: f.kind === "feedback" ? feedbackPlain(f.answers) : f.kind === "audit" ? auditPlain(f.ratings) : String(f.text || "").slice(0, 2000),
      full: f.kind === "intel" ? String(f.text || "") : null,
    })));
    for (const f of feed) if (f.kind === "intel") { if (f.whoAll) f.who = f.whoAll; delete f.whoAll; if (!f.others.length) delete f.others; }
    await plainIntel(env, feed);
    // the contract's own window: sign-on to its sign-off, today while it runs. An older sign-on reads again from it.
    const rShip = ship || (cur && cur.ship) || null, rFrom = cur && cur.on ? String(cur.on).slice(0, 10) : null;
    // `cur` is the CURRENT contract: a sign-off already passed on it is projected (overdue) or held, and he is still aboard,
    // so the window runs to today (it stopped at the passed projected date and dropped every miss after it)
    const rTo = today;
    let rRows = rushRows;
    if (rFrom && rFrom < lo) rRows = await readRush(rFrom);
    const rush = rushOrders && rRows && rFrom && rShip ? await rushOrders.summarize(env, rRows, { sc, ship: rShip, from: rFrom, to: rTo }).catch(() => null) : null;
    return json({
      today: TODAY(), auditor: session.email,
      crew: { sc, name: [crew.first_name, crew.last_name].filter(Boolean).join(" ") || sc, position: (count && count.position) || crew.rank || null, email: session.open ? null : crew.email || null },
      ship: ship || (cur && cur.ship) || null,
      contract: {
        label: contractLabel(completed, !!cur), source: count && count.asOf ? "TDG count as of " + count.asOf + (count.added ? " + " + count.added + " finished since" : "") : null,
        current: cur ? { ship: cur.ship, on: cur.on, off: cur.off, offSource: cur.offSource || null, day: cur.days, of: cur.plannedDays, held: !!cur.held } : null,
      },
      // who handed the seat over and who takes it next (the profile's handovers: ONE rule, reliever.js)
      relay: cur && cur.handover ? {
        before: cur.handover.before ? { name: personName(cur.handover.before.name), off: cur.handover.before.off || null } : null,
        after: cur.handover.after ? { name: personName(cur.handover.after.name), on: cur.handover.after.on || null, src: cur.handover.after.src || null, told: !!cur.handover.after.told, tdg: !!cur.handover.after.tdg } : null,
      } : null,
      shipAudits: (shipFiled.results || []).map((r) => ({ id: r.id, crew: personName(r.crew_name), score: r.score != null ? Number(r.score) : null, at: iso(r.filed_at) }))
        .concat((shipForms.results || []).map((r) => ({ id: r.id, source: "forms", crew: r.crew_name || r.crew_raw || null, score: r.score != null ? Number(r.score) : null, at: iso(r.audit_date) })))
        .sort((a, b) => String(b.at || "").localeCompare(String(a.at || ""))),
      followups: (shipFus.results || []).map((f) => ({ id: f.id, owner: f.owner, due: f.due || null, text: f.text, crew: personName(f.crew_name), at: iso(f.created_at) })),
      slots: (P.people && P.people.slots) || [],
      // the crew record's own To-check rows are HR's housekeeping, not the auditor's (Miguel, 16 Oct 2026: "i dont think this
      // is relevant or provide any value"): they stay on the console's crew profile and are not sent here
      feed,
      rush,
      audits: (reqs.results || []).map((r) => ({ id: r.id, ship: r.ship, status: r.status, at: iso(r.created_at), complete: iso(r.complete_at), due: r.due_at, by: session.open ? null : r.auditor, test: !!r.test_mode, grade: r.grade != null ? Number(r.grade) : null, gradedAt: iso(r.graded_at) })),
      // the request still in motion: sent, or in and not graded yet (a graded one is finished and opens the way to the next)
      open: ((reqs.results || []).find(isOpenRequest) || {}).id || null,
      // one person at a time per ship (Miguel, 20 Oct 2026): another seafarer's request still open on this ship
      shipOpen: onShip && onShip.agency_id !== sc ? { id: onShip.id, crew: personName(onShip.crew_name) } : null,
    });
  }

  // Field intel in plain words (src/audit_plain.js): read the kept rewrites in one query, write the missing ones (at
  // most 4 per open, in parallel, each bounded), and fall back to the summary's own first sentence. The full report
  // stays on the item (`full`) for the "Full report" fold.
  async function plainIntel(env, feed) {
    const intel = feed.filter((f) => f.kind === "intel" && f.full);
    if (!intel.length) return;
    for (const f of intel) { f.h = await plainKey(f.full); f.text = intelFallback(f.full); f.plain = false; }
    const hs = [...new Set(intel.map((f) => f.h))];
    const got = await env.DB.prepare("SELECT h, text FROM audit_plain WHERE h IN (" + hs.map(() => "?").join(",") + ")").bind(...hs).all().then((r) => r.results || [], () => []);
    // a row with no text is a rewrite the guards REFUSED: kept so the same note is not paid for on every open
    const kept = new Map(got.map((r) => [r.h, r.text || ""]));
    const engine = pickEngine(env);
    const miss = hs.filter((h) => !kept.has(h)).slice(0, 4);
    const keep = (h, t, eng) => env.DB.prepare("INSERT OR IGNORE INTO audit_plain (h, text, engine, at) VALUES (?,?,?,?)").bind(h, t, eng, new Date().toISOString()).run().catch(() => {});
    await Promise.all(miss.map(async (h) => {
      const src = intel.find((f) => f.h === h).full;
      let refused = false;
      const t = await rewritePlain(env, src, { engine, claudeModel: INTEL_MODEL_CLAUDE, workersModel: INTEL_MODEL_WORKERSAI, onRefused: () => { refused = true; } });
      if (t) { kept.set(h, t); await keep(h, t, engine); } else if (refused) await keep(h, "", "refused:" + engine);
    }));
    // a kept line is shown only while it still passes today's guards (they tightened on 15 Oct 2026)
    for (const f of intel) { const t = kept.get(f.h); if (t && numbersKept(t, f.full) && datesKept(t, f.full)) { f.text = t; f.plain = true; } delete f.h; }
  }

  // Returns a Response, or null when the path is not the audit's.
  // OPEN MODE (Miguel, 15 Oct 2026: "remove the magic link for right now", then, offered the choice, "No login on the
  // audit site"). With AUDIT_OPEN = "true" the audit's own pages and routes on audit.cims.work answer without a sign-in,
  // as AUDIT_OPEN_AS (Dexter): every request and action is recorded under that address. Only this host: cims.work/audit
  // and the whole HR console keep their login. Remove the [vars] line to close it again.
  const handleAudit = async function handleAudit(p, request, env, url, session) {
    const host = url.hostname;
    if ((p.startsWith("/api/audit/") || p.startsWith("/audit/")) && crossSite(request, url)) return json({ error: "cross_site" }, 403);
    if (!session && auditOpen(env, host)) {
      session = { email: String(env.AUDIT_OPEN_AS || "Dexter.Lawrence@dg3.com").trim(), open: true };
      if (p === "/api/me") return json({ email: session.email, open: true });
    }
    { const r = await R.handle(p, request, env, url, session); if (r) return r; }
    if (p === "/audit/manifest.webmanifest") {
      return new Response(AUDIT_MANIFEST(isAuditHost(host)), { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=3600" } });
    }
    if (p === "/audit/sw.js") {
      return new Response(AUDIT_SW, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache", "Service-Worker-Allowed": "/" } });
    }
    if (p.startsWith("/api/audit/")) {
      if (!session) return json({ error: "unauthorized" }, 401);
      if (p === "/api/audit/health") return health(env);
      if (p === "/api/audit/ships") return ships(env, session);
      if (p === "/api/audit/brief") return brief(env, url, session);
      return json({ error: "not found" }, 404);
    }
    if (request.method === "GET" && auditShellPath(host, p)) {
      if (!session) return Response.redirect(url.origin + "/login", 302);
      const page = htmlResponse(AUDIT_HTML);
      if (session.open) page.headers.set("X-Robots-Tag", "noindex, nofollow");
      return page;
    }
    return null;
  };
  handleAudit.sweep = (env) => R.sweep(env);
  return handleAudit;
}
