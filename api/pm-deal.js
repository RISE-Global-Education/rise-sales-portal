const { authorize } = require('../lib/auth');
const { json, query } = require('../lib/http');
const hubspot = require('../lib/hubspot');
const cfg = require('../lib/pm-config');
const { dayOf } = require('../lib/tz');
const store = require('../lib/store');

// One deal's story, read live from HubSpot (read-only): every stage it moved through, with the day, plus the student's details.
// GET ?id=<deal id>
module.exports = async (req, res) => {
  const user = await authorize(req, res);
  if (!user) return;
  try {
    const id = String(query(req).id || '').trim();
    if (!/^\d{1,20}$/.test(id)) return json(res, 400, { error: 'Give a deal id.' });
    const [hist, base] = await Promise.all([hubspot.dealHistory([id]), store.get('hs-base')]);
    const names = {};
    for (const [k, s] of Object.entries((base && base.stages) || {})) names[k] = (s && (s.label || s.name)) || s;
    names[cfg.STAGE.closedWon] = names[cfg.STAGE.closedWon] || 'Closed Won'; names[cfg.STAGE.applicationFilled] = names[cfg.STAGE.applicationFilled] || 'Application Filled'; names[cfg.STAGE.acceptanceSent] = names[cfg.STAGE.acceptanceSent] || 'Acceptance Sent';
    const stages = (hist[id] || []).sort((a, b) => a.ts - b.ts).map((h) => ({ stage: names[h.stage] || h.stage, day: dayOf(h.ts), ts: h.ts }));
    json(res, 200, { id, stages });
  } catch (e) { json(res, e.status || 500, { error: e.message }); }
};
