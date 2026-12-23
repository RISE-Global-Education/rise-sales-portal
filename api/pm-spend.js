const { authorize } = require('../lib/auth');
const { json, body, query } = require('../lib/http');
const spend = require('../lib/pm-spend');

// Ad spend entry for Performance Marketing (replaces updating the Excel/Google Sheet). Editors only (PM_EDITORS: Sanjay, Arth).
// GET  ?from=YYYY-MM-DD&to=YYYY-MM-DD       -> { rows, campaigns, lastDay, log, ... }
// POST { action: 'save', rows: [{ date, platform, campaign, budget, spend, impressions, reach, clicks, leads }] } -> { added, changed, unchanged }
// POST { action: 'delete', date, platform, campaign }                                                           -> { ok: true }
module.exports = async (req, res) => {
  const user = await authorize(req, res);
  if (!user) return;
  try {
    if (user.pm !== 'edit') return json(res, 403, { error: 'Only the marketing editors can enter spend.' });
    if (req.method === 'GET') { const q = query(req), day = (d) => (/^\d{4}-\d\d-\d\d$/.test(d || '') ? d : null); const t = (x) => String(x || '').slice(0, 120); return json(res, 200, await spend.overview(day(q.from), day(q.to), { platform: t(q.platform), campaign: t(q.campaign), by: t(q.by), q: t(q.q) })); }
    if (req.method !== 'POST') return json(res, 405, { error: 'GET or POST' });
    const b = await body(req);
    if (b.action === 'delete') return json(res, 200, await spend.remove(user, b));
    if (b.action === 'save') return json(res, 200, await spend.upsert(user, b.rows));
    return json(res, 400, { error: 'Unknown action.' });
  } catch (e) { json(res, e.status || 500, { error: e.message, errors: e.errors }); }
};
