// Alerts and the Monday weekly summary for Performance Marketing.
//   evaluate(data)  -> the alerts that are true right now (pure; also shown on the Data Health tab)
//   run({ kind, dry }) -> loads the data, drops alerts already sent in the last few days, e-mails the rest
// E-mails are sent only when REPORTS_ENABLED is not "false", SMTP is configured and dry is not set; otherwise the result
// says what WOULD have been sent (this is how local testing works: nothing leaves the machine).
const store = require('./store');
const cfg = require('./pm-config');
const mailer = require('./mailer');
const data = require('./pm-data');
const { health } = require('./pm-health');
const { weekStart } = require('./pm');
const { today, addDays } = require('./tz');

const list = (v, d) => (v || d).split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
const TO = () => ({
  founders: list(process.env.PM_ALERT_FOUNDERS, 'yash@riseresearch.com,shreyans@riseresearch.com'),
  marketing: list(process.env.PM_ALERT_MARKETING, 'sanjay@riseresearch.com'),
  sales: list(process.env.PM_ALERT_SALES, 'arth@riseresearch.com'),
});
const ROAS_TARGET = () => Number(process.env.PM_ROAS_TARGET || 0); // weekly ROAS below this raises an alert; 0 = off until a target is agreed
const REPEAT_DAYS = () => Number(process.env.PM_ALERT_REPEAT_DAYS || 3);
const money = (n) => (n == null ? '–' : '$' + Math.round(n).toLocaleString('en-US'));
const x2 = (n) => (n == null ? '–' : n.toFixed(2) + 'x');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function evaluate(d, now = Date.now()) {
  const t = today(), rows = d.s.rows, a = [], to = TO();
  const push = (key, type, severity, message, who) => a.push({ key, type, severity, message, to: [...new Set(who)] });
  const ops = [...to.marketing, ...to.sales];

  // tracker not updated for more than 2 days while a platform is active
  for (const p of [...new Set(rows.map((r) => r.platform))]) {
    const rs = rows.filter((r) => r.platform === p), last = rs.reduce((m, r) => (r.date > m ? r.date : m), '');
    const active = rs.some((r) => r.date >= addDays(t, -7) && r.spend > 0), lag = Math.round((Date.parse(t) - Date.parse(last)) / 864e5);
    if (active && lag > 2) push('stale|' + p, 'Tracker not updated', 'bad', `${p}: the spend tracker was last updated on ${last} (${lag} days ago) while the platform is active.`, ops);
  }
  // a campaign spending for 3 days in a row with no leads
  const camps = {};
  for (const r of rows) (camps[r.platform + '|' + r.campaign] = camps[r.platform + '|' + r.campaign] || []).push(r);
  for (const [k, rs] of Object.entries(camps)) {
    if (!rs.some((r) => r.leads > 0)) continue; // a platform whose tracker never records leads (OpenAI) would alert forever
    const last3 = rs.sort((x, y) => x.date.localeCompare(y.date)).slice(-3);
    if (last3.length === 3 && last3[2].date >= addDays(t, -3) && last3.every((r) => r.spend > 0 && !r.leads)) push('noleads|' + k, 'Spend with no leads', 'warn', `${k.replace('|', ' – ')}: spent ${money(last3.reduce((x, r) => x + r.spend, 0))} over the last 3 days (${last3[0].date} to ${last3[2].date}) with no leads.`, ops);
  }
  // weekly ROAS below target (last full Mon-Sun week)
  const tgt = ROAS_TARGET();
  if (tgt > 0) {
    const ws = addDays(weekStart(t), -7), we = addDays(ws, 6), pm = data.run(d, { from: ws, to: we });
    for (const p of pm.byPlatform.filter((x) => x.spend > 0)) if (p.roas != null && p.roas < tgt) push('roas|' + p.platform + '|' + ws, 'ROAS below target', 'bad', `${p.platform}: ROAS ${x2(p.roas)} for ${ws} to ${we} is below the target of ${x2(tgt)}.`, [...to.founders, ...ops]);
  }
  // Closed Won deals HubSpot has no source for (revenue that cannot be attributed)
  const since = addDays(t, -7), miss = (d.h.won || []).filter((x) => x.d >= since && !x.src && !(d.ov.map[x.id] && !d.ov.map[x.id].voided));
  if (miss.length) push('nosrc|' + miss.map((x) => x.id).sort().join(','), 'Closed Won without a source', 'warn', `${miss.length} Closed Won deal(s) in the last 7 days have no original source in HubSpot: ${miss.slice(0, 5).map((x) => x.name || x.id).join(', ')}${miss.length > 5 ? ' …' : ''}. Attribute them by hand in the Attribution tab.`, ops);
  // a campaign whose HubSpot leads are mostly "Unqualified" (last 30 days): the ads are bringing the wrong people
  const u = cfg.UNQUAL();
  for (const c of data.run(d, { from: addDays(t, -30), to: t }).campaigns.filter((x) => x.flagUnqualified)) push('unq|' + c.platform + '|' + c.campaign, 'Mostly unqualified leads', 'warn', `${c.platform} – ${c.campaign}: ${Math.round(c.unqualifiedPct)}% of its HubSpot leads (${c.unqualified} of ${c.crmLeads}) in the last 30 days are Unqualified (flag is above ${u.maxPct}% with at least ${u.minLeads} leads).`, ops);
  // tracker against Ads Manager
  const from = addDays(t, -30);
  for (const c of health({ rows, hs: d.h, meet: d.meet, actuals: d.actuals, from, to: t, now }).filter((x) => x.id.startsWith('ads-') && x.level === 'bad')) push('ads|' + c.id, 'Tracker vs Ads Manager', 'bad', c.title + '. ' + c.detail, [...to.founders, ...ops]);
  return a;
}

