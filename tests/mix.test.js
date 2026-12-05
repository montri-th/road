// The vehicle mix of a record (traffic plan T-10): js/mix.js reads data/traffic-classes.json by the vehicle-class
// contract. Shares stay inside one series, a blank cell is unknown (never 0%), motorcycles stand apart, and the
// labels on the bar take the ink inkFor() gives for their fill on both themes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sharesFor, groupsOf, pct } from '../js/mix.js';
import { renderSection, renderRoute } from '../js/panel.js';
import { inkFor, contrastRatio } from '../js/scales.js';

const readJSON = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const classes = readJSON('../data/traffic-classes.json');
const road = readJSON('../data/road.json');
const theme = readFileSync(new URL('../assets/theme.css', import.meta.url), 'utf8');
const info = classes.meta.series;
const rowOf = (k, rank) => { const r = classes.rows[k].find(x => x[0] === rank); return {v: r[1], cells: r.slice(2)}; };
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);

test('the build ships the contract’s groups beside the rows (no second file to drift)', () => {
  const contract = readJSON('../scripts/vehicle-classes.json');
  for (const k of ['doh', 'drr', 'exat']) {
    assert.deepEqual(info[k].classes.map(c => c.column), contract.sources[k].columns.map(c => c.sourceColumn), k);
    assert.deepEqual(info[k].classes.map(c => c.level1), contract.sources[k].columns.map(c => c.level1), k);
    assert.deepEqual(info[k].shares, contract.sources[k].shares, k);
  }
  assert.deepEqual(classes.meta.level1, contract.level1);
  assert.equal(info.doh.sourceHeavyPercent, '% ของยานยนต์หนัก');
});

test('DOH: shares of รวม, motorcycles outside รวม, the table’s own heavy percent apart', () => {
  const row = rowOf('doh', 1);
  const m = sharesFor(info.doh, row);
  const col = name => row.cells[info.doh.classes.findIndex(c => c.column === name)];
  const heavy = ['รถโดยสารขนาดกลาง', 'รถโดยสารขนาดใหญ่', 'รถบรรทุกขนาด 2 เพลา  (6 ล้อ)', 'รถบรรทุกขนาด 3 เพลา (10 ล้อ)', 'รถบรรทุกพ่วง (มากกว่า 3 เพลา)', 'รถบรรทุกกึ่งพ่วง (มากกว่า 3 เพลา)'].reduce((a, n) => a + col(n), 0);
  assert.equal(m.base, row.v, 'the base is รวม');
  close(m.composition.heavy.share, heavy / row.v, 'heavy');
  close(m.composition.light.share + m.composition.heavy.share, 1, 'light + heavy');
  const mc = col('สามล้อเครื่องและจักรยานยนต์');
  assert.equal(m.motorcycle.state, 'value');
  close(m.motorcycle.share, mc / (row.v + mc), 'motorcycles of every vehicle counted');
  assert.equal(m.sourceHeavy, row.cells[info.doh.classes.length], 'the table’s own percent');
  assert.equal(m.mismatch, false);
  assert.deepEqual(groupsOf(info.doh), ['light', 'heavy']);
});

test('DRR: MC is inside sum_AADT, so the composition base is sum_AADT − MC', () => {
  const row = rowOf('drr', 2);
  const m = sharesFor(info.drr, row);
  const mc = row.cells[info.drr.classes.findIndex(c => c.column === 'MC')];
  assert.equal(m.base, row.v - mc);
  close(m.motorcycle.share, mc / row.v, 'MC ÷ sum_AADT');
  close(m.composition.light.share + m.composition.heavy.share, 1, 'light + heavy');
});

test('EXAT: no motorcycle class in the table, said, never 0%', () => {
  const m = sharesFor(info.exat, rowOf('exat', 1));
  assert.equal(m.motorcycle.state, 'none');
  close(m.composition.light.share + m.composition.heavy.share, 1, 'light + heavy');
});

test('a blank cell is unknown: no composition, no 0%', () => {
  const row = rowOf('drr', 2);
  const cells = row.cells.slice();
  cells[info.drr.classes.findIndex(c => c.column === 'TB2')] = null;
  assert.equal(sharesFor(info.drr, {v: row.v, cells}).composition, null);
  const noMc = row.cells.slice();
  noMc[info.drr.classes.findIndex(c => c.column === 'MC')] = null;
  const m = sharesFor(info.drr, {v: row.v, cells: noMc});
  assert.equal(m.motorcycle.state, 'missing');
  assert.equal(m.composition, null, 'without MC the DRR base is unknown');
  assert.equal(sharesFor(info.drr, null), null);
});

