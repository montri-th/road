/**
 * Analytical scales used by the transit map, charts and legends.
 *
 * Source: LDS 0.9.7 machine.analyticalScales (Landometer-Design-System-v0.9.7.md,
 * SHA-256 d3085cbc0a50195f1cbf0c77b1d77c0d19b84364daf2948eb367348d65432d96),
 * release v0.9.7-owner.1, color-srgb-10. Each family is consumed as its exact
 * approved 41-sample light LUT on BOTH themes (DATAVIZ-02/03): class indices are
 * round(i × 40 / (n − 1)); no interpolation, no dark derivation.
 *
 *  - `count`    (sequential, totals — not a rate or density): stations per
 *               province / line / district, interchanges, lines served.
 *  - `activity` (sequential, activity / usage): ridership and trip counts
 *               where a source reports them (unit and period declared by the
 *               consumer; never inferred).
 *  - `duration` (sequential, elapsed time): the share by which TomTom's speed
 *               falls below free flow, a delay measure (traffic plan T-33);
 *               longer is not called worse.
 *  - `anomaly`  (diverging, below / above a named reference): a month's
 *               average day against the same year's average day (T-31, T-38;
 *               plan D-09); the pivot (sample 20) is that average, the sign is
 *               not danger.
 *
 * The consumer declares the classification method: equal-interval classes over
 * [1, max] of the current selection with integer thresholds (countThresholds),
 * zero as a measured fact (EVID-05 `measured_zero`, never a class of the ramp),
 * undefined units as `out_of_scope`, and missing values as `no_data`.
 */
export const FAMILIES = Object.freeze({
  count: Object.freeze({
    scaleId: 'count', kind: 'sequential', labelTh: 'จำนวนรวม', unit: 'สถานี',
    anchors: ['#F4F0E7', '#7DBAC0', '#213E70'],
    lut: Object.freeze(['#F4F0E7', '#EEEDE5', '#E8EBE3', '#E3E8E1', '#DDE5DF', '#D7E3DD', '#D1E0DB', '#CBDDD9', '#C5DAD7', '#C0D8D6', '#BAD5D4', '#B4D2D2', '#AED0D0', '#A8CDCE', '#A2CACC', '#9CC8CA', '#96C5C8', '#90C2C6', '#8ABFC4', '#83BDC2', '#7DBAC0', '#78B3BC', '#73ADB8', '#6EA7B4', '#69A0B0', '#649AAC', '#5F93A8', '#5A8DA4', '#5587A0', '#50809C', '#4C7A98', '#477494', '#436E90', '#3E688C', '#3A6288', '#355C84', '#315680', '#2D507C', '#294A78', '#254474', '#213E70']),
    noData: '#D5DAD6', zeroOutline: '#7D877F',
    scaleVersion: '4ff5c1fb4be71ecd13c48685b38371b528bcd4ce369ce964a75354c2eb4d0980',
    themePolicy: 'identical-light-values-on-both-themes',
  }),
  activity: Object.freeze({
    scaleId: 'activity', kind: 'sequential', labelTh: 'กิจกรรม', unit: 'ผู้โดยสาร',
    anchors: ['#F1F5E5', '#60C9AD', '#25659A'],
    lut: Object.freeze(['#F1F5E5', '#EAF3E2', '#E4F1DF', '#DDEFDC', '#D7ECDA', '#D0EAD7', '#C9E8D4', '#C3E6D1', '#BCE4CE', '#B5E2CB', '#AEDFC9', '#A7DDC6', '#A0DBC3', '#99D9C0', '#91D7BD', '#8AD4BB', '#82D2B8', '#7AD0B5', '#72CEB2', '#69CBB0', '#60C9AD', '#5DC4AC', '#59BFAC', '#56BAAB', '#53B5AB', '#4FB0AA', '#4CABA9', '#49A6A8', '#46A1A7', '#439CA7', '#4097A6', '#3D92A5', '#3A8DA4', '#3788A3', '#3483A1', '#317EA0', '#2F799F', '#2C749E', '#2A6F9D', '#276A9B', '#25659A']),
    noData: '#D5DAD6', zeroOutline: '#7D877F',
    scaleVersion: 'b1cf83edb8a7a0ad787c032feae9d65fa3a1674daf419412c7e6db78cddfb485',
    themePolicy: 'identical-light-values-on-both-themes',
  }),
  duration: Object.freeze({
    scaleId: 'duration', kind: 'sequential', labelTh: 'ระยะเวลา', unit: '%',
    anchors: ["#EEF2F5", "#98B1A4", "#33433E"],
    lut: Object.freeze(['#EEF2F5', '#EAEFF1', '#E5EBED', '#E1E8E8', '#DCE5E4', '#D8E1E0', '#D4DEDC', '#CFDBD8', '#CBD8D4', '#C7D4D0', '#C2D1CC', '#BECEC8', '#BACBC4', '#B6C7C0', '#B1C4BC', '#ADC1B8', '#A9BEB4', '#A5BBB0', '#A0B7AC', '#9CB4A8', '#98B1A4', '#93AB9F', '#8DA599', '#889F94', '#829A8E', '#7D9489', '#788E84', '#73887E', '#6D8379', '#687D74', '#63786F', '#5E726A', '#596D65', '#546760', '#4F625B', '#4A5D56', '#465751', '#41524C', '#3C4D47', '#384843', '#33433E']),
    noData: '#D5DAD6', zeroOutline: '#7D877F',
    scaleVersion: 'e40f5d7a6b35498988ece1e16db4bb9d497ae063f20096a81cd4b193dc2dafab',
    themePolicy: 'identical-light-values-on-both-themes',
  }),
  anomaly: Object.freeze({
    scaleId: 'anomaly', kind: 'diverging', labelTh: 'ความผิดปกติ', unit: '%',
    anchors: ["#4084C7", "#F1F3EC", "#D44C3A"],
    lut: Object.freeze(['#4084C7', '#4A8AC9', '#538FCB', '#5C95CE', '#659BD0', '#6EA0D2', '#77A6D4', '#80ABD6', '#88B1D8', '#91B6DA', '#9ABCDC', '#A2C1DE', '#ABC7DF', '#B4CCE1', '#BCD2E3', '#C5D7E4', '#CEDDE6', '#D7E2E8', '#DFE8E9', '#E8EDEB', '#F1F3EC', '#F1EBE3', '#F1E3DA', '#F1DBD1', '#F0D3C8', '#EFCBBF', '#EFC3B6', '#EEBBAD', '#ECB3A4', '#EBAB9C', '#EAA393', '#E89B8A', '#E69382', '#E58B79', '#E38270', '#E17A67', '#DE715F', '#DC6956', '#D95F4D', '#D75644', '#D44C3A']),
    noData: '#D5DAD6', zeroOutline: '#7D877F',
    scaleVersion: 'ce049a1cab0b28bfb299b9961ca80d1652974e6ec0b316abee070d3a2567d46e',
    themePolicy: 'identical-light-values-on-both-themes',
  }),
});

