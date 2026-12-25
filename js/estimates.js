/**
 * CityMETER · Road — the filled-in traffic layer (0.8.0). Pure: no DOM access, no map.
 *
 * Owner, 2026-12-25 (VERBATIM): “พี่ช่วยเสนอแนวทางในการคาดการณ์ปริมาณจราจร ในเส้นถนนที่เรายังไม่มีข้อมูลจราจรตอนนี้ ให้ครบถ้วนทุกเส้น
 * ได้อย่างไร” and, on the proposal, “ปรับปรุงตามที่พี่เสนอ update google sheet ให้ตรงกัน แล้ว publish”.
 *
 * data/estimates.json (scripts/build-estimates.py, schema citymeter-road-estimates/1) gives every DOH and DRR line with
 * no count of the series year one row, on a ladder the page never flattens:
 *   tier 2  the line's own count from an earlier DOH table — a number with its year;
 *   tier 3  an estimate tested by hiding counts that exist — a level (one of five bands) and an 80% range, never one
 *           number; vehicles with four wheels or more, motorcycles apart;
 *   tier 0  no value, with the reason (a road not yet in ordinary service, or a kind of road the test never saw);
 * and every OpenStreetMap context road of classes C1–C5 an expected level (tier 4): experimental, off by default,
 * because no road of that group has a count to test against.
 *
 * A filled-in value is never an observed count of the series year: it is drawn dashed, in the five class colours of
 * the LDS `activity` scale (indices 0·10·20·30·40 of the 41-sample LUT, the same HEX on both themes), it has no bar and
 * no pin, and it is in no ranking, chart or table total. What may be on by default comes from the file's own gates
 * (`meta.publish`), not from this module.
 */
import {FAMILIES, classColors} from './scales.js';
import {thaiDate} from './model.js';

export const ESTIMATES_URL = 'data/estimates.json';
export const ESTIMATES_SCHEMA = 'citymeter-road-estimates/1';
/** The five class colours of the LDS activity scale (exact LUT samples, no interpolation). */
export const LEVEL_FILLS = Object.freeze(classColors(5, FAMILIES.activity));

const NUMBER = new Intl.NumberFormat('th-TH', {maximumFractionDigits: 0});
const DECIMAL = new Intl.NumberFormat('th-TH', {minimumFractionDigits: 1, maximumFractionDigits: 1});
const num = n => NUMBER.format(n);
const share = n => DECIMAL.format(n);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const UNIT = 'คัน/วัน';

/**
 * data/estimates.json → {meta, byId: Map(record id → row), osm: one level character per row of data/lines-osm.json}.
 * A file of another schema, or whose rows do not read as the schema says, is refused (the page then says the layer did
 * not load); `roadBuilt` is checked against the road.json on the page so a file of another build never lends a value.
 */
export function decodeEstimates(raw, {roadBuilt = ''} = {}) {
  const meta = raw?.meta;
  if (!meta || meta.schema !== ESTIMATES_SCHEMA) throw new Error('estimates: unknown schema');
  if (roadBuilt && meta.roadBuilt !== roadBuilt) throw new Error('estimates: built for another road.json');
  const fields = raw.sections?.fields;
  if (!Array.isArray(fields) || fields[0] !== 'id' || !Array.isArray(meta.levels) || meta.levels.length !== LEVEL_FILLS.length) throw new Error('estimates: unexpected shape');
  const byId = new Map();
  for (const row of raw.sections.rows || []) {
    const o = Object.fromEntries(fields.map((f, i) => [f, row[i] ?? null]));
    if (![0, 2, 3].includes(o.tier)) continue;
    if (o.tier === 2 && !(Number.isFinite(o.value) && Number.isFinite(o.year))) continue;       // a carried count states its year
    if (o.tier === 3 && !(Number.isFinite(o.low) && Number.isFinite(o.high) && o.value == null)) continue; // an estimate is a range
    if (o.tier !== 0 && !(Number.isInteger(o.level) && o.level >= 0 && o.level < LEVEL_FILLS.length)) continue;
    byId.set(o.id, o);
  }
  const levels = raw.osm?.levels;
  const osm = typeof levels === 'string' && levels.length === raw.osm.rows && /^[0-4]*$/.test(levels) ? levels : '';
  return {meta, byId, osm};
}

/** May this row be shown without the experimental switch? The file's gates decide (meta.publish). */
export function publishedRow(est, row, kind) {
  if (!est || !row) return false;
  if (row.tier === 0) return true;
  if (kind === 'bma') return est.meta.publish?.works === true;   // 0.9.0: the BMA map's main roads (data/bma-traffic.json)
  if (row.tier === 2) return est.meta.publish?.tier2 === true;
  return est.meta.publish?.tier3?.vehicles?.[kind] === true;
}

