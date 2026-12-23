const test = require('node:test');
const assert = require('node:assert');
const store = require('../lib/store');

const mem = new Map();
store.get = async (k) => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : null);
store.put = async (k, v) => { mem.set(k, JSON.parse(JSON.stringify(v))); };
const ledger = require('../lib/pm-ledger');
const { compute } = require('../lib/pm');
const { health } = require('../lib/pm-health');
const exp = require('../lib/pm-export');
const alerts = require('../lib/pm-alerts');
const { today, addDays } = require('../lib/tz');

const ed = { name: 'Sanjay', email: 'sanjay@riseresearch.com', pm: 'edit' };
const rejects = async (p, re) => { try { await p; } catch (e) { assert.equal(e.status, 400); assert.match(e.message, re); return; } assert.fail('should have been refused'); };

const rows = [{ date: '2026-11-10', platform: 'Meta', campaign: 'LEADS_A', spend: 100, budget: 0, impressions: 1000, clicks: 50, reach: 0, leads: 10 }];
const hs = {
  contacts: [
    { id: 'c1', d: '2026-11-10', src: 'PAID_SOCIAL', c2: 'LEADS_A', st: 'OPEN_DEAL', country: 'India', grade: 'Grade 9', name: 'Asha', email: 'asha@x.com', ownerName: 'Rep One' },
    { id: 'c2', d: '2026-11-11', src: 'PAID_SOCIAL', c2: 'LEADS_A', st: 'NEW', country: 'United States', grade: 'Grade 10', name: 'Bob', email: 'bob@x.com', ownerName: 'Rep Two' },
    { id: 'c3', d: '2026-11-12', src: 'DIRECT_TRAFFIC', st: 'NEW', country: 'India', grade: 'Grade 9', name: 'Dee', email: 'dee@x.com' },
  ],
  won: [{ id: 'd1', name: 'Asha', d: '2026-11-20', stage: '4028500709', amount: 2500, country: 'India', src: 'PAID_SOCIAL', c1: 'Facebook', c2: 'LEADS_A', cid: 'c1', leadDay: '2026-11-10', ownerName: 'Rep One' },
    { id: 'd9', name: 'Offline kid', d: '2026-11-21', stage: '4028500709', amount: 2500, country: 'India', src: 'OFFLINE', cid: 'c3', leadDay: '2026-11-12' }],
  open: [{ id: 'd2', name: 'Bob', stage: '4440597219', country: 'United States', src: 'PAID_SOCIAL', c2: 'LEADS_A', cid: 'c2', ownerName: 'Rep Two' }],
  deals: [{ id: 'd1', created: '2026-11-10', src: 'PAID_SOCIAL', c2: 'LEADS_A', country: 'India', reached: { app: '2026-11-14', acc: '2026-11-16', won: '2026-11-20' } }, { id: 'd2', created: '2026-11-11', src: 'PAID_SOCIAL', c2: 'LEADS_A', country: 'United States', reached: { app: '2026-11-15', acc: '', won: '' } }],
};
const base = { sheetRows: rows, hs, from: '2026-11-01', to: '2026-11-30' };

test('meetings, funnel and cost per meeting come from the Sales Portal lists', () => {
  const o = compute({ ...base, booked: [{ date: '2026-11-10', platform: 'Meta' }, { date: '2026-11-11', platform: 'Meta' }, { date: '2026-11-11', platform: 'Google' }], meetings: [{ date: '2026-11-12', platform: 'Meta', taken: true }, { date: '2026-11-13', platform: 'Meta', taken: false }] });
  const m = o.byPlatform.find((p) => p.platform === 'Meta');
  assert.equal(m.meetings, 2); assert.equal(m.meetingsTaken, 1); assert.equal(m.cpMeeting, 100); assert.equal(m.cpMeetingBooked, 50);
  assert.deepEqual(o.funnel.map((f) => f.n), [2, 1, 3, 1, 2, 1, 1]); // leads, qualified, booked (Meta + Google), taken, applications, acceptance, won
});

test('revenue is attributed to the contact\'s original source and can be overridden by hand', () => {
  const o = compute({ ...base, overrides: { d9: { platform: 'Meta', campaign: 'LEADS_A', reason: 'came from an ad', voided: null } } });
  assert.equal(o.cur.won, 2); assert.equal(o.cur.revenue, 5000);
  assert.equal(o.unattributed.filter((u) => u.id === 'd9').length, 0);
  assert.equal(compute(base).unattributed.length, 1);
  const voided = compute({ ...base, overrides: { d9: { platform: 'Meta', reason: 'x', voided: { by: 'a', at: 't', reason: 'wrong' } } } });
  assert.equal(voided.cur.won, 1);
});

