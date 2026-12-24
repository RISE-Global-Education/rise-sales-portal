const { authorize } = require('../lib/auth');
const { json, body } = require('../lib/http');
const sheetsync = require('../lib/pm-sheetsync');

// Sheet -> portal check for the spend entries. Editors only.
// GET                      -> what differs between the Google Sheet and the portal (nothing is changed)
// POST { action: 'apply' } -> bring the Sheet's new and changed rows in (nothing is ever deleted; conflicts are only listed)
module.exports = async (req, res) => {
  const user = await authorize(req, res);
  if (!user) return;
  try {
    if (user.pm !== 'edit') return json(res, 403, { error: 'Only the marketing editors can use this.' });
    if (req.method === 'GET') return json(res, 200, await sheetsync.run({ apply: false }));
    if (req.method !== 'POST') return json(res, 405, { error: 'GET or POST' });
    const b = await body(req);
    if (b.action !== 'apply') return json(res, 400, { error: 'Unknown action.' });
    return json(res, 200, await sheetsync.run({ apply: true, user }));
  } catch (e) { json(res, e.status || 500, { error: e.message }); }
};
