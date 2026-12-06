/**
 * Time of day, day of week and season (traffic plan T-30; the plan's `dataContracts.temporal`). Pure: no network, no DOM.
 *
 *  - Times are read in Asia/Bangkok (UTC+7, no daylight saving): weekday Monday = 0 … Sunday = 6, hour 0–23 by the
 *    hour's start (incident reports: the hour a report starts · TomTom: the hour a sample was taken).
 *  - Five dayparts; three carry the BMA's own labels word for word (the intersection counts' three periods).
 *  - A 7×24 grid keeps n per cell and a state, never a zero for what was not observed:
 *      measured   n ≥ nMin
 *      thin       0 < n < nMin — drawn as an outline, not filled
 *      none       covered hours with no report (incident reports only)
 *      notCovered outside the hours the source covers — not zero
 *  - Month index = the month's average day ÷ the same year's average day (the year's total ÷ its 365 or 366 days: FHWA's
 *    MADT ÷ AADT), only for years with all twelve months (plan D-09, owner 2026-12-06), so February is not low for its days.
 *
 * The grid is a qualitative daypart pattern, not footfall (the plan's locked rule).
 */

/** Asia/Bangkok is UTC+7 all year. */
export const ZONE_OFFSET_MS = 7 * 3600 * 1000;

export const WEEKDAYS_TH = Object.freeze(['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.']);
export const MONTHS_TH = Object.freeze(['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']);

/** The five dayparts (hours [from, to)). `sourceLabel` is the BMA's label of that period, word for word, or null. */
export const DAYPARTS = Object.freeze([
  Object.freeze({id: 'DP-NIGHT', th: 'ดึกถึงเช้ามืด', from: 0, to: 7, sourceLabel: null}),
  Object.freeze({id: 'DP-AM', th: 'เร่งด่วนเช้า', from: 7, to: 9, sourceLabel: 'เร่งด่วนเช้า (7.00 - 9.00 น.)'}),
  Object.freeze({id: 'DP-DAY', th: 'นอกเร่งด่วน', from: 9, to: 17, sourceLabel: 'นอกเร่งด่วน (9.00 - 17.00 น.)'}),
  Object.freeze({id: 'DP-PM', th: 'เร่งด่วนเย็น', from: 17, to: 19, sourceLabel: 'เร่งด่วนเย็น (17.00 - 19.00 น.)'}),
  Object.freeze({id: 'DP-EVE', th: 'ค่ำ', from: 19, to: 24, sourceLabel: null}),
]);

/** Minimum n per cell (the plan): TomTom days, incident reports. */
export const NMIN = Object.freeze({tomtomDays: 20, incidentReports: 30});

/** The plan's locked rule, shown with every 7×24 grid. */
export const QUALITATIVE_TH = 'รูปแบบตามช่วงเวลาเชิงคุณภาพ ไม่ใช่จำนวนคนหรือรถ';

export const STATES = Object.freeze(['measured', 'thin', 'none', 'notCovered']);

/** {year, month (0–11), day, weekday (Mon = 0), hour} of an instant, in Bangkok. */
export function bangkokParts(ms) {
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms + ZONE_OFFSET_MS);
  return {year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate(), weekday: (d.getUTCDay() + 6) % 7, hour: d.getUTCHours()};
}

/** The same parts from a local Bangkok date ("2025-12-31") and time ("23:00:00"), as production writes them. */
export function localParts(date, time = '00:00') {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  const h = /^(\d{1,2})(?::\d{2}){0,2}$/.exec(String(time || ''));
  if (!m || !h) return null;
  const [year, month, day, hour] = [Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(h[1])];
  if (hour > 23) return null;
  const weekday = (new Date(Date.UTC(year, month, day)).getUTCDay() + 6) % 7;
  return {year, month, day, weekday, hour};
}

/** The daypart an hour falls in. */
export const daypartOf = hour => DAYPARTS.find(p => hour >= p.from && hour < p.to) || null;

