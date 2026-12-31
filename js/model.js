/**
 * Road data model — pure functions, no DOM, no map.
 *
 * Grain is a contract (research master 00_README หน่วยนับ): one record = one source observation — a DOH control
 * section (ตอนควบคุม, FY2568 register), a DRR line (FY2569 GIS) or an EXAT expressway system — never a unique
 * physical road. Records from different sources are never merged or added as lengths (00_README ความยาว): a route's
 * length is the sum of its own sections' source lengths within one source and one period, shown only when every
 * section states one.
 *
 * A route (สายทาง) is a presentation group: the DOH sections of one highway code, the DRR lines of one route code, or
 * one EXAT system. Province = the province holding the point halfway along the drawn line (a display join made at
 * build time, labelled as such), never an agency fact; it anchors the bar and the record's crumb. The provinces a record
 * belongs to (`provinceCodes`, 0.2.0, owner 2026-12-04) are every province its drawn line passes — at least 500 m of the
 * simplified line inside the outline, longest stretch first (`ps` in data/road.json, a display join too) — and, for a
 * record the DOH traffic table ranks, the province of its survey station (`surveyProvince`, the table's own, 0.1.3).
 * A province view shows every record that belongs to it, so a record can be in several provinces: never add province
 * counts into a country total.
 *
 * Traffic (0.3.0: the agencies' full tables, owner 2026-12-04): two series that are never compared or added — DOH 2568
 * (per drawn control-section line, the survey station with the highest count inside its chainage) and DRR FY2569 (per
 * route; every drawn line of the route reads the route's value). One series is read at a time.
 *
 * BMA (0.3.0, owner 2026-12-04 why roads managed by Bangkok are missing): one record = one line of the BMA official road map
 * (สำนักการโยธา and สำนักงานเขต layers), a source observation of the map — never merged with the registry rows of
 * 02_ROAD_RECORDS. A BMA “route” is the lines of one road name (`nameKey`), a presentation group.
 */
import {resolveProvince, provinceByCode, PROVINCE_LIST} from './provinces-list.js';

export {resolveProvince, provinceByCode, PROVINCE_LIST};

export const KIND = Object.freeze({
  doh: {th: 'กรมทางหลวง', short: 'ทล.', en: 'Department of Highways', period: 'ปีงบ 2568', unitTh: 'ตอนควบคุม', unitEn: 'control sections'},
  drr: {th: 'กรมทางหลวงชนบท', short: 'ทช.', en: 'Department of Rural Roads', period: 'ปีงบ 2569', unitTh: 'สาย', unitEn: 'lines'},
  exat: {th: 'การทางพิเศษแห่งประเทศไทย', short: 'กทพ.', en: 'Expressway Authority of Thailand', period: 'บัญชีระบบทางพิเศษ', unitTh: 'ระบบ', unitEn: 'systems'},
  bma: {th: 'กรุงเทพมหานคร', short: 'กทม.', en: 'Bangkok Metropolitan Administration', period: 'แผนที่ถนน กทม. ตรวจ 4 ธ.ค. 2569', unitTh: 'แนว', unitEn: 'lines'},
  lao: {th: 'ถนนในทะเบียนเทศบาล', short: 'เทศบาล', en: 'Municipal register road', period: 'ทะเบียนของเทศบาล · แนวจาก OpenStreetMap ตามชื่อ', unitTh: 'สาย', unitEn: 'roads'},
  pty: {th: 'ถนนในหลักฐานเมืองพัทยา', short: 'พัทยา', en: 'Pattaya City evidence', period: 'เอกสารเมืองพัทยา ตรวจ 4 ธ.ค. 2569 · แนวจาก OpenStreetMap', unitTh: 'สาย', unitEn: 'roads'},
});

/**
 * Traffic series, never mixed: DOH 2568 and DRR FY2570 (vehicles/day), EXAT FY2568 (vehicles/year at toll plazas, 0.3.0) and
 * Bangkok's own counts (vehicles in 12 hours of one survey day, 0.9.0; data/bma-traffic.json, js/bma-counts.js).
 */
export const SERIES = Object.freeze(['doh', 'drr', 'exat', 'bma']);