test('pay-later leads add expected revenue by country and are never counted twice', () => {
  const tags = [{ id: 't1', email: 'asha@x.com', tag: 'Will Pay Later', status: 'Active', value: null }, { id: 't2', email: 'bob@x.com', tag: 'Will Pay Later', status: 'Active', value: null }, { id: 't3', email: 'asha@x.com', tag: 'Might Be Interested Later', status: 'Dropped' }];
  const o = compute({ ...base, tags });
  // Asha already has a Closed Won deal and Bob an open Acceptance Sent deal: neither is added again
  assert.equal(o.cur.payLater, 0);
  const fresh = compute({ ...base, hs: { ...hs, won: [], open: [] }, tags: [{ id: 't1', email: 'asha@x.com', tag: 'Will Pay Later', status: 'Active', value: null }, { id: 't2', email: 'bob@x.com', tag: 'Will Pay Later', status: 'Active', value: 4000 }] });
  assert.equal(fresh.cur.payLater, 2); assert.equal(fresh.cur.payLaterRevenue, 2500 + 4000); assert.equal(fresh.cur.expectedRoasAll, (fresh.cur.revenue + fresh.cur.expectedRevenue + 6500) / fresh.cur.spend);
});

test('refunds reduce net revenue; outstanding revenue is kept apart', () => {
  const o = compute({ ...base, adjustments: [{ type: 'Refund', dealId: 'd1', amount: 500, date: '2026-11-25' }, { type: 'Outstanding', dealId: 'd1', amount: 800, date: '2026-11-25' }, { type: 'Refund', dealId: 'd1', amount: 99, date: '2026-11-26', voided: { by: 'x' } }] });
  assert.equal(o.cur.refunds, 500); assert.equal(o.cur.netRevenue, 2000); assert.equal(o.cur.outstanding, 800); assert.equal(o.cur.netRoas, 20);
});

test('a country / owner filter shares the spend out by the group\'s share of the platform\'s HubSpot leads and says it is an estimate', () => {
  const o = compute({ ...base, filters: { country: 'India' } });
  assert.equal(o.cur.crmLeads, 1); assert.equal(o.cur.won, 1); assert.equal(o.spendless, true);
  assert.equal(o.cur.spend, 50); assert.equal(o.cur.cpl, 10); assert.equal(o.cur.roas, 50); // 1 of the platform's 2 leads, so half of the $100
  assert.equal(compute({ ...base, filters: { owner: 'Rep Two' } }).cur.crmLeads, 1);
  const camp = compute({ ...base, filters: { campaign: 'leads_a' } });
  assert.equal(camp.cur.spend, 100); assert.equal(camp.spendless, false); // the campaign filter is on the spend side too
});

test('cohorts follow the month the lead came in', () => {
  const o = compute({ ...base, from: '2026-10-15', to: '2026-11-30' });
  const nov = o.cohorts.find((c) => c.month === '2026-11');
  assert.equal(nov.leads, 2); assert.equal(nov.won, 1); assert.equal(nov.revenue, 2500); assert.equal(nov.roas, 25);
});

test('pay-later tags: validation, statuses and no duplicates', async () => {
  mem.clear();
  await rejects(ledger.addTags(ed, [{ email: 'nope', tag: 'Will Pay Later' }]), /not an e-mail/);
  await rejects(ledger.addTags(ed, [{ email: 'a@x.com', tag: 'Maybe' }]), /tag must be/);
  const r = await ledger.addTags(ed, [{ email: 'A@x.com', tag: 'will pay later' }, { email: 'b@x.com', tag: 'Might Be Interested Later', value: '3000' }]);
  assert.equal(r.added, 2); assert.equal(r.entries[0].email, 'a@x.com'); assert.equal(r.entries[1].value, 3000);
  await rejects(ledger.addTags(ed, [{ email: 'a@x.com', tag: 'Will Pay Later' }]), /already tagged/);
  assert.equal((await ledger.list('pm-tags')).length, 2); // a refused batch changes nothing
  const e = await ledger.updateTag(ed, { id: r.entries[0].id, status: 'Converted' });
  assert.equal(e.status, 'Converted'); assert.equal(e.history.length, 1);
  await rejects(ledger.updateTag(ed, { id: r.entries[0].id, status: 'Gone' }), /Status must be/);
  await ledger.voidEntry('pm-tags')(ed, { id: r.entries[1].id, reason: 'duplicate lead' });
  await rejects(ledger.voidEntry('pm-tags')(ed, { id: r.entries[1].id, reason: 'again' }), /Already voided/);
  await rejects(ledger.voidEntry('pm-tags')(ed, { id: r.entries[0].id, reason: '' }), /Reason for voiding is required/);
});

