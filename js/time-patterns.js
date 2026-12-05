/**
 * Time patterns read from CityMETER production when the user opens them (traffic plan T-31; owner 2026-12-06 00:57,
 * plan D-04 and D-05 = B: used without waiting for the contract check, removed if the provider asks). Nothing
 * here is stored in the repository: the page reads, folds with js/temporal.js and draws.
 *
 *  - Accident reports (production Traffic Incidents, iTIC via Longdo): the month index of every year whose twelve
 *    months all lie in an `observed` coverage span (bin=MONTH, each year against its own average month, never pooled
 *    across years) and whose months all stay within two-thirds to one and a half times the year's median month — a
 *    month far outside that is mostly a change in who reports (several years jump two or three times within a year),
 *    not a season, so such a year is listed apart and not drawn; and the 7×24 of report counts of the latest such year (bin=HOUR, two requests of
 *    at most 4,416 bins under production's limit of 5,000). Accident reports only (type code 3); trafficjam reports
 *    are no measure of congestion and are never read.
 *
 * Pure apart from the `get` function the caller passes (fetch → JSON).
 */
import {bangkokParts, foldCounts, monthIndex, NMIN, ZONE_OFFSET_MS} from './temporal.js';

export const CITYMETER_API = 'https://landometer.com/api/v2/citymeter-v3';
/** production: type_code 3 = accident (web-v3 dataset-trafficIncident typeCodeMap). */
export const ACCIDENT_CODE = 3;
/** The owner's decision to use the incident reports (and TomTom speed) on this page (plan D-04 and D-05). */
export const OWNER_DECIDED_ON = '2026-12-06';

/** A complete year is drawn in the month view only when every month lies within [median ÷ STEADY, median × STEADY]. */
export const STEADY = 1.5;
export function steadyYear(year) {
  const values = year.months.map(m => m.value).sort((a, b) => a - b);
  const mid = (values[5] + values[6]) / 2;
  return mid > 0 && values[0] >= mid / STEADY && values[11] <= mid * STEADY;
}

/** Bangkok midnight on the first day of a month (month 12 is the next January). */
export const monthStartMs = (year, month) => Date.UTC(year, month, 1) - ZONE_OFFSET_MS;

export const seriesUrl = (bin, fromMs, toMs) =>
  `${CITYMETER_API}/trafficIncident/series?level=COUNTRY&from=${fromMs}&to=${toMs}&bin=${bin}&typeCodes=${ACCIDENT_CODE}`;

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
