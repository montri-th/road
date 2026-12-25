/**
 * CityMETER · Road — Bangkok's own traffic counts on its roads (0.9.0). Pure: no DOM access, no map.
 *
 * Owner, 2026-12-25 13:11 (VERBATIM): “เพิ่ม sources ให้ครับ … ช่วยปรับปรุง web demo และ sheet และ publish”, with the
 * survey pages of สำนักการจราจรและขนส่ง กรุงเทพมหานคร (สจส.). data/bma-traffic.json (scripts/build-bma-counts.py, schema
 * citymeter-road-bma-traffic/1) reads them on the lines of the BMA road map and on the DRR's river bridges:
 *   counted   the vehicles of one survey day, 07.00–19.00, without motorcycles. A line shows one real survey with its
 *             date (of each place on it the latest, of those the middle one by size) and lists the others;
 *   filled    a main city road with no survey: a level (one of five bands) and an 80% range, never one number, or the
 *             reason it has none. Lanes of the district offices are not estimated: the test did not pass for them;
 *   tenYear   one count a year at the same junctions, 2559–2568, from the department's yearly book;
 *   grade     tunnels and flyovers, which the count at a junction leaves out (the department's own note);
 *   stretches the pieces of the map's drawing each record speaks of (0.9.7): the BMA map gives every record of a road's
 *             name the same drawing, with stretches kilometres apart, and a count stands only for the one it was made on;
 *   notes     a remark on a line (0.9.9): why a street that was surveyed has no count, or what its count may leave out.
 *
 * A fourth series of its own: twelve hours of one day are not the vehicles per day of DOH and DRR (beside DOH's own
 * averages on the same roads the ratio runs from 0.3 to 0.9), so nothing is converted or compared across.
 * A count at the end of a road holds only the vehicles entering the junction: said as “อย่างน้อย” and never ranked.
 */
import {FAMILIES, classColors, inkFor} from './scales.js';
import {LEVEL_FILLS, levelLabel} from './estimates.js';
import {thaiDate} from './model.js';
import {LANG} from './shell/i18n.js';

export const BMA_TRAFFIC_URL = 'data/bma-traffic.json';
export const BMA_TRAFFIC_SCHEMA = 'citymeter-road-bma-traffic/1';
/** The colour scale starts here: a handful of alleys below it would push every road into the ramp's dark half. */
export const SCALE_FLOOR = 100;
/** Fewer · about the same · more than the same place counted before (LDS anomaly, its three exact class samples). */
const CHANGE_FILLS = Object.freeze(classColors(3, FAMILIES.anomaly));

const NUMBER = new Intl.NumberFormat('th-TH', {maximumFractionDigits: 0});
const DECIMAL = new Intl.NumberFormat('th-TH', {minimumFractionDigits: 1, maximumFractionDigits: 1});
const num = n => NUMBER.format(n);
const share = n => DECIMAL.format(n);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const UNIT = 'คัน/12 ชม.';
/** A name as the source writes it: kept Thai on the English page. */
const thai = v => `<span lang="th" translate="no">${esc(v)}</span>`;

const records = table => (table?.rows || []).map(row => Object.fromEntries((table.fields || []).map((f, i) => [f, row[i] ?? null])));
const pushTo = (map, key, value) => { if (!map.has(key)) map.set(key, []); map.get(key).push(value); };

/**
 * data/bma-traffic.json → {meta, rows, byLine, byId, cells, years, ten, tenByLine, tenByPlace, grade, gradeByPlace, stretches, notes}.
 *   rows    one row per count shown (lines that show the same survey share it, as a DRR route's lines do), busiest
 *           first: {id, ids, v, rank, n, place, date, survey, end, bridge}. A bridge outside the page's lines has no id.
 *   byLine  Map(record id → {v, date, survey, place, spots, end, history, name, bridge})
 *   byId    Map(record id → a filled-in row), the shape js/estimates.js reads
 *   cells   Map(rank → the six class values), for js/mix.js
 *   notes   Map(record id → {text, survey: the survey to open, or ''})
 * A file of another schema or of another road.json is refused; the page then shows its other three series.
 */
