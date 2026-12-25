/**
 * Reading panel views as HTML strings. Pure: no DOM access, no map.
 *
 * Every actionable element carries data-action (and data-id) and the app binds one delegated click handler. Actions:
 *   select-route · select-section · select-province · select-type · series · back · explore-top · clear-focus ·
 *   open-charts · open-table · clear-filter · toggle-layer · rank (T-11) · select-junction (T-34)
 *
 * Copy is Thai, short and visual first (owner, Administrative Area 2026-12-02: icons, symbols and colours before
 * text, the key insight fast). Units: ตอน = one DOH control section record, สาย = one DRR line or one route, ระบบ = one
 * EXAT system, แนว = one line of the BMA official road map (0.3.0), สาย (พัทยา) = one road of the Pattaya City evidence
 * drawn from OpenStreetMap (0.3.0); คัน/วัน = the vehicles per day a DOH or DRR table reports, คัน/ปี = the passages
 * through EXAT toll plazas in fiscal 2568 (0.3.0), คัน/12 ชม. = the vehicles of one survey day, 07.00–19.00, on Bangkok's
 * roads (0.9.0) — each series in its own unit (meta.unit), never compared across.
 * Missing is never zero; a value comes with its unit, year and source or not at all.
 */
import {KIND, SERIES, provinceByCode, thaiDate, highwayNumber} from './model.js';
import {sharesFor, groupsOf, pct, GROUP_TH, GROUPS} from './mix.js';
import {WEEKDAY_FULL_TH, monthsLabel, periodLabel, latestSurveys} from './junctions.js';
import {estimateCard, estimateTag} from './estimates.js';
import {bmaCountCard, bmaFilledCard, gradeBlock, tenYearPlace} from './bma-counts.js';

const NUMBER = new Intl.NumberFormat('th-TH', {maximumFractionDigits: 0});
const DECIMAL = new Intl.NumberFormat('th-TH', {maximumFractionDigits: 1});
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
export const num = n => NUMBER.format(n);
export const dec = n => DECIMAL.format(n);
const safeURL = value => { try { const u = new URL(value); return u.protocol === 'https:' && !/(^|\.)github(usercontent)?\.com$/.test(u.hostname) ? u.href : ''; } catch { return ''; } };

export function link(url, label, cls = 'source-link') {
  const u = safeURL(url);
  return u ? `<a class="${cls}" href="${esc(u)}" target="_blank" rel="noopener">${esc(label)}</a>` : '';
}

/** Identity swatch of a road type (LDS categorical series token, never a data scale). */
export const typeSwatch = (type, {wide = false} = {}) => `<i class="type-swatch${wide ? ' is-wide' : ''} is-${esc(type?.id || 'unclassified')}" style="--type-color:var(--${esc(type?.token || 'series-9')}-fill)" aria-hidden="true"></i>`;

/** An agency mark: decorative (alt=""), on a fixed light plate on both themes, never recoloured. */
export function logoMark(logo, {height = 24, title = '', fallback = false} = {}) {
  if (!logo?.file) return '';
  return `<span class="logo-plate${fallback ? ' is-fallback' : ''}" style="--logo-h:${height}px"${title ? ` title="${esc(title)}"` : ''}><img src="${esc(logo.file)}" alt="" width="${height}" height="${height}" loading="lazy" decoding="async"></span>`;
}

export function metricTile(value, label, kind = 'plain', {unit = ''} = {}) {
  const shown = Number.isFinite(value) ? num(value) : '—';
  return `<div class="metric metric-${esc(kind)}"><i class="metric-symbol sym-${esc(kind)}" aria-hidden="true"></i><strong class="data-number">${shown}</strong><span>${esc(label)}${unit ? ` <small>${esc(unit)}</small>` : ''}</span></div>`;
}

/** The colour chip of an AADT value: its LDS `activity` sample (41-value LUT, same HEX on both themes). */
const volumeChip = (fill, ink) => fill ? `<i class="volume-chip" style="background:${esc(fill)};color:${esc(ink || '#182327')}" aria-hidden="true"></i>` : '';

/** The unit of a traffic series as its table reports it (DOH, DRR: คัน/วัน · EXAT: คัน/ปี). */
const unitOf = m => m?.unit || 'คัน/วัน';

function seriesSwitch(current, meta) {
  return `<div class="series-switch" role="group" aria-label="ชุดปริมาณจราจร (ไม่เทียบข้ามชุด)">${SERIES.filter(k => meta[k]).map(k => {
    const m = meta[k] || {};
    return `<button type="button" class="series-button" data-action="series" data-id="${k}" aria-pressed="${current === k}"><span>${esc(KIND[k].short)} ${esc(String(m.year || ''))}</span></button>`;
  }).join('')}</div>`;
}

const routeLabel = (s, route) => {
  if (!s) return '';
  if (s.kind === 'doh') return `ทล.${highwayNumber(s.routeCode)} ${s.name}`;
  if (s.kind === 'drr') return `${s.routeCode ? `${s.routeCode} ` : ''}${s.name}`;
  if (s.kind === 'bma' || s.kind === 'pty') return s.name || 'ถนนไม่ระบุชื่อ';
  return route?.name || s.name;
};

/** A row of the first finding: Bangkok's roads are counted at many places, so the place stands beside the road. */
const rowLabel = (r, series, routeById) => (series === 'bma' && r.bridge ? r.n : [routeLabel(r.section, routeById.get(r.section.routeId)), series === 'bma' ? r.place : ''].filter(Boolean).join(' · '));

/** What Bangkok's first number is (0.9.0): one survey day at one place, and how much the same place varies. */
const surveyCopy = (first, meta) => `<p class="aha-copy"><span>ถนนที่ สจส. นับรถได้มากที่สุดในหนึ่งวัน เมื่อใช้ครั้งล่าสุดของแต่ละจุด</span> · <span>${esc(thaiDate(first.date))}</span>${first.place ? ` · <span lang="th" translate="no">${esc(first.place)}</span>` : ''}</p>
      <p class="hint">7.00–19.00 น. ไม่นับจักรยานยนต์ · แต่ละจุดนับคนละวัน${Number.isFinite(meta.repeat) ? ` และนับที่จุดเดิมซ้ำต่างกันค่ากลาง ${num(meta.repeat)}%` : ''}</p>`;

/* ---------- Overview ---------- */

