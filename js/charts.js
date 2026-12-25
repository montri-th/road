/**
 * Road charts rendered as plain HTML — no chart vendor.
 *
 *  - traffic  : the ranked rows of ONE traffic series (vehicles/day as the agency's table reports them, one year);
 *               fill = the value's sample of the LDS `activity` 41-value LUT within this series, same HEX on both
 *               themes. The other series is a switch, never bars on the same axis (two agencies count differently).
 *  - agencies : source observations per responsible-agency group (LDS `count` classes) — records, not lengths.
 *  - length   : the official network lengths one source reports per category for one year (OTP, km; LDS `count`), and
 *               under them one category year by year with the shared trend module (time-series plan TS-20).
 *  - time     : time patterns read from CityMETER production when opened (js/time-chart.js, traffic plan T-31, T-33).
 *
 * Every mark is a real <button> (keyboard and screen readers get the same actions). Clicks emit {type, id}.
 */
import {buildCountClasses, classify, FAMILIES} from './scales.js';
import {pct} from './mix.js';
import {renderTimeView} from './time-chart.js';
import {lengthHtml} from './trend-view.js';
import {LANG} from './shell/i18n.js';

const NUMBER = new Intl.NumberFormat('th-TH', {maximumFractionDigits: 0});
const DECIMAL = new Intl.NumberFormat('th-TH', {maximumFractionDigits: 1});
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const num = n => NUMBER.format(n);
const dec = n => DECIMAL.format(n);

function empty(element, message) {
  element.innerHTML = `<div class="chart-empty"><p>${esc(message)}</p></div>`;
}

/** The series switcher: one series at a time, never two agencies on one axis. */
const seriesSwitcher = (meta, series) => `<div class="metric-switch" role="group" aria-label="เลือกชุดปริมาณจราจร">${Object.keys(meta.all || {}).map(k => `<button type="button" class="chip-button" data-series="${k}" aria-pressed="${k === series}">${esc(meta.all[k].label || k)} · ${esc(String(meta.all[k].year || ''))}</button>`).join('')}</div>`;

/** T-11: rank by volume, or by the heavy or motorcycle share inside the chosen series (never across series). */
const RANK_LABEL = {volume: 'ปริมาณรถ', heavy: 'รถหนักมากที่สุด', motorcycle: 'จักรยานยนต์มากที่สุด'};
function rankSwitch(rank = {}) {
  const ready = rank.state === 'ready';
  const note = rank.state === 'loading' ? '<span class="hint">กำลังโหลดประเภทรถ</span>' : rank.state === 'failed' ? '<span class="hint">ไม่แสดงประเภทรถ</span>' : '';
  return `<div class="metric-switch" role="group" aria-label="เรียงอันดับตาม">${Object.keys(RANK_LABEL).map(k => `<button type="button" class="chip-button" data-rank="${k}" aria-pressed="${(rank.by || 'volume') === k}"${k !== 'volume' && !ready ? ' disabled' : ''}>${RANK_LABEL[k]}</button>`).join('')}${note}</div>`;
}

function bindTraffic(element, select) {
  element.querySelectorAll('[data-section]').forEach(b => b.addEventListener('click', () => { if (b.dataset.section) select({type: 'section', id: b.dataset.section}); }));
  element.querySelectorAll('[data-series]').forEach(b => b.addEventListener('click', () => select({type: 'series', id: b.dataset.series})));
  element.querySelectorAll('[data-rank]').forEach(b => b.addEventListener('click', () => { if (!b.disabled) select({type: 'rank', id: b.dataset.rank}); }));
}

/**
 * T-11: the records with the highest heavy (or motorcycle) share inside the chosen series, the first 30 of N. Bar length
 * is the percentage on a fixed 0–100 track (not relative to the top row); one fill, carrying no value of its own; the
 * low-volume cut and the records without classes are said under the chart.
 */
