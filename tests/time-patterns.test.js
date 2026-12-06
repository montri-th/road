// Time patterns read from production when opened (traffic plan T-31, T-33). Every answer here is synthetic: no result
// of CityMETER production is stored in this repository (T-31 and T-33 acceptance, checked by the last test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  observedRanges, isObserved, gaps, seriesMonths, yearHalves, accidentGrid, loadAccidentPattern, speedPattern,
  loadSpeedPattern, monthStartMs, SPEED_DISTRICTS, districtByKey, ACCIDENT_CODE, CITYMETER_API, steadyYear, STEADY,
  monthlySeasonality, loadMonthly, MONTHLY_SETS, daysInMonth,
} from '../js/time-patterns.js';
import { bangkokParts } from '../js/temporal.js';
import { REPORT_KINDS } from '../js/map-layers.js';

const H = 3600e3;

test('coverage: observed spans merge where they touch; a month counts only when all of it is observed', () => {
  const cov = [{fromMs: 10, toMs: 20, state: 'observed'}, {fromMs: 20, toMs: 30, state: 'observed'}, {fromMs: 30, toMs: 40, state: 'not_loaded'}];
  assert.deepEqual(observedRanges(cov), [[10, 30]]);
  assert.equal(isObserved(observedRanges(cov), 12, 30), true);
  assert.equal(isObserved(observedRanges(cov), 25, 35), false);
  assert.deepEqual(gaps([...cov, {fromMs: 40, toMs: 50, state: 'partial'}]), [{state: 'not_loaded', fromMs: 30, toMs: 40}, {state: 'partial', fromMs: 40, toMs: 50}]);
  const aug = monthStartMs(2026, 7), sep = monthStartMs(2026, 8), oct = monthStartMs(2026, 9);
  const months = seriesMonths({
    bins: [{startMs: aug, covered: true, counts: {accident: 9}}, {startMs: sep, covered: true, counts: {accident: 4}}],
    coverage: [{fromMs: aug, toMs: sep, state: 'observed'}, {fromMs: sep, toMs: sep + 20 * 24 * H, state: 'not_loaded'}, {fromMs: sep + 20 * 24 * H, toMs: oct, state: 'partial'}],
  });
  assert.deepEqual(months, [{year: 2026, month: 7, observed: true, value: 9}, {year: 2026, month: 8, observed: false, value: null}],
    'a month with a not-loaded stretch has no value, never its partial count');
});

test('Bangkok month starts and year halves stay under production’s 5,000 hourly bins', () => {
  assert.deepEqual(bangkokParts(monthStartMs(2025, 0)), {year: 2025, month: 0, day: 1, weekday: 2, hour: 0});
  assert.equal(monthStartMs(2025, 12), monthStartMs(2026, 0));
  for (const year of [2024, 2025]) {
    const [[a, b], [c, d]] = yearHalves(year);
    assert.equal(b, c);
    assert.equal(a, monthStartMs(year, 0));
    assert.equal(d, monthStartMs(year + 1, 0));
    assert.ok((b - a) / H <= 4416 && (d - c) / H <= 4416);
  }
});

/** A synthetic production: reports from 2020; observed to 2023-09-01, not loaded for 20 days, partial after. */
function fakeProduction() {
  const first = monthStartMs(2020, 0), cut = monthStartMs(2023, 8), feed = cut + 20 * 24 * H;
  const coverage = (from, to) => [[first, cut, 'observed'], [cut, feed, 'not_loaded'], [feed, Infinity, 'partial']]
    .map(([a, b, state]) => ({fromMs: Math.max(a, from), toMs: Math.min(b, to), state})).filter(s => s.fromMs < s.toMs);
  const calls = [];
  const get = async url => {
    calls.push(url);
    if (url === `${CITYMETER_API}/trafficIncident/status`) return {value: {firstEventAt: '2020-01-01T00:43:38+07:00', years: [2023, 2022, 2021, 2020]}};
    const q = new URL(url).searchParams;
    assert.equal(q.get('typeCodes'), String(ACCIDENT_CODE), 'accident reports only');
    assert.equal(q.get('level'), 'COUNTRY');
    const from = Number(q.get('from')), to = Number(q.get('to')), bins = [];
    if (q.get('bin') === 'MONTH') {
      for (let y = 2020, m = 0; monthStartMs(y, m) < to; m === 11 ? (y++, m = 0) : m++) {
        // December is the busiest month every year; in November 2022 the reports triple (a new reporter, not a season);
        // trafficjam reports are counted by production but never read here.
        const accident = m === 11 ? 140 : y === 2022 && m === 10 ? 300 : 100;
        bins.push({startMs: monthStartMs(y, m), covered: true, counts: {accident, trafficjam: 5000}});
      }
    } else {
      assert.equal(q.get('bin'), 'HOUR');
      assert.ok((to - from) / H <= 5000, 'never more than production’s limit');
      for (let t = from; t < to; t += H) {
        const p = bangkokParts(t);
        bins.push({startMs: t, covered: true, counts: {accident: p.hour === 18 ? 3 : p.hour === 2 && p.day === 1 ? 1 : 0, trafficjam: 40}});
      }
    }
    return {value: {bins, coverage: coverage(from, to), provenance: {provider: 'iTIC', transport: 'Longdo'}}};
  };
  return {get, calls};
}

