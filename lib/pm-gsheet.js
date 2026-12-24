// Keeps the Daily Lead Tracker Google Sheet in step with what is entered in the portal (portal -> Sheet only; nothing is ever read back from it).
//
// Needs a Google service account that has been shared on the Sheet as Editor:
//   GOOGLE_SERVICE_ACCOUNT_JSON  the key file's content (one line of JSON)
//   PM_TRACKER_SHEET_ID          optional, defaults to the tracker the team gave us
//   PM_SHEET_SYNC=off            optional switch to stop writing without removing the key
// Or, with no key at all (when the company blocks service account keys): an Apps Script web app added inside the Sheet (see apps-script/tracker-webhook.gs):
//   PM_SHEET_WEBHOOK_URL / PM_SHEET_WEBHOOK_SECRET  the web app link and the shared secret
// With neither the portal works exactly as before and reports the sheet as "off".
//
// Tracker tabs ("Meta Daily Tracker", "Google Daily Tracker", "Open Ai"): a title block, a TOTALS row, a header row that starts with "Date", then one row per
// day (days are pre-filled, the other cells empty). Only the input cells the portal manages are written (campaign, budget, spend, impressions, reach / clicks,
// leads); the "(auto)" columns are formulas and the other hand-filled columns (qualified leads, calls booked, enrolments) are never touched.
const crypto = require('crypto');
const sheet = require('./pm-sheet');

const SHEET_ID = () => process.env.PM_TRACKER_SHEET_ID || '1PQbifpPUd6Fqzy7UwgaZ6zOIkH6Gdd87ROc0yL8VLIk';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const WIDTH = 26, DEPTH = 5000; // A..Z, first 5000 rows
const CALL_MS = 12000, BUDGET_MS = 20000; // one Google call, and all the sheet work of one save (Vercel stops the function at 30 s)
const FIELDS = ['campaign', 'budget', 'spend', 'impressions', 'reach', 'clicks', 'leads']; // what the portal manages (date is only written on a brand-new row)

function key() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try { const k = JSON.parse(raw); if (!k.client_email || !k.private_key) return null; return { ...k, private_key: String(k.private_key).replace(/\\n/g, '\n') }; } catch { return null; }
}
const hook = () => { const url = String(process.env.PM_SHEET_WEBHOOK_URL || '').trim(), secret = String(process.env.PM_SHEET_WEBHOOK_SECRET || '').trim(); return /^https:\/\//.test(url) && secret ? { url, secret } : null; };
const enabled = () => (!!hook() || !!key()) && String(process.env.PM_SHEET_SYNC || '').toLowerCase() !== 'off';

// Apps Script web app: one POST per step. The secret goes in the body (web apps cannot read headers).
const timedOut = (e) => { throw new Error(e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'Google Sheet: no answer in time' : 'Google Sheet: ' + (e && e.message || 'could not be reached')); };
async function call(op) {
  const h = hook(), r = await fetch(h.url, { method: 'POST', redirect: 'follow', signal: AbortSignal.timeout(CALL_MS), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...op, secret: h.secret }) }).catch(timedOut);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { throw new Error('Google Sheet: the web app did not answer correctly (is it deployed with access "Anyone"?)'); }
  if (!j.ok) throw new Error('Google Sheet: ' + (j.error || 'the web app refused'));
  return j;
}