/** Kind of a record from its observation id. */
export const kindOf = id => (/^ROADOBS:DOH:/.test(id) ? 'doh' : /^ROADOBS:DRR:/.test(id) ? 'drr' : /^ROADOBS:EXAT:/.test(id) ? 'exat' : /^BMAMAP:/.test(id) ? 'bma' : /^PTYOSM:/.test(id) ? 'pty' : /^LAOOSM:/.test(id) ? 'lao' : '');

/** A road name for grouping (scripts/build-data.py name_key, the same steps): no spaces, ถ./ซ. spelled out, no leading ถนน. */
export const nameKey = name => String(name || '').replace(/\s+/g, '').replace(/ถ\./g, 'ถนน').replace(/ซ\./g, 'ซอย').replace(/[()]/g, '').replace(/^ถนน/, '');

/** Route key of a section: one source, one code. */
export function routeKeyOf(s) {
  if (s.kind === 'exat') return `EXAT:${s.routeCode || s.id.split(':').pop()}`;
  if (!s.routeCode) return `${s.kind.toUpperCase()}:-${s.id.slice(-8)}`;
  return `${s.kind.toUpperCase()}:${s.routeCode}`;
}

/** DOH highway number for reading: '0007' → '7'. */
export const highwayNumber = code => (/^\d+$/.test(code || '') ? String(Number(code)) : code || '');

/** Decode the columnar sections of data/road.json into plain records. */
export function decodeSections(raw) {
  const fields = raw?.fields || [], dict = raw?.dict || {};
  const at = name => fields.indexOf(name);
  const idx = Object.fromEntries(fields.map(f => [f, at(f)]));
  const look = (field, row) => { const v = row[idx[field]]; return v == null ? '' : dict[field] ? dict[field][v] ?? '' : v; };
  return (raw?.rows || []).map((row, i) => {
    const id = row[idx.id];
    const kind = kindOf(id);
    const c = row[idx.c];
    const s = {
      index: i, id, kind, name: row[idx.n] || '', typeId: look('t', row) || 'unclassified',
      routeCode: row[idx.r] || '', sectionCode: row[idx.s] || '', agencyId: look('a', row),
      lengthKm: Number.isFinite(row[idx.km]) ? row[idx.km] : null,
      fromRef: look('f', row), toRef: look('to', row), provinceCode: row[idx.p] || '',
      provinceCodes: idx.ps >= 0 && Array.isArray(row[idx.ps]) ? row[idx.ps] : row[idx.p] ? [row[idx.p]] : [],
      lng: Array.isArray(c) ? c[0] : null, lat: Array.isArray(c) ? c[1] : null,
      sourceId: look('src', row), checkedOn: look('ck', row), operation: look('op', row), registration: look('reg', row),
      hierarchy: look('h', row), depot: look('dep', row), district: look('dis', row), division: look('div', row),
      proclaimed: row[idx.pd] || '', drrStatus: row[idx.st] || '',
      aadt: Array.isArray(row[idx.aadt]) ? row[idx.aadt] : [],
      // BMA official road map (0.3.0): the unit the map gives the road to, its district, widths, lanes and surface.
      unit: look('u', row), bmaDistrict: look('bd', row), widthM: Number.isFinite(row[idx.w]) ? row[idx.w] : null,
      surfaceWidthM: Number.isFinite(row[idx.sw]) ? row[idx.sw] : null, lanes: Number.isFinite(row[idx.ln]) ? row[idx.ln] : null,
      surface: look('sf', row), mapType: look('rt', row), registryNames: Number.isFinite(row[idx.rn]) ? row[idx.rn] : 0,
      // Pattaya City (0.3.0): the evidence rows of the road (indices into meta.pattaya.evidence) and its OSM ways.
      evidence: Array.isArray(row[idx.ev]) ? row[idx.ev] : [], osmWays: Number.isFinite(row[idx.om]) ? row[idx.om] : 0,
      // Municipal register roads drawn from OSM by name (0.4.0 pilot): the OSM names matched, exact or one letter apart,
      // and the drawn length inside the municipality (the register's own length stays lengthKm).
      osmNames: idx.on >= 0 ? row[idx.on] || '' : '', matchMethod: idx.mm >= 0 ? row[idx.mm] || '' : '',
      drawnKm: idx.gl >= 0 && Number.isFinite(row[idx.gl]) ? row[idx.gl] : null,
    };
    if (kind === 'bma' && !s.routeCode) s.routeCode = nameKey(s.name);
    s.routeId = routeKeyOf(s);
    return s;
  });
}

