/**
 * Road · readings over several years (time-series plan TS-20), read with the shared trend module (citymeter-shell,
 * js/shell/trend.js) the way every demo reads a series. Three readings, each in its own place:
 *
 *   plazas    DOH's monthly counts at the toll plazas of motorways 7 and 9, 2017–2025 (data/traffic-monthly.json, the
 *             table T-36 already reads), one plaza at a time in the time view: a plaza's count is never a route's volume
 *             and never added to another plaza's (the plazas in the table differ from year to year, 9 to 16). The unit on
 *             screen is คัน-ครั้ง, vehicle passages: the source's “คันต่อเดือน” counts every pass, not distinct vehicles.
 *             A month missing from a year's file is no_data, never 0. Read month on month (the latest 12 months against
 *             the 12 before); with the line the latest complete year against 2019, the last year before COVID-19, when
 *             both are complete; and a note that 2020–2021 were the pandemic's years whenever the window covers them.
 *   lengths   the network lengths the OTP reports by category, 2017–2025 (data/road.json `measures`), one category at a
 *             time in the length view: an official aggregate of one source, one year apart from another, never added
 *             across categories nor to the lengths of the lines on the map (DATA_METHOD §2, §8, §16).
 *   vehicles  new vehicle registrations (types 1–3) by month in the province in view and the country, CityMETER ·
 *             Administrative Area's shared file read by its address beside this page (time-series plan OD-T7): the file
 *             is optional, and a site that does not carry it does not offer the section.
 * The plaza and length readings are put together here from files the page already holds, in the trend file shape
 * (`citymeter-trend/1`); no production call and no second copy of a number.
 */
import {summaryText, chartHtml, badgeHtml, tableHtml, chipsHtml, chipsOf, windowOf, direction, compactText, pctText, dateLabel, isMeasured, TREND_SCHEMA} from './shell/trend.js';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const be = y => Number(y) + 543;
const yearText = (y, e) => String(e ? Number(y) : be(y));

/** The address of the shared new-vehicle file of Administrative Area, relative to this page (its own directory). */
export const VEHICLES_FILE = '../administrativearea/data/trend/vehicles-new.json';
/** The last year before COVID-19 (Thailand's first cases, January 2020) and the pandemic's years in the plaza tables. */
export const BEFORE_COVID = 2019;
export const COVID_YEARS = Object.freeze([2020, 2021]);

const PLAZA_MEASURE = Object.freeze({id: 'motorway-plaza-passages', th: 'รถผ่านด่าน', en: 'Toll plaza passages', unit: 'คัน-ครั้ง', unitEn: 'vehicle passages',
  denominator: null, kind: 'S1', additive: false, stock: false});

/** A plaza's trend address: under the country (its boundary is DOH's intercity motorways), one per plaza of the table. */
export const plazaAt = index => `TH/T/p${index + 1}`;

/**
 * The plazas of the motorway table (`traffic-monthly.json` → motorway) as trend documents: {plazas: [{id, name, route, at,
 * doc, latestYear, latestTotal}], byId: Map, first}. `first` is the plaza with the most passages in the table's latest year
 * among those counted in all twelve of its months (the view's default).
 */
