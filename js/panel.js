/**
 * Reading panel views as HTML strings. Pure: no DOM access, no map.
 *
 * Every actionable element carries data-action (and data-id) and the app binds one delegated click handler. Actions:
 *   select-route · select-section · select-province · select-type · series · back · explore-top · clear-focus ·
 *   open-charts · open-table · clear-filter · toggle-layer
 *
 * Copy is Thai, short and visual first (owner, Administrative Area 2026-12-02: icons, symbols and colours before
 * text, the key insight fast). Units: ตอน = one DOH control section record, สาย = one DRR line or one route, ระบบ = one
 * EXAT system; คัน/วัน = the vehicles per day the agency's table reports for its own series. Missing is never zero;
 * a value comes with its unit, year and source or not at all.
 */
import {KIND, provinceByCode, thaiDate, highwayNumber} from './model.js';

const NUMBER = new Intl.NumberFormat('th-TH', {maximumFractionDigits: 0});
const DECIMAL = new Intl.NumberFormat('th-TH', {maximumFractionDigits: 1});
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
export const num = n => NUMBER.format(n);
export const dec = n => DECIMAL.format(n);
const safeURL = value => { try { const u = new URL(value); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } };

export function link(url, label, cls = 'source-link') {
  const u = safeURL(url);
  return u ? `<a class="${cls}" href="${esc(u)}" target="_blank" rel="noopener">${esc(label)}</a>` : '';
}

/** Identity swatch of a road type (LDS categorical series token, never a data scale). */
export const typeSwatch = (type, {wide = false} = {}) => `<i class="type-swatch${wide ? ' is-wide' : ''} is-${esc(type?.id || 'unclassified')}" style="--type-color:var(--${esc(type?.token || 'series-9')}-fill)" aria-hidden="true"></i>`;

/** An agency mark: decorative (alt=""), on a fixed light plate on both themes, never recoloured. */
export function logoMark(logo, {height = 24, title = '', fallback = false} = {}) {
  if (!logo?.file) return '';
  return `<span class="logo-plate${fallback ? ' is-fallback' : ''}" style="--logo-h:${height}px"${title ? ` title="${esc(title)}"` : ''}><img src="${esc(logo.file)}" alt="" height="${height}" loading="lazy" decoding="async"></span>`;
}

export function metricTile(value, label, kind = 'plain', {unit = ''} = {}) {
  const shown = Number.isFinite(value) ? num(value) : '—';
  return `<div class="metric metric-${esc(kind)}"><i class="metric-symbol sym-${esc(kind)}" aria-hidden="true"></i><strong class="data-number">${shown}</strong><span>${esc(label)}${unit ? ` <small>${esc(unit)}</small>` : ''}</span></div>`;
}

/** The colour chip of an AADT value: its LDS `activity` sample (41-value LUT, same HEX on both themes). */
const volumeChip = (fill, ink) => fill ? `<i class="volume-chip" style="background:${esc(fill)};color:${esc(ink || '#182327')}" aria-hidden="true"></i>` : '';

function seriesSwitch(current, meta) {
  return `<div class="series-switch" role="group" aria-label="ชุดปริมาณจราจร (ไม่เทียบข้ามชุด)">${['doh', 'drr'].map(k => {
    const m = meta[k] || {};
    return `<button type="button" class="series-button" data-action="series" data-id="${k}" aria-pressed="${current === k}"><span>${esc(KIND[k].short)} ${esc(String(m.year || ''))}</span></button>`;
  }).join('')}</div>`;
}

const routeLabel = (s, route) => {
  if (!s) return '';
  if (s.kind === 'doh') return `ทล.${highwayNumber(s.routeCode)} ${s.name}`;
  if (s.kind === 'drr') return `${s.routeCode ? `${s.routeCode} ` : ''}${s.name}`;
  return route?.name || s.name;
};

/* ---------- Overview ---------- */