test('attribution overrides, adjustments and Ads Manager totals are validated', async () => {
  mem.clear();
  const k = { platforms: ['Meta', 'Google', 'OpenAI'], deals: [{ id: 'd1', name: 'Asha' }] };
  await rejects(ledger.setOverride(ed, { dealId: 'nope', platform: 'Meta', reason: 'x' }, k), /not found/);
  await rejects(ledger.setOverride(ed, { dealId: 'd1', platform: 'Tiktok', reason: 'x' }, k), /Platform must be/);
  await rejects(ledger.setOverride(ed, { dealId: 'd1', platform: 'Meta', reason: '' }, k), /Reason is required/);
  const o = await ledger.setOverride(ed, { dealId: 'd1', platform: 'meta', campaign: 'LEADS_A', reason: 'ad click in call notes' }, k);
  assert.equal(o.platform, 'Meta');
  await ledger.setOverride(ed, { dealId: 'd1', platform: 'Google', reason: 'corrected' }, k);
  assert.equal((await ledger.overrides()).map.d1.history.length, 1);
  await ledger.clearOverride(ed, { dealId: 'd1', reason: 'was wrong' });
  assert.ok((await ledger.overrides()).map.d1.voided);

  await rejects(ledger.addAdjustment(ed, { type: 'Refund', amount: -5, dealId: 'd1' }, k), /above 0/);
  await rejects(ledger.addAdjustment(ed, { type: 'Refund', amount: 5, date: '2999-01-01', dealId: 'd1' }, k), /future/);
  await rejects(ledger.addAdjustment(ed, { type: 'Refund', amount: 5 }, k), /Pick the platform/);
  const a = await ledger.addAdjustment(ed, { type: 'refund', amount: '250.5', dealId: 'd1', note: 'cancelled' }, k);
  assert.equal(a.amount, 250.5); assert.equal(a.dealName, 'Asha');

  await rejects(ledger.addActual(ed, { platform: 'Meta', from: '2026-11-05', to: '2026-11-01', spend: 5 }, k), /valid period/);
  await rejects(ledger.addActual(ed, { platform: 'Meta', from: '2026-09-01', to: '2026-11-01', spend: 5 }, k), /Tracking starts/);
  const ac = await ledger.addActual(ed, { platform: 'meta', from: '2026-11-01', to: '2026-11-30', spend: '100' }, k);
  assert.equal(ac.spend, 100);
});

test('discrepancies: anyone raises, an editor resolves with a note', async () => {
  mem.clear();
  await rejects(ledger.raise({ email: 'rep@x.com' }, { area: 'Nonsense', message: 'x' }), /Area must be/);
  const d = await ledger.raise({ email: 'rep@x.com' }, { area: 'spend', platform: 'Meta', message: 'Meta spend looks too high' });
  assert.equal(d.status, 'Open'); assert.equal(d.createdBy, 'rep@x.com');
  await rejects(ledger.resolve(ed, { id: d.id, status: 'Resolved', resolution: '' }), /Resolution note is required/);
  const r = await ledger.resolve(ed, { id: d.id, status: 'Resolved', resolution: 'Fixed the 5 Nov row' });
  assert.equal(r.status, 'Resolved'); assert.equal(r.resolvedBy, ed.email);
});

test('health flags a stale tracker, an Ads Manager mismatch and missing days', () => {
  const t = today(), old = addDays(t, -5);
  const c = health({ rows: [{ date: old, platform: 'Meta', campaign: 'X', spend: 10 }, { date: addDays(t, -6), platform: 'Meta', campaign: 'X', spend: 10 }], hs: { updatedAt: new Date().toISOString() }, meet: { updatedAt: new Date().toISOString() },
    actuals: [{ id: 'a1', platform: 'Meta', from: addDays(t, -6), to: old, spend: 100 }, { id: 'a2', platform: 'Meta', from: addDays(t, -6), to: old, spend: 20.5 }], from: '2026-11-01', to: t });
  assert.equal(c.find((x) => x.id === 'tracker-stale-Meta').level, 'bad');
  assert.equal(c.find((x) => x.id === 'ads-a1').level, 'bad'); // $20 against $100
  assert.equal(c.find((x) => x.id === 'ads-a2').level, 'ok'); // $20 against $20.50 is within 5%
  assert.equal(c.find((x) => x.id === 'hubspot-fresh').level, 'ok');
  const stale = health({ rows: [], hs: { updatedAt: new Date(Date.now() - 40 * 36e5).toISOString() }, meet: {}, from: '2026-11-01', to: t });
  assert.equal(stale.find((x) => x.id === 'hubspot-fresh').level, 'bad');
});

