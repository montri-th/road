// The filled-in traffic layer (0.8.0): data/estimates.json (scripts/build-estimates.py) and js/estimates.js.
// What must always hold: a filled-in value is never an observed count of the series year, a carried count states its
// year, an estimate is a level and a range (never one number), what is on by default follows the file's own gates,
// and the experimental layer stays off. The snapshot numbers of this build live here, not in the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeSections } from '../js/model.js';
import { FAMILIES } from '../js/scales.js';
import { ESTIMATES_SCHEMA, LEVEL_FILLS, decodeEstimates, estimateCard, estimateCounts, estimateLegend, estimateTag, levelLabel, levelTick, osmLevelNote, publishedRow } from '../js/estimates.js';
import { registerDictionary, translate, SHELL_EN } from '../js/shell/i18n.js';
import ROAD_EN from '../js/lang-en.js';

const text = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const json = name => JSON.parse(text(name));
const sha256 = name => createHash('sha256').update(readFileSync(new URL(`../${name}`, import.meta.url))).digest('hex');
const raw = json('data/estimates.json');
const road = json('data/road.json');
const sections = decodeSections(road.sections);
const byId = new Map(sections.map(s => [s.id, s]));
const est = decodeEstimates(raw, {roadBuilt: road.meta.built});
const meta = raw.meta;
const F = Object.fromEntries(raw.sections.fields.map((f, i) => [f, i]));
const rows = raw.sections.rows;
const levelOf = v => (v < 1000 ? 0 : v < 3000 ? 1 : v < 10000 ? 2 : v < 30000 ? 3 : 4);
const kindOf = id => (id.startsWith('ROADOBS:DOH:') ? 'doh' : id.startsWith('ROADOBS:DRR:') ? 'drr' : '');
const FORBIDDEN = /docs\.google\.com|drive\.google\.com|googleusercontent|script\.google\.com|\/home\/|\/Users\/|\/mnt\/|chatgpt-projects|file:\/\//i;

test('the file belongs to the data beside it and carries no private link', () => {
  assert.equal(meta.schema, ESTIMATES_SCHEMA);
  assert.equal(meta.roadBuilt, road.meta.built);
  for (const i of meta.inputs.filter(x => x.published !== false && !x.file.startsWith('scripts/'))) assert.equal(i.sha256, sha256(`data/${i.file}`), i.file);
  assert.equal(meta.inputs.find(x => x.file === 'scripts/drr-earlier-tables.json').sha256, sha256('scripts/drr-earlier-tables.json'));
  assert.ok(meta.inputs.find(x => x.file === 'doh_aadt_2560_2567.csv' && x.published === false && /^[0-9a-f]{64}$/.test(x.sha256)), 'the DOH history file is named with its hash and is not published');
  assert.ok(meta.checks.length >= 8 && meta.checks.every(c => c.ok), 'every check of the build passed');
  for (const f of ['data/estimates.json', 'scripts/drr-earlier-tables.json', 'js/estimates.js']) assert.ok(!FORBIDDEN.test(text(f)), f);
});

test('every DOH and DRR line with no count has one row, and no line with a count has any', () => {
  const drawn = new Set(['doh', 'drr'].flatMap(k => json(`data/lines-${k}.json`).rows.map(r => sections[r[0]].id)));
  const gaps = sections.filter(s => (s.kind === 'doh' || s.kind === 'drr') && drawn.has(s.id) && !s.aadt.length);
  assert.equal(rows.length, gaps.length);
  assert.equal(new Set(rows.map(r => r[F.id])).size, rows.length, 'one row per line');
  for (const r of rows) {
    const s = byId.get(r[F.id]);
    assert.ok(s && kindOf(s.id) === s.kind, r[F.id]);
    assert.equal(s.aadt.length, 0, `${s.id} has a count of its own`);
  }
});

