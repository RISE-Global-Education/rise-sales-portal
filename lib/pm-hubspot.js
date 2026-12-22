// HubSpot side of Performance Marketing Insights (read-only). Lists kept small so they fit in one stored file:
//   contacts  every contact created since tracking began: original source, campaign fields, lead status, country, grade, name, e-mail, city
//   won       Closed Won deals closed since tracking began
//   open      deals sitting at Acceptance Sent right now (the Expected ROAS pool)
//   deals     every deal created since tracking began, with the day it first reached Application Filled / Acceptance Sent / Closed Won
// Revenue is attributed to the ORIGINAL LEAD SOURCE: a deal takes its contact's source and campaign (the deal's own fields only
// when it has no contact), so a win is not lost just because the deal record lacks the ad source.
const hubspot = require('./hubspot');
const store = require('./store');
const { dayOf, dayStartMs } = require('./tz');
const cfg = require('./pm-config');

const KEY = 'pm-hubspot';
const t = (v) => String(v ?? '').trim();

const CONTACT_PROPS = ['createdate', 'hs_analytics_source', 'hs_analytics_source_data_1', 'hs_analytics_source_data_2', 'utm_campaign', 'partner', 'hs_latest_source', 'hs_lead_status', 'country', 'grade', 'firstname', 'lastname', 'email', 'city', 'hubspot_owner_id'];
const DEAL_PROPS = ['createdate', 'closedate', 'hs_closed_won_date', 'dealstage', 'amount', 'deal_country', 'dealname', 'hubspot_owner_id', 'hs_analytics_source', 'hs_analytics_source_data_1', 'hs_analytics_source_data_2', 'hs_analytics_latest_source', 'hs_analytics_latest_source_data_1', 'hs_analytics_latest_source_data_2'];

const shapeContact = (c) => {
  const p = c.properties || {};
  return { id: c.id, d: dayOf(p.createdate), t: Date.parse(p.createdate) || 0, src: t(p.hs_analytics_source), c1: t(p.hs_analytics_source_data_1), c2: t(p.hs_analytics_source_data_2), utm: t(p.utm_campaign), partner: t(p.partner), ls: t(p.hs_latest_source), st: t(p.hs_lead_status), country: hubspot.ctry(p.country), grade: t(p.grade),
    name: `${t(p.firstname)} ${t(p.lastname)}`.trim(), email: t(p.email).toLowerCase(), city: t(p.city), owner: t(p.hubspot_owner_id) };
};
const shapeDeal = (d) => {
  const p = d.properties || {};
  return { id: d.id, name: t(p.dealname), created: dayOf(p.createdate), d: dayOf(p.hs_closed_won_date || p.closedate), stage: t(p.dealstage), amount: Number(p.amount) || 0, country: hubspot.ctry(p.deal_country), owner: t(p.hubspot_owner_id), src: t(p.hs_analytics_source), c1: t(p.hs_analytics_source_data_1), c2: t(p.hs_analytics_source_data_2), lsrc: t(p.hs_analytics_latest_source), l1: t(p.hs_analytics_latest_source_data_1), l2: t(p.hs_analytics_latest_source_data_2) };
};

// first day each tracked stage was reached, from the deal's stage history
function reached(hist) {
  const first = (id) => { const h = (hist || []).filter((x) => x.stage === id).sort((a, b) => a.ts - b.ts)[0]; return h ? dayOf(new Date(h.ts).toISOString()) : ''; };
  return { app: first(cfg.STAGE.applicationFilled), acc: first(cfg.STAGE.acceptanceSent), won: first(cfg.STAGE.closedWon) };
}

// A deal takes the source/campaign fields and the student's details from its (first) contact
function link(deal, contactOf, ownerName) {
  const c = contactOf[deal.id];
  const base = { ...deal, dsrc: deal.src, dc1: deal.c1, dc2: deal.c2, ownerName: ownerName[deal.owner] || '' }; // dsrc/dc1/dc2 = the deal's own source fields, kept for the attribution rules
  if (!c) return { ...base, cid: '' };
  const useContact = !!c.src;
  return { ...base, cid: c.id, email: c.email, city: c.city, grade: c.grade, leadDay: c.d, leadStatus: c.st, contactName: c.name, cls: c.ls || '', src: useContact ? c.src : deal.src, c1: useContact ? c.c1 : deal.c1, c2: useContact ? c.c2 : deal.c2, utm: c.utm, partner: c.partner, country: deal.country !== 'Unknown' ? deal.country : c.country };
}

