// Local server: node server.js -> http://localhost:3000
// Same code the Vercel functions use (lib/service.js), with timers standing in for Vercel Cron.
const http = require('http');
const fs = require('fs');
const path = require('path');

try {
  for (const l of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(l);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
} catch {}

const service = require('./lib/service');

let refreshing = false;
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try { console.log('refresh:', JSON.stringify(await service.refresh({ budgetMs: 20 * 60 * 1000, staleMs: 10 * 60 * 1000 }))); }
  catch (e) { console.error('Refresh failed:', e.message); }
  refreshing = false;
}
refresh();
setInterval(refresh, 15 * 60 * 1000);
// Performance Marketing: the HubSpot side is re-read every 6 hours (Vercel does it once a day through api/cron/pm-refresh)
const pmCrm = require('./lib/pm-hubspot');
let pmBusy = false;
async function pmRefresh() {
  if (pmBusy) return;
  pmBusy = true;
  try { console.log('pm refresh:', JSON.stringify(await pmCrm.refresh())); } catch (e) { console.error('PM refresh failed:', e.message); }
  pmBusy = false;
}
pmCrm.load().then((d) => { if (!d.updatedAt || Date.now() - Date.parse(d.updatedAt) > 6 * 3600e3) pmRefresh(); });
setInterval(pmRefresh, 6 * 3600e3);
setInterval(() => service.sendScheduled().then((r) => r.forEach(([k, v]) => v.sent && console.log('Sent', k, v.to))).catch((e) => console.error('Send failed', e.message)), 60 * 1000);

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  // same handlers as the Vercel functions in api/
  const api = { '/api/auth': './api/auth', '/api/data': './api/data', '/api/disputes': './api/disputes', '/api/spam': './api/spam', '/api/checkins': './api/checkins', '/api/feedback': './api/feedback', '/api/pm': './api/pm', '/api/pm-spend': './api/pm-spend', '/api/pm-sheet-sync': './api/pm-sheet-sync', '/api/pm-changes': './api/pm-changes', '/api/pm-admin': './api/pm-admin', '/api/pm-export': './api/pm-export', '/api/pm-deal': './api/pm-deal', '/api/pm-time': './api/pm-time', '/sso/login': './api/sso', '/sso/logout': './api/sso' }[url.pathname];
  if (api) return require(api)(req, res);
  const p = path.join(__dirname, 'public', url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
  if (!p.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(p)) { res.writeHead(404); return res.end('Not found'); }
  const types = { '.html': 'text/html', '.ttf': 'font/ttf', '.txt': 'text/plain', '.png': 'image/png', '.css': 'text/css', '.js': 'text/javascript' };
  res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/html' });
  res.end(fs.readFileSync(p));
}).listen(process.env.PORT || 3000, () => console.log('Sales portal on http://localhost:' + (process.env.PORT || 3000)));
