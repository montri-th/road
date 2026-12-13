/**
 * Time patterns read from CityMETER production when the user opens them (traffic plan T-31 and T-33; owner 2026-12-06
 * 00:57, plan D-04 = D and D-05 = B: used without waiting for the contract check, removed if the provider asks). Nothing
 * here is stored in the repository: the page reads, folds with js/temporal.js and draws.
 *
 *  - Accident reports (production Traffic Incidents, iTIC via Longdo): the month index of every year whose twelve
 *    months all lie in an `observed` coverage span (bin=MONTH, each month's reports per day against the same year's
 *    average day, never pooled across years: plan D-09) and whose months' reports per day all stay within two-thirds to
 *    one and a half times the year's median month — a month far outside that is mostly a change in who reports (several
 *    years jump two or three times within a year), not a season, so such a year is listed apart and not drawn; and the
 *    7×24 of report counts of the latest such year (bin=HOUR, two requests of
 *    at most 4,416 bins under production's limit of 5,000). Accident reports only (type code 3); trafficjam reports
 *    are no measure of congestion and are never read.
 *  - Speed drop (production Traffic, TomTom): one district's hourly rows (congestion = % the speed is below free flow,
 *    averaged over the district's intersections) → a 7×24 of medians over days, public holidays out, and only hours
 *    averaged over the district's full set of intersections (the count seen most often: the importer added
 *    intersections in its first days, and an hour of one intersection is not an hour of thirty).
 *
 * Pure apart from the `get` function the caller passes (fetch → JSON).
 */
import {bangkokParts, localParts, foldCounts, foldValues, monthIndex, daysInMonth, dateRange, median, NMIN, ZONE_OFFSET_MS} from './temporal.js';

export const CITYMETER_API = 'https://landometer.com/api/v2/citymeter-v3';
/** production: type_code 3 = accident (web-v3 dataset-trafficIncident typeCodeMap). */
export const ACCIDENT_CODE = 3;
/** The owner's decision to use TomTom speed and the incident reports on this page (plan D-04 and D-05). */
export const OWNER_DECIDED_ON = '2026-12-06';

/** The districts whose intersections production's TomTom importer polls (CmTrafficImporterRepo), by Thai name. */
export const SPEED_DISTRICTS = Object.freeze([
  {key: 'khlongtoei', id: '41d0a732-2b41-48e7-b593-3180c8949089', th: 'คลองเตย'},
  {key: 'bangrak', id: '8fc70f2c-b096-45d2-baf9-eb1863f870dc', th: 'บางรัก'},
  {key: 'pathumwan', id: '2405b57b-32bb-4d76-8201-be888a491a64', th: 'ปทุมวัน'},
  {key: 'ratchathewi', id: 'c6d868d9-3e40-4bf9-8029-fae3c767d411', th: 'ราชเทวี'},
  {key: 'sathon', id: '20e47711-9b7f-4b7e-8acf-b8110c71e02c', th: 'สาทร'},
].map(d => Object.freeze(d)));
export const districtByKey = key => SPEED_DISTRICTS.find(d => d.key === key) || null;

/**
 * A complete year (or row) is drawn in the month view only when every month's average day lies within [median ÷ STEADY,
 * median × STEADY] of the twelve (per day since plan D-09: a short month is not off for its days).
 */
export const STEADY = 1.5;
export function steadyYear(year) {
  const values = year.months.map(m => m.perDay).sort((a, b) => a - b);
  const mid = (values[5] + values[6]) / 2;
  return mid > 0 && values[0] >= mid / STEADY && values[11] <= mid * STEADY;
}

/** Bangkok midnight on the first day of a month (month 12 is the next January). */
export const monthStartMs = (year, month) => Date.UTC(year, month, 1) - ZONE_OFFSET_MS;

export const seriesUrl = (bin, fromMs, toMs) =>
  `${CITYMETER_API}/trafficIncident/series?level=COUNTRY&from=${fromMs}&to=${toMs}&bin=${bin}&typeCodes=${ACCIDENT_CODE}`;
export const speedUrl = district => `${CITYMETER_API}/traffic/info/traffic/area/DISTRICT/${district.id}`;

