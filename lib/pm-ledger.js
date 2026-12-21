// Small editor-kept lists for Performance Marketing, one store key each. Nothing is ever deleted: a wrong row is voided with a reason.
//   pm-tags         pay-later leads ("Will Pay Later" / "Might Be Interested Later") with a status that moves on
//   pm-overrides    manual attribution of a Closed Won deal to a platform/campaign (admin), with the reason
//   pm-adjustments  refunds, reversals and outstanding revenue
//   pm-actuals      what the ad platform's own dashboard says was spent over a period (to check the tracker against)
//   pm-discrepancies  a problem anybody raised on the numbers, resolved by an editor
const crypto = require('crypto');
const store = require('./store');
const cfg = require('./pm-config');
const { today } = require('./tz');

const bad = (message) => Object.assign(new Error(message), { status: 400 });
const text = (v, max, label, req = true) => { const t = String(v ?? '').trim().replace(/[ \t]+/g, ' '); if (!t && req) throw bad(`${label} is required.`); if (t.length > max) throw bad(`${label} is too long (${max} characters at most).`); return t; };
const isDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d || '') && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const money = (v, label, max = 1e7) => { const n = Number(v); if (!Number.isFinite(n) || n <= 0) throw bad(`${label} must be a number above 0.`); if (n > max) throw bad(`${label} is too large.`); return Math.round(n * 100) / 100; };
const who = (u) => u.email || u.name || 'unknown';

async function list(key) { const d = await store.get(key); return d && Array.isArray(d.entries) ? d.entries : []; }
async function put(key, entries) { await store.put(key, { updatedAt: new Date().toISOString(), entries }); }
async function add(key, entry) { const all = await list(key); all.push(entry); await put(key, all); return entry; }
async function change(key, id, fn) {
  const all = await list(key), e = all.find((x) => x.id === id);
  if (!e) throw Object.assign(new Error('That entry does not exist.'), { status: 404 });
  fn(e); e.updatedAt = new Date().toISOString(); await put(key, all); return e;
}
const stamp = (u) => ({ id: crypto.randomUUID(), createdBy: who(u), createdAt: new Date().toISOString() });
const voidIt = (u, reason) => (e) => { if (e.voided) throw bad('Already voided.'); e.voided = { by: who(u), at: new Date().toISOString(), reason: text(reason, 500, 'Reason for voiding') }; };