function weeklyBody(d) {
  const t = today(), ws = addDays(weekStart(t), -7), we = addDays(ws, 6), pm = data.run(d, { from: ws, to: we });
  const chg = (v) => (v == null ? '–' : (v >= 0 ? '+' : '') + v.toFixed(0) + '%');
  const rows = [...pm.byPlatform.filter((p) => p.spend || p.crmLeads), { platform: 'All paid', ...data.run(d, { from: ws, to: we, platform: 'All' }).cur, prev: data.run(d, { from: ws, to: we, platform: 'All' }).prev }];
  const cells = (r) => [r.platform, money(r.spend), r.leads, r.crmLeads, r.qualified, r.meetingsTaken, r.won, money(r.revenue), x2(r.roas), chg(r.prev && r.prev.spend ? ((r.spend - r.prev.spend) / r.prev.spend) * 100 : null), money(r.cpql)];
  const head = ['Platform', 'Spend', 'Leads (tracker)', 'Leads (HubSpot)', 'Qualified', 'Meetings taken', 'Closed Won', 'Revenue', 'ROAS', 'Spend vs last week', 'Cost / qualified lead'];
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px"><h2 style="margin:0 0 4px">Performance Marketing: week of ${ws}</h2><p style="color:#555;margin:0 0 12px">${ws} to ${we}, against the week before.</p>
<table style="border-collapse:collapse"><tr>${head.map((h) => `<th style="text-align:left;padding:6px 10px;border-bottom:2px solid #ddd">${h}</th>`).join('')}</tr>${rows.map((r) => `<tr>${cells(r).map((c) => `<td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(c)}</td>`).join('')}</tr>`).join('')}</table>
<p style="color:#555">Expected ROAS (won + open Acceptance Sent deals): ${x2(pm.cur.expectedRoas)}. Meetings come from the Sales Portal. Open the Performance Marketing tab for the detail.</p></div>`;
  const text = `Performance Marketing, week of ${ws}\n` + rows.map((r) => cells(r).map((c, i) => `${head[i]}: ${c}`).join(' | ')).join('\n');
  return { subject: `Performance Marketing weekly summary: ${ws} to ${we}`, html, text, week: [ws, we] };
}

async function run({ kind = 'alerts', dry = false } = {}) {
  const d = await data.load(), live = !dry && process.env.REPORTS_ENABLED !== 'false' && mailer.configured();
  const sent = [], skipped = [];
  if (kind === 'weekly') {
    const w = weeklyBody(d), to = [...new Set([...TO().founders, ...TO().marketing, ...TO().sales])];
    if (live) await mailer.send(to.join(','), w.subject, w.html, w.text);
    return { kind, live, to, subject: w.subject, week: w.week, text: w.text };
  }
  const log = (await store.get('pm-alert-log')) || { sent: {} }, t = today(), all = evaluate(d);
  const fresh = all.filter((x) => !log.sent[x.key] || (Date.parse(t) - Date.parse(log.sent[x.key])) / 864e5 >= REPEAT_DAYS());
  const byRecipient = {};
  for (const al of fresh) for (const r of al.to) (byRecipient[r] = byRecipient[r] || []).push(al);
  for (const [r, items] of Object.entries(byRecipient)) {
    const subject = `Performance Marketing alert${items.length > 1 ? 's' : ''}: ${items.map((i) => i.type).filter((v, i, a) => a.indexOf(v) === i).join(', ')}`;
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px"><h3>Performance Marketing alerts</h3><ul>${items.map((i) => `<li><b>${esc(i.type)}</b>: ${esc(i.message)}</li>`).join('')}</ul></div>`;
    if (live) await mailer.send(r, subject, html, items.map((i) => `${i.type}: ${i.message}`).join('\n'));
    (live ? sent : skipped).push({ to: r, count: items.length, subject });
  }
  if (live && fresh.length) { for (const al of fresh) log.sent[al.key] = t; await store.put('pm-alert-log', log); }
  return { kind, live, alerts: all.length, newAlerts: fresh.length, sent, wouldSend: skipped };
}

// who is told when someone raises a discrepancy on the Data Health tab: marketing, sales and the founders (each address once)
const discrepancyTo = () => { const t = TO(); return [...new Set([...t.marketing, ...t.sales, ...t.founders])]; };

module.exports = { evaluate, weeklyBody, run, TO, discrepancyTo };