export function renderOverview({insight, series = 'doh', seriesMeta = {}, summary, agencies = [], logos = {}, types = [], typeCounts = new Map(), provinces = [],
  status = [], focusMode = 'auto', asOf = '', provinceName = '', counts = {}, routeById = new Map(), fillFor = () => null, filtered = false, pattaya = null, bma = null, lao = null, junctions = null, vehicles = '', coverage = null, change = ''} = {}) {
  const meta = seriesMeta[series] || {};
  let aha;
  if (!summary.sections) {
    aha = `<section class="aha" aria-label="ข้อค้นพบ"><p class="eyebrow">ข้อค้นพบแรก</p><h2>ไม่พบถนนตามตัวกรองนี้</h2>
      <div class="aha-actions"><button type="button" data-action="clear-filter" data-id="all" class="btn">ล้างตัวกรอง</button></div></section>`;
  } else if (insight?.lead?.length && insight.rank?.by && insight.rank.by !== 'volume') {
    aha = shareAha(insight, {series, meta, seriesMeta, routeById, focusMode, provinceName});
  } else if (insight?.rank?.by && insight.rank.by !== 'volume') {
    // T-11: ranked by a share with nothing to rank (EXAT has no motorcycle class, or no record of the filter has classes).
    aha = `<section class="aha" aria-label="ข้อค้นพบ"><div class="aha-top"><p class="eyebrow">ข้อค้นพบแรก${provinceName ? ` · ${esc(provinceName)}` : ''}</p>${seriesSwitch(series, seriesMeta)}</div>
      <h2 class="aha-empty">${insight.rank.has ? 'ไม่มีระเบียนที่มีประเภทรถในตัวกรองนี้' : 'ตารางของชุดนี้ไม่มีประเภทจักรยานยนต์'}</h2>
      <div class="aha-actions"><button type="button" data-action="rank" data-id="volume" class="btn">เรียงตามปริมาณรถ</button></div></section>`;
  } else if (insight?.lead?.length) {
    const [first, ...rest] = insight.lead;
    const route = routeById.get(first.section.routeId);
    const chip = fillFor(first.v, series);
    const others = rest.map((r, i) => {
      const c = fillFor(r.v, series);
      return `<li><button type="button" class="lead-row" data-action="select-section" data-id="${esc(r.id)}"><span class="lead-rank data-number">${i + 2}</span>${volumeChip(c?.fill, c?.ink)}<span class="lead-name">${esc(rowLabel(r, series, routeById))}</span><span class="lead-value data-number">${r.end ? '≥' : ''}${num(r.v)}</span></button></li>`;
    }).join('');
    // A place beside the value only when the agency's table names it (DOH: the survey station's province).
    const where = first.provinceTable ? provinceByCode(first.provinceTable)?.th || '' : '';
    const share = series !== 'bma' && insight.topProvince && insight.rows > 3 ? `<p class="aha-secondary"><strong class="data-number">${num(insight.topProvince.count)}</strong> ใน ${num(insight.topProvince.of)} อันดับแรกอยู่ใน${esc(insight.topProvince.name)}${insight.topProvince.basis === 'line' ? ' <span class="hint">ตามแนวที่วาด</span>' : ''}</p>` : '';
    const toggle = focusMode === 'auto'
      ? '<button type="button" data-action="clear-focus" class="btn">ดูทั้งหมด</button>'
      : '<button type="button" data-action="explore-top" class="btn primary">โฟกัสทางที่รถมากที่สุด</button>';
    aha = `<section class="aha${focusMode === 'auto' ? ' is-auto' : ''}" aria-label="ข้อค้นพบ"><div class="aha-top"><p class="eyebrow">ข้อค้นพบแรก${provinceName ? ` · ${esc(provinceName)}` : ''}</p>${seriesSwitch(series, seriesMeta)}</div>
      <h2><span class="aha-number data-number">${first.end ? '≥' : ''}${num(first.v)}</span><span class="aha-unit">${esc(unitOf(meta))}</span></h2>
      <p class="aha-headline">${volumeChip(chip?.fill, chip?.ink)}<button type="button" class="link-button" data-action="select-section" data-id="${esc(first.id)}">${esc(routeLabel(first.section, route))}</button>${where ? `<span class="aha-place"> · ${esc(where)}</span>` : ''}</p>
      ${series === 'bma' ? surveyCopy(first, meta) : `<p class="aha-copy">${series === 'drr' ? 'สาย' : series === 'exat' ? 'ทางพิเศษ' : 'ช่วงทาง'}ที่รถ${series === 'exat' ? 'ผ่านด่าน' : ''}มากที่สุดของ${esc(meta.label || '')} · ${esc(meta.period || '')}</p>`}
      <ol class="aha-lead" start="2">${others}</ol>
      ${share}
      <div class="aha-actions">${toggle}<button type="button" data-action="open-charts" class="btn quiet">${num(insight.ranked ?? insight.rows)} อันดับ</button></div></section>`;
  } else {
    aha = `<section class="aha" aria-label="ข้อค้นพบ"><div class="aha-top"><p class="eyebrow">ข้อค้นพบแรก${provinceName ? ` · ${esc(provinceName)}` : ''}</p>${seriesSwitch(series, seriesMeta)}</div>
      <h2><span class="aha-number data-number">${num(summary.sections)}</span><span class="aha-unit">${esc(summary.unit || 'ตอนและสาย')}</span></h2>
      <p class="aha-copy">ไม่มีรายการปริมาณจราจรของ${esc(meta.label || '')}ในตัวกรองนี้</p>
      <div class="aha-actions"><button type="button" data-action="open-table" class="btn">ดูรายการ</button></div></section>`;
  }
  // 0.8.0: how far the traffic values of the series' own lines go — counted, carried from an earlier year, estimated,
  // held back — in the filter. Lines, never a length or a share of traffic; an estimate is never added to the counts.
  const complete = coverage && coverage.total ? `<section class="panel-section coverage" aria-labelledby="coverage-title">
    <div class="section-heading"><h3 id="coverage-title">ปริมาณจราจรครบแค่ไหน</h3><span class="hint">${esc(coverage.unit)} ${num(coverage.total)}${coverage.unitName ? ` ${esc(coverage.unitName)}` : ' บนแผนที่'}</span></div>
    <ul class="coverage-list">
      <li><i class="coverage-mark is-counted" aria-hidden="true"></i><b class="data-number">${num(coverage.counted)}</b><span>${coverage.countedWord ? esc(coverage.countedWord) : `มียอดนับ${meta.fiscal ? 'ปีงบ' : 'ปี'} ${esc(String(meta.year || ''))}`}</span></li>
      ${coverage.carried ? `<li><i class="coverage-mark is-filled" aria-hidden="true"></i><b class="data-number">${num(coverage.carried)}</b><span>ใช้ยอดนับปีก่อนหน้า</span></li>` : ''}
      ${coverage.estimated ? `<li><i class="coverage-mark is-filled" aria-hidden="true"></i><b class="data-number">${num(coverage.estimated)}</b><span>ประมาณการ เป็นระดับและช่วง</span></li>` : ''}
      ${coverage.none ? `<li><i class="coverage-mark is-none" aria-hidden="true"></i><b class="data-number">${num(coverage.none)}</b><span>ยังไม่มีค่า</span></li>` : ''}
    </ul>
    ${coverage.carried || coverage.estimated ? '<p class="hint">เส้นประบนแผนที่คือค่าที่เติม ไม่ใช่ยอดนับของปีล่าสุด และไม่อยู่ในอันดับ · กดที่เส้นเพื่อดูช่วงและผลทดสอบ</p>' : ''}
    ${coverage.district?.total ? `<p class="hint">ถนนและซอยที่สำนักงานเขตดูแล ${num(coverage.district.total)} แนว มียอดนับ ${num(coverage.district.counted)} แนว ที่เหลือยังไม่ประมาณเพราะผลทดสอบไม่ผ่านเกณฑ์</p>` : ''}
  </section>` : '';
  const metrics = `<section class="metrics" aria-label="ตัวเลขของข้อมูลที่เลือก">
    ${metricTile(summary.byKind.doh, 'ตอนควบคุม ทล.', 'doh')}
    ${metricTile(summary.byKind.drr, 'สาย ทช.', 'drr')}
    ${metricTile(summary.byKind.exat, 'ทางพิเศษ', 'exat')}
    ${summary.byKind.bma ? metricTile(summary.byKind.bma, 'แนวถนน กทม.', 'bma') : ''}
    ${summary.byKind.pty ? metricTile(summary.byKind.pty, 'ถนนพัทยา', 'pty') : ''}
    ${summary.byKind.lao ? metricTile(summary.byKind.lao, 'ถนนเทศบาล (นำร่อง)', 'lao') : ''}
    ${metricTile(summary.provinces, 'จังหวัด', 'province')}
  </section>`;
  const maxRecords = Math.max(1, ...agencies.map(a => a.records));
  const agencyList = agencies.length ? `<section class="panel-section" aria-labelledby="agency-title">
    <div class="section-heading"><h3 id="agency-title">ใครดูแลถนน</h3><span class="hint">${num(counts.records || 0)} ระเบียนในชีต</span></div>
    <ol class="agency-list">${agencies.map(a => {
      const logo = logos[a.logo];
      const pct = Math.max(2, Math.round((a.records / maxRecords) * 100));
      const sub = a.kind === 'group' ? `${num(a.authorities || 0)} หน่วยงาน${a.logoFallback ? ' · ตราแทน' : ''}${a.drawn ? ` · แนวจาก OSM ${num(a.drawn)} (นำร่อง)` : ''}`
        : a.kind === 'evidence' ? `ไม่มีทะเบียนเปิด · หลักฐานงานถนน ${num(a.evidence || 0)} สาย · บนแผนที่ ${num(a.drawn || 0)}`
          : a.id === 'AGENCY:TH:BMA' && bma?.published === false ? 'แนวจากแผนที่ กทม. ยังไม่แสดง · รอการอนุญาตจากหน่วยงาน'
          : a.id === 'AGENCY:TH:BMA' && a.drawn ? `ทะเบียน ${num(a.records)} · แผนที่ กทม. ${num(a.drawn)} แนว`
            : a.drawn ? `บนแผนที่ ${num(a.drawn)}` : 'ยังไม่มีแนวบนแผนที่';
      return `<li class="agency-row${a.kind === 'none' ? ' is-none' : ''}"><span class="agency-mark">${logo ? logoMark(logo, {height: 28, fallback: a.logoFallback}) : `<i class="agency-blank" aria-hidden="true"></i>`}</span>
        <span class="agency-name">${esc(a.th)}<small>${esc(sub)}</small></span>
        <span class="rank-track" aria-hidden="true"><span class="rank-fill" style="width:${pct}%"></span></span>
        <span class="rank-value data-number">${a.kind === 'evidence' ? '—' : num(a.records)}</span></li>`;
    }).join('')}</ol>
    <p class="hint">นับระเบียนตามแหล่ง ไม่ใช่จำนวนถนนจริงไม่ซ้ำ · ${num(counts.undrawn || 0)} ระเบียนยังไม่มีแนวเส้น</p>
  </section>` : '';
  const typeList = `<section class="panel-section" aria-labelledby="type-title">
    <div class="section-heading"><h3 id="type-title">ประเภทถนนบนแผนที่</h3><span class="hint">กดเพื่อกรอง</span></div>
    <ul class="type-list">${types.filter(t => typeCounts.get(t.id)).map(t => `<li><button type="button" class="type-row" data-action="select-type" data-id="${esc(t.id)}">${typeSwatch(t, {wide: true})}<span class="type-name">${esc(t.th)}<small>${esc(t.agency)}</small></span><span class="type-count data-number">${num(typeCounts.get(t.id))}</span></button></li>`).join('')}</ul>
  </section>`;
  const upcoming = status.length ? `<section class="panel-section" aria-labelledby="status-title">
    <div class="section-heading"><h3 id="status-title">ทางที่กำลังเปลี่ยน</h3><span class="hint">ตามประกาศ ไม่ใช่การเดินรถสด</span></div>
    <ul class="status-list">${status.map(s => `<li class="status-row tone-${esc(s.tone)}"><i class="status-dot" aria-hidden="true"></i><span class="status-text"><span class="status-roads">${(s.items || [{road: s.road, route: s.route}]).map(i => (i.route ? `<button type="button" class="link-button" data-action="select-route" data-id="${esc(i.route)}">${esc(i.road)}</button>` : `<strong>${esc(i.road)}</strong>`)).join('<span class="status-sep" aria-hidden="true"> · </span>')}</span><span>${esc(s.th)}${s.from ? ` · มีผล ${esc(thaiDate(s.from))}` : s.published ? ` · ประกาศ ${esc(thaiDate(s.published))}` : ''}</span></span>${link(s.url, 'แหล่ง')}</li>`).join('')}</ul>
  </section>` : '';
  const provinceList = provinces.length > 1 ? `<section class="panel-section" aria-labelledby="province-title">
    <div class="section-heading"><h3 id="province-title">จังหวัด</h3><span class="hint">${num(provinces.length)} จังหวัด · ตอนและสายบนแผนที่</span></div>
    <ul class="province-list">${provinces.slice(0, 20).map(p => `<li><button type="button" class="province-row" data-action="select-province" data-id="${esc(p.code)}" aria-label="${esc(p.name)} ${num(p.stations)} ตอนและสาย กดเพื่อดูจังหวัด"><i class="province-frame" aria-hidden="true"></i><span class="province-name">${esc(p.name)}</span><span class="province-count data-number">${num(p.stations)}<small>${num(p.lines)} สายทาง</small></span></button></li>`).join('')}</ul>
  </section>` : '';
  return `${aha}${complete}${change}${metrics}${pattaya ? renderPattayaBlock(pattaya) : ''}${lao ? renderLaoBlock(lao) : ''}${junctions ? renderJunctionList(junctions.index, junctions) : ''}${filtered ? '' : agencyList}${typeList}${upcoming}${provinceList}${vehicles ? vehiclesSection(vehicles, provinceName) : ''}<p class="hint panel-foot">CityMETER Road · ข้อมูล ${esc(thaiDate(asOf))}</p>`;
}

