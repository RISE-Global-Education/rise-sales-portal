// Sheet -> portal check: what is added, updated, left alone and flagged. Run: npm test
for (const k of ['PM_SHEET_WEBHOOK_URL', 'PM_SHEET_WEBHOOK_SECRET', 'GOOGLE_SERVICE_ACCOUNT_JSON']) delete process.env[k];
const test = require('node:test');
const assert = require('node:assert/strict');
const store = require('../lib/store');
const mem = new Map();
store.get = async (k) => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : null);
store.put = async (k, v) => { mem.set(k, JSON.parse(JSON.stringify(v))); };
const spend = require('../lib/pm-spend');
const gsheet = require('../lib/pm-gsheet');
const sync = require('../lib/pm-sheetsync');

const user = { name: 'Sanjay', email: 's@x.com', pm: 'edit' };
const P = (o = {}) => ({ date: '2026-12-10', platform: 'Meta', campaign: 'A', budget: 10, spend: 5, impressions: 100, reach: 80, clicks: 4, leads: 1, ...o });
const S = (o = {}) => ({ ...P(), row: 10, ...o });
const tab = (entries, platform = 'Meta', fields = ['budget', 'spend', 'impressions', 'reach', 'clicks', 'leads']) => ({ tab: platform + ' Daily Tracker', platform, entries, fields, skipped: 0 });
const key = (r) => spend.rowKey(r);
const plan = (tabs, portal, base) => sync.plan({ tabs, portal, base });
const types = (p) => p.items.map((i) => i.type).sort();

test('a row only in the Sheet is added; the same row in both places is left alone', () => {
  const p = plan([tab([S(), S({ campaign: 'New', row: 11 })])], [P()]);
  assert.deepEqual(types(p), ['add']); assert.equal(p.items[0].campaign, 'New'); assert.equal(p.importable, 1);
});
test('capitals and spaces in the campaign name do not make a different row', () => {
  assert.equal(plan([tab([S({ campaign: ' a ' })])], [P()]).items.length, 0);
});
test('Sheet changed, portal still as last synced -> update; portal changed -> nothing to import; both -> conflict', () => {
  const base = { [key(P())]: { budget: 10, spend: 5, impressions: 100, reach: 80, clicks: 4, leads: 1 } };
  let p = plan([tab([S({ spend: 9 })])], [P()], base); assert.deepEqual(types(p), ['update']); assert.deepEqual(p.items[0].fields.spend, { sheet: 9, portal: 5 });
  p = plan([tab([S()])], [P({ spend: 7 })], base); assert.deepEqual(types(p), ['portal-ahead']); assert.equal(p.importable, 0);
  p = plan([tab([S({ spend: 9 })])], [P({ spend: 7 })], base); assert.deepEqual(types(p), ['conflict']); assert.equal(p.importable, 0);
});
test('different and never compared before is a conflict, never an overwrite', () => {
  const p = plan([tab([S({ spend: 9 })])], [P()], {}); assert.deepEqual(types(p), ['conflict']); assert.equal(p.importable, 0);
});
test('removed on one side is only shown, never deleted; a row the portal deleted is not brought back', () => {
  const base = { [key(P())]: { budget: 10, spend: 5, impressions: 100, reach: 80, clicks: 4, leads: 1 }, [key(P({ campaign: 'Gone' }))]: { budget: 1, spend: 1, impressions: 0, reach: null, clicks: 0, leads: 0 } };
  const p = plan([tab([S({ campaign: 'Gone', row: 12 })])], [P()], base); // 'A' vanished from the Sheet, 'Gone' was deleted in the portal
  assert.deepEqual(types(p), ['portal-deleted', 'sheet-deleted']); assert.equal(p.importable, 0);
});
test('text in a number cell and a campaign twice on one day are refused', () => {
  assert.deepEqual(types(plan([tab([S({ spend: 'abc' })])], [], {})), ['invalid']);
  assert.deepEqual(types(plan([tab([S(), S({ row: 11 })])], [], {})), ['duplicate']);
});
test('a platform without a Reach column ignores reach, and blank numbers count as 0', () => {
  const g = tab([S({ platform: 'Google', campaign: 'G', reach: undefined, budget: null, clicks: null, leads: null, impressions: null })], 'Google', ['budget', 'spend', 'impressions', 'clicks', 'leads']);
  const p = plan([g], [P({ platform: 'Google', campaign: 'G', budget: 0, impressions: 0, reach: null, clicks: 0, leads: 0 })], {});
  assert.equal(p.items.length, 0);
});

const withSheet = async (tabs, fn) => { const e = gsheet.enabled, r = gsheet.readSheet; gsheet.enabled = () => true; gsheet.readSheet = async () => tabs; try { return await fn(); } finally { gsheet.enabled = e; gsheet.readSheet = r; } };
test('looking changes nothing; importing adds and updates, flags the rest, and is not written back to the Sheet', async () => {
  mem.clear();
  await spend.upsert(user, [P(), P({ campaign: 'B', date: '2026-12-11' })]);
  const tabs = [tab([S(), S({ campaign: 'B', date: '2026-12-11', spend: 8, row: 11 }), S({ campaign: 'C', date: '2026-12-12', row: 12 }), S({ campaign: 'Bad', date: '2026-12-13', spend: 5, clicks: 9, impressions: 3, row: 13 })])];
  // first look: B differs and was never compared -> conflict; C is new; Bad is refused by the portal's own checks
  const before = JSON.stringify(mem.get('pm-spend').rows);
  const look = await withSheet(tabs, () => sync.run({ apply: false }));
  assert.equal(look.counts.add, 2); assert.equal(look.counts.conflict, 1); assert.equal(JSON.stringify(mem.get('pm-spend').rows), before); assert.equal(mem.get(sync.KEY), undefined);
  const done = await withSheet(tabs, () => sync.run({ apply: true, user }));
  assert.equal(done.applied, true); assert.equal(done.done.added, 1); // C only
  assert.ok(done.items.some((i) => i.type === 'invalid' && /Clicks cannot be more than impressions/.test(i.note)));
  assert.ok(done.items.some((i) => i.type === 'conflict' && i.campaign === 'B'));
  const rows = mem.get('pm-spend').rows; assert.equal(rows.find((r) => r.campaign === 'C').by, 'Google Sheet sync'); assert.equal(rows.find((r) => r.campaign === 'B').spend, 5); // conflict untouched
  // now Sanjay changes A in the Sheet only: that is a clean update
  const tabs2 = [tab([S({ spend: 6 }), S({ campaign: 'B', date: '2026-12-11', spend: 8, row: 11 }), S({ campaign: 'C', date: '2026-12-12', row: 12 })])];
  const done2 = await withSheet(tabs2, () => sync.run({ apply: true, user }));
  assert.equal(done2.done.changed, 1); assert.equal(mem.get('pm-spend').rows.find((r) => r.campaign === 'A').spend, 6);
  assert.ok(mem.get('pm-spend').log.some((l) => l.by === 'Google Sheet sync' && l.action === 'changed'));
});
test('with no Sheet link it says so and does nothing', async () => {
  const r = await sync.run({ apply: true, user }); assert.equal(r.status, 'off');
});

test('a blank Reach in the Sheet and a 0 in the portal are the same, not a conflict', () => {
  assert.equal(plan([tab([S({ reach: null })])], [P({ reach: 0 })], {}).items.length, 0);
  assert.equal(plan([tab([S({ reach: null })])], [P({ reach: null })], {}).items.length, 0);
});
