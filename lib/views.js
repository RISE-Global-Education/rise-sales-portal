// Computes the four tabs that replicate the sales spreadsheet, for a date range (+ optional rep).
// Input is the output of lib/build.js.
// Only people on the roster in lib/config.js are shown (this also leaves out managers and Granola-only people).
const { REPS, ROSTER, GROUPS, COMMISSION } = require('./config');
const inR = (d, from, to) => d && d >= from && d <= to;
// HubSpot "Lead Status" values (internal value -> label), in funnel order; anything else HubSpot adds later is grouped as "Other status"
const LEAD_STATUSES = [['UNQUALIFIED', 'Unqualified'], ['NEW', 'New Lead'], ['ATTEMPTED_TO_CONTACT', 'Email/ Messaged'], ['Meeting Booked', 'Meeting Booked'], ['No Show', 'No Show'], ['OPEN_DEAL', 'Open Deal'], ['OPEN', 'Application Filled'],
  ['Acceptance Sent', 'Acceptance Sent'], ['Closed (Won)', 'Closed (Won)'], ['BAD_TIMING', 'Closed (Lost)'], ['No longer Interested', 'No longer Interested'], ['Counsellor', 'Counsellor'], ['Lab Lead', 'Lab Lead']];
const LEAD_SOURCES = ['Google', 'Meta', 'HOSA', 'NSHSS', 'Counsellor Referrals', 'Organic'];
const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 + '%' : '—');
const avg = (a) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : '—');
// Tasks that are overdue RIGHT NOW: not completed and past their due time (HubSpot's own live is_overdue rule).
// Pending, created and completed tasks are deliberately not reported.
const overdueNow = (tasks) => { const now = Date.now(); let n = 0; for (const t of tasks) if (t.doneMs == null && t.dueMs < now) n++; return n; };
const taken = (m) => m.granola || m.postCallSent; // meeting counts if on Granola OR post-call sequence sent