/**
 * The state colours of every family by theme (LDS 0.9.7, each scale's light and dark entries: the 41 samples are the
 * same on both themes, the no-data fill and the zero outline are not).
 */
export const STATE_COLORS = Object.freeze({
  light: Object.freeze({noData: '#D5DAD6', zeroOutline: '#7D877F'}),
  dark: Object.freeze({noData: '#3B4849', zeroOutline: '#BAC6C0'}),
});

/** Default family of this map (station totals). */
export const COUNT_SCALE = FAMILIES.count;

/** Label ink on a class fill: the darker/lighter foundation text that reaches the higher contrast. */
export function inkFor(fill) {
  const dark = '#182327', light = '#FFFFFF';
  return contrastRatio(fill, dark) >= contrastRatio(fill, light) ? dark : light;
}

/** Exact class colours for n ∈ {3,5,7,9}: index round(i × 40 / (n − 1)). */
export function classColors(n = 5, family = COUNT_SCALE) {
  if (![3, 5, 7, 9].includes(n)) throw new RangeError('Class count must be 3, 5, 7 or 9');
  return Array.from({length: n}, (_, i) => family.lut[Math.round((i * 40) / (n - 1))]);
}

/**
 * Equal-interval thresholds over [1, max]. Returns closed integer intervals
 * [lower, upper] per class so a displayed integer and its class always agree.
 * With max < n the number of classes shrinks so intervals never overlap.
 */
export function countThresholds(max, n = 5) {
  const top = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : 0;
  if (top < 1) return [];
  const classes = Math.min(n, top);
  const intervals = [];
  let lower = 1;
  for (let i = 0; i < classes; i++) {
    const upper = i === classes - 1 ? top : Math.max(lower, Math.floor((top * (i + 1)) / classes));
    intervals.push({lower, upper});
    lower = upper + 1;
  }
  return intervals;
}

/**
 * Build the legend/class model for the current selection of measured values
 * (including measured zeros). Out-of-scope units are not passed here.
 */
export function buildCountClasses(values, n = 5, family = COUNT_SCALE) {
  const measured = (Array.isArray(values) ? values : []).filter(v => Number.isFinite(v) && v > 0);
  const max = measured.length ? Math.max(...measured) : 0;
  const intervals = countThresholds(max, n);
  const colors = classColors(n, family);
  const picks = intervals.map((_, i) => (intervals.length === 1 ? n - 1 : Math.round((i * (n - 1)) / (intervals.length - 1))));
  const classes = intervals.map((interval, i) => ({
    index: picks[i], lower: interval.lower, upper: interval.upper,
    fill: colors[picks[i]], ink: inkFor(colors[picks[i]]),
    label: interval.lower === interval.upper ? `${interval.lower}` : `${interval.lower}–${interval.upper}`,
  }));
  return {scaleId: family.scaleId, unit: family.unit, method: 'equal-interval', classCount: classes.length, max, classes, zero: {fill: colors[0], outline: family.zeroOutline, label: '0'}, family};
}

/**
 * Resolve one value to its EVID-05 state and visual treatment.
 * - measured: finite nonzero → class fill
 * - measured_zero: 0 → lowest fill + zero outline
 * - out_of_scope / no_data: null fill (caller draws bare basemap or hatch)
 */
export function classify(value, model, state = 'measured') {
  const family = model?.family || COUNT_SCALE;
  if (state === 'out_of_scope') return {state, fill: null, ink: null, label: 'นอกขอบเขตข้อมูล'};
  if (state === 'no_data' || value == null || !Number.isFinite(value)) return {state: 'no_data', fill: family.noData, ink: null, label: 'ไม่มีข้อมูล'};
  if (value <= 0) return {state: 'measured_zero', fill: model.zero.fill, ink: inkFor(model.zero.fill), outline: model.zero.outline, label: '0'};
  const cls = model.classes.find(c => value >= c.lower && value <= c.upper) || model.classes.at(-1);
  if (!cls) return {state: 'measured', fill: family.lut[40], ink: inkFor(family.lut[40]), label: String(value), classIndex: 4};
  return {state: 'measured', fill: cls.fill, ink: cls.ink, label: String(value), classIndex: cls.index};
}

/** Relative luminance (sRGB) contrast for the build-time check used in tests. */
export function contrastRatio(hexA, hexB) {
  const lum = hex => {
    const c = hex.replace('#', '');
    const [r, g, b] = [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [a, b] = [lum(hexA), lum(hexB)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