/**
 * TS-20: new vehicle registrations of the province in view (or the country) by month, from CityMETER · Administrative
 * Area's shared file — the place's context, never a measure of a road. `html` is the trend block (js/trend-view.js).
 */
function vehiclesSection(html, provinceName = '') {
  return `<section class="panel-section trend-section" aria-labelledby="vehicles-title">
    <div class="section-heading"><h3 id="vehicles-title">บริบทพื้นที่: รถจดทะเบียนใหม่</h3><span class="hint">${provinceName ? esc(provinceName) : 'ทั้งประเทศ'} · รย.1–3 · คันต่อเดือน</span></div>
    ${html}
  </section>`;
}

/**
 * T-11: the first finding when the reader ranks by a share — the three records with the highest heavy (or motorcycle)
 * share inside the chosen series, with the province by the same rule as the volume finding, the low-volume cut said.
 */
function shareAha(insight, {series, meta, seriesMeta, routeById, focusMode, provinceName}) {
  const [first, ...rest] = insight.lead;
  const by = insight.rank.by;
  const word = by === 'heavy' ? 'รถหนัก' : 'จักรยานยนต์';
  const swatch = `<i class="mix-swatch ${by === 'heavy' ? 'is-heavy' : 'is-moto'}" aria-hidden="true"></i>`;
  const others = rest.map((r, i) => `<li><button type="button" class="lead-row" data-action="select-section" data-id="${esc(r.id)}"><span class="lead-rank data-number">${i + 2}</span>${swatch}<span class="lead-name">${esc(routeLabel(r.section, routeById.get(r.section.routeId)))}</span><span class="lead-value data-number">${esc(pct(r.share))}</span></button></li>`).join('');
  const where = first.provinceTable ? provinceByCode(first.provinceTable)?.th || '' : '';
  const share = insight.topProvince && insight.rows > 3 ? `<p class="aha-secondary"><strong class="data-number">${num(insight.topProvince.count)}</strong> ใน ${num(insight.topProvince.of)} อันดับแรกอยู่ใน${esc(insight.topProvince.name)}${insight.topProvince.basis === 'line' ? ' <span class="hint">ตามแนวที่วาด</span>' : ''}</p>` : '';
  const toggle = focusMode === 'auto'
    ? '<button type="button" data-action="clear-focus" class="btn">ดูทั้งหมด</button>'
    : '<button type="button" data-action="explore-top" class="btn primary">โฟกัสสามอันดับแรก</button>';
  const what = series === 'drr' ? 'สาย' : series === 'exat' ? 'ทางพิเศษ' : 'ช่วงทาง';
  return `<section class="aha${focusMode === 'auto' ? ' is-auto' : ''}" aria-label="ข้อค้นพบ"><div class="aha-top"><p class="eyebrow">ข้อค้นพบแรก${provinceName ? ` · ${esc(provinceName)}` : ''}</p>${seriesSwitch(series, seriesMeta)}</div>
      <h2><span class="aha-number data-number">${esc(pct(first.share))}</span><span class="aha-unit">${word}</span></h2>
      <p class="aha-headline">${swatch}<button type="button" class="link-button" data-action="select-section" data-id="${esc(first.id)}">${esc(routeLabel(first.section, routeById.get(first.section.routeId)))}</button>${where ? `<span class="aha-place"> · ${esc(where)}</span>` : ''}</p>
      <p class="aha-copy">${what}ที่สัดส่วน${word}สูงสุดของ${esc(meta.label || '')} · ${esc(meta.period || '')}</p>
      <ol class="aha-lead" start="2">${others}</ol>
      ${share}
      <p class="hint"><span>ไม่นับระเบียนที่ปริมาณต่ำกว่าเปอร์เซ็นไทล์ที่ 10 ของชุด</span> · <span>เรียงภายในชุดนี้ ไม่เทียบข้ามชุด</span></p>
      <div class="aha-actions">${toggle}<button type="button" data-action="open-charts" class="btn quiet">${num(insight.rows)} อันดับ</button></div></section>`;
}

/* ---------- Pattaya City (0.3.0) ---------- */

/** One evidence row of 28_PATTAYA_ROADS: its document, where in it, its period and who it names. */
function evidenceItem(e) {
  if (!e) return '';
  const what = e.type === 'gis' ? 'รายงาน GIS' : e.type === 'plan' ? 'งบประมาณ/แผน' : 'จัดจ้าง';
  return `<li class="evidence-row"><span class="status-pill tone-neutral">${esc(what)}</span><span class="evidence-text">${e.url ? link(e.url, e.title || 'เอกสาร') : esc(e.title || '')}
    <small>${esc([e.at, e.period, e.agency ? `ระบุ ${e.agency}` : 'ไม่ระบุผู้ดูแลรายสาย', Number.isFinite(e.km) ? `${dec(e.km)} กม. โดยประมาณ` : ''].filter(Boolean).join(' · '))}</small></span></li>`;
}

/** The Pattaya block of the overview (agency filter = เมืองพัทยา): what is known, and the roads with no line yet. */
function renderPattayaBlock(pt) {
  const unplaced = (pt.roads || []).filter(r => !r.drawn);
  return `<section class="panel-section pattaya-block" aria-labelledby="pattaya-title">
    <div class="section-heading"><h3 id="pattaya-title">เมืองพัทยา</h3><span class="hint">ตรวจ 4 ธ.ค. 2569</span></div>
    <p class="pattaya-fact">ยังไม่พบทะเบียนทางหลวงท้องถิ่นรายสาย และไฟล์แนวถนนของเมืองพัทยาที่เปิดให้ดาวน์โหลด · รายงาน GIS ของเมืองพัทยาระบุชั้นถนน 3,607 เส้นในระบบของเมือง</p>
    <p class="hint">แนวบนแผนที่มาจาก OpenStreetMap ที่ชื่อตรงกับถนนในเอกสาร ตัดตามเขตสำรวจของ สสช. · ผู้ดูแลอ่านจากเอกสารเมืองพัทยาเท่านั้น</p>
    ${unplaced.length ? `<h4 class="subhead">ยังไม่มีแนวบนแผนที่ <span class="data-number">${num(unplaced.length)}</span></h4>
      <ul class="evidence-list">${unplaced.map(r => `<li class="evidence-row"><span class="evidence-text"><strong>${esc(r.name)}</strong><small>${esc(r.maintainer ? `เอกสารระบุ${r.maintainer}` : 'ไม่ระบุผู้ดูแลรายสาย')} · ${esc(r.held === 'noOsmName' ? 'ยังหาแนวที่ตรงกับเอกสารไม่ได้' : 'ไม่พบแนวในเขตสำรวจ')}</small></span>${(r.ev || []).slice(0, 1).map(i => link(pt.evidence?.[i]?.url, 'แหล่ง')).join('')}</li>`).join('')}</ul>` : ''}
  </section>`;
}

/** A Pattaya road (kind pty): the evidence rows, the OSM line and what is not known. */
function renderPattayaRoad(d, {types = new Map(), pattaya = {}} = {}) {
  const s = d.section;
  const type = types.get(s.typeId);
  const rows = (s.evidence || []).map(i => pattaya.evidence?.[i]).filter(Boolean);
  const maintained = s.agencyId === 'AGENCY:TH:PATTAYA';
  const line = pattaya.line || {};
  return `<section class="detail-head station">
      <button type="button" class="btn quiet back" data-action="back">กลับ</button>
      <p class="eyebrow">ถนนในเขตเมืองพัทยา · ชลบุรี</p>
      <h2>${typeSwatch(type)} ${esc(s.name)}</h2>
      <p class="store-status"><span class="status-pill tone-neutral">${esc(type?.th || '')}</span></p>
      <section class="volume-card is-empty" aria-label="ปริมาณจราจร"><p class="eyebrow">ปริมาณจราจร</p><p class="hint">ยังไม่มีตัวเลขของถนนเมืองพัทยาในชุดนี้ · เมืองพัทยาเผยแพร่ปริมาณรถรายแยก 31 แยก แต่ยังไม่มีพิกัดแยก</p></section>
      <dl class="facts">
        <dt>ผู้ดูแลตามเอกสาร</dt><dd>${maintained ? 'เมืองพัทยา <span class="hint">เอกสารจัดจ้างหรืองบประมาณของเมืองพัทยาระบุงานบนถนนนี้</span>' : 'ยังไม่ยืนยัน <span class="hint">รายงาน GIS ของเมืองพัทยาไม่ระบุผู้ดูแลรายสาย</span>'}</dd>
        ${Number.isFinite(s.lengthKm) ? `<dt>ความยาว</dt><dd><span class="data-number">${dec(s.lengthKm)}</span> กม. <span class="hint">โดยประมาณตามรายงาน GIS ของเมืองพัทยา</span></dd>` : ''}
        ${s.fromRef || s.toRef ? `<dt>จาก – ถึง</dt><dd>${esc(s.fromRef || '…')} – ${esc(s.toRef || '…')}</dd>` : ''}
        ${s.surface ? `<dt>ผิวจราจร</dt><dd>${esc(s.surface)} <span class="hint">ตามเอกสาร</span></dd>` : ''}
        <dt>แนวบนแผนที่</dt><dd>OpenStreetMap <span class="data-number">${num(s.osmWays)}</span> เส้นที่ชื่อตรงกัน<br><span class="hint">ตัดตามเขตสำรวจ สสช. (ไม่ใช่แนวเขตตามกฎหมาย) · ข้อมูล OSM ${esc(thaiDate(String(line.timestamp || '').slice(0, 10)))} · ${esc(line.attribution || '© OpenStreetMap contributors')}</span></dd>
        <dt>จังหวัด</dt><dd>${d.provinces.length ? d.provinces.map(x => `<button type="button" class="link-button" data-action="select-province" data-id="${esc(x.code)}">${esc(x.th)}</button>`).join(' · ') : 'ไม่ระบุ'}</dd>
      </dl>
      <h3 class="subhead">หลักฐาน <span class="data-number">${num(rows.length)}</span></h3>
      <ul class="evidence-list">${rows.map(evidenceItem).join('')}</ul>
      <p class="hint record-id" translate="no">${esc(s.id)}</p>
    </section>
    <section id="section-reports" class="panel-section" aria-labelledby="section-reports-title" hidden></section>`;
}