function compute(all, from, to, today, rep, opts = {}) {
  // opts.overdue = { repName: count } from a live HubSpot query; falls back to the saved tasks when absent
  const ov = (name, list) => (opts.overdue ? opts.overdue[name] || 0 : overdueNow(list));
  // Filters. rep = '' | 'Name' | 'Team USA' | 'A|B|Team ROW' (several people and/or regions); opts.country = 'United States|India' (lead country)
  const tokens = String(rep || '').split('|').map((t) => t.trim()).filter(Boolean);
  const selNames = tokens.length ? new Set(tokens.flatMap((t) => { const g = GROUPS.find((x) => x.name === t); return g ? g.members : [t]; })) : null;
  const selGroups = new Set(tokens.filter((t) => GROUPS.some((g) => g.name === t)));
  const inSel = (name) => !selNames || selNames.has(name);
  const ok = (x) => inSel(x.rep);
  const cs = opts.country ? new Set(String(opts.country).split('|').map((c) => c.trim()).filter(Boolean)) : null;
  // opts.source = '' (All) | one or several of 'Google|Meta|HOSA|NSHSS|Counsellor Referrals|Organic': lead source from the Airtable "partner" field (see lib/build.js)
  const srcs = new Set(String(opts.source || '').split('|').map((s) => s.trim()).filter((s) => s && s !== 'All'));
  const src = [...srcs].join(', ');
  const sOk = (x) => !srcs.size || srcs.has(require('./airtable').canon(x.source || 'Organic'));
  const cOk = (x) => (!cs || cs.has(x.country || 'Unknown')) && sOk(x); // tasks have no country / source, so they are never filtered by them
  const keep = (x) => ROSTER.has(x.rep);
  const kc = (x) => keep(x) && cOk(x);
  // A Closed Won deal is dated by its Airtable Client Date (the day the client was confirmed), falling back to the HubSpot
  // close date when the deal has no Airtable client record - the same date Closed Won Check and the Commission Calculator use,
  // so every tab counts a deal in the same day / month.
  const clientDay = {}; for (const w of all.wins || []) if (w.pay && w.pay.clientDate) clientDay[w.id] = w.pay.clientDate;
  const wonOn = (d) => ({ ...d, wonDate: clientDay[d.id] || d.closedDate });
  // deal moves / open deals carry no lead source, so the source filter does not apply to them (Deal Pipeline)
  const data = { meetings: all.meetings.filter(kc), deals: all.deals.filter(kc).map(wonOn), tasks: all.tasks.filter(keep), leads: (all.leads || []).filter(kc), stages: all.stages || [], dealMoves: (all.dealMoves || []).filter((x) => keep(x) && (!cs || cs.has(x.country || 'Unknown'))), openDeals: (all.openDeals || []).filter((x) => keep(x) && (!cs || cs.has(x.country || 'Unknown'))), granola: all.granola.filter(kc) };
  // every country seen on leads (for the filter list), most contacts first
  const cc = {}; for (const l of all.leads || []) if (keep(l)) cc[l.country || 'Unknown'] = (cc[l.country || 'Unknown'] || 0) + 1;
  const countries = Object.entries(cc).sort((a, b) => (a[0] === 'Unknown') - (b[0] === 'Unknown') || b[1] - a[1]).map(([name, n]) => ({ name, n }));
  const meetings = data.meetings.filter((m) => ok(m) && inR(m.date, from, to));
  const granola = data.granola.filter((g) => ok(g) && inR(g.date, from, to));
  const deals = data.deals.filter((d) => ok(d) && inR(d.wonDate, from, to));
  // Dashboard Closed Won comes from Airtable: every paid client (Follow Up Status = Client) dated by its Client Date. A client takes the rep
  // (and country / lead source) of the HubSpot deal that proves its payment; one with no owned deal has no rep ('No rep') and counts only for
  // the whole team, and only while no rep / country / source filter is chosen.
  const winOf = {}; for (const w of all.wins || []) if (w.pay) winOf[w.pay.id] = w;
  const wonClients = (all.airtableClients || []).filter((c) => inR(c.clientDate, from, to)).map((c) => { const w = winOf[c.id], rep = w && ROSTER.has(w.rep) ? w.rep : ''; return { ...c, rep, country: rep ? w.country : '', leadSource: rep ? w.source : '', dealId: rep ? w.id : '', link: rep ? w.link : '' }; });
  const noFilter = !selNames && !cs && !srcs.size;
  const wonFor = (label, pred) => wonClients.filter((c) => (c.rep ? ok(c) && cOk({ country: c.country, source: c.leadSource }) && pred(c) : label === 'Team' && noFilter));
  const repTasks = (r) => data.tasks.filter((t) => t.rep === r);
  // Everyone on the roster is always listed (a new rep with no meetings yet still appears, with zeros)
  const reps = REPS.map((r) => r.name).sort();

  // Daily Tracker: one row per date + person with activity
  const key = (d, r) => d + '|' + r, rows = {};
  const row = (d, r) => (rows[key(d, r)] = rows[key(d, r)] || { Date: d, Person: r, tk: 0, rec: 0, pc: 0 });
  for (const m of meetings) {
    if (!taken(m)) continue;
    const x = row(m.date, m.rep);
    if (taken(m)) x.tk++;
    if (m.granola) { x.rec++; if (m.postCallSent) x.pc++; }
  }
  const daily = Object.values(rows).sort((a, b) => (a.Date < b.Date ? 1 : a.Date > b.Date ? -1 : a.Person.localeCompare(b.Person))).map((x) => ({
    Date: x.Date,
    Person: x.Person,
    'No of Meets Taken': x.tk,
    'Granola Recorded': x.tk ? (x.rec >= x.tk ? 'Yes' : 'No') : 'NA',
    'Post-Call Sequence Sent': x.rec ? (x.pc >= x.rec ? 'Yes' : 'No') : 'NA',
  }));

  // Compliance Score Monitor. (The sheet computes the Granola / Post-Call percentages per DAY from hand-typed Yes/No cells;
  // here they are per MEETING, which is stricter-by-detail but closer to the sheet's numbers than a strict all-meetings-that-day rule.)
  const compliance = reps.filter(inSel).map((r) => {
    const mm = meetings.filter((m) => m.rep === r), gg = granola.filter((g) => g.rep === r);
    const tk = mm.filter(taken), rec = mm.filter((m) => m.granola);
    const dur = gg.map((g) => g.durationMin).filter((x) => x != null);
    const won = wonFor(r, (c) => c.rep === r).length; // Airtable paid clients, like the dashboard Closed Won
    const rt = repTasks(r);
    return {
      'Team Member': r,
      'Overdue Tasks': ov(r, rt),
      'Granola Compliance': pct(rec.length, tk.length),
      'Post-Call Compliance': pct(rec.filter((m) => m.postCallSent).length, rec.length),
      'Portal Compliance': pct(gg.filter((g) => g.portal).length, gg.length),
      '20 Min Duration Compliance': pct(dur.filter((d) => d >= 20).length, dur.length),
      'Average Call Duration': avg(dur),
      'Deals Closed': won,
      'Total Meetings Taken': tk.length,
      'Conversion Rate': pct(won, tk.length),
    };
  });

  // Dashboard (Granola meeting compliance)
  const d20 = granola.filter((g) => g.durationMin != null && g.durationMin >= 20).length;
  const dashboard = [
    ['Total Meetings', granola.length],
    ['Meetings 20+ Minutes', d20],
    ['Meetings Under 20 Minutes', granola.filter((g) => g.durationMin != null && g.durationMin < 20).length],
    ['20+ Minute Compliance', pct(d20, granola.length)],
    ['Portal Mentioned', granola.filter((g) => g.portal).length],
    ['Portal Not Mentioned', granola.filter((g) => !g.portal).length],
  ];

  // Meeting Tracker (Granola notes)
  const tracker = granola.slice().sort((a, b) => b.startMs - a.startMs).map((g) => ({
    Date: g.date, Meeting: g.title, Owner: g.rep, Attendees: g.attendees,
    'Scheduled Duration (min)': g.scheduledMin ?? '', 'Actual Transcript Duration (min)': g.durationMin ?? '',
    '20+ Minutes?': g.durationMin == null ? '' : g.durationMin >= 20 ? 'Yes' : 'No',
    'Portal Mentioned?': g.portal ? 'Yes' : 'No', 'Granola Note': g.link, Summary: g.summary,
  }));

  // Metrics Summary: every metric from the spec, per rep + team, for the selected range
  const summary = (label, pred, rt) => {
    const mm = data.meetings.filter((m) => pred(m) && inR(m.date, from, to));
    const gg = data.granola.filter((g) => pred(g) && inR(g.date, from, to));
    const dl = wonFor(label, pred);
    const ld = data.leads.filter((l) => pred(l) && inR(l.date, from, to));
    const taken_ = mm.filter(taken), rec = mm.filter((m) => m.granola);
    const dur = gg.map((g) => g.durationMin).filter((x) => x != null);
    const booked = ld.filter((l) => l.booked).length;
    const mLd = ld.filter((l) => l.meta), mBooked = mLd.filter((l) => l.booked).length, oBooked = booked - mBooked;
    return {
      'Team Member': label,
      'Closed Won': dl.length,
      'Meetings Taken': taken_.length,
      'Contacts': ld.length,
      'Leads Claimed': data.leads.filter((l) => pred(l) && inR(l.claimedDate, from, to)).length,
      'Booked Call': booked,
      'Lead-to-Meeting %': pct(booked, ld.length),
      'Meta Contacts': mLd.length,
      'Meta Booked Call': mBooked,
      'Meta Lead-to-Meeting %': pct(mBooked, mLd.length),
      'Other Contacts': ld.length - mLd.length,
      'Other Booked Call': oBooked,
      'Other Lead-to-Meeting %': pct(oBooked, ld.length - mLd.length),
      'Close Rate (of meetings)': pct(dl.length, taken_.length),
      'Close Rate (of contacts)': pct(dl.length, ld.length),
      'Post-Call Sent': rec.filter((m) => m.postCallSent).length,
      'Post-Call Pending': rec.filter((m) => !m.postCallSent).length,
      'Overdue Tasks': rt ? ov(label, rt) : 0,
      'Portal Mentioned': gg.filter((g) => g.portal).length,
      'Avg Duration (min)': avg(dur),
    };
  };
  const team = summary('Team', ok); // 'Team' = everyone currently selected
  const allRepRows = reps.map((r) => summary(r, (x) => x.rep === r, repTasks(r)));
  team['Overdue Tasks'] = allRepRows.filter((x) => inSel(x['Team Member'])).reduce((a, x) => a + x['Overdue Tasks'], 0); // team = sum of the reps shown
  // regional subtotals: sum / recompute from the members' data
  const groupRows = GROUPS.map((g) => {
    const r = summary(g.name, (x) => g.members.includes(x.rep));
    r['Overdue Tasks'] = allRepRows.filter((x) => g.members.includes(x['Team Member'])).reduce((a, x) => a + x['Overdue Tasks'], 0);
    return r;
  });
  const metrics = [...allRepRows.filter((x) => inSel(x['Team Member'])), ...groupRows.filter((x) => !selNames || selGroups.has(x['Team Member'])), team];

  // Deal Pipeline: deals that moved INTO each stage in the range, plus deals currently open in each stage
  // a deal counts only under the stage it is in now (its latest move), once, however many stages it passed through
  const nowStage = {}; for (const m of data.dealMoves) if (!nowStage[m.deal] || m.tsMs > nowStage[m.deal].tsMs) nowStage[m.deal] = m;
  const seen = new Set();
  const moves = data.dealMoves.filter((m) => inR(m.date, from, to) && nowStage[m.deal].stage === m.stage && !seen.has(m.deal + '|' + m.stage) && seen.add(m.deal + '|' + m.stage));
  const openStages = data.stages.filter((st) => !/closed/i.test(st.label));
  const pipe = (label, pred) => ({
    'Team Member': label,
    ...Object.fromEntries(data.stages.map((st) => ['Moved to ' + st.label, moves.filter((m) => pred(m) && m.stage === st.id).length])),
    ...Object.fromEntries(openStages.map((st) => ['Open now: ' + st.label, data.openDeals.filter((d) => pred(d) && d.stage === st.id).length])),
  });
  const pipeline = [...reps.filter(inSel).map((r) => pipe(r, (x) => x.rep === r)), pipe('Team', ok)];
  // the deals behind each pipeline number (the eye buttons): pipeLists['<column>|<Team Member>'] = [deal ids], pipeDeals[id] = detail incl. stage history
  const pipeLists = {}, pipeDeals = {}, info = data.dealInfo || all.dealInfo || {}, stageLabel = Object.fromEntries(data.stages.map((st) => [st.id, st.label]));
  const histOf = {}; for (const m of data.dealMoves) (histOf[m.deal] = histOf[m.deal] || []).push(m);
  const addDeal = (id, rep, country, stage) => {
    if (pipeDeals[id]) return;
    const hist = (histOf[id] || []).slice().sort((a, b) => a.tsMs - b.tsMs).map((m) => ({ stage: stageLabel[m.stage] || m.stage, ts: m.tsMs, date: m.date }));
    pipeDeals[id] = { id, name: (info[id] || {}).name || '', rep, country, stage: stageLabel[stage] || stage, created: (info[id] || {}).created || null, history: hist, link: all.portalId ? 'https://app.hubspot.com/contacts/' + all.portalId + '/record/0-3/' + id : '' };
  };
  for (const row of pipeline) {
    const who = row['Team Member'], mine = who === 'Team' ? ok : (x) => x.rep === who;
    for (const st of data.stages) {
      const ids = [...new Set(moves.filter((m) => mine(m) && m.stage === st.id).map((m) => m.deal))];
      ids.forEach((id) => { const m = moves.find((x) => x.deal === id); addDeal(id, m.rep, m.country, ((histOf[id] || []).slice().sort((a, b) => b.tsMs - a.tsMs)[0] || m).stage); });
      if (ids.length) pipeLists['Moved to ' + st.label + '|' + who] = ids;
    }
    for (const st of openStages) {
      const open = data.openDeals.filter((d) => mine(d) && d.stage === st.id && d.id);
      open.forEach((d) => addDeal(d.id, d.rep, d.country, d.stage));
      if (open.length) pipeLists['Open now: ' + st.label + '|' + who] = open.map((d) => d.id);
    }
  }
  // Dashboard "Closed Won": the deals closed in the selected dates (same dating as the number), one list per person and for the team
  const wonLists = {};
  for (const who of [...reps.filter(inSel), 'Team']) {
    const won = wonFor(who, who === 'Team' ? ok : (c) => c.rep === who);
    if (won.length) wonLists[who] = won.slice().sort((a, b) => (a.clientDate < b.clientDate ? 1 : a.clientDate > b.clientDate ? -1 : 0)).map((c) => ({ name: c.name, date: c.clientDate, rep: c.rep || 'No rep', country: c.country, pkg: c.pkg || '', counselor: c.counselor || '', studentEmail: c.studentEmail || '', parentEmail: c.parentEmail || '', link: c.link || '' }));
  }

  // Dashboard "Meetings Taken": the meetings behind the number (recorded on Granola or post-call sent), per person and for the team
  const meetLists = {};
  for (const who of [...reps.filter(inSel), 'Team']) {
    const list = data.meetings.filter((m) => (who === 'Team' ? ok(m) : m.rep === who) && inR(m.date, from, to) && taken(m))
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : String(a.title).localeCompare(String(b.title))))
      .map((m) => ({ date: m.date, title: m.title || '(no title)', rep: m.rep, country: m.country || 'Unknown', source: m.source || '', granola: !!m.granola, postCall: !!m.postCallSent, portal: !!m.portal, min: m.durationMin, startMs: m.startMs || null, note: m.note || null,
        link: all.portalId && /^\d+$/.test(String(m.id)) ? 'https://app.hubspot.com/contacts/' + all.portalId + '/record/0-47/' + m.id : '' }));
    if (list.length) meetLists[who] = list;
  }

  // Lead Status tab: the leads created in the selected dates, by lead source, split by their HubSpot Lead Status (current status)
  const lsLeads = data.leads.filter((l) => ok(l) && inR(l.date, from, to)), known = new Set(LEAD_STATUSES.map((s) => s[0]));
  const lsRow = (label, list) => {
    const r = { Source: label, Leads: list.length };
    for (const [v, name] of LEAD_STATUSES) r[name] = list.filter((l) => l.status === v).length;
    r['Other status'] = list.filter((l) => l.status && !known.has(l.status)).length;
    r['No status'] = list.filter((l) => !l.status).length;
    return r;
  };
  const leadLists = {}, leadItems = {};
  const lsAdd = (src, col, l, st) => { (leadLists[src + '|' + col] = leadLists[src + '|' + col] || []).push(l.id); leadItems[l.id] = leadItems[l.id] || { id: l.id, name: l.name || '', email: l.email || '', rep: l.rep, country: l.country || 'Unknown', date: l.date, source: require('./airtable').canon(l.source || 'Organic'), status: st, link: all.portalId ? 'https://app.hubspot.com/contacts/' + all.portalId + '/record/0-1/' + l.id : '' }; };
  for (const l of lsLeads) {
    const s = require('./airtable').canon(l.source || 'Organic'), st = !l.status ? 'No status' : known.has(l.status) ? LEAD_STATUSES.find((x) => x[0] === l.status)[1] : 'Other status';
    for (const src of [s, 'All sources']) { lsAdd(src, 'Leads', l, st); lsAdd(src, st, l, st); }
  }
  const leadStatus = [...LEAD_SOURCES.map((s) => lsRow(s, lsLeads.filter((l) => require('./airtable').canon(l.source || 'Organic') === s))), lsRow('All sources', lsLeads)];

  const { verify, commission, disputes, unverified, verified, rules } = commissionViews(all, from, to, inSel, cOk, opts.disputes || []);

  // Unclaimed Deals (Commission Calculator): paid Airtable clients with no HubSpot deal. They have no rep, country or lead source, so only the dates apply (by Airtable Client Date)
  const unclaimed = (all.unclaimedDeals || []).filter((c) => inR(c.clientDate, from, to)).sort((a, b) => String(b.clientDate || '').localeCompare(String(a.clientDate || '')))
    .map((c) => ({ Date: c.clientDate, 'Days Unclaimed': Math.max(0, Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(c.clientDate + 'T12:00:00Z')) / 864e5)), Client: c.name, 'Student Email': c.studentEmail || '', 'Parent Email': c.parentEmail || '', Package: c.pkg || '', Source: c.source, 'Counsellor / Direct': c.counselor || 'Direct', Airtable: all.airtableLink ? all.airtableLink + '/' + c.id : '' }));
  return { range: [from, to], source: src || 'All', targets: require('./config').TARGETS, unclaimed, reps, groups: GROUPS.map((g) => g.name), countries, compliance, dashboard, daily, tracker, metrics, pipeline, pipeLists, pipeDeals, meetLists, wonLists, leadStatus, leadLists, leadItems, verify, commission, disputes, unverified, verified, rules, airtableLink: all.airtableLink || '' };
}

