// CSV exports for Performance Marketing: monthly report, campaign level, and lead / deal level.
// Numbers stay numbers; text that starts with = + - @ gets a leading ' so a spreadsheet never runs it as a formula.
const cfg = require('./pm-config');
const data = require('./pm-data');
const { contactPaid } = require('./pm');

const cell = (v) => {
  if (v == null || v === '') return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 10000) / 10000) : '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const csv = (head, rows) => '\ufeff' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
const KINDS = { monthly: 'all', campaigns: 'all', deals: 'all', leads: 'edit' }; // who may download: all signed in, or editors only (lead lists carry names and e-mails)

const METRICS = [['Spend', 'spend'], ['Impressions', 'impressions'], ['Clicks', 'clicks'], ['CPC', 'cpc'], ['CTR', 'ctr'], ['Tracker leads', 'leads'], ['HubSpot leads', 'crmLeads'], ['Qualified leads', 'qualified'], ['CPL', 'cpl'], ['Cost per qualified lead', 'cpql'],
  ['Meetings booked', 'meetings'], ['Meetings taken', 'meetingsTaken'], ['Cost per meeting', 'cpMeeting'], ['Applications', 'apps'], ['Acceptance Sent', 'accReached'], ['Closed Won', 'won'], ['Revenue', 'revenue'], ['Refunds / reversals', 'refunds'], ['Net revenue', 'netRevenue'], ['CAC', 'cac'], ['ROAS', 'roas'], ['Net ROAS', 'netRoas']];

async function build(kind, q, d) {
  d = d || (await data.load());
  const from = q.from, to = q.to;
  if (kind === 'monthly') {
    const out = data.run(d, { from, to, platform: q.platform || 'All', gran: 'month' });
    return csv(['Month', 'Platform', ...METRICS.map((m) => m[0])], out.weekly.flatMap((w) => [...out.platforms.map((p) => [w.week.slice(0, 7), p, ...METRICS.map((m) => w[p][m[1]])]), [w.week.slice(0, 7), 'Selected total', ...METRICS.map((m) => w.Total[m[1]])]]));
  }
  if (kind === 'campaigns') {
    const out = data.run(d, { from, to, platform: q.platform || 'All' });
    return csv(['Platform', 'Campaign', 'In tracker', ...METRICS.filter((m) => !/meeting|Meeting/.test(m[0])).map((m) => m[0])], out.campaigns.map((c) => [c.platform, c.campaign, c.inTracker ? 'yes' : 'no', ...METRICS.filter((m) => !/meeting|Meeting/.test(m[0])).map((m) => c[m[1]])]));
  }
  if (kind === 'deals') {
    const out = data.run(d, { from, to, platform: q.platform || 'All' });
    return csv(['Deal id', 'Student', 'Platform', 'Campaign', 'Country', 'City', 'Grade', 'Stage', 'Value (USD)', 'Lead created', 'Application', 'Deal created', 'Closed', 'Days lead to close', 'Deal owner', 'Attribution set by hand'], out.deals.map((x) => [x.id, x.name, x.platform, x.campaign, x.country, x.city, x.grade, x.stage, x.value, x.leadDay, x.appDay, x.created, x.date, x.leadToClose, x.owner, x.overridden ? 'yes' : '']));
  }
  if (kind === 'leads') {
    const known = Object.fromEntries([...new Set(d.s.rows.map((r) => r.platform))].map((p) => [p, new Set(d.s.rows.filter((r) => r.platform === p).map((r) => require('./pm-sheet').campaignKey(r.campaign)))]));
    const owners = ((await require('./store').get('hs-base')) || {}).owners || {}; // HubSpot owner id -> name
    const rows = d.h.contacts.filter((c) => c.d >= from && c.d <= to).map((c) => ({ c, t: contactPaid(c, known) }))
      .filter((x) => x.t.platform && (!q.platform || q.platform === 'All' || x.t.platform === q.platform))
      .map(({ c, t }) => [c.d, t.platform, t.campaign, t.why, c.src, c.partner, c.name, c.email, c.country, c.city, c.grade, c.st, (owners[c.owner] || {}).name || c.ownerName || '']);
    return csv(['Lead created', 'Platform', 'Campaign', 'Counted as', 'HubSpot source', 'Partner', 'Name', 'E-mail', 'Country', 'City', 'Grade', 'Lead status', 'Owner'], rows);
  }
  throw Object.assign(new Error('Unknown export.'), { status: 400 });
}
module.exports = { build, KINDS, csv, cell };
