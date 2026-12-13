// TS-20 (time-series plan): readings over several years on the shared trend module — a motorway plaza's months
// 2017–2025 one plaza at a time (never added across plazas), the OTP's lengths one category at a time, and the new
// vehicles of the province in view from Administrative Area's shared file. Numbers are the repository's own files.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {plazaDocs, plazaAt, yearTotal, beforeCovid, beforeCovidText, coversCovid, covidNote, plazaHtml, lengthDocs, lengthHtml, vehiclesHtml,
  validTrend, chipFor, sourceName, VEHICLES_FILE, BEFORE_COVID} from '../js/trend-view.js';
import {direction, windowOf, summaryText} from '../js/shell/trend.js';
import {registerDictionary, translate, SHELL_EN} from '../js/shell/i18n.js';
import ROAD_EN from '../js/lang-en.js';

const read = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const monthly = read('data/traffic-monthly.json');
const road = read('data/road.json');
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const thaiWords = s => [...new Set(s.match(/[฀-๿]+/g) || [])];

test('plazas: one trend document per plaza of the table, every month a state, a month not in the file no_data (never 0)', () => {
  const set = plazaDocs(monthly.motorway);
  assert.equal(set.plazas.length, monthly.motorway.rows.length);
  assert.equal(set.plazas.length, 17);
  for (const p of set.plazas) {
    assert.ok(validTrend(p.doc), p.id);
    assert.deepEqual(Object.keys(p.doc.areas), [p.at], 'one plaza per document: nothing to add across plazas');
    assert.equal(p.doc.measure.additive, false);
    assert.equal(p.doc.measure.unit, 'คัน-ครั้ง');
    assert.match(p.at, /^TH\/T\/p\d+$/);
  }
  const yai = set.plazas.find(p => p.name === 'ห้วยใหญ่');
  const y2020 = yai.doc.areas[yai.at].filter(x => x[0].startsWith('2020-'));
  assert.equal(y2020.filter(x => x[2] === 'no_data').length, 7, 'the months before the plaza is in the 2020 table');
  assert.ok(y2020.filter(x => x[2] === 'no_data').every(x => x[1] === null));
  assert.equal(yearTotal(yai.doc, yai.at, 2020), null, 'a part of a year is never a year total');
  assert.equal(plazaAt(0), 'TH/T/p1');
  assert.equal(set.first, '9:ทับช้าง 2', 'the default plaza: the most passages in the latest year, all twelve months counted');
});

test('plazas: Bang Bo 2025 = 6,424,064 vehicle passages, +2.6% on 2024 and 8.0% below 2019 (the plan\'s worked sentence)', () => {
  const set = plazaDocs(monthly.motorway);
  const bb = set.plazas.find(p => p.name === 'บางบ่อ');
  const d = direction(bb.doc, bb.at, {});
  assert.equal(d.rule, 'monthly-12v12');
  assert.equal(d.latest.value, 6424064);
  assert.equal(d.base.value, 6258345);
  assert.equal(Math.round(d.pct * 10) / 10, 2.6);
  assert.equal(d.state, 'up');
  assert.equal(yearTotal(bb.doc, bb.at, 2025), 6424064);
  const c = beforeCovid(bb.doc, bb.at);
  assert.deepEqual([c.year, c.total, c.base, Math.round(c.pct * 10) / 10], [2025, 6424064, 6980667, -8]);
  assert.equal(beforeCovidText(bb.doc, bb.at), 'ปี 2568 รวม 6.42 ล้าน คัน-ครั้ง · ต่ำกว่าปี 2562 (ก่อนโควิด-19) 8.0% (6.98 ล้าน)');
  assert.equal(beforeCovidText(bb.doc, bb.at, {lang: 'en'}), '2025 in all 6.42 million vehicle passages · 8.0% below 2019, the last year before COVID-19 (6.98 million)');
  assert.match(summaryText(bb.doc, bb.at, {nameOf: () => 'ด่านบางบ่อ'}), /^ด่านบางบ่อ · รถผ่านด่าน: 12 เดือนล่าสุด \(ม\.ค\. 2568 – ธ\.ค\. 2568\) 6\.42 ล้าน คัน-ครั้ง/);
  // a plaza opened after 2019 has no comparison with it; one only in the 2017 table has no reading
  const yai = set.plazas.find(p => p.name === 'ห้วยใหญ่');
  assert.equal(beforeCovid(yai.doc, yai.at), null);
  assert.equal(beforeCovidText(yai.doc, yai.at), '');
  const pt = set.plazas.find(p => p.name === 'พานทอง');
  assert.equal(direction(pt.doc, pt.at, {}).state, 'insufficient');
  assert.equal(BEFORE_COVID, 2019);
});

