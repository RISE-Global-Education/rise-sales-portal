// Performance Marketing Insights: joins the Daily Lead Tracker (spend side) with HubSpot (people side) and works out every
// cost and return metric from the raw numbers. Pure: give it rows and lists, it gives back the tables. No I/O here.
//
//  spend, budget, impressions, reach, clicks, leads   <- tracker rows (one per day per campaign)
//  qualified leads, closed won, revenue, open deals   <- HubSpot (lead status, deal stage, deal amount)
//  CPC = spend/clicks   CTR = clicks/impressions   CPL = spend/leads   CPQL = spend/qualified leads
//  CAC = spend/closed won   ROAS = revenue/spend   Expected ROAS = expected revenue of open paid deals / spend
//  (platform 'Other' = OpenAI plus any tracker tab that is not Meta or Google)
const cfg = require('./pm-config');
const { campaignKey } = require('./pm-sheet');

const day = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5) + 1;
const nextMonth = (d) => { const x = new Date(Date.parse(d + 'T00:00:00Z')); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 1)).toISOString().slice(0, 10); };
const weekStart = (d) => day(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7)); // Monday
const inRange = (d, from, to) => !!d && d >= from && d <= to;
const div = (a, b) => (b ? a / b : null);
const pct = (cur, prev) => (prev ? ((cur - prev) / Math.abs(prev)) * 100 : null);

// The campaign names a HubSpot record can carry that say nothing (a website form, an auto-tagged click, no keyword)
const GENERIC = /^(auto-?tagged ppc|unknown keywords.*|rise website|meta|facebook|instagram|integration|meetings|\(empty\)|)$/i;
const isUrl = (s) => /\./.test(s) && !/\s/.test(s) && /^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(s);

// Which tracker campaign does this HubSpot record belong to? Meta keeps it in the source drill-down 2 / utm_campaign /
// partner ("Meta Ads Instant Form - <campaign>"); Google keeps it in drill-down 1. Prefer a name the tracker knows.
function campaignOf(platform, r, known) {
  const partner = String(r.partner || '').replace(/^meta ads instant form\s*-\s*/i, '');
  const cands = (platform === 'Meta' ? [r.c2, r.utm, partner] : [r.c1, r.utm, r.c2]).map((s) => String(s || '').trim()).filter((s) => !GENERIC.test(s) && !isUrl(s));
  const hit = cands.find((s) => known.has(campaignKey(s)));
  return hit || cands[0] || '';
}

const ZERO = () => ({ spend: 0, budget: 0, impressions: 0, clicks: 0, reach: 0, leads: 0, crmLeads: 0, qualified: 0, won: 0, revenue: 0, openDeals: 0, accSent: 0, expectedRevenue: 0 });
function derive(m) {
  return { ...m,
    cpc: div(m.spend, m.clicks), ctr: div(m.clicks, m.impressions), cpl: div(m.spend, m.leads), cpql: div(m.spend, m.qualified),
    cac: div(m.spend, m.won), roas: div(m.revenue, m.spend), expectedRoas: div(m.expectedRevenue, m.spend), avgDeal: div(m.revenue, m.won) };
}

