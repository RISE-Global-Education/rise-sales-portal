// Lead source filter (Google / Meta / Organic from the Airtable Parent Discovery Call "partner" field). Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('../lib/build');
const { compute } = require('../lib/views');
const { sourceOf } = require('../lib/airtable');

const OWNERS = { 2: { name: 'Arth Agarwal', email: 'arth@riseresearch.com' } };
const lead = (id, email, partner = '') => ({ id, owner: '2', date: '2026-11-10', createdMs: Date.parse('2026-11-10T10:00:00Z'), booked: true, partner, emails: [email], country: 'India' });
const h = (over) => ({ owners: OWNERS, postCallEmails: [], leads: [], meetings: [], meetingContacts: {}, deals: [], dealMoves: [], openDeals: [], tasks: [], stages: [], contactEmails: {}, clients: [], ...over });
const contacts = (v) => v.metrics.find((r) => r['Team Member'] === 'Team').Contacts;

test('partner text -> source', () => {
  assert.equal(sourceOf('Google Ads Lead Form - LEADS_US_SEARCH_08102026'), 'Google');
  assert.equal(sourceOf('Meta Ads Instant Form - LEADS_US_IF_161026_EDUCATION'), 'Meta');
  assert.equal(sourceOf('  '), 'Organic');
  assert.equal(sourceOf('Rise Website'), 'Google');
  assert.equal(sourceOf('hosa'), 'HOSA');
  assert.equal(sourceOf('HOSA Future Health Professionals'), 'HOSA');
  assert.equal(sourceOf('NSHSS'), 'NSHSS');
  assert.equal(sourceOf('nhshs'), 'NSHSS');
  assert.equal(sourceOf('reddit'), 'Organic');
  assert.equal(sourceOf('', true), 'Counsellor Referrals'); // a counsellor's lead with no partner
  assert.equal(sourceOf('Meta Ads', true), 'Meta');      // a known partner channel keeps its lead even when a counsellor referred it
  assert.equal(sourceOf('hosa', true), 'HOSA');
});

test('source = Airtable partner; HubSpot partner only for contacts not in Airtable', () => {
  const data = build(h({
    leads: [lead('1', 'g@x.com'), lead('2', 'm@x.com'), lead('3', 'n@x.com', 'Meta Ads Instant Form'), lead('4', 'h@x.com', 'Meta Ads Instant Form'), lead('5', 'w@x.com'), lead('6', 'r@x.com', 'Rise Website'), lead('7', 'e@x.com')],
    sourceByEmail: { 'g@x.com': 'Google', 'm@x.com': 'Meta', 'n@x.com': 'Organic', 'w@x.com': 'Counsellor Referrals' },
  }), []);
  const v = (source) => compute(data, '2026-11-01', '2026-11-30', '2026-11-30', '', { overdue: {}, disputes: [], source });
  assert.equal(contacts(v('')), 7);
  assert.equal(contacts(v('Google')), 2);   // Airtable Google + not in Airtable with HubSpot "Rise Website"
  assert.equal(contacts(v('Meta')), 2);     // Airtable Meta + not in Airtable with HubSpot Meta
  assert.equal(contacts(v('Organic')), 2);  // empty in Airtable (HubSpot's "Meta" ignored) + in neither
  assert.equal(v('Meta').metrics.find((r) => r['Team Member'] === 'Team')['Meta Contacts'], 2);
});

test('several sources can be selected together, including HOSA and NSHSS', () => {
  const data = build(h({
    leads: [lead('1', 'g@x.com'), lead('2', 'h@x.com'), lead('3', 'n@x.com'), lead('4', 'o@x.com'), lead('5', 'z@x.com')],
    sourceByEmail: { 'g@x.com': 'Google', 'h@x.com': 'HOSA', 'n@x.com': 'NSHSS', 'o@x.com': 'Counsellor Referrals' },
  }), []);
  const v = (source) => compute(data, '2026-11-01', '2026-11-30', '2026-11-30', '', { overdue: {}, disputes: [], source });
  assert.equal(contacts(v('HOSA')), 1);
  assert.equal(contacts(v('NSHSS')), 1);
  assert.equal(contacts(v('HOSA|NSHSS')), 2);
  assert.equal(contacts(v('Google|Organic|HOSA')), 3);
  assert.equal(v('HOSA|NSHSS').source, 'HOSA, NSHSS');
  assert.equal(contacts(v('')), 5);
});
