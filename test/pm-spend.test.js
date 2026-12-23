for (const k of ['PM_SHEET_WEBHOOK_URL', 'PM_SHEET_WEBHOOK_SECRET', 'GOOGLE_SERVICE_ACCOUNT_JSON']) delete process.env[k]; // these tests never talk to Google
const test = require('node:test');
const assert = require('node:assert');
const store = require('../lib/store');

// in-memory store so the tests never touch ./data
const mem = new Map();
store.get = async (k) => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : null);
store.put = async (k, v) => { mem.set(k, JSON.parse(JSON.stringify(v))); };
const spend = require('../lib/pm-spend');
const sheet = require('../lib/pm-sheet');
const { compute } = require('../lib/pm');
const { today } = require('../lib/tz');

const user = { name: 'Sanjay', email: 'sanjay@riseresearch.com', pm: 'edit' };
const row = (o = {}) => ({ date: '2026-12-10', platform: 'Meta', campaign: 'LEADS_US_TEST', budget: 100, spend: 90.5, impressions: 1000, reach: 800, clicks: 50, leads: 5, ...o });
const reset = () => mem.clear();
const rejects = async (p, re) => { try { await p; } catch (e) { assert.equal(e.status, 400); assert.match(e.message, re); return e; } assert.fail('should have been refused'); };

test('adds a row, reads it back, and every number is computed from it', async () => {
  reset();
  assert.deepEqual(await spend.upsert(user, [row()]), { added: 1, changed: 0, unchanged: 0, sheet: { status: 'off' } });
  const o = await spend.overview();
  assert.equal(o.rows.length, 1); assert.equal(o.rows[0].by, 'Sanjay'); assert.deepEqual(o.campaigns.Meta, ['LEADS_US_TEST']); assert.equal(o.lastDay.Meta, '2026-12-10');
  const loaded = await sheet.load();
  assert.equal(loaded.source, 'entered in the portal');
  const r = compute({ sheetRows: loaded.rows, hs: {}, from: '2026-12-01', to: '2026-12-20' });
  assert.equal(r.cur.spend, 90.5); assert.equal(r.cur.clicks, 50); assert.equal(r.cur.leads, 5);
});

test('wrong values are refused with a clear reason and nothing is saved', async () => {
  reset();
  await rejects(spend.upsert(user, [row({ date: '2026-12-32' })]), /valid date/);
  await rejects(spend.upsert(user, [row({ date: '2026-09-01' })]), /Tracking starts/);
  await rejects(spend.upsert(user, [row({ date: '2999-01-01' })]), /future/);
  await rejects(spend.upsert(user, [row({ spend: '' })]), /amount spent/i);
  await rejects(spend.upsert(user, [row({ spend: -5 })]), /0 or more/);
  await rejects(spend.upsert(user, [row({ spend: 'abc' })]), /number/);
  await rejects(spend.upsert(user, [row({ clicks: 2000, impressions: 1000 })]), /more than impressions/);
  await rejects(spend.upsert(user, [row({ clicks: 1.5 })]), /whole number/);
  await rejects(spend.upsert(user, [row({ campaign: '  ' })]), /campaign/i);
  await rejects(spend.upsert(user, [row({ platform: 'Gogle' })]), /Unknown platform/);
  await rejects(spend.upsert(user, [row({ spend: 9e9 })]), /too large/);
  await rejects(spend.upsert(user, []), /Nothing to save/);
  assert.equal(mem.size, 0);
});

test('all or nothing: one bad row in a batch saves none, and the error names the row', async () => {
  reset();
  const e = await rejects(spend.upsert(user, [row(), row({ date: '2026-12-11' }), row({ date: '2026-12-12', spend: -1 })]), /Row 3/);
  assert.equal(e.errors.length, 1); assert.equal(mem.size, 0);
});

test('the same campaign typed with other capitals keeps the existing spelling, and an edit is logged', async () => {
  reset();
  await spend.upsert(user, [row()]);
  const r = await spend.upsert(user, [row({ campaign: 'leads_us_test', spend: 120 })]);
  assert.deepEqual(r, { added: 0, changed: 1, unchanged: 0, sheet: { status: 'off' } });
  const o = await spend.overview();
  assert.equal(o.rows.length, 1); assert.equal(o.rows[0].campaign, 'LEADS_US_TEST'); assert.equal(o.rows[0].spend, 120);
  const last = o.log[0]; assert.equal(last.action, 'changed'); assert.equal(last.before.spend, 90.5); assert.equal(last.after.spend, 120);
  assert.deepEqual(await spend.upsert(user, [row({ spend: 120 })]), { added: 0, changed: 0, unchanged: 1, sheet: { status: 'off' } }); // saving the same numbers again does nothing
});