/** Routes grouped from the records. `names`: data/road.json routeNames (DOH highway names, EXAT system names). */
export function buildRoutes(sections, names = {}) {
  const routes = new Map();
  for (const s of sections) {
    let r = routes.get(s.routeId);
    if (!r) {
      const n = highwayNumber(s.routeCode);
      const name = s.kind === 'doh' ? (s.routeCode ? `ทางหลวงหมายเลข ${n}` : s.name)
        : s.kind === 'drr' ? (s.routeCode ? `ทางหลวงชนบท ${s.routeCode}` : s.name)
          : s.kind === 'bma' ? (names[s.routeId] || s.name || 'ถนนไม่ระบุชื่อในแผนที่')
            : s.kind === 'pty' ? s.name
              : s.kind === 'lao' ? (names[s.routeId] || `ถนนในทะเบียน${s.unit}`)
            : (names[s.routeId] || s.name);
      const short = s.kind === 'doh' ? (s.routeCode ? `ทล.${n}` : s.name) : s.kind === 'drr' ? (s.routeCode || s.name) : s.kind === 'lao' ? s.unit : name.replace(/^ทางพิเศษ/, 'ทางพิเศษ');
      r = {id: s.routeId, kind: s.kind, code: s.routeCode, number: n, name, short, full: s.kind === 'doh' ? (names[s.routeId] || '') : s.kind === 'drr' ? s.name : '',
        agencyId: s.agencyId, sections: [], types: new Map(), provinces: new Map(), lengthKm: 0, lengthComplete: true, aadt: []};
      routes.set(s.routeId, r);
    }
    r.sections.push(s);
    r.types.set(s.typeId, (r.types.get(s.typeId) || 0) + 1);
    for (const code of s.provinceCodes) r.provinces.set(code, (r.provinces.get(code) || 0) + 1);
    // A stretch no record speaks of (0.9.7) is no record without a length: the road's length stays the sum of its records.
    if (!s.stretchOf) { if (s.lengthKm == null) r.lengthComplete = false; else r.lengthKm += s.lengthKm; }
    for (const a of s.aadt) r.aadt.push({...a, sectionId: s.id});
  }
  for (const r of routes.values()) {
    r.typeId = r.types.has('motorway') ? 'motorway' : [...r.types.entries()].sort((a, b) => b[1] - a[1])[0][0];
    r.provinceCodes = [...r.provinces.entries()].sort((a, b) => b[1] - a[1]).map(([code]) => code);
    r.sections.sort(bySection);
    r.lengthKm = r.lengthComplete ? Math.round(r.lengthKm * 1000) / 1000 : null;
    r.aadt.sort((a, b) => b.v - a.v);
  }
  return routes;
}

/** DOH sections by their section code, others by name. */
function bySection(a, b) {
  if (a.kind === 'doh' && b.kind === 'doh') return String(a.sectionCode).localeCompare(String(b.sectionCode));
  return a.name.localeCompare(b.name, 'th');
}

const norm = v => String(v || '').toLowerCase().replace(/\s+/g, '').replace(/[.\-]/g, '');

/**
 * Filter the records. f = {search, type, agency, province, route}. Search matches the name, the route code with or
 * without the agency prefix (“ทล.7”, “7”, “นบ.3021”), the section code, the highway name and the province.
 */
export function filterSections(sections, f = {}, {routeById = new Map()} = {}) {
  const q = norm(f.search);
  const province = f.province ? provinceByCode(f.province)?.code || '' : '';
  return sections.filter(s => {
    if (f.type && s.typeId !== f.type) return false;
    if (f.agency && s.agencyId !== f.agency) return false;
    if (f.kind && s.kind !== f.kind) return false;
    if (province && !s.provinceCodes.includes(province) && s.surveyProvince !== province) return false;
    if (f.route && s.routeId !== f.route) return false;
    if (!q) return true;
    const route = routeById.get(s.routeId);
    const hay = [s.name, s.routeCode, highwayNumber(s.routeCode), route?.short, route?.full, s.sectionCode, ...s.provinceCodes.map(code => provinceByCode(code)?.th), s.district, s.depot, s.bmaDistrict, s.unit].map(norm);
    if (s.kind === 'doh' && /^(ทล|ทางหลวง|hwy|highway)?\d+$/.test(q)) return norm(highwayNumber(s.routeCode)) === q.replace(/^(ทล|ทางหลวง|hwy|highway)/, '');
    return hay.some(h => h && h.includes(q));
  });
}

