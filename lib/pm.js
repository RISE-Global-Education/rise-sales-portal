// Performance Marketing Insights: joins the Daily Lead Tracker (spend side) with HubSpot (people side) and works out every
// cost and return metric from the raw numbers. Pure: give it rows and lists, it gives back the tables. No I/O here.
//
//  spend, budget, impressions, reach, clicks, leads   <- tracker rows (one per day per campaign)
//  qualified leads, closed won, revenue, open deals   <- HubSpot (lead status, deal stage, deal amount)
//  CPC = spend/clicks   CTR = clicks/impressions   CPL = spend/leads   CPQL = spend/qualified leads
//  CAC = spend/closed won   ROAS = revenue/spend   Expected ROAS = (revenue + expected value of open Acceptance Sent deals)/spend; both dated by the day the LEAD was created
//  Meetings booked / taken come from the Sales Portal's own meeting logic (platform level: a meeting carries its lead source, not a campaign)
//  Cost per meeting = spend / meetings taken   Net revenue = revenue - refunds/reversals   Pay-later leads add expected revenue next to the open deals
//  (platform 'Other' = OpenAI plus any tracker tab that is not Meta or Google)
const cfg = require('./pm-config');
const attribution = require('./pm-attribution');
const { campaignKey } = require('./pm-sheet');

const day = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5) + 1;
const nextMonth = (d) => { const x = new Date(Date.parse(d + 'T00:00:00Z')); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 1)).toISOString().slice(0, 10); };
const weekStart = (d) => day(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7)); // Monday
const inRange = (d, from, to) => !!d && d >= from && d <= to;
const div = (a, b) => (a == null || !b ? null : a / b);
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

const ZERO = () => ({ spend: 0, budget: 0, impressions: 0, clicks: 0, reach: 0, leads: 0, crmLeads: 0, qualified: 0, unqualified: 0, won: 0, revenue: 0, openDeals: 0, accSent: 0, expectedRevenue: 0,
  days: 0, meetings: 0, meetingsTaken: 0, apps: 0, accReached: 0, payLater: 0, payLaterRevenue: 0, refunds: 0, outstanding: 0 });
// estimated = a country / grade / owner / lead-status filter is on: ad spend is not recorded by those, so each platform's spend is shared out by the group's share of that platform's HubSpot leads (an estimate, labelled as one)
function derive(m) {
  const s = m.spend;
  const net = m.revenue - m.refunds;
  return { ...m,
    unqualifiedPct: m.crmLeads ? (m.unqualified / m.crmLeads) * 100 : null,
    cpc: div(s, m.clicks), ctr: div(m.clicks, m.impressions), cpl: div(s, m.leads), cpql: div(s, m.qualified),
    cac: div(s, m.won), roas: div(m.revenue, s), expectedRoas: div(m.revenue + m.expectedRevenue, s), avgDeal: div(m.revenue, m.won),
    avgDailySpend: div(s, m.days), cpMeeting: div(s, m.meetingsTaken), cpMeetingBooked: div(s, m.meetings),
    netRevenue: net, netRoas: div(net, s), expectedRoasAll: div(m.revenue + m.expectedRevenue + m.payLaterRevenue, s) };
}

// Which paid platform (and tracker campaign) a HubSpot contact counts for, and why. One rule for the tiles, the tables and the lead export.
// `known` = { platform: Set of tracker campaign keys }. Returns { platform: null } for a contact that is not paid.
function contactPaid(r, known = {}) {
  const p = cfg.SOURCE_PLATFORM[r.src];
  if (p) return { platform: p, campaign: campaignOf(p, r, known[p] || new Set()), why: p === 'Meta' ? 'Paid Social' : 'Paid Search' };
  const partner = String(r.partner || '').trim();
  if (partner.toLowerCase() === 'rise website') return { platform: 'Google', campaign: '', why: 'Rise Website form' };
  return { platform: null, campaign: '', why: '' };
}

