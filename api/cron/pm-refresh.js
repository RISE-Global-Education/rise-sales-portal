const { authorizeCron } = require('../../lib/auth');
const { json } = require('../../lib/http');
const crm = require('../../lib/pm-hubspot');

// Daily cron for Performance Marketing Insights: re-reads the HubSpot side. (The tracker side is read when its
// Google Sheet connection is added; until then it is imported from the downloaded workbook.)
module.exports = async (req, res) => {
  if (!authorizeCron(req, res)) return;
  try { json(res, 200, await crm.refresh()); }
  catch (e) { json(res, 500, { error: e.message }); }
};
