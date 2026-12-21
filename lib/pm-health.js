// Data Health: is every number on the Performance Marketing page fresh and does it agree with the other sources?
// Pure (no I/O): gives back a list of checks, each { id, level: ok | warn | bad, area, title, detail }.
const { campaignKey } = require('./pm-sheet');
const { today, addDays } = require('./tz');

const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
const hoursAgo = (iso, now) => (iso ? (now - Date.parse(iso)) / 36e5 : Infinity);
const TOL = () => Number(process.env.PM_ADS_TOLERANCE_PCT || 5); // tracker vs Ads Manager: more than this many % apart is flagged

function health({ rows = [], hs = {}, meet = {}, actuals = [], salesWins = null, discrepancies = [], from, to, now = Date.now(), pm = null }) {
  const out = [], t = today(), add = (id, level, area, title, detail) => out.push({ id, level, area, title, detail });

  // 1. tracker entered every day?
  const byPlat = {};
  for (const r of rows) (byPlat[r.platform] = byPlat[r.platform] || []).push(r);
  for (const [p, rs] of Object.entries(byPlat)) {
    const last = rs.reduce((m, r) => (r.date > m ? r.date : m), ''), recent = rs.filter((r) => r.date >= addDays(t, -14));
    if (!recent.length) continue; // not running any more
    const lag = daysBetween(last, t);
    const have = new Set(rs.map((r) => r.date)), missing = [];
    for (let d = addDays(t, -14); d <= addDays(t, -1); d = addDays(d, 1)) if (!have.has(d) && d > rs.reduce((m, r) => (r.date < m ? r.date : m), '9999')) missing.push(d);
    if (lag > 2) add('tracker-stale-' + p, 'bad', 'Spend entry', `${p}: spend not entered for ${lag} days`, `Last entry is ${last}. Open Enter spend and add the missing days.`);
    else if (missing.length) add('tracker-gaps-' + p, 'warn', 'Spend entry', `${p}: ${missing.length} day(s) with no spend in the last 14 days`, missing.slice(0, 10).join(', ') + (missing.length > 10 ? ' …' : '') + ' (a day with no spend row is not the same as $0 spend).');
    else add('tracker-ok-' + p, 'ok', 'Spend entry', `${p}: spend entered up to ${last}`, 'No missing day in the last 14 days.');
  }

  // 2. freshness of what comes from HubSpot and from the Sales Portal
  const hh = hoursAgo(hs.updatedAt, now);
  add('hubspot-fresh', hh > 36 ? 'bad' : hh > 26 ? 'warn' : 'ok', 'HubSpot', hh === Infinity ? 'HubSpot data never loaded' : `HubSpot data is ${Math.round(hh)} hour(s) old`, 'Refreshed once a day by the daily job.');
  const mh = hoursAgo(meet.updatedAt, now);
  add('meetings-fresh', mh > 12 ? 'warn' : 'ok', 'Meetings', mh === Infinity ? 'Meetings (Sales Portal data) not available' : `Meetings data is ${Math.round(mh)} hour(s) old`, 'Meetings are read from the Sales Portal, which refreshes about hourly.');

  // 3. tracker vs the ad platform's own dashboard
  for (const a of actuals.filter((x) => !x.voided)) {
    const tr = rows.filter((r) => r.platform === a.platform && r.date >= a.from && r.date <= a.to).reduce((x, r) => x + r.spend, 0);
    const diff = a.spend ? ((tr - a.spend) / a.spend) * 100 : (tr ? 100 : 0), tol = TOL();
    add('ads-' + a.id, Math.abs(diff) > tol ? 'bad' : 'ok', 'Tracker vs Ads Manager', `${a.platform} ${a.from} to ${a.to}: tracker $${tr.toFixed(2)} vs Ads Manager $${a.spend.toFixed(2)} (${diff >= 0 ? '+' : ''}${diff.toFixed(1)}%)`, Math.abs(diff) > tol ? `More than ${tol}% apart. Check the tracker entries for that period.` : `Within ${tol}%.`);
  }
  if (!actuals.filter((x) => !x.voided).length) add('ads-none', 'warn', 'Tracker vs Ads Manager', 'No Ads Manager totals entered yet', 'Add what each platform dashboard shows for a period (Data Health → Ads Manager totals) to check the tracker against it.');

  // 4. Closed Won: HubSpot (this page) against the Sales Portal's list of wins
  if (salesWins) {
    const inR = (d) => d && d >= from && d <= to;
    const mine = new Map((hs.won || []).filter((d) => inR(d.d)).map((d) => [d.id, d])), theirs = new Map(salesWins.filter((w) => inR(w.closedDate)).map((w) => [w.id, w]));
    const onlyMine = [...mine.keys()].filter((id) => !theirs.has(id)), onlyTheirs = [...theirs.keys()].filter((id) => !mine.has(id));
    const detail = onlyMine.length + onlyTheirs.length ? `Only here: ${onlyMine.slice(0, 5).map((id) => mine.get(id).name || id).join(', ') || 'none'}. Only in the Sales Portal: ${onlyTheirs.slice(0, 5).map((id) => theirs.get(id).name || id).join(', ') || 'none'}.` : 'The same deals on both sides.';
    add('wins-agree', onlyMine.length + onlyTheirs.length ? 'warn' : 'ok', 'Closed Won', `Closed Won ${from} to ${to}: ${mine.size} here, ${theirs.size} in the Sales Portal`, detail);
  }

  // 5. how much of the paid people could be tied to a campaign / the tracker's lead count against HubSpot's
  if (pm) {
    const n = pm.paidNoCampaign;
    add('no-campaign', n.contacts || n.won ? 'warn' : 'ok', 'Attribution', `${n.contacts} paid lead(s) and ${n.won} paid win(s) with no campaign name in HubSpot`, 'They are counted in the platform totals but cannot be shown against a campaign.');
    for (const p of pm.byPlatform.filter((x) => x.leads || x.crmLeads)) {
      const gap = p.leads ? ((p.crmLeads - p.leads) / p.leads) * 100 : null;
      if (gap != null && Math.abs(gap) > 25) add('leads-gap-' + p.platform, 'warn', 'Leads', `${p.platform}: tracker says ${Math.round(p.leads)} leads, HubSpot has ${p.crmLeads} (${gap > 0 ? '+' : ''}${gap.toFixed(0)}%)`, 'The tracker counts ad-platform form fills; HubSpot counts contacts. A big gap can mean leads are not reaching HubSpot.');
    }
  }
  const open = discrepancies.filter((d) => !d.voided && d.status === 'Open');
  add('discrepancies', open.length ? 'warn' : 'ok', 'Discrepancies', `${open.length} open discrepanc${open.length === 1 ? 'y' : 'ies'}`, open.length ? open.slice(0, 3).map((d) => `${d.area}: ${d.message}`).join(' | ') : 'Nothing is waiting.');
  return out;
}

module.exports = { health, TOL, daysBetween, campaignKey };