/* ---------- Municipal register road drawn from OSM (0.4.0 pilot) ---------- */

function renderLaoRoad(d, {types = new Map(), logos = {}, agencies = new Map(), lao = {}} = {}) {
  const s = d.section;
  const type = types.get(s.typeId);
  const agency = agencies.get(s.agencyId);
  const logo = logos[agency?.logo];
  const line = lao.line || {};
  const near = s.matchMethod === 'near';
  return `<section class="detail-head station">
      <button type="button" class="btn quiet back" data-action="back">กลับ</button>
      <p class="eyebrow">ถนนในทะเบียนเทศบาล · ${esc(d.province?.th || '')}</p>
      <h2>${typeSwatch(type)} ${esc(s.name)}</h2>
      <p class="store-status"><span class="status-pill tone-neutral">${esc(type?.th || '')}</span><span class="status-pill tone-neutral">แนวจาก OpenStreetMap</span></p>
      <section class="volume-card is-empty" aria-label="ปริมาณจราจร"><p class="eyebrow">ปริมาณจราจร</p><p class="hint">ยังไม่มีตัวเลขปริมาณจราจรของถนนในทะเบียนเทศบาลในชุดนี้</p></section>
      <dl class="facts">
        <dt>ผู้ดูแลตามทะเบียน</dt><dd>${logo ? logoMark(logo, {height: 22, fallback: agency?.logoFallback}) : ''}${esc(s.unit || agency?.th || '')}</dd>
        ${Number.isFinite(s.lengthKm) ? `<dt>ความยาวตามทะเบียน</dt><dd><span class="data-number">${dec(s.lengthKm)}</span> กม.</dd>` : ''}
        ${s.fromRef || s.toRef ? `<dt>จาก – ถึง</dt><dd>${esc(s.fromRef || '…')} – ${esc(s.toRef || '…')}</dd>` : ''}
        ${s.surface ? `<dt>ผิวจราจร</dt><dd>${esc(s.surface)} <span class="hint">ตามทะเบียน</span></dd>` : ''}
        <dt>แนวบนแผนที่</dt><dd>OpenStreetMap <span class="data-number">${num(s.osmWays)}</span> เส้นที่ชื่อตรงกัน${Number.isFinite(s.drawnKm) ? `<br><span class="hint">ยาว ${dec(s.drawnKm)} กม. ในเขตเทศบาล</span>` : ''}<br>
          <span class="hint">${near ? 'ชื่อใน OSM สะกดต่างจากทะเบียนหนึ่งตัวอักษร: ' : 'ชื่อใน OSM: '}${esc(s.osmNames)}</span><br>
          <span class="hint">จับคู่ด้วยชื่อในเขตเทศบาล ไม่ใช่แนวของหน่วยงาน · ข้อมูล OSM ${esc(thaiDate(String(line.timestamp || '').slice(0, 10)))} · ${esc(line.attribution || '© OpenStreetMap contributors')}</span></dd>
        ${d.source ? `<dt>แหล่ง</dt><dd>${esc(d.source.title)}${d.source.period ? ` <span class="hint">${esc(d.source.period)}</span>` : ''}</dd>` : ''}
        <dt>จังหวัด</dt><dd>${d.provinces.length ? d.provinces.map(x => `<button type="button" class="link-button" data-action="select-province" data-id="${esc(x.code)}">${esc(x.th)}</button>`).join(' · ') : 'ไม่ระบุ'}</dd>
      </dl>
      <p class="hint record-id" translate="no">${esc(s.id)}</p>
    </section>
    <section id="section-reports" class="panel-section" aria-labelledby="section-reports-title" hidden></section>`;
}

/** The pilot in the overview when the reader filters on the municipal register roads: drawn and held per municipality. */
const LAO_HELD = {noOsmWay: 'ไม่มีทางชื่อนี้ใน OSM', lengthDiffers: 'ความยาวต่างจากทะเบียนมาก', nameTwiceInRegister: 'ชื่อซ้ำในทะเบียน',
  twoPlaces: 'ชื่อนี้อยู่หลายที่', alongAgencyLine: 'ทับแนวของหน่วยงานอื่น', nationalNetworkReview: 'ทีมวิจัยให้ตรวจทับโครงข่ายหลัก', noName: 'ไม่มีชื่อ'};