test('steady years: every month’s average day within two-thirds to one and a half times the year’s median month', () => {
  const year = values => ({months: values.map((perDay, month) => ({month, perDay}))});
  assert.equal(STEADY, 1.5);
  assert.equal(steadyYear(year([100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 150])), true, 'one and a half times the median is steady');
  assert.equal(steadyYear(year([100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 151])), false);
  assert.equal(steadyYear(year([66, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100])), false);
  assert.equal(steadyYear(year(new Array(12).fill(0))), false, 'a year with no report has no pattern');
});

test('accident reports: month index of steady complete years, 7×24 of the latest one, two hourly requests', async () => {
  const {get, calls} = fakeProduction();
  const r = await loadAccidentPattern(get, {now: Date.UTC(2024, 2, 15)});
  assert.deepEqual(r.months.years.map(y => y.year), [2020, 2021]);
  assert.deepEqual(r.months.unsteady, [2022], 'a year whose reports triple in a month is listed apart');
  assert.deepEqual(r.months.skipped.map(s => s.year), [2023, 2024], 'years with a month not observed are skipped');
  assert.deepEqual(r.months.skipped[0].missing, [8, 9, 10, 11]);
  const dec = r.months.years[1].months[11].index, jan = r.months.years[1].months[0].index;
  assert.ok(Math.abs(dec / jan - 1.4) < 1e-9, 'each year against its own average day (January and December have 31 days each)');
  assert.equal(r.year, 2021, 'the 7×24 reads the latest steady complete year');
  assert.equal(r.yearSteady, true);
  assert.ok(calls.filter(u => u.includes('bin=HOUR')).every(u => new URL(u).searchParams.get('from') >= String(monthStartMs(2021, 0))));
  assert.equal(calls.filter(u => u.includes('bin=HOUR')).length, 2);
  assert.equal(r.hours, 8760);
  // 3 reports at 18:00 every day, 1 at 02:00 on the first of each month, none otherwise.
  assert.equal(r.total, 3 * 365 + 12, 'accident reports only: the 40 trafficjam reports an hour are not added');
  assert.equal(r.grid[0][18].state, 'measured', '52 Mondays × 3 reports');
  assert.equal(r.grid.reduce((s, day) => s + day[2].count, 0), 12);
  assert.ok(r.grid.some(day => day[2].state === 'thin'), 'a few reports in a cell: below 30, drawn as an outline');
  assert.deepEqual(r.grid[0][3], {hours: 52, count: 0, state: 'none'}, 'covered hours with no report');
  assert.deepEqual(r.gaps.map(g => g.state), ['not_loaded', 'partial']);
  assert.deepEqual(r.provenance, {provider: 'iTIC', transport: 'Longdo'});
});

test('accident grid: an hour outside the observed coverage is not covered and adds nothing', () => {
  const t0 = monthStartMs(2025, 0);
  const bins = [0, 1, 2].map(i => ({startMs: t0 + i * H, covered: true, counts: {accident: 50}}));
  const r = accidentGrid([{bins, coverage: [{fromMs: t0, toMs: t0 + 2 * H, state: 'observed'}, {fromMs: t0 + 2 * H, toMs: t0 + 3 * H, state: 'partial'}]}]);
  assert.equal(r.total, 100);
  assert.equal(r.hours, 2);
  assert.equal(r.grid[2][2].state, 'notCovered', 'partial coverage is not used');
  assert.equal(r.grid[2][0].state, 'measured');
});

