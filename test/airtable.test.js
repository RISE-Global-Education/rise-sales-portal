// Who counts as a counsellor referral: "Direct", "Unknown Counselor" and no counsellor at all are all Direct. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { isDirect, counselorOf } = require('../lib/airtable');

test('Unknown Counselor (and spelling variants) is shown as Direct and counted as a Direct sale', () => {
  for (const n of ['Unknown Counselor', 'unknown counsellor', 'Unknown', ' UNKNOWN COUNSELOR ']) assert.deepEqual(counselorOf(n), { counselor: 'Direct', source: 'Direct' }, n);
});
test('a real counsellor stays a counsellor; Direct and no counsellor are Direct', () => {
  assert.deepEqual(counselorOf('Oncourse Global'), { counselor: 'Oncourse Global', source: 'Counsellor' });
  assert.deepEqual(counselorOf('Unknown Education Partners'), { counselor: 'Unknown Education Partners', source: 'Counsellor' }); // only the exact "unknown" names are treated as direct
  assert.deepEqual(counselorOf('Direct'), { counselor: 'Direct', source: 'Direct' });
  assert.deepEqual(counselorOf(''), { counselor: 'Direct', source: 'Direct' }); assert.deepEqual(counselorOf(undefined), { counselor: 'Direct', source: 'Direct' }); // no counsellor linked: shown as Direct too
});
test('the lead-source rule uses the same definition', () => {
  assert.equal(isDirect('Unknown Counselor'), true); assert.equal(isDirect('Direct'), true); assert.equal(isDirect(''), true); assert.equal(isDirect('Prep Zone'), false);
});

test('a snapshot saved before this rule still shows and counts Unknown Counselor as Direct', () => {
  const { build } = require('../lib/build');
  const h = { owners: {}, postCallEmails: [], leads: [], meetings: [], meetingContacts: {}, deals: [], dealMoves: [], openDeals: [], tasks: [], stages: [], contactEmails: {}, portalId: 1,
    clients: [{ id: 'a', name: 'Old', studentEmail: 'o@x.com', parentEmail: '', clientDate: '2026-12-22', status: 'Completed', pkg: 'Premium', counselor: 'Unknown Counselor', source: 'Counsellor' },
              { id: 'b', name: 'Real', studentEmail: 'r@x.com', parentEmail: '', clientDate: '2026-12-22', status: 'Completed', pkg: 'Premium', counselor: 'Prep Zone', source: 'Counsellor' }] };
  const c = build(h, []).airtableClients, by = (id) => c.find((x) => x.id === id);
  assert.deepEqual([by('a').counselor, by('a').source], ['Direct', 'Direct']);
  assert.deepEqual([by('b').counselor, by('b').source], ['Prep Zone', 'Counsellor']);
});
