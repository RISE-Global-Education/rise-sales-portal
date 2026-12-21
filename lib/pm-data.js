// Loads everything Performance Marketing needs in one go, so every endpoint (page, export, alerts) computes from the same inputs.
const sheet = require('./pm-sheet');
const crm = require('./pm-hubspot');
const chg = require('./pm-changes');
const meetings = require('./pm-meetings');
const ledger = require('./pm-ledger');
const { compute } = require('./pm');

async function load() {
  const [s, h, ch, meet, tags, adj, ov, actuals, disc] = await Promise.all([
    sheet.load(), crm.load(), chg.doc(), meetings.load().catch(() => ({ updatedAt: null, meetings: [], booked: [] })),
    ledger.list('pm-tags'), ledger.list('pm-adjustments'), ledger.overrides(), ledger.list('pm-actuals'), ledger.list('pm-discrepancies'),
  ]);
  return { s, h, ch, meet, tags, adj, ov, actuals, disc };
}

// compute() with the stored inputs filled in; `extra` = from, to, platform, gran, zoom, filters
function run(d, extra) {
  return compute({
    sheetRows: d.s.rows, hs: d.h, changes: d.ch.entries, meetings: d.meet.meetings, booked: d.meet.booked || [], tags: d.tags, adjustments: d.adj, overrides: d.ov.map, ...extra,
    sources: { sheet: { updatedAt: d.s.updatedAt, via: d.s.source, rows: d.s.rows.length }, hubspot: { updatedAt: d.h.updatedAt, contacts: d.h.contacts.length, won: d.h.won.length, open: d.h.open.length }, meetings: { updatedAt: d.meet.updatedAt, count: d.meet.meetings.length } },
  });
}

module.exports = { load, run };
