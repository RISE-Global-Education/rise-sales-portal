// Airtable adapter (read-only): the paid-client list used as PROOF OF PAYMENT for Closed Won deals.
// Source: base "Student Pipeline" -> the form-responses table "Research Scholar Application".
//  - paid      = Follow Up Status is "Client"   (same 934 records as the "Yash Tests, do not delete" view)
//  - date      = Client Date (the month the commission falls in)
//  - source    = Counselor Source (see below)
// Override with the env vars below (AIRTABLE_CLIENTS_VIEW, if set, is used instead of the Follow Up Status filter).
// Each client's "Counselor Source" link says whether the sale came through a counsellor or was direct: the link to the
// Counselor Record whose Company Name is "Direct" (or no link at all) = Direct; any other counsellor = Counsellor.
const API = 'https://api.airtable.com/v0';
const BASE = () => process.env.AIRTABLE_BASE || 'appyvj8Xh10kGWbJN';
const TABLE = () => process.env.AIRTABLE_CLIENTS_TABLE || 'tblpsa6QdGW9qmyll';
const VIEW = () => process.env.AIRTABLE_CLIENTS_VIEW || '';
const PAID_FORMULA = "{Follow Up Status}='Client'";
const COUNSELORS = () => process.env.AIRTABLE_COUNSELORS_TABLE || 'tblzcy02PoVxhAXId';
// "Parent Discovery Call" table: its "partner" field says where a lead came from (Google / Meta ads; empty = natural)
const DISCOVERY = () => process.env.AIRTABLE_DISCOVERY_TABLE || 'tblCQAqQEbO1cHavW';
const TOKEN = () => process.env.AIRTABLE_PERSONAL_ACCESS_TOKEN || process.env.AIRTABLE_TOKEN;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function at(path, tries = 4) {
  for (let i = 0; i < tries; i++) {
    let res;
    try { res = await fetch(API + path, { headers: { Authorization: 'Bearer ' + TOKEN() }, signal: AbortSignal.timeout(60000) }); }
    catch (e) { await sleep(1500 * (i + 1)); continue; }
    if (res.ok) return res.json();
    if (res.status === 429 || res.status >= 500) { await sleep(30000 / (tries - i)); continue; } // Airtable: 5 req/s, 30s penalty
    throw new Error(`Airtable ${res.status} ${path}: ${(await res.text()).slice(0, 300)}`);
  }
  throw new Error('Airtable retries exhausted: ' + path);
}

async function all(table, params) {
  const out = [];
  let offset;
  do {
    const q = new URLSearchParams(params);
    q.set('pageSize', '100');
    if (offset) q.set('offset', offset);
    const r = await at(`/${BASE()}/${table}?${q}`);
    out.push(...(r.records || []));
    offset = r.offset;
    await sleep(220);
  } while (offset);
  return out;
}

// A counsellor record named "Direct" or "Unknown (Counselor)", or no counsellor at all, means nobody referred the client: it is Direct.
const isDirect = (name) => { const n = String(name || '').trim(); return !n || /^direct$/i.test(n) || /^unknown(\s+counsel+or)?$/i.test(n); };
const counselorOf = (name) => (isDirect(name) ? { counselor: 'Direct', source: 'Direct' } : { counselor: String(name).trim(), source: 'Counsellor' });

const em = (v) => String(v || '').trim().toLowerCase();
const fieldsQ = (names) => names.map((n) => ['fields[]', n]);

