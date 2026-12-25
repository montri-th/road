// Bangkok's own counts on its roads (0.9.0, data/bma-traffic.json, js/bma-counts.js): the survey days of สจส. read on the
// lines of the BMA map and on the DRR's river bridges, the levels of the main roads without one, ten years at the same
// places, and the tunnels and flyovers a junction's count leaves out. A series of its own: nothing here is a daily volume.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { placeLabels } from '../js/pins.js';
import { decodeBmaTraffic, placeStretches, isRecord, bmaSeriesMeta, bmaClassInfo, bmaCountCard, bmaFilledCard, bmaCoverage, bmaChangeBlock, changeGroups, tenYearChart, tenYearPlace, tenYearReadout, gradeBlock, SCALE_FLOOR } from '../js/bma-counts.js';
import { FAMILIES } from '../js/scales.js';
import { LEVEL_FILLS } from '../js/estimates.js';
import { renderOverview, renderRoute, renderSection } from '../js/panel.js';
import { computeInsight } from '../js/profile-model.js';
import { decodeSections, buildRoutes, summarize } from '../js/model.js';
import { decodePolyline } from '../js/polyline.js';
import { buildRouteProfile, buildSectionDetail } from '../js/profile-model.js';
import { registerDictionary, registerNames, keepThai, translate, SHELL_EN } from '../js/shell/i18n.js';
import ROAD_EN from '../js/lang-en.js';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const json = path => JSON.parse(read(path));
const raw = json('../data/bma-traffic.json'), set = json('../data/bma-intersections.json'), road = json('../data/road.json'), book = json('../scripts/bma-statbook.json');
const table = t => t.rows.map(r => Object.fromEntries(t.fields.map((f, i) => [f, r[i]])));
const surveys = new Map(set.rows.map(r => [r.id, r]));
const counted = table(raw.counted), filled = table(raw.filled), ten = table(raw.tenYear);
const volume = a => a.counts.flat().reduce((s, v) => s + v, 0);
const WORKS = 'สำนักการโยธา';
const bma = decodeBmaTraffic(raw, {roadBuilt: road.meta.built});
// The page's lines as js/app.js indexData makes them: the records, then the stretches no record speaks of (0.9.7).
const list = decodeSections(road.sections), records = list.length, extra = placeStretches(list, bma);
list.push(...extra);
const sections = new Map(list.map(s => [s.id, s])), rows = new Map(json('../data/lines-bma.json').rows);
const KX = 111320 * Math.cos(13.75 * Math.PI / 180), KY = 110574;
/** What the page draws for a line of the BMA map, in metres: the pieces of its own stretch. */
const drawn = s => { const own = rows.get(s.stretchOf ? sections.get(s.stretchOf).index : s.index); return (s.pieces ? s.pieces.map(k => own[k]) : own).map(p => decodePolyline(p).map(([x, y]) => [x * KX, y * KY])).filter(p => p.length > 1); };
const toSegment = ([x, y], [a, b], [c, d]) => { const dx = c - a, dy = d - b, t = Math.max(0, Math.min(1, dx || dy ? ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy) : 0)); return Math.hypot(x - a - t * dx, y - b - t * dy); };
const toLine = (q, parts) => Math.min(...parts.flatMap(p => p.slice(1).map((v, i) => toSegment(q, p[i], v))));
const gapOf = (a, b) => Math.min(...a.map(q => toLine(q, [b])), ...b.map(q => toLine(q, [a])));     // pieces of a road do not cross between their points
const metres = parts => parts.reduce((n, p) => n + p.slice(1).reduce((m, v, i) => m + Math.hypot(v[0] - p[i][0], v[1] - p[i][1]), 0), 0);

