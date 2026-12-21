const test = require('node:test');
const assert = require('node:assert');
const store = require('../lib/store');

const mem = new Map(); // in-memory store: the tests never touch ./data
store.get = async (k) => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : null);
store.put = async (k, v) => { mem.set(k, JSON.parse(JSON.stringify(v))); };
const changes = require('../lib/pm-changes');
const { compute } = require('../lib/pm');

const user = { name: 'Sanjay', email: 'sanjay@riseresearch.com', pm: 'edit' };
const seedSpend = () => mem.set('pm-spend', { updatedAt: '2026-12-01T00:00:00Z', rows: [{ date: '2026-11-01', platform: 'Meta', campaign: 'LEADS_US_A', spend: 1, budget: 0, impressions: 0, clicks: 0, leads: 0 }, { date: '2026-11-01', platform: 'Google', campaign: 'G_SEARCH', spend: 1, budget: 0, impressions: 0, clicks: 0, leads: 0 }] });
const entry = (o = {}) => ({ date: '2026-12-10', platform: 'Meta', campaign: 'LEADS_US_A', type: 'Budget', what: 'Raised daily budget from $100 to $150', reason: 'Cheap leads, test if volume holds', by: 'Sanjay', ...o });
const reset = () => { mem.clear(); seedSpend(); };
const rejects = async (p, re) => { try { await p; } catch (e) { assert.equal(e.status, 400); assert.match(e.message, re); return; } assert.fail('should have been refused'); };

test('records a change with every field and lists it newest first', async () => {
  reset();
  const { entry: e } = await changes.save(user, entry());
  assert.equal(e.createdBy, 'Sanjay'); assert.equal(e.voided, null); assert.deepEqual(e.history, []);
  await changes.save(user, entry({ date: '2026-12-12', type: 'Pause/Resume', what: 'Paused', reason: 'Low quality' }));
  const l = await changes.list();
  assert.deepEqual(l.entries.map((x) => x.date), ['2026-12-12', '2026-12-10']);
  assert.ok(l.types.includes('Landing Page'));
});

test('wrong entries are refused with a reason', async () => {
  reset();
  await rejects(changes.save(user, entry({ date: '2999-01-01' })), /future/);
  await rejects(changes.save(user, entry({ date: '2026-09-01' })), /Tracking starts/);
  await rejects(changes.save(user, entry({ type: 'Magic' })), /change type/);
  await rejects(changes.save(user, entry({ platform: 'Gogle' })), /Unknown platform/);
  await rejects(changes.save(user, entry({ campaign: 'NOT_A_CAMPAIGN' })), /not a Meta campaign/);
  await rejects(changes.save(user, entry({ reason: '  ' })), /Reason/);
  await rejects(changes.save(user, entry({ what: '' })), /What changed/);
  await rejects(changes.save(user, entry({ by: '' })), /Changed by/);
  assert.equal((await changes.list()).entries.length, 0);
});

test('a whole-platform change uses "All campaigns"; campaign spelling is matched to the spend data', async () => {
  reset();
  assert.equal((await changes.save(user, entry({ campaign: 'all CAMPAIGNS' }))).entry.campaign, 'All campaigns');
  assert.equal((await changes.save(user, entry({ campaign: 'leads_us_a' }))).entry.campaign, 'LEADS_US_A');
});

test('an edit keeps the old version in the history; saving the same thing again changes nothing', async () => {
  reset();
  const { entry: e } = await changes.save(user, entry());
  const r = await changes.save({ name: 'Arth' }, { ...entry({ what: 'Raised budget to $200' }), id: e.id });
  assert.equal(r.entry.what, 'Raised budget to $200'); assert.equal(r.entry.history.length, 1);
  assert.equal(r.entry.history[0].by, 'Arth'); assert.equal(r.entry.history[0].before.what, 'Raised daily budget from $100 to $150');
  assert.equal((await changes.save(user, { ...entry({ what: 'Raised budget to $200' }), id: e.id })).unchanged, true);
});

test('nothing is deleted: an entry is voided with a reason, stays in the list, and cannot be edited', async () => {
  reset();
  const { entry: e } = await changes.save(user, entry());
  await rejects(changes.voidEntry(user, e.id, ' '), /reason/i);
  const v = (await changes.voidEntry(user, e.id, 'Entered on the wrong campaign')).entry;
  assert.equal(v.voided.reason, 'Entered on the wrong campaign'); assert.equal(v.voided.by, 'Sanjay');
  assert.equal((await changes.list()).entries.length, 1);
  await rejects(changes.save(user, { ...entry({ what: 'x' }), id: e.id }), /void/);
  await rejects(changes.voidEntry(user, e.id, 'again'), /already void/);
});