export function renderOverview({insight, series = 'doh', seriesMeta = {}, summary, agencies = [], logos = {}, types = [], typeCounts = new Map(), provinces = [],
  status = [], focusMode = 'auto', asOf = '', provinceName = '', counts = {}, routeById = new Map(), fillFor = () => null, filtered = false} = {}) {
  const meta = seriesMeta[series] || {};
  let aha;
  if (!summary.sections) {
    aha = `<section class="aha" aria-label="ข้อค้นพบ"><p class="eyebrow">ข้อค้นพบแรก</p><h2>ไม่พบถนนตามตัวกรองนี้</h2>
      <div class="aha-actions"><button type="button" data-action="clear-filter" data-id="all" class="btn">ล้างตัวกรอง</button></div></section>`;
  } else if (insight?.lead?.length) {
    const [first, ...rest] = insight.lead;
    const route = routeById.get(first.section.routeId);
    const chip = fillFor(first.v, series);
    const others = rest.map((r, i) => {
      const c = fillFor(r.v, series);
      return `<li><button type="button" class="lead-row" data-action="select-section" data-id="${esc(r.id)}"><span class="lead-rank data-number">${i + 2}</span>${volumeChip(c?.fill, c?.ink)}<span class="lead-name">${esc(routeLabel(r.section, routeById.get(r.section.routeId)))}</span><span class="lead-value data-number">${num(r.v)}</span></button></li>`;
    }).join('');
    // A place beside the value only when the agency's table names it (DOH: the survey station's province).
    const where = first.provinceTable ? provinceByCode(first.provinceTable)?.th || '' : '';
    const share = insight.topProvince && insight.rows > 3 ? `<p class="aha-secondary"><strong class="data-number">${num(insight.topProvince.count)}</strong> ใน ${num(insight.rows)} อันดับอยู่ใน${esc(insight.topProvince.name)}${insight.topProvince.basis === 'line' ? ' <span class="hint">ตามแนวที่วาด</span>' : ''}</p>` : '';
    const toggle = focusMode === 'auto'
      ? '<button type="button" data-action="clear-focus" class="btn">ดูทั้งหมด</button>'
      : '<button type="button" data-action="explore-top" class="btn primary">โฟกัสทางที่รถมากที่สุด</button>';
    aha = `<section class="aha${focusMode === 'auto' ? ' is-auto' : ''}" aria-label="ข้อค้นพบ"><div class="aha-top"><p class="eyebrow">ข้อค้นพบแรก${provinceName ? ` · ${esc(provinceName)}` : ''}</p>${seriesSwitch(series, seriesMeta)}</div>
      <h2><span class="aha-number data-number">${num(first.v)}</span><span class="aha-unit">คัน/วัน</span></h2>
      <p class="aha-headline">${volumeChip(chip?.fill, chip?.ink)}<button type="button" class="link-button" data-action="select-section" data-id="${esc(first.id)}">${esc(routeLabel(first.section, route))}</button>${where ? `<span class="aha-place"> · ${esc(where)}</span>` : ''}</p>
      <p class="aha-copy">${series === 'drr' ? 'สาย' : 'ช่วงทาง'}ที่รถมากที่สุดของ${esc(meta.label || '')} · ${esc(meta.period || '')}</p>
      <ol class="aha-lead" start="2">${others}</ol>
      ${share}
      <div class="aha-actions">${toggle}<button type="button" data-action="open-charts" class="btn quiet">${num(insight.rows)} อันดับ</button></div></section>`;
  } else {
    aha = `<section class="aha" aria-label="ข้อค้นพบ"><div class="aha-top"><p class="eyebrow">ข้อค้นพบแรก${provinceName ? ` · ${esc(provinceName)}` : ''}</p>${seriesSwitch(series, seriesMeta)}</div>
      <h2><span class="aha-number data-number">${num(summary.sections)}</span><span class="aha-unit">${esc(summary.unit || 'ตอนและสาย')}</span></h2>
      <p class="aha-copy">ไม่มีรายการปริมาณจราจรของ${esc(meta.label || '')}ในตัวกรองนี้</p>
      <div class="aha-actions"><button type="button" data-action="open-table" class="btn">ดูรายการ</button></div></section>`;
  }
  const metrics = `<section class="metrics" aria-label="ตัวเลขของข้อมูลที่เลือก">
    ${metricTile(summary.byKind.doh, 'ตอนควบคุม ทล.', 'doh')}
    ${metricTile(summary.byKind.drr, 'สาย ทช.', 'drr')}
    ${metricTile(summary.byKind.exat, 'ทางพิเศษ', 'exat')}
    ${metricTile(summary.provinces, 'จังหวัด', 'province')}
  </section>`;
  const maxRecords = Math.max(1, ...agencies.map(a => a.records));
  const agencyList = agencies.length ? `<section class="panel-section" aria-labelledby="agency-title">
    <div class="section-heading"><h3 id="agency-title">ใครดูแลถนน</h3><span class="hint">${num(counts.records || 0)} ระเบียนในชีต</span></div>
    <ol class="agency-list">${agencies.map(a => {
      const logo = logos[a.logo];
      const pct = Math.max(2, Math.round((a.records / maxRecords) * 100));
      const sub = a.kind === 'group' ? `${num(a.authorities || 0)} หน่วยงาน${a.logoFallback ? ' · ตราแทน' : ''}` : a.drawn ? `บนแผนที่ ${num(a.drawn)}` : 'ยังไม่มีแนวบนแผนที่';
      return `<li class="agency-row${a.kind === 'none' ? ' is-none' : ''}"><span class="agency-mark">${logo ? logoMark(logo, {height: 28, fallback: a.logoFallback}) : `<i class="agency-blank" aria-hidden="true"></i>`}</span>
        <span class="agency-name">${esc(a.th)}<small>${esc(sub)}</small></span>
        <span class="rank-track" aria-hidden="true"><span class="rank-fill" style="width:${pct}%"></span></span>
        <span class="rank-value data-number">${num(a.records)}</span></li>`;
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
  return `${aha}${metrics}${filtered ? '' : agencyList}${typeList}${upcoming}${provinceList}<p class="hint panel-foot">CityMETER Road · ข้อมูล ${esc(thaiDate(asOf))}</p>`;
}

/* ---------- Route ---------- */

export function renderRoute(p, {types = new Map(), logos = {}, agencies = new Map(), fillFor = () => null, series = 'doh'} = {}) {
  if (!p) return '';
  const r = p.route;
  const type = types.get(r.typeId);
  const agency = agencies.get(r.agencyId);
  const logo = logos[agency?.logo];
  const unit = p.kind?.unitTh || 'ตอน';
  const rows = p.sections.map(s => {
    const t = s.traffic.find(x => x.series === series) || s.traffic[0];
    const c = t ? fillFor(t.v, t.series) : null;
    return `<li><button type="button" class="station-row${s.inScope ? '' : ' is-quiet'}" data-action="select-section" data-id="${esc(s.id)}">
      <span class="station-seq" aria-hidden="true">${esc(r.kind === 'doh' ? s.sectionCode : '•')}</span>
      <span class="station-text"><strong>${esc(s.name)}</strong><span>${[s.fromRef && s.toRef ? `กม. ${esc(s.fromRef)}–${esc(s.toRef)}` : '', Number.isFinite(s.lengthKm) ? `${dec(s.lengthKm)} กม.` : '', s.provinceCode ? esc(provinceByCode(s.provinceCode)?.th || '') : ''].filter(Boolean).join(' · ')}</span></span>
      ${t ? `<span class="row-volume">${volumeChip(c?.fill, c?.ink)}<span class="data-number">${num(t.v)}</span></span>` : ''}</button></li>`;
  }).join('');
  const status = p.status.length ? `<section class="panel-section"><div class="section-heading"><h3>ประกาศล่าสุด</h3><span class="hint">ตามแหล่ง ไม่ใช่การเดินรถสด</span></div>
    <ul class="status-list">${p.status.map(s => `<li class="status-row tone-${esc(s.tone)}"><i class="status-dot" aria-hidden="true"></i><span class="status-text"><strong>${esc(s.road)}</strong><span>${esc(s.th)}${s.from ? ` · มีผล ${esc(thaiDate(s.from))}` : s.published ? ` · ประกาศ ${esc(thaiDate(s.published))}` : ''}</span></span>${link(s.url, 'แหล่ง')}</li>`).join('')}</ul></section>` : '';
  const peakChip = p.peak ? fillFor(p.peak.v, p.peak.series) : null;
  return `<section class="detail-head route">
      <button type="button" class="btn quiet back" data-action="back">กลับ</button>
      <p class="eyebrow">สายทาง · ${esc(p.kind?.th || '')}</p>
      <div class="line-title">${logo ? logoMark(logo, {height: 34, title: agency?.th || ''}) : ''}<h2>${typeSwatch(type)} ${esc(p.title)}</h2></div>
      ${r.full && r.full !== p.title ? `<p class="subtle">${esc(r.full)}</p>` : ''}
      <p class="store-status"><span class="status-pill tone-neutral">${esc(type?.th || '')}</span></p>
      <div class="metrics compact">${metricTile(p.sectionsCount, unit, r.kind)}${metricTile(p.provinces.length, 'จังหวัด', 'province')}${p.peak ? `<div class="metric metric-volume">${volumeChip(peakChip?.fill, peakChip?.ink)}<strong class="data-number">${num(p.peak.v)}</strong><span>คัน/วัน สูงสุด</span></div>` : ''}</div>
      <dl class="facts">
        ${Number.isFinite(p.lengthKm) ? `<dt>ความยาว</dt><dd><span class="data-number">${dec(p.lengthKm)}</span> กม.<br><span class="hint">ผลรวมความยาวตามแหล่งของทุกรายการในสายทางนี้ · ${esc(p.kind?.period || '')}</span></dd>` : ''}
        <dt>ผู้ดูแลตามแหล่ง</dt><dd>${esc(agency?.th || p.kind?.th || 'ไม่ระบุ')}</dd>
        <dt>จังหวัด</dt><dd>${p.provinces.map(x => `<button type="button" class="link-button" data-action="select-province" data-id="${esc(x.code)}">${esc(x.th)}</button>`).join(' · ') || 'ไม่ระบุ'}<br><span class="hint">ทุกจังหวัดที่แนวในสายทางนี้ผ่าน (คำนวณเพื่อแสดงผล)</span></dd>
      </dl>
      <div class="detail-actions"><button type="button" class="btn" data-action="open-table">ดูรายการ</button><button type="button" class="btn quiet" data-action="open-charts">เปรียบเทียบ</button></div>
    </section>
    ${status}
    <section class="panel-section"><div class="section-heading"><h3>${esc(unit)}</h3><span class="hint">${num(p.sections.length)}${r.kind === 'doh' ? ' · เรียงตามรหัสตอน' : ''}</span></div><ol class="outlet-list">${rows}</ol></section>`;
}

/* ---------- Section (one record) ---------- */

const OPERATION = {
  current_operation_unconfirmed: 'อยู่ในทะเบียนของหน่วยงาน · ยังไม่ยืนยันการเปิดใช้ปัจจุบัน',
  undated_published_catalogue_not_live_verified: 'อยู่ในบัญชีที่เผยแพร่ ไม่ระบุวันที่ · ยังไม่ยืนยันการเปิดใช้ปัจจุบัน',
};

export function renderSection(d, {types = new Map(), logos = {}, agencies = new Map(), fillFor = () => null} = {}) {
  if (!d) return '';
  const s = d.section;
  const type = types.get(s.typeId);
  const agency = agencies.get(s.agencyId);
  const logo = logos[agency?.logo];
  const kind = KIND[s.kind] || {};
  const eyebrow = s.kind === 'doh' ? `ตอนควบคุม · ทล.${esc(highwayNumber(s.routeCode))}` : s.kind === 'drr' ? `สายทางชนบท · ${esc(s.routeCode)}` : 'ระบบทางพิเศษ';
  const traffic = d.traffic.map(t => {
    const c = fillFor(t.v, t.series);
    const m = t.meta || {};
    const row = (m.rowsById || new Map()).get(s.id) || {};
    return `<section class="volume-card" aria-label="ปริมาณจราจร">
      <p class="eyebrow">ปริมาณจราจร · ${esc(m.label || '')} ปี ${esc(String(m.year || ''))}</p>
      <p class="volume-number">${volumeChip(c?.fill, c?.ink)}<strong class="data-number">${num(t.v)}</strong><span>คัน/วัน</span></p>
      <p class="volume-meta">อันดับ <strong class="data-number">${num(t.rank)}</strong> จาก ${num(m.rows || 100)} ในชุดนี้${row.kmPoint ? ` · จุดสำรวจ กม. ${esc(row.kmPoint)}` : ''}${row.provinceTable ? ` · ${esc(provinceByCode(row.provinceTable)?.th || row.provinceTable)}` : ''}</p>
      <p class="hint">${esc(m.grain || '')} · ${esc(m.scope || '')}${m.url ? ` · ${link(m.url, 'แหล่ง')}` : ''}</p>
    </section>`;
  }).join('');
  const route = d.route;
  return `<section class="detail-head station">
      <button type="button" class="btn quiet back" data-action="back">กลับ</button>
      <p class="eyebrow">${eyebrow}</p>
      <h2>${typeSwatch(type)} ${esc(s.name)}</h2>
      <p class="subtle">${esc([s.kind === 'doh' && s.sectionCode ? `รหัสตอน ${s.sectionCode}` : '', route && route.full && s.kind === 'doh' ? route.full : ''].filter(Boolean).join(' · '))}</p>
      <p class="store-status"><span class="status-pill tone-neutral">${esc(type?.th || '')}</span>${s.hierarchy && s.hierarchy !== 'ไม่ระบุ' ? ` <span class="status-pill tone-neutral">${esc(s.hierarchy)}</span>` : ''}</p>
      ${traffic}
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
