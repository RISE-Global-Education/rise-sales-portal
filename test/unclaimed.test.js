// Unclaimed Deals (Commission Calculator): paid Airtable clients that no HubSpot Closed Won deal accounts for. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('../lib/build');
const { compute } = require('../lib/views');

const OWNERS = { 2: { name: 'Arth Agarwal', email: 'arth@riseresearch.com' } };
const deal = (id, email, closed) => ({ id, name: 'Deal ' + id, dealEmail: email, country: 'India', owner: '2', closedDate: closed, closedMs: Date.parse(closed + 'T10:00:00Z'), contacts: [] });
const client = (id, student, date, parent = '', counselor = '') => ({ id, name: 'Client ' + id, studentEmail: student, parentEmail: parent, clientDate: date, status: '', pkg: 'Premium', counselor, source: counselor ? 'Counsellor' : 'Direct' });
const h = (over) => ({ owners: OWNERS, postCallEmails: [], leads: [], meetings: [], meetingContacts: {}, deals: [], dealMoves: [], openDeals: [], tasks: [], stages: [], contactEmails: {}, clients: [], airtableLink: 'https://airtable.com/app/tbl', ...over });
const view = (data, from, to) => compute(data, from, to, to, '', { overdue: {}, disputes: [] });

test('unclaimed = paid client with no Closed Won deal; paid-by-a-deal, e-mail-matched and pre-HubSpot clients are not', () => {
  const data = build(h({
    deals: [deal('D1', 'a@x.com', '2026-10-05'), deal('D2', 'sibling@x.com', '2026-10-06')],
    clients: [
      client('c1', 'a@x.com', '2026-10-08'),                           // proves D1 -> claimed
      client('c2', 'b@x.com', '2026-11-10', 'pb@x.com', 'Olympus'),    // form + payment, no call, no deal -> UNCLAIMED
      client('c3', 'c@x.com', '2026-10-20', 'sibling@x.com'),           // a deal carries its parent e-mail -> claimed (handled in Closed Won Check)
      client('c4', 'old@x.com', '2026-03-01'),                          // before HubSpot's first Closed Won deal -> cannot tell
      client('c5', 'nodate@x.com', null),                               // no Client Date -> cannot be placed
    ],
  }), []);
  assert.deepEqual(data.unclaimedDeals.map((c) => c.id), ['c2']);
  const v = view(data, '2026-11-01', '2026-11-30');
  assert.equal(v.unclaimed.length, 1);
  assert.deepEqual(v.unclaimed[0], { Date: '2026-11-10', 'Days Unclaimed': 20, Client: 'Client c2', 'Student Email': 'b@x.com', 'Parent Email': 'pb@x.com', Package: 'Premium', Source: 'Counsellor', 'Counsellor / Direct': 'Olympus', Airtable: 'https://airtable.com/app/tbl/c2' });
  assert.equal(view(data, '2026-10-01', '2026-10-31').unclaimed.length, 0); // only the selected dates
});

test('unclaimed deals ignore the Team member / country / source filters and never change commission', () => {
  const data = build(h({ deals: [deal('D1', 'a@x.com', '2026-10-05')], clients: [client('c2', 'b@x.com', '2026-11-10')] }), []);
  const v = compute(data, '2026-11-01', '2026-11-30', '2026-11-30', 'Arth Agarwal', { overdue: {}, disputes: [], country: 'India', source: 'Google' });
  assert.equal(v.unclaimed.length, 1);
  assert.ok(!v.commission.some((r) => r['Verified Wins'] > 0));
});