test('CSV export: BOM, quoting and no spreadsheet formulas', async () => {
  const d = { s: { rows }, h: { ...hs, contacts: [...hs.contacts, { id: 'c9', d: '2026-11-12', src: 'PAID_SOCIAL', c2: 'LEADS_A', st: 'NEW', country: 'India', name: '=HYPERLINK("x")', email: 'e@x.com' }] }, ch: { entries: [] }, meet: { meetings: [], booked: [] }, tags: [], adj: [], ov: { map: {} }, actuals: [], disc: [] };
  const leads = await exp.build('leads', { from: '2026-11-01', to: '2026-11-30' }, d);
  assert.ok(leads.startsWith('\ufeffLead created,'));
  assert.ok(leads.includes('"\'=HYPERLINK(""x"")"') || leads.includes("'=HYPERLINK"));
  assert.ok(!/,=HYPERLINK/.test(leads));
  const camps = await exp.build('campaigns', { from: '2026-11-01', to: '2026-11-30' }, d);
  assert.match(camps, /Meta,LEADS_A,yes,100,1000,50/);
  assert.equal(exp.KINDS.leads, 'edit');
});

test('alerts: stale tracker, spend with no leads, ROAS target; nothing is e-mailed in a dry run', async () => {
  mem.clear();
  const t = today(), r = (n, o) => ({ date: addDays(t, -n), platform: 'Google', campaign: 'G1', spend: 50, budget: 0, impressions: 0, clicks: 0, reach: 0, leads: 0, ...o });
  const d = { s: { rows: [r(5, { leads: 3 }), r(4), r(3)] }, h: { contacts: [], won: [{ id: 'w1', name: 'No Source', d: t, src: '' }], open: [], deals: [], updatedAt: new Date().toISOString() }, ch: { entries: [] }, meet: { meetings: [], booked: [] }, tags: [], adj: [], ov: { map: {} }, actuals: [], disc: [] };
  const a = alerts.evaluate(d);
  assert.ok(a.some((x) => x.type === 'Tracker not updated'));
  assert.ok(a.some((x) => x.type === 'Closed Won without a source'));
  assert.ok(!a.some((x) => x.type === 'ROAS below target')); // off until PM_ROAS_TARGET is set
  process.env.PM_ROAS_TARGET = '3'; process.env.REPORTS_ENABLED = 'false';
  const b = alerts.evaluate({ ...d, s: { rows: [{ ...r(8), spend: 500, leads: 5 }, { ...r(9), spend: 500, leads: 5 }].map((x) => ({ ...x, date: addDays(require('../lib/pm').weekStart(t), -7) })) } });
  assert.ok(b.some((x) => x.type === 'ROAS below target' && x.to.includes('yash@riseresearch.com')));
  delete process.env.PM_ROAS_TARGET;
});

test('average spend per day divides by the days the tracker covers, not days after its last entry', () => {
  const r = (d, sp) => ({ date: d, platform: 'Meta', campaign: 'a', spend: sp, budget: 0, impressions: 0, clicks: 0, reach: 0, leads: 0 });
  const rows2 = [r('2026-12-01', 100), r('2026-12-04', 200)];
  const o = compute({ sheetRows: rows2, hs: {}, from: '2026-12-01', to: '2026-12-10' });
  assert.equal(o.cur.days, 4); assert.equal(o.cur.avgDailySpend, 75); // 300 over Dec 1-4, not over 10 days
  assert.equal(compute({ sheetRows: rows2, hs: {}, from: '2026-12-08', to: '2026-12-10' }).cur.avgDailySpend, null); // nothing covered
});