export function decodeBmaTraffic(raw, {roadBuilt = ''} = {}) {
  const meta = raw?.meta;
  if (!meta || meta.schema !== BMA_TRAFFIC_SCHEMA) throw new Error('bma-traffic: unknown schema');
  if (roadBuilt && meta.roadBuilt !== roadBuilt) throw new Error('bma-traffic: built for another road.json');
  if (!Array.isArray(meta.levels) || meta.levels.length !== LEVEL_FILLS.length) throw new Error('bma-traffic: unexpected shape');
  const names = raw.surveys || {};
  const history = list => (list || []).map(([survey, date, v, end]) => ({survey, date, v, end: Boolean(end), name: names[survey] || ''}));
  const byLine = new Map(), groups = new Map();
  const put = (key, id, count) => {
    let g = groups.get(key);
    if (!g) groups.set(key, g = {...count, ids: []});
    if (id) g.ids.push(id);
  };
  for (const c of records(raw.counted)) {
    if (!(Number.isFinite(c.v) && c.v > 0 && c.date)) continue;     // a count states its day; 0 is not a road's traffic
    const line = {v: c.v, date: c.date, survey: c.survey, place: c.place || c.survey, spots: c.spots || 1, end: Boolean(c.end), name: names[c.survey] || '', cells: c.cells, history: history(c.history), bridge: null};
    byLine.set(c.id, line);
    put(`${c.survey}|${c.v}`, c.id, line);
  }
  for (const b of raw.bridges || []) {
    const line = {v: b.v, date: b.date, survey: b.survey, place: '', spots: 1, end: false, name: b.name, cells: b.cells, history: history(b.history), bridge: b};
    for (const id of b.ids || []) byLine.set(id, line);
    if (b.ids?.length) for (const id of b.ids) put(b.name, id, line);
    else put(b.name, '', line);
  }
  // A road counted only where it ends stands after every road counted both ways: its number is a lower bound.
  const rows = [...groups.values()].sort((a, b) => Number(a.end) - Number(b.end) || b.v - a.v || String(a.ids[0]).localeCompare(String(b.ids[0])))
    .map((g, i) => ({id: g.ids[0] || null, ids: g.ids, v: g.v, rank: i + 1, date: g.date, survey: g.survey, end: g.end, bridge: Boolean(g.bridge), n: g.bridge ? g.name : '', place: g.bridge ? '' : g.name, cells: g.cells}));
  const cells = new Map(rows.map(r => [r.rank, r.cells]));
  for (const r of rows) { delete r.cells; for (const id of r.ids) byLine.set(id, {...byLine.get(id), rank: r.rank}); }
  const byId = new Map();
  for (const f of records(raw.filled)) {
    if (byLine.has(f.id)) continue;                                  // never on a line with a count
    if (f.tier === 3 && !(Number.isInteger(f.level) && f.level >= 0 && f.level < LEVEL_FILLS.length && Number.isFinite(f.low) && Number.isFinite(f.high))) continue;
    if (f.tier === 3 || f.tier === 0) byId.set(f.id, f);
  }
  const ten = records(raw.tenYear), tenByLine = new Map(), tenByPlace = new Map(), grade = raw.grade || [], gradeByPlace = new Map();
  for (const r of ten) { for (const id of r.lines || []) pushTo(tenByLine, id, r); if (r.place) pushTo(tenByPlace, r.place, r); }
  for (const g of grade) for (const p of g.places || []) pushTo(gradeByPlace, p, g);
  const stretches = records(raw.stretches).filter(x => x.id && Array.isArray(x.pieces) && x.pieces.length && Array.isArray(x.c));
  const notes = new Map(records(raw.notes).filter(x => meta.notes?.[x.note]).map(x => [x.id, {text: meta.notes[x.note], survey: x.survey || ''}]));
  return {meta, rows, byLine, byId, cells, ranked: rows.filter(r => !r.end).length, years: raw.tenYear?.years || [], ten, tenByLine, tenByPlace, grade, gradeByPlace, stretches, notes};
}