export function median(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

const emptyGrid = make => Array.from({length: 7}, (_, w) => Array.from({length: 24}, (_, h) => make(w, h)));

/**
 * Values per hour (e.g. TomTom: one district's average speed drop per hour) → a 7×24 grid of medians.
 * rows: any; partsOf(row) → {weekday, hour} | null; valueOf(row) → number | null; include(row) → boolean.
 * Each cell: {n, value (median, null when n = 0), state: measured | thin | notCovered}.
 */
export function foldValues(rows, {partsOf, valueOf, include = () => true, nMin = NMIN.tomtomDays} = {}) {
  const lists = emptyGrid(() => []);
  for (const r of rows || []) {
    if (!include(r)) continue;
    const v = valueOf(r);
    const p = Number.isFinite(v) ? partsOf(r) : null;
    if (!p) continue;
    lists[p.weekday][p.hour].push(v);
  }
  return lists.map(day => day.map(list => {
    const n = list.length;
    return {n, value: n ? median(list) : null, state: n === 0 ? 'notCovered' : n < nMin ? 'thin' : 'measured'};
  }));
}

/**
 * Counts per hour (e.g. accident reports) → a 7×24 grid of totals. bins: [{startMs, covered, ...}]; an hour that is
 * not covered adds nothing and is not counted as an hour. Each cell: {hours, count (null when no hour is covered),
 * state: measured | thin | none | notCovered}.
 */
export function foldCounts(bins, {countOf, partsOf = b => bangkokParts(b.startMs), covered = b => b.covered !== false, nMin = NMIN.incidentReports} = {}) {
  const cells = emptyGrid(() => ({hours: 0, count: 0}));
  for (const b of bins || []) {
    if (!covered(b)) continue;
    const p = partsOf(b);
    if (!p) continue;
    const c = cells[p.weekday][p.hour];
    c.hours += 1;
    c.count += Number(countOf(b)) || 0;
  }
  return cells.map(day => day.map(({hours, count}) => ({
    hours, count: hours ? count : null,
    state: hours === 0 ? 'notCovered' : count === 0 ? 'none' : count < nMin ? 'thin' : 'measured',
  })));
}

/** Measured values of a grid (for a scale), the state counts, and the extreme cells. */
export function gridSummary(grid, valueKey = 'value') {
  const states = Object.fromEntries(STATES.map(s => [s, 0]));
  const measured = [];
  grid.forEach((day, w) => day.forEach((c, h) => {
    states[c.state] += 1;
    if (c.state === 'measured' && Number.isFinite(c[valueKey])) measured.push({weekday: w, hour: h, value: c[valueKey]});
  }));
  measured.sort((a, b) => b.value - a.value);
  return {states, measured: measured.length, max: measured[0] || null, min: measured[measured.length - 1] || null,
    values: measured.map(m => m.value)};
}

/**
 * Per daypart × weekday: `combine` over the cells of the given states (default: the median of measured cells; counts
 * pass the sum over every covered state). A daypart with no such cell is null, never 0.
 */
export function daypartTable(grid, {valueKey = 'value', combine = median, states = ['measured']} = {}) {
  return DAYPARTS.map(p => ({
    ...p,
    byWeekday: grid.map(day => {
      const cells = day.slice(p.from, p.to).filter(c => states.includes(c.state) && Number.isFinite(c[valueKey]));
      return cells.length ? combine(cells.map(c => c[valueKey])) : null;
    }),
  }));
}

export const sum = values => values.reduce((a, b) => a + b, 0);
export const mean = values => (values.length ? sum(values) / values.length : null);

/** The days of a month on the calendar (month 0–11; February has 29 in a leap year). */
export const daysInMonth = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/**
 * Month index within a year (plan D-09): months [{year, month (0–11), value}] → years with all twelve finite months get,
 * for each month, its average day (value ÷ the month's days) ÷ the year's average day (the twelve months' total ÷ the
 * year's days), so a short month is not low for its days; other years are listed in `skipped` with the months they miss.
 * A year keeps `mean` (its average day), `total` and `days`; a month keeps `value`, `days` and `perDay` beside `index`.
 * Weighted by days, a year's indexes average to 1.
 */
export function monthIndex(months) {
  const byYear = new Map();
  for (const m of months || []) {
    if (!byYear.has(m.year)) byYear.set(m.year, new Array(12).fill(null));
    if (Number.isFinite(m.value) && m.month >= 0 && m.month < 12) byYear.get(m.year)[m.month] = m.value;
  }
  const years = [], skipped = [];
  for (const [year, values] of [...byYear].sort((a, b) => a[0] - b[0])) {
    const missing = values.map((v, i) => (v == null ? i : null)).filter(i => i != null);
    if (missing.length) { skipped.push({year, missing}); continue; }
    const days = values.map((_, month) => daysInMonth(year, month));
    const total = sum(values), yearDays = sum(days);
    const mean = total / yearDays;
    years.push({year, mean, total, days: yearDays, months: values.map((value, month) => {
      const perDay = value / days[month];
      return {month, value, days: days[month], perDay, index: mean > 0 ? perDay / mean : null};
    })});
  }
  return {years, skipped};
}

/** First and last local dates of rows with a `date` (ISO strings sort as dates). */
export function dateRange(rows, dateOf = r => r.date) {
  let first = null, last = null;
  for (const r of rows || []) {
    const d = dateOf(r);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) continue;
    if (!first || d < first) first = d;
    if (!last || d > last) last = d;
  }
  return first ? {first, last} : null;
}
