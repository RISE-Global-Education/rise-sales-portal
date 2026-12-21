// HubSpot side of Performance Marketing Insights (read-only). Three lists, kept small so they fit in one stored file:
//   contacts  every contact created since tracking began, with its original source, campaign fields, lead status, country, grade
//   won       Closed Won deals closed since tracking began, with amount, source and campaign fields
//   open      deals sitting at Application Filled or Acceptance Sent right now (the Expected ROAS pool)
// A deal's "Original Traffic Source" equals its contact's (checked on live data), so a deal is attributed by its own fields.
const hubspot = require('./hubspot');
const store = require('./store');
const { dayOf, dayStartMs } = require('./tz');
const cfg = require('./pm-config');

const KEY = 'pm-hubspot';
const t = (v) => String(v ?? '').trim();

const CONTACT_PROPS = ['createdate', 'hs_analytics_source', 'hs_analytics_source_data_1', 'hs_analytics_source_data_2', 'utm_campaign', 'partner', 'hs_lead_status', 'country', 'grade'];
const DEAL_PROPS = ['createdate', 'closedate', 'hs_closed_won_date', 'dealstage', 'amount', 'deal_country', 'dealname', 'hubspot_owner_id', 'hs_analytics_source', 'hs_analytics_source_data_1', 'hs_analytics_source_data_2'];

const shapeContact = (c) => {
  const p = c.properties || {};
  return { id: c.id, d: dayOf(p.createdate), src: t(p.hs_analytics_source), c1: t(p.hs_analytics_source_data_1), c2: t(p.hs_analytics_source_data_2), utm: t(p.utm_campaign), partner: t(p.partner), st: t(p.hs_lead_status), country: hubspot.ctry(p.country), grade: t(p.grade) };
};
const shapeDeal = (d) => {
  const p = d.properties || {};
  return { id: d.id, name: t(p.dealname), created: dayOf(p.createdate), d: dayOf(p.hs_closed_won_date || p.closedate), stage: t(p.dealstage), amount: Number(p.amount) || 0, country: hubspot.ctry(p.deal_country), owner: t(p.hubspot_owner_id), src: t(p.hs_analytics_source), c1: t(p.hs_analytics_source_data_1), c2: t(p.hs_analytics_source_data_2) };
};

async function fetchAll() {
  const from = dayStartMs(cfg.FROM()); // start of that day in the report time zone (IST), the same day the rest of the numbers use
  const contacts = (await hubspot.searchAll('contacts', {
    filterGroups: [{ filters: [{ propertyName: 'createdate', operator: 'GTE', value: String(from) }] }],
    properties: CONTACT_PROPS,
  })).map(shapeContact);
  const won = (await hubspot.searchAll('deals', {
    filterGroups: [{ filters: [{ propertyName: 'dealstage', operator: 'EQ', value: cfg.STAGE.closedWon }, { propertyName: 'closedate', operator: 'GTE', value: String(from) }] }],
    properties: DEAL_PROPS,
  })).map(shapeDeal);
  const open = (await hubspot.searchAll('deals', {
    filterGroups: [{ filters: [{ propertyName: 'dealstage', operator: 'IN', values: [cfg.STAGE.applicationFilled, cfg.STAGE.acceptanceSent] }] }],
    properties: DEAL_PROPS,
  })).map(shapeDeal);
  return { contacts, won, open };
}

// Called by the daily cron (api/cron/pm-refresh.js) and by the local server. Saves one file with its own timestamp.
async function refresh() {
  const data = await fetchAll();
  const saved = { updatedAt: new Date().toISOString(), from: cfg.FROM(), ...data };
  await store.put(KEY, saved);
  return { updatedAt: saved.updatedAt, contacts: data.contacts.length, won: data.won.length, open: data.open.length };
}

async function load() {
  return (await store.get(KEY)) || { updatedAt: null, contacts: [], won: [], open: [] };
}

module.exports = { refresh, load, shapeContact, shapeDeal, KEY };
