// Change Tracker (Performance Marketing): a log of campaign-level changes made on the ad platforms.
//
// Store key 'pm-changes' = { updatedAt, entries: [{ id, date, platform, campaign, type, what, reason, by, createdBy, createdAt, updatedAt,
//                                                    voided: null | { by, at, reason }, history: [{ at, by, before: {...fields} }] }] }
// Rules from the spec: entries keep an edit history, nothing is ever deleted (a wrong entry is marked void, with a reason),
// everyone signed in can read, only PM editors can write.
const crypto = require('crypto');
const store = require('./store');
const sheet = require('./pm-sheet');
const cfg = require('./pm-config');
const { today } = require('./tz');

const KEY = 'pm-changes';
const TYPES = ['Budget', 'Pause/Resume', 'Creative', 'Audience', 'Targeting', 'Bid Strategy', 'Landing Page', 'Other'];
const PLATFORMS = ['Meta', 'Google', 'OpenAI'];
const ALL = 'All campaigns'; // a change that applies to a whole platform
const FIELDS = ['date', 'platform', 'campaign', 'type', 'what', 'reason', 'by'];
const bad = (message) => Object.assign(new Error(message), { status: 400 });
const text = (v, max, label) => { const t = String(v ?? '').trim().replace(/[ \t]+/g, ' '); if (!t) throw bad(`${label} is required.`); if (t.length > max) throw bad(`${label} is too long (${max} characters at most).`); return t; };

async function doc() { const d = await store.get(KEY); return d && Array.isArray(d.entries) ? d : { updatedAt: null, entries: [] }; }

// platforms/campaigns that exist in the spend data, so a typo does not invent a campaign
async function known() {
  const { rows } = await sheet.load(), camps = {};
  for (const r of rows) (camps[r.platform] = camps[r.platform] || new Set()).add(r.campaign);
  return { platforms: [...new Set([...PLATFORMS, ...Object.keys(camps)])], campaigns: Object.fromEntries(Object.entries(camps).map(([p, s]) => [p, [...s].sort()])) };
}

async function clean(input, k) {
  const r = input || {}, date = String(r.date || '').trim();
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw bad('Pick a valid date.');
  if (date < cfg.FROM()) throw bad(`Tracking starts on ${cfg.FROM()}; that date is earlier.`);
  if (date > today()) throw bad('That date is in the future. Record a change on or after the day it was made.');
  const pl = String(r.platform || '').trim(), platform = k.platforms.find((p) => p.toLowerCase().replace(/\s+/g, '') === pl.toLowerCase().replace(/\s+/g, ''));
  if (!platform) throw bad(`Unknown platform "${pl}". Use ${k.platforms.join(', ')}.`);
  let campaign = text(r.campaign, 150, 'Campaign');
  if (campaign.toLowerCase() === ALL.toLowerCase()) campaign = ALL;
  else {
    const match = (k.campaigns[platform] || []).find((c) => sheet.campaignKey(c) === sheet.campaignKey(campaign));
    if (!match) throw bad(`"${campaign}" is not a ${platform} campaign in the spend data. Pick one from the list, or "${ALL}".`);
    campaign = match;
  }
  const type = TYPES.find((t) => t.toLowerCase() === String(r.type || '').trim().toLowerCase());
  if (!type) throw bad(`Pick a change type: ${TYPES.join(', ')}.`);
  return { date, platform, campaign, type, what: text(r.what, 1000, 'What changed'), reason: text(r.reason, 1000, 'Reason / hypothesis'), by: text(r.by, 80, 'Changed by') };
}

// create (no id) or edit (id). An edit keeps the previous version in the entry's history.
async function save(user, input) {
  const d = await doc(), fields = await clean(input, await known()), at = new Date().toISOString(), who = user.name || user.email;
  if (input && input.id) {
    const e = d.entries.find((x) => x.id === input.id);
    if (!e) throw bad('That entry is not there any more.');
    if (e.voided) throw bad('A void entry cannot be edited.');
    if (FIELDS.every((f) => e[f] === fields[f])) return { entry: e, unchanged: true };
    e.history = [...(e.history || []), { at, by: who, before: Object.fromEntries(FIELDS.map((f) => [f, e[f]])) }];
    Object.assign(e, fields, { updatedAt: at });
    d.updatedAt = at; await store.put(KEY, d); return { entry: e };
  }
  const e = { id: crypto.randomUUID(), ...fields, createdBy: who, createdAt: at, updatedAt: at, voided: null, history: [] };
  d.entries.push(e); d.updatedAt = at; await store.put(KEY, d); return { entry: e };
}

// nothing is deleted: a wrong entry is marked void, with a reason
async function voidEntry(user, id, reason) {
  const d = await doc(), e = d.entries.find((x) => x.id === id);
  if (!e) throw bad('That entry is not there any more.');
  if (e.voided) throw bad('That entry is already void.');
  e.voided = { by: user.name || user.email, at: new Date().toISOString(), reason: text(reason, 500, 'The reason for voiding') };
  d.updatedAt = e.voided.at; await store.put(KEY, d); return { entry: e };
}

async function list() {
  const d = await doc(), k = await known();
  return { entries: d.entries.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.createdAt < b.createdAt ? 1 : -1)), types: TYPES, ALL, ...k, updatedAt: d.updatedAt };
}

module.exports = { save, voidEntry, list, doc, clean, KEY, TYPES, ALL };