test('a won deal counts in the month its LEAD was created, whenever the deal closed', () => {
  const r = (d, sp) => ({ date: d, platform: 'Meta', campaign: 'campaign-one', spend: sp, budget: 0, impressions: 0, clicks: 0, reach: 0, leads: 0 });
  const rows2 = [r('2026-10-10', 1000), r('2026-12-10', 1000)];
  const deal = (id, lead, created, closed, amount) => ({ id, name: id, leadDay: lead, created, d: closed, stage: '4028500709', amount, src: 'PAID_SOCIAL', c1: 'Facebook', c2: 'campaign-one', country: 'India', owner: '' });
  const hs = { contacts: [], won: [deal('oct', '2026-10-12', '2026-11-20', '2026-12-05', 2500), deal('dec', '2026-12-02', '2026-12-03', '2026-12-08', 3000), deal('nolead', '', '2026-12-04', '2026-12-09', 500)], open: [], deals: [] };
  const oct = compute({ sheetRows: rows2, hs, from: '2026-10-01', to: '2026-10-31' }).cur, dec = compute({ sheetRows: rows2, hs, from: '2026-12-01', to: '2026-12-31' }).cur;
  assert.equal(oct.won, 1); assert.equal(oct.revenue, 2500); assert.equal(oct.roas, 2.5); // lead came in October, deal closed in December
  assert.equal(dec.won, 2); assert.equal(dec.revenue, 3500); // a deal with no lead day falls back to its created day
  assert.equal(compute({ sheetRows: rows2, hs, from: '2026-11-01', to: '2026-11-30' }).cur.revenue, 0);
});

test('attribution rules: Rise Website and hidden-keyword Google count as Google, Meta campaign links as Meta, unmatched campaigns do not', () => {
  const rows3 = [{ date: '2026-10-10', platform: 'Meta', campaign: 'LEADS_US_IF_121026_STATIC', spend: 500, leads: 5 }, { date: '2026-10-10', platform: 'Meta', campaign: 'leads_us_if_161026_x', spend: 100, leads: 1 }, { date: '2026-10-10', platform: 'Google', campaign: 'LEADS-SEARCH-US', spend: 500, leads: 5 }];
  const base = { stage: '4028500709', amount: 2500, country: 'India', owner: '', leadDay: '2026-10-12', c1: '', c2: '' };
  const won = [
    { ...base, id: '1', name: 'a', src: 'ORGANIC_SEARCH', partner: 'Rise Website' },
    { ...base, id: '2', name: 'b', src: 'ORGANIC_SEARCH', partner: '', lsrc: 'ORGANIC_SEARCH', l1: 'Unknown keywords (SSL)', l2: 'GOOGLE' },
    { ...base, id: '3', name: 'c', src: 'OTHER_CAMPAIGNS', c1: 'leads_us_if_161026_x', c2: 'meta / instant form' },
    { ...base, id: '4', name: 'd', src: 'PAID_SEARCH', c1: 'Auto-tagged PPC' },
    { ...base, id: '5', name: 'e', src: 'PAID_SEARCH', c1: 'SOME-OLD-CAMPAIGN' },
    { ...base, id: '6', name: 'f', src: 'PAID_SOCIAL', c1: 'Facebook', c2: 'LEADS_US_IF_121026_STATIC' },
    { ...base, id: '7', name: 'g', src: 'DIRECT_TRAFFIC', partner: '' },
    { ...base, id: '379271065330', name: 'h', src: 'ORGANIC_SEARCH', partner: 'Rise Website' }, // marked by the team as another source
  ];
  const o = compute({ sheetRows: rows3, hs: { contacts: [], won, open: [], deals: [] }, from: '2026-10-01', to: '2026-10-31' });
  assert.equal(o.byPlatform.find((p) => p.platform === 'Google').won, 3); // a, b, d (e names a campaign that never spent; h is excluded)
  assert.equal(o.byPlatform.find((p) => p.platform === 'Meta').won, 2); // c, f
  assert.equal(o.cur.revenue, 12500);
});

test('Acceptance Sent deals belong to the month their lead was created, not to the month they are looked at', () => {
  const r = (d, sp) => ({ date: d, platform: 'Meta', campaign: 'campaign-one', spend: sp, budget: 0, impressions: 0, clicks: 0, reach: 0, leads: 0 });
  const rows2 = [r('2026-10-10', 1000), r('2026-12-10', 1000)];
  const open = [{ id: 'o1', name: 'o1', leadDay: '2026-10-20', created: '2026-12-01', stage: '4440597219', amount: 2500, src: 'PAID_SOCIAL', c1: 'Facebook', c2: 'campaign-one', country: 'India' },
    { id: 'o2', name: 'o2', leadDay: '2026-12-02', created: '2026-12-03', stage: '4440597219', amount: 2500, src: 'PAID_SOCIAL', c1: 'Facebook', c2: 'campaign-one', country: 'India' },
    { id: 'o3', name: 'o3', leadDay: '2026-10-21', created: '2026-12-01', stage: '4440597219', amount: 2500, src: 'ORGANIC_SEARCH', partner: 'Rise Website', c2: 'GOOGLE', country: 'India' }];
  const run = (from, to) => compute({ sheetRows: rows2, hs: { contacts: [], won: [], open, deals: [] }, from, to }).cur;
  const oct = run('2026-10-01', '2026-10-31'), dec = run('2026-12-01', '2026-12-31');
  assert.equal(oct.openDeals, 1); assert.equal(oct.expectedRevenue, 2500); assert.equal(oct.expectedRoas, (oct.revenue + 2500) / oct.spend); // October lead, at Acceptance Sent in December
  assert.equal(dec.openDeals, 1); assert.equal(run('2026-11-01', '2026-11-30').openDeals, 0);
  // o3 is a Rise Website lead whose source is organic search: not counted as open
});

