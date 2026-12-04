/**
 * Road charts rendered as plain HTML — no chart vendor.
 *
 *  - traffic  : the ranked rows of ONE traffic series (vehicles/day as the agency's table reports them, one year);
 *               fill = the value's sample of the LDS `activity` 41-value LUT within this series, same HEX on both
 *               themes. The other series is a switch, never bars on the same axis (two agencies count differently).
 *  - agencies : source observations per responsible-agency group (LDS `count` classes) — records, not lengths.
 *  - length   : the official network lengths one source reports per category for one year (OTP, km; LDS `count`).
 *
 * Every mark is a real <button> (keyboard and screen readers get the same actions). Clicks emit {type, id}.
 */
import {buildCountClasses, classify, FAMILIES} from './scales.js';

const NUMBER = new Intl.NumberFormat('th-TH', {maximumFractionDigits: 0});
const DECIMAL = new Intl.NumberFormat('th-TH', {maximumFractionDigits: 1});
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const num = n => NUMBER.format(n);
const dec = n => DECIMAL.format(n);

function empty(element, message) {
  element.innerHTML = `<div class="chart-empty"><p>${esc(message)}</p></div>`;
}

function trafficBars(element, {rows, meta, series, selectedId, fillFor, labelFor}, select) {
  if (!rows.length) { empty(element, 'ไม่มีช่วงทางใช้มากของชุดนี้ในตัวกรอง'); return; }
  const max = Math.max(1, ...rows.map(r => r.v));
  const unit = meta.unit || 'คัน/วัน';
  const switcher = `<div class="metric-switch" role="group" aria-label="เลือกชุดปริมาณจราจร">${Object.keys(meta.all || {}).map(k => `<button type="button" class="chip-button" data-series="${k}" aria-pressed="${k === series}">${esc(meta.all[k].label || k)} · ${esc(String(meta.all[k].year || ''))}</button>`).join('')}</div>`;
  element.innerHTML = `${switcher}<p class="chart-caption">${esc(meta.label || '')} ${meta.fiscal ? 'ปีงบประมาณ' : 'ปี'} ${esc(String(meta.year || ''))} · ${esc(unit)} ตามตาราง · ${meta.total > rows.length ? `${num(rows.length)} แรกจาก ${num(meta.total)}` : num(rows.length)} อันดับในตัวกรอง${meta.url ? ` · <a class="source-link" href="${esc(meta.url)}" target="_blank" rel="noopener">แหล่ง</a>` : ''}</p>
    <ol class="chart-bars">${rows.map(r => {
      const pressed = r.id && r.id === selectedId;
      const c = fillFor(r.v, series);
      const label = labelFor(r);
      return `<li><button type="button" class="bar-row${pressed ? ' is-selected' : ''}${r.id ? '' : ' is-unmapped'}" data-section="${esc(r.id || '')}" aria-pressed="${Boolean(pressed)}"${r.id ? '' : ' disabled'}
        aria-label="อันดับ ${num(r.rank)} ${esc(label)}: ${num(r.v)} ${esc(unit)}${r.id ? ' กดเพื่อดูช่วงทางนี้' : ' ยังไม่มีแนวเส้นที่จับคู่ได้'}">
        <span class="bar-rank data-number" aria-hidden="true">${num(r.rank)}</span>
        <span class="bar-label">${esc(label)}</span>
        <span class="bar-track" aria-hidden="true"><span class="bar-fill" style="width:${Math.max(2, Math.round((r.v / max) * 100))}%;background:${esc(c?.fill || '')}"></span></span>
        <span class="bar-value" aria-hidden="true"><b class="data-number">${num(r.v)}</b><small>${esc(unit)}</small></span></button></li>`;
    }).join('')}</ol>
    <p class="chart-legend">สีตามค่าในชุดนี้ (LDS activity 41 ระดับ สเกลลอการิทึม ค่าต่ำสุด–สูงสุดของ ${num(meta.rows || rows.length)} อันดับ) · ความยาวแท่งตามค่าจริง · ${esc(meta.note || '')}</p>`;
  element.querySelectorAll('[data-section]').forEach(b => b.addEventListener('click', () => { if (b.dataset.section) select({type: 'section', id: b.dataset.section}); }));
  element.querySelectorAll('[data-series]').forEach(b => b.addEventListener('click', () => select({type: 'series', id: b.dataset.series})));
}

function agencyBars(element, groups) {
  const list = groups.filter(g => g.records > 0);
  if (!list.length) { empty(element, 'ไม่มีระเบียน'); return; }
  const classes = buildCountClasses(list.map(g => g.records));
  const max = Math.max(1, ...list.map(g => g.records));
  element.innerHTML = `<p class="chart-caption">ระเบียนถนนตามแหล่งในชีตวิจัย แยกตามผู้ดูแลที่แหล่งระบุ · นับระเบียน ไม่ใช่ความยาวหรือถนนไม่ซ้ำ</p>
    <ol class="chart-bars">${list.map((g, i) => {
      const cls = classify(g.records, classes);
      return `<li><div class="bar-row is-static" role="img" aria-label="${esc(g.th)}: ${num(g.records)} ระเบียน">
        <span class="bar-rank data-number" aria-hidden="true">${i + 1}</span>
        <span class="bar-label">${esc(g.th)}${g.authorities ? ` <small>${num(g.authorities)} หน่วยงาน</small>` : ''}</span>
        <span class="bar-track" aria-hidden="true"><span class="bar-fill" style="width:${Math.max(2, Math.round((g.records / max) * 100))}%;background:${cls.fill}"></span></span>
        <span class="bar-value" aria-hidden="true"><b class="data-number">${num(g.records)}</b><small>ระเบียน</small></span></div></li>`;
    }).join('')}</ol>
    <p class="chart-legend"><span class="legend-title">ระดับสี (ระเบียนต่อกลุ่ม, ${num(classes.classCount)} ระดับเท่าช่วง):</span>${classes.classes.map(c => `<span class="legend-step"><i style="background:${c.fill}" aria-hidden="true"></i>${esc(c.label)}</span>`).join('')}</p>`;
}

function lengthBars(element, measures, meta) {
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
    <p class="chart-legend">ยอดรวมทางการแยกปีจากแหล่งเดียว ไม่บวกกับความยาวของแนวเส้นบนแผนที่ · ${esc(meta.license || '')}</p>`;
}

/** Render one view into #elementId. Returns an idempotent disposer. */
export function renderInsightChart({elementId, view = 'traffic', traffic = {}, groups = [], measures = [], measuresMeta = {}, theme} = {}, onSelect = () => {}) {
  const element = document.getElementById(elementId);
  if (!element) return () => {};
  const select = typeof onSelect === 'function' ? onSelect : () => {};
  element.replaceChildren();
  if (theme) element.dataset.chartTheme = theme;
  const labels = {traffic: 'ช่วงทางที่รถมากที่สุดของชุดที่เลือก', agencies: 'ระเบียนถนนต่อผู้ดูแล', length: 'ความยาวโครงข่ายทางการต่อหมวด'};
  element.setAttribute('aria-label', labels[view] || labels.traffic);
  try {
    if (view === 'agencies') agencyBars(element, groups);
    else if (view === 'length') lengthBars(element, measures, measuresMeta);
    else trafficBars(element, traffic, select);
  } catch (error) {
    console.error('CityMETER Road chart could not render:', error);
    empty(element, 'แสดงกราฟไม่ได้ในขณะนี้ โปรดดูข้อมูลเดียวกันในตาราง');
  }
  return () => element.replaceChildren();
}

export const ACTIVITY = FAMILIES.activity;