export function plazaDocs(motorway) {
  const meta = motorway?.meta || {}, src = meta.source || {};
  const plazas = [];
  (motorway?.rows || []).forEach((r, index) => {
    const years = Object.keys(r.years || {}).map(Number).filter(Number.isInteger).sort((a, b) => a - b);
    if (!years.length) return;
    const at = plazaAt(index);
    const points = [];
    for (const y of years) {
      const values = r.years[y] || [];
      for (let m = 0; m < 12; m++) {
        const v = values[m];
        const period = `${y}-${String(m + 1).padStart(2, '0')}`;
        points.push(Number.isFinite(v) ? [period, v, v === 0 ? 'measured_zero' : 'measured'] : [period, null, 'no_data']);
      }
    }
    const start = `${years[0]}-01`, end = `${years.at(-1)}-12`;
    const doc = {
      schema: TREND_SCHEMA,
      measure: {...PLAZA_MEASURE},
      source: {name: [src.provider, src.title].filter(Boolean).join(' · '), url: src.url || '', file: 'data/traffic-monthly.json', retrievedAt: src.checked || '', sha256: null,
        rights: meta.reuse?.th || ''},
      time: {mode: 'MONTH', grain: 'month', start, end, preliminaryFrom: null, calendar: 'gregorian'},
      boundary: {level: 'country', version: 'ด่านเก็บค่าธรรมเนียมของทางหลวงพิเศษหมายเลข 7 และ 9 (กรมทางหลวง)'},
      segments: [{id: 'plaza', from: start, to: end,
        definition: 'ยอดรถผ่านด่านเก็บค่าธรรมเนียมในเดือนนั้นตามตารางของกรมทางหลวง ไม่ใช่ปริมาณของทั้งสาย',
        definitionEn: 'passages counted at the toll plaza in the month, as DOH\'s table gives them; not the volume of the whole route'}],
      areas: {[at]: points},
      display: {chart: 'line', transform: 'none', scale: 'landometer-series-10-v8', question: 'รถผ่านด่านนี้แต่ละเดือนมากหรือน้อยกว่าปีก่อน',
        questionEn: 'Do more vehicles pass this plaza each month than the year before', table: true},
      direction: {rule: 'monthly-12v12', flatPct: 2, minMeasured: 22, consistency: [80, 60]},
      notes: [],
    };
    const last = years.at(-1), lastValues = r.years[last] || [];
    const complete = lastValues.length === 12 && lastValues.every(Number.isFinite);
    plazas.push({id: r.id, name: r.name, route: String(r.route || ''), at, doc, latestYear: last, latestTotal: complete ? lastValues.reduce((s, v) => s + v, 0) : null});
  });
  const latest = Math.max(...plazas.map(p => p.latestYear));
  const first = plazas.filter(p => p.latestYear === latest && p.latestTotal !== null).sort((a, b) => b.latestTotal - a.latestTotal)[0] || plazas[0] || null;
  return {plazas, byId: new Map(plazas.map(p => [p.id, p])), first: first?.id || ''};
}

/** A year's total when all twelve of its months are measured, else null (never a sum of a part of a year). */
export function yearTotal(doc, at, year) {
  const points = (doc?.areas?.[at] || []).filter(p => p[0].startsWith(`${year}-`));
  if (points.length !== 12 || !points.every(p => isMeasured(p[2]))) return null;
  return points.reduce((s, p) => s + p[1], 0);
}

/**
 * The latest complete year against 2019, the last year before COVID-19: {year, total, base, pct} or null when either year
 * is not complete (a plaza opened after 2019 has no such comparison).
 */
export function beforeCovid(doc, at) {
  const base = yearTotal(doc, at, BEFORE_COVID);
  if (base === null || !base) return null;
  const years = [...new Set((doc.areas[at] || []).map(p => Number(p[0].slice(0, 4))))].sort((a, b) => b - a);
  const year = years.find(y => y > BEFORE_COVID && yearTotal(doc, at, y) !== null);
  if (!year) return null;
  const total = yearTotal(doc, at, year);
  return {year, total, base, pct: ((total - base) / base) * 100};
}