test('campaign table adds up to the overview, deals with no campaign name get their own row', () => {
  const { compute } = require('../lib/pm');
  const sheetRows = [{ date: '2026-10-08', platform: 'Google', campaign: 'search-one', spend: 100, leads: 5, clicks: 10, impressions: 100, reach: 0, budget: 0 }];
  const hs = { contacts: [], won: [{ id: 'w1', d: '2026-10-20', created: '2026-10-08', leadDay: '2026-10-08', src: 'ORGANIC_SEARCH', c1: 'unknown keyword', c2: '', amount: 2500, country: 'India', stage: 'Closed Won' }], open: [], deals: [] };
  const o = compute({ sheetRows, hs, from: '2026-10-01', to: '2026-10-31', platform: 'All' });
  const sum = (k) => o.campaigns.reduce((x, c) => x + (c[k] || 0), 0);
  assert.equal(sum('won'), o.cur.won); assert.equal(sum('revenue'), o.cur.revenue);
});

test('Rise Website leads count as Google leads, and the paid meeting totals leave out non-paid sources', () => {
  const { compute } = require('../lib/pm');
  const sheetRows = [{ date: '2026-10-08', platform: 'Google', campaign: 'search-one', spend: 100, leads: 5, clicks: 10, impressions: 100, reach: 0, budget: 0 }];
  const c = (id, extra) => ({ id, d: '2026-10-08', t: 1, src: 'OFFLINE', c1: 'INTEGRATION', c2: '', st: 'UNQUALIFIED', country: 'India', ...extra });
  const hs = { contacts: [c('1', { partner: 'Rise Website', st: 'Meeting Booked' }), c('2', { partner: 'Rise Website' }), c('3', { partner: 'Partner' }), c('4', { src: 'PAID_SOCIAL', c1: 'Facebook', st: 'Unresponsive' })], won: [], open: [], deals: [] };
  const meetings = [{ id: 'm1', date: '2026-10-08', platform: 'Google', taken: true }, { id: 'm2', date: '2026-10-08', platform: 'Organic', taken: true }];
  const booked = [{ date: '2026-10-08', platform: 'Meta' }, { date: '2026-10-08', platform: 'Organic' }, { date: '2026-10-08', platform: 'HOSA' }];
  const o = compute({ sheetRows, hs, meetings, booked, from: '2026-10-01', to: '2026-10-31', platform: 'All' });
  const g = o.byPlatform.find((p) => p.platform === 'Google'), m = o.byPlatform.find((p) => p.platform === 'Meta');
  assert.equal(g.crmLeads, 2); assert.equal(g.qualified, 1); // the two Rise Website contacts; the Partner contact stays a channel
  assert.equal(m.crmLeads, 1); assert.equal(m.qualified, 1);
  assert.equal(o.cur.crmLeads, 3);
  assert.equal(o.cur.meetings, 1); assert.equal(o.cur.meetingsTaken, 1); // Organic and HOSA meetings are not paid
  assert.ok(!o.channels.some((x) => x.channel === 'Offline / imported' && x.leads > 1)); // only the Partner contact is left outside the paid numbers
});

