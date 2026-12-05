/**
 * Time patterns in the chart tray (traffic plan T-31 and T-33), read from CityMETER production when opened: a 7×24 grid
 * of Monday-first weekdays by Bangkok hours, a daypart table, and for accident reports the month index of every complete
 * year. Plain HTML tables: each cell carries its value as text for screen readers, the summary lines and the daypart
 * table give the same reading without colour, and a tap or a pointer on a cell reads it out.
 *
 * Colours are the exact 41-sample LDS 0.9.7 LUTs, the same HEX on both themes (DATAVIZ-02/03): `count` for report counts
 * (0 → the year's largest cell), `duration` for the speed drop (0 → the district's largest cell), `anomaly` for the month
 * index (the pivot, sample 20, is the year's average month; symmetric to the largest deviation shown, never clamped).
 * A thin cell (n below the plan's minimum) is an outline without fill; a covered hour with no report is the scale's zero
 * with the zero outline; an hour outside the coverage is no-data, hatched. Theme decides only the no-data fill, the zero
 * outline and the UI ink (STATE_COLORS, theme tokens).
 */
import {FAMILIES, STATE_COLORS} from './scales.js';
import {WEEKDAYS_TH, MONTHS_TH, DAYPARTS, NMIN, QUALITATIVE_TH, gridSummary, daypartTable, median, mean} from './temporal.js';
import {SPEED_DISTRICTS, OWNER_DECIDED_ON, STEADY, districtByKey} from './time-patterns.js';
import {thaiDate} from './model.js';
import {LANG} from './shell/i18n.js';

const NUMBER = new Intl.NumberFormat('th-TH', {maximumFractionDigits: 0});
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const num = n => NUMBER.format(n);
const num1 = n => new Intl.NumberFormat('th-TH', {maximumFractionDigits: 1}).format(n);
const pct = n => `${NUMBER.format(Math.round(n))}%`;
const hh = h => String(h).padStart(2, '0');
const hourTh = h => `${hh(h)}.00 น.`;
const whenTh = (w, h) => `${WEEKDAYS_TH[w]} ${hourTh(h)}`;
const be = year => year + 543;
/** A year standing alone (a row label, digits only, which the page's English does not translate): BE in Thai, CE in English. */
const yearLabel = year => String(LANG === 'en' ? year : be(year));
/** Hours where a daypart starts after the first: a narrow gap groups the columns. */
const DAYPART_START = new Set(DAYPARTS.slice(1).map(p => p.from));
const ramp = family => `linear-gradient(90deg, ${family.lut.map((c, i) => `${c} ${(i * 2.5).toFixed(1)}%`).join(', ')})`;
const bangkokDay = ms => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);

/** The source switch: accident reports (the whole country) or the speed drop (some Bangkok districts). */
function sourceSwitch(source) {
  const b = (id, label) => `<button type="button" class="chip-button" data-time-source="${id}" aria-pressed="${source === id}">${esc(label)}</button>`;
  return `<div class="metric-switch time-sources" role="group" aria-label="เลือกข้อมูลตามเวลา">${b('accidents', 'รายงานอุบัติเหตุ')}${b('speed', 'ความเร็วลดลง (กทม.)')}${b('monthly', 'รายเดือน (พัทยา)')}</div>`;
}
function districtSwitch(key) {
  return `<div class="metric-switch time-districts" role="group" aria-label="เลือกเขต">${SPEED_DISTRICTS.map(d =>
    `<button type="button" class="chip-button" data-time-district="${d.key}" aria-pressed="${d.key === key}">${esc(d.th)}</button>`).join('')}</div>`;
}
const message = (text, retry = false) => `<div class="chart-empty"><p>${esc(text)}</p>${retry ? '<button type="button" class="btn quiet small" data-time-retry>ลองอีกครั้ง</button>' : ''}</div>`;

const READOUT = '<p class="time-readout" aria-live="polite">แตะหรือชี้ช่องเพื่ออ่านค่า</p>';

