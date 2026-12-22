const { authorize } = require('../lib/auth');
const { json, query } = require('../lib/http');
const data = require('../lib/pm-data');
const { timeBands } = require('../lib/pm-time');
const cfg = require('../lib/pm-config');
const { today } = require('../lib/tz');

// Time Band Analysis. Everyone signed in can read.
// GET ?from=&to=&geo=India|USA|ROW&source=Meta|Google|HOSA|NSHSS|Organic / other&country=&min=<least leads for a band to be ranked>
module.exports = async (req, res) => {
  const user = await authorize(req, res);
  if (!user) return;
  try {
    if (req.method !== 'GET') return json(res, 405, { error: 'GET only' });
    const q = query(req), isDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d || '');
    const to = isDay(q.to) ? q.to : today(), from = isDay(q.from) ? q.from : cfg.FROM();
    if (from > to) return json(res, 400, { error: 'The start date is after the end date.' });
    const d = await data.load();
    const min = Math.max(1, Math.min(500, Number(q.min) || Number(process.env.PM_TIME_MIN_LEADS) || 20));
    const out = timeBands({ contacts: d.h.contacts, deals: d.h.deals, sheetRows: d.s.rows, from, to, geo: q.geo, source: q.source || '', country: q.country || '', minLeads: min });
    json(res, 200, { ...out, hubspotUpdatedAt: d.h.updatedAt });
  } catch (e) { json(res, e.status || 500, { error: e.message }); }
};
