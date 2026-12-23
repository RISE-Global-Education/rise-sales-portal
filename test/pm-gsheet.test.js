const test = require('node:test'), assert = require('node:assert');
const g = require('../lib/pm-gsheet');
const ser = (iso) => g.isoToSerial(iso);
const grid = () => [
  ['Meta Daily Tracker'], ['TOTALS', '', 0],
  ['Date', 'Campaign', 'Daily Budget', 'Amount Spent', 'Impressions', 'Reach', 'Link Clicks', 'Leads', 'CPL (auto)', 'Qualified Leads'],
  [ser('2026-12-15'), '', '', '', '', '', '', '', '=D/H', ''],
  [ser('2026-12-16'), 'Alpha', 10, 5, 100, 80, 3, 1, '=D/H', 1],
  [ser('2026-12-17'), '', '', '', '', '', '', '', '=D/H', ''],
];
const e = (o) => ({ date: '2026-12-16', platform: 'Meta', campaign: 'Alpha', budget: 12, spend: 7, impressions: 200, reach: 150, clicks: 4, leads: 2, ...o });

test('dates round trip', () => { assert.equal(g.serialToIso(ser('2026-12-16')), '2026-12-16'); });
test('same campaign same day updates that row', () => {
  const p = g.planUpsert(grid(), e());
  assert.equal(p.kind, 'update'); assert.equal(p.row, 4);
  assert.deepEqual(Object.keys(p.cells).map(Number).sort(), [1, 2, 3, 4, 5, 6, 7]); // never the auto or hand-filled columns
});
test('empty day row is filled', () => {
  const p = g.planUpsert(grid(), e({ date: '2026-12-17', campaign: 'Beta' }));
  assert.equal(p.kind, 'fill'); assert.equal(p.row, 5);
});
test('second campaign on a filled day inserts under that day', () => {
  const p = g.planUpsert(grid(), e({ campaign: 'Beta' }));
  assert.equal(p.kind, 'insert'); assert.equal(p.after, 4);
});
test('delete clears only managed cells', () => {
  const p = g.planClear(grid(), e());
  assert.equal(p.kind, 'clear'); assert.equal(p.row, 4); assert.ok(!(8 in p.cells) && !(9 in p.cells) && !(0 in p.cells));
  assert.equal(g.planClear(grid(), e({ campaign: 'Nope' })).kind, 'none');
});
test('off without a key: nothing is called', async () => {
  delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  assert.deepEqual(await g.mirror(async () => { throw new Error('should not run'); }), { status: 'off' });
});
test('a Google failure is reported, not thrown', async () => {
  const { generateKeyPairSync } = require('crypto'), k = generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: 'a@b.iam', private_key: k.privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  const real = global.fetch; let calls = [];
  global.fetch = async (url, o) => { calls.push([url, o && o.method]); if (String(url).includes('oauth2')) return { ok: true, json: async () => ({ access_token: 't', expires_in: 3600 }) }; return { ok: false, status: 403, json: async () => ({ error: { message: 'denied' } }) }; };
  try { const r = await g.mirror(() => g.syncRows([e()])); assert.equal(r.status, 'error'); assert.match(r.message, /no access/); assert.ok(calls.length >= 2); }
  finally { global.fetch = real; delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON; }
});
test('sync writes the update through the API', async () => {
  const { generateKeyPairSync } = require('crypto'), k = generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: 'a@b.iam', private_key: k.privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  const real = global.fetch, writes = [];
  global.fetch = async (url, o) => {
    url = String(url);
    if (url.includes('oauth2')) return { ok: true, json: async () => ({ access_token: 't', expires_in: 3600 }) };
    if (url.includes('fields=sheets')) return { ok: true, json: async () => ({ sheets: [{ properties: { sheetId: 1, title: 'Meta Daily Tracker' } }] }) };
    if (url.includes('/values/')) return { ok: true, json: async () => ({ values: grid() }) };
    writes.push(JSON.parse(o.body)); return { ok: true, json: async () => ({}) };
  };
  try { const r = await g.mirror(() => g.syncRows([e()])); assert.equal(r.status, 'ok'); assert.equal(writes.length, 1); assert.ok(writes[0].data.some((d) => d.range.endsWith('D5') && d.values[0][0] === 7)); }
  finally { global.fetch = real; delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON; }
});
test('web app route: reads, writes and inserts through the Apps Script link', async () => {
  process.env.PM_SHEET_WEBHOOK_URL = 'https://script.example/exec'; process.env.PM_SHEET_WEBHOOK_SECRET = 's3';
  const real = global.fetch, seen = [];
  global.fetch = async (url, o) => {
    const b = JSON.parse(o.body); seen.push(b);
    if (b.action === 'tabs') return { text: async () => JSON.stringify({ ok: true, tabs: [{ sheetId: 1, title: 'Meta Daily Tracker' }] }) };
    if (b.action === 'read') return { text: async () => JSON.stringify({ ok: true, values: grid().map((r, i) => (i >= 3 ? [g.serialToIso(r[0]), ...r.slice(1)] : r)) }) };
    return { text: async () => JSON.stringify({ ok: true }) };
  };
  try {
    assert.ok(g.enabled());
    let r = await g.mirror(() => g.syncRows([e()])); assert.equal(r.status, 'ok');
    assert.ok(seen.every((x) => x.secret === 's3'));
    const put = seen.find((x) => x.action === 'put'); assert.equal(put.row, 4); assert.equal(put.cells[3], 7);
    seen.length = 0; r = await g.mirror(() => g.syncRows([e({ campaign: 'Beta' })])); assert.equal(r.status, 'ok');
    assert.ok(seen.some((x) => x.action === 'insert' && x.after === 4));
    const dateWrite = seen.filter((x) => x.action === 'put').pop(); assert.equal(dateWrite.row, 5); assert.equal(g.serialToIso(dateWrite.cells[0]), '2026-12-16');
  } finally { global.fetch = real; delete process.env.PM_SHEET_WEBHOOK_URL; delete process.env.PM_SHEET_WEBHOOK_SECRET; }
});