/** One 7×24 grid. `paint(cell)` gives {className, style}; `say(cell, w, h)` the cell's text (screen readers, readout). */
function grid7x24(grid, {caption, paint, say}) {
  const head = Array.from({length: 24}, (_, h) => `<th scope="col"${DAYPART_START.has(h) ? ' class="dp-start"' : ''}>${h % 3 === 0 ? `<span aria-hidden="true">${hh(h)}</span>` : ''}<span class="sr-only">${esc(hourTh(h))}</span></th>`).join('');
  const rows = grid.map((day, w) => `<tr><th scope="row">${esc(WEEKDAYS_TH[w])}</th>${day.map((c, h) => {
    const {className = '', style = ''} = paint(c);
    return `<td class="${className}${DAYPART_START.has(h) ? ' dp-start' : ''}"${style ? ` style="${style}"` : ''} data-cell><span class="sr-only">${esc(say(c, w, h))}</span></td>`;
  }).join('')}</tr>`).join('');
  return `<div class="time-figure"><table class="time-grid"><caption class="sr-only">${esc(caption)}</caption><thead><tr><th scope="col"><span class="sr-only">วัน</span></th>${head}</tr></thead><tbody>${rows}</tbody></table>${READOUT}</div>`;
}

/** Paint a sequential cell: measured → its sample (0 → the zero sample with the zero outline), thin → outline only. */
function sequentialPaint(family, max, theme, valueKey) {
  const states = STATE_COLORS[theme] || STATE_COLORS.light;
  const zero = {className: 'is-zero', style: `background-color:${family.lut[0]};box-shadow:inset 0 0 0 1px ${states.zeroOutline}`};
  return c => {
    if (c.state === 'thin') return {className: 'is-thin'};
    if (c.state === 'none') return zero;
    if (c.state !== 'measured') return {className: 'is-nodata', style: `background-color:${states.noData}`};
    const v = c[valueKey];
    if (!(v > 0) || !(max > 0)) return zero;
    return {style: `background-color:${family.lut[Math.min(40, Math.max(1, Math.round((40 * v) / max)))]}`};
  };
}

/** The legend: the whole 41-sample ramp with its ticks, then only the states this grid has. */
function legend(family, ticks, unit, states, {thin, theme}) {
  const s = STATE_COLORS[theme] || STATE_COLORS.light;
  const keys = [];
  if (states.thin) keys.push(`<span class="legend-item"><i class="time-key is-thin" aria-hidden="true"></i>${esc(thin)}</span>`);
  if (states.none) keys.push(`<span class="legend-item"><i class="time-key" style="background-color:${family.lut[0]};box-shadow:inset 0 0 0 1px ${s.zeroOutline}" aria-hidden="true"></i>ไม่มีรายงาน</span>`);
  if (states.notCovered) keys.push(`<span class="legend-item"><i class="time-key is-nodata" style="background-color:${s.noData}" aria-hidden="true"></i>ไม่มีข้อมูล</span>`);
  return `<div class="time-legend"><div class="time-scale"><span class="time-ramp" style="background:${ramp(family)}" aria-hidden="true"></span>
    <span class="time-ticks">${ticks.map(t => `<span>${esc(t)}</span>`).join('')}</span><span class="time-unit">${esc(unit)}</span></div>
    ${keys.length ? `<div class="chart-legend">${keys.join('')}</div>` : ''}</div>`;
}