async function fetchAll() {
  const from = dayStartMs(cfg.FROM()); // start of that day in the report time zone (IST), the same day the rest of the numbers use
  const contacts = (await hubspot.searchAll('contacts', {
    filterGroups: [{ filters: [{ propertyName: 'createdate', operator: 'GTE', value: String(from) }] }],
    properties: CONTACT_PROPS,
  })).map(shapeContact);
  const dealQ = (filters) => hubspot.searchAll('deals', { filterGroups: [{ filters }], properties: DEAL_PROPS });
  const [wonRaw, openRaw, createdRaw] = await Promise.all([
    dealQ([{ propertyName: 'dealstage', operator: 'EQ', value: cfg.STAGE.closedWon }, { propertyName: 'closedate', operator: 'GTE', value: String(from) }]),
    dealQ([{ propertyName: 'dealstage', operator: 'EQ', value: cfg.STAGE.acceptanceSent }]),
    dealQ([{ propertyName: 'createdate', operator: 'GTE', value: String(from) }]),
  ]);
  const byId = new Map();
  for (const d of [...createdRaw, ...openRaw, ...wonRaw]) byId.set(d.id, shapeDeal(d));
  const ids = [...byId.keys()];

  // deal -> contact, then the contact's own record (older contacts are not in the list above)
  const assoc = await hubspot.contactsFor('deals', ids);
  const have = new Map(contacts.map((c) => [c.id, c]));
  const need = [...new Set(Object.values(assoc).map((a) => a[0]).filter((id) => id && !have.has(id)))];
  for (let i = 0; i < need.length; i += 100) {
    const r = await hubspot.call('/crm/v3/objects/contacts/batch/read', { inputs: need.slice(i, i + 100).map((id) => ({ id })), properties: CONTACT_PROPS });
    for (const c of r.results || []) have.set(c.id, shapeContact(c));
  }
  const contactOf = {};
  for (const id of ids) { const c = assoc[id] && have.get(assoc[id][0]); if (c) contactOf[id] = c; }

  const hist = await hubspot.dealHistory(ids);
  const base = (await store.get('hs-base')) || {};
  const ownerName = Object.fromEntries(Object.entries(base.owners || {}).map(([k, v]) => [k, v.name]));
  const deals = ids.map((id) => ({ ...link(byId.get(id), contactOf, ownerName), reached: reached(hist[id]) }));
  const pick = (list) => new Set(list.map((d) => d.id));
  const wonIds = pick(wonRaw), openIds = pick(openRaw);
  const slim = (d) => { const { reached: r, ...rest } = d; return rest; };
  return { contacts: contacts.map((c) => ({ ...c, ownerName: ownerName[c.owner] || '' })), won: deals.filter((d) => wonIds.has(d.id)).map(slim), open: deals.filter((d) => openIds.has(d.id)).map(slim), deals: deals.map((d) => ({ id: d.id, cid: d.cid, created: d.created, stage: d.stage, src: d.src, c1: d.c1, c2: d.c2, utm: d.utm, partner: d.partner, country: d.country, grade: d.grade, leadStatus: d.leadStatus, owner: d.owner, ownerName: d.ownerName, reached: d.reached })) };
}

// Called by the daily cron (api/cron/pm-refresh.js) and by the local server. Saves one file with its own timestamp.
async function refresh() {
  const data = await fetchAll();
  const saved = { updatedAt: new Date().toISOString(), from: cfg.FROM(), ...data };
  await store.put(KEY, saved);
  return { updatedAt: saved.updatedAt, contacts: data.contacts.length, won: data.won.length, open: data.open.length, deals: data.deals.length };
}

async function load() {
  return (await store.get(KEY)) || { updatedAt: null, contacts: [], won: [], open: [], deals: [] };
}

module.exports = { refresh, load, shapeContact, shapeDeal, reached, link, KEY };
