// The temporal model (traffic plan T-30): Bangkok time, Monday-first weeks, five dayparts with the BMA's labels, 7×24
// grids that keep n and never show a zero for what was not observed, and month indexes inside complete years.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  bangkokParts, localParts, daypartOf, DAYPARTS, NMIN, foldValues, foldCounts, gridSummary, daypartTable, monthIndex,
  dateRange, median, QUALITATIVE_TH, WEEKDAYS_TH,
} from '../js/temporal.js';

const plan = JSON.parse(readFileSync(new URL('../docs/traffic-plan/plan.json', import.meta.url), 'utf8'));
const contract = plan.dataContracts.temporal;

test('the dayparts and minimum n are the plan’s contract, the BMA labels word for word', () => {
  assert.equal(DAYPARTS.length, contract.dayparts.length);
  DAYPARTS.forEach((p, i) => {
    const c = contract.dayparts[i];
    assert.equal(p.id, c.id);
    assert.equal(p.th, c.th);
    assert.equal(p.sourceLabel, c.sourceLabel, `${p.id}: the source's own label`);
    const [from, to] = c.window.split('–');
    assert.equal(`${String(p.from).padStart(2, '0')}:00`, from);
    assert.equal(`${String(p.to - 1).padStart(2, '0')}:59`, to);
  });
  assert.equal(NMIN.tomtomDays, contract.nMin.tomtomDaysPerCell);
  assert.equal(NMIN.incidentReports, contract.nMin.incidentReportsPerCell);
  assert.equal(WEEKDAYS_TH[0], 'จ.', 'weeks start on Monday');
});

test('daypart edges: 07:00 is the morning peak, 09:00 is not', () => {
  assert.equal(daypartOf(6).id, 'DP-NIGHT');
  assert.equal(daypartOf(7).id, 'DP-AM');
  assert.equal(daypartOf(8).id, 'DP-AM');
  assert.equal(daypartOf(9).id, 'DP-DAY');
  assert.equal(daypartOf(16).id, 'DP-DAY');
  assert.equal(daypartOf(17).id, 'DP-PM');
  assert.equal(daypartOf(19).id, 'DP-EVE');
  assert.equal(daypartOf(23).id, 'DP-EVE');
  assert.equal(daypartOf(24), null);
});

test('Bangkok time: an instant and a local date give the same weekday and hour', () => {
  // 2025-01-01 00:00 in Bangkok is 2024-12-31 17:00 UTC; it is a Wednesday.
  assert.deepEqual(bangkokParts(Date.UTC(2024, 11, 31, 17)), {year: 2025, month: 0, day: 1, weekday: 2, hour: 0});
  assert.deepEqual(localParts('2025-01-01', '00:00:00'), {year: 2025, month: 0, day: 1, weekday: 2, hour: 0});
  assert.deepEqual(localParts('2025-12-28', '23:00:00'), {year: 2025, month: 11, day: 28, weekday: 6, hour: 23}, 'a Sunday is 6');
  assert.equal(localParts('2025-12-28', '24:00'), null);
  assert.equal(localParts('28/12/2025', '01:00'), null);
  assert.equal(bangkokParts(NaN), null);
});

test('values fold to medians with n; a cell with no row is not covered, never zero', () => {
  const rows = [];
  // Mondays 08:00: 25 days of values 1..25 → median 13; Tuesdays 08:00: 5 days → thin.
  for (let i = 0; i < 25; i++) rows.push({date: `2025-06-${String(2 + 7 * (i % 4)).padStart(2, '0')}`, time: '08:00:00', v: i + 1});
  for (let i = 0; i < 5; i++) rows.push({date: '2025-06-03', time: '08:00:00', v: 50});
  rows.push({date: '2025-06-02', time: '09:00:00', v: null});
  const grid = foldValues(rows, {partsOf: r => localParts(r.date, r.time), valueOf: r => r.v});
  assert.deepEqual(grid[0][8], {n: 25, value: 13, state: 'measured'});
  assert.deepEqual(grid[1][8], {n: 5, value: 50, state: 'thin'});
  assert.deepEqual(grid[0][9], {n: 0, value: null, state: 'notCovered'}, 'a row without a value adds nothing');
  assert.equal(grid.length, 7);
  assert.ok(grid.every(day => day.length === 24));
  const excluded = foldValues(rows, {partsOf: r => localParts(r.date, r.time), valueOf: r => r.v, include: r => r.v !== 50});
  assert.equal(excluded[1][8].state, 'notCovered', 'an excluded row (a holiday) is not counted');
});