function renderLaoBlock(lao) {
  const rows = (lao?.pilot || []).map(x => {
    const held = Object.entries(x.held || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${LAO_HELD[k] || k} ${num(v)}`).join(' · ');
    return `<li><span class="agency-name">${esc(x.name.replace(/\s+/g, ''))}<small>วาดได้ ${num(x.drawn)} จาก ${num(x.rows)} สาย${x.near ? ` (ชื่อสะกดต่าง ${num(x.near)})` : ''} · ${esc(held)}</small></span>
      <span class="rank-value data-number">${num(Math.round((x.drawn / Math.max(1, x.rows)) * 100))}%</span></li>`;
  }).join('');
  return `<section class="panel-section" aria-labelledby="lao-title">
    <div class="section-heading"><h3 id="lao-title">ถนนในทะเบียนเทศบาล · นำร่อง</h3><span class="hint">แนวจาก OpenStreetMap ตามชื่อ</span></div>
    <ol class="agency-list">${rows}</ol>
    <p class="hint">${esc(lao?.line?.rule || '')}</p>
  </section>`;
}

/* ---------- Route ---------- */

export function renderRoute(p, {types = new Map(), logos = {}, agencies = new Map(), fillFor = () => null, series = 'doh', seriesMeta = {}, mix = {}, estimates = null, bmaTraffic = null, showFilled = true} = {}) {
  if (!p) return '';
  const r = p.route;
  const type = types.get(r.typeId);
  const agency = agencies.get(r.agencyId);
  const logo = logos[agency?.logo];
  const unit = p.kind?.unitTh || 'ตอน';
  const rows = p.sections.map(s => {
    const t = s.traffic.find(x => x.series === series) || s.traffic[0];
    const c = t ? fillFor(t.v, t.series) : null;
    // Bangkok's roads (0.9.0): a count at the road's end is a lower bound; a main road without one carries its estimate.
    const least = t?.series === 'bma' && bmaTraffic?.byLine.get(s.id)?.end ? '≥' : '';
    const filled = r.kind === 'bma' ? (bmaTraffic && showFilled ? estimateTag(bmaTraffic, bmaTraffic.byId.get(s.id), 'bma') : '') : estimates ? estimateTag(estimates, estimates.byId.get(s.id), r.kind) : '';
    return `<li><button type="button" class="station-row${s.inScope ? '' : ' is-quiet'}" data-action="select-section" data-id="${esc(s.id)}">
      <span class="station-seq" aria-hidden="true">${esc(r.kind === 'doh' ? s.sectionCode : '•')}</span>
      <span class="station-text"><strong>${esc(s.name || 'ถนนไม่ระบุชื่อ')}</strong><span>${(s.stretchOf ? ['<span>ช่วงที่ไม่มีระเบียน</span>', `${dec(s.stretch.km * 1000)} ม.`] : r.kind === 'bma'
        ? [s.bmaDistrict ? `เขต${esc(s.bmaDistrict)}` : '', s.fromRef || s.toRef ? `${esc(s.fromRef || '…')} – ${esc(s.toRef || '…')}` : '', Number.isFinite(s.lengthKm) ? `${dec(s.lengthKm * 1000)} ม.` : '']
        : [s.fromRef && s.toRef ? `กม. ${esc(s.fromRef)}–${esc(s.toRef)}` : '', Number.isFinite(s.lengthKm) ? `${dec(s.lengthKm)} กม.` : '', s.provinceCode ? esc(provinceByCode(s.provinceCode)?.th || '') : '']).filter(Boolean).join(' · ')}</span></span>
      ${t ? `<span class="row-volume">${volumeChip(c?.fill, c?.ink)}<span class="data-number">${least}${num(t.v)}</span>${miniMix(t, mix)}</span>` : filled}</button></li>`;
  }).join('');
  const status = p.status.length ? `<section class="panel-section"><div class="section-heading"><h3>ประกาศล่าสุด</h3><span class="hint">ตามแหล่ง ไม่ใช่การเดินรถสด</span></div>
    <ul class="status-list">${p.status.map(s => `<li class="status-row tone-${esc(s.tone)}"><i class="status-dot" aria-hidden="true"></i><span class="status-text"><strong>${esc(s.road)}</strong><span>${esc(s.th)}${s.from ? ` · มีผล ${esc(thaiDate(s.from))}` : s.published ? ` · ประกาศ ${esc(thaiDate(s.published))}` : ''}</span></span>${link(s.url, 'แหล่ง')}</li>`).join('')}</ul></section>` : '';
  const peakChip = p.peak ? fillFor(p.peak.v, p.peak.series) : null;
  return `<section class="detail-head route">
      <button type="button" class="btn quiet back" data-action="back">กลับ</button>
      <p class="eyebrow">${r.kind === 'bma' ? 'ถนนในแผนที่ กทม.' : r.kind === 'pty' ? 'ถนนในเขตเมืองพัทยา' : 'สายทาง'} · ${esc(p.kind?.th || '')}</p>
      <div class="line-title">${logo ? logoMark(logo, {height: 34, title: agency?.th || ''}) : ''}<h2>${typeSwatch(type)} ${esc(p.title)}</h2></div>
      ${r.full && r.full !== p.title ? `<p class="subtle">${esc(r.full)}</p>` : ''}
      <p class="store-status"><span class="status-pill tone-neutral">${esc(type?.th || '')}</span></p>
      <div class="metrics compact">${metricTile(p.sectionsCount, unit, r.kind)}${metricTile(p.provinces.length, 'จังหวัด', 'province')}${p.peak ? `<div class="metric metric-volume">${volumeChip(peakChip?.fill, peakChip?.ink)}<strong class="data-number">${num(p.peak.v)}</strong><span>${esc(unitOf(seriesMeta[p.peak.series]))} สูงสุด</span></div>` : ''}</div>
      <dl class="facts">
        ${Number.isFinite(p.lengthKm) ? `<dt>ความยาว</dt><dd><span class="data-number">${dec(p.lengthKm)}</span> กม.<br><span class="hint">ผลรวมความยาวตามแหล่งของทุกรายการในสายทางนี้ · ${esc(p.kind?.period || '')}</span></dd>` : ''}
        <dt>ผู้ดูแลตามแหล่ง</dt><dd>${esc(agency?.th || p.kind?.th || 'ไม่ระบุ')}${r.kind === 'bma' ? `<br><span class="hint">${esc([...new Set(p.sections.map(s => s.unit).filter(Boolean))].join(' · '))}</span>` : ''}</dd>
        <dt>จังหวัด</dt><dd>${p.provinces.map(x => `<button type="button" class="link-button" data-action="select-province" data-id="${esc(x.code)}">${esc(x.th)}</button>`).join(' · ') || 'ไม่ระบุ'}<br><span class="hint">ทุกจังหวัดที่แนวในสายทางนี้ผ่าน (คำนวณเพื่อแสดงผล)</span></dd>
      </dl>
      <div class="detail-actions"><button type="button" class="btn" data-action="open-table">ดูรายการ</button><button type="button" class="btn quiet" data-action="open-charts">เปรียบเทียบ</button></div>
    </section>
    ${status}
    <section class="panel-section"><div class="section-heading"><h3>${esc(unit)}</h3><span class="hint">${num(p.sectionsCount)}${r.kind === 'doh' ? ' · เรียงตามรหัสตอน' : ''}${p.sections.length > p.sectionsCount ? `<span> · อีก ${num(p.sections.length - p.sectionsCount)} ช่วงไม่มีระเบียน</span>` : ''}</span></div><ol class="outlet-list">${rows}</ol></section>`;
}

/* ---------- Vehicle mix (traffic plan T-10) ---------- */

/**
 * The mix of one record in one series: a bar of light · heavy · other (shares of the source total without motorcycles),
 * the same numbers in words beside it (never colour alone), motorcycles apart, and the source's own columns.
 * `mix` = {state: 'loading' | 'ready' | 'failed', info: meta.series of data/traffic-classes.json, cellsFor(series, rank),
 * ink: {light, heavy}} from js/app.js. Light vehicles take the neutral mid surface, heavy vehicles --series-5-fill, “other”
 * a hatch (no new colour); a label sits on a segment only when it fits, in the ink inkFor() gives for that fill.
 */
function mixBlock(t, row, mix = {}) {
  if (mix.state === 'loading') return '<p class="hint mix-wait">กำลังโหลดประเภทรถ</p>';
  const info = mix.info?.[t.series];
  if (mix.state !== 'ready' || !info) return '';
  const cells = mix.cellsFor?.(t.series, t.rank) || null;
  const m = cells ? sharesFor(info, {v: t.v, cells}) : null;
  const unit = info.unit || 'คัน/วัน';
  const source = mixSource(info, row);
  if (!m || !m.composition) {
    return `<div class="mix is-empty"><p class="mix-title"><span>ประเภทรถ</span></p><p class="hint">ไม่มีข้อมูลประเภทรถ</p>${m ? mixDetail(m, info, unit, source, t.series) : ''}</div>`;
  }
  const groups = groupsOf(info);
  const ink = mix.ink || {};
  const segs = groups.map(g => {
    const share = m.composition[g].share;
    const w = Math.max(0, Math.min(100, share * 100));
    return w > 0 ? `<span class="mix-seg is-${g}" style="width:${w.toFixed(2)}%${ink[g] ? `;color:${esc(ink[g])}` : ''}">${w >= 18 ? `<span class="data-number">${esc(pct(share))}</span>` : ''}</span>` : '';
  }).join('');
  const legend = groups.map(g => `<li><i class="mix-swatch is-${g}" aria-hidden="true"></i><span class="mix-name">${esc(GROUP_TH[g])}</span><b class="data-number">${esc(pct(m.composition[g].share))}</b><small><span class="data-number">${num(m.composition[g].count)}</span> <span>${esc(unit)}</span></small></li>`).join('');
  const moto = m.motorcycle.state === 'value'
    ? `<p class="mix-moto"><span class="mix-name">จักรยานยนต์</span> <b class="data-number">${esc(pct(m.motorcycle.share))}</b> <small><span>ของรถทุกประเภทที่แหล่งนับ</span> · <span class="data-number">${num(m.motorcycle.count)}</span> <span>${esc(unit)}</span></small></p>`
    : `<p class="mix-moto hint">${m.motorcycle.state === 'none' ? 'ตารางไม่มีประเภทจักรยานยนต์' : 'ไม่มีข้อมูลจักรยานยนต์'}</p>`;
  const own = Number.isFinite(m.sourceHeavy)
    ? `<p class="hint mix-own"><span>ตาราง ทล. ระบุยานยนต์หนัก</span> <span class="data-number">${esc(dec(m.sourceHeavy))}%</span> · <span>ทล. คิดจากฐานที่ไม่อยู่ในตาราง จึงแสดงแยกจากค่าที่คำนวณ</span></p>` : '';
  return `<div class="mix" role="group" aria-label="ประเภทรถ">
      <p class="mix-title"><span>ประเภทรถ</span> <span class="hint">สัดส่วนไม่รวมจักรยานยนต์</span></p>
      <div class="mix-bar" aria-hidden="true">${segs}</div>
      <ul class="mix-legend">${legend}</ul>
      ${moto}${own}
      ${m.mismatch ? '<p class="hint">ยอดแยกประเภทของแถวนี้ไม่เท่ายอดรวมของแหล่ง</p>' : ''}
      ${mixDetail(m, info, unit, source, t.series)}
    </div>`;
}

/** Where the numbers come from: dataset · source · year · boundary (DOH: the km point of the survey station). */
function mixSource(info, row = {}) {
  const year = `${info.date?.fiscal ? 'ปีงบประมาณ' : 'ปี'} ${info.date?.year ?? ''}`;
  return [info.dataset, info.source, year, info.boundary, row.kmPoint ? `จุดสำรวจ กม. ${row.kmPoint}` : ''].filter(Boolean);
}

/** The source's own columns, as the source names them (kept Thai: translate="no"), with the group each one joins. */
function mixDetail(m, info, unit, source, series) {
  const rows = m.detail.map(d => `<tr><td translate="no" lang="th">${esc(d.column)}</td><td>${esc(GROUP_TH[d.level1] || d.level1)}</td><td class="data-number">${d.value == null ? '—' : num(d.value)}</td></tr>`).join('');
  return `<details class="mix-detail"><summary>รายละเอียดตามแหล่ง</summary>
      <p class="hint mix-source">${source.map(x => `<span>${esc(x)}</span>`).join(' · ')}</p>
      <table class="mix-table"><thead><tr><th scope="col">คอลัมน์ของแหล่ง</th><th scope="col">กลุ่ม</th><th scope="col">${esc(unit)}</th></tr></thead><tbody>${rows}</tbody></table>
      ${series === 'drr' ? '<p class="hint">ความหมายของรหัสอ่านจากระบบจำแนกตามเพลา (ARX) เพราะแค็ตตาล็อกของ ทช. ไม่ได้ให้ไว้ จึงเป็นค่าใกล้เคียง</p>' : ''}
      <p class="hint"><span>ยอดรวมของแหล่ง</span>: <span translate="no" lang="th">${esc(info.total || '')}</span> · <span>กลุ่มตามสัญญาประเภทรถ (DATA_METHOD §5.1)</span> · <span>ไม่เทียบข้ามชุด</span></p>
    </details>`;
}

/** A record's heavy share in a route list: a small bar and the number, never a route total (shares stay per record). */
function miniMix(t, mix = {}) {
  if (!t || mix.state !== 'ready') return '';
  const info = mix.info?.[t.series];
  const cells = info ? mix.cellsFor?.(t.series, t.rank) : null;
  const m = cells ? sharesFor(info, {v: t.v, cells}) : null;
  if (!m?.composition) return '';
  const share = m.composition.heavy.share;
  return `<span class="mini-mix"><span class="mini-bar" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, share * 100)).toFixed(1)}%"></i></span><small><span>หนัก</span> <span class="data-number">${esc(pct(share))}</span></small></span>`;
}

/* ---------- Section (one record) ---------- */

const OPERATION = {
  current_operation_unconfirmed: 'อยู่ในทะเบียนของหน่วยงาน · ยังไม่ยืนยันการเปิดใช้ปัจจุบัน',
  undated_published_catalogue_not_live_verified: 'อยู่ในบัญชีที่เผยแพร่ ไม่ระบุวันที่ · ยังไม่ยืนยันการเปิดใช้ปัจจุบัน',
};