test('Meta / Google lead-form leads filed under Offline are NOT counted as paid leads (only Paid Social, Paid Search and Rise Website are)', () => {
  const { compute } = require('../lib/pm');
  const sheetRows = [{ date: '2026-10-08', platform: 'Meta', campaign: 'LEADS_IND_IF_121026_STATIC', spend: 100, leads: 5, clicks: 10, impressions: 100, reach: 0, budget: 0 }];
  const c = (id, partner, extra) => ({ id, d: '2026-10-08', t: 1, src: 'OFFLINE', c1: 'INTEGRATION', c2: '52447', st: 'UNQUALIFIED', country: 'India', partner, ...extra });
  const hs = { contacts: [c('1', 'Meta Ads Instant Form - LEADS_IND_IF_121026_STATIC'), c('2', 'Google Ads Lead Form - X'), c('3', 'nshss'), { id: '4', d: '2026-10-08', t: 1, src: 'PAID_SOCIAL', c1: 'Facebook', c2: 'LEADS_IND_IF_121026_STATIC', st: 'UNQUALIFIED', country: 'India', partner: 'Meta Ads Instant Form - LEADS_IND_IF_121026_STATIC' }], won: [], open: [], deals: [] };
  const o = compute({ sheetRows, hs, from: '2026-10-01', to: '2026-10-31', platform: 'All' });
  assert.equal(o.cur.crmLeads, 1); // only the Paid Social one
});

test('the lead export lists exactly the paid leads the tiles count, and says why each one counts', async () => {
  const { build } = require('../lib/pm-export');
  const { compute } = require('../lib/pm');
  const sheetRows = [{ date: '2026-10-08', platform: 'Google', campaign: 'search-one', spend: 100, leads: 5, clicks: 10, impressions: 100, reach: 0, budget: 0 }];
  const c = (id, partner, extra) => ({ id, d: '2026-10-08', t: 1, src: 'OFFLINE', c1: 'INTEGRATION', c2: '52447', st: 'UNQUALIFIED', country: 'India', name: 'N' + id, email: id + '@x.com', partner, ...extra });
  const hs = { contacts: [c('1', 'Rise Website'), c('2', 'nshss'), c('3', '', { src: 'PAID_SEARCH', c1: 'search-one' })], won: [], open: [], deals: [] };
  const o = compute({ sheetRows, hs, from: '2026-10-01', to: '2026-10-31', platform: 'All' });
  const text = await build('leads', { from: '2026-10-01', to: '2026-10-31' }, { s: { rows: sheetRows }, h: hs });
  const lines = text.replace(/^\ufeff/, '').split('\r\n').filter(Boolean);
  assert.equal(lines.length - 1, o.cur.crmLeads); // 2 paid leads in the export, the same as the HubSpot leads tile
  assert.ok(text.includes('Rise Website form') && text.includes('Paid Search'));
  assert.ok(!text.includes('nshss'));
});

test('a range that starts before the tracker (All time) starts at the first day with data, so it loads fast', () => {
  const { compute } = require('../lib/pm');
  const sheetRows = [{ date: '2026-10-08', platform: 'Meta', campaign: 'c', spend: 100, leads: 5, clicks: 10, impressions: 100, reach: 0, budget: 0 }];
  const all = compute({ sheetRows, hs: { contacts: [], won: [], open: [], deals: [] }, from: '2000-01-01', to: '2026-10-31', platform: 'All', gran: 'day' });
  const same = compute({ sheetRows, hs: { contacts: [], won: [], open: [], deals: [] }, from: '2026-10-06', to: '2026-10-31', platform: 'All', gran: 'day' });
  assert.equal(all.range[0], '2026-10-06');
  assert.equal(all.weekly.length, same.weekly.length); // not ten thousand empty days
  assert.equal(all.cur.spend, same.cur.spend);
});