test('tier 2 is a count of an earlier year with its year; tier 3 is a level and a range, never one number; tier 0 says why', () => {
  for (const r of rows) {
    const [tier, level, value, year] = [r[F.tier], r[F.level], r[F.value], r[F.year]];
    assert.ok([0, 2, 3].includes(tier));
    if (tier === 2) {
      assert.equal(kindOf(r[F.id]), 'doh', 'only the DOH has earlier tables that passed the gate');
      assert.ok(Number.isInteger(value) && value > 0 && Number.isInteger(year) && year >= 2560 && year < meta.series.doh);
      assert.equal(r[F.basis], 'year');
      assert.equal(level, levelOf(value));
      assert.ok(r[F.kmPoint], 'the survey point is named');
      assert.equal(meta.gates.tier2.year[String(year)].pass, true, `the ${year} table passed the gate`);
    } else if (tier === 3) {
      assert.equal(value, null, 'an estimate is never one number');
      assert.equal(year, null);
      assert.ok(Number.isInteger(level) && level >= 0 && level <= 4);
      assert.ok(Number.isFinite(r[F.low]) && Number.isFinite(r[F.high]) && r[F.low] <= r[F.high] && r[F.low] >= 0);
      assert.ok(Number.isInteger(r[F.mcLevel]) && r[F.mcLow] <= r[F.mcHigh]);
      assert.ok(meta.around[r[F.around]], 'what the estimate leans on is named');
      assert.ok(meta.groups.vehicles[r[F.group]] && meta.groups.motorcycles[r[F.mcGroup]], 'the group its test is read from exists');
    } else {
      assert.equal(level, null);
      assert.equal(r[F.low], null);
      assert.ok(['opening', 'tollway', 'bridge'].includes(r[F.basis]) && /[ก-๙]/.test(meta.basis[r[F.basis]]));
    }
  }
  // An estimate's level is the band its range passes through.
  for (const r of rows.filter(x => x[F.tier] === 3)) assert.ok(levelOf(r[F.low]) <= r[F.level] && r[F.level] <= levelOf(r[F.high]), r[F.id]);
});

test('context a tier-3 row may carry: the other piece of its control section (DOH), what the DRR once published', () => {
  const extract = json('scripts/drr-earlier-tables.json');
  const published = new Map(extract.rows.map(r => [r[0], r]));
  for (const r of rows) {
    if (r[F.nearValue] != null) {
      assert.equal(r[F.tier], 3);
      const other = byId.get(r[F.nearId]);
      assert.ok(other && other.aadt.some(a => a.series === 'doh' && a.v === r[F.nearValue]), 'the count shown is the other piece’s own 2568 count');
      assert.equal(other.routeCode, byId.get(r[F.id]).routeCode);
    }
    if (r[F.prevYear] != null) {
      const p = published.get(byId.get(r[F.id]).routeCode);
      assert.ok(p && p[1] === r[F.prevYear] && p[2] === r[F.prevValue] && p[1] >= meta.drrEarlier.minYear, r[F.id]);
      assert.equal(r[F.tier], 3, 'what the DRR once published is context, never a count');
    }
  }
  assert.equal(extract.rows.length, 88);
  assert.equal(meta.drrEarlier.minYear, 2561);
  assert.equal(extract.tables.length, 6);
  assert.ok(extract.tables.every(t => /^[0-9a-f]{64}$/.test(t.sha256) && t.bytes > 0));
});

test('what is on by default follows the gates, and the experimental layer is off', () => {
  assert.equal(meta.publish.tier4, false);
  assert.equal(meta.gates.tier4.pass, false);
  assert.equal(meta.gates.tier4.countedRoadsOfItsOwnGroup, 0);
  for (const target of ['vehicles', 'motorcycles']) {
    for (const kind of ['doh', 'drr']) {
      const w = meta.tests.tier3[target].forTheLinesWithNoCount[kind];
      const g = meta.gates[`tier3.${target}.${kind}`];
      const pass = w.model.medianAbsErrorPct < w.classMedian.medianAbsErrorPct && w.model.sameLevelPct > w.classMedian.sameLevelPct
        && w.within1LevelUnrounded >= 95 && w.rangeHoldsPct >= 77 && w.rangeHoldsPct <= 83;
      assert.equal(g.pass, pass, `${target} ${kind}`);
      assert.equal(meta.publish.tier3[target][kind], pass);
      assert.equal(Object.values(w.mix).reduce((n, x) => n + x.lines, 0), w.lines);
    }
  }
  // A carried count stays a number only where it beat the model on lines that do have a count.
  const bar = meta.gates.tier2.modelToBeat;
  for (const t of [meta.gates.tier2.section, ...Object.values(meta.gates.tier2.year)]) {
    assert.equal(t.pass, t.n >= 30 && t.within1LevelPct >= 95 && t.within2xPct > bar.within2xPct && t.sameLevelPct > bar.sameLevelPct);
  }
  assert.equal(meta.gates.tier2.section.pass, false, 'the count of another piece of the control section did not beat the model: it is context only');
  assert.ok(!rows.some(r => r[F.basis] === 'section'));
});

