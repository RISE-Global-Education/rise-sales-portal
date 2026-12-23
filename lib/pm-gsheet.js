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
const WIDTH = 26, DEPTH = 1000; // A..Z, first 1000 rows
const FIELDS = ['campaign', 'budget', 'spend', 'impressions', 'reach', 'clicks', 'leads']; // what the portal manages (date is only written on a brand-new row)

function key() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try { const k = JSON.parse(raw); if (!k.client_email || !k.private_key) return null; return { ...k, private_key: String(k.private_key).replace(/\\n/g, '\n') }; } catch { return null; }
}
const hook = () => (process.env.PM_SHEET_WEBHOOK_URL && process.env.PM_SHEET_WEBHOOK_SECRET ? { url: process.env.PM_SHEET_WEBHOOK_URL, secret: process.env.PM_SHEET_WEBHOOK_SECRET } : null);
const enabled = () => (!!hook() || !!key()) && String(process.env.PM_SHEET_SYNC || '').toLowerCase() !== 'off';

// Apps Script web app: one POST per step. The secret goes in the body (web apps cannot read headers).
async function call(op) {
  const h = hook(), r = await fetch(h.url, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...op, secret: h.secret }) });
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
  const r = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + SHEET_ID() + path, { method, headers: { Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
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
  const cells = {}; for (const f of managed(g)) { const v = entry[f]; if (f === 'reach' && v == null) continue; cells[g.col[f]] = f === 'campaign' ? String(v || '') : (v == null ? '' : v); }
  if (exact) return { kind: 'update', row: exact.i, cells, g };
  if (empty) return { kind: 'fill', row: empty.i, cells, g };
  const anchor = day.length ? day[day.length - 1] : g.rows.filter((x) => x.iso < entry.date).pop() || g.rows[g.rows.length - 1];
  if (!anchor) return { error: 'The tab has no day rows to add under.' };
  return { kind: 'insert', after: anchor.i, cells, date: entry.date, g };
}
function planClear(values, entry) {
  const g = parseGrid(values); if (!g) return { error: 'The tab has no tracker table.' };
  const want = sheet.campaignKey(entry.campaign), hit = g.rows.find((x) => x.iso === entry.date && sheet.campaignKey((values[x.i] || [])[g.col.campaign]) === want);
  if (!hit) return { kind: 'none', g };
  const cells = {}; for (const f of managed(g)) cells[g.col[f]] = '';
  return { kind: 'clear', row: hit.i, cells, g };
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
async function putCells(title, row, cells) {
  if (hook()) { if (Object.keys(cells).length) await call({ action: 'put', title, row, cells }); return; }
  const data = Object.entries(cells).map(([c, v]) => ({ range: `${q(title)}!${colLetter(Number(c))}${row + 1}`, values: [[v]] }));
  if (data.length) await api('POST', '/values:batchUpdate', { valueInputOption: 'USER_ENTERED', data });
}

async function each(entries, fn) {
  const tabs = await tabsOf(), done = [];
  for (const e of entries) {
    const tab = tabs.find((t) => sheet.platformOf(t.title) === e.platform);
    if (!tab) { done.push({ entry: e, skipped: `no tab for ${e.platform} in the Google Sheet` }); continue; }
    done.push({ entry: e, ...(await fn(tab, e)) });
  }
  return done;
}

async function syncRows(entries) {
  const out = await each(entries, async (tab, e) => {
    const values = await readTab(tab.title), p = planUpsert(values, e);
    if (p.error) throw new Error(`${tab.title}: ${p.error}`);
    if (p.kind === 'insert') {
      const g = p.g;
      if (hook()) await call({ action: 'insert', title: tab.title, after: p.after, width: g.width });
      else {
        const src = { sheetId: tab.sheetId, startRowIndex: p.after, endRowIndex: p.after + 1, startColumnIndex: 0, endColumnIndex: g.width }, dst = { ...src, startRowIndex: p.after + 1, endRowIndex: p.after + 2 };
        await api('POST', ':batchUpdate', { requests: [
          { insertDimension: { range: { sheetId: tab.sheetId, dimension: 'ROWS', startIndex: p.after + 1, endIndex: p.after + 2 }, inheritFromBefore: true } },
          { copyPaste: { source: src, destination: dst, pasteType: 'PASTE_FORMAT' } },
          { copyPaste: { source: src, destination: dst, pasteType: 'PASTE_FORMULA' } },
        ] });
      }
      const cells = {}; for (let c = 0; c < g.width; c++) if (!g.auto.has(c)) cells[c] = ''; // whatever the copy brought along, except the formulas
      Object.assign(cells, p.cells); cells[g.col.date] = isoToSerial(p.date);
      await putCells(tab.title, p.after + 1, cells);
      return { action: 'added row' };
    }
    await putCells(tab.title, p.row, p.cells);
    return { action: p.kind === 'update' ? 'updated' : 'filled' };
  });
  return out;
}

async function clearRow(entry) {
  return each([entry], async (tab, e) => {
    const values = await readTab(tab.title), p = planClear(values, e);
    if (p.error) throw new Error(`${tab.title}: ${p.error}`);
    if (p.kind === 'none') return { action: 'not in the sheet' };
    await putCells(tab.title, p.row, p.cells);
    return { action: 'cleared' };
  });
}

// what the portal calls: never throws; { status: 'off' | 'ok' | 'error', message?, skipped? }
async function mirror(fn) {
  if (!enabled()) return { status: 'off' };
  try { const done = await fn(), skipped = done.filter((d) => d.skipped).map((d) => d.skipped); return { status: 'ok', ...(skipped.length ? { skipped } : {}) }; }
  catch (e) { return { status: 'error', message: e.message }; }
}

module.exports = { enabled, mirror, syncRows, clearRow, planUpsert, planClear, parseGrid, serialToIso, isoToSerial, SHEET_ID };
