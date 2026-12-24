// Ad spend entered in the portal (replaces updating the Daily Lead Tracker Excel / Google Sheet by hand).
//
// Store key 'pm-spend' = { updatedAt, rows: [{ date, platform, campaign, budget, spend, impressions, reach, clicks, leads, by, at }],
//                          log: [{ at, by, action, before, after }] }
// One row per day per platform per campaign (the same shape the tracker had). The first save copies whatever the old
// workbook import holds into this key, so history is kept and the workbook is not needed again.
// Only people with PM edit access (lib/pm-config.js pmAccess) may read the entry screen or change anything.
const store = require('./store');
const sheet = require('./pm-sheet');
const cfg = require('./pm-config');
const { today } = require('./tz');
const gsheet = require('./pm-gsheet');

const KEY = 'pm-spend', LOG_CAP = 1000;
const PLATFORMS = ['Meta', 'Google', 'OpenAI'];
const NUM = ['budget', 'spend', 'impressions', 'reach', 'clicks', 'leads'];
const INT = ['impressions', 'reach', 'clicks'];
const rowKey = (r) => `${r.date}|${r.platform}|${sheet.campaignKey(r.campaign)}`;
const bad = (message) => Object.assign(new Error(message), { status: 400 });

// the saved document, or (before the first save) the old workbook rows
async function doc() {
  const saved = await store.get(KEY);
  if (saved && Array.isArray(saved.rows)) return saved;
  const legacy = await sheet.legacy();
  return { updatedAt: null, rows: legacy.rows.map((r) => ({ date: r.date, platform: r.platform, campaign: r.campaign, budget: r.budget, spend: r.spend, impressions: r.impressions, reach: r.reach, clicks: r.clicks, leads: r.leads, by: 'Excel import', at: legacy.updatedAt })), log: [] };
}

// Cleans one entered row. Returns the row, or throws a 400 that says what is wrong with it (nothing is guessed).
function clean(input, existing) {
  const r = input || {};
  const date = String(r.date || '').trim(); let platform = String(r.platform || '').trim();
  let campaign = String(r.campaign || '').trim().replace(/\s+/g, ' ');
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00Z')) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw bad('Pick a valid date.');
  if (date < cfg.FROM()) throw bad(`Tracking starts on ${cfg.FROM()}; that date is earlier.`);
  if (date > today()) throw bad('That date is in the future. Spend can only be entered for today or earlier.');
  if (!platform) throw bad('Pick a platform.');
  // a typo must not quietly create a new platform: only the known ones (case does not matter)
  const allowed = [...new Set([...PLATFORMS, ...existing.map((x) => x.platform)])], match = allowed.find((p) => p.toLowerCase().replace(/\s+/g, '') === platform.toLowerCase().replace(/\s+/g, ''));
  // a brand-new platform (TikTok, LinkedIn ...) must be asked for on purpose (newPlatform: true); it then appears everywhere by itself
  if (!match && r.newPlatform === true) {
    if (!/^[A-Za-z][A-Za-z0-9 .&-]{1,29}$/.test(platform)) throw bad('A new platform name is 2 to 30 letters, numbers or spaces.');
    platform = platform.replace(/\s+/g, ' ');
  } else if (!match) throw bad(`Unknown platform "${platform}". Use ${allowed.join(', ')}, or add it as a new platform.`);
  else platform = match;
  if (!campaign) throw bad('Enter the campaign name.');
  if (campaign.length > 150) throw bad('The campaign name is too long.');
  // same campaign written with different capitals/spaces keeps the spelling already in use for that platform
  const known = existing.find((x) => x.platform === platform && sheet.campaignKey(x.campaign) === sheet.campaignKey(campaign));
  if (known) campaign = known.campaign;
  const out = { date, platform, campaign };
  for (const k of NUM) {
    const raw = r[k];
    if (raw === '' || raw == null) { if (k === 'spend') throw bad('Enter the amount spent (0 if the campaign did not run).'); out[k] = k === 'reach' ? null : 0; continue; }
    const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/[$,\s]/g, ''));
    if (!Number.isFinite(n) || n < 0) throw bad(`${k[0].toUpperCase() + k.slice(1)} must be a number, 0 or more.`);
    if (INT.includes(k) && !Number.isInteger(n)) throw bad(`${k[0].toUpperCase() + k.slice(1)} must be a whole number.`);
    out[k] = Math.round(n * 100) / 100;
  }
  if (out.spend > 500000) throw bad('That amount spent looks too large for one day. Check it.');
  if (out.impressions > 0 && out.clicks > out.impressions) throw bad('Clicks cannot be more than impressions.');
  return out;
}

