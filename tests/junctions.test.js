// BMA intersection counts (traffic plan T-34, 0.6.1; every monthly file since 0.9.0): one survey day per survey, 07.00–19.00
// in the source's three dayparts, per ถนน/ซอย and the six classes of the vehicle-class contract. Every number carries its
// survey day. A point the file does not give is computed from the table's own roads or from another survey of the same
// junction and says so, never guessed. What a road's count says about its line is in tests/bma-counts.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { indexJunctions, junctionSummary, junctionFeatures, surveysAt, latestSurveys, monthsLabel, windowLabel, daypartName, classInfo, WEEKDAY_FULL_TH } from '../js/junctions.js';
import { DAYPARTS } from '../js/temporal.js';
import { renderJunction, renderJunctionList, renderSection } from '../js/panel.js';
import { junctionAt, roadLinesAttribution } from '../js/map-layers.js';
import { registerDictionary, registerNames, keepThai, translate, SHELL_EN } from '../js/shell/i18n.js';
import ROAD_EN from '../js/lang-en.js';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const set = JSON.parse(read('../data/bma-intersections.json'));
const contract = JSON.parse(read('../scripts/vehicle-classes.json'));
const files = JSON.parse(read('../scripts/bma-counts-files.json'));
const sum = list => list.reduce((s, v) => s + v, 0);