/** “น้อยกว่า 1,000” · “1,000–2,999” · “30,000 ขึ้นไป”, from the file's own bands. */
export function levelLabel(meta, level) {
  const b = meta?.levels?.[level];
  if (!b) return '';
  if (b.min == null) return `น้อยกว่า ${num(b.max + 1)}`;
  if (b.max == null) return `${num(b.min)} ขึ้นไป`;
  return `${num(b.min)}–${num(b.max)}`;
}
/** A legend tick with no words: “<1,000” · “1,000+” · “30,000+”. */
export const levelTick = (meta, level) => { const b = meta?.levels?.[level]; return !b ? '' : b.min == null ? `<${num(b.max + 1)}` : `${num(b.min)}+`; };

const chip = level => `<i class="volume-chip is-estimate" style="--level:${LEVEL_FILLS[level]}" aria-hidden="true"></i>`;

/** The mark a list row carries for a filled-in line: its level, dashed like its line. */
export function estimateTag(est, row, kind) {
  if (!row || row.tier === 0 || !publishedRow(est, row, kind)) return '';
  const text = row.tier === 2 ? num(row.value) : levelLabel(est.meta, row.level);
  return `<span class="row-volume is-estimate" title="${row.tier === 2 ? `ยอดนับปี ${row.year}` : 'ประมาณการ ไม่ใช่ยอดนับ'}">${chip(row.level)}<span class="data-number">${esc(text)}</span></span>`;
}

/**
 * The traffic card of a line with no count of the series year. Every value says what it is (a count of another year,
 * or an estimate), its unit, its year or the years it was computed from, where it comes from and what it covers.
 */
export function estimateCard(est, row, kind = 'doh') {
  if (!est || !row) return '';
  const m = est.meta;
  if (row.tier === 0) {
    return `<section class="volume-card is-empty" aria-label="ปริมาณจราจร"><p class="eyebrow">ปริมาณจราจร · ยังไม่ประมาณ</p><p class="hint">${esc(m.basis?.[row.basis] || '')}</p></section>`;
  }
  if (!publishedRow(est, row, kind)) return '';
  if (row.tier === 2) {
    const t = m.tests?.tier2?.yearByTable?.[row.year];
    return `<section class="volume-card is-estimate" aria-label="ปริมาณจราจรจากปีก่อนหน้า">
      <p class="eyebrow">ปริมาณจราจร · กรมทางหลวง ยอดนับปี ${esc(String(row.year))} (ไม่ใช่ปี ${esc(String(m.series?.doh || ''))})</p>
      <p class="volume-number">${chip(row.level)}<strong class="data-number">${num(row.value)}</strong><span>${UNIT}</span></p>
      <p class="volume-meta">${row.kmPoint ? `จุดสำรวจ กม. ${esc(row.kmPoint)} · ` : ''}ยอดล่าสุดที่มีของช่วงนี้ · ไม่อยู่ในอันดับ แท่ง และกราฟ</p>
      <details class="estimate-more"><summary>ที่มาและผลทดสอบ</summary>
        ${t ? `<p class="hint">เมื่อลองกับ ${num(t.n)} ช่วงที่มียอดทั้งสองปี: ตรงระดับ ${share(t.sameLevelPct)}% · ต่างกันค่ากลาง ${share(t.medianAbsErrorPct)}%</p>` : ''}
        <p class="hint">ชุดข้อมูล: ปริมาณจราจรบนทางหลวง ${esc(String(row.year))} · แหล่ง: กรมทางหลวง · ขอบเขต: จุดสำรวจบนช่วงนี้</p>
      </details>
    </section>`;
  }
  const g = m.groups?.vehicles?.[row.group];
  const mcOn = m.publish?.tier3?.motorcycles?.[kind] === true && Number.isInteger(row.mcLevel);
  const mcName = kind === 'doh' ? 'จักรยานยนต์และสามล้อเครื่อง' : 'จักรยานยนต์';
  const near = Number.isFinite(row.nearValue)
    ? `<p class="hint">อีกช่วงของตอนควบคุมเดียวกันนับได้ ${num(row.nearValue)} ${UNIT} ในปี ${esc(String(m.series?.doh || ''))}${row.nearKmPoint ? ` (จุดสำรวจ กม. ${esc(row.nearKmPoint)})` : ''}</p>` : '';
  const prev = Number.isFinite(row.prevValue)
    ? `<p class="hint">ทช. เคยเผยแพร่ ${num(row.prevValue)} ${UNIT} รวมจักรยานยนต์ ในตารางปีงบ ${esc(String(row.prevYear))} และไม่มีในตารางปีงบ ${esc(String(m.series?.drr || ''))}</p>` : '';
  return `<section class="volume-card is-estimate" aria-label="ปริมาณจราจรโดยประมาณ">
      <p class="eyebrow">ปริมาณจราจร · ประมาณการ ไม่ใช่ยอดนับ</p>
      <p class="volume-number">${chip(row.level)}<strong class="data-number">${esc(levelLabel(m, row.level))}</strong><span>${UNIT}</span></p>
      <p class="volume-meta">รถ 4 ล้อขึ้นไป · ช่วงที่เป็นไปได้ ${Math.round((m.range || 0.8) * 100)}%: ${num(row.low)}–${num(row.high)} ${UNIT}</p>
      ${mcOn ? `<p class="volume-meta">${mcName} ${esc(levelLabel(m, row.mcLevel))} ${UNIT} (ช่วง ${num(row.mcLow)}–${num(row.mcHigh)})</p>` : ''}
      ${near}${prev}
      <details class="estimate-more"><summary>ที่มาและผลทดสอบ</summary>
        ${g ? `<p class="hint">ทดสอบโดยซ่อนยอดจริงของ ${num(g.lines)} เส้นลักษณะเดียวกัน: ตรงระดับ ${share(g.sameLevelPct)}% · คลาดไม่เกิน 1 ระดับ ${share(g.within1LevelPct)}%</p>` : ''}
        ${m.around?.[row.around] ? `<p class="hint">สิ่งที่ใช้ประมาณ: ${esc(m.around[row.around])}</p>` : ''}
        <p class="hint">คำนวณจากยอดนับรอบเส้นนี้ของ ทล. ปี ${esc(String(m.series?.doh || ''))} และ ทช. ปีงบ ${esc(String(m.series?.drr || ''))} · ใช้กับถนนที่เปิดใช้ตามปกติ ซึ่งทะเบียนไม่ได้ยืนยัน · ไม่อยู่ในอันดับ แท่ง และกราฟ</p>
        <p class="hint">ชุดข้อมูล: CityMETER Road ชั้นค่าที่เติม · แหล่ง: ตารางปริมาณจราจรของ ทล. และ ทช. · คำนวณ ${esc(thaiDate(m.built))} · ขอบเขต: แนวของระเบียนนี้</p>
      </details>
    </section>`;
}

