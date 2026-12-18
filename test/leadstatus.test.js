// Lead Status tab: leads by source and HubSpot Lead Status. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('../lib/build');
const { compute } = require('../lib/views');

const OWNERS = { 2: { name: 'Muskaan Mir', email: 'muskaan@riseresearch.com' } };
const ts = (d) => Date.parse(d + 'T10:00:00Z');
const lead = (id, d, status, partner) => ({ id, owner: 2, date: d, createdMs: ts(d), booked: false, meta: /meta/i.test(partner || ''), partner: partner || '', status, emails: [], country: 'India', claimedMs: null });
const data = () => build({
  owners: OWNERS, postCallEmails: [], meetings: [], meetingContacts: {}, deals: [], tasks: [], contactEmails: {}, clients: [], stages: [], dealMoves: [], openDeals: [], dealInfo: {},
  leads: [lead('1', '2026-11-05', 'UNQUALIFIED', 'meta'), lead('2', '2026-11-06', 'NEW', 'meta'), lead('3', '2026-11-07', '', 'meta'), lead('4', '2026-11-08', 'No longer Interested', ''), lead('5', '2026-10-01', 'UNQUALIFIED', 'meta'), lead('6', '2026-11-09', 'SOMETHING_NEW', '')],
}, []);

test('lead status counts per source, for the leads created in the dates', () => {
  const v = compute(data(), '2026-11-01', '2026-11-30', '2026-11-30', '', { overdue: {}, disputes: [] }).leadStatus;
  const meta = v.find((r) => r.Source === 'Meta'), all = v.find((r) => r.Source === 'All sources'), organic = v.find((r) => r.Source === 'Organic');
  assert.equal(meta.Leads, 3); // lead 5 was created in October
  assert.equal(meta.Unqualified, 1); assert.equal(meta['New Lead'], 1); assert.equal(meta['No status'], 1);
  assert.equal(organic.Leads, 2); assert.equal(organic['No longer Interested'], 1); assert.equal(organic['Other status'], 1);
  assert.equal(all.Leads, 5);
  assert.equal(v.slice(0, -1).reduce((a, r) => a + r.Leads, 0), all.Leads); // the sources add up to the total
});

test('lead lists behind each cell match the counts, and reps only get their own leads', () => {
  const v = compute(data(), '2026-11-01', '2026-11-30', '2026-11-30', '', { overdue: {}, disputes: [] });
  for (const r of v.leadStatus) for (const [k, n] of Object.entries(r)) if (k !== 'Source' && n > 0) assert.equal((v.leadLists[r.Source + '|' + k] || []).length, n, r.Source + '|' + k);
  const id = v.leadLists['Meta|Unqualified'][0];
  assert.equal(v.leadItems[id].status, 'Unqualified');
  const { scopeDeals } = require('../lib/scope');
  const mine = scopeDeals({ email: 'nobody@riseresearch.com', name: 'Muskaan Mir' }, v), other = scopeDeals({ email: 'nobody@riseresearch.com', name: 'Someone Else' }, v);
  assert.equal(mine.leadLists['All sources|Leads'].length, 5);
  assert.equal(Object.keys(other.leadItems).length, 0); assert.equal(Object.keys(other.leadLists).length, 0);
});
