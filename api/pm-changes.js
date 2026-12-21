const { authorize } = require('../lib/auth');
const { json, body } = require('../lib/http');
const changes = require('../lib/pm-changes');
const sheet = require('../lib/pm-sheet');
const crm = require('../lib/pm-hubspot');
const { compute } = require('../lib/pm');
const { today } = require('../lib/tz');

// Change Tracker for Performance Marketing. Everyone signed in can read; only the PM editors (Sanjay, Arth) can write.
// GET                                                              -> { entries, impact: { <id>: 7-days-before-vs-after }, types, platforms, campaigns, access }
// POST { action: 'save', id?, date, platform, campaign, type, what, reason, by } -> { entry }   (id = edit; the old version goes to the history)
// POST { action: 'void', id, reason }                                            -> { entry }   (nothing is deleted)
module.exports = async (req, res) => {
  const user = await authorize(req, res);
  if (!user) return;
  try {
    if (req.method === 'GET') {
      const l = await changes.list(), [s, h] = await Promise.all([sheet.load(), crm.load()]);
      const out = compute({ sheetRows: s.rows, hs: h, from: today(), to: today(), changes: l.entries });
      return json(res, 200, { ...l, impact: Object.fromEntries(out.changeImpact.map((x) => [x.id, x])), access: user.pm });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'GET or POST' });
    if (user.pm !== 'edit') return json(res, 403, { error: 'Only the marketing editors can change the Change Tracker.' });
    const b = await body(req);
    if (b.action === 'void') return json(res, 200, await changes.voidEntry(user, b.id, b.reason));
    if (b.action === 'save') return json(res, 200, await changes.save(user, b));
    return json(res, 400, { error: 'Unknown action.' });
  } catch (e) { json(res, e.status || 500, { error: e.message }); }
};