test('plazas: the COVID-19 note on a chart that covers 2020–2021 only; one plaza at a time, in vehicle passages', () => {
  const set = plazaDocs(monthly.motorway);
  const bb = set.plazas.find(p => p.name === 'บางบ่อ');
  assert.equal(coversCovid(windowOf(bb.doc, bb.at, '1y')), false);
  assert.equal(coversCovid(windowOf(bb.doc, bb.at, '5y')), true);
  assert.equal(coversCovid(windowOf(bb.doc, bb.at, 'all')), true);
  assert.equal(chipFor(bb.doc, bb.at, ''), 'all', 'a plaza opens on all its years');
  const all = text(plazaHtml(set, {plaza: bb.id}));
  const year = text(plazaHtml(set, {plaza: bb.id, chip: '1y'}));
  assert.ok(all.includes(covidNote()), 'all years: the note');
  assert.ok(!year.includes(covidNote()), 'the latest year alone: no note');
  assert.ok(all.includes('ปี 2568 รวม 6.42 ล้าน คัน-ครั้ง'));
  assert.ok(all.includes('ไม่รวมข้ามด่าน'));
  assert.equal((plazaHtml(set, {plaza: bb.id}).match(/class="trend"/g) || []).length, 1, 'one reading: never plazas added up');
  assert.equal((plazaHtml(set, {plaza: bb.id}).match(/aria-pressed="true"/g) || []).length, 2, 'the plaza and the range chip');
  assert.ok(plazaHtml(set, {plaza: 'ไม่มีด่านนี้'}).includes('data-time-plaza="9:ทับช้าง 2" aria-pressed="true"'), 'an unknown plaza falls back to the default');
});

test('plazas in English: English but the plaza names, which stay Thai like the rest of the page', () => {
  const set = plazaDocs(monthly.motorway);
  const names = new Set(set.plazas.flatMap(p => p.name.split(/[\s()]+/)).filter(Boolean));
  const html = text(plazaHtml(set, {plaza: '7:บางบ่อ', lang: 'en'}));
  assert.deepEqual(thaiWords(html).filter(w => !names.has(w)), []);
  assert.ok(html.includes(covidNote('en')));
  assert.ok(html.includes('Intercity Motorway Division'));
  assert.equal(sourceName('กรมทางหลวง · กองทางหลวงพิเศษระหว่างเมือง', 'en'), 'Department of Highways · Intercity Motorway Division');
});

test('lengths: one document per category and agency for the country, read year by year, never one total', () => {
  const set = lengthDocs(road.measures, road.meta.measures);
  assert.equal(set.cats.length, 7);
  assert.equal(road.measures.length, 63);
  for (const c of set.cats) {
    assert.ok(validTrend(c.doc), c.key);
    assert.deepEqual(Object.keys(c.doc.areas), ['TH']);
    assert.equal(c.doc.direction.rule, 'yearly-first-last');
    assert.equal(c.doc.measure.unit, 'กม.');
  }
  const drr = set.cats.find(c => c.category === 'ทางหลวงชนบท');
  const d = direction(drr.doc, 'TH', {chip: 'all'});
  assert.deepEqual([d.base.start, d.base.value, d.latest.end, d.latest.value], ['2017', 47960.831, '2025', 52348.599]);
  assert.equal(set.first, set.cats.find(c => c.category === 'ทางหลวงท้องถิ่น' && c.agency === 'กรมการส่งเสริมการปกครองท้องถิ่น').key, 'the longest category of the latest year');
  const html = text(lengthHtml(set, {cat: drr.key}));
  assert.ok(html.includes('ไม่รวมเป็นยอดเดียว'));
  assert.ok(html.includes('ไม่บวกกับความยาวของแนวเส้นบนแผนที่'));
  assert.equal((lengthHtml(set, {cat: drr.key}).match(/class="trend"/g) || []).length, 1);
  const en = text(lengthHtml(set, {cat: drr.key, lang: 'en'}));
  assert.deepEqual(thaiWords(en), [], 'the length reading in English');
});

