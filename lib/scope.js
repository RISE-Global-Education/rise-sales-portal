// Who sees which deals. The commission numbers per person stay visible to everyone, but the DEAL-LEVEL detail
// (the lists behind the eye icons and the Closed Won Check rows: client names, e-mails, call and payment proof) is only for
// the person it belongs to and for the heads (rank 2 or more: Arth, Yash, Shreyans - RANKS in lib/config.js).
// Applied on the server, so another rep's deals are never sent to a rep's browser at all.
const { rankOf } = require('./config');

const seesAllDeals = (user) => !!user && rankOf(user.email) >= 2;

function scopeDeals(user, data) {
  if (seesAllDeals(user)) return data;
  const mine = (key) => key.slice(key.indexOf('|') + 1) === user.name; // keys are 'YYYY-MM|Team Member'
  const pick = (obj) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => mine(k)));
  const mineIds = new Set(Object.values(data.pipeDeals || {}).filter((d) => d.rep === user.name).map((d) => d.id));
  return {
    ...data,
    pipeLists: Object.fromEntries(Object.entries(data.pipeLists || {}).filter(([k]) => mine(k))),
    pipeDeals: Object.fromEntries(Object.entries(data.pipeDeals || {}).filter(([id]) => mineIds.has(id))),
    wonLists: Object.fromEntries(Object.entries(data.wonLists || {}).filter(([k]) => k === user.name)),
    leadItems: Object.fromEntries(Object.entries(data.leadItems || {}).filter(([, l]) => l.rep === user.name)),
    leadLists: Object.fromEntries(Object.entries(data.leadLists || {}).map(([k, ids]) => [k, ids.filter((id) => ((data.leadItems || {})[id] || {}).rep === user.name)]).filter(([, ids]) => ids.length)),
    meetLists: Object.fromEntries(Object.entries(data.meetLists || {}).filter(([k]) => k === user.name)),
    verify: (data.verify || []).filter((r) => r['Team Member'] === user.name),
    verified: pick(data.verified),
    unverified: pick(data.unverified),
  };
}

// a rep may raise a discrepancy on a deal only when it is theirs; wins = the snapshot's wins (id, rep)
function mayRaiseOn(user, dealId, wins) {
  if (seesAllDeals(user) || !dealId || !wins) return true;
  const w = wins.find((x) => x.id === dealId);
  return !!w && w.rep === user.name;
}

module.exports = { seesAllDeals, scopeDeals, mayRaiseOn };