export function renderSection(d, ctx = {}) {
  if (!d) return '';
  if (d.section.kind === 'bma') return renderBmaLine(d, ctx);
  if (d.section.kind === 'pty') return renderPattayaRoad(d, ctx);
  if (d.section.kind === 'lao') return renderLaoRoad(d, ctx);
  const {types = new Map(), logos = {}, agencies = new Map(), fillFor = () => null} = ctx;
  const s = d.section;
  const type = types.get(s.typeId);
  const agency = agencies.get(s.agencyId);
  const logo = logos[agency?.logo];
  const kind = KIND[s.kind] || {};
  const eyebrow = s.kind === 'doh' ? `ตอนควบคุม · ทล.${esc(highwayNumber(s.routeCode))}` : s.kind === 'drr' ? `สายทางชนบท · ${esc(s.routeCode)}` : 'ระบบทางพิเศษ';
  const traffic = d.traffic.map(t => {
    // A river bridge of DRR counted by สจส. (0.9.0): Bangkok's own card, in its own unit.
    if (t.series === 'bma') return bmaCountCard(ctx.bmaTraffic, s.id, {fillFor, mix: mixBlock(t, {}, ctx.mix)});
    const c = fillFor(t.v, t.series);
    const m = t.meta || {};
    const row = (m.rowsById || new Map()).get(s.id) || {};
    return `<section class="volume-card" aria-label="ปริมาณจราจร">
      <p class="eyebrow">ปริมาณจราจร · ${esc(m.label || '')} ปี ${esc(String(m.year || ''))}</p>
      <p class="volume-number">${volumeChip(c?.fill, c?.ink)}<strong class="data-number">${num(t.v)}</strong><span>${esc(unitOf(m))}</span></p>
      <p class="volume-meta">อันดับ <strong class="data-number">${num(t.rank)}</strong> จาก ${num(m.rows || 100)} ในชุดนี้${row.kmPoint ? ` · จุดสำรวจ กม. ${esc(row.kmPoint)}` : ''}${row.provinceTable ? ` · ${esc(provinceByCode(row.provinceTable)?.th || row.provinceTable)}` : ''}${row.st > 1 ? ` · ยอดสูงสุดจาก ${num(row.st)} จุดสำรวจในแนวนี้` : ''}${row.ids?.length > 1 ? ` · ยอดรายสาย ใช้กับทั้ง ${num(row.ids.length)} แนวของสายนี้` : ''}</p>
      <p class="hint">${esc(m.grain || '')} · ${esc(m.scope || '')}${m.url ? ` · ${link(m.url, 'แหล่ง')}` : ''}</p>
      ${mixBlock(t, row, ctx.mix)}
    </section>`;
  }).join('');
  // 0.8.0: a line with no count of the series year shows its filled-in value (a carried count or an estimate), or why
  // it has none — never where a count stands.
  const filled = !d.traffic.some(t => t.series === s.kind || t.series === 'bma') && ctx.estimates ? estimateCard(ctx.estimates, ctx.estimates.byId.get(s.id), s.kind) : '';
  const route = d.route;
  return `<section class="detail-head station">
      <button type="button" class="btn quiet back" data-action="back">กลับ</button>
      <p class="eyebrow">${eyebrow}</p>
      <h2>${typeSwatch(type)} ${esc(s.name)}</h2>
      <p class="subtle">${esc([s.kind === 'doh' && s.sectionCode ? `รหัสตอน ${s.sectionCode}` : '', route && route.full && s.kind === 'doh' ? route.full : ''].filter(Boolean).join(' · '))}</p>
      <p class="store-status"><span class="status-pill tone-neutral">${esc(type?.th || '')}</span>${s.hierarchy && s.hierarchy !== 'ไม่ระบุ' ? ` <span class="status-pill tone-neutral">${esc(s.hierarchy)}</span>` : ''}</p>
      ${traffic}${filled}
      <dl class="facts">
        <dt>ผู้ดูแลตามแหล่ง</dt><dd><span class="operator-name">${logo ? logoMark(logo, {height: 22}) : ''}<span>${esc(agency?.th || kind.th || 'ไม่ระบุ')}</span></span>${s.district ? `<br><span class="hint">${esc([s.depot, s.district, s.division].filter(Boolean).join(' · '))}</span>` : ''}</dd>
        ${route && route.sections.length > 1 ? `<dt>สายทาง</dt><dd><button type="button" class="link-button" data-action="select-route" data-id="${esc(route.id)}">${esc(route.name)}</button> <span class="hint">${num(route.sections.length)} ${esc(kind.unitTh || 'ตอน')}</span></dd>` : ''}
        ${s.fromRef && s.toRef ? `<dt>ช่วง กม.</dt><dd><span class="data-number">${esc(s.fromRef)} – ${esc(s.toRef)}</span></dd>` : ''}
        ${Number.isFinite(s.lengthKm) ? `<dt>ความยาว</dt><dd><span class="data-number">${dec(s.lengthKm)}</span> กม. <span class="hint">ตามแหล่ง</span></dd>` : ''}
        <dt>จังหวัด</dt><dd>${d.provinces.length ? `${d.provinces.map(x => `<button type="button" class="link-button" data-action="select-province" data-id="${esc(x.code)}">${esc(x.th)}</button>`).join(' · ')}<br><span class="hint">${d.provinces.length > 1 ? 'ทุกจังหวัดที่แนวผ่าน ช่วงยาวสุดก่อน' : 'จังหวัดที่แนวอยู่'} (คำนวณเพื่อแสดงผล)</span>` : 'ไม่ระบุ'}</dd>
        <dt>สถานะ</dt><dd>${esc(OPERATION[s.operation] || s.operation || 'ไม่ระบุ')}</dd>
        ${s.proclaimed ? `<dt>ประกาศสายทาง</dt><dd>${esc(thaiDate(s.proclaimed))}</dd>` : ''}
        <dt>แหล่ง</dt><dd>${d.source ? `${esc(String(d.source.title || '').split(' — ')[0])}<br><span class="hint">${esc(d.source.provider || '')}</span>` : esc(s.sourceId)}</dd>
        <dt>ตรวจเมื่อ</dt><dd>${esc(thaiDate(s.checkedOn)) || '—'}</dd>
      </dl>
      <p class="links">${d.source?.url ? link(d.source.url, 'เปิดแหล่งข้อมูล') : ''}</p>
      <p class="hint record-id" translate="no">${esc(s.id)}</p>
    </section>
    <section id="section-reports" class="panel-section" aria-labelledby="section-reports-title" hidden></section>
    ${d.status.length ? `<section class="panel-section"><div class="section-heading"><h3>ประกาศของสายนี้</h3><span class="hint">ตามแหล่ง</span></div><ul class="status-list">${d.status.map(x => `<li class="status-row tone-${esc(x.tone)}"><i class="status-dot" aria-hidden="true"></i><span class="status-text"><strong>${esc(x.road)}</strong><span>${esc(x.th)}${x.from ? ` · มีผล ${esc(thaiDate(x.from))}` : x.published ? ` · ประกาศ ${esc(thaiDate(x.published))}` : ''}</span></span>${link(x.url, 'แหล่ง')}</li>`).join('')}</ul></section>` : ''}`;
}

/* ---------- BMA official road map line (0.3.0) ---------- */

const metres = v => (Number.isFinite(v) ? `${dec(v)} ม.` : '');

/** A source value shown only when the source writes a word (the BMA map also holds codes such as “D” or “2,1”). */
const word = v => (/[ก-๙]/.test(v || '') ? v : '');

/** The stretch drawn for a record whose drawing in the BMA map holds several (0.9.7), or for one no record speaks of. */
function drawnStretch(s) {
  if (!s.stretch || (!s.stretchOf && s.stretch.n < 2)) return '';
  const why = s.stretchOf ? 'แผนที่วาดช่วงนี้รวมกับถนนชื่อเดียวกันที่อื่น ไม่มีระเบียนใดบอกเขต จาก–ถึง หรือความกว้างของช่วงนี้'
    : `ช่วงที่ตรงกับระเบียนนี้ จาก ${num(s.stretch.n)} ช่วงที่แผนที่วาดไว้ด้วยกัน (คำนวณเพื่อแสดงผล)`;
  return `<dt>แนวที่วาด</dt><dd><span class="data-number">${dec(s.stretch.km * 1000)}</span> ม. <span class="hint">${why}</span></dd>`;
}