function shareBars(element, {rows, meta, series, selectedId, labelFor, rank}, select) {
  const word = rank.by === 'heavy' ? 'รถหนัก' : 'จักรยานยนต์';
  const unit = meta.unit || 'คัน/วัน';
  const head = `${seriesSwitcher(meta, series)}${rankSwitch(rank)}`;
  if (rank.by === 'motorcycle' && !rank.has) {
    element.innerHTML = `${head}<div class="chart-empty"><p>ตารางของชุดนี้ไม่มีประเภทจักรยานยนต์</p></div>`;
    bindTraffic(element, select); return;
  }
  if (!rows.length) {
    element.innerHTML = `${head}<div class="chart-empty"><p>ไม่มีระเบียนที่มีประเภทรถในตัวกรองนี้</p></div>`;
    bindTraffic(element, select); return;
  }
  const what = rank.by === 'heavy' ? 'สัดส่วนรถหนัก ไม่รวมจักรยานยนต์' : 'สัดส่วนจักรยานยนต์ของรถทุกประเภทที่แหล่งนับ';
  const fill = rank.by === 'heavy' ? 'var(--series-5-fill)' : 'var(--border-emphasis)';
  element.innerHTML = `${head}<p class="chart-caption"><span>${esc(meta.label || '')}</span> <span>${meta.fiscal ? 'ปีงบประมาณ' : 'ปี'} ${esc(String(meta.year || ''))}</span> · <span>${what}</span> · <span>${rank.n > rows.length ? `${num(rows.length)} แรกจาก ${num(rank.n)}` : num(rank.n)} อันดับในตัวกรอง</span>${meta.url ? ` · <a class="source-link" href="${esc(meta.url)}" target="_blank" rel="noopener">แหล่ง</a>` : ''}</p>
    <ol class="chart-bars">${rows.map((r, i) => {
      const pressed = r.id && r.id === selectedId;
      const label = labelFor(r);
      return `<li><button type="button" class="bar-row${pressed ? ' is-selected' : ''}${r.id ? '' : ' is-unmapped'}" data-section="${esc(r.id || '')}" aria-pressed="${Boolean(pressed)}"${r.id ? '' : ' disabled'}
        aria-label="อันดับ ${i + 1} ${esc(label)}: ${word} ${esc(pct(r.share))}${r.id ? ' กดเพื่อดูช่วงทางนี้' : ' ยังไม่มีแนวเส้นที่จับคู่ได้'}">
        <span class="bar-rank data-number" aria-hidden="true">${num(i + 1)}</span>
        <span class="bar-label">${esc(label)}</span>
        <span class="bar-track" aria-hidden="true"><span class="bar-fill" style="width:${Math.max(1, Math.min(100, r.share * 100)).toFixed(1)}%;background:${fill}"></span></span>
        <span class="bar-value" aria-hidden="true"><b class="data-number">${esc(pct(r.share))}</b><small>${word}</small></span></button></li>`;
    }).join('')}</ol>
    <p class="chart-legend"><span>ไม่นับระเบียนที่ปริมาณต่ำกว่าเปอร์เซ็นไทล์ที่ 10 ของชุด</span>${Number.isFinite(rank.cut) ? ` <span>(ต่ำกว่า ${num(rank.cut)} ${esc(unit)})</span>` : ''}${rank.missing ? ` · <span>${num(rank.missing)} ระเบียนไม่มีข้อมูลประเภทรถ</span>` : ''} · <span>ความยาวแท่งตามร้อยละ 0–100</span> · <span>เรียงภายในชุดนี้ ไม่เทียบข้ามชุด</span></p>`;
  bindTraffic(element, select);
}

