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