// ---------------- Closed Won Check + Commission Calculator + Discrepancies ----------------
// A win is VERIFIED when it has proof of conversation (the rep's own Granola note with the client, with a transcript)
// AND proof of payment (Airtable Follow Up Status = Client), or when a manager set a discrepancy raised for it to Accepted (in Airtable).
const month = (d) => (d ? d.slice(0, 7) : null);
const monthsIn = (from, to) => {
  const out = []; let [y, m] = from.slice(0, 7).split('-').map(Number); const [ty, tm] = to.slice(0, 7).split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); if (++m > 12) { m = 1; y++; } }
  return out;
};
// marginal tiers: tiers = [{upTo, rate}], e.g. 45 students with [30@$0, 60@$50, ...] = 30*0 + 15*50 = $750
const tierPay = (n, tiers) => { let prev = 0, sum = 0; for (const t of tiers) { sum += Math.max(0, Math.min(n, t.upTo) - prev) * t.rate; prev = t.upTo; if (n <= t.upTo) break; } return sum; };
const ruleText = (r) => (r.tiers ? 'Per student, marginal: 1-30 $0, 31-60 $50, 61-90 $75, 91+ $100'
  : r.perMeeting ? `$${r.perClient.Direct} per client + $${r.perMeeting} per meeting taken`
  : `Counsellor ₹${r.perClient.Counsellor.toLocaleString('en-IN')} · Direct ₹${r.perClient.Direct.toLocaleString('en-IN')} per client`);