/** A record of the source, not a stretch the page adds (placeStretches): what the page's counts of lines count. */
export const isRecord = s => !s.stretchOf;

/**
 * One line, one stretch of road (0.9.7). A record whose drawing holds several stretches takes its own: `pieces` (which
 * parts of its row in data/lines-bma.json), the point halfway along it, `stretch` {km, n: stretches in the drawing}.
 * Returns the stretches no record speaks of, as lines to stand after the records: the road's name and keeper, no from–to,
 * width or district, and `stretchOf` the record whose drawing it is.
 */
export function placeStretches(sections, bma) {
  const byId = new Map(sections.map(s => [s.id, s])), extra = [];
  for (const x of bma?.stretches || []) {
    const s = byId.get(x.of || x.id);
    if (!s) continue;
    const own = {pieces: x.pieces, lng: x.c[0], lat: x.c[1], stretch: {km: x.km, n: x.n}};
    if (!x.of) { Object.assign(s, own); continue; }
    extra.push({...s, ...own, id: x.id, index: sections.length + extra.length, stretchOf: s.id, aadt: [], lengthKm: null, fromRef: '', toRef: '',
      bmaDistrict: '', widthM: null, surfaceWidthM: null, lanes: null, surface: '', mapType: '', registryNames: 0});
  }
  return extra;
}

/** What the page's series switch, legend, chart and table read about this series (js/app.js seriesMeta). */
export function bmaSeriesMeta(bma) {
  const s = bma.meta.series;
  return {...s, min: Math.max(SCALE_FLOOR, s.min), floor: s.min < SCALE_FLOOR, rows: bma.ranked, repeat: bma.meta.tests?.repeat?.medianDifferencePct ?? null,
    rowsById: new Map(bma.rows.flatMap(r => r.ids.map(id => [id, r])))};
}

/** The class contract of the survey table in the form js/mix.js reads (all six classes inside the source total). */
export function bmaClassInfo(bma) {
  const {series: s} = bma.meta;
  return {dataset: s.title, source: s.provider, date: {year: s.year, fiscal: false}, boundary: s.grain, unit: s.unit, total: bma.meta.classTotal,
    classes: bma.meta.classes.map(c => ({column: c.column, level1: c.level1, inSourceTotal: true, fit: c.fit}))};
}

/** “2566–2569” — the years a line was counted in. */
const yearsOf = dates => { const y = [...new Set(dates.map(d => Number(d.slice(0, 4)) + 543))].sort(); return y.length > 1 ? `${y[0]}–${y[y.length - 1]}` : String(y[0] ?? ''); };
const chip = fill => (fill ? `<i class="volume-chip" style="background:${esc(fill.fill)};color:${esc(fill.ink)}" aria-hidden="true"></i>` : '');
const dashed = level => `<i class="volume-chip is-estimate" style="--level:${LEVEL_FILLS[level]}" aria-hidden="true"></i>`;

/** Where the number comes from: dataset · source · survey day · boundary, and what one survey is worth. */
function countSource(bma, line) {
  const m = bma.meta, t = m.tests || {};
  const where = line.bridge ? 'สะพานนี้ รวมสองทิศทาง' : line.end ? 'รถที่เข้าทางแยกจากปลายถนนนี้' : 'รถบนถนนนี้ที่จุดสำรวจ ไม่รวมรถบนสะพานข้ามแยกและในอุโมงค์';
  return `<details class="estimate-more"><summary>ที่มาและวิธีอ่าน</summary>
      <p class="hint">ชุดข้อมูล: ${esc((line.bridge ? m.bridgeSource?.title : m.series.title) || '')} · แหล่ง: ${esc(m.series.provider || '')} · วันที่: ${esc(thaiDate(line.date))} · ขอบเขต: ${where}</p>
      ${t.repeat && t.along ? `<p class="hint">นับที่จุดเดิมคนละวันต่างกันค่ากลาง ${num(t.repeat.medianDifferencePct)}% (${num(t.repeat.pairs)} คู่) · นับที่จุดอื่นบนแนวเดียวกันต่างกันค่ากลาง ${num(t.along.medianDifferencePct)}% (${num(t.along.pairs)} คู่)</p>` : ''}
      ${t.againstDoh ? `<p class="hint">12 ชั่วโมงของวันเดียวไม่ใช่ปริมาณต่อวันของ ทล. และ ทช.: บนถนนเดียวกัน 80% ของ ${num(t.againstDoh.pairs)} คู่ได้สัดส่วน ${t.againstDoh.low.toFixed(2)}–${t.againstDoh.high.toFixed(2)} จึงไม่แปลงและไม่เทียบข้ามชุด</p>` : ''}
    </details>`;
}