test('the file: its schema, its sources by address and SHA-256, the owner’s basis, every check of the build passed', () => {
  const m = raw.meta;
  assert.equal(m.schema, 'citymeter-road-bma-traffic/1');
  assert.equal(m.roadBuilt, road.meta.built, 'built for this road.json');
  assert.deepEqual([m.series.id, m.series.unit, m.series.unitEn, m.series.year], ['bma', 'คัน/12 ชม.', 'vehicles/12 h', '2564–69']);
  assert.match(m.series.scope, /ไม่นับจักรยานยนต์ · สำรวจวันเดียว/);
  for (const s of [...m.books, m.bridgeSource]) { assert.match(s.url, /^https:\/\/traffic\.bangkok\.go\.th\//); assert.match(s.sha256, /^[0-9a-f]{64}$/); }
  assert.deepEqual(m.books.map(b => [b.year, b.sha256]), book.books.map(b => [b.year, b.sha256]));
  assert.deepEqual([m.reuse.decision, m.reuse.evidence], ['D-06', 'Owner-stated']);
  assert.ok(m.checks.length >= 10 && m.checks.every(c => c.ok === true));
  assert.ok(!/drive\.google|docs\.google|\/home\/|\/Users\//.test(JSON.stringify(raw)), 'no Drive link or local path');
  assert.throws(() => decodeBmaTraffic({meta: {...m, schema: 'x'}}), /unknown schema/);
  assert.throws(() => decodeBmaTraffic(raw, {roadBuilt: '1999-01-01'}), /another road\.json/);
});

test('a count on a line is one survey of the monthly files: its day, its roads of that name, its six classes', () => {
  assert.equal(counted.length, 767, 'snapshot');
  for (const c of counted) {
    const s = sections.get(c.id), survey = surveys.get(c.survey);
    assert.equal(s?.kind, 'bma', `${c.id}: a line of the BMA map`);
    assert.ok(survey && survey.date === c.date, `${c.id}: the day of ${c.survey}`);
    const legs = survey.approaches.filter(a => a.lines?.includes(c.id));
    assert.ok(legs.length >= 1, `${c.id}: the survey says which road is read on it`);
    assert.equal(legs.reduce((n, a) => n + volume(a), 0), c.v, `${c.id}: the table's own number`);
    assert.equal(c.cells.length, 6);
    assert.equal(c.cells.reduce((a, b) => a + b, 0), c.v);
    assert.ok(c.v > 0);
    const h = c.history.find(x => x[0] === c.survey);
    assert.deepEqual(h, [c.survey, c.date, c.v, c.end], `${c.id}: the shown survey stands in the list of all`);
    assert.deepEqual(c.history.map(x => x[1]), [...c.history.map(x => x[1])].sort().reverse(), 'latest first');
    if (c.end) assert.ok(c.history.every(x => x[3] === 1), `${c.id}: a count at the end of the road only where no other exists`);
  }
});

test('a street that runs one way out of the junction has no count (0.9.9): the survey keeps its number, the card says why', () => {
  const review = json('../scripts/bma-counts-review.json'), notes = table(raw.notes), of = id => counted.find(c => c.id === id);
  assert.deepEqual(notes.map(n => n.id).sort(), [...review.away, ...review.frontage].map(x => x.line).sort(), 'a remark on each, on no other line');
  assert.equal(review.away.length, 1, 'snapshot');
  for (const x of review.away) {
    assert.ok(!bma.byLine.has(x.line) && !bma.byId.has(x.line), `${x.line}: no count and no estimate`);
    const legs = surveys.get(x.survey).approaches.filter(a => a.name === x.road);
    assert.deepEqual(legs.map(a => [volume(a), a.lines]), [[x.entering, undefined]], 'the number stays in the survey, tied to no line');
    const card = bmaFilledCard(bma, sections.get(x.line));
    assert.match(card, /เดินรถทางเดียวออกจากแยก/); assert.ok(card.includes(`data-action="select-junction" data-id="${x.survey}"`), 'and opens that survey');
    assert.doesNotMatch(card, /volume-number/, 'a reason, not a number');
  }
  for (const x of [...review.kept, ...review.quiet]) assert.deepEqual([of(x.line)?.survey, of(x.line)?.v, of(x.line)?.end], [x.survey, x.entering, 1], `${x.line}: the count that was read is the one shown, as a lower bound`);
  for (const x of review.frontage) { assert.deepEqual([of(x.line)?.survey, of(x.line)?.v], [x.survey, x.counted]); assert.match(bmaCountCard(bma, x.line), /จุดสำรวจอยู่บนทางขนาน/); }
  const read = new Set([...review.kept, ...review.quiet].map(x => x.line));
  for (const c of counted) { const s = sections.get(c.id); if (c.end && c.v < 1000 && s.unit !== WORKS && s.name.startsWith('ถนน')) assert.ok(read.has(c.id), `${c.id} ${s.name}: read by hand before it is shown`); }
  assert.doesNotMatch(bmaCountCard(bma, counted.find(c => c.end && !notes.some(n => n.id === c.id)).id), /ทางขนาน|ทางเดียว/, 'no remark where none is due');
});

test('the survey a line shows: the latest of each place, of those the middle one by size', () => {
  const place = id => surveys.get(id).place || id;
  let several = 0;
  for (const c of counted) {
    const last = new Map();
    for (const h of [...c.history].reverse()) if (h[3] === c.end) last.set(place(h[0]), h);
    const list = [...last.values()].sort((a, b) => a[2] - b[2]);
    assert.equal(list.length, c.spots, `${c.id}: places`);
    if (list.length > 1) several += 1;
    const mids = list.length % 2 ? [list[(list.length - 1) / 2]] : [list[list.length / 2 - 1], list[list.length / 2]];
    assert.ok(mids.some(h => h[2] === c.v), `${c.id}: ${c.v} is a middle one of ${list.map(h => h[2])}`);
    assert.equal(c.place, place(c.survey));
  }
  assert.ok(several > 250);
  const latest = new Map();
  for (const c of counted) for (const h of c.history) if (!h[3]) { const k = `${c.id}|${place(h[0])}`; if (!latest.has(k) || latest.get(k)[1] < h[1]) latest.set(k, h); }
  assert.equal(Math.max(...[...latest.values()].map(h => h[2])), bma.rows[0].v, 'the first finding’s sentence is true: no place’s latest count is higher');
  const t = raw.meta.tests.shown;
  assert.ok(t.shown['within1.5xPct'] > t.latest['within1.5xPct'] && t.latest.chance < 0.05, 'the rule comes closer to the next survey than the latest one does');
  assert.ok(t.middleOfAll.onlyShown >= t.middleOfAll.onlyThis || t.middleOfAll.chance >= 0.05, 'and as close as the middle one of all, no more than chance apart');
});

test('a roundabout printed as an inbound and an outbound table goes on no line: a vehicle driving through stands in both', () => {
  const half = set.rows.filter(r => /\((ขาเข้า|ขาออก)\)$/.test(r.name));
  assert.ok(half.length >= 6);
  for (const r of half) assert.ok(r.approaches.every(a => !a.lines), `${r.id} ${r.name}`);
  for (const r of set.rows.filter(x => x.name === 'อนุสาวรีย์ประชาธิปไตย')) assert.ok(r.approaches.every(a => !a.lines), `${r.id}: nor its other surveys`);
});

test('the gates: main roads pass and are estimated; lanes of the district offices do not and are not', () => {
  const {gates, publish, groups, tests} = raw.meta;
  assert.deepEqual(publish, {works: true, district: false});
  for (const k of ['works', 'district']) {
    const g = gates[k], pass = g.beatsClassMedian && g.within1LevelPct >= 95 && g.rangeHoldsPct >= 77 && g.rangeHoldsPct <= 83 && g.smallestGroup >= 30;
    assert.equal(g.pass, pass, `${k}: the verdict follows the numbers`);
  }
  assert.ok(gates.district.within1LevelPct < 95, 'snapshot: why the lanes have no estimate');
  assert.ok(tests.works.model.medianAbsErrorPct < tests.works.classMedian.medianAbsErrorPct);
  for (const f of filled) {
    const s = sections.get(f.id);
    assert.equal(s?.unit, WORKS, `${f.id}: only main city roads`);
    assert.ok(!bma.byLine.has(f.id), `${f.id}: never where a count stands`);
    if (f.tier === 3) {
      assert.ok(f.low <= f.high && f.level >= 0 && f.level < 5);
      assert.ok(groups[f.group]?.key.startsWith('bma|works|') && groups[f.group].lines >= 30, `${f.id}: a tested group`);
      assert.ok(raw.meta.around[f.around]);
    } else {
      assert.equal(f.tier, 0); assert.equal(f.level, null); assert.ok(raw.meta.basis[f.basis], `${f.id}: a reason`);
    }
  }
  const c = raw.meta.counts.works;
  assert.equal(c.counted + c.estimated + c.none, c.lines);
  const main = list.filter(s => s.kind === 'bma' && s.unit === WORKS);
  assert.equal(main.filter(isRecord).length, c.lines, 'the records of the map');
  assert.ok(main.every(s => bma.byLine.has(s.id) || bma.byId.has(s.id)), 'every main city road has a count, an estimate or a reason');
});

test('a count stands on the road it was made on: every survey of a line within 40 m of what the page draws (0.9.7)', () => {
  for (const c of counted) {
    const line = drawn(sections.get(c.id));
    for (const [id] of c.history) {
      const j = surveys.get(id), d = toLine([j.lon * KX, j.lat * KY], line);
      assert.ok(d <= 41, `${c.id} ${j.name} ${id}: ${Math.round(d)} m from the line`);
    }
  }
  // Until 0.9.6 a record drew every stretch of its road's name, so these showed a count of another part of the city.
  const at = id => { const c = bma.byLine.get(id); return [c.v, c.name, c.date]; };
  assert.deepEqual(at('BMAMAP:0:781'), [5494, 'สี่เสาเสาเทเวศร์', '2023-02-16'], 'ศรีอยุธยา in ดุสิต (it read 25,820, counted in ราชเทวี)');
  assert.deepEqual(at('BMAMAP:0:334'), [38858, 'รัชดา - นราธิวาส', '2024-09-17'], 'รัชดาภิเษก in ยานนาวา (it read 43,086, counted at พระราม 9)');
  assert.deepEqual(at('BMAMAP:0:335'), at('BMAMAP:0:336'), 'two records on one stretch: one count');
});

test('one line, one stretch of road: pieces of a drawing further apart than 100 m are different lines (0.9.7)', () => {
  const m = raw.meta.stretch, key = s => JSON.stringify([rows.get(s.stretchOf ? sections.get(s.stretchOf).index : s.index), s.pieces || null]);
  assert.deepEqual([m.overM, m.looseUnderM], [100, 50]);
  const cut = list.filter(s => s.stretch);
  assert.ok(cut.length > 120 && extra.length > 20 && extra.every(s => s.stretch && !isRecord(s)));
  for (const s of cut) {
    const parts = drawn(s), left = new Set(parts.keys()), run = [0]; left.delete(0);
    while (run.length) { const a = run.pop(); for (const b of [...left]) if (gapOf(parts[a], parts[b]) <= m.overM + 1) { left.delete(b); run.push(b); } }
    assert.equal(left.size, 0, `${s.id}: one connected stretch`);
    assert.ok(toLine([s.lng * KX, s.lat * KY], parts) < 5, `${s.id}: its bar and pin stand on it`);
    assert.ok(Math.abs(metres(parts) / 1000 - s.stretch.km) < 0.02 + 0.01 * s.stretch.km, `${s.id}: ${s.stretch.km} km`);
  }
  // The stretches of one drawing are apart, and together they are the drawing but for loose bits under 50 m.
  const byDrawing = new Map();
  for (const s of cut) { const k = JSON.stringify(rows.get(s.stretchOf ? sections.get(s.stretchOf).index : s.index)); if (!byDrawing.has(k)) byDrawing.set(k, new Map()); byDrawing.get(k).set(String(s.pieces), s); }
  for (const [k, group] of byDrawing) {
    const lines = [...group.values()], used = lines.flatMap(s => s.pieces);
    assert.equal(new Set(used).size, used.length, 'no piece on two stretches');
    for (const [i, a] of lines.entries()) for (const b of lines.slice(i + 1)) assert.ok(Math.min(...drawn(a).flatMap(p => drawn(b).map(q => gapOf(p, q)))) > m.overM - 1, `${a.id} and ${b.id} are apart`);
    const rest = JSON.parse(k).filter((_, i) => !used.includes(i)).map(p => decodePolyline(p).map(([x, y]) => [x * KX, y * KY])).filter(p => p.length > 1);
    assert.ok(rest.every(p => metres([p]) < m.looseUnderM), `${lines[0].id}: nothing but loose bits is left out`);
  }
  // One value per stretch, however many records of the map stand on it, and its kilometres counted once.
  const lines = new Map();
  for (const s of list.filter(x => x.kind === 'bma')) { const k = key(s); if (!lines.has(k)) lines.set(k, []); lines.get(k).push(s); }
  const say = s => { const c = bma.byLine.get(s.id), f = bma.byId.get(s.id); return c ? `count ${c.v} ${c.survey}` : f ? `${f.tier} ${f.level} ${f.low} ${f.high}` : 'none'; };
  const km = {counted: 0, estimated: 0, none: 0}, n = {counted: 0, estimated: 0, none: 0};
  for (const group of lines.values()) {
    assert.equal(new Set(group.map(say)).size, 1, `${group.map(s => s.id)}: ${group.map(say)}`);
    if (group[0].unit !== WORKS) continue;
    const kind = say(group[0]).startsWith('count') ? 'counted' : say(group[0]).startsWith('3') ? 'estimated' : 'none';
    km[kind] += metres(drawn(group[0])) / 1000; n[kind] += 1;
  }
  assert.deepEqual(n, raw.meta.counts.works.stretches);
  for (const k of Object.keys(km)) assert.ok(Math.abs(km[k] - raw.meta.km.works[k]) < 0.5, `${k}: ${km[k].toFixed(1)} km, ${raw.meta.km.works[k]} in the file`);
});

test('a stretch no record speaks of: the road’s name and keeper, no district, ends or width, and never counted as a record', () => {
  const s = sections.get('BMAMAP:0:13~1');
  assert.deepEqual([s.name, s.unit, s.stretchOf, s.bmaDistrict, s.fromRef, s.toRef, s.lengthKm, s.widthM, s.lanes], ['ถนนจตุโชติ', WORKS, 'BMAMAP:0:13', '', '', '', null, null, null]);
  assert.equal(summarize(list).byKind.bma, 10680);
  assert.equal(summarize(list).sections, records);
  assert.deepEqual(bmaCoverage(bma, list), bmaCoverage(bma, list.filter(isRecord)));
  const routes = buildRoutes(list), route = routes.get(s.routeId), trafficById = new Map(list.filter(x => bma.byLine.has(x.id)).map(x => [x.id, [{series: 'bma', v: bma.byLine.get(x.id).v, rank: 1}]]));
  assert.equal(route.lengthKm, Math.round(route.sections.filter(isRecord).reduce((a, x) => a + x.lengthKm, 0) * 1000) / 1000, 'the road’s length is the sum of its records');
  const page = renderRoute(buildRouteProfile(route, {trafficById}), {bmaTraffic: bma, series: 'bma'});
  assert.match(page, /ช่วงที่ไม่มีระเบียน<\/span> · 10,204 ม\./); assert.match(page, / · อีก 1 ช่วงไม่มีระเบียน<\/span>/);
  const card = renderSection(buildSectionDetail(s, {routeById: routes, trafficById}), {bmaTraffic: bma});
  assert.match(card, /ถนนในแผนที่ กทม\. · ช่วงที่ไม่มีระเบียน/); assert.match(card, /ไม่มีระเบียนใดบอกเขต จาก–ถึง หรือความกว้างของช่วงนี้/);
  assert.doesNotMatch(card, /ทะเบียนทางหลวงท้องถิ่น|เขตทาง/);
  const own = renderSection(buildSectionDetail(sections.get('BMAMAP:0:334'), {routeById: routes, trafficById}), {bmaTraffic: bma});
  assert.match(own, /<dt>แนวที่วาด<\/dt>[\s\S]*ช่วงที่ตรงกับระเบียนนี้ จาก 2 ช่วงที่แผนที่วาดไว้ด้วยกัน/);
  assert.doesNotMatch(renderSection(buildSectionDetail(sections.get('BMAMAP:0:755'), {routeById: routes, trafficById}), {bmaTraffic: bma}), /แนวที่วาด/, 'a record drawn as one line says nothing of stretches');
  const app = read('../js/app.js');
  assert.match(app, /state\.records = state\.scope\.filter\(isRecord\);/); assert.match(app, /num\(state\.records\.length\)\} ตอนและสายบนแผนที่/);
});

test('the ranking: through roads by size, a lower bound after them without a rank', () => {
  const meta = bmaSeriesMeta(bma);
  assert.equal(meta.rows, bma.rows.filter(r => !r.end).length);
  assert.deepEqual([meta.min, meta.floor], [SCALE_FLOOR, true]);
  const firstEnd = bma.rows.findIndex(r => r.end);
  assert.ok(bma.rows.slice(0, firstEnd).every(r => !r.end) && bma.rows.slice(firstEnd).every(r => r.end));
  const top = bma.rows.slice(0, firstEnd).map(r => r.v);
  assert.deepEqual(top, [...top].sort((a, b) => b - a));
  assert.equal(new Set(bma.rows.map(r => r.rank)).size, bma.rows.length);
  assert.ok(bma.rows.filter(r => r.ids.length > 1).length > 50, 'lines that show one survey share its row');
  const insight = computeInsight(bma.rows, {sectionById: sections, meta: {id: 'bma'}});
  assert.equal(insight.ranked, bma.rows.filter(r => !r.end && r.ids.length).length);
  const html = renderOverview({insight, series: 'bma', seriesMeta: {bma: meta}, summary: {sections: 1, byKind: {}, provinces: 1, byType: new Map()}, routeById: new Map()});
  assert.match(html, /<span class="aha-number data-number">90,050<\/span><span class="aha-unit">คัน\/12 ชม\.<\/span>/, 'snapshot');
  assert.match(html, /เมื่อใช้ครั้งล่าสุดของแต่ละจุด<\/span> · <span>20 เม\.ย\. 2569<\/span>/);
  assert.match(html, new RegExp(`>${insight.ranked} อันดับ<`));
  assert.doesNotMatch(html, /อันดับแรกอยู่ในกรุงเทพมหานคร/, 'every row is in Bangkok');
  assert.ok(bmaClassInfo(bma).classes.every(c => c.inSourceTotal) && !bmaClassInfo(bma).classes.some(c => c.level1 === 'motorcycle'));
});

test('river bridges: ten in the files, nine on the map as DRR bridges, every survey dated', () => {
  assert.equal(raw.bridges.length, 10);
  assert.equal(raw.bridges.filter(b => b.ids.length).length, 9);
  for (const b of raw.bridges) {
    for (const id of b.ids) assert.equal(sections.get(id)?.kind, 'drr', `${b.name} ${id}`);
    assert.ok(b.history.length >= 4, b.name);
    assert.deepEqual([b.history[0][0], b.history[0][1], b.history[0][2]], [b.survey, b.date, b.v], `${b.name}: the latest count is shown`);
    assert.equal(b.cells.reduce((x, y) => x + y, 0), b.v);
    for (const h of b.history) assert.ok(raw.surveys[h[0]], `${b.name} ${h[0]}: a named source`);
  }
});

test('ten years: the book’s rows, its years, and the survey each later count stands in', () => {
  assert.deepEqual(raw.tenYear.years, [2559, 2560, 2561, 2562, 2563, 2564, 2565, 2566, 2567, 2568]);
  assert.equal(ten.length, book.tenYear.rows.length);
  let cells = 0, dropped = 0;
  ten.forEach((r, i) => {
    const [, name, junction, values] = book.tenYear.rows[i];
    assert.deepEqual([r.road, r.junction], [name, junction]);
    r.values.forEach((v, k) => { if (v === null && values[k] !== null) dropped += 1; else assert.equal(v, values[k], `${name} ${junction} ${raw.tenYear.years[k]}`); if (v !== null) cells += 1; });
    for (const id of r.lines) assert.ok(bma.byLine.has(id), `${junction}: ${id} has a count`);
    for (const [year, id] of Object.entries(r.surveys)) {
      const s = surveys.get(id), v = r.values[raw.tenYear.years.indexOf(Number(year))];
      assert.equal(Number(id.slice(0, 4)) + 543, Number(year));
      // a roundabout printed as two tables of one day: the book adds the inbound and the outbound one
      const other = /\(ขาเข้า\)$/.test(s.name) ? set.rows.find(x => x.date === s.date && x.name === s.name.replace('(ขาเข้า)', '(ขาออก)')) : null;
      const totals = [...s.approaches, ...(other?.approaches || [])].map(volume), sums = totals.flatMap((a, x) => totals.slice(x + 1).map(b => a + b));
      assert.ok([...totals, ...sums].includes(v), `${junction} ${year}: ${v} stands in ${id}`);
    }
  });
  assert.equal(dropped, 5, 'snapshot: counts the monthly file gives to another road of that junction are left out');
  assert.ok(cells > 1000);
});

test('a range and a threshold say what they measure (0.9.3)', () => {
  const t = raw.meta.tests, html = bmaCountCard(bma, counted.find(c => !c.end).id);
  assert.match(html, new RegExp(`80% ของ ${t.againstDoh.pairs} คู่ได้สัดส่วน 0\\.30–0\\.98 `), 'the 10th to the 90th percentile, not the whole range');
  assert.match(bmaChangeBlock(bma), /13% ซึ่งเป็นค่ากลางของความต่างเมื่อนับจุดเดิมคนละวัน \(ครึ่งหนึ่งต่างกันมากกว่านี้\)/);
  assert.match(read('../scripts/build-bma-counts.py'), /'low': round\(float\(np\.percentile\(against, 10\)\), 2\), 'high': round\(float\(np\.percentile\(against, 90\)\), 2\)/);
});

test('the ten years of a road stand on that road: the same numbers in the name (0.9.1)', () => {
  const digits = s => (s.replace(/\(.*?\)/g, '').match(/\d+/g) || []).join();
  let lines = 0;
  for (const r of ten) for (const id of r.lines) { lines += 1; assert.equal(digits(sections.get(id).name), digits(r.road), `${r.road} · ${r.junction} on ${sections.get(id).name}`); }
  assert.ok(lines > 300);
  for (const name of ['เกตุนุช', 'อุรุพงษ์', 'สวนมิสกวัน']) assert.ok(ten.some(r => r.junction === name), `${name}, as the book prints it`);
});

test('the change over ten years: the page groups the places by the build’s own rule, and each place opens its own ten years', () => {
  const c = raw.meta.change, groups = changeGroups(bma);
  assert.deepEqual(groups.map(g => g.length), [c.downBeyondNoise, c.places - c.downBeyondNoise - c.upBeyondNoise, c.upBeyondNoise, c.unclear]);
  // 0.9.1: counts of one span of years more than twice apart tell no change; such a place shows its counts and no percentage.
  assert.equal(c.unclearOver, 2); assert.ok(raw.meta.tests.repeat.within2xPct > 95, 'repeated counts are rarely that far apart');
  const odd = groups[3].find(g => g.row.road === 'พระรามที่ 4' && g.row.junction === 'เกษมราษฎร์');
  assert.deepEqual([odd.a, odd.b], [[8936, 47793], [33644, 42702, 42701]]);
  assert.ok(groups.slice(0, 3).flat().every(g => g.before > 0 && g.after > 0));
  assert.equal(c.noisePct, raw.meta.tests.repeat.medianDifferencePct, 'the difference two survey days at one place usually have');
  const html = bmaChangeBlock(bma);
  assert.match(html, /−8\.3%/);
  assert.match(html, /ตารางไม่บอกสาเหตุ/); assert.match(html, /นับปีละหนึ่งวันต่อจุด/);
  assert.equal((html.match(/data-action="change-group"/g) || []).length, 3, 'every part of the bar opens its places');
  // 0.9.1: a place opens itself, at the chart of its ten years. The card of its road leads with one place of the road, often another one.
  const opens = [...html.matchAll(/data-action="select-junction" data-id="([^"]+)" data-show="ten"/g)].map(m => m[1]), rows = groups.flat().map(g => g.row);
  assert.deepEqual(opens, rows.filter(r => r.place).map(r => r.place)); assert.ok(opens.length > 180);
  assert.doesNotMatch(html, /data-action="select-section"/);
  for (const r of rows.filter(r => r.place)) {
    const j = surveys.get(r.place), own = j.place || j.id;
    assert.equal(own, r.place, `${r.road} · ${r.junction}: the place's own latest survey`);
    assert.ok(tenYearPlace(bma, own).includes(r.road), `${r.road} · ${r.junction}: its chart is there`);
  }
  const app = read('../js/app.js');
  assert.match(app, /selectJunction\(id, \{show: target\.dataset\.show \|\| ''\}\)/); assert.match(app, /querySelector\(`#\$\{wish\.show\}-title`\)/);
  assert.match(tenYearPlace(bma, opens[0]), /id="ten-title"/);
  assert.match(html, /ยังบอกไม่ได้ <b class="data-number">10<\/b> จุด/); assert.match(html, /8,936–47,793<\/span> → <span class="data-number">33,644–42,702/);
  assert.match(tenYearPlace(bma, odd.row.place), /ยอดปี 2560 ต่างจากยอดกลางของจุดนี้เกิน 2 เท่า/);
  for (const i of [0, 20, 40]) assert.ok(html.includes(FAMILIES.anomaly.lut[i]), 'the exact class samples of the LDS scale');
  assert.equal(bmaChangeBlock(null), '');
});

test('the card of a counted line: number, day, place, the other surveys, ten years, the source', () => {
  const row = ten.find(r => r.junction === 'พงษ์เพชร' && r.road === 'งามวงศ์วาน'), html = bmaCountCard(bma, row.lines[0]);
  assert.match(html, /สจส\. นับ 4 ก\.ค\. 2568/);
  assert.match(html, /<strong class="data-number">89,363<\/strong><span>คัน\/12 ชม\.<\/span>/);
  assert.match(html, /7\.00–19\.00 น\. วันเดียว ไม่นับจักรยานยนต์/);
  assert.match(html, /สะพานข้ามแยกพงษ์เพชร<\/span><span>: นับแยกได้ 64,645 คัน\/12 ชม\. เมื่อ 4 เม\.ย\. 2566/, 'the flyover stands beside the count, never in it');
  for (const w of ['ชุดข้อมูล:', 'แหล่ง:', 'วันที่:', 'ขอบเขต:']) assert.ok(html.includes(w), w);
  assert.match(html, /จึงไม่แปลงและไม่เทียบข้ามชุด/);
  assert.equal((html.match(/data-action="ten-year"/g) || []).length, row.values.filter(v => v !== null).length, 'a button per counted year');
  assert.equal((html.match(/ไม่ได้นับ<\/td>/g) || []).length, row.values.filter(v => v === null).length, 'a year without a count is said, never 0');
  const end = counted.find(c => c.end), low = bmaCountCard(bma, end.id);
  assert.match(low, /<span class="at-least">อย่างน้อย<\/span>/);
  assert.match(low, /จุดนับอยู่ปลายถนน/);
  assert.doesNotMatch(low, /อันดับ <strong/, 'a lower bound holds no rank');
  const bridge = raw.bridges.find(b => b.ids.length), b = bmaCountCard(bma, bridge.ids[0]);
  assert.match(b, /รวมสองทิศทาง/); assert.match(b, /ปริมาณการจราจรบริเวณสะพานข้ามแม่น้ำ/);
  assert.doesNotMatch(b, /data-id="bridge-/, 'a count that is only in the bridge file opens no survey');
  assert.match(tenYearReadout({year: 2566, v: 108967, survey: '202304-03'}), /ปี 2566<\/span> <b class="data-number">108,967<\/b>.*data-action="select-junction" data-id="202304-03"/);
  assert.doesNotMatch(tenYearReadout({year: 2559, v: 102373}), /button/);
  assert.equal(tenYearChart(bma, {values: [1, ...Array(9).fill(null)]}), '', 'one count is no trend');
});

test('a junction’s panel: its flyovers and tunnels, and ten years of each road the book lists there', () => {
  const g = raw.grade.find(x => x.name === 'สะพานข้ามแยกพงษ์เพชร');
  assert.match(gradeBlock(bma, g.places[0]), /สะพานข้ามแยกพงษ์เพชร[\s\S]*64,645[\s\S]*ไม่รวมรถเหล่านี้/);
  assert.equal(gradeBlock(bma, 'x'), '');
  assert.match(tenYearPlace(bma, g.places[0]), /10 ปีที่แยกนี้/);
  assert.equal(tenYearPlace(null, 'x'), '');
  assert.equal(raw.grade.length, 39);
});

test('a line without a count: a level and a range, or the reason; the coverage keeps the two offices apart', () => {
  const est = filled.find(f => f.tier === 3), html = bmaFilledCard(bma, sections.get(est.id));
  assert.match(html, /ประมาณการ ไม่ใช่ยอดนับ/); assert.match(html, /ช่วงที่เป็นไปได้ 80%/); assert.match(html, /ทดสอบโดยซ่อนยอดจริง/);
  const lane = [...sections.values()].find(s => s.kind === 'bma' && s.unit !== WORKS && !bma.byLine.has(s.id));
  assert.match(bmaFilledCard(bma, lane), /ยังไม่ประมาณ[\s\S]*ค่าประมาณยังไม่ผ่านเกณฑ์กับถนนกลุ่มนี้/);
  assert.match(bmaFilledCard(bma, sections.get(filled.find(f => f.basis === 'width').id)), /ไม่มีความกว้างของถนนนี้/);
  assert.match(bmaFilledCard(bma, sections.get(filled.find(f => f.basis === 'loose').id)), /ไม่มีระเบียนที่บอกความกว้างของช่วงนี้/);
  const c = bmaCoverage(bma, [...sections.values()]), n = raw.meta.counts;
  assert.deepEqual([c.total, c.counted, c.estimated, c.none], [n.works.lines, n.works.counted, n.works.estimated, n.works.none]);
  assert.deepEqual(c.district, {total: n.district.lines, counted: n.district.counted});
  assert.equal(LEVEL_FILLS.length, raw.meta.levels.length);
  const s = {kind: 'drr', id: raw.bridges.find(b => b.ids.length).ids[0], name: 'สะพาน', routeCode: 'ส.001', checkedOn: '2026-12-04'};
  const panel = renderSection({section: s, provinces: [], status: [], source: null, traffic: [{series: 'bma', v: 1, rank: 1, meta: {}}]}, {bmaTraffic: bma, estimates: {byId: new Map([[s.id, {id: s.id, tier: 0, basis: 'x'}]]), meta: {}}});
  assert.match(panel, /สจส\. นับ/); assert.doesNotMatch(panel, /ยังไม่ประมาณ/, 'a bridge with a count shows no “no value” card');
});

test('Bangkok\'s series raises fewer bars, and the legend says how many', () => {
  const app = read('../js/app.js');
  assert.match(app, /const markLimit = \(\) => \(state\.series === 'bma' \? 50 : MARK_LIMIT\);/);
  assert.equal(app.match(/slice\(0, markLimit\(\)\)/g).length, 2, 'bars and pins share one limit');
  assert.doesNotMatch(app, /slice\(0, MARK_LIMIT\)/);
  assert.match(app, /legend-marks-text'\)\.textContent = `หมุดและแท่ง = \$\{markLimit\(\)\} อันดับแรกในตัวกรอง`/);
  registerDictionary(ROAD_EN);
  assert.equal(translate('หมุดและแท่ง = 50 อันดับแรกในตัวกรอง'), 'Pins and bars = the top 50 in the filter');
});

test('the two carriageways of one count share one label on the map, the selected line first', () => {
  const at = (id, x, once) => ({id, x, y: 100, anchorX: x, anchorY: 100, spacing: 3, once});
  const bounds = {left: 0, right: 600, top: 0, bottom: 300}, measure = () => ({width: 60, height: 16});
  const points = [at('a', 100, 'bma 2'), at('b', 300, 'bma 2'), at('c', 500, 'bma 7'), at('d', 200, ''), at('e', 400, '')];
  assert.deepEqual([...placeLabels(points, bounds, {measure, selectedId: 'b'}).keys()].sort(), ['b', 'c', 'd', 'e']);
  assert.equal([...placeLabels(points, bounds, {measure}).keys()].filter(id => id === 'a' || id === 'b').length, 1);
});

test('English: every Thai sentence of these cards reads, names stay Thai', () => {
  registerDictionary(SHELL_EN); registerDictionary(ROAD_EN);
  registerNames([['กรุงเทพมหานคร', 'Bangkok']]);
  const parts = html => [...html.replace(/<span lang="th" translate="no">[\s\S]*?<\/span>/g, '\n').replace(/<[^>]+>/g, '\n').split('\n'), ...[...html.matchAll(/(?:title|aria-label)="([^"]+)"/g)].map(m => m[1])]
    .map(x => x.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim()).filter(x => /[ก-๙]/.test(x));
  const missing = new Set(), see = html => { for (const p of parts(html)) if (translate(p) == null) missing.add(p); };
  keepThai([raw.meta.series.title, raw.meta.bridgeSource.title]);
  for (const c of counted) see(bmaCountCard(bma, c.id));
  for (const b of raw.bridges) for (const id of b.ids) see(bmaCountCard(bma, id));
  for (const f of filled) see(bmaFilledCard(bma, sections.get(f.id)));
  for (const id of bma.notes.keys()) see(bmaFilledCard({...bma, byId: new Map()}, sections.get(id)));
  see(bmaFilledCard(bma, {id: 'BMAMAP:1:x'})); see(bmaChangeBlock(bma));
  for (const s of list.filter(x => x.stretch)) see(renderSection(buildSectionDetail(s), {bmaTraffic: bma}).match(/<p class="eyebrow">ถนนในแผนที่[\s\S]*?<\/p>|<dt>แนวที่วาด[\s\S]*?<\/dd>/g)?.join('').replace(/ · เขต[ก-๙\s]+(?=<)/, '') || '');
  see(' · อีก 2 ช่วงไม่มีระเบียน');
  for (const g of raw.grade) for (const p of g.places) see(gradeBlock(bma, p));
  for (const r of ten) if (r.place) see(tenYearPlace(bma, r.place));
  for (const [y, v] of [[2559, 1000], [2566, 2000]]) see(tenYearReadout({year: y, v, survey: '202304-03'}));
  see('เส้นประ · ทล. และ ทช. ยอดนับปีก่อนหน้า 13 เส้น ประมาณการ 1,252 เส้น · ถนนสายหลักของ กทม. ประมาณการ 266 แนว · ไม่ใช่ยอดนับ ไม่อยู่ในอันดับ');   // the map menu
  assert.deepEqual([...missing], []);
  assert.equal(translate('คัน/12 ชม. · กทม. 2564–69 · สีแบบลอการิทึม').startsWith('vehicles/12 h · BMA 2021–26 · '), true);
  assert.equal(translate('85 จุด'), '85 places');
});