test('speed drop: medians over days, holidays out, only hours of the full set of intersections', () => {
  const rows = [];
  // 2025-06-02 is a Monday. 24 Mondays at 08:00 averaged over 30 intersections: 10, 20, … → median of 24 values.
  for (let w = 0; w < 24; w++) {
    const d = new Date(Date.UTC(2025, 5, 2 + 7 * w)).toISOString().slice(0, 10);
    rows.push({date: d, time: '08:00:00', congestion: 10 + w, intersectionCount: 30, isHoliday: false});
    rows.push({date: d, time: '09:02:30', congestion: 5, intersectionCount: 30, isHoliday: false});
  }
  rows.push({date: '2025-06-02', time: '08:00:00', congestion: 99, intersectionCount: 30, isHoliday: false}); // the same date and hour twice
  rows.push({date: '2025-06-09', time: '10:00:00', congestion: 80, intersectionCount: 4, isHoliday: false}); // the first days: 4 intersections
  rows.push({date: '2025-08-12', time: '08:00:00', congestion: 70, intersectionCount: 30, isHoliday: true}); // a public holiday (a Tuesday)
  const r = speedPattern(rows);
  assert.equal(r.intersections, 30);
  assert.deepEqual(r.grid[0][8], {n: 24, value: 21.5, state: 'measured'}, 'the duplicate row is not a second day');
  assert.equal(r.grid[0][9].n, 24, '09:02 is the 09 hour');
  assert.equal(r.grid[0][10].state, 'notCovered', 'an hour of 4 intersections is left out');
  assert.equal(r.grid[1][8].state, 'notCovered', 'a holiday is left out');
  assert.equal(r.holidayHours, 1);
  assert.equal(r.fewerHours, 1);
  assert.equal(r.days, 24);
  assert.deepEqual(r.range, {first: '2025-06-02', last: new Date(Date.UTC(2025, 5, 2 + 7 * 23)).toISOString().slice(0, 10)});
  const thin = speedPattern(rows.slice(0, 10));
  assert.equal(thin.grid[0][8].state, 'thin', 'fewer than 20 days');
});

test('speed drop reads one district from production’s area endpoint', async () => {
  const seen = [];
  const r = await loadSpeedPattern(async url => { seen.push(url); return {value: {rows: [{date: '2025-06-02', time: '08:00:00', congestion: 30, intersectionCount: 9, isHoliday: false}]}}; }, districtByKey('sathon'));
  assert.deepEqual(seen, [`${CITYMETER_API}/traffic/info/traffic/area/DISTRICT/20e47711-9b7f-4b7e-8acf-b8110c71e02c`]);
  assert.equal(r.district.th, 'สาทร');
  assert.equal(r.grid[0][8].value, 30);
  await assert.rejects(loadSpeedPattern(async () => ({value: {}}), SPEED_DISTRICTS[0]));
});

test('the accident code is the reports layer’s', () => {
  assert.equal(ACCIDENT_CODE, REPORT_KINDS.accident.code);
});

test('districts: the importer’s five, unique keys and ids', () => {
  assert.equal(SPEED_DISTRICTS.length, 5);
  assert.equal(new Set(SPEED_DISTRICTS.map(d => d.key)).size, 5);
  assert.equal(new Set(SPEED_DISTRICTS.map(d => d.id)).size, 5);
  assert.ok(SPEED_DISTRICTS.every(d => /^[0-9a-f-]{36}$/.test(d.id) && /^[ก-๙]+$/.test(d.th)));
  assert.equal(districtByKey('nowhere'), null);
});

