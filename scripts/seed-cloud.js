// One-time: copy the Excel tracker history (already imported into ./data/pm-sheet.json) into the portal's cloud storage
// (Vercel Blob key 'pm-spend'), so the Performance Marketing tab works from the cloud and the Excel is no longer needed.
//
//   node scripts/seed-cloud.js            dry run: shows what would be written, writes nothing
//   node scripts/seed-cloud.js --write    writes it
//
// Needs BLOB_READ_WRITE_TOKEN of the portal's Vercel Blob store in the environment (Vercel project -> Storage -> the store ->
// .env.local tab, or `vercel env pull`). It REFUSES to run if 'pm-spend' already exists in the cloud, so it can never
// overwrite what Sanjay has entered. It only adds one new file; nothing else in the store is read or changed.
const fs = require('fs');
const path = require('path');
const { normalizeTabs } = require('../lib/pm-sheet');

(async () => {
  const write = process.argv.includes('--write'), token = process.env.BLOB_READ_WRITE_TOKEN;
  const local = path.join(__dirname, '..', 'data', 'pm-sheet.json');
  if (!fs.existsSync(local)) { console.error('No ./data/pm-sheet.json. Run first: python scripts/import-tracker.py "<path to the Excel>"'); process.exit(1); }
  const raw = JSON.parse(fs.readFileSync(local, 'utf8')), rows = normalizeTabs(raw.tabs).map((r) => ({ date: r.date, platform: r.platform, campaign: r.campaign, budget: r.budget, spend: r.spend, impressions: r.impressions, reach: r.reach, clicks: r.clicks, leads: r.leads, by: 'Excel import', at: raw.updatedAt }));
  const sum = (p, k) => Math.round(rows.filter((r) => r.platform === p).reduce((a, r) => a + r[k], 0) * 100) / 100;
  console.log(`Rows: ${rows.length}  (${rows[0].date} to ${rows[rows.length - 1].date}, imported ${raw.updatedAt})`);
  for (const p of [...new Set(rows.map((r) => r.platform))]) console.log(`  ${p}: ${rows.filter((r) => r.platform === p).length} rows, spend $${sum(p, 'spend')}, clicks ${sum(p, 'clicks')}, leads ${sum(p, 'leads')}`);
  if (!token) { console.log('\nNo BLOB_READ_WRITE_TOKEN in the environment, so nothing can be written. (Dry run only.)'); return; }
  const { list, put } = require('@vercel/blob');
  const existing = (await list({ prefix: 'pm-spend', token })).blobs.filter((b) => b.pathname === 'pm-spend.json');
  if (existing.length) { console.error('\nSTOP: pm-spend.json already exists in the cloud. Not touching it.'); process.exit(1); }
  if (!write) { console.log('\nDry run OK: pm-spend.json does not exist in the cloud yet. Run again with --write to save it.'); return; }
  const at = new Date().toISOString();
  await put('pm-spend.json', JSON.stringify({ updatedAt: at, rows, log: [{ at, by: 'Excel import', action: 'imported', before: null, after: { date: rows[0].date, platform: 'all', campaign: `${rows.length} rows from the Excel tracker`, spend: Math.round(rows.reduce((a, r) => a + r.spend, 0) * 100) / 100 } }] }), { access: 'private', addRandomSuffix: false, allowOverwrite: false, contentType: 'application/json', token });
  console.log(`\nSaved pm-spend.json (${rows.length} rows) to the cloud store.`);
})().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