function renderBmaLine(d, {types = new Map(), logos = {}, agencies = new Map(), bma = null, bmaTraffic = null, showFilled = true, fillFor = () => null, mix = {}, junctionsOn = false} = {}) {
  const s = d.section;
  // 0.9.0: the count of สจส. on this line, else its estimate or the reason it has none. Without the file: say so.
  const t = (d.traffic || []).find(x => x.series === 'bma');
  const volume = t ? bmaCountCard(bmaTraffic, s.id, {fillFor, mix: mixBlock(t, {}, mix)})
    : bmaTraffic && showFilled ? bmaFilledCard(bmaTraffic, s)
      : '<section class="volume-card is-empty" aria-label="ปริมาณจราจร"><p class="eyebrow">ปริมาณจราจร</p><p class="hint">แนวนี้ไม่มียอดนับของ สจส.</p></section>';
  const type = types.get(s.typeId);
  const agency = agencies.get(s.agencyId);
  const logo = logos[agency?.logo];
  const route = d.route;
  const widths = [s.widthM ? `เขตทาง ${metres(s.widthM)}` : '', s.surfaceWidthM ? `ผิวจราจร ${metres(s.surfaceWidthM)}` : ''].filter(Boolean).join(' · ');
  return `<section class="detail-head station">
      <button type="button" class="btn quiet back" data-action="back">กลับ</button>
      <p class="eyebrow">ถนนในแผนที่ กทม.${s.bmaDistrict ? ` · เขต${esc(s.bmaDistrict)}` : s.stretchOf ? ' · ช่วงที่ไม่มีระเบียน' : ''}</p>
      <h2>${typeSwatch(type)} ${esc(s.name || 'ถนนไม่ระบุชื่อในแผนที่')}</h2>
      <p class="store-status"><span class="status-pill tone-neutral">${esc(type?.th || '')}</span>${word(s.mapType) ? ` <span class="status-pill tone-neutral">${esc(s.mapType)}</span>` : ''}</p>
      ${volume}
      <p><button type="button" class="btn quiet small" data-action="toggle-layer" data-id="junctions" aria-pressed="${junctionsOn}">${junctionsOn ? 'ซ่อนทางแยกที่ สจส. สำรวจ' : 'ดูทางแยกที่ สจส. สำรวจ'}</button></p>
      <dl class="facts">
        <dt>ผู้ดูแลตามแผนที่</dt><dd><span class="operator-name">${logo ? logoMark(logo, {height: 22}) : ''}<span>${esc(agency?.th || 'กรุงเทพมหานคร')}</span></span>${s.unit ? `<br><span class="hint">${esc(s.unit)} · ชั้นแผนที่ของหน่วยนี้</span>` : ''}</dd>
        ${route && route.sections.length > 1 ? `<dt>ชื่อเดียวกัน</dt><dd><button type="button" class="link-button" data-action="select-route" data-id="${esc(route.id)}">${esc(route.name)}</button> <span class="hint">${num(route.sections.filter(x => !x.stretchOf).length)} แนวในแผนที่</span></dd>` : ''}
        ${s.fromRef || s.toRef ? `<dt>จาก – ถึง</dt><dd>${esc(s.fromRef || '…')} – ${esc(s.toRef || '…')}</dd>` : ''}
        ${Number.isFinite(s.lengthKm) ? `<dt>ความยาว</dt><dd><span class="data-number">${dec(s.lengthKm * 1000)}</span> ม. <span class="hint">ตามแผนที่</span></dd>` : ''}
        ${drawnStretch(s)}
        ${widths ? `<dt>ความกว้าง</dt><dd>${esc(widths)}</dd>` : ''}
        ${s.lanes ? `<dt>ช่องจราจร</dt><dd><span class="data-number">${num(s.lanes)}</span></dd>` : ''}
        ${word(s.surface) ? `<dt>ผิวจราจร</dt><dd>${esc(s.surface)} <span class="hint">ตามแผนที่</span></dd>` : ''}
        ${s.stretchOf ? '' : `<dt>ทะเบียนทางหลวงท้องถิ่น</dt><dd>${s.registryNames ? `ชื่อนี้ในเขตนี้มี ${num(s.registryNames)} ระเบียนในทะเบียนของ กทม.` : 'ไม่พบชื่อนี้ในทะเบียนของเขตนี้ที่มีอยู่'}<br><span class="hint">จับคู่ชื่อและเขต (คำนวณเพื่อแสดงผล) ไม่ได้ยืนยันว่าเป็นช่วงเดียวกัน</span></dd>`}
        <dt>จังหวัด</dt><dd>${d.provinces.length ? `${d.provinces.map(x => `<button type="button" class="link-button" data-action="select-province" data-id="${esc(x.code)}">${esc(x.th)}</button>`).join(' · ')}<br><span class="hint">จังหวัดที่แนวอยู่ (คำนวณเพื่อแสดงผล)</span>` : 'ไม่ระบุ'}</dd>
        <dt>แหล่ง</dt><dd>${d.source ? `${esc(String(d.source.title || '').split(' — ')[0])}<br><span class="hint">${esc(d.source.provider || '')}</span>` : esc(s.sourceId)}</dd>
        <dt>ตรวจเมื่อ</dt><dd>${esc(thaiDate(s.checkedOn)) || '—'}</dd>
        ${bmaRights(bma)}
      </dl>
      <p class="links">${d.source?.url ? link(d.source.url, 'เปิดแหล่งข้อมูล') : ''}</p>
      <p class="hint record-id" translate="no">${esc(s.id)}</p>
    </section>
    <section id="section-reports" class="panel-section" aria-labelledby="section-reports-title" hidden></section>`;
}

/** The terms the BMA map's lines are shown on (`meta.bma.rights`, 0.5.1): the portal states none; the demo owner's
 * decision (2026-12-05 23:32: open data, used without asking); removed if the agency asks. Empty without the record. */
function bmaRights(bma) {
  const r = bma?.rights;
  if (!r) return '';
  const basis = [r.decidedOn ? `ใช้ตามการตัดสินของเจ้าของเดโม ${thaiDate(r.decidedOn)}` : '', r.removeOnRequest ? 'เอาออกเมื่อหน่วยงานขอ' : '']
    .filter(Boolean).join(' · ');
  return `<dt>เงื่อนไขการใช้</dt><dd>หน้าแหล่งไม่ระบุเงื่อนไขการใช้ซ้ำ${basis ? `<br><span class="hint">${esc(basis)}</span>` : ''}</dd>`;
}

/* ---------- BMA intersection (traffic plan T-34) ---------- */

/** Light · heavy · other as one bar; `width` (0–100) is its length in its track (vehicles per hour, T-34). */
function groupBar(m, ink = {}, width = 100, {labels = true} = {}) {
  if (!m?.composition) return '';
  const segs = GROUPS.map(g => {
    const share = m.composition[g].share, w = share * 100;
    return w > 0 ? `<span class="mix-seg is-${g}" style="width:${w.toFixed(2)}%${ink[g] ? `;color:${esc(ink[g])}` : ''}">${labels && w * width / 100 >= 22 ? `<span class="data-number">${esc(pct(share))}</span>` : ''}</span>` : '';
  }).join('');
  return `<span class="junction-track" aria-hidden="true"><span class="mix-bar" style="width:${width.toFixed(1)}%">${segs}</span></span>`;
}
const groupShares = m => (m?.composition ? GROUPS.map(g => `<span>${esc(GROUP_TH[g])} <span class="data-number">${esc(pct(m.composition[g].share))}</span></span>`).join(' · ') : '<span>ไม่มีข้อมูลประเภทรถ</span>');
const surveyDay = j => [Number.isInteger(j.weekday) ? `วัน${WEEKDAY_FULL_TH[j.weekday]}` : '', thaiDate(j.date)].filter(Boolean).join(' ');
const hoursLabel = d => `${d.from}–${d.to} น.`;

/**
 * One intersection surveyed by สจส. (T-34): its survey day, the whole day and each daypart as vehicles per hour with the
 * light · heavy · other split, each road's count, and the three dayparts × six classes of the source. Every number is
 * of that one day at the intersection; none is a line's volume or an average day.
 */