/** The surveys of a line, latest first; a survey of the monthly files opens its own panel. */
function historyList(line) {
  const h = line.history || [];
  if (h.length < 2) return '';
  const same = h.filter(x => x.end === line.end), values = same.map(x => x.v);
  const which = line.spots > 2 ? `ใช้ครั้งล่าสุดของแต่ละจุด แล้วแสดงจุดที่ได้ยอดกลางจาก ${num(line.spots)} จุด` : 'ที่แสดงคือครั้งล่าสุด';
  const row = x => {
    const text = `<span>${thai(x.name || x.survey)}<small><span>${esc(thaiDate(x.date))}</span>${x.end && !line.end ? ' · <span>เฉพาะรถที่เข้าแยก</span>' : ''}</small></span><span class="data-number">${x.end ? '≥' : ''}${num(x.v)}</span>`;
    const now = x.survey === line.survey ? ' is-current' : '';
    return /^\d{6}-\d{2,3}$/.test(x.survey) ? `<li><button type="button" class="survey-row${now}" data-action="select-junction" data-id="${esc(x.survey)}">${text}</button></li>` : `<li><div class="survey-row is-static${now}">${text}</div></li>`;
  };
  return `<p class="volume-meta">นับ ${num(same.length)} ครั้ง (${yearsOf(same.map(x => x.date))}) ได้ ${num(Math.min(...values))}–${num(Math.max(...values))} ${UNIT} · ${which}</p>
      <details class="estimate-more"><summary>ทุกครั้งที่นับ ${num(h.length)} ครั้ง</summary><ul class="survey-list">${h.map(row).join('')}</ul></details>`;
}

/** Tunnels and flyovers at the place of a count: their vehicles stand beside it, never added to it. */
function gradeNote(list = []) {
  return list.map(g => `<p class="hint">ไม่รวมรถที่ใช้ ${thai(g.name)}<span>: นับแยกได้ ${num(g.v)} ${UNIT} เมื่อ ${esc(thaiDate(g.date))}</span></p>`).join('');
}

/** Counts of one place further apart than this are said so (the build's meta.change.unclearOver; a test holds them equal). */
const APART = 2;

/** The change between the first and the last count of a ten-year row, against how far two counts of one place differ. */
function changeOf(row, years, noise = 13) {
  const at = years.map((y, i) => [y, row.values[i]]).filter(([, v]) => Number.isFinite(v));
  if (at.length < 2) return null;
  const [from, a] = at[0], [to, b] = at[at.length - 1], pct = Math.round((b / a - 1) * 100);
  const mid = medianOf(at.map(([, v]) => v)), odd = [at[0], at[at.length - 1]].find(([, v]) => v > APART * mid || v < mid / APART);
  return {from, a, to, b, pct, n: at.length, beyond: b / a > 1 + noise / 100 || b / a < 1 / (1 + noise / 100), odd: odd ? odd[0] : null};
}

/** What a column of the ten-year chart stands for: its year and count, and the survey itself where its file is here. */
export function tenYearReadout({year, v, survey = ''}) {
  return `<span>ปี ${esc(year)}</span> <b class="data-number">${num(Number(v))}</b> <span>${UNIT}</span>${survey ? ` · <button type="button" class="link-button" data-action="select-junction" data-id="${esc(survey)}">ดูการสำรวจครั้งนั้น</button>` : ''}`;
}