function classify(w, accepted) {
  const call = !!w.call, tr = !!(w.call && w.call.transcript), pay = !!w.pay;
  if (call && tr && pay) return 'Verified';
  if (accepted) return 'Accepted (discrepancy)';
  const miss = [];
  if (!call) miss.push('call'); else if (!tr) miss.push('transcript');
  if (!pay) miss.push(w.payTakenBy ? 'payment (duplicate)' : 'payment');
  return 'Missing ' + miss.join(' + ');
}

function commissionViews(all, from, to, inSel, cOk, disputeList) {
  const wins = (all.wins || []).filter((w) => ROSTER.has(w.rep)).map((w) => ({ ...w }));
  const byId = Object.fromEntries(wins.map((w) => [w.id, w]));
  const accepted = new Set(disputeList.filter((d) => d.status === 'accepted' && d.dealId).map((d) => d.dealId));
  const acceptedBy = {}; // deal id -> who accepted its discrepancy, and when (shown in the row's Details)
  for (const d of disputeList) if (d.status === 'accepted' && d.dealId && d.resolvedBy) acceptedBy[d.dealId] = { by: d.resolvedBy, at: String(d.resolvedAt || '').slice(0, 10) };
  for (const w of wins) {
    w.status = classify(w, accepted.has(w.id));
    w.ok = w.status === 'Verified' || w.status === 'Accepted (discrepancy)';
    // a win's date everywhere in the commission views = its Airtable Client Date; a deal with no Airtable client record
    // (so no Client Date, and never verified by payment) falls back to its HubSpot close date
    w.date = (w.pay && w.pay.clientDate) || w.closedDate;
    w.month = month(w.date);
  }

  // Closed Won Check: every Closed Won deal closed in the selected dates, with its two proofs
  const newestFirst = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
  const toRow = (w) => {
      const notes = [];
      if (w.status === 'Accepted (discrepancy)' && acceptedBy[w.id]) notes.push(`Accepted by ${acceptedBy[w.id].by}${acceptedBy[w.id].at ? ' on ' + acceptedBy[w.id].at : ''} (discrepancy)`);
      if (w.call) notes.push(`Call ${w.call.date || ''} (${w.call.via}${w.call.durationMin != null ? ', ' + w.call.durationMin + ' min' : ''})`);
      else if (w.callOtherRep.length) notes.push('Call found only under ' + w.callOtherRep.join(', '));
      if (!w.call && w.hint) notes.push(`Possible call (not counted, different e-mail): “${w.hint.title}” ${w.hint.date || ''}${w.hint.emails.length ? ' with ' + w.hint.emails.join(', ') : ''}`);
      if (w.pay) notes.push(`Paid: ${w.pay.name || 'client'} (${w.pay.matchedOn}${w.pay.counselor ? ', ' + w.pay.counselor : ''})`);
      else if (w.payTakenBy) { const o = byId[w.payTakenBy]; notes.push(`Payment record already proves ${o ? o.name + ' (' + o.rep + ')' : 'deal ' + w.payTakenBy}: possible duplicate deal`); }
      if (!w.pay) notes.push('No Airtable Client Date: dated by the HubSpot close date');
      if (!w.emails.length) notes.push('Deal has no e-mail in HubSpot');
      else if (!w.pay || !w.call) notes.push('E-mails checked: ' + w.emails.join(', '));
      return {
        Date: w.date, 'Team Member': w.rep, Client: w.name,
        'Call Proof': w.call ? 'Yes' : 'No', Transcript: w.call ? (w.call.transcript ? 'Yes' : 'No') : 'NA', 'Granola Note': w.call ? w.call.link : '',
        'Possible Call': !w.call && w.hint ? w.hint.link : '',
        'Payment Proof': w.pay ? 'Yes' : 'No', 'HubSpot Closed': w.closedDate, Source: w.pay ? w.pay.source : '—',
        Status: w.status, Details: notes.join(' · '), HubSpot: w.link, Discrepancy: w.id,
      };
    };
  const verify = wins.filter((w) => inSel(w.rep) && cOk(w) && inR(w.date, from, to)).sort(newestFirst).map(toRow);

  // Commission Calculator: one row per rep per calendar month touched by the selected dates (resets every month).
  // Ignores the Lead country filter: commission is per person.
  const known = wins.map((w) => w.month).filter(Boolean).sort();
  // a long range (e.g. "All time") starts at the first month with a win instead of listing empty years
  const start = monthsIn(from, to).length > 12 && known.length && from < known[0] ? known[0] + '-01' : from;
  const months = start <= to ? monthsIn(start, to) : [];
  const meetings = all.meetings.filter((m) => ROSTER.has(m.rep) && (m.granola || m.postCallSent)); // = "Meetings Taken"
  const commission = [], tot = {};
  const unverified = {}; // 'YYYY-MM|Rep' -> the unverified deals behind that row's count (opened from the eye icon)
  const verified = {};   // 'YYYY-MM|Rep' -> the verified deals behind 'Verified Wins', with what each one pays
  const rate = (t, i) => (t.find((x) => i <= x.upTo) || { rate: 0 }).rate; // tier rate of the i-th student
  for (const mo of months.slice().reverse()) for (const rep of REPS.map((r) => r.name).sort()) {
    const r = COMMISSION[rep];
    if (!r || !inSel(rep)) continue;
    // the whole month (commission resets monthly: tiers count the n-th student of the MONTH) ...
    const okMonth = wins.filter((w) => w.rep === rep && w.month === mo && w.ok)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    // ... but every number shown counts only the selected dates (Client Date for deals, meeting date for meetings)
    const ok = okMonth.filter((w) => inR(w.date, from, to));
    const src = (w) => (w.pay ? w.pay.source : 'Counsellor'); // accepted without a payment record: the lower (counsellor) rate
    const nC = ok.filter((w) => src(w) === 'Counsellor').length, nD = ok.length - nC;
    const nMeet = meetings.filter((m) => m.rep === rep && month(m.date) === mo && inR(m.date, from, to)).length; // shown for every rep
    // payout (never sent to the portal, see withoutPay in lib/service.js) is for the whole month
    const mC = okMonth.filter((w) => src(w) === 'Counsellor').length, mD = okMonth.length - mC;
    const mMeet = meetings.filter((m) => m.rep === rep && month(m.date) === mo).length;
    const amount = r.tiers ? tierPay(okMonth.length, r.tiers) : mC * r.perClient.Counsellor + mD * r.perClient.Direct + (r.perMeeting ? mMeet * r.perMeeting : 0);
    const split = !r.tiers && !r.perMeeting;
    // per-deal payout, in Client Date order (for the tiers: the n-th verified student of the month)
    const fmtAmt = (n) => (r.currency === 'INR' ? '₹' + n.toLocaleString('en-IN') : '$' + n.toLocaleString('en-US'));
    if (ok.length) verified[mo + '|' + rep] = ok.map((w) => ({ w, i: okMonth.indexOf(w) })).map(({ w, i }) => ({
      ...toRow(w),
      Pays: r.tiers ? `Student #${i + 1} of ${okMonth.length} this month: ${fmtAmt(rate(r.tiers, i + 1))}`
        : `${fmtAmt(r.perClient[src(w)])}${split ? ' (' + src(w) + (w.pay ? '' : ', no payment record: counsellor rate') + ')' : ' per client'}`,
    }));
    commission.push({
      Month: mo, 'Team Member': rep, 'Verified Wins': ok.length,
      'Unverified Wins': (unverified[mo + '|' + rep] = wins.filter((w) => w.rep === rep && !w.ok && w.month === mo && inR(w.date, from, to)).sort(newestFirst).map(toRow)).length,
      Counsellor: nC, Direct: nD, // every rep (Counsellor includes a win accepted without an Airtable record)
      'Meetings Taken': nMeet, Commission: amount, Currency: r.currency,
      // open discrepancies about deals dated in the selection (or, without a deal, raised in it)
      'Open Discrepancies': disputeList.filter((d) => { if (d.status !== 'open' || d.rep !== rep) return false; const day = d.dealId && byId[d.dealId] ? byId[d.dealId].date : String(d.at || '').slice(0, 10); return month(day) === mo && inR(day, from, to); }).length,
    });
    tot[r.currency] = (tot[r.currency] || 0) + amount;
  }
  for (const [cur, v] of Object.entries(tot)) commission.push({ Month: '', 'Team Member': `Team (${cur})`, 'Verified Wins': '', 'Unverified Wins': '', Counsellor: '', Direct: '', 'Meetings Taken': '', Commission: v, Currency: cur, 'Open Discrepancies': '' });

  // Discrepancies raised on the portal (open first, then newest first)
  const disputes = disputeList.filter((d) => !d.rep || inSel(d.rep))
    .sort((a, b) => ((a.status === 'open') !== (b.status === 'open') ? (a.status === 'open' ? -1 : 1) : a.at < b.at ? 1 : -1))
    .map((d) => ({
      Raised: d.at.slice(0, 10), 'Team Member': d.rep || '—', Client: d.dealId && byId[d.dealId] ? byId[d.dealId].name : d.client, Reason: d.reason, Details: d.details,
      Proof: d.link || '', 'Raised By': d.raisedBy, Status: d.status === 'open' ? 'Open' : d.status === 'accepted' ? 'Accepted' : 'Rejected',
      Resolution: d.status === 'open' ? '' : `${d.resolvedBy || ''}${d.note ? ': ' + d.note : ''}`,
      Comments: (d.comments || []).length, Files: (d.attachments || []).length + (d.comments || []).reduce((a, c) => a + (c.attachments || []).length, 0),
      Thread: d.id,
    }));
  for (const k of Object.keys(unverified)) if (!unverified[k].length) delete unverified[k];
  // each rep's rule in words (shown at the top of their Verified Wins dialog, not as a table column)
  const rules = Object.fromEntries(Object.entries(COMMISSION).map(([rep, r]) => [rep, ruleText(r)]));
  return { verify, commission, disputes, unverified, verified, rules };
}

module.exports = { compute, tierPay };
