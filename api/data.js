const { authorize, sso } = require('../lib/auth');
const { json, query } = require('../lib/http');
const service = require('../lib/service');
const spam = require('../lib/spam');
const checkins = require('../lib/checkins');
const feedback = require('../lib/feedback');
const disputes = require('../lib/disputes');
const { scopeDeals } = require('../lib/scope');

module.exports = async (req, res) => {
  const user = await authorize(req, res);
  if (!user) return;
  try {
    const q = query(req);
    const [data, spamChecks, checkinList, feedbackList] = await Promise.all([service.getData(q), spam.list(q.from, q.to), checkins.list(q.from, q.to), feedback.list(user)]);
    // discrepancies: computed from all of them (accepted ones verify deals for everyone), but each person is only sent
    // every discrepancy (read-only; each carries canResolve for this user)
    if (data.disputesRaw) {
      const mine = disputes.visibleTo(user, data.disputesRaw), ids = new Set(mine.map((d) => d.id));
      data.disputesRaw = mine;
      data.disputes = (data.disputes || []).filter((r) => ids.has(r.Thread));
    }
    json(res, 200, { ...scopeDeals(user, data), spam: spamChecks, checkins: checkinList, feedback: feedbackList, me: user, portalUrl: sso.enabled ? sso.portalUrl : null });
  }
  catch (e) { json(res, 500, { error: e.message }); }
};