let cached = null;
async function token() {
  if (cached && cached.exp > Date.now() + 60000) return cached.value;
  const k = key(), now = Math.floor(Date.now() / 1000), b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b64({ alg: 'RS256', typ: 'JWT' }), claim = b64({ iss: k.client_email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const sig = crypto.createSign('RSA-SHA256').update(head + '.' + claim).sign(k.private_key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: head + '.' + claim + '.' + sig }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('Google sign-in failed: ' + (j.error_description || j.error || r.status));
  cached = { value: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return cached.value;
}
async function api(method, path, body) {
  const r = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + SHEET_ID() + path, { method, signal: AbortSignal.timeout(CALL_MS), headers: { Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).catch(timedOut);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = (j.error && j.error.message) || String(r.status);
    throw new Error(r.status === 403 || r.status === 404 ? `Google Sheet: no access (${m}). Is the sheet shared with the service account as Editor?` : 'Google Sheet: ' + m);
  }
  return j;
}

// ---- pure helpers (tested without Google) ----
const colLetter = (i) => String.fromCharCode(65 + i);
const serialToIso = (n) => new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10);
const isoToSerial = (iso) => Date.parse(iso + 'T00:00:00Z') / 86400000 + 25569;
const blank = (v) => v == null || String(v).trim() === '';
// a campaign name typed as =..., +..., -... or @... must stay text, never become a formula
const textCell = (v) => { const t = String(v || ''); return /^[=+\-@]/.test(t) ? "'" + t : t; };
const dateOf = (v) => (typeof v === 'number' && Number.isFinite(v) ? serialToIso(v) : /^\d{4}-\d\d-\d\d/.test(String(v || '')) ? String(v).slice(0, 10) : '');

// values: the tab as rows of cells (dates as serial numbers). -> { h (header row index), col, auto (set of "(auto)" columns), width, rows: [{ i, iso }] }
function parseGrid(values) {
  const h = (values || []).findIndex((r) => String(r && r[0]).trim().toLowerCase() === 'date');
  if (h < 0) return null;
  const col = sheet.columns(values[h]);
  if (col.date == null || col.campaign == null || col.spend == null) return null;
  const auto = new Set(); values[h].forEach((t, i) => { if (/\(auto\)/i.test(String(t || ''))) auto.add(i); });
  const rows = []; for (let i = h + 1; i < values.length; i++) { const iso = dateOf((values[i] || [])[col.date]); if (iso) rows.push({ i, iso }); }
  return { h, col, auto, width: Math.min(WIDTH, Math.max(...values[h].map((_, i) => i + 1), 1)), rows };
}
const managed = (g) => FIELDS.filter((f) => f in g.col);
const rowEmpty = (g, r) => managed(g).every((f) => blank(r[g.col[f]]));

// what to do for one portal entry: update the row it is in, fill the day's empty row, or add a row under the day's last row
function planUpsert(values, entry) {
  const g = parseGrid(values); if (!g) return { error: 'The tab has no tracker table (a header row starting with "Date").' };
  const day = g.rows.filter((x) => x.iso === entry.date), want = sheet.campaignKey(entry.campaign);
  const exact = day.find((x) => sheet.campaignKey((values[x.i] || [])[g.col.campaign]) === want);
  const empty = day.find((x) => rowEmpty(g, values[x.i] || []));
  const cells = {}; for (const f of managed(g)) { const v = entry[f]; if (f === 'reach' && v == null) continue; cells[g.col[f]] = f === 'campaign' ? textCell(v) : (v == null ? '' : v); }
  if (exact) return { kind: 'update', row: exact.i, iso: entry.date, cells, g };
  if (empty) return { kind: 'fill', row: empty.i, iso: entry.date, cells, g };
  const anchor = day.length ? day[day.length - 1] : g.rows.filter((x) => x.iso < entry.date).pop();
  if (!anchor) return { error: `${entry.date} is before the first day in this tab (${g.rows.length ? g.rows.reduce((m, x) => (x.iso < m ? x.iso : m), g.rows[0].iso) : 'no days'}); add that day by hand first.` };
  return { kind: 'insert', after: anchor.i, afterIso: anchor.iso, cells, date: entry.date, g };
}
function planClear(values, entry) {
  const g = parseGrid(values); if (!g) return { error: 'The tab has no tracker table.' };
  const want = sheet.campaignKey(entry.campaign), hit = g.rows.find((x) => x.iso === entry.date && sheet.campaignKey((values[x.i] || [])[g.col.campaign]) === want);
  if (!hit) return { kind: 'none', g };
  const cells = {}; for (const f of managed(g)) cells[g.col[f]] = '';
  return { kind: 'clear', row: hit.i, iso: entry.date, cells, g };
}

// ---- talking to Google ----
async function tabsOf() {
  if (hook()) return (await call({ action: 'tabs' })).tabs;
  const j = await api('GET', '?fields=sheets.properties(sheetId,title)');
  return (j.sheets || []).map((s) => s.properties);
}
const q = (t) => "'" + String(t).replace(/'/g, "''") + "'";
async function readTab(title) {
  if (hook()) return (await call({ action: 'read', title })).values || [];
  const j = await api('GET', `/values/${encodeURIComponent(q(title) + `!A1:${colLetter(WIDTH - 1)}${DEPTH}`)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
  return j.values || [];
}
const writeCells = (title, row, cells) => ({ range: `${q(title)}!${colLetter(Number(Object.keys(cells)[0]))}${row + 1}`, cells });
async function putCells(title, row, cells, check) { // check = the date this row must still have (the web app refuses if the sheet moved under us)
  if (hook()) { if (Object.keys(cells).length) await call({ action: 'put', title, row, cells, ...(check ? { check } : {}) }); return; }
  const data = Object.entries(cells).map(([c, v]) => ({ range: `${q(title)}!${colLetter(Number(c))}${row + 1}`, values: [[v]] }));
  if (data.length) await api('POST', '/values:batchUpdate', { valueInputOption: 'USER_ENTERED', data });
}

async function each(entries, fn) {
  const tabs = await tabsOf(), done = [], t0 = Date.now(), grids = new Map();
  const read = async (title) => { if (!grids.has(title)) grids.set(title, await readTab(title)); return grids.get(title); }; // one read per tab per save; re-read after a row is inserted
  const reread = (title) => grids.delete(title);
  for (const e of entries) {
    if (Date.now() - t0 > BUDGET_MS) throw new Error(`Google Sheet: only ${done.length} of ${entries.length} rows were written in time. Save again to finish.`);
    const tab = tabs.find((t) => sheet.platformOf(t.title) === e.platform);
    if (!tab) { done.push({ entry: e, skipped: `there is no "${e.platform}" tab in the Google Sheet` }); continue; }
    done.push({ entry: e, ...(await fn(tab, e, read, reread)) });
  }
  return done;
}

async function syncRows(entries) {
  return each(entries, async (tab, e, read, reread) => {
    const values = await read(tab.title), p = planUpsert(values, e);
    if (p.error) throw new Error(`${tab.title}: ${p.error}`);
    const g = p.g, check = (iso) => ({ col: g.col.date, value: iso });
    if (p.kind === 'insert') {
      if (hook()) await call({ action: 'insert', title: tab.title, after: p.after, width: g.width, check: check(p.afterIso) });
      else {
        const src = { sheetId: tab.sheetId, startRowIndex: p.after, endRowIndex: p.after + 1, startColumnIndex: 0, endColumnIndex: g.width }, dst = { ...src, startRowIndex: p.after + 1, endRowIndex: p.after + 2 };
        await api('POST', ':batchUpdate', { requests: [
          { insertDimension: { range: { sheetId: tab.sheetId, dimension: 'ROWS', startIndex: p.after + 1, endIndex: p.after + 2 }, inheritFromBefore: true } },
          { copyPaste: { source: src, destination: dst, pasteType: 'PASTE_FORMAT' } },
          { copyPaste: { source: src, destination: dst, pasteType: 'PASTE_FORMULA' } },
        ] });
      }
      reread(tab.title);
      const cells = {}; for (let c = 0; c < g.width; c++) if (!g.auto.has(c)) cells[c] = ''; // whatever the copy brought along, except the formulas
      Object.assign(cells, p.cells); cells[g.col.date] = isoToSerial(p.date);
      await putCells(tab.title, p.after + 1, cells);
      return { action: 'added row' };
    }
    await putCells(tab.title, p.row, p.cells, check(p.iso));
    const row = values[p.row] || (values[p.row] = []); for (const [c, v] of Object.entries(p.cells)) row[c] = typeof v === 'string' ? v.replace(/^'(?=[=+\-@])/, '') : v; // keep our copy of the tab current for the next row of this save
    return { action: p.kind === 'update' ? 'updated' : 'filled' };
  });
}

async function clearRow(entry) {
  return each([entry], async (tab, e, read) => {
    const values = await read(tab.title), p = planClear(values, e);
    if (p.error) throw new Error(`${tab.title}: ${p.error}`);
    if (p.kind === 'none') return { action: 'not in the sheet' };
    await putCells(tab.title, p.row, p.cells, { col: p.g.col.date, value: p.iso });
    return { action: 'cleared' };
  });
}

// what the portal calls: never throws; { status: 'off' | 'ok' | 'error', message?, skipped? }
async function mirror(fn) {
  if (!enabled()) return { status: 'off' };
  try { const done = await fn(), skipped = done.filter((d) => d.skipped).map((d) => d.skipped); if (skipped.length) return { status: 'error', message: 'the sheet was not changed: ' + [...new Set(skipped)].join('; ') }; return { status: 'ok' }; }
  catch (e) { return { status: 'error', message: e.message }; }
}

// ---- reading the Sheet back (the Sheet -> portal check) ----
// the tab's rows that have a campaign name and an amount spent. Numbers are numbers or null; anything else is kept as text so the import can refuse it.
function parseEntries(values, platform) {
  const g = parseGrid(values); if (!g) return { entries: [], fields: [], skipped: 0, error: 'no tracker table (a header row starting with "Date")' };
  const fields = managed(g).filter((f) => f !== 'campaign'), entries = []; let skipped = 0;
  for (const x of g.rows) {
    const r = values[x.i] || [], campaign = String(r[g.col.campaign] == null ? '' : r[g.col.campaign]).trim();
    if (!campaign) continue;
    if (blank(r[g.col.spend])) { skipped++; continue; } // a campaign name with no amount spent yet
    const e = { date: x.iso, platform, campaign, row: x.i + 1 };
    for (const f of fields) { const v = r[g.col[f]]; e[f] = blank(v) ? null : typeof v === 'number' ? v : (Number.isFinite(Number(String(v).replace(/[$,\s]/g, ''))) ? Number(String(v).replace(/[$,\s]/g, '')) : String(v)); }
    entries.push(e);
  }
  return { entries, fields, skipped };
}
// every tab of the Sheet that belongs to a platform -> [{ tab, platform, entries, fields, skipped, error? }]
async function readSheet() {
  const out = [];
  for (const t of await tabsOf()) {
    const platform = sheet.platformOf(t.title);
    try { out.push({ tab: t.title, platform, ...parseEntries(await readTab(t.title), platform) }); } catch (e) { out.push({ tab: t.title, platform, entries: [], fields: [], skipped: 0, error: e.message }); }
  }
  return out;
}

module.exports = { enabled, mirror, syncRows, clearRow, planUpsert, planClear, parseGrid, parseEntries, readSheet, serialToIso, isoToSerial, SHEET_ID };
