// Daily Lead Tracker -> one normalised row per day per campaign.
// The tracker has one tab per ad platform ("Meta Daily Tracker", "Google Daily Tracker", "Open Ai"), each with a title block,
// a TOTALS row, a header row (the one that starts with "Date") and then the daily rows. Columns differ a little by platform
// (Meta has Reach and "Link Clicks"; Google and OpenAI have "Clicks"), so columns are found by header NAME, not position.
// A tab for a platform nobody has seen before is picked up automatically: it becomes its own platform.
//
// Where the raw tabs come from: the store key 'pm-sheet' = { updatedAt, source, tabs: { <tab name>: [[cell, ...], ...] } }.
// Today it is filled from the downloaded workbook (scripts/import-tracker.py). Reading the live Google Sheet is a later step.
const store = require('./store');

const KEY = 'pm-sheet';
const isDay = (d) => /^\d{4}-\d\d-\d\d/.test(String(d || ''));
const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[$,%\s]/g, '')); return Number.isFinite(n) ? n : null; };

// platform of a tab, from its name
function platformOf(tabName) {
  const t = String(tabName || '');
  if (/meta|facebook|instagram/i.test(t)) return 'Meta';
  if (/google/i.test(t)) return 'Google';
  if (/open\s*-?\s*ai|chat\s*-?\s*gpt/i.test(t)) return 'OpenAI';
  return t.replace(/daily|tracker/gi, '').replace(/\s+/g, ' ').trim() || 'Other paid';
}

// header text -> the field it holds (first match wins; the auto-calculated columns are never read, they are recomputed)
const FIELDS = [
  ['date', /^date$/i],
  ['campaign', /^campaign/i],
  ['budget', /daily budget/i],
  ['spend', /amount spent|^spend/i],
  ['impressions', /^impressions/i],
  ['reach', /^reach/i],
  ['clicks', /^(link )?clicks/i],
  ['leads', /^leads/i],
];

function columns(header) {
  const col = {};
  header.forEach((h, i) => {
    const text = String(h ?? '').trim();
    if (!text || /\(auto\)/i.test(text)) return;
    for (const [f, re] of FIELDS) if (!(f in col) && re.test(text)) { col[f] = i; break; }
  });
  return col;
}

// tabs: { name: [[cell...]...] } -> [{ date, platform, tab, campaign, budget, spend, impressions, reach, clicks, leads }]
function normalizeTabs(tabs) {
  const out = [];
  for (const [name, grid] of Object.entries(tabs || {})) {
    const h = (grid || []).findIndex((r) => String(r && r[0]).trim().toLowerCase() === 'date');
    if (h < 0) continue;
    const col = columns(grid[h]);
    if (col.date == null || col.campaign == null || col.spend == null) continue; // not a tracker tab
    const platform = platformOf(name);
    for (const r of grid.slice(h + 1)) {
      const date = String(r[col.date] ?? '').slice(0, 10), campaign = String(r[col.campaign] ?? '').trim();
      if (!isDay(date) || !campaign) continue; // pre-filled future days and blank rows have no campaign
      const spend = num(r[col.spend]);
      if (spend == null) continue; // nothing recorded for that day
      out.push({
        date, platform, tab: name, campaign,
        budget: num(r[col.budget]) ?? 0, spend,
        impressions: num(r[col.impressions]) ?? 0, reach: col.reach != null ? num(r[col.reach]) ?? 0 : null,
        clicks: num(r[col.clicks]) ?? 0, leads: num(r[col.leads]) ?? 0,
      });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.platform.localeCompare(b.platform) || a.campaign.localeCompare(b.campaign)));
}

// campaign names are matched case-insensitively with spaces collapsed ("LEADS_US_IF_061026_STATIC" = "leads_us_if_061026_static")
const campaignKey = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

// the old import of the downloaded workbook (only used until the first save in the portal, and for seeding)
async function legacy() {
  const raw = await store.get(KEY);
  if (!raw) return { rows: [], updatedAt: null, source: null };
  return { rows: normalizeTabs(raw.tabs), updatedAt: raw.updatedAt || null, source: raw.source || null };
}

// The spend rows every number is computed from: what was entered in the portal (store key 'pm-spend') once it exists,
// otherwise the imported workbook.
async function load() {
  const saved = await store.get('pm-spend');
  if (saved && Array.isArray(saved.rows) && saved.updatedAt) {
    const rows = saved.rows.map((r) => ({ ...r, tab: r.platform })).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.platform.localeCompare(b.platform) || a.campaign.localeCompare(b.campaign)));
    return { rows, updatedAt: saved.updatedAt, source: 'entered in the portal' };
  }
  return legacy();
}

module.exports = { normalizeTabs, platformOf, columns, campaignKey, load, legacy, KEY };
