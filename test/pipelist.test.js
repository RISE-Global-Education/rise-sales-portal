// The deals behind each Deal Pipeline number (eye buttons). Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('../lib/build');
const { compute } = require('../lib/views');
const { scopeDeals } = require('../lib/scope');

const OWNERS = { 2: { name: 'Muskaan Mir', email: 'muskaan@riseresearch.com' }, 3: { name: 'Arth Agarwal', email: 'arth@riseresearch.com' } };
const ts = (d) => Date.parse(d + 'T10:00:00Z');
const mv = (deal, owner, stage, d) => ({ deal, owner, stage, country: 'India', tsMs: ts(d), date: d });
const data = () => build({
  owners: OWNERS, postCallEmails: [], leads: [], meetings: [], meetingContacts: {}, deals: [], tasks: [], contactEmails: {}, clients: [], portalId: 99,
  stages: [{ id: 's1', label: 'Application Sent' }, { id: 's2', label: 'Application Filled' }],
  dealInfo: { D1: { name: 'Anna', created: ts('2026-11-01') }, D2: { name: 'Ben', created: ts('2026-11-02') } },
  dealMoves: [mv('D1', 2, 's1', '2026-11-10'), mv('D1', 2, 's2', '2026-11-12'), mv('D2', 3, 's1', '2026-11-11')],
  openDeals: [{ id: 'D1', owner: 2, stage: 's2', country: 'India' }, { id: 'D2', owner: 3, stage: 's1', country: 'India' }],
}, []);
const view = () => compute(data(), '2026-11-01', '2026-11-30', '2026-11-30', '', { overdue: {}, disputes: [] });

test('each pipeline count has its deal list, with name, stage and history', () => {
  const v = view();
  assert.deepEqual(v.pipeLists['Moved to Application Filled|Muskaan Mir'], ['D1']);
  assert.deepEqual(v.pipeLists['Open now: Application Sent|Arth Agarwal'], ['D2']);
  assert.deepEqual(v.pipeLists['Moved to Application Sent|Team'], ['D2']); // D1 moved on, so it is listed only under the stage it is in now
  assert.equal(v.pipeLists['Open now: Application Sent|Muskaan Mir'], undefined); // a 0 has no list
  const d = v.pipeDeals.D1;
  assert.equal(d.name, 'Anna'); assert.equal(d.stage, 'Application Filled');
  assert.deepEqual(d.history.map((h) => h.stage), ['Application Sent', 'Application Filled']);
  assert.match(d.link, /\/99\/record\/0-3\/D1$/);
});

test('a rep sees only their own deals behind the numbers; the heads see all', () => {
  const v = view();
  const m = scopeDeals({ email: 'muskaan@riseresearch.com', name: 'Muskaan Mir' }, v);
  assert.deepEqual(Object.keys(m.pipeDeals), ['D1']);
  assert.ok(Object.keys(m.pipeLists).every((k) => k.endsWith('|Muskaan Mir')));
  assert.deepEqual(Object.keys(scopeDeals({ email: 'arth@riseresearch.com', name: 'Arth Agarwal' }, v).pipeDeals).sort(), ['D1', 'D2']);
});

test('dashboard Closed Won: the deals closed in the dates are listed per person and for the team', () => {
  const d = data();
  d.stages.push({ id: 's9', label: 'Closed Won' });
  d.deals = [{ id: 'D1', name: 'Anna', owner: 'x', rep: 'Muskaan Mir', country: 'India', closedDate: '2026-11-15' }, { id: 'D3', name: 'Cy', owner: 'x', rep: 'Arth Agarwal', country: 'India', closedDate: '2026-10-01' }];
  const v = compute(d, '2026-11-01', '2026-11-30', '2026-11-30', '', { overdue: {}, disputes: [] });
  assert.deepEqual(v.pipeLists['Closed Won|Team'], ['D1']); // D3 closed outside the dates
  assert.deepEqual(v.pipeLists['Closed Won|Muskaan Mir'], ['D1']);
  assert.equal(v.pipeLists['Closed Won|Arth Agarwal'], undefined);
  assert.equal(v.pipeDeals.D1.name, 'Anna');
  assert.equal(scopeDeals({ email: 'muskaan@riseresearch.com', name: 'Muskaan Mir' }, v).pipeLists['Closed Won|Team'], undefined); // reps get no team list
});

test('dashboard Meetings Taken: the list matches the number, and a rep gets only their own', () => {
  const d = data();
  d.meetings = [
    { id: '123', date: '2026-11-05', rep: 'Muskaan Mir', country: 'India', title: 'Anna intro', granola: true, durationMin: 25, postCallSent: true, startMs: ts('2026-11-05'), note: { link: 'https://g/1', summary: 'Went well', attendees: 'Anna', scheduledMin: 30 } },
    { id: 'm2', date: '2026-11-06', rep: 'Arth Agarwal', country: 'India', title: 'Ben intro', granola: false, postCallSent: true },
    { id: 'm3', date: '2026-11-07', rep: 'Arth Agarwal', country: 'India', title: 'No show', granola: false, postCallSent: false },
    { id: 'm4', date: '2026-10-07', rep: 'Arth Agarwal', country: 'India', title: 'Old', granola: true, postCallSent: false },
  ];
  const v = compute(d, '2026-11-01', '2026-11-30', '2026-11-30', '', { overdue: {}, disputes: [] });
  assert.equal(v.meetLists.Team.length, v.metrics.find((m) => m['Team Member'] === 'Team')['Meetings Taken']);
  assert.deepEqual(v.meetLists.Team.map((m) => m.title), ['Ben intro', 'Anna intro']);
  assert.deepEqual(Object.keys(scopeDeals({ email: 'muskaan@riseresearch.com', name: 'Muskaan Mir' }, v).meetLists), ['Muskaan Mir']);
  const a = v.meetLists.Team.find((m) => m.title === 'Anna intro'); // the detail view needs the Granola note and a HubSpot link
  assert.equal(a.note.summary, 'Went well'); assert.equal(a.startMs, ts('2026-11-05')); assert.match(a.link, /\/99\/record\/0-47\/123$/);
});
