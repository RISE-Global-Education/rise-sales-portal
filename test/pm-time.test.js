const test = require('node:test');
const assert = require('node:assert');
const { timeBands, local, geoOf, zoneOf, sourceOf, bandLabel } = require('../lib/pm-time');

// all moments are built from UTC so the expectations are plain
const utc = (d, h, m = 0) => Date.parse(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);

test('each lead is placed in its own country time, day and two-hour band', () => {
  assert.deepEqual(local(utc('2026-12-14', 7, 30), 'Asia/Kolkata'), { d: 0, h: 13 }); // Monday 1 PM IST
  assert.deepEqual(local(utc('2026-12-14', 18), 'America/New_York'), { d: 0, h: 13 }); // Monday 1 PM Eastern (UTC-5 in December)
  assert.deepEqual(local(utc('2026-12-14', 22), 'Asia/Dubai'), { d: 1, h: 2 }); // rolls over to Tuesday 2 AM
  assert.deepEqual(local(utc('2026-12-20', 19, 0), 'Asia/Kolkata'), { d: 0, h: 0 }); // Sunday 19:00 UTC = Monday 00:30 IST
  assert.equal(bandLabel(12), '12 PM – 2 PM'); assert.equal(bandLabel(22), '10 PM – 12 AM'); assert.equal(bandLabel(0), '12 AM – 2 AM');
  assert.equal(geoOf('India'), 'India'); assert.equal(geoOf('United States'), 'USA'); assert.equal(geoOf('Singapore'), 'ROW'); assert.equal(geoOf('Unknown'), 'ROW');
  assert.equal(zoneOf("CôTe D'Ivoire"), 'Africa/Abidjan'); assert.equal(zoneOf('Atlantis'), 'UTC');
});

test('sources: paid platforms from HubSpot, partner channels from the partner field', () => {
  assert.equal(sourceOf({ src: 'PAID_SOCIAL' }), 'Meta'); assert.equal(sourceOf({ src: 'PAID_SEARCH' }), 'Google');
  assert.equal(sourceOf({ src: 'REFERRALS', partner: 'HOSA chapter' }), 'HOSA'); assert.equal(sourceOf({ src: 'DIRECT_TRAFFIC', partner: '' }), 'Organic / other');
});

const lead = (id, t, o = {}) => ({ id, d: new Date(t).toISOString().slice(0, 10), t, country: 'India', src: 'PAID_SOCIAL', st: 'NEW', partner: '', ...o });
const mon1pm = utc('2026-12-14', 7, 30); // Monday 13:00 IST

test('leads, qualified, applications, enrollments and cost per qualified lead per band', () => {
  const contacts = [lead('a', mon1pm, { st: 'OPEN_DEAL' }), lead('b', mon1pm + 60000), lead('c', mon1pm + 120000, { st: 'CLOSED_WON' }), lead('d', mon1pm, { country: 'United States' }), lead('e', utc('2026-12-15', 9), { src: 'DIRECT_TRAFFIC' })];
  const deals = [{ id: 'd1', cid: 'a', stage: 'x', reached: { app: '2026-12-16' } }, { id: 'd2', cid: 'c', stage: '4028500709', reached: { app: '2026-12-16', won: '2026-12-20' } }];
  const rows = [{ date: '2026-12-14', platform: 'Meta', campaign: 'x', spend: 90 }]; // 4 Meta leads that day (a, b, c and the US one d) -> $22.5 each
  const o = timeBands({ contacts, deals, sheetRows: rows, from: '2026-12-01', to: '2026-12-31', geo: 'India', minLeads: 1 });
  const cell = o.cells.find((c) => c.day === 'Mon' && c.band === 12);
  assert.equal(cell.leads, 3); assert.equal(cell.qualified, 2); assert.equal(cell.apps, 2); assert.equal(cell.enrol, 1);
  assert.equal(cell.cpl, 22.5); assert.equal(cell.cpql, 33.75); // 3 x 22.5 = 67.5 over 2 qualified
  assert.equal(o.total.leads, 4); // the Tuesday organic lead is in India too
  assert.equal(timeBands({ contacts, deals, sheetRows: rows, from: '2026-12-01', to: '2026-12-31', geo: 'USA', minLeads: 1 }).total.leads, 1);
  // source and date filters
  assert.equal(timeBands({ contacts, deals, sheetRows: rows, from: '2026-12-01', to: '2026-12-31', geo: 'India', source: 'Meta', minLeads: 1 }).total.leads, 3);
  assert.equal(timeBands({ contacts, deals, sheetRows: rows, from: '2026-12-15', to: '2026-12-31', geo: 'India', minLeads: 1 }).total.leads, 1);
});

test('a band with few leads is never ranked, and a small lucky band cannot beat a big good one', () => {
  const contacts = [];
  for (let i = 0; i < 100; i++) contacts.push(lead('big' + i, mon1pm + i, { st: i < 40 ? 'OPEN_DEAL' : 'NEW' })); // Monday 1 PM: 100 leads, 40% qualified
  for (let i = 0; i < 3; i++) contacts.push(lead('tiny' + i, utc('2026-12-16', 7, 30) + i, { st: 'OPEN_DEAL' })); // Wednesday 1 PM: 3 leads, all qualified
  for (let i = 0; i < 60; i++) contacts.push(lead('mid' + i, utc('2026-12-17', 7, 30) + i, { st: i < 30 ? 'OPEN_DEAL' : 'NEW' })); // Thursday: 60 leads, 50%
  const o = timeBands({ contacts, from: '2026-12-01', to: '2026-12-31', geo: 'India', minLeads: 20 });
  const names = o.rankings.qualified.map((c) => c.label);
  assert.ok(!names.some((n) => n.startsWith('Wed')), 'the 3-lead band is not ranked');
  assert.equal(names[0], 'Thu, 12 PM – 2 PM'); // 50% on 60 leads beats 40% on 100
  assert.equal(o.rankings.leads[0].label, 'Mon, 12 PM – 2 PM');
  assert.equal(o.highlights.qualifiedVolume.label, 'Mon, 12 PM – 2 PM'); // 40 qualified vs 30
  assert.equal(o.eligible, 2);
  const tiny = o.cells.find((c) => c.day === 'Wed' && c.band === 12); assert.equal(tiny.low, true); assert.equal(tiny.qualRate, 1); // still shown in the grid, flagged low volume
});

test('contacts saved before timestamps existed ask for a refresh instead of showing zeros', () => {
  const o = timeBands({ contacts: [{ id: 'x', d: '2026-12-14', country: 'India' }], from: '2026-12-01', to: '2026-12-31', geo: 'India' });
  assert.equal(o.needsRefresh, true); assert.equal(o.total.leads, 0);
  assert.equal(timeBands({ contacts: [], from: '2026-12-01', to: '2026-12-31' }).needsRefresh, false);
});

test('ROW leads use their own country time; leads with no known time zone are left out and counted', () => {
  const contacts = [lead('s', utc('2026-12-14', 22), { country: 'Singapore' }), lead('u', utc('2026-12-14', 22), { country: 'Atlantis' })];
  const o = timeBands({ contacts, from: '2026-12-01', to: '2026-12-31', geo: 'ROW', minLeads: 1 });
  assert.equal(o.cells.find((c) => c.day === 'Tue' && c.band === 6).leads, 1);
  assert.equal(o.total.leads, 1); assert.equal(o.noZone, 1); // Atlantis has no known zone: not placed in a made-up one
});
