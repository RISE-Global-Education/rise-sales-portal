const { authorizeCron } = require('../../lib/auth');
const { json } = require('../../lib/http');
const sheetsync = require('../../lib/pm-sheetsync');

// Daily: compares the Google Sheet with the portal's spend entries. It only brings the Sheet's changes in when PM_SHEET_IMPORT=auto;
// otherwise it just looks (the Enter spend screen has the "Import changes" button). Never deletes anything.
module.exports = async (req, res) => {
  if (!authorizeCron(req, res)) return;
  try {
    const auto = process.env.PM_SHEET_IMPORT === 'auto', r = await sheetsync.run({ apply: auto });
    json(res, 200, { mode: auto ? 'import' : 'look only', status: r.status, counts: r.counts, applied: r.applied, done: r.done });
  } catch (e) { json(res, 500, { error: e.message }); }
};
