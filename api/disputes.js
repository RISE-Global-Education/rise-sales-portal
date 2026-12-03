const { authorize } = require('../lib/auth');
const { json, body } = require('../lib/http');
const disputes = require('../lib/disputes');
const notify = require('../lib/notify');
const service = require('../lib/service');
const { mayRaiseOn } = require('../lib/scope');

// Signed-in users only.
// GET -> every discrepancy, each with canResolve for this user (resolving is by rank, see lib/config.js).
// POST { action: 'raise', ... }        any user          -> e-mails Yash (DISPUTE_NOTIFY_TO)
// POST { action: 'comment', id, message, files }  Yash / the deal's rep / the raiser -> e-mails Yash
// POST { action: 'edit', id, reason, details, link }  the raiser, while open;  { action: 'edit', id, comment, message }  the comment's author
// POST { action: 'resolve', id, decision: accepted|rejected|open, note }   Yash / Shreyans (RESOLVERS), any time -> e-mails Yash
// Every discrepancy e-mail goes only to Yash, in one thread per day raised (see lib/notify.js).
module.exports = async (req, res) => {
  const user = await authorize(req, res);
  if (!user) return;
  try {
    if (req.method === 'GET') return json(res, 200, { disputes: disputes.visibleTo(user, await disputes.list()), reasons: disputes.REASONS });
    if (req.method !== 'POST') return json(res, 405, { error: 'GET or POST' });
    const b = await body(req);
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const portal = process.env.PORTAL_URL || (host ? `${/^localhost|^127\./.test(host) ? 'http' : 'https'}://${host}/#disputes` : '');
    // e-mails are sent before replying: on Vercel the function may be frozen as soon as the response goes out
    if (b.action === 'comment') {
      const { dispute, comment } = await disputes.comment(user, b);
      return json(res, 200, { comment, notified: (await notify.send('comment', dispute, user, { comment }, portal)).sent });
    }
    if (b.action === 'edit') return json(res, 200, { dispute: await disputes.edit(user, b) });
    if (b.action === 'resolve') {
      const dispute = await disputes.resolve(user, b);
      return json(res, 200, { dispute, notified: (await notify.send('resolved', dispute, user, {}, portal)).sent });
    }
    // a rep can raise from a deal row only on their own deal (heads can raise on any)
    if (b.dealId && !mayRaiseOn(user, b.dealId, (((await service.snapshot()) || {}).data || {}).wins)) return json(res, 403, { error: 'You can only raise a discrepancy on your own deals.' });
    const dispute = await disputes.raise(user, b);
    return json(res, 200, { dispute, notified: (await notify.send('raised', dispute, user, {}, portal)).sent });
  } catch (e) { json(res, e.status || 500, { error: e.message }); }
};
