// Performance Marketing Insights: the parts that are costly to get wrong. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeTabs, platformOf } = require('../lib/pm-sheet');
const { compute, campaignOf } = require('../lib/pm');
const cfg = require('../lib/pm-config');

const meta = [
  ['Rise Research - Meta Daily Tracker'], ['Fill the blue cells'], [], ['TOTALS TO DATE'], ['All campaigns', null, 1, 1],
  ['Date', 'Campaign', 'Daily Budget (USD)', 'Amount Spent (USD)', 'Impressions', 'Reach', 'Frequency (auto)', 'Link Clicks', 'CTR (auto)', 'CPC (auto)', 'Leads (form submits)', 'Cost per Lead (auto)'],
  ['2026-10-06', 'LEADS_US_IF_061026_STATIC', 100, 80, 10000, 9000, 1.1, 200, 0.02, 0.4, 8, 10],
  ['2026-10-07', 'LEADS_US_IF_061026_STATIC', 100, 120, 20000, 15000, 1.3, 300, 0.015, 0.4, 12, 10],
  ['2026-12-31', null, null, null, null], // pre-filled future day: ignored
];
const google = [['x'], ['Date', 'Campaign', 'Daily Budget (USD)', 'Amount Spent (USD)', 'Impressions', 'Clicks', 'CTR (auto)', 'Avg CPC (auto)', 'Leads / Conversions'], ['2026-10-08', 'LEADS-SEARCH-US-14OCT', 50, 60, 1000, 100, 0.1, 0.6, 5]];

test('tracker tabs: columns found by name, totals row / future days / non-tracker tabs skipped', () => {
  const rows = normalizeTabs({ 'Meta Daily Tracker': meta, 'Google Daily Tracker': google, Notes: [['just text']] });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.filter((r) => r.platform === 'Meta').map((r) => [r.spend, r.clicks, r.reach, r.leads]), [[80, 200, 9000, 8], [120, 300, 15000, 12]]);
  const g = rows.find((r) => r.platform === 'Google');
  assert.deepEqual([g.spend, g.clicks, g.leads, g.reach], [60, 100, 5, null]); // Google has no Reach column
});

test('platform of a tab: known names, and an unknown tab becomes its own platform', () => {
  assert.equal(platformOf('Meta Daily Tracker'), 'Meta');
  assert.equal(platformOf('Google Daily Tracker'), 'Google');
  assert.equal(platformOf('Open Ai'), 'OpenAI');
  assert.equal(platformOf('TikTok Daily Tracker'), 'TikTok');
});

test('qualified statuses match however HubSpot spells them', () => {
  const q = cfg.QUALIFIED(), ok = (s) => q.has(cfg.norm(s));
  for (const s of ['OPEN_DEAL', 'Open Deal', 'Closed (Won)', 'Closed (Lost)', 'No Show', 'Acceptance Sent', 'Lab Lead', 'Counsellor']) assert.ok(ok(s), s);
  for (const s of ['UNQUALIFIED', 'NEW', 'ATTEMPTED_TO_CONTACT', '', 'No longer Interested']) assert.ok(!ok(s), s);
});

test('expected deal value: India and Pakistan $2,500, everywhere else $3,250', () => {
  assert.equal(cfg.expectedValue('India'), 2500);
  assert.equal(cfg.expectedValue(' pakistan '), 2500);
  assert.equal(cfg.expectedValue('United States'), 3250);
  assert.equal(cfg.expectedValue(''), 3250);
});

test('campaign of a lead: Meta reads source drill-down 2 / utm / partner, Google drill-down 1; generic values are ignored', () => {
  const known = new Set(['leads_us_if_061026_static']);
  assert.equal(campaignOf('Meta', { c1: 'Facebook', c2: 'leads_us_if_061026_static', utm: '', partner: '' }, known), 'leads_us_if_061026_static');
  assert.equal(campaignOf('Meta', { c1: 'Facebook', c2: '', utm: '', partner: 'Meta Ads Instant Form - LEADS_US_IF_061026_STATIC' }, known), 'LEADS_US_IF_061026_STATIC');
  assert.equal(campaignOf('Google', { c1: 'leads-search-us-14oct', c2: '', utm: '', partner: '' }, new Set(['leads-search-us-14oct'])), 'leads-search-us-14oct');
  assert.equal(campaignOf('Google', { c1: 'Auto-tagged PPC', c2: 'Unknown keywords (SSL)', utm: '', partner: '' }, new Set()), '');
  assert.equal(campaignOf('Meta', { c1: 'Facebook', c2: 'riseglobaleducation.com', utm: '', partner: 'Rise Website' }, known), '');
});