// Lead source. First the "partner" value: contains "google" or "rise website" = Google, "meta" = Meta, "hosa" = HOSA, "nshss" (or the
// misspelling "nhshs") = NSHSS. A lead with none of those that came through a counsellor (the record's Counselor Source is a company
// other than "Direct") = Counsellor Referrals; anything else (empty, or e.g. "reddit") = Organic. So a known partner channel keeps
// its lead even when a counsellor referred it.
const sourceOf = (partner, referral = false) => {
  const p = String(partner || '').trim();
  return /google|rise website/i.test(p) ? 'Google' : /meta/i.test(p) ? 'Meta' : /hosa/i.test(p) ? 'HOSA' : /nshss|nhshs/i.test(p) ? 'NSHSS' : referral ? 'Counsellor Referrals' : 'Organic';
};
// snapshots saved before the rename still say Natural / Other
const canon = (s) => ({ Natural: 'Organic', Other: 'Counsellor Referrals' }[s] || s);
// when one e-mail is on several records, a partner channel wins over Counsellor Referrals, and that over Organic
const RANK = { Google: 4, Meta: 3, HOSA: 2, NSHSS: 2, 'Counsellor Referrals': 1, Organic: 0 };
const better = (a, b) => ((a = a && canon(a)), (b = canon(b)), !a || RANK[b] > RANK[a] ? b : a);

// -> { email: 'Google' | 'Meta' | 'HOSA' | 'NSHSS' | 'Counsellor Referrals' | 'Organic' } from the Parent Discovery Call table (student and parent e-mails)
async function loadSources() {
  const out = {};
  for (const r of await all(DISCOVERY(), fieldsQ(['partner', 'Student Email ID', 'Parent Email ID', 'Company Name (from Counselor Source)']))) {
    const co = String([].concat(r.fields['Company Name (from Counselor Source)'] || [])[0] || '').trim();
    const src = sourceOf(r.fields.partner, !isDirect(co));
    for (const e of [em(r.fields['Student Email ID']), em(r.fields['Parent Email ID'])]) if (e) out[e] = better(out[e], src);
  }
  return out;
}

// -> { airtableConfigured, airtableLink, clients: [{ id, name, studentEmail, parentEmail, clientDate, status, pkg, counselor, source }], sourceByEmail }
async function load() {
  if (!TOKEN()) return { airtableConfigured: false, clients: [] };
  const counselors = {};
  for (const r of await all(COUNSELORS(), fieldsQ(['Company Name', 'Counselor ID']))) counselors[r.id] = { name: String(r.fields['Company Name'] || '').trim(), code: r.fields['Counselor ID'] || '' };
  const rows = await all(TABLE(), [VIEW() ? ['view', VIEW()] : ['filterByFormula', PAID_FORMULA], ...fieldsQ(['Name', 'Student Email ID', 'Parent Email ID', 'Counselor Source', 'Client Date', 'Acceptance Status', 'Research Package'])]);
  const clients = rows.map((r) => {
    const f = r.fields;
    const c = (f['Counselor Source'] || []).map((id) => counselors[id]).find(Boolean);
    const { counselor, source } = counselorOf(c ? c.name : '');
    return {
      id: r.id, name: String(f.Name || '').trim(), studentEmail: em(f['Student Email ID']), parentEmail: em(f['Parent Email ID']),
      clientDate: f['Client Date'] || null, status: f['Acceptance Status'] || '', pkg: f['Research Package'] || '',
      counselor, source,
    };
  });
  // a paid client whose Counselor Source is a counsellor is a Counsellor Referral too, even when the discovery table does not know them
  const sourceByEmail = await loadSources();
  for (const c of clients) if (c.source === 'Counsellor') for (const e of [c.studentEmail, c.parentEmail]) if (e) sourceByEmail[e] = better(sourceByEmail[e], 'Counsellor Referrals');
  return { airtableConfigured: true, clients, sourceByEmail, airtableLink: `https://airtable.com/${BASE()}/${TABLE()}` };
}

// the same rule for data saved before it existed: the client lists, the unclaimed list and each win's payment record
const fixCounselors = (data) => {
  if (!data) return data;
  const fix = (c) => (c && 'counselor' in c ? { ...c, ...counselorOf(c.counselor) } : c);
  return { ...data, airtableClients: (data.airtableClients || []).map(fix), unclaimedDeals: (data.unclaimedDeals || []).map(fix), wins: (data.wins || []).map((w) => (w && w.pay ? { ...w, pay: fix(w.pay) } : w)) };
};

module.exports = { load, sourceOf, better, canon, isDirect, counselorOf, fixCounselors };
