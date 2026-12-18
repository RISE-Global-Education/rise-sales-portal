// Who sees which deals: reps only their own deal-level detail; Arth / Yash / Shreyans everyone's. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { scopeDeals, mayRaiseOn, seesAllDeals } = require('../lib/scope');

const MUSKAAN = { email: 'muskaan@riseresearch.com', name: 'Muskaan Mir' };
const ARTH = { email: 'arth@riseresearch.com', name: 'Arth Agarwal' };
const YASH = { email: 'yash@riseresearch.com', name: 'Yash Mundada' };
const SHREYANS = { email: 'shreyans@riseresearch.com', name: 'Shreyans Lodha' };

const data = () => ({
  commission: [{ 'Team Member': 'Muskaan Mir', 'Verified Wins': 2 }, { 'Team Member': 'Arth Agarwal', 'Verified Wins': 9 }],
  verify: [{ 'Team Member': 'Muskaan Mir', Client: 'A' }, { 'Team Member': 'Arth Agarwal', Client: 'B' }, { 'Team Member': 'Arth Agarwal', Client: 'C' }],
  verified: { '2026-11|Muskaan Mir': [{ Client: 'A' }], '2026-11|Arth Agarwal': [{ Client: 'B' }] },
  unverified: { '2026-11|Arth Agarwal': [{ Client: 'C' }] },
});

test('a rep sees only their own deal-level detail; the commission numbers stay for everyone', () => {
  const v = scopeDeals(MUSKAAN, data());
  assert.deepEqual(v.verify.map((r) => r.Client), ['A']);
  assert.deepEqual(Object.keys(v.verified), ['2026-11|Muskaan Mir']);
  assert.deepEqual(Object.keys(v.unverified), []);
  assert.equal(v.commission.length, 2); // everyone's row (counts) is still shown
});

test('Arth, Yash and Shreyans see every deal', () => {
  for (const u of [ARTH, YASH, SHREYANS]) {
    assert.ok(seesAllDeals(u));
    const v = scopeDeals(u, data());
    assert.equal(v.verify.length, 3);
    assert.deepEqual(Object.keys(v.verified).sort(), ['2026-11|Arth Agarwal', '2026-11|Muskaan Mir']);
    assert.deepEqual(Object.keys(v.unverified), ['2026-11|Arth Agarwal']);
  }
});

test('someone who is not a rep (no deals) sees no deal detail', () => {
  const v = scopeDeals({ email: 'reem@riseresearch.com', name: 'Reem AbouElenain' }, data());
  assert.deepEqual([v.verify.length, Object.keys(v.verified).length, Object.keys(v.unverified).length], [0, 0, 0]);
});

test('raising from a deal row: a rep only on their own deal, the heads on any', () => {
  const wins = [{ id: 'D1', rep: 'Muskaan Mir' }, { id: 'D2', rep: 'Arth Agarwal' }];
  assert.equal(mayRaiseOn(MUSKAAN, 'D1', wins), true);
  assert.equal(mayRaiseOn(MUSKAAN, 'D2', wins), false);   // another rep's deal
  assert.equal(mayRaiseOn(MUSKAAN, 'NOPE', wins), false); // not a known deal
  assert.equal(mayRaiseOn(MUSKAAN, null, wins), true);    // free-form "Raise a discrepancy" (no deal) stays open
  assert.equal(mayRaiseOn(ARTH, 'D1', wins), true);
  assert.equal(mayRaiseOn(YASH, 'D2', wins), true);
  assert.equal(mayRaiseOn(MUSKAAN, 'D2', null), true);    // no data yet: nothing to check against
});