/** The coverage spans in `observed` state, merged where they touch: [[fromMs, toMs], …]. */
export function observedRanges(coverage) {
  const spans = (coverage || []).filter(c => c?.state === 'observed' && Number.isFinite(c.fromMs) && Number.isFinite(c.toMs))
    .map(c => [c.fromMs, c.toMs]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [a, b] of spans) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
export const isObserved = (ranges, fromMs, toMs) => ranges.some(([a, b]) => a <= fromMs && toMs <= b);

/** The spans the page does not use (`not_loaded`, `partial`, `unavailable`), merged by state, for the caption. */
export function gaps(coverage) {
  const out = [];
  for (const c of [...(coverage || [])].sort((a, b) => a.fromMs - b.fromMs)) {
    if (!c || c.state === 'observed') continue;
    const last = out.at(-1);
    if (last && last.state === c.state && c.fromMs <= last.toMs) last.toMs = Math.max(last.toMs, c.toMs);
    else out.push({state: c.state, fromMs: c.fromMs, toMs: c.toMs});
  }
  return out;
}

const accidents = b => Number(b?.counts?.accident) || 0;

/** A MONTH series → [{year, month, observed, value}]: a month counts only when all of it lies in an observed span. */
export function seriesMonths(series) {
  const ranges = observedRanges(series?.coverage);
  const out = [];
  for (const b of series?.bins || []) {
    const p = bangkokParts(b?.startMs);
    if (!p) continue;
    const observed = b.covered !== false && isObserved(ranges, b.startMs, monthStartMs(p.year, p.month + 1));
    out.push({year: p.year, month: p.month, observed, value: observed ? accidents(b) : null});
  }
  return out;
}

/** The two halves of a year (January–June, July–December): each under production's 5,000 hourly bins. */
export const yearHalves = year => [[monthStartMs(year, 0), monthStartMs(year, 6)], [monthStartMs(year, 6), monthStartMs(year + 1, 0)]];

/** HOUR series answers → the 7×24 of accident reports; an hour outside an observed span adds nothing and is no hour. */
export function accidentGrid(answers) {
  const bins = answers.flatMap(a => a?.bins || []);
  const ranges = observedRanges(answers.flatMap(a => a?.coverage || []));
  const covered = b => b.covered !== false && isObserved(ranges, b.startMs, b.startMs + 3600e3);
  const grid = foldCounts(bins, {countOf: accidents, covered, nMin: NMIN.incidentReports});
  let total = 0, hours = 0;
  for (const b of bins) if (covered(b)) { total += accidents(b); hours += 1; }
  return {grid, total, hours};
}

/**
 * Accident reports: status (the first report's year) → MONTH series of every year to the current month → the month
 * index of complete years → the HOUR series of the latest one. `get(url)` returns the parsed JSON ({value: …}).
 */
export async function loadAccidentPattern(get, {now = Date.now()} = {}) {
  const status = (await get(`${CITYMETER_API}/trafficIncident/status`))?.value;
  const first = bangkokParts(Date.parse(status?.firstEventAt));
  const today = bangkokParts(now);
  if (!first || !today) throw new Error('unexpected answer');
  const monthly = (await get(seriesUrl('MONTH', monthStartMs(first.year, 0), monthStartMs(today.year, today.month))))?.value;
  if (!Array.isArray(monthly?.bins)) throw new Error('unexpected answer');
  const index = monthIndex(seriesMonths(monthly));
  const steady = index.years.filter(steadyYear);
  const months = {years: steady, skipped: index.skipped, unsteady: index.years.filter(y => !steadyYear(y)).map(y => y.year)};
  // The 7×24 reads the latest steady complete year, else the latest complete one (said on the page).
  const year = steady.at(-1)?.year ?? index.years.at(-1)?.year ?? null;
  const base = {months, year, yearSteady: steady.some(y => y.year === year), gaps: gaps(monthly.coverage), provenance: monthly.provenance || null};
  if (year == null) return {...base, grid: null, total: 0, hours: 0};
  const answers = (await Promise.all(yearHalves(year).map(([a, b]) => get(seriesUrl('HOUR', a, b))))).map(j => j?.value);
  if (answers.some(a => !Array.isArray(a?.bins))) throw new Error('unexpected answer');
  return {...base, ...accidentGrid(answers)};
}

/**
 * One district's hourly rows → the 7×24 of medians (n = days). Holidays out; only hours averaged over the district's
 * full set of intersections (the count seen most often; ties to the larger); one row per date and hour.
 */
export function speedPattern(rows) {
  const counts = new Map();
  for (const r of rows || []) if (Number.isFinite(r?.intersectionCount)) counts.set(r.intersectionCount, (counts.get(r.intersectionCount) || 0) + 1);
  const intersections = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? null;
  const seen = new Set();
  const used = [];
  let holidayHours = 0, fewerHours = 0;
  for (const r of rows || []) {
    const p = localParts(r?.date, r?.time);
    if (!p || !Number.isFinite(r.congestion)) continue;
    if (r.isHoliday) { holidayHours += 1; continue; }
    if (r.intersectionCount !== intersections) { fewerHours += 1; continue; }
    const key = `${r.date} ${p.hour}`;
    if (seen.has(key)) continue;
    seen.add(key);
    used.push({date: r.date, parts: p, value: r.congestion});
  }
  const grid = foldValues(used, {partsOf: r => r.parts, valueOf: r => r.value, nMin: NMIN.tomtomDays});
  return {grid, intersections, range: dateRange(used), days: new Set(used.map(r => r.date)).size, hours: used.length, holidayHours, fewerHours};
}

export async function loadSpeedPattern(get, district) {
  const rows = (await get(speedUrl(district)))?.value?.rows;
  if (!Array.isArray(rows)) throw new Error('unexpected answer');
  return {district, ...speedPattern(rows)};
}

/**
 * T-35: Pattaya City's monthly counts per intersection (data/traffic-monthly.json, built from the city's open table) → per
 * year, the intersections counted in all twelve months; of those, the steady ones (every month's average day within
 * two-thirds to one and a half times the intersection's median month: a month far outside it is most likely not counted
 * in full, which the city does not say either way) get a month index — each month's average day against the row's own
 * average day of the year (plan D-09) — and the median index of each month across them. A month not counted (the city's
 * zero) is null and never enters a sum.
 */
export function monthlySeasonality(set) {
  const years = [];
  for (const year of [...(set?.meta?.years || [])].map(Number).sort((a, b) => a - b)) {
    const steady = [], unsteady = [];
    let counted = 0, complete = 0;
    for (const r of set.rows || []) {
      const values = r.years?.[year];
      if (!Array.isArray(values) || !values.some(v => Number.isFinite(v))) continue;
      counted += 1;
      const one = monthIndex(values.map((value, month) => ({year, month, value}))).years[0];
      if (!one) continue;
      complete += 1;
      const who = {id: r.id, name: r.name, ...(r.route ? {route: r.route} : {})};
      if (steadyYear(one)) steady.push({...who, mean: one.mean, months: one.months});
      else unsteady.push(who);
    }
    steady.sort((a, b) => b.mean - a.mean);
    const medianIndex = steady.length ? Array.from({length: 12}, (_, m) => median(steady.map(x => x.months[m].index))) : null;
    years.push({year, rows: (set.rows || []).length, counted, complete, steady, unsteady, medianIndex});
  }
  return {meta: set?.meta || {}, years};
}

/**
 * T-35 and T-36: the page's own file of monthly counts → Pattaya City's intersections and DOH's motorway toll plazas, each
 * per year by monthlySeasonality (the same rule; a motorway plaza's month missing from the year's file is null too).
 */
export async function loadMonthly(get, url = 'data/traffic-monthly.json') {
  return (await loadMonthlyFile(get, url)).sets;
}

/**
 * The same file read once for both readings (TS-20): {sets: loadMonthly's answer, file: the file as read}. The time view
 * folds the seasonality from `sets` and puts each plaza's years together from `file.motorway` (js/trend-view.js).
 */
export async function loadMonthlyFile(get, url = 'data/traffic-monthly.json') {
  const json = await get(url);
  if (!Array.isArray(json?.pattaya?.rows) || !Array.isArray(json?.motorway?.rows)) throw new Error('unexpected file');
  return {sets: {pattaya: monthlySeasonality(json.pattaya), motorway: monthlySeasonality(json.motorway)}, file: json};
}

/** The monthly sets of the time view: the page's source id → the key of loadMonthly's answer. */
export const MONTHLY_SETS = Object.freeze({monthly: 'pattaya', motorway: 'motorway'});
/** A month's days on the calendar (js/temporal.js; kept here for the callers that import it from this module). */
export {daysInMonth};