/** One count a year at one place, 2559–2568: a column per year (a gap = not counted that year), then the change in words. */
export function tenYearChart(bma, row, {fillFor = () => null, title = ''} = {}) {
  const c = changeOf(row, bma.years, bma.meta.tests?.repeat?.medianDifferencePct);
  if (!c) return '';
  const max = Math.max(...row.values.filter(Number.isFinite));
  const cols = bma.years.map((y, i) => { const v = row.values[i], year = `<small>${String(LANG === 'en' ? y - 543 : y).slice(2)}</small>`;       // digits alone are not translated
    return Number.isFinite(v)
      ? `<button type="button" class="ten-col" data-action="ten-year" data-id="${y}" data-v="${v}" data-survey="${esc(row.surveys?.[y] || '')}" aria-pressed="false" aria-label="ปี ${y} ${num(v)} ${UNIT}"><i style="height:${Math.max(4, Math.round((v / max) * 100))}%;background:${esc(fillFor(v, 'bma')?.fill || '')}"></i>${year}</button>`
      : `<span class="ten-col is-none" title="ปี ${y} ไม่ได้นับ"><i></i>${year}</span>`; }).join('');
  const table = bma.years.map((y, i) => `<tr><th scope="row">ปี ${y}</th><td class="data-number">${Number.isFinite(row.values[i]) ? num(row.values[i]) : 'ไม่ได้นับ'}</td></tr>`).join('');
  return `<figure class="ten-year"><figcaption>${title || thai(row.junction)}</figcaption>
      <div class="ten-bars" role="group" aria-label="ยอดนับรายปี">${cols}</div>
      <p class="volume-meta ten-readout" aria-live="polite"><span>ปี ${c.from}</span> <b class="data-number">${num(c.a)}</b> → <span>ปี ${c.to}</span> <b class="data-number">${num(c.b)}</b> <span>(${signed(c.pct)}${c.beyond ? '' : ' ไม่เกินค่ากลางของความต่างเมื่อนับคนละวัน'})</span></p>
      ${c.odd ? `<p class="hint">ยอดปี ${c.odd} ต่างจากยอดกลางของจุดนี้เกิน ${APART} เท่า</p>` : ''}
      <details class="estimate-more"><summary>ตัวเลขรายปี</summary><table class="mix-table"><tbody>${table}</tbody></table></details></figure>`;
}

/** The ten-year columns of a line: the place its number comes from first, the other places of the line folded. */
function tenYearBlock(bma, id, line, fillFor) {
  const rows = (bma.tenByLine.get(id) || []).filter(r => changeOf(r, bma.years))
    .sort((a, b) => Number(b.place === line.place) - Number(a.place === line.place) || b.values.filter(Boolean).length - a.values.filter(Boolean).length);
  if (!rows.length) return '';
  const [first, ...rest] = rows;
  return `<div class="ten-block"><p class="mix-title"><span>10 ปีที่จุดเดิม</span> <span class="hint">${UNIT} · นับปีละหนึ่งวัน</span></p>
      ${tenYearChart(bma, first, {fillFor})}
      ${rest.length ? `<details class="estimate-more"><summary>อีก ${num(rest.length)} จุดบนแนวนี้</summary>${rest.map(r => tenYearChart(bma, r, {fillFor})).join('')}</details>` : ''}
      <p class="hint">แหล่ง: หนังสือสถิติจราจร ปี 2568 ของ สจส. · ช่องว่างคือปีที่ไม่ได้นับ</p></div>`;
}

/** The remark on a line, with the survey it speaks of. */
function noteLine(bma, id) {
  const n = bma.notes.get(id);
  return n ? `<p class="hint"><span>${esc(n.text)}</span>${n.survey ? ` · <button type="button" class="link-button" data-action="select-junction" data-id="${esc(n.survey)}">ดูการสำรวจครั้งนั้น</button>` : ''}</p>` : '';
}