/** Counts for the tiles and the legend. */
export function summarize(list) {
  const sections = list.filter(s => !s.stretchOf);             // records of the sources, not the stretches the page adds (0.9.7)
  const routes = new Set(), provinces = new Set(), byKind = {doh: 0, drr: 0, exat: 0, bma: 0, pty: 0, lao: 0}, byType = new Map();
  for (const s of sections) {
    routes.add(s.routeId);
    if (s.provinceCode) provinces.add(s.provinceCode);
    byKind[s.kind] = (byKind[s.kind] || 0) + 1;
    byType.set(s.typeId, (byType.get(s.typeId) || 0) + 1);
  }
  return {sections: sections.length, routes: routes.size, provinces: provinces.size, byKind, byType};
}

/** The traffic rows of one series inside the current record scope (rows without a drawn line stay listed, unmapped). */
export function seriesRows(series, scopeIds = null) {
  return (series || []).map(r => ({...r, inScope: !scopeIds || !r.id || scopeIds.has(r.id)}));
}

/**
 * Map an AADT value to the index of the LDS 41-sample LUT within [min, max] of its own series, on a logarithmic scale
 * (0.3.0): the full tables run from tens to a quarter of a million vehicles per day, so equal steps of the ramp are equal
 * ratios (×2 reads the same anywhere). Values ≤ 0 have no sample (missing is never zero).
 */
export function lutIndex(value, min, max) {
  if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max) || value <= 0 || min <= 0) return null;
  if (max <= min) return 40;
  return Math.max(0, Math.min(40, Math.round(((Math.log(value) - Math.log(min)) / (Math.log(max) - Math.log(min))) * 40)));
}

/** The value at a LUT position of a series' log scale (legend ticks): t in [0, 1]. */
export const lutValue = (t, min, max) => (min > 0 && max > 0 ? Math.exp(Math.log(min) + t * (Math.log(max) - Math.log(min))) : null);

/**
 * How many points lie within `radiusM` metres (straight line) of a drawn line. parts: [[[lng, lat], …], …]; points:
 * [{lng, lat}]. Local equirectangular metres around the line (good to well under 1 % at these distances). Pure.
 */
export function countNearLine(points = [], parts = [], radiusM = 200) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const part of parts) for (const [x, y] of part) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  if (!Number.isFinite(minX)) return 0;
  const lat0 = (minY + maxY) / 2, kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110574;
  const dx = radiusM / kx, dy = radiusM / ky, r2 = radiusM * radiusM;
  const segments = [];
  for (const part of parts) for (let i = 0; i < part.length - 1; i++) segments.push([part[i][0] * kx, part[i][1] * ky, part[i + 1][0] * kx, part[i + 1][1] * ky]);
  if (!segments.length) for (const part of parts) for (const [x, y] of part) segments.push([x * kx, y * ky, x * kx, y * ky]);
  let n = 0;
  for (const p of points) {
    if (!(p.lng >= minX - dx && p.lng <= maxX + dx && p.lat >= minY - dy && p.lat <= maxY + dy)) continue;
    const px = p.lng * kx, py = p.lat * ky;
    for (const [ax, ay, bx, by] of segments) {
      const vx = bx - ax, vy = by - ay, l2 = vx * vx + vy * vy;
      const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / l2)) : 0;
      const ex = ax + t * vx - px, ey = ay + t * vy - py;
      if (ex * ex + ey * ey <= r2) { n++; break; }
    }
  }
  return n;
}

export const safeURL = value => {
  try { const u = new URL(value); return (u.protocol === 'https:' || u.protocol === 'http:') && !/(^|\.)github(usercontent)?\.com$/.test(u.hostname) ? u.href : ''; } catch { return ''; }
};

/** Thai date for an ISO date: '2026-12-04' → '4 ธ.ค. 2569'. */
export function thaiDate(iso) {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(iso || '');
  if (!m) return iso || '';
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const y = Number(m[1]) + 543, mo = months[Number(m[2]) - 1];
  return m[3] ? `${Number(m[3])} ${mo} ${y}` : `${mo} ${y}`;
}
