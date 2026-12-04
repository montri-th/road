// The published data (scripts/build-data.py over the research master of 2026-12-04). Invariants of the research
// master's rules — one record per source observation, two traffic series never mixed, status never upgraded — and
// the publication guard. Not snapshots of UI copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeSections, buildRoutes, filterSections } from '../js/model.js';
import { decodePolyline } from '../js/polyline.js';
import { provinceByCode } from '../js/provinces-list.js';

const read = name => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));
const data = read('road.json');
const sections = decodeSections(data.sections);
const FORBIDDEN = /docs\.google\.com|drive\.google\.com|googleusercontent|script\.google\.com|\/home\/|\/Users\/|\/mnt\/|chatgpt-projects|file:\/\//i;

test('published files carry no private links or local paths', () => {
  for (const name of ['road.json', 'lines-doh.json', 'lines-drr.json', 'lines-exat.json', 'agency-logos.json', 'build-report.json', 'provinces.geojson']) {
    assert.ok(!FORBIDDEN.test(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8')), name);
  }
  for (const file of ['../index.html', '../js/app.js', '../js/panel.js']) assert.ok(!FORBIDDEN.test(readFileSync(new URL(file, import.meta.url), 'utf8')), file);
});

test('grain: one drawn record per source observation, unique ids, three sources', () => {
  assert.equal(new Set(sections.map(s => s.id)).size, sections.length);
  const by = k => sections.filter(s => s.kind === k).length;
  assert.equal(by('doh'), data.meta.geometry.doh.features, 'DOH FY2568 control sections drawn');
  assert.equal(by('drr'), data.meta.geometry.drr.features, 'DRR FY2569 lines drawn');
  assert.equal(by('exat'), 8, 'eight EXAT systems');
  assert.equal(sections.length, data.meta.counts.drawn);
  assert.equal(data.meta.counts.records, data.meta.counts.drawn + data.meta.counts.undrawn);
  assert.equal(data.agencyGroups.reduce((n, g) => n + g.records, 0), data.meta.counts.records, 'agency groups add up to every record once');
});

test('every drawn record has a type, an agency, a halfway point inside Thailand and a resolved province', () => {
  const types = new Set(data.types.map(t => t.id));
  for (const s of sections) {
    assert.ok(types.has(s.typeId), s.id);
    assert.match(s.agencyId, /^AGENCY:TH:(DOH|DRR|EXAT)$/, s.id);
    assert.ok(s.lng > 97 && s.lng < 106 && s.lat > 5 && s.lat < 21, s.id);
    assert.ok(provinceByCode(s.provinceCode), `${s.id} ${s.provinceCode}`);
  }
});

test('line files: every row points at a record of its own source and decodes inside Thailand', () => {
  const kinds = {'lines-doh.json': 'doh', 'lines-drr.json': 'drr', 'lines-exat.json': 'exat'};
  let total = 0;
  for (const [file, kind] of Object.entries(kinds)) {
    const lines = read(file);
    for (const [index, parts] of lines.rows) {
      assert.equal(sections[index]?.kind, kind, `${file} row ${index}`);
      for (const p of parts) for (const [x, y] of decodePolyline(p)) assert.ok(x > 97 && x < 106 && y > 5 && y < 21, `${file} ${index}`);
    }
    total += lines.rows.length;
  }
  assert.equal(total, sections.length, 'one line per drawn record');
});

test('traffic: two series, never mixed; values, ranks and units as the tables give them', () => {
  assert.deepEqual(Object.keys(data.traffic).sort(), ['doh', 'drr']);
  for (const k of ['doh', 'drr']) {
    const rows = data.traffic[k], meta = data.meta.series[k];
    assert.equal(rows.length, meta.rows);
    assert.equal(meta.unit, 'คัน/วัน');
    assert.ok(rows.every((r, i) => r.rank === i + 1 && Number.isFinite(r.v) && r.v > 0), k);
    assert.ok(rows.every((r, i) => i === 0 || rows[i - 1].v >= r.v), `${k} ranked by value`);
    assert.equal(meta.max, rows[0].v);
    assert.equal(meta.min, rows[rows.length - 1].v);
    assert.equal(rows.filter(r => r.id).length, meta.drawn);
    for (const r of rows.filter(r => r.id)) assert.equal(sections.find(s => s.id === r.id)?.kind, k, `${k} row ${r.rank} joins a record of its own source`);
    assert.ok(meta.url.startsWith('https://'));
  }
  // A record carries the value of its own series only.
  for (const s of sections) for (const a of s.aadt) assert.equal(a.series, s.kind, s.id);
});

test('status evidence stays as published: tones from the source label, never live; dates are ISO or empty', () => {
  for (const s of data.status) {
    assert.ok(['trial', 'future', 'toll', 'open', 'restrict', 'progress', 'info'].includes(s.tone), s.id);
    assert.equal(s.live, false, `${s.id} is not a live check`);
    for (const d of [s.from, s.published]) assert.ok(d == null || /^\d{4}-\d{2}-\d{2}$/.test(d), s.id);
    if (s.route) assert.ok(sections.some(x => x.routeId === s.route), `${s.id} links a drawn route`);
  }
});

test('route lengths add one source and one period only, and only when every record states one', () => {
  const routes = buildRoutes(sections, data.routeNames);
  for (const r of routes.values()) {
    assert.ok(new Set(r.sections.map(s => s.kind)).size === 1, r.id);
    if (r.lengthKm != null) assert.ok(r.sections.every(s => Number.isFinite(s.lengthKm)), r.id);
  }
  assert.equal(routes.get('DOH:0007').sections.length, 11);
  assert.equal(routes.get('EXAT:1').name, 'ทางพิเศษเฉลิมมหานคร');
});

test('search finds a highway by its number with or without the ทล. prefix, and a DRR code', () => {
  const routes = buildRoutes(sections, data.routeNames);
  for (const q of ['ทล.7', '7', 'ทล7']) assert.ok(filterSections(sections, {search: q}, {routeById: routes}).filter(s => s.kind === 'doh').every(s => s.routeCode === '0007'), q);
  assert.ok(filterSections(sections, {search: 'นบ.3021'}, {routeById: routes}).some(s => s.routeCode === 'นบ.3021'));
});

test('a province view keeps the ranked records its survey station names: the country’s busiest is in Bangkok’s view too', () => {
  const byId = new Map(sections.map(s => [s.id, s]));
  for (const r of data.traffic.doh) if (r.id && r.provinceTable && byId.has(r.id)) byId.get(r.id).surveyProvince = r.provinceTable;
  const first = data.traffic.doh.find(r => r.rank === 1);
  const s = byId.get(first.id);
  assert.equal(first.provinceTable, 'BKK');
  assert.notEqual(s.provinceCode, 'BKK', 'the drawn line’s halfway point is in another province (snapshot 2026-12-04: SPK)');
  assert.ok(filterSections(sections, {province: 'BKK'}).some(x => x.id === first.id), 'Bangkok’s view has the record the country view names for Bangkok');
  assert.ok(filterSections(sections, {province: s.provinceCode}).some(x => x.id === first.id), 'and the halfway province keeps it');
  const differ = data.traffic.doh.filter(r => r.id && byId.get(r.id) && r.provinceTable !== byId.get(r.id).provinceCode);
  assert.equal(differ.length, 5, 'ranks 1, 4, 5, 10 and 39 (snapshot 2026-12-04)');
});

test('a record belongs to every province its drawn line passes, its halfway province first among equals (0.2.0)', () => {
  for (const x of sections) {
    if (x.provinceCode) assert.ok(x.provinceCodes.includes(x.provinceCode), `${x.id}: the halfway province is one it passes`);
    assert.equal(new Set(x.provinceCodes).size, x.provinceCodes.length, `${x.id}: no province twice`);
  }
  const multi = sections.filter(x => x.provinceCodes.length > 1);
  assert.equal(multi.length, 522, 'snapshot 2026-12-04: 522 of 6,781 drawn records pass more than one province');
  const hwy7 = sections.find(x => x.id === 'ROADOBS:DOH:CL2568:36efda8a40cc001e62ef');
  assert.deepEqual(hwy7.provinceCodes, ['SPK', 'BKK'], 'ทล.7 ตอน 0103 runs longest in Samut Prakan and passes Bangkok');
  assert.ok(filterSections(sections, {province: 'BKK'}).some(x => x.id === hwy7.id), 'Bangkok’s view has it by its line');
  const bkk = filterSections(sections, {province: 'BKK'});
  assert.ok(bkk.length > sections.filter(x => x.provinceCode === 'BKK').length, 'a province view holds more than its halfway records');
  const routes = buildRoutes(sections, data.routeNames);
  assert.ok(routes.get('DOH:0007').provinceCodes.includes('BKK') && routes.get('DOH:0007').provinceCodes.includes('SPK'));
});

test('agency marks: every published file matches its recorded SHA-256 and is referenced by path only', () => {
  const logos = read('agency-logos.json').logos;
  for (const [id, logo] of Object.entries(logos)) {
    const url = new URL(`../${logo.file}`, import.meta.url);
    assert.ok(existsSync(url), id);
    assert.equal(createHash('sha256').update(readFileSync(url)).digest('hex'), logo.sha256, id);
  }
});