function trafficBars(element, {rows, meta, series, selectedId, fillFor, labelFor, rank = {}}, select) {
  if (!rows.length) { empty(element, 'ไม่มีช่วงทางใช้มากของชุดนี้ในตัวกรอง'); return; }
  const max = Math.max(1, ...rows.map(r => r.v));
  const unit = meta.unit || 'คัน/วัน';
  const switcher = `${seriesSwitcher(meta, series)}${rankSwitch(rank)}`;
  element.innerHTML = `${switcher}<p class="chart-caption">${esc(meta.label || '')} ${meta.fiscal ? 'ปีงบประมาณ' : 'ปี'} ${esc(String(meta.year || ''))} · ${esc(unit)} ตามตาราง · ${meta.total > rows.length ? `${num(rows.length)} แรกจาก ${num(meta.total)}` : num(rows.filter(r => !r.end).length)} อันดับในตัวกรอง${meta.url ? ` · <a class="source-link" href="${esc(meta.url)}" target="_blank" rel="noopener">แหล่ง</a>` : ''}</p>
    <ol class="chart-bars">${rows.map(r => {
      const pressed = r.id && r.id === selectedId;
      const c = fillFor(r.v, series);
      const label = labelFor(r);
      return `<li><button type="button" class="bar-row${pressed ? ' is-selected' : ''}${r.id ? '' : ' is-unmapped'}" data-section="${esc(r.id || '')}" aria-pressed="${Boolean(pressed)}"${r.id ? '' : ' disabled'}
        aria-label="${r.end ? '' : `อันดับ ${num(r.rank)} `}${esc(label)}: ${r.end ? 'อย่างน้อย ' : ''}${num(r.v)} ${esc(unit)}${r.id ? ' กดเพื่อดูช่วงทางนี้' : ' ยังไม่มีแนวเส้นที่จับคู่ได้'}">
        <span class="bar-rank data-number" aria-hidden="true">${r.end ? '–' : num(r.rank)}</span>
        <span class="bar-label">${esc(label)}</span>
        <span class="bar-track" aria-hidden="true"><span class="bar-fill" style="width:${Math.max(2, Math.round((r.v / max) * 100))}%;background:${esc(c?.fill || '')}"></span></span>
        <span class="bar-value" aria-hidden="true"><b class="data-number">${r.end ? '≥' : ''}${num(r.v)}</b><small>${esc(unit)}</small></span></button></li>`;
    }).join('')}</ol>
    <p class="chart-legend">สีตามค่าในชุดนี้ (LDS activity 41 ระดับ สเกลลอการิทึม ค่าต่ำสุด–สูงสุดของ ${num(meta.rows || rows.length)} อันดับ) · ความยาวแท่งตามค่าจริง · ${esc(meta.note || '')}</p>`;
  bindTraffic(element, select);
}

/** An agency group → the value of the page's ผู้ดูแล filter (owner 2026-12-17: a bar opens the records it counts). The other
 * local governments and the records without an agency have no filter of their own: their bars stay pictures. */
const AGENCY_FILTER = Object.freeze({'AGENCY:TH:DOH': 'doh', 'AGENCY:TH:DRR': 'drr', 'AGENCY:TH:EXAT': 'exat', 'AGENCY:TH:BMA': 'bma', 'AGENCY:TH:PATTAYA': 'pty'});

function agencyBars(element, groups, select = () => {}) {
  const list = groups.filter(g => g.records > 0);
  if (!list.length) { empty(element, 'ไม่มีระเบียน'); return; }
  const classes = buildCountClasses(list.map(g => g.records));
  const max = Math.max(1, ...list.map(g => g.records));
  element.innerHTML = `<p class="chart-caption">ระเบียนถนนตามแหล่งในชีตวิจัย แยกตามผู้ดูแลที่แหล่งระบุ · นับระเบียน ไม่ใช่ความยาวหรือถนนไม่ซ้ำ</p>
    <ol class="chart-bars">${list.map((g, i) => {
      const cls = classify(g.records, classes);
      const inner = `<span class="bar-rank data-number" aria-hidden="true">${i + 1}</span>
        <span class="bar-label">${esc(g.th)}${g.authorities ? ` <small>${num(g.authorities)} หน่วยงาน</small>` : ''}</span>
        <span class="bar-track" aria-hidden="true"><span class="bar-fill" style="width:${Math.max(2, Math.round((g.records / max) * 100))}%;background:${cls.fill}"></span></span>
        <span class="bar-value" aria-hidden="true"><b class="data-number">${num(g.records)}</b><small>ระเบียน</small></span>`;
      const f = AGENCY_FILTER[g.id];
      return f ? `<li><button type="button" class="bar-row" data-agency="${f}" aria-label="${esc(g.th)}: ${num(g.records)} ระเบียน · กดเพื่อแสดงเฉพาะผู้ดูแลนี้บนแผนที่">${inner}</button></li>`
        : `<li><div class="bar-row is-static" role="img" aria-label="${esc(g.th)}: ${num(g.records)} ระเบียน">${inner}</div></li>`;
    }).join('')}</ol>
    <p class="chart-legend"><span class="legend-title">ระดับสี (ระเบียนต่อกลุ่ม, ${num(classes.classCount)} ระดับเท่าช่วง):</span>${classes.classes.map(c => `<span class="legend-step"><i style="background:${c.fill}" aria-hidden="true"></i>${esc(c.label)}</span>`).join('')}</p>`;
  element.querySelectorAll('[data-agency]').forEach(b => b.addEventListener('click', () => select({type: 'agency', id: b.dataset.agency})));
}