function daypartTableHtml(rows, {caption, note, fmt}) {
  return `<p class="chart-caption">${esc(note)}</p><div class="time-table-wrap"><table class="time-table"><caption class="sr-only">${esc(caption)}</caption>
    <thead><tr><th scope="col">ช่วงเวลา</th>${WEEKDAYS_TH.map(d => `<th scope="col">${esc(d)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(p => `<tr><th scope="row">${esc(p.th)}<small>${esc(`${hh(p.from)}.00–${hh(p.to - 1)}.59 น.`)}</small></th>${p.byWeekday.map(v => `<td class="data-number">${v == null ? '—' : esc(fmt(v))}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>`;
}

const sourceLine = what => `<p class="chart-source">${esc(`ที่มา ${what} · อ่านจาก CityMETER production เมื่อเปิด · ใช้ตามการตัดสินของเจ้าของเดโม ${thaiDate(OWNER_DECIDED_ON)} · เอาออกเมื่อผู้ให้ข้อมูลขอ`)}</p>`;
const qualitative = `<p class="hint">${esc(QUALITATIVE_TH)}</p>`;

/* ---------- accident reports (T-31) ---------- */
function monthBlock(months, gaps, theme) {
  const unsteady = months.unsteady?.length
    ? `<p class="chart-caption">${esc(`ไม่แสดง ${months.unsteady.map(be).join(' ')} · บางเดือนมีรายงานต่างจากเดือนกลางของปีเกิน ${num1(STEADY)} เท่า มักมาจากการเปลี่ยนแปลงผู้รายงาน ไม่ใช่ฤดูกาล (การตีความ)`)}</p>` : '';
  if (!months.years.length) return `<h3 class="time-heading">เดือนในปี</h3>${message('ยังไม่มีปีที่มีข้อมูลครบ 12 เดือน')}${unsteady}`;
  const family = FAMILIES.anomaly;
  const years = [...months.years].reverse();
  const devs = years.flatMap(y => y.months.map(m => (m.index - 1) * 100));
  const span = Math.max(1, Math.ceil(Math.max(...devs.map(Math.abs))));
  const say = d => (Math.abs(d) < 0.5 ? 'เท่าเดือนเฉลี่ย' : `${d > 0 ? 'สูงกว่า' : 'ต่ำกว่า'}เดือนเฉลี่ย ${num(Math.round(Math.abs(d)))}%`);
  const latest = years[0];
  const sorted = [...latest.months].sort((a, b) => b.index - a.index);
  const top = sorted[0], low = sorted.at(-1);
  const rows = years.map(y => `<tr><th scope="row">${esc(yearLabel(y.year))}</th>${y.months.map(m => {
    const d = (m.index - 1) * 100;
    return `<td style="background-color:${family.lut[20 + Math.round((20 * d) / span)]}" data-cell><span class="sr-only">${esc(`ปี ${be(y.year)} · ${MONTHS_TH[m.month]} · ${say(d)}`)}</span></td>`;
  }).join('')}</tr>`).join('');
  const gapText = gaps.map(g => g.state === 'partial'
    ? `ข้อมูลสดบางส่วน ตั้งแต่ ${thaiDate(bangkokDay(g.fromMs))}`
    : g.state === 'not_loaded' ? `ยังไม่โหลดเข้าระบบ ${thaiDate(bangkokDay(g.fromMs))} – ${thaiDate(bangkokDay(g.toMs - 1))}`
      : `ไม่มีข้อมูล ก่อน ${thaiDate(bangkokDay(g.toMs))}`);
  return `<h3 class="time-heading">เดือนในปี</h3>
    <p class="chart-caption">${esc('แต่ละเดือนเทียบกับเดือนเฉลี่ยของปีเดียวกัน · ใช้เฉพาะปีที่มีข้อมูลครบ 12 เดือน · ไม่รวมข้ามปี เพราะวิธีรายงานเปลี่ยนตามปี')}</p>
    <p class="time-summary">${esc(`ปี ${be(latest.year)} · สูงสุด ${MONTHS_TH[top.month]} · ${say((top.index - 1) * 100)}`)}</p>
    <p class="time-summary">${esc(`ปี ${be(latest.year)} · ต่ำสุด ${MONTHS_TH[low.month]} · ${say((low.index - 1) * 100)}`)}</p>
    <div class="time-figure"><table class="time-grid month-grid"><caption class="sr-only">${esc('รายงานอุบัติเหตุแต่ละเดือนเทียบกับเดือนเฉลี่ยของปีเดียวกัน')}</caption>
      <thead><tr><th scope="col"><span class="sr-only">ปี</span></th>${MONTHS_TH.map(m => `<th scope="col">${esc(m)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>${READOUT}</div>
    ${legend(family, [`ต่ำกว่า ${num(span)}%`, 'เท่าเดือนเฉลี่ย', `สูงกว่า ${num(span)}%`], 'เทียบเดือนเฉลี่ยของปีเดียวกัน', {}, {theme})}
    ${unsteady}
    ${gapText.length ? `<p class="chart-caption">${esc(['ช่วงที่ไม่นับ', ...gapText].join(' · '))}</p>` : ''}`;
}

function accidentBody(acc, theme) {
  if (!acc || acc.status === 'loading' || acc.status === 'idle') return message('กำลังอ่านรายงานอุบัติเหตุจาก CityMETER');
  if (acc.status === 'error') return message('อ่านรายงานอุบัติเหตุจาก CityMETER ไม่สำเร็จในขณะนี้ ส่วนอื่นของหน้ายังใช้ได้', true);
  const d = acc.data;
  const title = rest => `<p class="time-title"><strong>รายงานอุบัติเหตุ ไม่ใช่ปริมาณรถ</strong>${rest ? ` <span>${esc(rest)}</span>` : ''}</p>`;
  const about = `<p class="chart-caption">${esc('นับเฉพาะเหตุที่มีผู้รายงานเข้า iTIC ไม่ใช่จำนวนอุบัติเหตุทั้งหมด และไม่ใช่ระดับความเสี่ยง · ตามวันและชั่วโมงที่เหตุเริ่ม เวลากรุงเทพฯ')}</p>`;
  const tail = `${monthBlock(d.months, d.gaps || [], theme)}${sourceLine('Traffic Incidents · iTIC ผ่าน Longdo')}${qualitative}`;
  if (d.year == null || !d.grid) return `${title('')}${message('ยังไม่มีปีที่มีข้อมูลครบทั้งปี')}${about}${tail}`;
  const sumy = gridSummary(d.grid, 'count');
  const family = FAMILIES.count;
  const max = sumy.max?.value || 0;
  const say = (c, w, h) => (c.state === 'notCovered' ? `${whenTh(w, h)} · ไม่มีข้อมูล`
    : `${whenTh(w, h)} · ${num(c.count)} รายงาน · ${num(c.hours)} ชั่วโมง${c.state === 'thin' ? ' · ข้อมูลน้อย' : ''}`);
  const g = grid7x24(d.grid, {caption: `รายงานอุบัติเหตุ ปี ${be(d.year)} ตามวันและชั่วโมง`, paint: sequentialPaint(family, max, theme, 'count'), say});
  const extreme = (label, x) => (x ? `<p class="time-summary">${esc(`${label} · ${whenTh(x.weekday, x.hour)} · ${num(x.value)} รายงาน`)}</p>` : '');
  const table = daypartTable(d.grid, {valueKey: 'count', combine: mean, states: ['measured', 'thin', 'none']});
  // The grid comes first: the reading, then what it is and how it was counted (keep the substance in view).
  return `${title(`· ทั้งประเทศ · ปี ${be(d.year)} · ${num(d.total)} รายงาน`)}
    ${g}
    ${legend(family, ['0', num(Math.round(max / 2)), num(max)], 'รายงานต่อช่องตลอดปี', sumy.states, {thin: `ข้อมูลน้อย (น้อยกว่า ${NMIN.incidentReports} รายงาน)`, theme})}
    ${extreme('ชั่วโมงที่มีรายงานมากที่สุด', sumy.max)}${extreme('ชั่วโมงที่มีรายงานน้อยที่สุด', sumy.min)}
    ${about}
    ${d.yearSteady === false ? `<p class="chart-caption">${esc(`ปีนี้บางเดือนมีรายงานต่างจากเดือนกลางของปีเกิน ${num1(STEADY)} เท่า`)}</p>` : ''}
    <h3 class="time-heading">ตามช่วงเวลา</h3>
    ${daypartTableHtml(table, {caption: `รายงานอุบัติเหตุ ปี ${be(d.year)} ตามช่วงเวลาและวัน`, note: 'รายงานเฉลี่ยต่อช่องชั่วโมงของช่วงนั้น ตลอดปี', fmt: v => num(Math.round(v))})}
    ${tail}`;
}

/* ---------- speed drop (T-33) ---------- */
function speedBody(sp, districtKey, theme) {
  const district = districtByKey(districtKey) || SPEED_DISTRICTS[0];
  if (!sp || sp.status === 'loading' || sp.status === 'idle') return message(`กำลังอ่านความเร็วของเขต${district.th}จาก CityMETER`);
  if (sp.status === 'error') return message(`อ่านความเร็วของเขต${district.th}จาก CityMETER ไม่สำเร็จในขณะนี้ ส่วนอื่นของหน้ายังใช้ได้`, true);
  const d = sp.data;
  const sumy = gridSummary(d.grid);
  const family = FAMILIES.duration;
  const max = sumy.max?.value || 0;
  const range = d.range ? `${thaiDate(d.range.first)} – ${thaiDate(d.range.last)}` : '';
  // The data's date range stands on the chart, in the title over the grid (T-33 acceptance).
  const title = `<p class="time-title"><strong>ความเร็วลดลงจากตอนถนนว่าง (TomTom) ไม่ใช่จำนวนรถ</strong> <span>${esc([`· เขต${district.th}`, range].filter(Boolean).join(' · '))}</span></p>`;
  const tail = `${sourceLine('Traffic · TomTom')}${qualitative}`;
  if (!sumy.measured && !sumy.states.thin) return `${title}${message(`ยังไม่มีข้อมูลความเร็วของเขต${district.th}`)}${tail}`;
  const drop = v => (v < 0.5 ? 'เท่าตอนถนนว่าง' : `ต่ำกว่าตอนถนนว่าง ${pct(v)}`);
  const say = (c, w, h) => (c.state === 'notCovered' ? `${whenTh(w, h)} · ไม่มีข้อมูล`
    : `${whenTh(w, h)} · ${drop(c.value)} · ${num(c.n)} วัน${c.state === 'thin' ? ' · ข้อมูลน้อย' : ''}`);
  const g = grid7x24(d.grid, {caption: `ความเร็วลดลงจากตอนถนนว่าง เขต${district.th} ตามวันและชั่วโมง`, paint: sequentialPaint(family, max, theme, 'value'), say});
  const extreme = (label, x) => (x ? `<p class="time-summary">${esc(`${label} · ${whenTh(x.weekday, x.hour)} · ${drop(x.value)} · ${num(d.grid[x.weekday][x.hour].n)} วัน`)}</p>` : '');
  const notes = [d.fewerHours ? `ไม่นับ ${num(d.fewerHours)} ชั่วโมงที่วัดไม่ครบทุกแยก` : '', d.holidayHours ? `ไม่นับวันหยุดราชการ ${num(d.holidayHours)} ชั่วโมง` : ''].filter(Boolean);
  return `${title}
    ${g}
    ${legend(family, ['0%', pct(max / 2), pct(max)], 'ร้อยละที่ความเร็วต่ำกว่าตอนถนนว่าง', sumy.states, {thin: `ข้อมูลน้อย (น้อยกว่า ${NMIN.tomtomDays} วัน)`, theme})}
    ${extreme('ชั่วโมงที่ช้าที่สุด', sumy.max)}${extreme('ชั่วโมงที่ใกล้ถนนว่างที่สุด', sumy.min)}
    <p class="chart-caption">${esc([`ค่าเฉลี่ยของ ${num(d.intersections)} แยกในเขต`, 'มัธยฐานของวันในแต่ละช่อง', 'ไม่รวมวันหยุดราชการ'].join(' · '))}</p>
    <h3 class="time-heading">ตามช่วงเวลา</h3>
    ${daypartTableHtml(daypartTable(d.grid, {combine: median}), {caption: `ความเร็วลดลงจากตอนถนนว่าง เขต${district.th} ตามช่วงเวลาและวัน (มัธยฐาน)`, note: 'มัธยฐานของช่องชั่วโมงในช่วงนั้น ไม่นับช่องที่ข้อมูลน้อย', fmt: pct})}
    ${notes.length ? `<p class="chart-caption">${esc(notes.join(' · '))}</p>` : ''}
    ${tail}`;
}

/* ---------- monthly counts at Pattaya City's intersections (T-35) ---------- */
function monthlyBody(mo, theme) {
  if (!mo || mo.status === 'loading' || mo.status === 'idle') return message('กำลังอ่านปริมาณรถรายเดือน');
  if (mo.status === 'error') return message('อ่านไฟล์ปริมาณรถรายเดือนไม่สำเร็จในขณะนี้ ส่วนอื่นของหน้ายังใช้ได้', true);
  const p = mo.data.pattaya, meta = p.meta || {}, src = meta.source || {};
  const shown = [...p.years].reverse().find(y => y.steady.length) || null;
  const title = `<p class="time-title"><strong>ปริมาณรถที่ทางแยกรายเดือน เมืองพัทยา</strong>${shown ? ` <span>${esc(`· ปี ${be(shown.year)} · ${num(shown.steady.length)} แยก`)}</span>` : ''}</p>`;
  const notCounted = meta.notCounted || {};
  const zero = `<p class="chart-caption">${esc(`ค่า 0 ในตารางของเมืองพัทยาคือเดือนที่ไม่ได้นับ แสดงเป็น “ไม่ได้นับ” ไม่ใช่ 0 · เจ้าของยืนยัน ${thaiDate(notCounted.decidedOn)} · ยังไม่มีเอกสารของเมืองพัทยาระบุ · เดือนที่นับแล้วก็ยังไม่ยืนยันว่านับเต็มเดือน`)}</p>`;
  const rule = `<p class="chart-caption">${esc('ใช้เฉพาะแยกที่นับครบ 12 เดือนในปีนั้น และทุกเดือนอยู่ระหว่างสองในสามถึงหนึ่งเท่าครึ่งของเดือนกลางของแยก · แต่ละแยกเทียบกับเดือนเฉลี่ยของตัวเอง ไม่รวมข้ามปี')}</p>`;
  const years = [...p.years].reverse().map(y => `<p class="chart-caption">${esc([`ปี ${be(y.year)}`, `มีค่า ${num(y.counted)} จาก ${num(y.rows)} แยก`, `นับครบ 12 เดือน ${num(y.complete)} แยก`, `ใช้ ${num(y.steady.length)} แยก`,
    ...(y.complete && !y.steady.length ? [`ทุกแยกที่นับครบมีเดือนที่ต่างจากเดือนกลางเกิน ${num1(STEADY)} เท่า น่าจะนับไม่เต็มเดือน (การตีความ)`] : [])].join(' · '))}</p>`).join('');
  const source = `<p class="chart-source">${esc(`ที่มา ${src.provider || 'เมืองพัทยา'} · ${src.title || ''} · ${src.license || ''} · ตรวจ ${thaiDate(src.checked)}`)}</p>`;
  if (!shown) return `${title}${message('ยังไม่มีแยกที่นับครบ 12 เดือนและใช้ได้')}${years}${zero}${rule}${source}`;
  const family = FAMILIES.anomaly;
  const dev = index => (index - 1) * 100;
  const all = [...shown.steady.flatMap(r => r.months.map(m => dev(m.index))), ...shown.medianIndex.map(dev)];
  const span = Math.max(1, Math.ceil(Math.max(...all.map(Math.abs))));
  const say = (d, of) => (Math.abs(d) < 0.5 ? `เท่าเดือนเฉลี่ย${of}` : `${d > 0 ? 'สูงกว่า' : 'ต่ำกว่า'}เดือนเฉลี่ย${of} ${num(Math.round(Math.abs(d)))}%`);
  const cell = (d, text) => `<td style="background-color:${family.lut[20 + Math.round((20 * d) / span)]}" data-cell><span class="sr-only">${esc(text)}</span></td>`;
  const medianLabel = `มัธยฐาน ${num(shown.steady.length)} แยก`;
  const rows = shown.steady.map(r => `<tr><th scope="row" title="${esc(r.name)}">${esc(r.name)}</th>${r.months.map(m =>
    cell(dev(m.index), `${r.name} · ${MONTHS_TH[m.month]} ${be(shown.year)} · ${num(m.value)} คัน · ${say(dev(m.index), 'ของแยก')}`)).join('')}</tr>`).join('')
    + `<tr class="is-summary"><th scope="row">มัธยฐาน<span class="sr-only"> ${esc(`${num(shown.steady.length)} แยก`)}</span></th>${shown.medianIndex.map((v, m) => cell(dev(v), `${medianLabel} · ${MONTHS_TH[m]} ${be(shown.year)} · ${say(dev(v), '')}`)).join('')}</tr>`;
  const order = shown.medianIndex.map((v, m) => ({m, v})).sort((a, b) => b.v - a.v);
  const top = order[0], low = order.at(-1);
  return `${title}
    <div class="time-figure"><table class="time-grid month-grid is-named"><caption class="sr-only">${esc(`ปริมาณรถที่ทางแยกของเมืองพัทยา ปี ${be(shown.year)} แต่ละเดือนเทียบกับเดือนเฉลี่ยของแยกนั้น`)}</caption>
      <thead><tr><th scope="col"><span class="sr-only">ทางแยก</span></th>${MONTHS_TH.map(m => `<th scope="col">${esc(m)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>${READOUT}</div>
    ${legend(family, [`ต่ำกว่า ${num(span)}%`, 'เท่าเดือนเฉลี่ย', `สูงกว่า ${num(span)}%`], 'เทียบเดือนเฉลี่ยของแยกนั้นในปีเดียวกัน', {}, {theme})}
    <p class="time-summary">${esc(`${medianLabel} · สูงสุด ${MONTHS_TH[top.m]} · ${say(dev(top.v), '')}`)}</p>
    <p class="time-summary">${esc(`${medianLabel} · ต่ำสุด ${MONTHS_TH[low.m]} · ${say(dev(low.v), '')}`)}</p>
    ${zero}${rule}${years}${source}`;
}

/**
 * Wire the switches, the retry and the readout. Events: {type: 'time-source' | 'time-district' | 'time-retry', id}.
 * The readout shows a cell's own text (its screen-reader text, already in English on the English page).
 */
function bind(element, select) {
  element.querySelectorAll('[data-time-source]').forEach(b => b.addEventListener('click', () => select({type: 'time-source', id: b.dataset.timeSource})));
  element.querySelectorAll('[data-time-district]').forEach(b => b.addEventListener('click', () => select({type: 'time-district', id: b.dataset.timeDistrict})));
  element.querySelector('[data-time-retry]')?.addEventListener('click', () => select({type: 'time-retry'}));
  element.querySelectorAll('.time-figure').forEach(fig => {
    const out = fig.querySelector('.time-readout');
    if (!out) return;
    const show = e => { const td = e.target.closest?.('td[data-cell]'); if (td) out.textContent = td.textContent.trim(); };
    fig.addEventListener('pointerover', show);
    fig.addEventListener('click', show);
  });
}

/**
 * Render the time view. model = {source: 'accidents' | 'speed' | 'monthly', district: key, accidents: {status, data},
 * speed: {status, data}, monthly: {status, data}} (data from js/time-patterns.js).
 */
export function renderTimeView(element, model, select = () => {}, {theme = 'light'} = {}) {
  const source = ['speed', 'monthly'].includes(model.source) ? model.source : 'accidents';
  const body = source === 'speed' ? speedBody(model.speed, model.district, theme)
    : source === 'monthly' ? monthlyBody(model.monthly, theme) : accidentBody(model.accidents, theme);
  element.innerHTML = `${sourceSwitch(source)}${source === 'speed' ? districtSwitch(model.district) : ''}${body}`;
  bind(element, select);
  // The source and district chips scroll sideways on a phone: keep the chosen ones in view, measured after the page's
  // English has replaced the names (a frame later: the translation runs on the mutation, before the next frame).
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => {
    for (const row of element.querySelectorAll('.time-sources, .time-districts')) {
      const chosen = row.querySelector('[aria-pressed="true"]');
      if (!chosen || row.scrollWidth <= row.clientWidth) continue;
      const c = chosen.getBoundingClientRect(), r = row.getBoundingClientRect();
      if (c.left < r.left || c.right > r.right) row.scrollLeft += c.left - r.left - 8;
    }
  });
}
