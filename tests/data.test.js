// The published data (scripts/build-data.py over the research master of 2026-12-04). Invariants of the research
// master's rules — one record per source observation, two traffic series never mixed, status never upgraded — and
// the publication guard. Not snapshots of UI copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeSections, buildRoutes, filterSections } from '../js/model.js';
import { decodePolyline } from '../js/polyline.js';
import { provinceByCode } from '../js/provinces-list.js';

const read = name => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));
const data = read('road.json');
const sections = decodeSections(data.sections);
const FORBIDDEN = /docs\.google\.com|drive\.google\.com|googleusercontent|script\.google\.com|\/home\/|\/Users\/|\/mnt\/|chatgpt-projects|file:\/\//i;

test('published files carry no private links or local paths', () => {
  for (const name of ['road.json', 'lines-doh.json', 'lines-drr.json', 'lines-exat.json', ...(data.meta.bma.published ? ['lines-bma.json'] : []), 'lines-pty.json', 'lines-lao.json', 'lines-osm.json', 'agency-logos.json', 'build-report.json', 'provinces.geojson', 'traffic-classes.json']) {
    assert.ok(!FORBIDDEN.test(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8')), name);
  }
  for (const file of ['../index.html', '../js/app.js', '../js/panel.js']) assert.ok(!FORBIDDEN.test(readFileSync(new URL(file, import.meta.url), 'utf8')), file);
});

// Rows read straight from the agencies' files (doh-aadt-2568.csv, 2570_traffic_aadt_drr.csv, the EXAT table of
// FY2568), in the contract's column order; DOH ends with its own “% ของยานยนต์หนัก”. Zeros here are the sources' zeros.
const CLASS_SAMPLES = {
  doh: [
    {r: '0007', s: '0103', kmPoint: '17+000', v: 262343, values: [81485, 48871, 0, 4804, 1921, 57842, 31205, 21634, 3852, 10729, 0, 0, 28.74]},
    {r: '0001', s: '0603', kmPoint: '254+000', v: 7031, values: [2278, 672, 13, 8, 7, 3597, 76, 97, 195, 88, 3040, 1, 6.31]},
    {r: '0009', s: '0302', kmPoint: '78+099', v: 79570, values: [14827, 4946, 4379, 4775, 4681, 7585, 10063, 9627, 9563, 9124, 3447, 144, 59.74]},
  ],
  drr: [
    {r: 'นบ.3021', v: 123759, values: [75051, 46716, 0, 0, 0, 1992, 0, 0, 0, 0, 0, 0]},
    {r: 'ชย.4048', v: 1623, values: [948, 600, 2, 53, 10, 7, 0, 1, 0, 2, 0, 0]},
    {r: 'รบ.3142', v: 3568, values: [1501, 1760, 294, 1, 1, 0, 2, 4, 1, 4, 0, 0]},
  ],
  exat: [
    {n: 'ศรีรัช', v: 221867998, values: [218901856, 2768190, 197952]},
    {n: 'ฉลองรัช', v: 74947873, values: [74229630, 608106, 110137]},
    {n: 'ศรีรัช-วงแหวนรอบนอกกรุงเทพมหานคร', v: 22829485, values: [22573568, 249503, 6414]},
  ],
};

test('vehicle classes of every traffic row (traffic plan T-02): keyed by rank and value, the source’s cells, null never 0', () => {
  const tc = read('traffic-classes.json');
  const contract = JSON.parse(readFileSync(new URL('../scripts/vehicle-classes.json', import.meta.url), 'utf8'));
  assert.equal(tc.meta.contract.version, contract.version);
  for (const k of ['doh', 'drr', 'exat']) {
    const rows = tc.rows[k], traffic = data.traffic[k], m = tc.meta.series[k];
    const classes = contract.sources[k].columns;
    assert.equal(rows.length, traffic.length, `${k}: one row of classes per traffic row in road.json`);
    assert.equal(m.rows, rows.length);
    assert.deepEqual(m.columns, ['rank', 'v', ...classes.map(c => c.sourceColumn), ...(k === 'doh' ? [contract.sources.doh.sourceHeavyPercent] : [])]);
    for (const key of ['dataset', 'source', 'date', 'boundary', 'unit']) assert.ok(m[key], `${k}: meta.${key}`);
    rows.forEach((row, i) => {
      assert.equal(row.length, m.columns.length, `${k} row ${i}`);
      assert.equal(row[0], traffic[i].rank, `${k} row ${i}: rank`);
      assert.equal(row[1], traffic[i].v, `${k} row ${i}: value`);
      for (const cell of row.slice(2)) assert.ok(cell === null || (typeof cell === 'number' && cell >= 0), `${k} rank ${row[0]}: a count or null`);
      const inside = classes.map((c, j) => (c.inSourceTotal ? row[2 + j] : 0));
      assert.ok(inside.every(x => x !== null), `${k} rank ${row[0]}: no blank class inside the source total`);
      assert.equal(inside.reduce((a, b) => a + b, 0), row[1], `${k} rank ${row[0]}: the classes inside the source total add up to the value`);
    });
    for (const sample of CLASS_SAMPLES[k]) {
      const i = traffic.findIndex(x => Object.entries(sample).every(([f, want]) => f === 'values' || x[f] === want));
      assert.ok(i >= 0, `${k}: sample ${JSON.stringify(sample).slice(0, 60)} is a traffic row`);
      assert.deepEqual(rows[i].slice(2), sample.values, `${k} rank ${rows[i][0]}: the source’s cells, zeros as zeros`);
    }
  }
  assert.ok(!data.traffic.doh.some(x => 'cls' in x), 'road.json keeps no DOH classes: they load after the first screen');
});

test('the vehicle-class file is not first-screen data and its absence is said on the page (traffic plan T-02)', () => {
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  const resources = app.match(/const resources = \[([^\]]*)\]/)[1];
  assert.ok(!resources.includes('traffic-classes'), 'not among the files the first screen waits for');
  const ready = app.indexOf('state.ready = true;'), load = app.indexOf('state.trafficClassesPromise = loadTrafficClasses();');
  assert.ok(ready > 0 && load > ready, 'fetched once the page is ready');
  assert.match(app, /'data\/traffic-classes\.json': \['[^']+', '[^']+', '[^']+', '[^']+'\]/, 'a PARTIAL entry in Thai and English');
  assert.match(app, /partial\('data\/traffic-classes\.json'\)/);
});

test('the plan and notes under docs/ carry no private links or local paths either (traffic plan T-00)', () => {
  const walk = dir => readdirSync(dir).flatMap(name =>
    statSync(new URL(name, dir)).isDirectory() ? walk(new URL(`${name}/`, dir)) : [new URL(name, dir)]);
  const files = walk(new URL('../docs/', import.meta.url));
  assert.ok(files.some(f => f.pathname.endsWith('/docs/traffic-plan/plan.json')), 'the public plan is in docs/traffic-plan/');
  for (const f of files) assert.ok(!FORBIDDEN.test(readFileSync(f, 'utf8')), f.pathname);
  // The repository holds the public edition only: no finding read from CityMETER production (facts marked internal).
  const plan = JSON.parse(readFileSync(new URL('../docs/traffic-plan/plan.json', import.meta.url), 'utf8'));
  assert.equal(plan.document.edition, 'public');
  assert.ok(plan.facts.every(f => f.publication === 'public'), 'only public facts');
});

test('grain: one drawn record per source observation, unique ids, sources never merged (0.3.0; BMA map withheld 0.3.2–0.4.2, back 0.5.0)', () => {
  assert.equal(new Set(sections.map(s => s.id)).size, sections.length);
  const by = k => sections.filter(s => s.kind === k).length;
  assert.equal(by('doh'), data.meta.geometry.doh.features, 'DOH FY2568 control sections drawn');
  assert.equal(by('drr'), data.meta.geometry.drr.features, 'DRR FY2569 lines drawn');
  assert.equal(by('exat'), 8, 'eight EXAT systems');
  if (data.meta.bma.published) {
    assert.equal(by('bma'), data.meta.bma.drawn, 'one record per line of the BMA map layers สำนักการโยธา and สำนักงานเขต');
    // 0.5.0 (owner 2026-12-05 23:32): used as open data without asking; the record of that decision travels with the data.
    assert.match(data.meta.bma.rights.basis, /owner decision 2026-12-05 23:32/);
    assert.equal(data.meta.bma.rights.removeOnRequest, true);
    assert.match(data.meta.bma.rights.decidedOn, /^\d{4}-\d{2}-\d{2}$/, 'the date the panel shows with the terms (0.5.1)');
    assert.ok(data.meta.sources.some(x => x.id === 'SRC-ROAD-BMA-CPUD-MAP-20261204'), 'the BMA map is named as a source of the page');
    assert.equal(data.meta.bma.drawn + Object.values(data.meta.bma.held).reduce((a, b) => a + b, 0), data.meta.geometry.bma.features, 'every BMA map feature drawn or held for a stated reason');
  } else {
    // 0.3.2 (owner 2026-12-05, remove the entire set of Bangkok road lines): the BMA map states no reuse terms, so none of its lines is published.
    assert.equal(by('bma'), 0, 'no BMA map line while the map is withheld');
    assert.equal(data.meta.geometry.bma, undefined, 'no BMA map file described');
    // 0.4.2: the path holds a placeholder with no line (Cloudflare Pages answers a removed path from an older deployment).
    const placeholder = read('lines-bma.json');
    assert.equal(placeholder.meta.withheld, true, 'the withheld path says it is withheld');
    assert.deepEqual(placeholder.rows, [], 'no line of the withheld map in the published folder');
    assert.ok(readFileSync(new URL('../data/lines-bma.json', import.meta.url)).length < 1000, 'the placeholder carries no geometry');
    assert.ok(!data.meta.sources.some(x => x.id === data.meta.bma.sourceId), 'the withheld map is not listed as a source of the page');
    assert.match(data.meta.bma.withheld.on, /^\d{4}-\d{2}-\d{2}$/);
  }
  assert.equal(by('pty'), data.meta.pattaya.counts.drawn, 'one record per Pattaya road with a line');
  // 0.4.0 pilot: a municipal register row drawn from OSM is the register row itself (LAOOSM:<road_observation_id>),
  // counted apart from the register rows with an agency line (counts.drawn) and never added to them.
  assert.equal(by('lao'), data.meta.lao.counts.drawn, 'one record per municipal register row drawn from OSM');
  assert.equal(data.meta.counts.osmDrawn, by('lao'));
  for (const x of data.meta.lao.pilot) assert.equal(x.drawn + Object.values(x.held).reduce((a, b) => a + b, 0), x.rows, `${x.name}: every register row drawn or held for a stated reason`);
  assert.equal(by('doh') + by('drr') + by('exat'), data.meta.counts.drawn, 'register records with a line: the BMA map and the Pattaya lines are not register records');
  assert.equal(by('doh') + by('drr') + by('exat') + by('bma') + by('pty') + by('lao'), sections.length);
  assert.equal(data.meta.counts.records, data.meta.counts.drawn + data.meta.counts.undrawn);
  assert.equal(data.agencyGroups.reduce((n, g) => n + g.records, 0), data.meta.counts.records, 'agency groups add up to every record once');
});

test('every drawn record has a type, an agency, a halfway point inside Thailand and a resolved province', () => {
  const types = new Set(data.types.map(t => t.id));
  for (const s of sections) {
    assert.ok(types.has(s.typeId), s.id);
    if (s.kind === 'pty' && !s.agencyId) assert.equal(s.typeId, 'unclassified', `${s.id}: a Pattaya report road with no maintainer per road stays type not confirmed`);
    else if (s.kind === 'lao') assert.ok(data.meta.lao.pilot.some(x => x.agency === s.agencyId), `${s.id}: the municipality of the pilot whose register lists it`);
    else assert.match(s.agencyId, /^AGENCY:TH:(DOH|DRR|EXAT|BMA|PATTAYA)$/, s.id);
    assert.ok(s.lng > 97 && s.lng < 106 && s.lat > 5 && s.lat < 21, s.id);
    assert.ok(provinceByCode(s.provinceCode), `${s.id} ${s.provinceCode}`);
  }
});

test('line files: every row points at a record of its own source and decodes inside Thailand', () => {
  const kinds = {'lines-doh.json': 'doh', 'lines-drr.json': 'drr', 'lines-exat.json': 'exat', ...(data.meta.bma.published ? {'lines-bma.json': 'bma'} : {}), 'lines-pty.json': 'pty', 'lines-lao.json': 'lao'};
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

test('grey OSM context (0.4.1): C1–C5 without the roads drawn for an agency, counted by class, never a record', () => {
  const ctx = data.meta.osmContext;
  const file = read('lines-osm.json');
  assert.deepEqual(ctx.fromFile, ['C1', 'C2', 'C3', 'C4', 'C5']);
  assert.deepEqual(ctx.fromTiles, ['C6']);
  assert.deepEqual(file.meta.classes, ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
  assert.equal(file.meta.sha256, ctx.sha256);
  let shown = 0;
  for (const [code, c] of Object.entries(ctx.counts)) {
    assert.equal(c.osmWays, c.alongWays + c.keptWays, `${code}: every OSM way is along an agency line or kept`);
    assert.equal(c.shownWays, c.keptWays - c.usedWays, `${code}: ways drawn as register roads leave the context`);
    assert.ok(c.alongKm <= c.osmKm && c.keptKm <= c.osmKm, code);
    shown += c.shownWays;
  }
  assert.equal(file.rows.length, shown, 'one row per grey way shown');
  assert.equal(file.meta.rows, file.rows.length);
  const ids = new Set();
  for (const [wid, ci, name, nameEn, encoded] of file.rows) {
    assert.ok(Number.isInteger(wid) && wid > 0 && !ids.has(wid), `way ${wid}`);
    ids.add(wid);
    assert.ok(Number.isInteger(ci) && ci >= 0 && ci < 5, `way ${wid} class`);
    assert.equal(typeof name, 'string');
    assert.equal(typeof nameEn, 'string');
    const pts = decodePolyline(encoded);
    assert.ok(pts.length >= 2, `way ${wid} has a line`);
    for (const [x, y] of pts) assert.ok(x > 97 && x < 106 && y > 5 && y < 21, `way ${wid}`);
  }
  // Context is never data of the page: no record, no count.
  assert.ok(!sections.some(s => /^OSM/.test(s.id)));
  assert.equal(data.meta.counts.records, data.meta.counts.drawn + data.meta.counts.undrawn);
});

test('traffic: three series, never mixed; values, ranks and units as the tables give them', () => {
  assert.deepEqual(Object.keys(data.traffic).sort(), ['doh', 'drr', 'exat']);
  for (const k of ['doh', 'drr', 'exat']) {
    const rows = data.traffic[k], meta = data.meta.series[k];
    assert.equal(rows.length, meta.rows);
    assert.equal(meta.unit, k === 'exat' ? 'คัน/ปี' : 'คัน/วัน');
    assert.equal(meta.scale, 'log');
    assert.ok(rows.every((r, i) => r.rank === i + 1 && Number.isFinite(r.v) && r.v > 0), k);
    assert.ok(rows.every((r, i) => i === 0 || rows[i - 1].v >= r.v), `${k} ranked by value`);
    assert.equal(meta.max, rows[0].v);
    assert.equal(meta.min, rows[rows.length - 1].v);
    assert.equal(rows.filter(r => r.id).length, meta.drawn);
    for (const r of rows.filter(r => r.id)) {
      assert.equal(sections.find(s => s.id === r.id)?.kind, k, `${k} row ${r.rank} joins a record of its own source`);
      for (const id of r.ids || []) assert.equal(sections.find(s => s.id === id)?.kind, k, `${k} row ${r.rank}: every line of its route is of its source`);
    }
    assert.ok(meta.url.startsWith('https://'));
  }
  // The full tables (0.3.0): every DOH station is on a line, listed unmapped or held; DRR rows held only for a stated reason.
  assert.ok(data.meta.series.doh.rows >= 2000 && data.meta.series.drr.rows >= 3000, 'the agencies\' full tables, not a top-100');
  const drr = data.meta.series.drr;
  assert.equal(drr.rows + Object.values(drr.excluded).reduce((a, b) => a + b, 0), drr.sourceRows, 'DRR: every source row kept or held for a stated reason');
  assert.deepEqual(Object.keys(drr.excluded).sort(), ['codeFormat', 'duplicateConflict', 'duplicateSame', 'noCount', 'totalMismatch'].filter(k => k in drr.excluded).sort());
  // 0.4.0: the DRR table named FY2570; the page states how many of its values repeat FY2569 (same rules, both tables).
  if (drr.year === 2570) {
    assert.equal(drr.previous.year, 2569);
    assert.ok(drr.previous.same <= drr.previous.both && drr.previous.both <= Math.min(drr.rows, drr.previous.routes));
    assert.match(drr.basis, new RegExp(drr.previous.same.toLocaleString('en-US')), 'the basis says how many values repeat the year before');
  }
  // EXAT: the sum of the three vehicle classes as the table lists them, on the system of the same name.
  for (const r of data.traffic.exat) assert.equal(r.v, Object.values(r.cls).reduce((a, b) => a + b, 0), r.n);
  assert.ok(data.meta.series.exat.noValue.every(n => !data.traffic.exat.some(r => r.id && sections.find(s => s.id === r.id)?.name === n)), 'a system the table does not list has no value');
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
  assert.equal(differ.length, 40, 'full table snapshot 2026-12-04: 40 of 2,172 drawn rows name another province than their line\'s halfway point');
});

test('a record belongs to every province its drawn line passes, its halfway province first among equals (0.2.0)', () => {
  for (const x of sections) {
    if (x.provinceCode) assert.ok(x.provinceCodes.includes(x.provinceCode), `${x.id}: the halfway province is one it passes`);
    assert.equal(new Set(x.provinceCodes).size, x.provinceCodes.length, `${x.id}: no province twice`);
  }
  const multi = sections.filter(x => x.provinceCodes.length > 1);
  assert.equal(multi.length, 533, 'snapshot 2026-12-05 (0.5.0, BMA map lines back): 533 of 18,091 drawn records pass more than one province (522 of 6,794 while the map was withheld)');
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

test('traffic-monthly.json (T-35): the city’s table, a zero written as not counted, never 0', () => {
  const d = JSON.parse(readFileSync(new URL('../data/traffic-monthly.json', import.meta.url), 'utf8'));
  const p = d.pattaya;
  assert.equal(p.meta.source.sha256, 'ae850f9b224ccde1356d6d94e36e92a8be0d6ec6b81727be42bdc85d83bcc255');
  assert.match(p.meta.source.license, /Open Data Common/);
  assert.deepEqual(p.meta.years, [2024, 2025]);
  assert.equal(p.rows.length, 31);
  const values = p.rows.flatMap(r => p.meta.years.flatMap(y => r.years[y]));
  assert.equal(values.length, 744);
  assert.ok(values.every(v => v === null || (Number.isInteger(v) && v > 0)), 'a count or null: no zero');
  assert.equal(values.filter(v => v === null).length, p.meta.notCounted.zeros);
  assert.equal(p.meta.notCounted.zeros, 456);
  assert.deepEqual([p.meta.notCounted.meaning, p.meta.notCounted.evidence], ['ไม่ได้นับ', 'Owner-stated']);
});

test('traffic-monthly.json (T-36): DOH’s motorway toll plazas, the nine files of 2560–2568 by SHA-256, a month per row', () => {
  const d = JSON.parse(readFileSync(new URL('../data/traffic-monthly.json', import.meta.url), 'utf8'));
  const m = d.motorway, build = readFileSync(new URL('../scripts/build-data.py', import.meta.url), 'utf8');
  assert.equal(m.meta.source.url, 'https://opendata.doh.go.th/dataset/traffic-motorway');
  assert.equal(m.meta.source.license, 'License not specified');
  assert.deepEqual([m.meta.reuse.decision, m.meta.reuse.evidence], ['D-06', 'Owner-stated'], 'no reuse terms: the owner’s decision');
  assert.deepEqual(m.meta.years, [2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025]);
  assert.equal(m.meta.files.length, 9);
  for (const f of m.meta.files) assert.ok(build.includes(f.sha256), `${f.file}: the build checks its SHA-256`);
  assert.equal(m.rows.length, 17, 'snapshot: 13 plazas of motorway 7 and 4 of motorway 9');
  assert.ok(m.rows.every(r => ['7', '9'].includes(r.route) && r.id === `${r.route}:${r.name}`));
  const values = m.rows.flatMap(r => Object.values(r.years).flat());
  assert.ok(values.every(v => v === null || (Number.isInteger(v) && v > 0)), 'a count or null (a month not in the file)');
  assert.equal(values.filter(v => v !== null).length, m.meta.values);
  assert.equal(m.meta.values, m.meta.files.reduce((s, f) => s + f.rows, 0), 'every row of every file is one value');
  const full2025 = m.rows.filter(r => (r.years['2025'] || []).every(v => v !== null) && r.years['2025']?.length === 12);
  assert.equal(full2025.length, 16, 'snapshot: 16 plazas with all twelve months of 2568');
  assert.ok(!/drive\.google|docs\.google|\/home\/|\/Users\//.test(JSON.stringify(d)), 'no Drive link or local path');
});

