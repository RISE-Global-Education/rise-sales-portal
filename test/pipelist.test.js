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

test('dashboard Closed Won comes from Airtable: owned deals credit their rep, the rest count for the team as No rep', () => {
  const T = (d) => Date.parse(d + 'T10:00:00Z');
  const deal = (id, owner, email, d) => ({ id, name: 'Client ' + id, dealEmail: email, owner, country: 'India', closedDate: d, closedMs: T(d), contacts: [] });
  const client = (id, e, d) => ({ id, name: 'Student ' + id, studentEmail: e, parentEmail: '', clientDate: d, status: 'Completed', pkg: 'Premium', counselor: 'Direct', source: 'Direct' });
  const h = {
    owners: OWNERS, postCallEmails: [], leads: [], meetings: [], meetingContacts: {}, dealMoves: [], openDeals: [], tasks: [], stages: [], contactEmails: {}, portalId: 99,
    deals: [deal('D1', 2, 'a@x.com', '2026-11-15'), deal('D2', undefined, 'b@x.com', '2026-11-16')], // D2 has no owner
    clients: [client('c1', 'a@x.com', '2026-11-15'), client('c2', 'b@x.com', '2026-11-16'), client('c3', 'nobody@x.com', '2026-11-20'), client('c4', 'old@x.com', '2026-10-02')],
  };
  const all = build(h, []), v = compute(all, '2026-11-01', '2026-11-30', '2026-11-30', '', { overdue: {}, disputes: [] });
  const team = v.metrics.find((m) => m['Team Member'] === 'Team'), muskaan = v.metrics.find((m) => m['Team Member'] === 'Muskaan Mir');
  assert.equal(team['Closed Won'], 3); // c1, c2, c3 (c4 is October)
  assert.equal(muskaan['Closed Won'], 1); // only the client proven by her owned deal
  assert.equal(v.compliance.find((r) => r['Team Member'] === 'Muskaan Mir')['Deals Closed'], 1); // Compliance Score uses the same count
  assert.equal(v.wonLists.Team.length, 3);
  assert.equal(v.wonLists.Team.filter((c) => c.rep === 'No rep').length, 2);
  assert.deepEqual(v.wonLists['Muskaan Mir'].map((c) => c.name), ['Student c1']);
  const mine = scopeDeals({ email: 'muskaan@riseresearch.com', name: 'Muskaan Mir' }, v);
  assert.equal(mine.wonLists.Team, undefined); assert.equal(mine.wonLists['Muskaan Mir'].length, 1); // reps get no team list
  const filtered = compute(all, '2026-11-01', '2026-11-30', '2026-11-30', 'Muskaan Mir', { overdue: {}, disputes: [] });
  assert.equal(filtered.metrics.find((m) => m['Team Member'] === 'Team')['Closed Won'], 1); // a rep filter leaves out the No rep clients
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