const rows = normalizeTabs({ 'Meta Daily Tracker': meta, 'Google Daily Tracker': google });
const c = (id, d, src, st, c2 = '') => ({ id, d, src, st, c1: '', c2, utm: '', partner: '', country: 'United States', grade: '10' });
const deal = (id, d, src, amount, stage = '4028500709', country = 'United States', c2 = '') => ({ id, d, stage, amount, country, src, c1: src === 'PAID_SOCIAL' ? 'Facebook' : '', c2, owner: '1', name: 'x' }); // a Paid Social deal carries 'Facebook' in drill-down 1, as in HubSpot
const hs = {
  contacts: [c(1, '2026-10-06', 'PAID_SOCIAL', 'Meeting Booked', 'leads_us_if_061026_static'), c(2, '2026-10-07', 'PAID_SOCIAL', 'NEW', 'leads_us_if_061026_static'), c(3, '2026-10-07', 'ORGANIC_SEARCH', 'Open Deal'), c(4, '2026-10-08', 'PAID_SEARCH', 'Open Deal')],
  won: [deal(10, '2026-10-09', 'PAID_SOCIAL', 2500, undefined, undefined, 'leads_us_if_061026_static'), deal(11, '2026-10-09', 'DIRECT_TRAFFIC', 2500)],
  open: [deal(20, null, 'PAID_SOCIAL', 2500, '4440597219', 'United States', 'leads_us_if_061026_static'), deal(21, null, 'PAID_SOCIAL', 2500, '4056014552', 'India', 'leads_us_if_061026_static'), deal(22, null, 'ORGANIC_SEARCH', 2500, '4440597219')].map((o) => ({ ...o, leadDay: '2026-10-08' })), // open deals are dated by the day their lead came in
};

test('metrics are worked out from the raw numbers, per platform', () => {
  const o = compute({ sheetRows: rows, hs, from: '2026-10-06', to: '2026-10-20' });
  const m = o.byPlatform.find((p) => p.platform === 'Meta');
  assert.equal(m.spend, 200); assert.equal(m.clicks, 500); assert.equal(m.leads, 20); assert.equal(m.impressions, 30000);
  assert.equal(m.cpc, 0.4); assert.equal(m.ctr, 500 / 30000); assert.equal(m.cpl, 10);
  assert.equal(m.crmLeads, 2); assert.equal(m.qualified, 1); assert.equal(m.cpql, 200);
  assert.equal(m.won, 1); assert.equal(m.revenue, 2500); assert.equal(m.cac, 200); assert.equal(m.roas, 12.5);
  // expected: two open paid Meta deals, $3,250 (US) + $2,500 (India); the organic open deal is excluded
  assert.equal(m.openDeals, 1); assert.equal(m.expectedRevenue, 3250); assert.equal(m.expectedRoas, (m.revenue + 3250) / 200); // only Acceptance Sent counts; the Application Filled deal (India, $2,500) does not
});

test('non-paid sources never enter paid totals and are reported as their own channels', () => {
  const o = compute({ sheetRows: rows, hs, from: '2026-10-06', to: '2026-10-20' });
  assert.equal(o.cur.crmLeads, 3); // 2 Meta + 1 Google, not the organic one
  assert.equal(o.cur.won, 1); assert.equal(o.cur.openDeals, 1);
  const organic = o.channels.find((x) => x.channel === 'Organic Search'), direct = o.channels.find((x) => x.channel === 'Direct');
  assert.equal(organic.leads, 1); assert.equal(direct.won, 1); assert.equal(direct.revenue, 2500);
});

test('previous period is the same length just before, with the percentage change', () => {
  const o = compute({ sheetRows: rows, hs, from: '2026-10-07', to: '2026-10-08' });
  assert.deepEqual(o.prevRange, ['2026-10-05', '2026-10-06']);
  assert.equal(o.cur.spend, 120 + 60); assert.equal(o.prev.spend, 80);
  assert.equal(Math.round(o.change.spend), 125);
});

