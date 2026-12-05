/**
 * The vehicle mix of one traffic record (traffic plan T-10), by the vehicle-class contract (scripts/vehicle-classes.json,
 * shipped by the build in data/traffic-classes.json meta: `level1`, and per series `classes` and `shares`).
 *
 *  - composition = light · heavy · other ÷ the source's own total without motorcycles (DOH: รวม · DRR: sum_AADT − MC ·
 *    EXAT: the sum of its three classes);
 *  - motorcycles apart, as a share of every vehicle the source counts (DOH: MC ÷ (รวม + MC), the column is outside
 *    รวม · DRR: MC ÷ sum_AADT · EXAT: none, its table has no motorcycle class);
 *  - classes outside the source total that are not motorcycles (DOH bicycles) are listed, never shared.
 *
 * Shares stay inside one series (D-01): never compared or ranked across DOH, DRR and EXAT. A blank source cell is
 * unknown (null), never 0: a composition with an unknown part is not computed.
 */
export const GROUPS = ['light', 'heavy', 'other'];

/** Short Thai names of the groups (the contract's level1 names are the long form, in DATA_METHOD §5.1). */
export const GROUP_TH = {light: 'รถเล็ก', heavy: 'รถหนัก', other: 'อื่น ๆ ตามแหล่ง', motorcycle: 'จักรยานยนต์', outside: 'นอกยอดรวมของแหล่ง'};

/** The groups a series' table actually has (EXAT, DOH and DRR have no “other”). */
export const groupsOf = info => GROUPS.filter(g => (info?.classes || []).some(c => c.level1 === g));

/**
 * One row's mix. `info` = meta.series[k] of data/traffic-classes.json; `row` = {v, cells} where cells are the class
 * values after rank and v, in info.classes order (DOH adds the table's own heavy percent after them).
 * Returns null when there is nothing to read.
 */
export function sharesFor(info, row) {
  if (!info?.classes?.length || !row || !Number.isFinite(row.v) || !Array.isArray(row.cells)) return null;
  const sums = {light: 0, heavy: 0, other: 0};
  let complete = true, hasMc = false, mcInTotal = false, mc = null;
  const detail = info.classes.map((c, i) => {
    const value = Number.isFinite(row.cells[i]) ? row.cells[i] : null;
    if (c.level1 === 'motorcycle') { hasMc = true; mcInTotal = Boolean(c.inSourceTotal); mc = value; }
    else if (GROUPS.includes(c.level1)) { if (value == null) complete = false; else sums[c.level1] += value; }
    return {column: c.column, level1: c.level1, value};
  });
  const base = hasMc && mcInTotal ? (mc == null ? null : row.v - mc) : row.v;
  const parts = sums.light + sums.heavy + sums.other;
  const composition = complete && Number.isFinite(base) && base > 0
    ? Object.fromEntries(GROUPS.map(g => [g, {count: sums[g], share: sums[g] / base}])) : null;
  const motorcycle = !hasMc ? {state: 'none'} : mc == null ? {state: 'missing'}
    : {state: 'value', count: mc, share: mc / (mcInTotal ? row.v : row.v + mc)};
  const at = info.sourceHeavyPercent ? info.classes.length : -1;
  const sourceHeavy = at >= 0 && Number.isFinite(row.cells[at]) ? row.cells[at] : null;
  return {total: row.v, base, composition, motorcycle, detail, sourceHeavy,
    // The classes inside the source total should add up to it (the build checks every row); say so if a row does not.
    mismatch: composition ? Math.abs(parts - base) > 1 : false};
}

const PERCENT = new Intl.NumberFormat('th-TH', {maximumFractionDigits: 1, minimumFractionDigits: 1});
/** A share as the page writes it: “37.6%” (one decimal; never rounded to 0% or 100% when it is not). */
export function pct(share) {
  if (!Number.isFinite(share)) return '—';
  const v = share * 100;
  if (v > 0 && v < 0.05) return '<0.1%';
  if (v < 100 && v > 99.95) return '>99.9%';
  return `${PERCENT.format(v)}%`;
}

/** Whether a series' table counts motorcycles at all (EXAT does not). */
export const hasMotorcycle = info => (info?.classes || []).some(c => c.level1 === 'motorcycle');

/** The value at quantile q of a list, nearest rank (the lower one): the volume cut of the share rankings (T-11). */
export function quantile(values, q) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.max(0, Math.ceil(q * v.length) - 1)];
}

/**
 * Records ranked by one share inside ONE series (T-11): `heavy` = heavy ÷ the composition base, `motorcycle` =
 * motorcycles ÷ every vehicle counted. A row whose volume is below `cut` (the series' 10th percentile, over the whole
 * series) is left out — a handful of vehicles makes a share swing — and a row without classes is counted apart, never
 * ranked as 0. Ties: the busier record first, then the series' own rank. Never mixes series (D-01).
 */
export function rankByShare(rows, {info, cellsFor, key, cut = null}) {
  const ranked = [];
  let missing = 0, below = 0;
  for (const r of rows) {
    if (cut != null && r.v < cut) { below++; continue; }
    const cells = cellsFor(r.rank);
    const m = cells ? sharesFor(info, {v: r.v, cells}) : null;
    const s = key === 'heavy' ? m?.composition?.heavy : m?.motorcycle?.state === 'value' ? m.motorcycle : null;
    if (!s) { missing++; continue; }
    ranked.push({...r, share: s.share, count: s.count});
  }
  ranked.sort((a, b) => b.share - a.share || b.v - a.v || a.rank - b.rank);
  return {rows: ranked, missing, below};
}