function compute({ sheetRows = [], hs = {}, from, to, platform = 'All', sources = {}, gran, zoom, changes = [], meetings = [], booked = [], tags = [], overrides = {}, adjustments = [], filters = {} }) {
  // Nothing exists before the tracker started, so a range that begins earlier ("All time" sends 2000-01-01) starts at the first day with data.
  // Without this the charts build over a thousand empty weeks (or ten thousand days) and the page takes many seconds.
  const floor = [cfg.FROM(), ...sheetRows.map((r) => r.date)].reduce((m, d) => (d < m ? d : m));
  if (from < floor && to >= floor) from = floor;
  const qualified = cfg.QUALIFIED(), isQ = (st) => qualified.has(cfg.norm(st));
  const contacts = hs.contacts || [], won = hs.won || [], open = hs.open || [], allDeals = hs.deals || [];

  // platforms: the three named ones always, plus any other tab found in the tracker
  const platforms = [...new Set(['Meta', 'Google', 'OpenAI', ...sheetRows.map((r) => r.platform)])];
  const known = Object.fromEntries(platforms.map((p) => [p, new Set(sheetRows.filter((r) => r.platform === p).map((r) => campaignKey(r.campaign)))]));
  const display = {}; // campaign key -> the tracker's own spelling
  for (const r of sheetRows) display[r.platform + '|' + campaignKey(r.campaign)] = r.campaign;

  // Filters. Campaign also narrows the spend rows; the others (country, grade, lead status, deal owner) only exist on the HubSpot side,
  // so while one is on, spend is shared out by the group's share of the platform's HubSpot leads and flagged as an estimate.
  const F = { campaign: filters.campaign ? campaignKey(filters.campaign) : '', country: String(filters.country || ''), grade: String(filters.grade || ''), status: String(filters.status || ''), owner: String(filters.owner || '') };
  const spendless = !!(F.country || F.grade || F.status || F.owner);
  const pass = (r) => (!F.country || r.country === F.country) && (!F.grade || r.grade === F.grade) && (!F.status || cfg.norm(r.st ?? r.leadStatus) === cfg.norm(F.status)) && (!F.owner || (r.ownerName || r.owner) === F.owner);
  const meetNA = !!(F.grade || F.status);

  // HubSpot records -> paid platform + campaign (non-paid sources get no platform). A manual attribution override (admin) wins for a deal.
  const tag = (r) => { const p = cfg.SOURCE_PLATFORM[r.src]; return p ? { ...r, platform: p, campaign: campaignOf(p, r, known[p] || new Set()) } : { ...r, platform: null }; };
  // A contact from the Rise Website form counts as Google (the same rule as the deals and the Sales Portal's meeting source); every other non-paid contact stays a channel
  const tagContact = (r) => { const t = contactPaid(r, known); return t.platform ? { ...r, platform: t.platform, campaign: t.campaign } : { ...r, platform: null }; };
  const tagDeal = (r) => {
    const o = overrides[r.id];
    if (!o || o.voided) return tag(r);
    return { ...r, platform: o.platform || null, campaign: o.campaign || '', overridden: true };
  };
  // A won deal counts in the period its LEAD was created, whenever the deal closed, so a month's revenue is matched with the spend that found those leads.
  // (Falls back to the deal's created day, then its close day.)
  const cdOf = (d) => d.leadDay || d.created || d.d;
  // Closed Won deals are credited to a platform by the team's rules (lib/pm-attribution.js). A deal the team marked as won by hand (still open in HubSpot) is added here.
  const pool = attribution.pools(sheetRows);
  const manualWon = Object.entries(attribution.MANUAL_CLOSED_GOOGLE).filter(([id]) => !won.some((w) => String(w.id) === id)).map(([id, m]) => { const o = open.find((x) => String(x.id) === id); return o ? { ...o, d: m.closed, amount: m.amount, stage: cfg.STAGE.closedWon } : null; }).filter(Boolean);
  const attrDeal = (r) => {
    const o = overrides[r.id];
    if (o && !o.voided) return { ...r, platform: o.platform || null, campaign: o.campaign || '', overridden: true };
    const a = attribution.platformOf(r, pool);
    return a.counted ? { ...r, platform: a.platform, campaign: a.kind === 'paid' ? campaignOf(a.platform, r, known[a.platform] || new Set()) : '', kind: a.kind } : { ...r, platform: null };
  };
  const paidWonIds = new Set([...won, ...manualWon].map(attrDeal).filter((d) => d.platform).map((d) => String(d.id)));
  const Call = contacts.map(tagContact), C = Call.filter(pass), W = [...won, ...manualWon].map(attrDeal).filter(pass);
  // Acceptance Sent deals are credited the same way and dated by the day their LEAD was created, so a lead from October that is at Acceptance Sent in
  // December still belongs to October's expected ROAS.
  const attrOpen = (r) => {
    const o = overrides[r.id];
    if (o && !o.voided) return { ...r, platform: o.platform || null, campaign: o.campaign || '', overridden: true };
    const a = attribution.openPlatformOf(r, pool);
    return a.counted ? { ...r, platform: a.platform, campaign: a.kind === 'paid' ? campaignOf(a.platform, r, known[a.platform] || new Set()) : '' } : { ...r, platform: null };
  };
  const O = open.filter((d) => d.stage === cfg.STAGE.acceptanceSent && !attribution.MANUAL_CLOSED_GOOGLE[String(d.id)]).map(attrOpen).filter(pass).map((d) => ({ ...d, value: cfg.expectedValue(d.country) }));
  const D = allDeals.map(tagDeal).filter(pass);

  // pay-later leads: a tagged lead counts until it has a deal that is open (Acceptance Sent) or won, so it is never counted twice
  const byContact = Object.fromEntries(contacts.map((c) => [c.id, c])), byEmail = Object.fromEntries(contacts.filter((c) => c.email).map((c) => [c.email, c]));
  const dealContacts = new Set([...won, ...open.filter((d) => d.stage === cfg.STAGE.acceptanceSent)].map((d) => d.cid).filter(Boolean));
  const T = tags.filter((t) => !t.voided).map((t) => {
    const c = byContact[t.contactId] || byEmail[String(t.email || '').toLowerCase()];
    if (!c) return { ...t, matched: false, platform: null };
    const tg = tagContact(c), converted = dealContacts.has(c.id);
    return { ...t, matched: true, contactId: c.id, name: c.name, email: c.email, country: c.country, platform: tg.platform, campaign: tg.campaign, converted, counts: t.status === 'Active' && !converted, value: Number(t.value) > 0 ? Number(t.value) : cfg.expectedValue(c.country) };
  }).filter((t) => !t.matched || pass(byContact[t.contactId] || {}));

  // refunds / reversals / outstanding revenue (admin ledger); an entry tied to a deal takes that deal's platform and campaign
  const dealById = Object.fromEntries([...W, ...O].map((d) => [d.id, d]));
  const A = adjustments.filter((a) => !a.voided).map((a) => { const d = dealById[a.dealId]; return d ? { ...a, platform: d.platform || a.platform, campaign: d.campaign || a.campaign || '' } : a; });

  // meetings come from the Sales Portal: booked = leads that booked a call (dated by when the lead came in, as the Sales Portal does), taken = discovery calls held; both carry a platform, not a campaign
  const mOk = (m) => (!F.country || m.country === F.country) && (!F.owner || m.rep === F.owner);
  const M = meetings.filter(mOk), B = booked.filter(mOk); // M = discovery calls that were held, B = leads that booked a call

  const lastDay = sheetRows.reduce((m, r) => (r.date > m ? r.date : m), ''); // the tracker's last day: later days have no spend yet and must not drag the daily average down

  // totals for a set of platforms (null = every paid platform) over [a, b]; campaign narrows further
  function agg(plats, a, b, camp) {
    const want = (p) => (plats ? plats.includes(p) : !!p);
    const m = ZERO();
    if (spendless) m.spendless = true;
    const dEnd = lastDay && lastDay < b ? lastDay : b; m.days = lastDay && dEnd >= a ? daysBetween(a, dEnd) : 0; // days of the range that the tracker covers
    const wc = camp == null ? (F.campaign || null) : camp; // the campaign filter narrows everything
    const sel = (r) => want(r.platform) && (wc == null || campaignKey(r.campaign) === wc);
    const share = {}; // platform -> this group's share of the platform's HubSpot leads in [a, b]
    const shareOf = (p) => {
      if (!spendless) return 1;
      if (!(p in share)) { const inR = (c) => c.platform === p && inRange(c.d, a, b) && (wc == null || campaignKey(c.campaign) === wc); const all = Call.filter(inR).length; share[p] = all ? C.filter(inR).length / all : 0; }
      return share[p];
    };
    for (const r of sheetRows) {
      if (!inRange(r.date, a, b) || !want(r.platform) || (wc != null && campaignKey(r.campaign) !== wc)) continue;
      const k = shareOf(r.platform);
      m.spend += r.spend * k; m.budget += r.budget * k; m.impressions += r.impressions * k; m.clicks += r.clicks * k; m.reach += (r.reach || 0) * k; m.leads += r.leads * k;
    }
    for (const c of C) if (sel(c) && inRange(c.d, a, b)) { m.crmLeads++; if (isQ(c.st)) m.qualified++; else if (cfg.isUnqualified(c.st)) m.unqualified++; }
    for (const d of W) if (sel(d) && inRange(cdOf(d), a, b)) { m.won++; m.revenue += d.amount; }
    for (const d of O) if (sel(d) && inRange(cdOf(d), a, b)) { m.openDeals++; m.accSent++; m.expectedRevenue += d.value; } // dated by the day the lead was created
    for (const d of D) if (sel(d)) { if (inRange(d.reached?.app, a, b)) m.apps++; if (inRange(d.reached?.acc, a, b)) m.accReached++; }
    for (const t of T) if (t.counts && t.platform && sel(t)) { m.payLater++; m.payLaterRevenue += t.value; }
    for (const x of A) if (sel(x)) { if (x.type === 'Outstanding') m.outstanding += x.amount; else if (inRange(x.date, a, b)) m.refunds += x.amount; }
    if (wc == null && !meetNA) {
      const wantM = (p) => (plats ? plats.includes(p) : platforms.includes(p)); // the paid total counts paid platforms only, not Organic / HOSA / NSHSS / counsellor leads
      for (const x of B) if (wantM(x.platform) && inRange(x.date, a, b)) m.meetings++;
      for (const x of M) if (wantM(x.platform) && inRange(x.date, a, b) && x.taken) m.meetingsTaken++;
    }
    if (meetNA || wc != null) m.meetingsNA = true;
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
  for (const d of W) if (d.platform && d.campaign && inRange(cdOf(d), from, to)) add(d.platform, d.campaign, false);
  // paid contacts and deals with no campaign name (Google hidden keyword, Rise Website form, ...) get one row per platform, so the table adds up to the overview
  const NOCAMP = '(no campaign name)';
  for (const r of [...C.filter((c) => inRange(c.d, from, to)), ...W.filter((d) => inRange(cdOf(d), from, to)), ...O.filter((d) => inRange(cdOf(d), from, to))]) if (r.platform && !r.campaign && !(wanted && !wanted.includes(r.platform))) { const k = r.platform + '|'; if (!keys.has(k)) keys.set(k, { platform: r.platform, key: '', name: NOCAMP, inTracker: false }); }
  const campaigns = [...keys.values()].map((c) => ({ platform: c.platform, campaign: c.name, inTracker: c.inTracker, ...derive(agg([c.platform], from, to, c.key)) }))
    .map((c) => ({ ...c, flagUnqualified: c.campaign !== NOCAMP && c.crmLeads >= cfg.UNQUAL().minLeads && c.unqualifiedPct > cfg.UNQUAL().maxPct })) // the "(no campaign name)" row mixes many campaigns, so it is never flagged
    .sort((a, b) => b.spend - a.spend || b.crmLeads - a.crmLeads);

  // leads and deals from paid sources that could not be tied to any campaign
  const paidNoCampaign = { contacts: C.filter((c) => c.platform && !c.campaign && inRange(c.d, from, to)).length, won: W.filter((d) => d.platform && !d.campaign && inRange(cdOf(d), from, to)).length };

  // non-paid channels (and the paid total) side by side; never part of the paid metrics above
  const chan = {};
  for (const c of contacts) if (inRange(c.d, from, to) && !tagContact(c).platform) { const k = cfg.CHANNEL_LABEL[c.src] || c.src || 'Unknown'; const x = (chan[k] = chan[k] || { channel: k, leads: 0, qualified: 0, won: 0, revenue: 0 }); x.leads++; if (isQ(c.st)) x.qualified++; }
  for (const d of won) if (inRange(cdOf(d), from, to) && !cfg.SOURCE_PLATFORM[d.src] && !paidWonIds.has(String(d.id))) { const k = cfg.CHANNEL_LABEL[d.src] || d.src || 'Unknown'; const x = (chan[k] = chan[k] || { channel: k, leads: 0, qualified: 0, won: 0, revenue: 0 }); x.won++; x.revenue += d.amount; }
  const paidAll = agg(null, from, to);
  const channels = [{ channel: 'All paid (Meta + Google + other)', leads: paidAll.crmLeads, qualified: paidAll.qualified, won: paidAll.won, revenue: paidAll.revenue, paid: true }, ...Object.values(chan).sort((a, b) => b.leads - a.leads)];

  // Change Tracker: for every recorded (not void) change, the 7 days before it against the 7 days after it, for its platform and
  // campaign ("All campaigns" = the whole platform). Per-day figures keep a short or partly-filled window fair; the change day
  // itself belongs to neither side. Cost per meeting uses the meetings taken (platform level, so it is shown for "All campaigns" changes only).
  const ALL = 'All campaigns', live = (changes || []).filter((c) => !c.voided);
  const dayCount = (p, camp, a, b) => new Set(sheetRows.filter((r) => inRange(r.date, a, b) && r.platform === p && (camp == null || campaignKey(r.campaign) === camp)).map((r) => r.date)).size;
  const side = (c, a, b) => {
    const camp = c.campaign === ALL ? null : campaignKey(c.campaign), m = agg([c.platform], a, b, camp), n = dayCount(c.platform, camp, a, b);
    return { from: a, to: b, days: n, spend: m.spend, leads: m.leads, qualified: m.qualified, meetingsTaken: m.meetingsTaken, spendPerDay: n ? m.spend / n : null, leadsPerDay: n ? m.leads / n : null, cpql: derive(m).cpql, cpMeeting: derive(m).cpMeeting };
  };
  const chg = (a, b) => (a == null || b == null ? null : pct(a, b)); // nothing recorded on one side = no comparison, never a made-up -100%
  const changeImpact = live.map((c) => {
    const before = side(c, day(c.date, -7), day(c.date, -1)), after = side(c, day(c.date, 1), day(c.date, 7));
    const avail = !lastDay || lastDay <= c.date ? 0 : Math.min(7, daysBetween(day(c.date, 1), lastDay));
    return { id: c.id, before, after, afterDaysAvailable: avail, afterComplete: avail >= 7, change: { spendPerDay: chg(after.spendPerDay, before.spendPerDay), leadsPerDay: chg(after.leadsPerDay, before.leadsPerDay), cpql: chg(after.cpql, before.cpql), cpMeeting: chg(after.cpMeeting, before.cpMeeting) } };
  });
  const changeMarkers = live.filter((c) => inRange(c.date, chartFrom, chartTo) && (!wanted || wanted.includes(c.platform))).map((c) => ({ id: c.id, date: c.date, platform: c.platform, campaign: c.campaign, type: c.type, what: c.what }));

  // student-by-student list: paid Closed Won deals in the dates, plus paid deals now at Acceptance Sent
  const label = (st) => (st === cfg.STAGE.closedWon ? 'Closed Won' : 'Acceptance Sent');
  const reachedOf = Object.fromEntries(allDeals.map((d) => [d.id, d.reached || {}]));
  const row = (d, value) => {
    const r = reachedOf[d.id] || {}, won = label(d.stage) === 'Closed Won';
    return { id: d.id, name: d.name, platform: d.platform, campaign: d.campaign || '', country: d.country || '', stage: label(d.stage), created: d.created || '', date: d.d || '', value,
      days: d.created && d.d && won ? daysBetween(d.created, d.d) - 1 : null, // deal created -> closed
      city: d.city || '', grade: d.grade || '', leadDay: d.leadDay || '', owner: d.ownerName || '', email: d.email || '', appDay: r.app || '', accDay: r.acc || (won ? '' : ''),
      leadToClose: d.leadDay && d.d && won ? daysBetween(d.leadDay, d.d) - 1 : null, overridden: !!d.overridden };
  };
  const deals = [...W.filter((d) => d.platform && inRange(cdOf(d), from, to)).map((d) => row(d, d.amount)), ...O.filter((d) => d.platform && inRange(cdOf(d), from, to)).map((d) => row(d, d.value))]
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  // Closed Won deals in the dates whose original source is not a paid platform (so not in the paid numbers): listed so an admin can attribute one by hand; `missing` = HubSpot has no source at all
  const unattributed = [...won, ...manualWon].filter((d) => inRange(cdOf(d), from, to)).map(attrDeal).filter((d) => !d.platform && !overrides[d.id]).map((d) => ({ id: d.id, name: d.name, src: d.src || '(none)', c1: d.c1, country: d.country, date: d.d, amount: d.amount, missing: !d.src }));

  // funnel for the selected platform(s): lead -> qualified -> meeting booked -> meeting taken -> application -> acceptance sent -> closed won
  const fm = cur;
  const funnel = [['Leads (HubSpot)', fm.crmLeads], ['Qualified', fm.qualified], ['Meetings booked', fm.meetingsNA ? null : fm.meetings], ['Meetings taken', fm.meetingsNA ? null : fm.meetingsTaken], ['Applications', fm.apps], ['Acceptance Sent', fm.accReached], ['Closed Won', fm.won]].map(([stage, n]) => ({ stage, n }));

  // cohorts: leads grouped by the month they came in, followed through to the deals they became (whenever they closed)
  const cohorts = [];
  for (let mth = from.slice(0, 8) + '01'; mth <= to; mth = nextMonth(mth)) {
    const mEnd = day(nextMonth(mth), -1), a0 = mth < from ? from : mth, b0 = mEnd > to ? to : mEnd;
    const sel = (r) => (wanted ? wanted.includes(r.platform) : !!r.platform);
    const cs = C.filter((c) => sel(c) && inRange(c.d, a0, b0)), ws = W.filter((d) => sel(d) && inRange(d.leadDay, a0, b0));
    const sp = sheetRows.filter((r) => inRange(r.date, a0, b0) && (!wanted || wanted.includes(r.platform)) && !spendless).reduce((x, r) => x + r.spend, 0);
    const rev = ws.reduce((x, d) => x + d.amount, 0);
    cohorts.push({ month: mth.slice(0, 7), from: a0, to: b0, spend: spendless ? null : sp, leads: cs.length, qualified: cs.filter((c) => isQ(c.st)).length, won: ws.length, revenue: rev, convRate: cs.length ? ws.length / cs.length : null, roas: spendless ? null : div(rev, sp) });
  }

  // values for the filter drop-downs (from the unfiltered paid records)
  const uniq = (xs) => [...new Set(xs.filter(Boolean))].sort();
  const options = { campaigns: uniq(sheetRows.map((r) => r.campaign)), countries: uniq(contacts.map((c) => c.country)), grades: uniq(contacts.map((c) => c.grade)), statuses: uniq(contacts.map((c) => c.st)), owners: uniq([...contacts.map((c) => c.ownerName), ...allDeals.map((d) => d.ownerName)]) };

  const dates = sheetRows.map((r) => r.date);
  return {
    range: [from, to], prevRange: [pFrom, pTo], platform, platforms, qualifiedStatuses: [...qualified],
    cur, prev, change, byPlatform, weekly, granularity, chartFrom, chartTo, zoomed, campaigns, channels, paidNoCampaign, deals, unattributed, funnel, cohorts, options, filters: F, spendless, changeImpact, changeMarkers,
    payLaterList: T, adjustmentList: A, meetingsFrom: meetings.length ? meetings.reduce((m, x) => (x.date < m ? x.date : m), '9999') : null,
    expected: { low: cfg.EXPECTED_VALUE.low, full: cfg.EXPECTED_VALUE.full },
    sources: { ...sources, sheetFirstDay: dates.length ? dates[0] : null, sheetLastDay: dates.length ? dates[dates.length - 1] : null },
  };
}

module.exports = { compute, derive, campaignOf, contactPaid, weekStart, pct };
