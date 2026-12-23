// Performance Marketing Insights: everything that is a business rule lives here, so it can change without touching the code.

// Tracking starts here (the Daily Lead Tracker's first day). Contacts created and deals closed before it are ignored.
const FROM = () => process.env.PM_FROM || '2026-10-06';

// The platforms that have their own tracker tab / report. Anything else paid that appears in the tracker is "Other paid".
const PAID = ['Meta', 'Google', 'OpenAI', 'Other paid'];

// HubSpot "Original Traffic Source" -> paid platform. Only these two are paid in HubSpot today; OpenAI leads have no
// HubSpot marker yet (the ChatGPT-ad-clicked field is empty), so they cannot be attributed until that is agreed.
const SOURCE_PLATFORM = { PAID_SOCIAL: 'Meta', PAID_SEARCH: 'Google' };
// Everything else is a non-paid channel, reported separately and kept out of every paid metric.
const CHANNEL_LABEL = {
  ORGANIC_SEARCH: 'Organic Search', DIRECT_TRAFFIC: 'Direct', REFERRALS: 'Referrals', OFFLINE: 'Offline / imported',
  OTHER_CAMPAIGNS: 'Other campaigns', SOCIAL_MEDIA: 'Organic Social', ORGANIC_SOCIAL: 'Organic Social', EMAIL_MARKETING: 'Email', AI_REFERRALS: 'AI referrals',
};

// A lead is "qualified" when its HubSpot Lead Status is one of these. Compared after lower-casing and dropping everything
// that is not a letter or digit, so "Open Deal", "OPEN_DEAL" and "open deal" are the same status.
// (The agreed list: Open deal, Application filled, Closed lost, No show, Meeting booked, Closed won, Acceptance Sent,
// Unresponsive, Lab Lead, Counsellor.) Override with PM_QUALIFIED_STATUSES, comma separated.
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const QUALIFIED = () => new Set((process.env.PM_QUALIFIED_STATUSES
  ? process.env.PM_QUALIFIED_STATUSES.split(',')
  : ['Open Deal', 'Application Filled', 'Closed (Lost)', 'No Show', 'Meeting Booked', 'Closed (Won)', 'Acceptance Sent', 'Unresponsive', 'Lab Lead', 'Counsellor']).map(norm));

// A lead is "unqualified" when HubSpot's Lead Status is exactly UNQUALIFIED (someone looked and rejected it; "New" or "Attempted to contact" are not counted).
// A campaign is flagged when more than PM_UNQUALIFIED_MAX_PCT (default 50) percent of its HubSpot leads are unqualified,
// once it has at least PM_UNQUALIFIED_MIN_LEADS (default 10) leads, so two leads out of three does not raise a flag.
const isUnqualified = (st) => norm(st) === 'unqualified';
const UNQUAL = () => ({ maxPct: Number(process.env.PM_UNQUALIFIED_MAX_PCT || 50), minLeads: Number(process.env.PM_UNQUALIFIED_MIN_LEADS || 10) });

// Deal stages of the Sales Pipeline (HubSpot ids). Closed Won is the portal's own setting.
const STAGE = {
  closedWon: process.env.HS_CLOSED_WON_STAGE || '4028500709',
  applicationFilled: process.env.PM_STAGE_APPLICATION_FILLED || '4056014552',
  acceptanceSent: process.env.PM_STAGE_ACCEPTANCE_SENT || '4440597219',
};

// Expected value of an open deal (USD): India and Pakistan pay less, everyone else the full price.
const LOW_PRICE_COUNTRIES = ['india', 'pakistan'];
const EXPECTED_VALUE = { low: Number(process.env.PM_EXPECTED_LOW || 2500), full: Number(process.env.PM_EXPECTED_FULL || 2500) };
const expectedValue = (country) => (LOW_PRICE_COUNTRIES.includes(String(country || '').trim().toLowerCase()) ? EXPECTED_VALUE.low : EXPECTED_VALUE.full);

// Who may edit (spend entries, tags, change log). Everyone else signed in can only view. Override with PM_EDITORS.
const emails = (v) => v.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
const EDITORS = () => emails(process.env.PM_EDITORS || 'arth@riseresearch.com,sanjay@riseresearch.com');
const pmAccess = (email) => (EDITORS().includes(String(email || '').trim().toLowerCase()) ? 'edit' : 'view');

module.exports = { FROM, PAID, SOURCE_PLATFORM, CHANNEL_LABEL, QUALIFIED, isUnqualified, UNQUAL, norm, STAGE, expectedValue, EXPECTED_VALUE, pmAccess };