test('percent words', () => {
  assert.equal(pct(0.376), '37.6%');
  assert.equal(pct(0.0004), '<0.1%');
  assert.equal(pct(0.9998), '>99.9%');
  assert.equal(pct(0), '0.0%');
  assert.equal(pct(null), '—');
});

const mixCtx = (state = 'ready', cellsFor = (k, rank) => classes.rows[k].find(r => r[0] === rank)?.slice(2) || null) =>
  ({state, info, cellsFor, ink: {light: '#182327', heavy: '#182327'}});
const detailFor = (series, rank, v, extra = {}) => {
  const id = `X:${series}:${rank}`;
  return {section: {id, kind: series, name: 'ถนนทดสอบ', routeCode: series === 'doh' ? '0007' : 'นบ.1', provinceCodes: [], ...extra},
    route: null, traffic: [{series, rank, v, meta: {label: 'ชุด', year: 2568, unit: info[series].unit, rows: 10, rowsById: new Map()}}],
    source: null, provinces: [], status: []};
};

test('the record panel draws the bar and says every share in words', () => {
  const r1 = rowOf('doh', 1);
  const html = renderSection(detailFor('doh', 1, r1.v), {mix: mixCtx()});
  assert.match(html, /class="mix-bar"/);
  assert.match(html, /รถหนัก/);
  assert.match(html, /ตาราง ทล\. ระบุยานยนต์หนัก/);
  assert.match(html, /translate="no" lang="th">รถโดยสารขนาดเล็ก</);
  assert.doesNotMatch(html, /0\.0%<\/b><small><span class="data-number">0</, 'no invented zero');
});

test('no classes for a row: “ไม่มีข้อมูลประเภทรถ”, never 0%; EXAT says its table has no motorcycles', () => {
  const none = renderSection(detailFor('drr', 2, 101257), {mix: mixCtx('ready', () => null)});
  assert.match(none, /ไม่มีข้อมูลประเภทรถ/);
  assert.doesNotMatch(none, /class="mix-bar"/);
  const exat = renderSection(detailFor('exat', 1, rowOf('exat', 1).v), {mix: mixCtx()});
  assert.match(exat, /ตารางไม่มีประเภทจักรยานยนต์/);
  const loading = renderSection(detailFor('doh', 1, rowOf('doh', 1).v), {mix: mixCtx('loading')});
  assert.match(loading, /กำลังโหลดประเภทรถ/);
});

test('a route lists each record’s heavy share, never one total for the route', () => {
  const r1 = rowOf('doh', 1), r2 = rowOf('doh', 2);
  const route = {id: 'R', kind: 'doh', typeId: 'x', agencyId: 'a', name: 'ทล.7', full: '', sections: [], provinceCodes: []};
  const html = renderRoute({route, kind: {unitTh: 'ตอน'}, sections: [
    {id: 'a', name: 'ก', sectionCode: '0101', inScope: true, traffic: [{series: 'doh', rank: 1, v: r1.v}]},
    {id: 'b', name: 'ข', sectionCode: '0102', inScope: true, traffic: [{series: 'doh', rank: 2, v: r2.v}]},
  ], provinces: [], status: [], peak: null, sectionsCount: 2, lengthKm: null, title: 'ทางหลวงหมายเลข 7'}, {series: 'doh', mix: mixCtx()});
  assert.equal((html.match(/class="mini-mix"/g) || []).length, 2);
});

test('labels on the bar keep contrast: inkFor on the light and heavy fills of both themes', () => {
  const values = name => [...theme.matchAll(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`, 'g'))].map(m => m[1]);
  const fills = [...values('--border-default'), ...values('--series-5-fill')];
  assert.ok(fills.length >= 4, 'light and dark values of both fills');
  for (const f of fills) assert.ok(contrastRatio(f, inkFor(f)) >= 4.5, `${f} → ${inkFor(f)}`);
});

test('the traffic rows the panel reads by rank are the rows of road.json (T-02 keeps the pairing)', () => {
  for (const k of ['doh', 'drr', 'exat']) {
    const ref = road.traffic[k];
    assert.equal(classes.rows[k].length, ref.length, k);
    assert.ok(classes.rows[k].every(([rank, v]) => ref[rank - 1].rank === rank && ref[rank - 1].v === v), k);
  }
});