test('the file: its source, the owner’s basis, the monthly files by SHA-256', () => {
  const {meta} = set;
  assert.equal(meta.source.provider, 'สำนักการจราจรและขนส่ง กรุงเทพมหานคร');
  assert.equal(meta.source.title, 'ปริมาณการจราจรบริเวณทางแยก');
  assert.match(meta.source.url, /^https:\/\/traffic\.bangkok\.go\.th\//);
  assert.match(meta.source.checked, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual({decision: meta.reuse.decision, decidedOn: meta.reuse.decidedOn, evidence: meta.reuse.evidence}, {decision: 'D-06', decidedOn: '2026-12-05', evidence: 'Owner-stated'});
  assert.match(meta.reuse.th, /แหล่งไม่ระบุเงื่อนไขการใช้ซ้ำ/);
  assert.match(meta.reuse.th, /เอาออกเมื่อหน่วยงานขอ/);
  assert.deepEqual(meta.files.map(f => [f.month, f.sha256, f.download]), files.months.map(f => [f.month, f.sha256, f.url]), 'the files the build was written for');
  assert.equal(meta.files.length, 53, 'snapshot: June 2565 to November 2569');
  assert.deepEqual(meta.missing, ['2026-06'], 'the month the page does not offer is said');
  assert.deepEqual(meta.yearly.map(f => [f.year, f.sha256, f.download]), files.yearly.map(f => [f.year, f.sha256, f.url]), 'the yearly list of 2564');
  for (const f of meta.files) {
    assert.match(f.sha256, /^[0-9a-f]{64}$/);
    assert.match(f.download, /^https:\/\/traffic\.bangkok\.go\.th\/re_intersection\/intersection\//);
  }
  assert.equal(meta.motorcycle, null);
  assert.ok(!/drive\.google|docs\.google|\/home\/|\/Users\//.test(JSON.stringify(set)), 'no Drive link or local path');
});

test('the source’s dayparts, word for word, and the contract’s six classes', () => {
  const byId = Object.fromEntries(DAYPARTS.map(d => [d.id, d]));
  for (const d of set.meta.dayparts) {
    assert.equal(d.label, byId[d.id].sourceLabel, `${d.id}: the label of js/temporal.js`);
    assert.deepEqual([d.from, d.to], [byId[d.id].from, byId[d.id].to]);
  }
  assert.deepEqual(set.meta.dayparts.map(d => d.id), ['DP-AM', 'DP-DAY', 'DP-PM']);
  assert.deepEqual(set.meta.classes.map(c => [c.column, c.level1]), contract.sources.bma.columns.map(c => [c.sourceColumn, c.level1]));
  assert.equal(set.meta.total, contract.sources.bma.total);
});

test('every row: its survey day in its file’s month, three dayparts × six classes, totals that add up', () => {
  assert.equal(set.rows.length, 1721, 'snapshot: 254 of the yearly list of 2564, 1,467 of the monthly files');
  const ids = new Set(), otherMonth = [];
  for (const r of set.rows) {
    assert.match(r.id, r.id.startsWith('2021') ? /^\d{6}-\d{3}$/ : /^\d{6}-\d{2}$/);
    assert.ok(!ids.has(r.id)); ids.add(r.id);
    if (r.date.slice(0, 7).replace('-', '') !== r.id.slice(0, 6)) otherMonth.push(r.id);
    assert.equal((new Date(`${r.date}T12:00:00Z`).getUTCDay() + 6) % 7, r.weekday, `${r.id}: Monday = 0`);
    assert.ok(r.approaches.length >= 1);
    let total = 0;
    for (const a of r.approaches) {
      assert.ok(a.name && /[ก-๙]/.test(a.name));
      assert.equal(a.counts.length, 3);
      for (const c of a.counts) {
        assert.equal(c.length, 6);
        assert.ok(c.every(v => Number.isInteger(v) && v >= 0), `${r.id} ${a.name}: whole counts, never blank`);
        total += sum(c);
      }
    }
    assert.equal(total, r.total, `${r.id}: the classes add up to รวมทั้งแยก`);
    if (r.lat === null) {
      assert.equal(r.lon, null);
      assert.equal(typeof r.coordText, 'string', `${r.id}: the file's text is kept, empty when it gives none`);
      assert.ok(!r.where || r.where === 'conflict');
      assert.ok(r.approaches.every(a => !a.lines), `${r.id}: on no line without a point`);
    } else {
      assert.ok(r.lat > 13.4 && r.lat < 14.1 && r.lon > 100.2 && r.lon < 101, `${r.id}: a point in Bangkok`);
      if (r.coordText !== undefined) assert.ok(['crossing', 'same'].includes(r.where), `${r.id}: the file's text did not give this point, and the row says how it was found`);
    }
  }
  assert.deepEqual(otherMonth, ['202208-20'], 'snapshot: one survey is dated outside its file’s month, as the file has it');
  const how = Object.fromEntries(['file', 'crossing', 'same', 'conflict', 'none'].map(k => [k, set.rows.filter(r => (r.lat !== null && !r.where ? 'file' : r.where || 'none') === k).length]));
  assert.deepEqual(how, {file: 955, crossing: 375, same: 97, conflict: 2, none: 292}, 'snapshot');
  for (const [k, n] of Object.entries(how)) assert.equal(set.meta.located[k], n, `meta.located.${k}`);
});

test('places: surveys of one spot point to its latest survey, which alone carries the pin', () => {
  const ix = indexJunctions(set);
  for (const r of ix.rows) {
    if (!r.place) continue;
    const head = ix.byId.get(r.place);
    assert.ok(head && !head.place && head.id !== r.id, `${r.id} → ${r.place}`);
    assert.ok(head.date >= r.date, `${r.id}: the place is named by its latest survey`);
  }
  const again = ix.rows.find(r => r.place), list = surveysAt(ix, again);
  assert.ok(list.length >= 1 && list.every(r => r.id !== again.id && (r.place || r.id) === again.place));
  assert.deepEqual(list.map(r => r.date), [...list.map(r => r.date)].sort().reverse(), 'latest first');
  assert.deepEqual(surveysAt(ix, ix.rows.find(r => r.lat === null)), [], 'a survey without a point has no neighbours');
});

test('one intersection: vehicles per hour, the mix of each daypart, roads and classes', () => {
  const meta = {dayparts: set.meta.dayparts, classes: set.meta.classes, files: set.meta.files};
  const row = {id: '209901-01', name: 'แยกทดสอบ', date: '2099-01-05', weekday: 0, lat: 13.75, lon: 100.5, total: 1290,
    approaches: [
      {name: 'ถนนก', counts: [[80, 10, 4, 2, 2, 2], [400, 80, 10, 4, 4, 2], [100, 20, 4, 2, 2, 2]]},
      {name: 'ถนนข', counts: [[60, 10, 2, 0, 0, 8], [300, 50, 6, 0, 0, 4], [100, 10, 2, 0, 0, 8]]},
    ]};
  const j = junctionSummary(row, meta);
  assert.equal(j.day.count, 1290);
  assert.ok(j.matches);
  assert.deepEqual(j.dayparts.map(d => d.count), [180, 860, 250]);
  assert.deepEqual(j.dayparts.map(d => d.hours), [2, 8, 2]);
  assert.deepEqual(j.dayparts.map(d => d.perHour), [90, 107.5, 125], 'the 8-hour daypart read per hour beside the peaks');
  assert.deepEqual(j.dayparts[0].cells, [140, 20, 6, 2, 2, 10]);
  const m = j.dayparts[0].mix.composition;
  assert.equal(m.light.count, 160); assert.equal(m.heavy.count, 8); assert.equal(m.other.count, 12);
  assert.ok(Math.abs(m.light.share + m.heavy.share + m.other.share - 1) < 1e-9);
  assert.equal(j.dayparts[0].mix.motorcycle.state, 'none', 'the table has no motorcycle class');
  assert.deepEqual(j.approaches.map(a => [a.name, a.total]), [['ถนนก', 730], ['ถนนข', 560]]);
  const early = junctionSummary({...row, early: 1}, {...meta, daypartsEarly: set.meta.daypartsEarly});
  assert.deepEqual(early.dayparts.map(d => d.hours), [2, 7, 3], 'the 2565 files cut the day at 16:00');
  assert.deepEqual([early.day.hours, early.day.count], [12, 1290], 'the same twelve hours');
  assert.deepEqual(j.point, [100.5, 13.75]);
  assert.equal(j.file, null, 'no file of that month');
  assert.equal(junctionSummary({...row, total: 1}, meta).matches, false);
  assert.equal(windowLabel(set.meta.dayparts[1]), '9.00–17.00 น.');
  assert.equal(daypartName(set.meta.dayparts[1]), 'นอกเร่งด่วน');
  assert.deepEqual(classInfo(set.meta).classes.map(c => c.inSourceTotal), [true, true, true, true, true, true]);
  assert.equal(monthsLabel(['2026-10', '2026-09']), 'ก.ย.–ต.ค. 2569');
  assert.equal(monthsLabel(['2026-12', '2027-01']), 'ธ.ค. 2569–ม.ค. 2570');
  assert.equal(WEEKDAY_FULL_TH[0], 'จันทร์');
});

test('the map: a point per readable coordinate, carrying only its id and name', () => {
  const ix = indexJunctions(set);
  const fc = junctionFeatures(ix.rows);
  assert.equal(fc.features.length, ix.places);
  assert.equal(ix.places, set.meta.places);
  assert.equal(ix.points, set.rows.filter(r => r.lat !== null).length);
  for (const f of fc.features) assert.deepEqual(Object.keys(f.properties), ['id', 'name']);
  assert.deepEqual(ix.rows.map(r => r.date), [...ix.rows.map(r => r.date)].sort(), 'survey order');
  assert.equal(junctionAt({getLayer: () => undefined}, {x: 0, y: 0}), false, 'no layer, no pin under the pointer');
  const layers = read('../js/map-layers.js');
  assert.match(layers, /if \(e\.originalEvent\?\.__citymeterSceneHandled \|\| junctionAt\(map, e\.point\)\) return;/, 'a pin over a line wins the click');
  const app = read('../js/app.js');
  assert.match(app, /items: \{section: 'section', intersection: 'intersection'\}/, 'e=intersection:<id>');
  assert.match(app, /p\.set\('intersection', state\.panel\.id\)/);
  assert.match(app, /state\.junctionsOn \? \['junctions'\] : \[\]/, 'f.layers carries the pins');
  assert.match(app, /if \(junctionAt\(map, e\.point\)\) return;/, 'the OSM popup yields to a pin');
});

test('the panel: the survey day on every reading, no point guessed, no line’s volume', () => {
  const ix = indexJunctions(set);
  const j = junctionSummary(ix.byId.get('202609-01'), ix.meta);
  const html = renderJunction(j, {meta: ix.meta});
  assert.match(html, /<span class="status-pill tone-neutral">สำรวจวันเดียว<\/span> <span class="status-pill tone-neutral">วันอังคาร 1 ก\.ย\. 2569<\/span>/);
  assert.match(html, /ไม่ใช่ค่าเฉลี่ยรายวัน/);
  assert.match(html, /ถนนที่ผ่านแยกนับรถที่เข้าแยกจากทั้งสองด้าน จึงใช้เป็นยอดของแนวถนนได้ · ถนนที่สิ้นสุดที่แยกมีเฉพาะรถที่เข้าแยก/);
  assert.match(html, /แหล่งไม่ระบุเงื่อนไขการใช้ซ้ำ<br><span class="hint">ใช้ตามการตัดสินของเจ้าของเดโม 5 ธ\.ค\. 2569 · เอาออกเมื่อหน่วยงานขอ<\/span>/);
  assert.match(html, /data-action="back"/);
  assert.match(html, /<td class="data-number"><b>74,383<\/b><\/td><\/tr><\/tfoot>/, 'the whole day, as the source totals it');
  const show = id => renderJunction(junctionSummary(ix.byId.get(id), ix.meta), {meta: ix.meta});
  assert.match(show('202610-14'), /คำนวณจากจุดที่ถนนในตารางตัดกันบนแผนที่ กทม\. เพราะไฟล์ไม่มีพิกัดที่อ่านได้/, 'the mistyped coordinate of October 2569');
  assert.match(show(ix.rows.find(r => r.where === 'same').id), /ตำแหน่งของการสำรวจครั้งอื่นที่แยกชื่อเดียวกันและถนนเดียวกัน/);
  assert.match(show('202101-001'), /ปริมาณการจราจรบริเวณทางแยก · ปี 2564<br>[\s\S]*TrafficStat\/015\.pdf[\s\S]*ไฟล์ของปี 2564/, 'the yearly list says its year');
  const conflict = ix.rows.find(r => r.where === 'conflict'), none = ix.rows.find(r => r.lat === null && !r.where && !r.coordText), typo = ix.rows.find(r => r.lat === null && !r.where && r.coordText);
  assert.match(show(conflict.id), /ไม่ปักบนแผนที่<br><span class="hint">พิกัดในไฟล์ \([\d., ]+\) ไม่อยู่บนถนนที่ตารางระบุ จึงไม่ใช้/);
  assert.match(show(none.id), /ไฟล์ของเดือนนี้ไม่มีพิกัด และหาจุดตัดของถนนในตารางไม่ได้/);
  assert.match(show(typo.id), /อ่านเป็นจุดในกรุงเทพฯ ไม่ได้ \(“[^”]+”\) จึงไม่เดาตำแหน่ง/);
  const list = renderJunctionList(ix, {on: false}), month = latestSurveys(ix);
  assert.ok(month.length && month.every(r => r.id.startsWith('202611')));
  assert.equal((list.match(/data-action="select-junction"/g) || []).length, month.length, 'the list keeps to the latest month');
  assert.match(list, /881 จุด · ปี 2564 · มิ\.ย\. 2565–พ\.ย\. 2569/);
  assert.match(list, /เดือนล่าสุด พ\.ย\. 2569 · 24 แยก/);
  assert.match(list, /data-action="toggle-layer" data-id="junctions" aria-pressed="false">ดูบนแผนที่/);
  assert.match(renderJunctionList(null, {status: 'loading'}), /กำลังโหลด/);
});

test('English: every Thai part of the panel, the list and the menu reads, names stay Thai', () => {
  registerDictionary(SHELL_EN);
  registerDictionary(ROAD_EN);
  registerNames([['กรุงเทพมหานคร', 'Bangkok']]);
  const ix = indexJunctions(set);
  keepThai([...ix.rows.map(r => r.name), ...ix.rows.flatMap(r => r.approaches.map(a => a.name)), ix.meta.source.title]);
  const parts = html => [...html.replace(/<[^>]+>/g, '\n').split('\n'), ...[...html.matchAll(/(?:title|aria-label)="([^"]+)"/g)].map(m => m[1])]
    .map(x => x.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim()).filter(x => /[ก-๙]/.test(x));
  const missing = new Set();
  for (const id of ['202609-01', '202610-14', '202609-02', '202206-01', '202101-001', ...['same', 'conflict'].map(w => ix.rows.find(r => r.where === w).id), ix.rows.find(r => r.lat === null && !r.where && !r.coordText).id]) {
    for (const p of parts(renderJunction(junctionSummary(ix.byId.get(id), ix.meta), {meta: ix.meta}))) if (translate(p) == null) missing.add(p);
  }
  for (const p of parts(renderJunctionList(ix, {on: true}))) if (translate(p) == null) missing.add(p);
  for (const p of ['ทางแยกที่ สจส. สำรวจ', 'กรุงเทพมหานคร · ปริมาณรถตามประเภทรถ ครั้งละหนึ่งวัน · 881 จุด · ปี 2564 · มิ.ย. 2565–พ.ย. 2569', 'แสดงทางแยกที่ สจส. สำรวจ 43 จุด',
    'ซ่อนทางแยกที่ สจส. สำรวจ', 'กำลังโหลดทางแยกที่ สจส. สำรวจ', 'โหลดทางแยกที่ สจส. สำรวจไม่สำเร็จ']) if (translate(p) == null) missing.add(p);
  assert.deepEqual([...missing], []);
  assert.equal(translate('วันอังคาร 1 ก.ย. 2569'), 'Tuesday 1 Sep 2026');
  assert.equal(translate('7.00–19.00 น.'), '7:00–19:00');
  assert.equal(translate('44 แยก ก.ย.–ต.ค. 2569'), '44 intersections, Sep–Oct 2026');
  // The map's credit with the intersections' part, wherever MapLibre's text node starts or ends (js/map-layers.js).
  registerDictionary({exact: {'กรมทางหลวง': 'Department of Highways', 'กรมทางหลวงชนบท': 'Department of Rural Roads'}});
  for (const head of [`${roadLinesAttribution({bma: true})} | `, '']) for (const tail of ['', ' |', ' | ขอบเขตจังหวัด:']) {
    const credit = translate(`${head}ทางแยก: สจส. กทม.${tail}`);
    assert.ok(credit && !/[ก-๙]/.test(credit), `the credit reads in English: “${head}…${tail}” → ${credit}`);
    assert.match(credit, /Intersections: BMA traffic dept\./);
  }
  assert.match(read('../js/map-layers.js'), /attribution: 'ทางแยก: สจส\. กทม\.'/, 'the layer names the department');
  // 0.6.2: the credit comes first in MapLibre's text node (its source is added after the lines'): live 0.6.1.
  const first = translate(`ทางแยก: สจส. กทม. | ${roadLinesAttribution({bma: true})} |`);
  assert.ok(first && !/[ก-๙]/.test(first), first);
});

test('a BMA line leads to the intersections, and says so when it has no count', () => {
  const d = {section: {kind: 'bma', id: 'BMAMAP:0:1', name: 'ซอยทดสอบ', checkedOn: '2026-12-04'}, provinces: [], status: [], source: null};
  const off = renderSection(d, {}), on = renderSection(d, {junctionsOn: true});
  assert.match(off, /แนวนี้ไม่มียอดนับของ สจส\./);
  assert.match(off, /data-action="toggle-layer" data-id="junctions" aria-pressed="false">ดูทางแยกที่ สจส\. สำรวจ</);
  assert.match(on, /aria-pressed="true">ซ่อนทางแยกที่ สจส\. สำรวจ</);
  assert.equal(translate('แนวนี้ไม่มียอดนับของ สจส.'), 'The BMA has not counted this line');
});

test('English contexts: a layer that is off reads Off, a fact row reads Source', async () => {
  const contexts = ROAD_EN.contexts.map(([selector, entries]) => [selector, entries]);
  const state = contexts.find(([sel]) => sel === '.mode-state');
  assert.deepEqual(state?.[1], {'ปิด': 'Off', 'เปิด': 'On'});
  assert.equal(contexts.find(([sel]) => sel === '.facts dt')?.[1]['แหล่ง'], 'Source');
  assert.equal(contexts.find(([sel]) => sel === '.junction .eyebrow')?.[1]['ทางแยกที่ สจส. สำรวจ'], 'Intersection counted by the BMA traffic department');
  assert.equal(contexts.find(([sel]) => sel === '.junction .eyebrow')?.[1]['ทางแยกที่ สจส. สำรวจ · กรุงเทพมหานคร'], 'Intersection counted by the BMA traffic department · Bangkok', 'the eyebrow is one text node (live 0.6.1)');
});
