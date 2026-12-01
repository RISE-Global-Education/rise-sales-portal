// Lead source filter (Google / Meta / Natural from the Airtable Parent Discovery Call "partner" field). Run: npm test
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
  assert.equal(sourceOf('  '), 'Natural');
  assert.equal(sourceOf('Rise Website'), 'Google');
  assert.equal(sourceOf('hosa'), 'Other');
});

test('source = Airtable partner; HubSpot partner only for contacts not in Airtable', () => {
  const data = build(h({
    leads: [lead('1', 'g@x.com'), lead('2', 'm@x.com'), lead('3', 'n@x.com', 'Meta Ads Instant Form'), lead('4', 'h@x.com', 'Meta Ads Instant Form'), lead('5', 'w@x.com'), lead('6', 'r@x.com', 'Rise Website'), lead('7', 'e@x.com')],
    sourceByEmail: { 'g@x.com': 'Google', 'm@x.com': 'Meta', 'n@x.com': 'Natural', 'w@x.com': 'Other' },
  }), []);
  const v = (source) => compute(data, '2026-11-01', '2026-11-30', '2026-11-30', '', { overdue: {}, disputes: [], source });
  assert.equal(contacts(v('')), 7);
  assert.equal(contacts(v('Google')), 2);   // Airtable Google + not in Airtable with HubSpot "Rise Website"
  assert.equal(contacts(v('Meta')), 2);     // Airtable Meta + not in Airtable with HubSpot Meta
  assert.equal(contacts(v('Natural')), 2);  // empty in Airtable (HubSpot's "Meta" ignored) + in neither
  assert.equal(v('Meta').metrics.find((r) => r['Team Member'] === 'Team')['Meta Contacts'], 2);
});