test('this build in numbers (2026-12-25)', () => {
  assert.deepEqual(meta.counts, {doh: {tier3: 854, observed: 2172, none: 34, tier2: 13}, drr: {observed: 3279, tier3: 398, none: 23}});
  assert.deepEqual(estimateCounts(est), {carried: 13, estimated: 1252, held: 57});
  assert.equal(meta.tier2Candidates.section, 111);
  assert.equal(rows.filter(r => r[F.nearValue] != null).length, 111);
  assert.equal(rows.filter(r => r[F.prevYear] != null).length, 80);
  assert.deepEqual(rows.reduce((m, r) => { if (r[F.tier] === 0) m[r[F.basis]] = (m[r[F.basis]] || 0) + 1; return m; }, {}), {opening: 33, tollway: 1, bridge: 23});
  assert.deepEqual(meta.openingRoutes, ['DOH:0006', 'DOH:0081']);
});

test('the OSM context levels match data/lines-osm.json row for row', () => {
  const osm = json('data/lines-osm.json');
  assert.equal(raw.osm.rows, osm.rows.length);
  assert.equal(raw.osm.levels.length, osm.rows.length);
  assert.match(raw.osm.levels, /^[0-4]+$/);
  assert.equal(est.osm, raw.osm.levels);
  assert.equal(meta.tests.tier4.roads.ways, osm.rows.length);
  assert.deepEqual(Object.values(meta.tests.tier4.roads.byClassAndLevel).flat().reduce((a, b) => a + b, 0), osm.rows.length);
});

test('decodeEstimates refuses a file of another shape or another build', () => {
  assert.throws(() => decodeEstimates({meta: {schema: 'x'}}));
  assert.throws(() => decodeEstimates(raw, {roadBuilt: '1999-01-01'}));
  assert.throws(() => decodeEstimates({...raw, sections: {fields: ['x'], rows: []}}));
  // A row that does not read as the schema says is dropped, never shown.
  const bad = structuredClone(raw);
  bad.sections.rows = [[...rows.find(r => r[F.tier] === 3)], [...rows.find(r => r[F.tier] === 2)]];
  bad.sections.rows[0][F.value] = 12345;   // an estimate with a single number
  bad.sections.rows[1][F.year] = null;      // a carried count with no year
  assert.equal(decodeEstimates(bad).byId.size, 0);
  bad.osm.levels = 'abc';
  assert.equal(decodeEstimates(bad).osm, '');
});

test('levels: the five class colours of the LDS activity scale and the file’s own bands', () => {
  assert.deepEqual([...LEVEL_FILLS], [0, 10, 20, 30, 40].map(i => FAMILIES.activity.lut[i]));
  assert.deepEqual([0, 1, 2, 3, 4].map(l => levelLabel(meta, l)), ['น้อยกว่า 1,000', '1,000–2,999', '3,000–9,999', '10,000–29,999', '30,000 ขึ้นไป']);
  assert.deepEqual([0, 1, 2, 3, 4].map(l => levelTick(meta, l)), ['<1,000', '1,000+', '3,000+', '10,000+', '30,000+']);
  assert.equal(levelLabel(meta, 9), '');
});

