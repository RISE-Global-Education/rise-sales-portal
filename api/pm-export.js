const { authorize } = require('../lib/auth');
const { query } = require('../lib/http');
const exp = require('../lib/pm-export');
const cfg = require('../lib/pm-config');
const { today } = require('../lib/tz');

// CSV download. GET ?kind=monthly|campaigns|deals|leads&from=&to=&platform=   (leads = editors only: names and e-mails)
module.exports = async (req, res) => {
  const user = await authorize(req, res);
  if (!user) return;
  try {
    const q = query(req), isDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d || '');
    if (!exp.KINDS[q.kind]) { res.statusCode = 400; res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ error: 'Unknown export.' })); }
    if (exp.KINDS[q.kind] === 'edit' && user.pm !== 'edit') { res.statusCode = 403; res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ error: 'Only the marketing editors can download lead lists.' })); }
    const to = isDay(q.to) ? q.to : today(), from = isDay(q.from) ? q.from : cfg.FROM();
    const body = await exp.build(q.kind, { ...q, from, to });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="pm-${q.kind}-${from}-to-${to}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(body);
  } catch (e) { res.statusCode = e.status || 500; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ error: e.message })); }
};
