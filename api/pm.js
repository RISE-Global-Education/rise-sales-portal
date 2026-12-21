const { authorize } = require('../lib/auth');
const { json, query } = require('../lib/http');
const data = require('../lib/pm-data');
const cfg = require('../lib/pm-config');
const { today } = require('../lib/tz');

// Performance Marketing Insights. Every signed-in user can read (founders are read-only); editing arrives with the
// editor-only actions in later steps. GET ?from=YYYY-MM-DD&to=YYYY-MM-DD&platform=All|Meta|Google|OpenAI|Other&gran=day|week|month&zf=&zt= (zoom window for the charts) &campaign=&country=&grade=&status=&owner= (filters)
module.exports = async (req, res) => {
  const user = await authorize(req, res);
  if (!user) return;
  try {
    if (req.method !== 'GET') return json(res, 405, { error: 'GET only' });
    const q = query(req), isDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d || '');
    const to = isDay(q.to) ? q.to : today(), from = isDay(q.from) ? q.from : cfg.FROM();
    if (from > to) return json(res, 400, { error: 'The start date is after the end date.' });
    const d = await data.load();
    const out = data.run(d, { from, to, platform: q.platform || 'All', gran: q.gran, zoom: isDay(q.zf) && isDay(q.zt) ? [q.zf, q.zt] : null,
      filters: { campaign: q.campaign, country: q.country, grade: q.grade, status: q.status, owner: q.owner } });
    if (q.trend === '1') return json(res, 200, { weekly: out.weekly, granularity: out.granularity, chartFrom: out.chartFrom, chartTo: out.chartTo, zoomed: out.zoomed, changeMarkers: out.changeMarkers }); // one card zoomed: only its trend
    json(res, 200, { ...out, access: user.pm });
  } catch (e) { json(res, e.status || 500, { error: e.message }); }
};