test('counts fold to totals over covered hours: none is a covered zero, not covered is no value', () => {
  const start = Date.UTC(2024, 11, 31, 17); // 2025-01-01 00:00 Bangkok, a Wednesday
  const bins = [];
  for (let d = 0; d < 7 * 6; d++) for (let h = 0; h < 24; h++) {
    const startMs = start + (d * 24 + h) * 3600e3;
    const wd = (2 + d) % 7;
    bins.push({startMs, covered: !(wd === 0 && h === 3), counts: {accident: wd === 2 && h === 18 ? 10 : wd === 3 && h === 18 ? 1 : 0}});
  }
  const grid = foldCounts(bins, {countOf: b => b.counts.accident});
  assert.equal(grid[2][18].count, 60);
  assert.equal(grid[2][18].hours, 6);
  assert.equal(grid[2][18].state, 'measured');
  assert.deepEqual(grid[3][18], {hours: 6, count: 6, state: 'thin'});
  assert.deepEqual(grid[4][10], {hours: 6, count: 0, state: 'none'}, 'covered with no report: none, a counted zero');
  assert.deepEqual(grid[0][3], {hours: 0, count: null, state: 'notCovered'}, 'outside coverage: no value, not zero');
  const s = gridSummary(grid, 'count');
  assert.equal(s.measured, 1);
  assert.equal(s.states.notCovered, 1);
  assert.equal(s.states.none, 168 - 1 - 1 - 1);
  assert.deepEqual(s.max, {weekday: 2, hour: 18, value: 60});
});

test('daypart table: medians of measured cells only; a daypart with none stays empty', () => {
  const grid = Array.from({length: 7}, () => Array.from({length: 24}, (_, h) => ({n: 30, value: h, state: h < 7 ? 'thin' : 'measured'})));
  const t = daypartTable(grid);
  assert.equal(t[0].id, 'DP-NIGHT');
  assert.equal(t[0].byWeekday[0], null, 'thin cells only: no value');
  assert.equal(t[1].byWeekday[0], 7.5, 'median of 07 and 08');
  assert.equal(t[4].byWeekday[6], 21, 'median of 19–23');
});

test('month index: inside one complete year only', () => {
  const months = [];
  for (let m = 0; m < 12; m++) months.push({year: 2025, month: m, value: m === 11 ? 200 : 100});
  for (let m = 0; m < 9; m++) months.push({year: 2026, month: m, value: 50});
  const {years, skipped} = monthIndex(months);
  assert.equal(years.length, 1);
  assert.equal(years[0].year, 2025);
  const idx = years[0].months.map(x => x.index);
  assert.ok(Math.abs(idx.reduce((a, b) => a + b, 0) - 12) < 1e-9, 'indexes average to 1');
  assert.ok(idx[11] > idx[0]);
  assert.deepEqual(skipped, [{year: 2026, missing: [9, 10, 11]}], 'an incomplete year is skipped and says which months');
});

test('helpers', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
  assert.deepEqual(dateRange([{date: '2025-06-10'}, {date: '2025-05-29'}, {date: 'x'}, {date: '2025-12-31'}]), {first: '2025-05-29', last: '2025-12-31'});
  assert.equal(dateRange([]), null);
  assert.match(QUALITATIVE_TH, /ไม่ใช่จำนวนคนหรือรถ/);
});