// ---- pay-later tags -------------------------------------------------------------------------------------------------------------
const TAGS = ['Will Pay Later', 'Might Be Interested Later'], TAG_STATUS = ['Active', 'Converted', 'Dropped'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// items: [{ email, tag, value?, note? }]  (many at once = paste a list of e-mails). All or nothing.
async function addTags(u, items) {
  if (!Array.isArray(items) || !items.length) throw bad('Give at least one lead.');
  if (items.length > 500) throw bad('500 leads at most at a time.');
  const all = await list('pm-tags'), seen = new Set(all.filter((t) => !t.voided && t.status === 'Active').map((t) => t.email)), made = [];
  items.forEach((it, i) => {
    const email = String(it.email || '').trim().toLowerCase(), n = `Row ${i + 1}`;
    if (!EMAIL.test(email)) throw bad(`${n}: "${it.email || ''}" is not an e-mail address.`);
    const tag = TAGS.find((t) => t.toLowerCase() === String(it.tag || '').trim().toLowerCase());
    if (!tag) throw bad(`${n}: tag must be ${TAGS.join(' or ')}.`);
    if (seen.has(email)) throw bad(`${n}: ${email} is already tagged and active.`);
    seen.add(email);
    const value = it.value === '' || it.value == null ? null : money(it.value, `${n}: value`, 100000);
    made.push({ ...stamp(u), email, tag, status: 'Active', value, note: text(it.note, 300, 'Note', false), date: today(), voided: null });
  });
  await put('pm-tags', [...all, ...made]);
  return { added: made.length, entries: made };
}
const updateTag = (u, b) => change('pm-tags', b.id, (e) => {
  if (e.voided) throw bad('This tag is voided.');
  if (b.status != null) { if (!TAG_STATUS.includes(b.status)) throw bad(`Status must be ${TAG_STATUS.join(', ')}.`); e.status = b.status; }
  if (b.tag != null) { const t = TAGS.find((x) => x === b.tag); if (!t) throw bad(`Tag must be ${TAGS.join(' or ')}.`); e.tag = t; }
  if (b.value !== undefined) e.value = b.value === '' || b.value === null ? null : money(b.value, 'Value', 100000);
  if (b.note !== undefined) e.note = text(b.note, 300, 'Note', false);
  (e.history = e.history || []).push({ at: new Date().toISOString(), by: who(u), status: e.status, tag: e.tag });
});

// ---- attribution overrides (admin) ----------------------------------------------------------------------------------------------
async function overrides() { const d = await store.get('pm-overrides'); return d && d.map ? d : { updatedAt: null, map: {} }; }
async function setOverride(u, b, k) {
  const id = String(b.dealId || '').trim(), deal = (k.deals || []).find((d) => d.id === id);
  if (!deal) throw bad('That Closed Won deal was not found.');
  const platform = String(b.platform || '').trim() === '' ? null : (k.platforms.find((p) => p.toLowerCase() === String(b.platform).trim().toLowerCase()) || (() => { throw bad(`Platform must be one of ${k.platforms.join(', ')} (or blank for "not paid").`); })());
  const d = await overrides(), prev = d.map[id];
  d.map[id] = { platform, campaign: text(b.campaign, 150, 'Campaign', false), reason: text(b.reason, 500, 'Reason'), by: who(u), at: new Date().toISOString(), voided: null, history: [...((prev && prev.history) || []), ...(prev ? [{ ...prev, history: undefined }] : [])] };
  d.updatedAt = new Date().toISOString(); await store.put('pm-overrides', d); return d.map[id];
}
async function clearOverride(u, b) {
  const d = await overrides(), o = d.map[b.dealId];
  if (!o || o.voided) throw bad('There is no active override on that deal.');
  o.voided = { by: who(u), at: new Date().toISOString(), reason: text(b.reason, 500, 'Reason') };
  d.updatedAt = new Date().toISOString(); await store.put('pm-overrides', d); return o;
}

// ---- refunds / reversals / outstanding revenue ----------------------------------------------------------------------------------
const ADJ = ['Refund', 'Reversal', 'Outstanding'];
async function addAdjustment(u, b, k) {
  const type = ADJ.find((t) => t.toLowerCase() === String(b.type || '').trim().toLowerCase());
  if (!type) throw bad(`Type must be ${ADJ.join(', ')}.`);
  const date = String(b.date || today()).trim();
  if (!isDay(date)) throw bad('Pick a valid date.');
  if (date > today()) throw bad('That date is in the future.');
  const dealId = String(b.dealId || '').trim(), deal = dealId ? (k.deals || []).find((d) => d.id === dealId) : null;
  if (dealId && !deal) throw bad('That deal id was not found among the Closed Won deals.');
  let platform = '';
  if (!deal) { platform = k.platforms.find((p) => p.toLowerCase() === String(b.platform || '').trim().toLowerCase()); if (!platform) throw bad(`Pick the platform (${k.platforms.join(', ')}) or give the deal id.`); }
  return add('pm-adjustments', { ...stamp(u), type, date, amount: money(b.amount, 'Amount'), dealId, dealName: deal ? deal.name : '', platform, note: text(b.note, 300, 'Note', false), voided: null });
}

// ---- Ads Manager actuals ----------------------------------------------------------------------------------------------------------
async function addActual(u, b, k) {
  const platform = k.platforms.find((p) => p.toLowerCase() === String(b.platform || '').trim().toLowerCase());
  if (!platform) throw bad(`Platform must be one of ${k.platforms.join(', ')}.`);
  const from = String(b.from || '').trim(), to = String(b.to || '').trim();
  if (!isDay(from) || !isDay(to) || from > to) throw bad('Pick a valid period (start on or before end).');
  if (from < cfg.FROM()) throw bad(`Tracking starts on ${cfg.FROM()}.`);
  if (to > today()) throw bad('The period ends in the future.');
  const n = Number(b.spend);
  if (!Number.isFinite(n) || n < 0 || n > 5e6) throw bad('Spend must be a number from 0 up.');
  return add('pm-actuals', { ...stamp(u), platform, from, to, spend: Math.round(n * 100) / 100, note: text(b.note, 300, 'Note', false), voided: null });
}

// ---- discrepancies ----------------------------------------------------------------------------------------------------------------
const AREAS = ['Spend', 'Leads', 'Meetings', 'Closed Won / revenue', 'Attribution', 'Other'];
async function raise(u, b) {
  const area = AREAS.find((a) => a.toLowerCase() === String(b.area || '').trim().toLowerCase());
  if (!area) throw bad(`Area must be one of ${AREAS.join(', ')}.`);
  return add('pm-discrepancies', { ...stamp(u), area, platform: text(b.platform, 40, 'Platform', false), message: text(b.message, 1500, 'What looks wrong'), status: 'Open', resolution: '', voided: null });
}
const resolve = (u, b) => change('pm-discrepancies', b.id, (e) => {
  const st = ['Open', 'Resolved'].find((x) => x === b.status);
  if (!st) throw bad('Status must be Open or Resolved.');
  e.status = st; e.resolution = st === 'Resolved' ? text(b.resolution, 1000, 'Resolution note') : ''; e.resolvedBy = st === 'Resolved' ? who(u) : ''; e.resolvedAt = st === 'Resolved' ? new Date().toISOString() : '';
});

const voidEntry = (key) => (u, b) => change(key, b.id, voidIt(u, b.reason));

module.exports = { list, addTags, updateTag, overrides, setOverride, clearOverride, addAdjustment, addActual, raise, resolve, voidEntry, TAGS, TAG_STATUS, ADJ, AREAS };
