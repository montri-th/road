/**
 * BMA intersection counts (traffic plan T-34): one survey day per intersection, 07.00–19.00 in the source's three
 * dayparts, per ถนน/ซอย and the six vehicle classes of the contract (data/bma-intersections.json, built by
 * scripts/build-data.py from the monthly files of สำนักการจราจรและขนส่ง กรุงเทพมหานคร).
 *
 *  - every number is of its survey day only: never an average day, and never the volume of a line on the map (a road's
 *    count at one intersection is not the traffic of that road's line);
 *  - vehicles per hour = the daypart's count ÷ its hours (arithmetic on the source), so the 8-hour daypart is read
 *    beside the 2-hour peaks without its length deciding the bar;
 *  - composition = light · heavy · other ÷ the daypart's own total (the contract's แต่ละช่วงเวลา, js/mix.js); the table
 *    has no motorcycle class.
 */
import {sharesFor} from './mix.js';

const MONTH_ABBR_TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
/** ['2026-09', '2026-10'] → “ก.ย.–ต.ค. 2569” (one year), else each month with its year. */
export function monthsLabel(months) {
  const list = [...new Set(months || [])].sort();
  if (!list.length) return '';
  const parts = list.map(m => ({y: Number(m.slice(0, 4)) + 543, m: Number(m.slice(5, 7))}));
  const first = parts[0], last = parts[parts.length - 1];
  if (first.y === last.y) return `${MONTH_ABBR_TH[first.m - 1]}${parts.length > 1 ? `–${MONTH_ABBR_TH[last.m - 1]}` : ''} ${first.y}`;
  return `${MONTH_ABBR_TH[first.m - 1]} ${first.y}–${MONTH_ABBR_TH[last.m - 1]} ${last.y}`;
}

/** Monday = 0, as data/bma-intersections.json and js/temporal.js count. */
export const WEEKDAY_FULL_TH = Object.freeze(['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์', 'อาทิตย์']);

/** meta.classes → the `info` js/mix.js reads: every class inside the source total, no motorcycle. */
export function classInfo(meta) {
  return {classes: (meta?.classes || []).map(c => ({column: c.column, level1: c.level1, inSourceTotal: true}))};
}

const sum = list => list.reduce((s, v) => s + v, 0);
const addCells = (a, b) => a.map((v, i) => v + (b?.[i] ?? 0));

/** A daypart's window as the page writes it: “7.00–9.00 น.”. */
export const windowLabel = d => `${d.from}.00–${d.to}.00 น.`;
/** The daypart's short name: the source label without its hours (“เร่งด่วนเช้า”). */
export const daypartName = d => String(d.label || '').replace(/\s*\(.*\)\s*$/, '');

/** data/bma-intersections.json → {meta, rows (survey order), byId, months: ['2026-09', …], points}. */
export function indexJunctions(set) {
  const meta = set?.meta || {};
  const rows = [...(set?.rows || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.id.localeCompare(b.id));
  return {meta, rows, byId: new Map(rows.map(r => [r.id, r])), months: (meta.files || []).map(f => f.month),
    points: rows.filter(hasPoint).length};
}

export const hasPoint = r => Number.isFinite(r?.lat) && Number.isFinite(r?.lon);

/** The map's points: every intersection whose file coordinate reads as a point in Bangkok. */
export function junctionFeatures(rows) {
  return {type: 'FeatureCollection', features: (rows || []).filter(hasPoint).map(r => ({type: 'Feature', properties: {id: r.id, name: r.name},
    geometry: {type: 'Point', coordinates: [r.lon, r.lat]}}))};
}

/** The monthly file an intersection comes from (its id starts with the file's month: 202609-01). */
export const fileOf = (meta, row) => (meta?.files || []).find(f => row?.id?.startsWith(f.month.replace('-', ''))) || null;

/**
 * One intersection read for its panel: per daypart the count of its window, vehicles per hour and the mix; the whole
 * surveyed day; each road's dayparts and total; and the classes × dayparts cells of the whole intersection.
 */
export function junctionSummary(row, meta) {
  if (!row || !meta?.dayparts?.length) return null;
  const info = classInfo(meta);
  const zero = () => new Array(info.classes.length).fill(0);
  const dayparts = meta.dayparts.map((d, k) => {
    const cells = row.approaches.reduce((acc, a) => addCells(acc, a.counts[k]), zero());
    const count = sum(cells), hours = d.to - d.from;
    return {id: d.id, label: d.label, name: daypartName(d), window: windowLabel(d), from: d.from, to: d.to, hours, cells, count,
      perHour: hours > 0 ? count / hours : null, mix: sharesFor(info, {v: count, cells})};
  });
  const cells = dayparts.reduce((acc, d) => addCells(acc, d.cells), zero());
  const count = sum(cells), hours = sum(dayparts.map(d => d.hours));
  const approaches = row.approaches.map(a => {
    const byDaypart = a.counts.map(sum);
    return {name: a.name, byDaypart, total: sum(byDaypart)};
  });
  return {id: row.id, name: row.name, date: row.date, weekday: row.weekday, point: hasPoint(row) ? [row.lon, row.lat] : null,
    coordText: row.coordText || '', dayparts, day: {cells, count, hours, from: dayparts[0].from, to: dayparts[dayparts.length - 1].to,
      perHour: hours ? count / hours : null, mix: sharesFor(info, {v: count, cells})},
    approaches, sourceTotal: row.total, matches: count === row.total, classes: meta.classes, file: fileOf(meta, row)};
}
