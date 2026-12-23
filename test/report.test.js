// Daily sales report: the Close Rate column (Closed Won / Meetings Taken, month to date) sits right after Meetings Taken. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const views = require('../lib/views');

const m = (name, won, taken, rate, overdue = 0) => ({ 'Team Member': name, 'Closed Won': won, 'Meetings Taken': taken, 'Close Rate (of meetings)': rate, 'Overdue Tasks': overdue, 'Leads Claimed': 1 });
const real = views.compute;
views.compute = (data, from) => ({ metrics: from.endsWith('-01')
  ? [m('Arth Agarwal', 10, 32, '31.3%', 37), m('Lucas Moreno', 0, 3, '0%'), m('Ramya Warrier', 1, 1, '100%', 1), m('New Rep', 0, 0, '—'), m('Team', 11, 36, '30.6%')]
  : [m('Arth Agarwal', 0, 2, ''), m('Lucas Moreno', 0, 0, '')] });
const report = require('../lib/report'); // loaded after the stub on purpose
test.after(() => { views.compute = real; });

test('daily report has a Close Rate column right after Meetings Taken, with a correct Total', () => {
  const d = report.daily({}, '2026-12-23').data;
  assert.deepEqual(d.headers.slice(0, 5), ['Team Member', 'December Closed Won', 'December Meetings Taken', 'December Close Rate', 'Overdue Tasks']);
  assert.equal(d.headers.length, 7); assert.ok(d.rows.every((r) => r.length === 7));
  const row = (n) => d.rows.find((r) => r[0] === n);
  assert.deepEqual(row('Arth Agarwal').slice(0, 5), ['Arth Agarwal', 10, 32, '31.3%', 37]);
  assert.equal(row('New Rep')[3], '—'); // nobody met, no division by zero
  assert.deepEqual(row('Total').slice(0, 5), ['Total', 11, 36, '30.6%', 38]); // 11 / 36 over the people shown, not an average of percentages
  assert.equal(row('Total')[5], 2); // yesterday's meetings total still lines up under its own column
});
test('the Slack and e-mail tables carry the new column', () => {
  const r = report.daily({}, '2026-12-23');
  assert.match(r.text, /December Close Rate/); assert.match(r.html, /December Close Rate/);
  const slack = require('../lib/slack').tablePayload(r.subject, r.data, '').blocks[1];
  assert.equal(slack.rows[0].length, 7); assert.equal(slack.column_settings.length, 7);
});