// 7 days before vs after
const rows = (cfgRows) => cfgRows.map(([date, spend, leads, platform = 'Meta', campaign = 'LEADS_US_A']) => ({ date, platform, campaign, spend, leads, budget: 0, impressions: 0, clicks: 0, reach: null }));
const day = (n) => new Date(Date.parse('2026-12-10T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

test('compares the 7 days before with the 7 days after, per day, and leaves the change day out', () => {
  const sheetRows = rows([...[-7, -6, -5, -4, -3, -2, -1].map((n) => [day(n), 100, 10]), [day(0), 999, 99], ...[1, 2, 3, 4, 5, 6, 7].map((n) => [day(n), 50, 10])]);
  const c = { id: 'c1', date: day(0), platform: 'Meta', campaign: 'LEADS_US_A', type: 'Budget', what: 'x', voided: null };
  const r = compute({ sheetRows, hs: {}, from: day(-30), to: day(10), changes: [c] }).changeImpact[0];
  assert.equal(r.before.spendPerDay, 100); assert.equal(r.after.spendPerDay, 50); assert.equal(r.change.spendPerDay, -50);
  assert.equal(r.before.leadsPerDay, 10); assert.equal(r.change.leadsPerDay, 0);
  assert.equal(r.afterComplete, true); assert.equal(r.afterDaysAvailable, 7); assert.equal(r.before.days, 7);
});

test('a half-filled after window is flagged and still compared per day; no data on a side gives no comparison, never -100%', () => {
  const sheetRows = rows([...[-7, -6, -5, -4, -3, -2, -1].map((n) => [day(n), 100, 10]), ...[1, 2, 3].map((n) => [day(n), 60, 12])]);
  const c = { id: 'c1', date: day(0), platform: 'Meta', campaign: 'LEADS_US_A', type: 'Budget', what: 'x', voided: null };
  const r = compute({ sheetRows, hs: {}, from: day(-30), to: day(10), changes: [c] }).changeImpact[0];
  assert.equal(r.afterComplete, false); assert.equal(r.afterDaysAvailable, 3); assert.equal(r.after.spendPerDay, 60); assert.equal(r.change.spendPerDay, -40);
  const none = compute({ sheetRows: rows([[day(-3), 100, 10]]), hs: {}, from: day(-30), to: day(10), changes: [{ ...c, date: day(0) }] }).changeImpact[0];
  assert.equal(none.after.spendPerDay, null); assert.equal(none.change.spendPerDay, null);
});

test('a campaign change looks only at that campaign; "All campaigns" looks at the whole platform', () => {
  const sheetRows = rows([[day(-1), 100, 10], [day(-1), 40, 4, 'Meta', 'OTHER'], [day(1), 100, 10], [day(1), 40, 4, 'Meta', 'OTHER']]);
  const base = { id: 'c', date: day(0), platform: 'Meta', type: 'Budget', what: 'x', voided: null };
  const one = compute({ sheetRows, hs: {}, from: day(-30), to: day(10), changes: [{ ...base, campaign: 'LEADS_US_A' }] }).changeImpact[0];
  const all = compute({ sheetRows, hs: {}, from: day(-30), to: day(10), changes: [{ ...base, campaign: 'All campaigns' }] }).changeImpact[0];
  assert.equal(one.before.spend, 100); assert.equal(all.before.spend, 140);
});

test('markers: only real (not void) changes inside the chart window, and only for the platform on screen', () => {
  const sheetRows = rows([[day(-1), 100, 10], [day(5), 100, 10]]); // the charts stop at the tracker's last day
  const mk = (id, o = {}) => ({ id, date: day(0), platform: 'Meta', campaign: 'LEADS_US_A', type: 'Budget', what: 'x', voided: null, ...o });
  const changes = [mk('a'), mk('b', { voided: { by: 'x', at: 'y', reason: 'z' } }), mk('c', { platform: 'Google' }), mk('d', { date: day(-90) })];
  const all = compute({ sheetRows, hs: {}, from: day(-30), to: day(10), changes, gran: 'day' });
  assert.deepEqual(all.changeMarkers.map((m) => m.id).sort(), ['a', 'c']);
  const meta = compute({ sheetRows, hs: {}, from: day(-30), to: day(10), changes, platform: 'Meta', gran: 'day' });
  assert.deepEqual(meta.changeMarkers.map((m) => m.id), ['a']);
  assert.equal(all.changeImpact.length, 3); // void excluded from the comparison
});