test('a campaign typed as a formula stays text', () => {
  const p = g.planUpsert(grid(), e({ campaign: '=HYPERLINK("x")', date: '2026-12-17' }));
  assert.equal(p.cells[1], "'=HYPERLINK(\"x\")");
});
test('a day before the first day of the tab is refused, not appended at the bottom', () => {
  assert.match(g.planUpsert(grid(), e({ date: '2026-12-01' })).error, /before the first day/);
});
test('a day after the last day inserts under the last day', () => {
  const p = g.planUpsert(grid(), e({ date: '2026-12-20', campaign: 'New' }));
  assert.equal(p.kind, 'insert'); assert.equal(p.after, 5);
});
test('a platform with no tab is reported, never "updated"', async () => {
  process.env.PM_SHEET_WEBHOOK_URL = 'https://script.example/exec'; process.env.PM_SHEET_WEBHOOK_SECRET = 's3';
  const real = global.fetch;
  global.fetch = async (u, o) => ({ text: async () => JSON.stringify({ ok: true, tabs: [{ sheetId: 1, title: 'Meta Daily Tracker' }] }) });
  try { const r = await g.mirror(() => g.syncRows([e({ platform: 'TikTok' })])); assert.equal(r.status, 'error'); assert.match(r.message, /no "TikTok" tab/); }
  finally { global.fetch = real; delete process.env.PM_SHEET_WEBHOOK_URL; delete process.env.PM_SHEET_WEBHOOK_SECRET; }
});
test('web app writes carry a check of the row date; a refused check is reported', async () => {
  process.env.PM_SHEET_WEBHOOK_URL = 'https://script.example/exec'; process.env.PM_SHEET_WEBHOOK_SECRET = 's3';
  const real = global.fetch, seen = [];
  global.fetch = async (u, o) => {
    const b = JSON.parse(o.body); seen.push(b);
    if (b.action === 'tabs') return { text: async () => JSON.stringify({ ok: true, tabs: [{ sheetId: 1, title: 'Meta Daily Tracker' }] }) };
    if (b.action === 'read') return { text: async () => JSON.stringify({ ok: true, values: grid().map((r, i) => (i >= 3 ? [g.serialToIso(r[0]), ...r.slice(1)] : r)) }) };
    return { text: async () => JSON.stringify({ ok: false, error: 'the sheet changed while saving, please save again' }) };
  };
  try { const r = await g.mirror(() => g.syncRows([e()])); assert.equal(r.status, 'error'); assert.match(r.message, /changed while saving/); assert.deepEqual(seen.find((x) => x.action === 'put').check, { col: 0, value: '2026-12-16' }); }
  finally { global.fetch = real; delete process.env.PM_SHEET_WEBHOOK_URL; delete process.env.PM_SHEET_WEBHOOK_SECRET; }
});
test('several rows of one save read each tab once and see each other', async () => {
  process.env.PM_SHEET_WEBHOOK_URL = 'https://script.example/exec'; process.env.PM_SHEET_WEBHOOK_SECRET = 's3';
  const real = global.fetch, seen = [];
  global.fetch = async (u, o) => {
    const b = JSON.parse(o.body); seen.push(b);
    if (b.action === 'tabs') return { text: async () => JSON.stringify({ ok: true, tabs: [{ sheetId: 1, title: 'Meta Daily Tracker' }] }) };
    if (b.action === 'read') return { text: async () => JSON.stringify({ ok: true, values: grid().map((r, i) => (i >= 3 ? [g.serialToIso(r[0]), ...r.slice(1)] : r)) }) };
    return { text: async () => JSON.stringify({ ok: true }) };
  };
  try {
    // 2 rows for the empty 15 Dec: the first fills the empty row, the second must NOT fill it again (it is a different campaign, so it inserts)
    const r = await g.mirror(() => g.syncRows([e({ date: '2026-12-15', campaign: 'A' }), e({ date: '2026-12-15', campaign: 'B' })]));
    assert.equal(r.status, 'ok'); assert.equal(seen.filter((x) => x.action === 'read').length, 1); // one read for both rows
    assert.ok(seen.some((x) => x.action === 'insert'));
    // and the same campaign twice in one save updates one row instead of making two
    seen.length = 0; await g.mirror(() => g.syncRows([e({ date: '2026-12-15', campaign: 'C' }), e({ date: '2026-12-15', campaign: 'C', spend: 9 })]));
    assert.ok(!seen.some((x) => x.action === 'insert')); assert.equal(seen.filter((x) => x.action === 'read').length, 1);
  } finally { global.fetch = real; delete process.env.PM_SHEET_WEBHOOK_URL; delete process.env.PM_SHEET_WEBHOOK_SECRET; }
});
