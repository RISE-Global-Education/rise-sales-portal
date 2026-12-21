// Targets shown as coloured chips. These are the sheet's own column-heading targets
// ("Portal Compliance (80+)", "20 Min Duration Compliance (50+)", "Average Call Duration (20+)", "Conversion Rate (30+)"),
// kept here in one place so they can be changed without touching the code. Every other number is calculated from API data.
const num = (v, d) => (v ? Number(v) : d);
// Sales team roster = exactly who appears in the portal and emails (names as in HubSpot). Each person's meetings, deals and
// contacts are dated in THEIR working time zone, so a US rep's evening call lands on the right day.
// Diego, Guillermo, Paula, Lucas and Reem work US hours (Eastern - set US_TZ to e.g. America/Chicago to change). Everyone else uses REPORT_TZ.
// To add a rep, add a line.
const US = process.env.US_TZ || 'America/New_York';
// HIDDEN people are kept in the lists below but filtered out everywhere (roster, regions, spam check, commission views, e-mails, login).
// To bring someone back, delete their name here.
const HIDDEN = ['Reem AbouElenain'];
const shown = (name) => !HIDDEN.includes(name);
const REPS = [
  { name: 'Arth Agarwal' },
  { name: 'Diego Alvarez', tz: US },
  { name: 'Guillermo Chavarria', tz: US },
  { name: 'Lucas Moreno', tz: US },
  { name: 'Muskaan Mir' },
  { name: 'Paula Jimenez', tz: US },
  { name: 'Pavitra N' },
  { name: 'Ramya Warrier' },
  { name: 'Reem AbouElenain', tz: US },
].filter((r) => shown(r.name));
const ROSTER = new Set(REPS.map((r) => r.name));
// Regional groups shown as extra rows in Metrics Summary and as options in the Team member filter.
// Ramya Warrier is in Team ROW for now.
const GROUPS = [
  { name: 'Team USA', members: ['Guillermo Chavarria', 'Lucas Moreno', 'Paula Jimenez', 'Diego Alvarez', 'Reem AbouElenain'] },
  { name: 'Team ROW', members: ['Muskaan Mir', 'Pavitra N', 'Arth Agarwal', 'Ramya Warrier'] },
].map((g) => ({ ...g, members: g.members.filter(shown) }));
// Commission rules (Commission Calculator tab). Everything resets each calendar month; the month is the Airtable Client Date.
// Only VERIFIED wins count: proof of conversation (Granola) + proof of payment (Airtable Follow Up Status = Client),
// or a discrepancy a manager accepted.
//  perClient:  fixed amount per verified client, by source (Counsellor / Direct, from Airtable's Counselor Source)
//  tiers:      marginal per-student tiers within the month: students 1-30 earn $0 each, 31-60 $50, 61-90 $75, 91+ $100
//  perMeeting: plus a fixed amount per meeting taken in the month (Granola-recorded or post-call sequence sent)
const INDIA = { currency: 'INR', perClient: { Counsellor: 2500, Direct: 5000 } };
const USA = { currency: 'USD', tiers: [{ upTo: 30, rate: 0 }, { upTo: 60, rate: 50 }, { upTo: 90, rate: 75 }, { upTo: Infinity, rate: 100 }] };
const COMMISSION = {
  'Arth Agarwal': INDIA, 'Muskaan Mir': INDIA, 'Pavitra N': INDIA,
  'Guillermo Chavarria': USA, 'Lucas Moreno': USA, 'Paula Jimenez': USA, 'Diego Alvarez': USA,
  'Ramya Warrier': { currency: 'USD', perClient: { Counsellor: 125, Direct: 125 }, perMeeting: 10 },
};
// Portal logins (e-mail = login ID). The password is the user's own e-mail address, except a user with `passwordEnv`,
// who signs in ONLY with the password in that environment variable. There is no password change on the portal. `name` must match the HubSpot owner name for reps, so their deals are recognised.
// Discrepancies (RBAC by rank): Yash and Shreyans = 3, Arth = 2, everyone else = 1 (not listed).
//  - VIEW: every signed-in user sees every discrepancy (read-only unless they may resolve or take part in it, see lib/disputes.js).
//  - RESOLVE (accept / reject / reopen): the top rank (Yash, Shreyans) resolves EVERY discrepancy, their own included; Arth (rank 2)
//    resolves only those whose owner is BELOW him (the reps'), never his own or the top rank's; reps (rank 1) resolve nothing,
//    not even their own. A discrepancy's OWNER is its Rep (or, with no rep, the person who raised it).
// To add a head, add a line to RANKS.
const RANKS = { 'yash@riseresearch.com': 3, 'shreyans@riseresearch.com': 3, 'rahul1@riseresearch.com': 3, 'arth@riseresearch.com': 2, 'sanjay@riseresearch.com': 2 };
const TOP_RANK = Math.max(...Object.values(RANKS));
const rankOf = (email) => RANKS[String(email || '').trim().toLowerCase()] || 1;
const ownerRank = (d) => {
  const owner = d.rep ? userByName(d.rep) : null;
  return d.rep ? (owner ? rankOf(owner.email) : 1) : rankOf(d.raisedByEmail);
};
const canResolve = (user, d) => {
  if (!user || !d) return false;
  const r = rankOf(user.email);
  return r >= 2 && (r >= TOP_RANK || r > ownerRank(d));
};
const USERS = [
  { email: 'yash@riseresearch.com', name: 'Yash Mundada', passwordEnv: 'YASH_PASSWORD' },
  { email: 'shreyans@riseresearch.com', name: 'Shreyans Lodha' },
  { email: 'sushanth@riseresearch.com', name: 'Sushant' },
  { email: 'arth@riseresearch.com', name: 'Arth Agarwal' },
  { email: 'muskaan@riseresearch.com', name: 'Muskaan Mir' },
  { email: 'pavitra@riseresearch.com', name: 'Pavitra N' },
  { email: 'guillermo@riseresearch.com', name: 'Guillermo Chavarria' },
  { email: 'paula@riseresearch.com', name: 'Paula Jimenez' },
  { email: 'lucas@riseresearch.com', name: 'Lucas Moreno' },
  { email: 'diego@riseresearch.com', name: 'Diego Alvarez' },
  { email: 'ramya@riseresearch.com', name: 'Ramya Warrier' },
  { email: 'reem@riseresearch.com', name: 'Reem AbouElenain' },
  { email: 'sanjay@riseresearch.com', name: 'Sanjay Kumar' },
  { email: 'rahul1@riseresearch.com', name: 'Rahul' },
].filter((u) => shown(u.name));
// Spam Check tab: each day, the editor(s) mark for every listed team member whether their e-mail and phone were checked for spam.
// Editors can tick the boxes (override with SPAM_EDITORS, comma-separated e-mails); every other signed-in user can view.
const SPAM_TEAM = ['Arth Agarwal', 'Muskaan Mir', 'Pavitra N', 'Guillermo Chavarria', 'Paula Jimenez', 'Lucas Moreno', 'Diego Alvarez', 'Ramya Warrier', 'Reem AbouElenain'].filter(shown);
const emails = (v) => v.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
const SPAM_EDITORS = () => emails(process.env.SPAM_EDITORS || 'guillermo@riseresearch.com');
const spamAccess = (email) => (SPAM_EDITORS().includes(email) ? 'edit' : 'view');
// Daily Checkin tab: per day, a list of check-ins (sales people, Granola link, summary). Editors add / edit / delete them
// (override with CHECKIN_EDITORS, comma-separated e-mails); every other signed-in user can view.
const CHECKIN_EDITORS = () => emails(process.env.CHECKIN_EDITORS || 'arth@riseresearch.com,yash@riseresearch.com,guillermo@riseresearch.com');
const checkinAccess = (email) => (CHECKIN_EDITORS().includes(email) ? 'edit' : 'view');
// Feedback tab: givers (Yash, Shreyans; override with FEEDBACK_GIVERS, comma-separated e-mails) write feedback to one sales
// person and see all of it. A sales person sees only the feedback written to them and can comment on it.
const FEEDBACK_GIVERS = () => emails(process.env.FEEDBACK_GIVERS || 'yash@riseresearch.com,shreyans@riseresearch.com');
const feedbackAccess = (email, name) => (FEEDBACK_GIVERS().includes(email) ? 'give' : REPS.some((r) => r.name === name) ? 'rep' : null);
const { pmAccess } = require('./pm-config');
const userByEmail = (e) => USERS.find((u) => u.email === String(e || '').trim().toLowerCase()) || null;
const userByName = (n) => USERS.find((u) => u.name === n) || null;
const tzOf = (name) => (REPS.find((r) => r.name === name) || {}).tz || process.env.REPORT_TZ || 'Asia/Kolkata';

module.exports = {
  REPS, ROSTER, GROUPS, tzOf, COMMISSION, USERS, RANKS, rankOf, canResolve, userByEmail, userByName, SPAM_TEAM, spamAccess, checkinAccess, feedbackAccess, pmAccess,
  TARGETS: {
    'Portal Compliance': num(process.env.TARGET_PORTAL, 80),
    '20 Min Duration Compliance': num(process.env.TARGET_20MIN, 50),
    'Average Call Duration': num(process.env.TARGET_AVG_DURATION, 20),
    'Conversion Rate': num(process.env.TARGET_CONVERSION, 30),
  },
};