/** “ปี 2568 รวม 6.42 ล้าน คัน-ครั้ง · ต่ำกว่าปี 2562 (ก่อนโควิด-19) 8.0% (6.98 ล้าน)”, in the page's language; '' without both years. */
export function beforeCovidText(doc, at, {lang = 'th'} = {}) {
  const c = beforeCovid(doc, at);
  if (!c) return '';
  const e = lang === 'en';
  const unit = e ? doc.measure.unitEn : doc.measure.unit;
  const r = Math.round(c.pct * 10) / 10;
  const size = pctText(r).replace(/^[+−]/, '');
  if (e) {
    const how = r === 0 ? 'the same as' : `${size} ${r > 0 ? 'above' : 'below'}`;
    return `${c.year} in all ${compactText(c.total, 'en')} ${unit} · ${how} ${BEFORE_COVID}, the last year before COVID-19 (${compactText(c.base, 'en')})`;
  }
  const how = r === 0 ? `เท่ากับปี ${be(BEFORE_COVID)} (ก่อนโควิด-19)` : `${r > 0 ? 'สูงกว่า' : 'ต่ำกว่า'}ปี ${be(BEFORE_COVID)} (ก่อนโควิด-19) ${size}`;
  return `ปี ${be(c.year)} รวม ${compactText(c.total, 'th')} ${unit} · ${how} (${compactText(c.base, 'th')})`;
}

/** Whether a window {start, end} covers a pandemic year (2020–2021): its chart then carries the note. */
export const coversCovid = w => !!w && COVID_YEARS.some(y => Number(w.start.slice(0, 4)) <= y && Number(w.end.slice(0, 4)) >= y);
export const covidNote = (lang = 'th') => (lang === 'en'
  ? '2020–2021 were the years of the COVID-19 pandemic: travel restrictions run through these months, so they are not an ordinary base for a comparison'
  : 'ปี 2563–2564 เป็นช่วงการระบาดของโควิด-19 ที่มีมาตรการจำกัดการเดินทาง เดือนในช่วงนี้จึงไม่ใช่ฐานเทียบตามปกติ');

const CATEGORY_EN = Object.freeze({'ทางหลวงแผ่นดิน': 'National highways', 'ทางหลวงพิเศษ': 'Intercity motorways', 'ทางหลวงสัมปทาน': 'Concession highways',
  'ทางหลวงชนบท': 'Rural highways', 'ทางพิเศษ': 'Expressways', 'ทางหลวงท้องถิ่น': 'Local roads'});
const AGENCY_EN = Object.freeze({'กรมทางหลวง': 'Department of Highways', 'กรมทางหลวงชนบท': 'Department of Rural Roads', 'การทางพิเศษแห่งประเทศไทย': 'Expressway Authority of Thailand',
  'กรมการส่งเสริมการปกครองท้องถิ่น': 'Department of Local Administration', 'กรุงเทพมหานคร': 'Bangkok Metropolitan Administration'});
/** The English of a source's provider and title, part by part (“a · b”); a part with no English stays as written. */
const SOURCE_EN = Object.freeze({'กองทางหลวงพิเศษระหว่างเมือง': 'Intercity Motorway Division', 'ปริมาณการจราจรบนทางหลวงพิเศษระหว่างเมือง': 'Traffic on intercity motorways (by toll plaza)',
  'สำนักงานนโยบายและแผนการขนส่งและจราจร': 'Office of Transport and Traffic Policy and Planning', 'ระยะทางถนน ปี 2560–2568': 'Road length, 2017–2025',
  'กรมการขนส่งทางบก ผ่าน thai-auto-data': 'Department of Land Transport, through thai-auto-data'});
export const sourceName = (name, lang = 'th') => (lang === 'en' ? String(name || '').split(' · ').map(p => SOURCE_EN[p] ?? AGENCY_EN[p] ?? p).join(' · ') : String(name || ''));
/** A source named for the page: its provider and title only (a research sheet's tab is method, kept for DATA_METHOD). */
const plainSource = name => String(name || '').replace(/\s*\([^)]*\)\s*$/, '');

export const categoryLabel = (c, lang = 'th') => (lang === 'en'
  ? `${CATEGORY_EN[c.category] || c.category} (${AGENCY_EN[c.agency] || c.agency})`
  : `${c.category} (${c.agency})`);

/**
 * The OTP's lengths by category as trend documents, one per category and reporting agency, for the country:
 * {cats: [{key, category, agency, doc, latest}], byKey: Map, first}. `first` is the longest category of the latest year.
 */