export function renderJunction(j, {meta = {}, mix = {}, others = [], hasLine = () => false, bmaTraffic = null, fillFor = () => null} = {}) {
  if (!j) return '';
  const ink = mix.ink || {};
  const src = meta.source || {};
  const reuse = meta.reuse || {};
  const max = Math.max(1, ...j.dayparts.map(d => d.perHour || 0));
  const dps = j.dayparts.map(d => `<li class="junction-dp">
      <p class="junction-dp-head"><strong>${esc(d.name)}</strong> <span class="hint">${esc(d.window)}</span></p>
      <p class="junction-dp-value"><b class="data-number">${num(Math.round(d.perHour))}</b> <span>คันต่อชั่วโมง</span> <span class="hint">· <span class="data-number">${num(d.count)}</span> คันใน ${num(d.hours)} ชั่วโมง</span></p>
      ${groupBar(d.mix, ink, Math.max(3, (d.perHour / max) * 100), {labels: false})}
      <p class="hint junction-shares">${groupShares(d.mix)}</p>
    </li>`).join('');
  const heads = j.dayparts.map(d => `<th scope="col"><abbr title="${esc(d.label)}">${esc(hoursLabel(d))}</abbr></th>`).join('');
  // 0.9.0: a road whose line is on the map opens it; the count is read there as the road's own (js/bma-counts.js).
  const roadName = a => { const id = a.lines.find(hasLine), name = `<span lang="th" translate="no">${esc(a.name)}</span>`; return id ? `<button type="button" class="link-button" data-action="select-section" data-id="${esc(id)}">${name}</button>` : name; };
  const roads = j.approaches.map(a => `<tr><th scope="row">${roadName(a)}</th>${a.byDaypart.map(v => `<td class="data-number">${num(v)}</td>`).join('')}<td class="data-number"><b>${num(a.total)}</b></td></tr>`).join('');
  const classes = (j.classes || []).map((c, i) => `<tr><th scope="row">${esc(c.column)}<br><span class="hint">${esc(GROUP_TH[c.level1] || c.level1)}${c.fit === 'approx' ? ' · ใกล้เคียง' : ''}</span></th>${j.dayparts.map(d => `<td class="data-number">${num(d.cells[i])}</td>`).join('')}<td class="data-number"><b>${num(j.day.cells[i])}</b></td></tr>`).join('');
  const where = j.point
    ? `<span class="data-number">${esc(j.point[1].toFixed(5))}, ${esc(j.point[0].toFixed(5))}</span><br><span class="hint">${j.where === 'crossing' ? 'คำนวณจากจุดที่ถนนในตารางตัดกันบนแผนที่ กทม. เพราะไฟล์ไม่มีพิกัดที่อ่านได้' : j.where === 'same' ? 'ตำแหน่งของการสำรวจครั้งอื่นที่แยกชื่อเดียวกันและถนนเดียวกัน เพราะพิกัดของครั้งนี้ไม่มีหรือใช้ไม่ได้' : 'ตามไฟล์ของแหล่ง'}</span>`
    : `ไม่ปักบนแผนที่<br><span class="hint">${j.where === 'conflict' ? `พิกัดในไฟล์ (${esc(j.coordText)}) ไม่อยู่บนถนนที่ตารางระบุ จึงไม่ใช้`
      : j.coordText ? `พิกัดในไฟล์อ่านเป็นจุดในกรุงเทพฯ ไม่ได้ (“${esc(j.coordText)}”) จึงไม่เดาตำแหน่ง` : 'ไฟล์ของเดือนนี้ไม่มีพิกัด และหาจุดตัดของถนนในตารางไม่ได้'}</span>`;
  const again = others.length ? `<section class="panel-section" aria-labelledby="junction-again-title">
      <div class="section-heading"><h3 id="junction-again-title">สำรวจครั้งอื่นที่จุดนี้</h3><span class="hint">${num(others.length)} ครั้ง · รวมทั้งแยก</span></div>
      <ul class="survey-list">${others.map(o => `<li><button type="button" class="survey-row" data-action="select-junction" data-id="${esc(o.id)}"><span>${esc(thaiDate(o.date))}</span><span class="data-number">${num(o.total)}</span></button></li>`).join('')}</ul>
    </section>` : '';
  return `<section class="detail-head station junction">
      <button type="button" class="btn quiet back" data-action="back">กลับ</button>
      <p class="eyebrow">ทางแยกที่ สจส. สำรวจ · กรุงเทพมหานคร</p>
      <h2><i class="report-sym is-junctions" aria-hidden="true"></i> <span lang="th" translate="no">${esc(j.name)}</span></h2>
      <p class="store-status"><span class="status-pill tone-neutral">สำรวจวันเดียว</span> <span class="status-pill tone-neutral">${esc(surveyDay(j))}</span></p>
      <section class="volume-card" aria-label="ปริมาณรถที่ทางแยก">
        <p class="eyebrow">รวมทั้งแยก · ${esc(`${j.day.from}.00–${j.day.to}.00 น.`)}</p>
        <p class="volume-number"><strong class="data-number">${num(j.day.count)}</strong><span>คัน</span></p>
        <p class="volume-meta"><span>ใน ${num(j.day.hours)} ชั่วโมงที่สำรวจ</span> · <span>${num(j.approaches.length)} ถนน/ซอย</span> · <span>ไม่นับจักรยานยนต์</span></p>
        ${groupBar(j.day.mix, ink)}
        <ul class="mix-legend">${j.day.mix?.composition ? GROUPS.map(g => `<li><i class="mix-swatch is-${g}" aria-hidden="true"></i><span class="mix-name">${esc(GROUP_TH[g])}</span><b class="data-number">${esc(pct(j.day.mix.composition[g].share))}</b><small><span class="data-number">${num(j.day.mix.composition[g].count)}</span> <span>คัน</span></small></li>`).join('') : ''}</ul>
        ${j.matches ? '' : `<p class="hint">ยอดที่คำนวณไม่เท่ากับยอดรวมทั้งแยกของแหล่ง (<span class="data-number">${num(j.sourceTotal)}</span>)</p>`}
      </section>
    </section>
    <section class="panel-section" aria-labelledby="junction-dp-title">
      <div class="section-heading"><h3 id="junction-dp-title">ตามช่วงเวลา</h3><span class="hint">แท่งยาวตามคันต่อชั่วโมง</span></div>
      <ol class="junction-dps">${dps}</ol>
      <p class="hint">คันต่อชั่วโมง = ยอดของช่วง ÷ จำนวนชั่วโมงของช่วง (คำนวณ) · สัดส่วนต่อยอดของช่วงนั้น (แต่ละช่วงเวลา)</p>
    </section>
    <section class="panel-section" aria-labelledby="junction-road-title">
      <div class="section-heading"><h3 id="junction-road-title">ตามถนน/ซอย</h3><span class="hint">คัน · ตามแหล่ง</span></div>
      <div class="junction-scroll"><table class="mix-table junction-table"><thead><tr><th scope="col">ถนน/ซอย</th>${heads}<th scope="col">รวม</th></tr></thead><tbody>${roads}</tbody>
        <tfoot><tr><th scope="row">รวมทั้งแยก</th>${j.dayparts.map(d => `<td class="data-number">${num(d.count)}</td>`).join('')}<td class="data-number"><b>${num(j.day.count)}</b></td></tr></tfoot></table></div>
      <details class="mix-detail"><summary>ตาราง 3 ช่วง × 6 ประเภทรถ</summary>
        <div class="junction-scroll"><table class="mix-table junction-table"><thead><tr><th scope="col">ประเภทรถตามแหล่ง</th>${heads}<th scope="col">รวม</th></tr></thead><tbody>${classes}</tbody></table></div>
        <p class="hint">กลุ่มตามสัญญาประเภทรถของแผน (scripts/vehicle-classes.json) · ใกล้เคียง = แหล่งไม่บอกขนาดหรือขอบเขตของประเภทนั้น</p>
      </details>
      <ul class="junction-notes">
        <li>สำรวจวันเดียว: เป็นตัวเลขของวันที่สำรวจ ไม่ใช่ค่าเฉลี่ยรายวัน · แต่ละแยกสำรวจคนละวัน</li>
        <li>ถนนที่ผ่านแยกนับรถที่เข้าแยกจากทั้งสองด้าน จึงใช้เป็นยอดของแนวถนนได้ · ถนนที่สิ้นสุดที่แยกมีเฉพาะรถที่เข้าแยก</li>
        <li>ตารางไม่นับจักรยานยนต์ · เมล์เล็กและสามล้อเป็น “อื่น ๆ ตามแหล่ง”</li>
      </ul>
    </section>
    ${tenYearPlace(bmaTraffic, j.place, {fillFor})}${gradeBlock(bmaTraffic, j.place)}${again}
    <section class="panel-section">
      <dl class="facts">
        <dt>วันสำรวจ</dt><dd>${esc(surveyDay(j))}<br><span class="hint">${esc(`${j.day.from}.00–${j.day.to}.00 น.`)} · 3 ช่วงเวลาตามแหล่ง</span></dd>
        <dt>ตำแหน่ง</dt><dd>${where}</dd>
        <dt>แหล่ง</dt><dd>${esc(src.title || '')}${j.file ? ` · ${j.file.month ? esc(monthsLabel([j.file.month])) : `ปี ${j.file.year}`}` : ''}<br><span class="hint">${esc(src.provider || '')}</span></dd>
        <dt>เงื่อนไขการใช้</dt><dd>แหล่งไม่ระบุเงื่อนไขการใช้ซ้ำ${reuse.decidedOn ? `<br><span class="hint">ใช้ตามการตัดสินของเจ้าของเดโม ${esc(thaiDate(reuse.decidedOn))} · เอาออกเมื่อหน่วยงานขอ</span>` : ''}</dd>
        <dt>ตรวจเมื่อ</dt><dd>${esc(thaiDate(src.checked)) || '—'}</dd>
      </dl>
      <p class="links">${src.url ? link(src.url, 'เปิดแหล่งข้อมูล') : ''}${j.file?.download ? ` ${link(j.file.download, j.file.month ? 'ไฟล์ของเดือนนี้' : `ไฟล์ของปี ${j.file.year}`)}` : ''}</p>
      <p class="hint record-id" translate="no">${esc(j.id)}</p>
    </section>`;
}

/**
 * The surveyed intersections in the overview (Bangkok, or the country with their pins on): a switch for the pins and
 * the list in survey order, each with its day and its count 7.00–19.00 (T-34).
 */
export function renderJunctionList(index, {on = false, status = 'ready'} = {}) {
  const head = (hint) => `<div class="section-heading"><h3 id="junction-title">ทางแยกที่ สจส. สำรวจ</h3><span class="hint">${hint}</span></div>`;
  if (status === 'loading' || !index) return `<section class="panel-section" aria-labelledby="junction-title">${head('กำลังโหลด')}</section>`;
  if (status === 'error') return `<section class="panel-section" aria-labelledby="junction-title">${head('โหลดไม่สำเร็จ')}<p class="hint">โหลดรายชื่อทางแยกไม่สำเร็จ ส่วนอื่นของหน้ายังใช้ได้</p></section>`;
  // 0.9.0: every monthly file since June 2565 is on the map; the list keeps to the latest month.
  const rows = latestSurveys(index), month = index.months.slice(-1);
  return `<section class="panel-section junction-block" aria-labelledby="junction-title">
    ${head(`${num(index.places)} จุด · ${esc(periodLabel(index))}`)}
    <p class="hint">ปริมาณรถตามประเภทรถ 7.00–19.00 น. ครั้งละหนึ่งวัน รวม ${num(index.rows.length)} ครั้ง · ยอดของถนนแต่ละสายอยู่ในชุดปริมาณจราจรของ กทม.</p>
    <p><button type="button" class="btn quiet small" data-action="toggle-layer" data-id="junctions" aria-pressed="${on}">${on ? 'ซ่อนบนแผนที่' : 'ดูบนแผนที่'}</button></p>
    <details class="junction-more"><summary>เดือนล่าสุด ${esc(monthsLabel(month))} · ${num(rows.length)} แยก</summary>
      <ul class="junction-list">${rows.map(r => `<li><button type="button" class="junction-row" data-action="select-junction" data-id="${esc(r.id)}"><i class="report-sym is-junctions" aria-hidden="true"></i><span class="junction-name"><span lang="th" translate="no">${esc(r.name)}</span><small>${esc(thaiDate(r.date))}${Number.isFinite(r.lat) ? '' : ' · ไม่มีจุดบนแผนที่'}</small></span><span class="junction-count data-number">${num(r.total)}</span></button></li>`).join('')}</ul>
      <p class="hint">ตัวเลข = คันที่นับ 7.00–19.00 น. ทั้งแยกในวันสำรวจ ไม่นับจักรยานยนต์</p>
    </details>
  </section>`;
}

/* ---------- Active filter chips ---------- */

export function renderFilterChips(values, labels) {
  const chips = [];
  const push = (key, text) => chips.push(`<li><button type="button" class="filter-chip" data-action="clear-filter" data-id="${esc(key)}" aria-label="ล้างตัวกรอง ${esc(text)}"><span>${esc(text)}</span><i aria-hidden="true">×</i></button></li>`);
  if (values.search) push('search', `ค้นหา “${values.search}”`);
  if (values.type) push('type', labels.type[values.type] || values.type);
  if (values.agency) push('agency', labels.agency[values.agency] || values.agency);
  if (values.route) push('route', labels.route(values.route) || values.route);
  if (values.province) push('province', labels.province[values.province] || values.province);
  return chips.length ? `<ul class="filter-chips" aria-label="ตัวกรองที่ใช้อยู่">${chips.join('')}<li><button type="button" class="filter-chip clear-all" data-action="clear-filter" data-id="all">ล้างทั้งหมด</button></li></ul>` : '';
}
