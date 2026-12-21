const { authorizeCron } = require('../../lib/auth');
const { json, query } = require('../../lib/http');
const alerts = require('../../lib/pm-alerts');

// Daily: e-mails the alerts that are new (the same one is not repeated for a few days). ?kind=weekly sends Monday's summary.
// ?dry=1 (or REPORTS_ENABLED=false) only says what would be sent.
module.exports = async (req, res) => {
  if (!authorizeCron(req, res)) return;
  try { const q = query(req); json(res, 200, await alerts.run({ kind: q.kind === 'weekly' ? 'weekly' : 'alerts', dry: q.dry === '1' })); }
  catch (e) { json(res, 500, { error: e.message }); }
};