/** The traffic card of a line with a count: its number, day and place first, then ten years, the other surveys, the source. */
export function bmaCountCard(bma, id, {fillFor = () => null, mix = ''} = {}) {
  const line = bma?.byLine.get(id);
  if (!line) return '';
  const place = line.bridge
    ? (line.bridge.directions?.length ? `<p class="volume-meta">${line.bridge.directions.map(d => `${thai(d.name)} <span class="data-number">${num(d.v)}</span>`).join(' · ')}</p>` : '<p class="volume-meta">รวมสองทิศทางของสะพาน</p>')
    : `<p class="volume-meta"><span>นับที่</span> <button type="button" class="link-button" data-action="select-junction" data-id="${esc(line.survey)}">${thai(line.name || line.survey)}</button></p>`;
  return `<section class="volume-card" aria-label="ปริมาณจราจร">
      <p class="eyebrow">ปริมาณจราจร · สจส. นับ ${esc(thaiDate(line.date))}</p>
      <p class="volume-number">${chip(fillFor(line.v, 'bma'))}${line.end ? '<span class="at-least">อย่างน้อย</span>' : ''}<strong class="data-number">${num(line.v)}</strong><span>${UNIT}</span></p>
      <p class="volume-meta">7.00–19.00 น. วันเดียว ไม่นับจักรยานยนต์${line.end ? '' : ` · อันดับ <strong class="data-number">${num(line.rank)}</strong> จาก ${num(bma.ranked)}`}</p>
      ${line.end ? '<p class="hint">จุดนับอยู่ปลายถนน ตารางจึงมีเฉพาะรถที่เข้าทางแยกจากถนนนี้ ไม่รวมรถที่ออกจากแยกเข้าถนนนี้</p>' : ''}${noteLine(bma, id)}
      ${place}${gradeNote((bma.gradeByPlace.get(line.place) || []).filter(g => g.lines.includes(id)))}${historyList(line)}
      ${tenYearBlock(bma, id, line, fillFor)}
      ${mix}
      ${countSource(bma, line)}
    </section>`;
}

/** What stands above or below a surveyed junction, for its own panel. */
export function gradeBlock(bma, place) {
  const list = bma?.gradeByPlace.get(place) || [];
  if (!list.length) return '';
  return `<section class="panel-section" aria-labelledby="grade-title"><div class="section-heading"><h3 id="grade-title">สะพานข้ามแยกและอุโมงค์ที่แยกนี้</h3><span class="hint">${UNIT}</span></div>
      <ul class="survey-list">${list.map(g => `<li><div class="survey-row is-static"><span>${thai(g.name)}<small>${g.road ? `${thai(g.road)} · ` : ''}<span>${esc(thaiDate(g.date))}</span></small></span><span class="data-number">${num(g.v)}</span></div></li>`).join('')}</ul>
      <p class="hint">สจส. นับแยกคนละวัน ยอดของทางแยกข้างบนไม่รวมรถเหล่านี้</p></section>`;
}

/** The ten-year columns of a surveyed junction, one per road the yearly book lists there. */
export function tenYearPlace(bma, place, {fillFor = () => null} = {}) {
  const rows = (bma?.tenByPlace.get(place) || []).filter(r => changeOf(r, bma.years));
  if (!rows.length) return '';
  return `<section class="panel-section" aria-labelledby="ten-title"><div class="section-heading"><h3 id="ten-title">10 ปีที่แยกนี้</h3><span class="hint">${UNIT} · นับปีละหนึ่งวัน</span></div>
      ${rows.map(r => tenYearChart(bma, r, {fillFor, title: thai(r.road)})).join('')}
      <p class="hint">แหล่ง: หนังสือสถิติจราจร ปี 2568 ของ สจส. · ช่องว่างคือปีที่ไม่ได้นับ</p></section>`;
}

const medianOf = list => { const s = [...list].sort((a, b) => a - b), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };

/**
 * Main-road places of the yearly book counted in both spans (meta.change: 2559–2562 and 2566–2568), in three groups by
 * the middle count of each span: fewer, about as many, more. “About as many” is within the difference two counts of
 * one place usually have (meta.change.noisePct). A fourth group cannot be told (0.9.1): its counts within one span are
 * more than meta.change.unclearOver times apart, so the middle of the span may be the slip of one year.
 */
