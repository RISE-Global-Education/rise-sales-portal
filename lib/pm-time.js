// Time Band Analysis: on which day and two-hour window do the best leads arrive?
// Pure (no I/O). Every lead is placed in its own country's local time (India = Asia/Kolkata, USA = US Eastern because HubSpot keeps no
// state, every other country = its main time zone; a lead with no country, or a country not in the table, is left out and counted in `noZone`), then counted into one of 7 days x 12 two-hour bands.
//   leads            HubSpot contacts created in the dates
//   qualified        lead status in the agreed qualified list
//   applications     the lead has a deal that reached Application Filled
//   enrollments      the lead has a deal that is Closed Won
//   cost / qualified ad spend is only known per platform per day, so each paid lead carries that day's cost per lead
//                    (platform spend / tracker leads that day); a band's cost is the sum of its paid leads' costs
// Rankings use a smoothed rate ((hits + K x overall rate) / (leads + K)); no band is dropped for low volume, so a band with 3
// lucky leads cannot beat a band with 300.
const cfg = require('./pm-config');

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const BANDS = Array.from({ length: 12 }, (_, i) => i * 2);
const hr12 = (h) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? ' AM' : ' PM'}`;
const bandLabel = (b) => `${hr12(b)} – ${hr12((b + 2) % 24)}`;
const GEOS = ['India', 'USA', 'ROW'];
const K = 20; // weight of the overall rate when smoothing

const TZ = { India: 'Asia/Kolkata', 'United States': 'America/New_York', Pakistan: 'Asia/Karachi', Bangladesh: 'Asia/Dhaka', Nepal: 'Asia/Kathmandu', 'Sri Lanka': 'Asia/Colombo', Afghanistan: 'Asia/Kabul',
  'United Arab Emirates': 'Asia/Dubai', 'Saudi Arabia': 'Asia/Riyadh', Qatar: 'Asia/Qatar', Kuwait: 'Asia/Kuwait', Oman: 'Asia/Muscat', Bahrain: 'Asia/Bahrain', Jordan: 'Asia/Amman', Lebanon: 'Asia/Beirut', Iraq: 'Asia/Baghdad', Israel: 'Asia/Jerusalem', Turkey: 'Europe/Istanbul',
  Singapore: 'Asia/Singapore', 'Hong Kong': 'Asia/Hong_Kong', Philippines: 'Asia/Manila', Malaysia: 'Asia/Kuala_Lumpur', Indonesia: 'Asia/Jakarta', Thailand: 'Asia/Bangkok', Vietnam: 'Asia/Ho_Chi_Minh', China: 'Asia/Shanghai', Japan: 'Asia/Tokyo', 'South Korea': 'Asia/Seoul', Kazakhstan: 'Asia/Almaty',
  Egypt: 'Africa/Cairo', Ethiopia: 'Africa/Addis_Ababa', "Côte D'Ivoire": 'Africa/Abidjan', Kenya: 'Africa/Nairobi', Nigeria: 'Africa/Lagos', 'South Africa': 'Africa/Johannesburg', Zambia: 'Africa/Lusaka', Liberia: 'Africa/Monrovia', Ghana: 'Africa/Accra', Tanzania: 'Africa/Dar_Es_Salaam', Uganda: 'Africa/Kampala', Rwanda: 'Africa/Kigali', Malawi: 'Africa/Blantyre', Zimbabwe: 'Africa/Harare', Botswana: 'Africa/Gaborone', Morocco: 'Africa/Casablanca',
  Canada: 'America/Toronto', Mexico: 'America/Mexico_City', Brazil: 'America/Sao_Paulo', Argentina: 'America/Argentina/Buenos_Aires', Colombia: 'America/Bogota', Peru: 'America/Lima', Chile: 'America/Santiago', 'American Samoa': 'Pacific/Pago_Pago',
  Algeria: 'Africa/Algiers', Albania: 'Europe/Tirane', Azerbaijan: 'Asia/Baku', Iran: 'Asia/Tehran', 'Sierra Leone': 'Africa/Freetown', Guinea: 'Africa/Conakry', Cameroon: 'Africa/Douala', Georgia: 'Asia/Tbilisi', Guatemala: 'America/Guatemala', Paraguay: 'America/Asuncion', Jamaica: 'America/Jamaica', Namibia: 'Africa/Windhoek', Mozambique: 'Africa/Maputo', Tajikistan: 'Asia/Dushanbe', Uzbekistan: 'Asia/Tashkent', 'Dominican Republic': 'America/Santo_Domingo', Armenia: 'Asia/Yerevan', Venezuela: 'America/Caracas', Burundi: 'Africa/Bujumbura', Tunisia: 'Africa/Tunis', Niger: 'Africa/Niamey', Taiwan: 'Asia/Taipei', Panama: 'America/Panama', Gambia: 'Africa/Banjul', Sudan: 'Africa/Khartoum', Mongolia: 'Asia/Ulaanbaatar', Angola: 'Africa/Luanda', Mauritania: 'Africa/Nouakchott', Congo: 'Africa/Brazzaville',
  Bolivia: 'America/La_Paz', 'Congo (Drc)': 'Africa/Kinshasa', 'Democratic Republic Of The Congo': 'Africa/Kinshasa', Myanmar: 'Asia/Yangon', 'Myanmar (Burma)': 'Asia/Yangon', 'El Salvador': 'America/El_Salvador', Yemen: 'Asia/Aden', Lesotho: 'Africa/Maseru', Mali: 'Africa/Bamako', Syria: 'Asia/Damascus', Nicaragua: 'America/Managua', 'South Sudan': 'Africa/Juba', Belgium: 'Europe/Brussels', 'Puerto Rico': 'America/Puerto_Rico', Haiti: 'America/Port-au-Prince', Guyana: 'America/Guyana', 'Papua New Guinea': 'Pacific/Port_Moresby', Togo: 'Africa/Lome', Honduras: 'America/Tegucigalpa', 'Costa Rica': 'America/Costa_Rica', Mauritius: 'Indian/Mauritius', Kyrgyzstan: 'Asia/Bishkek', Chad: 'Africa/Ndjamena', Brunei: 'Asia/Brunei', 'Central African Republic': 'Africa/Bangui', 'Timor-Leste': 'Asia/Dili', Portugal: 'Europe/Lisbon', Libya: 'Africa/Tripoli', Poland: 'Europe/Warsaw', 'Burkina Faso': 'Africa/Ouagadougou', 'British Indian Ocean Territory': 'Indian/Chagos', Bulgaria: 'Europe/Sofia', Andorra: 'Europe/Andorra', Hungary: 'Europe/Budapest',
  Uruguay: 'America/Montevideo', Somalia: 'Africa/Mogadishu', Kosovo: 'Europe/Belgrade', Maldives: 'Indian/Maldives', Norway: 'Europe/Oslo', Suriname: 'America/Paramaribo', Austria: 'Europe/Vienna', Turkmenistan: 'Asia/Ashgabat', Djibouti: 'Africa/Djibouti', Gabon: 'Africa/Libreville', Benin: 'Africa/Porto-Novo', Ecuador: 'America/Guayaquil', Madagascar: 'Indian/Antananarivo', Cambodia: 'Asia/Phnom_Penh', Kiribati: 'Pacific/Tarawa', Senegal: 'Africa/Dakar', Palestine: 'Asia/Gaza', Denmark: 'Europe/Copenhagen', Switzerland: 'Europe/Zurich', Greenland: 'America/Nuuk', Greece: 'Europe/Athens', Bhutan: 'Asia/Thimphu', Aruba: 'America/Aruba', Anguilla: 'America/Anguilla', 'Trinidad & Tobago': 'America/Port_of_Spain', 'Trinidad And Tobago': 'America/Port_of_Spain', 'Eswatini (Swaziland)': 'Africa/Mbabane', Eswatini: 'Africa/Mbabane', Romania: 'Europe/Bucharest', Serbia: 'Europe/Belgrade', Grenada: 'America/Grenada', Slovakia: 'Europe/Bratislava', Finland: 'Europe/Helsinki', Ukraine: 'Europe/Kyiv', Moldova: 'Europe/Chisinau', Cyprus: 'Asia/Nicosia', Slovenia: 'Europe/Ljubljana', Malta: 'Europe/Malta', Laos: 'Asia/Vientiane', Jersey: 'Europe/Jersey', 'North Macedonia': 'Europe/Skopje', 'Czech Republic': 'Europe/Prague', Czechia: 'Europe/Prague', 'Equatorial Guinea': 'Africa/Malabo', Belize: 'America/Belize', 'Cape Verde': 'Atlantic/Cape_Verde', 'Guinea-Bissau': 'Africa/Bissau', Bahamas: 'America/Nassau', Fiji: 'Pacific/Fiji', Sweden: 'Europe/Stockholm', Lithuania: 'Europe/Vilnius', Latvia: 'Europe/Riga', Estonia: 'Europe/Tallinn', Croatia: 'Europe/Zagreb', 'Bosnia And Herzegovina': 'Europe/Sarajevo', Iceland: 'Atlantic/Reykjavik', Luxembourg: 'Europe/Luxembourg', Belarus: 'Europe/Minsk', Barbados: 'America/Barbados', 'Costa Rica ': 'America/Costa_Rica',
  'United Kingdom': 'Europe/London', Ireland: 'Europe/Dublin', Germany: 'Europe/Berlin', France: 'Europe/Paris', Italy: 'Europe/Rome', Spain: 'Europe/Madrid', Netherlands: 'Europe/Amsterdam', Russia: 'Europe/Moscow', Australia: 'Australia/Sydney', 'New Zealand': 'Pacific/Auckland' };
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const TZ_BY = Object.fromEntries(Object.entries(TZ).map(([k, v]) => [norm(k), v]));

const geoOf = (country) => (country === 'India' ? 'India' : country === 'United States' ? 'USA' : 'ROW');
const zoneOf = (country) => (country === 'India' ? TZ.India : country === 'United States' ? TZ['United States'] : TZ_BY[norm(country)] || 'UTC');

const fmts = {};
const WD = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
// ms timestamp -> { d: 0 (Mon) .. 6 (Sun), h: 0..23 } in a time zone
function local(ms, zone) {
  const f = (fmts[zone] = fmts[zone] || new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }));
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { d: WD[p.weekday], h: Number(p.hour) % 24 };
}

// the lead's acquisition source: the two paid platforms from HubSpot's original source, partner channels from the partner field, the rest "Organic / other"
function sourceOf(c) {
  const p = cfg.SOURCE_PLATFORM[c.src];
  if (p) return p;
  if (/hosa/i.test(c.partner)) return 'HOSA';
  if (/nshss|nhshs/i.test(c.partner)) return 'NSHSS';
  return 'Organic / other';
}
const SOURCES = ['Meta', 'Google', 'HOSA', 'NSHSS', 'Organic / other'];

function timeBands({ contacts = [], deals = [], sheetRows = [], from, to, geo = 'India', source = '', country = '', minLeads = 0 }) {
  const qualified = cfg.QUALIFIED(), isQ = (st) => qualified.has(cfg.norm(st));
  const g = GEOS.includes(geo) ? geo : 'India';
  const stamped = contacts.filter((c) => c.t);
  const needsRefresh = contacts.length > 0 && !stamped.length;
  const inDates = stamped.filter((c) => c.d >= from && c.d <= to);

  // each lead's deal progress
  const prog = new Map();
  for (const d of deals) if (d.cid) { const x = prog.get(d.cid) || { app: false, won: false }; if (d.reached && d.reached.app) x.app = true; if (d.stage === cfg.STAGE.closedWon || (d.reached && d.reached.won)) x.won = true; prog.set(d.cid, x); }

  // cost of one paid lead on a day = that platform's spend that day / the leads the ad tracker counted for it that day: the same
  // "cost per lead" the rest of this page shows. (HubSpot holds far fewer Google leads than the tracker, so dividing by HubSpot's count would overstate it.)
  const spend = {}, leadsDay = {};
  for (const r of sheetRows) { const k = r.platform + '|' + r.date; spend[k] = (spend[k] || 0) + (Number(r.spend) || 0); leadsDay[k] = (leadsDay[k] || 0) + (Number(r.leads) || 0); }

  const mk = () => ({ leads: 0, qualified: 0, apps: 0, enrol: 0, paid: 0, paidQualified: 0, cost: 0 });
  const grid = DAYS.map(() => BANDS.map(mk)), tot = mk();
  let noZone = 0;
  const countries = new Set(), sourcesSeen = new Set();
  for (const c of inDates) {
    if (geoOf(c.country) !== g) continue;
    if (c.country) countries.add(c.country); sourcesSeen.add(sourceOf(c));
    if (source && sourceOf(c) !== source) continue;
    if (country && c.country !== country) continue;
    const z = zoneOf(c.country);
    if (z === 'UTC') { noZone++; continue; } // no country or no known time zone: there is no local time to place it in
    const { d, h } = local(c.t, z), cell = grid[d][Math.floor(h / 2)], pr = prog.get(c.id) || {}, q = isQ(c.st);
    const p = cfg.SOURCE_PLATFORM[c.src], lc = p && leadsDay[p + '|' + c.d] > 0 ? (spend[p + '|' + c.d] || 0) / leadsDay[p + '|' + c.d] : null;
    for (const x of [cell, tot]) {
      x.leads++; if (q) x.qualified++; if (pr.app) x.apps++; if (pr.won) x.enrol++;
      if (lc != null) { x.paid++; x.cost += lc; if (q) x.paidQualified++; }
    }
  }

  const p0q = tot.leads ? tot.qualified / tot.leads : 0, p0e = tot.leads ? tot.enrol / tot.leads : 0;
  const rate = (a, n) => (n ? a / n : null), smooth = (a, n, p0) => (a + K * p0) / (n + K); // pulls a small band's rate towards the overall rate, so a band with a handful of leads cannot win on luck
  const fin = (x, d, b) => ({ day: d == null ? null : DAYS[d], dayIndex: d, band: b == null ? null : BANDS[b], label: d == null ? 'All' : `${DAYS[d]}, ${bandLabel(BANDS[b])}`, ...x,
    qualRate: rate(x.qualified, x.leads), appRate: rate(x.apps, x.leads), enrolRate: rate(x.enrol, x.leads), cpql: x.paidQualified ? x.cost / x.paidQualified : null,
    cpl: x.paid ? x.cost / x.paid : null, low: x.leads < minLeads, qualScore: smooth(x.qualified, x.leads, p0q), enrolScore: smooth(x.enrol, x.leads, p0e) });
  const cells = [];
  grid.forEach((row, d) => row.forEach((x, b) => cells.push(fin(x, d, b))));
  const ok = cells.filter((c) => !c.low && c.leads > 0);
  const top = (arr, key, n = 5) => arr.slice().sort((a, b) => b[key] - a[key] || b.leads - a.leads).slice(0, n);
  const best = (arr, key) => top(arr, key, 1)[0] || null;

  return {
    geo: g, from, to, source, country, minLeads, smoothing: K, days: DAYS, bands: BANDS.map((b) => ({ start: b, label: bandLabel(b) })),
    timezone: g === 'India' ? 'India time (IST)' : g === 'USA' ? 'US Eastern time (HubSpot holds no state)' : 'each lead’s own country time',
    total: fin(tot), cells, needsRefresh, noZone, eligible: ok.length,
    rankings: { enrol: top(ok.filter((c) => c.enrol > 0), 'enrolScore'), qualified: top(ok.filter((c) => c.qualified > 0), 'qualScore'), leads: top(ok, 'leads') }, // a band with no enrollment (or no qualified lead) is not a "best" band for it
    highlights: { closedWon: best(ok.filter((c) => c.enrol > 0), 'enrol'), qualification: best(ok.filter((c) => c.qualified > 0), 'qualScore'), qualifiedVolume: best(ok.filter((c) => c.qualified > 0), 'qualified') },
    options: { sources: SOURCES.filter((s) => sourcesSeen.has(s)), countries: [...countries].sort() },
  };
}

module.exports = { timeBands, local, geoOf, zoneOf, sourceOf, bandLabel, DAYS, GEOS, SOURCES };