test('platform filter: Meta only, and Other = everything except Meta and Google', () => {
  const g = compute({ sheetRows: rows, hs, from: '2026-10-06', to: '2026-10-20', platform: 'Google' });
  assert.equal(g.cur.spend, 60);
  const other = compute({ sheetRows: rows, hs, from: '2026-10-06', to: '2026-10-20', platform: 'Other' });
  assert.equal(other.cur.spend, 0);
});

test('weekly chart stops at the last day the tracker has data', () => {
  const o = compute({ sheetRows: rows, hs, from: '2026-10-06', to: '2026-12-20' });
  assert.equal(o.weekly.at(-1).to, '2026-10-08'); // last tracker row is 8 Oct, so nothing after it is plotted
});

test('a campaign seen only on HubSpot leads shows up flagged as not in the tracker', () => {
  const extra = { ...hs, contacts: [...hs.contacts, c(5, '2026-10-08', 'PAID_SOCIAL', 'NEW', 'some_old_campaign')] };
  const o = compute({ sheetRows: rows, hs: extra, from: '2026-10-06', to: '2026-10-20' });
  const x = o.campaigns.find((r) => r.campaign === 'some_old_campaign');
  assert.ok(x && x.inTracker === false && x.spend === 0 && x.crmLeads === 1);
  assert.ok(o.campaigns.find((r) => r.campaign === 'LEADS_US_IF_061026_STATIC').inTracker);
});

test('charts: a short range (one day) shows the 14 days up to its end by day; a long range is by week', () => {
  const day = compute({ sheetRows: rows, hs, from: '2026-10-08', to: '2026-10-08' });
  assert.equal(day.granularity, 'day'); assert.equal(day.chartFrom, '2026-09-25');
  assert.equal(day.cur.spend, 60); // the tiles still describe only the chosen day
  assert.ok(day.weekly.length >= 2);
  const longRows = [...rows, { ...rows[0], date: '2026-12-20' }];
  const long = compute({ sheetRows: longRows, hs, from: '2026-10-06', to: '2026-12-20' });
  assert.equal(long.granularity, 'week');
  assert.equal(long.weekly.at(-1).week, '2026-12-14');
});

test('Period toggle: day, week and month buckets cover the range exactly; a zoom window narrows it', () => {
  const r2 = [{ ...rows[0], date: '2026-10-06' }, { ...rows[0], date: '2026-11-15', spend: 10 }, { ...rows[0], date: '2026-12-20', spend: 20 }];
  const base = { sheetRows: r2, hs, from: '2026-10-06', to: '2026-12-20' };
  const m = compute({ ...base, gran: 'month' });
  assert.deepEqual(m.weekly.map((w) => [w.from, w.to]), [['2026-10-06', '2026-10-31'], ['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-20']]);
  assert.equal(m.weekly[1].Total.spend, 10);
  const w = compute({ ...base, gran: 'week' });
  assert.equal(w.weekly[0].week, '2026-10-05'); assert.equal(w.weekly[0].from, '2026-10-06'); // first week starts on the range, not the Monday before
  assert.equal(w.weekly.reduce((a, x) => a + x.Total.spend, 0), compute(base).cur.spend); // buckets add up to the total
  const z = compute({ ...base, gran: 'day', zoom: ['2026-11-10', '2026-11-20'] });
  assert.equal(z.zoomed, true); assert.equal(z.weekly.length, 11); assert.equal(z.weekly[5].Total.spend, 10); // 15 Nov
  assert.equal(z.cur.spend, compute(base).cur.spend); // the KPIs do not follow the zoom
});

test('On a platform tab the chart "Total" is that platform only, and daily numbers add up to the KPIs', () => {
  const r2 = [{ ...rows[0], date: '2026-11-15', spend: 10, platform: 'Meta' }, { ...rows[0], date: '2026-11-15', spend: 7, platform: 'Google' }];
  const base = { sheetRows: r2, hs, from: '2026-11-10', to: '2026-11-20', gran: 'day' };
  const meta = compute({ ...base, platform: 'Meta' });
  for (const w of meta.weekly) assert.equal(w.Total.spend, w.Meta.spend); // not Meta + Google
  assert.equal(meta.weekly.reduce((a, w) => a + w.Total.spend, 0), meta.cur.spend);
  const all = compute(base);
  assert.equal(all.weekly.reduce((a, w) => a + w.Total.spend, 0), 17);
});