test('monthly counts (Pattaya, T-35): complete and steady intersections only, each against its own average day of the year', () => {
  const flat = v => new Array(12).fill(v);
  const set = {meta: {years: [2024, 2025]}, rows: [
    {id: 'a', name: 'แยกหนึ่ง', years: {2024: [50, 2, 10, ...flat(100).slice(3)], 2025: [130, ...flat(100).slice(1, 11), 120]}},
    {id: 'b', name: 'แยกสอง', years: {2024: flat(null), 2025: [200, ...flat(200).slice(1)]}},
    {id: 'c', name: 'แยกสาม', years: {2024: [null, ...flat(80).slice(1)], 2025: flat(null)}},
  ]};
  const r = monthlySeasonality(set);
  const [y24, y25] = r.years;
  assert.deepEqual([y24.year, y24.counted, y24.complete, y24.steady.length, y24.unsteady.map(x => x.id)], [2024, 2, 1, 0, ['a']],
    'a month at 2% of the median: complete but not steady · c misses January (not counted): not complete · b has no value');
  assert.equal(y24.medianIndex, null);
  assert.deepEqual([y25.counted, y25.complete, y25.steady.map(x => x.id)], [2, 2, ['b', 'a']], 'busiest first');
  const a = y25.steady.find(x => x.id === 'a');
  // D-09: a month's count ÷ its days ÷ the row's average day of the year (2025: 365 days).
  const ix = (value, days, total) => (value / days) / (total / 365);
  assert.ok(Math.abs(a.mean - 1250 / 365) < 1e-9, 'a’s average day: its 1,250 vehicles over 365 days');
  assert.ok(Math.abs(a.months[0].index - ix(130, 31, 1250)) < 1e-9);
  assert.ok(Math.abs(y25.medianIndex[0] - (ix(130, 31, 1250) + ix(200, 31, 2400)) / 2) < 1e-9, 'the median of each month across the year’s steady intersections');
  assert.ok(Math.abs(y25.medianIndex[5] - (ix(100, 30, 1250) + ix(200, 30, 2400)) / 2) < 1e-9);
  const bFeb = y25.steady.find(x => x.id === 'b').months[1];
  assert.ok(Math.abs(bFeb.index - ix(200, 28, 2400)) < 1e-9 && bFeb.index > 1,
    'b counts 200 every month: February’s 28 days make more a day than the year’s average, not less');
});

test('monthly counts (motorways, T-36): a plaza keeps its route; a month missing from the year is null, never a sum', async () => {
  const flat = v => new Array(12).fill(v);
  const set = {meta: {years: [2020, 2025]}, rows: [
    {id: '7:ก', name: 'ด่านก', route: '7', years: {2020: [100, 100, 100, 40, ...flat(100).slice(4)], 2025: flat(300)}},
    {id: '9:ข', name: 'ด่านข', route: '9', years: {2020: [null, null, null, null, null, null, null, 90, 100, 110, 100, 100], 2025: [310, ...flat(300).slice(1)]}},
  ]};
  const r = monthlySeasonality(set);
  const [y20, y25] = r.years;
  assert.deepEqual([y20.counted, y20.complete, y20.steady.length, y20.unsteady], [2, 1, 0, [{id: '7:ก', name: 'ด่านก', route: '7'}]],
    'April at 40% of the median: complete, not steady (a lockdown month) · ข opened in August: not complete');
  assert.deepEqual(y25.steady.map(x => [x.id, x.route]), [['9:ข', '9'], ['7:ก', '7']], 'busiest first, route kept');
  assert.deepEqual(MONTHLY_SETS, {monthly: 'pattaya', motorway: 'motorway'});
  assert.deepEqual([daysInMonth(2024, 1), daysInMonth(2025, 1), daysInMonth(2025, 0), daysInMonth(2025, 3)], [29, 28, 31, 30]);
  const both = await loadMonthly(async () => ({pattaya: {meta: {years: [2025]}, rows: []}, motorway: set}));
  assert.deepEqual(Object.keys(both), ['pattaya', 'motorway']);
  await assert.rejects(loadMonthly(async () => ({pattaya: {rows: []}})), /unexpected file/, 'a file without the motorways is refused');
});

test('no answer of production is stored in the repository', () => {
  const root = new URL('..', import.meta.url).pathname;
  const signs = [/"intersectionCount"\s*:/, /"isSchoolOpen"\s*:/, /"counts"\s*:\s*\{\s*"accident"/, /"firstPolledAt"\s*:/];
  const hits = [];
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      if (['node_modules', '.git', 'handoff'].includes(name)) continue;
      const path = join(dir, name);
      const st = statSync(path);
      if (st.isDirectory()) walk(path);
      else if (/\.(json|js|md|html|csv|txt)$/.test(name) && st.size < 60e6) {
        const text = readFileSync(path, 'utf8');
        if (signs.some(re => re.test(text))) hits.push(path.slice(root.length));
      }
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
});