test('a raised discrepancy is e-mailed to marketing, sales and the founders, each address once', () => {
  const keep = ['PM_ALERT_FOUNDERS', 'PM_ALERT_MARKETING', 'PM_ALERT_SALES'].map((k) => [k, process.env[k]]);
  try {
    for (const [k] of keep) delete process.env[k];
    const alerts = require('../lib/pm-alerts');
    assert.deepEqual(alerts.discrepancyTo().sort(), ['arth@riseresearch.com', 'sanjay@riseresearch.com', 'shreyans@riseresearch.com', 'yash@riseresearch.com']);
    process.env.PM_ALERT_FOUNDERS = 'yash@riseresearch.com, Arth@riseresearch.com'; // Arth is also sales: still only once
    assert.deepEqual(alerts.discrepancyTo().sort(), ['arth@riseresearch.com', 'sanjay@riseresearch.com', 'yash@riseresearch.com']);
  } finally { for (const [k, v] of keep) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});

test('a campaign is flagged when more than 50% of its HubSpot leads are Unqualified (and it has at least 10 leads)', () => {
  const mk = (n, camp, statuses) => Array.from({ length: n }, (_, i) => ({ id: camp + i, d: '2026-11-10', src: 'PAID_SOCIAL', c2: camp, st: statuses[i % statuses.length], country: 'India', grade: 'Grade 9', name: 'L' + i, email: camp + i + '@x.com' }));
  const sheetRows = ['BAD', 'EDGE', 'GOOD', 'TINY', 'NEWS'].map((c) => ({ date: '2026-11-10', platform: 'Meta', campaign: c, spend: 10, budget: 0, impressions: 100, clicks: 5, reach: 0, leads: 5 }));
  const contacts = [
    ...mk(12, 'BAD', ['UNQUALIFIED', 'UNQUALIFIED', 'OPEN_DEAL']),   // 8 of 12 = 66.7%  -> flag
    ...mk(10, 'EDGE', ['UNQUALIFIED', 'NEW']),                        // 5 of 10 = exactly 50%  -> NOT flagged (more than 50% needed)
    ...mk(10, 'GOOD', ['UNQUALIFIED', 'OPEN_DEAL', 'OPEN_DEAL']),     // 4 of 10 = 40% -> not flagged
    ...mk(3, 'TINY', ['UNQUALIFIED']),                                // 100% but only 3 leads -> not flagged
    ...mk(12, 'NEWS', ['NEW', 'ATTEMPTED_TO_CONTACT', 'No longer Interested']), // nothing Unqualified: New / Attempted / No longer interested do not count
  ];
  const c = compute({ sheetRows, hs: { ...hs, contacts, won: [], open: [], deals: [] }, from: '2026-11-01', to: '2026-11-30' }).campaigns;
  const by = (n) => c.find((x) => x.campaign === n);
  assert.equal(by('BAD').flagUnqualified, true); assert.equal(by('BAD').unqualified, 8); assert.equal(by('BAD').crmLeads, 12); assert.ok(Math.abs(by('BAD').unqualifiedPct - 66.67) < 0.1);
  assert.equal(by('EDGE').flagUnqualified, false); assert.equal(by('EDGE').unqualifiedPct, 50);
  assert.equal(by('GOOD').flagUnqualified, false);
  assert.equal(by('TINY').flagUnqualified, false); assert.equal(by('TINY').unqualifiedPct, 100);
  assert.equal(by('NEWS').flagUnqualified, false); assert.equal(by('NEWS').unqualified, 0);
});
test('the limits can be changed with PM_UNQUALIFIED_MAX_PCT and PM_UNQUALIFIED_MIN_LEADS', () => {
  const keep = [process.env.PM_UNQUALIFIED_MAX_PCT, process.env.PM_UNQUALIFIED_MIN_LEADS];
  try {
    process.env.PM_UNQUALIFIED_MAX_PCT = '30'; process.env.PM_UNQUALIFIED_MIN_LEADS = '3';
    const contacts = Array.from({ length: 4 }, (_, i) => ({ id: 'x' + i, d: '2026-11-10', src: 'PAID_SOCIAL', c2: 'LEADS_A', st: i < 2 ? 'UNQUALIFIED' : 'NEW', country: 'India', grade: 'Grade 9', name: 'X' + i, email: i + '@x.com' }));
    const c = compute({ sheetRows: rows, hs: { ...hs, contacts, won: [], open: [], deals: [] }, from: '2026-11-01', to: '2026-11-30' }).campaigns.find((x) => x.campaign === 'LEADS_A');
    assert.equal(c.flagUnqualified, true); // 50% > 30% with 4 >= 3 leads
  } finally { for (const [k, v] of [['PM_UNQUALIFIED_MAX_PCT', keep[0]], ['PM_UNQUALIFIED_MIN_LEADS', keep[1]]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});

test('the "(no campaign name)" row is never flagged, even when most of its leads are Unqualified', () => {
  const contacts = Array.from({ length: 12 }, (_, i) => ({ id: 'n' + i, d: '2026-11-10', src: 'PAID_SEARCH', st: 'UNQUALIFIED', country: 'India', grade: 'Grade 9', name: 'N' + i, email: 'n' + i + '@x.com' }));
  const r = compute({ sheetRows: [{ date: '2026-11-10', platform: 'Google', campaign: 'G1', spend: 5, budget: 0, impressions: 10, clicks: 1, reach: 0, leads: 1 }], hs: { ...hs, contacts, won: [], open: [], deals: [] }, from: '2026-11-01', to: '2026-11-30' }).campaigns.find((x) => x.campaign === '(no campaign name)');
  assert.ok(r && r.crmLeads === 12 && r.unqualifiedPct === 100); assert.equal(r.flagUnqualified, false);
});