export function changeGroups(bma) {
  const c = bma?.meta.change, out = [[], [], [], []];
  if (!c) return out;
  const counts = (row, [from, to]) => row.values.filter((v, i) => Number.isFinite(v) && v > 0 && bma.years[i] >= from && bma.years[i] <= to);
  const apart = list => Math.max(...list) > c.unclearOver * Math.min(...list);
  const steady = 1 + c.noisePct / 100;
  for (const row of bma.ten) {
    const a = counts(row, c.from), b = counts(row, c.to);
    if (!a.length || !b.length) continue;
    if (apart(a) || apart(b)) { out[3].push({row, a, b, pct: 0}); continue; }
    const before = medianOf(a), after = medianOf(b), x = after / before;
    out[x < 1 / steady ? 0 : x > steady ? 2 : 1].push({row, before, after, pct: 100 * (x - 1)});
  }
  for (const g of out) g.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
  return out;
}

const signed = pct => `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${num(Math.abs(pct))}%`;

/**
 * Ten years at the same places (the Bangkok view): how many main-road places count fewer, about as many and more
 * vehicles in 2566–2568 than in 2559–2562, each group opening its places, and a place opening its own ten years
 * (0.9.1: the road's card leads with one place of the road, often another one). One day a year per place; the table
 * does not say why.
 */
export function bmaChangeBlock(bma) {
  const c = bma?.meta.change;
  if (!c?.places) return '';
  const groups = changeGroups(bma), words = ['น้อยลง', 'ใกล้เคียงเดิม', 'มากขึ้น', 'ยังบอกไม่ได้'], span = ([a, b]) => `${a}–${b}`;
  const range = list => (list.length > 1 ? `${num(Math.min(...list))}–${num(Math.max(...list))}` : num(list[0]));
  const place = ({row, before, after, a, b, pct}) => {
    const text = `<span>${thai(row.road)} · ${thai(row.junction)}<small><span class="data-number">${a ? range(a) : num(before)}</span> → <span class="data-number">${b ? range(b) : num(after)}</span></small></span>${a ? '' : `<span class="data-number">${signed(pct)}</span>`}`;
    return `<li>${row.place ? `<button type="button" class="survey-row" data-action="select-junction" data-id="${esc(row.place)}" data-show="ten">${text}</button>` : `<div class="survey-row is-static">${text}</div>`}</li>`;
  };
  return `<section class="panel-section change-block" aria-labelledby="change-title">
    <div class="section-heading"><h3 id="change-title">รถบนถนนสายหลักของ กทม. ในรอบ 10 ปี</h3><span class="hint">${num(c.places)} จุดเดิม</span></div>
    <p class="volume-number"><strong class="data-number">${c.medianPct < 0 ? '−' : '+'}${share(Math.abs(c.medianPct))}%</strong><span>ค่ากลางของจุดเดิม</span></p>
    <p class="volume-meta">ยอดนับ 12 ชม. ปี ${span(c.to)} เทียบปี ${span(c.from)}</p>
    <div class="change-bar" role="group" aria-label="จุดเดิมแบ่งตามการเปลี่ยนแปลง">${groups.slice(0, 3).map((g, i) => `<button type="button" style="flex-grow:${g.length};background:${CHANGE_FILLS[i]};color:${inkFor(CHANGE_FILLS[i])}" data-action="change-group" data-id="${i}" aria-label="${words[i]} ${num(g.length)} จุด"><span class="data-number">${num(g.length)}</span></button>`).join('')}</div>
    ${groups.map((g, i) => !g.length ? '' : `<details class="change-group" data-group="${i}"><summary>${CHANGE_FILLS[i] ? `<i class="change-mark" style="background:${CHANGE_FILLS[i]}" aria-hidden="true"></i>` : '<i class="change-mark is-none" aria-hidden="true"></i>'}<span>${words[i]} <b class="data-number">${num(g.length)}</b> จุด</span></summary><ul class="survey-list">${g.map(place).join('')}</ul></details>`).join('')}
    <p class="hint">ใกล้เคียงเดิม = ต่างกันไม่เกิน ${num(c.noisePct)}% ซึ่งเป็นค่ากลางของความต่างเมื่อนับจุดเดิมคนละวัน (ครึ่งหนึ่งต่างกันมากกว่านี้)${groups[3].length ? ` · ยังบอกไม่ได้ = ยอดในช่วงปีเดียวกันต่างกันเกิน ${num(c.unclearOver)} เท่า` : ''} · นับปีละหนึ่งวันต่อจุด ไม่รวมสะพานข้ามแยกและอุโมงค์ · ตารางไม่บอกสาเหตุ · แหล่ง: หนังสือสถิติจราจร ปี 2568 ของ สจส.</p>
  </section>`;
}