export function lengthDocs(measures, meta = {}) {
  const groups = new Map();
  for (const m of measures || []) {
    if (!Number.isFinite(m?.value) || !Number.isInteger(m?.yearBe)) continue;
    const key = `${m.category}|${m.agency}`;
    if (!groups.has(key)) groups.set(key, {category: m.category, agency: m.agency, rows: []});
    groups.get(key).rows.push([m.yearBe - 543, m.value]);
  }
  const cats = [...groups.values()].map((g, i) => {
    const rows = g.rows.sort((a, b) => a[0] - b[0]);
    const years = new Map(rows);
    const first = rows[0][0], last = rows.at(-1)[0];
    const points = [];
    for (let y = first; y <= last; y++) points.push(years.has(y) ? [String(y), years.get(y), years.get(y) === 0 ? 'measured_zero' : 'measured'] : [String(y), null, 'no_data']);
    const label = {category: g.category, agency: g.agency};
    const doc = {
      schema: TREND_SCHEMA,
      measure: {id: `road-length-${i + 1}`, th: `ความยาว${g.category}`, en: `Length of ${(CATEGORY_EN[g.category] || g.category).toLowerCase()}`, unit: 'กม.', unitEn: 'km',
        denominator: null, kind: 'S1', additive: false, stock: true},
      source: {name: [meta.provider, meta.title].filter(Boolean).join(' · '), url: meta.url || '', file: 'data/road.json', retrievedAt: '', sha256: null, rights: meta.license || ''},
      time: {mode: 'YEAR', grain: 'year', start: String(first), end: String(last), preliminaryFrom: null, calendar: 'gregorian'},
      boundary: {level: 'country', version: `ทั้งประเทศ · ${g.agency} ตามรายงาน`},
      segments: [{id: 'otp', from: String(first), to: String(last), definition: `ความยาว${g.category}ที่${g.agency}รายงานในตารางของ สนข.`,
        definitionEn: `length of ${(CATEGORY_EN[g.category] || g.category).toLowerCase()} the ${AGENCY_EN[g.agency] || g.agency} reports in the OTP table`}],
      areas: {TH: points},
      display: {chart: 'line', transform: 'none', scale: 'landometer-series-10-v8', question: 'โครงข่ายหมวดนี้ยาวขึ้นหรือสั้นลงตามปี',
        questionEn: 'Does this part of the network grow longer year by year', table: true},
      direction: {rule: 'yearly-first-last', flatPct: 2, consistency: [80, 60]},
      notes: [],
    };
    return {key: `c${i + 1}`, ...label, doc, latest: years.get(last), latestYear: last};
  });
  const latestYear = Math.max(...cats.map(c => c.latestYear));
  const first = cats.filter(c => c.latestYear === latestYear).sort((a, b) => b.latest - a.latest)[0] || null;
  return {cats, byKey: new Map(cats.map(c => [c.key, c])), first: first?.key || ''};
}

/** A trend document's own check of what this page relies on: the schema, one segment, every point a [period, value, state]. */
export function validTrend(doc) {
  if (!doc || doc.schema !== TREND_SCHEMA || !doc.measure?.id || !doc.time?.start || !Array.isArray(doc.segments) || !doc.segments.length) return false;
  const STATES = ['measured', 'measured_zero', 'no_data', 'out_of_scope', 'suppressed', 'not_yet'];
  return Object.entries(doc.areas || {}).every(([at, points]) => /^(TH|[A-Z]{2,4}(\/[A-Z]\/[0-9A-Za-z-]+)*)$/.test(at) && Array.isArray(points)
    && points.every(p => Array.isArray(p) && /^\d{4}(-\d{2})?$/.test(p[0]) && STATES.includes(p[2]) && (p[2] === 'measured' || p[2] === 'measured_zero' ? Number.isFinite(p[1]) : p[1] === null)
      && (p[2] !== 'measured_zero' || p[1] === 0)));
}