function compute({ sheetRows = [], hs = {}, from, to, platform = 'All', sources = {}, gran, zoom, changes = [] }) {
  const qualified = cfg.QUALIFIED(), isQ = (st) => qualified.has(cfg.norm(st));
  const contacts = hs.contacts || [], won = hs.won || [], open = hs.open || [];

  // platforms: the three named ones always, plus any other tab found in the tracker
  const platforms = [...new Set(['Meta', 'Google', 'OpenAI', ...sheetRows.map((r) => r.platform)])];
  const known = Object.fromEntries(platforms.map((p) => [p, new Set(sheetRows.filter((r) => r.platform === p).map((r) => campaignKey(r.campaign)))]));
  const display = {}; // campaign key -> the tracker's own spelling
  for (const r of sheetRows) display[r.platform + '|' + campaignKey(r.campaign)] = r.campaign;

  // HubSpot records -> paid platform + campaign (non-paid sources get no platform)
  const tag = (r) => { const p = cfg.SOURCE_PLATFORM[r.src]; return p ? { ...r, platform: p, campaign: campaignOf(p, r, known[p] || new Set()) } : { ...r, platform: null }; };
  const C = contacts.map(tag), W = won.map(tag), O = open.filter((d) => d.stage === cfg.STAGE.acceptanceSent).map(tag).map((d) => ({ ...d, value: cfg.expectedValue(d.country) }));

  // totals for a set of platforms (null = every paid platform) over [a, b]; campaign narrows further
  function agg(plats, a, b, camp) {
    const want = (p) => (plats ? plats.includes(p) : !!p);
    const m = ZERO();
    const sel = (r) => want(r.platform) && (camp == null || campaignKey(r.campaign) === camp);
    for (const r of sheetRows) {
      if (!inRange(r.date, a, b) || !want(r.platform) || (camp != null && campaignKey(r.campaign) !== camp)) continue;
      m.spend += r.spend; m.budget += r.budget; m.impressions += r.impressions; m.clicks += r.clicks; m.reach += r.reach || 0; m.leads += r.leads;
    }
    for (const c of C) if (sel(c) && inRange(c.d, a, b)) { m.crmLeads++; if (isQ(c.st)) m.qualified++; }
    for (const d of W) if (sel(d) && inRange(d.d, a, b)) { m.won++; m.revenue += d.amount; }
    for (const d of O) if (sel(d)) { m.openDeals++; m.accSent++; m.expectedRevenue += d.value; } // open deals are "right now", not dated
    return m;
  }

  const wanted = platform === 'All' ? null : platform === 'Other' ? platforms.filter((p) => !['Meta', 'Google'].includes(p)) : [platform];
  const len = daysBetween(from, to), pFrom = day(from, -len), pTo = day(from, -1);
  const cur = derive(agg(wanted, from, to)), prev = derive(agg(wanted, pFrom, pTo));
  const change = {};
  for (const k of Object.keys(cur)) change[k] = pct(cur[k], prev[k]);

  const byPlatform = platforms.map((p) => ({ platform: p, ...derive(agg([p], from, to)), prev: derive(agg([p], pFrom, pTo)) }));

  // Trend for the charts: every platform plus the paid total, by day, Monday-week or month (the Period toggle).
  // `zoom` = [from, to] narrows the window to what the user dragged over. A range shorter than a week would give one
  // point (no line), so it then shows the 14 days up to its end. The trend stops at the tracker's last day: a bucket
  // with no spend row yet (today) would plot as a false $0.
  const lastDay = sheetRows.reduce((m, r) => (r.date > m ? r.date : m), '');
  const zoomed = Array.isArray(zoom) && zoom[0] && zoom[1] && zoom[0] <= zoom[1];
  const chartFrom = zoomed ? zoom[0] : len < 7 ? day(to, -13) : from;
  const wantTo = zoomed ? zoom[1] : to, chartTo = lastDay && lastDay < wantTo ? lastDay : wantTo;
  const granularity = ['day', 'week', 'month'].includes(gran) ? gran : daysBetween(chartFrom, chartTo) <= 35 ? 'day' : 'week';
  const starts = [];
  if (granularity === 'day') for (let w = chartFrom; w <= chartTo; w = day(w, 1)) starts.push(w);
  else if (granularity === 'week') for (let w = weekStart(chartFrom); w <= chartTo; w = day(w, 7)) starts.push(w);
  else for (let w = chartFrom.slice(0, 8) + '01'; w <= chartTo; w = nextMonth(w)) starts.push(w);
  const weekly = starts.map((w) => {
    const end = granularity === 'day' ? w : granularity === 'week' ? day(w, 6) : day(nextMonth(w), -1);
    const a = w < chartFrom ? chartFrom : w, b = end > chartTo ? chartTo : end, row = { week: w, from: a, to: b, Total: derive(agg(wanted, a, b)) }; // "Total" = the selected platform(s), so it never shows other platforms' numbers on a platform tab
    for (const p of platforms) row[p] = derive(agg([p], a, b));
    return row;
  });

  // campaign table: every campaign seen in the tracker or in HubSpot, for the selected platforms
  const keys = new Map(); // platform|campaignKey -> { platform, key, name, inTracker }
  const add = (p, name, inTracker) => { if (!name || (wanted && !wanted.includes(p)) || !p) return; const k = p + '|' + campaignKey(name); if (!keys.has(k)) keys.set(k, { platform: p, key: campaignKey(name), name: display[k] || name, inTracker }); else if (inTracker) keys.get(k).inTracker = true; };
  for (const r of sheetRows) if (inRange(r.date, from, to)) add(r.platform, r.campaign, true);
  for (const c of C) if (c.platform && c.campaign && inRange(c.d, from, to)) add(c.platform, c.campaign, false);
  for (const d of W) if (d.platform && d.campaign && inRange(d.d, from, to)) add(d.platform, d.campaign, false);
  const campaigns = [...keys.values()].map((c) => ({ platform: c.platform, campaign: c.name, inTracker: c.inTracker, ...derive(agg([c.platform], from, to, c.key)) }))
    .sort((a, b) => b.spend - a.spend || b.crmLeads - a.crmLeads);

  // leads and deals from paid sources that could not be tied to any campaign
  const paidNoCampaign = { contacts: C.filter((c) => c.platform && !c.campaign && inRange(c.d, from, to)).length, won: W.filter((d) => d.platform && !d.campaign && inRange(d.d, from, to)).length };

  // non-paid channels (and the paid total) side by side; never part of the paid metrics above
  const chan = {};
  for (const c of contacts) if (inRange(c.d, from, to) && !cfg.SOURCE_PLATFORM[c.src]) { const k = cfg.CHANNEL_LABEL[c.src] || c.src || 'Unknown'; const x = (chan[k] = chan[k] || { channel: k, leads: 0, qualified: 0, won: 0, revenue: 0 }); x.leads++; if (isQ(c.st)) x.qualified++; }
  for (const d of won) if (inRange(d.d, from, to) && !cfg.SOURCE_PLATFORM[d.src]) { const k = cfg.CHANNEL_LABEL[d.src] || d.src || 'Unknown'; const x = (chan[k] = chan[k] || { channel: k, leads: 0, qualified: 0, won: 0, revenue: 0 }); x.won++; x.revenue += d.amount; }
  const paidAll = agg(null, from, to);
  const channels = [{ channel: 'All paid (Meta + Google + other)', leads: paidAll.crmLeads, qualified: paidAll.qualified, won: paidAll.won, revenue: paidAll.revenue, paid: true }, ...Object.values(chan).sort((a, b) => b.leads - a.leads)];

  // Change Tracker: for every recorded (not void) change, the 7 days before it against the 7 days after it, for its platform and
  // campaign ("All campaigns" = the whole platform). Per-day figures keep a short or partly-filled window fair; the change day
  // itself belongs to neither side. Cost per meeting is not here: meetings are not part of this version.
  const ALL = 'All campaigns', live = (changes || []).filter((c) => !c.voided);
  const dayCount = (p, camp, a, b) => new Set(sheetRows.filter((r) => inRange(r.date, a, b) && r.platform === p && (camp == null || campaignKey(r.campaign) === camp)).map((r) => r.date)).size;
  const side = (c, a, b) => {
    const camp = c.campaign === ALL ? null : campaignKey(c.campaign), m = agg([c.platform], a, b, camp), n = dayCount(c.platform, camp, a, b);
    return { from: a, to: b, days: n, spend: m.spend, leads: m.leads, qualified: m.qualified, spendPerDay: n ? m.spend / n : null, leadsPerDay: n ? m.leads / n : null, cpql: derive(m).cpql };
  };
  const chg = (a, b) => (a == null || b == null ? null : pct(a, b)); // nothing recorded on one side = no comparison, never a made-up -100%
  const changeImpact = live.map((c) => {
    const before = side(c, day(c.date, -7), day(c.date, -1)), after = side(c, day(c.date, 1), day(c.date, 7));
    const avail = !lastDay || lastDay <= c.date ? 0 : Math.min(7, daysBetween(day(c.date, 1), lastDay));
    return { id: c.id, before, after, afterDaysAvailable: avail, afterComplete: avail >= 7, change: { spendPerDay: chg(after.spendPerDay, before.spendPerDay), leadsPerDay: chg(after.leadsPerDay, before.leadsPerDay), cpql: chg(after.cpql, before.cpql) } };
  });
  const changeMarkers = live.filter((c) => inRange(c.date, chartFrom, chartTo) && (!wanted || wanted.includes(c.platform))).map((c) => ({ id: c.id, date: c.date, platform: c.platform, campaign: c.campaign, type: c.type, what: c.what }));

  // student-by-student list: paid Closed Won deals in the dates, plus paid deals now at Acceptance Sent
  const label = (st) => (st === cfg.STAGE.closedWon ? 'Closed Won' : 'Acceptance Sent');
  const row = (d, value) => ({ id: d.id, name: d.name, platform: d.platform, campaign: d.campaign || '', country: d.country || '', stage: label(d.stage), created: d.created || '', date: d.d || '', value, days: d.created && d.d && label(d.stage) === 'Closed Won' ? daysBetween(d.created, d.d) - 1 : null });
  const deals = [...W.filter((d) => d.platform && inRange(d.d, from, to)).map((d) => row(d, d.amount)), ...O.filter((d) => d.platform).map((d) => row(d, d.value))]
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const dates = sheetRows.map((r) => r.date);
  return {
    range: [from, to], prevRange: [pFrom, pTo], platform, platforms, qualifiedStatuses: [...qualified],
    cur, prev, change, byPlatform, weekly, granularity, chartFrom, chartTo, zoomed, campaigns, channels, paidNoCampaign, deals, changeImpact, changeMarkers,
    expected: { low: cfg.EXPECTED_VALUE.low, full: cfg.EXPECTED_VALUE.full },
    sources: { ...sources, sheetFirstDay: dates.length ? dates[0] : null, sheetLastDay: dates.length ? dates[dates.length - 1] : null },
  };
}

module.exports = { compute, derive, campaignOf, weekStart, pct };
