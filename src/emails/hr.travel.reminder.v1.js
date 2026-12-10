// hr.travel.reminder.v1 — the note that goes four days before the monthly travel email (Miguel, 10 Dec 2026, on "Remind
// Rita the Thursday before": "ok deploy"). The monthly email (hr.travel.monthly.v1) is only as current as the last travel
// workbook loaded in the console; this tells the person who keeps the workbook what the console is missing, in time to
// load it. Sent only when something IS missing (travel_monthly_send.js). Pure; canonical letterhead; Daylight layout: the
// answer in the first line, one card, nothing else. Internal: TRAVEL_REMINDER_TO only.
import { mastRows } from "../cims-mast.js";

export const TEMPLATE_ID = "hr.travel.reminder.v1";
const NAVY = "#1B3A5C", GINK = "#3E7F2E", SLATE = "#6B7280", CLOUD = "#F3F4F6", BORDER = "#E5E7EB", BODY = "#374151", AMBER = "#B7791F", GREY = "#9CA3AF", AMBER_TINT = "#F6EEE1";
const FH = "'Outfit',Helvetica,Arial,sans-serif", FB = "'DM Sans',Helvetica,Arial,sans-serif";
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const usd = (n) => "$" + Math.round(Math.abs(+n || 0)).toLocaleString("en-US");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const longDate = (iso) => { const d = new Date(String(iso).slice(0, 10) + "T12:00:00Z"); return isNaN(d) ? String(iso || "") : d.getUTCDate() + " " + MON[d.getUTCMonth()] + " " + d.getUTCFullYear(); };
const listOf = (a) => (a.length <= 1 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);

// model = buildTravelMonthly's; sendDay = the Monday the monthly email goes (ISO)
export function travelReminderEmail(model, { sendDay, test = false } = {}) {
  const m = model, Y = m.year, missing = m.thin.concat(m.notLoaded);
  const are = missing.length === 1 ? " is" : " are";
  const head1 = "The travel email goes on Monday.", head2 = listOf(missing) + are + " not posted yet.";
  const subject = (test ? "[TEST] " : "") + "Travel workbook: " + listOf(missing) + " " + Y + " not posted, the monthly email goes " + longDate(sendDay);
  const rows = m.crew.months.filter((x) => x.state === "thin" || x.state === "not_loaded").map((x) =>
    `<tr><td style="font-family:${FB};font-size:14px;font-weight:700;color:${NAVY};padding:8px 0;border-top:1px solid ${BORDER};">${x.name} ${Y}</td><td align="right" style="font-family:${FB};font-size:14px;color:${BODY};padding:8px 0;border-top:1px solid ${BORDER};">${x.state === "thin" ? usd(x.actual) + " posted, " + x.moves + (x.moves === 1 ? " movement" : " movements") : "not in the workbook on file"}</td></tr>`).join("");
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(subject)}</title>
<style>@media (max-width:480px){.g{padding-left:20px!important;padding-right:20px!important}.hl{font-size:30px!important}.frame{padding:0!important}}</style></head>
<body style="margin:0;padding:0;background:${CLOUD};" bgcolor="${CLOUD}">
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:${CLOUD};">${esc(head1 + " " + head2)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${CLOUD}" style="background:${CLOUD};"><tr><td class="frame" align="center" style="padding:16px 8px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="background:#FFFFFF;max-width:600px;">
${mastRows()}
<tr><td class="g" style="padding:26px 24px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font-family:${FB};font-size:12px;font-weight:700;letter-spacing:1.4px;color:${GINK};">TRAVEL WORKBOOK &middot; BEFORE THE MONTHLY EMAIL</td>
<td align="right" style="font-family:${FB};font-size:13px;color:${SLATE};white-space:nowrap;">${esc(longDate(m.today))}</td></tr></table></td></tr>
<tr><td class="g" style="padding:16px 24px 0;"><div class="hl" style="font-family:${FH};font-size:36px;font-weight:600;letter-spacing:-0.6px;color:${NAVY};line-height:1.1;">${esc(head1)} <span style="color:${GREY};">${esc(head2)}</span></div>
<div style="font-family:${FB};font-size:15px;color:${BODY};line-height:1.55;padding-top:14px;">The monthly travel email is built on ${esc(longDate(sendDay))} at 08:00 from the workbook the console holds${m.workbookAsOf ? ", loaded " + esc(longDate(m.workbookAsOf)) : ""}. What is not posted by then is left out of every total.</div></td></tr>
<tr><td class="g" style="padding:22px 24px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${CLOUD}" style="background:${CLOUD};border-radius:16px;"><tr><td style="padding:18px;">
<div style="font-family:${FH};font-size:22px;font-weight:600;color:${NAVY};line-height:1.15;">What the console is missing</div>
<div style="padding-top:8px;"><span style="display:inline-block;font-family:${FB};font-size:12px;font-weight:700;color:${AMBER};background:${AMBER_TINT};padding:6px 11px;border-radius:999px;">${missing.length} ${missing.length === 1 ? "month" : "months"}</span></div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:12px;">${rows}</table>
</td></tr></table></td></tr>
<tr><td class="g" style="padding:22px 24px 0;"><div style="font-family:${FH};font-size:20px;font-weight:600;color:${NAVY};line-height:1.2;">To have ${missing.length === 1 ? "it" : "them"} in Monday&rsquo;s email</div>
<div style="font-family:${FB};font-size:15px;color:${BODY};line-height:1.6;padding-top:8px;">Type the costs into <b style="color:${NAVY};">UPDATED - Travel Expenses ${Y}</b>, then either drop the workbook on <b style="color:${NAVY};">cims.work, Data, Upload data</b>, or email it as an attachment to <b style="color:${NAVY};">sga@cims.work</b> from your dg3.com address. The console loads it within the hour.</div></td></tr>
<tr><td class="g" style="padding:26px 24px 30px;"><div style="border-top:1px solid ${BORDER};padding-top:16px;font-family:${FB};font-size:12px;color:${SLATE};line-height:1.6;">Sent by the CIMS HR console four days before the monthly travel email, only when a finished month is not posted. A month with under a third of a usual month&rsquo;s cost counts as not posted.</div></td></tr>
</table></td></tr></table></body></html>`;
  const text = [subject, "", head1 + " " + head2, "", "The monthly travel email is built on " + longDate(sendDay) + " at 08:00 from the workbook the console holds" + (m.workbookAsOf ? " (loaded " + longDate(m.workbookAsOf) + ")" : "") + ".",
    "", ...m.crew.months.filter((x) => x.state === "thin" || x.state === "not_loaded").map((x) => "  " + x.name + " " + Y + ": " + (x.state === "thin" ? usd(x.actual) + " posted" : "not in the workbook on file")),
    "", "Type the costs into the workbook, then drop it on cims.work (Data, Upload data) or email it to sga@cims.work from your dg3.com address."].join("\n");
  return { subject, html, text };
}