/** The chip a block opens with: the longest window the reading offers (ทั้งหมด), or the caller's when it fits. */
export function chipFor(doc, at, chip) {
  const ids = chipsOf(doc, at);
  return ids.includes(chip) ? chip : ids.includes('all') ? 'all' : ids[0] || 'all';
}

/**
 * One reading in the order of the module's layout: the question, the sentence, the chart, the badge, the source line,
 * the page's own lines, the table behind “ดูเป็นตาราง”, then the range chips.
 */
export function trendBlockHtml(doc, at, {chip, lang = 'th', nameOf = a => a, extra = [], source = ''} = {}) {
  const e = lang === 'en';
  const c = chipFor(doc, at, chip);
  const question = e ? doc.display?.questionEn : doc.display?.question;
  const lines = extra.filter(Boolean).map(t => `<p class="trend-notes">${esc(t)}</p>`).join('');
  return `<section class="trend" data-schema="${TREND_SCHEMA}" data-measure="${esc(doc.measure.id)}" data-scale="${esc(doc.display?.scale || 'landometer-series-10-v8')}">`
    + (question ? `<p class="trend-question">${esc(question)}</p>` : '')
    + `<p class="trend-summary">${esc(summaryText(doc, at, {chip: c, lang, nameOf}))}</p>`
    + chartHtml(doc, at, {chip: c, lang, nameOf})
    + badgeHtml(direction(doc, at, {chip: c}), {lang})
    + lines
    + (source ? `<p class="trend-source">${esc(source)}</p>` : '')
    + `<details class="trend-table-fold"><summary>${e ? 'Show as a table' : 'ดูเป็นตาราง'}</summary>${tableHtml(doc, at, {chip: c, lang, nameOf})}</details>`
    + chipsHtml(doc, at, {chip: c, lang})
    + '</section>';
}

/** The plaza switch of the time view: one chip per plaza under its route (7, 9), the chosen one pressed. */
export function plazaSwitchHtml(set, chosen, {lang = 'th'} = {}) {
  if (!set?.plazas?.length) return '';
  const e = lang === 'en';
  const routes = [...new Set(set.plazas.map(p => p.route))].sort((a, b) => Number(a) - Number(b));
  return `<div class="metric-switch time-districts time-plazas" role="group" aria-label="${e ? 'Choose a toll plaza' : 'เลือกด่าน'}">${routes.map(rt =>
    `<span class="time-plaza-route" aria-hidden="true">${e ? `M${rt}` : `ทล.พ. ${rt}`}</span>${set.plazas.filter(p => p.route === rt).map(p =>
      `<button type="button" class="chip-button" data-time-plaza="${esc(p.id)}" aria-pressed="${p.id === chosen}">${esc(p.name)}</button>`).join('')}`).join('')}</div>`;
}

/** The plaza reading of the time view: the switch, then the chosen plaza's block with the 2019 comparison and the note. */
export function plazaHtml(set, {plaza, chip, lang = 'th'} = {}) {
  const p = set?.byId?.get(plaza) || set?.byId?.get(set?.first);
  if (!p) return '';
  const e = lang === 'en';
  const c = chipFor(p.doc, p.at, chip);
  const w = windowOf(p.doc, p.at, c);
  const nameOf = () => (e ? `${p.name} (M${p.route})` : `ด่าน${p.name} (ทล.พ. ${p.route})`);
  const src = p.doc.source;
  const source = e
    ? `${p.doc.measure.en} · ${sourceName(src.name, 'en')} · ${p.doc.time.start.slice(0, 4)}–${p.doc.time.end.slice(0, 4)} · checked ${dateLabel(src.retrievedAt, 'en')}`
    : `${p.doc.measure.th} · ${src.name} · ปี ${be(p.doc.time.start.slice(0, 4))}–${be(p.doc.time.end.slice(0, 4))} · ตรวจ ${dateLabel(src.retrievedAt, 'th')}`;
  const title = `<p class="time-title"><strong>${e ? 'Several years, one plaza' : 'หลายปี ทีละด่าน'}</strong> <span>${esc(e ? '· vehicle passages a month · never added across plazas' : '· คัน-ครั้งต่อเดือน · ไม่รวมข้ามด่าน')}</span></p>`;
  return `${title}${plazaSwitchHtml(set, p.id, {lang})}`
    + trendBlockHtml(p.doc, p.at, {chip: c, lang, nameOf, source, extra: [beforeCovidText(p.doc, p.at, {lang}), coversCovid(w) ? covidNote(lang) : '']});
}

