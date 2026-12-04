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
  assert.deepEqual(v.pipeLists['Moved into Application Filled|Muskaan Mir'], ['D1']);
  assert.deepEqual(v.pipeLists['Now in Application Sent|Arth Agarwal'], ['D2']);
  assert.deepEqual(v.pipeLists['Moved into Application Sent|Team'].sort(), ['D1', 'D2']);
  assert.equal(v.pipeLists['Now in Application Sent|Muskaan Mir'], undefined); // a 0 has no list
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

test('"Now in" lists: every open deal is in exactly one stage; a move is -1 in the old stage and +1 in the new one', () => {
  const stages = [{ id: 's1', label: 'Application Sent' }, { id: 's2', label: 'Application Filled' }];
  const run = (stageOfD1) => compute(build({
    owners: OWNERS, postCallEmails: [], leads: [], meetings: [], meetingContacts: {}, deals: [], tasks: [], contactEmails: {}, clients: [], stages,
    dealMoves: [mv('D1', 2, 's1', '2026-11-10'), mv('D2', 2, 's1', '2026-11-11')],
    openDeals: [{ id: 'D1', owner: 2, stage: stageOfD1, country: 'India' }, { id: 'D2', owner: 2, stage: 's1', country: 'India' }],
  }, []), '2026-11-01', '2026-11-30', '2026-11-30', '', { overdue: {}, disputes: [] });
  const team = (v) => v.pipeline.find((r) => r['Team Member'] === 'Team');
  const before = run('s1'), after = run('s2');
  assert.deepEqual([team(before)['Now in Application Sent'], team(before)['Now in Application Filled']], [2, 0]);
  assert.deepEqual([team(after)['Now in Application Sent'], team(after)['Now in Application Filled']], [1, 1]);
  const ids = Object.entries(after.pipeLists).filter(([k]) => k.startsWith('Now in ') && k.endsWith('|Team')).flatMap(([, v]) => v);
  assert.equal(ids.length, new Set(ids).size); // no deal is listed twice
  assert.equal(Object.keys(team(after)).findIndex((k) => k.startsWith('Now in ')), 1); // the live counts come first
});