test('new vehicles: the province in view against the country from the shared file, the country alone otherwise', () => {
  assert.equal(VEHICLES_FILE, '../administrativearea/data/trend/vehicles-new.json', 'read beside the page, never from production');
  const months = n => Array.from({length: n}, (_, i) => `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`);
  const series = base => months(24).map((m, i) => [m, base + i, 'measured']);
  const doc = {
    schema: 'citymeter-trend/1',
    measure: {id: 'vehicles-new', th: 'รถจดทะเบียนใหม่ รย.1–3', en: 'New vehicle registrations, types 1–3', unit: 'คัน', unitEn: 'vehicles', denominator: null, kind: 'S1', additive: true},
    source: {name: 'กรมการขนส่งทางบก ผ่าน thai-auto-data (ชีตวิจัย Administrative area แท็บ 16_PROVINCE_MONTHLY)', retrievedAt: '2026-12-12T11:48:25+07:00', sha256: 'a'.repeat(64)},
    time: {mode: 'MONTH', grain: 'month', start: '2024-01', end: '2025-12', preliminaryFrom: null, calendar: 'gregorian'},
    boundary: {level: 'province', version: 'CityMETER production base · 77 จังหวัด'},
    segments: [{id: 'ry1-3', from: '2024-01', to: '2025-12', definition: 'รถจดทะเบียนใหม่ประเภท รย.1 รย.2 และ รย.3 รวมกัน ตามจังหวัดที่จดทะเบียน'}],
    areas: {TH: series(60000), SPK: series(3000)}, parents: {SPK: 'TH'},
    display: {chart: 'bars', transform: 'none', question: 'รถใหม่ที่จดทะเบียนในจังหวัดนี้แต่ละเดือนมากหรือน้อยกว่าปีก่อน', questionEn: 'Are more new vehicles registered here each month than the year before', table: true},
    direction: {rule: 'monthly-12v12', flatPct: 2, minMeasured: 22, consistency: [80, 60]},
  };
  const nameOf = (at, lang) => ({TH: lang === 'en' ? 'Thailand' : 'ประเทศไทย', SPK: lang === 'en' ? 'Samut Prakan' : 'สมุทรปราการ'}[at]);
  const spk = text(vehiclesHtml(doc, {province: 'SPK', nameOf}));
  assert.ok(spk.includes('สมุทรปราการ · รถจดทะเบียนใหม่ รย.1–3'));
  assert.ok(spk.includes('ประเทศไทยช่วงเดียวกัน'), 'against the country over the same months');
  assert.ok(spk.includes('นับตามจังหวัดที่จดทะเบียน ไม่ใช่ที่ใช้รถ'));
  assert.ok(!spk.includes('16_PROVINCE_MONTHLY'), 'a research sheet tab is method, not a source line');
  assert.ok(text(vehiclesHtml(doc, {province: '', nameOf})).includes('ประเทศไทย · รถจดทะเบียนใหม่'), 'the country view: the country');
  assert.ok(text(vehiclesHtml(doc, {province: 'XYZ', nameOf})).includes('ประเทศไทย · รถจดทะเบียนใหม่'), 'a province the file lacks: the country');
  assert.equal(vehiclesHtml({...doc, schema: 'other'}, {province: 'SPK'}), '', 'not a trend file: no section');
  const en = text(vehiclesHtml(doc, {province: 'SPK', nameOf, lang: 'en'}));
  assert.deepEqual(thaiWords(en), [], 'the new-vehicle reading in English');
  assert.ok(en.includes('Department of Land Transport, through thai-auto-data'));
});

test('the motorway cells and the overview heading read in English on the English page (vehicle passages)', () => {
  registerDictionary(SHELL_EN);
  registerDictionary(ROAD_EN);
  assert.equal(translate('วันละ 21,000 คัน-ครั้ง'), '21,000 vehicle passages a day');
  assert.equal(translate('ทั้งเดือน 640,000 คัน-ครั้ง'), '640,000 vehicle passages in the whole month');
  assert.equal(translate('วันละ 3 คัน'), '3 vehicles a day', 'Pattaya\'s intersections still count vehicles');
  assert.equal(translate('บริบทพื้นที่: รถจดทะเบียนใหม่'), 'Area context: new vehicle registrations');
  assert.equal(translate('ทั้งประเทศ · รย.1–3 · คันต่อเดือน'), 'Whole country · types 1–3 · vehicles a month');
});