// rows: array of entries. All are checked first; if any is wrong nothing is saved and the errors say which row.
async function upsert(user, rows, opts = {}) { // opts.mirror === false: do not write back to the Google Sheet (used when the rows came from it)
  if (!Array.isArray(rows) || !rows.length) throw bad('Nothing to save.');
  if (rows.length > 500) throw bad('Too many rows at once (500 at most).');
  const d = await doc(), byKey = new Map(d.rows.map((r) => [rowKey(r), r])), errors = [], next = [];
  rows.forEach((r, i) => { try { next.push(clean(r, d.rows)); } catch (e) { errors.push({ row: i + 1, message: e.message }); } });
  if (errors.length) throw Object.assign(bad(errors.length === 1 ? `Row ${errors[0].row}: ${errors[0].message}` : `${errors.length} rows have problems. First: row ${errors[0].row}: ${errors[0].message}`), { errors });
  const at = new Date().toISOString(), log = d.log || []; let added = 0, changed = 0;
  for (const n of next) {
    const k = rowKey(n), old = byKey.get(k), saved = { ...n, by: user.name || user.email, at };
    if (old) {
      const same = NUM.every((f) => (old[f] ?? null) === (saved[f] ?? null));
      if (same) continue;
      const before = pick(old); Object.assign(old, saved); changed++; log.push({ at, by: saved.by, action: 'changed', before, after: pick(saved) });
    } else { d.rows.push(saved); byKey.set(k, saved); added++; log.push({ at, by: saved.by, action: 'added', before: null, after: pick(saved) }); }
  }
  if (!added && !changed) return { added, changed, unchanged: next.length, sheet: opts.mirror === false ? { status: 'off' } : await gsheet.mirror(() => gsheet.syncRows(next)) }; // saving again retries a failed Sheet write
  d.updatedAt = at; d.log = log.slice(-LOG_CAP);
  await store.put(KEY, d);
  return { added, changed, unchanged: next.length - added - changed, sheet: opts.mirror === false ? { status: 'off' } : await gsheet.mirror(() => gsheet.syncRows(next)) };
}
const pick = (r) => (r ? Object.fromEntries(['date', 'platform', 'campaign', ...NUM].map((k) => [k, r[k]])) : null);

async function remove(user, r) {
  const d = await doc(), k = rowKey({ date: r && r.date, platform: r && r.platform, campaign: r && r.campaign }), i = d.rows.findIndex((x) => rowKey(x) === k);
  if (i < 0) throw bad('That entry is not there any more.');
  const [old] = d.rows.splice(i, 1), at = new Date().toISOString();
  d.updatedAt = at; d.log = [...(d.log || []), { at, by: user.name || user.email, action: 'deleted', before: pick(old), after: null }].slice(-LOG_CAP);
  await store.put(KEY, d);
  return { ok: true, sheet: await gsheet.mirror(() => gsheet.clearRow(old)) };
}

// what the entry screen needs: recent rows, the campaign names already in use, and the last day entered per platform
async function overview(from, to, f = {}) {
  const d = await doc(), all = d.rows.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.platform.localeCompare(b.platform) || a.campaign.localeCompare(b.campaign)));
  const campaigns = {}, lastDay = {};
  for (const r of all) { (campaigns[r.platform] = campaigns[r.platform] || new Set()).add(r.campaign); if (!lastDay[r.platform] || r.date > lastDay[r.platform]) lastDay[r.platform] = r.date; }
  // filters of the entry screen: platform and entered-by must match exactly, campaign ignores capitals and spacing, the search text looks in date, platform, campaign and who entered it
  const norm = (x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim(), q = norm(f.q), camp = norm(f.campaign);
  const inRange = all.filter((r) => (!from || r.date >= from) && (!to || r.date <= to) && (!f.platform || r.platform === f.platform) && (!camp || norm(r.campaign) === camp) && (!f.by || r.by === f.by)
    && (!q || norm([r.date, r.platform, r.campaign, r.by].join(' ')).includes(q)));
  return {
    rows: inRange.slice(0, 400), total: inRange.length,
    platforms: [...new Set([...PLATFORMS, ...Object.keys(campaigns)])],
    campaigns: Object.fromEntries(Object.entries(campaigns).map(([p, s]) => [p, [...s].sort()])),
    people: [...new Set(all.map((r) => r.by).filter(Boolean))].sort(),
    lastDay, today: today(), updatedAt: d.updatedAt, log: (d.log || []).slice(-40).reverse(), saved: !!d.updatedAt,
  };
}

module.exports = { upsert, remove, overview, clean, doc, rowKey, KEY, PLATFORMS };