/** The dashed lines' own legend: five levels of one definition, apart from the series' ramp. */
export function estimateLegend(est, {osm = false, bma = false} = {}) {
  if (!est) return '';
  const steps = LEVEL_FILLS.map((c, i) => `<span class="legend-level"><i style="--level:${c}" aria-hidden="true"></i><span class="data-number">${esc(levelTick(est.meta, i))}</span></span>`).join('');
  return `<span class="legend-title">ค่าที่เติม (เส้นประ)</span><span class="legend-levels" title="${bma ? 'ระดับของแนวที่ไม่มียอดนับ: ประมาณการที่ทดสอบย้อนแล้ว · LDS activity 5 ระดับ สีเดียวกันทั้งสองธีม' : 'ระดับของเส้นที่ไม่มียอดนับปีล่าสุด: ยอดนับปีก่อนหน้า หรือประมาณการที่ทดสอบย้อนแล้ว · LDS activity 5 ระดับ สีเดียวกันทั้งสองธีม'}">${steps}</span><span class="hint">${bma ? 'คันใน 12 ชม. ไม่นับจักรยานยนต์' : 'รถ 4 ล้อขึ้นไปต่อวัน'}${osm ? ' · รวมระดับที่คาดของถนนใน OSM (ทดลอง)' : ''}</span>`;
}

/** How many lines the layer fills, for the layer menu: carried counts and estimates of the agencies it may show. */
export function estimateCounts(est) {
  const out = {carried: 0, estimated: 0, held: 0};
  if (!est) return out;
  for (const row of est.byId.values()) {
    const kind = row.id.startsWith('ROADOBS:DOH:') ? 'doh' : 'drr';
    if (row.tier === 0) out.held += 1;
    else if (!publishedRow(est, row, kind)) continue;
    else if (row.tier === 2) out.carried += 1;
    else out.estimated += 1;
  }
  return out;
}

/** The expected level of a context road (tier 4) in the popup's words. */
export const osmLevelNote = (est, level) => (est && Number.isInteger(level) && level >= 0 && level < LEVEL_FILLS.length
  ? `ระดับที่คาด (ทดลอง): ${levelLabel(est.meta, level)} ${UNIT} · รถ 4 ล้อขึ้นไป · ยังไม่มีจุดนับของถนนกลุ่มนี้ให้ทดสอบ` : '');