/** A line of the BMA map with no count: its estimate (level and range), or why it has none. */
export function bmaFilledCard(bma, section) {
  if (!bma || !section) return '';
  const m = bma.meta, row = bma.byId.get(section.id);
  if (!row || row.tier === 0 || m.publish?.works !== true) {
    const why = m.basis?.[row?.basis] || m.basis?.district || '';
    return `<section class="volume-card is-empty" aria-label="ปริมาณจราจร"><p class="eyebrow">ปริมาณจราจร · ยังไม่ประมาณ</p>${noteLine(bma, section.id)}<p class="hint">${esc(why)}</p></section>`;
  }
  const g = m.groups?.[row.group];
  return `<section class="volume-card is-estimate" aria-label="ปริมาณจราจรโดยประมาณ">
      <p class="eyebrow">ปริมาณจราจร · ประมาณการ ไม่ใช่ยอดนับ</p>
      <p class="volume-number">${dashed(row.level)}<strong class="data-number">${esc(levelLabel(m, row.level))}</strong><span>${UNIT}</span></p>
      <p class="volume-meta">ช่วงที่เป็นไปได้ ${Math.round((m.range || 0.8) * 100)}%: ${num(row.low)}–${num(row.high)} ${UNIT} · 7.00–19.00 น. ไม่นับจักรยานยนต์</p>
      <details class="estimate-more"><summary>ที่มาและผลทดสอบ</summary>
        ${g ? `<p class="hint">ทดสอบโดยซ่อนยอดจริงของ ${num(g.lines)} แนวลักษณะเดียวกัน: ตรงระดับ ${share(g.sameLevelPct)}% · คลาดไม่เกิน 1 ระดับ ${share(g.within1LevelPct)}%</p>` : ''}
        ${m.around?.[row.around] ? `<p class="hint">สิ่งที่ใช้ประมาณ: ${esc(m.around[row.around])}</p>` : ''}
        <p class="hint">ชุดข้อมูล: CityMETER Road ชั้นค่าที่เติม · แหล่ง: ${esc(m.basis?.model || '')} (สจส. ${esc(m.series.period || '')}) · คำนวณ ${esc(thaiDate(m.built))} · ขอบเขต: แนวนี้</p>
      </details>
    </section>`;
}

/** The BMA lines of a scope by what their value is; the two offices apart (only main city roads are estimated). */
export function bmaCoverage(bma, scope, {drawn = () => true, works = 'สำนักการโยธา'} = {}) {
  if (!bma) return null;
  const out = {unit: 'ถนนสายหลักของ กทม.', unitName: 'แนว', total: 0, counted: 0, carried: 0, estimated: 0, none: 0, countedWord: 'มียอดนับของ สจส.', district: {total: 0, counted: 0}};
  for (const s of scope) {
    if (s.kind !== 'bma' || !isRecord(s) || !drawn(s)) continue;
    const has = bma.byLine.has(s.id);
    if (s.unit !== works) { out.district.total += 1; if (has) out.district.counted += 1; continue; }
    out.total += 1;
    if (has) out.counted += 1;
    else if (bma.byId.get(s.id)?.tier === 3 && bma.meta.publish?.works === true) out.estimated += 1;
    else out.none += 1;
  }
  return out;
}
