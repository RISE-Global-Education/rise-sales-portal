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
  const rows = [{ date: '2026-12-14', platform: 'Meta', campaign: 'x', spend: 90, leads: 4 }]; // the tracker counted 4 Meta leads that day -> $22.5 each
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

test('edge: band edges, week edges, daylight saving, empty input', () => {
  assert.deepEqual(local(utc('2026-12-14', 18, 29), 'Asia/Kolkata'), { d: 0, h: 23 }); // 23:59 IST Monday -> last band
  assert.deepEqual(local(utc('2026-12-14', 18, 30), 'Asia/Kolkata'), { d: 1, h: 0 }); // 00:00 IST Tuesday -> first band of the next day
  assert.deepEqual(local(utc('2026-12-13', 12), 'Asia/Kolkata'), { d: 6, h: 17 }); // Sunday maps to index 6
  assert.deepEqual(local(utc('2026-07-14', 17), 'America/New_York'), { d: 1, h: 13 }); // July = UTC-4
  assert.deepEqual(local(utc('2026-12-14', 17), 'America/New_York'), { d: 0, h: 12 }); // December = UTC-5
  const o = timeBands({ contacts: [], from: '2026-12-01', to: '2026-12-31', geo: 'ROW' });
  assert.equal(o.total.leads, 0); assert.equal(o.cells.length, 84); assert.deepEqual(o.rankings.enrol, []); assert.equal(o.highlights.closedWon, null);
  assert.equal(o.highlights.qualification, null); assert.equal(o.highlights.qualifiedVolume, null);
  assert.equal(timeBands({ contacts: [], from: '2026-12-01', to: '2026-12-31', geo: 'Nonsense' }).geo, 'India'); // unknown geography falls back
});

test('edge: leads with no qualified lead do not produce a "best qualification window"; blank countries are not offered as a filter', () => {
  const contacts = [lead('a', mon1pm), lead('b', mon1pm + 1000, { country: '' }), lead('c', mon1pm, { country: 'Singapore' })];
  const o = timeBands({ contacts, from: '2026-12-01', to: '2026-12-31', geo: 'ROW' });
  assert.deepEqual(o.options.countries, ['Singapore']); assert.equal(o.noZone, 1); assert.equal(o.total.leads, 1);
  assert.equal(o.highlights.qualification, null); assert.deepEqual(o.rankings.qualified, []);
  assert.equal(o.total.qualRate, 0); assert.equal(o.total.cpql, null);
});

test('edge: the three geographies together hold every lead that has a time zone, none twice', () => {
  const cs = ['India', 'United States', 'Singapore', 'Canada', 'Atlantis', ''].flatMap((c, i) => [lead('x' + i, mon1pm + i * 1e6, { country: c }), lead('y' + i, utc('2026-12-20', 3) + i, { country: c })]);
  const n = (g) => timeBands({ contacts: cs, from: '2026-12-01', to: '2026-12-31', geo: g });
  assert.equal(n('India').total.leads + n('USA').total.leads + n('ROW').total.leads, 8); // 4 countries with a zone x 2 leads
  assert.equal(n('ROW').noZone, 4);
});

test('edge: an application or win by a different deal of the same lead counts once; deals without a lead link are ignored', () => {
  const contacts = [lead('a', mon1pm)];
  const deals = [{ id: '1', cid: 'a', stage: '4028500709', reached: { app: '2026-12-16', won: '2026-12-20' } }, { id: '2', cid: 'a', stage: 'z', reached: { app: '2026-12-17' } }, { id: '3', stage: '4028500709', reached: { app: 'x', won: 'y' } }];
  const o = timeBands({ contacts, deals, from: '2026-12-01', to: '2026-12-31', geo: 'India' });
  assert.equal(o.total.apps, 1); assert.equal(o.total.enrol, 1);
});

test('every country time zone in the table is a real zone, and the countries seen in HubSpot have one', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../lib/pm-time.js'), 'utf8');
  const zones = [...new Set([...src.matchAll(/'([A-Z][A-Za-z_]+\/[A-Za-z_\/\-]+)'/g)].map((m) => m[1]))];
  assert.ok(zones.length > 100);
  for (const z of zones) assert.doesNotThrow(() => local(Date.now(), z), z);
  for (const c of ['Norway', 'Austria', 'Congo (Drc)', 'Myanmar (Burma)', 'Trinidad & Tobago', 'Eswatini (Swaziland)', 'Czech Republic']) assert.notEqual(zoneOf(c), 'UTC', c);
  assert.equal(zoneOf('Unknown'), 'UTC'); // genuinely unknown stays out
});