/** The category switch of the length view: one chip per category and agency, the chosen one pressed. */
export function lengthSwitchHtml(set, chosen, {lang = 'th'} = {}) {
  if (!set?.cats?.length) return '';
  const e = lang === 'en';
  return `<div class="metric-switch time-districts length-cats" role="group" aria-label="${e ? 'Choose a category' : 'เลือกหมวด'}">${set.cats.map(c =>
    `<button type="button" class="chip-button" data-length-cat="${esc(c.key)}" aria-pressed="${c.key === chosen}">${esc(categoryLabel(c, lang))}</button>`).join('')}</div>`;
}

/** The length reading of the length view: the switch, then the chosen category's block (the country, year by year). */
export function lengthHtml(set, {cat, chip, lang = 'th'} = {}) {
  const c = set?.byKey?.get(cat) || set?.byKey?.get(set?.first);
  if (!c) return '';
  const e = lang === 'en';
  const nameOf = () => (e ? 'Thailand' : 'ประเทศไทย');
  const src = c.doc.source;
  const source = e
    ? `${c.doc.measure.en} · ${sourceName(src.name, 'en')} · ${c.doc.time.start}–${c.doc.time.end} · official totals of one source, never added to the lengths of the lines on the map`
    : `${c.doc.measure.th} · ${src.name} · ปี ${be(c.doc.time.start)}–${be(c.doc.time.end)} · ยอดทางการจากแหล่งเดียว ไม่บวกกับความยาวของแนวเส้นบนแผนที่`;
  const title = `<p class="time-title"><strong>${e ? 'Year by year, one category' : 'รายปี ทีละหมวด'}</strong> <span>${esc(e ? '· km · categories as reported, never added into one total' : '· กม. · แยกหมวดตามรายงาน ไม่รวมเป็นยอดเดียว')}</span></p>`;
  return `<div class="length-trend" data-i18n-skip>${title}${lengthSwitchHtml(set, c.key, {lang})}${trendBlockHtml(c.doc, 'TH', {chip, lang, nameOf, source})}</div>`;
}

/**
 * The new-vehicle context of the overview: the province in view against the country, or the country alone. Empty when
 * the file holds no row for the place (the section is then left out, never drawn empty).
 */
export function vehiclesHtml(doc, {province = '', chip, lang = 'th', nameOf = a => a} = {}) {
  if (!validTrend(doc)) return '';
  const at = province && doc.areas?.[province] ? province : 'TH';
  if (!doc.areas?.[at]) return '';
  const e = lang === 'en';
  const src = doc.source || {};
  const source = e
    ? `${doc.measure.en} · ${sourceName(plainSource(src.name), 'en')} · through CityMETER · Administrative Area · read ${dateLabel(src.retrievedAt, 'en')}`
    : `${doc.measure.th} · ${plainSource(src.name)} · ผ่าน CityMETER Administrative Area · อ่าน ${dateLabel(src.retrievedAt, 'th')}`;
  const where = e ? 'Counted by the province of registration, not where a vehicle is used' : 'นับตามจังหวัดที่จดทะเบียน ไม่ใช่ที่ใช้รถ';
  return trendBlockHtml(doc, at, {chip, lang, nameOf, source, extra: [where]});
}