test('the cards say what a value is: a count of another year, an estimate with its range, or why there is none', () => {
  const pick = (tier, f = () => true) => [...est.byId.values()].find(r => r.tier === tier && f(r));
  const carried = estimateCard(est, pick(2), 'doh');
  assert.match(carried, /ยอดนับปี 25\d\d \(ไม่ใช่ปี 2568\)/);
  assert.match(carried, /จุดสำรวจ กม\. /);
  assert.match(carried, /ไม่อยู่ในอันดับ แท่ง และกราฟ/);
  const estimated = estimateCard(est, pick(3, r => r.nearValue != null), 'doh');
  assert.match(estimated, /ประมาณการ ไม่ใช่ยอดนับ/);
  assert.match(estimated, /ช่วงที่เป็นไปได้ 80%: [\d,]+–[\d,]+ คัน\/วัน/);
  assert.match(estimated, /อีกช่วงของตอนควบคุมเดียวกันนับได้ [\d,]+ คัน\/วัน ในปี 2568/);
  assert.match(estimated, /ทดสอบโดยซ่อนยอดจริงของ [\d,]+ เส้นลักษณะเดียวกัน/);
  assert.match(estimated, /ชุดข้อมูล: .* · แหล่ง: .* · คำนวณ .* · ขอบเขต: /, 'dataset · source · date · boundary');
  const drr = estimateCard(est, pick(3, r => r.prevValue != null), 'drr');
  assert.match(drr, /ทช\. เคยเผยแพร่ [\d,]+ คัน\/วัน รวมจักรยานยนต์ ในตารางปีงบ 25\d\d และไม่มีในตารางปีงบ 2570/);
  const held = estimateCard(est, pick(0), 'doh');
  assert.match(held, /ยังไม่ประมาณ/);
  assert.ok(!/volume-number/.test(held), 'a line held back shows no number');
  assert.equal(estimateCard(est, null, 'doh'), '');
  assert.equal(estimateCard(null, pick(3), 'doh'), '');
});

test('a tier whose gate fails is not shown: the page follows meta.publish, not its own opinion', () => {
  const closed = decodeEstimates(structuredClone(raw));
  closed.meta.publish.tier3.vehicles.drr = false;
  closed.meta.publish.tier2 = false;
  const row = kind => [...closed.byId.values()].find(r => r.tier === 3 && kindOf(r.id) === kind);
  assert.equal(publishedRow(closed, row('drr'), 'drr'), false);
  assert.equal(estimateCard(closed, row('drr'), 'drr'), '');
  assert.equal(estimateTag(closed, row('drr'), 'drr'), '');
  assert.equal(publishedRow(closed, row('doh'), 'doh'), true);
  const carried = [...closed.byId.values()].find(r => r.tier === 2);
  assert.equal(estimateCard(closed, carried, 'doh'), '');
  assert.deepEqual(estimateCounts(closed), {carried: 0, estimated: 854, held: 57});
  // Motorcycles have a gate of their own.
  closed.meta.publish.tier3.motorcycles.doh = false;
  assert.ok(!/จักรยานยนต์และสามล้อเครื่อง/.test(estimateCard(closed, row('doh'), 'doh')));
});