test('delete removes the entry and is logged; deleting twice is refused', async () => {
  reset();
  await spend.upsert(user, [row(), row({ date: '2026-12-11' })]);
  await spend.remove(user, { date: '2026-12-10', platform: 'Meta', campaign: 'leads_us_test' });
  const o = await spend.overview(); assert.equal(o.rows.length, 1); assert.equal(o.log[0].action, 'deleted');
  await rejects(spend.remove(user, { date: '2026-12-10', platform: 'Meta', campaign: 'LEADS_US_TEST' }), /not there/);
});

test('the first save keeps the history that was imported from the workbook', async () => {
  reset();
  mem.set('pm-sheet', { updatedAt: '2026-12-01T00:00:00Z', source: 'workbook', tabs: { 'Google Daily Tracker': [['Date', 'Campaign', 'Daily Budget (USD)', 'Amount Spent (USD)', 'Impressions', 'Clicks', 'Leads / Conversions'], ['2026-11-20', 'OLD_ONE', 50, 40, 900, 30, 3]] } });
  assert.equal((await sheet.load()).rows.length, 1); // before any save: the workbook
  await spend.upsert(user, [row()]);
  const rows = (await sheet.load()).rows;
  assert.equal(rows.length, 2); assert.ok(rows.some((r) => r.campaign === 'OLD_ONE' && r.spend === 40 && r.platform === 'Google'));
  assert.ok(rows.some((r) => r.campaign === 'LEADS_US_TEST'));
});

test('today is accepted; reach may be left empty', async () => {
  reset();
  await spend.upsert(user, [row({ date: today(), reach: '' })]);
  assert.equal((await spend.overview()).rows[0].reach, null);
});

test('platform is matched ignoring capitals and spaces ("open ai" = OpenAI)', async () => {
  reset();
  await spend.upsert(user, [row({ platform: 'open ai', campaign: 'LEAD_US_OPENAI_WEB' }), row({ platform: 'GOOGLE', campaign: 'G1' })]);
  assert.deepEqual((await spend.overview()).rows.map((r) => r.platform).sort(), ['Google', 'OpenAI']);
});

test('a failing Google Sheet never stops the portal from saving, and saving again retries', async () => {
  reset();
  process.env.PM_SHEET_WEBHOOK_URL = 'https://script.example/exec'; process.env.PM_SHEET_WEBHOOK_SECRET = 's';
  const real = global.fetch; let up = false;
  global.fetch = async () => { if (!up) throw new Error('offline'); return { text: async () => JSON.stringify({ ok: true, tabs: [] }) }; };
  try {
    const a = await spend.upsert(user, [row()]);
    assert.equal(a.added, 1); assert.equal(a.sheet.status, 'error'); assert.equal((await spend.overview()).rows.length, 1); // saved here anyway
    const b = await spend.upsert(user, [row()]); // same numbers again: nothing changes here, the sheet is tried again
    assert.equal(b.unchanged, 1); assert.equal(b.sheet.status, 'error');
    up = true;
    const c = await spend.upsert(user, [row()]); assert.equal(c.sheet.status, 'error'); assert.match(c.sheet.message, /no "Meta" tab/); // tab missing is said out loud
    const d = await spend.remove(user, row()); assert.equal(d.ok, true); assert.ok(d.sheet.status); // delete still works
  } finally { global.fetch = real; delete process.env.PM_SHEET_WEBHOOK_URL; delete process.env.PM_SHEET_WEBHOOK_SECRET; }
});

test('the entry screen filters by platform, campaign, who entered it, dates and search text', async () => {
  reset();
  const other = { name: 'Arth', email: 'arth@riseresearch.com', pm: 'edit' };
  await spend.upsert(user, [row({ date: '2026-12-10', campaign: 'LEADS_US_A' }), row({ date: '2026-12-11', campaign: 'LEADS_UK_B' }), row({ date: '2026-12-11', platform: 'Google', campaign: 'Search Brand' })]);
  await spend.upsert(other, [row({ date: '2026-12-12', campaign: 'LEADS_US_A', spend: 10 })]);
  const n = async (f, a, b) => (await spend.overview(a, b, f)).total;
  assert.equal(await n({}), 4);
  assert.equal(await n({ platform: 'Google' }), 1);
  assert.equal(await n({ campaign: 'leads_us_a' }), 2); // capitals do not matter
  assert.equal(await n({ by: 'Arth' }), 1);
  assert.equal(await n({ q: 'brand' }), 1);
  assert.equal(await n({ q: 'arth' }), 1); // search also looks at who entered it
  assert.equal(await n({ q: '2026-12-11' }), 2);
  assert.equal(await n({ platform: 'Meta' }, '2026-12-11', '2026-12-12'), 2);
  assert.equal(await n({ platform: 'Meta', campaign: 'LEADS_UK_B', by: 'Sanjay' }), 1);
  assert.equal(await n({ platform: 'TikTok' }), 0);
  const o = await spend.overview(null, null, {}); assert.deepEqual(o.people, ['Arth', 'Sanjay']);
});