function lengthBars(element, measures, meta, trend = null) {
  const years = [...new Set(measures.map(m => m.yearBe))].sort((a, b) => b - a);
  const year = years[0];
  const rows = measures.filter(m => m.yearBe === year && Number.isFinite(m.value)).sort((a, b) => b.value - a.value);
  if (!rows.length) { empty(element, 'ไม่มีความยาวทางการของปีล่าสุด'); return; }
  const max = Math.max(1, ...rows.map(r => r.value));
  const classes = buildCountClasses(rows.map(r => Math.round(r.value)));
  element.innerHTML = `<p class="chart-caption">ความยาวโครงข่ายที่${esc(meta.provider || 'หน่วยงาน')}รายงาน ปี ${esc(String(year))} · กม. · แยกหมวดตามรายงาน ไม่รวมเป็นยอดเดียว${meta.url ? ` · <a class="source-link" href="${esc(meta.url)}" target="_blank" rel="noopener">แหล่ง</a>` : ''}</p>
    <ol class="chart-bars">${rows.map((r, i) => {
      const cls = classify(Math.round(r.value), classes);
      return `<li><div class="bar-row is-static" role="img" aria-label="${esc(r.category)} (${esc(r.agency)}): ${dec(r.value)} กิโลเมตร">
        <span class="bar-rank data-number" aria-hidden="true">${i + 1}</span>
        <span class="bar-label">${esc(r.category)} <small>${esc(r.agency)}</small></span>
        <span class="bar-track" aria-hidden="true"><span class="bar-fill" style="width:${Math.max(1, Math.round((r.value / max) * 100))}%;background:${cls.fill}"></span></span>
        <span class="bar-value" aria-hidden="true"><b class="data-number">${num(Math.round(r.value))}</b><small>กม.</small></span></div></li>`;
    }).join('')}</ol>
    <p class="chart-legend">ยอดรวมทางการแยกปีจากแหล่งเดียว ไม่บวกกับความยาวของแนวเส้นบนแผนที่ · ${esc(meta.license || '')}</p>`
    + (trend?.set?.cats?.length ? lengthHtml(trend.set, {cat: trend.cat, chip: trend.chip, lang: LANG}) : '');
}

/** Render one view into #elementId. Returns an idempotent disposer. */
export function renderInsightChart({elementId, view = 'traffic', traffic = {}, groups = [], measures = [], measuresMeta = {}, lengths = null, time = null, theme} = {}, onSelect = () => {}) {
  const element = document.getElementById(elementId);
  if (!element) return () => {};
  const select = typeof onSelect === 'function' ? onSelect : () => {};
  element.replaceChildren();
  if (theme) element.dataset.chartTheme = theme;
  const labels = {traffic: 'ช่วงทางที่รถมากที่สุดของชุดที่เลือก', agencies: 'ระเบียนถนนต่อผู้ดูแล', length: 'ความยาวโครงข่ายทางการต่อหมวด', time: 'รูปแบบตามวันและชั่วโมง'};
  element.setAttribute('aria-label', labels[view] || labels.traffic);
  try {
    if (view === 'time') renderTimeView(element, time || {}, select, {theme: theme === 'dark' ? 'dark' : 'light'});
    else if (view === 'agencies') agencyBars(element, groups, select);
    else if (view === 'length') {
      lengthBars(element, measures, measuresMeta, lengths);
      element.querySelectorAll('[data-length-cat]').forEach(b => b.addEventListener('click', () => select({type: 'length-cat', id: b.dataset.lengthCat})));
      element.querySelectorAll('[data-trend-chip]').forEach(b => b.addEventListener('click', () => select({type: 'trend-chip', id: b.dataset.trendChip})));
    }
    else if (traffic.rank?.by && traffic.rank.by !== 'volume') shareBars(element, traffic, select);
    else trafficBars(element, traffic, select);
  } catch (error) {
    console.error('CityMETER Road chart could not render:', error);
    empty(element, 'แสดงกราฟไม่ได้ในขณะนี้ โปรดดูข้อมูลเดียวกันในตาราง');
  }
  return () => element.replaceChildren();
}

export const ACTIVITY = FAMILIES.activity;