test('every word of the layer has English (the draft dictionary), numbers and names untouched', () => {
  registerDictionary(SHELL_EN);
  registerDictionary(ROAD_EN);
  const pieces = html => [...html.replace(/<[^>]+>/g, '\n').split('\n'), ...[...html.matchAll(/(?:aria-label|title)="([^"]*)"/g)].map(m => m[1])]
    .map(s => s.replace(/&lt;/g, '<').replace(/&amp;/g, '&').trim()).filter(s => /[ก-๙]/.test(s));
  const seen = new Set();
  const all = [...est.byId.values()];
  for (const r of all) for (const p of [...pieces(estimateCard(est, r, kindOf(r.id))), ...pieces(estimateTag(est, r, kindOf(r.id)))]) seen.add(p);
  for (const p of [...pieces(estimateLegend(est, {osm: true})), ...[0, 1, 2, 3, 4].map(l => osmLevelNote(est, l)),
    'ค่าที่เติมของเส้นที่ไม่มียอดนับ', 'เส้นประ · ทล. และ ทช. ยอดนับปีก่อนหน้า 13 เส้น ประมาณการ 1,252 เส้น · ไม่ใช่ยอดนับ ไม่อยู่ในอันดับ',
    'ระดับที่คาดของถนนใน OSM (ทดลอง)', 'ถนนระดับ C1–C5 ที่ยังไม่ทราบผู้ดูแล · ยังไม่มีจุดนับของถนนกลุ่มนี้ให้ทดสอบ · ปิดอยู่ตั้งต้น',
    'แสดงค่าที่เติม', 'ซ่อนค่าที่เติม', 'แสดงระดับที่คาดของถนนใน OSM (ทดลอง)', 'ซ่อนระดับที่คาดของถนนใน OSM',
    'ปริมาณจราจรครบแค่ไหน', 'ตอนควบคุม ทล. 3,073 บนแผนที่', 'สาย ทช. 3,700 บนแผนที่', 'มียอดนับปี 2568', 'มียอดนับปีงบ 2570', 'ใช้ยอดนับปีก่อนหน้า',
    'ประมาณการ เป็นระดับและช่วง', 'ยังไม่มีค่า', 'เส้นประบนแผนที่คือค่าที่เติม ไม่ใช่ยอดนับของปีล่าสุด และไม่อยู่ในอันดับ · กดที่เส้นเพื่อดูช่วงและผลทดสอบ',
    'เส้นที่ไม่มียอดนับ', 'ค่าที่เติมของเส้นที่ไม่มียอดนับ', 'เส้นที่ไม่มียอดนับไม่แสดงยอดปีก่อนหน้าหรือค่าประมาณ ยอดนับของหน่วยงานยังครบ']) seen.add(p);
  const missing = [...seen].filter(p => translate(p) == null);
  assert.deepEqual(missing, []);
  // A translation that still holds Thai is a pattern that swallowed the rest of a sentence (0.8.0: the survey point
  // of a carried count read “survey point km 37+992 · ยอดล่าสุด…” while the missing list stayed empty).
  // A DRR route code keeps its Thai letters (“code ส.”), as everywhere on the page.
  const halfThai = [...seen].map(p => [p, translate(p)]).filter(([, en]) => /[ก-๙]/.test(en.replace(/\(code [ก-๙]{1,3}\.\)/g, ''))).map(([p, en]) => `${p} → ${en}`);
  assert.deepEqual(halfThai, []);
  assert.equal(translate('ช่วงที่เป็นไปได้ 80%: 1,200–7,400 คัน/วัน'), 'likely range (80%): 1,200–7,400 vehicles/day');
  assert.equal(translate('ปริมาณจราจร · กรมทางหลวง ยอดนับปี 2567 (ไม่ใช่ปี 2568)'), 'Traffic volume · Department of Highways count of 2024 (not 2025)');
  assert.equal(translate('ทช. เคยเผยแพร่ 2,244 คัน/วัน รวมจักรยานยนต์ ในตารางปีงบ 2568 และไม่มีในตารางปีงบ 2570'), 'the DRR once published 2,244 vehicles/day, motorcycles included, in its FY2025 table; its FY2027 table has none');
  assert.equal(translate('คำนวณ 25 ธ.ค. 2569'), 'computed 25 Dec 2026');
  // The help step of index.html is one text: it has its English whole.
  const help = /<li><strong>เส้นที่ไม่มียอดนับ<\/strong><p>([^<]+)<\/p><\/li>/.exec(text('index.html'));
  assert.ok(help && translate(help[1]) != null);
});

test('the page keeps a filled-in value apart from the counts', () => {
  const app = text('js/app.js');
  const layers = text('js/map-layers.js');
  // Loaded after the first screen, like the vehicle classes, and said on the page when it fails.
  assert.ok(!/const resources = \[[^\]]*estimates/.test(app), 'not part of the first screen');
  assert.match(app, /state\.estimatesPromise = loadEstimates\(\)/);
  assert.match(app, /'data\/estimates\.json': \['ค่าที่เติมของเส้นที่ไม่มียอดนับ'/);
  // Only a line with no count takes a level, and it never becomes a traffic value of a series (vd, vr, ve).
  const apply = /function applyEstimates\(\) \{[\s\S]*?\n\}/.exec(app)[0];
  assert.match(apply, /!s\.aadt\.some\(a => a\.series === s\.kind\)/);
  assert.ok(!/properties\.(vd|vr|ve|fd|fr|fe)\b/.test(apply));
  // Dashed, the agency of the series on screen only, off until switched on for the experimental layer.
  assert.match(layers, /id: ROAD_LAYERS\.estimate, [^\n]*\n[^\n]*\n[^\n]*'line-dasharray'/);
  assert.match(layers, /\['has', 'el'\], \['==', \['get', 'k'\], series\]/);
  assert.match(layers, /id: OSM_ESTIMATE_LAYER[\s\S]{0,400}visibility: shown && estimated \? 'visible' : 'none'/);
  assert.match(app, /state\.osmEstimatesOn = listed\.includes\('est4'\)/, 'the experimental layer is on only when the address asks');
  assert.match(app, /estimates: null, estimatesOn: true, osmEstimatesOn: false/);
  assert.match(text('index.html'), /id="legend-estimates" hidden/);
  // No colour of the layer in the style sheet: the class colours come from js/scales.js.
  for (const c of LEVEL_FILLS) assert.ok(!text('styles.css').toUpperCase().includes(c), c);
});
