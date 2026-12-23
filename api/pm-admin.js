const { authorize } = require('../lib/auth');
const { json, body, query } = require('../lib/http');
const data = require('../lib/pm-data');
const ledger = require('../lib/pm-ledger');
const { health } = require('../lib/pm-health');
const alerts = require('../lib/pm-alerts');
const service = require('../lib/service');
const mailer = require('../lib/mailer');
const cfg = require('../lib/pm-config');
const { today, addDays } = require('../lib/tz');

// The editor-kept lists and the health page of Performance Marketing. One endpoint, one `kind` each.
//   GET ?kind=tags|adjustments|attribution|actuals|discrepancies|health     everyone signed in can read
//   POST { kind, action, ... }                                               editors only (a discrepancy can be raised by anybody)
//     tags:          add {items:[{email,tag,value?,note?}]} | update {id,status?,tag?,value?,note?} | void {id,reason}
//     adjustments:   add {type,amount,date?,platform|dealId,note?} | void {id,reason}
//     attribution:   set {dealId,platform,campaign?,reason} | clear {dealId,reason}
//     actuals:       add {platform,from,to,spend,note?} | void {id,reason}
//     discrepancies: raise {area,platform?,message} (anyone) | resolve {id,status,resolution?} | void {id,reason}
const KEY = { tags: 'pm-tags', adjustments: 'pm-adjustments', actuals: 'pm-actuals', discrepancies: 'pm-discrepancies' };

module.exports = async (req, res) => {
  const user = await authorize(req, res);
  if (!user) return;
  try {
    const edit = user.pm === 'edit';
    if (req.method === 'GET') {
      const q = query(req), kind = q.kind;
      if (kind === 'health') {
        const d = await data.load(), t = today(), from = q.from || cfg.FROM(), to = q.to || t;
        const snap = await service.snapshot(), pm = data.run(d, { from, to });
        const checks = health({ rows: d.s.rows, hs: d.h, meet: d.meet, actuals: d.actuals, salesWins: ((snap && snap.data && snap.data.wins) || []).map((w) => ({ id: w.id, name: w.name, closedDate: w.closedDate })), discrepancies: d.disc, from, to, pm });
        return json(res, 200, { checks, alerts: alerts.evaluate(d), roasTarget: Number(process.env.PM_ROAS_TARGET || 0), tolerance: Number(process.env.PM_ADS_TOLERANCE_PCT || 5), recipients: alerts.TO(), access: user.pm, platforms: pm.platforms, areas: ledger.AREAS, actuals: d.actuals, discrepancies: d.disc });
      }
      if (kind === 'attribution') {
        const d = await data.load(), pm = data.run(d, { from: cfg.FROM(), to: today() });
        return json(res, 200, { overrides: d.ov.map, candidates: pm.unattributed, platforms: pm.platforms, access: user.pm });
      }
      if (KEY[kind]) {
        const d = await data.load();
        const extra = kind === 'tags' ? { tags: ledger.TAGS, statuses: ledger.TAG_STATUS, defaultValue: cfg.EXPECTED_VALUE, matched: data.run(d, { from: cfg.FROM(), to: today() }).payLaterList } : kind === 'adjustments' ? { types: ledger.ADJ, platforms: data.run(d, { from: today(), to: today() }).platforms, deals: d.h.won.map((w) => ({ id: w.id, name: w.name })) } : kind === 'actuals' ? { platforms: data.run(d, { from: today(), to: today() }).platforms } : { areas: ledger.AREAS };
        return json(res, 200, { entries: await ledger.list(KEY[kind]), access: user.pm, ...extra });
      }
      return json(res, 400, { error: 'Unknown list.' });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'GET or POST' });
    const b = await body(req), kind = b.kind, act = b.action;
    if (kind === 'discrepancies' && act === 'raise') {
      const entry = await ledger.raise(user, b);
      // tell the marketing editors and the founders (PM_ALERT_MARKETING / _SALES / _FOUNDERS); never from a local test run (REPORTS_ENABLED=false) or without SMTP
      let notified = 0;
      if (process.env.REPORTS_ENABLED !== 'false' && mailer.configured()) {
        const list = alerts.discrepancyTo();
        await mailer.send(list.join(','), `Performance Marketing discrepancy: ${entry.area}`, `<p><b>${entry.area}</b>${entry.platform ? ' (' + entry.platform + ')' : ''} raised by ${entry.createdBy}</p><p>${String(entry.message).replace(/[<>&]/g, '')}</p>`, `${entry.area}: ${entry.message}`);
        notified = list.length;
      }
      return json(res, 200, { entry, notified });
    }
    if (!edit) return json(res, 403, { error: 'Only the marketing editors can change this.' });
    if (kind === 'tags') {
      if (act === 'add') return json(res, 200, await ledger.addTags(user, b.items));
      if (act === 'update') return json(res, 200, { entry: await ledger.updateTag(user, b) });
      if (act === 'void') return json(res, 200, { entry: await ledger.voidEntry('pm-tags')(user, b) });
    }
    if (kind === 'adjustments' || kind === 'actuals' || kind === 'attribution') {
      const d = await data.load(), k = { platforms: data.run(d, { from: today(), to: today() }).platforms, deals: d.h.won };
      if (kind === 'adjustments' && act === 'add') return json(res, 200, { entry: await ledger.addAdjustment(user, b, k) });
      if (kind === 'adjustments' && act === 'void') return json(res, 200, { entry: await ledger.voidEntry('pm-adjustments')(user, b) });
      if (kind === 'actuals' && act === 'add') return json(res, 200, { entry: await ledger.addActual(user, b, k) });
      if (kind === 'actuals' && act === 'void') return json(res, 200, { entry: await ledger.voidEntry('pm-actuals')(user, b) });
      if (kind === 'attribution' && act === 'set') return json(res, 200, { override: await ledger.setOverride(user, b, k) });
      if (kind === 'attribution' && act === 'clear') return json(res, 200, { override: await ledger.clearOverride(user, b) });
    }
    if (kind === 'discrepancies') {
      if (act === 'resolve') return json(res, 200, { entry: await ledger.resolve(user, b) });
      if (act === 'void') return json(res, 200, { entry: await ledger.voidEntry('pm-discrepancies')(user, b) });
    }
    return json(res, 400, { error: 'Unknown action.' });
  } catch (e) { json(res, e.status || 500, { error: e.message }); }
};
