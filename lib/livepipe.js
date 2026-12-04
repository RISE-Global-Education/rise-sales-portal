// Live Deal Pipeline: the saved snapshot is refreshed every ~15 min (hourly on Vercel), so while the Deal Pipeline tab is open the
// server reads the pipeline's current deals straight from HubSpot and merges them over the snapshot's `openDeals` and `dealMoves`
// (the only two parts the pipeline view uses). A deal that moved stage since the snapshot therefore leaves its old stage and
// enters the new one at once; its stage history is re-read so "Moved into ..." counts it too.
//
// live    = [{ id, owner, stage, country }]  every deal in the Sales pipeline right now (HubSpot search)
// history = { dealId: [{ stage, ts }] }       full stage history of the deals that changed (HubSpot batch read)
const { dayIn } = require('./tz');
const { tzOf } = require('./config');

// the stage each deal is in according to the snapshot: its latest recorded move
function lastStages(moves) {
  const last = {};
  for (const m of moves) if (!last[m.deal] || m.tsMs > last[m.deal].tsMs) last[m.deal] = m;
  return Object.fromEntries(Object.entries(last).map(([id, m]) => [id, m.stage]));
}

// every Sales-pipeline deal as of now = the snapshot's picture (each deal's latest recorded move) with the recently modified deals
// (read live from HubSpot) laid over it. Lets the live read fetch only the deals modified since the snapshot instead of all of them.
function applyRecent(snapMoves, recent, info = {}) {
  const last = {};
  for (const m of snapMoves) if (!last[m.deal] || m.tsMs > last[m.deal].tsMs) last[m.deal] = m;
  const all = Object.fromEntries(Object.entries(last).map(([id, m]) => [id, { id, owner: m.owner, stage: m.stage, country: m.country, name: (info[id] || {}).name || '', created: (info[id] || {}).created || null }]));
  for (const d of recent) all[d.id] = d;
  return Object.values(all);
}

// deals whose live stage differs from the snapshot (or that the snapshot has never seen): their history must be re-read
const changedDeals = (snapMoves, live) => {
  const known = lastStages(snapMoves);
  return live.filter((d) => known[d.id] !== d.stage).map((d) => d.id);
};

// -> a copy of the snapshot data with live openDeals / dealMoves
function mergeLive(data, live, history = {}) {
  const repOf = {}; // owner id -> rep name, as the snapshot already knows them
  for (const x of [...data.dealMoves, ...data.openDeals]) if (x.owner && x.rep) repOf[x.owner] = x.rep;
  const closedIds = new Set(data.stages.filter((st) => /closed/i.test(st.label)).map((st) => st.id));
  const redone = new Set(Object.keys(history));
  const moves = data.dealMoves.filter((m) => !redone.has(m.deal));
  for (const [deal, hist] of Object.entries(history)) {
    const d = live.find((x) => x.id === deal);
    const rep = d && repOf[d.owner];
    if (!rep) continue; // an owner the portal does not track
    for (const h of hist) moves.push({ deal, country: d.country, owner: d.owner, rep, stage: h.stage, tsMs: h.ts, date: dayIn(h.ts, tzOf(rep)) });
  }
  const openDeals = live.filter((d) => !closedIds.has(d.stage) && repOf[d.owner]).map((d) => ({ id: d.id, owner: d.owner, stage: d.stage, country: d.country, rep: repOf[d.owner] }));
  const dealInfo = { ...(data.dealInfo || {}) };
  for (const d of live) dealInfo[d.id] = { name: d.name, created: d.created };
  return { ...data, dealMoves: moves, openDeals, dealInfo };
}

module.exports = { applyRecent, lastStages, changedDeals, mergeLive };
