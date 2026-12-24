// Sheet -> portal check for the spend entries (the other direction of lib/pm-gsheet.js).
// Sanjay may type into the Daily Lead Tracker Sheet; this compares the Sheet with the portal's own record and, only when asked, brings the Sheet's changes in.
//
// To tell "the Sheet changed" from "the portal changed" it keeps the values of the last time both agreed (store key pm-sheet-sync, `base`):
//   row only in the Sheet, never synced        -> ADD to the portal
//   Sheet differs, portal still = last synced  -> UPDATE the portal from the Sheet
//   portal differs, Sheet still = last synced  -> nothing to import (the portal push to the Sheet probably failed: shown as "portal ahead")
//   both differ, or differ and never synced     -> CONFLICT: nothing is overwritten, it is listed so a person decides
//   row in the portal, gone from the Sheet      -> shown, never deleted (nor is a row the portal deleted)
// Nothing is deleted by this check, and rows brought in are not written back to the Sheet.
const store = require('./store');
const spend = require('./pm-spend');
const gsheet = require('./pm-gsheet');
const sheet = require('./pm-sheet');

const KEY = 'pm-sheet-sync', ALL = ['budget', 'spend', 'impressions', 'reach', 'clicks', 'leads'];
const num = (v) => (v == null || v === '' ? 0 : v); // a blank number and 0 are the same thing here (also for Reach)
const same = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 0.005);
const pick = (r, fields) => Object.fromEntries(fields.map((f) => [f, num(r[f], f)]));
const differs = (a, b, fields) => fields.filter((f) => !same(a[f], b[f]));

// tabs: gsheet.readSheet() result; portal: the saved rows; base: { key: {values} } from the last agreement
function plan({ tabs, portal, base = {} }) {
  const items = [], newBase = { ...base }, pMap = new Map(portal.map((r) => [spend.rowKey(r), r])), seen = new Set(), problems = [];
  const platforms = new Set();
  for (const t of tabs) {
    if (t.error) { problems.push(`${t.tab}: ${t.error}`); continue; }
    platforms.add(t.platform);
    const inTab = new Map();
    for (const e of t.entries) { const k = spend.rowKey(e); if (inTab.has(k)) inTab.get(k).dup = true; else inTab.set(k, { e }); }
    for (const [k, { e, dup }] of inTab) {
      seen.add(k);
      const label = { key: k, date: e.date, platform: e.platform, campaign: e.campaign, row: e.row, tab: t.tab };
      if (dup) { items.push({ ...label, type: 'duplicate', note: 'The Sheet has this campaign twice on this day; fix the Sheet first.' }); continue; }
      const bad = t.fields.find((f) => typeof e[f] === 'string');
      if (bad) { items.push({ ...label, type: 'invalid', note: `${bad} in the Sheet is not a number ("${e[bad]}").` }); continue; }
      const sv = pick(e, t.fields), p = pMap.get(k), b = base[k];
      if (!p) { items.push(b ? { ...label, type: 'portal-deleted', note: 'Deleted in the portal, still in the Sheet. Not brought back.' } : { ...label, type: 'add', sheet: sv }); continue; }
      const pv = pick(p, t.fields), d = differs(sv, pv, t.fields);
      if (!d.length) { newBase[k] = pick(p, ALL); continue; } // they agree: remember it
      const detail = Object.fromEntries(d.map((f) => [f, { sheet: sv[f], portal: pv[f] }]));
      if (!b) { items.push({ ...label, type: 'conflict', fields: detail, note: 'Different, and never compared before. Nothing is changed.' }); continue; }
      const sheetMoved = differs(sv, b, t.fields).length > 0, portalMoved = differs(pv, b, t.fields).length > 0;
      if (sheetMoved && !portalMoved) items.push({ ...label, type: 'update', sheet: sv, fields: detail });
      else if (!sheetMoved && portalMoved) items.push({ ...label, type: 'portal-ahead', fields: detail, note: 'The portal has newer numbers; the Sheet was not updated. Save the entry again to retry.' });
      else items.push({ ...label, type: 'conflict', fields: detail, note: 'Changed in both places. Nothing is changed.' });
    }
  }
  // portal rows of a platform that has a tab but are not in it
  let portalOnly = 0;
  for (const [k, p] of pMap) if (platforms.has(p.platform) && !seen.has(k)) {
    portalOnly++;
    if (base[k] && portalOnly <= 100) items.push({ key: k, date: p.date, platform: p.platform, campaign: p.campaign, type: 'sheet-deleted', note: 'In the portal, removed from the Sheet. Not deleted here.' });
  }
  const counts = {}; for (const i of items) counts[i.type] = (counts[i.type] || 0) + 1;
  counts.portalOnly = portalOnly; counts.skipped = tabs.reduce((a, t) => a + (t.skipped || 0), 0);
  return { items, counts, newBase, problems, importable: items.filter((i) => i.type === 'add' || i.type === 'update').length };
}

const trim = (items) => items.slice(0, 300);

// apply = false: only look. apply = true: bring the 'add' and 'update' rows in and remember the agreed state.
async function run({ apply = false, user } = {}) {
  if (!gsheet.enabled()) return { status: 'off', message: 'The Google Sheet link is not set up (PM_SHEET_WEBHOOK_URL / GOOGLE_SERVICE_ACCOUNT_JSON).' };
  const [tabs, doc, state] = await Promise.all([gsheet.readSheet(), spend.doc(), store.get(KEY)]);
  const base = (state && state.base) || {}, p = plan({ tabs, portal: doc.rows, base });
  const report = { status: 'ok', at: new Date().toISOString(), applied: false, counts: p.counts, importable: p.importable, problems: p.problems, items: trim(p.items) };
  if (!apply) return { ...report, lastApplied: state && state.last };
  const sheetBy = { name: 'Google Sheet sync', email: '' }, rows = [], rowItems = [];
  for (const i of p.items) if (i.type === 'add' || i.type === 'update') {
    const e = tabs.flatMap((t) => t.entries).find((x) => spend.rowKey(x) === i.key);
    try { rows.push(spend.clean({ date: e.date, platform: e.platform, campaign: e.campaign, ...Object.fromEntries(ALL.map((f) => [f, e[f] == null ? '' : e[f]])) }, doc.rows)); rowItems.push(i); }
    catch (err) { i.type = 'invalid'; i.note = err.message; }
  }
  let added = 0, changed = 0;
  for (let n = 0; n < rows.length; n += 400) { const r = await spend.upsert(sheetBy, rows.slice(n, n + 400), { mirror: false }); added += r.added; changed += r.changed; }
  for (const r of rows) p.newBase[spend.rowKey(r)] = pick(r, ALL);
  const counts = {}; for (const i of p.items) counts[i.type] = (counts[i.type] || 0) + 1; counts.portalOnly = p.counts.portalOnly; counts.skipped = p.counts.skipped;
  const last = { at: report.at, by: (user && (user.name || user.email)) || 'cron', added, changed, left: p.items.filter((i) => !['add', 'update'].includes(i.type)).length };
  await store.put(KEY, { base: p.newBase, last });
  return { ...report, applied: true, counts, importable: 0, items: trim(p.items.filter((i) => !rowItems.includes(i))), done: { added, changed }, lastApplied: last };
}

module.exports = { plan, run, KEY };
