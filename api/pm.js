const { authorize } = require('../lib/auth');
const { json, query } = require('../lib/http');
const sheet = require('../lib/pm-sheet');
const crm = require('../lib/pm-hubspot');
const chg = require('../lib/pm-changes');
const { compute } = require('../lib/pm');
const cfg = require('../lib/pm-config');
const { today } = require('../lib/tz');

// Performance Marketing Insights. Every signed-in user can read (founders are read-only); editing arrives with the
// editor-only actions in later steps. GET ?from=YYYY-MM-DD&to=YYYY-MM-DD&platform=All|Meta|Google|OpenAI|Other&gran=day|week|month&zf=&zt= (zoom window for the charts)
module.exports = async (req, res) => {
  const user = await authorize(req, res);
  if (!user) return;
  try {
    if (req.method !== 'GET') return json(res, 405, { error: 'GET only' });
    const q = query(req), isDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d || '');
    const to = isDay(q.to) ? q.to : today(), from = isDay(q.from) ? q.from : cfg.FROM();
    if (from > to) return json(res, 400, { error: 'The start date is after the end date.' });
    const [s, h, ch] = await Promise.all([sheet.load(), crm.load(), chg.doc()]);
    const out = compute({
      sheetRows: s.rows, hs: h, from, to, platform: q.platform || 'All', gran: q.gran, changes: ch.entries, zoom: isDay(q.zf) && isDay(q.zt) ? [q.zf, q.zt] : null,
      sources: { sheet: { updatedAt: s.updatedAt, via: s.source, rows: s.rows.length }, hubspot: { updatedAt: h.updatedAt, contacts: h.contacts.length, won: h.won.length, open: h.open.length } },
    });
    if (q.trend === '1') return json(res, 200, { weekly: out.weekly, granularity: out.granularity, chartFrom: out.chartFrom, chartTo: out.chartTo, zoomed: out.zoomed, changeMarkers: out.changeMarkers }); // one card zoomed: only its trend
    json(res, 200, { ...out, access: user.pm });
  } catch (e) { json(res, e.status || 500, { error: e.message }); }
};
