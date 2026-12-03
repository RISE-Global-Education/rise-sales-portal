// Live Deal Pipeline merge. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { changedDeals, mergeLive } = require('../lib/livepipe');

const T = 1764000000000;
const data = () => ({
  stages: [{ id: 's1', label: 'Application Sent' }, { id: 's2', label: 'Application Filled' }, { id: 's3', label: 'Closed Won' }],
  dealMoves: [{ deal: 'D1', owner: 'o1', rep: 'Muskaan Mir', stage: 's1', tsMs: T, date: '2026-11-24', country: 'India' }],
  openDeals: [{ owner: 'o1', stage: 's1', country: 'India', rep: 'Muskaan Mir' }],
});

test('unchanged deals need no history read', () => {
  assert.deepEqual(changedDeals(data().dealMoves, [{ id: 'D1', owner: 'o1', stage: 's1', country: 'India' }]), []);
});

test('a deal that moved Application Sent -> Application Filled leaves the old stage and enters the new one', () => {
  const live = [{ id: 'D1', owner: 'o1', stage: 's2', country: 'India' }];
  assert.deepEqual(changedDeals(data().dealMoves, live), ['D1']);
  const out = mergeLive(data(), live, { D1: [{ stage: 's1', ts: T }, { stage: 's2', ts: T + 1000 }] });
  assert.deepEqual(out.openDeals.map((d) => d.stage), ['s2']);
  assert.deepEqual(out.dealMoves.map((m) => m.stage), ['s1', 's2']);
});

test('a deal that reaches Closed Won is no longer open but its move is counted', () => {
  const live = [{ id: 'D1', owner: 'o1', stage: 's3', country: 'India' }];
  const out = mergeLive(data(), live, { D1: [{ stage: 's1', ts: T }, { stage: 's3', ts: T + 1000 }] });
  assert.equal(out.openDeals.length, 0);
  assert.equal(out.dealMoves.at(-1).stage, 's3');
});

test('a brand-new deal is picked up; an unknown owner is ignored; the snapshot is not modified', () => {
  const d = data(), before = JSON.stringify(d);
  const live = [{ id: 'D1', owner: 'o1', stage: 's1', country: 'India' }, { id: 'D2', owner: 'o1', stage: 's1', country: 'India' }, { id: 'D3', owner: 'zz', stage: 's1', country: 'India' }];
  assert.deepEqual(changedDeals(d.dealMoves, live), ['D2', 'D3']);
  const out = mergeLive(d, live, { D2: [{ stage: 's1', ts: T }], D3: [{ stage: 's1', ts: T }] });
  assert.equal(out.openDeals.length, 2);
  assert.equal(out.dealMoves.filter((m) => m.deal === 'D3').length, 0);
  assert.equal(JSON.stringify(d), before);
});

test('applyRecent: snapshot picture plus the recently modified deals on top', () => {
  const { applyRecent } = require('../lib/livepipe');
  const moves = [{ deal: 'D1', owner: 'o1', stage: 's1', tsMs: T, country: 'India' }, { deal: 'D1', owner: 'o1', stage: 's2', tsMs: T + 5, country: 'India' }, { deal: 'D2', owner: 'o1', stage: 's1', tsMs: T, country: 'India' }];
  const out = applyRecent(moves, [{ id: 'D2', owner: 'o1', stage: 's3', country: 'India' }, { id: 'D9', owner: 'o1', stage: 's1', country: 'India' }]);
  const by = Object.fromEntries(out.map((d) => [d.id, d.stage]));
  assert.deepEqual(by, { D1: 's2', D2: 's3', D9: 's1' });
});
