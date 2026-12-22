// Which ad platform gets credit for a Closed Won deal. These are the marketing team's rules (the same ones as their ROAS dashboard).
// Pure (no I/O).
//   Meta    deal source Paid Social from Facebook / Instagram / "meta", or Other Campaigns with "meta" in its drill-downs (a Meta campaign link)
//   Google  deal source Paid Search; or the deal's latest touch was a Google search with the keyword hidden ("Unknown keywords (SSL)" / GOOGLE);
//           or the lead came through the Rise Website form (the team says every Rise Website lead comes from Google paid campaigns)
//   Manual  a few deals the team assigned by hand (below)
// A deal from a paid source only counts when the campaign on the deal matches, by name, a campaign that spent money in the tracker
// (a Google auto-tagged click has no campaign name, so it counts on its first touch). A deal with no campaign name stays out of the numbers.
// Deals the team checked and found to come from other sources are left out.
// Organic Google search is not always an ad click, so the "hidden keyword" and "Rise Website" groups can include a few non-ad deals: that is the team's call.
const MANUAL_PLATFORM = { '374661330663': 'Meta' };
const EXCLUDED_OTHER_SOURCE = new Set(['357914337003', '360848519884', '361728975557', '364348520144', '368973768415', '375274383056', '376186340060', '376895081202', '379271065330', '379991841505', '381433295587', '357416513241']);
// Still at Acceptance Sent in HubSpot, but the team said to count it as won on this day, as Google.
const MANUAL_CLOSED_GOOGLE = { '373074902763': { closed: '2026-12-17', amount: 2500 } };

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// platform -> Map(normalised campaign name -> spend) from the tracker rows
function pools(sheetRows) {
  const p = { Meta: new Map(), Google: new Map() };
  for (const r of sheetRows || []) { const m = p[r.platform], k = norm(r.campaign); if (m && k) m.set(k, (m.get(k) || 0) + (Number(r.spend) || 0)); }
  return p;
}
function findSpend(pool, platform, tag) {
  const k = norm(tag), m = pool[platform];
  if (!m || k.length < 6) return null;
  if (m.has(k)) return m.get(k);
  if (k.length >= 10) for (const [key, v] of m) if (key.length >= 10 && (key.endsWith(k) || k.endsWith(key))) return v;
  return null;
}

// -> { platform, kind, counted, reason }. platform null = not credited to any ad platform.
function platformOf(d, pool) {
  const id = String(d.id);
  if (EXCLUDED_OTHER_SOURCE.has(id)) return { platform: null, kind: 'excluded', counted: false, reason: 'Checked by the team: came from another source' };
  const src = d.dsrc ?? d.src ?? '', d1 = d.dc1 ?? d.c1 ?? '', d2 = d.dc2 ?? d.c2 ?? '', text = (d1 + ' ' + d2).toLowerCase();
  let platform = null, campaign = '', kind = 'paid';
  if (src === 'PAID_SEARCH') { platform = 'Google'; campaign = d1; }
  else if (src === 'PAID_SOCIAL' && /facebook|instagram|meta/.test(text)) { platform = 'Meta'; campaign = d2; }
  else if (src === 'OTHER_CAMPAIGNS' && /meta/.test(text)) { platform = 'Meta'; campaign = d1; }
  if (!platform && d.lsrc === 'ORGANIC_SEARCH' && /unknown keyword/i.test(d.l1 || '') && /^google$/i.test(d.l2 || '')) { platform = 'Google'; kind = 'google_unknown'; }
  if (MANUAL_PLATFORM[id]) { platform = MANUAL_PLATFORM[id]; kind = 'manual'; campaign = ''; }
  if (!platform && /^rise website$/i.test(d.partner || '') && !/^test\b/i.test(d.name || '')) { platform = 'Google'; kind = 'rise_website'; }
  if (MANUAL_CLOSED_GOOGLE[id]) { platform = 'Google'; kind = 'manual'; }
  if (!platform) return { platform: null, kind: 'none', counted: false, reason: 'Not from a paid source' };
  if (kind !== 'paid') return { platform, kind, counted: true, reason: 'Counted' };
  if (platform === 'Google' && /auto-?tagged/i.test(campaign)) return { platform, kind, counted: true, reason: 'Counted (auto-tagged Google click)' };
  if (norm(campaign).length < 6) return { platform, kind, counted: false, reason: 'No campaign name on the deal' };
  const spent = findSpend(pool, platform, campaign);
  if (spent == null) return { platform, kind, counted: false, reason: 'Campaign is not in the tracker' };
  if (!(spent > 0)) return { platform, kind, counted: false, reason: 'Campaign had no spend' };
  return { platform, kind, counted: true, reason: 'Counted' };
}


// Open deals (Expected ROAS). Same platforms, but stricter on Google: a Rise Website lead counts only when its source or the lead's latest touch is Paid Search,
// and a deal whose source, latest source or the lead's latest touch is Organic Search or Referrals is left out.
function openPlatformOf(d, pool) {
  if (/^test\b/i.test(d.name || '')) return { platform: null, counted: false };
  const src = d.dsrc ?? d.src ?? '', d1 = d.dc1 ?? d.c1 ?? '', d2 = d.dc2 ?? d.c2 ?? '', text = (d1 + ' ' + d2).toLowerCase();
  let platform = null, campaign = '', kind = 'paid';
  if (src === 'PAID_SEARCH') { platform = 'Google'; campaign = d1; }
  else if (src === 'PAID_SOCIAL' && /facebook|instagram|meta/.test(text)) { platform = 'Meta'; campaign = d2; }
  else if (src === 'OTHER_CAMPAIGNS' && /meta/.test(text)) { platform = 'Meta'; campaign = d1; }
  if (!platform && /^rise website$/i.test(d.partner || '') && (src === 'PAID_SEARCH' || d.cls === 'PAID_SEARCH')) { platform = 'Google'; kind = 'rise_website'; }
  if (!platform) return { platform: null, counted: false };
  if ([src, d.lsrc, d.cls].some((x) => /^(ORGANIC_SEARCH|REFERRALS)$/.test(x || ''))) return { platform, counted: false };
  const auto = /auto-?tagged/i.test(campaign);
  if (kind !== 'paid' || (auto && platform === 'Google')) return { platform, kind, counted: true };
  const spent = findSpend(pool, platform, campaign);
  return { platform, kind, counted: spent != null && spent > 0 };
}

module.exports = { openPlatformOf, platformOf, pools, norm, MANUAL_CLOSED_GOOGLE, MANUAL_PLATFORM, EXCLUDED_OTHER_SOURCE };
